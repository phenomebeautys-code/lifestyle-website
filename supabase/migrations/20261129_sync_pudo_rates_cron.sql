-- Daily refresh of Pudo prices (02:23 UTC = 04:23 SAST). See supabase/functions/sync-pudo-rates.
select cron.schedule('sync-pudo-rates', '23 2 * * *', $$
    select net.http_post(
      url := 'https://papdxjcfimeyjgzmatpl.supabase.co/functions/v1/sync-pudo-rates',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', (select value->>'secret' from public.shop_settings where key = 'reconcile_cron_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 45000);
  $$);
