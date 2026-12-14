const rawFetch=window.fetch.bind(window);
let expired=false;
window.fetch=async(...args)=>{
  const response=await rawFetch(...args);
  if(response.status===401&&!expired){expired=true;location.replace(location.href.split('#')[0])}
  return response;
};
window.signOut=async()=>{
  try{
    const r=await rawFetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    if(!r.ok) throw Error();
    sessionStorage.removeItem('mv-remote');
    location.replace('/');
  }catch{
    alert(document.documentElement.lang.startsWith('zh')?'退出失败，请检查网络后重试。':'Cannot sign out. Please reconnect and try again.');
  }
};
window.addEventListener('pageshow',ev=>{if(ev.persisted)location.reload()});
setInterval(()=>{if(!document.hidden)window.fetch('/api/check').catch(()=>{})},60000);
