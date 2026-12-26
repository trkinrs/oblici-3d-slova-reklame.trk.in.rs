(() => {
'use strict';
const $=id=>document.getElementById(id),canvas=$('editor-canvas'),g=canvas.getContext('2d'),items=[];let selected=-1,drag=null,cut_mode=null;
const change=()=>document.dispatchEvent(new Event('cnc-editor-change'));
 // World geometry stays fixed at 1.25 mm/unit; the viewport can zoom independently.
 const fixedMmPerUnit=1.25,editorLimit=6000;
 let view={scale:1,x:0,y:0};
 function extent(){if(!items.length)return null;const b=items.map(itemBounds),x=Math.min(...b.map(v=>v.x)),y=Math.min(...b.map(v=>v.y));return {x,y,w:Math.max(...b.map(v=>v.x+v.w))-x,h:Math.max(...b.map(v=>v.y+v.h))-y};}
 function drawBoard(){const [bw,bh]=$('bed').value.split('x').map(Number),w=bw/fixedMmPerUnit,h=bh/fixedMmPerUnit;g.save();g.fillStyle='#edf5ed';g.fillRect(0,0,w,h);g.strokeStyle='#467d6b';g.lineWidth=2;g.strokeRect(0,0,w,h);g.fillStyle='#356454';g.font='16px sans-serif';g.textAlign='left';g.fillText(bw+' × '+bh+' mm',10,22);g.restore();}
 function boardSize(){return $('bed').value.split('x').map(n=>Number(n)/fixedMmPerUnit);}
 function outsideBoard(){const b=extent();if(!b)return false;const [w,h]=boardSize(),eps=0.001;return b.x< -eps||b.y< -eps||b.x+b.w>w+eps||b.y+b.h>h+eps;}
 function fitView(){
  const b=extent();if(!b||b.x>=0&&b.y>=0&&b.x+b.w<=1000&&b.y+b.h<=700)return {scale:1,x:0,y:0};
  const left=Math.min(0,b.x)-24,top=Math.min(0,b.y)-24,right=Math.max(1000,b.x+b.w)+24,bottom=Math.max(700,b.y+b.h)+24;
  const scale=Math.min(1000/(right-left),700/(bottom-top));
  return {scale,x:(1000-(right-left)*scale)/2-left*scale,y:(700-(bottom-top)*scale)/2-top*scale};
 }
 function worldTransform(){g.translate(view.x,view.y);g.scale(view.scale,view.scale);}
 function normalizeScale(width,inkWidth){
  const b=extent();if(!b)return;
  const k=width/((inkWidth||b.w)*fixedMmPerUnit);
  if(!Number.isFinite(k)||k<=0||b.w*k>editorLimit||b.h*k>editorLimit)throw new Error('Dimenzije su izvan podržanog radnog prostora editora.');
  const [bw,bh]=boardSize(),x=Math.max(0,Math.min(b.x,Math.max(0,bw-b.w*k))),y=Math.max(0,Math.min(b.y,Math.max(0,bh-b.h*k)));
  for(const item of items){item.x=x+(item.x-b.x)*k;item.y=y+(item.y-b.y)*k;item.w*=k;item.h*=k;}draw();
 }
// Keep the full raster box for snapshots/old shared cut recipes. The selection
// and board fit use the actual visible contour, not its transparent corners.
function rasterBounds(editor_item){
 const editor_radians=(editor_item.angle||0)*Math.PI/180;
 const editor_width=Math.abs(editor_item.w*Math.cos(editor_radians))+Math.abs(editor_item.h*Math.sin(editor_radians));
 const editor_height=Math.abs(editor_item.w*Math.sin(editor_radians))+Math.abs(editor_item.h*Math.cos(editor_radians));
 return {x:editor_item.x+(editor_item.w-editor_width)/2,y:editor_item.y+(editor_item.h-editor_height)/2,w:editor_width,h:editor_height};
}
const inkHulls=new WeakMap();
function inkHull(image){
 if(inkHulls.has(image))return inkHulls.get(image);
 const w=image.width,h=image.height,data=image.getContext('2d').getImageData(0,0,w,h).data,points=[];
 // Each row's first and last opaque pixel bound every occupied pixel in it.
 // Their cell corners suffice to obtain the convex hull at any rotation.
 for(let y=0;y<h;y++){
  let left=0,right=w-1;
  while(left<w&&data[(y*w+left)*4+3]<128)left++;
  if(left===w)continue;
  while(right>left&&data[(y*w+right)*4+3]<128)right--;
  points.push([left/w,y/h],[(right+1)/w,y/h],[left/w,(y+1)/h],[(right+1)/w,(y+1)/h]);
 }
 points.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
 function half(seq){const out=[];for(const p of seq){while(out.length>1&&cross(out[out.length-2],out[out.length-1],p)<=0)out.pop();out.push(p);}out.pop();return out;}
 const hull=points.length?half(points).concat(half(points.slice().reverse())):[];
 inkHulls.set(image,hull);return hull;
}
function itemBounds(item){
 const a=(item.angle||0)*Math.PI/180,c=Math.cos(a),s=Math.sin(a),cx=item.x+item.w/2,cy=item.y+item.h/2;
 if(item.kind==='ellipse'&&!item.image){
  const rx=item.w/2,ry=item.h/2,bx=Math.hypot(rx*c,ry*s),by=Math.hypot(rx*s,ry*c);
  return {x:cx-bx,y:cy-by,w:2*bx,h:2*by};
 }
 if(!item.image)return rasterBounds(item);
 const hull=inkHull(item.image);
 if(!hull.length)return rasterBounds(item);
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 for(const p of hull){
  const x=(p[0]-.5)*item.w,y=(p[1]-.5)*item.h,px=cx+x*c-y*s,py=cy+x*s+y*c;
  minX=Math.min(minX,px);maxX=Math.max(maxX,px);minY=Math.min(minY,py);maxY=Math.max(maxY,py);
 }
 return {x:minX,y:minY,w:maxX-minX,h:maxY-minY};
}
function paintItem(editor_context,editor_item,editor_cutting=false){
 editor_context.save();
 editor_context.translate(editor_item.x+editor_item.w/2,editor_item.y+editor_item.h/2);
 editor_context.rotate((editor_item.angle||0)*Math.PI/180);
 editor_context.translate(-editor_item.w/2,-editor_item.h/2);
 if(editor_item.kind==='frame'){
  editor_context.strokeStyle=editor_cutting?'white':'#8355b5';
  editor_context.lineWidth=editor_cutting?cutWidth():2;
  editor_context.strokeRect(0,0,editor_item.w,editor_item.h);
 }else if(editor_item.image)editor_context.drawImage(editor_item.image,0,0,editor_item.w,editor_item.h);
 else{editor_context.fillStyle='#183d38';if(editor_item.kind==='ellipse'){editor_context.beginPath();editor_context.ellipse(editor_item.w/2,editor_item.h/2,editor_item.w/2,editor_item.h/2,0,0,Math.PI*2);editor_context.fill();}else editor_context.fillRect(0,0,editor_item.w,editor_item.h);}
 editor_context.restore();
}
function paint(editor_context,editor_scale=1,editor_cutting=false){
 editor_context.save();editor_context.scale(editor_scale,editor_scale);
 for(const editor_item of items)if(editor_item.kind!=='frame')paintItem(editor_context,editor_item,editor_cutting);
 for(const editor_item of items)if(editor_item.kind==='frame')paintItem(editor_context,editor_item,editor_cutting);
 editor_context.restore();
}
function itemHit(editor_item,editor_point){
 const editor_radians=-(editor_item.angle||0)*Math.PI/180;
 const editor_dx=editor_point.x-editor_item.x-editor_item.w/2,editor_dy=editor_point.y-editor_item.y-editor_item.h/2;
 const editor_x=editor_dx*Math.cos(editor_radians)-editor_dy*Math.sin(editor_radians)+editor_item.w/2;
 const editor_y=editor_dx*Math.sin(editor_radians)+editor_dy*Math.cos(editor_radians)+editor_item.h/2;
 if(editor_item.kind==='frame')return editor_x>=-8&&editor_x<=editor_item.w+8&&editor_y>=-8&&editor_y<=editor_item.h+8&&Math.min(Math.abs(editor_x),Math.abs(editor_y),Math.abs(editor_x-editor_item.w),Math.abs(editor_y-editor_item.h))<=8;
 if(editor_x<0||editor_y<0||editor_x>=editor_item.w||editor_y>=editor_item.h)return false;
 const img=editor_item.image;
 if(!img&&editor_item.kind==='ellipse')return ((editor_x-editor_item.w/2)/(editor_item.w/2))**2+((editor_y-editor_item.h/2)/(editor_item.h/2))**2<=1;
 return !img||img.getContext('2d').getImageData(Math.floor(editor_x*img.width/editor_item.w),Math.floor(editor_y*img.height/editor_item.h),1,1).data[3]>=128;
}
function draw(){
 g.clearRect(0,0,1000,700);
 if(!drag&&!selection)view=fitView();
 g.save();worldTransform();if($('fixed-scale').checked)drawBoard();paint(g);
 const e=items[selected];if(e){
  const s=view.scale,b=itemBounds(e);g.strokeStyle='#e56740';g.lineWidth=2/s;g.setLineDash([8/s,5/s]);g.strokeRect(b.x,b.y,b.w,b.h);g.setLineDash([]);g.fillStyle='#e56740';g.fillRect(b.x+b.w-7/s,b.y+b.h-7/s,14/s,14/s);
 }
 g.restore();
 if(!items.length){g.fillStyle='#64756b';g.font='22px sans-serif';g.textAlign='center';g.fillText('Dodaj trenutni oblik, pa postolje.',500,340);}
 const selectedWidth=$('editor-selected-width');
 selectedWidth.hidden=!e||!$('fixed-scale').checked;
 selectedWidth.textContent=selectedWidth.hidden?'':'Širina izabranog elementa: '+(itemBounds(e).w*fixedMmPerUnit).toLocaleString('sr-Latn',{maximumFractionDigits:2})+' mm';
 const warning=$('editor-board-warning');warning.hidden=!$('fixed-scale').checked||!outsideBoard();
 $('editor-list').replaceChildren();items.forEach((e,i)=>{const o=document.createElement('option');o.value=i;o.textContent=e.name;$('editor-list').append(o);});$('editor-list').value=selected;
 for(const key of ['x','y','w','h']){$('editor-'+key).disabled=!e;if(e)$('editor-'+key).value=Math.round(e[key]);}
 $('editor-angle').disabled=!e;$('editor-angle').value=e?(e.angle||0):0;
 for(const editor_control of ['editor-rotate-left','editor-rotate-right'])$(editor_control).disabled=!e;
 for(const editor_control of ['editor-cut-horizontal','editor-cut-vertical'])$(editor_control).disabled=!e||e.kind==='frame';
 $('editor-delete').disabled=!e;$('editor-duplicate').disabled=!e;$('editor-split').disabled=!e||!e.image;
}
function add(e){if(items.length>=30)throw new Error('Najviše 30 elemenata u editoru.');items.push(e);selected=items.length-1;$('editor-use').checked=true;draw();change();}
function constrain(editor_item){
 if($('fixed-scale').checked){
  editor_item.w=Math.max(1,Math.min(editorLimit,editor_item.w));editor_item.h=Math.max(1,Math.min(editorLimit,editor_item.h));
  editor_item.x=Math.max(-editorLimit,Math.min(editorLimit,editor_item.x));editor_item.y=Math.max(-editorLimit,Math.min(editorLimit,editor_item.y));return;
 }
 editor_item.w=Math.max(1,Math.min(1000,editor_item.w));editor_item.h=Math.max(1,Math.min(700,editor_item.h));
 let editor_bounds=itemBounds(editor_item);
 const editor_fit=Math.min(1,1000/editor_bounds.w,700/editor_bounds.h);
 if(editor_fit<1){editor_item.w*=editor_fit;editor_item.h*=editor_fit;editor_bounds=itemBounds(editor_item);}
 editor_item.x+=Math.max(0,Math.min(1000-editor_bounds.w,editor_bounds.x))-editor_bounds.x;
 editor_item.y+=Math.max(0,Math.min(700-editor_bounds.h,editor_bounds.y))-editor_bounds.y;
}
function shape(kind){try{const e=items[selected],w=e?Math.min(900,e.w+40):500,h=kind==='ellipse'?90:60;const next={kind,name:kind==='ellipse'?'Ovalno postolje':'Pravougaono postolje',x:e?e.x-20:250,y:e?e.y+e.h-20:450,w,h};constrain(next);add(next);}catch(e){$('editor-note').textContent=e.message;}}
$('editor-rect').addEventListener('click',()=>shape('rect'));$('editor-ellipse').addEventListener('click',()=>shape('ellipse'));
$('editor-list').addEventListener('change',()=>{const editor_selection=Number($('editor-list').value);cancelCut();selected=editor_selection;draw();});
$('editor-delete').addEventListener('click',()=>{if(selected<0)return;cancelCut();items.splice(selected,1);selected=items.length-1;draw();change();});
$('editor-duplicate').addEventListener('click',()=>{try{const e=items[selected];if(!e)return;const copy={...e,x:e.x+30,y:e.y+30,name:e.name+' · kopija'};constrain(copy);add(copy);}catch(e){$('editor-note').textContent=e.message;}});
const deleteButton=$('editor-delete');
deleteButton.setAttribute('aria-keyshortcuts','Delete');
deleteButton.title='Obriši izabrani element (Del)';
document.addEventListener('keydown',event=>{
 if(event.key!=='Delete'||event.defaultPrevented||event.repeat||event.isComposing||
    event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||drag||selected<0)return;
 const target=event.target;
 if(target.isContentEditable||target.closest?.('input, textarea, select, [role="textbox"]'))return;
 event.preventDefault();
 deleteButton.click();
});
// Split foreground pixels into four-connected components, keeping holes transparent.
// Deterministic order (scan order), so a shared link can pick the same part again.
function splitImage(image,max){
 const w=image.width,h=image.height,ctx=image.getContext('2d'),pixels=ctx.getImageData(0,0,w,h),data=pixels.data;
 const labels=new Int32Array(w*h),queue=new Int32Array(w*h),parts=[];
 const ink=i=>data[i*4+3]>=128;
 for(let start=0;start<labels.length;start++){
  if(labels[start]||!ink(start))continue;
  if(parts.length>=max)throw new Error('Razdvajanje bi prekoračilo ograničenje od 30 elemenata. Obriši neke elemente pa pokušaj ponovo.');
  const label=parts.length+1;let head=0,tail=1,minX=w,minY=h,maxX=0,maxY=0;queue[0]=start;labels[start]=label;
  while(head<tail){const i=queue[head++],x=i%w,y=Math.floor(i/w);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
   for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,y>0?i-w:-1,y<h-1?i+w:-1])if(j>=0&&!labels[j]&&ink(j)){labels[j]=label;queue[tail++]=j;}
  }
  parts.push({label,minX,minY,maxX,maxY});
 }
 return parts.map(part=>{
  const crop=document.createElement('canvas');crop.width=part.maxX-part.minX+1;crop.height=part.maxY-part.minY+1;
  const target=crop.getContext('2d'),out=target.createImageData(crop.width,crop.height);
  for(let y=0;y<crop.height;y++)for(let x=0;x<crop.width;x++){const i=(y+part.minY)*w+x+part.minX;if(labels[i]===part.label){const k=(y*crop.width+x)*4;out.data.set(data.subarray(i*4,i*4+4),k);}}
  target.putImageData(out,0,0);return {image:crop,minX:part.minX,minY:part.minY};
 });
}
function splitSelected(){
 let e=items[selected];if(!e||!e.image)return;
 if(e.angle){const editor_snapshot=itemSnapshot(e);e={...e,...editor_snapshot,angle:0};}
 const parts=splitImage(e.image,30-items.length+1);
 if(parts.length<2){$('editor-note').textContent='Izabrani oblik je već jedna povezana celina.';return;}
 const w=e.image.width,h=e.image.height;
 const added=parts.map((part,index)=>({image:part.image,name:e.name+' · deo '+(index+1),uploaded:e.uploaded,recipe:e.recipe?{k:'p',of:e.recipe,i:index,n:parts.length}:null,x:e.x+part.minX*e.w/w,y:e.y+part.minY*e.h/h,w:part.image.width*e.w/w,h:part.image.height*e.h/h}));
 items.splice(selected,1,...added);draw();change();$('editor-note').textContent='Oblik je razdvojen na '+added.length+' delova. Izaberi deo klikom ili iz liste i pomeri ga nezavisno.';
}
$('editor-split').addEventListener('click',()=>{try{splitSelected();}catch(error){$('editor-note').textContent=error.message;}});
for(const key of ['x','y','w','h'])$('editor-'+key).addEventListener('change',()=>{const e=items[selected],v=Number($('editor-'+key).value);if(!e||!Number.isFinite(v)){draw();return;}e[key]=v;constrain(e);draw();change();});
$('editor-use').addEventListener('change',change);
function rotateSelected(editor_angle){
 const editor_item=items[selected];if(!editor_item||!Number.isFinite(editor_angle))return;
 editor_item.angle=((editor_angle%360)+360)%360;constrain(editor_item);draw();change();
}
$('editor-angle').addEventListener('change',()=>rotateSelected(Number($('editor-angle').value)));
$('editor-rotate-left').addEventListener('click',()=>rotateSelected((items[selected]?.angle||0)-90));
$('editor-rotate-right').addEventListener('click',()=>rotateSelected((items[selected]?.angle||0)+90));
// Selection is a temporary overlay. Only the selected artwork goes into the mask.
const mergeButton=$('editor-merge');
canvas.style.touchAction='none';
let selection=null;
function endSelection(message){
 selection=null;
 mergeButton.checked=false;
 if(message)$('editor-note').textContent=message;
}
mergeButton.addEventListener('change',()=>{
 const active=mergeButton.checked;
 cancelCut();
 if(!active)return;
 cut_mode='merge';
 mergeButton.checked=true;
 canvas.style.cursor='crosshair';
 $('editor-note').textContent='Prevuci mišem ili prstom okvir oko najmanje dva cela oblika. Pusti za spajanje. Prazni okviri za rez ostaju odvojeni.';
 canvas.focus({preventScroll:true});
});
function selectedShapes(p){
 const x=Math.min(selection.x,p.x),y=Math.min(selection.y,p.y);
 const right=Math.max(selection.x,p.x),bottom=Math.max(selection.y,p.y);
 const shapes=items.filter(item=>{
  if(item.kind==='frame')return false;
  const b=itemBounds(item);
  return b.x>=x-2&&b.y>=y-2&&b.x+b.w<=right+2&&b.y+b.h<=bottom+2;
 });
 return {shapes,x,y,w:right-x,h:bottom-y};
}
function previewSelection(p){
 const {shapes,x,y,w,h}=selectedShapes(p);
 draw();g.save();worldTransform();
 g.fillStyle='rgba(0,132,120,.13)';g.fillRect(x,y,w,h);
 g.strokeStyle='#00786f';g.lineWidth=3;
 for(const item of shapes){
  const b=itemBounds(item);g.strokeRect(b.x,b.y,b.w,b.h);
 }
 g.setLineDash([9,5]);g.strokeRect(x,y,w,h);g.restore();
 $('editor-note').textContent='Izabrano elemenata: '+shapes.length+' · Pusti za spajanje, Esc za otkazivanje.';
}
function mergeShapes(p){
 const {shapes}=selectedShapes(p);
 selection=null;
 if(shapes.length<2){
  draw();$('editor-note').textContent='Obuhvati najmanje dva cela oblika. Prevuci ponovo ili otkaži spajanje.';return;
 }
 const bounds=shapes.map(itemBounds);
 const x=Math.floor(Math.min(...bounds.map(b=>b.x))),y=Math.floor(Math.min(...bounds.map(b=>b.y)));
 const w=Math.ceil(Math.max(...bounds.map(b=>b.x+b.w)))-x;
 const h=Math.ceil(Math.max(...bounds.map(b=>b.y+b.h)))-y;
 // Match render() resolution so joining doesn't downsample the cut.
 const image=document.createElement('canvas');image.width=2*w;image.height=2*h;
 const ctx=image.getContext('2d');ctx.scale(2,2);ctx.translate(-x,-y);
 for(const item of shapes)paintItem(ctx,item);
 const rest=items.filter(item=>!shapes.includes(item));
 items.splice(0,items.length,...rest,{image,x,y,w,h,angle:0,uploaded:shapes.some(item=>item.uploaded),name:'Spojeni elementi ('+shapes.length+')'});
 selected=items.length-1;$('editor-use').checked=true;
 cancelCut();change();
 $('editor-note').textContent='Spojeno elemenata: '+shapes.length+'. Pomeri ili rotiraj kao celinu. Razmaci ostaju prazni pri sečenju.';
}
canvas.addEventListener('pointerup',event=>{
 if(selection?.id===event.pointerId)mergeShapes(point(event));
});
for(const type of ['pointercancel','lostpointercapture'])canvas.addEventListener(type,event=>{
 if(selection?.id===event.pointerId)cancelCut();
});

function point(event){const r=canvas.getBoundingClientRect();return {x:((event.clientX-r.left)*1000/r.width-view.x)/view.scale,y:((event.clientY-r.top)*700/r.height-view.y)/view.scale};}
canvas.addEventListener('pointerdown',event=>{const p=point(event);
 if(cut_mode==='merge'){
  if(!selection&&event.button===0){selection={...p,id:event.pointerId};canvas.setPointerCapture(event.pointerId);previewSelection(p);}
  return;
 }
 if(cut_mode){try{cutSelected(p);}catch(editor_error){$('editor-note').textContent=editor_error.message;}return;}const current=items[selected];if(current&&Math.hypot(p.x-itemBounds(current).x-itemBounds(current).w,p.y-itemBounds(current).y-itemBounds(current).h)<22/view.scale){drag={mode:'resize',p,initial:{...current}};}else{selected=items.findLastIndex(editor_item=>itemHit(editor_item,p));drag=selected<0?null:{mode:'move',p,initial:{...items[selected]}};}if(drag){canvas.setPointerCapture(event.pointerId);document.dispatchEvent(new Event('cnc-editor-drag-start'));}draw();});
canvas.addEventListener('pointermove',event=>{
 if(cut_mode==='merge'){
  if(selection?.id===event.pointerId)previewSelection(point(event));
  return;
 }
 if(cut_mode){draw();const editor_point=point(event);g.save();worldTransform();g.strokeStyle='#c33';g.lineWidth=1/view.scale;g.setLineDash([6/view.scale,4/view.scale]);g.beginPath();if(cut_mode==='horizontal'){g.moveTo(-view.x/view.scale,editor_point.y);g.lineTo((1000-view.x)/view.scale,editor_point.y);}else{g.moveTo(editor_point.x,-view.y/view.scale);g.lineTo(editor_point.x,(700-view.y)/view.scale);}g.stroke();g.restore();return;}if(!drag)return;const p=point(event),e=items[selected],dx=p.x-drag.p.x,dy=p.y-drag.p.y;if(drag.mode==='move'){e.x=drag.initial.x+dx;e.y=drag.initial.y+dy;}else{e.w=drag.initial.w+dx;e.h=drag.initial.h+dy;}constrain(e);draw();document.dispatchEvent(new Event('cnc-editor-drag-preview'));});
function finish(){if(drag){drag=null;draw();change();}}canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);canvas.addEventListener('lostpointercapture',finish);
canvas.addEventListener('keydown',event=>{if(event.key==='Escape'){cancelCut();return;}const e=items[selected];if(!e)return;const d=event.shiftKey?10:1;if(event.key==='ArrowLeft')e.x-=d;else if(event.key==='ArrowRight')e.x+=d;else if(event.key==='ArrowUp')e.y-=d;else if(event.key==='ArrowDown')e.y+=d;else return;event.preventDefault();constrain(e);draw();change();});
const fontString=value=>{const [weight,family]=value.split('|');return weight+' 720px '+family;};
// Draw one letter cropped to its ink box.
function letterImage(letter,font){const probe=document.createElement('canvas').getContext('2d');probe.font=font;const m=probe.measureText(letter),left=Math.floor(-m.actualBoundingBoxLeft),top=Math.floor(-m.actualBoundingBoxAscent),image=document.createElement('canvas');image.width=Math.max(1,Math.ceil(m.actualBoundingBoxRight)-left);image.height=Math.max(1,Math.ceil(m.actualBoundingBoxDescent)-top);const ctx=image.getContext('2d');ctx.font=font;ctx.fillStyle='#183d38';ctx.fillText(letter,-left,-top);return image;}
function partName(recipe){if(recipe.k==='c'||recipe.k==='v')return partName(recipe.of)+' · deo';if(recipe.k==='s')return 'Oblik';return recipe.k==='t'?recipe.t:recipe.k==='g'?recipe.n:recipe.k==='l'?'Slovo '+recipe.c:recipe.k==='p'?partName(recipe.of)+' · deo '+(recipe.i+1):'Oblik';}
// Snapshot in editor coordinates: rotated parts can be cut along world axes.
function snapshotImage(editor_image,editor_width,editor_height,editor_angle=0){
 const editor_item={image:editor_image,x:0,y:0,w:editor_width,h:editor_height,angle:editor_angle};
 const editor_bounds=rasterBounds(editor_item),editor_canvas=document.createElement('canvas');
 editor_canvas.width=Math.max(1,Math.ceil(editor_bounds.w));editor_canvas.height=Math.max(1,Math.ceil(editor_bounds.h));
 const editor_context=editor_canvas.getContext('2d');editor_context.translate(-editor_bounds.x,-editor_bounds.y);paintItem(editor_context,editor_item);
 return editor_canvas;
}
function itemSnapshot(editor_item){
 const editor_bounds=rasterBounds(editor_item),editor_canvas=document.createElement('canvas');
 editor_canvas.width=Math.max(1,Math.ceil(editor_bounds.w));editor_canvas.height=Math.max(1,Math.ceil(editor_bounds.h));
 const editor_context=editor_canvas.getContext('2d');editor_context.translate(-editor_bounds.x,-editor_bounds.y);paintItem(editor_context,editor_item);
 const editor_recipe=editor_item.image?editor_item.recipe:{k:'s',shape:editor_item.kind,w:editor_item.w,h:editor_item.h};
 return {image:editor_canvas,x:editor_bounds.x,y:editor_bounds.y,w:editor_canvas.width,h:editor_canvas.height,recipe:editor_recipe?{k:'v',of:editor_recipe,w:editor_item.w,h:editor_item.h,a:editor_item.angle||0}:null};
}
function cropImage(editor_image,editor_x,editor_y,editor_width,editor_height){
 const editor_canvas=document.createElement('canvas');editor_canvas.width=editor_width;editor_canvas.height=editor_height;
 editor_canvas.getContext('2d').drawImage(editor_image,editor_x,editor_y,editor_width,editor_height,0,0,editor_width,editor_height);
 return editor_canvas;
}
function cutWidth(){return Math.max(1,Math.ceil(2000/Number($('resolution').value||1280)));}
function cancelCut(){if(cut_mode==='merge')endSelection('Spajanje je otkazano.');cut_mode=null;canvas.style.cursor='move';$('editor-cut-cancel').hidden=true;draw();}
function startCut(editor_axis){
 const editor_item=items[selected];if(!editor_item||editor_item.kind==='frame')return;
 if(cut_mode==='merge')cancelCut();
 cut_mode=editor_axis;canvas.style.cursor='crosshair';$('editor-cut-cancel').hidden=false;
 $('editor-note').textContent='Klikni na mesto '+(editor_axis==='horizontal'?'horizontalnog':'vertikalnog')+' reza na izabranom delu. Esc otkazuje rez. Rez uklanja usku traku prema rezoluciji obrade.';
 canvas.focus();
}
function cutSelected(editor_point){
 const editor_item=items[selected];if(!editor_item)return cancelCut();
 if(items.length>=30)throw new Error('Najviše 30 elemenata u editoru. Obriši neki element pre sečenja.');
 const editor_snapshot=itemSnapshot(editor_item),editor_horizontal=cut_mode==='horizontal';
 const editor_position=Math.round(editor_horizontal?editor_point.y-editor_snapshot.y:editor_point.x-editor_snapshot.x);
 const editor_size=editor_horizontal?editor_snapshot.h:editor_snapshot.w,editor_gap=cutWidth();
 if(editor_position<1||editor_position>=editor_size-editor_gap)throw new Error('Klikni unutar izabranog dela, dalje od njegove ivice.');
 const editor_regions=editor_horizontal?[[0,0,editor_snapshot.w,editor_position],[0,editor_position+editor_gap,editor_snapshot.w,editor_snapshot.h-editor_position-editor_gap]]:[[0,0,editor_position,editor_snapshot.h],[editor_position+editor_gap,0,editor_snapshot.w-editor_position-editor_gap,editor_snapshot.h]];
 const editor_parts=editor_regions.map(editor_region=>{
  const [editor_x,editor_y,editor_width,editor_height]=editor_region;
  const editor_image=cropImage(editor_snapshot.image,editor_x,editor_y,editor_width,editor_height);
  const editor_pixels=editor_image.getContext('2d').getImageData(0,0,editor_width,editor_height).data;
  let editor_has_ink=false;for(let editor_index=3;editor_index<editor_pixels.length;editor_index+=4)if(editor_pixels[editor_index]>=128){editor_has_ink=true;break;}
  if(!editor_has_ink)return null;
  return {image:editor_image,x:editor_snapshot.x+editor_x,y:editor_snapshot.y+editor_y,w:editor_width,h:editor_height,name:editor_item.name+' · rez',uploaded:editor_item.uploaded,recipe:editor_snapshot.recipe?{k:'c',of:editor_snapshot.recipe,box:editor_region}:null};
 }).filter(Boolean);
 if(editor_parts.length!==2)throw new Error('Linija mora da preseče oblik tako da ostane materijal sa obe strane.');
 items.splice(selected,1,...editor_parts);cancelCut();change();
 $('editor-note').textContent='Deo je presečen. Oba dela možeš zasebno da pomeraš i rotiraš.';
}
$('editor-cut-horizontal').addEventListener('click',()=>startCut('horizontal'));
$('editor-cut-vertical').addEventListener('click',()=>startCut('vertical'));
$('editor-cut-cancel').addEventListener('click',cancelCut);
$('editor-frame').addEventListener('click',()=>{try{
 const editor_item=items[selected],editor_size=Math.min(400,editor_item?Math.max(editor_item.w,editor_item.h):300);
 const editor_frame={kind:'frame',name:'Prazan kvadrat · rez za pakovanje',x:editor_item?editor_item.x:300,y:editor_item?editor_item.y:200,w:editor_size,h:editor_size};
 constrain(editor_frame);add(editor_frame);$('editor-connection').value='auto';change();
 $('editor-note').textContent='Ljubičasti kvadrat je linija reza, bez ispune. Postavi ga preko crteža i dupliraj za podelu na komade. Rez uklanja usku traku prema rezoluciji obrade.';
}catch(editor_error){$('editor-note').textContent=editor_error.message;}});
window.CNCEditor={hasUploadedImages:()=>items.some(item=>item.uploaded),extent,normalizeScale,fixedMmPerUnit,outsideBoard,redraw:draw,snapshotImage,cropImage,shapeImage(editor_recipe){
 if(!['rect','ellipse'].includes(editor_recipe.shape)||![editor_recipe.w,editor_recipe.h].every(editor_value=>Number.isFinite(editor_value)&&editor_value>0&&editor_value<=1000))throw new Error('Neispravan oblik.');
 const editor_canvas=document.createElement('canvas');editor_canvas.width=Math.ceil(editor_recipe.w);editor_canvas.height=Math.ceil(editor_recipe.h);paintItem(editor_canvas.getContext('2d'),{kind:editor_recipe.shape,x:0,y:0,w:editor_recipe.w,h:editor_recipe.h});return editor_canvas;
},letterImage(letter,fontValue){return letterImage(letter,fontString(fontValue));},splitImage,
addLetters(text,fontValue,spacing){const font=fontString(fontValue);
 const letters=Array.from(new Intl.Segmenter('sr',{granularity:'grapheme'}).segment(text.trim()),s=>s.segment);
 const visible=letters.filter(l=>!/^\s+$/u.test(l));
 if(!visible.length)throw new Error('Unesi tekst za sečenje.');
 if(items.length+visible.length>30)throw new Error('Najviše 30 elemenata u editoru. Skrati tekst ili obriši postojeće elemente.');
 const probe=document.createElement('canvas').getContext('2d');probe.font=font;
 const lineHeight=Number((font.match(/(\d+)px/)||[0,720])[1])*1.15;let x=0,y=0;const entries=[];
 for(const letter of letters){if(/\n/.test(letter)){x=0;y+=lineHeight;continue;}const m=probe.measureText(letter);if(!/^\s+$/u.test(letter)){const left=Math.floor(x-m.actualBoundingBoxLeft),top=Math.floor(y-m.actualBoundingBoxAscent),right=Math.ceil(x+m.actualBoundingBoxRight),bottom=Math.ceil(y+m.actualBoundingBoxDescent);entries.push({letter,x,y,left,top,right,bottom});}x+=m.width+spacing;}
 const minX=Math.min(...entries.map(e=>e.left)),minY=Math.min(...entries.map(e=>e.top)),maxX=Math.max(...entries.map(e=>e.right)),maxY=Math.max(...entries.map(e=>e.bottom)),factor=Math.min(800/Math.max(1,maxX-minX),(y?540:350)/Math.max(1,maxY-minY));
 const added=entries.map(e=>{const image=letterImage(e.letter,font);return {image,name:'Slovo '+e.letter,recipe:{k:'l',c:e.letter,f:fontValue},x:100+(e.left-minX)*factor,y:80+(e.top-minY)*factor,w:image.width*factor,h:image.height*factor};});
 items.push(...added);selected=items.length-1;$('editor-use').checked=true;draw();change();
},addImage(image,name,recipe=null){const snapshot=document.createElement('canvas');snapshot.width=image.width;snapshot.height=image.height;snapshot.getContext('2d').drawImage(image,0,0);const factor=Math.min(600/image.width,400/image.height);add({image:snapshot,name:name||'Oblik',recipe,uploaded:!recipe,x:200+(items.length%6)*30,y:80+(items.length%6)*30,w:image.width*factor,h:image.height*factor});},
// Put the processed upload into the editor. A later call with the same key
// replaces that element in place (same position, width and rotation).
putImage(image,name,key){
 const snapshot=document.createElement('canvas');snapshot.width=image.width;snapshot.height=image.height;snapshot.getContext('2d').drawImage(image,0,0);
 const index=items[selected]?.key===key?selected:items.findLastIndex(e=>e.key===key);
 if(index<0){const factor=Math.min(600/image.width,400/image.height);add({image:snapshot,name:name||'Oblik',recipe:null,uploaded:true,key,x:200+(items.length%6)*30,y:80+(items.length%6)*30,w:image.width*factor,h:image.height*factor});return;}
 const e=items[index],h=e.w*image.height/image.width;
 items[index]={...e,image:snapshot,name:name||e.name,y:e.y+(e.h-h)/2,h};
 selected=index;cancelCut();draw();change();
},render(){if(!items.length)throw new Error('Dodaj bar jedan element u editor.');const b=extent(),x=Math.min(0,Math.floor(b.x)),y=Math.min(0,Math.floor(b.y)),w=Math.max(1000,Math.ceil(b.x+b.w))-x,h=Math.max(700,Math.ceil(b.y+b.h))-y,scale=Math.min(2,2000/w,1400/h);const c=document.createElement('canvas');c.width=Math.ceil(w*scale);c.height=Math.ceil(h*scale);c.editorUnitsPerPixel=1/scale;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.scale(scale,scale);ctx.translate(-x,-y);paint(ctx,1,true);return c;},
// Local projects include the actual pixels, even when no URL recipe exists.
projectItems(){
 return items.map(({kind,name,x,y,w,h,angle=0,image,uploaded})=>({
  kind:image?'image':kind,name,x,y,w,h,angle,uploaded:image?!!uploaded:undefined,png:image?.toDataURL('image/png')
 }));
},
async prepareProject(list,decode){
 if(!Array.isArray(list)||list.length>30)throw new Error('Neispravan spisak elemenata.');
 const next=[];
 for(const {kind,name,x,y,w,h,angle,png,uploaded} of list){
  if(!['image','rect','ellipse','frame'].includes(kind)||typeof name!=='string'||
    ![x,y,w,h,angle].every(Number.isFinite)||w<=0||h<=0||w>editorLimit||h>editorLimit||
    Math.abs(x)>editorLimit||Math.abs(y)>editorLimit)throw new Error('Neispravan element projekta.');
  const item={kind,name,x,y,w,h,angle};
  if(kind==='image'){item.image=await decode(png);item.uploaded=uploaded!==false;}
  next.push(item);
 }
 // Apply only after the entire file has been validated and decoded.
 return ()=>{
  drag=null;items.splice(0,items.length,...next);selected=-1;cancelCut();change();
 };
},
// Layout for a shared link: [code|recipe, x, y, w, h]. Uploaded images have no recipe and are skipped.
serialize(){let skipped=0;const list=[];for(const e of items){const box=[e.x,e.y,e.w,e.h].map(v=>Math.round(v));if(!e.image)list.push([e.kind==='ellipse'?'o':e.kind==='frame'?'f':'r',...box,e.angle||0]);else if(e.recipe)list.push([e.recipe,...box,e.angle||0]);else skipped++;}return {list,skipped};},
async restore(list,build){
 if(!Array.isArray(list))throw new Error('Raspored u linku nije ispravan.');
 const restored=[];let failed=0;
 for(const entry of list.slice(0,30)){
  if(!Array.isArray(entry)||![5,6].includes(entry.length)||!entry.slice(1).every(Number.isFinite)){failed++;continue;}
  const [what,x,y,w,h,angle=0]=entry;let e;
  try{if(what==='r'||what==='o'||what==='f')e={kind:what==='o'?'ellipse':what==='f'?'frame':'rect',name:what==='o'?'Ovalno postolje':what==='f'?'Prazan kvadrat':'Pravougaono postolje',x,y,w,h};
   else{const image=await build(what);e={image,name:partName(what),recipe:what,x,y,w,h};}}catch{failed++;continue;}
  e.angle=angle;constrain(e);restored.push(e);
 }
 items.splice(0,items.length,...restored);selected=-1;draw();change();return {failed};
}};
draw();
})();

