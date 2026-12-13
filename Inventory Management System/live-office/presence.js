(() => {
  if (window.top !== window || window.liveOffice) return;
  const script = document.currentScript;
  const endpoint = new URL('api.php', script.src);
  const tab = Array.from(crypto.getRandomValues(new Uint8Array(16)), x=>x.toString(16).padStart(2,'0')).join('');
  const module = script.dataset.module;
  let previous='';
  try {
    previous=sessionStorage.getItem('ims-office-source')||'';
    sessionStorage.removeItem('ims-office-source');
  } catch {}
  const wh = document.querySelector('#ims-dashboard')?.dataset.warehouse || script.dataset.wh;
  const active = () => !document.hidden && document.hasFocus();
  const channel = typeof BroadcastChannel==='function' ? new BroadcastChannel('ims-office') : null;
  let generation=0, lease=0, seq=0, epoch=0, lastInput=0, pending=false, disabled=false;
  async function api(payload) {
    const res=await fetch(endpoint,{method:'POST',cache:'no-store',keepalive:payload.op==='blur',
      headers:{'Content-Type':'application/json','X-Office-CSRF':script.dataset.token},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
    if (!res.ok) throw Object.assign(new Error('Presence unavailable'),{status:res.status});
    return res.json();
  }
  window.liveOffice={api,base:new URL('.',script.src),headers:()=>active()&&generation?
    {'X-Office-Tab':tab,'X-Office-Generation':String(generation)}:{}};
  const badge=document.createElement('button');
  badge.type='button';
  badge.style.cssText='position:fixed;bottom:6px;left:8px;z-index:1020;padding:4px 9px;font:12px system-ui;border:1px solid #96bfb5;border-radius:14px;background:#f4fffb;color:#165748';
  badge.title='Authorized managers can see your active IMS department, work status and last update. Click to customize your character.';
  const summary=document.querySelector('#office .lo-head');
  if(summary){badge.style.position='static';summary.append(badge);}
  else document.body.append(badge);
  const label=text=>badge.textContent='● Office · '+text;
  label('Connecting');
  badge.onclick=()=>{
    const d=document.createElement('dialog');
    d.style.cssText='border:0;border-radius:16px;padding:24px;max-width:min(400px,92vw);color:#183d43';
    d.innerHTML='<h3>My office character</h3><p>Authorized managers see your active IMS department, work status and last update.</p><form method="dialog"><label>Hair <select><option>Crop</option><option>Bob</option><option>Curls</option><option>Ponytail</option></select></label><br><label>Shirt <select><option>Teal</option><option>Blue</option><option>Amber</option><option>Red</option><option>Purple</option><option>Green</option></select></label><br><label>Accessory <select><option>None</option><option>Glasses</option><option>Cap</option></select></label><p role="status"></p><button value="cancel">Close</button> <button value="save">Save character</button></form>';
    document.body.append(d);
    d.onclose=()=>d.remove();
    d.querySelector('form').onsubmit=async e=>{
      if(e.submitter.value!=='save')return;
      e.preventDefault();
      try {await api({op:'avatar',values:Array.from(d.querySelectorAll('select'),s=>s.selectedIndex)});d.close();}
      catch {d.querySelector('[role=status]').textContent='Could not save. Please retry.';}
    };
    d.showModal();
  };
  async function send(op) {
    if(disabled)return;
    const version=epoch;
    const packet={op,tab,seq:++seq,generation:op==='alive'?lease:generation,module,warehouse:wh};
    if(op==='claim'&&previous){packet.previous=previous;previous='';}
    try {
      const result=await api(packet);
      if(op==='claim')lease=Math.max(lease,result.generation);
      if(version!==epoch){
        if(op==='claim'&&!active())api({...packet,op:'blur',seq:++seq,generation:result.generation}).catch(()=>{});
        return;
      }
      if(op==='claim') {
        generation=result.generation;
        if(!active()){blur();return;}
        channel?.postMessage({tab,generation});
      }
      label(active()&&generation?'Visible':'Away');
    } catch(e) {
      if(version!==epoch)return;
      if(e.status===401||e.status===403)disabled=true;
      if(e.status===409&&op!=='alive')generation=0;
      label(e.status===409?'Away':'Offline');
    }
  }
  function focus() {
    if(!active()||generation||pending||disabled)return;
    const version=++epoch;
    pending=true;
    const claim=()=>version===epoch&&active()?send('claim'):undefined;
    const work=navigator.locks?navigator.locks.request('ims-office-focus',claim):claim();
    Promise.resolve(work).finally(()=>{if(epoch===version)pending=false;});
  }
  function blur() {
    epoch++;pending=false;
    if(generation)send('blur');
    generation=0;label('Away');
  }
  if(channel)channel.onmessage=({data})=>{
    if(data.tab!==tab&&data.generation>generation&&!active())blur();
  };
  for(const event of ['focus','pageshow'])addEventListener(event,focus);
  for(const event of ['blur','pagehide'])addEventListener(event,blur);
  addEventListener('pagehide',()=>{try{sessionStorage.setItem('ims-office-source',tab);}catch{}});
  document.addEventListener('visibilitychange',()=>active()?focus():blur());
  for(const event of ['pointerdown','keydown','scroll','pointermove'])addEventListener(event,e=>{
    if(!active()||!e.isTrusted||Date.now()-lastInput<5000)return;
    lastInput=Date.now();
    if(generation)send('input');else focus();
  },{passive:true});
  // A background page can keep its lease alive, but cannot claim focus or move the avatar.
  setInterval(()=>{if(active()&&generation)send('beat');else if(lease)send('alive');else if(active())focus();},15000);
  addEventListener('online',()=>{if(active()){generation=0;focus();}});
  focus();

  // Observe only known IMS requests. Do not capture their data or replay them.
  const target=url=>{
    const u=new URL(url,location.href);
    return u.origin===location.origin && /\/(outbound-process|outbound|save-inbound|process-transfer|process-rack-transfer|return-product|generate-barcodes|reprint|start_audit)(\.php)?$/i.test(u.pathname);
  };
  document.addEventListener('formdata',e=>{
    if(generation&&active()&&target(e.target.action)){
      e.formData.set('_office_tab',tab);
      e.formData.set('_office_generation',String(generation));
    }
  },true);
  if(window.jQuery)jQuery(document).on('ajaxSend.office',(_,xhr,opts)=>{
    if(!generation||!active()||!target(opts.url))return;
    xhr.setRequestHeader('X-Office-Tab',tab);
    xhr.setRequestHeader('X-Office-Generation',String(generation));
    if(module!=='Outbound-form')return;
    const submitted=generation;
    if(/\/outbound(\.php)?$/i.test(new URL(opts.url,location.href).pathname))send('packing');
    xhr.always(()=>{
      const data=xhr.responseJSON;
      if(active()&&generation===submitted&&(xhr.status>=400||!data||data.error||data.status==='error'))send('correction');
    });
  });
})();
