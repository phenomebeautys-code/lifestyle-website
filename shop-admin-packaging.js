/* ─── PACKAGING / BOX-SIZE CALCULATOR ──────────
   Mirrors supabase/functions/_shared/packaging-engine.ts and the
   get-shipping-quote edge function: same bin-packing algorithm, same
   Pudo tiers, so the admin sees exactly what the storefront would quote.
   Products ship in their real, as-measured packaging (shipper/candle
   boxes etc) — a flush, zero-clearance fit is fine, no padding added. */
(function () {
  'use strict';

  const BOX_ORDER = ['XS', 'S', 'M', 'L', 'XL'];

  // Fallback tiers if the live pudo_rates fetch fails — kept in sync with the DB.
  // Prices from Pudo's live rate API (national, VAT incl.; door includes the fuel surcharge).
  // The live pudo_rates table is read on load and replaces these; sync-pudo-rates keeps it current.
  let pudoRates = [
    { box_size: 'XS', max_weight_kg: 2,  max_length_cm: 60, max_width_cm: 17, max_height_cm: 8,  locker_fee: 59.00,  door_fee: 86.51 },
    { box_size: 'S',  max_weight_kg: 5,  max_length_cm: 60, max_width_cm: 41, max_height_cm: 8,  locker_fee: 69.00,  door_fee: 97.46 },
    { box_size: 'M',  max_weight_kg: 10, max_length_cm: 60, max_width_cm: 41, max_height_cm: 19, locker_fee: 79.00,  door_fee: 130.31 },
    { box_size: 'L',  max_weight_kg: 15, max_length_cm: 60, max_width_cm: 41, max_height_cm: 41, locker_fee: 109.00, door_fee: 192.72 },
    { box_size: 'XL', max_weight_kg: 20, max_length_cm: 60, max_width_cm: 41, max_height_cm: 69, locker_fee: 248.00, door_fee: 327.41 },
  ];
  // When prices last changed. Orders placed before this were charged older prices, so their fee is
  // not compared with today's (no false "mismatch" warnings on old orders).
  let ratesChangedAt = Date.parse('2026-11-29T00:00:00Z');
  let ratesLoaded = false;

  async function loadPudoRates() {
    try {
      const res = await fetch(
        `${window.ShopAdmin.SUPA_URL}/rest/v1/pudo_rates?select=box_size,max_weight_kg,max_length_cm,max_width_cm,max_height_cm,locker_fee,door_fee,updated_at`,
        { headers: { apikey: window.ShopAdmin.SUPA_ANON, Authorization: `Bearer ${window.ShopAdmin.SUPA_ANON}` } }
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length) {
          pudoRates = data.sort((a, b) => Number(a.max_weight_kg) - Number(b.max_weight_kg));
          const changed = Math.max(...data.map(r => Date.parse(r.updated_at) || 0));
          if (changed > 0) ratesChangedAt = changed;
        }
      }
    } catch {
      /* keep fallback tiers */
    } finally {
      ratesLoaded = true;
    }
  }

  function getPackedDimensions(p) {
    const dims = [Number(p.length_cm), Number(p.width_cm), Number(p.height_cm)].sort((a, b) => b - a);
    if (p.pack_flat) return { l: dims[0], w: dims[1], h: dims[2] };
    return { l: Number(p.length_cm), w: Number(p.width_cm), h: Number(p.height_cm) };
  }

  /* Same packer as supabase/functions/_shared/box-packing.mjs (a test checks they agree).
     Layers as tall as their tallest unit; inside a layer, rows across the width, each row along
     the 60 cm length; units may turn 90 degrees on the floor. Every placement is physically real. */
  const EPS = 1e-9;
  function packLayer(units, BL, BW, preferTurned) {
    const rows = [];
    let usedDepth = 0;
    const placed = [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const turns = preferTurned ? [[u.w, u.l], [u.l, u.w]] : [[u.l, u.w], [u.w, u.l]];
      let done = false;
      for (const [along, depth] of turns) {
        const row = rows.find(r => depth <= r.depth + EPS && r.usedL + along <= BL + EPS);
        if (row) { row.usedL += along; done = true; break; }
      }
      if (!done) {
        for (const [along, depth] of turns) {
          if (along <= BL + EPS && usedDepth + depth <= BW + EPS) {
            rows.push({ depth, usedL: along });
            usedDepth += depth;
            done = true;
            break;
          }
        }
      }
      if (done) placed.push(i);
    }
    return placed;
  }

  function unitsFitInBox(units, BL, BW, BH) {
    let remaining = [...units].sort((a, b) => (b.h - a.h) || (b.l * b.w - a.l * a.w));
    let usedHeight = 0;
    while (remaining.length) {
      const layerH = remaining[0].h;
      if (usedHeight + layerH > BH + EPS) return false;
      usedHeight += layerH;
      const a = packLayer(remaining, BL, BW, false);
      const b = packLayer(remaining, BL, BW, true);
      const placed = b.length > a.length ? b : a;
      if (!placed.length) return false;
      const taken = new Set(placed);
      remaining = remaining.filter((_, i) => !taken.has(i));
    }
    return true;
  }

  function fitsInBox(units, box) {
    return unitsFitInBox(units, Number(box.max_length_cm), Number(box.max_width_cm), Number(box.max_height_cm));
  }

  /* Returns { box, totalWeightKg, maxHeightCm, missingDims, oversized } */
  function computeOrderBox(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const productMap = {};
    (window.ShopAdmin.allProducts || []).forEach(p => { productMap[p.id] = p; });

    const units = [];
    const missingDims = [];
    let totalWeightKg = 0;

    items.forEach(item => {
      const qty = Math.max(1, Number(item.qty) || 1);
      const p = productMap[item.productId];
      const hasDims = p && Number(p.length_cm) > 0 && Number(p.width_cm) > 0 && Number(p.height_cm) > 0 && Number(p.weight_kg) > 0;

      if (!hasDims) {
        missingDims.push(item.name || item.productId || 'Unknown item');
        return;
      }

      const packed = getPackedDimensions(p);
      for (let i = 0; i < qty; i++) units.push(packed);
      totalWeightKg += Number(p.weight_kg) * qty;
    });

    totalWeightKg = Math.round(totalWeightKg * 1000) / 1000;
    const maxHeightCm = units.reduce((m, u) => Math.max(m, u.h), 0);

    if (missingDims.length === items.length && items.length > 0) {
      return { box: null, totalWeightKg: null, maxHeightCm: null, missingDims, oversized: false, unresolved: true };
    }

    for (const rate of pudoRates) {
      if (totalWeightKg > Number(rate.max_weight_kg)) continue;
      if (fitsInBox(units, rate)) {
        return { box: rate.box_size, totalWeightKg, maxHeightCm, missingDims, oversized: false, unresolved: false };
      }
    }

    return { box: null, totalWeightKg, maxHeightCm, missingDims, oversized: true, unresolved: false };
  }

  function expectedFeeForBox(boxSize, deliveryMethod) {
    const rate = pudoRates.find(r => r.box_size === boxSize);
    if (!rate) return null;
    return deliveryMethod === 'locker' ? Number(rate.locker_fee) : Number(rate.door_fee);
  }

  /* Returns { label, cls, title } for rendering as a small badge */
  function getBoxIndicator(order) {
    const result = computeOrderBox(order);

    if (result.unresolved) {
      return { label: 'Box: ?', cls: 'badge-box badge-box-unknown', title: `Missing dimensions for: ${result.missingDims.join(', ')}` };
    }

    if (result.oversized) {
      return { label: 'Oversized', cls: 'badge-box badge-box-mismatch', title: `Doesn't fit any Pudo box (max weight ${result.totalWeightKg}kg / height ${result.maxHeightCm}cm)` };
    }

    const expectedFee = expectedFeeForBox(result.box, order.delivery_method || 'door');
    const chargedFee = order.delivery_fee != null ? Number(order.delivery_fee) : null;
    // Free delivery over the owner's threshold is recorded on the order; R0 is then correct.
    const freeDelivery = order.delivery_meta && order.delivery_meta.free_delivery === true;
    // Orders placed before the last price change were charged the prices of the day: not compared.
    const placedAt = Date.parse(order.created_at) || 0;
    const olderPrices = placedAt > 0 && placedAt < ratesChangedAt;
    const feeMismatch = !freeDelivery && !olderPrices && expectedFee != null && chargedFee != null && Math.abs(expectedFee - chargedFee) > 0.5;

    let title = `Recommended: ${result.box} box — ${result.totalWeightKg}kg, tallest item ${result.maxHeightCm}cm`;
    if (expectedFee != null) title += ` — expected fee R${expectedFee.toFixed(2)}`;
    if (feeMismatch) title += ` (charged R${chargedFee.toFixed(2)} — MISMATCH)`;
    else if (olderPrices && chargedFee != null) title += ` (charged R${chargedFee.toFixed(2)} at the prices of the day)`;
    if (result.missingDims.length) title += ` — missing dims for: ${result.missingDims.join(', ')} (partial estimate)`;

    return {
      label: `Box: ${result.box}${feeMismatch ? ' ⚠' : ''}`,
      cls: `badge-box ${feeMismatch ? 'badge-box-mismatch' : 'badge-box-' + result.box.toLowerCase()}`,
      title,
      box: result.box,
      expectedFee,
      chargedFee,
      feeMismatch,
      totalWeightKg: result.totalWeightKg,
      maxHeightCm: result.maxHeightCm,
    };
  }

  function renderBoxBadge(order) {
    const ind = getBoxIndicator(order);
    const span = document.createElement('span');
    span.className = 'badge ' + ind.cls;
    span.title = ind.title;
    const dot = document.createElement('span');
    dot.className = 'box-dot';
    span.appendChild(dot);
    span.appendChild(document.createTextNode(' ' + ind.label));
    return span;
  }

  window.ShopAdminPackaging = {
    loadPudoRates,
    computeOrderBox,
    expectedFeeForBox,
    getBoxIndicator,
    renderBoxBadge,
    BOX_ORDER,
    unitsFitInBox,
  };
})();
