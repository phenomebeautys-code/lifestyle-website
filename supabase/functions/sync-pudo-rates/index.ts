/**
 * sync-pudo-rates: refreshes pudo_rates.locker_fee / door_fee from Pudo's live rate API.
 *
 * Pudo prices are national (same price to any locker or address), VAT included; the door price
 * includes the month's fuel surcharge. Runs daily from pg_cron; also callable by hand.
 *
 * Safety: the table is only changed when Pudo returns all five boxes for both services, every
 * price is a sensible number, and no price moves by more than half or more than doubles. Otherwise
 * nothing changes and the reason is returned (and logged). Checkout keeps working on the stored
 * prices either way. Scheduler secret or service role only.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
// @ts-ignore plain JS module shared with tests
import { planRateUpdate } from '../_shared/pudo-rates.mjs';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PUDO_KEY = Deno.env.get('PUDO_API_KEY') ?? '';
const RATES = 'https://api-pudo.co.za/api/v1/locker-rates-new';

// Any locker and any address give the same national price; these are fixed samples.
const FROM = { terminal_id: 'CG1014' };
const TO_LOCKER = { terminal_id: 'RVM00479' };
const TO_DOOR = { type: 'residential', street_address: 'Main Road', local_area: 'Claremont', city: 'Cape Town', zone: 'Western Cape', code: '7708', country: 'ZA', lat: -33.9806, lng: 18.4653 };

const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function fetchRates(delivery: unknown) {
  const res = await fetch(RATES, {
    method: 'POST',
    headers: { Authorization: `Bearer ${PUDO_KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ collection_address: FROM, delivery_address: delivery }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body?.rates)) throw new Error(`Pudo rates ${res.status}`);
  return body.rates;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const service = req.headers.get('authorization') === `Bearer ${SERVICE_KEY}`;
  const { data: s } = await db.from('shop_settings').select('value').eq('key', 'reconcile_cron_secret').maybeSingle();
  if (!service && !sameSecret(req.headers.get('x-cron-secret') ?? '', typeof s?.value?.secret === 'string' ? s.value.secret : '')) return json({ error: 'Forbidden' }, 403);
  if (!PUDO_KEY) return json({ ok: false, reason: 'PUDO_API_KEY not set' });

  let locker, door;
  try {
    [locker, door] = await Promise.all([fetchRates(TO_LOCKER), fetchRates(TO_DOOR)]);
  } catch (err) {
    console.error('[sync-pudo-rates] fetch failed:', String(err));
    return json({ ok: false, reason: 'Pudo did not answer', detail: String(err) });
  }

  const { data: current, error } = await db.from('pudo_rates').select('box_size, locker_fee, door_fee');
  if (error || !current?.length) return json({ ok: false, reason: 'Could not read pudo_rates' }, 500);

  const plan = planRateUpdate(current, locker, door);
  if (!plan.ok) {
    console.error('[sync-pudo-rates] not applied:', plan.reason);
    return json(plan);
  }
  const now = new Date().toISOString();
  for (const c of plan.changes) {
    const { error: upErr } = await db.from('pudo_rates').update({ locker_fee: c.locker_fee, door_fee: c.door_fee, updated_at: now }).eq('box_size', c.box_size);
    if (upErr) return json({ ok: false, reason: 'Update failed', box: c.box_size }, 500);
  }
  if (plan.changes.length) console.log('[sync-pudo-rates] updated:', JSON.stringify(plan.changes));
  return json({ ok: true, changed: plan.changes, prices: plan.prices });
});
