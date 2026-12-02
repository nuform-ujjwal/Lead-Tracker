begin;

create schema leaddesk;
revoke all on schema leaddesk from public;

create table leaddesk.members (
  id uuid primary key references auth.users(id) on delete restrict,
  name text not null check (btrim(name) <> ''),
  role text not null check (role in ('Admin','Manager','Member')),
  team text not null check (btrim(team) <> ''),
  active boolean not null default true,
  color text not null default 'violet'
);
create table leaddesk.config (
  singleton boolean primary key default true check (singleton),
  settings jsonb not null,
  stages jsonb not null,
  revision bigint not null default 1
);
create sequence leaddesk.lead_number;
create table leaddesk.leads (
  id text primary key,
  details jsonb not null,
  owner text generated always as (details->>'owner') stored not null,
  responsible text generated always as (details->>'responsible') stored not null,
  due_at timestamptz,
  date_added timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references leaddesk.members(id),
  closed_at timestamptz,
  deleted_at timestamptz,
  version bigint not null default 1
);
create index leads_owner on leaddesk.leads(owner);
create index leads_due on leaddesk.leads(due_at) where deleted_at is null;
create table leaddesk.work_log (
  id bigint generated always as identity primary key,
  lead_id text not null references leaddesk.leads(id),
  author uuid not null references leaddesk.members(id),
  logged_at timestamptz not null default clock_timestamp(),
  stage integer not null,
  note text not null check (btrim(note) <> '')
);
create index work_log_lead on leaddesk.work_log(lead_id,id);
create table leaddesk.activity (
  id uuid primary key default gen_random_uuid(),
  lead_id text not null references leaddesk.leads(id),
  author uuid not null references leaddesk.members(id),
  logged_at timestamptz not null default clock_timestamp(),
  kind text not null check (kind in ('Call','Meeting','Email','WhatsApp','Note','Stage change','Field change','Reminder done','Reminder snoozed')),
  content jsonb not null check (btrim(content->>'summary') <> ''),
  import_id uuid,
  reverted_at timestamptz
);
create index activity_lead on leaddesk.activity(lead_id,logged_at desc);
create table leaddesk.stage_history (
  id bigint generated always as identity primary key,
  lead_id text not null references leaddesk.leads(id),
  actor uuid not null references leaddesk.members(id),
  stage integer not null,
  entered_at timestamptz not null,
  left_at timestamptz
);
create unique index stage_history_current on leaddesk.stage_history(lead_id) where left_at is null;
create index stage_history_lead on leaddesk.stage_history(lead_id,id);
create table leaddesk.reminders (
  id uuid primary key default gen_random_uuid(),
  lead_id text not null references leaddesk.leads(id),
  due_at timestamptz not null,
  rule_source text not null check (rule_source in ('P1','P2','P3','manual')),
  status text not null check (status in ('pending','done','snoozed','missed','rescheduled','cancelled')),
  completed_at timestamptz
);
create index reminders_lead on leaddesk.reminders(lead_id,due_at);
create unique index reminders_current on leaddesk.reminders(lead_id) where status in ('pending','missed');
create table leaddesk.audit (
  id uuid primary key default gen_random_uuid(),
  lead_id text references leaddesk.leads(id),
  actor uuid not null references leaddesk.members(id),
  logged_at timestamptz not null default clock_timestamp(),
  action text not null,
  before_value jsonb,
  after_value jsonb
);
create index audit_lead on leaddesk.audit(lead_id,logged_at desc);
create table leaddesk.views (
  id uuid primary key,
  owner uuid not null references leaddesk.members(id),
  shared boolean not null,
  data jsonb not null
);
create table leaddesk.imports (
  id uuid primary key,
  actor uuid not null references leaddesk.members(id),
  filename text not null,
  imported_at timestamptz not null default clock_timestamp(),
  created text[] not null default '{}',
  updated jsonb not null default '[]',
  skipped integer not null default 0 check (skipped >= 0),
  undone boolean not null default false
);

alter table leaddesk.members enable row level security;
alter table leaddesk.config enable row level security;
alter table leaddesk.leads enable row level security;
alter table leaddesk.work_log enable row level security;
alter table leaddesk.activity enable row level security;
alter table leaddesk.stage_history enable row level security;
alter table leaddesk.reminders enable row level security;
alter table leaddesk.audit enable row level security;
alter table leaddesk.views enable row level security;
alter table leaddesk.imports enable row level security;

create function leaddesk.current_member() returns leaddesk.members
language plpgsql stable security definer set search_path = '' as $$
declare m leaddesk.members;
begin
  select * into m from leaddesk.members where id=auth.uid() and active;
  if not found then raise exception using errcode='42501', message='This account has no active workspace invitation.'; end if;
  return m;
end $$;

create function leaddesk.team_of(owner_id text) returns text
language sql stable security definer set search_path = '' as $$
  select team from leaddesk.members where id=case when owner_id='unassigned' then null else owner_id::uuid end
$$;
create function leaddesk.can_view(m leaddesk.members, owner_id text, cfg jsonb) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(m.role='Admin' or m.id::text=owner_id or
    ((m.role='Manager' or coalesce((cfg->>'teamRead')::boolean,false)) and
      ((owner_id='unassigned' and m.role='Manager') or leaddesk.team_of(owner_id)=m.team)),false)
$$;
create function leaddesk.can_edit(m leaddesk.members, owner_id text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(m.role='Admin' or m.id::text=owner_id or
    (m.role='Manager' and (owner_id='unassigned' or leaddesk.team_of(owner_id)=m.team)),false)
$$;

create function leaddesk.lead_payload(l leaddesk.leads) returns jsonb
language sql stable set search_path = '' as $$
 select l.details || jsonb_strip_nulls(jsonb_build_object(
  'id',l.id,'dateAdded',l.date_added,'updatedAt',l.updated_at,'updatedBy',l.updated_by,
  'nextFollowUp',coalesce(to_jsonb(l.due_at),to_jsonb(''::text)),
  'closedAt',l.closed_at,'deletedAt',l.deleted_at,'version',l.version,
  'workLog',coalesce((select jsonb_agg(jsonb_build_object('date',w.logged_at,'user',w.author,'note',w.note,'stage',w.stage) order by w.id) from leaddesk.work_log w where w.lead_id=l.id),'[]'),
  'activities',coalesce((select jsonb_agg(a.content || jsonb_build_object('id',a.id,'type',a.kind,'date',a.logged_at,'user',a.author) order by a.logged_at desc,a.id) from leaddesk.activity a where a.lead_id=l.id and a.reverted_at is null),'[]'),
  'history',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('stage',h.stage,'enteredAt',h.entered_at,'leftAt',h.left_at,'movedBy',h.actor)) order by h.id) from leaddesk.stage_history h where h.lead_id=l.id),'[]'),
  'reminders',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',r.id,'lead',l.id,'dueAt',r.due_at,'ruleSource',r.rule_source,'status',case when r.status='pending' and (r.due_at at time zone 'Asia/Kolkata')::date+((select settings from leaddesk.config)->>'end')::time <= now() at time zone 'Asia/Kolkata' then 'missed' else r.status end,'channel','in-app','completedAt',r.completed_at)) order by r.due_at,r.id) from leaddesk.reminders r where r.lead_id=l.id),'[]')
 )) || jsonb_build_object('interval',l.details->'interval')
$$;

create function public.leaddesk_workspace() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m leaddesk.members := leaddesk.current_member(); c leaddesk.config;
begin
  select * into strict c from leaddesk.config;
  return jsonb_build_object(
    'actor',m.id,'settings',c.settings,'stages',c.stages,'configRevision',c.revision,
    'users',coalesce((select jsonb_agg(to_jsonb(u) order by u.name) from leaddesk.members u
      where m.role='Admin' or u.team=m.team or u.id=m.id),'[]'),
    'leads',coalesce((select jsonb_agg(leaddesk.lead_payload(l) order by l.id)
      from leaddesk.leads l where leaddesk.can_view(m,l.owner,c.settings)
      and (l.deleted_at is null or (m.role='Admin' and l.deleted_at > now()-interval '30 days'))),'[]'),
    'audit',case when m.role='Member' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',a.id,'lead',coalesce(a.lead_id,''),'user',a.actor,'date',a.logged_at,
        'action',a.action,'before',a.before_value #>> '{}','after',a.after_value #>> '{}')) order by a.logged_at desc)
      from (select a.* from leaddesk.audit a left join leaddesk.leads l on l.id=a.lead_id
        where m.role='Admin' or (a.lead_id is null and leaddesk.team_of(a.actor::text)=m.team)
          or (l.deleted_at is null and leaddesk.can_edit(m,l.owner))
        order by a.logged_at desc limit 4000) a),'[]') end,
    'views',coalesce((select jsonb_agg(v.data || jsonb_build_object('id',v.id,'owner',v.owner,'shared',v.shared))
      from leaddesk.views v where v.owner=m.id or v.shared and (m.role='Admin' or leaddesk.team_of(v.owner::text)=m.team)),'[]'),
    'imports',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'file',i.filename,'date',i.imported_at,'user',i.actor,'created',i.created,
      'updated',i.updated,'skipped',i.skipped,'undone',i.undone) order by i.imported_at desc) from (
        select i.id,i.filename,i.imported_at,i.actor,i.created,
          (select coalesce(jsonb_agg(jsonb_build_object('id',j->>'id')),'[]') from jsonb_array_elements(i.updated) j) as updated,
          i.skipped,i.undone
        from leaddesk.imports i where m.role='Admin' or i.actor=m.id or (m.role='Manager' and leaddesk.team_of(i.actor::text)=m.team)
        order by i.imported_at desc limit 100
      ) i),'[]')
  );
end $$;

create function leaddesk.check_owner(owner_id text, m leaddesk.members) returns void
language plpgsql stable set search_path = '' as $$
begin
 if owner_id='unassigned' and m.role in ('Manager','Admin') then return; end if;
 if not exists (select 1 from leaddesk.members u where u.id::text=owner_id and u.active and (m.role='Admin' or u.team=m.team))
 then raise exception using errcode='42501',message='Select an active owner or responsible person in your workspace.'; end if;
end $$;

create function leaddesk.lead_fields(payload jsonb) returns jsonb
language sql immutable set search_path = '' as $$
 select coalesce(jsonb_object_agg(key,value),'{}') from jsonb_each(payload)
 where key in ('name','company','designation','email','phone','source','owner','responsible','priority','stage','classification',
 'painPoint','expectedCycle','value','remarks','nextAction','interval','reason','tags','custom','snoozes','requirements')
$$;
create function leaddesk.check_lead(d jsonb, due timestamptz, stages jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare st jsonb; k text; val jsonb;
begin
  if length(btrim(coalesce(d->>'name',''))) not between 1 and 256 or length(btrim(coalesce(d->>'company',''))) not between 1 and 256
    or coalesce(d->>'priority','') not in ('P1','P2','P3') or coalesce(d->>'classification','') not in ('MQL','SQL','WIN','LOST')
    or coalesce((d->>'expectedCycle')::numeric,0) not between 1 and 36500 or coalesce((d->>'value')::numeric,0)<0
    or (d->>'interval' is not null and (d->>'interval')::numeric not between 1 and 36500)
    or coalesce(jsonb_typeof(d->'tags'),'array')<>'array' or coalesce(jsonb_typeof(d->'custom'),'object')<>'object'
    then raise exception using errcode='22023',message='Review the lead name, company, priority, outcome, and cycle.'; end if;
  if coalesce(d->>'email','')<>'' and d->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Enter a valid email address.'; end if;
  if coalesce(d->>'phone','')<>'' and d->>'phone' !~ '^\+[0-9]{10,15}$' then raise exception 'Enter a valid phone number.'; end if;
  if d->>'classification' in ('MQL','SQL') and (due is null or btrim(coalesce(d->>'nextAction',''))='') then
    raise exception 'Open leads need a next action and a follow-up date.';
  elsif d->>'classification' in ('WIN','LOST') and btrim(coalesce(d->>'reason',''))='' then
    raise exception 'Enter a reason for this outcome.';
  end if;
  select s into st from jsonb_array_elements(stages) s where s->>'id'=d->>'stage';
  if st is null then raise exception 'Select an existing sales stage.'; end if;
  for k in select jsonb_array_elements_text(st->'required') loop
    val := d->k;
    if val is null or val in ('null','false','0','[]','{}') or btrim(coalesce(d->>k,''))='' then
      raise exception 'Fill % before moving to %.',k,st->>'name';
    end if;
  end loop;
end $$;

create function leaddesk.audit_fields(lead_id text, user_id uuid, before_record jsonb, after_record jsonb) returns void
language sql set search_path = '' as $$
 insert into leaddesk.audit(lead_id,actor,action,before_value,after_value)
 select lead_id,user_id,k,before_record->k,after_record->k
 from jsonb_object_keys(before_record || after_record) k
 where before_record->k is distinct from after_record->k
$$;

create function leaddesk.set_reminder(lead_row leaddesk.leads, reason text, completion_time timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  update leaddesk.reminders set status=reason,completed_at=case when reason='done' then completion_time end
  where lead_id=lead_row.id and status in ('pending','missed');
  if lead_row.due_at is not null and lead_row.deleted_at is null then
    insert into leaddesk.reminders(lead_id,due_at,rule_source,status)
    values(lead_row.id,lead_row.due_at,case when lead_row.details->>'interval' is null then lead_row.details->>'priority' else 'manual' end,'pending');
  end if;
end $$;

insert into leaddesk.config(settings,stages) values (
 $settings${"company":"Apotsa","timezone":"Asia/Kolkata","currency":"INR","start":"10:00","end":"19:00","workingDays":[1,2,3,4,5,6],"expected":45,"silence":7,"postSale":7,"won":30,"reengage":90,"snoozeLimit":3,"memberOverride":true,"memberImport":false,"teamRead":true,"digest":"09:30","inApp":true,"autoAssign":"Unassigned","sources":["Website","Referral","LinkedIn","Cold call","Email campaign","Event / Expo","IndiaMART","Walk-in","Partner","Excel import","Other"],"lostReasons":["Budget","Competitor","Timing","No response","Other"],"winReasons":["Product fit","Pricing","Relationship","Other"],"tags":["Enterprise","Inbound","Expansion","Referral"],"customFields":[],"automations":[],"rules":{"P1":{"first":4,"unit":"hours","repeat":2,"escalate":1},"P2":{"first":2,"unit":"days","repeat":5,"escalate":3},"P3":{"first":5,"unit":"days","repeat":14,"escalate":7}}}$settings$::jsonb,
 $stages$[{"name":"Attitude","id":1,"color":"#5d54e8","required":[]},{"name":"Greetings","id":2,"color":"#5d54e8","required":[]},{"name":"Fact Finding","id":3,"color":"#5d54e8","required":[]},{"name":"Selection","id":4,"color":"#5d54e8","required":["painPoint"]},{"name":"Demonstration","id":5,"color":"#5d54e8","required":["painPoint"]},{"name":"Write-up / Proposal","id":6,"color":"#5d54e8","required":["painPoint","value"]},{"name":"Negotiation","id":7,"color":"#5d54e8","required":["painPoint"]},{"name":"Close","id":8,"color":"#5d54e8","required":["painPoint"]},{"name":"Delivery","id":9,"color":"#5d54e8","required":["painPoint"]},{"name":"Follow-up","id":10,"color":"#5d54e8","required":["painPoint"]}]$stages$::jsonb
);

revoke execute on all functions in schema leaddesk from public;
revoke execute on function public.leaddesk_workspace() from public;
grant execute on function public.leaddesk_workspace() to authenticated;
commit;
