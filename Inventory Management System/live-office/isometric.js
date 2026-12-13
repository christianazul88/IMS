// Original pixel artwork inspired by the supplied office reference; no third-party assets.
export const project=(x,y,z=0)=>({x:640+(x-y-200)*.72,y:100+(x+y)*.38-z});
const poly=(c,points,color)=>{c.fillStyle=color;c.beginPath();points.forEach((p,i)=>i?c.lineTo(Math.round(p.x),Math.round(p.y)):c.moveTo(Math.round(p.x),Math.round(p.y)));c.closePath();c.fill();};
export function box(c,x,y,w,d,h,top='#b88b68',left='#88654f',right='#a47758',lift=0){
  const a=project(x,y,lift),b=project(x+w,y,lift),e=project(x+w,y+d,lift),f=project(x,y+d,lift);
  const up=p=>({x:p.x,y:p.y-h});
  poly(c,[a,f,up(f),up(a)],left);poly(c,[f,e,up(e),up(f)],right);poly(c,[up(a),up(b),up(e),up(f)],top);
}
export function officeFloor(layers){
  const out=document.createElement('canvas');out.width=1280;out.height=820;
  const c=out.getContext('2d');c.fillStyle='#494257';c.fillRect(0,0,1280,820);
  box(c,0,0,1024,624,16,'#777d94','#323b50','#394355',-16);
  for(let y=0;y<624;y+=32)for(let x=0;x<1024;x+=32)
    box(c,x,y,31,31,0,(x/32+y/32)%2?'#777d94':'#7b8198');
  // Tall rear walls; interior departments have low partitions so staff stay visible.
  box(c,0,0,1024,6,70,'#d5bfa0','#9b805f','#b79a76');
  box(c,0,0,6,624,70,'#d5bfa0','#927858','#aa8d69');
  layers.Floors.forEach((r,i)=>{
    const shades=['#968b87','#8d938c','#829997','#9c8a85','#8e899b','#929283'];
    box(c,r.x+24,r.y+65,r.width-48,90,0,shades[i%shades.length]);
    const p=project(r.x+120,r.y+145);
    c.font='bold 12px monospace';c.textAlign='center';c.fillStyle='#292f42';c.fillRect(p.x-53,p.y-2,106,19);
    c.fillStyle='#f4e5c6';c.fillText(r.name.toUpperCase(),p.x,p.y+12);
  });
  c.font='bold 14px monospace';c.fillStyle='#f1dfbc';c.textAlign='left';c.fillText('LPO / LIVE OFFICE',30,32);
  c.font='12px monospace';c.fillStyle='#c5bdd0';c.fillText('Departments · live staff · active page',30,53);
  return out;
}
export function furniture(c,o){
  const {x,y,width:w,height:d,name}=o;
  if(name==='wall'){
    // Shelves and whiteboards above each department's workbench.
    box(c,x+20,y+9,w-40,5,26,'#bda487','#6d6058','#b5aa97');
    const a=project(x+50,y+12,23);
    c.fillStyle='#f7eed6';c.fillRect(a.x-17,a.y-12,35,23);
    c.fillStyle='#607d89';for(let i=0;i<4;i++)c.fillRect(a.x-13,a.y-8+i*5,12+i%2*13,2);
    return;
  }
  if(name==='rail'||name==='partition'){
    box(c,x,y,w,d,9,'#bea88a','#807165','#998675');return;
  }
  if(name==='plant'){
    box(c,x+3,y+13,12,12,13,'#c09a74','#886854','#9c7759');
    const p=project(x+9,y+19,22);c.fillStyle='#345b55';c.fillRect(p.x-10,p.y-9,20,15);c.fillRect(p.x-5,p.y-16,10,26);
    c.fillStyle='#739a70';c.fillRect(p.x-7,p.y-7,6,11);c.fillRect(p.x+1,p.y-13,5,13);return;
  }
  if(name==='rack'||name==='crate'){
    box(c,x,y,w,d,27,'#ac8464','#785b4d','#8e6754');
    for(let j=0;j<2;j++)for(let i=4;i<w-14;i+=19){
      box(c,x+i,y+5,15,18,11,'#d5bc88','#a58b64','#b79b71',j*13);
      const p=project(x+i+8,y+23,j*13+7);c.fillStyle='#f2dfaf';c.fillRect(p.x-2,p.y,4,3);
    }return;
  }
  if(name==='belt'||name==='cart'){
    box(c,x,y,w,d,19,'#b6bfbb','#576778','#738394');
    for(let i=5;i<w-12;i+=25)box(c,x+i,y+4,18,21,13,'#d0ad75','#a07e56','#b68d60',19);
    return;
  }
  // Desks with legs, CRT monitors, keyboard, paperwork, mugs, and office chairs.
  for(const dx of [2,w-7])for(const dy of [2,d-7])box(c,x+dx,y+dy,5,5,21,'#765145','#573c38','#68473d');
  box(c,x,y,w,d,5,'#c79770','#8b5c4c','#ac7558',21);
  box(c,x+7,y+4,23,12,17,'#d8d8d0','#969ba4','#b6bbc0',26);
  const monitor=project(x+18,y+17,30);
  c.fillStyle='#353648';c.fillRect(monitor.x-8,monitor.y-10,17,11);c.fillStyle='#80b9ac';c.fillRect(monitor.x-6,monitor.y-8,13,7);
  c.fillStyle='#d8eee0';c.fillRect(monitor.x-4,monitor.y-6,6,1);
  box(c,x+8,y+22,23,7,2,'#e4dfce','#a8a8a4','#b9b8b0',26);
  for(let j=0;j<3;j++)box(c,x+w-20,y+6,15,16,2,'#f3e9d0','#aca998','#c7c0ab',26+j*2);
  box(c,x+w-13,y+25,5,5,7,'#f7e3c4','#9d9ba6','#cfc7bf',26);
  box(c,x+12,y+d+3,19,16,4,'#b96960','#6e4549','#96544f',10);
  box(c,x+12,y+d+16,19,3,20,'#c37b69','#7a4f4d','#a56056');
}
