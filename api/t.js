// GET /t/<id> (rewritten to /api/t?id=<id>): the passenger's page for a shared trip bill.
// Built around one thing: the car, drawn from above, with a seat for everyone in the ride. The driver sits at the wheel;
// a passenger's seat turns green (with their initial) when they mark "שילמתי"; when every seat is green the headlights
// come on. The amount sits above it in the app's dark panel, the Bit button stays under the thumb in a bottom bar.
// Server-rendered so chat previews show the sum; the car, the live count and the buttons come from the script below.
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

// The app's palette (constants/colors.ts) and font, light and dark. Rubik is subset to Hebrew + Latin (public/fonts).
const CSS = `
@font-face{font-family:Rubik;src:url(/fonts/rubik-400.woff2) format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:Rubik;src:url(/fonts/rubik-500.woff2) format('woff2');font-weight:500;font-display:swap}
@font-face{font-family:Rubik;src:url(/fonts/rubik-700.woff2) format('woff2');font-weight:700;font-display:swap}
@font-face{font-family:Rubik;src:url(/fonts/rubik-800.woff2) format('woff2');font-weight:800;font-display:swap}
:root{color-scheme:light dark;
 --bg:#F3F5F1;--surface:#FFFFFF;--text:#0B1410;--muted:#5B6660;--line:#E2E7E1;--panel:#0B1410;--panelMuted:#9FB0A6;
 --accent:#40D63C;--green:#0A7A43;--onAccent:#0B1410;
 --body:#FFFFFF;--stroke:#0B1410;--glass:#DCE5E0;--floor:#EEF1EC;--free:#E5EAE3;--wait:#AAB5AE;--tyre:#0B1410;--lamp:#E2E7E1;--beam:#FFE58A}
@media (prefers-color-scheme:dark){:root{
 --bg:#0B1410;--surface:#131D18;--text:#EEF3EF;--muted:#9FB0A6;--line:#24322B;--panel:#17231D;--panelMuted:#9FB0A6;
 --green:#5BE157;--body:#131D18;--stroke:#C9D4CD;--glass:#2A3A31;--floor:#18241E;--free:#1F2C25;--wait:#5D6B63;--tyre:#000;--lamp:#2A3A31;--beam:#FFE58A}}
*{box-sizing:border-box;margin:0}
html{-webkit-text-size-adjust:100%}
body{background:var(--bg);color:var(--text);font:400 15px/1.5 Rubik,system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
.wrap{max-width:440px;margin:0 auto;padding:16px 20px calc(118px + env(safe-area-inset-bottom))}
.num{font-variant-numeric:tabular-nums}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.top{display:flex;justify-content:space-between;align-items:center;padding-bottom:22px}
.logo{direction:ltr;font-size:20px;font-weight:500;letter-spacing:-.4px}
.logo b{font-weight:700;color:#22A321}
.date{font-size:13px;color:var(--muted)}
h1{font-size:30px;line-height:1.15;font-weight:800;letter-spacing:-.5px;text-wrap:balance}
.meta{color:var(--muted);margin-top:6px}

/* the amount: the app's dark result panel, digits that roll in once like the pump's counter */
.owe{background:var(--panel);color:#fff;border-radius:22px;padding:18px 20px 16px;margin-top:20px}
.owe p{color:var(--panelMuted);font-size:14px}
.amt{direction:ltr;display:flex;align-items:flex-end;justify-content:flex-end;font-weight:800;font-size:68px;line-height:1;height:70px;margin-top:4px}
.amt .sh{color:var(--accent);font-size:32px;font-weight:700;margin-right:2px;line-height:1.55}
.d{display:inline-block;height:1em;overflow:hidden}
.c{display:flex;flex-direction:column;transform:translateY(calc(var(--n) * -1em));transition:transform .7s cubic-bezier(.2,.8,.2,1) calc(var(--i) * 70ms)}
.c span{height:1em;line-height:1em}
.zero .c{transform:translateY(0);transition:none}
.owe .split{border-top:1px solid #1E2B24;margin-top:14px;padding-top:12px;font-size:14px}
.how{font-size:13px;color:var(--muted);margin-top:10px}

/* the car, from above */
.ride{margin-top:22px;display:flex;flex-direction:column;align-items:center;position:relative;z-index:0}
.owe,.how,h1,.meta{position:relative;z-index:1}
.ride svg{width:min(228px,60vw);height:auto;overflow:visible}
.shell{fill:var(--body);stroke:var(--stroke);stroke-width:2;stroke-linejoin:round}
.glass{fill:var(--glass)}
.floor{fill:var(--floor)}
.tyre{fill:var(--tyre)}
.lamp{fill:var(--lamp);transition:fill .5s}
.wheel{fill:var(--stroke)}
.beams{opacity:0;transition:opacity .8s .15s}
.all .beams{opacity:1}
.all .lamp{fill:var(--beam)}
.seat rect{transition:fill .3s}
.seat text{font:700 17px Rubik,system-ui,sans-serif;text-anchor:middle;dominant-baseline:central}
.seat.free rect{fill:var(--free)}
.seat.wait rect{fill:var(--body);stroke:var(--wait);stroke-width:1.6;stroke-dasharray:4 3.5}
.seat.paid rect{fill:var(--accent)}
.seat.paid text,.seat.paid path{fill:var(--onAccent);stroke:none}
.seat.paid path.tick{fill:none;stroke:var(--onAccent);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}
.seat.driver rect{fill:var(--stroke)}
.seat.driver text{fill:var(--body);font-size:11px;font-weight:500}
.pop{transform-box:fill-box;transform-origin:center;animation:pop .34s cubic-bezier(.2,.9,.3,1.3) both}
@keyframes pop{from{transform:scale(.4)}to{transform:scale(1)}}
.draw .shell{stroke-dasharray:1;animation:draw 1s cubic-bezier(.5,0,.2,1) both}
.draw .fade{animation:fade .45s .55s both}
@keyframes draw{from{stroke-dashoffset:1;fill-opacity:0}70%{fill-opacity:0}to{stroke-dashoffset:0;fill-opacity:1}}
@keyframes fade{from{opacity:0}}
.who{text-align:center;margin-top:16px;font-size:17px;font-weight:700;text-wrap:balance}
.left{text-align:center;color:var(--muted);margin-top:2px}

/* "שילמתי" */
.mark{background:var(--surface);border:1px solid var(--line);border-radius:22px;padding:18px;margin-top:30px;display:flex;flex-direction:column;gap:12px}
.mark h2{font-size:17px;font-weight:700}
.mark p{font-size:14px;color:var(--muted);margin-top:2px}
.name{height:52px;border-radius:14px;border:1px solid var(--line);background:var(--bg);padding:0 16px;font:400 16px Rubik,system-ui,sans-serif;color:var(--text);width:100%}
.mark [hidden]{display:none}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:54px;border-radius:16px;font:700 17px Rubik,system-ui,sans-serif;text-decoration:none;color:var(--text);background:var(--surface);border:1px solid var(--line);width:100%;cursor:pointer;transition:transform .1s}
.btn:active{transform:scale(.98)}
.btn:focus-visible,.name:focus-visible,.undo:focus-visible,.about a:focus-visible{outline:3px solid #22A321;outline-offset:2px}
.btn.solid{background:var(--text);border-color:var(--text);color:var(--bg)}
.btn.bit{background:var(--accent);border-color:var(--accent);color:var(--onAccent);flex:1;height:56px;font-size:18px}
.btn.pb{width:auto;padding:0 18px;height:56px;font-size:15px}
.undo{background:none;border:0;font:500 14px Rubik,system-ui,sans-serif;color:var(--green);text-decoration:underline;cursor:pointer;padding:8px;align-self:center}
.done h2{color:var(--green)}

/* the pay bar: under the thumb until this passenger (or everyone) has paid */
.dock{position:fixed;inset-inline:0;bottom:0;background:var(--surface);border-top:1px solid var(--line);padding:12px 20px calc(12px + env(safe-area-inset-bottom));transition:transform .35s cubic-bezier(.2,.8,.2,1)}
.dock div{max-width:400px;margin:0 auto;display:flex;gap:10px}
.dock.away{transform:translateY(110%)}

.about{margin-top:36px;padding-top:20px;border-top:1px solid var(--line);display:flex;align-items:center;gap:16px}
.about div{flex:1}
.about b{display:block;font-weight:700}
.about span{font-size:13px;color:var(--muted)}
.about a{flex:none;height:42px;padding:0 18px;border-radius:999px;border:1px solid var(--line);color:var(--text);font-weight:700;font-size:14px;display:flex;align-items:center;text-decoration:none}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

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

function page({ title, description, body, data, dock = '' }) {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="theme-color" content="#F3F5F1" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0B1410" media="(prefers-color-scheme: dark)">
<title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="CheckFuel">
<link rel="preload" href="/fonts/rubik-800.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style></head><body><main class="wrap">
${body}
<section class="about"><div><b>חושב ב־CheckFuel</b><span>כמה תעלה כל נסיעה לפי הרכב שלכם, ואיך מתחלקים בלחיצה.</span></div><a href="${STORE}">להורדה בחינם</a></section>
</main>${dock}${data ? `<script type="application/json" id="d">${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script>${SCRIPT}</script>` : ''}</body></html>`;
}

// Browser side: the app links per platform; the car; "שילמתי" (one random token and the typed name per browser, kept in
// localStorage for every bill; whether this browser marked this bill comes from the server); the live count every 15s
// while the page is on screen; the counter's roll and the car's outline on first paint.
const SCRIPT = `(function(){
var D=JSON.parse(document.getElementById('d').textContent),A=${JSON.stringify(APPS)};
var still=matchMedia('(prefers-reduced-motion: reduce)').matches;
var ua=navigator.userAgent,android=/Android/i.test(ua),ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/.test(ua)&&'ontouchend' in document);
Object.keys(A).forEach(function(k){
  var a=A[k],el=document.getElementById(k),play='https://play.google.com/store/apps/details?id='+a.pkg;
  if(android){el.href='intent://#Intent;scheme='+a.scheme+';package='+a.pkg+';S.browser_fallback_url='+encodeURIComponent(play)+';end';return}
  if(!ios){el.href=play;el.target='_blank';return}
  el.href=k==='bit'?'bit://':a.ios;
  if(k==='bit')el.addEventListener('click',function(){var t=Date.now();setTimeout(function(){if(!document.hidden&&Date.now()-t<3000)location.href=a.ios},1600)});
});
var amt=document.getElementById('amt');
if(!still){amt.classList.add('zero');requestAnimationFrame(function(){requestAnimationFrame(function(){amt.classList.remove('zero')})})}

var me={token:'',paid:false,name:''};
try{me.token=localStorage.getItem('cf-token')||'';me.name=localStorage.getItem('cf-name')||''}catch(e){}
if(!/^[A-Za-z0-9-]{8,64}$/.test(me.token)){me.token=crypto.randomUUID?crypto.randomUUID():'t'+Date.now()+Math.random().toString(36).slice(2,12);try{localStorage.setItem('cf-token',me.token)}catch(e){}}
var $=function(id){return document.getElementById(id)},ride=$('ride'),who=$('who'),left=$('left'),st=$('status'),inp=$('name'),btn=$('paid'),undo=$('undo'),box=$('mark'),title=$('mtitle'),sub=$('msub'),dock=$('dock');
var state={n:D.paid,names:D.names},shown=-1,busy=false,people=D.payers+1;
inp.value=me.name;

// the car: 5 seats, or 8 for more than 5 people; seats fill in order: driver, front passenger, then each row right, left, middle
var rows=people<=5?2:3,FY=146,GAP=58,LAST=FY+GAP*(rows-1),H=LAST+116;
var POS=[[50,FY],[130,FY]];for(var r=1;r<rows;r++){var y=FY+GAP*r;POS.push([136,y],[44,y],[90,y])}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function carSvg(n,names,first){
  var s='<svg viewBox="0 -4 220 '+(H+4)+'" aria-hidden="true">'
  +'<defs><linearGradient id="beam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="var(--beam)" stop-opacity=".55"/><stop offset="1" stop-color="var(--beam)" stop-opacity="0"/></linearGradient></defs>'
  +'<g class="beams"><path d="M46 20 76 20 98 -96 4 -96Z" fill="url(#beam)"/><path d="M144 20 174 20 216 -96 122 -96Z" fill="url(#beam)"/></g>'
  +'<rect class="tyre fade" x="21" y="52" width="10" height="40" rx="4"/><rect class="tyre fade" x="189" y="52" width="10" height="40" rx="4"/>'
  +'<rect class="tyre fade" x="21" y="'+(H-104)+'" width="10" height="40" rx="4"/><rect class="tyre fade" x="189" y="'+(H-104)+'" width="10" height="40" rx="4"/>'
  +'<rect class="shell" pathLength="1" x="15" y="124" width="17" height="12" rx="5"/><rect class="shell" pathLength="1" x="188" y="124" width="17" height="12" rx="5"/>'
  +'<path class="shell" pathLength="1" d="M30 52C30 26 44 14 74 14H146C176 14 190 26 190 52V'+(H-40)+'C190 '+(H-14)+' 176 '+(H-4)+' 146 '+(H-4)+'H74C44 '+(H-4)+' 30 '+(H-14)+' 30 '+(H-40)+'Z"/>'
  +'<rect class="lamp fade" x="46" y="20" width="30" height="6" rx="3"/><rect class="lamp fade" x="144" y="20" width="30" height="6" rx="3"/>'
  +'<path class="glass fade" d="M42 124C70 98 150 98 178 124L170 132C148 112 72 112 50 132Z"/>'
  +'<path class="glass fade" d="M48 '+(LAST+58)+'C72 '+(LAST+70)+' 148 '+(LAST+70)+' 172 '+(LAST+58)+'L178 '+(LAST+66)+'C152 '+(LAST+84)+' 68 '+(LAST+84)+' 42 '+(LAST+66)+'Z"/>'
  +'<rect class="wheel fade" x="56" y="137" width="28" height="5" rx="2.5"/>';
  for(var i=0;i<POS.length;i++){
    var p=POS[i],cls,inner='';
    if(i===0){cls='driver';inner='<text x="20" y="20">נהג</text>'}
    else if(i>=people)cls='free';
    else if(i<=n){var nm=(names[i-1]||'').trim();cls='paid';inner=nm?'<text x="20" y="20">'+esc(nm.charAt(0))+'</text>':'<path class="tick" d="M13 20.5l5 4.5 9.5-10"/>'}
    else cls='wait';
    var pop=(first&&!still&&i<people)?' style="animation-delay:'+(.5+i*.07)+'s"':(!first&&cls==='paid'&&i>shown)?'':null;
    s+='<g transform="translate('+p[0]+' '+p[1]+')"><g class="seat '+cls+(pop!==null?' pop':'')+'"'+(pop||'')+'><rect width="40" height="40" rx="12"/>'+inner+'</g></g>';
  }
  return s+'</svg>';
}
function joinHe(list){return list.length<2?list.join(''):list.slice(0,-1).join(', ')+' ו'+list[list.length-1]}
function payersOf(n,names){var named=names.filter(Boolean).slice(0,n),rest=n-named.length,parts=named.slice();if(rest)parts.push(named.length?(rest===1?'עוד אחד':'עוד '+rest):(rest===1?'נוסע אחד':rest+' נוסעים'));return joinHe(parts)}
function whoText(n,names){
  if(n>=D.payers)return 'כולם שילמו. נסיעה טובה!';
  if(n===0)return D.payers===1?'הנוסע עוד לא סימן ששילם':'אף אחד מ־'+D.payers+' הנוסעים עוד לא סימן ששילם';
  return 'כבר שילמו: '+payersOf(n,names);
}
function label(n){return n>=D.payers?'כולם שילמו. תודה!':n===0?(D.payers===1?'עוד לא סומן תשלום':'עוד אף אחד מ־'+D.payers+' הנוסעים לא סימן ששילם'):n+' מתוך '+D.payers+' כבר שילמו'}
function draw(first){
  var n=Math.min(state.n,D.payers),names=(state.names||[]).slice(0,n);
  ride.innerHTML=carSvg(n,names,first);
  if(first&&!still)ride.classList.add('draw');
  ride.classList.toggle('all',n>=D.payers);
  who.textContent=whoText(n,names);
  var w=D.payers-n;left.textContent=n>=D.payers?(names.some(Boolean)?payersOf(n,names):''):n===0?'':w===1?'מחכים לעוד נוסע אחד':'מחכים לעוד '+w+' נוסעים';
  st.textContent=label(n);shown=n;
  dock.classList.toggle('away',me.paid||n>=D.payers);
}
function renderMe(){
  inp.hidden=me.paid;undo.hidden=!me.paid;btn.hidden=me.paid;box.classList.toggle('done',me.paid);
  title.textContent=me.paid?(me.name?'תודה, '+me.name+'. המושב שלך ירוק':'תודה. המושב שלך ירוק'):'העברת לנהג?';
  sub.textContent=me.paid?'הנהג רואה את זה אצלו באפליקציה':'סמנו כאן, והמושב שלכם ברכב יהפוך לירוק';
}
draw(true);renderMe();
setTimeout(function(){ride.classList.remove('draw')},1600); // later redraws (a new payer) pop only the new seat
fetch('/api/bill/paid?id='+D.id+'&token='+encodeURIComponent(me.token)).then(function(r){return r.json()}).then(function(j){me.paid=!!j.mine;renderMe();dock.classList.toggle('away',me.paid||state.n>=D.payers)}).catch(function(){});

function send(next){
  if(busy)return;busy=true;var name=inp.value.replace(/\\s+/g,' ').trim().slice(0,20);
  if(next&&name){me.name=name;try{localStorage.setItem('cf-name',name)}catch(e){}}
  fetch('/api/bill/paid',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:D.id,token:me.token,paid:next,name:next?name:''})})
  .then(function(r){return r.ok?r.json():Promise.reject(r.status)})
  .then(function(j){me.paid=next;state={n:j.paid,names:j.names||[]};if(navigator.vibrate&&next)navigator.vibrate(18);renderMe();draw(false)})
  .catch(function(){sub.textContent='לא הצלחנו לשמור. בדקו את החיבור ונסו שוב'})
  .then(function(){busy=false});
}
btn.addEventListener('click',function(){send(true)});
undo.addEventListener('click',function(){send(false)});

// live: the count and names every 15s while the page is on screen (and on coming back to it), until everyone paid
function refresh(){if(state.n>=D.payers||document.hidden)return;fetch('/api/bill?ids='+D.id).then(function(r){return r.json()}).then(function(j){var n=j.paid&&j.paid[D.id];if(typeof n==='number'&&(n!==state.n||(j.names&&j.names[D.id]||[]).join()!==(state.names||[]).join())){state={n:n,names:j.names&&j.names[D.id]||[]};draw(false)}}).catch(function(){})}
setInterval(refresh,15000);document.addEventListener('visibilitychange',refresh);
})()`;

const dateIL = (t) => new Date(t).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });

export function renderBill(id, bill, paid, names = []) {
  const payers = bill.people - 1;
  const hasRoute = bill.from && bill.to;
  const route = hasRoute ? `${esc(bill.from)} ← ${esc(bill.to)}` : 'חשבון הדלק של הנסיעה';
  const meta = `${ltr(money(bill.km))} ק״מ${bill.roundTrip ? ', הלוך-חזור' : ''}`;
  const shekel = (n) => ltr(`₪${money(n)}`);
  const total = Math.round(bill.total);
  const toll = Math.round(bill.toll || 0);
  const each = money(bill.perPerson);
  return page({
    title: `₪${each} לכל אחד, ${hasRoute ? `${bill.from} ← ${bill.to}` : 'חשבון נסיעה'}`,
    description: 'החשבון של הנסיעה. לחצו לתשלום לנהג בביט או בפייבוקס.',
    data: { id, payers, paid, names },
    body: `<header class="top"><span class="logo" aria-label="CheckFuel">Check<b>fuel</b></span><span class="date num">${ltr(bill.createdAt ? dateIL(bill.createdAt) : '')}</span></header>
<h1>${route}</h1><p class="meta">${meta}</p>
<section class="owe" aria-label="הסכום לתשלום"><p>כל אחד מעביר לנהג</p>
<div class="amt num" id="amt" aria-label="${each} שקלים"><span class="sh" aria-hidden="true">₪</span><span aria-hidden="true" style="display:flex">${counter(bill.perPerson)}</span></div>
<p class="split num">${shekel(total)} לכל הנסיעה${toll ? `, מזה ${shekel(toll)} בכביש 6` : ''}<br>מתחלק בין ${bill.people} אנשים, כולל הנהג</p></section>
<p class="how">בביט או בפייבוקס: בוחרים את הנהג ומקלידים ${ltr(`₪${each}`)}</p>
<section class="ride" aria-label="מי כבר שילם"><div id="ride"></div>
<p class="who" id="who">${statusText(paid, payers)}</p><p class="left" id="left"></p>
<p id="status" class="sr" aria-live="polite">${statusText(paid, payers)}</p></section>
<section class="mark" id="mark" aria-labelledby="mtitle"><div><h2 id="mtitle">העברת לנהג?</h2><p id="msub">סמנו כאן, והמושב שלכם ברכב יהפוך לירוק</p></div>
<input class="name" id="name" maxlength="20" autocomplete="given-name" placeholder="השם שלך (לא חובה)" aria-label="השם שלך, לא חובה">
<button class="btn solid" id="paid" type="button">שילמתי</button>
<button class="undo" id="undo" type="button" hidden>בעצם עוד לא העברתי</button></section>`,
    dock: `<nav class="dock" id="dock" aria-label="תשלום"><div><a class="btn bit" id="bit" href="#">לתשלום בביט</a><a class="btn pb" id="paybox" href="#">פייבוקס</a></div></nav>`,
  });
}

const gone = () =>
  page({
    title: 'החשבון כבר לא פעיל, CheckFuel',
    description: 'קישורי תשלום של CheckFuel פעילים 30 יום.',
    body: `<header class="top"><span class="logo" aria-label="CheckFuel">Check<b>fuel</b></span></header>
<h1>החשבון הזה כבר לא פעיל</h1><p class="meta">קישורי תשלום פעילים 30 יום מהנסיעה. אם עוד צריך להעביר, אפשר לבקש מהנהג את הסכום.</p>`,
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
