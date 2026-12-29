(function(root){
'use strict';
// Independent lighting paths; no CNC entry cuts, frame or travel segments.
const length=paths=>paths.reduce((total,path)=>total+path.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-path[i][0],p[1]-path[i][1]),0),0);
function simplify(points,tolerance=1){
 if(points.length<3)return points;
 const keep=new Uint8Array(points.length);keep[0]=keep[points.length-1]=1;
 const stack=[[0,points.length-1]];
 while(stack.length){
  const [lo,hi]=stack.pop(),a=points[lo],b=points[hi],dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy;
  let best=tolerance*tolerance,index=-1;
  for(let i=lo+1;i<hi;i++){
   const p=points[i],t=l?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l)):0;
   const d=(p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2;
   if(d>best){best=d;index=i;}
  }
  if(index>=0){keep[index]=1;stack.push([lo,index],[index,hi]);}
 }
 const out=points.filter((_,i)=>keep[i]);
 const a=points[0],b=points[points.length-1];
 return a[0]===b[0]&&a[1]===b[1]&&out.length<4?points:out;
}
// Clockwise pixel boundaries, including holes. A right turn at diagonal
// contacts keeps touching components from becoming one figure-eight.
// Exact squared distance (in pixels) from each pixel to the nearest
// background pixel; the area outside the raster counts as background.
function edt(mask,w,h){
 const W=w+2,H=h+2,big=2*(W+H)**2,f=new Float64Array(W*H),n=Math.max(W,H),v=new Int32Array(n),z=new Float64Array(n+1),line=new Float64Array(n),out=new Float64Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(mask[y*w+x])f[(y+1)*W+x+1]=big;
 const pass=(count,at)=>{
  for(let i=0;i<count;i++)line[i]=f[at(i)];
  let k=0;v[0]=0;z[0]=-Infinity;z[1]=Infinity;
  for(let q=1;q<count;q++){
   let s;
   while(true){const p=v[k];s=(line[q]+q*q-line[p]-p*p)/(2*(q-p));if(s>z[k])break;k--;}
   v[++k]=q;z[k]=s;z[k+1]=Infinity;
  }
  k=0;for(let q=0;q<count;q++){while(z[k+1]<q)k++;out[q]=(q-v[k])**2+line[v[k]];}
  for(let i=0;i<count;i++)f[at(i)]=out[i];
 };
 for(let x=0;x<W;x++)pass(H,i=>i*W+x);
 for(let y=0;y<H;y++)pass(W,i=>y*W+i);
 return {f,W};
}
// Keep only pixels farther than radius pixels from every edge, holes included.
function erode(mask,w,h,radius){
 if(!(radius>0))return mask;
 const {f,W}=edt(mask,w,h),out=new Uint8Array(w*h),limit=(radius+.5)**2;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[y*w+x]=+(f[(y+1)*W+x+1]>limit);
 return out;
}
// Round the corners of a path so the LED NEON never bends tighter than
// radius. Closed contours run clockwise (mask on the right): outer corners
// round inward, and at inner corners the arc moves toward the edge, so there
// the radius is cut to keep room pixels of material. Open lines keep their
// ends. With inside (mask w wide) an arc must stay on inside pixels or its
// radius shrinks. Short legs shrink the radius too.
function fillet(path,radius,room=0,inside=null,w=0){
 if(!(radius>0)||path.length<3)return path;
 const a=path[0],b=path[path.length-1],closed=path.length>3&&a[0]===b[0]&&a[1]===b[1];
 const pts=closed?path.slice(0,-1):path,n=pts.length,out=[];
 const ok=(x,y)=>{if(!inside)return true;const X=Math.floor(x),Y=Math.floor(y);return X>=0&&Y>=0&&X<w&&Y*w+X<inside.length&&!!inside[Y*w+X];};
 for(let i=0;i<n;i++){
  const c=pts[i];
  if(!closed&&(i===0||i===n-1)){out.push(c);continue;}
  const p=pts[(i-1+n)%n],q=pts[(i+1)%n];
  const ax=p[0]-c[0],ay=p[1]-c[1],bx=q[0]-c[0],by=q[1]-c[1],la=Math.hypot(ax,ay),lb=Math.hypot(bx,by);
  if(!la||!lb){out.push(c);continue;}
  const ux=ax/la,uy=ay/la,vx=bx/lb,vy=by/lb,half=Math.acos(Math.max(-1,Math.min(1,ux*vx+uy*vy)))/2;
  if(half>Math.PI/2-0.01||half<1e-3){out.push(c);continue;}
  let r=radius;
  // Closed contour turning left (y down): an inner corner.
  if(closed&&ux*vy-uy*vx>0)r=Math.min(r,Math.max(0,room)/(1-Math.sin(half)));
  r=Math.min(r,Math.min(la,lb)/2*Math.tan(half));
  let arc=null;
  for(let tries=0;tries<8&&r/Math.tan(half)>=0.5;tries++,r*=0.7){
   const t=r/Math.tan(half),sx=ux+vx,sy=uy+vy,sl=Math.hypot(sx,sy),dc=r/Math.sin(half),cx=c[0]+sx/sl*dc,cy=c[1]+sy/sl*dc;
   const a0=Math.atan2(c[1]+uy*t-cy,c[0]+ux*t-cx);let da=Math.atan2(c[1]+vy*t-cy,c[0]+vx*t-cx)-a0;
   while(da>Math.PI)da-=2*Math.PI;while(da<-Math.PI)da+=2*Math.PI;
   const steps=Math.max(2,Math.ceil(Math.abs(da)/(Math.PI/24))),points=[];
   for(let k=0;k<=steps;k++){const g=a0+da*k/steps;points.push([cx+r*Math.cos(g),cy+r*Math.sin(g)]);}
   if(points.every(([x,y])=>ok(x,y))){arc=points;break;}
  }
  if(arc)out.push(...arc);else out.push(c);
 }
 if(closed)out.push(out[0].slice());
 return out;
}
// Round every path of a lighting geometry (see fillet) and update its length.
function round(geometry,radius,inside=null,w=0){
 if(!(radius>0))return geometry;
 const paths=geometry.paths.map(path=>fillet(path,radius,0,inside,w));
 return {...geometry,paths,length:length(paths)};
}
// Morphological closing with a disc: fills inner corners tighter than radius.
// Works on a padded copy so the raster border does not act as an edge.
function close(mask,w,h,radius){
 const P=Math.ceil(radius)+2,W=w+2*P,H=h+2*P,pad=new Uint8Array(W*H);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(!mask[y*w+x])pad[(y+P)*W+x+P]=1;
 for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(x<P||y<P||x>=w+P||y>=h+P)pad[y*W+x]=1;
 const grown=erode(pad,W,H,radius).map(v=>1-v),shut=erode(grown,W,H,radius),out=new Uint8Array(w*h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)out[y*w+x]=shut[(y+P)*W+x+P];
 return out;
}
// options.inset: distance from every edge in pixels. options.radius: least
// bend radius in pixels; options.keep: least distance from the edge (pixels)
// that inner corners may come to when they are widened to that radius.
function contour(mask,w,h,options={}){
 const shape=mask,radius=options.radius||0;
 mask=erode(shape,w,h,options.inset||0);
 if(radius>(options.inset||0)){const inside=erode(shape,w,h,Math.min(options.keep||0,options.inset||0)),shut=close(mask,w,h,radius);mask=shut.map((v,i)=>v&inside[i]);}
 const stride=w+1,edge=new Uint8Array(stride*(h+1)),step=[1,stride,-1,-stride];
 const add=(x,y,d)=>{edge[y*stride+x]|=1<<d;};
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x;if(!mask[i])continue;
  if(!y||!mask[i-w])add(x,y,0);
  if(x===w-1||!mask[i+1])add(x+1,y,1);
  if(y===h-1||!mask[i+w])add(x+1,y+1,2);
  if(!x||!mask[i-1])add(x,y+1,3);
 }
 const point=i=>[i%stride,Math.floor(i/stride)],paths=[];
 for(let i=0;i<edge.length;i++)while(edge[i]){
  const path=[point(i)];let p=i,d=0;
  while(!(edge[p]&(1<<d)))d++;
  do{
   edge[p]&=~(1<<d);p+=step[d];path.push(point(p));
   if(p===i)break;
   const next=[(d+1)%4,d,(d+3)%4,(d+2)%4].find(n=>edge[p]&(1<<n));
   if(next===undefined)throw new Error('LED NEON: otvorena kontura.');
   d=next;
  }while(true);
  paths.push(options.radius>0?fillet(simplify(path,1.5),radius,0):simplify(path));
 }
 return {paths,points:0,length:length(paths)};
}
// Zhang-Suen thinning, keeping a live boundary list so thick shapes do not
// require rescanning the entire raster on each pass.
function skeleton(mask,w,h){
 const stride=w+2,a=new Uint8Array(stride*(h+2)),queued=new Uint8Array(a.length);
 const d=[-stride,1-stride,1,1+stride,stride,stride-1,-1,-stride-1];
 for(let y=0;y<h;y++)a.set(mask.subarray(y*w,(y+1)*w),(y+1)*stride+1);
 let active=[];
 for(let y=1;y<=h;y++)for(let x=1;x<=w;x++){const p=y*stride+x;if(a[p]&&d.some(n=>!a[p+n])){queued[p]=1;active.push(p);}}
 let changed;
 do{
  changed=false;
  for(let phase=0;phase<2;phase++){
   const remove=[];
   for(const p of active){
    const n=a[p+d[0]],ne=a[p+d[1]],e=a[p+d[2]],se=a[p+d[3]],s=a[p+d[4]],sw=a[p+d[5]],west=a[p+d[6]],nw=a[p+d[7]];
    const count=n+ne+e+se+s+sw+west+nw;
    if(count<2||count>6)continue;
    const transitions=(!n&&ne)+(!ne&&e)+(!e&&se)+(!se&&s)+(!s&&sw)+(!sw&&west)+(!west&&nw)+(!nw&&n);
    if(transitions!==1)continue;
    if(phase===0?(n*e*s||e*s*west):(n*e*west||n*s*west))continue;
    remove.push(p);
   }
   if(!remove.length)continue;
   changed=true;
   for(const p of remove){a[p]=0;queued[p]=0;}
   active=active.filter(p=>a[p]);
   for(const p of remove)for(const n of d){const q=p+n;if(a[q]&&!queued[q]){queued[q]=1;active.push(q);}}
  }
 }while(changed);
 return {a,stride,d,active};
}
// Chamfer distance to the background, used as the local half stroke width.
function distance(mask,w,h,stride){
 const dist=new Float32Array(stride*(h+2)),r=Math.SQRT2;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(mask[y*w+x])dist[(y+1)*stride+x+1]=1e9;
 for(let y=1;y<=h;y++)for(let x=1;x<=w;x++){const p=y*stride+x;if(dist[p])dist[p]=Math.min(dist[p],dist[p-1]+1,dist[p-stride]+1,dist[p-stride-1]+r,dist[p-stride+1]+r);}
 for(let y=h;y>=1;y--)for(let x=w;x>=1;x--){const p=y*stride+x;if(dist[p])dist[p]=Math.min(dist[p],dist[p+1]+1,dist[p+stride]+1,dist[p+stride+1]+r,dist[p+stride-1]+r);}
 return dist;
}
// Moving average that keeps open ends fixed, so branches stay joined.
function smooth(points,half,closed){
 const n=points.length;if(n<3||half<1)return points;
 const m=closed?n-1:n;let cur=points;
 for(let pass=0;pass<2;pass++){
  const out=cur.map((p,i)=>{
   if(!closed&&(i===0||i===n-1))return p;
   const k=closed?Math.min(half,Math.floor((m-1)/2)):Math.min(half,i,n-1-i);
   let x=0,y=0;for(let j=-k;j<=k;j++){const q=cur[closed?((i+j)%m+m)%m:i+j];x+=q[0];y+=q[1];}
   return [x/(2*k+1),y/(2*k+1)];
  });
  if(closed)out[n-1]=out[0];
  cur=out;
 }
 return cur;
}
// Replace nearly straight runs (within tolerance of their chord and at least
// minLength long) by one straight segment; curves keep their points.
function straighten(points,tolerance,minLength){
 if(points.length<3||!(tolerance>0))return points;
 const out=[points[0]];
 const split=(lo,hi)=>{
  const a=points[lo],b=points[hi],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);
  let best=-1,index=-1;
  for(let i=lo+1;i<hi;i++){
   const p=points[i],dist=l?Math.abs((p[0]-a[0])*dy-(p[1]-a[1])*dx)/l:Math.hypot(p[0]-a[0],p[1]-a[1]);
   if(dist>best){best=dist;index=i;}
  }
  if(index<0||best<=tolerance&&l>=minLength){out.push(b);return;}
  if(best<=tolerance){for(let i=lo+1;i<=hi;i++)out.push(points[i]);return;}
  split(lo,index);split(index,hi);
 };
 split(0,points.length-1);
 return out;
}
// Treat the skeleton as an undirected graph. Junction pixels are merged into
// one node, short spurs into corners are pruned by the local stroke width,
// and the remaining branches are joined and smoothed to follow the shape.
// options.spur: prune end branches shorter than spur × local half width.
// options.trim: cut free ends where the stroke narrows below trim × usual width.
// options.straight: straighten runs within straight × half width of a line.
// options.gap: neon tubes stop this many pixels before a stroke they join.
function center(mask,w,h,options={}){
 const gap=options.gap||0,spurFactor=options.spur??1.6,trimFactor=options.trim??.55,straightFactor=options.straight??.4;
 const {a,stride,d,active}=skeleton(mask,w,h),dist=distance(mask,w,h,stride);
 const links=new Uint8Array(a.length),visited=new Uint8Array(a.length),nodeOf=new Int32Array(a.length).fill(-1);
 const neighbors=(p,i)=>Boolean(a[p+d[i]])&&(!(i%2)||(!a[p+d[(i+7)%8]]&&!a[p+d[(i+1)%8]]));
 const degree=p=>{let count=0;for(let i=0;i<8;i++)if(links[p]&(1<<i))count++;return count;};
 for(const p of active)for(let i=0;i<8;i++)if(neighbors(p,i))links[p]|=1<<i;
 const point=p=>[p%stride-.5,Math.floor(p/stride)-.5],nodes=[],edges=[],alive=[];
 const addNode=p=>{
  const id=nodes.length,stack=[p],members=[];nodeOf[p]=id;
  while(stack.length){
   const q=stack.pop();members.push(q);if(degree(q)<3)continue;
   for(let i=0;i<8;i++)if(links[q]&(1<<i)){const r=q+d[i];if(nodeOf[r]<0&&degree(r)>=3){nodeOf[r]=id;stack.push(r);}}
  }
  let x=0,y=0,r=0;for(const q of members){const [px,py]=point(q);x+=px;y+=py;r=Math.max(r,dist[q]);}
  nodes.push({at:[x/members.length,y/members.length],r,edges:[]});
  return id;
 };
 // Compact skeleton components (an i dot, a period) become LED points.
 const dots=[],seen=new Uint8Array(a.length);
 for(const p of active){
  if(seen[p])continue;
  const stack=[p],members=[];seen[p]=1;
  while(stack.length){const q=stack.pop();members.push(q);for(let i=0;i<8;i++)if(links[q]&(1<<i)){const r=q+d[i];if(!seen[r]){seen[r]=1;stack.push(r);}}}
  let best=members[0];for(const q of members)if(dist[q]>dist[best])best=q;
  if(members.length<=Math.max(1,2*dist[best])){
   if(dist[best]>=2)dots.push(point(best));
   for(const q of members){links[q]=0;visited[q]=255;}
  }
 }
 // Thinning can erase a small round blob completely; keep it as a point.
 const blob=new Uint8Array(a.length);
 for(let start=0;start<a.length;start++){
  if(!dist[start]||blob[start])continue;
  const stack=[start];let best=start,skeletal=false;blob[start]=1;
  while(stack.length){const q=stack.pop();if(a[q])skeletal=true;if(dist[q]>dist[best])best=q;for(const n of d){const r=q+n;if(dist[r]&&!blob[r]){blob[r]=1;stack.push(r);}}}
  if(!skeletal&&dist[best]>=2)dots.push(point(best));
 }
 for(const p of active){const k=degree(p);if(k&&k!==2&&nodeOf[p]<0)addNode(p);}
 const addEdge=(from,to,pixels,loop)=>{
  const k=edges.length;
  edges.push({a:from,b:to,loop,pts:pixels.map(point),d:pixels.map(q=>dist[q]),r:pixels.reduce((s,q)=>s+dist[q],0)/pixels.length,n:pixels.length});
  alive.push(true);if(!loop){nodes[from].edges.push(k);nodes[to].edges.push(k);}
 };
 function walk(start,dir){
  const pixels=[start];let p=start,i=dir;
  while(true){
   visited[p]|=1<<i;const q=p+d[i];visited[q]|=1<<((i+4)%8);pixels.push(q);
   if(q===start||nodeOf[q]>=0)break;
   const available=links[q]&~visited[q];if(!available)break;
   i=0;while(!(available&(1<<i)))i++;p=q;
  }
  return pixels;
 }
 for(const p of active)if(nodeOf[p]>=0)for(let i=0;i<8;i++)if((links[p]&~visited[p])&(1<<i)){
  const pixels=walk(p,i),from=nodeOf[p],last=pixels[pixels.length-1];
  const to=nodeOf[last]>=0?nodeOf[last]:addNode(last);
  if(from===to&&pixels.every(q=>nodeOf[q]===from))continue;
  addEdge(from,to,pixels,false);
 }
 for(const p of active)for(let i=0;i<8;i++)if((links[p]&~visited[p])&(1<<i))addEdge(-1,-1,walk(p,i),true);
 const live=id=>nodes[id].edges.filter(k=>alive[k]);
 const other=(k,id)=>edges[k].a===id?edges[k].b:edges[k].a;
 // A spur's reach is measured from the original tip, so pruning serifs at
 // the foot of a stem never turns the stem itself into a prunable spur.
 const reach=new Float64Array(nodes.length);
 for(const e of edges)e.len=length([e.pts]);
 for(let changed=spurFactor>0;changed;){
  changed=false;
  nodes.forEach((n,id)=>{
   const own=live(id);if(own.length<3)return;
   const limit=Math.max(2,n.r*spurFactor),total=k=>edges[k].len+reach[other(k,id)];
   const spurs=own.filter(k=>{const o=other(k,id);return o!==id&&live(o).length===1&&total(k)<limit;});
   if(!spurs.length)return;
   if(spurs.length===own.length)spurs.sort((x,y)=>total(y)-total(x)).splice(0,2);
   if(!spurs.length)return;
   for(const k of spurs){alive[k]=false;reach[id]=Math.max(reach[id],total(k));}
   changed=true;
  });
 }
 // Two junctions joined by a short link (K arms meeting the stem) become one.
 for(let k=0;k<edges.length;k++){
  const e=edges[k];if(!alive[k]||e.loop||e.a===e.b)continue;
  const A=nodes[e.a],B=nodes[e.b];
  if(live(e.a).length<3||live(e.b).length<3||e.len>=2*Math.max(A.r,B.r))continue;
  alive[k]=false;
  A.at=[(A.at[0]+B.at[0])/2,(A.at[1]+B.at[1])/2];A.r=Math.max(A.r,B.r);
  for(const j of B.edges){if(!alive[j])continue;const f=edges[j];if(f.a===e.b)f.a=e.a;if(f.b===e.b)f.b=e.a;A.edges.push(j);}
  B.edges=[];
 }
 nodes.forEach((n,id)=>{
  const own=live(id);if(own.length!==2)return;
  const [k1,k2]=own;n.edges=[];
  if(k1===k2){edges[k1].loop=true;return;}
  const e1=edges[k1],e2=edges[k2],o1=other(k1,id),o2=other(k2,id);
  const f1=e1.b===id,f2=e2.a===id,p1=f1?e1.pts:e1.pts.slice().reverse(),p2=f2?e2.pts:e2.pts.slice().reverse();
  const d1=f1?e1.d:e1.d.slice().reverse(),d2=f2?e2.d:e2.d.slice().reverse();
  alive[k1]=alive[k2]=false;
  const k=edges.length,count=e1.n+e2.n;
  edges.push({a:o1,b:o2,loop:false,len:e1.len+e2.len,pts:p1.concat(p2.slice(1)),d:d1.concat(d2.slice(1)),r:(e1.r*e1.n+e2.r*e2.n)/count,n:count});alive.push(true);
  nodes[o1].edges=nodes[o1].edges.map(x=>x===k1?k:x);
  nodes[o2].edges=nodes[o2].edges.map(x=>x===k2?k:x);
 });
 // A stroke running through a junction (stem of B, K) stays straight: move
 // the junction onto the line between the two most opposite branches.
 nodes.forEach((n,id)=>{
  const own=live(id);if(own.length<3||new Set(own).size!==own.length)return;
  // Each branch's own direction, measured away from the distorted junction area.
  const rays=own.map(k=>{
   // Direction of the outer third of the branch (short stems bend toward the junction).
   const e=edges[k],pts=e.a===id?e.pts:e.pts.slice().reverse(),q=pts[pts.length-1];
   let i=pts.length-1,run=0;while(i>0&&run<e.len/3){run+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);i--;}
   const p=pts[i],l=Math.hypot(q[0]-p[0],q[1]-p[1]);
   return l?{p:q,u:[(q[0]-p[0])/l,(q[1]-p[1])/l]}:null;
  });
  let best=null,cos=-.9;
  for(let i=0;i<rays.length;i++)for(let j=i+1;j<rays.length;j++){
   const a=rays[i],b=rays[j];if(!a||!b)continue;
   const c=a.u[0]*b.u[0]+a.u[1]*b.u[1],offset=Math.abs((b.p[0]-a.p[0])*a.u[1]-(b.p[1]-a.p[1])*a.u[0]);
   if(c<cos&&offset<n.r){cos=c;best=[a.p,b.p];n.through=[own[i],own[j]];}
  }
  if(!best)return;
  // A crossing (t, +) has a second straight pair through the same junction.
  for(let i=0;i<rays.length;i++)for(let j=i+1;j<rays.length;j++){
   const a=rays[i],b=rays[j];if(!a||!b||n.through.includes(own[i])||n.through.includes(own[j]))continue;
   const c=a.u[0]*b.u[0]+a.u[1]*b.u[1],offset=Math.abs((b.p[0]-a.p[0])*a.u[1]-(b.p[1]-a.p[1])*a.u[0]);
   if(c<-.9&&offset<n.r)n.cross=[own[i],own[j]];
  }
  const [p,q]=best,dx=q[0]-p[0],dy=q[1]-p[1],l=dx*dx+dy*dy;if(!l)return;
  const t=((n.at[0]-p[0])*dx+(n.at[1]-p[1])*dy)/l;
  n.old=n.at;n.at=[p[0]+t*dx,p[1]+t*dy];n.dir=[dx/Math.sqrt(l),dy/Math.sqrt(l)];
 });
 const pieces=new Map();
 edges.forEach((e,k)=>{
  if(!alive[k])return;
  let pts=e.pts.slice();
  if(e.a>=0){pts[0]=nodes[e.a].at;pts[pts.length-1]=nodes[e.b].at;}
  // Free ends running into a sharp corner (e.g. K arms) stop where the
  // stroke narrows to about half of its usual width.
  if(trimFactor>0&&e.a>=0&&e.a!==e.b){
   const median=e.d.slice().sort((x,y)=>x-y)[e.d.length>>1],ref=median*trimFactor,max=Math.min(Math.floor(pts.length/4),Math.ceil(2*median));
   let lo=0,hi=pts.length-1;
   if(live(e.a).length===1)while(lo<max&&e.d[lo]<ref)lo++;
   if(live(e.b).length===1)while(pts.length-1-hi<max&&e.d[hi]<ref)hi--;
   pts=pts.slice(lo,hi+1);
  }
  // Near a junction the skeleton bends toward the other branches; leave the
  // junction directly toward the stroke instead.
  const close=(p,n)=>{const r=1.5*n.r;return Math.hypot(p[0]-n.at[0],p[1]-n.at[1])<r||!!n.old&&Math.hypot(p[0]-n.old[0],p[1]-n.old[1])<r;};
  const most=Math.floor(pts.length/4);
  if(e.a!==e.b&&e.a>=0&&live(e.a).length>=3){const n=nodes[e.a];let i=1;while(i<most&&close(pts[i],n))i++;pts=[n.at].concat(pts.slice(i));}
  if(e.a!==e.b&&e.b>=0&&live(e.b).length>=3){const n=nodes[e.b];let i=pts.length-2;while(pts.length-1-i<most&&close(pts[i],n))i--;pts=pts.slice(0,i+1).concat([n.at]);}
  pieces.set(k,{pts,r:e.r,n:e.n,loop:e.loop});
 });
 // Neon tubes: the stroke running through a junction stays one tube; the other
 // branches stop `gap` pixels before it (or every branch, if none runs through).
 const partner=new Map(),key=(k,side)=>k+':'+side;
 const cut=(pts,len)=>{
  let i=1,run=0;
  while(i<pts.length){const l=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);if(run+l>len){const t=(len-run)/l;return [[pts[i-1][0]+t*(pts[i][0]-pts[i-1][0]),pts[i-1][1]+t*(pts[i][1]-pts[i-1][1])]].concat(pts.slice(i));}run+=l;i++;}
  return null;
 };
 nodes.forEach((n,id)=>{
  const own=live(id);if(own.length<3)return;
  const loop=own.find((k,i)=>own.indexOf(k)!==i),through=loop!==undefined?[loop,loop]:n.through||[];
  for(const pair of [through,n.cross||[]]){
   if(pair.length!==2)continue;
   const [k1,k2]=pair,s1=k1===k2?'a':edges[k1].a===id?'a':'b',s2=k1===k2?'b':edges[k2].a===id?'a':'b';
   partner.set(key(k1,s1),{k:k2,side:s2});partner.set(key(k2,s2),{k:k1,side:s1});
  }
  const keep=through.concat(n.cross||[]);
  // A nearly straight side branch (B bar, K arm and leg) meets the through
  // stroke along its own direction, as one straight tube.
  if(n.dir)for(const k of new Set(own)){
   if(keep.includes(k)||!pieces.has(k)||edges[k].a===edges[k].b)continue;
   const piece=pieces.get(k),forward=edges[k].a===id,o=forward?piece.pts:piece.pts.slice().reverse();
   if(o.length<3)continue;
   // Direction and straightness from the outer two thirds of the branch.
   const total=length([o]);let i0=1,run=Math.hypot(o[1][0]-o[0][0],o[1][1]-o[0][1]);
   while(i0<o.length-2&&run<total/3){run+=Math.hypot(o[i0+1][0]-o[i0][0],o[i0+1][1]-o[i0][1]);i0++;}
   const q=o[o.length-1],p0=o[i0],cl=Math.hypot(q[0]-p0[0],q[1]-p0[1]);if(!cl)continue;
   const u=[(q[0]-p0[0])/cl,(q[1]-p0[1])/cl];
   if(o.slice(i0).some(p=>Math.abs((p[0]-q[0])*u[1]-(p[1]-q[1])*u[0])>n.r))continue;
   const den=u[0]*n.dir[1]-u[1]*n.dir[0];if(Math.abs(den)<.2)continue;
   const t=((n.at[0]-q[0])*n.dir[1]-(n.at[1]-q[1])*n.dir[0])/den,x=[q[0]+t*u[0],q[1]+t*u[1]];
   if(t>0||Math.hypot(x[0]-n.at[0],x[1]-n.at[1])>3*n.r||Math.hypot(x[0]-p0[0],x[1]-p0[1])>run+2*n.r)continue;
   const line=[x,q];piece.pts=forward?line:line.reverse();
   (n.side||(n.side=[])).push({k,forward,x,q,ext:Math.hypot(x[0]-p0[0],x[1]-p0[1])});
  }
  // Two side branches whose lines cross (K): the one that needed the shorter
  // extension reaches the stroke, the other ends on it.
  const side=n.side||[];
  for(let i=0;i<side.length;i++)for(let j=i+1;j<side.length;j++){
   const A=side[i],B=side[j],r=[A.q[0]-A.x[0],A.q[1]-A.x[1]],t=[B.q[0]-B.x[0],B.q[1]-B.x[1]],den=r[0]*t[1]-r[1]*t[0];
   if(!den)continue;
   const w=[B.x[0]-A.x[0],B.x[1]-A.x[1]],ta=(w[0]*t[1]-w[1]*t[0])/den,tb=(w[0]*r[1]-w[1]*r[0])/den;
   if(ta<=0||ta>=1||tb<=0||tb>=1)continue;
   const c=[A.x[0]+ta*r[0],A.x[1]+ta*r[1]],loser=A.ext<=B.ext?B:A;
   loser.x=c;const line=[c,loser.q];pieces.get(loser.k).pts=loser.forward?line:line.reverse();
  }
  if(!(gap>0))return;
  for(const k of new Set(own)){
   if(keep.includes(k)||!pieces.has(k))continue;
   const piece=pieces.get(k),e=edges[k];
   if(e.a===id){const rest=cut(piece.pts,gap);if(rest&&rest.length>1)piece.pts=rest;else pieces.delete(k);}
   if(e.b===id&&pieces.has(k)){const rest=cut(piece.pts.slice().reverse(),gap);if(rest&&rest.length>1)piece.pts=rest.reverse();else pieces.delete(k);}
  }
 });
 const paths=[],used=new Set();
 const chain=(k,side)=>{
  let pts=[],weight=0,count=0,cur=k,entry=side,closed=false;
  while(true){
   const piece=pieces.get(cur);used.add(cur);
   const own=entry==='a'?piece.pts:piece.pts.slice().reverse();
   pts=pts.length?pts.concat(own.slice(1)):own.slice();weight+=piece.r*piece.n;count+=piece.n;
   const next=partner.get(key(cur,entry==='a'?'b':'a'));
   if(!next||!pieces.has(next.k))break;
   if(next.k===k&&next.side===side){closed=true;break;}
   if(used.has(next.k))break;
   cur=next.k;entry=next.side;
  }
  if(closed)pts[pts.length-1]=pts[0];
  const r=weight/count;
  paths.push(simplify(straighten(smooth(pts,Math.max(1,Math.min(12,Math.round(r))),closed),straightFactor*r,4*r),.5));
 };
 for(const [k,piece] of pieces){
  if(used.has(k))continue;
  if(piece.loop){used.add(k);const r=piece.r;paths.push(simplify(straighten(smooth(piece.pts,Math.max(1,Math.min(12,Math.round(r))),true),straightFactor*r,4*r),.5));continue;}
  for(const side of ['a','b'])if(!used.has(k)&&!partner.has(key(k,side)))chain(k,side);
 }
 for(const k of pieces.keys())if(!used.has(k))chain(k,'a');
 return {paths,dots,points:dots.length,length:length(paths)};
}
const api={contour,center,erode,simplify,round};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CNCNeon=api;
})(typeof globalThis!=='undefined'?globalThis:this);
