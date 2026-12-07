-- Printed-sheet test orders. Additive only.
-- Do not apply this file to production (kryvetmamtmjoognrtuj),
-- staging (rufxzlbcewgzjwwpdsfw), or slumbero (jbgvcoqjqdojbfezndwt).
-- Leave it unapplied until a separate non-production database exists.

create table if not exists public.printed_test_orders (
  id uuid primary key,
  test_tag text not null default 'printed-only-test',
  status text not null,
  look text not null,
  amount_usd numeric(6, 2) not null default 19.99,
  currency text not null default 'USD',
  country_code text not null default 'US',
  ship_name text,
  ship_line1 text,
  ship_line2 text,
  ship_city text,
  ship_region text,
  ship_postal_code text,
  paypal_order_id text,
  paypal_capture_id text,
  proof_attempts integer not null default 0,
  redo_used boolean not null default false,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint printed_test_orders_tag_check check (test_tag = 'printed-only-test'),
  constraint printed_test_orders_status_check check (
    status in ('awaiting_payment', 'paid', 'proof_ready', 'in_review')
  ),
  constraint printed_test_orders_country_check check (country_code = 'US')
);

comment on table public.printed_test_orders is
  'Preview-only printed sheet test. Tag every row printed-only-test and delete it after the test.';

alter table public.printed_test_orders enable row level security;
