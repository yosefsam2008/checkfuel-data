// GET /t/<id> (rewritten to /api/t?id=<id>): the passenger's page for a shared trip bill. One look says how much to send
// the driver; one tap opens Bit or PayBox; "שילמתי" tells the driver's app. Server-rendered so chat previews show the sum.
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
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const CSS = `
*{box-sizing:border-box;margin:0}
body{background:#F3F5F1;color:#0B1410;font-family:system-ui,-apple-system,"Segoe UI","Noto Sans Hebrew",Arial,sans-serif;-webkit-text-size-adjust:100%}
.wrap{max-width:440px;margin:0 auto;padding:20px 16px 32px;display:flex;flex-direction:column;gap:12px;min-height:100vh}
.logo{font-size:22px;font-weight:600;letter-spacing:-.5px;direction:ltr;text-align:left;padding:4px 4px 8px}
.logo b{color:#22A321;font-weight:700}
.card{background:#0B1410;color:#fff;border-radius:24px;padding:22px 22px 20px}
.route{font-size:20px;font-weight:700;line-height:1.35}
.meta{font-size:14px;color:#9FB0A6;margin-top:6px}
.label{font-size:14px;color:#9FB0A6;margin-top:22px}
.amount{font-size:64px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums;text-align:right}
.amount .sh{color:#40D63C;font-size:34px;font-weight:700;margin-left:4px}
.sub{font-size:13px;color:#9FB0A6;border-top:1px solid #1E2B24;margin-top:16px;padding-top:12px}
.btn{display:flex;align-items:center;justify-content:center;height:56px;border-radius:16px;font-size:17px;font-weight:700;text-decoration:none;color:#0B1410;background:#fff;border:1px solid #E2E7E1;font-family:inherit;width:100%;cursor:pointer}
.btn.primary{background:#40D63C;border-color:#40D63C}
.hint{font-size:13px;color:#5B6660;text-align:center;margin-top:-2px}
.paid{background:#fff;border:1px solid #E2E7E1;border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:12px}
.status{font-size:15px;font-weight:600}
.status small{display:block;font-size:13px;font-weight:400;color:#5B6660;margin-top:2px}
.names{font-size:14px;color:#0A7A43;font-weight:600}.names:empty{display:none}
.name{height:48px;border-radius:14px;border:1px solid #E2E7E1;background:#F3F5F1;padding:0 14px;font:inherit;font-size:16px;color:#0B1410;width:100%}
.name[hidden]{display:none}
#paid.on{background:#EAF9F0;border-color:#9FD9B5;color:#0A7A43}
footer{margin-top:auto;padding-top:16px;text-align:center;font-size:13px;color:#5B6660;line-height:1.7}
footer a{color:#0A7A43;font-weight:700}
`;

function page({ title, description, body, data }) {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="CheckFuel">
<style>${CSS}</style></head><body><div class="wrap">
<div class="logo">Check<b>fuel</b></div>
${body}
<footer>חושב ב־CheckFuel, מחשבון הדלק החינמי<br><a href="${STORE}">להורדת האפליקציה בחינם</a></footer>
</div>${data ? `<script type="application/json" id="d">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script>${SCRIPT}</script>` : ''}</body></html>`;
}

// browser side: the app links per platform, and the "שילמתי" toggle (one random token and the typed name per browser,
// kept in localStorage for every bill; whether this browser marked this bill comes from the server)
const SCRIPT = `(function(){
var D=JSON.parse(document.getElementById('d').textContent),A=${JSON.stringify(APPS)};
var ua=navigator.userAgent,android=/Android/i.test(ua),ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/.test(ua)&&'ontouchend' in document);
Object.keys(A).forEach(function(k){
  var a=A[k],el=document.getElementById(k),play='https://play.google.com/store/apps/details?id='+a.pkg;
  if(android){el.href='intent://#Intent;scheme='+a.scheme+';package='+a.pkg+';S.browser_fallback_url='+encodeURIComponent(play)+';end';return}
  if(!ios){el.href=play;el.target='_blank';return}
  el.href=k==='bit'?'bit://':a.ios;
  if(k==='bit')el.addEventListener('click',function(){var t=Date.now();setTimeout(function(){if(!document.hidden&&Date.now()-t<3000)location.href=a.ios},1600)});
});
var me={token:'',paid:false,name:''};
try{me.token=localStorage.getItem('cf-token')||'';me.name=localStorage.getItem('cf-name')||''}catch(e){}
if(!/^[A-Za-z0-9-]{8,64}$/.test(me.token)){me.token=crypto.randomUUID?crypto.randomUUID():'t'+Date.now()+Math.random().toString(36).slice(2,12);try{localStorage.setItem('cf-token',me.token)}catch(e){}}
var btn=document.getElementById('paid'),st=document.getElementById('status'),nm=document.getElementById('names'),inp=document.getElementById('name'),busy=false;
inp.value=me.name;
function render(){btn.textContent=me.paid?'סימנת ששילמת · הקשה מבטלת':'שילמתי';btn.className='btn'+(me.paid?' on':'');btn.setAttribute('aria-pressed',me.paid);inp.hidden=me.paid}
render();
fetch('/api/bill/paid?id='+D.id+'&token='+encodeURIComponent(me.token)).then(function(r){return r.json()}).then(function(j){me.paid=!!j.mine;render()}).catch(function(){});
btn.addEventListener('click',function(){
  if(busy)return;busy=true;var next=!me.paid,name=inp.value.replace(/\\s+/g,' ').trim().slice(0,20);
  if(next&&name){me.name=name;try{localStorage.setItem('cf-name',name)}catch(e){}}
  fetch('/api/bill/paid',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:D.id,token:me.token,paid:next,name:next?name:''})})
  .then(function(r){return r.ok?r.json():Promise.reject(r.status)})
  .then(function(j){me.paid=next;st.firstChild.textContent=label(j.paid);nm.textContent=j.names&&j.names.length?'שילמו: '+j.names.join(', '):'';render()})
  .catch(function(){st.firstChild.textContent='לא הצלחנו לשמור. נסו שוב'})
  .then(function(){busy=false});
});
// live: the count and names every 15s while the page is on screen (and on coming back to it), until everyone paid
var done=false;
function show(n,w){st.firstChild.textContent=label(n);nm.textContent=w&&w.length?'שילמו: '+w.join(', '):'';if(n>=D.payers)done=true}
function refresh(){if(done||document.hidden)return;fetch('/api/bill?ids='+D.id).then(function(r){return r.json()}).then(function(j){var n=j.paid&&j.paid[D.id];if(typeof n==='number')show(n,j.names&&j.names[D.id])}).catch(function(){})}
setInterval(refresh,15000);document.addEventListener('visibilitychange',refresh);
function label(n){return n>=D.payers?'כולם שילמו. תודה!':n===0?(D.payers===1?'עוד לא סומן תשלום':'עוד אף אחד מ־'+D.payers+' הנוסעים לא סימן ששילם'):n+' מתוך '+D.payers+' כבר שילמו'}
})()`;

export function renderBill(id, bill, paid, names = []) {
  const payers = bill.people - 1;
  const route = bill.from && bill.to ? `${esc(bill.from)} ← ${esc(bill.to)}` : 'חשבון הדלק של הנסיעה';
  const meta = [`${ltr(money(bill.km))} ק״מ`, bill.roundTrip && 'הלוך-חזור', bill.toll > 0 && 'כולל כביש 6'].filter(Boolean).join(' · ');
  const each = ltr(`₪${money(bill.perPerson)}`);
  return page({
    title: `₪${money(bill.perPerson)} לכל אחד · ${bill.from && bill.to ? `${bill.from} ← ${bill.to}` : 'חשבון נסיעה'}`,
    description: 'חשבון הדלק של הנסיעה. לחצו לתשלום לנהג בביט או בפייבוקס.',
    data: { id, payers },
    body: `<section class="card" aria-label="חשבון הנסיעה">
<p class="route">${route}</p><p class="meta">${meta}</p>
<p class="label">כל אחד מעביר לנהג</p>
<p class="amount" dir="ltr" aria-label="${money(bill.perPerson)} שקלים"><span class="sh">₪</span>${money(bill.perPerson)}</p>
<p class="sub">מתוך ${ltr(`₪${money(Math.round(bill.total))}`)} · ${bill.people} נוסעים כולל הנהג</p></section>
<a class="btn primary" id="bit" href="#">לתשלום בביט</a>
<a class="btn" id="paybox" href="#">לתשלום בפייבוקס</a>
<p class="hint">באפליקציה בוחרים את הנהג ומקלידים ${each}</p>
<section class="paid"><p class="status" id="status">${statusText(paid, payers)}<small>אחרי שהעברתם, סמנו כאן כדי שהנהג יראה מי שילם</small></p>
<p class="names" id="names">${names.length ? `שילמו: ${names.map(esc).join(', ')}` : ''}</p>
<input class="name" id="name" maxlength="20" autocomplete="given-name" placeholder="השם שלך, כדי שהנהג יידע" aria-label="השם שלך">
<button class="btn" id="paid" type="button">שילמתי</button></section>`,
  });
}

const gone = () =>
  page({
    title: 'החשבון כבר לא פעיל · CheckFuel',
    description: 'קישורי תשלום של CheckFuel פעילים 30 יום.',
    body: `<section class="card"><p class="route">החשבון הזה כבר לא פעיל</p><p class="meta">קישורי תשלום פעילים 30 יום מהנסיעה. אם עדיין צריך להעביר, אפשר לבקש מהנהג את הסכום.</p></section>`,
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
