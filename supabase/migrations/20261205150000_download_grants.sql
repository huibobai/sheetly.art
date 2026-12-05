-- Paid downloads: device grants, hashed-IP cap, and the 5-sheet pack.
-- Written only. NOT executed. The owner applies this on staging (rufxzlbcewgzjwwpdsfw).
--
-- Adds a download scope to consume_abuse_quota. The #24 table and the other scopes stay.
-- New tables are service-role only: RLS on, no policies, no anon or authenticated grants.
--
-- Rollback (run by hand, then re-apply 20261202130000_abuse_quota.sql so the
-- abuse function drops the download scope and the #24 caps stay):
--   drop function if exists public.cancel_pack_purchase(uuid, text);
--   drop function if exists public.complete_pack_purchase(uuid, text, text, text, boolean);
--   drop function if exists public.get_pack_purchase(uuid);
--   drop function if exists public.attach_paypal_order(uuid, text, text);
--   drop function if exists public.create_pack_purchase(text, text, uuid, boolean);
--   drop function if exists public.claim_download(text, text, uuid, boolean, text);
--   drop function if exists public.download_balance(text, text, uuid, boolean);
--   drop function if exists public.download_tally(text, text, uuid, boolean);
--   drop table if exists public.pack_purchases;
--   drop table if exists public.download_grants;

create or replace function public.consume_abuse_quota(
  p_scope text,
  p_ip text,
  p_ip_hour_limit integer,
  p_ip_day_limit integer,
  p_global_day_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text := lower(btrim(coalesce(p_scope, '')));
  v_ip text := lower(btrim(coalesce(p_ip, '')));
  v_hour_limit integer := least(greatest(coalesce(p_ip_hour_limit, 1), 1), 100000);
  v_day_limit integer := least(greatest(coalesce(p_ip_day_limit, 1), 1), 100000);
  v_global_limit integer := least(greatest(coalesce(p_global_day_limit, 1), 1), 100000);
  v_now timestamptz := clock_timestamp();
  v_utc timestamp := v_now at time zone 'utc';
  v_hour_key text;
  v_day_key text;
  v_global_key text;
  v_hour_hits integer;
  v_day_hits integer;
  v_global_hits integer;
  v_retry integer;
begin
  if v_scope not in ('generate', 'upload', 'sheet', 'download') then
    return jsonb_build_object('allowed', false, 'reason', 'unavailable');
  end if;

  if v_ip is null
     or length(v_ip) = 0
     or length(v_ip) > 64
     or v_ip !~ '^[0-9a-f:.]+$'
     or v_ip !~ '[0-9]'
  then
    return jsonb_build_object('allowed', false, 'reason', 'unavailable');
  end if;

  v_hour_key := v_scope || ':ip:' || v_ip || ':h:' || to_char(v_utc, 'YYYYMMDDHH24');
  v_day_key := v_scope || ':ip:' || v_ip || ':d:' || to_char(v_utc, 'YYYYMMDD');
  v_global_key := v_scope || ':global:d:' || to_char(v_utc, 'YYYYMMDD');

  -- Global lock first, then this IP, so two scopes cannot deadlock on the same order.
  perform pg_advisory_xact_lock(hashtextextended('abuse:' || v_global_key, 0));
  perform pg_advisory_xact_lock(hashtextextended('abuse:' || v_day_key, 0));

  delete from public.abuse_counters
  where updated_at < v_now - interval '3 days';

  select hits into v_hour_hits from public.abuse_counters where bucket = v_hour_key;
  select hits into v_day_hits from public.abuse_counters where bucket = v_day_key;
  select hits into v_global_hits from public.abuse_counters where bucket = v_global_key;
  v_hour_hits := coalesce(v_hour_hits, 0);
  v_day_hits := coalesce(v_day_hits, 0);
  v_global_hits := coalesce(v_global_hits, 0);

  if v_hour_hits >= v_hour_limit then
    v_retry := greatest(1, ceil(extract(epoch from (date_trunc('hour', v_utc) + interval '1 hour' - v_utc))));
    return jsonb_build_object('allowed', false, 'reason', 'ip_hour', 'retry_after_seconds', v_retry);
  end if;

  if v_day_hits >= v_day_limit then
    v_retry := greatest(1, ceil(extract(epoch from (date_trunc('day', v_utc) + interval '1 day' - v_utc))));
    return jsonb_build_object('allowed', false, 'reason', 'ip_day', 'retry_after_seconds', v_retry);
  end if;

  if v_global_hits >= v_global_limit then
    v_retry := greatest(1, ceil(extract(epoch from (date_trunc('day', v_utc) + interval '1 day' - v_utc))));
    return jsonb_build_object('allowed', false, 'reason', 'global_day', 'retry_after_seconds', v_retry);
  end if;

  insert into public.abuse_counters as counters (bucket, hits, updated_at)
  values (v_hour_key, 1, v_now)
  on conflict (bucket) do update
    set hits = counters.hits + 1, updated_at = excluded.updated_at;

  insert into public.abuse_counters as counters (bucket, hits, updated_at)
  values (v_day_key, 1, v_now)
  on conflict (bucket) do update
    set hits = counters.hits + 1, updated_at = excluded.updated_at;

  insert into public.abuse_counters as counters (bucket, hits, updated_at)
  values (v_global_key, 1, v_now)
  on conflict (bucket) do update
    set hits = counters.hits + 1, updated_at = excluded.updated_at;

  return jsonb_build_object('allowed', true);
end;
$$;

revoke all on function public.consume_abuse_quota(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_abuse_quota(text, text, integer, integer, integer) to service_role;

-- Download grants and the 5-sheet pack. Written only; NOT executed.
-- Apply on the staging project (rufxzlbcewgzjwwpdsfw) after review. Do not apply from the agent.
--
-- Additive: new tables and functions, plus one new scope on consume_abuse_quota.
-- The #24 table abuse_counters is unchanged. Service role calls the functions.
-- RLS is on and there are no policies. anon and authenticated have no grants.
-- Counts use an HMAC of the IP (p_ip_hash), never the raw address.
-- Free cap: 3 per device, 15 per hashed IP, 3 per signed-in account.
-- Rows older than 400 days are deleted. Pending purchases older than 2 days are deleted.
-- Those day counts match lib/download-policy.ts.
--
-- Rollback is in the header comment of this file and in the pull request body.
-- Short form:
--   drop the functions and tables listed below, then re-apply
--   supabase/migrations/20261202130000_abuse_quota.sql so consume_abuse_quota
--   accepts only generate, upload, and sheet.

create table if not exists public.download_grants (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  ip_hash text not null,
  user_id uuid references auth.users (id) on delete set null,
  sheet_ref text,
  kind text not null,
  created_at timestamptz not null default now(),
  constraint download_grants_device_id_hex check (device_id ~ '^[0-9a-f]{32}$'),
  constraint download_grants_ip_hash_hex check (ip_hash ~ '^[0-9a-f]{64}$'),
  constraint download_grants_kind check (kind in ('free', 'pack')),
  constraint download_grants_sheet_ref_uuid check (
    sheet_ref is null
    or sheet_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
);

create index if not exists download_grants_device_kind_created_idx
  on public.download_grants (device_id, kind, created_at);
create index if not exists download_grants_ip_kind_created_idx
  on public.download_grants (ip_hash, kind, created_at);
create index if not exists download_grants_user_kind_created_idx
  on public.download_grants (user_id, kind, created_at)
  where user_id is not null;
create index if not exists download_grants_created_idx
  on public.download_grants (created_at);

create table if not exists public.pack_purchases (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  ip_hash text not null,
  user_id uuid references auth.users (id) on delete set null,
  product text not null,
  amount_cents integer not null,
  currency text not null,
  credits integer not null,
  status text not null,
  paypal_order_id text,
  paypal_capture_id text,
  created_at timestamptz not null default now(),
  captured_at timestamptz,
  constraint pack_purchases_device_id_hex check (device_id ~ '^[0-9a-f]{32}$'),
  constraint pack_purchases_ip_hash_hex check (ip_hash ~ '^[0-9a-f]{64}$'),
  constraint pack_purchases_product check (
    product = '5-sheet pack'
    and amount_cents = 399
    and currency = 'USD'
    and credits = 5
  ),
  constraint pack_purchases_status check (status in ('pending', 'completed', 'cancelled'))
);

create unique index if not exists pack_purchases_order_id_uidx
  on public.pack_purchases (paypal_order_id)
  where paypal_order_id is not null;
create unique index if not exists pack_purchases_capture_id_uidx
  on public.pack_purchases (paypal_capture_id)
  where paypal_capture_id is not null;
create index if not exists pack_purchases_device_status_idx
  on public.pack_purchases (device_id, status);
create index if not exists pack_purchases_user_status_idx
  on public.pack_purchases (user_id, status)
  where user_id is not null;
create index if not exists pack_purchases_created_idx
  on public.pack_purchases (created_at);

alter table public.download_grants enable row level security;
alter table public.pack_purchases enable row level security;
revoke all on table public.download_grants from public, anon, authenticated;
revoke all on table public.pack_purchases from public, anon, authenticated;

create or replace function public.download_tally(
  p_device_id text,
  p_ip_hash text,
  p_user_id uuid,
  p_apply_user_cap boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_cutoff timestamptz := v_now - interval '400 days';
  v_device integer;
  v_ip integer;
  v_account integer;
  v_credits integer;
  v_used integer;
  v_apply boolean := coalesce(p_apply_user_cap, false);
begin
  if p_device_id is null
     or p_device_id !~ '^[0-9a-f]{32}$'
     or p_ip_hash is null
     or p_ip_hash !~ '^[0-9a-f]{64}$'
  then
    return jsonb_build_object('ok', false);
  end if;

  delete from public.download_grants where created_at < v_cutoff;
  delete from public.pack_purchases where created_at < v_cutoff;
  delete from public.pack_purchases
  where status = 'pending' and created_at < v_now - interval '2 days';

  select count(*)::integer into v_device
  from public.download_grants
  where kind = 'free' and device_id = p_device_id and created_at >= v_cutoff;

  select count(*)::integer into v_ip
  from public.download_grants
  where kind = 'free' and ip_hash = p_ip_hash and created_at >= v_cutoff;

  if v_apply and p_user_id is not null then
    select count(*)::integer into v_account
    from public.download_grants
    where kind = 'free' and user_id = p_user_id and created_at >= v_cutoff;
  else
    v_account := null;
  end if;

  select coalesce(sum(credits), 0)::integer into v_credits
  from public.pack_purchases
  where status = 'completed'
    and created_at >= v_cutoff
    and (
      device_id = p_device_id
      or (v_apply and p_user_id is not null and user_id = p_user_id)
    );

  select count(*)::integer into v_used
  from public.download_grants
  where kind = 'pack'
    and created_at >= v_cutoff
    and (
      device_id = p_device_id
      or (v_apply and p_user_id is not null and user_id = p_user_id)
    );

  return jsonb_build_object(
    'ok', true,
    'device', v_device,
    'ip', v_ip,
    'account', v_account,
    'pack_credits', v_credits,
    'pack_used', v_used
  );
end;
$$;

create or replace function public.download_balance(
  p_device_id text,
  p_ip_hash text,
  p_user_id uuid,
  p_apply_user_cap boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tally jsonb;
  v_free integer;
  v_pack integer;
  v_account integer;
begin
  v_tally := public.download_tally(p_device_id, p_ip_hash, p_user_id, p_apply_user_cap);
  if coalesce((v_tally->>'ok')::boolean, false) is not true then
    return jsonb_build_object('ok', false);
  end if;
  v_account := nullif(v_tally->>'account', '')::integer;
  v_free := least(
    3 - (v_tally->>'device')::integer,
    15 - (v_tally->>'ip')::integer,
    case
      when coalesce(p_apply_user_cap, false) and p_user_id is not null and v_account is not null
        then 3 - v_account
      else 3
    end
  );
  v_pack := (v_tally->>'pack_credits')::integer - (v_tally->>'pack_used')::integer;
  if v_free < 0 then
    v_free := 0;
  end if;
  if v_pack < 0 then
    v_pack := 0;
  end if;
  return jsonb_build_object('free_remaining', v_free, 'pack_remaining', v_pack);
end;
$$;

create or replace function public.claim_download(
  p_device_id text,
  p_ip_hash text,
  p_user_id uuid,
  p_apply_user_cap boolean,
  p_sheet_ref text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance jsonb;
  v_free integer;
  v_pack integer;
  v_kind text;
  v_sheet text := null;
  v_id uuid;
begin
  if p_device_id is null
     or p_device_id !~ '^[0-9a-f]{32}$'
     or p_ip_hash is null
     or p_ip_hash !~ '^[0-9a-f]{64}$'
  then
    return jsonb_build_object('allowed', false, 'reason', 'unavailable');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('dl:' || p_ip_hash, 0));
  perform pg_advisory_xact_lock(hashtextextended('dl:dev:' || p_device_id, 0));
  if coalesce(p_apply_user_cap, false) and p_user_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('dl:user:' || p_user_id::text, 0));
  end if;

  v_balance := public.download_balance(p_device_id, p_ip_hash, p_user_id, p_apply_user_cap);
  if v_balance is null or coalesce((v_balance->>'free_remaining') is null, true) then
    return jsonb_build_object('allowed', false, 'reason', 'unavailable');
  end if;
  v_free := (v_balance->>'free_remaining')::integer;
  v_pack := (v_balance->>'pack_remaining')::integer;

  if v_free > 0 then
    v_kind := 'free';
    v_free := v_free - 1;
  elsif v_pack > 0 then
    v_kind := 'pack';
    v_pack := v_pack - 1;
  else
    return jsonb_build_object(
      'allowed', false,
      'reason', 'paywall',
      'free_remaining', 0,
      'pack_remaining', 0
    );
  end if;

  if p_sheet_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_sheet := lower(p_sheet_ref);
  end if;

  insert into public.download_grants (device_id, ip_hash, user_id, sheet_ref, kind)
  values (p_device_id, p_ip_hash, p_user_id, v_sheet, v_kind)
  returning id into v_id;

  return jsonb_build_object(
    'allowed', true,
    'kind', v_kind,
    'grant_id', v_id,
    'free_remaining', v_free,
    'pack_remaining', v_pack
  );
end;
$$;

create or replace function public.create_pack_purchase(
  p_device_id text,
  p_ip_hash text,
  p_user_id uuid,
  p_apply_user_cap boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_device_id is null
     or p_device_id !~ '^[0-9a-f]{32}$'
     or p_ip_hash is null
     or p_ip_hash !~ '^[0-9a-f]{64}$'
  then
    return jsonb_build_object('ok', false);
  end if;

  insert into public.pack_purchases (device_id, ip_hash, user_id, product, amount_cents, currency, credits, status)
  values (p_device_id, p_ip_hash, p_user_id, '5-sheet pack', 399, 'USD', 5, 'pending')
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.attach_paypal_order(
  p_purchase_id uuid,
  p_device_id text,
  p_order_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_order_id is null or p_order_id !~ '^[0-9A-Za-z]{10,36}$' then
    return jsonb_build_object('reason', 'missing');
  end if;

  update public.pack_purchases
  set paypal_order_id = p_order_id
  where id = p_purchase_id
    and device_id = p_device_id
    and status = 'pending'
    and paypal_order_id is null
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('reason', 'missing');
  end if;
  return jsonb_build_object('reason', 'ok');
exception
  when unique_violation then
    return jsonb_build_object('reason', 'conflict');
end;
$$;

create or replace function public.get_pack_purchase(p_purchase_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.pack_purchases%rowtype;
begin
  select * into v_row from public.pack_purchases where id = p_purchase_id;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', v_row.id,
    'device_id', v_row.device_id,
    'user_id', v_row.user_id,
    'status', v_row.status,
    'paypal_order_id', v_row.paypal_order_id,
    'paypal_capture_id', v_row.paypal_capture_id,
    'amount_cents', v_row.amount_cents,
    'currency', v_row.currency,
    'credits', v_row.credits
  );
end;
$$;

create or replace function public.complete_pack_purchase(
  p_purchase_id uuid,
  p_device_id text,
  p_order_id text,
  p_capture_id text,
  p_require_device boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.pack_purchases%rowtype;
  v_id uuid;
begin
  if p_order_id is null
     or p_order_id !~ '^[0-9A-Za-z]{10,36}$'
     or p_capture_id is null
     or p_capture_id !~ '^[0-9A-Za-z]{8,40}$'
  then
    return jsonb_build_object('ok', false, 'reason', 'missing');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pack:' || p_purchase_id::text, 0));

  select * into v_row from public.pack_purchases where id = p_purchase_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'missing');
  end if;
  if coalesce(p_require_device, true) and v_row.device_id is distinct from p_device_id then
    return jsonb_build_object('ok', false, 'reason', 'device');
  end if;
  if v_row.paypal_order_id is not null and v_row.paypal_order_id is distinct from p_order_id then
    return jsonb_build_object('ok', false, 'reason', 'order');
  end if;
  if v_row.amount_cents <> 399 or v_row.currency <> 'USD' or v_row.credits <> 5 then
    return jsonb_build_object('ok', false, 'reason', 'amount');
  end if;
  if v_row.status = 'completed' and v_row.paypal_capture_id = p_capture_id then
    return jsonb_build_object('ok', true, 'replay', true);
  end if;
  if v_row.status = 'completed' then
    return jsonb_build_object('ok', false, 'reason', 'replay');
  end if;
  if v_row.status <> 'pending' then
    return jsonb_build_object('ok', false, 'reason', 'status');
  end if;

  update public.pack_purchases
  set status = 'completed',
      paypal_order_id = p_order_id,
      paypal_capture_id = p_capture_id,
      captured_at = clock_timestamp()
  where id = p_purchase_id
    and status = 'pending'
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', false, 'reason', 'status');
  end if;
  return jsonb_build_object('ok', true, 'replay', false);
exception
  when unique_violation then
    select * into v_row from public.pack_purchases where id = p_purchase_id;
    if v_row.paypal_capture_id = p_capture_id then
      return jsonb_build_object('ok', true, 'replay', true);
    end if;
    return jsonb_build_object('ok', false, 'reason', 'replay');
end;
$$;

create or replace function public.cancel_pack_purchase(
  p_purchase_id uuid,
  p_device_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.pack_purchases
  set status = 'cancelled'
  where id = p_purchase_id
    and device_id = p_device_id
    and status = 'pending';
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.download_tally(text, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.download_balance(text, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.claim_download(text, text, uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.create_pack_purchase(text, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.attach_paypal_order(uuid, text, text) from public, anon, authenticated;
revoke all on function public.get_pack_purchase(uuid) from public, anon, authenticated;
revoke all on function public.complete_pack_purchase(uuid, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.cancel_pack_purchase(uuid, text) from public, anon, authenticated;

grant execute on function public.download_tally(text, text, uuid, boolean) to service_role;
grant execute on function public.download_balance(text, text, uuid, boolean) to service_role;
grant execute on function public.claim_download(text, text, uuid, boolean, text) to service_role;
grant execute on function public.create_pack_purchase(text, text, uuid, boolean) to service_role;
grant execute on function public.attach_paypal_order(uuid, text, text) to service_role;
grant execute on function public.get_pack_purchase(uuid) to service_role;
grant execute on function public.complete_pack_purchase(uuid, text, text, text, boolean) to service_role;
grant execute on function public.cancel_pack_purchase(uuid, text) to service_role;
