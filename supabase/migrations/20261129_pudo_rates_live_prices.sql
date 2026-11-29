-- Pudo live prices (national, VAT incl.; door includes the 9.5% fuel surcharge), read from
-- api-pudo.co.za /api/v1/locker-rates-new on 29 Nov 2026. sync-pudo-rates keeps them current.
-- Previous prices (locker / door): XS 49 / 74.38, S 59 / 85.16, M 69 / 117.50, L 89 / 168.17, XL 119 / 225.30.
alter table public.pudo_rates add column if not exists updated_at timestamptz;

-- Prices are public (shown at checkout). Read-only for everyone; writes stay service-role only.
create policy "pudo_rates public read" on public.pudo_rates for select to anon, authenticated using (true);
grant select on public.pudo_rates to anon, authenticated;

update public.pudo_rates as r set locker_fee = v.locker_fee, door_fee = v.door_fee, updated_at = now()
from (values ('XS', 59.00, 86.51), ('S', 69.00, 97.46), ('M', 79.00, 130.31), ('L', 109.00, 192.72), ('XL', 248.00, 327.41))
  as v(box_size, locker_fee, door_fee)
where r.box_size = v.box_size;
