\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('b1111111-1111-4111-a111-111111111111','organization-admin@example.com'),
 ('b2222222-2222-4222-a222-222222222222','org-sales@example.com'),
 ('b3333333-3333-4333-a333-333333333333','org-operations@example.com'),
 ('b4444444-4444-4444-a444-444444444444','unapproved@example.com');
insert into leaddesk.members(id,name,role,team)
values('b1111111-1111-4111-a111-111111111111','Org Admin','Admin','Sales');
create function pg_temp.assert_code(ok boolean,label text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'Failed: %',label; end if; end
$$;
set local role service_role;
select public.leaddesk_issue_signup_connection('b2222222-2222-4222-a222-222222222222','Sales Rep','Member','Sales','b1111111-1111-4111-a111-111111111111') as sales_code \gset
select public.leaddesk_issue_signup_connection('b3333333-3333-4333-a333-333333333333','Operations Rep','Member','Operations','b1111111-1111-4111-a111-111111111111') as operations_code \gset
select pg_temp.assert_code(:'sales_code'=:'operations_code','teams use one organization code');
select pg_temp.assert_code(public.leaddesk_claim_signup('unapproved@example.com',:'sales_code') is null,'code cannot sign up an unapproved email');
select public.leaddesk_claim_signup('org-sales@example.com',:'sales_code')->>'claim' as claim \gset
select pg_temp.assert_code(public.leaddesk_finish_signup('b2222222-2222-4222-a222-222222222222',:'claim',true),'first user joins');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','b2222222-2222-4222-a222-222222222222',true);
do $$begin
 begin perform public.leaddesk_organization_code(); raise exception 'A Member could read the code';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b1111111-1111-4111-a111-111111111111',true);
select pg_temp.assert_code(public.leaddesk_reset_connection('org-operations@example.com')=:'sales_code','renewal keeps the organization code');
select public.leaddesk_organization_code(true) as replacement \gset
select pg_temp.assert_code(:'replacement'<>:'sales_code','rotation replaces the shared code');
reset role;
set local role service_role;
select pg_temp.assert_code(public.leaddesk_claim_signup('org-operations@example.com',:'sales_code') is null,'former code is rejected');
select public.leaddesk_claim_signup('org-operations@example.com',:'replacement')->>'claim' as claim \gset
select pg_temp.assert_code(public.leaddesk_finish_signup('b3333333-3333-4333-a333-333333333333',:'claim',true),'pending users can join with the new code');
reset role;
select pg_temp.assert_code(
 (select count(*) from leaddesk.members where id in ('b2222222-2222-4222-a222-222222222222','b3333333-3333-4333-a333-333333333333'))=2,
 'both approved people joined');
rollback;
\echo Shared organization code, email restrictions, renewal, and rotation passed.
