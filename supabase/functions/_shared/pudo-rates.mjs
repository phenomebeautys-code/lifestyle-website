/**
 * pudo-rates.mjs: turns Pudo's live rate replies into a safe update for pudo_rates.
 * Used by sync-pudo-rates; tested in box-packing.test.mjs.
 */
export const BOXES = ['XS', 'S', 'M', 'L', 'XL'];

// Pudo names boxes "V4-XS" etc. and service codes "L2LXS - ECO" / "L2DXS - ECO".
function priceByBox(rates, prefix) {
  const out = {};
  for (const r of Array.isArray(rates) ? rates : []) {
    const code = String(r?.service_level?.code || '');
    const m = code.match(new RegExp(`^${prefix}(XS|S|M|L|XL)\\b`));
    if (!m || !/ECO/.test(code)) continue;
    const price = Number(r.rate);
    if (Number.isFinite(price)) out[m[1]] = Math.round(price * 100) / 100;
  }
  return out;
}

/**
 * current: rows { box_size, locker_fee, door_fee }; lockerRates / doorRates: Pudo `rates` arrays.
 * Returns { ok: true, changes, prices } or { ok: false, reason }.
 */
export function planRateUpdate(current, lockerRates, doorRates) {
  const locker = priceByBox(lockerRates, 'L2L');
  const door = priceByBox(doorRates, 'L2D');
  const prices = {};
  for (const box of BOXES) {
    const l = locker[box], d = door[box];
    if (!(l >= 10 && l <= 2000) || !(d >= 10 && d <= 2000)) return { ok: false, reason: `Missing or odd price for ${box}` };
    prices[box] = { locker_fee: l, door_fee: d };
  }
  const changes = [];
  for (const row of current) {
    const next = prices[row.box_size];
    if (!next) continue;
    for (const k of ['locker_fee', 'door_fee']) {
      const was = Number(row[k]);
      if (was > 0 && (next[k] < was * 0.5 || next[k] > was * 2)) {
        return { ok: false, reason: `${row.box_size} ${k} jump from ${was} to ${next[k]} looks wrong; not applied` };
      }
    }
    if (Math.abs(Number(row.locker_fee) - next.locker_fee) > 0.004 || Math.abs(Number(row.door_fee) - next.door_fee) > 0.004) {
      changes.push({ box_size: row.box_size, ...next });
    }
  }
  return { ok: true, changes, prices };
}
