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
function contour(mask,w,h){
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
  paths.push(simplify(path));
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
// Treat the skeleton as an undirected graph. Junctions split it into
// independent paths, and each edge is counted once (including closed loops).
function center(mask,w,h){
 const {a,stride,d,active}=skeleton(mask,w,h),links=new Uint8Array(a.length),visited=new Uint8Array(a.length);
 const neighbors=(p,i)=>Boolean(a[p+d[i]])&&(!(i%2)||(!a[p+d[(i+7)%8]]&&!a[p+d[(i+1)%8]]));
 const degree=p=>{let count=0;for(let i=0;i<8;i++)if(links[p]&(1<<i))count++;return count;};
 for(const p of active)for(let i=0;i<8;i++)if(neighbors(p,i))links[p]|=1<<i;
 const point=p=>[p%stride-.5,Math.floor(p/stride)-.5],paths=[];
 let points=0;
 function walk(start,dir){
  const path=[point(start)];let p=start,i=dir;
  while(true){
   visited[p]|=1<<i;const q=p+d[i];visited[q]|=1<<((i+4)%8);path.push(point(q));
   if(q===start||degree(q)!==2)break;
   const available=links[q]&~visited[q];if(!available)break;
   i=0;while(!(available&(1<<i)))i++;p=q;
  }
  paths.push(simplify(path,.6));
 }
 for(const p of active){
  const count=degree(p);if(!count){points++;continue;}
  if(count!==2)for(let i=0;i<8;i++)if((links[p]&~visited[p])&(1<<i))walk(p,i);
 }
 for(const p of active)for(let i=0;i<8;i++)if((links[p]&~visited[p])&(1<<i))walk(p,i);
 return {paths,points,length:length(paths)};
}
const api={contour,center};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CNCNeon=api;
})(typeof globalThis!=='undefined'?globalThis:this);
