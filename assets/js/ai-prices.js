// Shared, dependency-free lexical retrieval used by the public page and Worker.
const CALC = '/cnc-kalkulator-ponuda-cene/';
const fmt = new Intl.NumberFormat('sr-Latn-RS', { maximumFractionDigits: 2 });
const money = value => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Neispravan cenovnik');
  return fmt.format(value) + ' din';
};
const cyr = {а:'a',б:'b',в:'v',г:'g',д:'d',ђ:'dj',е:'e',ж:'z',з:'z',и:'i',ј:'j',к:'k',л:'l',љ:'lj',м:'m',н:'n',њ:'nj',о:'o',п:'p',р:'r',с:'s',т:'t',ћ:'c',у:'u',ф:'f',х:'h',ц:'c',ч:'c',џ:'dz',ш:'s'};
export const normalize = text => String(text).toLowerCase().replace(/[а-яђјљњћџ]/g, char => cyr[char] || char).replace(/đ/g,'dj').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const stop = new Set('koliko kosta kostaju cena cene cenovnik ceni koja koje koji kako sta je su li da mi me za od do po i u sa na ili a se bi hocu zelim treba trebam want how much cost price the is what for and a an of to can i with it total okvirno din dinara rsd molim'.split(' '));
function tokens(text) {
  return [...new Set(normalize(text).match(/[a-z0-9]+/g) || [])].filter(token => token.length > 1 && !stop.has(token) && !/^\d+$/.test(token));
}
export function priceDocuments(data) {
  const p = data?.prices;
  if (!p || !Array.isArray(p.led_trake) || !p.led_trake.length || !Array.isArray(p.napajanja) || !p.napajanja.length) throw new Error('Cenovnik nije dostupan');
  const doc = (id, title, keywords, text, href=CALC) => ({id,title,keywords,text,href});
  const strips = p.led_trake.filter(s=>s.v===24).map(s => {
    const color = ({bela:'bela',zuta:'žuta / topla bela',rgb:'RGB'})[s.boja] || s.boja;
    return color + ', ' + (s.vodootporna ? 'vodootporna' : 'obična') + ': ' + money(s.din_m) + '/m (' + s.w_m + ' W/m, 24 V).';
  });
  return [
    doc('cut','Sečenje stiropora i stirodura','stiropor stirodur xps eps sečenje secenje tabla slova oblici polystyrene foam cutting letters', 'Sečenje jedne table stiropora: '+money(p.secenje)+'. Uključuje stiropor debljine 1 ili 2 cm. Sečenje stirodura: '+money(p.stirodur)+'. Dimenzije radne table: stiropor 1000 × 500 mm, stirodur 1250 × 600 mm. Više tabli ili složeniji oblici zahtevaju posebnu ponudu.'),
    doc('finish','Završna obrada','šmirglanje šmirgla farbanje bojenje bojanje lepljenje završna paint sanding finish color', 'Farbanje (šmirglanje ili 1 cm u boji stirodura) u CNC kalkulatoru: +'+money(p.zavrsna_obrada)+'. Dodatne obrade, lepljenje obostranih slova i posebni zahtevi po dogovoru.'),
    doc('strips','COB LED trake (24 V)','led cob traka trake rgb vodootporna vodootporne spoljna obična bela bijela zuta žuta topla hladna dioda metar svetleća light waterproof strip meter', 'Cene COB LED traka po metru prema kalkulatoru:\n'+strips.join('\n')),
    doc('install','Distancer, LED montaža i kablovi','led cob distancer sužen oblik montaža lemljenje lepljenje diode kablovi kabl žice rgb kontroler controller spacer installation wiring', 'Izrada suženog oblika (distancer): '+money(p.distancer)+'. Nabavka, lemljenje i lepljenje COB dioda: '+money(p.lepljenje.standardna)+' obična / '+money(p.lepljenje.vodootporna)+' vodootporna varijanta, prema važećem CNC cenovniku. Kablovi: '+money(p.kablovi_po_metru)+'/m (procena prema metraži trake). RGB kontroler: '+money(p.rgb_kontroler)+'. Dužina trake zavisi od kontura i broja kopija, ne samo od širine natpisa.'),
    doc('power','Napajanja 24 V','napajanje napajanja ispravljač adapter trafo struja snaga watt vat power supply transformer rezerva vodootporno', 'Standardna napajanja 24 V: '+p.napajanja.map(n=>n.w+' W – '+money(n.din)).join('; ')+'. Rezerva snage: '+p.rezerva_procenat+'%. Vodootporno napajanje se procenjuje faktorom '+p.vodootporno_napajanje_faktor+' u odnosu na standardno. Kalkulator bira dovoljno snažno napajanje prema metraži i W/m.'),
    doc('alubond','Alubond podloga','alubond aluminijum dibond podloga tabla panel kvadrat kvadratni surface backing', 'Alubond podloga: '+money(p.alubond_m2)+'/m². Kalkulator računa pravougaonu površinu prednjeg oblika sa marginama za svaku kopiju.'),
    doc('neon','LED NEON','neon neonka neonflex led neon prorez kontura sredina', 'LED NEON može biti po konturi ili po sredini slova. Cena LED NEON-a je '+money(p.neon_po_metru)+'/m, kablovi '+money(p.kablovi_po_metru)+'/m po metraži koju kalkulator procenjuje iz plana. Lemljenje LED NEON-a: '+money(p.neon_lemljenje)+'. Napajanje 12 V se računa prema snazi '+p.neon_w_m+' W/m uz '+p.rezerva_procenat+'% rezerve. Za LED i NEON seče se glavni noseći stirodur ('+money(p.stirodur)+') i sužen oblik od stirodura ('+money(p.distancer)+').'),
    doc('quote','Kako se računa ponuda','ponuda natpis reklama cena izracun kalkulator ukupno koliko tekst logo dimenzije širina visina slova quotation quote estimate dimensions', 'Za procenu tražite tekst ili logo, dimenzije, materijal, završnu obradu, vrstu osvetljenja i mesto upotrebe. Kod LED varijante potrebna je stvarna metraža trake; širina natpisa nije dovoljna. Kalkulator ima detaljan obračun, koji je okvirna procena, a konačnu ponudu potvrđuje Oblik.'),
    doc('service','Preuzimanje i rok izrade','futog dostava postarina pošta šaljete slanje poštom kurir preuzimanje rok vreme dana narudžba poručivanje pickup delivery shipping turnaround', 'Lično preuzimanje u Futogu; trenutno nema slanja poštom. Standardni rok 5–7 radnih dana nakon potvrde dizajna; za veće projekte po dogovoru. Narudžbine i konačna ponuda preko kontakta na sajtu.','/#faq')
  ];
}
function score(doc, terms) {
  const words = tokens(doc.title + ' ' + doc.keywords);
  return terms.reduce((sum,token)=>{
    if(words.includes(token)) return sum+4;
    if(token.length>=4 && words.some(word=>word.length>=4 && (word.startsWith(token.slice(0,4)) || token.startsWith(word.slice(0,4))))) return sum+1;
    return sum;
  },0);
}
export function retrieve(data, query, prior=[], limit=5) {
  const docs=priceDocuments(data), current=tokens(query), history=tokens(prior.slice(-2).join(' '));
  const neonOnly=current.includes('neon')&&!current.includes('cob');
  const wantsNeon=current.includes('neon')||history.includes('neon');
  const pool=neonOnly?docs.filter(d=>!['strips','install'].includes(d.id)):docs.filter(d=>d.id!=='neon'||wantsNeon||(!current.includes('rgb')&&!current.some(t=>t.startsWith('trak'))));
  const ranked=pool.map(doc=>({doc,score:score(doc,current)*3+score(doc,history)})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  if (!ranked.length && /cen[aei]|kost|koliko|price|cost|how much|estimate/.test(normalize(query))) return docs.filter(d=>['cut','finish','quote'].includes(d.id)).slice(0,limit);
  return ranked.slice(0,limit).map(x=>x.doc);
}
