\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('a1111111-1111-4111-a111-111111111111','administrator@example.com'),
 ('a2222222-2222-4222-a222-222222222222','newmember@example.com'),
 ('a3333333-3333-4333-a333-333333333333','initialpass@example.com');
insert into leaddesk.members(id,name,role,team) values ('a1111111-1111-4111-a111-111111111111','Admin','Admin','Sales');
create function pg_temp.check_ok(ok boolean, label text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'Failed: %',label; end if; end $$;
set local role service_role;
select public.leaddesk_issue_signup_connection('a2222222-2222-4222-a222-222222222222','New member','Member','Sales','a1111111-1111-4111-a111-111111111111') as code \gset
select public.leaddesk_issue_connection('a3333333-3333-4333-a333-333333333333','Assigned password','Member','Sales','a1111111-1111-4111-a111-111111111111') as initial_code \gset
select pg_temp.check_ok(public.leaddesk_claim_signup('initialpass@example.com',:'initial_code') is null,'existing password flow cannot be used to change a password');
select pg_temp.check_ok(public.leaddesk_claim_signup('someoneelse@example.com',:'code') is null,'code only works for nominated email');
select pg_temp.check_ok(public.leaddesk_claim_signup('newmember@example.com','wrong') is null,'wrong code fails');
select public.leaddesk_claim_signup('newmember@example.com',:'code')->>'claim' as claim \gset
select pg_temp.check_ok(public.leaddesk_claim_signup('newmember@example.com',:'code') is null,'a second attempt cannot set a password concurrently');
select pg_temp.check_ok(public.leaddesk_finish_signup('a2222222-2222-4222-a222-222222222222',:'claim',false),'password error releases the claim');
select public.leaddesk_claim_signup('newmember@example.com',:'code')->>'claim' as claim \gset
select pg_temp.check_ok(public.leaddesk_finish_signup('a2222222-2222-4222-a222-222222222222',:'claim',true),'successful password setup connects member');
select pg_temp.check_ok(public.leaddesk_claim_signup('newmember@example.com',:'code') is null,'completed code cannot be used again');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','a2222222-2222-4222-a222-222222222222',true);
select pg_temp.check_ok(public.leaddesk_workspace()->>'actor'='a2222222-2222-4222-a222-222222222222','new member can open workspace');
do $$begin
 begin perform public.leaddesk_claim_signup('newmember@example.com','0000'); raise exception 'Account could call privileged RPC';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
\echo Self-service account creation and connection permissions passed.
