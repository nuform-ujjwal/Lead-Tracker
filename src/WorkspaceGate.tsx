import {Layers3,LogIn} from 'lucide-react';
import {useEffect,useState,type ReactNode} from 'react';
import {supabase,demoMode} from './supabaseClient';
import {clearCloudIssue,reloadCloud,resetCloud,useCloudStatus} from './cloudWorkspace';
import {applyRemoteWorkspace} from './leadService';
import {Btn,Field,Modal} from './ui';

export async function signOut() {
 if(supabase)await supabase.auth.signOut({scope:'local'});
}

export function SharedWorkspaceStatus(){
 const {busy,issue}=useCloudStatus();
 if(!busy&&!issue)return null;
 return busy?<div className="sync-shield" role="status"><span>Saving workspace changes…</span></div>:<div className="workspace-error" role="alert"><span>{issue}</span><Btn onClick={clearCloudIssue}>Dismiss</Btn></div>;
}

function Screen({title,detail,children}:{title:string;detail?:string;children?:ReactNode}){
 return <main className="sign-in"><section className="panel"><div className="brand-mark" aria-hidden="true"><Layers3 size={23}/></div><h1>{title}</h1>{detail&&<p>{detail}</p>}{children}</section></main>;
}

export function WorkspaceGate({children}:{children:ReactNode}){
 const [user,setUser]=useState<string|null|undefined>(undefined);
 const [readyFor,setReadyFor]=useState<string|null>(null);
 const [connection,setConnection]=useState('');
 const [code,setCode]=useState('');
 const [connectionError,setConnectionError]=useState('');
 const [error,setError]=useState('');
 const client=supabase;
 const [loginError,setLoginError]=useState('');
 const [email,setEmail]=useState('');
 const [sending,setSending]=useState(false);
 const [password,setPassword]=useState('');
 const [creating,setCreating]=useState(false);
 const [confirmation,setConfirmation]=useState('');
 const [retry,setRetry]=useState(0);

 useEffect(()=>{
  if(!supabase)return;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
   if(event==='INITIAL_SESSION'||event==='SIGNED_IN'||event==='SIGNED_OUT')setUser(session?.user.id||null);
  });
  return()=>subscription.unsubscribe();
 },[]);
 useEffect(()=>{
  if(!supabase)return;
  resetCloud();
  setReadyFor(null);
  setError('');
  setConnection('');
  setCode('');
  setConnectionError('');
  if(!user)return;
  const client=supabase;
  let live=true;
  const load=async(showError:boolean)=>{
   try{
    await reloadCloud(snapshot=>{
     if(live){applyRemoteWorkspace(snapshot);setReadyFor(user);setError('');}
    });
   }catch(err){
    if(live&&(showError||typeof err==='object'&&err&&'code'in err&&err.code==='42501')){
     if(typeof err==='object'&&err&&'code'in err&&err.code==='42501'){
      const {data}=await client.rpc('leaddesk_connection_state');
      if(!live)return;
      if(['pending','expired','locked'].includes(data as string)){
       setConnection(String(data));setError('');setReadyFor(null);return;
      }
     }
     setError(typeof err==='object'&&err&&'message'in err?String(err.message):'Please check your connection and try again.');
     setReadyFor(null);
    }
   }
  };
  void load(true);
  const refetch=()=>void load(false);
  const poll=window.setInterval(refetch,15_000);
  window.addEventListener('focus',refetch);
  return()=>{live=false;window.clearInterval(poll);window.removeEventListener('focus',refetch);resetCloud();};
 },[user,retry]);

 if(demoMode)return children;
 if(!client)return <Screen title="Lead Tracker needs setup" detail="Set the workspace’s Supabase URL and publishable key in the deployment environment." />;
 if(user===undefined)return <Screen title="Opening Lead Tracker" detail="Checking your workspace session." />;
 if(!user)return <Screen title={creating?'Create your Lead Tracker account':'Sign in to Lead Tracker'}
  detail={creating?'Use the work email your Admin added and your organization’s four-digit code.':'Use your company email and password.'}>
   <form className="sign-in-form" onSubmit={async e=>{
    e.preventDefault();
    if(sending)return;
    if(creating&&password!==confirmation){setLoginError('The passwords do not match.');return;}
    setSending(true);setLoginError('');
    try{
     if(creating){
      const result=await client.functions.invoke('workspace-register',{body:{email:email.trim(),password,code}});
      if(result.error){
       const response=result.error.context;
       if(response instanceof Response){
        if(response.status===404){
         setLoginError('Account creation is unavailable because the Lead Tracker signup service has not been deployed.');
        }else{
         const reply=await response.json().catch(()=>null);
         setLoginError(typeof reply?.error==='string'?reply.error:'Account setup is unavailable. Try again later.');
        }
       }else{
        setLoginError('Lead Tracker could not reach the signup service. If the problem continues, ask your admin to check its deployment.');
       }
       return;
      }
     }
     const {error}=await client.auth.signInWithPassword({email:email.trim(),password});
     if(error)setLoginError(creating?'Your account was created. Use Sign in to open Lead Tracker.':'Could not sign in. Check your email and password.');
    }catch{setLoginError('Check your connection and try again.');}
    finally{setSending(false);}
   }}>
    <Field label="Company email"><input type="email" autoComplete="email" autoFocus required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.com"/></Field>
    {creating&&<Field label="Connection code"><input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4}" maxLength={4} required placeholder="0000" value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))}/></Field>}
    <Field label={creating?'Choose a password':'Password'}><input type="password" required minLength={creating?12:undefined} autoComplete={creating?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)}/></Field>
    {creating&&<Field label="Confirm password"><input type="password" required minLength={12} autoComplete="new-password" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/><small>Use at least 12 characters.</small></Field>}
    <Btn kind="primary" type="submit" disabled={sending}><LogIn size={16}/> {sending?(creating?'Creating…':'Signing in…'):(creating?'Create account':'Sign in')}</Btn>
    <Btn disabled={sending} onClick={()=>{setCreating(!creating);setPassword('');setConfirmation('');setCode('');setLoginError('');}}>{creating?'Back to sign in':'Create account'}</Btn>
    {loginError&&<p className="error" role="alert">{loginError}</p>}
   </form>
 </Screen>;
 if(connection)return <Screen title="Connect to your workspace" detail="Enter your organization’s four-digit code from your workspace Admin.">
  <form className="sign-in-form" onSubmit={async e=>{
   e.preventDefault();
   if(sending||code.length!==4)return;
   setSending(true);setConnectionError('');
   try{
    const result=await client.rpc('leaddesk_connect',{code});
    if(result.error){setConnectionError('Could not connect. Try again.');return;}
    if(result.data==='connected'){setRetry(value=>value+1);return;}
    if(result.data==='expired'||result.data==='locked'){setConnection(String(result.data));return;}
    setConnectionError('That code did not match. Check it with your admin.');
   }catch{setConnectionError('Could not connect. Check your connection and try again.');}
   finally{setSending(false);}
  }}>
   {connection==='pending'?<>
    <Field label="Connection code"><input autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{4}" maxLength={4} required placeholder="0000" value={code} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,''))}/></Field>
    {connectionError&&<p className="error" role="alert">{connectionError}</p>}
    <Btn kind="primary" type="submit" disabled={sending||code.length!==4}>{sending?'Connecting…':'Connect account'}</Btn>
   </>:<p role="alert">{connection==='locked'?'Too many attempts.':'Your signup access has expired.'} Ask your Admin to renew your access.</p>}
   {connection!=='pending'&&<Btn onClick={()=>setRetry(value=>value+1)}>Check signup access</Btn>}
   <Btn onClick={signOut}>Sign out</Btn>
  </form>
 </Screen>;
 if(error)return <Screen title="Workspace unavailable" detail={error}><div className="toolbar"><Btn kind="primary" onClick={()=>setRetry(x=>x+1)}>Retry</Btn><Btn onClick={signOut}>Sign out</Btn></div></Screen>;
 if(readyFor!==user)return <Screen title="Opening your workspace" detail="Loading leads, stages and permissions." />;
 return children;
}


export function ChangePassword({close,done}:{close:()=>void;done:()=>void}){
 const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[confirmation,setConfirmation]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async()=>{
  if(!supabase)return;
  if(next!==confirmation){setError('The new passwords do not match.');return;}
  setBusy(true);setError('');
  try{
   const response=await supabase.auth.updateUser({current_password:current,password:next});
   if(response.error){setError('Could not update your password. Check your current password and try again.');return;}
   done();close();
  }catch{setError('Could not update your password. Check your connection and retry.');}
  finally{setBusy(false);}
 };
 return <Modal title="Change password" close={close}><form className="sign-in-form" onSubmit={e=>{e.preventDefault();void submit();}}>
  <Field label="Current password"><input type="password" required autoComplete="current-password" value={current} onChange={e=>setCurrent(e.target.value)}/></Field>
  <Field label="New password"><input type="password" required minLength={12} autoComplete="new-password" value={next} onChange={e=>setNext(e.target.value)}/></Field>
  <Field label="Confirm new password"><input type="password" required minLength={12} autoComplete="new-password" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></Field>
  {error&&<p className="error" role="alert">{error}</p>}
  <div className="form-actions"><Btn kind="primary" type="submit" disabled={busy}>{busy?'Saving…':'Save password'}</Btn></div>
 </form></Modal>;
}
