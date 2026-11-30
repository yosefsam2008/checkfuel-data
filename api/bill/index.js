// POST /api/bill  {from, to, km, roundTrip, total, toll, people, replaces?: {id, key}}
//   -> {id, url, key, perPerson, payers}    (the app, when sharing a split; `key` stays in the app, for replacing)
// GET  /api/bill?ids=a,b,c -> {paid: {a: 1}, names: {a: ['דנה']}}   (the app's history: who paid)
import { fail, json, limited, preflight } from '../_lib.js';
import { isBillId, newId, newKey, paidCount, paidNames, parseBill, replaceBill, saveBill } from '../_bill.js';

export const OPTIONS = preflight;
const PAGE = 'https://checkfuel-data.vercel.app/t/';

export async function POST(req) {
  if (limited(req)) return fail('rate_limited', 'Too many requests, try again in a minute', 429);
  let body;
  try {
    body = await req.json();
  } catch {
    return fail('bad_json', 'Body must be JSON', 400);
  }
  const bill = parseBill(body);
  if (!bill) return fail('bad_request', 'total, km and people (2-8) are required', 400);
  const key = newKey();
  // a second try covers the (astronomically rare) id collision; SET NX never overwrites
  for (let i = 0; i < 2; i++) {
    const id = newId();
    if (!(await saveBill(id, { ...bill, key }))) continue;
    // a wrong or stale key just means a fresh bill: the old one stays as it was
    if (isBillId(body?.replaces?.id)) await replaceBill(body.replaces.id, body.replaces.key, id);
    return json({ id, url: PAGE + id, key, perPerson: bill.perPerson, payers: bill.people - 1 });
  }
  return fail('storage', 'Bills are unavailable right now', 503);
}

export async function GET(req) {
  if (limited(req)) return fail('rate_limited', 'Too many requests, try again in a minute', 429);
  const ids = (new URL(req.url).searchParams.get('ids') ?? '').split(',').filter(isBillId).slice(0, 30);
  if (!ids.length) return fail('bad_ids', 'ids missing or malformed', 400);
  const [counts, names] = await Promise.all([Promise.all(ids.map((id) => paidCount(id))), Promise.all(ids.map((id) => paidNames(id)))]);
  return json({ paid: Object.fromEntries(ids.map((id, i) => [id, counts[i]])), names: Object.fromEntries(ids.map((id, i) => [id, names[i]])) });
}
