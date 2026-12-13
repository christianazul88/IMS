// Build a self-contained offline preview outside the web root.
const fs=require('fs'),path=require('path');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const map=read('map.js').replace(/^import .*$/gm,'').replace(/const floor=.*/, 'const floor='+read('floor.json').trim()+';');
const widget=read('widget.js').replace('await import(new URL(\'map.js?v=2\',client.base))','{createOffice}');
const out=process.argv[2];
if(!out||!path.isAbsolute(out))throw Error('Provide an absolute output path');
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>LPO Live Office · Offline demo</title><style>body{margin:0 auto;padding:2vw;max-width:1520px;background:#e7eee9;color:#193f46;font:15px system-ui}header{display:flex;flex-wrap:wrap;align-items:center;gap:16px;margin-bottom:16px}header b{font-size:12px;letter-spacing:1px}header button{background:#153c42;color:white;border:none;padding:9px 15px;border-radius:7px;cursor:pointer}#step{flex:1;min-width:180px}${read('office.css')}</style>
<header><b>OFFLINE DEMO · SIMULATED STAFF</b><span id="step"></span><button id="next">Next activity →</button><button id="auto">Pause</button></header>
${read('widget.php').split('?>')[1].split('<script')[0].replace(/<link[^>]+>/,'')}
<script type="module">
${read('art.js')}
${read('isometric.js')}
${map}
const steps=[['Reception','dashboard',''],['Dispatch','Outbound-logs',''],['Dispatch','Outbound-form','Scanned'],['Dispatch','Outbound-form','Packing'],['Inventory','Inventory-stock',''],['Dispatch','Outbound-form',''],['Dispatch','Outbound-form','Dispatched'],['Signed out','','']];
const names=['Maya','Anton','Tala','Nico','Bea','Pia','Noel','Ivy','Lina','Jo','Luz','Gio'];
const rooms=['Purchasing','Receiving','Inventory','Dispatch','Products','Reception','Transfers','Returns','Barcodes','Audit','Planning','Admin'];
const data=names.map((name,i)=>({id:(i*370949+544).toString(16),name,role:'Staff',room:rooms[i],module:rooms[i],avatar:[i%4,i%6,i%3],status:i===9?'Away':'Active',warehouse:i%2?'North':'Main',action:['','Received','','Packing','','','Transfer requested','Returned','Labels generated','','',''][i],seen:Date.now()}));
let index=0,playing=true;
function show(){const [room,module,action]=steps[index];document.querySelector('#step').textContent='Maria  /  '+room+(module?'  ·  '+(action||module):'');}
function next(){index=(index+1)%steps.length;show();}
document.querySelector('#next').onclick=next;document.querySelector('#auto').onclick=e=>{playing=!playing;e.target.textContent=playing?'Pause':'Play';};
setInterval(()=>{if(playing&&!document.hidden)next();},8000);show();
window.liveOffice={api:async()=>{
const [room,module,action]=steps[index],changes=data.slice();
if(module)changes.push({id:'000123',name:'Maria Santos',role:'Dispatch clerk',room,module,action,status:'Active',warehouse:'Main',avatar:[3,3,0],seen:Date.now()});
return {cursor:{},changes,removed:module?[]:['000123']};
}};
${widget}
document.addEventListener('DOMContentLoaded',()=>document.querySelector('[data-expand]').click());
</script></html>`;
fs.writeFileSync(out,html);
