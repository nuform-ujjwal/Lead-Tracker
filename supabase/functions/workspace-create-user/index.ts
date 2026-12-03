import {createClient} from 'npm:@supabase/supabase-js@2';

const endpoint=Deno.env.get('SUPABASE_URL')!;
const publicKey=JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS')||'{}').default ?? Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const appUrls=[Deno.env.get('LEADDESK_APP_URL'),...(Deno.env.get('LEADDESK_ADDITIONAL_ORIGINS')||'').split(',')];
const allowedOrigins=new Set(appUrls.flatMap(value=>{
 try{return value?.trim()?[new URL(value.trim()).origin]:[];}catch{return [];}
}));
const admin=createClient(endpoint,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(async request=>{
 const origin=request.headers.get('Origin');
 const headers={'content-type':'application/json','access-control-allow-origin':origin&&allowedOrigins.has(origin)?origin:'','access-control-allow-methods':'POST, OPTIONS',
  'access-control-allow-headers':'authorization, x-client-info, apikey, content-type',vary:'Origin'};
 const reply=(body:unknown,status:number)=>new Response(JSON.stringify(body),{status,headers});
 if(origin&&!allowedOrigins.has(origin))return reply({error:'The request did not come from the workspace.'},403);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='POST')return reply({error:'Method unavailable.'},405);
 if(!allowedOrigins.size)return reply({error:'Set the workspace URL before creating accounts.'},503);
 const token=request.headers.get('Authorization');
 if(!token?.startsWith('Bearer '))return reply({error:'Sign in before adding a teammate.'},401);
 const client=createClient(endpoint,publicKey,{global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error:userError}=await client.auth.getUser(token.slice(7));
 if(userError||!user)return reply({error:'Your session is unavailable.'},401);
 const {data:allowed,error:roleError}=await client.rpc('leaddesk_can_invite');
 if(roleError||allowed!==true)return reply({error:'Only admins can create accounts.'},403);
 const data=await request.json().catch(()=>null);
 const name=String(data?.name||'').trim(),team=String(data?.team||'').trim(),email=String(data?.email||'').trim(),role=String(data?.role||'');
 if(!name||name.length>150||!team||team.length>100||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||!['Member','Manager','Admin'].includes(role))
   return reply({error:'Enter a valid email, name, team and role.'},400);
 const password=typeof data?.password==='string'?data.password:'';
 if(password.length<12||new TextEncoder().encode(password).length>72)
  return reply({error:'Enter an initial password of 12 or more characters and at most 72 bytes.'},400);
 const {data:account,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
 if(error||!account.user){
   if(error?.code==='email_exists'||error?.code==='user_already_exists'){
     const pending=await client.rpc('leaddesk_pending_invitation',{account_email:email});
     if(pending.data===true)return reply({code:'pending_invitation',error:'This email has a pending invitation. Cancel it to create a new login.'},409);
     const archived=await client.rpc('leaddesk_archived_login',{account_email:email});
     if(archived.data===true)return reply({code:'archived_login',error:'A previously deleted member still has a login with this email. Remove it to use the email again.'},409);
     return reply({error:'This email already has a sign-in account.'},409);
   }
   return reply({error:'The account could not be created. Check the email and password requirements.'},400);
 }
 const {error:writeError}=await admin.rpc('leaddesk_provision_user',{member_id:account.user.id,display_name:name,member_role:role,member_team:team,invited_by:user.id});
 if(writeError){
  const cleanup=await admin.auth.admin.deleteUser(account.user.id);
  return reply({error:cleanup.error?'The sign-in account needs admin review.':'The workspace profile could not be created. Please try again.'},500);
 }
 return reply({ok:true},200);
});
