-- Pudo bookings from the admin and automatic tracking (pudo-tracking-sync). Additive only.
alter table public.shop_orders
  add column if not exists pudo_status       text,         -- latest Pudo status, e.g. 'deposit-pending', 'delivered'
  add column if not exists pudo_service      text,         -- e.g. 'L2DXS - ECO'
  add column if not exists pudo_rate         numeric(10,2),-- what Pudo charged for the booking (VAT incl.)
  add column if not exists pudo_booked_at    timestamptz,
  add column if not exists pudo_booking_lock timestamptz,  -- stops a double click booking twice
  add column if not exists pudo_checked_at   timestamptz;  -- last tracking check

-- The locker drop-off PIN is for the shop only. shop_orders is readable by the customer (with their
-- token), so the PIN lives in its own table: RLS on, no policies, so only the service role reads it.
create table if not exists public.pudo_booking_pins (
  order_id    uuid primary key references public.shop_orders(id) on delete cascade,
  shipment_id text not null,
  pin         text,
  created_at  timestamptz not null default now()
);
alter table public.pudo_booking_pins enable row level security;
revoke all on public.pudo_booking_pins from anon, authenticated;

-- Tracking check every 30 minutes (pudo-tracking-sync).
select cron.schedule('pudo-tracking-sync', '7,37 * * * *', $$
    select net.http_post(
      url := 'https://papdxjcfimeyjgzmatpl.supabase.co/functions/v1/pudo-tracking-sync',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', (select value->>'secret' from public.shop_settings where key = 'reconcile_cron_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000);
  $$);
