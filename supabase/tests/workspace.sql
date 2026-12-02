\set ON_ERROR_STOP on
begin;
set local timezone='UTC';

insert into auth.users(id,email) values
 ('11111111-1111-4111-a111-111111111111','admin@example.com'),
 ('22222222-2222-4222-a222-222222222222','manager@example.com'),
 ('33333333-3333-4333-a333-333333333333','member@example.com'),
 ('44444444-4444-4444-a444-444444444444','other@example.com'),
 ('55555555-5555-4555-a555-555555555555','uninvited@example.com')
 on conflict(id) do nothing;
insert into leaddesk.members(id,name,role,team) values
 ('11111111-1111-4111-a111-111111111111','Admin','Admin','Sales'),
 ('22222222-2222-4222-a222-222222222222','Manager','Manager','Sales'),
 ('33333333-3333-4333-a333-333333333333','Member','Member','Sales'),
 ('44444444-4444-4444-a444-444444444444','Other team','Member','Operations');

create function pg_temp.check_it(result boolean, label text) returns void language plpgsql as $$
begin if result is not true then raise exception 'Failed: %',label; end if; end $$;
create function pg_temp.change_lead(body jsonb) returns jsonb language sql as $$
 select public.leaddesk_apply(jsonb_build_object('requestId',gen_random_uuid(),'leads',jsonb_build_array(body)))
$$;
create function pg_temp.set_actor(id text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub',id,true); end
$$;

set local role anon;
do $$begin
 begin perform public.leaddesk_workspace(); raise exception 'Anonymous access was expected to fail';
 exception when insufficient_privilege then null; end;
end $$;
reset role;

set local role authenticated;
select pg_temp.set_actor('55555555-5555-4555-a555-555555555555');
do $$begin
 begin perform public.leaddesk_workspace(); raise exception 'Uninvited account was expected to fail';
 exception when insufficient_privilege then null; end;
end $$;

select pg_temp.set_actor('33333333-3333-4333-a333-333333333333');
select pg_temp.check_it(not public.leaddesk_can_invite(),'member cannot invite');
select public.leaddesk_apply(jsonb_build_object('requestId','a1111111-1111-4111-a111-111111111111','leads',jsonb_build_array(
 jsonb_build_object('op','create','id','temporary-1','due',(now()+interval '2 days')::text,'dateAdded','2001-01-01','fields',
 '{"name":"Fictional contact","company":"Sample Indian Company","owner":"11111111-1111-4111-a111-111111111111","responsible":"11111111-1111-4111-a111-111111111111","priority":"P2","stage":1,"classification":"MQL","painPoint":"Need inventory routing","expectedCycle":45,"value":50000,"nextAction":"Set discovery call","interval":null,"tags":[],"custom":{}}'::jsonb)
 ))) #>> '{ids,temporary-1}' as lead_id \gset
select set_config('leaddesk.test_lead',:'lead_id',true);
select pg_temp.check_it((public.leaddesk_workspace() #>> '{leads,0,owner}')='33333333-3333-4333-a333-333333333333','server sets member owner');
select pg_temp.check_it((public.leaddesk_workspace() #>> '{leads,0,dateAdded}')::date=current_date,'server locks created date');
select pg_temp.check_it(public.leaddesk_apply('{"requestId":"a1111111-1111-4111-a111-111111111111","leads":[]}'::jsonb) #>> '{ids,temporary-1}'=:'lead_id','retry returns first receipt');

do $$begin
 begin perform pg_temp.change_lead(jsonb_build_object('op','update','id',current_setting('leaddesk.test_lead'),'version',1,
    'fields',jsonb_build_object('owner','22222222-2222-4222-a222-222222222222')));
 raise exception 'Member reassignment was expected to fail';
 exception when insufficient_privilege then null;end;
 begin perform pg_temp.change_lead(jsonb_build_object('op','delete','id',current_setting('leaddesk.test_lead'),'version',1));
 raise exception 'Member deletion was expected to fail';
 exception when insufficient_privilege then null;end;
 begin delete from leaddesk.work_log; raise exception 'Direct table writes were expected to fail';
 exception when insufficient_privilege then null;end;
end $$;

select pg_temp.change_lead(jsonb_build_object('op','update','id',:'lead_id','version',1,'work','[{"note":"First append-only note","user":"other","date":"2001-01-01"}]'::jsonb));
select pg_temp.check_it(public.leaddesk_workspace() #>> '{leads,0,workLog,0,user}'='33333333-3333-4333-a333-333333333333','work-log author is the authenticated writer');

select pg_temp.set_actor('44444444-4444-4444-a444-444444444444');
select pg_temp.check_it(jsonb_array_length(public.leaddesk_workspace()->'leads')=0,'unrelated teams cannot see this lead');
do $$begin
 begin perform pg_temp.change_lead(jsonb_build_object('op','update','id',current_setting('leaddesk.test_lead'),'version',2,
    'fields','{"name":"Unauthorized"}'::jsonb));raise exception 'Cross-team edit was expected to fail';
 exception when insufficient_privilege then null;end;
end $$;

select pg_temp.set_actor('22222222-2222-4222-a222-222222222222');
select pg_temp.change_lead(jsonb_build_object('op','update','id',:'lead_id','version',2,'fields','{"stage":4}'::jsonb,
 'due',(now()+interval '3 days')::text,'work','[{"note":"Second append-only note"}]'::jsonb));
select pg_temp.check_it(jsonb_array_length(public.leaddesk_workspace() #> '{leads,0,history}')=2,'stage update adds stage history');
select pg_temp.check_it(public.leaddesk_workspace() #>> '{leads,0,workLog,0,note}'='First append-only note','earlier note preserved');
select pg_temp.check_it(jsonb_array_length(public.leaddesk_workspace() #> '{leads,0,workLog}')=2,'new work note appended');
do $$begin
 begin perform pg_temp.change_lead(jsonb_build_object('op','update','id',current_setting('leaddesk.test_lead'),'version',2,
    'fields','{"name":"Stale session"}'::jsonb));raise exception 'Stale update was expected to fail';
 exception when serialization_failure then null;end;
 begin perform pg_temp.change_lead(jsonb_build_object('op','update','id',current_setting('leaddesk.test_lead'),'version',3,
    'fields','{"classification":"WIN"}'::jsonb));raise exception 'Outcome without a reason was expected to fail';
 exception when raise_exception then
   if sqlerrm not like 'Enter a reason%' then raise;end if;
 end;
end $$;

select pg_temp.change_lead(jsonb_build_object('op','update','id',:'lead_id','version',3,'due',(now()+interval '5 days')::text,
 'activities',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'type','Reminder done','summary','Confirmed discovery outcome'))));
select pg_temp.check_it(exists(select 1 from jsonb_array_elements(public.leaddesk_workspace() #> '{leads,0,reminders}') r where r->>'status'='done'),'completed reminder retained');
select pg_temp.check_it(exists(select 1 from jsonb_array_elements(public.leaddesk_workspace() #> '{leads,0,reminders}') r where r->>'status'='pending'),'next reminder scheduled');

select public.leaddesk_apply(jsonb_build_object('requestId',gen_random_uuid(),'import','{"id":"abcdef01-abcd-4abc-aabc-abcdef012345","file":"fictional.xlsx","skipped":0}'::jsonb,
 'leads',jsonb_build_array(jsonb_build_object('op','update','id',:'lead_id','version',4,'fields','{"name":"Excel updated lead"}'::jsonb))));
select pg_temp.check_it(public.leaddesk_workspace() #>> '{leads,0,name}'='Excel updated lead','Excel update saved');
select public.leaddesk_apply('{"requestId":"abcdef02-abcd-4abc-aabc-abcdef012345","undoImport":"abcdef01-abcd-4abc-aabc-abcdef012345"}'::jsonb);
select pg_temp.check_it(public.leaddesk_workspace() #>> '{leads,0,name}'='Fictional contact','import undo restores field values');
select pg_temp.check_it(public.leaddesk_workspace() #>> '{imports,0,undone}'='true','import undo recorded');

select pg_temp.set_actor('11111111-1111-4111-a111-111111111111');
select pg_temp.check_it(public.leaddesk_can_invite(),'admin can invite');
select pg_temp.change_lead(jsonb_build_object('op','delete','id',:'lead_id','version',6));
select pg_temp.check_it(public.leaddesk_workspace() #>> '{leads,0,deletedAt}' is not null,'admin sees Trash');
select pg_temp.change_lead(jsonb_build_object('op','restore','id',:'lead_id','version',7));
select pg_temp.check_it(public.leaddesk_workspace() #>> '{leads,0,deletedAt}' is null,'admin can restore');
select pg_temp.check_it(exists(select 1 from jsonb_array_elements(public.leaddesk_workspace()->'audit') a where a->>'action'='stage'),'stage audit exists');

reset role;
rollback;
\echo Workspace permission, concurrency, work-log, stage, reminder, import undo and Trash tests passed.
