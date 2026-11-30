// GET /t/<id> (rewritten to /api/t?id=<id>): the passenger's page for a shared trip bill. One look says how much to send
// the driver; one tap opens Bit or PayBox; "שילמתי" tells the driver's app. Server-rendered so chat previews show the sum.
import { isBillId, loadBill, paidCount } from './_bill.js';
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

// browser side: the app links per platform, and the "שילמתי" toggle (a random token per browser, kept in localStorage)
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
var KEY='cf-bill-'+D.id,me;try{me=JSON.parse(localStorage.getItem(KEY))}catch(e){}
if(!me||!me.token)me={token:(crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random().toString(36).slice(2)),paid:false};
var btn=document.getElementById('paid'),st=document.getElementById('status'),busy=false;
function render(){btn.textContent=me.paid?'סימנת ששילמת · הקשה מבטלת':'שילמתי';btn.className='btn'+(me.paid?' on':'');btn.setAttribute('aria-pressed',me.paid)}
render();
btn.addEventListener('click',function(){
  if(busy)return;busy=true;var next=!me.paid;
  fetch('/api/bill/paid',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:D.id,token:me.token,paid:next})})
  .then(function(r){return r.ok?r.json():Promise.reject(r.status)})
  .then(function(j){me.paid=next;try{localStorage.setItem(KEY,JSON.stringify(me))}catch(e){}st.firstChild.textContent=label(j.paid);render()})
  .catch(function(){st.firstChild.textContent='לא הצלחנו לשמור. נסו שוב'})
  .then(function(){busy=false});
});
function label(n){return n>=D.payers?'כולם שילמו. תודה!':n===0?(D.payers===1?'עוד לא סומן תשלום':'עוד אף אחד מ־'+D.payers+' הנוסעים לא סימן ששילם'):n+' מתוך '+D.payers+' כבר שילמו'}
})()`;

export function renderBill(id, bill, paid) {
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
<section class="paid"><p class="status" id="status">${statusText(paid, payers)}<small>אחרי שהעברתם, סמנו כאן כדי שהנהג יראה</small></p>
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
  const bill = isBillId(id) ? await loadBill(id) : null;
  if (!bill) return new Response(gone(), { status: 404, headers: HEADERS });
  return new Response(renderBill(id, bill, await paidCount(id, bill.people)), { headers: HEADERS });
}
