-- Welcome series for public.waitlist, plus a confirm-email send stamp.
-- Written only; NOT executed from this environment.
-- Sheetly · Coding applies this on production before the merge.
-- Nothing in this file was applied from the agent environment.
--
-- Depends on supabase/migrations/20261130143000_waitlist_double_opt_in.sql.
-- Additive: three nullable timestamps, two partial indexes, a private series-start
-- row, and functions. No rows in public.waitlist are deleted or rewritten.
-- This file inserts no secret.
--
-- Series start is private.waitlist_series.started_at, set once to the time this
-- migration runs. A row is eligible only when created_at and confirmed_at are
-- both on or after that timestamp, confirmed_at is old enough for the step,
-- unsubscribed_at is null, and that step's sent timestamp is null.
-- The row already in public.waitlist was created before this runs and has no
-- confirmed_at. created_at >= started_at keeps it out even if it is confirmed
-- later, so it is never selected for these emails.
--
-- anon and authenticated still cannot SELECT, UPDATE, or DELETE public.waitlist.
-- They also cannot INSERT the timestamp columns. The functions below are how
-- the server reads who is due and stamps a send. Each one checks a proof of
-- WAITLIST_SIGNING_SECRET:
--   encode(extensions.hmac('db|<action>|<subject>', secret, 'sha256'), 'hex')
-- Subjects: due|<step>, mark|<step>|<email>, confirm_send|<email>,
-- confirm_release|<email>. A bad or missing proof returns no rows or
-- 'unavailable' and changes nothing.

alter table public.waitlist
  add column if not exists welcome1_sent_at timestamptz,
  add column if not exists welcome2_sent_at timestamptz,
  add column if not exists confirm_sent_at timestamptz;

comment on column public.waitlist.welcome1_sent_at is
  'When brand email 1 was claimed. Null means it has not been claimed.';
comment on column public.waitlist.welcome2_sent_at is
  'When brand email 2 was claimed. Null means it has not been claimed.';
comment on column public.waitlist.confirm_sent_at is
  'When the confirm email was last claimed. Limits a resend to once an hour.';

revoke select, update, delete on table public.waitlist from public, anon, authenticated;
-- Table-level INSERT would still allow every column. Leave insert only on the
-- fields the signup route sends. Omitted columns use their defaults.
revoke insert on table public.waitlist from public, anon, authenticated;
grant insert (email, source, consent) on table public.waitlist to anon, authenticated;

create index if not exists waitlist_welcome1_due_idx
  on public.waitlist (confirmed_at)
  where created_at is not null
    and confirmed_at is not null
    and unsubscribed_at is null
    and welcome1_sent_at is null;

create index if not exists waitlist_welcome2_due_idx
  on public.waitlist (confirmed_at)
  where created_at is not null
    and confirmed_at is not null
    and unsubscribed_at is null
    and welcome2_sent_at is null;

create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
revoke all on schema private from authenticated;

create table if not exists private.waitlist_series (
  id integer primary key,
  started_at timestamptz not null,
  constraint waitlist_series_singleton check (id = 1)
);

comment on table private.waitlist_series is
  'One row. started_at is the welcome-series gate, set when this migration runs.';

revoke all on table private.waitlist_series from public;
revoke all on table private.waitlist_series from anon;
revoke all on table private.waitlist_series from authenticated;

insert into private.waitlist_series (id, started_at)
values (1, clock_timestamp())
on conflict (id) do nothing;

create or replace function public.waitlist_due_welcome(
  p_step integer,
  p_limit integer,
  p_proof text
)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_expected text;
  v_start timestamptz;
  v_delay interval;
  v_limit integer;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null or p_proof is null then
    return;
  end if;
  -- Proof subject is due|<step>, for example db|due|1.
  v_expected := encode(
    extensions.hmac('db|due|' || coalesce(p_step::text, ''), v_secret, 'sha256'),
    'hex'
  );
  if v_expected is null or v_expected <> p_proof then
    return;
  end if;
  if p_step is distinct from 1 and p_step is distinct from 2 then
    return;
  end if;

  select started_at into v_start from private.waitlist_series where id = 1;
  if v_start is null then
    return;
  end if;

  v_delay := case p_step when 1 then interval '3 days' else interval '10 days' end;
  v_limit := least(greatest(coalesce(p_limit, 1), 1), 50);

  return query
  select w.email
    from public.waitlist w
   where w.created_at >= v_start
     and w.confirmed_at is not null
     and w.confirmed_at >= v_start
     and w.unsubscribed_at is null
     and w.confirmed_at <= now() - v_delay
     and (
       (p_step = 1 and w.welcome1_sent_at is null)
       or (p_step = 2 and w.welcome2_sent_at is null)
     )
   order by w.confirmed_at
   limit v_limit;
end;
$$;

create or replace function public.mark_welcome_sent(
  p_email text,
  p_step integer,
  p_proof text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_secret text;
  v_expected text;
  v_start timestamptz;
  v_delay interval;
  v_updated integer;
  v_sent timestamptz;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null then
    return 'unavailable';
  end if;
  -- Proof subject is <step>|<email>, for example db|mark|1|ada@example.com.
  v_expected := encode(
    extensions.hmac('db|mark|' || coalesce(p_step::text, '') || '|' || v_email, v_secret, 'sha256'),
    'hex'
  );
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;
  if p_step is distinct from 1 and p_step is distinct from 2 then
    return 'unavailable';
  end if;
  if v_email = '' or char_length(v_email) > 254 then
    return 'unavailable';
  end if;

  select started_at into v_start from private.waitlist_series where id = 1;
  if v_start is null then
    return 'unavailable';
  end if;
  v_delay := case p_step when 1 then interval '3 days' else interval '10 days' end;

  if p_step = 1 then
    update public.waitlist
       set welcome1_sent_at = now()
     where email = v_email
       and created_at >= v_start
       and confirmed_at is not null
       and confirmed_at >= v_start
       and unsubscribed_at is null
       and welcome1_sent_at is null
       and confirmed_at <= now() - v_delay;
  else
    update public.waitlist
       set welcome2_sent_at = now()
     where email = v_email
       and created_at >= v_start
       and confirmed_at is not null
       and confirmed_at >= v_start
       and unsubscribed_at is null
       and welcome2_sent_at is null
       and confirmed_at <= now() - v_delay;
  end if;
  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    return 'marked';
  end if;

  select case when p_step = 1 then welcome1_sent_at else welcome2_sent_at end
    into v_sent
  from public.waitlist
  where email = v_email;
  if v_sent is not null then
    return 'already';
  end if;
  return 'skipped';
end;
$$;

create or replace function public.claim_waitlist_confirm_send(p_email text, p_proof text)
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
  v_confirmed timestamptz;
  v_unsubscribed timestamptz;
begin
  select secret into v_secret from private.waitlist_secret where id = 1;
  if v_secret is null then
    return 'unavailable';
  end if;
  v_expected := encode(extensions.hmac('db|confirm_send|' || v_email, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;
  if v_email = '' or char_length(v_email) > 254 then
    return 'unavailable';
  end if;

  update public.waitlist
     set confirm_sent_at = now()
   where email = v_email
     and confirmed_at is null
     and unsubscribed_at is null
     and (
       confirm_sent_at is null
       or confirm_sent_at <= now() - interval '1 hour'
     );
  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    return 'send';
  end if;

  select confirmed_at, unsubscribed_at
    into v_confirmed, v_unsubscribed
  from public.waitlist
  where email = v_email;
  if not found then
    return 'missing';
  end if;
  if v_confirmed is null and v_unsubscribed is null then
    return 'wait';
  end if;
  return 'unavailable';
end;
$$;

create or replace function public.release_waitlist_confirm_send(p_email text, p_proof text)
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
  v_expected := encode(extensions.hmac('db|confirm_release|' || v_email, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_proof is null or v_expected <> p_proof then
    return 'unavailable';
  end if;
  if v_email = '' or char_length(v_email) > 254 then
    return 'unavailable';
  end if;

  update public.waitlist
     set confirm_sent_at = null
   where email = v_email
     and confirmed_at is null
     and unsubscribed_at is null;
  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    return 'ok';
  end if;
  return 'unavailable';
end;
$$;

-- Re-joining clears the hourly confirm stamp so the new confirm email can go out.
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
         confirm_sent_at = null,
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

revoke all on function public.waitlist_due_welcome(integer, integer, text) from public;
revoke all on function public.mark_welcome_sent(text, integer, text) from public;
revoke all on function public.claim_waitlist_confirm_send(text, text) from public;
revoke all on function public.release_waitlist_confirm_send(text, text) from public;
revoke all on function public.reopen_waitlist(text, text, text) from public;

grant execute on function public.waitlist_due_welcome(integer, integer, text) to anon, authenticated;
grant execute on function public.mark_welcome_sent(text, integer, text) to anon, authenticated;
grant execute on function public.claim_waitlist_confirm_send(text, text) to anon, authenticated;
grant execute on function public.release_waitlist_confirm_send(text, text) to anon, authenticated;
grant execute on function public.reopen_waitlist(text, text, text) to anon, authenticated;
