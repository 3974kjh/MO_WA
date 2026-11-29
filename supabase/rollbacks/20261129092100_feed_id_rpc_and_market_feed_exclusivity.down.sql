-- 롤백: 20261129092100_feed_id_rpc_and_market_feed_exclusivity.sql 이 추가한 것만 제거한다.
-- 기존 행은 삭제·변경하지 않는다. feed_id 컬럼만 떨어지며, 그 컬럼에 마이그레이션 이후 쓰인 값은 함께 사라진다.
-- supabase/migrations 밖에 두어 db push / test:db 가 자동 적용하지 않는다.
-- 실행은 PM 만. 적용 SQL 과 같이 멱등(IF EXISTS / CREATE OR REPLACE).
-- issue_bot_client 본문은 20261125130000_issue_bot_client.sql 원본을 그대로 복구한다.

drop trigger if exists trg_bot_clients_market_feed_guard on public.bot_clients;
drop function if exists public.bot_clients_market_feed_guard();
drop function if exists public.apply_market_feed(text, jsonb, jsonb, jsonb, jsonb);
drop function if exists public._mowa_apply_feed_price_update(uuid, uuid, jsonb, text[]);
drop index if exists public.bot_clients_one_active_market_feed_idx;
drop index if exists public.market_indicators_owner_feed_id_idx;

alter table public.bot_clients drop constraint if exists bot_clients_market_feed_alone;
alter table public.market_indicators drop constraint if exists market_indicators_feed_id_format;
alter table public.market_indicators drop column if exists feed_id;

-- Restore issue_bot_client to the 20261125130000 definition (signature unchanged).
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
begin
  if v_uid is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception '[R-PERM-05] issue_bot_client requires a user session' using errcode = '42501';
  end if;

  insert into public.bot_clients (
    owner_id, name, profile, description, key_prefix, key_hash, scopes,
    rate_limit_per_min, expires_at
  ) values (
    v_uid, p_name, p_profile, p_description, p_key_prefix, p_key_hash, coalesce(p_scopes, '{read}'),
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

