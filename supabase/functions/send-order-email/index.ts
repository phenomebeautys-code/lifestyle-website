/**
 * send-order-email  (PhenomeBeauty shop)
 * Internal Edge Function — called by other functions using service role.
 * Never exposed directly to the browser.
 *
 * Accepted body:
 *   { type: 'order_placed',      order_id: string }
 *   { type: 'payment_received',  order_id: string }
 *   { type: 'status_update',     order_id: string, status: 'dispatched' | 'delivered' }
 *
 * Env vars required:
 *   RESEND_API_KEY             — re_... key scoped to phenomebeauty.co.za
 *   SUPABASE_URL               — injected automatically
 *   SUPABASE_SERVICE_ROLE_KEY  — injected automatically
 *
 * Synced from live version 26, plus discount, free-delivery and gift card lines in the totals,
 * and gift card purchase wording (delivery_method 'digital').
 * Nov 2026: customer emails restyled to the brand tokens of the marketing and gift card emails
 * (cream, blush card, black footer, Abril wordmark, Montserrat), logo hosted on the site.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const RESEND_API  = 'https://api.resend.com/emails';
const FROM        = 'PhenomeBeauty Orders <orders@phenomebeauty.co.za>';
const ADMIN_EMAIL = 'phenomebeautys@gmail.com';
const STORE_URL   = 'https://www.phenomebeauty.co.za';
const LOGO_URL    = `${STORE_URL}/assets/brand/pb-logo-email.png`;
const WA_LINK     = 'https://wa.me/27745115725';

/* Brand tokens, the same as the marketing and gift card emails (_shared/campaigns.mjs). */
const T = { cream: '#F3F1E8', paper: '#FAF9F5', blush: '#F2C6C2', ink: '#000000', muted: '#555555' };
const SANS  = 'Montserrat,Helvetica,Arial,sans-serif';
const SERIF = "'Abril Fatface',Georgia,'Times New Roman',serif";

function esc(str: string | null | undefined): string {
  return (str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function fmt(n: number | null | undefined): string {
  return 'R' + (Number(n) || 0).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function shortId(id: string): string {
  return String(id).slice(0, 8).toUpperCase();
}
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric' });
}
function hasDiscount(order: Record<string, any>): boolean {
  return Number(order.discount_amount || 0) > 0;
}
function deliveryText(order: Record<string, any>): string {
  return order.delivery_meta?.free_delivery === true && Number(order.delivery_fee) === 0 ? 'Free' : fmt(order.delivery_fee);
}

function deliveryLabel(order: Record<string, any>): { method: string; address: string } {
  if (order.delivery_method === 'digital') {
    return { method: 'Gift card by email', address: order.delivery_address || '' };
  }
  if (order.delivery_method === 'locker') {
    const meta = order.delivery_meta || {};
    return {
      method:  'Pudo Locker Collection',
      address: [meta.locker_name, meta.locker_address].filter(Boolean).join(' — '),
    };
  }
  return {
    method:  'Door Delivery',
    address: order.delivery_address || '',
  };
}

/* ── Building blocks (tables and inline styles, so every mail app shows them the same) ── */
const P = (html: string, extra = '') => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;${extra}">${html}</p>`;

function badge(label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;"><tr><td bgcolor="${T.paper}" style="background:${T.paper};border-radius:999px;padding:6px 14px;font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:${T.ink};">${esc(label)}</td></tr></table>`;
}

function box(label: string, inner: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${T.paper}" style="background:${T.paper};border-radius:20px;margin:8px 0 16px;"><tr><td style="padding:18px 20px;">
    <div style="font-size:11px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:${T.muted};margin:0 0 10px;">${esc(label)}</div>
    ${inner}
  </td></tr></table>`;
}

function button(label: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px;"><tr><td bgcolor="${T.ink}" style="background:${T.ink};border-radius:999px;">
    <a href="${esc(href)}" style="display:inline-block;padding:15px 30px;font-size:15px;font-weight:600;color:${T.cream};text-decoration:none;">${esc(label)}</a></td></tr></table>`;
}

function itemsHTML(items: any[]): string {
  if (!items?.length) return `<div style="font-size:14px;color:${T.muted};">No items</div>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${items.map((i, n) => `
    <tr><td style="padding:${n ? '12px' : '0'} 0 12px;${n < items.length - 1 ? 'border-bottom:1px solid rgba(0,0,0,0.08);' : ''}font-size:15px;line-height:1.45;vertical-align:top;">
      <strong style="font-weight:600;">${esc(i.name)}</strong>
      ${i.variant ? `<div style="font-size:13px;color:${T.muted};">${esc(i.variant)}</div>` : ''}
      ${i.size    ? `<div style="font-size:13px;color:${T.muted};">Size: ${esc(i.size)}</div>` : ''}
      <div style="font-size:13px;color:${T.muted};">Qty: ${i.qty}</div>
    </td><td align="right" style="padding:${n ? '12px' : '0'} 0 12px 16px;${n < items.length - 1 ? 'border-bottom:1px solid rgba(0,0,0,0.08);' : ''}font-size:15px;font-weight:600;white-space:nowrap;vertical-align:top;">${fmt(i.price * i.qty)}</td></tr>`).join('')}
  </table>`;
}

function totalsHTML(order: Record<string, any>): string {
  const row = (label: string, value: string) => `<tr><td style="padding:4px 0;font-size:14px;color:${T.muted};">${label}</td><td align="right" style="padding:4px 0;font-size:14px;color:${T.muted};white-space:nowrap;">${value}</td></tr>`;
  let html = '';
  if (order.subtotal != null) html += row('Subtotal', fmt(order.subtotal));
  if (hasDiscount(order)) html += row(`Discount${order.discount_code ? ' (' + esc(order.discount_code) + ')' : ''}`, `&minus;${fmt(order.discount_amount)}`);
  if (order.delivery_fee != null && order.delivery_method !== 'digital') html += row('Delivery', deliveryText(order));
  if (Number(order.gift_card_amount || 0) > 0) html += row('Gift card', `&minus;${fmt(order.gift_card_amount)}`);
  html += `<tr><td style="padding:12px 0 0;border-top:1px solid rgba(0,0,0,0.12);font-size:17px;font-weight:600;">Total</td><td align="right" style="padding:12px 0 0;border-top:1px solid rgba(0,0,0,0.12);font-size:17px;font-weight:600;white-space:nowrap;">${fmt(order.total_amount)}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;">${html}</table>`;
}

function orderBox(order: Record<string, any>): string {
  const items = Array.isArray(order.items) ? order.items : [];
  return box(`Order #${shortId(order.id)}`, itemsHTML(items) + totalsHTML(order));
}

function deliveryBox(order: Record<string, any>): string {
  const d = deliveryLabel(order);
  return box('Delivery', `<div style="font-size:15px;font-weight:600;">${esc(d.method)}</div>${d.address ? `<div style="font-size:14px;color:${T.muted};margin-top:4px;line-height:1.5;">${esc(d.address)}</div>` : ''}`);
}

function giftBox(order: Record<string, any>): string {
  return order.is_gift && order.gift_message
    ? box('Gift message', `<div style="font-size:15px;font-style:italic;line-height:1.6;">&ldquo;${esc(order.gift_message)}&rdquo;</div>`) : '';
}

function signatureHTML(): string {
  return P(`Warm regards,<br><strong style="font-weight:600;">Shu-meez</strong><br>Phenomebeauty`, 'margin-top:8px;');
}

/** The shared frame: logo and wordmark, blush card, black footer. Same as the marketing emails. */
function frame(opts: { title: string; preheader: string; heading: string; body: string; email: string }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><link href="https://fonts.googleapis.com/css2?family=Abril+Fatface&family=Montserrat:wght@400;500;600&display=swap" rel="stylesheet"><title>${esc(opts.title)}</title>
<style>@media (max-width:600px){.pb-card{padding:32px 22px 28px !important;border-radius:32px 32px 0 0 !important}.pb-foot{padding:24px 22px !important;border-radius:0 0 32px 32px !important}.pb-h1{font-size:26px !important}.pb-word{font-size:28px !important}}</style></head>
<body bgcolor="${T.cream}" style="margin:0;padding:0;background:${T.cream};font-family:${SANS};color:${T.ink};">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${T.cream}" style="background:${T.cream};"><tr><td align="center" bgcolor="${T.cream}" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td style="padding:0 8px 20px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:middle;"><img src="${LOGO_URL}" width="64" height="64" alt="Phenomebeauty logo" style="display:block;width:64px;height:64px;border-radius:50%;border:0;"></td>
        <td class="pb-word" style="vertical-align:middle;padding-left:16px;font-family:${SERIF};font-size:34px;line-height:1;color:${T.ink};">Phenomebeauty</td>
      </tr></table>
    </td></tr>
    <tr><td class="pb-card" bgcolor="${T.blush}" style="background:${T.blush};border-radius:48px 48px 0 0;padding:40px 32px 36px;">
      <h1 class="pb-h1" style="margin:0 0 20px;font-weight:500;font-size:30px;line-height:1.15;letter-spacing:-0.01em;">${esc(opts.heading)}</h1>
      ${opts.body}
    </td></tr>
    <tr><td class="pb-foot" bgcolor="${T.ink}" style="background:${T.ink};border-radius:0 0 48px 48px;padding:28px 32px;color:${T.cream};font-size:13px;line-height:1.6;">
      <p style="margin:0 0 6px;font-weight:600;">Phenomebeauty</p>
      <p style="margin:0 0 12px;opacity:0.8;">Questions? WhatsApp <a href="${WA_LINK}" style="color:${T.cream};text-decoration:none;">+27 74 511 5725</a> &middot; <a href="${STORE_URL}" style="color:${T.cream};text-decoration:none;">phenomebeauty.co.za</a></p>
      <p style="margin:0;opacity:0.7;font-size:12px;">This email was sent to ${esc(opts.email)} because you placed an order with Phenomebeauty.</p>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

function buildOrderPlaced(order: Record<string, any>, reminder = false): { subject: string; html: string } {
  const orderNo = shortId(order.id);
  const subject = `Your PhenomeBeauty order #${orderNo} is confirmed`;
  const intro = reminder
    ? P(`Hi <strong style="font-weight:600;">${esc(order.customer_name)}</strong>,`) +
      P('This is a friendly reminder that payment for this order is still outstanding.') +
      P('If you have already paid, please contact us so we can check your payment status. We will begin preparing your order once payment is confirmed.')
    : P(`Hi <strong style="font-weight:600;">${esc(order.customer_name)}</strong>,`) +
      P('Thank you for choosing Phenomebeauty.') +
      P("We've received your order and it is currently awaiting payment confirmation. Once payment has been received, we'll begin preparing your order with care.");
  const body = badge('Payment pending') + intro + orderBox(order) + deliveryBox(order) + giftBox(order) +
    P('Thank you for making yourself a priority.', 'margin-top:8px;') + signatureHTML();
  const html = frame({ title: subject, preheader: reminder ? 'Your order is still awaiting payment.' : 'We have your order. Payment is pending.',
    heading: reminder ? 'A quick payment reminder.' : 'Order received.', body, email: order.customer_email });
  return { subject, html };
}

function buildPaymentReceived(order: Record<string, any>): { subject: string; html: string } {
  const orderNo = shortId(order.id);
  const paidAt  = order.paid_at ? formatDate(order.paid_at) : formatDate(order.created_at);
  const subject = `Payment received — order #${orderNo} is being prepared`;
  const digital = order.delivery_method === 'digital';
  const next = digital
    ? `Your gift card is being emailed to ${esc(order.delivery_meta?.gift_card?.recipient_name || 'the recipient')} at ${esc(order.delivery_meta?.gift_card?.recipient_email || '')}. It usually arrives within a few minutes.`
    : "We're now preparing your order and will have it on its way to you soon.";
  const updates = digital ? '' : P(order.delivery_method === 'locker'
    ? "We'll email you when your order is on its way. <strong style=\"font-weight:600;\">The Courier Guy (Pudo)</strong> will also send you tracking updates and your <strong style=\"font-weight:600;\">collection PIN</strong> by SMS."
    : "We'll email you when your order is on its way. <strong style=\"font-weight:600;\">The Courier Guy (Pudo)</strong> will also send you tracking and delivery updates by SMS.");
  const body = badge('Payment confirmed') +
    P(`Hi <strong style="font-weight:600;">${esc(order.customer_name)}</strong>,`) +
    P(`Your payment of <strong style="font-weight:600;">${fmt(order.total_amount)}</strong> was received on ${paidAt}.`) +
    P(next) + orderBox(order) + deliveryBox(order) + giftBox(order) + updates + signatureHTML();
  const html = frame({ title: subject, preheader: `Payment of ${fmt(order.total_amount)} received.`, heading: 'Payment confirmed.', body, email: order.customer_email });
  return { subject, html };
}

function buildAdminPaymentNotification(order: Record<string, any>): { subject: string; html: string } {
  const orderNo  = shortId(order.id);
  const delivery = deliveryLabel(order);
  const items    = Array.isArray(order.items) ? order.items : [];
  const paidAt   = order.paid_at ? formatDate(order.paid_at) : formatDate(order.created_at);

  const subject = `[NEW ORDER] #${orderNo} — ${esc(order.customer_name)} — ${fmt(order.total_amount)}`;

  const itemLines = items.map((i: any) =>
    `${i.qty}x ${i.name}${i.variant ? ' (' + i.variant + ')' : ''}${i.size ? ' [' + i.size + ']' : ''} — ${fmt(i.price * i.qty)}`
  ).join('<br>');

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    body { margin:0; padding:0; background:#ffffff; font-family:Arial,sans-serif; color:#1a1a1a; }
    .wrap { max-width:600px; margin:0 auto; padding:32px 24px; }
    h2 { font-size:18px; font-weight:700; margin:0 0 20px; color:#1a1a1a; }
    table { width:100%; border-collapse:collapse; font-size:14px; }
    td { padding:8px 0; border-bottom:1px solid #eeeeee; vertical-align:top; }
    td:first-child { font-weight:700; width:160px; color:#555555; }
    .total { font-size:16px; font-weight:700; color:#1a1a1a; }
  </style>
  </head>
<body><div class="wrap">
  <h2>New paid order — #${orderNo}</h2>
  <table>
    <tr><td>Customer</td><td>${esc(order.customer_name)}</td></tr>
    <tr><td>Email</td><td>${esc(order.customer_email)}</td></tr>
    <tr><td>Phone</td><td>${esc(order.customer_phone || '—')}</td></tr>
    <tr><td>Paid on</td><td>${paidAt}</td></tr>
    <tr><td>Delivery</td><td>${esc(delivery.method)}${delivery.address ? '<br>' + esc(delivery.address) : ''}</td></tr>
    <tr><td>Items</td><td>${itemLines || '—'}</td></tr>
    ${order.subtotal   != null ? `<tr><td>Subtotal</td><td>${fmt(order.subtotal)}</td></tr>` : ''}
    ${hasDiscount(order) ? `<tr><td>Discount</td><td>&minus;${fmt(order.discount_amount)}${order.discount_code ? ' (code ' + esc(order.discount_code) + ')' : ''}</td></tr>` : ''}
    ${order.delivery_fee != null && order.delivery_method !== 'digital' ? `<tr><td>Delivery fee</td><td>${deliveryText(order)}</td></tr>` : ''}
    ${Number(order.gift_card_amount || 0) > 0 ? `<tr><td>Gift card</td><td>&minus;${fmt(order.gift_card_amount)}</td></tr>` : ''}
    <tr><td>Total</td><td class="total">${fmt(order.total_amount)}</td></tr>
    ${order.is_gift ? `<tr><td>Gift order</td><td>${order.gift_message ? '&ldquo;' + esc(order.gift_message) + '&rdquo;' : 'Yes (no message)'}</td></tr>` : ''}
    ${order.notes ? `<tr><td>Notes</td><td>${esc(order.notes)}</td></tr>` : ''}
  </table>
</div></body></html>`;

  return { subject, html };
}

/* ── 3. status_update ── sent when admin marks dispatched or delivered ──────── */
function buildStatusUpdate(order: Record<string, any>, status: string): { subject: string; html: string } {
  const orderNo      = shortId(order.id);
  const isDispatched = status === 'dispatched';
  const isLocker     = order.delivery_method === 'locker';
  const subject = isDispatched
    ? `Your PhenomeBeauty order #${orderNo} is on its way`
    : `Your PhenomeBeauty order #${orderNo} has been delivered`;
  const hi = P(`Hi <strong style="font-weight:600;">${esc(order.customer_name)}</strong>,`);
  const strong = (t: string) => `<strong style="font-weight:600;">${t}</strong>`;

  const note = isDispatched ? (isLocker
    ? box('Collecting your order',
        P(`Your parcel is heading to your chosen ${strong('Pudo locker')}.`, 'font-size:15px;') +
        P(`The Courier Guy will send you a ${strong('PIN code')} by SMS and email once your parcel arrives at the locker. You need that PIN to open the locker and collect your order.`, 'font-size:15px;') +
        P('Please collect your parcel within 36 hours of receiving the PIN.', 'font-size:15px;margin:0;'))
    : box('Your delivery',
        P(`Your parcel is on its way to your door with ${strong('The Courier Guy')}.`, 'font-size:15px;') +
        P('Keep an eye on your phone: you will get an SMS or email when your courier is on the way.', 'font-size:15px;margin:0;'))
  ) : '';

  const body = isDispatched
    ? badge('On its way') + hi + P('Your order is on its way.') +
      P(`We've carefully packed your Phenomebeauty order and it has been handed to ${strong('The Courier Guy (Pudo)')} for delivery.`) +
      note + orderBox(order) + deliveryBox(order) + P('Thank you for choosing Phenomebeauty.', 'margin-top:8px;') + signatureHTML()
    : badge('Delivered') + hi + P('Your order has been delivered.') +
      P('We hope you enjoy your Phenomebeauty essentials and that they serve you well in the routines and rituals that help you feel your best.') +
      orderBox(order) + P('Thank you for making yourself a priority.', 'margin-top:8px;') +
      button('Shop again', `${STORE_URL}/shop.html`) + `<div style="height:16px;line-height:16px;">&nbsp;</div>` + signatureHTML();
  const html = frame({ title: subject, preheader: isDispatched ? 'Your order has been handed to The Courier Guy.' : 'Your order has been delivered.',
    heading: isDispatched ? 'Your order is on its way.' : 'Your order has been delivered.', body, email: order.customer_email });
  return { subject, html };
}

async function sendEmail(opts: {
  to: string;
  subject: string;
  html: string;
}): Promise<void> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) {
    console.error('[send-order-email] RESEND_API_KEY not set');
    throw new Error('Email provider is not configured');
  }

  const payload: Record<string, unknown> = {
    from:     FROM,
    to:       [opts.to],
    subject:  opts.subject,
    html:     opts.html,
    reply_to: 'orders@phenomebeauty.co.za',
  };

  const res = await fetch(RESEND_API, {
    method:  'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error('[send-order-email] Resend rejected email:', res.status, err);
    throw new Error(`Email provider rejected request (${res.status})`);
  }

  const data = await res.json();
  console.log('[send-order-email] Accepted by Resend:', data.id);
}

/* ══════════════════════════════════════════════════════════════════════════════
   MAIN HANDLER
══════════════════════════════════════════════════════════════════════════════ */
Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!serviceKey || req.headers.get('authorization') !== `Bearer ${serviceKey}`) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
  }

  let body: { type?: string; order_id?: string; status?: string };
  try { body = await req.json(); } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 });
  }

  const { type, order_id, status } = body;

  if (!type || !order_id) {
    return new Response(JSON.stringify({ error: 'Missing type or order_id' }), { status: 400 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data: order, error } = await supabase
    .from('shop_orders')
    .select('id, created_at, paid_at, payment_status, payment_id, yoco_checkout_id, customer_name, customer_email, customer_phone, delivery_method, delivery_address, delivery_meta, delivery_fee, discount_code, discount_amount, gift_card_amount, items, subtotal, total_amount, payment_status, status, is_gift, gift_message, notes')
    .eq('id', order_id)
    .single();

  if (error || !order) {
    console.error('[send-order-email] Order not found:', order_id, error);
    return new Response(JSON.stringify({ error: 'Order not found' }), { status: 404 });
  }

  if (!order.customer_email && type !== 'payment_received') {
    console.error('[send-order-email] Order has no customer email:', order_id);
    return new Response(JSON.stringify({ error: 'No customer email' }), { status: 422 });
  }

  try {
    if (type === 'order_placed') {
      if (order.payment_status !== 'unpaid') {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'order_not_unpaid' }), { status: 200 });
      }
      const { subject, html } = buildOrderPlaced(order);
      await sendEmail({ to: order.customer_email, subject: `Order received, payment pending — #${shortId(order.id)}`, html });

    } else if (type === 'payment_reminder') {
      if (order.payment_status !== 'unpaid' || order.status !== 'pending' ||
          Date.now() - new Date(order.created_at).getTime() < 30 * 60 * 1000) {
        return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'order_not_eligible_for_reminder' }), { status: 200 });
      }
      const { html } = buildOrderPlaced(order, true);
      await sendEmail({ to: order.customer_email, subject: `Payment reminder: order #${shortId(order.id)} is still awaiting payment`, html });

    } else if (type === 'payment_received') {
      if (order.payment_status !== 'paid' || !order.paid_at || !order.payment_id || !order.yoco_checkout_id) {
        console.error('[send-order-email] Blocked payment confirmation without recorded payment evidence:', order.id);
        return new Response(JSON.stringify({ error: 'Payment is not verified for this order' }), { status: 409 });
      }

      let customerEmailSent = false;
      let customerEmailError: string | null = null;
      if (order.customer_email) {
        try {
          const { subject, html } = buildPaymentReceived(order);
          await sendEmail({ to: order.customer_email, subject, html });
          customerEmailSent = true;
        } catch (sendErr) {
          customerEmailError = String(sendErr);
          console.error('[send-order-email] Customer payment confirmation failed; continuing to admin notification:', sendErr);
        }
      } else {
        customerEmailError = 'No customer email';
        console.error('[send-order-email] No customer email; continuing to admin notification:', order.id);
      }

      /* Admin alert is attempted independently so a customer-address failure cannot suppress it. */
      await new Promise(resolve => setTimeout(resolve, 300));
      let adminEmailSent = false;
      let adminEmailError: string | null = null;
      try {
        const { subject: adminSubject, html: adminHtml } = buildAdminPaymentNotification(order);
        await sendEmail({ to: ADMIN_EMAIL, subject: adminSubject, html: adminHtml });
        adminEmailSent = true;
      } catch (sendErr) {
        adminEmailError = String(sendErr);
        console.error('[send-order-email] Admin payment notification failed:', sendErr);
      }

      if (!adminEmailSent) {
        return new Response(JSON.stringify({
          error: 'Admin payment notification failed',
          customer_email_sent: customerEmailSent,
          customer_email_error: customerEmailError,
          admin_email_sent: false,
          admin_email_error: adminEmailError,
        }), { status: 502 });
      }

      return new Response(JSON.stringify({
        ok: true,
        customer_email_sent: customerEmailSent,
        ...(customerEmailError ? { customer_email_error: customerEmailError } : {}),
        admin_email_sent: true,
      }), { status: 200 });

    } else if (type === 'status_update') {
      const resolvedStatus = status || order.status;
      if (!['dispatched', 'delivered'].includes(resolvedStatus)) {
        return new Response(JSON.stringify({ ok: true, skipped: true }), { status: 200 });
      }
      if (order.payment_status !== 'paid') {
        return new Response(JSON.stringify({ error: 'Status notifications require a paid order' }), { status: 409 });
      }
      if (resolvedStatus !== order.status) {
        return new Response(JSON.stringify({ error: 'Requested status does not match the saved order status' }), { status: 409 });
      }
      const { subject, html } = buildStatusUpdate(order, resolvedStatus);
      await sendEmail({ to: order.customer_email, subject, html });

    } else {
      return new Response(JSON.stringify({ error: 'Unknown type' }), { status: 400 });
    }
  } catch (err) {
    console.error('[send-order-email] Unexpected error:', err);
    return new Response(JSON.stringify({ error: 'Internal error' }), { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200 });
});
