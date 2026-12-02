begin;
insert into storage.buckets(id,name,public,file_size_limit) values('leaddesk-attachments','leaddesk-attachments',false,10485760);

create function public.leaddesk_attachment_access(object_name text, write_access boolean) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare m leaddesk.members; l leaddesk.leads; cfg jsonb;
begin
 select * into m from leaddesk.members where id=auth.uid() and active;
 if not found then return false; end if;
 select * into l from leaddesk.leads where id=split_part(object_name,'/',1) and deleted_at is null;
 if not found then return false; end if;
 if write_access then return leaddesk.can_edit(m,l.owner); end if;
 select settings into strict cfg from leaddesk.config;
 return leaddesk.can_view(m,l.owner,cfg);
end $$;
revoke execute on function public.leaddesk_attachment_access(text,boolean) from public;
grant execute on function public.leaddesk_attachment_access(text,boolean) to authenticated;

create policy "Read permitted lead attachments" on storage.objects for select to authenticated
 using (bucket_id='leaddesk-attachments' and public.leaddesk_attachment_access(name,false));
create policy "Write permitted lead attachments" on storage.objects for insert to authenticated
 with check (bucket_id='leaddesk-attachments' and name ~ '^LD-[0-9]+/[a-f0-9-]{36}/[a-zA-Z0-9._-]{1,180}$' and public.leaddesk_attachment_access(name,true));
commit;
