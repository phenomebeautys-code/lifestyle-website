/**
 * pudo-tracking-sync: keeps each order's status in step with Pudo.
 *
 * Every 30 minutes (pg_cron) it checks paid, open orders that have a Pudo booking (shipment id) or a
 * waybill typed in by hand. When Pudo reports a new status it is saved and noted on the order
 * timeline. When the parcel is with Pudo the order moves to Dispatched, and when Pudo delivers it
 * the order moves to Delivered.
 *
 * Emails: moving to Dispatched sends the shop's "on its way" email and Delivered sends the
 * "delivered" email (the last one from us), each once, the same emails as setting the status by
 * hand. Pudo separately texts the customer its tracking updates and collection PIN.
 *
 * POST {}                  : check all open orders (scheduler secret or service role)
 * POST { order_id }        : check one order now (used by the admin "Refresh tracking" button)
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';
// @ts-ignore plain JS module shared with tests
import { describePudoStatus, needsAttention, nextShopStatus, normalisePudoStatus, pudoCall, summariseTracking } from '../_shared/pudo.mjs';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const PUDO_KEY = Deno.env.get('PUDO_API_KEY') ?? '';

const json = (d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Order statuses that send the shop's own email when Pudo moves the order there.
const EMAIL_ON = new Set(['dispatched', 'delivered']);

const ORDER_FIELDS = 'id, status, payment_status, cancelled_at, pudo_shipment_id, pudo_tracking_ref, pudo_status';

// deno-lint-ignore no-explicit-any
async function syncOrder(db: any, order: any) {
  // Track by shipment id when the admin booked it, else by the waybill typed in by hand.
  const r = order.pudo_shipment_id
    ? await pudoCall(PUDO_KEY, '/tracking/shipments', { query: { include_parcels: 'false', id: order.pudo_shipment_id } })
    : await pudoCall(PUDO_KEY, '/tracking/shipments/public', { query: { waybill: order.pudo_tracking_ref } });
  if (!r.ok) return { id: order.id, ok: false, status: r.status };
  const t = summariseTracking(r.data);
  if (!t || !t.status) return { id: order.id, ok: false, reason: 'no status' };

  const now = new Date().toISOString();
  const fields: Record<string, unknown> = { pudo_checked_at: now };
  if (!order.pudo_shipment_id && t.shipment_id) fields.pudo_shipment_id = t.shipment_id;
  if (!order.pudo_tracking_ref && t.waybill) fields.pudo_tracking_ref = t.waybill;
  const changed = normalisePudoStatus(order.pudo_status) !== t.status;
  if (changed) fields.pudo_status = t.status;
  await db.from('shop_orders').update(fields).eq('id', order.id);

  let moved = null, emailed = null;
  if (changed) {
    await db.from('order_events').insert({ order_id: order.id, actor: 'system', kind: 'tracking',
      message: `Pudo: ${describePudoStatus(t.status)}${needsAttention(t.status) ? ' (needs attention)' : ''}.`, data: { pudo_status: t.status } });
  }
  {
    const next = nextShopStatus(order, t);
    if (next) {
      // Conditional on the status we read, so a change made in the admin at the same moment wins.
      const { data: done } = await db.from('shop_orders').update({ status: next.to })
        .eq('id', order.id).eq('status', order.status).is('cancelled_at', null).select('id').maybeSingle();
      if (done) {
        moved = next.to;
        await db.from('order_events').insert({ order_id: order.id, actor: 'system', kind: 'status',
          message: `Status changed from ${order.status} to ${next.to} (from Pudo tracking).`, data: { from: order.status, to: next.to, source: 'pudo' } });
        if (next.email && EMAIL_ON.has(next.to)) {
          try {
            const res = await fetch(`${SUPABASE_URL}/functions/v1/send-order-email`, {
              method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY },
              body: JSON.stringify({ type: 'status_update', order_id: order.id, status: next.to }),
            });
            const out = await res.json().catch(() => null);
            emailed = res.ok && out?.ok === true;
          } catch { emailed = false; }
          if (!emailed) await db.from('order_events').insert({ order_id: order.id, actor: 'system', kind: 'email', message: `The ${next.to} email could not be sent. Send it from the order by setting the status again.` });
        }
      }
    }
  }
  return { id: order.id, ok: true, pudo_status: t.status, changed, moved, emailed };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const service = req.headers.get('authorization') === `Bearer ${SERVICE_KEY}`;
  const { data: s } = await db.from('shop_settings').select('value').eq('key', 'reconcile_cron_secret').maybeSingle();
  if (!service && !sameSecret(req.headers.get('x-cron-secret') ?? '', typeof s?.value?.secret === 'string' ? s.value.secret : '')) return json({ error: 'Forbidden' }, 403);
  if (!PUDO_KEY) return json({ ok: false, reason: 'PUDO_API_KEY not set' });
  const body = await req.json().catch(() => ({}));

  if (typeof body?.order_id === 'string') {
    const { data: order } = await db.from('shop_orders').select(ORDER_FIELDS).eq('id', body.order_id).maybeSingle();
    if (!order) return json({ ok: false, reason: 'Order not found' }, 404);
    if (!order.pudo_shipment_id && !order.pudo_tracking_ref) return json({ ok: false, reason: 'No Pudo booking or waybill on this order yet' }, 409);
    return json(await syncOrder(db, order));
  }

  // All paid, open orders with a booking or waybill, placed in the last 60 days.
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const { data: orders, error } = await db.from('shop_orders').select(ORDER_FIELDS)
    .eq('payment_status', 'paid').is('cancelled_at', null).neq('status', 'delivered').neq('status', 'cancelled')
    .gte('created_at', since).or('pudo_shipment_id.not.is.null,pudo_tracking_ref.not.is.null').limit(100);
  if (error) return json({ ok: false, reason: 'Could not read orders' }, 500);
  const results = [];
  for (const o of orders || []) results.push(await syncOrder(db, o));
  return json({ ok: true, checked: results.length, results });
});
