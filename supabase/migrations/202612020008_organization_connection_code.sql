begin;

create table leaddesk.organization_connection (
 singleton boolean primary key default true check (singleton),
 code text not null check (code ~ '^[0-9]{4}$')
);
alter table leaddesk.organization_connection enable row level security;
insert into leaddesk.organization_connection(code) values(leaddesk.new_connection_code());

create function leaddesk.shared_connection_code() returns text
language sql stable set search_path = '' as $$
 select code from leaddesk.organization_connection where singleton
$$;
revoke execute on function leaddesk.shared_connection_code() from public;

create function public.leaddesk_organization_code(rotate boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare admin leaddesk.members := leaddesk.current_member(); current_code text; replacement text;
begin
 if admin.role<>'Admin' then raise exception using errcode='42501',message='Only admins can manage the organization code.'; end if;
 if not rotate then return leaddesk.shared_connection_code(); end if;
 -- Claims and redemption lock individual connections first and take a shared lock on this row.
 -- Do not update connection records here, which would invert that lock order.
 select code into strict current_code from leaddesk.organization_connection where singleton for update;
 if exists(select 1 from leaddesk.connections where connected_at is null and signup_claim_until>now()) then
  raise exception 'A teammate is setting up an account. Try rotating the code in a moment.';
 end if;
 replacement := leaddesk.new_connection_code();
 while replacement=current_code loop replacement := leaddesk.new_connection_code(); end loop;
 update leaddesk.organization_connection set code=replacement where singleton;
 insert into leaddesk.audit(actor,action) values(admin.id,'Rotate organization connection code');
 return replacement;
end $$;
revoke execute on function public.leaddesk_organization_code(boolean) from public;
grant execute on function public.leaddesk_organization_code(boolean) to authenticated;


create or replace function public.leaddesk_issue_connection(account uuid, display_name text, requested_role text, requested_team text, issuer uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare code text := leaddesk.shared_connection_code(); token_salt uuid := gen_random_uuid();
begin
 if not exists (select 1 from leaddesk.members where id=issuer and active and role='Admin') then
  raise exception using errcode='42501',message='Only admins can create a connection.';
 end if;
 if exists(select 1 from leaddesk.members where id=account) then raise exception 'This account is already connected.'; end if;
 insert into leaddesk.connections(account_id,created_by,name,role,team,salt,code_hash,expires_at)
 values(account,issuer,btrim(display_name),requested_role,btrim(requested_team),token_salt,leaddesk.connection_hash(token_salt,code),now()+interval '48 hours');
 insert into leaddesk.audit(actor,action,after_value) values(issuer,'Create pending account',
  jsonb_build_object('name',display_name,'role',requested_role,'team',requested_team));
 return code;
end $$;

create or replace function public.leaddesk_connect(code text) returns text
language plpgsql security definer set search_path = '' as $$
declare entry leaddesk.connections; caller uuid := auth.uid(); current_code text;
begin
 if caller is null then raise exception using errcode='42501',message='Sign in to connect your account.'; end if;
 select * into entry from leaddesk.connections where account_id=caller for update;
 if not found then return 'none'; end if;
 if entry.connected_at is not null then
  if exists(select 1 from leaddesk.members where id=caller and active) then return 'connected'; end if;
  return 'none';
 end if;
 if entry.expires_at<=now() then return 'expired'; end if;
 if entry.attempts>=5 then return 'locked'; end if;
 select o.code into strict current_code from leaddesk.organization_connection o where singleton for share;
 if code is null or code<>current_code then
  update leaddesk.connections set attempts=attempts+1 where account_id=caller;
  if entry.attempts=4 then return 'locked'; end if;
  return 'invalid';
 end if;
 insert into leaddesk.members(id,name,role,team) values(caller,entry.name,entry.role,entry.team);
 update leaddesk.connections set connected_at=clock_timestamp() where account_id=caller;
 insert into leaddesk.audit(actor,action,after_value) values(caller,'Connect account',jsonb_build_object('team',entry.team,'role',entry.role));
 return 'connected';
end $$;

create or replace function public.leaddesk_claim_signup(account_email text, code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare entry leaddesk.connections; claim_id uuid := gen_random_uuid(); current_code text;
begin
 select c.* into entry from leaddesk.connections c join auth.users u on u.id=c.account_id
 where lower(u.email)=lower(btrim(account_email)) and c.self_signup and c.connected_at is null
 for update of c;
 if not found or entry.attempts>=5 or entry.expires_at<=now() or entry.signup_claim_until>now() then return null; end if;
 select o.code into strict current_code from leaddesk.organization_connection o where singleton for share;
 if code is null or code<>current_code then
  update leaddesk.connections c set attempts=c.attempts+1 where c.account_id=entry.account_id;
  return null;
 end if;
 update leaddesk.connections c set signup_claim=claim_id,signup_claim_until=now()+interval '2 minutes'
 where c.account_id=entry.account_id;
 return jsonb_build_object('account',entry.account_id,'claim',claim_id);
end $$;

create or replace function public.leaddesk_reset_connection(account_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare admin leaddesk.members := leaddesk.current_member();
begin
 if admin.role<>'Admin' then raise exception using errcode='42501',message='Only admins can renew signup access.'; end if;
 update leaddesk.connections c set attempts=0,
 expires_at=now()+interval '48 hours',signup_claim=null,signup_claim_until=null
 from auth.users u where lower(u.email)=lower(btrim(account_email)) and u.id=c.account_id and c.connected_at is null
 and (c.signup_claim_until is null or c.signup_claim_until<=now());
 if not found then raise exception 'No pending account matches that email, or account setup is in progress.'; end if;
 insert into leaddesk.audit(actor,action) values(admin.id,'Renew signup access');
 return leaddesk.shared_connection_code();
end $$;

commit;
