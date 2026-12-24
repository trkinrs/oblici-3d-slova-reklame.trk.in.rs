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
const neonWidths=[4,6,8,10,12,15,20];
const neonWidth=value=>neonWidths.includes(Number(value))?Number(value):6;
function renderLighting(led,neon,mode,widthMM,rearEstimate,fmt){
 const panel=$('led-preview-panel'),view=$('led-preview'),g=view.getContext('2d'),desc=$('led-preview-summary');
 panel.hidden=!led&&!neon;
 $('led-preview-neon-legend').hidden=!neon;
 $('led-preview-cob-legend').hidden=!led;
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
  f.neonPaths=f.neonPaths||{};
  const base=f.neonPaths[mode]||(f.neonPaths[mode]=CNCNeon[mode](f.mask,f.w,f.h));
  const key=mode+':'+widthMM;
  const geometry=f.neonPaths[key]||(f.neonPaths[key]=CNCNeon.sized(f.mask,f.w,f.h,mode,widthMM/f.scale,base));
  const per=geometry.length*f.scale/1000,total=per*copies;
  g.beginPath();
  for(const path of geometry.paths){
   if(path.length<2)continue;
   g.moveTo(ox+path[0][0]*fit,oy+path[0][1]*fit);
   for(const [x,y] of path.slice(1))g.lineTo(ox+x*fit,oy+y*fit);
  }
  const strokeWidth=widthMM/f.scale*fit;
  g.strokeStyle='#ffb950';g.lineWidth=strokeWidth;g.globalAlpha=.35;g.shadowColor='#ffd271';g.shadowBlur=8;g.stroke();
  g.globalAlpha=1;g.shadowBlur=0;g.strokeStyle='#fff0b1';g.lineWidth=strokeWidth;g.stroke();
  if(total>0){
   const metres=n=>n>0&&n<.01?'< 0,01':fmt.format(n);
   label=metres(total)+' m LED NEON'+(copies>1?' ('+metres(per)+' m × '+copies+')':'');
  }else label='Nema dovoljno duge putanje za LED NEON u ovom režimu.';
  summaries.push(label+' · širina '+widthMM+' mm');
  if(geometry.warning)summaries.push('⚠ '+geometry.warning);
  if(mode==='center'&&geometry.points) summaries.push('Tačkasti delovi nisu uračunati.');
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
 <label class="check"><input id="cost-alubond" type="checkbox"> Alubond podloga (${money(prices.alubond_m2)}/m²)</label>
 <label class="check"><input id="cost-finish" type="checkbox"> Šmirglanje i farbanje (+${money(prices.zavrsna_obrada)})</label>
 </div>
 <small id="cost-panel-note" hidden>Za svaku kopiju računamo pravougaonu podlogu prema prednjem obliku sa marginom sa svake strane. Dimenzije zaokružujemo naviše na ceo milimetar.</small>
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
 <label class="check"><input id="cost-power" type="checkbox" checked> Uključi napajanje (24 V)</label>
 </div>
 <label class="check"><input id="cost-neon" type="checkbox"> Postavi LED NEON</label>
 <div id="cost-neon-options" hidden>
  <div class="cost-options" role="radiogroup" aria-label="Putanja LED NEON">
   <label class="check"><input id="cost-neon-contour" name="cost-neon-mode" type="radio" value="contour" checked> Po konturi</label>
   <label class="check"><input id="cost-neon-center" name="cost-neon-mode" type="radio" value="center"> Po sredini slova</label>
  </div>
  <label class="neon-width-label">Širina LED NEON trake (mm)
   <select id="cost-neon-width">${neonWidths.map(w=>`<option value="${w}" ${w===6?'selected':''}>${w} mm</option>`).join('')}</select>
  </label>
  <figure class="neon-example">
   <img id="cost-neon-example" src="/assets/images/cnc/ski-renta-neon-contour.webp" alt="Ski Renta – LED NEON po konturi slova" width="1400" height="467" loading="lazy">
   <figcaption id="cost-neon-example-caption">Primer montaže po konturi · ilustracija</figcaption>
  </figure>
  <output id="cost-neon-length" aria-live="polite"></output>
  <small id="cost-neon-note">Prednja strana oblika. Metraža je procena bez rezerve i kablova; cena trake i montaže nije uračunata.</small>
 </div>
 <div id="cost-detail" style="margin-top:14px"></div>
 <output id="cost-total" aria-live="polite" style="display:block;background:#183d38;color:white;padding:14px;border-radius:12px;margin:12px 0;font-size:22px;font-weight:700"></output>
 <small id="cost-note" hidden>Cene traka su prema ponudama prodavaca. Nabavka je uključena u cenu lemljenja i lepljenja. Kablovi se računaju posebno prema dužini LED trake. Dužina prati sve konture i kopije bez okvira i prelaza žice. Na snagu trake dodajemo ${prices.rezerva_procenat}% rezerve.</small></div>`;
 $('led-preview-panel').before(panel);
 const field=id=>$('cost-'+id);
 const colors=['bela','zuta','rgb'];
 const types=[['standard',false],['water',true]];
 const colorField=color=>field('color-'+color),typeField=type=>field('type-'+type);
 const currentColor=()=>colors.find(color=>colorField(color).checked);
 const currentWater=()=>typeField('water').checked;
 const selected=()=>strips.find(item=>item.boja===currentColor()&&(item.vodootporna===true)===currentWater());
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
  const {led,neon,neonMode,neonWidth:widthMM,finish,alubond,powerSupply}=read();
   field('neon-options').hidden=!neon;
   if(neon){
    const img=field('neon-example'),path='/assets/images/cnc/ski-renta-neon-'+neonMode+'.webp';
    if(img.getAttribute('src')!==path)img.src=path;
    const label=neonMode==='center'?'po sredini slova':'po konturi';
    img.alt='Ski Renta – LED NEON '+label;
    field('neon-example-caption').textContent='Primer montaže '+label+' · ilustracija';
   }
   const lighting=renderLighting(led,neon,neonMode,widthMM,estimate,fmt);
   field('neon-length').textContent=lighting;
   const totalLabel=neon?'Ukupno bez LED NEON ':'Ukupno ';
  const strip=selected();
  const water=strip?.vodootporna===true,color=strip?.boja;
  const info=field('strip-info');
  info.textContent=strip?strip.radnja+' · '+strip.naziv:'Nema dostupnih traka od 24 V.';
  if(strip?.url){
   const link=document.createElement('a');link.href=strip.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=strip.url_label||'Proizvod i dostupnost';
   info.append(' · ',link);
  }
  if(strip)info.append(' · '+money(strip.din_m)+'/m');
  field('panel-note').hidden=!alubond;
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
  }
  if($('bed').value==='1250x600')row('Sečenje stirodura',prices.stirodur);
  else row('Sečenje stiropora',prices.secenje);
  if(finish)row('Šmirglanje i farbanje',prices.zavrsna_obrada);
  if(alubond){
   if(!result){
    total.textContent='Fiksno '+money(sum)+' · Generiši putanju za ukupnu cenu.';
    return;
   }
   const {width,height}=result.backing;
   const pieces=result.copies||1;
   const area=width*height*pieces/1e6;
   const size=(pieces>1?pieces+' × ':'')+width+' × '+height+' mm';
   row('Alubond · '+size,Math.round(area*prices.alubond_m2*100)/100);
  }
  if(!led){total.textContent=totalLabel+money(sum);return;}
  if(!strip){total.textContent='Izaberi dostupnu LED traku od 24 V.';return;}
  row('Izrada suženog oblika od stiropora',prices.distancer);
  row('Nabavka, lemljenje i lepljenje dioda',prices.lepljenje[water?'vodootporna':'standardna']);
  if(!estimate){total.textContent='Fiksno '+money(sum)+' · Generiši putanju za ukupnu cenu.';return;}
  const rate=strip.din_m;
  const cableRate=prices.kablovi_po_metru;
  const watts=strip.w_m;
  const power=estimate*watts;
  const required=Math.ceil(power*(100+prices.rezerva_procenat)/100-1e-9);
  const supplies=prices.napajanja;
  const largest=supplies[supplies.length-1];
  const count=Math.ceil(required/largest.w);
  const last=supplies.find(item=>item.w>=required-(count-1)*largest.w);
  row('LED traka · '+strip.radnja+' · '+fmt.format(estimate)+' m × '+money(rate)+'/m · '+watts+' W/m',Math.round(estimate*rate*100)/100);
  row('Kablovi · '+fmt.format(estimate)+' m × '+money(cableRate)+'/m',Math.round(estimate*cableRate*100)/100);
  const units=count>1?(count-1)+' × '+largest.w+' W + ':'';
  if(powerSupply)row((water?'Vodootporno napajanje (procena)':'Napajanje')+' 24 V · '+units+last.w+' W',
   ((count-1)*largest.din+last.din)*(water?prices.vodootporno_napajanje_faktor:1));
  if(color==='rgb')row('RGB kontroler 24 V',prices.rgb_kontroler);
  detail.append('Snaga trake '+fmt.format(power)+' W · sa rezervom '+required+' W'+(count>1?' · procena za odvojene segmente':''));
  total.textContent=totalLabel+money(sum);
 }
 panel.addEventListener('input',()=>{refresh();updateUrl();});
 function read(){
  return {alubond:field('alubond').checked,finish:field('finish').checked,strip:selected()?.id||'',led:field('led').checked,neon:field('neon').checked,neonMode:field('neon-center').checked?'center':'contour',neonWidth:neonWidth(field('neon-width').value),powerSupply:field('power').checked};
 }
 function restore(data){
  for(const key of ['alubond','led','neon','finish'])field(key).checked=data?.[key]===true;
  field('power').checked=data?.powerSupply!==false;
  field('neon-center').checked=data?.neonMode==='center';
  field('neon-contour').checked=!field('neon-center').checked;
  field('neon-width').value=String(neonWidth(data?.neonWidth));
  const strip=strips.find(item=>item.id===data?.strip)||strips.find(item=>item.boja===data?.color&&(item.vodootporna===true)===(data?.water===true))||strips[0];
  setStrip(strip);
  refresh();
 }
 refresh();
 return {refresh,read,restore};
}
const costs=setupCosts();
 let fixedInitialized=false;
 function syncFixedScale(normalize=true){const enabled=$('fixed-scale').checked,b=CNCEditor.extent(),active=enabled&&$('editor-use').checked&&!!b;
  $('fixed-scale-note').hidden=!enabled;
  $('width').readOnly=active;
  if(!enabled||!b)fixedInitialized=false;
  if(active){if(!fixedInitialized&&normalize){try{const {editorWidth}=makeMask(true,true);CNCEditor.normalizeScale(Number($('width').value),editorWidth);fixedInitialized=true;}catch(error){$('fixed-scale').checked=false;$('width').readOnly=false;$('fixed-scale-note').hidden=true;CNCEditor.redraw();status(error.message,true);return false;}}if(fixedInitialized)$('width').value=Number((CNCEditor.extent().w*CNCEditor.fixedMmPerUnit).toFixed(3));}
  CNCEditor.redraw();return true;
 }
 $('fixed-scale').addEventListener('change',()=>{fixedInitialized=false;if(!syncFixedScale()){invalidate();updateUrl();return;}invalidate();scheduleGenerate();});
 $('bed').addEventListener('input',()=>CNCEditor.redraw());
 document.addEventListener('cnc-editor-drag-preview',()=>{if(fixedInitialized&&$('fixed-scale').checked&&$('editor-use').checked){const b=CNCEditor.extent();if(b)$('width').value=Number((b.w*CNCEditor.fixedMmPerUnit).toFixed(3));}});

function invalidate(){clearTimeout(autoTimer);if(!gcodeFile)clearGcode();result=null;costs.refresh();raster=null;$('confirm').checked=false;$('confirm').disabled=true;$('download').disabled=true;$('progress').disabled=true;$('stats').replaceChildren();$('code').textContent='Generiši novu putanju.';$('code-line-count').textContent='(0 linija)';draw();}
function draw(){
 ctx.clearRect(0,0,canvas.width,canvas.height);
 if(!result){ctx.fillStyle='#82978c';ctx.font='22px sans-serif';ctx.textAlign='center';ctx.fillText(source?'Slika je učitana. Generiši putanju.':'Tvoja sledeća ideja počinje ovde.',550,380);return;}
 const [bedX,bedY]=$('bed').value.split('x').map(Number),showBoard=$('fixed-scale').checked&&!result.copies,viewX=showBoard?bedX:result.totalX,viewY=showBoard?bedY:result.totalY;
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
 const explicit=$('image-treatment').value==='outline';
 if(!explicit&&enclosed<=ink*4)return source;
 if(enclosed===0)throw new Error('Obris nije zatvoren. Zatvori prekid linije ili izaberi obradu „Silueta”.');
 for(let i=0;i<mask.length;i++){const k=i*4,v=outside[i]?255:0;data[k]=data[k+1]=data[k+2]=v;data[k+3]=255;}g.putImageData(pixels,0,0);
 outlineNote='Prepoznat zatvoren obris: unutrašnjost je popunjena. Za očuvanje rupa izaberi Silueta. ';return c;
}
function removeSpecks(mask,w,h,limit){
 if(!limit)return 0;
 const seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length);let removed=0;
 for(let start=0;start<mask.length;start++){if(!mask[start]||seen[start])continue;let head=0,tail=1;queue[0]=start;seen[start]=1;
  while(head<tail){const i=queue[head++],x=i%w;for(const j of [x>0?i-1:-1,x<w-1?i+1:-1,i>=w?i-w:-1,i<w*(h-1)?i+w:-1])if(j>=0&&mask[j]&&!seen[j]){seen[j]=1;queue[tail++]=j;}}
  if(tail<=limit){for(let i=0;i<tail;i++)mask[queue[i]]=0;removed++;}
 }return removed;
}
function makeMask(useEditor=true,measureOnly=false){
 const editing=useEditor&&$('editor-use').checked;if(editing)outlineNote='';const prepared=editing?CNCEditor.render():prepareOutline(),normalized=editing||prepared!==source;
 const resolution=Number($('resolution').value),factor=Math.min(1,resolution/Math.max(prepared.width,prepared.height)),w=Math.max(1,Math.round(prepared.width*factor)),h=Math.max(1,Math.round(prepared.height*factor));
 const c=document.createElement('canvas');c.width=w;c.height=h;const cx=c.getContext('2d',{willReadFrequently:true});cx.fillStyle='white';cx.fillRect(0,0,w,h);cx.drawImage(prepared,0,0,w,h);
 const data=cx.getImageData(0,0,w,h).data,mask=new Uint8Array(w*h),threshold=normalized?128:Number($('threshold').value),invert=normalized?false:$('invert').checked;
 let minX=w,minY=h,maxX=-1,maxY=-1;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,k=i*4;const dark=(.2126*data[k]+.7152*data[k+1]+.0722*data[k+2])<threshold;if(dark!==invert){mask[i]=1;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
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
 if(maxX<0)throw new Error('Nenađeni oblici: promeni prag ili obrni boje.');
 const originalWidth=maxX-minX+1,originalHeight=maxY-minY+1;
  if(measureOnly)return {editorWidth:originalWidth*prepared.width*(prepared.editorUnitsPerPixel||0.5)/w};
  const fixedWidth=editing&&$('fixed-scale').checked&&fixedInitialized?originalWidth*CNCEditor.fixedMmPerUnit*prepared.width*(prepared.editorUnitsPerPixel||0.5)/w:null;
  if(fixedWidth!==null)$('width').value=Number(fixedWidth.toFixed(3));
 const frontLeft=minX,frontTop=minY;
 const front={w:originalWidth,h:originalHeight,mask:null,dx:0,dy:0};
 if(useEditor&&$('cost-led').checked){
  front.mask=new Uint8Array(originalWidth*originalHeight);
  for(let y=0;y<originalHeight;y++)front.mask.set(mask.subarray((y+minY)*w+minX,(y+minY)*w+minX+originalWidth),y*originalWidth);
  [minX,minY,maxX,maxY]=insetMask(mask,w,minX,minY,originalWidth,maxY-minY+1,(fixedWidth??Number($('width').value))/originalWidth);
 }
 const W=maxX-minX+1,H=maxY-minY+1,cropped=new Uint8Array(W*H);raster=document.createElement('canvas');raster.width=W;raster.height=H;const rc=raster.getContext('2d'),pixels=rc.createImageData(W,H);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){const i=y*W+x;cropped[i]=mask[(y+minY)*w+x+minX];if(cropped[i]){pixels.data[i*4]=24;pixels.data[i*4+1]=61;pixels.data[i*4+2]=56;pixels.data[i*4+3]=255;}}
 if(editing&&$('editor-connection').value==='manual'){let components=0;const seen=new Uint8Array(cropped.length),queue=new Int32Array(cropped.length);for(let start=0;start<cropped.length;start++){if(!cropped[start]||seen[start])continue;if(++components>1)throw new Error('Elementi u editoru nisu spojeni u jedan komad. Pomeri ih tako da se oblik i postolje preklapaju.');let head=0,tail=1;queue[0]=start;seen[start]=1;while(head<tail){const i=queue[head++],x=i%W;for(const j of [x>0?i-1:-1,x<W-1?i+1:-1,i>=W?i-W:-1,i<W*(H-1)?i+W:-1])if(j>=0&&cropped[j]&&!seen[j]){seen[j]=1;queue[tail++]=j;}}}}
 rc.putImageData(pixels,0,0);
 front.mask=front.mask||cropped;front.dx=minX-frontLeft;front.dy=minY-frontTop;
 return {mask:cropped,w:W,h:H,originalWidth,originalHeight,fixedWidth,front};
}
$('generate').addEventListener('click',()=>{
 clearTimeout(autoTimer);
 invalidate();if($('fixed-scale').checked&&$('editor-use').checked&&CNCEditor.outsideBoard()){status('Elementi su van granica table. Pomeri ih u tablu ili promeni radni hod; razmera ostaje fiksna.');return;}if($('source-mode').value==='text'&&!$('editor-use').checked){try{source=renderText();}catch(error){status(error.message,true);return;}}if(!source&&!$('editor-use').checked){status('Prvo učitaj sliku ili izaberi primer.',true);return;}
 try{
  const options={};for(const id of ['width','margin','feed','heat']){if(!$(id).checkValidity())throw new Error('Proveri opseg polja: '+$(id).parentElement.firstChild.textContent);options[id]=Number($(id).value);}
  [options.bedX,options.bedY]=$('bed').value.split('x').map(Number);
  options.endPosition='top-right';options.positioning='relative';options.direction='down';options.segmentLength=Number($('segment-length').value);options.sheet=$('sheet').value==='board'?$('bed').value:'none';options.copies=Number($('copies').value);options.copyGap=Number($('copy-gap').value);options.packagingFrame=$('packaging-frame').checked;options.frameShape=$('frame-shape').value;options.route=$('route').value;options.smoothing=Number($('smoothing').value);const {mask,w,h,originalWidth,originalHeight,fixedWidth,front}=makeMask();
  if(fixedWidth!==null)options.width=fixedWidth;
  const backing={
   width:Math.ceil(options.width+2*options.margin),
   height:Math.ceil(options.width*originalHeight/originalWidth+2*options.margin)
  };
  front.scale=options.width/originalWidth;
  if($('cost-led').checked)options.width*=w/originalWidth;
  result=FoamCNC.plan(mask,w,h,options);result.backing=backing;result.front=front;costs.refresh();$('code').textContent=result.code;$('code-line-count').textContent='('+result.code.trimEnd().split(/\r?\n/).length.toLocaleString('sr-Latn')+' linija)';$('progress').disabled=false;$('progress').value=1000;$('confirm').disabled=false;loadGcode();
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
$('file').addEventListener('change',async()=>{
 const version=++loadVersion;source=null;syncShareLink();invalidate();const file=$('file').files[0];if(!file)return;
 $('filename').textContent=file.name;
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>15*1024*1024){status('Izaberi PNG, JPG ili WebP sliku do 15 MB.',true);return;}
 const url=URL.createObjectURL(file);status('Učitavanje slike…');
 try{const img=new Image();img.src=url;await img.decode();if(version!==loadVersion)return;if(img.naturalWidth*img.naturalHeight>40000000)throw new Error('Slika je prevelika. Smanji je na manje od 40 megapiksela.');source=img;syncShareLink();status('Slika je učitana. Podesi dimenzije i generiši putanju.');draw();scheduleGenerate();}catch(error){if(version===loadVersion)status('Slika nije učitana. '+error.message,true);}finally{URL.revokeObjectURL(url);}
});

for(const id of ['threshold','invert','cost-led','inset','width','margin','feed','heat','bed','smoothing','segment-length','route','packaging-frame','frame-shape','sheet','copies','copy-gap','specks','image-treatment','text-input','text-font','text-spacing','editor-connection'])$(id).addEventListener('input',()=>{invalidate();textPreview();$('sheet-settings').hidden=$('sheet').value==='none';$('threshold-value').value=$('threshold').value;status($('auto-generate').checked?'Podešavanja su promenjena. Pripremam novu putanju…':'Podešavanja su promenjena. Ponovo generiši putanju.');scheduleGenerate();});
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
 costs.refresh();
}
$('bed').addEventListener('input',syncMaterial);
function upgradeBoard(settings,xps){
 if(!settings.bed)settings.bed=xps||['1200x600','1250x600'].includes(settings.sheet)?'1250x600':'1000x500';
 if(['1000x500','1200x600','1250x600'].includes(settings.sheet))settings.sheet='board';
}
const shareIds=['source-mode','text-input','text-font','text-spacing','threshold','invert','inset','width','margin','feed','heat','bed','fixed-scale','smoothing','segment-length','route','packaging-frame','frame-shape','sheet','copies','copy-gap','specks','image-treatment','editor-connection','editor-use','auto-generate'];
const isDefault=el=>el.type==='checkbox'?el.checked===el.defaultChecked:el.tagName==='SELECT'?[...el.options].every(o=>o.selected===o.defaultSelected):el.value===el.defaultValue;
let restoring=false;
function shareUrl(){const params=new URLSearchParams();for(const id of shareIds){const el=$(id);if(!isDefault(el))params.set(id,el.type==='checkbox'?(el.checked?'1':'0'):el.value);}
 for(const [key,value] of Object.entries(costs.read())){
  if(key==='powerSupply'){if(!value)params.set('cost-powerSupply','0');continue;}
  if(key==='neonMode'){if(value==='center')params.set('cost-neonMode',value);continue;}
  if(key==='neonWidth'){if(value!==6)params.set('cost-neonWidth',value);continue;}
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
document.addEventListener('cnc-editor-change',()=>{if(!restoring)syncFixedScale();updateUrl();});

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
 if(recipe.k==='p'){const parts=CNCEditor.splitImage(await buildRecipe(recipe.of),30);if(parts.length!==recipe.n||!parts[recipe.i])throw new Error('Delovi se ne poklapaju.');return parts[recipe.i].image;}
 const previous=source;
 try{
  if(recipe.k==='t'){await fontReady(String(recipe.f),String(recipe.t));source=renderText(recipe);}
  else if(recipe.k==='g'){const url=new URL(String(recipe.s),location.href);if(url.origin!==location.origin)throw new Error('Oblik nije sa ovog sajta.');const img=new Image();img.src=url.href;await img.decode();source=img;}
  else throw new Error('Nepoznat element.');
  makeMask(false);return raster;
 }finally{source=previous;}
}
async function restoreFromUrl(){const params=new URLSearchParams(location.search);if(![...params.keys()].some(k=>shareIds.includes(k)||k==='editor'||k==='show-image'||k.startsWith('cost-')))return;
 restoring=true;
 try{
  if(params.get('spacer')==='1')params.set('cost-led','1');
  costs.restore(Object.fromEntries(Object.keys(costs.read()).map(key=>[key,key==='strip'||key==='neonMode'||key==='neonWidth'?params.get('cost-'+key):key==='powerSupply'?params.get('cost-powerSupply')!=='0':params.get('cost-'+key)==='1'])));
  if(params.has('show-image'))$('show-image').checked=params.get('show-image')==='1';
  const board={bed:params.get('bed'),sheet:params.get('sheet')};
  upgradeBoard(board,params.get('cost-xps')==='1');
  params.set('bed',board.bed);
  if(board.sheet)params.set('sheet',board.sheet);
  if(params.get('silhouette')==='1')params.set('image-treatment','outer');
  else if(params.get('fill-interiors')==='1')params.set('image-treatment','fill');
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
  fixedInitialized=$('fixed-scale').checked&&!!CNCEditor.extent();syncFixedScale(false);
  invalidate();scheduleGenerate();
 }finally{restoring=false;syncShareLink();}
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
 </div><small id="project-info" role="status">Fajl .cnc.json čuva slike, raspored i podešavanja na tvom uređaju.</small>`;
 $('project-actions').append(panel);
 const hint=document.querySelector('.cnc-editor .editor-properties + p');
 if(hint)hint.textContent=hint.textContent.replace('Crtež se čuva samo dok je stranica otvorena.','Za nastavak rada koristi „Sačuvaj projekat“.');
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
   const project={format:'CNC Studio',version:1,settings,costs:costs.read(),items:CNCEditor.projectItems(),source:encodeSource(),filename:$('filename').textContent};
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
   if(shareUrl().skipped||(source&&$('source-mode').value!=='text')||link.length>8000){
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
   upgradeBoard(p.settings,p.costs?.xps);
   if(p.settings['fixed-scale']===undefined)p.settings['fixed-scale']=false;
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
   source=image;$('filename').textContent=p.filename;
   commit();fixedInitialized=$('fixed-scale').checked&&!!CNCEditor.extent();syncFixedScale(false);costs.restore(p.settings.spacer?{...p.costs,led:true}:p.costs);syncMaterial();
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
for(const id of ['editor-canvas','preview','gcode-preview'])setupZoom($(id));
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
for(const button of exampleButtons)button.addEventListener('click',()=>{
 galleryQueue=galleryQueue.then(async()=>{
  status('Učitavanje oblika…');
  const img=new Image();img.src=button.dataset.image;await img.decode();
  if(img.naturalWidth*img.naturalHeight>40000000)throw new Error('Slika je prevelika.');
  $('source-mode').value='gallery';$('source-mode').dispatchEvent(new Event('change'));
  $('filename').textContent=button.dataset.title;
  $('threshold').value='128';$('threshold-value').value='128';
  source=img;makeMask(false);CNCEditor.addImage(raster,button.dataset.title,{k:'g',s:new URL(img.src).pathname,n:button.dataset.title});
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

for(const id of ['editor-add','editor-image-add'])$(id).addEventListener('click',()=>{try{if($('source-mode').value==='text')source=renderText();if(!source)throw new Error('Prvo izaberi sliku, tekst ili galerijski oblik.');const mode=$('source-mode').value,recipe=mode==='text'?textRecipe():mode==='gallery'&&source.src?{k:'g',s:new URL(source.src).pathname,n:$('filename').textContent}:null;makeMask(false);CNCEditor.addImage(raster,mode==='text'?$('text-input').value:$('filename').textContent,recipe);$('editor-note').textContent='Oblik je dodat. Dodaj postolje i prevuci elemente da se preklapaju.';}catch(error){$('editor-note').textContent=error.message;}});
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


