begin;

-- A worker may send a notification only after a last check of the exact
-- lease, test-recipient allowlist and current consent or conversation state.
create function public.podmena_authorize_notification(
  p_id uuid,
  p_lease_token uuid,
  p_allowed_telegram_ids text[]
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  job podmena.notification_outbox%rowtype;
  related_id uuid;
  recipient_allowed boolean;
begin
  select o.* into job from podmena.notification_outbox o
  where o.id=p_id and o.status='processing' and o.lease_token=p_lease_token
    and o.lease_until>clock_timestamp()
  for update;
  if not found or job.lease_until<=clock_timestamp() then return 'invalid_lease'; end if;

  recipient_allowed := coalesce(cardinality(p_allowed_telegram_ids) between 1 and 20,false)
    and exists (
      select from podmena.notification_settings n
      join podmena.telegram_users u on u.id=n.user_id
      where n.user_id=job.recipient_id and n.enabled and u.telegram_id::text=any(p_allowed_telegram_ids)
    );

  if recipient_allowed and job.event_kind='chat_message' then
    related_id := substring(job.event_key from '^message:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')::uuid;
    recipient_allowed := exists (
      select from podmena.chat_messages m
      join podmena.chat_threads t on t.id=m.thread_id
      where m.id=related_id and m.sender_id in (t.user_low,t.user_high)
        and job.recipient_id in (t.user_low,t.user_high)
        and m.sender_id<>job.recipient_id
        and not podmena.chat_is_blocked(m.sender_id,job.recipient_id)
        and podmena.chat_thread_access(t.id)
    );
  elsif recipient_allowed and job.event_kind='connection_request' then
    related_id := substring(job.event_key from '^connection:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$')::uuid;
    recipient_allowed := exists (
      select from podmena.contact_requests r
      where r.id=related_id and r.status='pending' and r.worker_id=job.recipient_id
        and not podmena.chat_is_blocked(r.manager_id,job.recipient_id)
    );
  end if;

  if recipient_allowed then return 'ready'; end if;
  update podmena.notification_outbox o set status='suppressed',settled_at=clock_timestamp(),
    lease_token=null,lease_until=null where o.id=job.id;
  return 'suppressed';
end;
$$;

revoke all on function public.podmena_authorize_notification(uuid,uuid,text[])
  from public,anon,authenticated,service_role;
grant execute on function public.podmena_authorize_notification(uuid,uuid,text[])
  to service_role;

notify pgrst,'reload schema';
commit;
