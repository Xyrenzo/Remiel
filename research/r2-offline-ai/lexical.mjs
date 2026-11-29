// Hand-rolled normalization + BM25 (PoC). Folds Cyrillic (ru+kk) and Latin (kk 2021 / informal / en) to one Latin skeleton.
const CYR = {'а':'a','ә':'a','б':'b','в':'v','г':'g','ғ':'g','д':'d','е':'e','ё':'e','ж':'j','з':'z','и':'i','й':'i','к':'k','қ':'k','л':'l','м':'m','н':'n','ң':'n','о':'o','ө':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ұ':'u','ү':'u','ф':'f','х':'h','һ':'h','ц':'ts','ч':'ch','ш':'sh','щ':'sh','ъ':'','ы':'i','і':'i','ь':'','э':'e','ю':'iu','я':'ia'};
const LAT = {'á':'a','ä':'a','ǵ':'g','ğ':'g','ń':'n','ñ':'n','ó':'o','ö':'o','ú':'u','ü':'u','ū':'u','ı':'i','ý':'i','q':'k','w':'u','x':'h','c':'ts','ş':'sh','ç':'ch'};
export function skeleton(word){
  let s = word.normalize('NFC').toLowerCase();
  s = [...s].map(ch => CYR[ch] ?? LAT[ch] ?? ch).join('');
  s = s.replace(/dzh|zh|dj/g,'j').replace(/kh/g,'h').replace(/y/g,'i').replace(/(.)\1+/g,'$1');
  return s;
}
const STOP = new Set(['i','v','na','li','ne','ili','gde','kak','chto','kakie','mojno','do','po','s','is','it','to','a','the','in','of','for','at','can','get','where','what','near','there','bar','ma','me','ba','be','pa','pe','kai','kalai','jer','bola','istei','and','an']);
// light suffix stripping in skeleton space (kk case/plural + ru inflection); min stem 4
const SUF = ['lardin','lerdin','lardan','lerden','larga','lerge','dagi','degi','tagi','tegi','nin','din','tin','dan','den','tan','ten','nan','nen','men','ben','pen','lar','ler','dar','der','tar','ter','ga','ge','ka','ke','na','ne','da','de','ta','te','ni','di','ti','si','iami','ami','ah','iah','ov','ev','ei','oi','om','em','ii','ia','ie','iu','ui','ai','a','i','u','e','o'];
export function stem(t){ for(let pass=0;pass<2;pass++){ const f=SUF.find(s=>t.endsWith(s)&&t.length-s.length>=4); if(!f) break; t=t.slice(0,-f.length);} return t; }
export const words = text => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(skeleton).filter(w=>w && !STOP.has(w));
export const tokStem = text => words(text).map(stem);
export const tokNaive = text => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean); // baseline: no folding/stemming
export const tokChar3 = text => words(text).flatMap(w => { const x=`_${w}_`; const g=[]; for(let i=0;i+3<=x.length;i++) g.push(x.slice(i,i+3)); return g; });
export class BM25 {
  constructor(docs, tok, k1=1.2, b=0.75){
    this.tok=tok; this.k1=k1; this.b=b;
    this.docs=docs.map(d=>{const tf=new Map(); const t=tok(d); for(const w of t) tf.set(w,(tf.get(w)||0)+1); return {tf,len:t.length};});
    this.N=docs.length; this.avg=this.docs.reduce((a,d)=>a+d.len,0)/this.N; this.df=new Map();
    for(const d of this.docs) for(const w of d.tf.keys()) this.df.set(w,(this.df.get(w)||0)+1);
  }
  scores(q){ const qt=[...new Set(this.tok(q))]; return this.docs.map(d=>{let s=0; for(const w of qt){const f=d.tf.get(w); if(!f) continue; const df=this.df.get(w); const idf=Math.log(1+(this.N-df+0.5)/(df+0.5)); s+=idf*f*(this.k1+1)/(f+this.k1*(1-this.b+this.b*d.len/this.avg));} return s;}); }
}
// language id: kk-specific letters / kk function words; Latin -> en unless kk function words / kk Latin diacritics
const KK_LET=/[әғқңөұүһі]/i;
const KK_FW=/(^|\s)(ма|ме|ба|бе|па|пе|бар|жоқ|жок|қай|кай|қайда|кайда|қалай|калай|неше|керек|бола|барамыз|ma|me|bar|joq|jok|qai|qaida|kalai|qalai|kerek|bola)(?=\s|\?|$)/i;
export function detectLang(q){
  if(/[а-яёәғқңөұүһі]/i.test(q)) return (KK_LET.test(q)||KK_FW.test(q))?'kk':'ru';
  return (KK_FW.test(q)||/[áǵńóúüı]/i.test(q))?'kk':'en';
}
