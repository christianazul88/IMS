import {background,sprites,crate,plant} from './art.js';

const cell=(x,y)=>Math.floor(y/16)*64+Math.floor(x/16);
const point=i=>({x:i%64*16+8,y:Math.floor(i/64)*16+8});
export function navigation(layers){
  const walk=new Set(),spots={};
  function tiles(o,fn){
    for(let y=o.y;y<o.y+o.height;y+=16)for(let x=o.x;x<o.x+o.width;x+=16)fn(cell(x,y));
  }
  for(const o of layers.Walkable)tiles(o,i=>walk.add(i));
  for(const o of layers.Obstacles)tiles(o,i=>walk.delete(i));
  for(const o of layers.Workstations)(spots[o.name]??=[]).push(cell(o.x,o.y));
  // Unit-cost breadth-first search over the four cardinal neighbors.
  function path(start,end){
    const queue=[start],prev=new Map([[start,null]]);
    for(let j=0;j<queue.length;j++){
      const i=queue[j];
      if(i===end){
        const result=[];
        for(let n=end;n!==null;n=prev.get(n))result.push(point(n));
        return result.reverse();
      }
      for(const n of [i-64,i+64,i-1,i+1]){
        if(!walk.has(n)||prev.has(n)||Math.abs(i%64-n%64)>1)continue;
        queue.push(n);prev.set(n,i);
      }
    }
    throw Error('Disconnected office path');
  }
  return {spots,path};
}
export async function createOffice(canvas,choose){
  const floor=await (await fetch(new URL('floor.json',import.meta.url))).json();
  const layers=Object.fromEntries(floor.layers.map(l=>[l.name,l.objects]));
  const {spots,path}=navigation(layers),base=background(layers),people=new Map();
  const c=canvas.getContext('2d'),reduce=matchMedia('(prefers-reduced-motion: reduce)');
  c.imageSmoothingEnabled=false;
  let selected=null,frame=0,last=0,paused=true;
  function update(rows){
    const ids=new Set(rows.map(r=>r.id));
    for(const [id,p] of people)if(!ids.has(id))people.delete(id);
    const occupied=new Set();
    for(const r of rows){
      const p=people.get(r.id);
      if(p?.user.room===r.room)occupied.add(p.slot);
    }
    for(const r of rows){
      let p=people.get(r.id);
      if(!p||p.user.room!==r.room){
        const slot=(spots[r.room]||spots.General).find(i=>!occupied.has(i))??spots.General.find(i=>!occupied.has(i));
        if(slot===undefined){people.delete(r.id);continue;}
        occupied.add(slot);
        if(!p){p={...point(slot),route:[],dir:0};people.set(r.id,p);}
        else p.route=path(cell(p.x,p.y),slot);
        p.slot=slot;
      }
      if(!p.sheet||String(p.user.avatar)!==String(r.avatar))p.sheet=sprites(r);
      p.user=r;
    }
  }
  function move(p,dt){
    let remaining=dt*138;
    if(reduce.matches&&p.route.length){Object.assign(p,point(p.slot));p.route=[];}
    while(p.route.length&&remaining>0){
      const goal=p.route[0],dx=goal.x-p.x,dy=goal.y-p.y,d=Math.hypot(dx,dy);
      if(d>0)p.dir=dx<0?1:dx>0?2:dy<0?3:0;
      if(d<=remaining){Object.assign(p,goal);p.route.shift();remaining-=d;}
      else {p.x+=dx*remaining/d;p.y+=dy*remaining/d;break;}
    }
    if(!p.route.length)p.dir=0;
  }
  function worker(p,t){
    const {user:r}=p,x=Math.round(p.x),y=Math.round(p.y);
    c.globalAlpha=r.status==='Stale'?.45:1;
    c.fillStyle=selected===r.id?'#f88735':'#44312244';c.fillRect(x-10,y-3,20,5);
    const f=p.route.length?Math.floor(t/100)%4:Math.floor(t/900)%2;
    c.drawImage(p.sheet,f*16,p.dir*24,16,24,x-8,y-24,16,24);
    c.globalAlpha=1;
    if(!p.route.length&&r.status==='Away'){c.fillStyle=ink;c.fillText('z',x+11,y-18-f*2);}
    if(p.route.length||r.status!=='Active')return;
    const cycle=Math.floor(t/160)%6;
    if(r.action==='Correction'){c.fillStyle='#ba3038';c.fillText('!',x+10,y-15);}
    else if(r.action==='Scanned'||r.action==='Packing'||r.action==='Dispatched'||r.action==='Received'||r.action==='Returned'||r.action.includes('transfer')||r.action.includes('Transfer')){
      const travel=r.action==='Dispatched'?cycle*3:r.action==='Received'?15-cycle*3:0;
      crate(c,x+3+travel,y-12-(cycle%2));
      if(r.action==='Scanned'&&cycle%2){c.fillStyle='#f44';c.fillRect(x+1,y-8,19,2);}
    }else if(r.action==='Labels generated'||r.action==='Audit started'||r.module.toLowerCase().includes('logs')){
      c.fillStyle='#644231';c.fillRect(x+4,y-14,10,13);c.fillStyle='#fff8de';c.fillRect(x+5,y-12,8,10);
      c.fillStyle='#385364';for(let i=0;i<3;i++)c.fillRect(x+6,y-10+i*3,r.action?2+cycle:6,1);
    }
  }
  function draw(now){
    if(paused)return;
    const dt=Math.min(.08,(now-(last||now))/1000);last=now;
    const t=reduce.matches?0:now;
    c.drawImage(base,0,0);
    c.font='bold 12px monospace';c.textAlign='center';
    for(const o of layers.Obstacles)if(['desk','printer','chart'].includes(o.name)){
      c.fillStyle=Math.floor(t/900)%2?'#ddf483':'#7ee2ad';c.fillRect(o.x+26,o.y+10,3,2);
    }
    const sorted=[...people.values()].sort((a,b)=>a.y-b.y);
    for(const p of sorted){move(p,dt);worker(p,t);}
    for(const o of layers.Foreground)plant(c,o.x,o.y);
    const boxes=[];
    for(const p of sorted.sort((a,b)=>Number(b.user.id===selected)-Number(a.user.id===selected))){
      const r=p.user,tag=(r.status==='Away'?'☾ ':r.status==='Stale'?'◌ ':'')+r.name.split(' ')[0].slice(0,11);
      const w=Math.ceil(c.measureText(tag).width)+10;
      const x=Math.max(w/2,Math.min(1024-w/2,Math.round(p.x)));
      for(const off of [4,-41,-57,-73]){
        const y=Math.round(p.y)+off;
        if(y<0||y>607||boxes.some(b=>Math.abs(x-b.x)<(w+b.w)/2+1&&Math.abs(y-b.y)<17))continue;
        boxes.push({x,y,w});c.fillStyle=selected===r.id?'#a54d20':'#173c43';c.fillRect(Math.floor(x-w/2),y,w,16);
        c.fillStyle='#fff9dd';c.fillText(tag,x,y+12);break;
      }
    }
    frame=requestAnimationFrame(draw);
  }
  canvas.onclick=e=>{
    const b=canvas.getBoundingClientRect(),x=(e.clientX-b.left)*1024/b.width,y=(e.clientY-b.top)*624/b.height;
    const p=[...people.values()].find(p=>Math.abs(p.x-x)<12&&y>=p.y-26&&y<=p.y+4);
    if(p)choose(p.user.id);
  };
  return {update,select(id){selected=id;return people.get(id);},pause(stop){
    paused=stop;cancelAnimationFrame(frame);last=0;if(!stop)frame=requestAnimationFrame(draw);
  }};
}
