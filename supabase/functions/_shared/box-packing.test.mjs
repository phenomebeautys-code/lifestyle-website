import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { unitsFitInBox } from './box-packing.mjs';
import { planRateUpdate } from './pudo-rates.mjs';

// Pudo boxes (cm, kg): all 60 long.
const BOXES = [['XS', 2, 60, 17, 8], ['S', 5, 60, 41, 8], ['M', 10, 60, 41, 19], ['L', 15, 60, 41, 41], ['XL', 20, 60, 41, 69]];
// Shop products as stored today, already oriented as get-shipping-quote orients them.
const P = {
  wax: [0.56, { l: 23, w: 9, h: 7.7 }],           // Film Wax (pack_flat: largest face down)
  heater: [1.2, { l: 18.3, w: 18.3, h: 14.7 }],  // Pro-Max 100 Wax Heater
  kit: [0.527, { l: 13.7, w: 17, h: 8 }],        // Refine & Restore Ritual Kit
  tub: [0.265, { l: 10.8, w: 10.8, h: 12.6 }],   // scrub / cream tubs
};

function cart(counts) {
  const units = []; let kg = 0;
  for (const [k, n] of Object.entries(counts)) { for (let i = 0; i < n; i++) units.push(P[k][1]); kg += P[k][0] * n; }
  return { units, kg: Math.round(kg * 1000) / 1000 };
}
const pick = (fit, { units, kg }) => { for (const b of BOXES) { if (kg > b[1]) continue; if (fit(units, b)) return b[0]; } return 'OVER'; };
const fitNew = (u, b) => unitsFitInBox(u, b[2], b[3], b[4]);

// The packer that was live before this change (verbatim logic), kept to prove nothing gets worse.
function fitOld(units, [, , BL, BW, BH]) {
  const remaining = [...units].sort((a, b) => b.h - a.h); let usedHeight = 0;
  while (remaining.length > 0) {
    const layerHeight = remaining[0].h; usedHeight += layerHeight; if (usedHeight > BH) return false;
    let usedL = 0, usedW = 0, rowH = 0; const packedIdx = [];
    for (let i = 0; i < remaining.length; i++) {
      const u = remaining[i]; if (u.h > layerHeight) continue;
      if (usedL + u.l <= BL && u.w <= BW) {
        if (usedW + u.w <= BW) { usedL += u.l; rowH = Math.max(rowH, u.w); packedIdx.push(i); }
        else if (u.l <= BL && u.w <= BW) { usedW += rowH; usedL = u.l; rowH = u.w; if (usedW + rowH <= BW) packedIdx.push(i); }
      } else if (u.w <= BL && u.l <= BW) { if (usedL + u.w <= BL) { usedL += u.w; rowH = Math.max(rowH, u.l); packedIdx.push(i); } }
    }
    if (packedIdx.length === 0) return false;
    for (let i = packedIdx.length - 1; i >= 0; i--) remaining.splice(packedIdx[i], 1);
  }
  return true;
}

test('each product, 1 to 6 units, gets the smallest box it physically fits', () => {
  const expected = {
    wax: ['XS', 'XS', 'S', 'S', 'S', 'S'],
    heater: ['M', 'M', 'M', 'M', 'M', 'M'],
    kit: ['XS', 'XS', 'XS', 'S', 'S', 'S'],   // 4 kits fit an XS by space but weigh over 2 kg
    tub: ['M', 'M', 'M', 'M', 'M', 'M'],      // 12.6 cm tall: too tall for XS or S
  };
  for (const [k, boxes] of Object.entries(expected)) {
    boxes.forEach((box, i) => assert.equal(pick(fitNew, cart({ [k]: i + 1 })), box, `${k} x${i + 1}`));
  }
});

test('capacity edges: last unit that fits, first that does not', () => {
  const S = BOXES[1], M = BOXES[2];
  const n = (k, q) => cart({ [k]: q }).units;
  assert.equal(fitNew(n('heater', 6), M), true);   // 3 along x 2 across
  assert.equal(fitNew(n('heater', 7), M), false);  // second layer would not fit the height
  assert.equal(fitNew(n('tub', 15), M), true);     // 5 x 3
  assert.equal(fitNew(n('tub', 16), M), false);
  assert.equal(fitNew(n('wax', 10), S), true);     // space for 10 flat bags (weight caps it at 8)
  assert.equal(pick(fitNew, cart({ wax: 9 })), 'M'); // 9 x 0.56 kg = 5.04 kg > Small's 5 kg
});

test('mixed carts', () => {
  assert.equal(pick(fitNew, cart({ wax: 1, heater: 1 })), 'M');
  assert.equal(pick(fitNew, cart({ wax: 2, kit: 1 })), 'XS'); // 23 + 23 + 13.7 = 59.7 cm, 1.65 kg
  assert.equal(pick(fitNew, cart({ wax: 2, kit: 2 })), 'S');
  assert.equal(pick(fitNew, cart({ tub: 2, kit: 1, wax: 2 })), 'M');
});

test('never a bigger box than before, across every cart of 0-6 of each product', () => {
  const rank = x => ['XS', 'S', 'M', 'L', 'XL', 'OVER'].indexOf(x);
  let better = 0;
  for (let a = 0; a <= 6; a++) for (let b = 0; b <= 6; b++) for (let c = 0; c <= 6; c++) for (let d = 0; d <= 6; d++) {
    if (!a && !b && !c && !d) continue;
    const ct = cart({ wax: a, heater: b, kit: c, tub: d });
    const was = pick(fitOld, ct), now = pick(fitNew, ct);
    assert.ok(rank(now) <= rank(was), `wax ${a} heater ${b} kit ${c} tub ${d}: ${was} -> ${now}`);
    if (rank(now) < rank(was)) better++;
  }
  assert.ok(better > 0);
});

test('a unit too big for every box is reported, not squeezed in', () => {
  assert.equal(fitNew([{ l: 61, w: 10, h: 5 }], BOXES[4]), false);
  assert.equal(fitNew([{ l: 42, w: 42, h: 5 }], BOXES[4]), false);
  assert.equal(fitNew([{ l: 10, w: 10, h: 70 }], BOXES[4]), false);
  assert.equal(fitNew([{ l: 60, w: 17, h: 8 }], BOXES[0]), true); // flush fit is allowed
});

test('admin preview packer agrees with the checkout packer', () => {
  const src = readFileSync(new URL('../../../shop-admin-packaging.js', import.meta.url), 'utf8');
  const ctx = { window: {} };
  vm.runInNewContext(src, ctx);
  const adminFit = ctx.window.ShopAdminPackaging.unitsFitInBox;
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let t = 0; t < 3000; t++) {
    const units = Array.from({ length: 1 + Math.floor(rnd() * 12) }, () => ({ l: 3 + rnd() * 40, w: 3 + rnd() * 30, h: 2 + rnd() * 30 }));
    for (const b of BOXES) assert.equal(adminFit(units, b[2], b[3], b[4]), unitsFitInBox(units, b[2], b[3], b[4]));
  }
});

test('admin preview: orders from before a price change are not flagged as mismatched', () => {
  const src = readFileSync(new URL('../../../shop-admin-packaging.js', import.meta.url), 'utf8');
  const ctx = { window: { ShopAdmin: { allProducts: [{ id: 'film-wax-collection', weight_kg: 0.56, length_cm: 23, width_cm: 9, height_cm: 7.7, pack_flat: true }] } } };
  vm.runInNewContext(src, ctx);
  const A = ctx.window.ShopAdminPackaging;
  const items = [{ productId: 'film-wax-collection', qty: 2 }];
  const old = A.getBoxIndicator({ items, delivery_method: 'door', delivery_fee: 74.38, created_at: '2026-11-27T10:00:00Z' });
  assert.equal(old.box, 'XS'); assert.equal(old.feeMismatch, false);
  const fresh = A.getBoxIndicator({ items, delivery_method: 'door', delivery_fee: 74.38, created_at: '2026-12-02T10:00:00Z' });
  assert.equal(fresh.feeMismatch, true);
  const right = A.getBoxIndicator({ items, delivery_method: 'door', delivery_fee: 86.51, created_at: '2026-12-02T10:00:00Z' });
  assert.equal(right.feeMismatch, false);
});

// ── Rate sync safety ──
const rate = (svc, box, price) => ({ rate: String(price), service_level: { code: `${svc}${box} - ECO` } });
const LIVE_L = [rate('L2L', 'XS', 59), rate('L2L', 'S', 69), rate('L2L', 'M', 79), rate('L2L', 'L', 109), rate('L2L', 'XL', 248)];
const LIVE_D = [rate('L2D', 'XS', 86.51), rate('L2D', 'S', 97.46), rate('L2D', 'M', 130.31), rate('L2D', 'L', 192.72), rate('L2D', 'XL', 327.41)];
const NOW = [['XS', 59, 86.51], ['S', 69, 97.46], ['M', 79, 130.31], ['L', 109, 192.72], ['XL', 248, 327.41]].map(([box_size, locker_fee, door_fee]) => ({ box_size, locker_fee, door_fee }));

test('rate sync: no change when prices match', () => {
  const p = planRateUpdate(NOW, LIVE_L, LIVE_D);
  assert.equal(p.ok, true); assert.deepEqual(p.changes, []);
});

test('rate sync: a fuel surcharge change updates door prices only', () => {
  const door = LIVE_D.map(r => ({ ...r, rate: String(Math.round(Number(r.rate) / 1.095 * 1.08 * 100) / 100) }));
  const p = planRateUpdate(NOW, LIVE_L, door);
  assert.equal(p.ok, true); assert.equal(p.changes.length, 5);
  assert.equal(p.changes[0].locker_fee, 59); assert.equal(p.changes[0].door_fee, 85.32);
});

test('rate sync: refuses incomplete, odd or wild replies', () => {
  assert.equal(planRateUpdate(NOW, LIVE_L.slice(1), LIVE_D).ok, false);                       // a box missing
  assert.equal(planRateUpdate(NOW, LIVE_L, LIVE_D.map(r => ({ ...r, rate: '0' }))).ok, false); // zero
  assert.equal(planRateUpdate(NOW, LIVE_L, LIVE_D.map(r => ({ ...r, rate: 'abc' }))).ok, false);
  assert.equal(planRateUpdate(NOW, LIVE_L.map(r => ({ ...r, rate: String(Number(r.rate) * 3) })), LIVE_D).ok, false); // tripled
  assert.equal(planRateUpdate(NOW, [], []).ok, false);
});

test('rate sync: ignores non-ECO services', () => {
  const extra = [...LIVE_L, { rate: '5', service_level: { code: 'L2LXS - EXPRESS' } }];
  assert.equal(planRateUpdate(NOW, extra, LIVE_D).ok, true);
});
