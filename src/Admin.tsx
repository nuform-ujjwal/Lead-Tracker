import {BarChart3,Check,ChevronDown,ChevronUp,Download,FileText,Plus,Trash2,UserPlus} from 'lucide-react';
import {useEffect,useState} from 'react';
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import * as XLSX from 'xlsx';
import {actor,applyRemoteWorkspace,audit,nameFor,priorities,restore,set,state,updateLead,useLeadStore} from './leadService';
import {dateKey,daysBetween,firstDue,fmt,isOpen,repeatDue,shift,status} from './reminderEngine';
import {Avatar,Btn,EmptyState,Field,IconBtn,Modal,PageTitle,Panel,PriorityBadge,Select,compactMoney,rupee} from './ui';
import {workbook} from './spreadsheet';
import {supabase,sharedMode} from './supabaseClient';
import {reloadCloud} from './cloudWorkspace';
import type {Lead,Settings,User} from './types';
import type {LeadActions} from './Leads';
type Report={name:string;detail:string;rows:{label:string;count:number;value?:number;note?:string}[];unit?:string};
export function Reports({leads,actions}:{leads:Lead[];actions:LeadActions}){
 const {users,stages,settings}=useLeadStore();
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[owner,setOwner]=useState(''),[team,setTeam]=useState(''),[selected,setSelected]=useState(0);
 const rows=leads.filter(l=>(!from||dateKey(l.dateAdded)>=from)&&(!to||dateKey(l.dateAdded)<=to)&&(!owner||l.owner===owner)&&(!team||users.find(u=>u.id===l.owner)?.team===team));
 const average=(ns:number[])=>ns.length?Math.round(ns.reduce((a,b)=>a+b,0)/ns.length):0;
 const percentage=(n:number,d:number)=>d?Math.round(n/d*100):0;
 const ownerList=[...new Set(rows.map(l=>l.owner))],reached=stages.map(s=>rows.filter(l=>l.history.some(h=>h.stage===s.id)).length);
 const outcome=(group:Lead[])=>{const closed=group.filter(l=>!isOpen(l)),wins=closed.filter(l=>l.classification==='WIN');return {count:wins.length,value:closed.length-wins.length,note:percentage(wins.length,closed.length)+'% win rate'};};
 const range=Array.from({length:8},(_,i)=>shift(new Date(),-(7-i)*7));
 const reports:Report[]=[
  {name:'Pipeline by stage',detail:'Open lead count and deal value for each stage.',rows:stages.map(s=>{const group=rows.filter(l=>l.stage===s.id&&isOpen(l));return {label:s.name,count:group.length,value:group.reduce((n,l)=>n+l.value,0),note:rupee(group.reduce((n,l)=>n+l.value,0))};})},
  {name:'Stage conversion funnel',detail:'Leads that entered each stage and drop-off from the prior stage.',rows:stages.map((s,i)=>({label:s.name,count:reached[i],note:i?percentage(Math.max(0,reached[i-1]-reached[i]),reached[i-1])+'% drop-off':'—'}))},
  {name:'Win / loss by owner',detail:'Wins, losses and win rate by owner.',rows:ownerList.map(id=>({label:nameFor(id,users),...outcome(rows.filter(l=>l.owner===id))}))},
  {name:'Win / loss by source',detail:'Wins, losses and win rate by lead source.',rows:settings.sources.map(s=>({label:s,...outcome(rows.filter(l=>l.source===s))}))},
  {name:'Lost reasons',detail:'Reasons recorded on lost leads.',rows:[...new Set(rows.filter(l=>l.classification==='LOST').map(l=>l.reason||'Other'))].map(r=>({label:r,count:rows.filter(l=>l.classification==='LOST'&&(l.reason||'Other')===r).length}))},
  {name:'Average time in stage',detail:'Average completed stage duration in days.',unit:'Days',rows:stages.map(s=>({label:s.name,count:average(rows.flatMap(l=>l.history.filter(h=>h.stage===s.id&&h.leftAt).map(h=>daysBetween(h.enteredAt,h.leftAt))))}))},
  {name:'Actual vs expected cycle',detail:'Days to close for each completed lead.',unit:'Days',rows:rows.filter(l=>!isOpen(l)).map(l=>({label:l.name,count:daysBetween(l.dateAdded,l.closedAt||l.updatedAt),value:l.expectedCycle,note:l.expectedCycle+' days expected'}))},
  {name:'Follow-up compliance',detail:'Share of due reminders completed on time.',unit:'Percent',rows:ownerList.map(id=>{const group=rows.filter(l=>l.owner===id).flatMap(l=>l.reminders).filter(r=>['done','missed'].includes(r.status));const onTime=group.filter(r=>r.status==='done'&&r.completedAt&&r.completedAt<=r.dueAt).length;return {label:nameFor(id,users),count:percentage(onTime,group.length),note:onTime+' of '+group.length+' on time'};})},
  {name:'Leads added per week by source',detail:'New leads across the last eight weeks.',rows:range.flatMap((d,i)=>settings.sources.map(src=>({label:fmt(d.toISOString())+' · '+src,count:rows.filter(l=>l.source===src&&dateKey(l.dateAdded)>=dateKey(shift(d,-6))&&dateKey(l.dateAdded)<=dateKey(d)).length}))).filter(r=>r.count)},
  {name:'Activity per owner per week',detail:'Logged activity across the last eight weeks.',rows:range.flatMap(d=>ownerList.map(id=>({label:fmt(d.toISOString())+' · '+nameFor(id,users),count:rows.flatMap(l=>l.activities).filter(a=>a.user===id&&dateKey(a.date)>=dateKey(shift(d,-6))&&dateKey(a.date)<=dateKey(d)).length}))).filter(r=>r.count)}
 ];
 const report=reports[selected];
 const exportReport=(format:string)=>{
  audit('Export report','',undefined,report.name+' · '+format);
  if(format==='PDF'){window.print();return;}
  const book=XLSX.utils.book_new(),ws=XLSX.utils.json_to_sheet(report.rows.map(r=>({Label:r.label,[report.unit||'Count']:r.count,Value:r.value??'',Details:r.note??''})));XLSX.utils.book_append_sheet(book,ws,'Report');workbook(book,report.name.toLowerCase().replaceAll(' ','_')+'_'+dateKey()+'.xlsx');actions.notify('Report exported');
 };
 return <div className="reports-page"><PageTitle title="Reports" subtitle="Measure conversion, sales activity and follow-up performance." actions={<><Btn onClick={()=>exportReport('Excel')}><Download size={15}/> Export Excel</Btn><Btn onClick={()=>exportReport('PDF')}><FileText size={15}/> Save PDF</Btn></>}/>
 <div className="panel toolbar workflow-toolbar report-filters"><Field label="Date added from"><input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></Field><Field label="Through"><input type="date" value={to} onChange={e=>setTo(e.target.value)}/></Field><Field label="Owner"><Select label="Owner" value={owner} onChange={setOwner} options={[{value:'',label:'All owners'},...users.map(u=>({value:u.id,label:u.name}))]}/></Field><Field label="Team"><Select label="Team" value={team} onChange={setTeam} options={[{value:'',label:'All teams'},...new Set(users.map(u=>u.team))]}/></Field><Btn onClick={()=>{setFrom('');setTo('');setOwner('');setTeam('');}}>Reset</Btn></div>
 <div className="reports-layout"><nav className="panel report-nav" aria-label="Reports">{reports.map((r,i)=><button className={i===selected?'active':''} onClick={()=>setSelected(i)} key={r.name}><BarChart3 size={16}/>{r.name}</button>)}</nav><Panel title={report.name} sub={report.detail} className="report-result">{report.rows.length?<><div className="report-chart"><ResponsiveContainer width="100%" height={270}><BarChart data={report.rows.slice(0,20)} margin={{left:-18,right:16,top:15,bottom:4}}><CartesianGrid stroke="var(--line)" vertical={false}/><XAxis dataKey="label" tick={{fill:'var(--muted)',fontSize:10}}/><YAxis allowDecimals={false} tick={{fill:'var(--muted)',fontSize:10}}/><Tooltip contentStyle={{background:'var(--surface)',borderColor:'var(--line)',borderRadius:8,color:'var(--text)'}}/><Bar dataKey="count" name={report.unit||'Count'} fill="#6358eb" radius={[4,4,0,0]}/>{[2,3,6].includes(selected)&&<Bar dataKey="value" name={selected===6?'Expected':'Lost'} fill="#a39af6" radius={[4,4,0,0]}/>}</BarChart></ResponsiveContainer></div><div className="table-scroll"><table className="standard-table"><thead><tr><th>Group</th><th>{report.unit||'Count'}</th><th>Details</th></tr></thead><tbody>{report.rows.map(r=><tr key={r.label}><td>{r.label}</td><td>{r.count}</td><td>{r.note||'—'}</td></tr>)}</tbody></table></div></>:<EmptyState text="No records match these filters."/>}</Panel></div>
 </div>;
}
export function Team({leads,actions}:{leads:Lead[];actions:LeadActions}){
 const {users}=useLeadStore(),admin=actor().role==='Admin';
 const [modal,setModal]=useState(''),[target,setTarget]=useState<User|null>(null),[name,setName]=useState(''),[email,setEmail]=useState(''),[initialPassword,setInitialPassword]=useState(''),[inviting,setInviting]=useState(false),[inviteError,setInviteError]=useState(''),[connectionCode,setConnectionCode]=useState(''),[organizationCode,setOrganizationCode]=useState(''),[team,setTeam]=useState('Sales'),[role,setRole]=useState<User['role']>('Member'),[newOwner,setNewOwner]=useState('');
 const [reservedLogin,setReservedLogin]=useState<{email:string;kind:'pending_invitation'|'archived_login'}>();
 const hasOrganizationCode=Boolean(organizationCode);
 const copyCode=(code:string)=>navigator.clipboard.writeText(code).then(()=>actions.notify('Code copied')).catch(()=>actions.notify('Copy the code shown above'));
 const unassigned=leads.filter(l=>isOpen(l)&&l.owner==='unassigned');
 const close=()=>{setModal('');setTarget(null);setName('');setEmail('');setInitialPassword('');setInviteError('');setReservedLogin(undefined);setConnectionCode('');setNewOwner('');};
 useEffect(()=>{
  if(!supabase||!admin)return;
  let active=true;
  void supabase.rpc('leaddesk_organization_code',{rotate:false}).then(({data,error})=>{
   if(active)setOrganizationCode(!error&&typeof data==='string'?data:'');
  });
  return()=>{active=false;};
 },[admin]);
 const loadOrganizationCode=async(rotate=false)=>{
  if(!supabase||inviting)return;
  setInviting(true);setInviteError('');
  try{
   const result=await supabase.rpc('leaddesk_organization_code',{rotate});
   if(result.error||typeof result.data!=='string'){setInviteError(result.error?.message||'Could not load the organization code.');return;}
   setOrganizationCode(result.data);setConnectionCode(result.data);setModal('connection-code');
  }catch{setInviteError('Could not load the organization code. Try again.');}
  finally{setInviting(false);}
 };
 const usersFor=users.filter(u=>!u.deleted_at&&(admin||u.team===actor().team));
 const hasOpenAssignments=Boolean(target&&leads.some(lead=>!lead.deletedAt&&isOpen(lead)&&(lead.owner===target.id||lead.responsible===target.id)));
 const archivedLogin=reservedLogin?.kind==='archived_login';
 const removeReservedLogin=async()=>{
  if(!supabase||!admin||inviting||!reservedLogin)return;
  setInviting(true);setInviteError('');
  try{
   const result=archivedLogin
    ?await supabase.rpc('leaddesk_archived_login',{account_email:reservedLogin.email,remove:true})
    :await supabase.rpc('leaddesk_pending_invitation',{account_email:reservedLogin.email,cancel:true});
   if(result.error){setInviteError(result.error.message);return;}
   setReservedLogin(undefined);setModal('invite');
   if(result.data===true)actions.notify('You can now add this email.');
   else setInviteError('The account has changed. Check the Team page before trying again.');
  }catch{setInviteError('Could not remove the old login. Try again.');}
  finally{setInviting(false);}
 };
 const deleteMember=async()=>{
  if(!admin||!target||target.id===actor().id||hasOpenAssignments||inviting)return;
  setInviting(true);setInviteError('');
  try{
   if(supabase){
    const result=await supabase.rpc('leaddesk_delete_member',{member_id:target.id});
    if(result.error){setInviteError(result.error.message);return;}
    await reloadCloud(applyRemoteWorkspace,true).catch(()=>undefined);
   }else{
    set(s=>({users:s.users.map(u=>u.id===target.id?{...u,active:false,deleted_at:new Date().toISOString()}:u)}));
    audit('Delete team member','',target.name);
   }
   close();actions.notify('Team member deleted');
  }catch{setInviteError('Could not delete the team member. Try again.');}
  finally{setInviting(false);}
 };
 return <div><PageTitle title="Team" subtitle="Manage ownership and see who has capacity." actions={<>{sharedMode&&admin&&<Btn onClick={()=>{if(hasOrganizationCode){setModal('connection-code');void loadOrganizationCode();}else setModal('reset-code');}}>{hasOrganizationCode?'Organization code':'Reset connection code'}</Btn>}<Btn kind="primary" title={admin?'Add user':'Only admins manage users'} disabled={!admin} onClick={()=>setModal('invite')}><UserPlus size={16}/> Add user</Btn></>}/>
 {sharedMode&&admin&&hasOrganizationCode&&<div className="pinned-note team-unassigned">
  <strong>Organization connection code</strong>
  <strong className="mono" style={{fontSize:'1.5rem',letterSpacing:'.2em'}}>{organizationCode}</strong>
  <Btn onClick={()=>copyCode(organizationCode)}>Copy code</Btn>
 </div>}
 {unassigned.length>0&&<div className="pinned-note team-unassigned"><strong>Unassigned queue</strong><span>{unassigned.length} open leads need an owner.</span><Btn disabled={actor().role==='Member'} onClick={()=>actions.bulk(unassigned)}>Assign leads</Btn></div>}
 <Panel title="Team members" sub={usersFor.filter(u=>u.active).length+' active users'}><div className="table-scroll"><table className="standard-table"><thead><tr><th>Name</th><th>Role</th><th>Team</th><th>Open leads</th><th>Overdue</th><th>Win rate</th><th>Status</th><th>Actions</th></tr></thead><tbody>{usersFor.map(u=>{const own=leads.filter(l=>l.owner===u.id),open=own.filter(isOpen),closed=own.filter(l=>!isOpen(l));return <tr key={u.id}><td><Avatar id={u.id} named size={30}/></td><td>{admin&&u.id!==actor().id?<Select label={'Role for '+u.name} value={u.role} options={['Member','Manager','Admin']} onChange={role=>{set(s=>({users:s.users.map(p=>p.id===u.id?{...p,role:role as User['role']}:p)}));audit('Change role','',u.role,role);actions.notify('Role updated');}}/>:u.role}</td><td>{u.team}</td><td><div className="toolbar nowrap">{priorities.map(p=><span className="count-priority" key={p}><PriorityBadge value={p}/>{open.filter(l=>l.priority===p).length}</span>)}</div></td><td className={open.some(l=>status(l)==='Overdue')?'error':''}>{open.filter(l=>status(l)==='Overdue').length}</td><td>{closed.length?Math.round(closed.filter(l=>l.classification==='WIN').length/closed.length*100)+'%':'—'}</td><td><span className={'pill '+(u.active?'win':'lost')}>{u.active?'Active':'Inactive'}</span></td><td><Btn disabled={!admin||u.id===actor().id} onClick={()=>{if(!u.active){set(s=>({users:s.users.map(x=>x.id===u.id?{...x,active:true}:x)}));audit('Reactivate user','',undefined,u.name);actions.notify('User reactivated');}else{setTarget(u);setModal('deactivate');}}}>{u.active?'Deactivate':'Reactivate'}</Btn>{admin&&u.id!==actor().id&&<Btn kind="danger" onClick={()=>{setTarget(u);setInviteError('');setModal('delete-member');}}>Delete</Btn>}</td></tr>;})}</tbody></table></div></Panel>
 {modal==='invite'&&<Modal title="Add user" subtitle="Add a team member to this workspace." close={close}><div className="form-grid"><Field label="Full name"><input autoFocus value={name} onChange={e=>setName(e.target.value)}/></Field>{sharedMode&&<><Field label="Company email"><input type="email" value={email} onChange={e=>{setEmail(e.target.value);setReservedLogin(undefined);setInviteError('');}}/></Field><Field label="Initial password (at least 12 characters)"><input type="password" autoComplete="new-password" required minLength={12} value={initialPassword} onChange={e=>setInitialPassword(e.target.value)}/></Field></>}<Field label="Team"><input value={team} onChange={e=>setTeam(e.target.value)}/></Field><Field label="Role"><Select label="Role" value={role} onChange={v=>setRole(v as User['role'])} options={['Member','Manager','Admin']}/></Field></div>{inviteError&&<p className="error" role="alert">{inviteError}</p>}<div className="form-actions">{reservedLogin&&<Btn disabled={inviting} onClick={()=>{setInviteError('');setModal('cancel-invite');}}>{archivedLogin?'Remove old login':'Cancel pending invitation'}</Btn>}<Btn kind="primary" disabled={inviting||!name.trim()||!team.trim()||sharedMode&&(!/^\S+@\S+\.\S+$/.test(email.trim())||initialPassword.length<12)} onClick={async()=>{
 if(supabase){
  setInviting(true);setInviteError('');
  try{
   const result=await supabase.functions.invoke('workspace-create-user',{body:{name:name.trim(),email:email.trim(),password:initialPassword,role,team:team.trim()}});
   if(result.error){
    const body=await result.error.context?.json().catch(()=>null);
    const kind=body?.code;
    setReservedLogin(kind==='pending_invitation'||kind==='archived_login'?{email:email.trim(),kind}:undefined);
    setInviteError(body?.error||'Could not create the account. Try again.');
    return;
   }
   await reloadCloud(applyRemoteWorkspace,true).catch(()=>undefined);
   close();actions.notify('User added. They can sign in with their email and password.');
  }catch{setInviteError('Could not create the account. Check your connection and retry.');}
  finally{setInviting(false);}
 }else{
  set(s=>({users:[...s.users,{id:crypto.randomUUID(),name:name.trim(),role,team:team.trim(),active:true,color:'violet'}]}));audit('Add user','',undefined,name);actions.notify('User added to workspace');close();
 }
}}>{inviting?'Creating…':'Add user'}</Btn></div></Modal>}
 {modal==='cancel-invite'&&admin&&reservedLogin&&<Modal title={archivedLogin?'Remove old login?':'Cancel pending invitation?'} subtitle={archivedLogin?'The old sign-in account for '+reservedLogin.email+' will be permanently removed.':'The old invitation for '+reservedLogin.email+' will stop working.'} close={()=>{if(!inviting){setInviteError('');setModal('invite');}}}>
  {inviteError&&<p className="error" role="alert">{inviteError}</p>}
  <div className="form-actions"><Btn disabled={inviting} onClick={()=>{setInviteError('');setModal('invite');}}>Back</Btn><Btn kind="danger" disabled={inviting} onClick={()=>void removeReservedLogin()}>{inviting?'Removing…':archivedLogin?'Remove login':'Cancel invitation'}</Btn></div>
 </Modal>}
 {modal==='connection-code'&&<Modal title={hasOrganizationCode?"Organization connection code":"Connection code"} subtitle={hasOrganizationCode?"Share the same code privately with teammates whose emails you added under Team.":"Share this code privately with the account holder. It expires after 48 hours."} close={close}>
  {inviting?<p role="status">Loading code…</p>:connectionCode&&<p className="mono" style={{fontSize:'2rem',letterSpacing:'.25em'}}>{connectionCode}</p>}
  {inviteError&&<p className="error" role="alert">{inviteError}</p>}
  <div className="form-actions">
   {hasOrganizationCode&&<Btn disabled={inviting} onClick={()=>setModal('reset-code')}>Renew signup access</Btn>}
   {connectionCode&&<>{hasOrganizationCode&&<Btn disabled={inviting} onClick={()=>setModal('rotate-code')}>Rotate code</Btn>}<Btn kind="primary" disabled={inviting} onClick={()=>copyCode(connectionCode)}>Copy code</Btn></>}
  </div>
 </Modal>}
 {modal==='rotate-code'&&<Modal title="Rotate the organization code?" subtitle="Teammates who have yet to join will need the new code." close={()=>{setInviteError('');setModal('connection-code');}}>
  {inviteError&&<p className="error" role="alert">{inviteError}</p>}
  <div className="form-actions"><Btn disabled={inviting} onClick={()=>{setInviteError('');setModal('connection-code');}}>Cancel</Btn><Btn kind="primary" disabled={inviting} onClick={()=>loadOrganizationCode(true)}>{inviting?'Rotating…':'Rotate code'}</Btn></div>
 </Modal>}
 {modal==='reset-code'&&<Modal title={hasOrganizationCode?"Renew signup access":"Reset connection code"} subtitle={hasOrganizationCode?"Restore an expired or locked invitation. The organization code stays the same.":"Generate a new code for an account that hasn’t connected yet."} close={close}>
  <form className="sign-in-form" onSubmit={async e=>{
   e.preventDefault();if(!supabase||inviting)return;setInviting(true);setInviteError('');
   try{
    const result=await supabase.rpc('leaddesk_reset_connection',{account_email:email.trim()});
    if(result.error||typeof result.data!=='string'){setInviteError(result.error?.message||'Could not renew signup access.');return;}
    if(hasOrganizationCode)setOrganizationCode(result.data);
    setConnectionCode(result.data);setModal('connection-code');
   }catch{setInviteError('Could not renew signup access. Try again.');}
   finally{setInviting(false);}
  }}>
   <Field label="Account email"><input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></Field>
   {inviteError&&<p className="error" role="alert">{inviteError}</p>}
   <div className="form-actions"><Btn kind="primary" type="submit" disabled={inviting||!email.trim()}>{inviting?'Saving…':hasOrganizationCode?'Renew access':'Generate new code'}</Btn></div>
  </form>
 </Modal>}
 {modal==='delete-member'&&admin&&target&&<Modal title={'Delete '+target.name+'?'} subtitle="This deletes their sign-in account and keeps their lead and audit history." close={close}>
  {hasOpenAssignments&&<p className="error">Reassign this member’s open leads before deleting them.</p>}
  {inviteError&&<p className="error" role="alert">{inviteError}</p>}
  <div className="form-actions"><Btn disabled={inviting} onClick={close}>Cancel</Btn><Btn kind="danger" disabled={inviting||hasOpenAssignments} onClick={()=>void deleteMember()}>{inviting?'Deleting…':'Delete member'}</Btn></div>
 </Modal>}
 {modal==='deactivate'&&target&&<Modal title={'Deactivate '+target.name+'?'} subtitle="Choose where their open leads should go." close={close}><Field label="Reassign open leads"><Select label="Reassign open leads" options={[{value:'',label:'Choose a new owner'},{value:'spread',label:'Spread evenly'},...users.filter(u=>u.active&&u.id!==target.id).map(u=>({value:u.id,label:u.name}))]} value={newOwner} onChange={setNewOwner}/></Field><div className="form-actions"><Btn kind="danger" disabled={!newOwner&&leads.some(l=>l.owner===target.id&&isOpen(l))} onClick={()=>{const recipients=users.filter(u=>u.active&&u.id!==target.id&&u.team===target.team);leads.filter(l=>l.owner===target.id&&isOpen(l)).forEach((l,i)=>updateLead(l.id,{owner:newOwner==='spread'?recipients[i%recipients.length]?.id||'unassigned':newOwner},{note:'Reassigned when '+target.name+' was deactivated'}));set(s=>({users:s.users.map(u=>u.id===target.id?{...u,active:false}:u)}));audit('Deactivate user','',undefined,target.name);close();actions.notify('User deactivated and leads reassigned');}}>Deactivate user</Btn></div></Modal>}</div>;
}
const settingsTabs=['General','Stages','Reminder rules','Lists','Custom fields','Notifications','Roles and permissions','Data'];
export function SettingsScreen({leads,actions}:{leads:Lead[];actions:LeadActions}){
 const s=useLeadStore(),admin=actor().role==='Admin',settings=s.settings;
 const [tab,setTab]=useState('General'),[custom,setCustom]=useState({name:'',type:'Text',options:''}),[auto,setAuto]=useState({trigger:'Stage changed',condition:'',action:'Create follow-up',value:'1'}),[editAuto,setEditAuto]=useState(''),[auditFilter,setAuditFilter]=useState({user:'',lead:'',date:''});
 const patch=(data:Partial<Settings>)=>{if(admin)set(v=>({settings:{...v.settings,...data}}));};
 const move=(i:number,n:number)=>{const stages=[...s.stages];[stages[i],stages[i+n]]=[stages[i+n],stages[i]];if(admin)set({stages});};
 const general=(key:'company'|'currency'|'timezone'|'start'|'end'|'digest',label:string,type='text')=><Field label={label}><input type={type} key={settings[key]} defaultValue={settings[key]} onBlur={e=>{if(e.target.value&&e.target.value!==settings[key])patch({[key]:e.target.value});}}/></Field>;
 const num=(key:'expected'|'silence'|'postSale'|'won'|'reengage'|'snoozeLimit',label:string,min=1)=><Field label={label}><input type="number" min={min} key={settings[key]} defaultValue={settings[key]} onBlur={e=>{const v=Math.max(min,Number(e.target.value));if(v!==settings[key])patch({[key]:v});}}/></Field>;
 const toggle=(key:'memberOverride'|'memberImport'|'teamRead'|'inApp',label:string)=><label className="check-label"><input type="checkbox" checked={settings[key]} onChange={e=>patch({[key]:e.target.checked})}/>{label}</label>;
 const save=(data:Partial<Settings>)=>{patch(data);actions.notify('Settings updated');};
 const testBase=new Date('2026-12-01T10:00:00+05:30'),testDue=firstDue('P1',settings,testBase),testRepeat=repeatDue({priority:'P1',stage:1,classification:'MQL',interval:null} as Lead,settings,new Date(testDue));
 const deleted=s.leads.filter(l=>l.deletedAt&&daysBetween(l.deletedAt)<=30);
 return <div><PageTitle title="Settings" subtitle="Manage your workspace, pipeline and reminder rules."/><div className="settings-layout"><nav className="panel report-nav" aria-label="Settings sections">{settingsTabs.map(t=><button key={t} className={t===tab?'active':''} onClick={()=>setTab(t)}>{t}</button>)}</nav><Panel title={tab} sub={admin?'Changes are saved to this workspace.':'Workspace preferences are managed by an admin.'}>
 <fieldset className="settings-content" disabled={!admin&&tab!=='Data'}>
 {tab==='General'&&<><div className="form-grid">{general('company','Company name')}<Field label="Currency"><span className="read-only">₹ · INR</span></Field><Field label="Time zone"><span className="read-only">Asia/Kolkata</span></Field>{general('start','Working hours start','time')}{general('end','Working hours end','time')}{num('expected','Expected lead cycle (days)')}{num('silence','Silence threshold (days)')}<Field label="Auto-assign unowned leads"><Select label="Auto-assign" value={settings.autoAssign} options={['Unassigned','Round robin','Least loaded']} onChange={autoAssign=>patch({autoAssign})}/></Field></div><h3>Working days</h3><div className="toolbar">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d,i)=><label key={d} className="check-label"><input type="checkbox" checked={settings.workingDays.includes(i)} disabled={settings.workingDays.length===1&&settings.workingDays.includes(i)} onChange={e=>patch({workingDays:e.target.checked?[...settings.workingDays,i]:settings.workingDays.filter(x=>x!==i)})}/>{d}</label>)}</div></>}
 {tab==='Stages'&&<div className="table-scroll"><table className="standard-table"><thead><tr><th>Order</th><th>Stage name</th><th>Colour</th><th>Required fields</th><th>Reorder</th></tr></thead><tbody>{s.stages.map((stage,i)=>{const change=(data:Partial<typeof stage>)=>admin&&set(v=>({stages:v.stages.map(k=>k.id===stage.id?{...k,...data}:k)}));return <tr key={stage.id}><td>{i+1}</td><td><input aria-label="Stage name" key={stage.name} defaultValue={stage.name} onBlur={e=>{if(e.target.value.trim()&&e.target.value.trim()!==stage.name)change({name:e.target.value.trim()});}}/></td><td><input aria-label="Stage colour" type="color" value={stage.color} onChange={e=>change({color:e.target.value})}/></td><td>{[['painPoint','Pain point'],['value','Deal value'],['email','Email'],['nextAction','Next action']].map(([key,label])=><label className="check-label" key={key}><input type="checkbox" checked={stage.required.includes(key)} onChange={e=>change({required:e.target.checked?[...stage.required,key]:stage.required.filter(f=>f!==key)})}/>{label}</label>)}</td><td><div className="toolbar nowrap"><IconBtn label="Move stage up" disabled={!i} onClick={()=>move(i,-1)}><ChevronUp size={16}/></IconBtn><IconBtn label="Move stage down" disabled={i===s.stages.length-1} onClick={()=>move(i,1)}><ChevronDown size={16}/></IconBtn></div></td></tr>;})}</tbody></table></div>}
 {tab==='Reminder rules'&&<><div className="table-scroll"><table className="standard-table"><thead><tr><th>Priority</th><th>First follow-up</th><th>Repeat days</th><th>Escalate days</th></tr></thead><tbody>{priorities.map(p=>{const r=settings.rules[p],rule=(k:keyof typeof r,v:unknown)=>patch({rules:{...settings.rules,[p]:{...r,[k]:v}}});return <tr key={p}><td><PriorityBadge value={p}/></td><td><div className="toolbar nowrap"><input aria-label={p+' first interval'} type="number" min={1} key={r.first} defaultValue={r.first} onBlur={e=>{const v=Math.max(1,Number(e.target.value));if(v!==r.first)rule('first',v);}}/><Select label={p+' interval unit'} value={r.unit} options={['hours','days']} onChange={v=>rule('unit',v)}/></div></td><td><input aria-label={p+' repeat interval'} type="number" min={1} key={r.repeat} defaultValue={r.repeat} onBlur={e=>{const v=Math.max(1,Number(e.target.value));if(v!==r.repeat)rule('repeat',v);}}/></td><td><input aria-label={p+' escalation interval'} type="number" min={1} key={r.escalate} defaultValue={r.escalate} onBlur={e=>{const v=Math.max(1,Number(e.target.value));if(v!==r.escalate)rule('escalate',v);}}/></td></tr>;})}</tbody></table></div><div className="pinned-note">A P1 lead added Tue 10:00 → first follow-up {fmt(testDue,true)}, then {fmt(testRepeat,true)}.</div><div className="form-grid">{num('postSale','Close / Delivery interval (days)')}{num('won','WIN follow-up interval (days, 0 to disable)',0)}{num('reengage','LOST re-engagement (days)')}{num('snoozeLimit','P1 snoozes before escalation')}</div>
 <h3>Automation rules</h3><div className="form-grid"><Field label="Trigger"><Select label="Trigger" value={auto.trigger} options={['Lead created','Field changed','Stage changed','Classification changed','Follow-up missed']} onChange={v=>setAuto({...auto,trigger:v})}/></Field><Field label="Condition"><input value={auto.condition} placeholder="Optional matching value or stage" onChange={e=>setAuto({...auto,condition:e.target.value})}/></Field><Field label="Action"><Select label="Action" value={auto.action} options={['Create follow-up','Notify user','Assign to','Change priority','Add tag']} onChange={v=>setAuto({...auto,action:v,value:v==='Create follow-up'?'1':''})}/></Field><Field label={auto.action==='Create follow-up'?'Days until follow-up':'Action value'}>{['Assign to','Notify user'].includes(auto.action)?<Select label="User" value={auto.value} options={[{value:'',label:'Lead owner'},...s.users.map(u=>({value:u.id,label:u.name}))]} onChange={v=>setAuto({...auto,value:v})}/>:auto.action==='Change priority'?<Select label="Priority" value={auto.value} options={['',...priorities]} onChange={v=>setAuto({...auto,value:v})}/>:<input value={auto.value} onChange={e=>setAuto({...auto,value:e.target.value})}/>}</Field></div><Btn kind="primary" onClick={()=>{save({automations:editAuto?settings.automations.map(r=>r.id===editAuto?{...r,...auto}:r):[...settings.automations,{...auto,id:crypto.randomUUID(),active:true}]});setEditAuto('');}}><Plus size={15}/> {editAuto?'Save rule':'Add rule'}</Btn>
 {settings.automations.map(r=><div key={r.id} className="settings-row"><span>{r.trigger}{r.condition?' · '+r.condition:''} → {r.action} {r.value}</span><Btn onClick={()=>{setEditAuto(r.id);setAuto(r);}}>Edit</Btn><Btn onClick={()=>patch({automations:settings.automations.map(x=>x.id===r.id?{...x,active:!x.active}:x)})}>{r.active?'Pause':'Enable'}</Btn><IconBtn label="Remove rule" onClick={()=>patch({automations:settings.automations.filter(x=>x.id!==r.id)})}><Trash2 size={16}/></IconBtn></div>)}</>}
 {tab==='Lists'&&<div className="form-grid">{([['sources','Lead sources'],['lostReasons','Lost reasons'],['winReasons','Win reasons'],['tags','Tags']] as const).map(([key,label])=><Field key={key} label={label}><textarea key={key} defaultValue={settings[key].join('\n')} onBlur={e=>save({[key]:e.target.value.split('\n').map(x=>x.trim()).filter(Boolean)})}/><small>One value per line</small></Field>)}</div>}
 {tab==='Custom fields'&&<><div className="form-grid"><Field label="Field name"><input value={custom.name} onChange={e=>setCustom({...custom,name:e.target.value})}/></Field><Field label="Field type"><Select label="Field type" value={custom.type} options={['Text','Number','Date','Select','Multi-select','Checkbox']} onChange={v=>setCustom({...custom,type:v})}/></Field>{['Select','Multi-select'].includes(custom.type)&&<Field label="Options (comma separated)"><input value={custom.options} onChange={e=>setCustom({...custom,options:e.target.value})}/></Field>}</div><Btn kind="primary" disabled={!custom.name.trim()||settings.customFields.some(f=>f.name===custom.name.trim())} onClick={()=>{save({customFields:[...settings.customFields,{...custom,name:custom.name.trim(),options:custom.options.split(',').map(v=>v.trim()).filter(Boolean)}]});setCustom({name:'',type:'Text',options:''});}}><Plus size={15}/> Add field</Btn>{settings.customFields.map(f=><div className="settings-row" key={f.name}><span><b>{f.name}</b> · {f.type}</span><IconBtn label={'Remove '+f.name} onClick={()=>patch({customFields:settings.customFields.filter(x=>x.name!==f.name)})}><Trash2 size={16}/></IconBtn></div>)}</>}
 {tab==='Notifications'&&<>{toggle('inApp','Show in-app alerts')}{general('digest','Daily web notification time (India)','time')}<p className="muted">The daily summary appears in the notification bell.</p></>}
 {tab==='Roles and permissions'&&<>{toggle('teamRead','Members may view team leads read-only')}{toggle('memberOverride','Members may override reminder intervals')}{toggle('memberImport','Members may import spreadsheets')}<div className="table-scroll"><table className="standard-table"><thead><tr><th>Permission</th><th>Member</th><th>Manager</th><th>Admin</th></tr></thead><tbody>{[['Edit leads','Own','Team','All'],['Reassign leads','Request','Team','All'],['Delete leads','—','—','All'],['See audit trail','—','Team','All'],['Manage workspace','—','—','All']].map(r=><tr key={r[0]}>{r.map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></div></>}
 {tab==='Data'&&<><div className="toolbar"><Btn onClick={()=>actions.go('/import')}>Import history</Btn><Btn onClick={()=>actions.exportRows(leads)}>Export all accessible leads</Btn></div>{admin&&<><h3>Trash</h3>{deleted.length?deleted.map(l=><div className="settings-row" key={l.id}><span>{l.name} · {l.company}</span><Btn onClick={()=>{const {deletedAt,...old}=l;restore([old]);actions.notify('Lead restored');}}>Restore</Btn></div>):<p className="muted">No leads in Trash.</p>}</>}{actor().role!=='Member'&&<><h3>Audit log</h3><div className="form-grid"><Field label="User"><Select label="Audit user" value={auditFilter.user} options={[{value:'',label:'All users'},...s.users.map(u=>({value:u.id,label:u.name}))]} onChange={user=>setAuditFilter({...auditFilter,user})}/></Field><Field label="Lead ID"><input value={auditFilter.lead} onChange={e=>setAuditFilter({...auditFilter,lead:e.target.value})}/></Field><Field label="Date"><input type="date" value={auditFilter.date} onChange={e=>setAuditFilter({...auditFilter,date:e.target.value})}/></Field></div><div className="table-scroll"><table className="standard-table"><thead><tr><th>Date</th><th>User</th><th>Lead</th><th>Action</th><th>Change</th></tr></thead><tbody>{s.audit.filter(r=>(!r.lead||admin||leads.some(l=>l.id===r.lead))&&(!auditFilter.user||r.user===auditFilter.user)&&(!auditFilter.lead||r.lead.toLowerCase().includes(auditFilter.lead.toLowerCase()))&&(!auditFilter.date||dateKey(r.date)===auditFilter.date)).slice(0,300).map(r=><tr key={r.id}><td>{fmt(r.date,true)}</td><td>{nameFor(r.user,s.users)}</td><td>{r.lead||'—'}</td><td>{r.action}</td><td>{r.before||r.after?(r.before||'—')+' → '+(r.after||'—'):'—'}</td></tr>)}</tbody></table></div></>}</>}
 </fieldset></Panel></div></div>;
}
