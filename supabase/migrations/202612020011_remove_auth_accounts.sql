begin;

-- Keep the original member key for lead ownership and audit references.
alter table leaddesk.members drop constraint members_id_fkey;

create function leaddesk.auth_deletion_block(member_id uuid) returns text
language plpgsql stable set search_path = '' as $$
begin
  if to_regclass('storage.objects') is not null then
    if exists(select 1 from storage.objects o where coalesce(to_jsonb(o)->>'owner_id',to_jsonb(o)->>'owner')=member_id::text) then
      return 'This account owns uploaded files. Transfer their ownership before deleting its login.';
    end if;
  end if;
  if to_regclass('public.admins') is not null then
    if exists(select 1 from public.admins a where a.user_id=member_id) then
      return 'This login belongs to another app too. Use Deactivate to remove its Lead Tracker access.';
    end if;
  end if;
  if to_regclass('public.bookings') is not null then
    if exists(select 1 from public.bookings b where b.reviewed_by=member_id) then
      return 'This login is linked to booking history. Use Deactivate to remove its Lead Tracker access.';
    end if;
  end if;
  return null;
end $$;

alter function public.leaddesk_delete_member(uuid) set schema leaddesk;
revoke execute on function leaddesk.leaddesk_delete_member(uuid) from public, anon, authenticated;

create function public.leaddesk_delete_member(member_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare blocked text;
begin
  perform leaddesk.leaddesk_delete_member(member_id);
  blocked := leaddesk.auth_deletion_block(member_id);
  if blocked is not null then raise exception using message=blocked; end if;
  delete from auth.users u where u.id=member_id;
end $$;

revoke execute on function public.leaddesk_delete_member(uuid) from public, anon;
grant execute on function public.leaddesk_delete_member(uuid) to authenticated;

create function public.leaddesk_pending_invitation(account_email text, cancel boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  requester leaddesk.members := leaddesk.current_member();
  invitation leaddesk.connections;
  blocked text;
begin
  if requester.role<>'Admin' then
    raise exception using errcode='42501',message='Only admins can manage pending invitations.';
  end if;

  if not cancel then
    return exists(
      select 1 from leaddesk.connections c join auth.users u on u.id=c.account_id
      where c.connected_at is null and lower(u.email)=lower(btrim(account_email))
        and not exists(select 1 from leaddesk.members m where m.id=c.account_id)
    );
  end if;

  select c.* into invitation from leaddesk.connections c join auth.users u on u.id=c.account_id
  where c.connected_at is null and lower(u.email)=lower(btrim(account_email))
    and not exists(select 1 from leaddesk.members m where m.id=c.account_id)
  for update of c;
  if not found then return false; end if;

  if invitation.signup_claim_until>now() then
    raise exception 'This teammate is completing signup. Try again in a moment.';
  end if;
  blocked := leaddesk.auth_deletion_block(invitation.account_id);
  if blocked is not null then raise exception using message=blocked; end if;

  delete from auth.users u where u.id=invitation.account_id;
  if not found then return false; end if;
  insert into leaddesk.audit(actor,action,before_value)
    values(requester.id,'Cancel team invitation',jsonb_build_object('name',invitation.name,'role',invitation.role,'team',invitation.team));
  return true;
end $$;

revoke execute on function public.leaddesk_pending_invitation(text,boolean) from public, anon;
grant execute on function public.leaddesk_pending_invitation(text,boolean) to authenticated;

create function public.leaddesk_archived_login(account_email text, remove boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  requester leaddesk.members := leaddesk.current_member();
  archived_id uuid;
begin
  if requester.role<>'Admin' then
    raise exception using errcode='42501',message='Only admins can manage old logins.';
  end if;
  select m.id into archived_id from leaddesk.members m join auth.users u on u.id=m.id
  where m.deleted_at is not null and lower(u.email)=lower(btrim(account_email));
  if not found then return false; end if;
  if remove then perform public.leaddesk_delete_member(archived_id); end if;
  return true;
end $$;

revoke execute on function public.leaddesk_archived_login(text,boolean) from public, anon;
grant execute on function public.leaddesk_archived_login(text,boolean) to authenticated;

commit;
