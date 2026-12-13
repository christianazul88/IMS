// Original LPO 16px pixel artwork. Static tiles and character frames are cached.
const ink='#263f4b', sea='#38877e', mint='#80c6a9', cream='#fff6d5', gold='#efac54', wood='#b26a42';
function paint(c){return (x,y,w,h,color)=>{c.fillStyle=color;c.fillRect(Math.round(x),Math.round(y),w,h);};}
export function crate(c,x,y){
  const p=paint(c);
  p(x,y,14,13,ink);p(x+1,y+1,12,11,wood);p(x+1,y+1,12,7,gold);
  p(x+6,y+1,3,7,cream);p(x+2,y+9,4,2,cream);
}
export function background(layers){
  const sheet=document.createElement('canvas');sheet.width=1024;sheet.height=624;
  const c=sheet.getContext('2d'),p=paint(c);
  p(0,0,1024,624,'#537577');
  for(let y=0;y<624;y+=16)for(let x=0;x<1024;x+=16){
    p(x,y,15,15,'#628685');p(x+7,y+7,2,2,'#87a59a');
  }
  const rugs=['#e2b98b','#d5cc97','#a8cbbc','#e5ae83','#cdb6c5','#99cabb','#b7c9d1','#e3c68f','#c8bfce','#a7cdc8','#c3cd9f','#e5b097'];
  for(const [index,{x,y,width:w,height:h}] of layers.Floors.entries()){
    p(x,y,w,h,'#d7b88a');
    for(let i=x;i<x+w;i+=16)for(let j=y;j<y+h;j+=16){
      p(i,j,15,15,((i+j)/16)%2?'#f3ddb0':'#f6e3bf');p(i+2,j+2,3,1,cream);
    }
    const rug=rugs[index];
    p(x+23,y+70,194,74,rug);p(x+25,y+72,190,70,cream);p(x+27,y+74,186,66,rug);
    for(let j=0;j<4;j++)for(let i=0;i<11;i++)p(x+36+i*16,y+82+j*16,2,2,'#ffffff45');
    if([1,2,3,6,7].includes(index)){
      for(let i=0;i<7;i++){p(x+98+i*9,y+149,7,6,ink);p(x+99+i*9,y+149,4,6,gold);}
    }
    if(index===5){
      p(x+92,y+103,57,22,ink);p(x+94,y+105,53,18,sea);
      c.font='bold 15px monospace';c.textAlign='center';c.fillStyle=cream;c.fillText('LPO',x+120,y+119);
    }
  }
  for(const {x,y,width:w,height:h,name} of layers.Obstacles){
    p(x+2,y+4,w,h,'#573e3933');p(x,y,w,h,ink);
    if(name==='wall'){
      p(x+2,y+2,w-4,26,sea);p(x+2,y+2,w-4,4,mint);
      for(const a of [x+10,x+w-47]){
        p(a,y+8,37,18,ink);p(a+2,y+10,33,13,'#99d6dc');
        p(a+4,y+11,10,3,cream);p(a+17,y+9,3,16,ink);p(a,y+24,37,2,mint);
      }
    }else if(name==='rail'||name==='partition'){
      p(x+2,y+1,w-4,h-4,sea);p(x+2,y+1,w-4,4,mint);
      for(let i=4;i<w;i+=16)p(x+i,y+7,2,4,ink);
    }else if(name==='plant'){
      p(x,y,16,32,'#f3ddb0');plant(c,x,y);
    }else if(name==='rack'||name==='crate'){
      p(x+2,y+2,w-4,28,'#84533d');
      for(let j=0;j<2;j++)for(let i=2;i<w-12;i+=16){
        crate(c,x+i,y+j*14+1);if((i+j)%3===0)p(x+i+1,y+j*14+2,12,6,mint);
      }
      p(x,y+14,w,2,ink);p(x+1,y+29,w-2,2,gold);
    }else if(name==='belt'||name==='cart'){
      p(x+2,y+3,w-4,22,'#90a4a3');
      for(let i=4;i<w-4;i+=8)p(x+i,y+5,4,18,'#d4e0cf');
      for(let i=4;i<w-12;i+=32)crate(c,x+i,y+7);
      for(let i=2;i<w-6;i+=12)p(x+i,y+27,6,3,gold);
    }else{
      p(x+2,y+3,w-4,26,wood);p(x+2,y+2,w-4,20,'#e7a655');p(x+2,y+2,w-4,3,'#ffda89');
      p(x+7,y+1,25,16,ink);p(x+9,y+3,21,11,'#68b4b9');p(x+10,y+4,8,2,cream);
      p(x+10,y+18,20,3,cream);p(x+36,y+6,12,14,cream);
      for(let j=0;j<3;j++)p(x+38,y+9+j*3,8,1,sea);
      if(name==='clock'){
        p(x+52,y-4,24,24,ink);p(x+54,y-2,20,20,cream);p(x+63,y,2,9,ink);p(x+64,y+7,7,2,ink);
      }else if(name==='printer'){p(x+5,y+4,27,14,ink);p(x+7,y+6,23,6,mint);p(x+10,y+12,17,11,cream);}
      else if(name==='chart')for(let i=0;i<4;i++)p(x+10+i*5,y+11-i*2,3,3+i*2,cream);
    }
  }
  for(const {name,x,y,width:w} of layers.Floors){
    c.font='bold 15px monospace';c.textAlign='center';c.fillStyle=cream;c.fillText(name.toUpperCase(),x+w/2,y+21);
  }
  const labels=['PO','DOCK','RACK','PACK','SKU','LOBBY','MOVE','RTS','PRINT','COUNT','KPI','TEAM'];
  layers.Floors.forEach(({x,y},i)=>{
    p(x+153,y+161,66,13,ink);c.font='bold 11px monospace';c.fillStyle=cream;c.fillText(labels[i],x+186,y+171);
  });
  for(const {x,y,width:w} of layers.Doors){
    p(x,y,w,16,'#c29059');p(x,y+2,w,11,'#efd89b');
    for(let i=2;i<w;i+=8)p(x+i,y+5,4,4,wood);
  }
  c.font='bold 12px monospace';c.fillStyle=cream;c.textAlign='left';c.fillText('GENERAL  •  LPO',12,605);
  return sheet;
}
export function plant(c,x,y){
  const p=paint(c);p(x+2,y+16,12,14,ink);p(x+4,y+18,8,10,wood);p(x+3,y+18,10,3,gold);
  p(x,y+5,16,11,ink);p(x+4,y,8,19,ink);p(x+2,y+7,12,7,sea);p(x+6,y+2,4,14,mint);
  p(x+2,y+6,4,4,'#afd86f');
}
export function sprites(user){
  const sheet=document.createElement('canvas');sheet.width=64;sheet.height=96;
  const c=sheet.getContext('2d'),p=paint(c),seed=parseInt(user.id.slice(0,6),16);
  // Independent identity accents remain stable even when colleagues choose matching outfits.
  const identity=Array.from(user.id).reduce((n,ch)=>Math.imul(n^ch.charCodeAt(0),16777619)>>>0,2166136261);
  const accent='#'+(identity&0xffffff).toString(16).padStart(6,'0');
  const trousers=['#344355','#624c5c','#4d6159','#775b4b'][(identity>>>8)%4];
  const [hair,shirt,acc]=user.avatar.map(v=>v===null?null:Number(v));
  const style=hair??seed%4,color=['#159c90','#5783d5','#eca337','#e46e57','#a77cc6','#7cb34a'][shirt??seed%6];
  const skin=['#ffcb98','#c88858','#945a3e','#edb789'][seed%4],dark=['#463243','#8d5138','#403b4e','#553431'][style];
  for(let dir=0;dir<4;dir++)for(let f=0;f<4;f++){
    c.save();c.translate(f*16,dir*24);
    const bob=f%2;
    p(3,18,10,4,trousers);p(3,21,4,f===1?1:3,ink);p(9,21,4,f===3?1:3,ink);
    c.translate(0,bob);
    p(2,11,12,8,ink);p(3,12,10,6,color);p(2,16,2,3,skin);p(12,16,2,3,skin);
    p(7,13,2,4,accent);
    for(let i=0;i<6;i++)if(identity&(1<<i))p(4+i%3*3,13+Math.floor(i/3)*3,2,1,cream);
    p(1,3,14,8,ink);p(3,1,10,12,ink);p(4,0,8,2,ink);
    p(2,3,12,7,dark);p(4,1,8,4,dark);p(4,2,5,1,'#c28a65');
    if(dir!==3){
      const dx=dir===1?-2:dir===2?2:0;
      p(4+dx,6,8,5,skin);p(5+dx,10,6,2,skin);
      if(dir!==2)p(5+dx,7,1,2,ink);if(dir!==1)p(10+dx,7,1,2,ink);
      if(acc===1)p(4+dx,7,8,1,ink);
    }
    if(style===1){p(1,7,2,7,dark);p(13,7,2,7,dark);}
    if(style===2)for(let x=1;x<15;x+=4)p(x,1,3,4,dark);
    if(style===3)p(dir===1?13:0,5,3,9,dark);
    if(acc===2){p(2,2,12,3,color);p(0,5,16,2,ink);}
    c.restore();
  }
  return sheet;
}
