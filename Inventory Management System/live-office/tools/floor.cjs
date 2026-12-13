// Rebuild the editable Tiled map with node tools/floor.cjs.
const fs=require('fs'),path=require('path');
const rooms=['Purchasing','Receiving','Inventory','Dispatch','Products','Reception','Transfers','Returns','Barcodes','Audit','Planning','Admin'];
const layers=['Floors','Walkable','Obstacles','Doors','Workstations','Foreground'].map((name,i)=>({id:i+1,name,type:'objectgroup',opacity:1,visible:true,objects:[]}));
let id=1;
function add(layer,name,x,y,w=1,h=1,type=''){
  layers[layer].objects.push({id:id++,name,type,x:x*16,y:y*16,width:w*16,height:h*16,rotation:0,visible:true});
}
add(1,'Aisles',0,0,64,39);
rooms.forEach((room,i)=>{
  const x=(i%4)*16,y=Math.floor(i/4)*13;
  add(0,room,x,y,15,11);
  add(2,'wall',x,y,15,2);
  for(const side of [0,14])add(2,'rail',x+side,y+2,1,8);
  for(const side of [0,10])add(2,'partition',x+side,y+10,side?5:6,1);
  add(3,room,x+6,y+10,4);
  const benches=['desk','crate','rack','belt','rack','clock','cart','crate','printer','desk','chart','desk'];
  add(2,benches[i],x+2,y+2,5,2);
  add(2,['desk','chart','printer','rack'][i%4],x+10,y+2,4,2);
  add(2,'plant',x+1,y+8,1,2);
  add(5,'plant',x+1,y+8,1,2);
  for(const dy of [6,8])for(const dx of [4,11,7,13,2,9,5,3,6,8,10,12])add(4,room,x+dx,y+dy);
  for(const dx of [4,11,7,13,2,9,5,3,6,8,10,12])add(4,room,x+dx,y+9);
});
for(let x=1;x<64;x+=2)add(4,'General',x,38);
fs.writeFileSync(path.join(__dirname,'../floor.json'),JSON.stringify({type:'map',version:'1.10',orientation:'orthogonal',renderorder:'right-down',width:64,height:39,tilewidth:16,tileheight:16,infinite:false,layers,tilesets:[],nextobjectid:id,nextlayerid:7}).split('},{"id"').join('},\n{"id"')+'\n');
