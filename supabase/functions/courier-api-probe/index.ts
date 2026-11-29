/**
 * courier-api-probe (temporary, read-only)
 * Checks what The Courier Guy portal API (api.portal.thecourierguy.co.za) returns: pickup points near
 * Cape Town, and rates for a 2-bag parcel locker-to-locker and locker-to-door. Uses TCG_API_KEY (a key
 * from the Courier Guy portal); PUDO_API_KEY is only used for api-pudo.co.za.
 * Books nothing, changes nothing. Scheduler secret or service role only. Personal data never returned.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// The Courier Guy portal API needs a key from the portal (Integrations > API keys), saved as TCG_API_KEY.
// The Pudo key (PUDO_API_KEY) is only accepted by api-pudo.co.za.
const PUDO_KEY = Deno.env.get('PUDO_API_KEY') ?? '';
const TCG_KEY = Deno.env.get('TCG_API_KEY') ?? '';
const TCG = 'https://api.portal.thecourierguy.co.za';

const json = (d: unknown, s = 200) => new Response(JSON.stringify(d, null, 1), { status: s, headers: { 'Content-Type': 'application/json' } });
const short = (t: string) => t.slice(0, 600);

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function call(url: string, init: RequestInit = {}) {
  const KEY = url.startsWith('https://api-pudo.co.za') ? PUDO_KEY : (TCG_KEY || PUDO_KEY);
  try {
    const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) } });
    const text = await res.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* plain text */ }
    return { status: res.status, body, text: body ? undefined : short(text) };
  } catch (err) { return { status: 0, error: String(err) }; }
}

// deno-lint-ignore no-explicit-any
function summariseRates(r: any) {
  const list = r?.body?.rates || r?.body?.data || (Array.isArray(r?.body) ? r.body : null);
  if (!Array.isArray(list)) return { status: r.status, raw: r.text ?? short(JSON.stringify(r.body ?? r.error ?? '')) };
  return {
    status: r.status,
    // deno-lint-ignore no-explicit-any
    options: list.map((x: any) => ({
      code: x.service_level?.code ?? x.service_level_code ?? x.code,
      name: x.service_level?.name ?? x.name,
      rate: x.rate, rate_excluding_vat: x.rate_excluding_vat, base_rate: x.base_rate?.charge ?? x.base_rate,
      // deno-lint-ignore no-explicit-any
      adjustments: (x.rate_adjustments || x.adjustments || []).map((a: any) => ({ name: a.name ?? a.type, charge: a.charge ?? a.value })),
      extras: Object.keys(x).filter(k => !['service_level', 'rate', 'rate_excluding_vat', 'base_rate', 'rate_adjustments'].includes(k)),
    })),
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const service = req.headers.get('authorization') === `Bearer ${SERVICE_KEY}`;
  const { data: s } = await db.from('shop_settings').select('value').eq('key', 'reconcile_cron_secret').maybeSingle();
  if (!service && !sameSecret(req.headers.get('x-cron-secret') ?? '', typeof s?.value?.secret === 'string' ? s.value.secret : '')) return json({ error: 'Forbidden' }, 403);
  if (!PUDO_KEY && !TCG_KEY) return json({ error: 'No API key set' }, 500);

  const out: Record<string, unknown> = { tcg_key_present: Boolean(TCG_KEY), pudo_key_present: Boolean(PUDO_KEY) };

  // 1. Pickup points near central Cape Town.
  const pp = await call(`${TCG}/pickup-points?lat=-33.9249&lng=18.4241&order_closest=true&type=locker&limit=5`);
  // deno-lint-ignore no-explicit-any
  const points = (pp.body as any)?.pickup_points ?? [];
  // deno-lint-ignore no-explicit-any
  out.pickup_points = { status: pp.status, count: (pp.body as any)?.count, first: points.slice(0, 3).map((p: any) => ({ id: p.pickup_point_id ?? p.id, provider: p.pickup_point_provider ?? p.provider, name: p.name, type: p.type })), error: pp.text ?? (pp.status >= 400 ? pp.body : undefined) };

  // Parcel: two 500g bags, flat, side by side (stored footprint), 1.12 kg.
  const parcel = { submitted_length_cm: 46, submitted_width_cm: 12.5, submitted_height_cm: 7.7, submitted_weight_kg: 1.12 };
  const today = new Date().toISOString().slice(0, 10);
  // deno-lint-ignore no-explicit-any
  const from: any = points[0], to: any = points[1];
  if (from) {
    const fromId = from.pickup_point_id ?? from.id, fromProv = from.pickup_point_provider ?? from.provider;
    // 2. Locker to locker.
    if (to) {
      const l2l = await call(`${TCG}/v3/rates`, { method: 'POST', body: JSON.stringify({
        collection_pickup_point_id: fromId, collection_pickup_point_provider: fromProv,
        delivery_pickup_point_id: to.pickup_point_id ?? to.id, delivery_pickup_point_provider: to.pickup_point_provider ?? to.provider,
        parcels: [parcel], collection_min_date: today, delivery_min_date: today }) });
      out.rates_locker_to_locker = summariseRates(l2l);
    }
    // 3. Locker to door: Aleah's delivery address (only the city is reported back).
    const { data: order } = await db.from('shop_orders').select('delivery_meta').eq('id', '4e8ea92c-bcc7-4e84-8435-8f583806d33a').maybeSingle();
    // deno-lint-ignore no-explicit-any
    const m: any = order?.delivery_meta || {};
    const l2d = await call(`${TCG}/v3/rates`, { method: 'POST', body: JSON.stringify({
      collection_pickup_point_id: fromId, collection_pickup_point_provider: fromProv,
      delivery_address: { type: 'residential', street_address: m.street, local_area: m.suburb, city: m.city, zone: m.province, code: m.postal, country: 'ZA' },
      parcels: [parcel], collection_min_date: today, delivery_min_date: today }) });
    out.rates_locker_to_door = { delivery_city: m.city, ...summariseRates(l2d) };
  }

  // 4. Plain door-to-door rates (no pickup points) as a fallback check of the rates endpoint.
  const d2d = await call(`${TCG}/v3/rates`, { method: 'POST', body: JSON.stringify({
    collection_address: { type: 'business', street_address: 'Adderley Street', local_area: 'Cape Town City Centre', city: 'Cape Town', zone: 'Western Cape', code: '8001', country: 'ZA' },
    delivery_address: { type: 'residential', street_address: 'Main Road', local_area: 'Claremont', city: 'Cape Town', zone: 'Western Cape', code: '7708', country: 'ZA' },
    parcels: [parcel], collection_min_date: today, delivery_min_date: today }) });
  out.rates_door_to_door_sample = summariseRates(d2d);

  return json(out);
});
