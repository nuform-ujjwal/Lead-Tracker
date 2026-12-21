begin;

-- Lets scripts/create-admin.mjs (service role only) make the sign-in account named in the environment an active Admin.
create function public.leaddesk_ensure_admin(member_id uuid, display_name text, member_team text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if btrim(coalesce(display_name,''))='' or btrim(coalesce(member_team,''))='' then
    raise exception using errcode='22023',message='Enter a name and team for the admin.';
  end if;
  insert into leaddesk.members(id,name,role,team) values(member_id,btrim(display_name),'Admin',btrim(member_team))
  on conflict (id) do update set name=excluded.name, role='Admin', team=excluded.team, active=true, deleted_at=null;
  delete from leaddesk.connections where account_id=member_id and connected_at is null;
  insert into leaddesk.audit(actor,action,after_value) values(member_id,'Create user',jsonb_build_object('name',btrim(display_name),'role','Admin','team',btrim(member_team),'source','environment'));
end $$;

revoke execute on function public.leaddesk_ensure_admin(uuid,text,text) from public, anon, authenticated;
grant execute on function public.leaddesk_ensure_admin(uuid,text,text) to service_role;

commit;
