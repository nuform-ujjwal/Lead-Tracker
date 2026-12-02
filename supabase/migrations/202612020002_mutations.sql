begin;

create table leaddesk.requests (
 id uuid not null,
 actor uuid not null references leaddesk.members(id),
 receipt jsonb not null,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key (actor,id)
);
alter table leaddesk.requests enable row level security;

create function public.leaddesk_apply(batch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 m leaddesk.members := leaddesk.current_member();
 c leaddesk.config;
 r leaddesk.leads;
 old leaddesk.leads;
 part jsonb;
 detail jsonb;
 new_settings jsonb;
 new_stages jsonb;
 was_import jsonb := batch->'import';
 import_id uuid;
 prev_import leaddesk.imports;
 old_rows jsonb := '[]';
 new_ids text[] := '{}';
 id_map jsonb := '{}';
 receipt jsonb;
 request_id uuid := (batch->>'requestId')::uuid;
 op text;
 lid text;
 number_text text;
 due timestamptz;
 stamped timestamptz;
 w jsonb;
 a jsonb;
 entry_kind text;
 completion text;
 resolution text;
 entry_date timestamptz;
 target leaddesk.members;
 view_id uuid;
 prev jsonb;
begin
  if request_id is null then raise exception 'A request ID is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(m.id::text||request_id::text,0));
  select q.receipt into receipt from leaddesk.requests q where q.actor=m.id and q.id=request_id;
  if found then return receipt; end if;
  select * into strict c from leaddesk.config;
  if jsonb_array_length(coalesce(batch->'leads','[]'))>20000 then raise exception 'An import can contain at most 20,000 rows.'; end if;
  if was_import is not null then
    if m.role='Member' and not coalesce((c.settings->>'memberImport')::boolean,false) then
      raise exception using errcode='42501',message='Your role cannot import leads.';
    end if;
    import_id := (was_import->>'id')::uuid;
    if import_id is null or length(btrim(coalesce(was_import->>'file',''))) not between 1 and 255 then
      raise exception 'The import needs a file name.';
    end if;
  end if;

  if batch ? 'undoImport' then
    select * into prev_import from leaddesk.imports
      where id=(batch->>'undoImport')::uuid and (actor=m.id or m.role='Admin') for update;
    if not found or prev_import.undone or prev_import.imported_at < now()-interval '24 hours' then
      raise exception 'This import is unavailable for undo or the 24-hour window has passed.';
    end if;
    for r in select * from leaddesk.leads where id=any(prev_import.created) or id in (
      select p->>'id' from jsonb_array_elements(prev_import.updated) p) order by id for update loop
      if not leaddesk.can_edit(m,r.owner) or r.deleted_at is not null then raise exception 'The import includes leads you can no longer change.'; end if;
      select p into prev from jsonb_array_elements(prev_import.updated) p where p->>'id'=r.id;
      if (prev is null and r.version<>1) or (prev is not null and r.version<>(prev->>'version')::bigint+1) then
        raise exception using errcode='40001',message='Some imported leads changed after the import. Undo would overwrite those changes.';
      end if;
      stamped := clock_timestamp();
      if prev is null then
        update leaddesk.leads set deleted_at=stamped,updated_at=stamped,updated_by=m.id,version=version+1 where id=r.id returning * into old;
        perform leaddesk.set_reminder(old,'cancelled',stamped);
      else
        detail := prev->'details';
        if detail->>'owner'<>r.owner then perform leaddesk.check_owner(detail->>'owner',m); end if;
        if detail->>'stage'<>r.details->>'stage' then
          update leaddesk.stage_history set left_at=stamped where lead_id=r.id and left_at is null;
          insert into leaddesk.stage_history(lead_id,actor,stage,entered_at) values(r.id,m.id,(detail->>'stage')::int,stamped);
        end if;
        update leaddesk.leads set details=detail,due_at=(prev->>'due')::timestamptz,closed_at=(prev->>'closed')::timestamptz,
          updated_at=stamped,updated_by=m.id,version=version+1 where id=r.id returning * into old;
        perform leaddesk.set_reminder(old,'rescheduled',stamped);
        perform leaddesk.audit_fields(r.id,m.id,r.details,detail);
      end if;
      insert into leaddesk.audit(lead_id,actor,action) values(r.id,m.id,'Undo import');
    end loop;
    update leaddesk.activity a set reverted_at=clock_timestamp() where a.import_id=prev_import.id;
    update leaddesk.imports set undone=true where id=prev_import.id;
    insert into leaddesk.audit(actor,action,after_value) values(m.id,'Undo import',to_jsonb(prev_import.filename));
  end if;

  for part in select * from jsonb_array_elements(coalesce(batch->'leads','[]')) order by value->>'id' loop
    op := part->>'op'; lid := part->>'id'; stamped := clock_timestamp(); completion := null;
    if op='create' then
      detail := leaddesk.lead_fields(coalesce(part->'fields','{}')) || jsonb_build_object('snoozes',0);
      if m.role='Member' then detail := detail || jsonb_build_object('owner',m.id,'responsible',m.id); end if;
      perform leaddesk.check_owner(detail->>'owner',m);
      perform leaddesk.check_owner(detail->>'responsible',m);
      due := nullif(part->>'due','')::timestamptz;
      perform leaddesk.check_lead(detail,due,c.stages);
      number_text := nextval('leaddesk.lead_number')::text;
      insert into leaddesk.leads(id,details,due_at,date_added,updated_at,updated_by,closed_at)
      values('LD-'||lpad(number_text,greatest(4,length(number_text)),'0'),detail,due,
        case when import_id is not null then coalesce(nullif(part->>'dateAdded','')::timestamptz,stamped) else stamped end,
        stamped,m.id,case when detail->>'classification' in ('WIN','LOST') then stamped end)
      returning * into r;
      id_map := id_map || jsonb_build_object(lid,r.id);
      new_ids := array_append(new_ids,r.id);
      insert into leaddesk.stage_history(lead_id,actor,stage,entered_at) values(r.id,m.id,(detail->>'stage')::int,r.date_added);
      insert into leaddesk.audit(lead_id,actor,action) values(r.id,m.id,'Create');
      perform leaddesk.set_reminder(r,'rescheduled',stamped);
    elsif op in ('update','delete','restore') then
      select * into old from leaddesk.leads where id=lid for update;
      if not found or not leaddesk.can_edit(m,old.owner) then
        raise exception using errcode='42501',message='You cannot change this lead.';
      end if;
      if (part->>'version')::bigint is distinct from old.version then
        raise exception using errcode='40001',message='This lead changed in another session. Refresh and try again.';
      end if;
      if op in ('delete','restore') then
        if m.role<>'Admin' then raise exception using errcode='42501',message='Only admins can delete or restore leads.'; end if;
        if op='delete' and old.deleted_at is not null or op='restore' and (old.deleted_at is null or old.deleted_at<now()-interval '30 days') then
          raise exception 'This lead is unavailable for Trash recovery.';
        end if;
        update leaddesk.leads set deleted_at=case when op='delete' then stamped end,updated_at=stamped,updated_by=m.id,version=version+1
          where id=lid returning * into r;
        insert into leaddesk.audit(lead_id,actor,action) values(lid,m.id,case when op='delete' then 'Delete' else 'Restore' end);
        perform leaddesk.set_reminder(r,case when op='delete' then 'cancelled' else 'rescheduled' end,stamped);
        continue;
      end if;
      if old.deleted_at is not null then raise exception 'Restore this lead before editing it.'; end if;
      detail := old.details || (leaddesk.lead_fields(coalesce(part->'fields','{}'))-'snoozes');
      if (detail->>'owner',detail->>'responsible') is distinct from (old.owner,old.responsible) and m.role='Member' then
        raise exception using errcode='42501',message='Only managers or admins can reassign leads.';
      end if;
      if detail->>'owner' is distinct from old.owner then perform leaddesk.check_owner(detail->>'owner',m); end if;
      if detail->>'responsible' is distinct from old.responsible then perform leaddesk.check_owner(detail->>'responsible',m); end if;
      if detail->'interval' is distinct from old.details->'interval' and m.role='Member' and not coalesce((c.settings->>'memberOverride')::boolean,false) then
        raise exception using errcode='42501',message='Your role cannot override the reminder interval.';
      end if;
      if part ? 'due' then due := nullif(part->>'due','')::timestamptz; else due := old.due_at; end if;
      if detail->>'classification'='LOST' and old.details->>'classification'<>'LOST' then due := null; end if;
      if (select count(*) from jsonb_array_elements(coalesce(part->'activities','[]')) x where x->>'type' in ('Reminder done','Reminder snoozed')) > 1 then
        raise exception 'Apply one reminder action at a time.';
      end if;
      select case x->>'type' when 'Reminder done' then 'done' else 'snoozed' end into completion
        from jsonb_array_elements(coalesce(part->'activities','[]')) x
        where x->>'type' in ('Reminder done','Reminder snoozed');
      if completion is not null and old.due_at is null then raise exception 'This lead has no active follow-up.'; end if;
      if completion='snoozed' then
        if due is null or due<=stamped then raise exception 'Choose a snooze time in the future.'; end if;
        detail := detail || jsonb_build_object('snoozes',coalesce((old.details->>'snoozes')::int,0)+1);
      end if;
      perform leaddesk.check_lead(detail,due,c.stages);
      if import_id is not null then
        old_rows := old_rows || jsonb_build_array(jsonb_build_object('id',old.id,'details',old.details,'due',old.due_at,
          'closed',old.closed_at,'version',old.version));
      end if;
      update leaddesk.leads set details=detail,due_at=due,updated_at=stamped,updated_by=m.id,version=version+1,
        closed_at=case when detail->>'classification' in ('MQL','SQL') then null
         when detail->>'classification' is distinct from old.details->>'classification' then stamped else old.closed_at end
        where id=lid returning * into r;
      if detail->>'stage' is distinct from old.details->>'stage' then
        update leaddesk.stage_history set left_at=stamped where lead_id=lid and left_at is null;
        insert into leaddesk.stage_history(lead_id,actor,stage,entered_at) values(lid,m.id,(detail->>'stage')::int,stamped);
        insert into leaddesk.activity(lead_id,author,kind,content) values(lid,m.id,'Stage change',jsonb_build_object('summary',
          (select s->>'name' from jsonb_array_elements(c.stages) s where s->>'id'=old.details->>'stage')||' → '||
          (select s->>'name' from jsonb_array_elements(c.stages) s where s->>'id'=detail->>'stage')));
      end if;
      resolution := coalesce(completion,case when due is null then 'cancelled' else 'rescheduled' end);
      if completion is not null or due is distinct from old.due_at
       or detail->'priority' is distinct from old.details->'priority' or detail->'interval' is distinct from old.details->'interval'
       then perform leaddesk.set_reminder(r,resolution,stamped); end if;
      perform leaddesk.audit_fields(lid,m.id,old.details||jsonb_build_object('nextFollowUp',old.due_at),detail||jsonb_build_object('nextFollowUp',due));
    else
      raise exception 'Unknown lead change.';
    end if;

    for w in select * from jsonb_array_elements(coalesce(part->'work','[]')) loop
      if length(btrim(coalesce(w->>'note',''))) not between 1 and 10000 then raise exception 'Enter a work note of 1–10,000 characters.'; end if;
      insert into leaddesk.work_log(lead_id,author,stage,note) values(r.id,m.id,(r.details->>'stage')::int,btrim(w->>'note'));
      insert into leaddesk.audit(lead_id,actor,action,after_value) values(r.id,m.id,'Work log',to_jsonb(btrim(w->>'note')));
    end loop;
    for a in select * from jsonb_array_elements(coalesce(part->'activities','[]')) loop
      entry_kind := a->>'type';
      if entry_kind='Stage change' then continue; end if;
      if entry_kind not in ('Call','Meeting','Email','WhatsApp','Note','Field change','Reminder done','Reminder snoozed')
       or length(btrim(coalesce(a->>'summary',''))) not between 1 and 20000 then raise exception 'Review the activity type and summary.'; end if;
      entry_date := stamped;
      if import_id is not null then entry_date := coalesce(nullif(a->>'date','')::timestamptz,stamped); end if;
      insert into leaddesk.activity(id,lead_id,author,logged_at,kind,content,import_id) values((a->>'id')::uuid,r.id,m.id,entry_date,entry_kind,
        a-'id'-'date'-'user'-'type',import_id);
      if entry_kind<>'Field change' then
        insert into leaddesk.audit(lead_id,actor,action,after_value) values(r.id,m.id,entry_kind,a->'summary');
      end if;
    end loop;
  end loop;
  if import_id is not null then
    insert into leaddesk.imports(id,actor,filename,created,updated,skipped) values(import_id,m.id,was_import->>'file',new_ids,old_rows,coalesce((was_import->>'skipped')::int,0));
    insert into leaddesk.audit(actor,action,after_value) values(m.id,'Import',jsonb_build_object('filename',was_import->>'file','created',cardinality(new_ids),'updated',jsonb_array_length(old_rows)));
  end if;

  if batch ? 'config' then
    if m.role<>'Admin' then raise exception using errcode='42501',message='Only admins can edit workspace settings.'; end if;
    new_settings := batch->'config'->'settings';
    new_stages := batch->'config'->'stages';
    if jsonb_typeof(new_settings)<>'object' or jsonb_array_length(new_stages)<>10
      or exists (select 1 from jsonb_array_elements(new_stages) s where (s->>'id')::int not between 1 and 10 or btrim(coalesce(s->>'name',''))='')
      or (select count(distinct s->>'id') from jsonb_array_elements(new_stages) s)<>10
      or coalesce(jsonb_array_length(new_settings->'workingDays'),0) not between 1 and 7
      or exists (select 1 from jsonb_array_elements(new_settings->'workingDays') d where jsonb_typeof(d)<>'number' or (d#>>'{}')::int not between 0 and 6)
      or exists (select 1 from unnest(array['P1','P2','P3']) p where
        coalesce(new_settings->'rules'->p->>'unit','') not in ('hours','days')
        or coalesce((new_settings->'rules'->p->>'first')::numeric,0) not between 1 and 365
        or coalesce((new_settings->'rules'->p->>'repeat')::numeric,0) not between 1 and 365
        or coalesce((new_settings->'rules'->p->>'escalate')::numeric,0) not between 1 and 365)
      or coalesce((new_settings->>'expected')::numeric,0) not between 1 and 36500
      or coalesce((new_settings->>'postSale')::numeric,0) not between 1 and 365
      or coalesce((new_settings->>'won')::numeric,-1) not between 0 and 365
      or nullif(new_settings->>'start','') is null or nullif(new_settings->>'end','') is null
      or (new_settings->>'start')::time >= (new_settings->>'end')::time
      then raise exception 'Review stage names, working days and working hours.'; end if;
    update leaddesk.config set settings=new_settings,stages=new_stages,revision=revision+1
      where singleton and revision=(batch->'config'->>'revision')::bigint;
    if not found then raise exception using errcode='40001',message='Settings changed in another session. Refresh and try again.'; end if;
    insert into leaddesk.audit(actor,action) values(m.id,'Update workspace settings');
  end if;
  for part in select * from jsonb_array_elements(coalesce(batch->'members','[]')) loop
    if m.role<>'Admin' or (part->>'id')::uuid=m.id then raise exception using errcode='42501',message='Only another admin can change this profile.'; end if;
    select * into target from leaddesk.members where id=(part->>'id')::uuid for update;
    if not found then raise exception 'Create an account for this user before editing their profile.'; end if;
    if not (part->>'active')::boolean and exists (select 1 from leaddesk.leads l where l.owner=target.id::text
      and l.details->>'classification' in ('MQL','SQL') and l.deleted_at is null) then raise exception 'Reassign the open leads before deactivation.'; end if;
    update leaddesk.members set role=part->>'role',active=(part->>'active')::boolean where id=target.id;
    insert into leaddesk.audit(actor,action,before_value,after_value) values(m.id,'Update team member',to_jsonb(target),part);
  end loop;
  for part in select * from jsonb_array_elements(coalesce(batch->'views','[]')) loop
    view_id := (part->>'id')::uuid;
    if length(btrim(coalesce(part->>'name',''))) not between 1 and 100 then raise exception 'Enter a saved view name.'; end if;
    insert into leaddesk.views(id,owner,shared,data) values(view_id,m.id,coalesce((part->>'shared')::boolean,false),part-'id'-'owner'-'shared');
  end loop;
  if batch ? 'exports' then
    insert into leaddesk.audit(actor,action,after_value)
    select m.id,'Export',x from jsonb_array_elements(batch->'exports') x;
  end if;
  receipt := jsonb_build_object('ids',id_map);
  insert into leaddesk.requests(id,actor,receipt) values(request_id,m.id,receipt);
  return receipt;
end $$;
revoke execute on function public.leaddesk_apply(jsonb) from public;
grant execute on function public.leaddesk_apply(jsonb) to authenticated;

create function public.leaddesk_provision_user(member_id uuid, display_name text, member_role text, member_team text, invited_by uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from leaddesk.members where id=invited_by and active and role='Admin') then
    raise exception using errcode='42501',message='Only admins can create accounts.';
  end if;
  insert into leaddesk.members(id,name,role,team) values(member_id,btrim(display_name),member_role,btrim(member_team));
  insert into leaddesk.audit(actor,action,after_value) values(invited_by,'Create user',jsonb_build_object('name',display_name,'role',member_role,'team',member_team));
end $$;
revoke execute on function public.leaddesk_provision_user(uuid,text,text,text,uuid) from public;
grant execute on function public.leaddesk_provision_user(uuid,text,text,text,uuid) to service_role;
commit;
