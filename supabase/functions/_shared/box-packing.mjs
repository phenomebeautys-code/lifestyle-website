/**
 * box-packing.mjs: does a set of units fit in one Pudo box?
 *
 * Units are { l, w, h } in cm, already oriented (pack_flat items lie on their largest face).
 * Units keep their height; they may turn 90 degrees on the box floor.
 *
 * Method: fill the box in layers. A layer is as tall as its tallest unit. Inside a layer, units go
 * in rows across the box width; each row runs along the 60 cm length. A unit goes into the first row
 * with room for it, else starts a new row. Every placement is a real, non-overlapping position, so a
 * "fits" answer is always physically possible. Two orientation preferences are tried per layer and
 * the one that places more units wins.
 *
 * The admin preview (shop-admin-packaging.js) carries a copy of this function; a test checks they agree.
 */
const EPS = 1e-9;

function packLayer(units, BL, BW, preferTurned) {
  const rows = []; // { depth, usedL }
  let usedDepth = 0;
  const placed = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const turns = preferTurned ? [[u.w, u.l], [u.l, u.w]] : [[u.l, u.w], [u.w, u.l]];
    let done = false;
    // 1. An existing row with room.
    for (const [along, depth] of turns) {
      const row = rows.find(r => depth <= r.depth + EPS && r.usedL + along <= BL + EPS);
      if (row) { row.usedL += along; done = true; break; }
    }
    // 2. A new row across the width.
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

export function unitsFitInBox(units, BL, BW, BH) {
  // Largest footprint first packs rows tighter; tallest first keeps layers even.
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
