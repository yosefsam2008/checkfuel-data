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

/** marks or unmarks one browser's token; returns the new count, or null when KV failed */
export async function setPaid(id, token, paid, people) {
  const r = await kv([paid ? 'SADD' : 'SREM', paidKey(id), token]);
  if (r == null) return null;
  if (paid) await kv(['EXPIRE', paidKey(id), TTL]); // the set lives as long as the bill, give or take a day
  return paidCount(id, people);
}
