begin;

alter table leaddesk.connections
 add column self_signup boolean not null default false,
 add column signup_claim uuid,
 add column signup_claim_until timestamptz;

create function public.leaddesk_issue_signup_connection(account uuid, display_name text, requested_role text, requested_team text, issuer uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare code text;
begin
 code := public.leaddesk_issue_connection(account,display_name,requested_role,requested_team,issuer);
 update leaddesk.connections c set self_signup=true where c.account_id=account;
 return code;
end $$;

create function public.leaddesk_claim_signup(account_email text, code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare entry leaddesk.connections; claim_id uuid := gen_random_uuid();
begin
 select c.* into entry from leaddesk.connections c join auth.users u on u.id=c.account_id
 where lower(u.email)=lower(btrim(account_email)) and c.self_signup and c.connected_at is null
 for update of c;
 if not found or entry.attempts>=5 or entry.expires_at<=now() or entry.signup_claim_until>now() then return null; end if;
 if code is null or code !~ '^[0-9]{4}$' or entry.code_hash<>leaddesk.connection_hash(entry.salt,code) then
  update leaddesk.connections c set attempts=c.attempts+1 where c.account_id=entry.account_id;
  return null;
 end if;
 update leaddesk.connections c set signup_claim=claim_id,signup_claim_until=now()+interval '2 minutes'
 where c.account_id=entry.account_id;
 return jsonb_build_object('account',entry.account_id,'claim',claim_id);
end $$;

create function public.leaddesk_finish_signup(account uuid, claim uuid, approved boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare entry leaddesk.connections;
begin
 select * into entry from leaddesk.connections c where c.account_id=account
   and c.signup_claim=claim and c.self_signup and c.connected_at is null for update;
 if not found or entry.signup_claim_until<=now() then return false; end if;
 if approved then
  insert into leaddesk.members(id,name,role,team) values(account,entry.name,entry.role,entry.team);
  insert into leaddesk.audit(actor,action,after_value)
  values(account,'Create and connect account',jsonb_build_object('team',entry.team,'role',entry.role));
 end if;
 update leaddesk.connections c set signup_claim=null,signup_claim_until=null,
 connected_at=case when approved then clock_timestamp() else null end where c.account_id=account;
 return true;
end $$;

create or replace function public.leaddesk_reset_connection(account_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare admin leaddesk.members := leaddesk.current_member(); code text := leaddesk.new_connection_code(); token_salt uuid := gen_random_uuid();
begin
 if admin.role<>'Admin' then raise exception using errcode='42501',message='Only admins can reset a connection code.'; end if;
 update leaddesk.connections c set salt=token_salt,code_hash=leaddesk.connection_hash(token_salt,code),attempts=0,
 expires_at=now()+interval '48 hours',signup_claim=null,signup_claim_until=null
 from auth.users u where lower(u.email)=lower(btrim(account_email)) and u.id=c.account_id and c.connected_at is null
 and (c.signup_claim_until is null or c.signup_claim_until<=now());
 if not found then raise exception 'No pending account matches that email, or account setup is in progress.'; end if;
 insert into leaddesk.audit(actor,action) values(admin.id,'Reset connection code');
 return code;
end $$;

revoke execute on function public.leaddesk_issue_signup_connection(uuid,text,text,text,uuid) from public;
revoke execute on function public.leaddesk_claim_signup(text,text) from public;
revoke execute on function public.leaddesk_finish_signup(uuid,uuid,boolean) from public;
grant execute on function public.leaddesk_issue_signup_connection(uuid,text,text,text,uuid),
 public.leaddesk_claim_signup(text,text),public.leaddesk_finish_signup(uuid,uuid,boolean) to service_role;
commit;
