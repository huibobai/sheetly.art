-- Open-access abuse counters for paid image calls, uploads, and the sheet image proxy.
-- Written only; NOT executed. Apply on the production project after review.
-- Nothing in this file was applied from the agent environment.
--
-- Additive: new table and new function. Existing quota functions and tables are left in place.
-- The function is SECURITY DEFINER and is granted only to service_role, so a browser
-- session cannot increment the counters or choose the limits. The API passes the
-- visitor IP and the caps. A missing or nonsense IP returns allowed=false and does not increment.
-- Windows are UTC clock hours and UTC calendar days. A call at the end of an hour can
-- be followed by another full window; that is the trade for a single atomic increment.
--
-- Rollback (run by hand if this needs to come back out):
--   revoke all on function public.consume_abuse_quota(text, text, integer, integer, integer) from service_role;
--   drop function if exists public.consume_abuse_quota(text, text, integer, integer, integer);
--   drop table if exists public.abuse_counters;

create table if not exists public.abuse_counters (
  bucket text primary key,
  hits integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint abuse_counters_hits_nonnegative check (hits >= 0)
);

alter table public.abuse_counters enable row level security;
-- No policies. Only the function below writes this table.
revoke all on table public.abuse_counters from public, anon, authenticated;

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
  if v_scope not in ('generate', 'upload', 'sheet') then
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
