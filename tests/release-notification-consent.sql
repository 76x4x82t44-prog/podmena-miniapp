begin;

do $$
declare
  manager uuid;
  worker uuid;
  thread uuid;
  message uuid;
  connection uuid;
  job record;
  manager_tg text := '4499999300001';
  worker_tg text := '4499999300002';
begin
  insert into podmena.telegram_users(telegram_id) values(manager_tg::bigint) returning id into manager;
  insert into podmena.telegram_users(telegram_id) values(worker_tg::bigint) returning id into worker;
  insert into podmena.manager_profiles(user_id,name,city,district,pickup_point,platform)
    values(manager,'Руководитель','Тест','Центр','ПВЗ','ozon');
  insert into podmena.worker_profiles(user_id,name,city,district,platforms,experience,accepts_single_shifts)
    values(worker,'Сотрудник','Тест','Центр',array['ozon']::podmena.platform[],'Без опыта',true);
  insert into podmena.notification_settings(user_id,enabled) values(manager,true),(worker,true);

  if has_function_privilege('anon','public.podmena_authorize_notification(uuid,uuid,text[])','execute')
    or has_function_privilege('authenticated','public.podmena_authorize_notification(uuid,uuid,text[])','execute')
    or not has_function_privilege('service_role','public.podmena_authorize_notification(uuid,uuid,text[])','execute') then
    raise exception 'notification authorization ACL';
  end if;

  perform podmena.enqueue_notification(manager,'new_application','fixture:opt-out');
  select * into job from public.podmena_claim_notifications(5) where telegram_id=manager_tg;
  if job.id is null then raise exception 'expected claimed job'; end if;
  if public.podmena_authorize_notification(job.id,gen_random_uuid(),array[manager_tg]) is distinct from 'invalid_lease' then
    raise exception 'forged lease accepted';
  end if;
  update podmena.notification_settings set enabled=false where user_id=manager;
  if public.podmena_authorize_notification(job.id,job.lease_token,array[manager_tg]) is distinct from 'suppressed'
    or public.podmena_finish_notification(job.id,job.lease_token,'delivered',null) then
    raise exception 'opt-out after claim ignored';
  end if;
  update podmena.notification_settings set enabled=true where user_id=manager;
  perform podmena.enqueue_notification(manager,'new_application','fixture:allowlist');
  select * into job from public.podmena_claim_notifications(5) where telegram_id=manager_tg;
  if job.id is null or public.podmena_authorize_notification(job.id,job.lease_token,array[worker_tg]) is distinct from 'suppressed' then
    raise exception 'recipient outside allowlist not suppressed';
  end if;
  perform podmena.enqueue_notification(manager,'new_application','fixture:expired');
  select * into job from public.podmena_claim_notifications(5) where telegram_id=manager_tg;
  update podmena.notification_outbox set lease_until=clock_timestamp()-interval '1 second' where id=job.id;
  if job.id is null or public.podmena_authorize_notification(job.id,job.lease_token,array[manager_tg]) is distinct from 'invalid_lease' then
    raise exception 'expired lease accepted';
  end if;
  if exists(select from public.podmena_claim_notifications(5) where id=job.id) then
    raise exception 'expired lease redelivered';
  end if;
  if not exists(select from podmena.notification_outbox where id=job.id and status='uncertain') then
    raise exception 'expired lease redelivered instead of marked uncertain';
  end if;

  insert into podmena.contact_requests(manager_id,worker_id) values(manager,worker) returning id into connection;
  perform podmena.enqueue_notification(worker,'connection_request','connection:'||connection);
  select * into job from public.podmena_claim_notifications(5) where telegram_id=worker_tg;
  if job.id is null or public.podmena_authorize_notification(job.id,job.lease_token,array[worker_tg]) is distinct from 'ready' then
    raise exception 'pending request notification should be authorized';
  end if;
  update podmena.contact_requests set status='rejected' where id=connection;
  if public.podmena_authorize_notification(job.id,job.lease_token,array[worker_tg]) is distinct from 'suppressed' then
    raise exception 'rejected request notification allowed';
  end if;

  insert into podmena.chat_threads(user_low,user_high) values(least(manager,worker),greatest(manager,worker)) returning id into thread;
  update podmena.contact_requests set status='accepted',thread_id=thread where id=connection;
  insert into podmena.chat_messages(thread_id,sender_id,request_id,body) values(thread,manager,gen_random_uuid(),'Проверка') returning id into message;
  perform podmena.enqueue_notification(worker,'chat_message','message:'||message);
  select * into job from public.podmena_claim_notifications(5) where telegram_id=worker_tg;
  if job.id is null or public.podmena_authorize_notification(job.id,job.lease_token,array[worker_tg]) is distinct from 'ready' then
    raise exception 'permitted chat notification not authorized';
  end if;
  insert into podmena.chat_blocks(blocker_id,blocked_id) values(worker,manager);
  if public.podmena_authorize_notification(job.id,job.lease_token,array[worker_tg]) is distinct from 'suppressed' then
    raise exception 'block after claim did not suppress notification';
  end if;
  perform podmena.enqueue_notification(manager,'chat_message','message:'||message);
  select * into job from public.podmena_claim_notifications(5) where telegram_id=manager_tg;
  if job.id is null or public.podmena_authorize_notification(job.id,job.lease_token,array[manager_tg]) is distinct from 'suppressed' then
    raise exception 'message must only notify the actual recipient, not the sender';
  end if;
end;
$$;

rollback;
