// Admin end-to-end check with mocked back ends: Print Label, Pudo booking panel, Pudo settings.
// Run: node tests/e2e/admin-pudo.e2e.js  (uses the pre-installed Playwright Chromium)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const OUT = require('os').tmpdir();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  fs.readFile(p, (e, d) => { if (e) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); res.end(d); });
}).listen(8123);

const PAID = { id: '4e8ea92c-bcc7-4e84-8435-8f583806d33a', created_at: '2026-11-27T10:00:00Z', customer_name: 'Test Buyer', customer_email: 'buyer@example.com', customer_phone: '0712345678',
  delivery_method: 'door', delivery_address: '1 Main Road, Claremont, Cape Town, 7708', delivery_meta: { street: '1 Main Road', suburb: 'Claremont', city: 'Cape Town', postal: '7708', province: 'Western Cape' },
  items: [{ productId: 'film-wax-collection', name: 'Film Wax Collection', qty: 1, units_per_pack: 2, price: 200, variant: 'Type: Onyx', size: '500g x 2' }],
  subtotal: 200, delivery_fee: 86.51, total_amount: 286.51, payment_status: 'paid', paid_at: '2026-11-27T10:05:00Z', status: 'confirmed', tags: [], is_gift: true, gift_message: 'Enjoy!' };
let pudo = { id: PAID.id, pudo_tracking_ref: null, pudo_shipment_id: null, pudo_status: null, pudo_service: null, pudo_rate: null, pudo_booked_at: null, pudo_checked_at: null };
const calls = [];
const sent = {};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF').toString('base64');

function pudoReply(b) {
  switch (b.action) {
    case 'pudo_order': return { order: pudo };
    case 'pudo_preview': return { ok: true, preview: { box: 'XS', service: 'L2DXS - ECO', rate: 86.51, customer_paid: 86.51, free_delivery: false, from: `${b.drop_off_name} (${b.drop_off_id})`, to: '1 Main Road, Claremont, Cape Town, 7708', recipient: 'Test Buyer', mobile: '+27712345678' } };
    case 'pudo_book':
      if (b.expected_rate !== 86.51) return [409, { error: 'price changed' }];
      pudo = { ...pudo, pudo_shipment_id: '26093999', pudo_tracking_ref: 'LD-TEST01', pudo_status: 'deposit-pending', pudo_service: 'L2DXS - ECO', pudo_rate: 86.51, pudo_booked_at: new Date().toISOString() };
      return { ok: true, shipment_id: '26093999', waybill: 'LD-TEST01', rate: 86.51, pin: '953360', status: 'deposit-pending' };
    case 'pudo_label': return { pdf: PDF, filename: 'pudo-' + b.kind + '.pdf' };
    case 'pudo_pin': return { pin: '953360' };
    case 'pudo_refresh': pudo = { ...pudo, pudo_status: 'collection-assigned', pudo_checked_at: new Date().toISOString() }; return { ok: true, pudo_status: 'collection-assigned', moved: 'dispatched', emailed: true };
    case 'get_pudo_sender': return { pudo_sender: { terminal_id: 'CG1014', terminal_name: 'Golden Acre', name: 'PhenomeBeauty', email: 'shop@example.com', mobile_number: '0821234567' } };
    case 'save_pudo_sender': return { pudo_sender: b.pudo_sender };
    case 'pudo_account': return { transactions_ok: true, transactions: [], deliveries: [{ id: PAID.id, created_at: PAID.created_at, service: 'L2DXS - ECO', waybill: 'LD-TEST01', cost: 86.51, charged: 86.51 }], statement: null };
  }
  return [400, { error: 'unknown ' + b.action }];
}
function adminReply(b) {
  switch (b.action) {
    case 'get_orders': return { orders: [PAID] };
    case 'whoami': return { actor: 'owner@example.com', role: 'owner', via: 'account' };
    case 'get_order_events': return { events: [] };
    case 'get_settings': return { free_delivery: { enabled: false, threshold: null, methods: ['locker', 'door'] } };
    case 'get_products': return { products: [] };
    case 'set_tracking': return { ok: true };
  }
  return { ok: true };
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith('http://localhost:8123')) return route.continue();
    if (url.includes('/functions/v1/pudo-admin') || url.includes('/functions/v1/shop-admin')) {
      const b = JSON.parse(route.request().postData() || '{}');
      const which = url.includes('pudo-admin') ? 'pudo' : 'admin';
      calls.push(`${which}:${b.action}`);
      if (b.drop_off_id) sent[b.action] = b.drop_off_id;
      const r = which === 'pudo' ? pudoReply(b) : adminReply(b);
      const [status, body] = Array.isArray(r) ? r : [200, r];
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    }
    if (url.includes('/functions/v1/pudo-locker-search')) {
      calls.push('search:' + new URL(url).searchParams.get('q'));
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: [
        { id: 'RVM01777', name: 'Rosebank Mall Level 5 Parking', address: 'Cradock Ave', town: 'Rosebank', distance_km: 0.4 },
        { id: 'CG1001', name: 'Sandton City', address: 'Rivonia Rd', town: 'Sandton', distance_km: 3.1 }] }) });
    }
    if (url.includes('/rest/v1/pudo_rates')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    return route.fulfill({ status: 200, body: '' });
  });
  await page.addInitScript(() => { window.__printed = 0; window.print = () => { window.__printed++; }; window.open = () => ({}); });
  await page.goto('http://localhost:8123/shop-admin.html');
  await page.evaluate(o => enterAdmin('a.b.c', [o]), PAID);

  const results = [];
  const check = (name, ok) => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}`);

  // ── Existing Print Label (packing label) ──
  await page.evaluate(id => window.ShopAdminOrderDetail.openOrderDetail(id), PAID.id);
  await page.waitForSelector('#odPudo .ops-label');
  await page.click('#orderDetailModal button:has-text("Print Label")');
  const label = await page.locator('#printLabelArea').innerText();
  check('Print Label opens the label', await page.locator('#printLabelArea').isVisible());
  check('label shows name, delivery, items, gift message, PAID', ['Test Buyer', 'Film Wax Collection', 'Enjoy!', 'PAID', '#4E8EA92C'.slice(1)].every(t => label.includes(t)));
  await page.click('.label-print-btn');
  check('Print button calls the browser print', await page.evaluate(() => window.__printed) === 1);
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: path.join(OUT, 'print-label-printview.png') });
  const printVisible = await page.evaluate(() => [...document.body.children].filter(el => getComputedStyle(el).display !== 'none' && el.offsetHeight > 0).map(el => el.id || el.className));
  check('print view shows only the label', printVisible.length >= 1 && printVisible.every(n => /printLabelArea/.test(n)));
  await page.emulateMedia({ media: 'screen' });
  await page.click('.label-close-btn');
  check('Close hides the label', !(await page.locator('#printLabelArea').isVisible()));

  // ── Pudo panel: book flow ──
  await page.waitForSelector('#pudoPreviewBtn');
  await page.screenshot({ path: path.join(OUT, 'pudo-1-unbooked.png'), fullPage: false });
  await page.click('#pudoPreviewBtn');
  await page.waitForSelector('#pudoConfirm');
  check('last drop-off locker suggested and priced', (await page.locator('#pudoQuote').innerText()).includes('Golden Acre (CG1014)'));
  await page.click('#pudoDropChange');
  await page.fill('#pudoDropQ', 'Rosebank');
  await page.click('#pudoDropFind');
  await page.waitForSelector('.ops-locker');
  check('locker search lists lockers', (await page.locator('.ops-locker').count()) === 2 && calls.includes('search:Rosebank'));
  await page.locator('.ops-locker').first().click();
  await page.waitForFunction(() => document.querySelector('#pudoQuote') && document.querySelector('#pudoQuote').innerText.includes('RVM01777'));
  check('search closes once a locker is picked', !(await page.locator('#pudoDropSearch').isVisible()));
  const confirmText = await page.locator('#pudoPreview').innerText();
  check('picked locker re-priced; preview shows box, service, drop-off, to and price', ['XS', 'L2DXS - ECO', 'Rosebank Mall Level 5 Parking (RVM01777)', 'Claremont', 'R86,51'].every(t => confirmText.includes(t)));
  check('nothing booked by the preview', !calls.includes('pudo:pudo_book'));
  await page.locator('#odPudo').screenshot({ path: path.join(OUT, 'pudo-2-confirm.png') });
  await page.click('#pudoConfirm');
  await page.waitForSelector('#pudoWaybill');
  const booked = await page.locator('#odPudo').innerText();
  check('after booking: waybill, status, charged vs paid shown', ['LD-TEST01', 'Booked, waiting for drop-off', 'R86,51'].every(t => booked.includes(t)));
  check('booking sent with the confirmed price and the picked locker', calls.includes('pudo:pudo_book') && sent.pudo_book === 'RVM01777');
  await page.click('#pudoPin');
  await page.waitForSelector('.ops-pin');
  check('drop-off PIN shown on request', (await page.locator('.ops-pin').innerText()) === '953360');
  await page.locator('#odPudo').screenshot({ path: path.join(OUT, 'pudo-3-booked.png') });
  await page.click('#pudoWaybill');
  await page.waitForTimeout(300);
  check('waybill PDF requested', calls.includes('pudo:pudo_label'));
  check('cancel offered while waiting for drop-off', await page.locator('#pudoCancel').isVisible());
  await page.click('#pudoRefresh');
  await page.waitForFunction(() => document.querySelector('#odPudo') && document.querySelector('#odPudo').innerText.includes('Courier assigned'));
  check('refresh shows the new Pudo status; cancel no longer offered', !(await page.locator('#pudoCancel').count()));

  // ── Settings ──
  await page.evaluate(() => window.ShopAdminOrderDetail.closeOrderDetail());
  await page.click('.nav-item[data-page="settings"]');
  await page.evaluate(() => window.ShopAdminSettings && window.ShopAdminSettings.load());
  await page.waitForFunction(() => document.getElementById('psName').value === 'PhenomeBeauty');
  check('settings: sender loaded; last drop-off shown; no fixed locker field', (await page.locator('#psSummary').innerText()).includes('Golden Acre (CG1014)') && !(await page.locator('#psTerminal').count()));
  await page.click('#psSave');
  await page.waitForTimeout(200);
  check('settings: save calls pudo-admin', calls.includes('pudo:save_pudo_sender'));
  await page.click('#paLoad');
  await page.waitForSelector('#paBody .ops-table');
  check('settings: Pudo costs table shows', (await page.locator('#paBody').innerText()).includes('LD-TEST01'));
  await page.locator('#page-settings').screenshot({ path: path.join(OUT, 'pudo-4-settings.png') });

  // ── Phone width ──
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(id => window.ShopAdminOrderDetail.openOrderDetail(id), PAID.id);
  await page.waitForSelector('#pudoWaybill');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('phone: no sideways scrolling', overflow <= 1);
  await page.locator('#odPudo').screenshot({ path: path.join(OUT, 'pudo-5-phone.png') });

  // ── "Open order in admin" link from the new-order email ──
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('http://localhost:8123/shop-admin.html?order=' + PAID.id);
  await page.evaluate(o => enterAdmin('a.b.c', [o]), PAID);
  await page.waitForSelector('#orderDetailModal #odPudo');
  check('?order= link opens that order and is removed from the address', (await page.locator('#orderDetailModal').isVisible()) && !page.url().includes('order='));

  check('no page errors', errors.length === 0);
  console.log(results.join('\n'));
  if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
  console.log('calls:', calls.join(', '));
  await browser.close(); server.close();
})().catch(e => { console.error(e); server.close(); process.exit(1); });
