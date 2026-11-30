-- Double opt-in columns for public.waitlist.
-- Written only; NOT executed from this environment.
-- Sheetly · Coding will apply this to production after a backup.
-- Nothing in this file was applied from the agent environment.
--
-- Depends on supabase/migrations/20261112090000_create_waitlist.sql.
-- Additive: two nullable timestamps, a partial index, a wider source check,
-- a private secret table, and four functions. No rows are deleted or rewritten.
-- confirmed_at stays null until the person clicks the confirm link.
-- unsubscribed_at stays null until they unsubscribe.
-- This file inserts no secret. After it runs, insert the same value as
-- WAITLIST_SIGNING_SECRET into private.waitlist_secret.
--
-- anon still cannot SELECT, UPDATE, or DELETE public.waitlist. The functions
-- are how the server confirms and unsubscribes. Each one checks a proof of
-- WAITLIST_SIGNING_SECRET before it reads or writes. A call with the public
-- anon key and no proof returns 'unavailable' and changes nothing.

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

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
revoke all on schema private from authenticated;

create table if not exists private.waitlist_secret (
  id int primary key default 1 check (id = 1),
  secret text not null
);

revoke all on table private.waitlist_secret from public;
revoke all on table private.waitlist_secret from anon;
revoke all on table private.waitlist_secret from authenticated;

create extension if not exists pgcrypto with schema extensions;

-- Previous signatures had no proof. They are not on production. Drop them
-- so a re-run cannot leave an unlocked copy behind.
drop function if exists public.waitlist_signup_state(text);
drop function if exists public.confirm_waitlist(text);
drop function if exists public.unsubscribe_waitlist(text);
drop function if exists public.reopen_waitlist(text, text);

create or replace function public.waitlist_signup_state(p_email text, p_proof text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_secret text;
  v_expected text;
  v_confirmed timestamptz;
  v_unsubscribed timestamptz;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null then
    return 'unavailable';
  end if;
  v_expected := encode(extensions.hmac('db|state|' || v_email, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;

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

create or replace function public.confirm_waitlist(p_email text, p_proof text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_secret text;
  v_expected text;
  v_confirmed timestamptz;
  v_unsubscribed timestamptz;
  v_updated integer;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null then
    return 'unavailable';
  end if;
  v_expected := encode(extensions.hmac('db|confirm|' || v_email, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;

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

create or replace function public.unsubscribe_waitlist(p_email text, p_proof text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_secret text;
  v_expected text;
  v_updated integer;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null then
    return 'unavailable';
  end if;
  v_expected := encode(extensions.hmac('db|unsub|' || v_email, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;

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

create or replace function public.reopen_waitlist(p_email text, p_source text, p_proof text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_source text := btrim(coalesce(p_source, ''));
  v_secret text;
  v_expected text;
  v_updated integer;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null then
    return 'unavailable';
  end if;
  v_expected := encode(extensions.hmac('db|reopen|' || v_email, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;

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

revoke all on function public.waitlist_signup_state(text, text) from public;
revoke all on function public.confirm_waitlist(text, text) from public;
revoke all on function public.unsubscribe_waitlist(text, text) from public;
revoke all on function public.reopen_waitlist(text, text, text) from public;

grant execute on function public.waitlist_signup_state(text, text) to anon, authenticated;
grant execute on function public.confirm_waitlist(text, text) to anon, authenticated;
grant execute on function public.unsubscribe_waitlist(text, text) to anon, authenticated;
grant execute on function public.reopen_waitlist(text, text, text) to anon, authenticated;
