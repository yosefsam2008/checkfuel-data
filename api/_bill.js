// Trip bills ("חשבון נסיעה"): the driver's app creates one when sharing a split; passengers open /t/<id>, pay the
// driver in Bit or PayBox, and tap "שילמתי". No money passes through here and nothing identifies a person: a bill is
// the route names, the amounts and a set of anonymous per-browser tokens. Everything expires after 30 days.
import { kv } from './_lib.js';

export const TTL = 30 * 24 * 3600;
export const MAX_PEOPLE = 8;
const ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // no look-alikes (0/O, 1/l/I)
export const isBillId = (id) => typeof id === 'string' && /^[A-HJ-NP-Za-km-z2-9]{10}$/.test(id);

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => ID_CHARS[b % ID_CHARS.length]).join(''); // 57^10: not guessable, not listable
}

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const place = (v) => (typeof v === 'string' ? v.trim().slice(0, 60) : '');

/** the app's POST body -> a bill, or null when anything is off */
export function parseBill(body, now = Date.now()) {
  const total = num(body?.total, 0.5, 100_000);
  const km = num(body?.km, 0.1, 10_000);
  const toll = num(body?.toll ?? 0, 0, 2000);
  const people = Number.isInteger(body?.people) && body.people >= 2 && body.people <= MAX_PEOPLE ? body.people : null;
  if (total == null || km == null || toll == null || people == null) return null;
  return {
    v: 1,
    from: place(body.from),
    to: place(body.to),
    km: Math.round(km),
    roundTrip: body.roundTrip === true,
    total: Math.round(total * 100) / 100,
    toll: Math.round(toll * 100) / 100,
    people,
    perPerson: Math.round((total / people) * 2) / 2, // same rounding as the app (roundHalf)
    createdAt: now,
  };
}

const billKey = (id) => `bill:${id}`;
const paidKey = (id) => `bill:${id}:paid`;
const namesKey = (id) => `bill:${id}:names`; // token -> the first name the passenger typed next to "שילמתי"

/** a passenger's name as typed: trimmed, one line, at most 20 characters; '' when none */
export const cleanName = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 20) : '');

/** the driver's app keeps this to update its own bill later; never shown on the page */
export const newKey = () => newId() + newId();

/** stored -> true; no KV configured or KV down -> false */
export const saveBill = async (id, bill) => (await kv(['SET', billKey(id), JSON.stringify(bill), 'EX', TTL, 'NX'])) === 'OK';

export async function loadBill(id) {
  const raw = await kv(['GET', billKey(id)]);
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** how many passengers marked "שילמתי" (the driver is one of `people`, so at most people - 1 count) */
export async function paidCount(id, people = MAX_PEOPLE) {
  const n = Number(await kv(['SCARD', paidKey(id)])) || 0;
  return Math.min(n, people - 1);
}

/** the names of those who marked "שילמתי" and typed one (in hash order, not by when they paid) */
export async function paidNames(id) {
  const r = await kv(['HVALS', namesKey(id)]);
  return Array.isArray(r) ? r.filter((n) => typeof n === 'string' && n).slice(0, MAX_PEOPLE) : [];
}

export const isMine = async (id, token) => Number(await kv(['SISMEMBER', paidKey(id), token])) === 1;

/** marks or unmarks one browser's token (with its name); returns the new count, or null when KV failed */
export async function setPaid(id, token, paid, people, name = '') {
  const r = await kv([paid ? 'SADD' : 'SREM', paidKey(id), token]);
  if (r == null) return null;
  if (paid) {
    await kv(['EXPIRE', paidKey(id), TTL]); // the set lives as long as the bill, give or take a day
    if (name) await kv(['HSET', namesKey(id), token, name]);
    else await kv(['HDEL', namesKey(id), token]);
    await kv(['EXPIRE', namesKey(id), TTL]);
  } else await kv(['HDEL', namesKey(id), token]);
  return paidCount(id, people);
}

/** The driver re-shared with a change (more passengers, another route): whoever already marked "שילמתי" moves to the
 * new bill, and the old link forwards there. Only with the key the old bill was created with. */
export async function replaceBill(oldId, key, newId_) {
  const old = await loadBill(oldId);
  if (!old || typeof key !== 'string' || old.key !== key) return false;
  await kv(['SUNIONSTORE', paidKey(newId_), paidKey(oldId)]);
  await kv(['EXPIRE', paidKey(newId_), TTL]);
  const names = await kv(['HGETALL', namesKey(oldId)]); // [token, name, token, name, ...]
  if (Array.isArray(names) && names.length) {
    await kv(['HSET', namesKey(newId_), ...names]);
    await kv(['EXPIRE', namesKey(newId_), TTL]);
  }
  await kv(['SET', billKey(oldId), JSON.stringify({ ...old, replacedBy: newId_ }), 'KEEPTTL']);
  return true;
}
