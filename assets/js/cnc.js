(() => {
'use strict';
const $=id=>document.getElementById(id), canvas=$('preview'),ctx=canvas.getContext('2d');
let source=null,result=null,raster=null,loadVersion=0,outlineNote="",autoTimer=null,gcodePoints=[],gcodeBounds=null,gcodeFile=null,playFrame=null;


// Squared Euclidean distance to background. Vertical sweep followed by
// the lower envelope of row parabolas, including a white border at the crop.
function insetMask(mask,stride,left,top,w,h,mmPerPixel){
 const mm=Number($('inset').value);
 if(!Number.isFinite(mm)||mm<0.01)throw new Error('Unesi pozitivno uvlačenje u mm (najmanje 0,01).');
 const radius=Math.round(mm/mmPerPixel);
 if(!radius)throw new Error('Uvlačenje je premalo za ovu rezoluciju. Povećaj rezoluciju ili uvlačenje.');
 const n=w+2,dist=new Int32Array(n*(h+2));
 for(let x=1;x<=w;x++){
  let d=0;
  for(let y=1;y<=h;y++){
   d=mask[(top+y-1)*stride+left+x-1]?d+1:0;
   dist[y*n+x]=d*d;
  }
  d=0;
  for(let y=h;y>0;y--){
   const i=y*n+x;
   d=dist[i]?d+1:0;
   dist[i]=Math.min(dist[i],d*d);
  }
 }
 const sites=new Int32Array(n),cuts=new Float64Array(n+1);
 let x0=w,y0=h,x1=-1,y1=-1;
 for(let y=0;y<h;y++){
  const row=(y+1)*n;
  let k=0;
  cuts[0]=-Infinity;
  for(let q=1;q<n;q++){
   let s;
   while(true){
    const p=sites[k];
    s=(dist[row+q]+q*q-dist[row+p]-p*p)/(2*(q-p));
    if(s>cuts[k])break;
    k--;
   }
   sites[++k]=q;cuts[k]=s;
  }
  cuts[k+1]=Infinity;k=0;
  for(let x=1;x<=w;x++){
   while(cuts[k+1]<x)k++;
   const p=sites[k],i=(top+y)*stride+left+x-1;
   if(dist[row+p]+(x-p)**2<=radius*radius){mask[i]=0;continue;}
   x0=Math.min(x0,x-1);x1=Math.max(x1,x-1);y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
 }
 if(x1<0)throw new Error('Distancer je nestao. Smanji uvlačenje ili povećaj širinu prednjeg oblika.');
 outlineNote+='Distancer · uvlačenje ≈ '+(radius*mmPerPixel).toFixed(2)+' mm. Proveri da li su ostali svi tanki delovi. ';
 return [left+x0,top+y0,left+x1,top+y1];
}

function status(message,error=false){$('status').textContent=message;$('status').dataset.error=String(error);}
function scheduleGenerate(){clearTimeout(autoTimer);if(!$('auto-generate').checked||(!source&&$('source-mode').value!=='text'&&!$('editor-use').checked))return;autoTimer=setTimeout(()=>{$('generate').click();},500);}
function clearGcode(){stopGcode();gcodePoints=[];gcodeBounds=null;$('gcode-play').disabled=true;$('gcode-step').disabled=true;$('gcode-position').textContent='Generiši putanju ili učitaj .gcode fajl za pregled.';$('gcode-preview').getContext('2d').clearRect(0,0,1100,500);}
// Show one front-facing piece at design scale; multiply the same path length
// by the number of copies. Back lighting is drawn from the actual CNC contour
// of the inset piece, not from entry, packaging or travel moves.
function neonGeometry(mask,w,h,mmPerPixel,mode=$('cost-neon-center').checked?'center':'contour'){
 const geometry=mode==='center'
  ?CNCNeon.center(mask,w,h,{spur:Number($('neon-spur').value),trim:Number($('neon-trim').value),straight:Number($('neon-straight').value),gap:Number($('neon-gap').value)/mmPerPixel})
  :CNCNeon.contour(mask,w,h,{inset:Number($('neon-inset').value)/mmPerPixel,radius:Number($('neon-radius').value)/mmPerPixel,keep:(Number($('neon-channel').value)/2+1)/mmPerPixel});
 return {mode,geometry};
}
// Colored lines from the image win over the automatic contour or centerline.
function frontNeon(f,mmPerPixel,mode){
 if(!f.neonMask)return neonGeometry(f.mask,f.w,f.h,mmPerPixel,mode);
 // Spur cutting is fixed here: colored lines are thin, so the slider did nothing.
 if(!f.imageNeon){
  const lines=CNCNeon.center(f.neonMask,f.w,f.h,{spur:1.6,trim:0,straight:Number($('neon-straight').value),gap:0});
  const radius=Number($('neon-radius').value)/mmPerPixel,inside=radius>0?CNCNeon.erode(f.mask,f.w,f.h,(Number($('neon-channel').value)/2+0.5)/mmPerPixel):null;
  f.imageNeon={mode:'image',geometry:CNCNeon.round(lines,radius,inside,f.w)};
 }
 return f.imageNeon;
}
// Remove the LED NEON channel (path stroked with the channel width) from the
// mask, so the planner cuts it like any other contour.
function cutChannel(mask,w,h,paths,width,dots=[]){
 const c=document.createElement('canvas');c.width=w;c.height=h;
 const g=c.getContext('2d',{willReadFrequently:true});
 g.lineWidth=width;g.lineCap='round';g.lineJoin='round';g.strokeStyle='#000';g.beginPath();
 for(const path of paths){if(path.length<2)continue;g.moveTo(path[0][0],path[0][1]);for(const [x,y] of path.slice(1))g.lineTo(x,y);}
 g.stroke();
 g.fillStyle='#000';for(const [x,y] of dots){g.beginPath();g.arc(x,y,width/2,0,2*Math.PI);g.fill();}
 const data=g.getImageData(0,0,w,h).data;
 for(let i=0;i<mask.length;i++)if(data[i*4+3]>=128)mask[i]=0;
}
// Manual LED NEON editing on the LED preview. Points are stored in units of
// the front width, so edits survive a new finished width or resolution.
const neonEdit=(()=>{
 const view=$('led-preview'),bar=document.createElement('div');
 bar.className='neon-edit-bar';bar.id='neon-edit-bar';bar.hidden=true;
 bar.innerHTML=`<label class="check"><input id="neon-manual" type="checkbox"> Ručno uređivanje NEON linija</label>
 <span id="neon-tools" hidden>
  <span role="radiogroup" aria-label="Alat za NEON">
   <label class="check"><input type="radio" name="neon-tool" value="move" checked> Pomeri</label>
   <label class="check"><input type="radio" name="neon-tool" value="line"> Prava linija</label>
   <label class="check"><input type="radio" name="neon-tool" value="curve"> Kriva linija</label>
   <label class="check"><input type="radio" name="neon-tool" value="dot"> LED tačka</label>
  </span>
  <button type="button" id="neon-shape" disabled>Prava ↔ kriva</button>
  <button type="button" id="neon-remove" disabled>Obriši izabrano</button>
  <button type="button" id="neon-undo" disabled>↶ Poništi</button>
  <button type="button" id="neon-reset">Vrati automatsku</button>
 </span>
 <small id="neon-edit-help"></small>`;
 view.before(bar);view.tabIndex=0;
 const help={
  move:'Prevuci tačku, liniju ili LED tačku. Klik na tačku linije je izabere (crveno), a Delete ili „Obriši tačku“ je uklanja. Točkić miša ili + i − zumiraju, a prevlačenje praznog dela pomera uvećan prikaz. Dvoklik na liniju dodaje tačku, dvoklik na tačku je briše. Delete briše izabrano, Ctrl+Z poništava.',
  line:'Klik dodaje tačke prave linije, Shift zaključava ugao na 45°. Dvoklik ili Enter završava, klik na prvu tačku zatvara oblik, Esc otkazuje.',
  curve:'Klik dodaje tačke kroz koje prolazi kriva. Dvoklik ili Enter završava, klik na prvu tačku zatvara krivu, Esc otkazuje.',
  dot:'Klik dodaje LED tačku, na primer tačku iznad slova i.'
 };
 let data=null,selected=null,draft=null,hover=null,drag=null,history=[],frame=0,t={fit:1,ox:0,oy:0,w:1};
 const tool=()=>document.querySelector('input[name="neon-tool"]:checked').value;
 const manual=()=>!!$('cost-neon')?.checked&&$('neon-manual').checked;
 const editing=()=>manual()&&!!data&&!!result?.front;
 const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
 const segment=(q,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy,s=l?Math.max(0,Math.min(1,((q[0]-a[0])*dx+(q[1]-a[1])*dy)/l)):0;return dist(q,[a[0]+s*dx,a[1]+s*dy]);};
 function sample(path){
  const p=path.pts,n=p.length;
  if(!path.curve||n<3)return path.closed&&n>2?[...p,p[0]]:p.slice();
  const out=[],count=path.closed?n:n-1,at=i=>path.closed?p[(i+n)%n]:p[Math.max(0,Math.min(n-1,i))];
  // Catmull-Rom: the curve passes through every point the user placed.
  for(let i=0;i<count;i++){
   const a=at(i-1),b=at(i),c=at(i+1),d=at(i+2);
   for(let k=0;k<12;k++){
    const s=k/12,s2=s*s,s3=s2*s;
    out.push([0,1].map(j=>.5*(2*b[j]+(c[j]-a[j])*s+(2*a[j]-5*b[j]+4*c[j]-d[j])*s2+(3*b[j]-a[j]-3*c[j]+d[j])*s3)));
   }
  }
  out.push(path.closed?p[0]:p[n-1]);
  return out;
 }
 function geometry(w){
  const paths=data.paths.map(path=>sample(path).map(([u,v])=>[u*w,v*w])).filter(p=>p.length>1);
  let length=0;for(const p of paths)for(let i=1;i<p.length;i++)length+=dist(p[i],p[i-1]);
  const dots=data.dots.map(([u,v])=>[u*w,v*w]);
  return {paths,dots,points:dots.length,length};
 }
 function seed(f,auto){
  const tolerance=Math.max(1,f.w/500);
  data={aspect:f.h/f.w,dots:(auto.dots||[]).map(([x,y])=>[x/f.w,y/f.w]),paths:auto.paths.filter(p=>p.length>1).map(p=>{
   const closed=p.length>3&&dist(p[0],p.at(-1))<1e-6;
   let pts=CNCNeon.simplify(p,tolerance);if(closed)pts=pts.slice(0,-1);
   return {pts:pts.map(([x,y])=>[x/f.w,y/f.w]),curve:false,closed:closed&&pts.length>2};
  })};
  selected=null;
 }
 function check(value){
  if(value===undefined||value===null)return null;
  const num=x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<100,pt=p=>Array.isArray(p)&&p.length===2&&p.every(num);
  const ok=value&&typeof value==='object'&&typeof value.manual==='boolean'&&(value.data===null||value.data&&num(value.data.aspect)&&Array.isArray(value.data.dots)&&value.data.dots.length<=5000&&value.data.dots.every(pt)&&Array.isArray(value.data.paths)&&value.data.paths.length<=5000&&value.data.paths.every(p=>p&&Array.isArray(p.pts)&&p.pts.length>=2&&p.pts.length<=20000&&p.pts.every(pt)&&typeof p.curve==='boolean'&&typeof p.closed==='boolean'));
  if(!ok)throw new Error('Neispravne LED NEON linije u projektu.');
  return {manual:value.manual,data:value.data&&{aspect:value.data.aspect,dots:value.data.dots.map(p=>[...p]),paths:value.data.paths.map(p=>({pts:p.pts.map(q=>[...q]),curve:p.curve,closed:p.closed}))}};
 }
 const save=()=>({manual:$('neon-manual').checked,data});
 function load(value){data=value?.data||null;$('neon-manual').checked=!!value?.manual;selected=draft=null;history=[];sync();}
 function sync(){
  $('neon-tools').hidden=!$('neon-manual').checked;
  $('neon-edit-help').textContent=$('neon-manual').checked?help[tool()]+' Dok je uređivanje uključeno, klizači i uvlačenje ne menjaju linije.':'Uključi da pomeraš linije i crtaš nove prave i krive linije za NEON.';
  $('neon-undo').disabled=!history.length;
  $('neon-remove').disabled=!selected;
  $('neon-remove').textContent=selected?.vertex!==undefined?'Obriši tačku':'Obriši izabrano';
  $('neon-shape').disabled=selected?.type!=='path';
  view.style.cursor=editing()&&tool()!=='move'?'crosshair':'';view.style.touchAction=editing()?'none':'';
 }
 function redraw(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;costs.refresh();sync();});}
 function push(){history.push(JSON.stringify(data));if(history.length>100)history.shift();}
 function changed(){
  redraw();
  if(!result)return;
  $('confirm').checked=false;$('confirm').disabled=true;$('download').disabled=true;
  if($('auto-generate').checked){status('NEON linije su promenjene. Pripremam G-code sa novim kanalom…');scheduleGenerate();}
  else status('NEON linije su promenjene. Ponovo generiši putanju da G-code dobije novi kanal.');
 }
 function finish(){
  if(draft&&draft.pts.length>=2){push();data.paths.push(draft);selected={type:'path',index:data.paths.length-1};draft=null;hover=null;changed();}
  else{draft=null;hover=null;redraw();}
 }
 // Drop one point; a line left with a single point is removed.
 function removeVertex(index,vertex){
  const path=data.paths[index];
  if(path.pts.length<=2){data.paths.splice(index,1);selected=null;}
  else{path.pts.splice(vertex,1);if(path.closed&&path.pts.length<3)path.closed=false;selected={type:'path',index};}
  changed();
 }
 function remove(){
  if(!selected)return;
  push();
  if(selected.vertex!==undefined){removeVertex(selected.index,selected.vertex);return;}
  if(selected.type==='path')data.paths.splice(selected.index,1);else data.dots.splice(selected.index,1);
  selected=null;changed();
 }
 const unit=e=>{const r=view.getBoundingClientRect(),x=(e.clientX-r.left)*view.width/r.width,y=(e.clientY-r.top)*view.height/r.height;return [(x-t.ox)/(t.fit*t.w),(y-t.oy)/(t.fit*t.w)];};
 const reach=()=>9*view.width/view.getBoundingClientRect().width/(t.fit*t.w);
 // Shift snaps the new direction from the previous point to 45° steps.
 function snap(q,e,from){
  if(!e.shiftKey||!from)return q;
  const d=dist(q,from),a=Math.round(Math.atan2(q[1]-from[1],q[0]-from[0])/(Math.PI/4))*Math.PI/4;
  return [from[0]+d*Math.cos(a),from[1]+d*Math.sin(a)];
 }
 function hit(q){
  const r=reach(),order=[...data.paths.keys()];
  if(selected?.type==='path')order.unshift(selected.index);
  for(const i of order){const pts=data.paths[i].pts;for(let k=0;k<pts.length;k++)if(dist(pts[k],q)<r)return {type:'vertex',index:i,vertex:k};}
  for(let i=0;i<data.dots.length;i++)if(dist(data.dots[i],q)<r*1.4)return {type:'dot',index:i};
  for(const i of order){const s=sample(data.paths[i]);for(let k=1;k<s.length;k++)if(segment(q,s[k-1],s[k])<r)return {type:'path',index:i};}
  return null;
 }
 view.addEventListener('pointerdown',e=>{
  if(!editing()||e.button!==0)return;
  e.preventDefault();view.focus();
  const q=unit(e),mode=tool();
  if(mode==='move'){
   const h=hit(q);
   selected=h?{type:h.type==='dot'?'dot':'path',index:h.index,vertex:h.type==='vertex'?h.vertex:undefined}:null;
   const frame=view.parentElement;
   if(h){drag={hit:h,start:q,base:JSON.stringify(data),moved:false};view.setPointerCapture(e.pointerId);}
   // When zoomed in, dragging an empty spot pans the view.
   else if(frame.scrollWidth>frame.clientWidth+1||frame.scrollHeight>frame.clientHeight+1){drag={pan:true,x:e.clientX,y:e.clientY,left:frame.scrollLeft,top:frame.scrollTop,moved:false};view.setPointerCapture(e.pointerId);view.style.cursor='grabbing';}
   redraw();
  }else if(mode==='dot'){push();data.dots.push(q);selected={type:'dot',index:data.dots.length-1};changed();}
  else if(!draft){draft={pts:[q],curve:mode==='curve',closed:false};selected=null;redraw();}
  else{
   if(draft.pts.length>2&&dist(q,draft.pts[0])<reach()){draft.closed=true;finish();return;}
   const p=snap(q,e,draft.pts.at(-1));
   if(dist(p,draft.pts.at(-1))>reach()/3)draft.pts.push(p);
   redraw();
  }
 });
 view.addEventListener('pointermove',e=>{
  if(!editing())return;
  const q=unit(e);
  if(drag?.pan){const frame=view.parentElement;frame.scrollLeft=drag.left-(e.clientX-drag.x);frame.scrollTop=drag.top-(e.clientY-drag.y);return;}
  if(drag){
   const dx=q[0]-drag.start[0],dy=q[1]-drag.start[1],h=drag.hit;
   if(!drag.moved&&Math.hypot(dx,dy)<reach()/3)return;
   if(!drag.moved){history.push(drag.base);if(history.length>100)history.shift();drag.moved=true;}
   const base=JSON.parse(drag.base);
   if(h.type==='vertex'){
    const pts=base.paths[h.index].pts,from=pts[h.vertex-1]||pts[h.vertex+1];
    data.paths[h.index].pts[h.vertex]=snap([pts[h.vertex][0]+dx,pts[h.vertex][1]+dy],e,from);
   }else if(h.type==='path')data.paths[h.index].pts=base.paths[h.index].pts.map(([u,v])=>[u+dx,v+dy]);
   else data.dots[h.index]=[base.dots[h.index][0]+dx,base.dots[h.index][1]+dy];
   redraw();
  }else if(draft){hover=snap(q,e,draft.pts.at(-1));redraw();}
  else if(tool()==='move'){const h=hit(q);view.style.cursor=h?(h.type==='path'?'grab':'move'):'';}
 });
 const release=()=>{if(drag?.pan){drag=null;view.style.cursor='';return;}if(!drag)return;const moved=drag.moved;drag=null;if(moved)changed();else redraw();};
 view.addEventListener('pointerup',release);view.addEventListener('pointercancel',release);
 view.addEventListener('dblclick',e=>{
  if(!editing())return;
  e.preventDefault();
  if(draft){
   // Both clicks of a double-click already added the same point.
   while(draft.pts.length>2&&dist(draft.pts.at(-1),draft.pts.at(-2))<reach())draft.pts.pop();
   finish();return;
  }
  if(tool()!=='move')return;
  const q=unit(e),h=hit(q);
  if(h?.type==='vertex'){
   push();removeVertex(h.index,h.vertex);
  }else if(h?.type==='path'){
   const path=data.paths[h.index],pts=path.pts;let best=0,distance=Infinity;
   const edges=path.closed?pts.length:pts.length-1;
   for(let k=0;k<edges;k++){const d=segment(q,pts[k],pts[(k+1)%pts.length]);if(d<distance){distance=d;best=k;}}
   push();pts.splice(best+1,0,q);changed();
  }
 });
 view.addEventListener('keydown',e=>{
  if(!editing())return;
  if(e.key==='Escape'&&draft){draft=null;hover=null;redraw();e.preventDefault();}
  else if(e.key==='Enter'&&draft){finish();e.preventDefault();}
  else if((e.key==='Delete'||e.key==='Backspace')&&selected){remove();e.preventDefault();}
  else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){undo();e.preventDefault();}
 });
 function undo(){if(!history.length)return;data=JSON.parse(history.pop());selected=null;draft=null;changed();}
 $('neon-undo').addEventListener('click',undo);
 $('neon-remove').addEventListener('click',remove);
 $('neon-shape').addEventListener('click',()=>{if(selected?.type!=='path')return;push();const path=data.paths[selected.index];path.curve=!path.curve;changed();});
 $('neon-reset').addEventListener('click',()=>{
  const f=result?.front;
  if(data)push();
  if(f)seed(f,frontNeon(f,f.scale).geometry);else data=null;
  draft=null;changed();
 });
 for(const input of document.querySelectorAll('input[name="neon-tool"]'))input.addEventListener('change',()=>{if(draft)finish();selected=tool()==='move'?selected:null;sync();redraw();});
 $('neon-manual').addEventListener('change',()=>{draft=null;selected=null;sync();});
 function trace(g,pts){g.moveTo(t.ox+pts[0][0]*t.w*t.fit,t.oy+pts[0][1]*t.w*t.fit);for(const [u,v] of pts.slice(1))g.lineTo(t.ox+u*t.w*t.fit,t.oy+v*t.w*t.fit);}
 // Draw handles, the selection and the line being drawn over the preview.
 function overlay(g){
  if(!editing())return;
  const xy=([u,v])=>[t.ox+u*t.w*t.fit,t.oy+v*t.w*t.fit];
  data.paths.forEach((path,i)=>{
   const on=selected?.type==='path'&&selected.index===i,size=on?8:5;
   if(on){g.beginPath();trace(g,sample(path));g.strokeStyle='#4fc3ff';g.lineWidth=2;g.stroke();}
   g.fillStyle=on?'#4fc3ff':'rgba(255,255,255,.6)';
   path.pts.forEach((p,k)=>{
    const [x,y]=xy(p);
    if(on&&selected.vertex===k){g.fillStyle='#ff5a4f';g.fillRect(x-6,y-6,12,12);g.fillStyle='#4fc3ff';}
    else g.fillRect(x-size/2,y-size/2,size,size);
   });
  });
  if(selected?.type==='dot'&&data.dots[selected.index]){const [x,y]=xy(data.dots[selected.index]);g.beginPath();g.arc(x,y,10,0,2*Math.PI);g.strokeStyle='#4fc3ff';g.lineWidth=2;g.stroke();}
  if(draft){
   const pts=hover?[...draft.pts,hover]:draft.pts;
   if(pts.length>1){g.beginPath();trace(g,sample({...draft,pts}));g.setLineDash([6,4]);g.strokeStyle='#ffe08a';g.lineWidth=2;g.stroke();g.setLineDash([]);}
   g.fillStyle='#ffe08a';for(const p of draft.pts){const [x,y]=xy(p);g.beginPath();g.arc(x,y,4,0,2*Math.PI);g.fill();}
  }
 }
 // Geometry for the given front: manual lines if edited, otherwise null.
 function lines(f,auto){
  if(!manual())return null;
  if(!data){if(!auto)return null;seed(f,auto());}
  return geometry(f.w);
 }
 function show(neon,f,fit,ox,oy){
  bar.hidden=!neon;if(f)t={fit,ox,oy,w:f.w};
  if(data&&selected&&!(selected.type==='path'?data.paths[selected.index]:data.dots[selected.index]))selected=null;
  sync();
 }
 sync();
 return {lines,show,overlay,save,check,load,manual,moved:f=>manual()&&data&&Math.abs(f.h/f.w-data.aspect)>.02*data.aspect};
})();
let neonMetres=0;
function renderLighting(led,neon,mode,rearEstimate,fmt){
 neonMetres=0;
 const panel=$('led-preview-panel'),view=$('led-preview'),g=view.getContext('2d'),desc=$('led-preview-summary');
 panel.hidden=!led&&!neon;
 $('led-preview-neon-legend').hidden=!neon;
 $('led-preview-cob-legend').hidden=!led;
 neonEdit.show(neon);
 if(panel.hidden)return '';
 g.clearRect(0,0,view.width,view.height);
 g.fillStyle='#101c26';g.fillRect(0,0,view.width,view.height);
 if(!result?.front){
  desc.textContent='Generiši putanju za prikaz i metražu LED trake.';
  return neon?'Generiši putanju za metražu.':'';
 }
 const f=result.front,copies=result.copies||1;
 if(!f.canvas){
  const c=document.createElement('canvas');c.width=f.w;c.height=f.h;
  const cx=c.getContext('2d'),image=cx.createImageData(f.w,f.h);
  for(let i=0;i<f.mask.length;i++)if(f.mask[i]){
   const k=4*i;image.data[k]=77;image.data[k+1]=93;image.data[k+2]=108;image.data[k+3]=255;
  }
  cx.putImageData(image,0,0);f.canvas=c;
 }
 const fit=Math.min((view.width-100)/f.w,(view.height-100)/f.h),ox=(view.width-f.w*fit)/2,oy=(view.height-f.h*fit)/2;
 neonEdit.show(neon,f,fit,ox,oy);
 g.imageSmoothingEnabled=true;g.drawImage(f.canvas,ox,oy,f.w*fit,f.h*fit);
 g.lineJoin='round';g.lineCap='round';
 const summaries=[];
 if(led){
  const p=result.placements?.[0]||{x:0,y:0},pad=result.pad*result.scale;
  const x0=p.x+pad,y0=p.y+pad;
  // Limit to the first copy's finished edges and restore its offset into the front outline.
  const bounds={x0:p.x-1e-6,y0:p.y-1e-6,x1:p.x+(result.partTotalX||result.totalX)+1e-6,y1:p.y+(result.partTotalY||result.totalY)+1e-6};
  const within=q=>q.x>=bounds.x0&&q.x<=bounds.x1&&-q.y>=bounds.y0&&-q.y<=bounds.y1;
  const xy=q=>[ox+((q.x-x0)/f.scale+f.dx)*fit,oy+((-q.y-y0)/f.scale+f.dy)*fit];
  g.beginPath();
  for(let i=1;i<result.moves.length;i++){
   const a=result.moves[i-1],b=result.moves[i];if(b.type!=='contour'||!within(a)||!within(b))continue;
   g.moveTo(...xy(a));g.lineTo(...xy(b));
  }
  g.strokeStyle='#61e8f1';g.lineWidth=3;g.setLineDash([8,5]);g.stroke();g.setLineDash([]);
  summaries.push('COB iza oblika: '+fmt.format(rearEstimate||0)+' m');
 }
 let label='';
 if(neon){
  // No geometry changes on mode switch; cache both path variants per result.
  const auto=()=>{if(f.neonMask)return frontNeon(f).geometry;if(f.neon?.mode!==mode)f.neon=neonGeometry(f.mask,f.w,f.h,f.scale,mode);return f.neon.geometry;};
  const geometry=neonEdit.lines(f,auto)||auto();
  const per=geometry.length*f.scale/1000,total=per*copies;neonMetres=total;
  g.beginPath();
  for(const path of geometry.paths){
   if(path.length<2)continue;
   g.moveTo(ox+path[0][0]*fit,oy+path[0][1]*fit);
   for(const [x,y] of path.slice(1))g.lineTo(ox+x*fit,oy+y*fit);
  }
  if(!led){g.strokeStyle='#05090d';g.globalAlpha=.75;g.lineWidth=Math.max(1,Number($('neon-channel').value)/f.scale*fit);g.stroke();g.globalAlpha=1;}
  g.strokeStyle='#ffb950';g.lineWidth=7;g.globalAlpha=.35;g.shadowColor='#ffd271';g.shadowBlur=15;g.stroke();
  g.globalAlpha=1;g.shadowBlur=0;g.strokeStyle='#fff0b1';g.lineWidth=3;g.stroke();
  for(const [x,y] of geometry.dots||[]){
   g.beginPath();g.arc(ox+x*fit,oy+y*fit,Math.max(4,Number($('neon-channel').value)/f.scale*fit/2),0,2*Math.PI);
   g.fillStyle='#fff0b1';g.shadowColor='#ffd271';g.shadowBlur=15;g.fill();g.shadowBlur=0;
  }
  if(total>0){
   const metres=n=>n>0&&n<.01?'< 0,01':fmt.format(n);
   label=metres(total)+' m LED NEON'+(copies>1?' ('+metres(per)+' m × '+copies+')':'');
  }else label='Nema dovoljno duge putanje za LED NEON u ovom režimu.';
  summaries.push(label);
  if(geometry.dots?.length) summaries.push('LED tačke: '+geometry.dots.length+' (nisu u metraži)');
  if(f.neonMask&&!neonEdit.manual())summaries.push('Linije u boji sa slike');
  if(neonEdit.manual()){summaries.push('Ručno uređene linije');if(neonEdit.moved(f))summaries.push('Oblik se promenio posle uređivanja: proveri linije ili klikni „Vrati automatsku“');}
  neonEdit.overlay(g);
 }
 desc.textContent=summaries.join(' · ')+(copies>1?' · Prikazan jedan komad.':'');
 return label;
}
function setupCosts(){
 const prices=JSON.parse($('cnc-prices').textContent);
 const strips=prices.led_trake.filter(item=>item.v===24);
 const panel=document.createElement('section');
 panel.className='cnc-preview';
 panel.id='cnc-costs';
 const fmt=new Intl.NumberFormat('sr-Latn-RS',{maximumFractionDigits:2});
 const money=n=>fmt.format(n)+' din';
 panel.innerHTML=`
 <header><h2>Procena cene</h2></header>
 <div class="cost-body-inner">
 <div class="cost-options">
 <label class="check"><input id="cost-finish" type="checkbox"> Farbanje (šmirglanje ili 1 cm u boji stirodura) (+${money(prices.zavrsna_obrada)})</label>
 </div>
 <div class="led-inset-row">
  <label class="check"><input id="cost-led" type="checkbox"> Postavi LED traku na distancer – sužen oblik</label>
  <label id="spacer-settings" hidden>Uvlačenje (mm)<input type="number" id="inset" min="0.01" step="any" required value="10"></label>
 </div>
 <div id="cost-led-options" hidden>
 <small>Putanja je za distancer. Uvlačenje se meri od svake ivice, uključujući otvore. Tanki delovi mogu nestati. Za prednji oblik isključi LED opciju i generiši zaseban fajl.</small>
 <div style="margin:12px 0 6px"><strong>COB LED traka · 24 V</strong></div>
 <div class="cost-options" role="radiogroup" aria-label="Boja trake">
  <strong>Boja:</strong>
  <label class="check"><input id="cost-color-bela" type="radio" name="cost-strip-color" value="bela"> Bela</label>
  <label class="check"><input id="cost-color-zuta" type="radio" name="cost-strip-color" value="zuta" checked> Žuta</label>
  <label class="check"><input id="cost-color-rgb" type="radio" name="cost-strip-color" value="rgb"> RGB</label>
 </div>
 <div class="cost-options" role="radiogroup" aria-label="Zaštita trake">
  <strong>Tip:</strong>
  <label class="check"><input id="cost-type-standard" type="radio" name="cost-strip-type" value="standard" checked> Obična</label>
  <label class="check"><input id="cost-type-water" type="radio" name="cost-strip-type" value="water"> Vodootporna</label>
 </div>
 <small style="display:block;margin:6px 0">Nedostupne kombinacije nemaju proizvod u cenovniku.</small>
 <small id="cost-strip-info" style="display:block;overflow-wrap:anywhere"></small>
 <label class="check"><input id="cost-stripInclude" type="checkbox" checked> Uključi LED traku (isključi ako traku kupuješ sam)</label>
 <label class="check"><input id="cost-power" type="checkbox" checked> Uključi napajanje (24 V)</label>
 </div>
 <label class="check"><input id="cost-neon" type="checkbox"> Postavi LED NEON</label>
 <div id="cost-neon-options" hidden>
  <small id="neon-image-note" hidden>NEON prati linije u boji sa slike. Izbor „Po konturi” ili „Po sredini slova”, uvlačenje, razmak na spojevima, odsecanje kratkih grana i skraćivanje krajeva se ne primenjuju.</small>
  <div class="cost-options" id="neon-mode-row" role="radiogroup" aria-label="Putanja LED NEON">
   <label class="check"><input id="cost-neon-contour" name="cost-neon-mode" type="radio" value="contour" checked> Po konturi</label>
   <label class="check"><input id="cost-neon-center" name="cost-neon-mode" type="radio" value="center"> Po sredini slova</label>
  </div>
  <div class="cnc-fields neon-fields">
   <label id="neon-inset-row">Uvlačenje od ivice (mm)<input id="neon-inset" type="number" min="0" max="200" step="any" value="5"></label>
   <label>Širina kanala (mm)<input id="neon-channel" type="number" min="1" max="100" step="any" value="6"></label>
   <label id="neon-radius-row">Radijus savijanja (mm)<input id="neon-radius" type="number" min="0" max="200" step="any" value="15"></label>
  </div>
  <small id="neon-radius-note">Najmanji radijus luka na uglovima kanala, da NEON može da se savije. Spoljna kontura oblika se ne menja. Po konturi: spoljni uglovi se zaobljavaju ka sredini slova; unutrašnji se šire najviše do pola kanala + 1 mm od ivice. Linije u boji: uglovi se zaobljavaju, krajevi ostaju, a luk ostaje bar pola kanala + 0,5 mm unutar oblika. Na kratkim delovima luk je manji. Proveri najmanji radijus u specifikaciji NEON-a. 0 = oštri uglovi.</small>
  <div id="neon-center-settings" hidden>
   <div id="neon-gap-row"><label>Razmak na spojevima (mm)<input id="neon-gap" type="number" min="0" max="100" step="any" value="6"></label>
   <small>Potez koji prolazi kroz spoj (stub slova B, K) ostaje jedna cev; ostali potezi se završavaju ovoliko pre njega. 0 = cevi se spajaju.</small></div>
   <div id="neon-spur-row"><label>Odsecanje kratkih grana <output id="neon-spur-value"></output><input id="neon-spur" type="range" min="0" max="4" step="0.1" value="1.6"></label>
   <small>Grana ka uglu kraća od ovog broja × pola debljine slova se uklanja. 0 = bez odsecanja.</small></div>
   <div id="neon-trim-row"><label>Skraćivanje krajeva u uglovima <output id="neon-trim-value"></output><input id="neon-trim" type="range" min="0" max="1" step="0.05" value="0.55"></label>
   <small>Slobodan kraj se skraćuje gde je slovo uže od ovog dela uobičajene debljine. 0 = bez skraćivanja.</small></div>
   <label>Ispravljanje pravih delova <output id="neon-straight-value"></output><input id="neon-straight" type="range" min="0" max="0.6" step="0.05" value="0.4"></label>
   <small>Deo linije koji odstupa od prave manje od ovog broja × pola debljine slova (ili linije u boji) postaje prava linija. Krivine ostaju glatke. 0 = isključeno.</small>
  </div>
  <small id="neon-channel-note"></small>
  <output id="cost-neon-length" aria-live="polite"></output>
  <label class="check"><input id="cost-neonPower" type="checkbox" checked> Uključi napajanje (12 V)</label>
  <small id="cost-neon-note">Prednja strana oblika. Metraža je procena bez rezerve. LED NEON se računa ${money(prices.neon_po_metru)}/m i kablovi ${money(prices.kablovi_po_metru)}/m po toj metraži, uz lemljenje ${money(prices.neon_lemljenje)}. Za LED i NEON seče se stirodur.</small>
 </div>
 <div id="cost-detail" style="margin-top:14px"></div>
 <output id="cost-total" aria-live="polite" style="display:block;background:#183d38;color:white;padding:14px;border-radius:12px;margin:12px 0;font-size:22px;font-weight:700"></output>
 <small id="cost-note" hidden>Cene traka su prema ponudama prodavaca. Nabavka je uključena u cenu lemljenja i lepljenja. Dužina prati sve konture i kopije bez okvira i prelaza žice. Na snagu trake dodajemo ${prices.rezerva_procenat}% rezerve.</small></div>`;
 if($('cnc-side'))$('cnc-side').append(panel);else $('led-preview-panel').before(panel);
 // NEON path settings change the drawing, not the price: they live in the LED preview.
 const geometry=document.createElement('div');geometry.id='neon-geometry';geometry.className='neon-geometry';geometry.hidden=true;
 geometry.innerHTML='<strong class="neon-geometry-title">Putanja LED NEON</strong>';
 geometry.append($('neon-image-note'),$('neon-mode-row'),panel.querySelector('.neon-fields'),$('neon-radius-note'),$('neon-center-settings'),$('neon-channel-note'));
 $('led-preview-summary').after(geometry);
 const field=id=>$('cost-'+id);
 const colors=['bela','zuta','rgb'];
 const types=[['standard',false],['water',true]];
 const colorField=color=>field('color-'+color),typeField=type=>field('type-'+type);
 const currentColor=()=>colors.find(color=>colorField(color).checked);
 const currentWater=()=>typeField('water').checked;
 const selected=()=>strips.find(item=>item.boja===currentColor()&&(item.vodootporna===true)===currentWater());
 let baselineRows=null,currentRows=new Set(),completeRows=new Set(),armedAt=0;const appearedRows=new Map();
 function setStrip(strip){
  for(const color of colors)colorField(color).checked=strip?.boja===color;
  for(const [type,water] of types)typeField(type).checked=!!strip&&(strip.vodootporna===true)===water;
 }
 function syncStrip(){
  for(const color of colors)colorField(color).disabled=!strips.some(item=>item.boja===color);
  const candidates=strips.filter(item=>item.boja===currentColor());
  const strip=selected()||candidates[0]||strips[0];
  setStrip(strip);
  for(const [type,water] of types)typeField(type).disabled=!strips.some(item=>item.boja===strip?.boja&&(item.vodootporna===true)===water);
 }
 let previous,estimate=null;
 function refresh(){
  if(previous!==result){
   previous=result;estimate=null;
   if(result){
    let mm=0;
    for(let i=1;i<result.moves.length;i++){
     const a=result.moves[i-1],b=result.moves[i];
     if(b.type==='contour')mm+=Math.hypot(b.x-a.x,b.y-a.y);
    }
    estimate=Math.ceil(mm/10-1e-9)/100;
   }
  }

  syncStrip();
  const detail=field('detail'),total=field('total');
  detail.replaceChildren();
  currentRows=new Set();
  const {led,neon,neonMode,finish,powerSupply,stripInclude}=read();
   field('neon-options').hidden=!neon;$('neon-geometry').hidden=!neon;
   // Colored lines from an image ignore the mode, inset, gap and end trim.
   const fromImage=!!result?.front?.neonMask||$('source-mode').value==='image'&&$('neon-from-color').checked;
   $('neon-image-note').hidden=!fromImage;
   $('neon-mode-row').hidden=fromImage;
   $('neon-center-settings').hidden=!fromImage&&neonMode!=='center';
   $('neon-inset-row').hidden=fromImage||neonMode!=='contour';
   $('neon-radius-row').hidden=$('neon-radius-note').hidden=!fromImage&&neonMode!=='contour';
   $('neon-spur-row').hidden=fromImage;
   $('neon-gap-row').hidden=fromImage;
   $('neon-trim-row').hidden=fromImage;
   $('neon-spur-value').value=fmt.format(Number($('neon-spur').value));
   $('neon-trim-value').value=fmt.format(Number($('neon-trim').value));
   $('neon-straight-value').value=fmt.format(Number($('neon-straight').value));
   $('neon-channel-note').textContent=led?'Kanal nije u ovom G-code-u: fajl je za distancer. Za prednji oblik sa kanalom isključi LED distancer i generiši zaseban fajl.':'G-code seče kanal kroz ceo komad, pa delovi oblika ostaju odvojeni; zalepi ih na podlogu. Kanal je centriran na putanju NEON-a.';
   const lighting=renderLighting(led,neon,neonMode,estimate,fmt);
   field('neon-length').textContent=lighting;
   const totalLabel=neon&&!(neonMetres>0)?'Ukupno bez LED NEON ':'Ukupno ';
  const strip=selected();
  const water=strip?.vodootporna===true,color=strip?.boja;
  const info=field('strip-info');
  info.textContent=strip?strip.radnja+' · '+strip.naziv:'Nema dostupnih traka od 24 V.';
  if(strip?.url){
   const link=document.createElement('a');link.href=strip.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=strip.url_label||'Proizvod i dostupnost';
   info.append(' · ',link);
  }
  if(strip)info.append(' · '+money(strip.din_m)+'/m');
  field('led-options').hidden=field('note').hidden=!led;
  $('spacer-settings').hidden=!$('cost-led').checked;
  let sum=0;
  function row(label,cost){
   const line=document.createElement('div'),name=document.createElement('span'),amount=document.createElement('strong');
   line.style.cssText='display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid #ddd';
   amount.style.whiteSpace='nowrap';
   name.textContent=label;
   amount.textContent=(sum?'+ ':'')+money(cost);
   line.append(name,amount);detail.append(line);sum+=cost;
   // After a change in the price panel, a row that was not there before glows
   // briefly (also when it appears after the path is generated again).
   const key=label.split(' · ')[0].replace(/[\d.,]+/g,'#'),now=performance.now();
   currentRows.add(key);
   if(baselineRows&&now-armedAt<8000&&!baselineRows.has(key)&&!appearedRows.has(key))appearedRows.set(key,now);
   const since=now-(appearedRows.get(key)??-1e9);
   if(since<1600){line.classList.add('cost-row-new');line.style.animationDelay=-since+'ms';}else appearedRows.delete(key);
  }
  // Lit signs are always cut from XPS: the main carrier plus the narrowed shape.
  const lit=led||neon;
  if(lit)row('Sečenje glavnog nosećeg stirodura',prices.stirodur);
  else if($('bed').value==='1250x600')row('Sečenje stirodura',prices.stirodur);
  else row('Sečenje stiropora',prices.secenje);
  if(finish)row('Farbanje (šmirglanje ili 1 cm u boji stirodura)',prices.zavrsna_obrada);
  if(lit)row('Sečenje suženog oblika od stirodura',prices.distancer);
  const supply=(list,watts)=>{const required=Math.ceil(watts*(100+prices.rezerva_procenat)/100-1e-9),largest=list[list.length-1],count=Math.ceil(required/largest.w),rest=required-(count-1)*largest.w,last=list.filter(item=>item.w>=rest).reduce((a,b)=>b.din<a.din?b:a);return {required,count,largest,last,din:(count-1)*largest.din+last.din};};
  if(neon&&neonMetres>0){
   row('LED NEON '+fmt.format(neonMetres)+' m × '+money(prices.neon_po_metru)+'/m',Math.round(neonMetres*prices.neon_po_metru));
   row('Lemljenje LED NEON-a',prices.neon_lemljenje);
   row('Kablovi za LED NEON · '+fmt.format(neonMetres)+' m × '+money(prices.kablovi_po_metru)+'/m',Math.round(neonMetres*prices.kablovi_po_metru*100)/100);
   if(read().neonPower){const p=supply(prices.napajanja_12v,neonMetres*prices.neon_w_m);row('Napajanje za LED NEON 12 V · '+(p.count>1?(p.count-1)+' × '+p.largest.w+' W + ':'')+p.last.w+' W',p.din);detail.append('Snaga LED NEON-a '+fmt.format(neonMetres*prices.neon_w_m)+' W ('+prices.neon_w_m+' W/m) · sa rezervom '+p.required+' W. ');}
  }
  if(!led){total.textContent=totalLabel+money(sum);completeRows=currentRows;return;}
  if(!strip){total.textContent='Izaberi dostupnu LED traku od 24 V.';return;}
  row(stripInclude?'Nabavka, lemljenje i lepljenje dioda':'Lemljenje i lepljenje dioda · traka kupca',prices.lepljenje[water?'vodootporna':'standardna']);
  if(!estimate){total.textContent='Fiksno '+money(sum)+' · Generiši putanju za ukupnu cenu.';return;}
  const rate=strip.din_m;
  const watts=strip.w_m;
  const power=estimate*watts;
  const required=Math.ceil(power*(100+prices.rezerva_procenat)/100-1e-9);
  const supplies=prices.napajanja;
  const largest=supplies[supplies.length-1];
  const count=Math.ceil(required/largest.w);
  const last=supplies.find(item=>item.w>=required-(count-1)*largest.w);
  if(stripInclude)row('LED traka · '+strip.radnja+' · '+fmt.format(estimate)+' m × '+money(rate)+'/m · '+watts+' W/m',Math.round(estimate*rate*100)/100);
  const units=count>1?(count-1)+' × '+largest.w+' W + ':'';
  if(powerSupply)row((water?'Vodootporno napajanje (procena)':'Napajanje')+' 24 V · '+units+last.w+' W',
   ((count-1)*largest.din+last.din)*(water?prices.vodootporno_napajanje_faktor:1));
  if(color==='rgb')row('RGB kontroler 24 V',prices.rgb_kontroler);
  detail.append('Snaga trake '+fmt.format(power)+' W · sa rezervom '+required+' W'+(count>1?' · procena za odvojene segmente':''));
  total.textContent=totalLabel+money(sum);completeRows=currentRows;
 }
 for(const box of [panel,geometry])box.addEventListener('input',()=>{
  // Rows of the last complete estimate never glow, even if a regeneration
  // briefly hides them.
  baselineRows=new Set([...currentRows,...completeRows]);armedAt=performance.now();
  refresh();updateUrl();
 });
 function read(){
  return {neonPower:field('neonPower').checked,finish:field('finish').checked,strip:selected()?.id||'',led:field('led').checked,neon:field('neon').checked,neonMode:field('neon-center').checked?'center':'contour',powerSupply:field('power').checked,stripInclude:field('stripInclude').checked};
 }
 function restore(data){
  for(const key of ['led','neon','finish'])field(key).checked=data?.[key]===true;
  field('power').checked=data?.powerSupply!==false;
  field('stripInclude').checked=data?.stripInclude!==false;
  field('neonPower').checked=data?.neonPower!==false;
  field('neon-center').checked=data?.neonMode==='center';
  field('neon-contour').checked=!field('neon-center').checked;
  const strip=strips.find(item=>item.id===data?.strip)||strips.find(item=>item.boja===data?.color&&(item.vodootporna===true)===(data?.water===true))||strips[0];
  setStrip(strip);
  refresh();
 }
 refresh();
 return {refresh,read,restore};
}
const costs=setupCosts();
 let fixedInitialized=false,typedWidth=false,widthCommit=false;
 // The board is always drawn with the real scale; the checkbox stays hidden only for old links/projects.
 $('fixed-scale').checked=true;
 function syncFixedScale(normalize=true,amend=true){const enabled=$('fixed-scale').checked,b=CNCEditor.extent(),active=enabled&&$('editor-use').checked&&!!b;
  // Ignored elements keep the scale: reset only when the editor is really empty.
  if(!enabled||!CNCEditor.extent(true))fixedInitialized=false;
  if(active){if(!fixedInitialized&&normalize){try{const {editorWidth}=makeMask(true,true);CNCEditor.normalizeScale(Number($('width').value),editorWidth,amend);fixedInitialized=true;CNCEditor.redraw();return true;}catch(error){CNCEditor.redraw();status(error.message,true);return false;}}if(fixedInitialized&&!typedWidth)$('width').value=Number((CNCEditor.extent().w*CNCEditor.fixedMmPerUnit).toFixed(3));}
  CNCEditor.redraw();return true;
 }
 // A new width rescales the whole drawing once typing is finished (Enter or leaving the field).
 $('width').addEventListener('change',()=>{if(!$('editor-use').checked||!CNCEditor.extent()||!$('width').checkValidity()||!(Number($('width').value)>0))return;fixedInitialized=false;typedWidth=false;if(syncFixedScale(true,false)){widthCommit=true;CNCEditor.commit();}});
 $('bed').addEventListener('input',()=>CNCEditor.redraw());
 document.addEventListener('cnc-editor-drag-preview',()=>{if(fixedInitialized&&$('fixed-scale').checked&&$('editor-use').checked){const b=CNCEditor.extent();if(b)$('width').value=Number((b.w*CNCEditor.fixedMmPerUnit).toFixed(3));}});

function invalidate(){clearTimeout(autoTimer);if(!gcodeFile)clearGcode();result=null;costs.refresh();raster=null;$('confirm').checked=false;$('confirm').disabled=true;$('download').disabled=true;$('progress').disabled=true;$('stats').replaceChildren();$('code').textContent='Generiši novu putanju.';$('code-line-count').textContent='(0 linija)';draw();}
function draw(){
 ctx.clearRect(0,0,canvas.width,canvas.height);
 if(!result){ctx.fillStyle='#82978c';ctx.font='22px sans-serif';ctx.textAlign='center';ctx.fillText(source?'Slika je učitana. Generiši putanju.':'Tvoja sledeća ideja počinje ovde.',550,380);return;}
 const [bedX,bedY]=$('bed').value.split('x').map(Number),showBoard=$('fixed-scale').checked&&$('bed').value!=='none'&&!result.copies,viewX=showBoard?bedX:result.totalX,viewY=showBoard?bedY:result.totalY;
  const fit=Math.min(980/viewX,640/viewY),ox=(1100-viewX*fit)/2,oy=(760-viewY*fit)/2;
  if(showBoard){ctx.fillStyle='#edf5ed';ctx.fillRect(ox,oy,viewX*fit,viewY*fit);ctx.strokeStyle='#467d6b';ctx.lineWidth=2;ctx.strokeRect(ox,oy,viewX*fit,viewY*fit);ctx.fillStyle='#356454';ctx.font='13px sans-serif';ctx.textAlign='left';ctx.fillText(bedX+' × '+bedY+' mm',ox+8,oy+viewY*fit-8);}
 const point=p=>({x:ox+p.x*fit,y:oy+(result.direction==='down'?-p.y:result.totalY-p.y)*fit});
 if($('show-image').checked && raster){ctx.globalAlpha=.2;ctx.imageSmoothingEnabled=true;const m=result.pad*result.scale;for(const p of result.placements||[{x:0,y:0}])ctx.drawImage(raster,ox+(p.x+m)*fit,oy+(result.direction==='down'?p.y+m:result.totalY-p.y-m-result.shapeHeight)*fit,raster.width*result.scale*fit,raster.height*result.scale*fit);ctx.globalAlpha=1;}
 ctx.strokeStyle='#c6d2c8';ctx.lineWidth=1;ctx.strokeRect(ox,oy,result.totalX*fit,result.totalY*fit);
 const target=result.length*Number($('progress').value)/1000;let traveled=0,last=point(result.moves[0]);
 for(let i=1;i<result.moves.length;i++){
  const a=result.moves[i-1],b=result.moves[i],length=Math.hypot(b.x-a.x,b.y-a.y),fraction=Math.min(1,Math.max(0,(target-traveled)/length));if(fraction<=0)break;
  const p=point(a),q=point({x:a.x+(b.x-a.x)*fraction,y:a.y+(b.y-a.y)*fraction});
  ctx.strokeStyle=b.type==='entry'?'#e56740':b.type==='contour'?'#157866':b.type==='frame'?'#8355b5':'#8b99a0';ctx.lineWidth=b.type==='entry'?2.5:1.5;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();last=q;traveled+=length;if(fraction<1)break;
 }
 ctx.fillStyle='#183d38';ctx.beginPath();ctx.arc(last.x,last.y,5,0,Math.PI*2);ctx.fill();ctx.font='13px sans-serif';ctx.textAlign='left';ctx.fillText('X0 Y0 · početak',ox,result.direction==='down'?oy-12:oy+result.totalY*fit+24);
}
// All text fonts are web fonts; canvas needs them loaded before drawing.
function fontReady(value,text=''){const [weight,family]=value.split('|');return document.fonts?document.fonts.load(weight+' 72px '+family,text+'ABCŠĆĐŽ АБВГЂЖЉЊЋЏШ').catch(()=>[]):Promise.resolve([]);}
function loadTextFont(){fontReady($('text-font').value,$('text-input').value).then(fonts=>{if(!fonts.length)return;textPreview();if($('source-mode').value==='text'){invalidate();scheduleGenerate();}});}
function textStyle(){const [weight,family]=$('text-font').value.split('|');return {weight,family};}
function textPreview(){const {weight,family}=textStyle();$('text-sample').textContent=$('text-input').value||'Tvoj tekst';$('text-sample').style.fontFamily=family;$('text-sample').style.fontWeight=weight;}
// Without a recipe, render the current text panel; a recipe {t,f,s} comes from a shared link.
function textRecipe(){return {k:'t',t:$('text-input').value.trim(),f:$('text-font').value,s:Number($('text-spacing').value)};}
function renderText(recipe){
 if(!recipe&&!$('text-spacing').checkValidity())throw new Error('Razmak slova mora biti od 0 do 40 px.');
 recipe=recipe||textRecipe();const text=String(recipe.t||'').trim().slice(0,120);if(!text)throw new Error('Unesi tekst za sečenje.');
 const [weight,family]=String(recipe.f).split('|'),c=document.createElement('canvas'),g=c.getContext('2d'),font=weight+' 720px '+family,lineHeight=830;g.font=font;
 const spacing=Math.max(0,Math.min(40,Number(recipe.s)||0))*4,lines=text.split(/\r?\n/).map(line=>{const letters=Array.from(line.trim()),widths=letters.map(l=>g.measureText(l).width);return {letters,widths,width:widths.reduce((a,b)=>a+b,0)+spacing*Math.max(0,letters.length-1)};});
 const maxWidth=Math.max(...lines.map(l=>l.width));
 // Size the canvas from real ink extents, so tall script fonts are never clipped.
 const box=lines.flatMap(l=>l.letters).map(l=>g.measureText(l)),ascent=Math.max(500,...box.map(m=>m.actualBoundingBoxAscent)),descent=Math.max(0,...box.map(m=>m.actualBoundingBoxDescent)),baseline=Math.ceil(160+ascent);
 c.width=Math.ceil(maxWidth+320);c.height=Math.ceil(baseline+descent+160+lineHeight*(lines.length-1));
 g.font=font;g.fillStyle='white';g.fillRect(0,0,c.width,c.height);g.fillStyle='black';g.textBaseline='alphabetic';
 lines.forEach((line,row)=>{let x=160+(maxWidth-line.width)/2;line.letters.forEach((l,i)=>{g.fillText(l,x,baseline+row*lineHeight);x+=line.widths[i]+spacing;});});return c;
}
// Build a solid shape before brightness thresholding so colored highlights
// cannot become cuts. Transparent images use alpha; opaque images use white background.
function prepareSilhouette(){
 const silhouette_scale=Math.min(1,2048/Math.max(source.width,source.height));
 const silhouette_canvas=document.createElement('canvas');
 silhouette_canvas.width=Math.max(1,Math.round(source.width*silhouette_scale));
 silhouette_canvas.height=Math.max(1,Math.round(source.height*silhouette_scale));
 const silhouette_context=silhouette_canvas.getContext('2d',{willReadFrequently:true});
 silhouette_context.drawImage(source,0,0,silhouette_canvas.width,silhouette_canvas.height);
 const silhouette_pixels=silhouette_context.getImageData(0,0,silhouette_canvas.width,silhouette_canvas.height);
 const silhouette_data=silhouette_pixels.data;
 let silhouette_has_transparency=false;
 for(let silhouette_index=3;silhouette_index<silhouette_data.length;silhouette_index+=4){
  if(silhouette_data[silhouette_index]<128){silhouette_has_transparency=true;break;}
 }
 for(let silhouette_index=0;silhouette_index<silhouette_data.length;silhouette_index+=4){
  const silhouette_foreground=silhouette_has_transparency
   ?silhouette_data[silhouette_index+3]>=128
   :Math.min(silhouette_data[silhouette_index],silhouette_data[silhouette_index+1],silhouette_data[silhouette_index+2])<245;
  silhouette_data[silhouette_index]=silhouette_data[silhouette_index+1]=silhouette_data[silhouette_index+2]=silhouette_foreground?0:255;
  silhouette_data[silhouette_index+3]=255;
 }
 silhouette_context.putImageData(silhouette_pixels,0,0);
 outlineNote='Silueta: samo spoljašnji obris, bez unutrašnjih boja i otvora. ';
 return silhouette_canvas;
}
function prepareOutline(){
 outlineNote='';
 if($('source-mode').value==='image'&&$('image-treatment').value==='outer')return prepareSilhouette();
 if($('source-mode').value!=='image'||['silhouette','fill'].includes($('image-treatment').value))return source;
 const factor=Math.min(1,2048/Math.max(source.width,source.height)),w=Math.round(source.width*factor),h=Math.round(source.height*factor),c=document.createElement('canvas');c.width=w;c.height=h;
 const g=c.getContext('2d',{willReadFrequently:true});g.fillStyle='white';g.fillRect(0,0,w,h);g.drawImage(source,0,0,w,h);
 const pixels=g.getImageData(0,0,w,h),data=pixels.data,mask=new Uint8Array(w*h),outside=new Uint8Array(w*h),queue=new Int32Array(w*h),threshold=Number($('threshold').value),invert=$('invert').checked;let ink=0,head=0,tail=0;
 for(let i=0;i<mask.length;i++){const k=i*4;mask[i]=((.2126*data[k]+.7152*data[k+1]+.0722*data[k+2])<threshold)!==invert?1:0;ink+=mask[i];}
 const visit=i=>{if(!mask[i]&&!outside[i]){outside[i]=1;queue[tail++]=i;}};
 for(let x=0;x<w;x++){visit(x);visit((h-1)*w+x);}for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1);}
 while(head<tail){const i=queue[head++],x=i%w;if(x>0)visit(i-1);if(x<w-1)visit(i+1);if(i>=w)visit(i-w);if(i<w*(h-1))visit(i+w);}
 let enclosed=0;for(let i=0;i<mask.length;i++)if(!mask[i]&&!outside[i])enclosed++;
 if(enclosed<=ink*4)return source;
 for(let i=0;i<mask.length;i++){const k=i*4,v=outside[i]?255:0;data[k]=data[k+1]=data[k+2]=v;data[k+3]=255;}g.putImageData(pixels,0,0);
 outlineNote='Prepoznat zatvoren obris: unutrašnjost je popunjena. Za očuvanje rupa izaberi Silueta. ';return c;
}
// "Zaglađivanje ivica slike": blur the 0/1 mask (two box passes ≈ Gaussian)
// and keep the soft edge. The cut takes the half-way line of that edge, so
// pixel stairs of an enlarged low-resolution image become smooth curves.
function softenMask(mask,w,h,radius){
 const r=Math.max(1,Math.round(radius));let a=Float32Array.from(mask),b=new Float32Array(a.length);
 for(let pass=0;pass<2;pass++){
  for(let y=0;y<h;y++){let sum=0;const row=y*w;for(let x=-r;x<=r;x++)sum+=a[row+Math.min(w-1,Math.max(0,x))];
   for(let x=0;x<w;x++){b[row+x]=sum/(2*r+1);sum+=a[row+Math.min(w-1,x+r+1)]-a[row+Math.max(0,x-r)];}}
  for(let x=0;x<w;x++){let sum=0;for(let y=-r;y<=r;y++)sum+=b[Math.min(h-1,Math.max(0,y))*w+x];
   for(let y=0;y<h;y++){a[y*w+x]=sum/(2*r+1);sum+=b[Math.min(h-1,y+r+1)*w+x]-b[Math.max(0,y-r)*w+x];}}
 }
 return a;
}
function removeSpecks(mask,w,h,limit){
 if(!limit)return 0;
 const seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length);let removed=0;
 for(let start=0;start<mask.length;start++){if(!mask[start]||seen[start])continue;let head=0,tail=1;queue[0]=start;seen[start]=1;
  while(head<tail){const i=queue[head++],x=i%w;for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,i>=w?i-w:-1,i<w*(h-1)?i+w:-1])if(j>=0&&mask[j]&&!seen[j]){seen[j]=1;queue[tail++]=j;}}
  if(tail<=limit){for(let i=0;i<tail;i++)mask[queue[i]]=0;removed++;}
 }return removed;
}
// LED NEON drawn in a color on an uploaded image. The upload keeps those
// pixels in NEON_MARK red, so the editor drawing carries them to the cut.
const NEON_MARK=[235,35,45,255];
function neonPixels(editing,data,w,h){
 const out=new Uint8Array(w*h);let found=false;
 if(editing){
  for(let i=0;i<out.length;i++){const k=i*4,r=data[k],g=data[k+1],b=data[k+2];if(r>=120&&r-g>=45&&r-b>=45){out[i]=1;found=true;}}
  return found?out:null;
 }
 // Gallery shapes carry their own neon color; uploads follow the checkbox.
 const neonColor=source?.neonColor||($('source-mode').value==='image'&&$('neon-from-color').checked?$('neon-color').value:null);
 if(!source||!neonColor)return null;
 const c=document.createElement('canvas');c.width=w;c.height=h;
 const g=c.getContext('2d',{willReadFrequently:true});g.fillStyle='white';g.fillRect(0,0,w,h);g.drawImage(source,0,0,w,h);
 const pixels=g.getImageData(0,0,w,h).data,hex=neonColor,target=[1,3,5].map(n=>parseInt(hex.slice(n,n+2),16)),limit=Number($('neon-tolerance').value);
 for(let i=0;i<out.length;i++){const k=i*4;if(Math.hypot(pixels[k]-target[0],pixels[k+1]-target[1],pixels[k+2]-target[2])<=limit){out[i]=1;found=true;}}
 return found?out:null;
}
function makeMask(useEditor=true,measureOnly=false){
 const editing=useEditor&&$('editor-use').checked;if(editing)outlineNote='';const prepared=editing?CNCEditor.render():prepareOutline(),normalized=editing||prepared!==source;
 const resolution=Number($('resolution').value),factor=Math.min(1,resolution/Math.max(prepared.width,prepared.height)),w=Math.max(1,Math.round(prepared.width*factor)),h=Math.max(1,Math.round(prepared.height*factor));
 const c=document.createElement('canvas');c.width=w;c.height=h;const cx=c.getContext('2d',{willReadFrequently:true});cx.fillStyle='white';cx.fillRect(0,0,w,h);cx.drawImage(prepared,0,0,w,h);
 const data=cx.getImageData(0,0,w,h).data,mask=new Uint8Array(w*h),threshold=normalized?128:Number($('threshold').value),invert=normalized?false:$('invert').checked;
 const neonFull=neonPixels(editing,data,w,h);
 let minX=w,minY=h,maxX=-1,maxY=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,k=i*4;const dark=(.2126*data[k]+.7152*data[k+1]+.0722*data[k+2])<threshold;if(dark!==invert||neonFull?.[i]){mask[i]=1;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
 // Outline mode promises a solid silhouette. Resampling a narrow exterior slit
 // can trap white pixels; fill these new holes after thresholding as well.
 const fill_image_interiors=!editing&&$('source-mode').value==='image'&&$('image-treatment').value==='fill';
 if(!editing&&(normalized||fill_image_interiors)){
  const outside=new Uint8Array(mask.length),queue=new Int32Array(mask.length);let head=0,tail=0;
  const visit=i=>{if(!mask[i]&&!outside[i]){outside[i]=1;queue[tail++]=i;}};
  for(let x=0;x<w;x++){visit(x);visit((h-1)*w+x);}for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1);}
  while(head<tail){const i=queue[head++],x=i%w;if(x>0)visit(i-1);if(x<w-1)visit(i+1);if(i>=w)visit(i-w);if(i<w*(h-1))visit(i+w);}
  for(let i=0;i<mask.length;i++)if(!outside[i])mask[i]=1;
  if(fill_image_interiors)outlineNote+='Popunjeni su svi zatvoreni unutrašnji delovi slike. ';
 }
 const removed=removeSpecks(mask,w,h,Number($('specks').value));
 if(removed){outlineNote+='Uklonjeno sitnih tačaka: '+removed+'. ';minX=w;minY=h;maxX=maxY=-1;for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(mask[y*w+x]){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
 // Uploads follow the select; gallery shapes carry their own value; text is never blurred.
 const edgeSmoothing=editing?0:source?.edgeSmoothing??($('source-mode').value==='image'?Number($('image-smooth').value):0);let soft=null;
 if(edgeSmoothing>0&&maxX>=0){
  soft=softenMask(mask,w,h,edgeSmoothing);minX=w;minY=h;maxX=maxY=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x;mask[i]=soft[i]>=.5||neonFull?.[i]?1:0;if(mask[i]){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
  outlineNote+='Ivice slike su zaglađene. ';
 }
 if(maxX<0)throw new Error('Nenađeni oblici: promeni prag ili obrni boje.');
 const originalWidth=maxX-minX+1,originalHeight=maxY-minY+1;
  if(measureOnly)return {editorWidth:originalWidth*prepared.width*(prepared.editorUnitsPerPixel||0.5)/w};
  const fixedWidth=editing&&$('fixed-scale').checked&&fixedInitialized?typedWidth?Number($('width').value):originalWidth*CNCEditor.fixedMmPerUnit*prepared.width*(prepared.editorUnitsPerPixel||0.5)/w:null;
  if(fixedWidth!==null&&document.activeElement!==$('width'))$('width').value=Number(fixedWidth.toFixed(3));
 const frontLeft=minX,frontTop=minY;
 const front={w:originalWidth,h:originalHeight,mask:null,dx:0,dy:0,neonMask:null};
 if(useEditor&&neonFull&&$('cost-neon').checked){
  front.neonMask=new Uint8Array(originalWidth*originalHeight);
  for(let y=0;y<originalHeight;y++)front.neonMask.set(neonFull.subarray((y+frontTop)*w+frontLeft,(y+frontTop)*w+frontLeft+originalWidth),y*originalWidth);
  if(!front.neonMask.some(Boolean))front.neonMask=null;
 }
 if(useEditor&&$('cost-led').checked){
  front.mask=new Uint8Array(originalWidth*originalHeight);
  for(let y=0;y<originalHeight;y++)front.mask.set(mask.subarray((y+minY)*w+minX,(y+minY)*w+minX+originalWidth),y*originalWidth);
  [minX,minY,maxX,maxY]=insetMask(mask,w,minX,minY,originalWidth,maxY-minY+1,(fixedWidth??Number($('width').value))/originalWidth);
 }
 const W=maxX-minX+1,H=maxY-minY+1,cropped=new Uint8Array(W*H);raster=document.createElement('canvas');raster.width=W;raster.height=H;const rc=raster.getContext('2d'),pixels=rc.createImageData(W,H);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;cropped[i]=mask[(y+minY)*w+x+minX];}
 if(editing&&$('editor-connection').value==='manual'){let components=0;const seen=new Uint8Array(cropped.length),queue=new Int32Array(cropped.length);for(let start=0;start<cropped.length;start++){if(!cropped[start]||seen[start])continue;if(++components>1)throw new Error('Elementi u editoru nisu spojeni u jedan komad. Pomeri ih tako da se oblik i postolje preklapaju.');let head=0,tail=1;queue[0]=start;seen[start]=1;while(head<tail){const i=queue[head++],x=i%W;for(const j of [x>0?i-1:-1,x<W-1?i+1:-1,i>=W?i-W:-1,i<W*(H-1)?i+W:-1])if(j>=0&&cropped[j]&&!seen[j]){seen[j]=1;queue[tail++]=j;}}}}
 front.mask=front.mask||cropped.slice();front.dx=minX-frontLeft;front.dy=minY-frontTop;
 if(useEditor&&$('cost-neon').checked){
  const mmPerPixel=(fixedWidth??Number($('width').value))/originalWidth;
  const lines=neonEdit.lines(front);
  front.neon=lines?{mode:'manual',geometry:lines}:frontNeon(front,mmPerPixel);
  if(front.neonMask&&!lines)outlineNote+='LED NEON prati linije u boji sa slike. ';
  if(!$('cost-led').checked){
   if(!front.neon.geometry.paths.length&&!front.neon.geometry.dots?.length)outlineNote+='LED NEON nema putanju, kanal nije isečen. ';
   else{
    cutChannel(cropped,W,H,front.neon.geometry.paths,Number($('neon-channel').value)/mmPerPixel,front.neon.geometry.dots);
    if(!cropped.some(Boolean))throw new Error('Kanal za LED NEON je uklonio ceo oblik. Smanji širinu kanala ili uvlačenje.');
    outlineNote+='Kanal LED NEON · širina '+Number($('neon-channel').value)+' mm. ';
   }
  }
 }
 for(let i=0;i<cropped.length;i++){
  const source_i=(Math.floor(i/W)+minY)*w+i%W+minX;
  // Soft edge: alpha follows the blurred mask. Over white, the editor's
  // threshold (luminance 128) then falls on the half-way line (+0.126).
  if(soft&&!neonFull?.[source_i]){const v=cropped[i]?Math.max(.63,soft[source_i]+.126):Math.min(.62,soft[source_i]+.126);if(v>.13)pixels.data.set([24,61,56,Math.round(Math.min(1,v)*255)],i*4);continue;}
  if(!cropped[i])continue;
  // Marked LED NEON pixels keep the marker color, so the editor still knows them.
  pixels.data.set(neonFull?.[source_i]?NEON_MARK:[24,61,56,255],i*4);
 }
 rc.putImageData(pixels,0,0);
 return {mask:cropped,w:W,h:H,originalWidth,originalHeight,fixedWidth,front};
}
$('generate').addEventListener('click',()=>{
 clearTimeout(autoTimer);
 invalidate();if($('fixed-scale').checked&&$('editor-use').checked&&CNCEditor.outsideBoard()){status('Elementi su van granica table. Pomeri ih u tablu ili promeni radni hod; razmera ostaje fiksna.');return;}if($('source-mode').value==='text'&&!$('editor-use').checked){try{source=renderText();}catch(error){status(error.message,true);return;}}if(!source&&!$('editor-use').checked){status('Prvo učitaj sliku ili izaberi primer.',true);return;}
 try{
  if($('cost-neon').checked)for(const id of ['neon-inset','neon-channel','neon-radius','neon-gap'])if(!$(id).checkValidity())throw new Error('Proveri opseg polja: '+$(id).parentElement.firstChild.textContent);
  const options={};for(const id of ['width','margin','feed','heat']){if(!$(id).checkValidity())throw new Error('Proveri opseg polja: '+$(id).parentElement.firstChild.textContent);options[id]=Number($(id).value);}
  [options.bedX,options.bedY]=$('bed').value==='none'?[100000,100000]:$('bed').value.split('x').map(Number);
  options.endPosition='top-right';options.positioning='relative';options.direction='down';options.segmentLength=Number($('segment-length').value);options.sheet=$('sheet').value==='board'?$('bed').value:'none';options.copies=Number($('copies').value);options.copyGap=Number($('copy-gap').value);options.packagingFrame=$('packaging-frame').checked;options.frameShape=$('frame-shape').value;options.route=$('route').value;options.smoothing=Number($('smoothing').value);const {mask,w,h,originalWidth,originalHeight,fixedWidth,front}=makeMask();
  if(fixedWidth!==null)options.width=fixedWidth;
  front.scale=options.width/originalWidth;
  if($('cost-led').checked)options.width*=w/originalWidth;
  result=FoamCNC.plan(mask,w,h,options);result.front=front;costs.refresh();$('code').textContent=result.code;$('code-line-count').textContent='('+result.code.trimEnd().split(/\r?\n/).length.toLocaleString('sr-Latn')+' linija)';$('progress').disabled=false;$('progress').value=1000;$('confirm').checked=true;$('download').disabled=false;loadGcode();
  const stats=[[result.count,'zatvorenih kontura'],[result.entries,'ulaznih proreza'],[result.totalX.toFixed(1)+' × '+result.totalY.toFixed(1),result.copies?'mm · ploča':'mm sa marginama'],[result.minutes.toFixed(1),'min · bez ubrzanja'],[(result.length/1000).toFixed(2),'m ukupne putanje']];
  // Only finished edges, excluding entry cuts, packaging and travel.
  let ledMm=0;
  for(let i=1;i<result.moves.length;i++){
    const a=result.moves[i-1],b=result.moves[i];
    if(b.type==='contour')ledMm+=Math.hypot(b.x-a.x,b.y-a.y);
  }
  const ledLabel=$('cost-led').checked?'distancer':'oblik';
  stats.unshift([(ledMm/1000).toFixed(2).replace('.',',')+' m','Dužina kontura · '+ledLabel+' sa otvorima'+(result.copies?' · sve kopije':'')]);
  if(result.copies>1)stats.push([(ledMm/1000/result.copies).toFixed(2).replace('.',',')+' m','Dužina kontura po kopiji']);
  if($('cost-led').checked)stats.unshift([result.shapeWidth.toFixed(1)+' × '+result.shapeHeight.toFixed(1),'mm · distancer bez margina']);
  if(result.copies)stats.unshift([result.copies+' / '+result.capacity,'kopija / kapacitet ploče']);
  for(const [value,label] of stats){const box=document.createElement('div'),b=document.createElement('b'),small=document.createElement('small');b.textContent=value;small.textContent=label;box.append(b,small);$('stats').append(box);}
  updateUrl();status(outlineNote+result.routeNote+'Povezana putanja je spremna: '+result.count+' kontura, '+result.moves.length+' tačaka. Rezolucija '+result.scale.toFixed(3)+' mm/px. Zaglađivanje '+(result.smoothing*result.scale).toFixed(3)+' mm ('+result.originalPoints+' → '+result.moves.length+' tačaka). Pregledaj narandžaste ulaze i simulaciju.');draw();
 }catch(error){invalidate();status(error.message,true);}
});
// The uploaded file goes straight into the editor; threshold and other image
// options rebuild that element instead of needing a separate add button.
let uploadKey=0,uploadTimer=null;
// Help popup: one sample image processed the same way as the real options.
function drawTreatmentExamples(){
 const w=240,h=120,c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');
 g.fillStyle='#fff';g.fillRect(0,0,w,h);
 g.fillStyle='#111';g.beginPath();g.arc(45,60,34,0,2*Math.PI);g.arc(45,60,16,0,2*Math.PI,true);g.fill();
 g.strokeStyle='#111';g.lineWidth=3;g.beginPath();g.arc(122,60,32,0,2*Math.PI);g.stroke();
 g.fillStyle='#f6dc72';g.fillRect(170,28,62,64);
 const data=g.getImageData(0,0,w,h).data,lum=i=>.2126*data[i*4]+.7152*data[i*4+1]+.0722*data[i*4+2];
 const fill=mask=>{const out=new Uint8Array(w*h),q=new Int32Array(w*h);let head=0,tail=0;const visit=i=>{if(!mask[i]&&!out[i]){out[i]=1;q[tail++]=i;}};
  for(let x=0;x<w;x++){visit(x);visit((h-1)*w+x);}for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1);}
  while(head<tail){const i=q[head++],x=i%w;if(x>0)visit(i-1);if(x<w-1)visit(i+1);if(i>=w)visit(i-w);if(i<w*(h-1))visit(i+w);}
  return mask.map((_,i)=>out[i]?0:1);};
 const dark=new Uint8Array(w*h).map((_,i)=>lum(i)<128?1:0);
 const any=new Uint8Array(w*h).map((_,i)=>Math.min(data[i*4],data[i*4+1],data[i*4+2])<245?1:0);
 const masks={silhouette:dark,fill:fill(dark),outer:fill(any)};
 for(const view of document.querySelectorAll('#treatment-dialog canvas')){
  const v=view.getContext('2d');
  if(view.dataset.treatment==='source'){v.drawImage(c,0,0);continue;}
  const image=v.createImageData(w,h),mask=masks[view.dataset.treatment];
  for(let i=0;i<mask.length;i++)image.data.set(mask[i]?[24,61,56,255]:[244,248,244,255],i*4);
  v.putImageData(image,0,0);
 }
}
function syncNeonColor(){$('neon-color-row').hidden=!$('neon-from-color').checked;$('neon-tolerance-value').value=$('neon-tolerance').value;}
for(const id of ['neon-from-color','neon-tolerance'])$(id).addEventListener('input',syncNeonColor);
$('neon-from-color').addEventListener('change',()=>{if($('neon-from-color').checked&&!$('cost-neon').checked){$('cost-neon').checked=true;$('cost-neon').dispatchEvent(new Event('input',{bubbles:true}));}});
syncNeonColor();
// Large scans (e.g. a 1200 × 600 mm board at 300 dpi ≈ 100 MP) are reduced to
// 4096 px on the longer side. Processing never uses more than 2048 px, so the
// cut is the same; memory use and project size stay small.
const SOURCE_LIMIT=4096;let shrinkNote='';
function shrinkSource(img){
 const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=SOURCE_LIMIT/Math.max(w,h);shrinkNote='';
 if(k>=1)return img;
 const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
 const g=c.getContext('2d');g.imageSmoothingEnabled=true;g.imageSmoothingQuality='high';g.drawImage(img,0,0,c.width,c.height);
 if(!c.width||g.getImageData(0,0,1,1).data.length!==4)throw new Error('Slika je prevelika za ovaj pregledač.');
 shrinkNote='Slika je umanjena sa '+w+' × '+h+' na '+c.width+' × '+c.height+' px; obrada ionako koristi najviše 2048 px. ';
 return c;
}
function putUpload(version){
 uploadKey=version;try{makeMask(false);CNCEditor.putImage(raster,$('filename').textContent,'upload-'+version);$('editor-note').textContent='Slika je dodata. Promena praga ili obrade slike zamenjuje ovaj element na istom mestu.';return true;}
 catch(error){status('Slika nije dodata u editor. '+error.message,true);return false;}
}
for(const id of ['threshold','invert','image-smooth','specks','image-treatment','neon-from-color','neon-color','neon-tolerance'])$(id).addEventListener('input',()=>{
 if($('source-mode').value!=='image'||!source||uploadKey!==loadVersion)return;
 clearTimeout(uploadTimer);uploadTimer=setTimeout(()=>{if(source&&uploadKey===loadVersion&&putUpload(loadVersion))status('Slika u editoru je osvežena prema novim podešavanjima.');},250);
});
$('file').addEventListener('change',async()=>{
 const version=++loadVersion;source=null;syncShareLink();invalidate();const file=$('file').files[0];if(!file)return;
 $('filename').textContent=file.name;
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>15*1024*1024){status('Izaberi PNG, JPG ili WebP sliku do 15 MB.',true);return;}
 const url=URL.createObjectURL(file);status('Učitavanje slike…');
 try{const img=new Image();img.src=url;await img.decode();if(version!==loadVersion)return;source=shrinkSource(img);syncShareLink();if(putUpload(version))status(shrinkNote+'Slika je dodata u editor. Prag i obrada slike odmah menjaju ovaj element.');draw();scheduleGenerate();}catch(error){if(version===loadVersion)status('Slika nije učitana. '+error.message,true);}finally{URL.revokeObjectURL(url);}
});

// Width waits until typing is finished (Enter, leaving the field or the arrows).
const settingChanged=()=>{invalidate();textPreview();$('sheet-settings').hidden=$('sheet').value==='none';$('threshold-value').value=$('threshold').value;status($('auto-generate').checked?'Podešavanja su promenjena. Pripremam novu putanju…':'Podešavanja su promenjena. Ponovo generiši putanju.');scheduleGenerate();};
for(const id of ['threshold','invert','image-smooth','neon-from-color','neon-color','neon-tolerance','cost-led','cost-neon','cost-neon-contour','cost-neon-center','neon-inset','neon-channel','neon-radius','neon-spur','neon-trim','neon-straight','neon-gap','neon-manual','inset','margin','feed','heat','bed','smoothing','segment-length','route','packaging-frame','frame-shape','sheet','copies','copy-gap','specks','image-treatment','text-input','text-font','text-spacing','editor-connection'])$(id).addEventListener('input',settingChanged);$('width').addEventListener('change',settingChanged);
$('text-font').addEventListener('change',loadTextFont);
$('source-mode').addEventListener('change',()=>{++loadVersion;source=null;invalidate();const text=$('source-mode').value==='text';$('text-panel').hidden=!text;$('image-panel').hidden=$('source-mode').value!=='image';$('image-processing').hidden=$('source-mode').value!=='image';$('gallery-panel').hidden=$('source-mode').value!=='gallery';$('image-treatment').disabled=$('source-mode').value!=='image';$('file').value='';$('invert').checked=false;textPreview();status(text?'Unesi tekst, izaberi font i generiši putanju.':$('source-mode').value==='gallery'?'Izaberi oblik iz galerije.':'Učitaj sliku.');scheduleGenerate();});
const modes=document.querySelectorAll('.source-tabs input');
for(const radio of modes)radio.onchange=()=>{
 $('source-mode').value=radio.value;
 $('source-mode').dispatchEvent(new Event('change'));
};
$('source-mode').addEventListener('change',()=>{
 for(const radio of modes)radio.checked=radio.value===$('source-mode').value;
});
function syncMaterial(){
 const free=$('bed').value==='none',board=$('sheet').querySelector('option[value="board"]');
 board.disabled=free;if(free&&$('sheet').value==='board'){$('sheet').value='none';$('sheet').dispatchEvent(new Event('input'));}
 costs.refresh();
}
$('bed').addEventListener('input',syncMaterial);
// LED and NEON signs are cut from XPS only: switch the work area from EPS to XPS.
for(const id of ['cost-led','cost-neon'])$(id).addEventListener('input',()=>{if($(id).checked&&$('bed').value==='1000x500'){$('bed').value='1250x600';$('bed').dispatchEvent(new Event('input',{bubbles:true}));status('LED i NEON se seku samo iz stirodura: radni hod je prebačen na Stirodur 1250 × 600 mm.');}});
function upgradeBoard(settings,xps){
 if(!settings.bed)settings.bed=xps||['1200x600','1250x600'].includes(settings.sheet)?'1250x600':'1000x500';
 if(['1000x500','1200x600','1250x600'].includes(settings.sheet))settings.sheet='board';
}
const shareIds=['source-mode','text-input','text-font','text-spacing','threshold','invert','image-smooth','inset','width','margin','feed','heat','bed','fixed-scale','smoothing','segment-length','route','packaging-frame','frame-shape','sheet','copies','copy-gap','specks','image-treatment','editor-connection','editor-use','auto-generate','neon-inset','neon-channel','neon-radius','neon-spur','neon-trim','neon-straight','neon-gap','neon-from-color','neon-color','neon-tolerance'];
const isDefault=el=>el.type==='checkbox'?el.checked===el.defaultChecked:el.tagName==='SELECT'?[...el.options].every(o=>o.selected===o.defaultSelected):el.value===el.defaultValue;
let restoring=false;
function shareUrl(){const params=new URLSearchParams();for(const id of shareIds){const el=$(id);if(!isDefault(el))params.set(id,el.type==='checkbox'?(el.checked?'1':'0'):el.value);}
 for(const [key,value] of Object.entries(costs.read())){
  if(key==='powerSupply'||key==='neonPower'||key==='stripInclude'){if(!value)params.set('cost-'+key,'0');continue;}
  if(key==='neonMode'){if(value==='center')params.set('cost-neonMode',value);continue;}
  if(value&&(key!=='strip'||costs.read().led))params.set('cost-'+key,value===true?'1':value);
 }
 if(!isDefault($('show-image')))params.set('show-image',$('show-image').checked?'1':'0');
 const layout=CNCEditor.serialize();if(layout.list.length)params.set('editor',JSON.stringify(layout.list));
 const query=params.toString();return {url:location.pathname+(query?'?'+query:'')+location.hash,skipped:layout.skipped};}
// While a shared link is being restored, keep its address intact.
function hasUploadedImage(){return (!!source&&$('source-mode').value==='image')||CNCEditor.hasUploadedImages();}
function syncShareLink(){
 const blocked=hasUploadedImage();
 $('share-link').disabled=blocked;
 $('share-hint').textContent=blocked?'Projekat sadrži učitanu sliku. Za deljenje koristi „Sačuvaj projekat“.':'Link deli crtež, podešavanja i izbor za obračun po važećem cenovniku. Velike projekte pošalji kao fajl.';
}
function updateUrl(){syncShareLink();if(!restoring)history.replaceState(null,'',shareUrl().url);}
for(const id of shareIds)$(id).addEventListener(id==='source-mode'||$(id).type==='checkbox'?'change':'input',updateUrl);
document.addEventListener('cnc-editor-change',()=>{typedWidth=widthCommit;widthCommit=false;if(!restoring)syncFixedScale();updateUrl();});

// Rebuild an editor element from its recipe: text, single letter, gallery shape or a split part.
async function buildRecipe(recipe){
 if(!recipe||typeof recipe!=='object')throw new Error('Nepoznat element.');
 if(recipe.k==='s')return CNCEditor.shapeImage(recipe);
 if(recipe.k==='v'){
  if(![recipe.w,recipe.h,recipe.a].every(Number.isFinite)||recipe.w<=0||recipe.h<=0||recipe.w>1000||recipe.h>1000)throw new Error('Neispravna rotacija.');
  return CNCEditor.snapshotImage(await buildRecipe(recipe.of),recipe.w,recipe.h,recipe.a);
 }
 if(recipe.k==='c'){
  const editor_image=await buildRecipe(recipe.of),editor_box=recipe.box;
  if(!Array.isArray(editor_box)||editor_box.length!==4||!editor_box.every(Number.isInteger)||editor_box[0]<0||editor_box[1]<0||editor_box[2]<1||editor_box[3]<1||editor_box[0]+editor_box[2]>editor_image.width||editor_box[1]+editor_box[3]>editor_image.height)throw new Error('Neispravan rez.');
  return CNCEditor.cropImage(editor_image,...editor_box);
 }
 if(recipe.k==='l'){await fontReady(String(recipe.f),String(recipe.c));return CNCEditor.letterImage(String(recipe.c).slice(0,8),String(recipe.f));}
 if(recipe.k==='m'){
  if(!Array.isArray(recipe.of)||recipe.of.length<1||recipe.of.length>30||![recipe.w,recipe.h].every(v=>Number.isFinite(v)&&v>0&&v<=5000))throw new Error('Neispravno spajanje.');
  const parts=[];for(const part of recipe.of){if(!Array.isArray(part)||part.length!==7||!part.slice(1).every(Number.isFinite))throw new Error('Neispravno spajanje.');const [what,...rest]=part;parts.push([['r','o','f'].includes(what)?what:await buildRecipe(what),...rest]);}
  return CNCEditor.composeImage(parts,recipe.w,recipe.h);
 }
 if(recipe.k==='p'){const parts=CNCEditor.splitImage(await buildRecipe(recipe.of),30);if(parts.length!==recipe.n||!parts[recipe.i])throw new Error('Delovi se ne poklapaju.');return parts[recipe.i].image;}
 const previous=source;
 try{
  if(recipe.k==='t'){await fontReady(String(recipe.f),String(recipe.t));source=renderText(recipe);source.edgeSmoothing=0;}
  else if(recipe.k==='g'){const url=new URL(String(recipe.s),location.href);if(url.origin!==location.origin)throw new Error('Oblik nije sa ovog sajta.');const img=new Image();img.src=url.href;await img.decode();img.edgeSmoothing=galleryEdge(url.pathname);img.neonColor=galleryButton(url.pathname)?.dataset.neon||null;source=img;}
  else throw new Error('Nepoznat element.');
  makeMask(false);return raster;
 }finally{source=previous;}
}
async function restoreFromUrl(){const params=new URLSearchParams(location.search);if(![...params.keys()].some(k=>shareIds.includes(k)||k==='editor'||k==='show-image'||k.startsWith('cost-')))return;
 restoring=true;
 try{
  if(params.get('spacer')==='1')params.set('cost-led','1');
  costs.restore(Object.fromEntries(Object.keys(costs.read()).map(key=>[key,key==='strip'||key==='neonMode'?params.get('cost-'+key):key==='powerSupply'||key==='neonPower'||key==='stripInclude'?params.get('cost-'+key)!=='0':params.get('cost-'+key)==='1'])));
  if(params.has('show-image'))$('show-image').checked=params.get('show-image')==='1';
  const board={bed:params.get('bed'),sheet:params.get('sheet')};
  upgradeBoard(board,params.get('cost-xps')==='1');
  params.set('bed',board.bed);
  if(board.sheet)params.set('sheet',board.sheet);
  if(params.get('silhouette')==='1')params.set('image-treatment','outer');
  else if(params.get('fill-interiors')==='1')params.set('image-treatment','fill');
  // "Zatvoren obris" was merged into "Popuni otvore".
  if(params.get('image-treatment')==='outline')params.set('image-treatment','fill');
  // Source mode resets some options (e.g. invert), so apply it before the rest.
  if(params.has('source-mode')&&[...$('source-mode').options].some(o=>o.value===params.get('source-mode'))){$('source-mode').value=params.get('source-mode');$('source-mode').dispatchEvent(new Event('change'));}
  for(const id of shareIds){if(id==='source-mode'||id==='editor-use'||!params.has(id))continue;const el=$(id),value=params.get(id);if(el.type==='checkbox')el.checked=value==='1';else if(el.tagName==='SELECT'){if([...el.options].some(o=>o.value===value))el.value=value;}else el.value=value;}
  syncMaterial();
  $('text-input').dispatchEvent(new Event('input'));loadTextFont();
  if(params.has('editor')){
   let failed=0;try{failed=(await CNCEditor.restore(JSON.parse(params.get('editor')),buildRecipe)).failed;}catch(error){failed=-1;}
   $('editor-note').textContent=failed<0?'Raspored iz linka nije mogao da se učita.':failed?'Raspored je učitan, ali '+failed+' element(a) nije moglo da se napravi ponovo.':'Raspored iz linka je učitan.';
  }
  if(params.has('editor-use'))$('editor-use').checked=params.get('editor-use')==='1';
  const wasFixed=$('fixed-scale').checked;$('fixed-scale').checked=true;fixedInitialized=wasFixed&&!!CNCEditor.extent();syncFixedScale(!wasFixed);
  invalidate();scheduleGenerate();
 }finally{restoring=false;syncNeonColor();syncShareLink();}
}
$('auto-generate').addEventListener('change',()=>{clearTimeout(autoTimer);if($('auto-generate').checked)scheduleGenerate();});
function setupProjects(){
 const fields=[...shareIds,'show-image'],limit=96*1024*1024;
 const panel=document.createElement('div');
 panel.style.marginTop='14px';
 panel.innerHTML=`<div class="editor-tools">
  <button type="button" id="project-open">Učitaj projekat</button>
  <button type="button" id="project-save">Sačuvaj projekat</button>
  <input id="project-file" hidden type="file" accept=".json,application/json">
 </div><div class="editor-tools"><button type="button" id="project-clear" class="project-clear" title="Briše sve elemente iz editora; Poništi (Ctrl/Cmd+Z) ih vraća">Obriši sve</button></div><small id="project-info" role="status">Fajl .cnc.json čuva slike, raspored i podešavanja na tvom uređaju.</small>`;
 $('project-actions').append(panel);
 const info=$('project-info'),picker=$('project-file');
 function encodeSource(){
  if(!source||$('source-mode').value==='text')return null;
  const c=document.createElement('canvas');
  c.width=source.width;c.height=source.height;c.getContext('2d').drawImage(source,0,0);
  return c.toDataURL('image/png');
 }
 function projectFile(){
   const settings=Object.fromEntries(fields.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));
   for(const id of fields){const el=$(id);if(el.type==="number"&&(!Number.isFinite(el.valueAsNumber)||!el.checkValidity()))throw new Error("Proveri polje "+el.parentElement.firstChild.textContent);}
   const project={format:'CNC Studio',version:1,settings,costs:costs.read(),items:CNCEditor.projectItems(),neon:neonEdit.save(),source:encodeSource(),filename:$('filename').textContent};
   if(project.source==="data:,"||project.items.some(i=>i.png==="data:,"))throw new Error("Slika je prevelika za čuvanje u ovom pregledaču.");
   const file=new Blob([JSON.stringify(project)],{type:'application/json'});
   if(file.size>limit)throw new Error('Projekat je veći od 96 MB. Smanji slike.');
   return file;
 }
 $('project-save').onclick=()=>{
  try{
   const file=projectFile();
   const a=document.createElement('a');
   a.href=URL.createObjectURL(file);
   a.download='CNC-'+new Date().toISOString().slice(0,19).replace(/[T:]/g,'-')+'.cnc.json';
   document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
   info.textContent='Pokrenuto preuzimanje fajla '+a.download;
  }catch(error){info.textContent='Čuvanje nije uspelo. '+error.message;}
 };
 $('project-open').onclick=()=>picker.click();
 $('project-clear').onclick=()=>{info.textContent=CNCEditor.clear()?'Svi elementi su obrisani. „Poništi” (Ctrl/Cmd+Z) ih vraća.':'Editor je već prazan.';};
 $('share-link').textContent='🔗 Kopiraj link projekta';
 syncShareLink();
 const prefix='#cnc-project=';
 const maxLink=1000000;
 $('share-link').addEventListener('click',async()=>{
  if(restoring)return;
  if(hasUploadedImage()){syncShareLink();return;}
  if(gcodeFile){status('Učitani G-kod se deli kao zaseban fajl.',true);return;}
  let link;
  try{
   updateUrl();
   link=location.href;
   if(shareUrl().skipped||(source&&$('source-mode').value!=='text')||neonEdit.save().manual||link.length>8000){
    const file=projectFile();
    if(file.size>maxLink)throw new Error('Za veliki projekat koristi „Sačuvaj projekat“ i pošalji fajl.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    let binary='';
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    link=location.origin+location.pathname+prefix+btoa(binary);
    if(link.length>maxLink)throw new Error('Link je predugačak. Pošalji sačuvani projekat kao fajl.');
   }
  }catch(error){status(error.message,true);return;}
  if(hasUploadedImage()){syncShareLink();return;}
  try{
   await navigator.clipboard.writeText(link);
   status('Kopiran je link sa projektom i izborom za obračun.'+(link.length>8000?' Dugačak link može biti skraćen u poruci. Ako se to desi, pošalji fajl projekta.':''));
  }catch{window.prompt('Kopiraj link projekta',link);}
 });
 picker.onchange=()=>{
  const file=picker.files[0];picker.value='';if(file)loadProject(file);
 };
 async function loadProject(file,shared=false){
  if(restoring){info.textContent='Sačekaj da se učitavanje završi.';return;}
  $('project-open').disabled=true;
  try{
   info.textContent='Proveravam projekat…';
   if(file.size>limit)throw new Error('Maksimalna veličina projekta je 96 MB.');
   const p=JSON.parse(await file.text());
   if(p?.format!=='CNC Studio'||p.version!==1||!p.settings||typeof p.filename!=='string')throw new Error('Izaberi CNC Studio projekat verzije 1.');
   if(p.settings.silhouette)p.settings['image-treatment']='outer';
   else if(p.settings['fill-interiors'])p.settings['image-treatment']='fill';
   if(p.settings['image-treatment']==='outline')p.settings['image-treatment']='fill';
   upgradeBoard(p.settings,p.costs?.xps);
   if(p.settings['fixed-scale']===undefined)p.settings['fixed-scale']=false;
   if(p.settings['image-smooth']===undefined)p.settings['image-smooth']='0';
   for(const id of fields){
    const el=$(id),v=p.settings[id];
    if(el.type==='checkbox'?typeof v!=='boolean':typeof v!=='string')throw new Error('Neispravno polje '+id);
    if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===v))throw new Error('Nepoznat izbor za '+id);
    if(el.type==='number'||el.type==='range'){
     const check=el.cloneNode();check.value=v;
     if(check.value!==v||!Number.isFinite(check.valueAsNumber)||!check.checkValidity())throw new Error('Proveri vrednost za '+id);
    }
   }
   let pixels=0;
   async function decode(url){
    if(typeof url!=='string'||!url.startsWith('data:image/png;base64,'))throw new Error('Neispravna slika.');
    const header=atob(url.slice(22,54));
    if(!header.startsWith('\x89PNG\r\n\x1a\n'))throw new Error('Neispravna PNG slika.');
    const size=new DataView(Uint8Array.from(header,c=>c.charCodeAt(0)).buffer);
    const w=size.getUint32(16),h=size.getUint32(20);
    pixels+=w*h;
    if(!w||!h||w*h>40000000||pixels>96000000)throw new Error('Slike u projektu su prevelike.');
    const img=new Image();img.src=url;await img.decode();
    if(img.naturalWidth!==w||img.naturalHeight!==h)throw new Error("Neispravne dimenzije slike.");
    const c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').drawImage(img,0,0);
    return c;
   }
   const image=p.source===null?null:await decode(p.source);
   const commit=await CNCEditor.prepareProject(p.items,decode);
   const neonLines=neonEdit.check(p.neon);
   if(!shared&&!window.confirm('Učitavanje će zameniti trenutni crtež i podešavanja. Nastavi?')){
    info.textContent='Trenutni projekat je zadržan.';return;
   }
   restoring=true;
   gcodeFile=null;$('gcode-file').value='';
   $('source-mode').value=p.settings['source-mode'];
   $('source-mode').dispatchEvent(new Event('change'));
   for(const id of fields){
    const el=$(id);el[el.type==='checkbox'?'checked':'value']=p.settings[id];
   }
   syncNeonColor();
   source=image;$('filename').textContent=p.filename;neonEdit.load(neonLines);
   commit();const wasFixed=$('fixed-scale').checked;$('fixed-scale').checked=true;fixedInitialized=wasFixed&&!!CNCEditor.extent();syncFixedScale(!wasFixed);costs.restore(p.settings.spacer?{...p.costs,led:true}:p.costs);syncMaterial();
   $('text-input').dispatchEvent(new Event('input'));loadTextFont();
   $('editor-note').textContent='Projekat je učitan. Izaberi element za uređivanje.';
   info.textContent='Učitano: '+file.name+' · Proveri dimenzije, grejanje i brzinu pre sečenja.';
   if(shared)history.replaceState(null,'',location.pathname);
   restoring=false;updateUrl();
   if(shared)scheduleGenerate();
  }catch(error){info.textContent='Učitavanje nije uspelo. '+error.message;}
  finally{restoring=false;$('project-open').disabled=false;syncShareLink();}
 }
 if(!location.hash.startsWith(prefix)){restoreFromUrl();return;}
 try{
  if(location.hash.length>maxLink)throw new Error();
  const bytes=Uint8Array.from(atob(location.hash.slice(prefix.length)),c=>c.charCodeAt(0));
  loadProject(new File([bytes],'Deljeni projekat'),true);
 }catch{info.textContent='Neispravan link projekta.';}
}
textPreview();loadTextFont();
setupProjects();
// Explanations under form fields become "?" buttons next to the field title,
// so the form stays short. The text is read when opened, so notes that the
// code updates stay current; a hidden note hides its button too.
function compactHelp(){
 const dialog=document.createElement('dialog');dialog.className='help-dialog';
 dialog.innerHTML='<p></p><form method="dialog"><button>Zatvori</button></form>';document.body.append(dialog);
 const skip=new Set(['project-info','cost-strip-info']);
 const anchors={'neon-channel-note':()=>$('neon-channel').parentElement,'text-font-note':()=>$('text-font').parentElement,'cost-neon-note':()=>$('cost-neon').parentElement,'neon-radius-note':()=>$('neon-radius').parentElement};
 function place(button,target,small){
  if(!target){small.before(button);return;}
  if(target.id==='treatment-help'){place(button,$('image-treatment').parentElement,small);return;}
  if(target.tagName==='LABEL'&&!target.classList.contains('check')){
   const title=[...target.childNodes].find(n=>n.nodeType===3&&n.textContent.trim());
   if(title)title.after(button);else target.prepend(button);return;
  }
  if(['SELECT','INPUT','OUTPUT'].includes(target.tagName)&&target.parentElement.tagName==='LABEL'){place(button,target.parentElement,small);return;}
  if(target.classList.contains('cnc-fields')&&target.querySelector('label')){place(button,target.querySelector('label'),small);return;}
  target.append(button);
 }
 const notes=[...document.querySelectorAll('aside.cnc-controls small, #cnc-costs small, #neon-geometry small')].filter(small=>!skip.has(small.id)&&!small.closest('.cnc-upload'));
 for(const small of notes){
  const target=anchors[small.id]?.()||small.previousElementSibling||small.parentElement.previousElementSibling;
  const treatment=small.previousElementSibling?.id==='treatment-help';
  const button=document.createElement('button');button.type='button';button.className='help-q';button.textContent='?';
  button.setAttribute('aria-label','Objašnjenje');button.title=small.textContent.trim().slice(0,120);
  button.addEventListener('click',event=>{
   event.preventDefault();
   if(treatment){$('treatment-note').textContent=small.textContent.trim();drawTreatmentExamples();$('treatment-dialog').showModal();return;}
   dialog.querySelector('p').textContent=small.textContent.trim();dialog.showModal();
  });
  place(button,target,small);
  small.classList.add('help-text');button.hidden=small.hidden;
  new MutationObserver(()=>{button.hidden=small.hidden;button.title=small.textContent.trim().slice(0,120);}).observe(small,{attributes:true,attributeFilter:['hidden'],childList:true,characterData:true,subtree:true});
 }
 $('treatment-help').remove();
 for(const button of document.querySelectorAll('.help-q[data-help]')){button.title=button.dataset.help.slice(0,120);button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();dialog.querySelector('p').textContent=button.dataset.help;dialog.showModal();});}
}
compactHelp();
function setupZoom(view){
 const frame=document.createElement('div'),bar=document.createElement('div');
 frame.className='zoom-frame';
 frame.style.aspectRatio=view.width+'/'+view.height;
 bar.className='zoom-bar';
 bar.innerHTML='<span>Zum točkićem miša</span><button type="button" aria-label="Umanji">−</button><button type="button" title="Vrati prikaz">100%</button><button type="button" aria-label="Uvećaj">+</button>';
 view.before(bar,frame);frame.append(view);
 let scale=1;
 function zoom(next,x=frame.clientWidth/2,y=frame.clientHeight/2){
  next=Math.min(8,Math.max(1,next));
  if(next===scale)return;
  const ratio=next/scale,left=(frame.scrollLeft+x)*ratio-x,top=(frame.scrollTop+y)*ratio-y;
  scale=next;
  view.style.width=scale*100+'%';
  frame.scrollTo(left,top);
  reset.textContent=Math.round(scale*100)+'%';
 }
 const [minus,reset,plus]=bar.querySelectorAll('button');
 minus.onclick=()=>zoom(scale/1.25);
 plus.onclick=()=>zoom(scale*1.25);
 reset.onclick=()=>zoom(1);
 frame.addEventListener('wheel',event=>{
  if(event.ctrlKey||event.metaKey||event.shiftKey||!event.deltaY)return;
  if(scale===1&&event.deltaY>0)return;
  event.preventDefault();
  const r=frame.getBoundingClientRect();
  zoom(scale*(event.deltaY<0?1.25:0.8),event.clientX-r.left,event.clientY-r.top);
 },{passive:false});
}
for(const id of ['editor-canvas','preview','gcode-preview','led-preview'])setupZoom($(id));
// Undo/redo sit in the editor's zoom bar, left of the zoom buttons.
{const history=document.querySelector('.editor-history'),bar=$('editor-canvas').closest('.zoom-frame')?.previousElementSibling;if(history&&bar?.classList.contains('zoom-bar'))bar.querySelector('span').after(history);}
$('progress').addEventListener('input',draw);$('show-image').addEventListener('change',()=>{draw();updateUrl();});
$('confirm').addEventListener('change',()=>{$('download').disabled=!result||!$('confirm').checked;});
$('download').addEventListener('click',()=>{if(!result||!$('confirm').checked)return;const url=URL.createObjectURL(new Blob([result.code],{type:'text/plain'})),a=document.createElement('a');a.href=url;const sourceName=$('editor-use').checked?'oblik-sa-postoljem':$('source-mode').value==='text'?$('text-input').value:($('file').files[0]?.name||$('filename').textContent);
const base=sourceName.replace(/\.(png|jpe?g|webp|svg)$/i,'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').trim().replace(/[. ]+$/,'').slice(0,120)||'oblik';
const dimension=n=>Number(n.toFixed(1)).toString();
a.download=base+($('cost-led').checked?'_distancer_'+$('inset').value+'mm':'')+'_'+dimension(result.shapeWidth)+'x'+dimension(result.shapeHeight)+'mm'+(result.positioning==='relative'?'_relative':'')+(result.copies?'_'+result.copies+'kom_'+result.totalX+'x'+result.totalY+'mm':'')+'.gcode';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
const exampleButtons=[...document.querySelectorAll('.cnc-example[data-image]')];
function clearExample(){for(const button of exampleButtons)button.setAttribute('aria-pressed','false');}
// Queue every click so loading a second shape never cancels the first addition.
let galleryQueue=Promise.resolve();
function galleryButton(path){return [...exampleButtons].find(b=>new URL(b.dataset.image,location.href).pathname===path);}
function galleryEdge(path){return Number(galleryButton(path)?.dataset.smooth||0);}
for(const button of exampleButtons)button.addEventListener('click',()=>{
 galleryQueue=galleryQueue.then(async()=>{
  status('Učitavanje oblika…');
  const img=new Image();img.src=button.dataset.image;await img.decode();
  if(img.naturalWidth*img.naturalHeight>40000000)throw new Error('Slika je prevelika.');
  $('source-mode').value='gallery';$('source-mode').dispatchEvent(new Event('change'));
  $('filename').textContent=button.dataset.title;
  $('threshold').value='128';$('threshold-value').value='128';
  img.edgeSmoothing=Number(button.dataset.smooth||0);img.neonColor=button.dataset.neon||null;if(img.neonColor&&!$('cost-neon').checked){$('cost-neon').checked=true;$('cost-neon').dispatchEvent(new Event('input',{bubbles:true}));}source=img;makeMask(false);CNCEditor.addImage(raster,button.dataset.title,{k:'g',s:new URL(img.src).pathname,n:button.dataset.title});
  clearExample();button.setAttribute('aria-pressed','true');
  $('editor-note').textContent=button.dataset.title+' je dodat. Prevuci element na željeno mesto; donji desni ugao menja veličinu. Svaki klik u galeriji dodaje novi element.';
  status('Oblik je dodat u editor. Rasporedi elemente po želji.');
 }).catch(error=>{status('Oblik nije dodat. '+error.message,true);});
});
$('file').addEventListener('change',clearExample);$('source-mode').addEventListener('change',clearExample);

function stopGcode(){if(playFrame!==null)cancelAnimationFrame(playFrame);playFrame=null;$('gcode-play').textContent='▶ Pokreni pregled';}
function parseGcode(text){const pts=[{x:0,y:0,line:0,rapid:true}];let abs=true,scale=1,motion=1,x=0,y=0;const r3=v=>Math.round(v*1000)/1000;
 text.split(/\r?\n/).forEach((raw,i)=>{const line=raw.replace(/\([^)]*\)/g,'').replace(/;.*/,'').toUpperCase();if(!line.trim())return;const w={};let has=false;for(const m of line.matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g)){const k=m[1],v=Number(m[2]);if(k==='G'){if(v===90)abs=true;else if(v===91)abs=false;else if(v===20)scale=25.4;else if(v===21)scale=1;else if(v>=0&&v<=3&&Number.isInteger(v))motion=v;}else{w[k]=v;if(k==='X'||k==='Y')has=true;}}
  if(!has)return;const tx=w.X===undefined?x:abs?w.X*scale:x+w.X*scale,ty=w.Y===undefined?y:abs?w.Y*scale:y+w.Y*scale;
  if(motion>=2){let cx,cy;if(w.R!==undefined){const r=Math.abs(w.R*scale),dx=tx-x,dy=ty-y,d=Math.hypot(dx,dy);if(!d){x=tx;y=ty;return;}const h=Math.sqrt(Math.max(0,r*r-d*d/4))*((motion===2)===(w.R>0)?-1:1);cx=x+dx/2-h*dy/d;cy=y+dy/2+h*dx/d;}else{cx=x+(w.I||0)*scale;cy=y+(w.J||0)*scale;}
   const r=Math.hypot(x-cx,y-cy),a0=Math.atan2(y-cy,x-cx);let a1=Math.atan2(ty-cy,tx-cx),sweep=a1-a0;if(motion===2&&sweep>=0)sweep-=Math.PI*2;if(motion===3&&sweep<=0)sweep+=Math.PI*2;const n=Math.max(2,Math.ceil(Math.abs(sweep)*r/1));for(let k=1;k<n;k++){const a=a0+sweep*k/n;pts.push({x:r3(cx+r*Math.cos(a)),y:r3(cy+r*Math.sin(a)),line:i+1,rapid:false});}}
  x=r3(tx);y=r3(ty);pts.push({x,y,line:i+1,rapid:motion===0});});
 return pts;}
function loadGcode(text,name){stopGcode();gcodeFile=name||null;if(text===undefined)text=result.code;gcodePoints=parseGcode(text);if(gcodePoints.length<2){clearGcode();gcodeFile=null;$('gcode-position').textContent=(name?name+': ':'')+'nema X/Y pomeraja u fajlu.';return;}
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;for(const p of gcodePoints){minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y);}gcodeBounds={minX,minY,maxX,maxY};
 $('gcode-source').textContent=name?'Fajl: '+name+' · '+(maxX-minX).toFixed(1)+' × '+(maxY-minY).toFixed(1)+' mm · '+text.split(/\r?\n/).length.toLocaleString('sr-Latn')+' linija':'Generisana putanja';
 $('gcode-step').max=gcodePoints.length-1;$('gcode-step').value=gcodePoints.length-1;$('gcode-step').disabled=false;$('gcode-play').disabled=false;drawGcode();}
function drawGcode(){if(!gcodePoints.length||!gcodeBounds)return;const b=gcodeBounds,bw=Math.max(b.maxX-b.minX,1e-3),bh=Math.max(b.maxY-b.minY,1e-3),c=$('gcode-preview'),g=c.getContext('2d'),fit=Math.min(1040/bw,440/bh),ox=(1100-bw*fit)/2,oy=(500-bh*fit)/2,point=p=>({x:ox+(p.x-b.minX)*fit,y:oy+(b.maxY-p.y)*fit}),step=Number($('gcode-step').value);
 g.clearRect(0,0,1100,500);g.setLineDash([]);g.lineWidth=1;g.strokeStyle='#b8c8c1';g.strokeRect(ox,oy,bw*fit,bh*fit);const o=point({x:0,y:0});g.strokeStyle='#e56740';g.beginPath();g.moveTo(o.x-8,o.y);g.lineTo(o.x+8,o.y);g.moveTo(o.x,o.y-8);g.lineTo(o.x,o.y+8);g.stroke();
 g.lineWidth=1.5;let i=1;while(i<=step){const rapid=gcodePoints[i].rapid;g.setLineDash(rapid?[5,5]:[]);g.strokeStyle=rapid?'#9aa8a2':'#2377aa';g.beginPath();const s0=point(gcodePoints[i-1]);g.moveTo(s0.x,s0.y);while(i<=step&&gcodePoints[i].rapid===rapid){const p=point(gcodePoints[i]);g.lineTo(p.x,p.y);i++;}g.stroke();}g.setLineDash([]);
 const current=gcodePoints[step],p=point(current);g.fillStyle='#e56740';g.beginPath();g.arc(p.x,p.y,5,0,Math.PI*2);g.fill();$('gcode-position').textContent='Linija '+current.line+' · X '+current.x.toFixed(3)+' · Y '+current.y.toFixed(3)+' mm';}
$('gcode-step').addEventListener('input',()=>{stopGcode();drawGcode();});
$('gcode-play').addEventListener('click',()=>{if(playFrame!==null){stopGcode();return;}if(!gcodePoints.length)return;if(Number($('gcode-step').value)>=gcodePoints.length-1)$('gcode-step').value=0;const speed=Math.max(.15,gcodePoints.length/10000);let last=performance.now(),position=Number($('gcode-step').value);$('gcode-play').textContent='Ⅱ Pauziraj';const tick=now=>{position+=(now-last)*speed;last=now;$('gcode-step').value=Math.min(gcodePoints.length-1,Math.floor(position));drawGcode();if(position>=gcodePoints.length-1)stopGcode();else playFrame=requestAnimationFrame(tick);};playFrame=requestAnimationFrame(tick);});
function readGcodeFile(file){if(!file)return;if(file.size>30*1024*1024){status('G-code fajl je veći od 30 MB.',true);return;}file.text().then(text=>{loadGcode(text,file.name);status('G-code fajl „'+file.name+'” je učitan za pregled. Nova generisana putanja zamenjuje ovaj pregled.');}).catch(()=>status('G-code fajl nije moguće pročitati.',true));}
$('gcode-file').addEventListener('change',e=>{readGcodeFile(e.target.files[0]);e.target.value='';});
const gcodePanel=$('gcode-panel');gcodePanel.addEventListener('dragover',e=>{e.preventDefault();gcodePanel.classList.add('dragover');});gcodePanel.addEventListener('dragleave',()=>gcodePanel.classList.remove('dragover'));gcodePanel.addEventListener('drop',e=>{e.preventDefault();gcodePanel.classList.remove('dragover');readGcodeFile(e.dataTransfer.files[0]);});

for(const id of ['editor-add'])$(id).addEventListener('click',()=>{try{if($('source-mode').value==='text')source=renderText();if(!source)throw new Error('Prvo izaberi sliku, tekst ili galerijski oblik.');const mode=$('source-mode').value,recipe=mode==='text'?textRecipe():mode==='gallery'&&source.src?{k:'g',s:new URL(source.src).pathname,n:$('filename').textContent}:null;makeMask(false);CNCEditor.addImage(raster,mode==='text'?$('text-input').value:$('filename').textContent,recipe);$('editor-note').textContent='Oblik je dodat. Dodaj postolje i prevuci elemente da se preklapaju.';}catch(error){$('editor-note').textContent=error.message;}});
 document.addEventListener('cnc-editor-drag-start',invalidate);
 $('editor-letters').addEventListener('click',()=>{try{
 if($('source-mode').value!=='text')throw new Error('Izaberi izvor Tekst i unesi slova koja želiš da rasporediš.');
 if(!$('text-spacing').checkValidity())throw new Error('Razmak slova mora biti od 0 do 40 px.');
 CNCEditor.addLetters($('text-input').value,$('text-font').value,Number($('text-spacing').value)*4);
 $('editor-note').textContent='Svako slovo je poseban element. Prevuci slova na postolje tako da se preklapaju. Tačke i kvačice pomeraju se zajedno sa slovom, ali moraju biti spojene za sečenje jednog komada.';
 }catch(error){$('editor-note').textContent=error.message;}});
 document.addEventListener('cnc-editor-change',()=>{invalidate();scheduleGenerate();});
 draw();
})();


