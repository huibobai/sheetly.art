-- Buyer sheet orders for /my-sheet/<token>.
-- NOT APPLIED. Do not run this file.
-- It is applied only with the go-live merge, after a database backup.
-- The backup path goes in that go-live report.
-- Go-live target is production (kryvetmamtmjoognrtuj) only.
-- Do not apply it to staging (rufxzlbcewgzjwwpdsfw) or slumbero (jbgvcoqjqdojbfezndwt).
-- Staging stays paused. Do not restore it for this file.

create table if not exists public.sheet_orders (
  id uuid primary key,
  status text not null,
  look text not null,
  link_generation integer not null default 1,
  proof_attempts integer not null default 0,
  redo_used boolean not null default false,
  approved_at timestamptz,
  reviewed_at timestamptz,
  draft_opened_at timestamptz,
  shipped_at timestamptz,
  email text,
  ship_name text,
  ship_line1 text,
  ship_line2 text,
  ship_city text,
  ship_region text,
  ship_postal_code text,
  ship_country text,
  source_path text,
  proof_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sheet_orders_status_check check (
    status in ('awaiting_payment', 'paid', 'proof_ready', 'in_review', 'shipped')
  ),
  constraint sheet_orders_generation_check check (link_generation >= 1),
  constraint sheet_orders_attempts_check check (proof_attempts >= 0)
);

create index if not exists sheet_orders_status_updated_idx
  on public.sheet_orders (status, updated_at desc);

alter table public.sheet_orders enable row level security;

revoke all on table public.sheet_orders from anon, authenticated;

comment on table public.sheet_orders is
  'Service role only. The buyer page reads this with a signed link, not a public key.';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'sheet_orders',
  'sheet_orders',
  false,
  10485760,
  array['image/jpeg', 'application/json']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- No anon or authenticated policies. The service role bypasses RLS.
-- Private bucket. Objects are not public URLs.
-- Pathnames stored in source_path and proof_path, never a public URL:
--   sheet-orders/<uuid>/source.jpg  buyer photo, read only for the one redo
--   sheet-orders/<uuid>/proof.jpg   proof image served through the signed route
