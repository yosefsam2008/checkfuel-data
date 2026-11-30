// GET /t/<id> (rewritten to /api/t?id=<id>): the passenger's page for a shared trip bill, built as the ride's fuel-pump
// receipt. One look says how much to send the driver; one tap opens Bit or PayBox; "שילמתי" stamps the receipt, fills the
// passenger's seat and tells the driver's app. Server-rendered so chat previews show the sum; the seats and the live
// count come from the small script at the bottom.
import { isBillId, loadBill, paidCount, paidNames } from './_bill.js';
import { limited } from './_lib.js';

const STORE = 'https://checkfuel-seven.vercel.app';
// Neither app publishes a link that carries an amount or a recipient, so these only open the app.
// Bit registers the bit:// scheme (checked on Android; on iPhone the page falls back to the App Store after a moment).
// PayBox publishes no scheme: Android tries one and falls back to Play, iPhone goes to the App Store, where an installed
// app shows "Open".
const APPS = {
  bit: { scheme: 'bit', pkg: 'com.bnhp.payments.paymentsapp', ios: 'https://apps.apple.com/il/app/id1182007739' },
  paybox: { scheme: 'paybox', pkg: 'com.payboxapp', ios: 'https://apps.apple.com/il/app/id895491053' },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const ltr = (s) => `<bdi dir="ltr">${s}</bdi>`;

export function statusText(paid, payers) {
  if (paid >= payers) return 'כולם שילמו. תודה!';
  if (paid === 0) return payers === 1 ? 'עוד לא סומן תשלום' : `עוד אף אחד מ־${payers} הנוסעים לא סימן ששילם`;
  return `${paid} מתוך ${payers} כבר שילמו`;
}

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store', // the paid count changes
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

// The app's palette (constants/colors.ts) and font. Rubik is subset to Hebrew + Latin (17 KB a weight, public/fonts).
const CSS = `
@font-face{font-family:Rubik;src:url(/fonts/rubik-400.woff2) format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:Rubik;src:url(/fonts/rubik-500.woff2) format('woff2');font-weight:500;font-display:swap}
@font-face{font-family:Rubik;src:url(/fonts/rubik-700.woff2) format('woff2');font-weight:700;font-display:swap}
@font-face{font-family:Rubik;src:url(/fonts/rubik-800.woff2) format('woff2');font-weight:800;font-display:swap}
:root{--mist:#F3F5F1;--paper:#fff;--ink:#0B1410;--ink2:#17231D;--muted:#5B6660;--mutedInk:#9FB0A6;--line:#E2E7E1;--dash:#CBD3C9;--accent:#40D63C;--green:#0A7A43;--tint:#EAF9F0}
*{box-sizing:border-box;margin:0}
html{-webkit-text-size-adjust:100%}
body{background:var(--mist);color:var(--ink);font:400 15px/1.45 Rubik,system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
.wrap{max-width:430px;margin:0 auto;padding:18px 16px 28px;display:flex;flex-direction:column;min-height:100vh}
.logo{direction:ltr;text-align:left;font-size:21px;font-weight:500;letter-spacing:-.4px;padding:2px 4px 16px}
.logo b{font-weight:700;color:#22A321}
.num{font-variant-numeric:tabular-nums}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

/* the receipt: white paper with a torn edge, shadow that follows the edge */
.slip{filter:drop-shadow(0 1px 0 var(--line)) drop-shadow(0 14px 22px rgba(11,20,16,.07))}
.receipt{position:relative;background:var(--paper);border-radius:20px 20px 0 0;padding:20px 20px 18px}
.tear{height:10px;margin-top:-1px;background:radial-gradient(circle at 50% 100%,transparent 5.5px,var(--paper) 6px) 0 0/14px 100% repeat-x}
.head{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;color:var(--muted)}
.head b{font-weight:500;color:var(--ink)}
.route{font-size:23px;font-weight:800;line-height:1.25;letter-spacing:-.2px;margin-top:14px}
.meta{color:var(--muted);font-size:14px;margin-top:4px}
.cut{border:0;border-top:1.5px dashed var(--dash);margin:16px 0}
.items{position:relative}
.row{display:flex;justify-content:space-between;align-items:baseline;padding:3px 0}
.row span:first-child{color:var(--muted)}
.row.total{font-weight:700;padding-top:8px}
.row.total span:first-child{color:var(--ink)}

/* the pump counter */
.pump{background:var(--ink);color:#fff;border-radius:16px;padding:14px 18px 16px;margin-top:16px}
.pump p{font-size:13px;color:var(--mutedInk)}
.amt{direction:ltr;display:flex;align-items:flex-end;justify-content:flex-end;gap:2px;font-weight:800;font-size:60px;line-height:1;height:62px;margin-top:6px}
.amt .sh{color:var(--accent);font-size:30px;font-weight:700;margin-right:1px;line-height:1.5}
.d{display:inline-block;height:1em;overflow:hidden}
.c{display:flex;flex-direction:column;transform:translateY(calc(var(--n) * -1em));transition:transform .7s cubic-bezier(.2,.8,.2,1) calc(var(--i) * 70ms)}
.c span{height:1em;line-height:1em}
.zero .c{transform:translateY(0);transition:none}

/* seats: one per person in the car; the driver's is fixed, each passenger's fills when they mark */
.seats-h{display:flex;justify-content:space-between;align-items:baseline;margin-top:18px}
.seats-h b{font-weight:700;font-size:15px}
.seats-h span{font-size:13px;color:var(--muted)}
.seats{display:flex;flex-wrap:wrap;gap:10px 6px;margin-top:12px}
.seat{width:58px;display:flex;flex-direction:column;align-items:center;gap:6px}
.dot{width:46px;height:46px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:18px;border:1.5px dashed var(--dash);color:var(--muted)}
.seat.driver .dot{background:var(--ink);border:0;color:#fff}
.seat.paid .dot{background:var(--accent);border:0;color:var(--ink)}
.seat.pop .dot{animation:pop .32s cubic-bezier(.2,.9,.3,1.25)}
.seat small{font-size:12px;color:var(--muted);max-width:58px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.seat.paid small{color:var(--ink);font-weight:500}
@keyframes pop{from{transform:scale(.55)}to{transform:scale(1)}}

/* the stamp that lands on the receipt */
.stamp{position:absolute;left:50%;top:50%;translate:-50% -50%;rotate:-9deg;border:2.5px solid var(--green);color:var(--green);border-radius:10px;padding:3px 14px 4px;font-weight:800;font-size:22px;letter-spacing:.02em;white-space:nowrap;opacity:0;pointer-events:none;mix-blend-mode:multiply}
.stamp.on{opacity:.88}
.stamp.land{animation:stamp .34s cubic-bezier(.2,.9,.3,1.2)}
@keyframes stamp{from{opacity:0;scale:1.7;rotate:-16deg}to{opacity:.88;scale:1;rotate:-9deg}}

/* actions */
.pay{display:flex;flex-direction:column;gap:10px;margin-top:22px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;height:56px;border-radius:16px;font:700 17px Rubik,system-ui,sans-serif;text-decoration:none;color:var(--ink);background:var(--paper);border:1px solid var(--line);width:100%;cursor:pointer;transition:transform .1s}
.btn:active{transform:scale(.98)}
.btn:focus-visible,.name:focus-visible{outline:3px solid #22A321;outline-offset:2px}
.btn.bit{background:var(--accent);border-color:var(--accent);height:60px;font-size:18px}
.btn.ink{background:var(--ink);border-color:var(--ink);color:#fff}
.btn svg{flex:none}
.hint{font-size:13px;color:var(--muted);text-align:center}
.mark{background:var(--paper);border:1px solid var(--line);border-radius:18px;padding:16px;margin-top:14px;display:flex;flex-direction:column;gap:12px}
.mark h2{font-size:16px;font-weight:700}
.mark p{font-size:13px;color:var(--muted);margin-top:2px}
.name{height:50px;border-radius:14px;border:1px solid var(--line);background:var(--mist);padding:0 14px;font:400 16px Rubik,system-ui,sans-serif;color:var(--ink);width:100%}
.name[hidden],.mark [hidden]{display:none}
.undo{background:none;border:0;font:500 14px Rubik,system-ui,sans-serif;color:var(--green);text-decoration:underline;cursor:pointer;padding:6px;align-self:center}
.done h2{color:var(--green)}

/* where this came from */
.about{margin-top:28px;padding-top:18px;border-top:1px solid var(--line);display:flex;align-items:center;gap:14px}
.about div{flex:1}
.about b{display:block;font-size:14px;font-weight:700}
.about span{font-size:13px;color:var(--muted)}
.about a{flex:none;height:40px;padding:0 16px;border-radius:999px;background:var(--ink);color:#fff;font-weight:700;font-size:14px;display:flex;align-items:center;text-decoration:none}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const SVG = {
  wheel: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><path d="M12 14.2V21M9.9 11.3 3.6 9.6M14.1 11.3l6.3-1.7"/></svg>',
  check: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17l9-10"/></svg>',
  out: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6"/></svg>',
};

/** "29.5" -> rolling digit columns like the pump's counter (the final value without the script) */
function counter(value) {
  let i = 0;
  return [...money(value)]
    .map((ch) =>
      /\d/.test(ch)
        ? `<span class="d"><span class="c" style="--n:${ch};--i:${i++}">${'0123456789'.split('').map((x) => `<span>${x}</span>`).join('')}</span></span>`
        : `<span>${ch}</span>`,
    )
    .join('');
}

function page({ title, description, body, data }) {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="theme-color" content="#F3F5F1">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="CheckFuel">
<link rel="preload" href="/fonts/rubik-800.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style></head><body><div class="wrap">
<div class="logo" aria-label="CheckFuel">Check<b>fuel</b></div>
${body}
<section class="about"><div><b>את הקבלה הזו חישב CheckFuel</b><span>כמה תעלה הנסיעה לפי הרכב שלכם, כולל כביש&nbsp;6, וחלוקה בין החברים בלחיצה.</span></div><a href="${STORE}">להורדה</a></section>
</div>${data ? `<script type="application/json" id="d">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script>${SCRIPT}</script>` : ''}</body></html>`;
}

// Browser side: the app links per platform; the seats; "שילמתי" (one random token and the typed name per browser, kept in
// localStorage for every bill; whether this browser marked this bill comes from the server); the live count every 15s
// while the page is on screen; the pump counter's roll on first paint.
const SCRIPT = `(function(){
var D=JSON.parse(document.getElementById('d').textContent),A=${JSON.stringify(APPS)},W=${JSON.stringify(SVG)};
var ua=navigator.userAgent,android=/Android/i.test(ua),ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/.test(ua)&&'ontouchend' in document);
Object.keys(A).forEach(function(k){
  var a=A[k],el=document.getElementById(k),play='https://play.google.com/store/apps/details?id='+a.pkg;
  if(android){el.href='intent://#Intent;scheme='+a.scheme+';package='+a.pkg+';S.browser_fallback_url='+encodeURIComponent(play)+';end';return}
  if(!ios){el.href=play;el.target='_blank';return}
  el.href=k==='bit'?'bit://':a.ios;
  if(k==='bit')el.addEventListener('click',function(){var t=Date.now();setTimeout(function(){if(!document.hidden&&Date.now()-t<3000)location.href=a.ios},1600)});
});
var amt=document.getElementById('amt');
if(!matchMedia('(prefers-reduced-motion: reduce)').matches){amt.classList.add('zero');requestAnimationFrame(function(){requestAnimationFrame(function(){amt.classList.remove('zero')})})}

var me={token:'',paid:false,name:''};
try{me.token=localStorage.getItem('cf-token')||'';me.name=localStorage.getItem('cf-name')||''}catch(e){}
if(!/^[A-Za-z0-9-]{8,64}$/.test(me.token)){me.token=crypto.randomUUID?crypto.randomUUID():'t'+Date.now()+Math.random().toString(36).slice(2,12);try{localStorage.setItem('cf-token',me.token)}catch(e){}}
var $=function(id){return document.getElementById(id)},seats=$('seats'),count=$('count'),st=$('status'),stamp=$('stamp'),inp=$('name'),btn=$('paid'),undo=$('undo'),box=$('mark'),title=$('mtitle'),sub=$('msub');
var state={n:D.paid,names:D.names},shown=0,busy=false;
inp.value=me.name;

function label(n){return n>=D.payers?'כולם שילמו. תודה!':n===0?(D.payers===1?'עוד לא סומן תשלום':'עוד אף אחד מ־'+D.payers+' הנוסעים לא סימן ששילם'):n+' מתוך '+D.payers+' כבר שילמו'}
function seat(cls,inner,cap){var s=document.createElement('div');s.className='seat '+cls;var d=document.createElement('div');d.className='dot';d.innerHTML=inner;var c=document.createElement('small');c.textContent=cap;s.appendChild(d);s.appendChild(c);return s}
function draw(){
  var n=Math.min(state.n,D.payers),names=(state.names||[]).slice(0,n),frag=document.createDocumentFragment();
  frag.appendChild(seat('driver',W.wheel,'נהג'));
  for(var i=0;i<D.payers;i++){
    var s;
    if(i<n){var nm=names[i]||'';s=seat('paid',nm?'':W.check,nm||'שילם');if(nm)s.firstChild.textContent=nm.trim().charAt(0);if(i>=shown)s.classList.add('pop')}
    else s=seat('',  '', 'ממתין');
    frag.appendChild(s);
  }
  seats.replaceChildren(frag);shown=n;
  count.textContent=n+' מתוך '+D.payers;st.textContent=label(n);
  seats.setAttribute('aria-label','שילמו '+n+' מתוך '+D.payers+(names.length?': '+names.filter(Boolean).join(', '):''));
  setStamp(me.paid||n>=D.payers,n>=D.payers?'כולם שילמו':'שולם');
  document.getElementById('bit').classList.toggle('bit',n<D.payers); // all paid: the green button steps back
}
function setStamp(on,text){var was=stamp.classList.contains('on');stamp.textContent=text;stamp.classList.toggle('on',on);if(on&&!was){stamp.classList.remove('land');void stamp.offsetWidth;stamp.classList.add('land')}}
function renderMe(){
  inp.hidden=me.paid;undo.hidden=!me.paid;btn.hidden=me.paid;box.classList.toggle('done',me.paid);
  title.textContent=me.paid?'סימנת ששילמת'+(me.name?', תודה '+me.name+'!':'. תודה!'):'העברת? סמנו כאן';
  sub.textContent=me.paid?'הנהג רואה את זה אצלו באפליקציה':'כדי שהנהג יראה מי כבר שילם';
}
// first paint without pops: whoever paid before this visit is already seated
shown=Math.min(state.n,D.payers);draw();renderMe();
fetch('/api/bill/paid?id='+D.id+'&token='+encodeURIComponent(me.token)).then(function(r){return r.json()}).then(function(j){me.paid=!!j.mine;renderMe();draw()}).catch(function(){});

function send(next){
  if(busy)return;busy=true;var name=inp.value.replace(/\\s+/g,' ').trim().slice(0,20);
  if(next&&name){me.name=name;try{localStorage.setItem('cf-name',name)}catch(e){}}
  fetch('/api/bill/paid',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:D.id,token:me.token,paid:next,name:next?name:''})})
  .then(function(r){return r.ok?r.json():Promise.reject(r.status)})
  .then(function(j){me.paid=next;state={n:j.paid,names:j.names||[]};if(navigator.vibrate&&next)navigator.vibrate(18);renderMe();draw()})
  .catch(function(){sub.textContent='לא הצלחנו לשמור. בדקו את החיבור ונסו שוב'})
  .then(function(){busy=false});
}
btn.addEventListener('click',function(){send(true)});
undo.addEventListener('click',function(){send(false)});

// live: the count and names every 15s while the page is on screen (and on coming back to it), until everyone paid
function refresh(){if(state.n>=D.payers||document.hidden)return;fetch('/api/bill?ids='+D.id).then(function(r){return r.json()}).then(function(j){var n=j.paid&&j.paid[D.id];if(typeof n==='number'&&(n!==state.n||(j.names&&j.names[D.id]||[]).join()!==(state.names||[]).join())){state={n:n,names:j.names&&j.names[D.id]||[]};draw()}}).catch(function(){})}
setInterval(refresh,15000);document.addEventListener('visibilitychange',refresh);
})()`;

const dateIL = (t) => new Date(t).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });

export function renderBill(id, bill, paid, names = []) {
  const payers = bill.people - 1;
  const hasRoute = bill.from && bill.to;
  const route = hasRoute ? `${esc(bill.from)} ← ${esc(bill.to)}` : 'חשבון הדלק של הנסיעה';
  const meta = [`${ltr(money(bill.km))} ק״מ`, bill.roundTrip && 'הלוך-חזור'].filter(Boolean).join(' · ');
  const shekel = (n) => ltr(`₪${money(n)}`);
  const total = Math.round(bill.total);
  const toll = Math.round(bill.toll || 0);
  const each = money(bill.perPerson);
  return page({
    title: `₪${each} לכל אחד · ${hasRoute ? `${bill.from} ← ${bill.to}` : 'חשבון נסיעה'}`,
    description: 'הקבלה של הנסיעה. לחצו לתשלום לנהג בביט או בפייבוקס.',
    data: { id, payers, paid, names },
    body: `<div class="slip"><article class="receipt" aria-label="קבלת הנסיעה">
<div class="head"><b>קבלת דלק · חשבון נסיעה</b><span class="num">${ltr(bill.createdAt ? dateIL(bill.createdAt) : '')}</span></div>
<h1 class="route">${route}</h1><p class="meta">${meta}</p>
<hr class="cut">
<div class="items num">
${toll ? `<div class="row"><span>דלק</span><span>${shekel(total - toll)}</span></div><div class="row"><span>כביש 6</span><span>${shekel(toll)}</span></div>` : ''}
<div class="row total"><span>סה״כ לנסיעה</span><span>${shekel(total)}</span></div>
<div class="row"><span>מתחלק בין</span><span>${bill.people} אנשים, כולל הנהג</span></div>
<div class="stamp" id="stamp" aria-hidden="true">שולם</div>
</div>
<div class="pump"><p>כל אחד מעביר לנהג</p>
<div class="amt num" id="amt" aria-label="${each} שקלים"><span class="sh" aria-hidden="true">₪</span><span aria-hidden="true" style="display:flex">${counter(bill.perPerson)}</span></div></div>
<div class="seats-h"><b>מי כבר שילם</b><span id="count" class="num">${Math.min(paid, payers)} מתוך ${payers}</span></div>
<div class="seats" id="seats" role="img" aria-label="שילמו ${Math.min(paid, payers)} מתוך ${payers}"></div>
<p id="status" class="sr" aria-live="polite">${statusText(paid, payers)}</p>
</article><div class="tear"></div></div>
<div class="pay">
<a class="btn bit" id="bit" href="#">לתשלום בביט ${SVG.out}</a>
<a class="btn" id="paybox" href="#">לתשלום בפייבוקס</a>
<p class="hint">נפתחת האפליקציה: בוחרים את הנהג ומקלידים ${ltr(`₪${each}`)}</p>
</div>
<section class="mark" id="mark" aria-labelledby="mtitle"><div><h2 id="mtitle">העברת? סמנו כאן</h2><p id="msub">כדי שהנהג יראה מי כבר שילם</p></div>
<input class="name" id="name" maxlength="20" autocomplete="given-name" placeholder="השם שלך (לא חובה)" aria-label="השם שלך, לא חובה">
<button class="btn ink" id="paid" type="button">שילמתי ${SVG.check}</button>
<button class="undo" id="undo" type="button" hidden>טעיתי, עוד לא שילמתי</button></section>`,
  });
}

const gone = () =>
  page({
    title: 'החשבון כבר לא פעיל · CheckFuel',
    description: 'קישורי תשלום של CheckFuel פעילים 30 יום.',
    body: `<div class="slip"><article class="receipt"><div class="head"><b>קבלת דלק · חשבון נסיעה</b></div>
<h1 class="route">החשבון הזה כבר לא פעיל</h1><p class="meta" style="margin-top:8px">קישורי תשלום פעילים 30 יום מהנסיעה. אם עוד צריך להעביר, אפשר לבקש מהנהג את הסכום.</p>
</article><div class="tear"></div></div>`,
  });

export async function GET(req) {
  if (limited(req)) return new Response('Too many requests', { status: 429 });
  const id = new URL(req.url).searchParams.get('id');
  let bill = isBillId(id) ? await loadBill(id) : null;
  // the driver re-shared with a change: the old link opens the current bill (a few hops at most)
  let current = id;
  for (let hop = 0; bill?.replacedBy && isBillId(bill.replacedBy) && hop < 5; hop++) {
    current = bill.replacedBy;
    bill = await loadBill(current);
  }
  if (!bill) return new Response(gone(), { status: 404, headers: HEADERS });
  if (current !== id) return new Response(null, { status: 302, headers: { Location: `/t/${current}`, 'Cache-Control': 'no-store' } });
  const [paid, names] = await Promise.all([paidCount(current, bill.people), paidNames(current)]);
  return new Response(renderBill(current, bill, paid, names), { headers: HEADERS });
}
