(() => {
"use strict";
const $ = id => document.getElementById(id);
let role=localStorage.getItem("lumi-role")||"parent",transportMode=localStorage.getItem("lumi-transport")||"direct",pc=null,stream=null,remoteStream=null,scanStream=null,scanFrame=null,controlChannel=null,qrParts=[],qrIndex=0,qrTimer=null,receivedParts={},cameraFacing="environment",micEnabled=false,parentMicEnabled=false,remoteCameraMicEnabled=false,torchEnabled=false,screenDimmed=false,reconnectTimer=null,manualStop=false,nightVisionMode="off",nightVisionManual=false,nightVisionActive=false,nightVisionTimer=null,signalClient=null,signalChannel=null,pairCode=null,pairExpiresAt=0,pairExpiryTimer=null,offerSent=false,pendingRemoteCandidates=[],cloudflareSessionId=null,cloudflareRoomCreated=false,cloudflarePaired=false;
const SESSION_KEY="lumi-v1-session";
const status=message=>{$("status").textContent=message};
function saveRole(){try{localStorage.setItem("lumi-role",role);localStorage.setItem(SESSION_KEY,JSON.stringify({role,savedAt:Date.now()}))}catch{}}
function setRole(next){
 setScreenDim(false);$("screenDimBtn").hidden=next!=="camera";
 role=next;saveRole();
 document.querySelectorAll("[data-role]").forEach(b=>b.classList.toggle("active",b.dataset.role===role));
 $("roleTitle").textContent=role==="camera"?"Детский блок":"Родительский монитор";
 $("videoTitle").textContent=role==="camera"?"Предпросмотр камеры":"Видео с детского блока";
 $("roleHelp").textContent=role==="camera"?"Запустите камеру, затем создайте временный код подключения.":"Запустите монитор, введите код с детского блока и подключитесь.";
 $("pairHelp").textContent=role==="camera"?"Создайте код на этом устройстве. Он будет действовать 5 минут.":"Введите временный код, показанный на детском устройстве.";
 $("createCodeBtn").hidden=role!=="camera";$("childCodePanel").hidden=role!=="camera";$("parentCodePanel").hidden=role!=="parent";$("cameraControls").hidden=role!=="camera";$("parentControls").hidden=role!=="parent";
 $("preview").muted=role==="camera";$("preview").srcObject=null;$("torchBtn").hidden=role!=="camera"||!stream;$("torchBtn").disabled=!stream;
}
function adaptVideoFrame(video){const frame=video?.closest(".local-video-frame");if(!frame)return;const w=video.videoWidth||0,h=video.videoHeight||0;const portrait=w>0&&h>0&&h>w;frame.classList.toggle("portrait",portrait);frame.classList.toggle("landscape",w>0&&h>0&&!portrait);frame.style.width="100%";frame.style.height="auto";frame.style.minHeight=portrait?"0":"190px";frame.style.aspectRatio=w>0&&h>0?`${w} / ${h}`:"16 / 9";video.style.display="block";video.style.visibility="visible";video.style.opacity="1";}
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
 nightVisionMode="off";nightVisionManual=false;setNightVision(false);
 $("cameraNightMode").value="off";$("parentNightMode").value="off";
 evaluateNightVision();
 if(nightVisionTimer)clearInterval(nightVisionTimer);
 nightVisionTimer=setInterval(evaluateNightVision,2000);
}
function connectionLabel(state){return ({new:"Ожидает сопряжения",checking:"Проверяет связь",connecting:"Устанавливает связь",connected:"Подключено",completed:"Связь установлена",disconnected:"Связь прервана",failed:"Не удалось подключиться",closed:"Отключено"})[state]||"Ожидание подключения"}
function updateState(){
 const camera=(role==="camera"?stream?.getVideoTracks()[0]:remoteStream?.getVideoTracks()[0]),audio=(role==="camera"?stream?.getAudioTracks()[0]:remoteStream?.getAudioTracks()[0]);
 $("cameraState").textContent=camera?(camera.enabled?"Активна":"Выключена"):"Не запущена";
 $("microphoneState").textContent=audio?(audio.enabled?"Включён":"Выключен"):"Не запущен";
 const rtc=pc?.connectionState||"new",ice=pc?.iceConnectionState||"new";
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
function sendCommand(data){if(controlChannel?.readyState==="open"){controlChannel.send(JSON.stringify(data));return true}status("Канал управления ещё не готов.");return false}
function attachRemote(s){
 if(!s)return;
 if(!remoteStream)remoteStream=new MediaStream();
 const incoming=s instanceof MediaStream?s.getTracks():[s];
 incoming.forEach(track=>{if(!remoteStream.getTracks().some(t=>t.id===track.id))remoteStream.addTrack(track)});
 // Keep remote audio separate from the preview element. On iOS Safari,
 // an unmuted video element may refuse autoplay and leave the camera view black.
 let audio=$("remoteAudio");
 if(!audio){
  audio=document.createElement("audio");audio.id="remoteAudio";audio.autoplay=true;
  audio.playsInline=true;audio.setAttribute("playsinline","");document.body.appendChild(audio);
 }
 const audioTracks=remoteStream.getAudioTracks().filter(t=>t.readyState==="live");
 audio.srcObject=new MediaStream(audioTracks);
 audio.volume=1;
 audio.play().catch(()=>status("Звук готов. Коснитесь страницы, чтобы включить воспроизведение."));
 if(role==="parent"){
  const video=$("preview");
  video.playsInline=true;video.setAttribute("playsinline","");video.setAttribute("webkit-playsinline","");
  video.muted=true;
  const videoTracks=remoteStream.getVideoTracks().filter(t=>t.readyState==="live");
  if(videoTracks.length){
   const videoOnly=new MediaStream(videoTracks);
   if(!(video.srcObject instanceof MediaStream)||video.srcObject.getVideoTracks().map(t=>t.id).join(",")!==videoTracks.map(t=>t.id).join(","))video.srcObject=videoOnly;
   video.onloadedmetadata=()=>adaptVideoFrame(video);
   video.play().then(()=>{adaptVideoFrame(video);updateState()}).catch(()=>status("Видео получено. Коснитесь окна видео, чтобы запустить воспроизведение."));
  }
 }
}
function setupPeer(){
 pc=new RTCPeerConnection({iceServers:[]});
 pc.onconnectionstatechange=()=>{updateState();if(pc?.connectionState==="connected"){pairingCompleted();status("Соединение установлено напрямую. Оба микрофона выключены — включите нужный вручную.")}else status("Состояние соединения: "+pc.connectionState)};
 pc.onicecandidate=event=>{if(event.candidate&&signalClient&&signalChannel&&pc?.connectionState!=="connected")publishSignal({type:"ice-candidate",candidate:event.candidate.toJSON?event.candidate.toJSON():event.candidate}).catch(e=>status("Не удалось передать ICE-кандидат: "+e.message))};
 pc.oniceconnectionstatechange=updateState;
 pc.ontrack=e=>{attachRemote(e.streams[0]||e.track);if(e.track){e.track.onunmute=()=>attachRemote(e.streams[0]||e.track);e.track.onended=updateState}};
 pc.ondatachannel=e=>setControlChannel(e.channel);
}
async function prepare(){
 try{
  manualStop=false;
  if(!navigator.mediaDevices?.getUserMedia)throw new Error("Браузер не поддерживает доступ к камере/микрофону. Откройте страницу по HTTPS.");
  pc?.close();remoteStream=null;cloudflareSessionId=null;cloudflarePaired=false;$("preview").srcObject=null;if(stream)stream.getTracks().forEach(t=>t.stop());if(transportMode==="direct")setupPeer();
  const constraints=role==="camera"?{video:{facingMode:{ideal:cameraFacing},width:{ideal:1920},height:{ideal:1080}},audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}}:{audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}};
  setNightVision(false);
  stream=await navigator.mediaDevices.getUserMedia(constraints);
  stream.getTracks().forEach(t=>{if(t.kind==="audio")t.enabled=false;if(transportMode==="direct")pc.addTrack(t,stream)});
  if(role==="camera"){const video=$("preview");video.autoplay=true;video.muted=true;video.playsInline=true;video.setAttribute("playsinline","");video.setAttribute("webkit-playsinline","");video.classList.remove("night-vision-active");$("nightVisionCanvas").hidden=true;video.srcObject=stream;adaptVideoFrame(video);await video.play().catch(()=>{});await waitForVideoDimensions(video);await video.play().catch(()=>{});refreshTorchControl(); }
  else $("preview").srcObject=null;
  $("startBtn").disabled=true;$("stopBtn").disabled=false;micEnabled=false;parentMicEnabled=false;remoteCameraMicEnabled=false;$("cameraMicLabel").textContent="Микрофон ребёнка: выкл.";$("remoteMicLabel").textContent="Микрофон ребёнка: выкл.";$("parentMicLabel").textContent="Микрофон родителя: выкл.";$("parentMicBtn").disabled=role!=="parent";updateState();status(role==="camera"?"Камера запущена. Создайте код подключения.":"Монитор запущен. Введите код детского блока.");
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


const CLOUDFLARE_WORKER_URL="https://lumi-baby-sfu-preview.rmasinev24.workers.dev";
function setTransportMode(mode){
 if(!["direct","cloudflare"].includes(mode))return;
 if(pc||stream){status("Сначала остановите устройство, затем смените способ подключения.");return}
 transportMode=mode;try{localStorage.setItem("lumi-transport",mode)}catch{}
 $("transportDirectBtn").classList.toggle("active",mode==="direct");
 $("transportCloudflareBtn").classList.toggle("active",mode==="cloudflare");
 $("transportDirectBtn").setAttribute("aria-pressed",String(mode==="direct"));
 $("transportCloudflareBtn").setAttribute("aria-pressed",String(mode==="cloudflare"));
 $("transportHelp").textContent=mode==="direct"
  ?"Прямое соединение: Metered обменивает код, SDP и ICE. Видео и звук идут напрямую между устройствами."
  :"Cloudflare SFU: отдельное соединение через инфраструктуру Cloudflare. Код комнаты остаётся 8-символьным и действует 5 минут. App Secret хранится только на сервере.";
}
async function cloudflareRequest(path,body){
 const response=await fetch(CLOUDFLARE_WORKER_URL+path,{method:"POST",headers:{"Content-Type":"application/json","X-Lumi-Pair-Code":pairCode},body:JSON.stringify(body||{})});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.error)throw new Error(data.error||("Cloudflare Worker: HTTP "+response.status));
 return data;
}
async function createCloudflareRoom(){
 await cloudflareRequest("/api/room/create",{role:"camera"});cloudflareRoomCreated=true;
}
async function joinCloudflareRoom(){
 await cloudflareRequest("/api/room/join",{role:"parent"});
}
async function setupCloudflareMedia(){
 if(!pairCode)throw new Error("Сначала создайте или введите код подключения.");
 const created=await cloudflareRequest("/api/session",{role});
 cloudflareSessionId=created.sessionId;
 const peer=new RTCPeerConnection({iceServers:[]});pc=peer;
 peer.ontrack=event=>{attachRemote(event.streams[0]||event.track);if(event.track){event.track.onunmute=()=>attachRemote(event.streams[0]||event.track);event.track.onended=updateState}if(!cloudflarePaired){cloudflarePaired=true;pairingCompleted();$("transportStatus").textContent="Cloudflare SFU · подключено";status("Второе устройство подключено через Cloudflare.")}};
 peer.onconnectionstatechange=()=>{updateState();if(peer.connectionState==="connected"){ $("transportStatus").textContent="Cloudflare SFU · ожидание второго устройства";status("Соединение с Cloudflare установлено. Ожидаем второе устройство…")}else if(peer.connectionState==="failed"||peer.connectionState==="disconnected")status("Соединение Cloudflare: "+peer.connectionState)};
 const senders=[];
 for(const track of stream.getTracks()){
  const sender=peer.addTrack(track,stream);senders.push({sender,track});
 }
 const offer=await peer.createOffer();await peer.setLocalDescription(offer);await waitIce();
 const tracks=senders.map(({sender,track})=>{
  const transceiver=peer.getTransceivers().find(t=>t.sender===sender);
  if(!transceiver?.mid)throw new Error("Не удалось определить MID медиадорожки.");
  return {location:"local",mid:transceiver.mid,trackName:role==="camera"?(track.kind==="video"?"camera-video":"camera-audio"):"parent-audio"};
 });
 const published=await cloudflareRequest("/api/publish",{role,sessionDescription:peer.localDescription,tracks});
 if(!published.sessionDescription)throw new Error("Cloudflare не вернул SDP-ответ для публикации.");
 await peer.setRemoteDescription(published.sessionDescription);
 status("Медиа опубликовано в Cloudflare. Ожидаем второе устройство…");
 for(let attempt=0;attempt<60;attempt++){
  if(manualStop||!pc)throw new Error("Подключение остановлено.");
  try{
   const subscribed=await cloudflareRequest("/api/subscribe",{role});
   if(!subscribed.sessionDescription)throw new Error("Cloudflare не вернул SDP-предложение подписки.");
   await peer.setRemoteDescription(subscribed.sessionDescription);
   const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await waitIce();
   await cloudflareRequest("/api/renegotiate",{role,sessionDescription:peer.localDescription});
   status("Cloudflare SFU подключает входящее видео и звук…");
   return;
  }catch(error){
   if(!/not published yet|HTTP 409/i.test(error.message))throw error;
   await new Promise(resolve=>setTimeout(resolve,1000));
  }
 }
 throw new Error("Второе устройство не опубликовало медиа за 60 секунд.");
}

const METERED_PUBLISHABLE_KEY="pk_live_8999cda1c4c10575b713f8ca4b1902079f661445";
const PAIR_CODE_ALPHABET="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PAIR_CODE_TTL_MS=5*60*1000;
function makePairCode(){const bytes=new Uint8Array(8);crypto.getRandomValues(bytes);return Array.from(bytes,b=>PAIR_CODE_ALPHABET[b%PAIR_CODE_ALPHABET.length]).join("")}
async function connectSignalling(code){
 if(signalClient&&signalChannel==="lumi-room-"+code&&signalClient.state==="connected")return;
 await closeSignalling();
 const sdk=window.MeteredPeer;
 if(!sdk?.SignallingClient)throw new Error("Библиотека Metered не загрузилась. Обновите страницу и попробуйте снова.");
 const client=new sdk.SignallingClient({apiKey:METERED_PUBLISHABLE_KEY});
 client.on("message",event=>{if(event?.channel!==("lumi-room-"+code)||event.from===client.peerId)return;handleSignalMessage(event.data).catch(error=>status("Ошибка сопряжения: "+error.message))});
 client.on("disconnected",event=>{if(signalClient===client&&event?.willReconnect)status("Связь с сервером сопряжения прервалась. Переподключаемся…");else if(signalClient===client&&event?.willReconnect===false)status("Потеряна связь с сервером сопряжения. Создайте новый код или подключитесь заново.")});
 await client.connect();await client.subscribe("lumi-room-"+code);signalClient=client;signalChannel="lumi-room-"+code;
}
async function closeSignalling(){const old=signalClient;signalClient=null;signalChannel=null;if(old){try{await old.close()}catch(e){}}}
async function publishSignal(data){if(!signalClient||!signalChannel)throw new Error("Нет активного канала сопряжения.");await signalClient.publish(signalChannel,{...data,session:pairCode})}
function clearPairExpiry(){if(pairExpiryTimer){clearInterval(pairExpiryTimer);pairExpiryTimer=null}}
function updatePairCountdown(){
 const left=Math.max(0,pairExpiresAt-Date.now()),mm=String(Math.floor(left/60000)).padStart(2,"0"),ss=String(Math.floor(left%60000/1000)).padStart(2,"0");
 $("pairCodeTimer").textContent=left>0?"Действует "+mm+":"+ss:"Срок действия кода истёк";if(left<=0)expirePairCode();
}
function expirePairCode(){if(!pairCode||cloudflarePaired||(transportMode==="direct"&&pc?.connectionState==="connected"))return;clearPairExpiry();pairCode=null;offerSent=false;$("pairCodeCard").hidden=true;closeSignalling();status("Время действия кода истекло. Создайте новый код подключения.")}
async function createPairCode(){
 try{if(role!=="camera"||!stream)throw new Error("Сначала запустите детский блок.");await closeSignalling();clearPairExpiry();pendingRemoteCandidates=[];offerSent=false;pairCode=makePairCode();pairExpiresAt=Date.now()+PAIR_CODE_TTL_MS;if(transportMode==="cloudflare"){await createCloudflareRoom();setupCloudflareMedia().catch(e=>status("Ошибка Cloudflare: "+e.message))}else await connectSignalling(pairCode);$("pairCodeDisplay").textContent=pairCode;$("pairCodeCard").hidden=false;updatePairCountdown();pairExpiryTimer=setInterval(updatePairCountdown,1000);status("Код создан. Введите его на родительском устройстве в течение 5 минут.")}
 catch(e){status("Не удалось создать код: "+e.message)}
}
async function connectWithCode(){
 try{if(role!=="parent"||!stream)throw new Error("Сначала запустите родительский монитор.");const code=$("pairCodeInput").value.trim().toUpperCase().replace(/[^A-Z0-9]/g,"");if(code.length!==8)throw new Error("Введите полный 8-символьный код.");$("connectCodeBtn").disabled=true;pendingRemoteCandidates=[];pairCode=code;offerSent=false;if(transportMode==="cloudflare"){await joinCloudflareRoom();status("Код принят. Подключаемся через Cloudflare…");await setupCloudflareMedia()}else{await connectSignalling(code);await publishSignal({type:"parent-join"});status("Код принят. Ожидаем предложение от детского блока…")}}
 catch(e){status("Не удалось подключиться: "+e.message)}
 finally{$("connectCodeBtn").disabled=false}
}
async function sendCameraOffer(){
 if(role!=="camera"||!pc||offerSent)return;offerSent=true;
 try{setControlChannel(pc.createDataChannel("lumi-control"));await pc.setLocalDescription(await pc.createOffer());await publishSignal({type:"offer",description:pc.localDescription});status("Предложение отправлено. Устанавливаем прямое соединение…")}
 catch(e){offerSent=false;status("Не удалось создать предложение: "+e.message)}
}
async function handleSignalMessage(data){
 if(!data||typeof data!=="object"||data.session!==pairCode)return;
 if(data.type==="parent-join"&&role==="camera"){await sendCameraOffer();return}
 if(data.type==="offer"&&role==="parent"){if(!pc||pc.signalingState!=="stable")return;await pc.setRemoteDescription(data.description);await drainRemoteCandidates();const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await publishSignal({type:"answer",description:pc.localDescription});status("Ответ отправлен. Подключаемся к детскому блоку…");return}
 if(data.type==="answer"&&role==="camera"){if(!pc||pc.signalingState!=="have-local-offer")return;await pc.setRemoteDescription(data.description);await drainRemoteCandidates();status("Ответ получен. Устанавливаем прямое соединение…");return}
 if(data.type==="ice-candidate"&&data.candidate){if(!pc)return;if(!pc.remoteDescription){pendingRemoteCandidates.push(data.candidate);return}try{await pc.addIceCandidate(data.candidate)}catch(e){status("Не удалось применить ICE-кандидат: "+e.message)}}
}
async function drainRemoteCandidates(){if(!pc?.remoteDescription)return;const queued=pendingRemoteCandidates.splice(0);for(const candidate of queued){try{await pc.addIceCandidate(candidate)}catch(e){status("Не удалось применить ICE-кандидат: "+e.message)}}}
function pairingCompleted(){clearPairExpiry();$("pairCodeCard").hidden=true;$("pairCodeTimer").textContent="Сопряжение выполнено";$("pairCodeInput").value="";if(transportMode==="direct")closeSignalling()}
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
 const button=$("torchBtn"),track=stream?.getVideoTracks()[0];
 const available=role==="camera"&&!!track&&track.readyState==="live";
 if(button){button.hidden=!available;button.disabled=!available;button.title=available?"Попробовать включить или выключить фонарик камеры":"Сначала запустите камеру";}
 if(!available){torchEnabled=false;if(button)button.setAttribute("aria-pressed","false");$("torchLabel").textContent="Фонарик";}
 return available;
}
function waitForVideoDimensions(video){
 return new Promise(resolve=>{
  let done=false;
  let timer;
  const finish=()=>{if(done)return;done=true;clearTimeout(timer);video.removeEventListener("loadedmetadata",finish);video.removeEventListener("resize",finish);requestAnimationFrame(()=>requestAnimationFrame(()=>{adaptVideoFrame(video);resolve()}))};
  timer=setTimeout(finish,1500);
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
 const track=stream?.getVideoTracks()[0];if(!track||track.readyState!=="live"){status("Камера не запущена.");return}
 try{
  // Some iOS Safari versions omit the torch capability from getCapabilities()
  // even though applyConstraints can still control the rear-camera LED.
  await track.applyConstraints({advanced:[{torch:!!enabled}]});
  torchEnabled=!!enabled;$("torchLabel").textContent=torchEnabled?"Выключить фонарик":"Фонарик";$("torchBtn").setAttribute("aria-pressed",String(torchEnabled));
  status(torchEnabled?"Фонарик включён.":"Фонарик выключен.");
 }catch(e){torchEnabled=false;$("torchBtn").setAttribute("aria-pressed","false");$("torchLabel").textContent="Фонарик";status("Эта камера или браузер не разрешает управление фонариком: "+e.message);refreshTorchControl()}
}
async function shareData(){if(!$("outgoing").value)return status("Сначала создайте данные сопряжения.");try{if(navigator.share)await navigator.share({title:"Lumi Baby connection",text:$("outgoing").value});else await copyData()}catch(e){if(e.name!=="AbortError")status("Не удалось поделиться: "+e.message)}}
async function copyData(){try{await navigator.clipboard.writeText($("outgoing").value);status("Данные скопированы.")}catch(e){status("Копирование недоступно. Выделите данные вручную.")}}
function stop(){
 manualStop=true;stopQrRotation();setScreenDim(false);closeScanner();$("qrPanel").hidden=true;
 nightVisionManual=false;setNightVision(false);
 pc?.close();pc=null;controlChannel=null;clearPairExpiry();if(transportMode==="cloudflare"&&pairCode){cloudflareRequest("/api/room/leave",{role}).catch(()=>{});}cloudflareSessionId=null;cloudflareRoomCreated=false;pairCode=null;offerSent=false;pendingRemoteCandidates=[];closeSignalling();$("pairCodeCard").hidden=true;$("pairCodeInput").value="";$("pairCodeDisplay").textContent="--------";
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;remoteStream=null;$("preview").srcObject=null;const audio=$("remoteAudio");if(audio)audio.srcObject=null;
 $("startBtn").disabled=false;$("stopBtn").disabled=true;$("remoteFlipBtn").disabled=true;$("micBtn").disabled=true;$("parentMicBtn").disabled=true;$("torchBtn").hidden=true;
 $("incoming").value="";$("outgoing").value="";updateState();status("Устройство остановлено.");
}
document.querySelectorAll("[data-role]").forEach(b=>b.addEventListener("click",()=>{stop();setRole(b.dataset.role)}));
$("themeBtn").onclick=()=>{const dark=document.body.classList.toggle("dark");if(nightWasDark!==null)nightWasDark=dark;$("themeIcon").innerHTML=dark?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>':'<path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z"/><path d="m17.5 3 .7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7.7-2.1Z"/>'};
$("startBtn").onclick=prepare;$("stopBtn").onclick=stop;$("createCodeBtn").onclick=createPairCode;$("connectCodeBtn").onclick=connectWithCode;$("transportDirectBtn").onclick=()=>setTransportMode("direct");$("transportCloudflareBtn").onclick=()=>setTransportMode("cloudflare");
$("qrPrevBtn").onclick=()=>{stopQrRotation();if(qrIndex>0){qrIndex--;drawQR()}};$("qrNextBtn").onclick=()=>{stopQrRotation();if(qrIndex<qrParts.length-1){qrIndex++;drawQR()}};
$("cancelScanBtn").onclick=closeScanner;$("flipBtn").onclick=switchCamera;$("qualitySelect").onchange=e=>setQuality(e.target.value);
$("parentMicBtn").onclick=toggleParentMic;
$("screenDimBtn").onclick=()=>setScreenDim(!screenDimmed);$("screenDimOverlay").onclick=()=>setScreenDim(false);
$("remoteFlipBtn").onclick=()=>sendCommand({type:"flip"});$("remoteQuality").onchange=e=>sendCommand({type:"quality",value:e.target.value});$("micBtn").onclick=()=>{remoteCameraMicEnabled=!remoteCameraMicEnabled;$("remoteMicLabel").textContent="Микрофон ребёнка: "+(remoteCameraMicEnabled?"вкл.":"выкл.");sendCommand({type:"mic",enabled:remoteCameraMicEnabled})};$("cameraMicBtn").onclick=()=>toggleMic();
$("torchBtn").onclick=()=>setTorch(!torchEnabled);




const preview=$("preview"),videoFrame=preview.parentElement;
const pipButton=$("pipBtn");
async function togglePiP(){
 const active=getPreviewStream();
 if(!active?.getVideoTracks().some(t=>t.readyState==="live")||preview.readyState<2){
  status(role==="parent"?"Сначала подключите детский блок и дождитесь видео.":"Сначала запустите камеру детского блока.");return;
 }
 try{
  preview.playsInline=true;
  preview.disablePictureInPicture=false;
  preview.setAttribute("playsinline","");
  preview.setAttribute("webkit-playsinline","");
  if(document.pictureInPictureElement===preview){
   if(typeof document.exitPictureInPicture==="function")await document.exitPictureInPicture();
   return;
  }
  // Keep the play request in the tap gesture, then ask WebKit for native PiP.
  const playAttempt=preview.play();
  if(typeof preview.webkitSetPresentationMode==="function"){
   preview.webkitSetPresentationMode(preview.webkitPresentationMode==="picture-in-picture"?"inline":"picture-in-picture");
   if(playAttempt?.catch)playAttempt.catch(()=>{});
   return;
  }
  if(typeof preview.requestPictureInPicture==="function"){
   if(playAttempt?.catch)playAttempt.catch(()=>{});
   await preview.requestPictureInPicture();return;
  }
  if(playAttempt?.catch)playAttempt.catch(()=>{});
  status("Этот браузер не поддерживает PiP для данного видеопотока.");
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
preview.addEventListener("loadeddata",()=>adaptVideoFrame(preview));
preview.addEventListener("resize",()=>adaptVideoFrame(preview));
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
setRole(role);setTransportMode(transportMode);updateState();initNightVision();
})();