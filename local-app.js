(() => {
"use strict";
const $ = id => document.getElementById(id);
let role=localStorage.getItem("lumi-role")||"parent",pc=null,stream=null,remoteStream=null,scanStream=null,scanFrame=null,controlChannel=null,qrParts=[],qrIndex=0,qrTimer=null,receivedParts={},cameraFacing="environment",micEnabled=false,parentMicEnabled=false,remoteCameraMicEnabled=false,torchEnabled=false,screenDimmed=false,reconnectTimer=null,manualStop=false,nightMode="auto",nightManualActive=false,nightAutoActive=false,nightWasDark=null,nightTimer=null;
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
 $("scanBtn").textContent=role==="camera"?"Сканировать ответ родителя":"Сканировать QR детского блока";
 $("preview").muted=role==="camera";$("preview").srcObject=null;
}
function adaptVideoFrame(video){const frame=video?.closest(".local-video-frame");if(!frame)return;const w=video.videoWidth,h=video.videoHeight;if(!w||!h)return;frame.classList.toggle("portrait",h>w);frame.classList.toggle("landscape",w>=h)}
function setScreenDim(value){screenDimmed=!!value;$("screenDimOverlay").hidden=!screenDimmed;$("screenDimLabel").textContent=screenDimmed?"Включить экран":"Затемнить экран";$("screenDimBtn").setAttribute("aria-pressed",String(screenDimmed));}
function setNightActive(value,reason){
 const active=!!value;
 if(active!==document.body.classList.contains("dark")&&active){
  if(nightWasDark===null)nightWasDark=document.body.classList.contains("dark");
  document.body.classList.add("dark");
 }else if(!active&&nightWasDark!==null){
  document.body.classList.toggle("dark",nightWasDark);nightWasDark=null;
 }
 $("preview").parentElement.classList.toggle("night-video",active);$("themeBtn").disabled=active;
 $("nightIndicator").textContent=active?"Ночь":"День";
 $("nightManualBtn").textContent=active?"Выключить ночной режим":"Включить ночной режим";
 $("nightManualBtn").setAttribute("aria-pressed",String(active));
 if(reason)$("nightModeStatus").textContent=reason;
}
function isInsideNightSchedule(now,start,end){
 const current=now.getHours()*60+now.getMinutes(),toMinutes=value=>{const parts=value.split(":").map(Number);return parts[0]*60+parts[1]};
 const from=toMinutes(start),until=toMinutes(end);
 return from===until?false:(from<until?current>=from&&current<until:current>=from||current<until);
}
function evaluateNightMode(){
 if(nightMode==="manual"){setNightActive(nightManualActive,nightManualActive?"Ночной режим включён вручную.":"Дневной режим включён вручную.");return}
 if(nightMode==="schedule"){
  const active=isInsideNightSchedule(new Date(),$("nightStart").value||"21:00",$("nightEnd").value||"08:00");
  setNightActive(active,active?"Ночной режим включён по расписанию.":"Сейчас дневной интервал по расписанию.");return;
 }
 const video=$("preview");
 if(video.readyState<2||!video.videoWidth||!video.videoHeight){
  $("nightModeStatus").textContent="Автоматический режим ожидает изображение с камеры.";
  return;
 }
 try{
  const canvas=evaluateNightMode.canvas||(evaluateNightMode.canvas=document.createElement("canvas"));
  canvas.width=32;canvas.height=18;
  const context=canvas.getContext("2d",{willReadFrequently:true});
  context.drawImage(video,0,0,32,18);
  const pixels=context.getImageData(0,0,32,18).data;
  let total=0,count=0;
  for(let i=0;i<pixels.length;i+=4){total+=(0.2126*pixels[i]+0.7152*pixels[i+1]+0.0722*pixels[i+2]);count++}
  const brightness=total/count;
  if(brightness<48)nightAutoActive=true;
  else if(brightness>68)nightAutoActive=false;
  setNightActive(nightAutoActive,nightAutoActive?"Обнаружена низкая освещённость — ночной режим включён.":"Достаточное освещение — дневной режим.");
 }catch(e){$("nightModeStatus").textContent="Не удалось оценить освещение. Можно выбрать расписание или ручной режим."}
}
function saveNightSettings(){
 try{localStorage.setItem("lumi-night-settings",JSON.stringify({mode:nightMode,manual:nightManualActive,start:$("nightStart").value,end:$("nightEnd").value}))}catch{}
}
function configureNightMode(){
 nightMode=$("nightModeSelect").value;
 $("nightSchedule").hidden=nightMode!=="schedule";
 $("nightManual").hidden=nightMode!=="manual";
 saveNightSettings();evaluateNightMode();
}
function initNightMode(){
 try{
  const saved=JSON.parse(localStorage.getItem("lumi-night-settings")||"null");
  if(saved){nightMode=["auto","schedule","manual"].includes(saved.mode)?saved.mode:"auto";nightManualActive=!!saved.manual;if(/^\d{2}:\d{2}$/.test(saved.start||""))$("nightStart").value=saved.start;if(/^\d{2}:\d{2}$/.test(saved.end||""))$("nightEnd").value=saved.end}
 }catch{}
 $("nightModeSelect").value=nightMode;
 $("nightModeSelect").addEventListener("change",configureNightMode);
 $("nightStart").addEventListener("change",()=>{saveNightSettings();evaluateNightMode()});
 $("nightEnd").addEventListener("change",()=>{saveNightSettings();evaluateNightMode()});
 $("nightManualBtn").addEventListener("click",()=>{nightManualActive=!nightManualActive;saveNightSettings();evaluateNightMode()});
 configureNightMode();
 if(nightTimer)clearInterval(nightTimer);
 nightTimer=setInterval(evaluateNightMode,2000);
}
function updateState(){
 const camera=(role==="camera"?stream?.getVideoTracks()[0]:remoteStream?.getVideoTracks()[0]),audio=(role==="camera"?stream?.getAudioTracks()[0]:remoteStream?.getAudioTracks()[0]);
 $("cameraState").textContent=camera?(camera.enabled?"Активна":"Выключена"):"Не запущена";
 $("microphoneState").textContent=audio?(audio.enabled?"Включён":"Выключен"):"Не запущен";
 $("connectionState").textContent=pc?.connectionState||"Не подключено";
 $("networkState").textContent=pc?.iceConnectionState||"Ожидание";if($("rtcState"))$("rtcState").textContent=pc?.connectionState||"Не подключено";if($("telemetryPulse"))$("telemetryPulse").style.background=pc?.connectionState==="connected"?"#62bd91":pc?.connectionState==="connecting"?"#e5b66b":"#b9b4c6";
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
 pc.onconnectionstatechange=()=>{updateState();status(pc.connectionState==="connected"?"Соединение установлено. Оба микрофона выключены — включите нужный вручную.":"Состояние соединения: "+pc.connectionState)};
 pc.oniceconnectionstatechange=updateState;
 pc.ontrack=e=>{attachRemote(e.streams[0]||e.track);if(e.track){e.track.onunmute=()=>attachRemote(e.streams[0]||e.track);e.track.onended=updateState}};
 pc.ondatachannel=e=>setControlChannel(e.channel);
}
async function prepare(){
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error("Браузер не поддерживает доступ к камере/микрофону. Откройте страницу по HTTPS.");
  pc?.close();remoteStream=null;$("preview").srcObject=null;if(stream)stream.getTracks().forEach(t=>t.stop());setupPeer();
  const constraints=role==="camera"?{video:{facingMode:{ideal:cameraFacing},width:{ideal:1920},height:{ideal:1080}},audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}}:{audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}};
  stream=await navigator.mediaDevices.getUserMedia(constraints);
  stream.getTracks().forEach(t=>{if(t.kind==="audio")t.enabled=false;pc.addTrack(t,stream)});
  if(role==="camera"){ $("preview").srcObject=stream;$("preview").muted=true;$("preview").onloadedmetadata=()=>adaptVideoFrame($("preview"));await $("preview").play().catch(()=>{});const caps=stream.getVideoTracks()[0]?.getCapabilities?.();$("torchBtn").hidden=!caps?.torch; }
  else $("preview").srcObject=null;
  $("startBtn").disabled=true;$("stopBtn").disabled=false;micEnabled=false;parentMicEnabled=false;remoteCameraMicEnabled=false;$("cameraMicLabel").textContent="Микрофон ребёнка: выкл.";$("remoteMicLabel").textContent="Микрофон ребёнка: выкл.";$("parentMicLabel").textContent="Микрофон родителя: выкл.";$("parentMicBtn").disabled=role!=="parent";updateState();status("Устройство готово. Оба микрофона выключены — включите нужный вручную после подключения, чтобы избежать акустической обратной связи.");
 }catch(e){pc?.close();pc=null;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;$("startBtn").disabled=false;$("stopBtn").disabled=true;updateState();status("Не удалось запустить устройство: "+e.message)}
}
function waitIce(){if(pc.iceGatheringState==="complete")return Promise.resolve();return new Promise(resolve=>{const timer=setTimeout(resolve,20000);pc.addEventListener("icegatheringstatechange",()=>{if(pc.iceGatheringState==="complete"){clearTimeout(timer);resolve()}})})}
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
  await video.play();const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d",{willReadFrequently:true});let last="",lastAt=0;
  const tick=()=>{if($("scanPanel").hidden)return;if(video.readyState>=2){
   canvas.width=video.videoWidth;canvas.height=video.videoHeight;ctx.drawImage(video,0,0,canvas.width,canvas.height);
   const frame=ctx.getImageData(0,0,canvas.width,canvas.height),code=jsQR(frame.data,frame.width,frame.height,{inversionAttempts:"attemptBoth"});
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
async function switchCamera(){
 if(role!=="camera"||!stream)return;
 const next=cameraFacing==="environment"?"user":"environment";
 try{
  const fresh=await navigator.mediaDevices.getUserMedia({video:{facingMode:{exact:next},width:{ideal:1280},height:{ideal:720}},audio:false});
  const track=fresh.getVideoTracks()[0],old=stream.getVideoTracks()[0],sender=pc?.getSenders().find(s=>s.track===old);
  if(sender)await sender.replaceTrack(track);
  stream.removeTrack(old);old.stop();stream.addTrack(track);cameraFacing=next;$("preview").srcObject=stream;$("preview").onloadedmetadata=()=>adaptVideoFrame($("preview"));await $("preview").play().catch(()=>{});adaptVideoFrame($("preview"));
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
 const track=stream?.getVideoTracks()[0],caps=track?.getCapabilities?.();if(!caps?.torch){status("Фонарик не поддерживается этой камерой.");return}
 try{await track.applyConstraints({advanced:[{torch:!!enabled}]});torchEnabled=!!enabled;$("torchBtn").textContent=torchEnabled?"Выключить фонарик":"Включить фонарик"}catch(e){status("Не удалось управлять фонариком: "+e.message)}
}
async function shareData(){if(!$("outgoing").value)return status("Сначала создайте данные сопряжения.");try{if(navigator.share)await navigator.share({title:"Lumi Baby connection",text:$("outgoing").value});else await copyData()}catch(e){if(e.name!=="AbortError")status("Не удалось поделиться: "+e.message)}}
async function copyData(){try{await navigator.clipboard.writeText($("outgoing").value);status("Данные скопированы.")}catch(e){status("Копирование недоступно. Выделите данные вручную.")}}
function stop(){
 stopQrRotation();setScreenDim(false);closeScanner();$("qrPanel").hidden=true;pc?.close();pc=null;controlChannel=null;
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;remoteStream=null;$("preview").srcObject=null;const audio=$("remoteAudio");if(audio)audio.srcObject=null;
 $("startBtn").disabled=false;$("stopBtn").disabled=true;$("remoteFlipBtn").disabled=true;$("micBtn").disabled=true;$("parentMicBtn").disabled=true;$("torchBtn").hidden=true;
 $("incoming").value="";$("outgoing").value="";updateState();status("Устройство остановлено.");
}
document.querySelectorAll("[data-role]").forEach(b=>b.addEventListener("click",()=>{stop();setRole(b.dataset.role)}));
$("themeBtn").onclick=()=>{const dark=document.body.classList.toggle("dark");if(nightWasDark!==null)nightWasDark=dark;$("themeIcon").innerHTML=dark?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>':'<path d="M20.2 15.1A8.5 8.5 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z"/><path d="m17.5 3 .7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7.7-2.1Z"/>'};
$("startBtn").onclick=prepare;$("stopBtn").onclick=stop;$("createQrBtn").onclick=createData;$("scanBtn").onclick=scanQR;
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
setRole(role);updateState();initNightMode();
})();