begin;

alter table leaddesk.members
  add column deleted_at timestamptz,
  add constraint deleted_members_are_inactive check (deleted_at is null or not active);

create or replace function leaddesk.check_owner(owner_id text, m leaddesk.members) returns void
language plpgsql set search_path = '' as $$
begin
  if owner_id='unassigned' and m.role in ('Manager','Admin') then return; end if;
  perform 1 from leaddesk.members u
    where u.id::text=owner_id and u.active and (m.role='Admin' or u.team=m.team)
    for share;
  if not found then
    raise exception using errcode='42501',message='Select an active owner or responsible person in your workspace.';
  end if;
end $$;

create function public.leaddesk_delete_member(member_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  requester leaddesk.members;
  target leaddesk.members;
begin
  perform pg_advisory_xact_lock(hashtextextended('leaddesk_delete_member',0));
  requester := leaddesk.current_member();
  if requester.role <> 'Admin' or member_id = requester.id then
    raise exception using errcode='42501', message='Only another admin can delete this member.';
  end if;

  select * into target from leaddesk.members where id=member_id for update;
  if not found then raise exception 'This member could not be found.'; end if;
  if target.deleted_at is not null then return; end if;

  if exists (
    select 1 from leaddesk.leads l
    where (l.owner=member_id::text or l.responsible=member_id::text)
      and l.details->>'classification' in ('MQL','SQL') and l.deleted_at is null
  ) then
    raise exception 'Reassign this member’s open leads before deleting them.';
  end if;

  update leaddesk.members set active=false, deleted_at=clock_timestamp() where id=member_id;
  insert into leaddesk.audit(actor,action,before_value)
    values(requester.id,'Delete team member',to_jsonb(target));
end $$;

revoke execute on function public.leaddesk_delete_member(uuid) from public, anon;
grant execute on function public.leaddesk_delete_member(uuid) to authenticated;

-- Admins already set the password for these still-valid invitations.
-- Leave expired or locked invitations and self-signup invitations untouched.
with connected as (
  update leaddesk.connections c set connected_at=clock_timestamp()
  where not c.self_signup and c.connected_at is null and c.expires_at>now() and c.attempts<5
    and not exists(select 1 from leaddesk.members m where m.id=c.account_id)
  returning c.account_id,c.name,c.role,c.team,c.created_by
), provisioned as (
  insert into leaddesk.members(id,name,role,team)
    select account_id,name,role,team from connected
    returning id
)
insert into leaddesk.audit(actor,action,after_value)
  select c.created_by,'Activate admin-created account',jsonb_build_object('member',p.id)
  from connected c join provisioned p on p.id=c.account_id;

commit;
