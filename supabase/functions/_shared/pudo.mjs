/**
 * pudo.mjs: the shop's link to the Pudo (The Courier Guy Locker) API, api-pudo.co.za/api/v1.
 *
 * Used by shop-admin (book, cancel, labels, proof of delivery, billing) and pudo-tracking-sync
 * (statuses). Pure helpers are tested in pudo.test.mjs; network calls take an injectable fetch.
 *
 * Statuses: the shop's own order status follows Pudo, forward only:
 *   paid order (confirmed/processing) -> dispatched once Pudo has the parcel -> delivered.
 * A status is never moved backwards, and cancelled or unpaid orders are never touched.
 */
export const PUDO_BASE = 'https://api-pudo.co.za/api/v1';
// Labels are served outside /api/v1, as the PDF itself, with the key as a query parameter.
export const PUDO_LABEL_BASE = 'https://api-pudo.co.za/generate';
export const BOXES = ['XS', 'S', 'M', 'L', 'XL'];

// Pudo statuses seen before the parcel is in Pudo's hands. After the owner drops the parcel at
// the locker ('customer-deposited'), Pudo reuses 'submitted' and 'collection-assigned' for the
// courier collecting it from the locker, so the shop looks at the whole event history, not only
// the latest status (seen on the live account, Nov 2026).
const NOT_YET_HANDED_OVER = new Set(['draft', 'pending', 'submitted', 'deposit-pending', 'awaiting-deposit', 'unpaid', 'collection-assigned', 'collection-unsuccessful']);
const DELIVERED = new Set(['delivered', 'collected-by-customer', 'collected-by-recipient', 'completed']);
const CANCELLED = new Set(['cancelled', 'canceled', 'cancelled-by-customer']);
// Pudo statuses that need the owner's attention (noted on the timeline, no status change).
const ATTENTION = new Set(['delivery-failed-attempt', 'returned', 'return-to-sender', 'exception', 'lost', 'damaged']);

export function normalisePudoStatus(s) {
  return typeof s === 'string' ? s.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
}

export function needsAttention(s) { return ATTENTION.has(normalisePudoStatus(s)); }

/** Has the parcel been handed to Pudo (dropped at the locker, collected, moving)? */
export function handedOver(tracking) {
  const statuses = [...(tracking?.events || []).map(e => e.status), normalisePudoStatus(tracking?.status)].filter(Boolean);
  return statuses.some(s => !NOT_YET_HANDED_OVER.has(s) && !CANCELLED.has(s));
}

export function isDelivered(tracking) {
  return DELIVERED.has(normalisePudoStatus(tracking?.status)) || (tracking?.events || []).some(e => DELIVERED.has(e.status));
}

/** A booking can be cancelled while it is waiting for drop-off (not yet with Pudo, not cancelled). */
export function canCancelBooking(tracking) {
  if (!tracking) return true;
  return !CANCELLED.has(normalisePudoStatus(tracking.status)) && !handedOver(tracking);
}

/** What the shop's order status should become for a Pudo tracking summary, or null for no change. */
export function nextShopStatus(order, tracking) {
  if (!tracking || !order || order.payment_status !== 'paid') return null;
  if (order.cancelled_at || order.status === 'cancelled' || order.status === 'delivered') return null;
  if (CANCELLED.has(normalisePudoStatus(tracking.status))) return null;
  if (isDelivered(tracking)) return { to: 'delivered', email: true };
  if (order.status === 'dispatched' || !handedOver(tracking)) return null;
  return { to: 'dispatched', email: true };
}

const clean = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The sender contact, saved in shop_settings 'pudo_sender', plus the last drop-off locker used
 *  (terminal_id / terminal_name), which the admin suggests on the next booking. */
export function normaliseSender(v) {
  const s = v && typeof v === 'object' ? v : {};
  return {
    terminal_id: clean(s.terminal_id, 20).toUpperCase(),
    terminal_name: clean(s.terminal_name, 120),
    name: clean(s.name, 120),
    email: clean(s.email, 254).toLowerCase(),
    mobile_number: clean(s.mobile_number, 20).replace(/[^\d+]/g, ''),
  };
}

/** Sender contact problems (the drop-off locker is chosen on each booking, not here). */
export function senderProblem(s) {
  if (!s.name) return 'Add the sender name in Settings → Pudo.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email)) return 'Add the sender email in Settings → Pudo.';
  if (!/^\+?\d{9,15}$/.test(s.mobile_number)) return 'Add the sender mobile number in Settings → Pudo.';
  return '';
}

/** A Pudo locker code as typed or picked, e.g. CG1014 or RVM00479; '' when not valid. */
export function lockerCode(v) {
  const c = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z0-9-]{2,20}$/.test(c) ? c : '';
}

/** South African numbers to +27 form, which Pudo uses for its SMS notifications. */
export function mobileForPudo(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  if (/^\+27\d{9}$/.test(digits)) return digits;
  if (/^27\d{9}$/.test(digits)) return '+' + digits;
  if (/^0\d{9}$/.test(digits)) return '+27' + digits.slice(1);
  return digits;
}

export function serviceCode(method, box) {
  if (!BOXES.includes(box)) return '';
  return method === 'locker' ? `L2L${box} - ECO` : method === 'door' ? `L2D${box} - ECO` : '';
}

/** Pudo's delivery address for an order: a locker code, or the customer's street address. */
export function deliveryAddress(order) {
  const m = order.delivery_meta || {};
  if (order.delivery_method === 'locker') {
    const terminal = clean(m.locker_id, 20);
    return terminal ? { terminal_id: terminal } : null;
  }
  if (order.delivery_method === 'door') {
    if (!m.street || !m.city || !m.postal) return null;
    const entered = [m.street, m.suburb, m.city, m.postal, 'South Africa'].filter(Boolean).join(', ');
    return {
      type: 'residential', entered_address: entered, street_address: clean(m.street), local_area: clean(m.suburb || m.city),
      city: clean(m.city), zone: clean(m.province), code: clean(m.postal, 10), country: 'ZA',
    };
  }
  return null;
}

/**
 * Builds the Pudo shipment request, or explains what is missing. The drop-off locker is the one
 * chosen for this booking (any Pudo locker); without one, the last one used is taken.
 */
export function shipmentRequest(order, sender, box, dropOff) {
  const problem = senderProblem(sender);
  if (problem) return { ok: false, error: problem };
  const terminal = lockerCode(dropOff) || lockerCode(sender.terminal_id);
  if (!terminal) return { ok: false, error: 'Choose the locker where you will drop the parcel.' };
  const service = serviceCode(order.delivery_method, box);
  if (!service) return { ok: false, error: 'This order has no Pudo delivery method or box size.' };
  const delivery = deliveryAddress(order);
  if (!delivery) return { ok: false, error: order.delivery_method === 'locker' ? 'The order has no locker selected.' : 'The delivery address is incomplete.' };
  const mobile = mobileForPudo(order.customer_phone);
  if (!/^\+\d{9,15}$/.test(mobile)) return { ok: false, error: 'The customer mobile number is missing or not valid; Pudo needs it to send the collection PIN.' };
  if (!clean(order.customer_name)) return { ok: false, error: 'The customer name is missing.' };
  const today = new Date().toISOString();
  return {
    ok: true, service, terminal,
    body: {
      collection_address: { terminal_id: terminal },
      collection_contact: { name: sender.name, email: sender.email, mobile_number: mobileForPudo(sender.mobile_number) },
      delivery_address: delivery,
      delivery_contact: { name: clean(order.customer_name, 120), email: clean(order.customer_email, 254), mobile_number: mobile },
      service_level_code: service,
      special_instructions_collection: 'None',
      ...(order.delivery_method === 'door' && clean(order.delivery_meta?.special_instructions) ? { special_instructions_delivery: clean(order.delivery_meta.special_instructions, 300) } : {}),
      opt_in_rates: [], opt_in_time_based_rates: [],
      collection_min_date: today, delivery_min_date: today,
      custom_order_number: String(order.id).slice(0, 8).toUpperCase(),
    },
  };
}

/** Picks the price of one service from a Pudo rates reply. */
export function rateFor(rates, service) {
  const r = (Array.isArray(rates) ? rates : []).find(x => x?.service_level?.code === service);
  const n = r ? Number(r.rate) : NaN;
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** The useful part of a Pudo tracking reply: status and events, no contact details. */
export function summariseTracking(t) {
  const d = Array.isArray(t) ? t[0] : t;
  if (!d || typeof d !== 'object') return null;
  const events = (Array.isArray(d.tracking_events) ? d.tracking_events : [])
    .map(e => ({ status: normalisePudoStatus(e.status), date: e.date || null, location: clean(e.location || '', 120), message: clean(e.message || '', 200) }))
    .filter(e => e.status)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const latest = normalisePudoStatus(d.status) || (events.length ? events[events.length - 1].status : '');
  return {
    shipment_id: d.shipment_id != null ? String(d.shipment_id) : null,
    waybill: clean(d.custom_tracking_reference || '', 60) || null,
    status: latest,
    collected_at: d.shipment_collected_date || null,
    delivered_at: d.shipment_delivered_date || null,
    events,
  };
}

/** Readable words for a Pudo status, for the timeline and admin. */
export function describePudoStatus(s) {
  const n = normalisePudoStatus(s);
  const words = {
    'submitted': 'Booked with Pudo', 'deposit-pending': 'Booked, waiting for drop-off at the locker',
    'customer-deposited': 'Dropped off at the locker', 'collection-assigned': 'Courier assigned to collect', 'collected': 'Collected by Pudo', 'in-transit': 'In transit',
    'at-hub': 'At a Pudo hub', 'out-for-delivery': 'Out for delivery', 'delivered': 'Delivered',
    'delivery-failed-attempt': 'Delivery attempt failed', 'cancelled': 'Pudo booking cancelled',
  };
  return words[n] || (n ? n.charAt(0).toUpperCase() + n.slice(1).replace(/-/g, ' ') : 'Unknown');
}

/**
 * One call to the Pudo API. Returns { ok, status, data } and never throws.
 * @param {string} key
 * @param {string} path
 * @param {{ method?: string, body?: any, query?: Record<string, any>, fetchImpl?: any, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, status: number, data: any, error?: string }>}
 */
export async function pudoCall(key, path, { method = 'GET', body, query, fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  if (!key) return { ok: false, status: 0, data: null, error: 'PUDO_API_KEY is not set' };
  const url = new URL(PUDO_BASE + path);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v));
  try {
    const res = await fetchImpl(url.toString(), {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text.slice(0, 500); }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: String(err) };
  }
}

/** A short, safe message from a Pudo error reply. */
export function pudoError(r) {
  const d = r && r.data;
  const msg = (d && typeof d === 'object' && (d.message || d.error || (d.errors && JSON.stringify(d.errors)))) || (typeof d === 'string' ? d : '') || r?.error || '';
  return `Pudo said: ${String(msg).slice(0, 300) || 'no reason given'} (${r?.status ?? 0})`;
}

/**
 * Fetches a waybill or sticker label PDF. Returns { ok, pdfBase64 } or { ok: false, error }.
 * @param {string} key @param {string} kind @param {any} shipmentId @param {{ fetchImpl?: any }} [opts]
 * @returns {Promise<{ ok: boolean, pdfBase64?: string, error?: string }>}
 */
export async function pudoLabel(key, kind, shipmentId, { fetchImpl = fetch } = {}) {
  if (!['waybill', 'sticker'].includes(kind)) return { ok: false, error: 'Unknown label type' };
  if (!/^\d{1,15}$/.test(String(shipmentId || ''))) return { ok: false, error: 'This order has no Pudo shipment yet' };
  try {
    const url = `${PUDO_LABEL_BASE}/${kind}/${shipmentId}?api_key=${encodeURIComponent(key)}`;
    const res = await fetchImpl(url, { headers: { Accept: 'application/pdf' }, signal: AbortSignal.timeout(30000) });
    const type = res.headers.get('content-type') || '';
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!res.ok || !type.includes('pdf') || bytes.length < 100) return { ok: false, error: `Pudo did not return a label (${res.status})` };
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { ok: true, pdfBase64: btoa(bin) };
  } catch (err) {
    return { ok: false, error: `Could not reach Pudo for the label: ${String(err).slice(0, 120)}` };
  }
}

/** Shipping units for an order, counted the way checkout counted them ("500g x 2" = 2 units). */
export function shippingItemsFromOrder(order) {
  return (Array.isArray(order?.items) ? order.items : [])
    .filter(i => i && typeof i.productId === 'string' && i.productId)
    .map(i => ({ productId: i.productId, qty: Math.max(1, Number(i.qty) || 1) * Math.max(1, Number(i.units_per_pack) || 1) }));
}

/** Pudo's proof-of-delivery reply as a list of https image links. */
export function podLinks(data) {
  const out = [];
  const walk = v => {
    if (typeof v === 'string' && /^https:\/\//.test(v)) out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(data);
  return [...new Set(out)].slice(0, 12);
}
