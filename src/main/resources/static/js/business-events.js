// Optional live invalidation. Existing periodic refresh remains the recovery path.
(() => {
 const header=document.querySelector('.site-header');
 const resize=()=>{if(header){const height=header.getBoundingClientRect().height;document.documentElement.style.setProperty('--business-header-offset',Math.ceil(height+16)+'px');}};
 resize();if(header&&window.ResizeObserver)new ResizeObserver(resize).observe(header);
 let stream,selected='',stopped=false;
 function close(){if(stream)stream.close();stream=null;}
 function connect(){
  if(stopped||document.hidden||!window.EventSource){close();return;}
  const selector=document.getElementById('org')||document.getElementById('alert-org');
  const org=selector?.value||'';
  if(org===selected&&stream)return;
  close();selected=org;if(!org)return;
  stream=new EventSource('/api/me/business-events?org='+encodeURIComponent(org));
  stream.addEventListener('changed',()=>window.dispatchEvent(new Event('smartnf-business-changed')));
  stream.onerror=()=>{/* Browser reconnects; polling continues independently. */};
 }
 document.addEventListener('change',event=>{if(['org','alert-org'].includes(event.target.id))connect();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)close();else connect();});
 window.addEventListener('pagehide',()=>{stopped=true;close();});
 const timer=setInterval(()=>{if(stopped)clearInterval(timer);else connect();},3000);
 connect();
})();
