-- L-1 + L-5: market_indicators.feed_id + transactional apply_market_feed RPC,
-- and DB-enforced market:feed exclusivity (one active key per owner; scope alone).
-- Do NOT apply this file to remote/Preview/production from the agent — PM only.
-- Local mowa_local only when test:db / verification needs it.
--
-- Additive and idempotent. No UPDATE/DELETE of existing rows. No DROP of existing
-- columns or data. feed_id is nullable with no rewriting default (existing rows stay NULL).
--
-- L-1: a concurrent feed could write indicators after another call's today-row stamps
-- (upsert had no CAS). apply_market_feed applies today-row CAS updates, inserts,
-- correction CAS updates, and indicator upserts (with feed_id) in one transaction,
-- locking target rows first. Old app code keeps working (it does not call the RPC
-- and does not touch feed_id). New app code requires this function (deploy DB first).
--
-- L-5: market:feed exclusivity and "alone, no other scopes" were only enforced at
-- issue-SQL apply time and in the settings UI. This adds a CHECK, a partial unique
-- index (one un-revoked market:feed key per owner), a guard trigger, and the same
-- checks inside issue_bot_client. Existing rows are not rewritten; apply aborts if
-- any current row would violate the new rules.
--
-- Indexes: CREATE INDEX CONCURRENTLY cannot run inside a transaction, and the
-- supabase migration runner wraps each file in a transaction. These are regular
-- CREATE INDEX / UNIQUE INDEX statements. They take a SHARE lock (reads allowed,
-- writes blocked) for the build. bot_clients is tiny; market_indicators is a
-- per-tenant daily series — both builds are expected to be brief.
--
-- Rollback (manual, after this file applied; PM only):
--   supabase/rollbacks/20261129092100_feed_id_rpc_and_market_feed_exclusivity.down.sql
-- Re-apply is supported (IF NOT EXISTS / CREATE OR REPLACE / guarded DO blocks).
--
-- Apply this file in one transaction:
--   psql --single-transaction -v ON_ERROR_STOP=1 -f apply.sql
-- SET LOCAL lock_timeout is a no-op outside a transaction; the wrapping
-- transaction (this command, or the supabase migration runner) is required
-- so a failed guard rolls back earlier DDL and no owner UUID can leak from a
-- unique-index DETAIL. A duplicate must never reach CREATE UNIQUE INDEX.

-- lock_timeout and LOCK TABLE cannot be bare statements: test:db applies
-- files in autocommit, and a top-level LOCK errors. They live inside the
-- DO below (one transaction in autocommit, and they last until COMMIT when
-- the file is wrapped with --single-transaction or the supabase runner).
-- Operators should also set lock_timeout='3s' on the session (see DEPLOY.md).

-- ---------------------------------------------------------------------------
-- L-5 precheck + CHECK + unique index, in one transaction-scoped block.
-- Messages are counts only — no owner id, no key. The lock is held until
-- the index is created so a duplicate cannot reach CREATE UNIQUE INDEX
-- (whose DETAIL would include owner_id).
-- ---------------------------------------------------------------------------
do $$
declare
  v_mixed int;
  v_dup int;
  v_non_fm int;
begin
  perform set_config('lock_timeout', '3s', true);
  -- ACCESS EXCLUSIVE from the start: later ADD CONSTRAINT and DROP TRIGGER also
  -- take AEX. Starting at SHARE ROW EXCLUSIVE forced an upgrade and could deadlock
  -- (40P01) with mcp_authenticate (SELECT then UPDATE on bot_clients).
  lock table public.bot_clients in access exclusive mode;

  select count(*)::int into v_mixed
    from public.bot_clients
   where 'market:feed' = any(scopes)
     and scopes is distinct from array['market:feed']::text[];
  if v_mixed > 0 then
    raise exception 'L-5 precheck failed: % bot_clients row(s) have market:feed mixed with other scopes; not applying (no rows changed)', v_mixed;
  end if;

  select count(*)::int into v_dup
    from (
      select owner_id
        from public.bot_clients
       where 'market:feed' = any(scopes)
         and revoked_at is null
       group by owner_id
      having count(*) > 1
    ) d;
  if v_dup > 0 then
    raise exception 'L-5 precheck (active market:feed keys): % owner(s) have 2 or more un-revoked market:feed keys; not applying (no rows changed)', v_dup;
  end if;

  select count(*)::int into v_non_fm
    from public.bot_clients
   where 'market:feed' = any(scopes)
     and revoked_at is null
     and profile is distinct from 'finance-manager';
  if v_non_fm > 0 then
    raise exception 'L-5 precheck (active market:feed profile): % un-revoked market:feed key(s) are not finance-manager; not applying (no rows changed)', v_non_fm;
  end if;

  -- L-5 CHECK: if scopes includes market:feed, it must be exactly {market:feed}.
  if not exists (
    select 1 from pg_constraint
     where conname = 'bot_clients_market_feed_alone'
       and conrelid = 'public.bot_clients'::regclass
  ) then
    alter table public.bot_clients
      add constraint bot_clients_market_feed_alone
      check (not ('market:feed' = any(scopes)) or scopes = array['market:feed']::text[]);
  end if;

  -- Named gate immediately before the unique index (same 2+ keys rule).
  v_dup := 0;
  select count(*)::int into v_dup
    from (
      select b.owner_id
        from public.bot_clients b
       where 'market:feed' = any(b.scopes)
         and b.revoked_at is null
       group by b.owner_id
      having count(*) > 1
    ) d;
  if v_dup > 0 then
    raise exception 'L-5 precheck (before unique index): % owner(s) have 2 or more un-revoked market:feed keys; not applying (no rows changed)', v_dup;
  end if;

  -- One un-revoked market:feed key per owner. Expired but un-revoked keys still
  -- occupy the slot (revoke first, then issue a replacement). Predicate is
  -- immutable (cannot use now()), matching the held-migration sketch.
  execute $idx$
    create unique index if not exists bot_clients_one_active_market_feed_idx
      on public.bot_clients (owner_id)
      where 'market:feed' = any(scopes) and revoked_at is null
  $idx$;
exception
  when check_violation then
    -- Do not re-raise the original error: it must not expose a row/owner id.
    raise exception 'L-5 precheck failed: existing row(s) have market:feed mixed with other scopes; not applying (no rows changed)';
  when unique_violation then
    -- CREATE UNIQUE INDEX DETAIL would include owner_id. Never re-raise it.
    raise exception 'L-5 precheck (unique index): one or more owners have 2 or more un-revoked market:feed keys; not applying (no rows changed)';
end
$$;

-- Guard trigger: clear R-PERM-10 messages (unique index is the race backstop).
create or replace function public.bot_clients_market_feed_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Revoke-only updates must succeed for legacy keys that would not pass the
  -- profile/scope rules; otherwise a non-finance-manager key cannot be turned off.
  if new.revoked_at is not null then
    return new;
  end if;
  if 'market:feed' = any(new.scopes) then
    if new.scopes is distinct from array['market:feed']::text[] then
      raise exception '[R-PERM-10] market:feed must be the only scope' using errcode = '22023';
    end if;
    if new.profile is distinct from 'finance-manager' then
      raise exception '[R-PERM-10] market:feed requires finance-manager' using errcode = '22023';
    end if;
    if new.revoked_at is null and exists (
      select 1 from public.bot_clients b
       where b.owner_id = new.owner_id
         and b.id is distinct from new.id
         and 'market:feed' = any(b.scopes)
         and b.revoked_at is null
    ) then
      raise exception '[R-PERM-10] an active market:feed key already exists' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_bot_clients_market_feed_guard on public.bot_clients;
create trigger trg_bot_clients_market_feed_guard
  before insert or update of scopes, profile, revoked_at, owner_id
  on public.bot_clients
  for each row execute function public.bot_clients_market_feed_guard();

-- ---------------------------------------------------------------------------
-- L-5: issue_bot_client enforces the same rules (nice error before the insert).
-- Signature and return shape are unchanged. Rollback restores the 20261125130000 body.
-- ---------------------------------------------------------------------------
create or replace function public.issue_bot_client(
  p_name text,
  p_profile text,
  p_key_prefix text,
  p_key_hash text,
  p_scopes text[] default '{read}',
  p_description text default null,
  p_rate_limit_per_min integer default 60,
  p_expires_at timestamptz default null
)
returns table (
  id uuid,
  owner_id uuid,
  name text,
  profile text,
  description text,
  key_prefix text,
  scopes text[],
  rate_limit_per_min integer,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text,
  last_used_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.bot_clients;
  v_scopes text[] := coalesce(p_scopes, '{read}');
begin
  if v_uid is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception '[R-PERM-05] issue_bot_client requires a user session' using errcode = '42501';
  end if;

  if 'market:feed' = any(v_scopes) then
    if v_scopes is distinct from array['market:feed']::text[] then
      raise exception '[R-PERM-10] market:feed must be the only scope' using errcode = '22023';
    end if;
    if p_profile is distinct from 'finance-manager' then
      raise exception '[R-PERM-10] market:feed requires finance-manager' using errcode = '22023';
    end if;
    -- Serialize issuance for this owner so two concurrent issues cannot both pass the
    -- pre-insert EXISTS check; the unique index remains the final backstop.
    perform pg_advisory_xact_lock(hashtextextended('mowa:market-feed:' || v_uid::text, 0));
    if exists (
      select 1 from public.bot_clients b
       where b.owner_id = v_uid
         and 'market:feed' = any(b.scopes)
         and b.revoked_at is null
    ) then
      raise exception '[R-PERM-10] an active market:feed key already exists' using errcode = '22023';
    end if;
  end if;

  insert into public.bot_clients (
    owner_id, name, profile, description, key_prefix, key_hash, scopes,
    rate_limit_per_min, expires_at
  ) values (
    v_uid, p_name, p_profile, p_description, p_key_prefix, p_key_hash, v_scopes,
    coalesce(p_rate_limit_per_min, 60), p_expires_at
  )
  returning * into v_row;

  insert into public.mcp_audit_log (owner_id, actor_type, user_id, tool, result, affected_ids, args_preview)
  values (
    v_uid, 'user', v_uid, 'bot_key.issue', 'ok',
    jsonb_build_array(jsonb_build_object('table', 'bot_clients', 'id', v_row.id)),
    jsonb_build_object(
      'name', v_row.name,
      'profile', v_row.profile,
      'key_prefix', v_row.key_prefix,
      'scopes', to_jsonb(v_row.scopes),
      'rate_limit_per_min', v_row.rate_limit_per_min,
      'expires_at', v_row.expires_at
    )
  );

  return query select
    v_row.id,
    v_row.owner_id,
    v_row.name,
    v_row.profile,
    v_row.description,
    v_row.key_prefix,
    v_row.scopes,
    v_row.rate_limit_per_min,
    v_row.expires_at,
    v_row.revoked_at,
    v_row.revoked_reason,
    v_row.last_used_at,
    v_row.created_at,
    v_row.updated_at;
end;
$$;

revoke all on function public.issue_bot_client(text, text, text, text, text[], text, integer, timestamptz)
  from public, anon, service_role;
grant execute on function public.issue_bot_client(text, text, text, text, text[], text, integer, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- L-1: nullable feed_id on market_indicators (no default, no backfill).
-- ---------------------------------------------------------------------------
alter table public.market_indicators
  add column if not exists feed_id text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'market_indicators_feed_id_format'
       and conrelid = 'public.market_indicators'::regclass
  ) then
    alter table public.market_indicators
      add constraint market_indicators_feed_id_format
      check (feed_id is null or feed_id ~ '^fm-[0-9]{8}-[1-9]$');
  end if;
end
$$;

create index if not exists market_indicators_owner_feed_id_idx
  on public.market_indicators (owner_id, feed_id)
  where feed_id is not null;

-- ---------------------------------------------------------------------------
-- L-1: transactional feed write RPC. service_role + x-mowa-bot-id only.
-- Helper is defined first; it is not granted to any client role.
-- ---------------------------------------------------------------------------
create or replace function public._mowa_apply_feed_price_update(
  p_owner uuid,
  p_bot uuid,
  p_el jsonb,
  p_allowed text[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_patch jsonb;
  v_expect jsonb;
  v_bad text;
  v_id bigint;
  v_n int;
begin
  if jsonb_typeof(p_el) <> 'object' then
    raise exception '[R-FEED-01] price update must be an object' using errcode = '22023';
  end if;
  v_id := (p_el->>'id')::bigint;
  if v_id is null then
    raise exception '[R-FEED-01] price update requires id' using errcode = '22023';
  end if;
  v_patch := coalesce(p_el->'patch', '{}'::jsonb);
  v_expect := coalesce(p_el->'expect', '{}'::jsonb);
  if jsonb_typeof(v_patch) <> 'object' or jsonb_typeof(v_expect) <> 'object' then
    raise exception '[R-FEED-01] patch and expect must be objects' using errcode = '22023';
  end if;
  select k into v_bad
    from jsonb_object_keys(v_patch) k
   where not (k = any(p_allowed))
   limit 1;
  if v_bad is not null then
    raise exception '[R-FEED-01] price patch field % is not allowed', v_bad using errcode = '22023';
  end if;

  update public.price_snapshots set
    close = case when v_patch ? 'close' then (v_patch->>'close')::numeric else close end,
    change_pct = case when v_patch ? 'change_pct' then (v_patch->>'change_pct')::numeric else change_pct end,
    currency = case when v_patch ? 'currency' then v_patch->>'currency' else currency end,
    source = case when v_patch ? 'source' then v_patch->>'source' else source end,
    extra = case when v_patch ? 'extra' then coalesce(v_patch->'extra', '{}'::jsonb) else extra end,
    foreign_net_buy = case when v_patch ? 'foreign_net_buy' then (v_patch->>'foreign_net_buy')::numeric else foreign_net_buy end,
    inst_net_buy = case when v_patch ? 'inst_net_buy' then (v_patch->>'inst_net_buy')::numeric else inst_net_buy end,
    source_bot_id = p_bot
  where id = v_id
    and owner_id = p_owner
    and close is not distinct from (v_expect->>'close')::numeric
    and source is not distinct from (v_expect->>'source')
    and foreign_net_buy is not distinct from (v_expect->>'foreign_net_buy')::numeric
    and inst_net_buy is not distinct from (v_expect->>'inst_net_buy')::numeric
    and extra is not distinct from coalesce(v_expect->'extra', '{}'::jsonb);
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception '[R-FEED-34] price row % changed or is missing (concurrent submit?)', v_id
      using errcode = 'MW034';
  end if;
end;
$$;

revoke all on function public._mowa_apply_feed_price_update(uuid, uuid, jsonb, text[])
  from public, anon, authenticated, service_role;

create or replace function public.apply_market_feed(
  p_feed_id text,
  p_price_updates jsonb default '[]'::jsonb,
  p_price_inserts jsonb default '[]'::jsonb,
  p_price_corrections jsonb default '[]'::jsonb,
  p_indicators jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bot uuid;
  v_owner uuid;
  v_updates int := 0;
  v_inserts int := 0;
  v_inds int := 0;
  v_inserted_ids bigint[] := '{}';
  v_el jsonb;
  v_ids bigint[];
  v_new_id bigint;
  v_allowed text[] := array['close','change_pct','currency','source','extra','foreign_net_buy','inst_net_buy'];
  v_limit int := 500;
  v_scopes text[];
  v_revoked timestamptz;
  v_expires timestamptz;
begin
  perform set_config('lock_timeout', '5s', true);

  if p_feed_id is null or p_feed_id !~ '^fm-[0-9]{8}-[1-9]$' then
    raise exception '[R-FEED-01] feed_id must match fm-YYYYMMDD-N (N 1-9)' using errcode = '22023';
  end if;

  if jsonb_typeof(coalesce(p_price_updates, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_price_inserts, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_price_corrections, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_indicators, '[]'::jsonb)) <> 'array' then
    raise exception '[R-FEED-01] apply_market_feed payloads must be JSON arrays' using errcode = '22023';
  end if;

  if jsonb_array_length(coalesce(p_price_updates, '[]'::jsonb))
     + jsonb_array_length(coalesce(p_price_inserts, '[]'::jsonb))
     + jsonb_array_length(coalesce(p_price_corrections, '[]'::jsonb))
     + jsonb_array_length(coalesce(p_indicators, '[]'::jsonb)) > v_limit then
    raise exception '[R-FEED-01] apply_market_feed batch exceeds % rows', v_limit using errcode = '22023';
  end if;

  v_bot := public.mowa_current_bot();
  -- Resolve the tenant from the calling bot (do not trust a client-supplied owner).
  -- mowa_assert_bot_tenant returns the bot id; look up owner_id separately.
  -- Also require an un-revoked, un-expired market:feed key (defense in depth;
  -- MCP already gates the tool). Use the existing R-PERM-03 / R-PERM-04 paths.
  select b.owner_id, b.scopes, b.revoked_at, b.expires_at
    into v_owner, v_scopes, v_revoked, v_expires
    from public.bot_clients b where b.id = v_bot;
  if v_owner is null then
    raise exception '[R-PERM-03] missing bot identity' using errcode = '42501';
  end if;
  if v_revoked is not null or (v_expires is not null and v_expires <= now()) then
    raise exception '[R-PERM-03] bot identity invalid, revoked, or expired' using errcode = '42501';
  end if;
  if not ('market:feed' = any(v_scopes)) then
    raise exception '[R-PERM-04] market:feed scope required' using errcode = '42501';
  end if;
  perform public.mowa_assert_bot_tenant(v_owner);

  -- Lock target rows in a stable order before any write.
  select coalesce(array_agg((e->>'id')::bigint), '{}') into v_ids
    from (
      select e from jsonb_array_elements(coalesce(p_price_updates, '[]'::jsonb)) e
      union all
      select e from jsonb_array_elements(coalesce(p_price_corrections, '[]'::jsonb)) e
    ) s(e)
   where e ? 'id';
  if v_ids is not null and array_length(v_ids, 1) is not null then
    perform 1
      from public.price_snapshots
     where owner_id = v_owner
       and id = any(v_ids)
     order by id
       for update;
  end if;

  perform 1
    from public.market_indicators mi
    join jsonb_array_elements(coalesce(p_indicators, '[]'::jsonb)) e
      on mi.owner_id = v_owner
     and mi.key = e->>'key'
     and mi.as_of = (e->>'as_of')::date
   order by mi.key, mi.as_of
     for update of mi;

  -- Today-row CAS updates, then inserts, then correction CAS updates, then indicators.
  -- jsonb_array_elements preserves array order.
  for v_el in select value from jsonb_array_elements(coalesce(p_price_updates, '[]'::jsonb))
  loop
    perform public._mowa_apply_feed_price_update(v_owner, v_bot, v_el, v_allowed);
    v_updates := v_updates + 1;
  end loop;

  for v_el in select value from jsonb_array_elements(coalesce(p_price_inserts, '[]'::jsonb))
  loop
    if jsonb_typeof(v_el) <> 'object' then
      raise exception '[R-FEED-01] price insert must be an object' using errcode = '22023';
    end if;
    if v_el ? 'owner_id' or v_el ? 'source_bot_id' or v_el ? 'id' then
      raise exception '[R-PERM-03] owner_id, source_bot_id and id are server-owned' using errcode = '42501';
    end if;
    insert into public.price_snapshots (
      owner_id, instrument_id, as_of, close, change_pct, currency, source,
      extra, foreign_net_buy, inst_net_buy, source_bot_id
    ) values (
      v_owner,
      (v_el->>'instrument_id')::uuid,
      (v_el->>'as_of')::date,
      (v_el->>'close')::numeric,
      case when v_el ? 'change_pct' then (v_el->>'change_pct')::numeric else null end,
      v_el->>'currency',
      v_el->>'source',
      coalesce(v_el->'extra', '{}'::jsonb),
      case when v_el ? 'foreign_net_buy' then (v_el->>'foreign_net_buy')::numeric else null end,
      case when v_el ? 'inst_net_buy' then (v_el->>'inst_net_buy')::numeric else null end,
      v_bot
    )
    returning id into v_new_id;
    v_inserted_ids := v_inserted_ids || v_new_id;
    v_inserts := v_inserts + 1;
  end loop;

  for v_el in select value from jsonb_array_elements(coalesce(p_price_corrections, '[]'::jsonb))
  loop
    perform public._mowa_apply_feed_price_update(v_owner, v_bot, v_el, v_allowed);
    v_updates := v_updates + 1;
  end loop;

  for v_el in select value from jsonb_array_elements(coalesce(p_indicators, '[]'::jsonb))
  loop
    if jsonb_typeof(v_el) <> 'object' then
      raise exception '[R-FEED-01] indicator must be an object' using errcode = '22023';
    end if;
    if v_el ? 'owner_id' or v_el ? 'source_bot_id' or v_el ? 'id' then
      raise exception '[R-PERM-03] owner_id, source_bot_id and id are server-owned' using errcode = '42501';
    end if;
    insert into public.market_indicators (
      owner_id, key, as_of, value, change, change_pct, source, source_bot_id, feed_id
    ) values (
      v_owner,
      v_el->>'key',
      (v_el->>'as_of')::date,
      (v_el->>'value')::numeric,
      case when v_el ? 'change' then (v_el->>'change')::numeric else null end,
      case when v_el ? 'change_pct' then (v_el->>'change_pct')::numeric else null end,
      coalesce(v_el->>'source', 'fm:daily-feed'),
      v_bot,
      p_feed_id
    )
    on conflict (owner_id, key, as_of) do update
      set value = excluded.value,
          change = coalesce(excluded.change, market_indicators.change),
          change_pct = excluded.change_pct,
          source = excluded.source,
          source_bot_id = excluded.source_bot_id,
          feed_id = excluded.feed_id;
    v_inds := v_inds + 1;
  end loop;

  return jsonb_build_object(
    'price_updated', v_updates,
    'price_inserted', to_jsonb(v_inserted_ids),
    'indicators', v_inds
  );
end;
$$;

revoke all on function public.apply_market_feed(text, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.apply_market_feed(text, jsonb, jsonb, jsonb, jsonb)
  to service_role;
