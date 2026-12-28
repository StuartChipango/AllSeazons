-- Mobile money withdrawal charges (Dec 2026). A parent who pays by MTN or
-- Airtel Money adds the network's withdrawal charge, shown on its own line
-- in the basket and on WhatsApp. Staff keep the bands in Settings.
-- Each band: up to `max` kwacha costs `fee`. The shop's code falls back to
-- the same tables (lib.js MOMO_FEES) if this column is missing.
-- Airtel: Airtel Zambia tariff guide, effective 4 Jan 2026.
-- MTN: no table on MTN Zambia's site; bands from two fee sites, Dec 2026.
alter table public.settings add column if not exists momo_fees jsonb not null default '{
  "airtel": [{"max":150,"fee":2.5},{"max":300,"fee":5},{"max":500,"fee":10},{"max":1000,"fee":20},{"max":3000,"fee":35},{"max":5000,"fee":55},{"max":10000,"fee":60}],
  "mtn": [{"max":150,"fee":2.5},{"max":300,"fee":5},{"max":500,"fee":10},{"max":1000,"fee":20},{"max":2000,"fee":30},{"max":3000,"fee":40},{"max":5000,"fee":55},{"max":10000,"fee":60}]
}'::jsonb;
alter table public.settings drop constraint if exists settings_momo_fees_check;
alter table public.settings add constraint settings_momo_fees_check
  check (jsonb_typeof(momo_fees) = 'object'
         and jsonb_typeof(momo_fees->'mtn') = 'array' and jsonb_array_length(momo_fees->'mtn') > 0
         and jsonb_typeof(momo_fees->'airtel') = 'array' and jsonb_array_length(momo_fees->'airtel') > 0);
