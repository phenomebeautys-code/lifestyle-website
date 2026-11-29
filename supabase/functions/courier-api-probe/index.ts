/**
 * courier-api-probe (temporary, read-only)
 * Checks that the shop's stored PUDO_API_KEY can fetch live Pudo prices (api-pudo.co.za
 * /api/v1/locker-rates-new): locker to locker and locker to door, Cape Town sample route.
 * Books nothing, changes nothing. Scheduler secret or service role only. Never returns the key.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PUDO_KEY = Deno.env.get('PUDO_API_KEY') ?? '';
const RATES = 'https://api-pudo.co.za/api/v1/locker-rates-new';

const json = (d: unknown, s = 200) => new Response(JSON.stringify(d, null, 1), { status: s, headers: { 'Content-Type': 'application/json' } });

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function quote(body: unknown) {
  try {
    const res = await fetch(RATES, { method: 'POST', headers: { Authorization: `Bearer ${PUDO_KEY}`, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    // deno-lint-ignore no-explicit-any
    let d: any = null;
    try { d = JSON.parse(text); } catch { /* plain text */ }
    if (!Array.isArray(d?.rates)) return { status: res.status, error: text.slice(0, 300) };
    return {
      status: res.status,
      // deno-lint-ignore no-explicit-any
      rates: d.rates.map((r: any) => ({
        code: r.service_level?.code, box: r.service_level?.box_type_name, rate: r.rate, base: r.base_rate?.charge,
        // deno-lint-ignore no-explicit-any
        charges: (r.mandatory_charges || []).map((c: any) => `${c.name} ${c.charge}${c.type === 'percentage' ? '%' : ''}`),
      })),
    };
  } catch (err) { return { status: 0, error: String(err) }; }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const service = req.headers.get('authorization') === `Bearer ${SERVICE_KEY}`;
  const { data: s } = await db.from('shop_settings').select('value').eq('key', 'reconcile_cron_secret').maybeSingle();
  if (!service && !sameSecret(req.headers.get('x-cron-secret') ?? '', typeof s?.value?.secret === 'string' ? s.value.secret : '')) return json({ error: 'Forbidden' }, 403);
  if (!PUDO_KEY) return json({ pudo_key_present: false });

  const door = (street: string, area: string, city: string, zone: string, code: string, lat: number, lng: number) =>
    quote({ collection_address: { terminal_id: 'CG1014' }, delivery_address: { type: 'residential', street_address: street, local_area: area, city, zone, code, country: 'ZA', lat, lng } });
  const brief = (q: any) => q.rates ? q.rates.map((r: any) => `${r.box} ${r.rate}`).join(', ') : q;
  return json({
    pudo_key_present: true,
    door_johannesburg: brief(await door('Jan Smuts Avenue', 'Rosebank', 'Johannesburg', 'Gauteng', '2196', -26.1452, 28.0436)),
    door_remote_springbok: brief(await door('Voortrekker Street', 'Springbok', 'Springbok', 'Northern Cape', '8240', -29.6643, 17.8865)),
    locker_jhb: brief(await quote({ collection_address: { terminal_id: 'CG1014' }, delivery_address: { terminal_id: 'RVM01777' } })),
    locker_to_locker: await quote({ collection_address: { terminal_id: 'CG1014' }, delivery_address: { terminal_id: 'RVM00479' } }),
    locker_to_door: await quote({ collection_address: { terminal_id: 'CG1014' }, delivery_address: { type: 'residential', street_address: 'Main Road', local_area: 'Claremont', city: 'Cape Town', zone: 'Western Cape', code: '7708', country: 'ZA', lat: -33.9806, lng: 18.4653 } }),
  });
});
