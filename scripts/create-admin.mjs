// Creates (or resets) the Admin sign-in account named in .env.local, then use it on the normal sign-in screen.
// Usage: npm run create-admin
import {createClient} from '@supabase/supabase-js';
import {existsSync,readFileSync} from 'node:fs';

for(const file of ['.env','.env.local'])if(existsSync(file))
 for(const line of readFileSync(file,'utf8').split('\n')){
  const match=line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if(match&&!process.env[match[1]])process.env[match[1]]=match[2].replace(/^(['"])(.*)\1$/,'$2');
 }
const env=process.env;
const url=env.SUPABASE_URL||env.VITE_SUPABASE_URL,secret=env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY;
const email=(env.LEADDESK_ADMIN_EMAIL||'').trim().toLowerCase(),password=env.LEADDESK_ADMIN_PASSWORD||'';
const name=(env.LEADDESK_ADMIN_NAME||'Admin').trim(),team=(env.LEADDESK_ADMIN_TEAM||'Sales').trim();
const fail=message=>{console.error(message);process.exit(1);};
if(!url||!secret)fail('Set VITE_SUPABASE_URL and SUPABASE_SECRET_KEY (the service-role key) in .env.local.');
if(!/^\S+@\S+\.\S+$/.test(email))fail('Set LEADDESK_ADMIN_EMAIL to a valid email in .env.local.');
if(password.length<12||Buffer.byteLength(password)>72)fail('Set LEADDESK_ADMIN_PASSWORD to 12–72 characters in .env.local.');

const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
async function findUser(){
 for(let page=1;;page++){
  const {data,error}=await admin.auth.admin.listUsers({page,perPage:1000});
  if(error)fail('Could not list sign-in accounts: '+error.message);
  const user=data.users.find(u=>u.email?.toLowerCase()===email);
  if(user||data.users.length<1000)return user;
 }
}
let user=await findUser(),action='Created';
if(user){
 const {error}=await admin.auth.admin.updateUserById(user.id,{password,email_confirm:true});
 if(error)fail('Could not update the password: '+error.message);
 action='Updated';
}else{
 const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});
 if(error||!data.user)fail('Could not create the account: '+(error?.message||'unknown error'));
 user=data.user;
}
const {error}=await admin.rpc('leaddesk_ensure_admin',{member_id:user.id,display_name:name,member_team:team});
if(error)fail('The sign-in account is ready but the Admin profile failed: '+error.message+(error.code==='PGRST202'?'\nApply supabase/migrations/202612020012_env_admin.sql first (supabase db push).':''));
console.log(action+' Admin '+email+' ('+name+', '+team+'). Sign in with LEADDESK_ADMIN_EMAIL and LEADDESK_ADMIN_PASSWORD.');
