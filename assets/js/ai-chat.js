import {retrieve} from './ai-prices.js?v=2';
const root=document.getElementById('oblik-chat');
if(root){
  const q=s=>root.querySelector(s);
  const launch=q('.oblik-chat-launch'), panel=q('.oblik-chat-panel'), log=q('.oblik-chat-log'), form=q('form'), input=q('input'), suggestions=q('.oblik-chat-suggestions'), reset=q('.oblik-chat-reset'), close=q('.oblik-chat-close'), send=q('button[type=submit]');
  const greeting=log.firstElementChild.cloneNode(true);
  let history=[], active=null, version=0;
  const sourcePaths=new Set(['/cnc-kalkulator-ponuda-cene/','/#faq']);
  function show(open){
    panel.hidden=!open; launch.setAttribute('aria-expanded',String(open));
    if(open){ input.focus(); log.scrollTop=log.scrollHeight; } else launch.focus();
  }
  function append(text, role='assistant', label='', sources=[]){
    const el=document.createElement('div'); el.className='oblik-chat-message '+role;
    if(label){const small=document.createElement('small'); small.textContent=label; el.append(small);}
    const body=document.createElement('div'); body.textContent=text; el.append(body);
    if(label.startsWith('AI ·') && sources.some(s=>typeof s.text==='string')){
      const detail=document.createElement('details'), summary=document.createElement('summary');summary.textContent='Podaci iz cenovnika';detail.append(summary);
      for(const source of sources){if(typeof source.text!=='string')continue;const p=document.createElement('p');p.textContent=source.title+' — '+source.text;detail.append(p);}
      el.append(detail);
    }
    const urls=[...new Set(sources.map(s=>s.href).filter(h=>sourcePaths.has(h)))];
    if(urls.length){
      const links=document.createElement('div'); links.className='oblik-chat-sources'; links.append('Izvor: ');
      for(const href of urls){const a=document.createElement('a');a.href=href;a.textContent=href==='/#faq'?'Česta pitanja':'CNC kalkulator';links.append(a);}
      el.append(links);
    }
    log.append(el);
    if(el.offsetHeight>log.clientHeight) log.scrollTop+=el.getBoundingClientRect().top-log.getBoundingClientRect().top;
    else log.scrollTop=log.scrollHeight;
    return el;
  }
  async function lookup(question, previous, signal){
    const res=await fetch(root.dataset.prices,{cache:'no-cache',signal});
    if(!res.ok) throw new Error('Cenovnik nije dostupan');
    const docs=retrieve(await res.json(),question,previous.filter(m=>m.role==='user').map(m=>m.content),2);
    if(!docs.length) return {answer:'Nisam pronašao odgovor u cenovniku. Možete pitati za sečenje, LED, napajanje, alubond ili kontaktirati Oblik.',sources:[]};
    return {answer:docs.map(d=>d.title+'\n'+d.text).join('\n\n'), sources:docs};
  }
  async function ask(question){
    question=question.trim(); if(!question||active)return;
    question=question.slice(0,600);
    input.value=''; suggestions.hidden=true;
    const previous=history.slice(-6); append(question,'user'); history.push({role:'user',content:question});
    const controller=new AbortController(); active=controller; const current=version;
    send.disabled=true; const pending=append('Tražim podatke…');
    let answer, mode;
    try{
      if(root.dataset.endpoint){
        try {
          const res=await fetch(root.dataset.endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[...previous,{role:'user',content:question}]}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)])});
          if(!res.ok)throw new Error('AI nije dostupan');
          answer=await res.json();
          if(typeof answer.answer!=='string'||!answer.answer||!Array.isArray(answer.sources))throw new Error('Neispravan odgovor');
          mode='AI · odgovor uz cenovnik';
        }catch(e){if(controller.signal.aborted)throw e; answer=undefined; mode='AI trenutno nije dostupan · pretraga cenovnika';}
      }else mode='Pretraga cenovnika · bez AI';
      if(!answer || typeof answer.answer!=='string' || !Array.isArray(answer.sources)) answer=await lookup(question,previous,controller.signal);
      if(current!==version)return;
      pending.remove(); append(answer.answer,'assistant',mode,answer.sources);
      history.push({role:'assistant',content:answer.answer.slice(0,1400)}); history=history.slice(-8);
    }catch(e){
      if(current===version){pending.remove();append('Cenovnik trenutno nije dostupan. Otvorite CNC kalkulator ili pokušajte ponovo.');}
    }finally {if(current===version){active=null;send.disabled=false;if(!panel.hidden)input.focus();}}
  }
  launch.addEventListener('click',()=>show(panel.hidden));close.addEventListener('click',()=>show(false));
  panel.addEventListener('keydown',e=>{if(e.key==='Escape')show(false);});
  form.addEventListener('submit',e=>{e.preventDefault();ask(input.value);});
  suggestions.addEventListener('click',e=>{if(e.target.tagName==='BUTTON')ask(e.target.textContent);});
  reset.addEventListener('click',()=>{version++;active?.abort();active=null;history=[];log.replaceChildren(greeting.cloneNode(true));suggestions.hidden=false;send.disabled=false;input.value='';input.focus();});
}
