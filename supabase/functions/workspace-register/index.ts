import {createClient} from 'npm:@supabase/supabase-js@2';

const url=Deno.env.get('SUPABASE_URL')!;
const key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}').default ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const appUrls=[Deno.env.get('LEADDESK_APP_URL'),...(Deno.env.get('LEADDESK_ADDITIONAL_ORIGINS')||'').split(',')];
const allowedOrigins=new Set(appUrls.flatMap(value=>{
 try{return value?.trim()?[new URL(value.trim()).origin]:[];}catch{return [];}
}));

Deno.serve(async request=>{
 const origin=request.headers.get('Origin')||'';
const headers={'Content-Type':'application/json','Cache-Control':'no-store',
 'Access-Control-Allow-Origin':allowedOrigins.has(origin)?origin:'','Access-Control-Allow-Methods':'POST, OPTIONS',
 'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',Vary:'Origin'};
const reply=(body:unknown,status:number)=>Response.json(body,{status,headers});

 if(!allowedOrigins.has(origin))return reply({error:'Registration is unavailable from this origin.'},403);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='POST')return reply({error:'Method unavailable.'},405);
 const input=await request.json().catch(()=>null);
 const email=typeof input?.email==='string'?input.email.trim():'';
 const code=typeof input?.code==='string'?input.code:'';
 const password=typeof input?.password==='string'?input.password:'';
 if(email.length>254||!/^\S+@\S+\.\S+$/.test(email)||!/^\d{4}$/.test(code)||password.length<12||new TextEncoder().encode(password).length>72)
  return reply({error:'Check your email, four-digit code, and password length.'},400);
 const {data:reservation,error}=await admin.rpc('leaddesk_claim_signup',{account_email:email,code});
 if(error)return reply({error:'Account setup is temporarily unavailable. Try again.'},503);
 if(!reservation)return reply({error:'The email and code could not be used. Check with your admin for a new code.'},400);

 const result=await admin.auth.admin.updateUserById(reservation.account,{password});
 const completed=await admin.rpc('leaddesk_finish_signup',{account:reservation.account,claim:reservation.claim,approved:!result.error});
 if(result.error)return reply({error:'Could not set that password. Choose a different password and try again.'},400);
 if(completed.error||completed.data!==true)return reply({error:'Your password was set. Sign in with it and use the connection code to finish joining.'},503);
 return reply({ok:true},200);
});
