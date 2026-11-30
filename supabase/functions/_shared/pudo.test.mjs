import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canCancelBooking, deliveryAddress, describePudoStatus, handedOver, isDelivered, mobileForPudo, nextShopStatus,
  normaliseSender, pudoCall, pudoError, pudoLabel, rateFor, senderProblem, serviceCode, shipmentRequest, summariseTracking,
} from './pudo.mjs';

const ev = (...statuses) => statuses.map((status, i) => ({ status, date: `2026-11-29 10:0${i}:00` }));
// The live account's real sequence for a locker-to-door parcel (Nov 2026).
const REAL = { status: 'collection-assigned', events: ev('submitted', 'deposit-pending', 'customer-deposited', 'submitted', 'collection-assigned') };
const paid = (status = 'confirmed') => ({ status, payment_status: 'paid', cancelled_at: null });

test('booked but not yet dropped off: no status change, can still cancel', () => {
  const t = { status: 'deposit-pending', events: ev('submitted', 'deposit-pending') };
  assert.equal(handedOver(t), false);
  assert.equal(nextShopStatus(paid(), t), null);
  assert.equal(canCancelBooking(t), true);
});

test('dropped at the locker (real sequence): dispatched, even though the latest status repeats "submitted"/"collection-assigned"', () => {
  assert.equal(handedOver(REAL), true);
  assert.deepEqual(nextShopStatus(paid(), REAL), { to: 'dispatched', email: true });
  assert.deepEqual(nextShopStatus(paid('processing'), REAL), { to: 'dispatched', email: true });
  assert.equal(canCancelBooking(REAL), false);
});

test('in transit and delivered', () => {
  const moving = { status: 'in-transit', events: ev('submitted', 'collected', 'in-transit') };
  assert.deepEqual(nextShopStatus(paid(), moving), { to: 'dispatched', email: true });
  assert.equal(nextShopStatus(paid('dispatched'), moving), null); // already dispatched: no second email
  const done = { status: 'delivered', events: ev('submitted', 'collected', 'delivered') };
  assert.equal(isDelivered(done), true);
  assert.deepEqual(nextShopStatus(paid('dispatched'), done), { to: 'delivered', email: true });
  assert.deepEqual(nextShopStatus(paid('confirmed'), done), { to: 'delivered', email: true }); // skipped a sync
  assert.equal(nextShopStatus(paid('delivered'), done), null);
});

test('never touches unpaid, cancelled or delivered orders, and never goes backwards', () => {
  const done = { status: 'delivered', events: ev('delivered') };
  assert.equal(nextShopStatus({ status: 'pending', payment_status: 'unpaid' }, done), null);
  assert.equal(nextShopStatus({ ...paid(), cancelled_at: '2026-11-29' }, done), null);
  assert.equal(nextShopStatus(paid('cancelled'), done), null);
  assert.equal(nextShopStatus(paid('dispatched'), { status: 'deposit-pending', events: ev('deposit-pending') }), null);
});

test('a cancelled Pudo booking or a failed attempt changes nothing', () => {
  assert.equal(nextShopStatus(paid(), { status: 'cancelled', events: ev('submitted', 'cancelled') }), null);
  assert.equal(canCancelBooking({ status: 'cancelled', events: ev('cancelled') }), false);
  // A failed delivery attempt means Pudo had the parcel: dispatched, but never delivered.
  assert.deepEqual(nextShopStatus(paid(), { status: 'delivery-failed-attempt', events: ev('collected', 'delivery-failed-attempt') }), { to: 'dispatched', email: true });
});

test('tracking summary keeps statuses and dates only, sorted, no contact details', () => {
  const raw = { shipment_id: 26093356, custom_tracking_reference: 'LD-KDZEHZ', status: 'collection-assigned',
    delivery_to: { name: 'X', email: 'x@y.z', mobile_number: '+27' },
    tracking_events: [{ status: 'deposit-pending', date: '2026-11-28 14:05:17' }, { status: 'submitted', date: '2026-11-28 14:05:16' }, { status: 'Customer Deposited', date: '2026-11-29 16:46:52' }] };
  const t = summariseTracking(raw);
  assert.equal(t.shipment_id, '26093356'); assert.equal(t.waybill, 'LD-KDZEHZ'); assert.equal(t.status, 'collection-assigned');
  assert.deepEqual(t.events.map(e => e.status), ['submitted', 'deposit-pending', 'customer-deposited']);
  assert.ok(!JSON.stringify(t).includes('x@y.z'));
  assert.equal(summariseTracking([raw]).shipment_id, '26093356'); // array form
  assert.equal(summariseTracking(null), null);
  assert.equal(describePudoStatus('customer-deposited'), 'Dropped off at the locker');
  assert.equal(describePudoStatus('at-destination-hub'), 'At destination hub');
});

const SENDER = normaliseSender({ terminal_id: ' cg1014 ', name: 'PhenomeBeauty', email: 'Shop@Example.com', mobile_number: '082 123 4567' });
const LOCKER_ORDER = { id: '4e8ea92c-bcc7-4e84-8435-8f583806d33a', delivery_method: 'locker', customer_name: 'Test Buyer', customer_email: 'buyer@example.com', customer_phone: '071 234 5678',
  delivery_meta: { locker_id: 'RVM00479', locker_name: 'Wembley Square' } };
const DOOR_ORDER = { ...LOCKER_ORDER, delivery_method: 'door', delivery_meta: { street: '1 Main Road', suburb: 'Claremont', city: 'Cape Town', province: 'Western Cape', postal: '7708', special_instructions: 'Ring twice' } };

test('sender settings: cleaned, and each missing piece is named', () => {
  assert.equal(SENDER.terminal_id, 'CG1014'); assert.equal(SENDER.email, 'shop@example.com'); assert.equal(SENDER.mobile_number, '0821234567');
  assert.equal(senderProblem(SENDER), '');
  assert.match(senderProblem(normaliseSender({})), /sender name/);
  assert.equal(senderProblem({ ...SENDER, terminal_id: '' }), ''); // the locker is chosen per booking
  assert.match(senderProblem({ ...SENDER, email: 'nope' }), /email/);
  assert.match(senderProblem({ ...SENDER, mobile_number: '12' }), /mobile/);
});

test('numbers, service codes, addresses', () => {
  assert.equal(mobileForPudo('071 234 5678'), '+27712345678');
  assert.equal(mobileForPudo('+27 71 234 5678'), '+27712345678');
  assert.equal(mobileForPudo('27712345678'), '+27712345678');
  assert.equal(serviceCode('locker', 'XS'), 'L2LXS - ECO');
  assert.equal(serviceCode('door', 'XL'), 'L2DXL - ECO');
  assert.equal(serviceCode('door', 'XXL'), '');
  assert.deepEqual(deliveryAddress(LOCKER_ORDER), { terminal_id: 'RVM00479' });
  const door = deliveryAddress(DOOR_ORDER);
  assert.equal(door.code, '7708'); assert.equal(door.local_area, 'Claremont'); assert.equal(door.type, 'residential');
  assert.equal(deliveryAddress({ ...DOOR_ORDER, delivery_meta: { street: 'x' } }), null);
  assert.equal(deliveryAddress({ ...LOCKER_ORDER, delivery_meta: {} }), null);
});

test('shipment request for a locker order and a door order', () => {
  const l = shipmentRequest(LOCKER_ORDER, SENDER, 'XS');
  assert.equal(l.ok, true); assert.equal(l.service, 'L2LXS - ECO');
  assert.deepEqual(l.body.collection_address, { terminal_id: 'CG1014' });
  assert.deepEqual(l.body.delivery_address, { terminal_id: 'RVM00479' });
  assert.equal(l.body.delivery_contact.mobile_number, '+27712345678');
  assert.equal(l.body.collection_contact.mobile_number, '+27821234567');
  assert.equal(l.body.custom_order_number, '4E8EA92C');
  const d = shipmentRequest(DOOR_ORDER, SENDER, 'S');
  assert.equal(d.service, 'L2DS - ECO'); assert.equal(d.body.special_instructions_delivery, 'Ring twice');
});

test('shipment request refuses incomplete orders with a clear reason', () => {
  assert.match(shipmentRequest(LOCKER_ORDER, normaliseSender({}), 'XS').error, /sender name/);
  assert.match(shipmentRequest(LOCKER_ORDER, { ...SENDER, terminal_id: '' }, 'XS').error, /Choose the locker/);
  assert.match(shipmentRequest({ ...LOCKER_ORDER, customer_phone: '' }, SENDER, 'XS').error, /mobile/);
  assert.match(shipmentRequest({ ...LOCKER_ORDER, delivery_meta: {} }, SENDER, 'XS').error, /locker/);
  assert.match(shipmentRequest({ ...DOOR_ORDER, delivery_meta: {} }, SENDER, 'XS').error, /address/);
  assert.match(shipmentRequest(LOCKER_ORDER, SENDER, '').error, /box/);
});

test('rate lookup and error text', () => {
  const rates = [{ rate: '59.00', service_level: { code: 'L2LXS - ECO' } }, { rate: '86.51', service_level: { code: 'L2DXS - ECO' } }];
  assert.equal(rateFor(rates, 'L2DXS - ECO'), 86.51);
  assert.equal(rateFor(rates, 'L2LM - ECO'), null);
  assert.equal(rateFor(null, 'x'), null);
  assert.equal(pudoError({ status: 422, data: { message: 'Insufficient funds' } }), 'Pudo said: Insufficient funds (422)');
  assert.match(pudoError({ status: 0, error: 'timeout' }), /timeout/);
});

test('pudoCall: builds the URL, sends the key as Bearer, parses JSON, never throws', async () => {
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return new Response('{"rates":[]}', { status: 200 }); };
  const r = await pudoCall('k', '/tracking/shipments', { query: { id: 5, include_parcels: 'false' }, fetchImpl: fake });
  assert.equal(r.ok, true); assert.deepEqual(r.data, { rates: [] });
  assert.equal(seen.url, 'https://api-pudo.co.za/api/v1/tracking/shipments?id=5&include_parcels=false');
  assert.equal(seen.init.headers.Authorization, 'Bearer k');
  const boom = await pudoCall('k', '/x', { fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(boom.ok, false); assert.match(boom.error, /down/);
  assert.equal((await pudoCall('', '/x')).ok, false);
});

test('pudoLabel: returns the PDF as base64 from the label address, refuses non-PDF replies', async () => {
  let url;
  const pdf = new TextEncoder().encode('%PDF-1.7\n' + 'x'.repeat(200));
  const ok = await pudoLabel('k&y', 'waybill', 26093356, { fetchImpl: async u => { url = u; return new Response(pdf, { status: 200, headers: { 'content-type': 'application/pdf' } }); } });
  assert.equal(ok.ok, true);
  assert.equal(url, 'https://api-pudo.co.za/generate/waybill/26093356?api_key=k%26y');
  assert.ok(atob(ok.pdfBase64).startsWith('%PDF'));
  const notPdf = await pudoLabel('k', 'sticker', 1, { fetchImpl: async () => new Response('{"message":"no"}', { status: 404, headers: { 'content-type': 'application/json' } }) });
  assert.equal(notPdf.ok, false);
  assert.equal((await pudoLabel('k', 'waybill', 'abc')).ok, false);
  assert.equal((await pudoLabel('k', 'other', 1)).ok, false);
});

import { podLinks, shippingItemsFromOrder } from './pudo.mjs';
test('shipping items count packs as units, like checkout', () => {
  assert.deepEqual(shippingItemsFromOrder({ items: [{ productId: 'film-wax-collection', qty: 1, units_per_pack: 2 }, { productId: 'kit', qty: 2 }, { name: 'no id' }] }),
    [{ productId: 'film-wax-collection', qty: 2 }, { productId: 'kit', qty: 2 }]);
  assert.deepEqual(shippingItemsFromOrder({}), []);
});
test('proof of delivery links: https only, deduplicated', () => {
  assert.deepEqual(podLinks([{ url: 'https://s3/a.jpg' }, 'https://s3/b.jpg', { nested: { u: 'https://s3/a.jpg' } }, 'http://x', 5]), ['https://s3/a.jpg', 'https://s3/b.jpg']);
  assert.deepEqual(podLinks([]), []);
});

import { lockerCode } from './pudo.mjs';
test('drop-off locker: any locker per booking, else the last one used', () => {
  assert.equal(lockerCode(' rvm01777 '), 'RVM01777');
  assert.equal(lockerCode('bad code!'), '');
  const chosen = shipmentRequest(LOCKER_ORDER, SENDER, 'XS', 'RVM01777');
  assert.equal(chosen.terminal, 'RVM01777');
  assert.deepEqual(chosen.body.collection_address, { terminal_id: 'RVM01777' });
  const lastUsed = shipmentRequest(LOCKER_ORDER, SENDER, 'XS');
  assert.equal(lastUsed.terminal, 'CG1014');
  assert.equal(shipmentRequest(LOCKER_ORDER, SENDER, 'XS', 'bad code!').terminal, 'CG1014');
});
