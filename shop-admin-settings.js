/* ─── SETTINGS: free delivery over a set amount ─────────────────────────
   Saved through shop-admin `save_free_delivery`. The cart and checkout read
   it from the public shop-config function; create-order enforces it.
──────────────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const money = n => 'R' + Number(n || 0).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function summary(rule) {
    if (!rule.enabled) return 'Off. Every order pays the Pudo delivery rate.';
    const where = rule.methods.length === 2 ? 'locker and door delivery' : rule.methods[0] === 'locker' ? 'locker delivery only' : 'door delivery only';
    return `On. Orders of ${money(rule.threshold)} or more (products, before delivery) get free ${where}.`;
  }

  function fill(rule) {
    $('fdEnabled').checked = rule.enabled;
    $('fdThreshold').value = rule.threshold != null ? rule.threshold : '';
    $('fdLocker').checked = rule.methods.includes('locker');
    $('fdDoor').checked = rule.methods.includes('door');
    $('fdSummary').textContent = summary(rule);
    toggle();
  }

  function toggle() {
    $('fdFields').classList.toggle('is-off', !$('fdEnabled').checked);
  }

  async function load() {
    $('fdSummary').textContent = 'Loading…';
    try {
      const res = await callEdge({ action: 'get_settings', password: window.ShopAdmin.adminToken });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load settings.');
      fill(data.free_delivery);
      if (window.ShopAdminPudo && $('psSummary')) {
        window.ShopAdminPudo.call('get_pudo_sender').then(d => fillSender(d.pudo_sender || {}))
          .catch(err => { $('psSummary').textContent = err.message; });
      }
    } catch (err) {
      $('fdSummary').textContent = err.message;
      if ($('psSummary')) $('psSummary').textContent = err.message;
    }
  }

  /* ── Pudo sender (drop-off locker) and Pudo account ───────────────────── */
  function fillSender(s) {
    if (!$('psTerminal')) return;
    $('psTerminal').value = s.terminal_id || '';
    $('psTerminalName').value = s.terminal_name || '';
    $('psName').value = s.name || '';
    $('psEmail').value = s.email || '';
    $('psMobile').value = s.mobile_number || '';
    $('psSummary').textContent = s.terminal_id
      ? `Parcels are booked from ${s.terminal_name ? s.terminal_name + ' (' + s.terminal_id + ')' : s.terminal_id}.`
      : 'Not set yet. Add your drop-off locker to book parcels from an order.';
  }

  async function saveSender() {
    const pudo_sender = {
      terminal_id: $('psTerminal').value.trim(), terminal_name: $('psTerminalName').value.trim(),
      name: $('psName').value.trim(), email: $('psEmail').value.trim(), mobile_number: $('psMobile').value.trim(),
    };
    if (!pudo_sender.terminal_id) { showToast('Enter your drop-off locker code.', true); return; }
    $('psSave').disabled = true;
    try {
      const data = await window.ShopAdminPudo.call('save_pudo_sender', { pudo_sender });
      fillSender(data.pudo_sender);
      showToast('Pudo drop-off locker saved.');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      $('psSave').disabled = false;
    }
  }

  async function account(statement) {
    const body = $('paBody');
    const btn = statement ? $('paStatement') : $('paLoad');
    btn.disabled = true;
    if (!statement) body.innerHTML = '<p class="ops-hint"><span class="spinner"></span> Loading…</p>';
    try {
      const data = await window.ShopAdminPudo.call('pudo_account', { statement: !!statement });
      if (statement) { window.open(data.statement, '_blank', 'noopener'); return; }
      const d = data.deliveries || [];
      const cost = d.reduce((t, r) => t + (r.cost || 0), 0), charged = d.reduce((t, r) => t + (r.charged || 0), 0);
      const esc2 = v => esc(String(v == null ? '' : v));
      body.innerHTML = `
        <div class="ops-block">
          <div class="ops-label">Deliveries booked here (last 90 days)</div>
          ${d.length ? `<p class="ops-hint">${d.length} parcel${d.length === 1 ? '' : 's'}: Pudo charged ${money(cost)}, customers paid ${money(charged)} (${charged - cost >= 0 ? 'covered' : 'short'} by ${money(Math.abs(charged - cost))}).</p>
          <div class="ops-scroll"><table class="ops-table"><thead><tr><th>Date</th><th>Waybill</th><th>Service</th><th class="num">Pudo</th><th class="num">Customer</th></tr></thead><tbody>
          ${d.map(r => `<tr><td>${esc2(new Date(r.created_at).toLocaleDateString('en-ZA'))}</td><td>${esc2(r.waybill || '')}</td><td>${esc2(r.service || '')}</td><td class="num">${money(r.cost)}</td><td class="num">${money(r.charged)}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="ops-hint">No parcels booked from the admin yet.</p>'}
        </div>
        <div class="ops-block">
          <div class="ops-label">Pudo account transactions</div>
          ${(data.transactions || []).length ? `<div class="ops-scroll"><table class="ops-table"><thead><tr><th>Date</th><th>Type</th><th>Detail</th><th class="num">Amount</th></tr></thead><tbody>
          ${data.transactions.map(t => `<tr><td>${esc2(t.date || '')}</td><td>${esc2((t.type || '').replace(/-/g, ' '))}</td><td>${esc2(t.description || (t.shipment_id ? 'Shipment ' + t.shipment_id : ''))}</td><td class="num">${money(t.amount)}</td></tr>`).join('')}
          </tbody></table></div>` : `<p class="ops-hint">${data.transactions_ok ? 'Pudo lists no transactions on this account yet. Top-ups and charges may only show on the statement.' : 'Pudo did not return transactions just now.'}</p>`}
        </div>`;
    } catch (err) {
      if (statement) showToast(err.message, true); else body.innerHTML = `<div class="ops-alert ops-alert--soft">${esc(err.message)}</div>`;
    } finally {
      btn.disabled = false;
    }
  }

  async function save() {
    const enabled = $('fdEnabled').checked;
    const threshold = Number($('fdThreshold').value);
    const methods = [$('fdLocker').checked && 'locker', $('fdDoor').checked && 'door'].filter(Boolean);
    if (enabled && !(threshold >= 1 && threshold <= 100000)) { showToast('Enter an amount between R1 and R100 000.', true); return; }
    if (enabled && !methods.length) { showToast('Choose locker, door or both.', true); return; }
    $('fdSave').disabled = true;
    try {
      const res = await callEdge({ action: 'save_free_delivery', password: window.ShopAdmin.adminToken,
        free_delivery: { enabled, threshold: $('fdThreshold').value === '' ? null : threshold, methods } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save.');
      fill(data.free_delivery);
      showToast(data.free_delivery.enabled ? 'Free delivery is on. Shoppers see it within a few minutes.' : 'Free delivery is off.');
    } catch (err) {
      showToast(err.message, true);
    } finally {
      $('fdSave').disabled = false;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('fdEnabled').addEventListener('change', toggle);
    $('fdSave').addEventListener('click', save);
    if ($('psSave')) $('psSave').addEventListener('click', saveSender);
    if ($('paLoad')) $('paLoad').addEventListener('click', () => account(false));
    if ($('paStatement')) $('paStatement').addEventListener('click', () => account(true));
  });

  window.ShopAdminSettings = { load };
})();
