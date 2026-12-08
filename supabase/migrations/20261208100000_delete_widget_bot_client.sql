-- t519u: KWGT 위젯 키 '주소 폐기' = 물리 삭제(사용자 명시 요청).
-- Do NOT apply from the agent — PM only (execute_sql / apply_migration).
--
-- 왜 RPC인가: authenticated는 bot_clients에 DELETE 권한·정책이 없다(000700). 직접 DELETE를 열지 않고,
--   '본인 소유 + 권한이 정확히 {widget:summary}' 행만 지우는 SECURITY DEFINER 함수 하나만 연다.
--   다른 봇 키(read 등)는 이 함수로 지울 수 없다 → 일반 봇 키 폐기(soft revoke)는 그대로.
-- mcp_audit_log: bot_client_id FK는 ON DELETE SET NULL인데 append-only 트리거가 그 UPDATE를 막는다
--   (audit_purge 우회는 UPDATE를 무시해서 끊긴 참조를 남기므로 쓰지 않는다). 위젯 API는 감사 기록을 안 남기지만,
--   위젯 키로 MCP를 호출해 거부된 기록이 있으면 그 키는 지우지 않고 폐기 표시만 한다(감사 이력 보존).
--   반환값: 'deleted' | 'revoked'(감사 이력 때문에 폐기만) | 'not_found'(남의 행·위젯 아님·없음).
--   삭제 사실은 'bot_key.delete' 감사 행으로 남는다.
--
-- Rollback: 20261208100000_delete_widget_bot_client.rollback.sql.txt
--   (함수만 제거. 이미 삭제된 행은 되살릴 수 없다.)

create or replace function public.delete_widget_bot_client(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.bot_clients;
  v_keep boolean;
begin
  if v_uid is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception '[R-PERM-05] delete_widget_bot_client requires a user session' using errcode = '42501';
  end if;

  select * into v_row
    from public.bot_clients b
   where b.id = p_id
     and b.owner_id = v_uid
     and b.scopes = array['widget:summary']::text[]
     for update;
  if not found then
    return 'not_found';
  end if;

  v_keep := exists (select 1 from public.mcp_audit_log l where l.bot_client_id = v_row.id);

  insert into public.mcp_audit_log (owner_id, actor_type, user_id, tool, result, affected_ids, args_preview)
  values (
    v_uid, 'user', v_uid, case when v_keep then 'bot_key.revoke' else 'bot_key.delete' end, 'ok',
    jsonb_build_array(jsonb_build_object('table', 'bot_clients', 'id', v_row.id)),
    jsonb_build_object(
      'name', v_row.name,
      'profile', v_row.profile,
      'key_prefix', v_row.key_prefix,
      'scopes', to_jsonb(v_row.scopes),
      'was_revoked', v_row.revoked_at is not null
    )
  );

  if v_keep then
    update public.bot_clients b
       set revoked_at = coalesce(b.revoked_at, now()),
           revoked_reason = coalesce(b.revoked_reason, 'user_delete_audit_kept')
     where b.id = v_row.id and b.owner_id = v_uid;
    return 'revoked';
  end if;

  delete from public.bot_clients b where b.id = v_row.id and b.owner_id = v_uid;
  return 'deleted';
end;
$$;

revoke all on function public.delete_widget_bot_client(uuid) from public, anon, service_role;
grant execute on function public.delete_widget_bot_client(uuid) to authenticated;
