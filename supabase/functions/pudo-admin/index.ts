import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { logActivity, resolveAdmin } from '../_shared/admin-auth.ts';
import { corsOrigin } from '../_shared/site-origin.ts';
// @ts-ignore plain JS module shared with tests
import {
  canCancelBooking, lockerCode, normaliseSender, podLinks, pudoCall, pudoError, pudoLabel, rateFor, senderProblem,
  shipmentRequest, shippingItemsFromOrder, summariseTracking,
} from '../_shared/pudo.mjs';

/**
 * pudo-admin: the admin's Pudo tools, kept apart from shop-admin so the main admin back end is untouched.
 *
 * Same sign-in as shop-admin (owner account token in `password`). Actions:
 *   get_pudo_sender / save_pudo_sender   sender contact (shop_settings 'pudo_sender'), plus the last drop-off
 *                                        locker used, suggested on the next booking
 *   pudo_order                           the Pudo fields of one order, for the order detail panel
 *   pudo_preview / pudo_book             box + live price, then book on the owner's confirmation; the drop-off
 *                                        locker is chosen per booking (drop_off_id / drop_off_name), any Pudo locker
 *   pudo_cancel                          cancel a booking that is still waiting for drop-off
 *   pudo_label                           waybill or sticker PDF (fetched here, so the key stays server side)
 *   pudo_pin                             the locker drop-off PIN (stored in pudo_booking_pins, service only)
 *   pudo_refresh                         check tracking now (pudo-tracking-sync) and move the status
 *   pudo_pod                             proof-of-delivery photos
 *   pudo_account                         Pudo transactions, statement, delivery cost vs charged
 */

const ADMIN_PASSWORD   = Deno.env.get('SHOP_ADMIN_PASSWORD') ?? '';
const SUPABASE_URL     = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const PUDO_KEY         = Deno.env.get('PUDO_API_KEY') ?? '';

const ORDER_COLUMNS = 'id, created_at, customer_name, customer_email, customer_phone, delivery_method, delivery_meta, items, delivery_fee, payment_status, status, cancelled_at, pudo_tracking_ref, pudo_shipment_id, pudo_status, pudo_service, pudo_rate, pudo_booked_at, pudo_checked_at';
const PUDO_FIELDS = 'id, pudo_tracking_ref, pudo_shipment_id, pudo_status, pudo_service, pudo_rate, pudo_booked_at, pudo_checked_at';

function corsHeaders(req: Request) {
  return {
    'Access-Control-Allow-Origin':  corsOrigin(req.headers.get('origin') ?? ''),
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

function json(data: unknown, status = 200, cors: Record<string, string>) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// deno-lint-ignore no-explicit-any
async function addEvent(supabase: any, order_id: string, actor: string, kind: string, message: string | null, data?: unknown) {
  try { await supabase.from('order_events').insert({ order_id, actor, kind, message, data: data ?? null }); } catch { /* best effort */ }
}

// Failed sign-ins per IP, like shop-admin.
const failures = new Map<string, { count: number; firstAt: number }>();
function tooManyFailures(ip: string) {
  const r = failures.get(ip);
  if (!r || Date.now() - r.firstAt > 60_000) return false;
  return r.count >= 5;
}
function noteFailure(ip: string) {
  const r = failures.get(ip);
  if (!r || Date.now() - r.firstAt > 60_000) failures.set(ip, { count: 1, firstAt: Date.now() });
  else r.count++;
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (tooManyFailures(ip)) return json({ error: 'Too many attempts. Try again in 60 seconds.' }, 429, cors);

  // deno-lint-ignore no-explicit-any
  let body: Record<string, any>;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400, cors); }
  if (!body || typeof body !== 'object') return json({ error: 'Invalid JSON' }, 400, cors);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE);
  const admin = await resolveAdmin(supabase, body.password, ADMIN_PASSWORD);
  if (!admin.ok) { noteFailure(ip); return json({ error: admin.error, code: admin.code }, admin.status, cors); }
  const actor = admin.actor;
  const { action } = body;

  if (action === 'get_pudo_sender') {
    const { data: sender } = await supabase.from('shop_settings').select('value').eq('key', 'pudo_sender').maybeSingle();
    return json({ pudo_sender: normaliseSender(sender?.value) }, 200, cors);
  }

  if (action === 'pudo_order') {
    const { data } = await supabase.from('shop_orders').select(PUDO_FIELDS).eq('id', cleanText(body.order_id, 64)).maybeSingle();
    if (!data) return json({ error: 'Order not found' }, 404, cors);
    return json({ order: data }, 200, cors);
  }

  if (action === 'save_pudo_sender') {
    const { data: prev } = await supabase.from('shop_settings').select('value').eq('key', 'pudo_sender').maybeSingle();
    const before = normaliseSender(prev?.value);
    // Contact details only; the last drop-off locker used is kept as it was.
    const sender = { ...normaliseSender(body.pudo_sender), terminal_id: before.terminal_id, terminal_name: before.terminal_name };
    const problem = senderProblem(sender);
    if (problem) return json({ error: problem.replace(' in Settings → Pudo', '') }, 400, cors);
    const { error } = await supabase.from('shop_settings')
      .upsert({ key: 'pudo_sender', value: sender, updated_at: new Date().toISOString(), updated_by: actor }, { onConflict: 'key' });
    if (error) return json({ error: error.message }, 500, cors);
    await logActivity(supabase, actor, 'save_pudo_sender', 'setting', 'pudo_sender', null);
    return json({ pudo_sender: sender }, 200, cors);
  }

  if (['pudo_preview', 'pudo_book', 'pudo_cancel', 'pudo_label', 'pudo_refresh', 'pudo_pod', 'pudo_pin'].includes(action)) {
    const orderId = cleanText(body.order_id, 64);
    if (!orderId) return json({ error: 'Missing order_id' }, 400, cors);
    const { data: order } = await supabase.from('shop_orders').select(ORDER_COLUMNS).eq('id', orderId).maybeSingle();
    if (!order) return json({ error: 'Order not found' }, 404, cors);
    if (!PUDO_KEY) return json({ error: 'The Pudo API key is not set up.' }, 503, cors);
    const activeBooking = !!order.pudo_shipment_id && order.pudo_status !== 'cancelled';

    // Preview and book: same checks, then book only on the owner's confirmation.
    if (action === 'pudo_preview' || action === 'pudo_book') {
      if (order.payment_status !== 'paid') return json({ error: 'Only paid orders can be booked with Pudo.' }, 409, cors);
      if (order.cancelled_at || order.status === 'cancelled') return json({ error: 'This order is cancelled.' }, 409, cors);
      if (activeBooking) return json({ error: 'This order already has a Pudo booking.' }, 409, cors);
      const { data: senderRow } = await supabase.from('shop_settings').select('value').eq('key', 'pudo_sender').maybeSingle();
      const sender = normaliseSender(senderRow?.value);
      const quoteRes = await fetch(`${SUPABASE_URL}/functions/v1/get-shipping-quote`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SUPABASE_SERVICE}`, apikey: SUPABASE_SERVICE },
        body: JSON.stringify({ items: shippingItemsFromOrder(order) }),
      });
      const quote = await quoteRes.json().catch(() => null);
      if (!quoteRes.ok || !quote || quote.error) return json({ error: 'Could not work out the box size. Try again.' }, 503, cors);
      if (quote.oversized || !quote.box) return json({ error: 'This order does not fit one Pudo box. Book it in the Pudo portal as more than one parcel.' }, 409, cors);
      // Any Pudo locker can be the drop-off: the one picked for this booking, else the last one used.
      const pickedId = lockerCode(body.drop_off_id);
      const req = shipmentRequest(order, sender, quote.box, pickedId);
      if (!req.ok) return json({ error: req.error }, 409, cors);
      const dropName = pickedId ? cleanText(body.drop_off_name, 120) : (req.terminal === sender.terminal_id ? sender.terminal_name : '');
      // Pudo prices the route from that locker, which also confirms the locker code is real.
      const rates = await pudoCall(PUDO_KEY, '/locker-rates-new', { method: 'POST', body: { collection_address: req.body.collection_address, delivery_address: req.body.delivery_address } });
      const rate = rateFor(rates.data?.rates, req.service);
      if (!rates.ok || rate == null) {
        return json({ error: rates.ok ? `Pudo has no ${req.service} price from locker ${req.terminal}. Choose another drop-off locker.` : `Pudo did not accept drop-off locker ${req.terminal}. Choose another locker. (${pudoError(rates)})` }, 502, cors);
      }
      const meta = order.delivery_meta || {};
      const summary = {
        box: quote.box, service: req.service, rate, customer_paid: Number(order.delivery_fee || 0), free_delivery: meta.free_delivery === true,
        from: dropName ? `${dropName} (${req.terminal})` : req.terminal, drop_off_id: req.terminal, drop_off_name: dropName,
        to: order.delivery_method === 'locker' ? `${meta.locker_name || 'Locker'} (${meta.locker_id})` : [meta.street, meta.suburb, meta.city, meta.postal].filter(Boolean).join(', '),
        recipient: order.customer_name, mobile: req.body.delivery_contact.mobile_number,
      };
      if (action === 'pudo_preview') return json({ ok: true, preview: summary }, 200, cors);

      // Book. The price must be the one the owner confirmed.
      const expected = Number(body.expected_rate);
      if (!Number.isFinite(expected) || Math.abs(expected - rate) > 0.01) {
        return json({ error: `Pudo's price changed to R${rate.toFixed(2)}. Check it and confirm again.`, preview: summary }, 409, cors);
      }
      // One booking at a time per order: a lock taken atomically, released on a clear answer.
      const now = new Date();
      const { data: locked } = await supabase.from('shop_orders').update({ pudo_booking_lock: now.toISOString() })
        .eq('id', order.id).or(`pudo_booking_lock.is.null,pudo_booking_lock.lt.${new Date(now.getTime() - 120000).toISOString()}`)
        .or('pudo_shipment_id.is.null,pudo_status.eq.cancelled').select('id').maybeSingle();
      if (!locked) return json({ error: 'A booking for this order is already in progress. Wait a minute and refresh.' }, 409, cors);

      const made = await pudoCall(PUDO_KEY, '/shipments', { method: 'POST', body: req.body, timeoutMs: 45000 });
      const shipment = made.data && typeof made.data === 'object' ? made.data : null;
      if (!made.ok || !shipment?.id) {
        if (made.status === 0) {
          // No answer: Pudo may or may not have booked it. Keep the lock for 30 minutes and say so.
          await supabase.from('shop_orders').update({ pudo_booking_lock: new Date(now.getTime() + 28 * 60000).toISOString() }).eq('id', order.id);
          await addEvent(supabase, order.id, actor, 'tracking', 'Pudo booking sent but no answer came back. Check the Pudo portal before booking again.', null);
          return json({ error: 'Pudo did not answer. Check the Pudo portal for this order before trying again (booking is paused for 30 minutes).' }, 504, cors);
        }
        await supabase.from('shop_orders').update({ pudo_booking_lock: null }).eq('id', order.id);
        return json({ error: pudoError(made) }, 502, cors);
      }
      const shipmentId = String(shipment.id);
      const waybill = cleanText(shipment.custom_tracking_reference, 60) || null;
      const charged = Number.isFinite(Number(shipment.rate)) ? Number(shipment.rate) : rate;
      await supabase.from('shop_orders').update({
        pudo_shipment_id: shipmentId, pudo_tracking_ref: waybill, pudo_status: cleanText(shipment.status, 40) || 'submitted',
        pudo_service: req.service, pudo_rate: charged, pudo_booked_at: now.toISOString(), pudo_booking_lock: null, pudo_error: null,
      }).eq('id', order.id);
      if (shipment.pincode) await supabase.from('pudo_booking_pins').upsert({ order_id: order.id, shipment_id: shipmentId, pin: String(shipment.pincode).slice(0, 20) }, { onConflict: 'order_id' });
      await addEvent(supabase, order.id, actor, 'tracking', `Booked with Pudo: ${req.service}, waybill ${waybill || shipmentId}, drop-off at ${dropName ? dropName + ' (' + req.terminal + ')' : req.terminal}, R${charged.toFixed(2)} from the Pudo balance.`, { shipment_id: shipmentId, waybill, service: req.service, rate: charged });
      await logActivity(supabase, actor, 'pudo_book', 'order', order.id, { shipment_id: shipmentId, rate: charged, drop_off: req.terminal });
      // Remember this drop-off locker as the suggestion for the next booking.
      await supabase.from('shop_settings').upsert({ key: 'pudo_sender', value: { ...sender, terminal_id: req.terminal, terminal_name: dropName },
        updated_at: new Date().toISOString(), updated_by: actor }, { onConflict: 'key' });
      return json({ ok: true, shipment_id: shipmentId, waybill, rate: charged, pin: shipment.pincode ? String(shipment.pincode) : null, status: shipment.status || null }, 200, cors);
    }

    // Tracking works for a booking made here or a waybill typed in by hand.
    if (action === 'pudo_refresh') {
      if (!order.pudo_shipment_id && !order.pudo_tracking_ref) return json({ error: 'Add the Pudo waybill first.' }, 409, cors);
      const res = await fetch(`${SUPABASE_URL}/functions/v1/pudo-tracking-sync`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SUPABASE_SERVICE}` },
        body: JSON.stringify({ order_id: order.id }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok || !out?.ok) return json({ error: out?.reason || 'Could not check Pudo just now. Try again.' }, 502, cors);
      return json(out, 200, cors);
    }

    if (!order.pudo_shipment_id) return json({ error: 'This order has no Pudo shipment yet.' }, 409, cors);

    if (action === 'pudo_pin') {
      const { data: pin } = await supabase.from('pudo_booking_pins').select('pin').eq('order_id', order.id).maybeSingle();
      return json({ pin: pin?.pin ?? null }, 200, cors);
    }

    if (action === 'pudo_cancel') {
      if (order.pudo_status === 'cancelled') return json({ error: 'This Pudo booking is already cancelled.' }, 409, cors);
      const tr = await pudoCall(PUDO_KEY, '/tracking/shipments', { query: { include_parcels: 'false', id: order.pudo_shipment_id } });
      const t = tr.ok ? summariseTracking(tr.data) : null;
      if (!tr.ok) return json({ error: pudoError(tr) }, 502, cors);
      if (!canCancelBooking(t)) return json({ error: 'Pudo already has this parcel, so the booking cannot be cancelled here. Contact Pudo.' }, 409, cors);
      const reason = cleanText(body.reason, 200) || 'Cancelled from the shop admin';
      const done = await pudoCall(PUDO_KEY, `/shipments/${encodeURIComponent(order.pudo_shipment_id)}`, { method: 'PUT', body: { status: 'cancelled', metaData: { tracking_info: { message: reason } } } });
      if (!done.ok) return json({ error: pudoError(done) }, 502, cors);
      await supabase.from('shop_orders').update({ pudo_status: 'cancelled', pudo_checked_at: new Date().toISOString() }).eq('id', order.id);
      await addEvent(supabase, order.id, actor, 'tracking', `Pudo booking cancelled: ${reason}. The order can be booked again.`, { shipment_id: order.pudo_shipment_id });
      await logActivity(supabase, actor, 'pudo_cancel', 'order', order.id, { shipment_id: order.pudo_shipment_id });
      return json({ ok: true }, 200, cors);
    }

    if (action === 'pudo_label') {
      const kind = body.kind === 'sticker' ? 'sticker' : 'waybill';
      const label = await pudoLabel(PUDO_KEY, kind, order.pudo_shipment_id);
      if (!label.ok) return json({ error: label.error }, 502, cors);
      return json({ pdf: label.pdfBase64, filename: `pudo-${kind}-${order.pudo_tracking_ref || order.pudo_shipment_id}.pdf` }, 200, cors);
    }

    if (action === 'pudo_pod') {
      const pod = await pudoCall(PUDO_KEY, '/shipments/pod/images', { query: { shipment_id: order.pudo_shipment_id } });
      if (!pod.ok) return json({ error: pudoError(pod) }, 502, cors);
      return json({ images: podLinks(pod.data) }, 200, cors);
    }
  }

  // The Pudo account: recent charges, a statement, and what deliveries cost against what was charged.
  if (action === 'pudo_account') {
    if (!PUDO_KEY) return json({ error: 'The Pudo API key is not set up.' }, 503, cors);
    const tx = await pudoCall(PUDO_KEY, '/billing/transactions');
    // deno-lint-ignore no-explicit-any
    const list: any[] = Array.isArray(tx.data) ? tx.data : (Array.isArray(tx.data?.data) ? tx.data.data : []);
    const transactions = list.slice(0, 30).map(x => ({
      date: x.transaction_date || x.effective_date || null, amount: Number(x.amount) || 0, type: cleanText(x.type, 40),
      allocation: cleanText(x.allocation, 20), shipment_id: x.shipment_id != null ? String(x.shipment_id) : null, description: cleanText(x.description, 120),
    }));
    const since = new Date(Date.now() - 90 * 86400000).toISOString();
    const { data: booked } = await supabase.from('shop_orders').select('id, created_at, delivery_fee, pudo_rate, pudo_service, pudo_tracking_ref, delivery_meta')
      .not('pudo_rate', 'is', null).gte('created_at', since).order('created_at', { ascending: false }).limit(100);
    const rows = (booked || []).map(o => ({ id: o.id, created_at: o.created_at, service: o.pudo_service, waybill: o.pudo_tracking_ref,
      cost: Number(o.pudo_rate), charged: o.delivery_meta?.free_delivery === true ? 0 : Number(o.delivery_fee || 0) }));
    let statement = null;
    if (body.statement === true) {
      const end = new Date().toISOString().slice(0, 10), start = new Date(Date.now() - 31 * 86400000).toISOString().slice(0, 10);
      const st = await pudoCall(PUDO_KEY, '/billing/statements', { query: { start_date: start, end_date: end } });
      statement = st.ok && typeof st.data?.url === 'string' && st.data.url.startsWith('https://') ? st.data.url : null;
      if (!statement) return json({ error: st.ok ? 'Pudo has no statement for the last month.' : pudoError(st) }, 502, cors);
    }
    return json({ transactions_ok: tx.ok, transactions, deliveries: rows, statement }, 200, cors);
  }


  return json({ error: 'Unknown action' }, 400, cors);
});
