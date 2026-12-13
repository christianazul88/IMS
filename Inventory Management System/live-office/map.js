import {sprites} from './art.js?v=2';
import {project,officeFloor,furniture,box} from './isometric.js?v=2';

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
  return {spots,path,walk};
}
export async function createOffice(canvas,choose){
  const floor=await (await fetch(new URL('floor.json',import.meta.url))).json();
  const layers=Object.fromEntries(floor.layers.map(l=>[l.name,l.objects]));
  const {spots,path,walk}=navigation(layers),base=officeFloor(layers),people=new Map();
  const decor=layers.Obstacles.map(o=>{
    const corners=[project(o.x,o.y),project(o.x+o.width,o.y),project(o.x,o.y+o.height),project(o.x+o.width,o.y+o.height)];
    const x=Math.floor(Math.min(...corners.map(p=>p.x)))-40,y=Math.floor(Math.min(...corners.map(p=>p.y)))-90;
    const tile=document.createElement('canvas');tile.width=Math.ceil(Math.max(...corners.map(p=>p.x))-x)+40;tile.height=Math.ceil(Math.max(...corners.map(p=>p.y))-y)+30;
    const tc=tile.getContext('2d');tc.translate(-x,-y);furniture(tc,o);
    return {depth:o.x+o.y+o.width+o.height,tile,x,y};
  });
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
        const slot=(spots[r.room]||spots.General).find(i=>!occupied.has(i))??spots.General.find(i=>!occupied.has(i))??[...walk].find(i=>!occupied.has(i));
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
    const r=p.user,q=project(p.x,p.y),x=Math.round(q.x),y=Math.round(q.y);
    c.globalAlpha=r.status==='Stale'?.45:1;
    c.fillStyle=selected===r.id?'#f6cd81':'#29283c55';c.beginPath();c.ellipse(x,y,13,5,0,0,Math.PI*2);c.fill();
    const walking=p.route.length>0,working=r.status==='Active'&&!walking;
    const f=walking?Math.floor(t/110)%4:working?Math.floor(t/350)%2:0;
    c.drawImage(p.sheet,f*16,p.dir*24,16,24,x-12,y-36,24,36);
    c.globalAlpha=1;
    if(!walking&&r.status==='Away'){c.fillStyle='#eee4d5';c.fillText('z',x+12,y-30-Math.floor(t/900)%2);}
    if(!working)return;
    const cycle=Math.floor(t/180)%6;
    if(r.action==='Correction'){c.fillStyle='#ffbeaa';c.fillText('!',x+13,y-28);return;}
    if(['Dispatch','Receiving','Returns','Transfers'].includes(r.room)){
      const travel=r.action==='Dispatched'?cycle*3:r.action==='Received'?15-cycle*3:0;
      box(c,p.x+7+travel,p.y,15,12,12,'#dfbe88','#a0815e','#bb996d',5+cycle%2);
      if(r.action==='Scanned'&&cycle%2){c.fillStyle='#fa7373';c.fillRect(x+2,y-16,18,2);}
    }else{
      const stock=r.room==='Inventory'||r.module.toLowerCase().includes('logs')||r.room==='Audit';
      c.fillStyle=stock?'#946c50':'#394757';c.fillRect(x+5,y-23,13,17);
      c.fillStyle=stock?'#f1e5c6':'#9ac4ae';c.fillRect(x+7,y-21,9,12);
      c.fillStyle='#526878';for(let i=0;i<3;i++)c.fillRect(x+8,y-19+i*3,3+(cycle+i)%4,1);
      c.fillStyle='#e8ba8c';c.fillRect(x+3+cycle%2*2,y-12,5,3);
    }
  }
  function draw(now){
    if(paused)return;
    const dt=Math.min(.08,(now-(last||now))/1000);last=now;
    const t=reduce.matches?0:now;
    c.drawImage(base,0,0);c.font='bold 12px monospace';c.textAlign='center';
    const sorted=[...people.values()];
    for(const p of sorted)move(p,dt);
    const scene=decor.map(o=>({depth:o.depth,draw:()=>c.drawImage(o.tile,o.x,o.y)}));
    for(const p of sorted)scene.push({depth:p.x+p.y,draw:()=>worker(p,t)});
    scene.sort((a,b)=>a.depth-b.depth).forEach(o=>o.draw());
    const boxes=[];
    for(const p of sorted.sort((a,b)=>Number(b.user.id===selected)-Number(a.user.id===selected))){
      const r=p.user,q=project(p.x,p.y),tag=(r.status==='Away'?'☾ ':r.status==='Stale'?'◌ ':'')+r.name.split(' ')[0].slice(0,11);
      const w=Math.ceil(c.measureText(tag).width)+10;
      const x=Math.max(w/2,Math.min(canvas.width-w/2,Math.round(q.x)));
      for(const off of [5,-55,-72,-89]){
        const y=Math.round(q.y)+off;
        if(y<0||y>canvas.height-17||boxes.some(b=>Math.abs(x-b.x)<(w+b.w)/2+1&&Math.abs(y-b.y)<17))continue;
        boxes.push({x,y,w});c.fillStyle=selected===r.id?'#a76b44':'#33384d';c.fillRect(Math.floor(x-w/2),y,w,16);
        c.fillStyle='#fff0d0';c.fillText(tag,x,y+12);break;
      }
    }
    frame=requestAnimationFrame(draw);
  }
  canvas.onclick=e=>{
    const b=canvas.getBoundingClientRect(),x=(e.clientX-b.left)*canvas.width/b.width,y=(e.clientY-b.top)*canvas.height/b.height;
    const p=[...people.values()].sort((a,b)=>(b.x+b.y)-(a.x+a.y)).find(p=>{const q=project(p.x,p.y);return Math.abs(q.x-x)<15&&y>=q.y-38&&y<=q.y+5;});
    if(p)choose(p.user.id);
  };
  return {update,select(id){selected=id;const p=people.get(id);return p?project(p.x,p.y):null;},pause(stop){
    paused=stop;cancelAnimationFrame(frame);last=0;if(!stop)frame=requestAnimationFrame(draw);
  }};
}
