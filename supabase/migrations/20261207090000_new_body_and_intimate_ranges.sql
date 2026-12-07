-- New Body Collection (250ml) and Intimate Collection (125ml).
-- Run at launch, not before: the live shop reads these rows.
-- Everything stays "coming soon", so nothing here can be bought until it is switched on in the admin.
-- Spiced Orange is discontinued. Intimate 125ml prices are not set yet.

-- ── Body Collection ─────────────────────────────────────────

update products set
  name = 'Refine Body Scrub',
  price = 239.99,
  sizes = '[{"name":"250ml","price":239.99}]'::jsonb,
  description = E'Everyday sugar exfoliation for your body.\nHow to use: massage onto clean, damp skin. Rinse and pat dry.\nUse 2–3 times a week. Wait 48–72 hours after waxing.\nExternal use only. Not for intimate areas.',
  image_url = '/assets/products/refine-scrub-jasmine.webp',
  image_urls = array[
    '/assets/products/refine-scrub-jasmine.webp',
    '/assets/products/refine-scrub-lemon-grass.webp',
    '/assets/products/refine-scrub-watermelon.webp'
  ],
  variants = '[
    {"name":"Scent: Jasmine","in_stock":false,"image":"/assets/products/refine-scrub-jasmine.webp"},
    {"name":"Scent: Lemongrass","in_stock":false,"image":"/assets/products/refine-scrub-lemon-grass.webp"},
    {"name":"Scent: Watermelon","in_stock":false,"image":"/assets/products/refine-scrub-watermelon.webp"}
  ]'::jsonb,
  availability = 'coming_soon', stock_status = 'out_of_stock', active = true
where id = 'body-refine-exfoliating-scrub';

update products set
  name = 'Restore Body Moisturising Cream',
  price = 259.99,
  sizes = '[{"name":"250ml","price":259.99}]'::jsonb,
  description = E'Everyday moisturising care for your body.\nHow to use: massage a little into clean, dry skin. Use daily.\nExternal use only. Not for intimate areas.',
  image_url = '/assets/products/restore-body-jasmine.webp',
  image_urls = array[
    '/assets/products/restore-body-jasmine.webp',
    '/assets/products/restore-body-lemon-grass.webp',
    '/assets/products/restore-body-watermelon.webp'
  ],
  variants = '[
    {"name":"Scent: Jasmine","in_stock":false,"image":"/assets/products/restore-body-jasmine.webp"},
    {"name":"Scent: Lemongrass","in_stock":false,"image":"/assets/products/restore-body-lemon-grass.webp"},
    {"name":"Scent: Watermelon","in_stock":false,"image":"/assets/products/restore-body-watermelon.webp"}
  ]'::jsonb,
  availability = 'coming_soon', stock_status = 'out_of_stock', active = true
where id = 'body-restore-moisturising-cream';

-- Body Ritual Kit: both Body products, free gloves. Shipping figures are copied from the Intimate kit.
insert into products (id, name, brand, price, cost_price, sku, category, market, description, image_url, image_urls, variants, sizes, active, availability, stock_status, stock_on_hand, reorder_level, reorder_quantity, weight_kg, length_cm, width_cm, height_cm, pack_flat, sort_order, includes, available_in, hero_segment, collection)
select
  'body-ritual-kit', 'Body Ritual Kit', brand, 479.98, 0, '', category, market,
  E'Your everyday routine in one kit.\nExfoliate with Refine. Then moisturise with Restore.\nExternal use only. Not for intimate areas.',
  '/assets/products/refine-scrub-jasmine.webp',
  array['/assets/products/refine-scrub-jasmine.webp', '/assets/products/refine-scrub-lemon-grass.webp', '/assets/products/refine-scrub-watermelon.webp'],
  '[
    {"name":"Scrub Scent: Jasmine","in_stock":false,"image":"/assets/products/refine-scrub-jasmine.webp"},
    {"name":"Scrub Scent: Lemongrass","in_stock":false,"image":"/assets/products/refine-scrub-lemon-grass.webp"},
    {"name":"Scrub Scent: Watermelon","in_stock":false,"image":"/assets/products/refine-scrub-watermelon.webp"}
  ]'::jsonb,
  '[]'::jsonb,
  true, 'coming_soon', 'out_of_stock', 0, 0, 0, weight_kg, length_cm, width_cm, height_cm, pack_flat, 99,
  array['1 × 250ml Refine Body Scrub', '1 × 250ml Restore Body Moisturising Cream', '1 × Pair Exfoliating Gloves (free)'],
  '{}'::text[], null, 'body'
from products where id = 'refine-restore-ritual-kit'
on conflict (id) do nothing;

-- ── Intimate Collection ─────────────────────────────────────
-- Same product ids, so existing links keep working. Photos of the old labels come off.

update products set
  name = 'Refine Clay Scrub',
  price = 0,
  sizes = '[{"name":"125ml","price":0}]'::jsonb,
  description = E'A Moroccan clay and sugar scrub for intimate-area skin.\nHow to use: massage onto clean, damp skin. Rinse and pat dry.\nUse 2–3 times a week. Wait 48–72 hours after waxing.\nExternal use only.',
  image_url = null, image_urls = '{}'::text[],
  variants = '[
    {"name":"Scent: Unscented","in_stock":false},
    {"name":"Scent: Lavender","in_stock":false},
    {"name":"Scent: Rose Geranium","in_stock":false}
  ]'::jsonb,
  available_in = '{}'::text[], hero_segment = null,
  availability = 'coming_soon', stock_status = 'out_of_stock'
where id = 'refine-exfoliating-scrub';

update products set
  name = 'Restore Body Butter',
  price = 0,
  sizes = '[{"name":"125ml","price":0}]'::jsonb,
  description = E'A rich body butter for intimate-area skin.\nHow to use: massage a little into clean, dry skin. Use daily.\nExternal use only.',
  image_url = null, image_urls = '{}'::text[],
  variants = '[
    {"name":"Scent: Unscented","in_stock":false},
    {"name":"Scent: Lavender","in_stock":false},
    {"name":"Scent: Rose Geranium","in_stock":false}
  ]'::jsonb,
  available_in = '{}'::text[], hero_segment = null,
  availability = 'coming_soon', stock_status = 'out_of_stock'
where id = 'restore-moisturising-cream';

update products set
  name = 'Intimate Ritual Kit',
  price = 0,
  description = E'Your specialised routine in one kit.\nExfoliate with Refine. Then moisturise with Restore.\nExternal use only.',
  image_url = null, image_urls = '{}'::text[],
  variants = '[
    {"name":"Scrub Scent: Unscented","in_stock":false},
    {"name":"Scrub Scent: Lavender","in_stock":false},
    {"name":"Scrub Scent: Rose Geranium","in_stock":false}
  ]'::jsonb,
  includes = array['1 × 125ml Refine Clay Scrub', '1 × 125ml Restore Body Butter', '1 × Pair Exfoliating Gloves (free)'],
  availability = 'coming_soon', stock_status = 'out_of_stock'
where id = 'refine-restore-ritual-kit';
