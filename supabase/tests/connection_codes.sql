\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('11111111-1111-4111-a111-111111111111','administrator@example.com'),
 ('22222222-2222-4222-a222-222222222222','teammate@example.com'),
 ('33333333-3333-4333-a333-333333333333','unrelated@example.com');
insert into leaddesk.members(id,name,role,team) values ('11111111-1111-4111-a111-111111111111','Admin','Admin','Sales');
create function pg_temp.assert_ok(ok boolean, label text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'Failed: %',label;end if;end $$;
set local role service_role;
select public.leaddesk_issue_connection('22222222-2222-4222-a222-222222222222','Test Teammate','Member','Sales','11111111-1111-4111-a111-111111111111') as issued \gset
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','33333333-3333-4333-a333-333333333333',true);
select pg_temp.assert_ok(public.leaddesk_connect(:'issued')='none','a code cannot be used by a different account');
select set_config('request.jwt.claim.sub','22222222-2222-4222-a222-222222222222',true);
select pg_temp.assert_ok(public.leaddesk_connection_state()='pending','new account requires the code');
do $$begin
 begin perform public.leaddesk_workspace(); raise exception 'Pending account had access';
 exception when insufficient_privilege then null;end;
end $$;
select pg_temp.assert_ok(public.leaddesk_connect('wrong')='invalid','an incorrect code is rejected') from generate_series(1,4);
select pg_temp.assert_ok(public.leaddesk_connect('wrong')='locked','fifth incorrect code locks redemption');
select pg_temp.assert_ok(public.leaddesk_connect(:'issued')='locked','locked account cannot use even its original code');
select set_config('request.jwt.claim.sub','11111111-1111-4111-a111-111111111111',true);
select public.leaddesk_reset_connection('teammate@example.com') as fresh_code \gset
select set_config('request.jwt.claim.sub','22222222-2222-4222-a222-222222222222',true);
select pg_temp.assert_ok(public.leaddesk_connect(:'fresh_code')='connected','reset code connects the intended account');
select pg_temp.assert_ok(public.leaddesk_workspace()->>'actor'='22222222-2222-4222-a222-222222222222','connected member can open workspace');
select pg_temp.assert_ok(public.leaddesk_connection_state()='none','connected account no longer needs a code');
rollback;
\echo Connection code ownership, lockout, reset, and activation tests passed.
