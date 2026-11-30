// Camera frames stay in the browser. Scan fills an identifier; inventory still requires confirmation.
(() => {
 const start=document.getElementById('camera-start'),stop=document.getElementById('camera-stop'),video=document.getElementById('scan-video'),status=document.getElementById('camera-status'),input=document.getElementById('scan-token');
 if(!start||!video||!input)return;
 let stream,running=false,generation=0;
 function close(){generation++;running=false;if(stream)stream.getTracks().forEach(track=>track.stop());stream=null;video.srcObject=null;video.hidden=true;start.disabled=false;stop.hidden=true;}
 start.onclick=async()=>{
  if(running)return;
  if(!window.BarcodeDetector||!navigator.mediaDevices?.getUserMedia){status.textContent='이 브라우저는 카메라 바코드 인식을 지원하지 않습니다. USB 스캐너 또는 관리번호 입력을 사용하세요.';return;}
  const ticket=++generation;start.disabled=true;
  try{
   const supported=await BarcodeDetector.getSupportedFormats();const formats=['code_128','ean_13','ean_8','qr_code'].filter(f=>supported.includes(f));
   if(!formats.length)throw Error('unsupported');
   const acquired=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
   if(ticket!==generation){acquired.getTracks().forEach(track=>track.stop());return;}
   stream=acquired;
   video.srcObject=stream;video.hidden=false;stop.hidden=false;await video.play();running=true;
   status.textContent='바코드를 카메라에 맞추세요. 영상은 서버로 전송하지 않습니다.';
   const detector=new BarcodeDetector({formats});
   async function scan(){
    if(!running||ticket!==generation)return;
    try{const rows=await detector.detect(video);const value=rows.find(row=>typeof row.rawValue==='string'&&row.rawValue.trim().length>0&&row.rawValue.length<=200)?.rawValue;
     if(value){input.value=value.trim();close();status.textContent='관리번호를 읽었습니다. 조회 버튼으로 상품·로트를 확인하세요.';input.focus();return;}}
    catch{/* Frames may not yet be ready. */}
    if(running)setTimeout(scan,400);
   }
   scan();
  }catch(error){close();status.textContent='카메라 사용 권한 또는 지원 여부를 확인하세요. 직접 입력·USB 스캐너도 사용할 수 있습니다.';}
 };
 stop.onclick=()=>{close();status.textContent='카메라 인식을 종료했습니다.';};
 window.addEventListener('pagehide',close);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)close();});
})();
