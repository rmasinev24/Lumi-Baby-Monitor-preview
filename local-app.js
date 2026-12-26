(() => {
"use strict";
const $ = id => document.getElementById(id);
let role=localStorage.getItem("lumi-role")||"parent",pc=null,stream=null,remoteStream=null,scanStream=null,scanFrame=null,controlChannel=null,qrParts=[],qrIndex=0,qrTimer=null,receivedParts={},cameraFacing="environment",micEnabled=false,parentMicEnabled=false,remoteCameraMicEnabled=false,torchEnabled=false,screenDimmed=false,reconnectTimer=null,manualStop=false,nightVisionMode="auto",nightVisionManual=false,nightVisionActive=false,nightVisionTimer=null,signalSocket=null,meteredPeer=null,meteredRemote=null,signalRoomCode="",rtcIceServers=[],pendingIceCandidates=[],signalOfferStarted=false,signalHeartbeatTimer=null;
const SESSION_KEY="lumi-v1-session";
const status=message=>{$("status").textContent=message};
function saveRole(){try{localStorage.setItem("lumi-role",role);localStorage.setItem(SESSION_KEY,JSON.stringify({role,savedAt:Date.now()}))}catch{}}
function setRole(next){
 setScreenDim(false);$("screenDimBtn").hidden=next!=="camera";
 role=next;saveRole();
 document.querySelectorAll("[data-role]").forEach(b=>b.classList.toggle("active",b.dataset.role===role));
 $("roleTitle").textContent=role==="camera"?"Детский блок":"Родительский монитор";
 $("videoTitle").textContent=role==="camera"?"Предпросмотр камеры":"Видео с детского блока";
 $("roleHelp").textContent=role==="camera"?"Разместите устройство рядом с ребёнком, выберите камеру и покажите QR-код родительскому монитору.":"Запустите монитор, затем отсканируйте QR-код детского блока.";
 $("pairHelp").textContent=role==="camera"?"Создайте QR-код и отсканируйте ответ с родительского монитора.":"Запустите детский блок на другом устройстве, затем отсканируйте его QR-код.";
 $("createQrBtn").hidden=role!=="camera";$("cameraControls").hidden=role!=="camera";$("parentControls").hidden=role!=="parent";
 $("scanBtn").textContent=role==="camera"?"Сканировать ответ родителя":"Сканировать QR детского блока";$("autoCreateRoomBtn").hidden=role!=="camera";$("signalJoinRow").hidden=role!=="parent";
 $("preview").muted=role==="camera";$("preview").srcObject=null;
}
function adaptVideoFrame(video){const frame=video?.closest(".local-video-frame");if(!frame)return;const w=video.videoWidth,h=video.videoHeight;if(!w||!h)return;const portrait=h>w;frame.classList.toggle("portrait",portrait);frame.classList.toggle("landscape",!portrait);frame.style.setProperty("--video-orientation",portrait?"portrait":"landscape");frame.style.aspectRatio=portrait?"9 / 16":"16 / 9";frame.style.height="auto"}
function setScreenDim(value){screenDimmed=!!value;$("screenDimOverlay").hidden=!screenDimmed;$("screenDimLabel").textContent=screenDimmed?"Включить экран":"Затемнить экран";$("screenDimBtn").setAttribute("aria-pressed",String(screenDimmed));}
function setNightVision(active){
 const next=!!active,changed=next!==nightVisionActive;
 nightVisionActive=next;
 $("preview").classList.toggle("night-vision-active",false);
 const nvCanvas=$("nightVisionCanvas");
 if(nvCanvas)nvCanvas.hidden=!nightVisionActive;
 if(changed){if(nightVisionActive)startNightVisionProcessing();else stopNightVisionProcessing()}
 else if(nightVisionActive&&nvCanvas&&nvCanvas.hidden){nvCanvas.hidden=false;startNightVisionProcessing()}
 for(const prefix of ["cameraNight","parentNight"]){
  const button=$(prefix+"Btn"),select=$(prefix+"Mode");
  if(button){button.textContent=nightVisionActive?"Вкл.":"Выкл.";button.setAttribute("aria-pressed",String(nightVisionActive))}
  if(select&&select.value!==nightVisionMode)select.value=nightVisionMode;
 }
}
// Real-time software night vision: adaptive gamma + CLAHE on luminance.
let nightVisionRaf=null,nightVisionLastFrame=0,nightVisionMaps=null;
function stopNightVisionProcessing(){
 if(nightVisionRaf!==null)cancelAnimationFrame(nightVisionRaf);
 nightVisionRaf=null;nightVisionLastFrame=0;
}
function buildClaheMaps(luma,w,h,tilesX=8,tilesY=6){
 const maps=new Array(tilesX*tilesY),tileW=w/tilesX,tileH=h/tilesY;
 for(let ty=0;ty<tilesY;ty++)for(let tx=0;tx<tilesX;tx++){
  const hist=new Uint32Array(256),x0=Math.floor(tx*tileW),x1=Math.floor((tx+1)*tileW),y0=Math.floor(ty*tileH),y1=Math.floor((ty+1)*tileH),count=(x1-x0)*(y1-y0);
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)hist[luma[y*w+x]]++;
  const limit=Math.max(2,Math.floor(count/256*2.0));let excess=0;
  for(let i=0;i<256;i++)if(hist[i]>limit){excess+=hist[i]-limit;hist[i]=limit}
  const share=Math.floor(excess/256),remainder=excess-share*256;
  for(let i=0;i<256;i++)hist[i]+=share+(i<remainder?1:0);
  const map=new Uint8Array(256);let sum=0,first=-1;
  for(let i=0;i<256;i++){sum+=hist[i];if(first<0&&sum>0)first=sum;map[i]=Math.max(0,Math.min(255,Math.round((sum-first)*255/Math.max(1,count-first))))}
  maps[ty*tilesX+tx]=map;
 }
 return {maps,tilesX,tilesY,tileW,tileH};
}
function processNightVisionFrame(){
 const video=$("preview"),canvas=$("nightVisionCanvas");
 if(!nightVisionActive||!video||!canvas)return;
 const now=performance.now();
 if(now-nightVisionLastFrame>=100&&video.readyState>=2&&video.videoWidth&&video.videoHeight){
  nightVisionLastFrame=now;
  const scale=Math.min(1,400/video.videoWidth),w=Math.max(2,Math.round(video.videoWidth*scale)),h=Math.max(2,Math.round(video.videoHeight*scale));
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  try{
   ctx.drawImage(video,0,0,w,h);
   const frame=ctx.getImageData(0,0,w,h),d=frame.data,luma=new Uint8Array(w*h);let total=0;
   for(let p=0,j=0;p<d.length;p+=4,j++){
    const y=Math.max(0,Math.min(255,Math.round(.2126*d[p]+.7152*d[p+1]+.0722*d[p+2])));
    luma[j]=y;total+=y;
   }
   const mean=total/luma.length,gamma=Math.max(.78,Math.min(1.55,1+(82-mean)/185));
   const clahe=buildClaheMaps(luma,w,h),{maps,tilesX,tilesY,tileW,tileH}=clahe;
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,oldY=luma[i],gx=Math.max(0,Math.min(tilesX-1,(x+.5)/tileW-.5)),gy=Math.max(0,Math.min(tilesY-1,(y+.5)/tileH-.5));
    const ax=Math.floor(gx),ay=Math.floor(gy),bx=Math.min(tilesX-1,ax+1),by=Math.min(tilesY-1,ay+1),fx=gx-ax,fy=gy-ay,v=oldY;
    const a=maps[ay*tilesX+ax][v]*(1-fx)+maps[ay*tilesX+bx][v]*fx,b=maps[by*tilesX+ax][v]*(1-fx)+maps[by*tilesX+bx][v]*fx;
    const local=a*(1-fy)+b*fy,g=Math.pow(oldY/255,gamma)*255;
    const newY=Math.max(0,Math.min(238,Math.round(g*.58+local*.42)));
    const gain=oldY>3?newY/oldY:0;
    const p=i*4;
    d[p]=Math.min(255,Math.round(d[p]*gain));d[p+1]=Math.min(255,Math.round(d[p+1]*gain));d[p+2]=Math.min(255,Math.round(d[p+2]*gain));
   }
   ctx.putImageData(frame,0,0);
  }catch(e){canvas.hidden=true;return}
 }
 nightVisionRaf=requestAnimationFrame(processNightVisionFrame);
}
function startNightVisionProcessing(){
 stopNightVisionProcessing();
 nightVisionRaf=requestAnimationFrame(processNightVisionFrame);
}
function measureVideoBrightness(){
 const video=$("preview");
 if(video.readyState<2||!video.videoWidth||!video.videoHeight)return null;
 try{
  const canvas=measureVideoBrightness.canvas||(measureVideoBrightness.canvas=document.createElement("canvas"));
  canvas.width=32;canvas.height=18;
  const context=canvas.getContext("2d",{willReadFrequently:true});
  context.drawImage(video,0,0,32,18);
  const pixels=context.getImageData(0,0,32,18).data;let total=0,count=0;
  for(let i=0;i<pixels.length;i+=4){total+=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];count++}
  return total/count;
 }catch{return null}
}
function evaluateNightVision(){
 if(nightVisionMode==="off"){setNightVision(false);return}
 if(nightVisionMode==="manual"){setNightVision(nightVisionManual);return}
 const brightness=measureVideoBrightness();if(brightness===null)return;
 if(brightness<48)nightVisionActive=true;else if(brightness>68)nightVisionActive=false;
 setNightVision(nightVisionActive);
}
function configureNightVision(value){
 nightVisionMode=value;
 $("cameraNightMode").value=nightVisionMode;$("parentNightMode").value=nightVisionMode;
 if(nightVisionMode==="off"){nightVisionManual=false;setNightVision(false)}
 else if(nightVisionMode==="manual"){nightVisionManual=nightVisionActive;setNightVision(nightVisionManual)}
 else evaluateNightVision();
}
function toggleNightVision(){
 if(nightVisionMode==="auto"){nightVisionMode="manual";nightVisionManual=!nightVisionActive}
 else if(nightVisionMode==="manual"){nightVisionManual=!nightVisionManual}
 else{nightVisionMode="manual";nightVisionManual=true}
 $("cameraNightMode").value=nightVisionMode;$("parentNightMode").value=nightVisionMode;
 setNightVision(nightVisionManual);
}
function initNightVision(){
 for(const id of ["cameraNightMode","parentNightMode"])$(id).addEventListener("change",event=>configureNightVision(event.target.value));
 for(const id of ["cameraNightBtn","parentNightBtn"])$(id).addEventListener("click",toggleNightVision);
 $("cameraNightMode").value="auto";$("parentNightMode").value="auto";
 evaluateNightVision();
 if(nightVisionTimer)clearInterval(nightVisionTimer);
 nightVisionTimer=setInterval(evaluateNightVision,2000);
}
function connectionLabel(state){return ({new:"Ожидает сопряжения",checking:"Проверяет связь",connecting:"Устанавливает связь",connected:"Подключено",completed:"Связь установлена",disconnected:"Связь прервана",failed:"Не удалось подключиться",closed:"Отключено"})[state]||"Ожидание подключения"}
function updateState(){
 const camera=(role==="camera"?stream?.getVideoTracks()[0]:remoteStream?.getVideoTracks()[0]),audio=(role==="camera"?stream?.getAudioTracks()[0]:remoteStream?.getAudioTracks()[0]);
 $("cameraState").textContent=camera?(camera.enabled?"Активна":"Выключена"):"Не запущена";
 $("microphoneState").textContent=audio?(audio.enabled?"Включён":"Выключен"):"Не запущен";
 const rtc=meteredRemote?.state==="connected"?"connected":(pc?.connectionState||"new"),ice=meteredRemote?.state||pc?.iceConnectionState||"new";
 $("connectionState").textContent=pc?connectionLabel(rtc):"Не подключено";
 $("networkState").textContent=pc?connectionLabel(ice):"Ожидание подключения";
 if($("rtcState"))$("rtcState").textContent=pc?connectionLabel(rtc):"Не подключено";
 if($("telemetryPulse"))$("telemetryPulse").style.background=rtc==="connected"?"#62bd91":rtc==="connecting"?"#e5b66b":"#b9b4c6";
 $("parentMicLabel").textContent="Микрофон родителя: "+(parentMicEnabled?"вкл.":"выкл.");
}
function setControlChannel(channel){
 controlChannel=channel;
 channel.onopen=()=>{$("remoteFlipBtn").disabled=false;$("micBtn").disabled=false;status("Канал управления готов. Соединение установлено.")};
 channel.onclose=()=>{$("remoteFlipBtn").disabled=true;status("Канал управления закрыт.")};
 channel.onmessage=async event=>{
  let msg;try{msg=JSON.parse(event.data)}catch{return}
  if(role!=="camera")return;
  if(msg.type==="flip")await switchCamera();
  if(msg.type==="quality")await setQuality(msg.value);
  if(msg.type==="mic")toggleMic(msg.enabled);
  if(msg.type==="torch")await setTorch(msg.enabled);
 };
}
function sendCommand(data){if(meteredPeer?.state==="joined"){meteredPeer.send(data).catch(e=>status("Не удалось отправить команду: "+e.message));return true}if(controlChannel?.readyState==="open"){controlChannel.send(JSON.stringify(data));return true}status("Канал управления ещё не готов.");return false}
function ensureRemoteAudio(){
 let audio=$("remoteAudio");
 if(!audio){
  audio=document.createElement("audio");audio.id="remoteAudio";audio.autoplay=true;
  audio.playsInline=true;audio.setAttribute("playsinline","");document.body.appendChild(audio);
 }
 return audio;
}
function attachMeteredTrack(track,streams=[]){
 if(!track)return;
 if(!remoteStream)remoteStream=new MediaStream();
 if(!remoteStream.getTracks().some(t=>t.id===track.id))remoteStream.addTrack(track);
 if(role==="parent"&&track.kind==="video"){
  const source=(streams||[]).find(s=>s?.getVideoTracks?.().some(t=>t.id===track.id))||new MediaStream([track]);
  const video=$("preview");
  video.playsInline=true;video.setAttribute("playsinline","");video.setAttribute("webkit-playsinline","");
  video.muted=true;
  if(video.srcObject!==source)video.srcObject=source;
  const playVideo=()=>{
   if(track.readyState!=="live")return;
   video.play().then(()=>{adaptVideoFrame(video);updateState()})
    .catch(()=>status("Видеотрек получен. Коснитесь окна видео, чтобы разрешить воспроизведение."));
  };
  video.onloadedmetadata=()=>{adaptVideoFrame(video);playVideo()};
  track.onunmute=playVideo;
  track.onended=()=>{
   const live=remoteStream?.getVideoTracks().filter(t=>t.readyState==="live")||[];
   if(!live.length){video.pause();video.srcObject=null;status("Видеотрек завершился. Ожидаем восстановления видеосвязи…")}
   updateState();
  };
  if(!track.muted)playVideo();
 }
 if(track.kind==="audio"){
  const audio=ensureRemoteAudio();
  const audioTracks=remoteStream.getAudioTracks().filter(t=>t.readyState==="live");
  audio.srcObject=new MediaStream(audioTracks);
  audio.volume=1;
  audio.play().catch(()=>status("Звук готов. Коснитесь страницы, чтобы включить воспроизведение."));
  track.onended=()=>{audio.srcObject=new MediaStream(remoteStream.getAudioTracks().filter(t=>t.readyState==="live"));updateState()};
 }
 updateState();
}
function attachRemote(s){
 if(!s)return;
 const incoming=s instanceof MediaStream?s.getTracks():[s];
 incoming.forEach(track=>attachMeteredTrack(track,s instanceof MediaStream?[s]:[]));
}
function setupPeer(){
 pc=new RTCPeerConnection({iceServers:rtcIceServers});
 pc.onconnectionstatechange=()=>{updateState();status(pc.connectionState==="connected"?"Соединение установлено. Оба микрофона выключены — включите нужный вручную.":"Состояние соединения: "+pc.connectionState)};
 pc.oniceconnectionstatechange=updateState;
 pc.ontrack=e=>{attachRemote(e.streams[0]||e.track);if(e.track){e.track.onunmute=()=>attachRemote(e.streams[0]||e.track);e.track.onended=updateState}};
 pc.ondatachannel=e=>setControlChannel(e.channel);
 pc.onicecandidate=e=>{if(e.candidate&&signalSocket?.connected&&signalRoomCode)signalSocket.emit("signal:ice-candidate",{roomCode:signalRoomCode,candidate:e.candidate.toJSON()})};

}
// Metered Publishable key: client-side key with restricted channel permissions.
const METERED_PUBLISHABLE_KEY="pk_live_8999cda1c4c10575b713f8ca4b1902079f661445";
function getMeteredApiKey(){
 if(!/^pk_live_[A-Za-z0-9_-]+$/.test(METERED_PUBLISHABLE_KEY))throw new Error("Не настроен Publishable key Metered.");
 return METERED_PUBLISHABLE_KEY;
}
function createMeteredPeer(){
 if(meteredPeer&&meteredPeer.state!=="closed")return meteredPeer;
 const MeteredPeerClass=window.MeteredPeer?.MeteredPeer;
 if(!MeteredPeerClass)throw new Error("Не загрузился Metered SDK. Проверьте подключение к интернету.");
 meteredPeer=new MeteredPeerClass({apiKey:getMeteredApiKey()});
 meteredRemote=null;
 meteredPeer.on("peer-joined",({peer:remote})=>{
  meteredRemote=remote;
  // A stream-added event fires only once, when its first track arrives.
  // Audio and video may arrive separately, so bind every track independently.
  remote.on("track",({track,streams})=>attachMeteredTrack(track,streams||[]));
  remote.on("stream-added",({stream:incoming})=>attachRemote(incoming));
  remote.on("stream-removed",({stream:removed})=>{
   const removedIds=new Set(removed?.getTracks?.().map(t=>t.id)||[]);
   if(remoteStream){
    remoteStream.getTracks().filter(t=>removedIds.has(t.id)).forEach(t=>remoteStream.removeTrack(t));
   }
   const liveVideo=remoteStream?.getVideoTracks().filter(t=>t.readyState==="live")||[];
   if(!liveVideo.length&&role==="parent"){$("preview").pause();$("preview").srcObject=null}
   const audio=$("remoteAudio");
   if(audio)audio.srcObject=new MediaStream(remoteStream?.getAudioTracks().filter(t=>t.readyState==="live")||[]);
   updateState();
  });
  remote.on("state-change",({to})=>{if(to==="connected"){$("remoteFlipBtn").disabled=false;$("micBtn").disabled=false;status("Соединение установлено. Можно управлять камерой и микрофоном.");}if(to==="closed"){$("remoteFlipBtn").disabled=true;$("micBtn").disabled=true;}updateState();});
  $("remoteFlipBtn").disabled=false;$("micBtn").disabled=false;
  status("Второе устройство найдено. Устанавливаем защищённую видеосвязь…");
  updateState();
 });
 meteredPeer.on("peer-left",()=>{
  meteredRemote=null;remoteStream=null;$("preview").pause();$("preview").srcObject=null;
  const audio=$("remoteAudio");if(audio)audio.srcObject=null;
  $("remoteFlipBtn").disabled=true;$("micBtn").disabled=true;
  status("Второе устройство отключилось.");updateState();
 });
 meteredPeer.on("data",({data})=>{
  if(role!=="camera"||!data||typeof data!=="object")return;
  if(data.type==="flip")switchCamera();
  if(data.type==="quality")setQuality(data.value);
  if(data.type==="mic")toggleMic(data.enabled);
  if(data.type==="torch")setTorch(data.enabled);
 });
 meteredPeer.on("state-change",({to})=>{
  if(to==="reconnecting")status("Восстанавливаем соединение с Metered…");
  if(to==="joined")status("Сервер сопряжения подключён. Ожидаем второе устройство…");
  updateState();
 });
 meteredPeer.on("error",({err})=>status("Ошибка Metered: "+(err?.message||err?.name||"неизвестная ошибка")));
 return meteredPeer;
}
function makeRoomCode(){
 const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789",bytes=new Uint8Array(8);
 crypto.getRandomValues(bytes);
 return Array.from(bytes,b=>alphabet[b%alphabet.length]).join("");
}
async function createSignalRoom(){
 try{
  if(role!=="camera"||!pc||!stream)throw new Error("Сначала запустите детский блок.");
  if(meteredPeer&&meteredPeer.state!=="closed")await meteredPeer.close();
  meteredPeer=null;
  const peer=createMeteredPeer();
  peer.addStream(stream,{role:"camera",label:"Lumi Baby camera"});
  signalRoomCode=makeRoomCode();
  await peer.join("lumi-room-"+signalRoomCode);
  $("signalRoomDisplay").textContent=signalRoomCode;
  status("Код создан. Введите его на родительском мониторе.");
 }catch(error){status("Автоподключение: "+(error?.message||error))}
}
async function joinSignalRoom(){
 try{
  if(role!=="parent"||!pc||!stream)throw new Error("Сначала запустите родительский монитор.");
  const code=$("signalRoomInput").value.trim().toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(!/^[A-HJ-NP-Z2-9]{8}$/.test(code))throw new Error("Введите код из 8 символов с экрана детского блока.");
  if(meteredPeer&&meteredPeer.state!=="closed")await meteredPeer.close();
  meteredPeer=null;
  const peer=createMeteredPeer();
  peer.addStream(stream,{role:"parent",label:"Lumi Baby parent audio"});
  await peer.join("lumi-room-"+code);
  signalRoomCode=code;
  localStorage.setItem("lumi-signal-room",code);
  status("Подключились к комнате. Ожидаем видеосвязь…");
 }catch(error){status("Автоподключение: "+(error?.message||error))}
}
async function startSignalOffer(){
 if(role!=="camera"||!pc||!signalRoomCode||!signalSocket?.connected||signalOfferStarted)return;
 try{
  if(pc.signalingState!=="stable")return;
  signalOfferStarted=true;
  setControlChannel(pc.createDataChannel("lumi-control"));
  await pc.setLocalDescription(await pc.createOffer());
  signalSocket.emit("signal:offer",{roomCode:signalRoomCode,description:pc.localDescription});
  status("Предложение отправлено. Устанавливаем видеосвязь…");
 }catch(error){signalOfferStarted=false;status("Не удалось создать предложение: "+error.message)}
}
async function flushSignalCandidates(){
 if(!pc?.remoteDescription||!pendingIceCandidates.length)return;
 const candidates=pendingIceCandidates.splice(0);
 for(const candidate of candidates){try{await pc.addIceCandidate(candidate)}catch(error){console.warn("Lumi Baby: queued ICE candidate rejected",error)}}
}

async function prepare(){
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error("Браузер не поддерживает доступ к камере/микрофону. Откройте страницу по HTTPS.");
  pc?.close();if(meteredPeer&&meteredPeer.state!=="closed")await meteredPeer.close();meteredPeer=null;meteredRemote=null;remoteStream=null;$("preview").srcObject=null;if(stream)stream.getTracks().forEach(t=>t.stop());setupPeer();
  const constraints=role==="camera"?{video:{facingMode:{ideal:cameraFacing},width:{ideal:1920},height:{ideal:1080}},audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}}:{audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}};
  stream=await navigator.mediaDevices.getUserMedia(constraints);
  stream.getTracks().forEach(t=>{if(t.kind==="audio")t.enabled=false;pc.addTrack(t,stream)});
  if(role==="camera"){ $("preview").srcObject=stream;$("preview").muted=true;$("preview").onloadedmetadata=()=>adaptVideoFrame($("preview"));await $("preview").play().catch(()=>{});refreshTorchControl(); }
  else $("preview").srcObject=null;
  $("startBtn").disabled=true;$("stopBtn").disabled=false;micEnabled=false;parentMicEnabled=false;remoteCameraMicEnabled=false;$("cameraMicLabel").textContent="Микрофон ребёнка: выкл.";$("remoteMicLabel").textContent="Микрофон ребёнка: выкл.";$("parentMicLabel").textContent="Микрофон родителя: выкл.";$("parentMicBtn").disabled=role!=="parent";updateState();status("Устройство готово. Оба микрофона выключены — включите нужный вручную после подключения, чтобы избежать акустической обратной связи.");
 }catch(e){pc?.close();pc=null;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;$("startBtn").disabled=false;$("stopBtn").disabled=true;updateState();status("Не удалось запустить устройство: "+e.message)}
}
function waitIce(){
 if(pc.iceGatheringState==="complete")return Promise.resolve();
 return new Promise(resolve=>{
  let done=false;
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);pc?.removeEventListener("icegatheringstatechange",check);resolve()};
  const check=()=>{if(pc?.iceGatheringState==="complete")finish()};
  const timer=setTimeout(finish,20000);
  pc.addEventListener("icegatheringstatechange",check);
 });
}
async function createData(){
 try{
  if(!pc)throw new Error("Сначала запустите устройство.");
  if(role==="camera"){
   if(pc.signalingState!=="stable")throw new Error("Предложение уже создано. Ожидайте ответ.");
   setControlChannel(pc.createDataChannel("lumi-control"));
   await pc.setLocalDescription(await pc.createOffer());
  }else{
   if(pc.signalingState!=="have-remote-offer")throw new Error("Сначала примените предложение детского блока.");
   await pc.setLocalDescription(await pc.createAnswer());
  }
  status("Подготавливаем данные сопряжения…");await waitIce();
  $("outgoing").value=JSON.stringify(pc.localDescription);
  showQR($("outgoing").value,role==="camera"?"Отсканируйте все QR-фрагменты на родительском мониторе.":"Отсканируйте все QR-фрагменты на детском блоке.");
 }catch(e){status("Ошибка сопряжения: "+e.message)}
}
async function applyData(){
 try{
  if(!pc)throw new Error("Сначала запустите устройство.");
  const d=JSON.parse($("incoming").value.trim());
  if(role==="parent"&&d.type!=="offer")throw new Error("Ожидается предложение от детского блока.");
  if(role==="camera"&&d.type!=="answer")throw new Error("Ожидается ответ родительского монитора.");
  await pc.setRemoteDescription(d);
  status(role==="parent"?"Предложение принято. Формируем ответ…":"Ответ принят. Устанавливаем соединение…");
  if(role==="parent")await createData();
 }catch(e){status("Не удалось применить данные: "+e.message)}
}
function stopQrRotation(){if(qrTimer){clearInterval(qrTimer);qrTimer=null}}
function drawQR(){
 const target=$("qrCode");target.innerHTML="";
 const payload=qrParts.length===1?"LUMI1:"+qrParts[0]:"LUMI2|"+(qrIndex+1)+"|"+qrParts.length+"|"+qrParts[qrIndex];
 const qr=window.qrcode(0,"L");qr.addData(payload,"Byte");qr.make();
 target.innerHTML=qr.createImgTag(6,4);const img=target.querySelector("img");img.alt=qrParts.length===1?"QR-код сопряжения":"QR-фрагмент "+(qrIndex+1);img.style.width="min(320px,78vw)";
 $("qrProgress").textContent=qrParts.length===1?"Один QR-код — наведите камеру второго устройства.":"Автоматическая передача: фрагмент "+(qrIndex+1)+" из "+qrParts.length;
 $("qrPrevBtn").hidden=qrParts.length===1||!!qrTimer;$("qrNextBtn").hidden=qrParts.length===1||!!qrTimer;
 $("qrPrevBtn").disabled=qrIndex===0;$("qrNextBtn").disabled=qrIndex===qrParts.length-1;
}
function showQR(value,caption){
 try{
  stopQrRotation();
  if(!window.qrcode||!window.LZString)throw new Error("QR-библиотеки не загрузились.");
  const packed="LUMI1:"+LZString.compressToEncodedURIComponent(value);
  // First try one QR. Keep the physical modules large enough for reliable phone-camera scanning.
  let singleQr=false;
  try{
   const test=window.qrcode(0,"L");test.addData(packed,"Byte");test.make();
   singleQr=test.getModuleCount()<=57;
  }catch(e){
   // The QR library throws when the complete SDP exceeds the maximum QR capacity.
   singleQr=false;
  }
  if(singleQr)qrParts=[packed.slice(6)];
  else{
   // Dense SDP payloads are sent as a hands-free rotating sequence.
   const chunkSize=650;qrParts=[];
   for(let i=0;i<packed.length;i+=chunkSize)qrParts.push(packed.slice(i,i+chunkSize));
  }
  qrIndex=0;$("qrPanel").hidden=false;$("qrCaption").textContent=caption;drawQR();
  if(qrParts.length>1){
   qrTimer=setInterval(()=>{qrIndex=(qrIndex+1)%qrParts.length;drawQR()},1700);
   $("qrProgress").textContent="Автоматическая передача: фрагмент 1 из "+qrParts.length;
   $("qrPrevBtn").hidden=true;$("qrNextBtn").hidden=true;
   status("Данные передаются автоматически: "+qrParts.length+" QR-фрагментов. Просто наведите камеру второго устройства.");
  }else status("Готов один QR-код сопряжения. Наведите на него камеру второго устройства.");
 }catch(e){stopQrRotation();status("Ошибка QR: "+e.message)}
}
async function scanQR(){
 if(!window.jsQR){status("Сканер QR не загрузился.");return}
 $("scanPanel").hidden=false;$("scanBtn").disabled=true;receivedParts={};
 const video=$("scanVideo");
 try{
  if(role==="camera"){
   if(!stream?.getVideoTracks().length)throw new Error("Сначала запустите детский блок.");
   video.srcObject=stream;
  }else{scanStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});video.srcObject=scanStream}
  await video.play();const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});let last="",lastAt=0,lastScanAt=0;
  const tick=()=>{if($("scanPanel").hidden)return;if(video.readyState>=2&&Date.now()-lastScanAt>=120){
   lastScanAt=Date.now();
   const scale=Math.min(1,720/video.videoWidth),w=Math.max(2,Math.round(video.videoWidth*scale)),h=Math.max(2,Math.round(video.videoHeight*scale));
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   ctx.drawImage(video,0,0,w,h);
   const frame=ctx.getImageData(0,0,w,h),code=jsQR(frame.data,frame.width,frame.height,{inversionAttempts:"attemptBoth"});
   if(code?.data){const raw=code.data,now=Date.now();if(raw!==last||now-lastAt>900){last=raw;lastAt=now;
    if(raw.startsWith("LUMI2|")){const p=raw.split("|"),idx=+p[1],total=+p[2];if(Number.isInteger(idx)&&Number.isInteger(total)&&idx>0&&idx<=total&&total<100){receivedParts[idx]=p.slice(3).join("|");const count=Object.keys(receivedParts).length;$("scanCaption").textContent="Получено "+count+" из "+total+" QR-фрагментов. Коды переключаются автоматически — держите камеру наведённой.";
     if(count===total){let packed="";for(let k=1;k<=total;k++){if(!receivedParts[k])return;packed+=receivedParts[k]}const decoded=packed.startsWith("LUMI1:")?LZString.decompressFromEncodedURIComponent(packed.slice(6)):null;if(decoded){finishScan(decoded);return}}
    }}else if(raw.startsWith("LUMI1:")){const decoded=LZString.decompressFromEncodedURIComponent(raw.slice(6));if(decoded){finishScan(decoded);return}}
   }}
  }scanFrame=requestAnimationFrame(tick)};
  $("scanCaption").textContent="Наведите камеру на QR-код. Если фрагментов несколько, они будут сменяться автоматически.";scanFrame=requestAnimationFrame(tick);status("Сканирование QR-кода…");
 }catch(e){closeScanner();status("Не удалось запустить сканер: "+e.message)}
}
async function finishScan(value){closeScanner();$("incoming").value=value;await applyData()}
function closeScanner(){if(scanFrame)cancelAnimationFrame(scanFrame);scanFrame=null;if(scanStream)scanStream.getTracks().forEach(t=>t.stop());scanStream=null;$("scanVideo").srcObject=null;$("scanPanel").hidden=true;$("scanBtn").disabled=false}
function refreshTorchControl(){
 const button=$("torchBtn"),track=stream?.getVideoTracks()[0];let caps=null;
 try{caps=track?.getCapabilities?.()||null}catch(e){}
 const supported=!!(caps&&caps.torch===true);
 if(button)button.hidden=!supported;
 if(!supported){torchEnabled=false;if(button)button.setAttribute("aria-pressed","false")}
 return supported;
}
function waitForVideoDimensions(video){
 return new Promise(resolve=>{
  let done=false;const timer=setTimeout(finish,1500);
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);video.removeEventListener("loadedmetadata",finish);video.removeEventListener("resize",finish);requestAnimationFrame(()=>requestAnimationFrame(()=>{adaptVideoFrame(video);resolve()}))};
  video.addEventListener("loadedmetadata",finish,{once:true});video.addEventListener("resize",finish,{once:true});
  if(video.readyState>=1&&video.videoWidth&&video.videoHeight)finish();
 });
}
async function switchCamera(){
 if(role!=="camera"||!stream)return;
 const next=cameraFacing==="environment"?"user":"environment",video=$("preview");
 try{
  const fresh=await navigator.mediaDevices.getUserMedia({video:{facingMode:{exact:next},width:{ideal:1280},height:{ideal:720}},audio:false});
  const track=fresh.getVideoTracks()[0],old=stream.getVideoTracks()[0],sender=pc?.getSenders().find(s=>s.track===old);
  if(!track)throw new Error("Новая камера не вернула видеопоток.");
  track.enabled=true;if(sender)await sender.replaceTrack(track);
  video.pause();video.srcObject=null;stream.removeTrack(old);old.stop();stream.addTrack(track);cameraFacing=next;
  video.classList.remove("portrait","landscape");const frame=video.closest(".local-video-frame");if(frame){frame.classList.remove("portrait","landscape");frame.style.aspectRatio="16 / 9";frame.style.height="auto"}
  const canvas=$("nightVisionCanvas");if(canvas){canvas.width=0;canvas.height=0}
  video.srcObject=stream;await video.play().catch(()=>{});await waitForVideoDimensions(video);
  video.onloadedmetadata=()=>adaptVideoFrame(video);video.onresize=()=>adaptVideoFrame(video);adaptVideoFrame(video);refreshTorchControl();
  status(next==="environment"?"Включена основная камера.":"Включена фронтальная камера.");updateState();
 }catch(e){status("Не удалось переключить камеру: "+e.message)}
}
async function setQuality(value){
 if(role!=="camera"||!stream)return;
 const map={low:{width:854,height:480,frameRate:20},medium:{width:1280,height:720,frameRate:24},high:{width:1920,height:1080,frameRate:30}},c=map[value]||map.medium;
 try{await stream.getVideoTracks()[0].applyConstraints({width:{ideal:c.width},height:{ideal:c.height},frameRate:{ideal:c.frameRate,max:c.frameRate}});status("Настройки качества применены.");}catch(e){status("Браузер не поддержал выбранное качество: "+e.message)}
}
function toggleParentMic(){if(role!=="parent"||!stream)return;const track=stream.getAudioTracks()[0];if(!track)return;parentMicEnabled=!track.enabled;track.enabled=parentMicEnabled;updateState();status(parentMicEnabled?"Микрофон родителя включён.":"Микрофон родителя выключен.");}
function toggleMic(force,remote=false){
 if(remote){return sendCommand({type:"mic",enabled:!!force})}
 if(!stream)return;const t=stream.getAudioTracks()[0];if(!t)return;
 micEnabled=typeof force==="boolean"?force:!t.enabled;t.enabled=micEnabled;
 $("cameraMicLabel").textContent="Микрофон ребёнка: "+(micEnabled?"вкл.":"выкл.");updateState()
}
async function setTorch(enabled){
 const track=stream?.getVideoTracks()[0];if(!track){status("Камера не запущена.");return}
 try{
  let caps=null;try{caps=track.getCapabilities?.()||null}catch(e){}
  if(caps&&caps.torch!==true)throw new Error("Фонарик не поддерживается текущей камерой.");
  await track.applyConstraints({advanced:[{torch:!!enabled}]});
  torchEnabled=!!enabled;$("torchLabel").textContent=torchEnabled?"Выключить фонарик":"Фонарик";$("torchBtn").setAttribute("aria-pressed",String(torchEnabled));
 }catch(e){torchEnabled=false;$("torchBtn").setAttribute("aria-pressed","false");status("Не удалось управлять фонариком: "+e.message);refreshTorchControl()}
}
async function shareData(){if(!$("outgoing").value)return status("Сначала создайте данные сопряжения.");try{if(navigator.share)await navigator.share({title:"Lumi Baby connection",text:$("outgoing").value});else await copyData()}catch(e){if(e.name!=="AbortError")status("Не удалось поделиться: "+e.message)}}
async function copyData(){try{await navigator.clipboard.writeText($("outgoing").value);status("Данные скопированы.")}catch(e){status("Копирование недоступно. Выделите данные вручную.")}}
function stop(){
 stopQrRotation();setScreenDim(false);closeScanner();$("qrPanel").hidden=true;
 nightVisionManual=false;setNightVision(false);
 if(signalHeartbeatTimer){clearInterval(signalHeartbeatTimer);signalHeartbeatTimer=null}if(signalSocket){try{signalSocket.emit("room:leave")}catch{}signalSocket.disconnect();signalSocket=null}if(meteredPeer&&meteredPeer.state!=="closed"){meteredPeer.close().catch(()=>{});}meteredPeer=null;meteredRemote=null;signalRoomCode="";pendingIceCandidates=[];signalOfferStarted=false;
 pc?.close();pc=null;controlChannel=null;
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;remoteStream=null;$("preview").srcObject=null;const audio=$("remoteAudio");if(audio)audio.srcObject=null;
 $("startBtn").disabled=false;$("stopBtn").disabled=true;$("remoteFlipBtn").disabled=true;$("micBtn").disabled=true;$("parentMicBtn").disabled=true;$("torchBtn").hidden=true;
 $("incoming").value="";$("outgoing").value="";updateState();status("Устройство остановлено.");
}
document.querySelectorAll("[data-role]").forEach(b=>b.addEventListener("click",()=>{stop();setRole(b.dataset.role)}));
$("themeBtn").onclick=()=>{const dark=document.body.classList.toggle("dark");if(nightWasDark!==null)nightWasDark=dark;$("themeIcon").innerHTML=dark?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>':'<path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z"/><path d="m17.5 3 .7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7.7-2.1Z"/>'};
$("startBtn").onclick=prepare;$("stopBtn").onclick=stop;$("createQrBtn").onclick=createData;$("scanBtn").onclick=scanQR;$("autoCreateRoomBtn").onclick=createSignalRoom;$("autoJoinBtn").onclick=joinSignalRoom;$("meteredApiKey").value=localStorage.getItem("lumi-metered-key")||"";$("meteredApiKey").addEventListener("change",()=>{const v=$("meteredApiKey").value.trim();if(v)localStorage.setItem("lumi-metered-key",v);else localStorage.removeItem("lumi-metered-key")});$("signalRoomInput").value=localStorage.getItem("lumi-signal-room")||"";
$("createBtn").onclick=createData;$("applyBtn").onclick=applyData;$("shareBtn").onclick=shareData;$("copyBtn").onclick=copyData;
$("qrPrevBtn").onclick=()=>{stopQrRotation();if(qrIndex>0){qrIndex--;drawQR()}};$("qrNextBtn").onclick=()=>{stopQrRotation();if(qrIndex<qrParts.length-1){qrIndex++;drawQR()}};
$("cancelScanBtn").onclick=closeScanner;$("flipBtn").onclick=switchCamera;$("qualitySelect").onchange=e=>setQuality(e.target.value);
$("parentMicBtn").onclick=toggleParentMic;
$("screenDimBtn").onclick=()=>setScreenDim(!screenDimmed);$("screenDimOverlay").onclick=()=>setScreenDim(false);
$("remoteFlipBtn").onclick=()=>sendCommand({type:"flip"});$("remoteQuality").onchange=e=>sendCommand({type:"quality",value:e.target.value});$("micBtn").onclick=()=>{remoteCameraMicEnabled=!remoteCameraMicEnabled;$("remoteMicLabel").textContent="Микрофон ребёнка: "+(remoteCameraMicEnabled?"вкл.":"выкл.");sendCommand({type:"mic",enabled:remoteCameraMicEnabled})};$("cameraMicBtn").onclick=()=>toggleMic();
$("torchBtn").onclick=()=>setTorch(!torchEnabled);




const preview=$("preview"),videoFrame=preview.parentElement;
const pipButton=$("pipBtn");
async function togglePiP(){
 if(role!=="parent"){status("PiP доступен в режиме «Родительский монитор».");return}
 const active=getPreviewStream();
 if(!active?.getVideoTracks().some(t=>t.readyState==="live")||preview.readyState<2){
  status("Сначала подключите детский блок и дождитесь видео.");return;
 }
 try{
  preview.playsInline=true;
  preview.setAttribute("playsinline","");
  preview.setAttribute("webkit-playsinline","");
  if(document.pictureInPictureElement===preview){
   if(typeof document.exitPictureInPicture==="function")await document.exitPictureInPicture();
   return;
  }
  if(typeof preview.webkitSetPresentationMode==="function"){
   preview.webkitSetPresentationMode(preview.webkitPresentationMode==="picture-in-picture"?"inline":"picture-in-picture");
   return;
  }
  if(typeof preview.requestPictureInPicture==="function"){
   await preview.requestPictureInPicture();return;
  }
  status("Этот браузер не поддерживает режим «Картинка в картинке».");
 }catch(e){status("Не удалось включить PiP: "+(e?.message||"браузер отклонил запрос"))}
}
pipButton.addEventListener("click",togglePiP);
preview.addEventListener("enterpictureinpicture",()=>status("Видео открыто в режиме «Картинка в картинке»."));
preview.addEventListener("leavepictureinpicture",()=>status("Режим «Картинка в картинке» закрыт."));
preview.addEventListener("webkitpresentationmodechanged",()=>{
 if(preview.webkitPresentationMode==="picture-in-picture")status("Видео открыто в режиме «Картинка в картинке».");
 else if(preview.webkitPresentationMode==="inline")status("Режим «Картинка в картинке» закрыт.");
});
let fullscreenRecoveryTimers=[];
function clearFullscreenRecovery(){fullscreenRecoveryTimers.forEach(clearTimeout);fullscreenRecoveryTimers=[]}
function getPreviewStream(){
 // The camera role previews its own camera stream; the parent role previews
 // the remote camera stream. remoteStream may be audio-only on the camera role.
 return role==="camera"?stream:remoteStream;
}
async function recoverVideoAfterFullscreen(){
 clearFullscreenRecovery();
 const delays=[0,180,500,1000];
 delays.forEach(delay=>fullscreenRecoveryTimers.push(setTimeout(async()=>{
  if(document.fullscreenElement||document.webkitFullscreenElement)return;
  const active=getPreviewStream();
  if(!active)return;
  const videoTracks=active.getVideoTracks().filter(t=>t.readyState==="live");
  if(!videoTracks.length)return;
  // Safari may detach or pause the <video> when leaving native iOS fullscreen.
  // Restore only the correct role-specific stream; never attach the parent's
  // audio-only stream to the child camera preview.
  if(preview.srcObject!==active)preview.srcObject=active;
  preview.playsInline=true;
  preview.setAttribute("playsinline","");
  preview.setAttribute("webkit-playsinline","");
  preview.muted=role==="camera";
  try{if(preview.paused||preview.readyState<2)await preview.play()}
  catch(e){status("Видео готово. Если оно не возобновилось, коснитесь окна видео один раз.")}
  adaptVideoFrame(preview);updateState();
 },delay)));
}
document.addEventListener("fullscreenchange",recoverVideoAfterFullscreen);
document.addEventListener("webkitfullscreenchange",recoverVideoAfterFullscreen);
preview.addEventListener("webkitendfullscreen",recoverVideoAfterFullscreen);
preview.addEventListener("webkitbeginfullscreen",clearFullscreenRecovery);
preview.addEventListener("webkitpresentationmodechanged",()=>{if(preview.webkitPresentationMode==="inline")recoverVideoAfterFullscreen()});
document.addEventListener("visibilitychange",()=>{if(!document.hidden)recoverVideoAfterFullscreen()});
preview.addEventListener("loadedmetadata",()=>adaptVideoFrame(preview));
preview.addEventListener("playing",updateState);
$("fullscreenBtn").onclick=async()=>{try{
 if(document.fullscreenElement||document.webkitFullscreenElement){
  if(document.exitFullscreen)await document.exitFullscreen();else if(document.webkitExitFullscreen)document.webkitExitFullscreen();
  recoverVideoAfterFullscreen();
 }else{
  const active=getPreviewStream();
  const liveVideo=active?.getVideoTracks().some(t=>t.readyState==="live");
  if(!liveVideo||preview.readyState<1){status(role==="parent"?"Видео пока не подключено. Запустите детский блок на втором устройстве и выполните сопряжение.":"Сначала запустите камеру детского блока.");return}
  if(preview.webkitEnterFullscreen){preview.webkitEnterFullscreen()}
  else if(videoFrame.requestFullscreen)await videoFrame.requestFullscreen();
 else if(videoFrame.webkitRequestFullscreen)videoFrame.webkitRequestFullscreen();
 else status("Полноэкранный режим не поддерживается этим браузером.");
 }
 }catch(e){status("Не удалось открыть полноэкранный режим: "+e.message)}
};
setRole(role);updateState();initNightVision();
})();