-- Double opt-in columns for public.waitlist.
-- Written only; NOT executed. Run this on the staging project first.
-- Production only with Huibo's OK.
-- Nothing in this file was applied from the agent environment.
--
-- Depends on supabase/migrations/20261112090000_create_waitlist.sql.
-- Additive: two nullable timestamps, a partial index, a wider source check,
-- and three functions. No rows are deleted or rewritten.
-- confirmed_at stays null until the person clicks the confirm link.
-- unsubscribed_at stays null until they unsubscribe.
--
-- anon still cannot SELECT, UPDATE, or DELETE the table. The functions below
-- are the fallback when the server has no service-role key. Each one touches
-- a single email. The Next.js route checks the HMAC before it calls them.
-- A direct call with the anon key can still confirm or unsubscribe that
-- address, because the signing secret is not stored in the database.
-- Set SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) so the server writes
-- with the service role instead. Inserts stay on the anon insert policy.

alter table public.waitlist
  add column if not exists confirmed_at timestamptz,
  add column if not exists unsubscribed_at timestamptz;

comment on column public.waitlist.confirmed_at is
  'When the confirm link was opened. Null means the address is not confirmed.';
comment on column public.waitlist.unsubscribed_at is
  'When the address unsubscribed. Null means they have not.';

create index if not exists waitlist_unconfirmed_idx
  on public.waitlist (created_at)
  where confirmed_at is null and unsubscribed_at is null;

-- The old check only allowed homepage and waitlist. Replace it so the
-- pop-up can store source popup. Existing rows stay valid.
alter table public.waitlist drop constraint if exists waitlist_source_known;
alter table public.waitlist add constraint waitlist_source_known
  check (source in ('homepage', 'waitlist', 'popup'));

create or replace function public.waitlist_signup_state(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_confirmed timestamptz;
  v_unsubscribed timestamptz;
begin
  if v_email = '' or char_length(v_email) > 254 then
    return 'missing';
  end if;

  select confirmed_at, unsubscribed_at
    into v_confirmed, v_unsubscribed
  from public.waitlist
  where email = v_email;

  if not found then
    return 'missing';
  end if;
  if v_unsubscribed is not null then
    return 'unsubscribed';
  end if;
  if v_confirmed is not null then
    return 'confirmed';
  end if;
  return 'unconfirmed';
end;
$$;

create or replace function public.confirm_waitlist(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_confirmed timestamptz;
  v_unsubscribed timestamptz;
  v_updated integer;
begin
  if v_email = '' or char_length(v_email) > 254 then
    return 'missing';
  end if;

  select confirmed_at, unsubscribed_at
    into v_confirmed, v_unsubscribed
  from public.waitlist
  where email = v_email;

  if not found then
    return 'missing';
  end if;
  if v_unsubscribed is not null then
    return 'unsubscribed';
  end if;
  if v_confirmed is not null then
    return 'already';
  end if;

  update public.waitlist
     set confirmed_at = now()
   where email = v_email
     and confirmed_at is null
     and unsubscribed_at is null;
  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    return 'newly';
  end if;
  return 'already';
end;
$$;

create or replace function public.unsubscribe_waitlist(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_updated integer;
begin
  if v_email = '' or char_length(v_email) > 254 then
    return 'missing';
  end if;

  update public.waitlist
     set unsubscribed_at = coalesce(unsubscribed_at, now())
   where email = v_email;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return 'missing';
  end if;
  return 'ok';
end;
$$;

create or replace function public.reopen_waitlist(p_email text, p_source text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_source text := btrim(coalesce(p_source, ''));
  v_updated integer;
begin
  if v_source not in ('homepage', 'waitlist', 'popup') then
    return 'unavailable';
  end if;
  if v_email = '' or char_length(v_email) > 254 then
    return 'missing';
  end if;

  update public.waitlist
     set unsubscribed_at = null,
         confirmed_at = null,
         consent = true,
         source = v_source
   where email = v_email
     and unsubscribed_at is not null;
  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    return 'ok';
  end if;
  return 'unavailable';
end;
$$;

revoke all on function public.waitlist_signup_state(text) from public;
revoke all on function public.confirm_waitlist(text) from public;
revoke all on function public.unsubscribe_waitlist(text) from public;
revoke all on function public.reopen_waitlist(text, text) from public;

grant execute on function public.waitlist_signup_state(text) to anon, authenticated;
grant execute on function public.confirm_waitlist(text) to anon, authenticated;
grant execute on function public.unsubscribe_waitlist(text) to anon, authenticated;
grant execute on function public.reopen_waitlist(text, text) to anon, authenticated;
