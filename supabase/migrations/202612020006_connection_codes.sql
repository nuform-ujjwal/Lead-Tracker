begin;

create table leaddesk.connections (
 account_id uuid primary key references auth.users(id) on delete cascade,
 created_by uuid not null references leaddesk.members(id),
 name text not null check (btrim(name)<>''),
 role text not null check (role in ('Admin','Manager','Member')),
 team text not null check (btrim(team)<>''),
 salt uuid not null,
 code_hash bytea not null,
 expires_at timestamptz not null,
 attempts smallint not null default 0 check (attempts between 0 and 5),
 connected_at timestamptz
);
alter table leaddesk.connections enable row level security;

create function leaddesk.new_connection_code() returns text
language sql volatile set search_path = '' as $$
 select lpad(((('x'||substr(gen_random_uuid()::text,1,8))::bit(32)::bigint % 10000)::text),4,'0')
$$;
create function leaddesk.connection_hash(salt uuid, code text) returns bytea
language sql immutable set search_path = '' as $$
 select sha256(convert_to(salt::text||':'||code,'UTF8'))
$$;
revoke execute on function leaddesk.new_connection_code() from public;
revoke execute on function leaddesk.connection_hash(uuid,text) from public;

create function public.leaddesk_issue_connection(account uuid, display_name text, requested_role text, requested_team text, issuer uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare code text := leaddesk.new_connection_code(); token_salt uuid := gen_random_uuid();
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

create function public.leaddesk_connection_state() returns text
language sql stable security definer set search_path = '' as $$
 select coalesce((
  select case when expires_at<=now() then 'expired' when attempts>=5 then 'locked' else 'pending' end
  from leaddesk.connections where account_id=auth.uid() and connected_at is null
 ),'none')
$$;

create function public.leaddesk_connect(code text) returns text
language plpgsql security definer set search_path = '' as $$
declare entry leaddesk.connections; caller uuid := auth.uid();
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
 if code is null or code !~ '^[0-9]{4}$' or entry.code_hash<>leaddesk.connection_hash(entry.salt,code) then
  update leaddesk.connections set attempts=attempts+1 where account_id=caller;
  if entry.attempts=4 then return 'locked'; end if;
  return 'invalid';
 end if;
 insert into leaddesk.members(id,name,role,team) values(caller,entry.name,entry.role,entry.team);
 update leaddesk.connections set connected_at=clock_timestamp() where account_id=caller;
 insert into leaddesk.audit(actor,action,after_value) values(caller,'Connect account',jsonb_build_object('team',entry.team,'role',entry.role));
 return 'connected';
end $$;

create function public.leaddesk_reset_connection(account_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare admin leaddesk.members := leaddesk.current_member(); code text := leaddesk.new_connection_code(); token_salt uuid := gen_random_uuid();
begin
 if admin.role<>'Admin' then raise exception using errcode='42501',message='Only admins can reset a connection code.'; end if;
 update leaddesk.connections c set salt=token_salt,code_hash=leaddesk.connection_hash(token_salt,code),attempts=0,expires_at=now()+interval '48 hours'
 from auth.users u where lower(u.email)=lower(btrim(account_email)) and u.id=c.account_id and c.connected_at is null;
 if not found then raise exception 'No pending account matches that email address.'; end if;
 insert into leaddesk.audit(actor,action) values(admin.id,'Reset connection code');
 return code;
end $$;

revoke execute on function public.leaddesk_issue_connection(uuid,text,text,text,uuid) from public;
revoke execute on function public.leaddesk_connection_state() from public;
revoke execute on function public.leaddesk_connect(text) from public;
revoke execute on function public.leaddesk_reset_connection(text) from public;
grant execute on function public.leaddesk_issue_connection(uuid,text,text,text,uuid) to service_role;
grant execute on function public.leaddesk_connection_state(),public.leaddesk_connect(text),public.leaddesk_reset_connection(text) to authenticated;
commit;
