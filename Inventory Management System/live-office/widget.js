document.addEventListener('DOMContentLoaded',()=>{
  const root=document.querySelector('#office'), client=window.liveOffice;
  if(!root)return;
  const $=s=>root.querySelector(s), btn=k=>$('[data-'+k+']');
  const [warehouse,department]=root.querySelectorAll('select');
  const records=new Map(), panel=btn('panel'), canvas=$('canvas'), scroll=btn('scroll');
  const time=ms=>new Date(ms).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila'});
  let cursor={},delay=2000,timer,busy=false,engine,selected,zoom=1,online=false,loading=false;
  const state=r=>r.status!=='Active'?r.status:r.action||(r.module==='Outbound-form'?'At packing bench':'Viewing');
  document.addEventListener('fullscreenchange',()=>{btn('full').textContent=document.fullscreenElement===root?'Exit full screen':'Full screen';});
  function options(el,values){
    const value=el.value;
    el.length=1;
    for(const v of [...new Set(values)].sort())el.add(new Option(v,v));
    el.value=values.includes(value)?value:'';
  }
  function locate(id,center=true){
    const r=records.get(id);
    if(!r)return;
    selected=id;
    btn('detail').textContent=[r.name+' · '+r.role,r.warehouse+' / '+r.room,r.module+' · '+state(r),'Confirmed '+time(r.seen)+' PHT'].join('\n');
    for(const b of btn('list').children)b.setAttribute('aria-pressed',b.dataset.id===id);
    const p=engine?.select(id);
    if(p&&center&&!btn('map').hidden){
      setZoom(Math.max(zoom,1.6,900/scroll.clientWidth));
      const k=canvas.clientWidth/canvas.width;
      scroll.scrollTo({left:p.x*k-scroll.clientWidth/2,top:p.y*k-scroll.clientHeight/2,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    }
  }
  function render(){
    const all=[...records.values()].sort((a,b)=>a.name.localeCompare(b.name));
    options(warehouse,all.map(r=>r.warehouse));
    options(department,all.map(r=>r.room));
    const rows=all.filter(r=>(!warehouse.value||warehouse.value===r.warehouse)&&(!department.value||department.value===r.room)&&r.name.toLowerCase().includes($('input').value.toLowerCase().trim()));
    btn('count').replaceChildren(...['Active','Away','Stale'].map(s=>{
      const el=document.createElement('span');
      el.textContent=rows.filter(r=>r.status===s).length+' '+s;
      return el;
    }));
    btn('empty').textContent=rows.length?'':online?'No staff match this view.':'Waiting for a connection…';
    const focus=document.activeElement?.dataset.id;
    btn('list').replaceChildren(...rows.map(r=>{
      const b=document.createElement('button'),small=document.createElement('small');
      b.dataset.id=r.id;b.textContent=({Active:'● ',Away:'☾ ',Stale:'◌ '})[r.status]+r.name;
      small.textContent=r.room+' · '+state(r);b.append(small);b.onclick=()=>locate(r.id);
      return b;
    }));
    if(focus)Array.from(btn('list').children).find(b=>b.dataset.id===focus)?.focus({preventScroll:true});
    engine?.update(rows);
    if(rows.some(r=>r.id===selected))locate(selected,false);
    else {selected=null;engine?.select(null);btn('detail').textContent='Select a teammate to locate them.';}
  }
  function schedule(){clearTimeout(timer);if(!document.hidden)timer=setTimeout(sync,online&&panel.hidden?15000:delay);}
  async function sync(){
    if(busy||document.hidden)return;
    busy=true;
    try{
      const reply=await client.api({op:'list',cursor});
      if(document.hidden){online=false;cursor={};return;}
      if(!online)records.clear();
      cursor=reply.cursor;
      reply.removed.forEach(id=>records.delete(id));
      reply.changes.forEach(r=>records.set(r.id,r));
      if(!online||reply.changes.length||reply.removed.length){online=true;render();}
      delay=2000;btn('sync').textContent='Synced '+time(Date.now())+' PHT';
    }catch(e){
      online=false;cursor={};records.clear();render();
      delay=Math.min(delay*2,30000);
      btn('sync').textContent='Disconnected · retrying';
      if(e.status===401||e.status===403){root.hidden=true;engine?.pause(true);return;}
    }finally{busy=false;}
    schedule();
  }
  const setZoom=z=>{zoom=Math.min(5,Math.max(1,z));canvas.style.width=zoom*100+'%';};
  btn('plus').onclick=()=>setZoom(zoom+.5);btn('minus').onclick=()=>setZoom(zoom-.5);btn('fit').onclick=()=>setZoom(1);
  let pinch;
  scroll.addEventListener('touchstart',e=>{if(e.touches.length===2)pinch=[zoom,dist(e.touches)];});
  function dist(t){return Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);}
  scroll.addEventListener('touchmove',e=>{if(e.touches.length===2&&pinch){e.preventDefault();setZoom(pinch[0]*dist(e.touches)/pinch[1]);}},{passive:false});
  function pause(){engine?.pause(document.hidden||panel.hidden||btn('map').hidden);}
  btn('mode').onclick=()=>{btn('map').hidden=!btn('map').hidden;btn('mode').textContent=btn('map').hidden?'Show map':'List only';pause();};
  btn('full').onclick=async()=>{
    if(document.fullscreenElement)await document.exitFullscreen();
    else if(root.requestFullscreen)await root.requestFullscreen().catch(()=>root.classList.toggle('lo-full'));
    else root.classList.toggle('lo-full');
    btn('full').textContent=root.matches(':fullscreen,.lo-full')?'Exit full screen':'Full screen';
  };
  btn('expand').onclick=async()=>{
    panel.hidden=!panel.hidden;
    btn('expand').setAttribute('aria-expanded',String(!panel.hidden));
    btn('expand').textContent=panel.hidden?'Expand Office ↗':'Collapse Office';
    if(panel.hidden){root.classList.remove('lo-full');if(document.fullscreenElement===root)document.exitFullscreen();}
    if(!panel.hidden&&!engine&&!loading){
      loading=true;
      try{const mod=await import(new URL('map.js?v=2',client.base));engine=await mod.createOffice(canvas,locate);}
      catch{btn('map').hidden=true;btn('mode').hidden=true;btn('detail').textContent='Map unavailable. Use the staff list.';}
      finally{loading=false;}
    }
    pause();render();sync();
  };
  for(const el of [warehouse,department,$('input')])el.oninput=render;
  document.addEventListener('visibilitychange',()=>{pause();clearTimeout(timer);if(!document.hidden){cursor={};online=false;sync();}});
  if(client)sync();else btn('sync').textContent='Presence unavailable';
});
