// Runs independently of module imports so a loading failure is visible on the page.
(() => {
 const environment=document.getElementById('environment');
 if(!environment)return;
 setTimeout(()=>{
  if(environment.dataset.screenReady==='true')return;
  environment.textContent='화면 기능을 불러오지 못했습니다. Ctrl+Shift+R로 화면을 새로 열어 주세요. 계속되면 서버 실행 상태와 로그인 상태를 확인하세요.';
  for(const id of ['check-environment','probe-ai']){
   const button=document.getElementById(id);if(button)button.disabled=true;
  }
 },8000);
})();
