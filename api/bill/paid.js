// POST /api/bill/paid  {id, token, paid}  -> {paid: <count>}    (the passenger page's "שילמתי" button)
// token: a random id the page keeps in the passenger's browser, so a second tap undoes instead of counting twice.
import { fail, isToken, json, limited, preflight } from '../_lib.js';
import { isBillId, loadBill, setPaid } from '../_bill.js';

export const OPTIONS = preflight;

export async function POST(req) {
  if (limited(req)) return fail('rate_limited', 'Too many requests, try again in a minute', 429);
  let body;
  try {
    body = await req.json();
  } catch {
    return fail('bad_json', 'Body must be JSON', 400);
  }
  const { id, token, paid } = body ?? {};
  if (!isBillId(id) || !isToken(token) || typeof paid !== 'boolean') return fail('bad_request', 'id, token and paid are required', 400);
  const bill = await loadBill(id);
  if (!bill) return fail('not_found', 'This bill has expired or never existed', 404);
  const count = await setPaid(id, token, paid, bill.people);
  return count == null ? fail('storage', 'Could not save, try again', 503) : json({ paid: count });
}
