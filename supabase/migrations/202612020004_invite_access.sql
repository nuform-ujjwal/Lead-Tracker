begin;
create function public.leaddesk_can_invite() returns boolean
language sql stable security definer set search_path = '' as $$
 select (leaddesk.current_member()).role='Admin'
$$;
revoke execute on function public.leaddesk_can_invite() from public;
grant execute on function public.leaddesk_can_invite() to authenticated;
commit;
