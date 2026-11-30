// node --test test/   (no network: KV is faked in memory)
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.UPSTASH_REDIS_REST_URL = 'https://kv.test';
process.env.UPSTASH_REDIS_REST_TOKEN = 't';
const { POST: create, GET: status } = await import('../api/bill/index.js');
const { POST: markPaid } = await import('../api/bill/paid.js');
const { GET: billPage, statusText } = await import('../api/t.js');
const { parseBill, isBillId, newId } = await import('../api/_bill.js');

// a tiny Redis: strings with SET NX, and sets
let kv, kvDown;
globalThis.fetch = async (url, init = {}) => {
  if (kvDown) throw new Error('kv down');
  const [cmd, key, ...args] = JSON.parse(init.body);
  const set = () => (kv.get(key) instanceof Set ? kv.get(key) : kv.set(key, new Set()).get(key));
  const result =
    cmd === 'SET' ? (args.includes('NX') && kv.has(key) ? null : (kv.set(key, args[0]), 'OK'))
    : cmd === 'GET' ? (kv.get(key) ?? null)
    : cmd === 'SADD' ? (set().has(args[0]) ? 0 : (set().add(args[0]), 1))
    : cmd === 'SREM' ? (set().delete(args[0]) ? 1 : 0)
    : cmd === 'SCARD' ? (kv.get(key) instanceof Set ? kv.get(key).size : 0)
    : cmd === 'EXPIRE' ? 1
    : null;
  return Response.json({ result });
};
const reset = () => ((kv = new Map()), (kvDown = false));
let ip = 0;
const req = (url, body) =>
  new Request(`https://x${url}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { 'x-forwarded-for': `10.1.0.${++ip % 250}` } });
const TRIP = { from: 'כפר סבא', to: 'באר שבע', km: 113.4, roundTrip: false, total: 87.2, toll: 30.24, people: 3 };

test('parseBill: validates and rounds like the app', () => {
  const b = parseBill(TRIP, 1);
  assert.equal(b.perPerson, 29); // 87.2 / 3 = 29.07 -> nearest half
  assert.equal(b.km, 113);
  assert.equal(parseBill({ ...TRIP, people: 1 }), null, 'alone: nobody to pay');
  assert.equal(parseBill({ ...TRIP, people: 9 }), null);
  assert.equal(parseBill({ ...TRIP, total: -1 }), null);
  assert.equal(parseBill({ ...TRIP, km: '113' }), null, 'numbers only');
  assert.equal(parseBill({ ...TRIP, from: 'x'.repeat(200) }).from.length, 60);
  assert.equal(parseBill({ ...TRIP, from: undefined, to: undefined }).from, '', 'manual distance has no places');
});

test('ids: 10 chars from the safe alphabet', () => {
  for (let i = 0; i < 200; i++) assert.ok(isBillId(newId()));
  assert.equal(isBillId('../../etc'), false);
  assert.equal(isBillId('abcdefghiO'), false, 'no look-alike letters');
});

test('create -> page -> mark paid -> status', async () => {
  reset();
  const r = await create(req('/api/bill', TRIP));
  assert.equal(r.status, 200);
  const { id, url, payers } = await r.json();
  assert.ok(isBillId(id));
  assert.equal(url, `https://checkfuel-data.vercel.app/t/${id}`);
  assert.equal(payers, 2);

  const html = await (await billPage(req(`/api/t?id=${id}`))).text();
  assert.ok(html.includes('כפר סבא ← באר שבע') && html.includes('כולל כביש 6') && html.includes('29'));
  assert.ok(html.includes('og:title') && html.includes('₪29 לכל אחד'));

  const tap = (token, paid) => markPaid(req('/api/bill/paid', { id, token, paid })).then((x) => x.json());
  assert.deepEqual(await tap('token-aaaa-1', true), { paid: 1 });
  assert.deepEqual(await tap('token-aaaa-1', true), { paid: 1 }, 'a second tap from the same browser does not count twice');
  assert.deepEqual(await tap('token-bbbb-2', true), { paid: 2 });
  assert.deepEqual(await tap('token-cccc-3', true), { paid: 2 }, 'never more than the passengers');
  assert.deepEqual(await tap('token-bbbb-2', false), { paid: 2 });
  assert.deepEqual(await tap('token-cccc-3', false), { paid: 1 });

  const s = await (await status(req(`/api/bill?ids=${id},bad!,${newId()}`))).json();
  assert.equal(s.paid[id], 1);
  assert.equal(Object.keys(s.paid).length, 2, 'malformed ids are dropped, unknown ones count 0');
});

test('page: escapes what the user typed, and an unknown bill is a friendly 404', async () => {
  reset();
  const { id } = await (await create(req('/api/bill', { ...TRIP, from: '<script>alert(1)</script>', to: '"x" & y' }))).json();
  const html = await (await billPage(req(`/api/t?id=${id}`))).text();
  assert.ok(!html.includes('<script>alert'), 'no injected script');
  assert.ok(html.includes('&lt;script&gt;') && html.includes('&quot;x&quot; &amp; y'));
  const r = await billPage(req(`/api/t?id=${newId()}`));
  assert.equal(r.status, 404);
  assert.ok((await r.text()).includes('כבר לא פעיל'));
  assert.equal((await billPage(req('/api/t?id=<x>'))).status, 404);
});

test('errors: bad input 400, no storage 503, unknown bill 404', async () => {
  reset();
  assert.equal((await create(req('/api/bill', { total: 10 }))).status, 400);
  assert.equal((await markPaid(req('/api/bill/paid', { id: newId(), token: 'token-aaaa-1', paid: true }))).status, 404);
  assert.equal((await markPaid(req('/api/bill/paid', { id: 'x', token: 'y', paid: 1 }))).status, 400);
  kvDown = true;
  assert.equal((await create(req('/api/bill', TRIP))).status, 503, 'the app then shares without a bill');
});

test('status text', () => {
  assert.equal(statusText(0, 2), 'עוד אף אחד מ־2 הנוסעים לא סימן ששילם');
  assert.equal(statusText(1, 2), '1 מתוך 2 כבר שילמו');
  assert.equal(statusText(2, 2), 'כולם שילמו. תודה!');
});
