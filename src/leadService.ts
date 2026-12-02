import {create} from 'zustand';
import {persist} from 'zustand/middleware';
import {sharedMode} from './supabaseClient';
import {canMutateCloud,queueCloudChange,requestRemoteUndo,showCloudIssue,type SharedState} from './cloudWorkspace';
import {compressSync,decompressSync,strFromU8,strToU8} from 'fflate';
import {seedLeads,settings,stages,users} from './seed';
import {at,dateKey,firstDue,isOpen,repeatDue,shift,status} from './reminderEngine';
import type {Activity,Audit,Classification,ImportRecord,Lead,Priority,Reminder,SavedView,Settings,Stage,User} from './types';
const uuid=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
export const priorities:Priority[]=['P1','P2','P3'];
export const classes:Classification[]=['MQL','SQL','WIN','LOST'];
export const phone=(s:string)=>{const digits=s.replace(/\D/g,'');return digits.length===10?'+91'+digits:digits?'+'+digits:'';};
const normalized=(s:string)=>s.trim().toLowerCase();
export const matches=(a:Partial<Lead>,b:Lead)=>Boolean((a.id&&a.id===b.id)||(a.email&&normalized(a.email)===normalized(b.email))||(a.phone&&phone(a.phone)===phone(b.phone))||(a.name&&a.company&&normalized(a.name)===normalized(b.name)&&normalized(a.company)===normalized(b.company)));
export const nameFor=(id:string,staff:User[])=>staff.find(u=>u.id===id)?.name||'Unassigned';
type Store={leads:Lead[];users:User[];stages:Stage[];settings:Settings;actor:string;theme:string;density:string;collapsed:boolean;audit:Audit[];views:SavedView[];imports:ImportRecord[];read:string[];sequence:number};
let writeDeferred=false;
let pendingWrite:string|undefined;
const readStorage=(key:string)=>{
 const stored=localStorage.getItem(key);
 if(!stored?.startsWith('z:'))return stored;
 return strFromU8(decompressSync(Uint8Array.from(atob(stored.slice(2)),c=>c.charCodeAt(0))));
};
function writeStorage(key:string,value:string){
 if(value.length<200_000){localStorage.setItem(key,value);return;}
 const compressed=compressSync(strToU8(value));
 let binary='';
 for(let i=0;i<compressed.length;i+=8192)binary+=String.fromCharCode(...compressed.subarray(i,i+8192));
 localStorage.setItem(key,'z:'+btoa(binary));
}
export const useLeadStore=create<Store>()(persist<Store>(()=>({leads:seedLeads,users,stages,settings,actor:'anita',theme:'light',density:'comfortable',collapsed:false,audit:[],views:[],imports:[],read:[],sequence:40}),{name:'leaddesk-workspace-v1',storage:{getItem:key=>{const v=readStorage(sharedMode?key+'-preferences':key);return v?JSON.parse(v):null;},setItem:(key,v)=>{if(sharedMode){const {theme,density,collapsed,read}=v.state;writeStorage(key+'-preferences',JSON.stringify({state:{theme,density,collapsed,read},version:0}));return;}
  if(writeDeferred){pendingWrite=key;return;}writeStorage(key,JSON.stringify(v));},removeItem:key=>localStorage.removeItem(key)}}));
export const state=useLeadStore.getState;
const writeState=useLeadStore.setState;
export const applyRemoteWorkspace=(snapshot:SharedState)=>writeState(snapshot);
const dispatchCloud=(before:Store)=>queueCloudChange(before,state,applyRemoteWorkspace);
export const set=(patch:Partial<Store>|((s:Store)=>Partial<Store>))=>{
 const before=state();
 const values=typeof patch==='function'?patch(before):patch;
 const share=sharedMode&&['leads','users','stages','settings','audit','views','imports'].some(k=>k in values);
 if(share&&!canMutateCloud())return;
 writeState(values);
 if(share&&!writeDeferred)dispatchCloud(before);
};
export function transaction(work:()=>void){
 const before=state();
 writeDeferred=true;
 try{
  work();
  if(sharedMode)dispatchCloud(before);
  if(pendingWrite)writeStorage(pendingWrite,JSON.stringify({state:state(),version:0}));
 }catch(error){
  writeState(before,true);
  throw error;
 }finally{writeDeferred=false;pendingWrite=undefined;}
}
export const actor=()=>state().users.find(u=>u.id===state().actor)!;
export const canView=(l:Lead,u=actor())=>u.role==='Admin'||l.owner===u.id||((u.role==='Manager'||state().settings.teamRead)&&((l.owner==='unassigned'&&u.role==='Manager')||state().users.find(p=>p.id===l.owner)?.team===u.team));
export const canEdit=(l:Lead,u=actor())=>u.role==='Admin'||l.owner===u.id||(u.role==='Manager'&&canView(l,u));
export const visible=(s:Store)=>s.leads.filter(l=>!l.deletedAt&&canView(l,s.users.find(u=>u.id===s.actor)!));
export const canExport=(l:Lead)=>actor().role==='Member'?l.owner===actor().id:canView(l);
export function events(lead:string,action:string,before?:unknown,after?:unknown):Audit{return {id:uuid(),lead,user:state().actor,date:now(),action,before:before===undefined?undefined:typeof before==='string'?before:JSON.stringify(before),after:after===undefined?undefined:typeof after==='string'?after:JSON.stringify(after)};}
export function audit(action:string,lead='',before?:unknown,after?:unknown){set(s=>({audit:[events(lead,action,before,after),...s.audit]}));}
function activity(type:Activity['type'],summary:string,extra:Partial<Activity>={}):Activity{return {id:uuid(),type,summary,date:now(),user:state().actor,...extra};}
function schedule(lead:Lead,dueAt:string,oldStatus?:Reminder['status'],replaceSource=false):Reminder[]{
 const reminders=[...lead.reminders];
 const index=reminders.findLastIndex(r=>['pending','missed'].includes(r.status));
 if(index>=0){if(oldStatus)reminders[index]={...reminders[index],status:oldStatus,completedAt:oldStatus==='done'?now():undefined};else if(reminders[index].dueAt===dueAt&&!replaceSource)return reminders;else reminders.splice(index,1);}
 return dueAt?[...reminders,{id:uuid(),lead:lead.id,dueAt,ruleSource:lead.interval===null?lead.priority:'manual',status:'pending',channel:'in-app'}]:reminders;
}
export function blankLead():Lead{
 const s=state(),date=now();
 return {id:'',name:'',company:'',designation:'',email:'',phone:'',source:s.settings.sources[0]||'',dateAdded:date,workLog:[],owner:s.actor,responsible:s.actor,priority:'P2',stage:s.stages[0].id,classification:'MQL',painPoint:'',expectedCycle:s.settings.expected,value:0,remarks:'',nextAction:'',nextFollowUp:firstDue('P2',s.settings),interval:null,updatedAt:date,updatedBy:s.actor,reason:'',tags:[],custom:{},activities:[],history:[],reminders:[],snoozes:0};
}
export function validation(lead:Lead){
 const missing:Record<string,string>={};
 if(!lead.name.trim())missing.name='Enter a lead name.';
 if(!lead.company.trim())missing.company='Enter a company.';
 if(!lead.owner)missing.owner='Choose an owner.';
 if(lead.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email))missing.email='Enter a valid email address.';
 if(lead.phone&&!/^\+\d{10,15}$/.test(phone(lead.phone)))missing.phone='Enter a valid contact number.';
 if(!Number.isFinite(lead.expectedCycle)||lead.expectedCycle<1)missing.expectedCycle='Enter at least one day.';
 if(isOpen(lead)&&!lead.nextAction.trim())missing.nextAction='Add the next action.';
 if(isOpen(lead)&&!lead.nextFollowUp)missing.nextFollowUp='Schedule the next follow-up.';
 if(!isOpen(lead)&&!lead.reason.trim())missing.reason='Enter a reason for this outcome.';
 for(const field of requiredFor(lead.stage))if(!lead[field as keyof Lead])missing[field]='Fill this field to move to the selected stage.';
 return missing;
}
export const requiredFor=(stage:number)=>state().stages.find(s=>s.id===stage)?.required??[];
function automate(lead:Lead,trigger:string,changes:Partial<Lead>={}):Lead{
 const s=state();let next=lead;
 for(const r of s.settings.automations.filter(a=>a.active&&a.trigger===trigger)){
   if(r.condition&&!Object.values(changes).some(v=>String(v)===r.condition)&&!s.stages.some(st=>st.name===r.condition&&st.id===next.stage))continue;
   if(r.action==='Create follow-up'&&Number(r.value)>0&&next.classification!=='LOST')next={...next,nextFollowUp:at(dateKey(shift(new Date(),Number(r.value))),s.settings.start).toISOString()};
   if(r.action==='Change priority'&&priorities.includes(r.value as Priority))next={...next,priority:r.value as Priority};
   if(r.action==='Assign to'&&s.users.some(u=>u.id===r.value&&u.active))next={...next,owner:r.value};
   if(r.action==='Add tag'&&r.value)next={...next,tags:[...new Set([...next.tags,r.value])]};
   if(r.action==='Notify user')next={...next,activities:[activity('Note','Automation notification',{mentions:[r.value||next.owner]}),...next.activities]};
 }
 return next;
}
export function createLead(input:Lead, options:{imported?:boolean;silent?:boolean}={}){
 const s=state(),date=now(),id=sharedMode?'pending-'+uuid():'LD-'+String(s.sequence+1).padStart(4,'0');
 let lead={...input,id,owner:actor().role==='Member'?s.actor:input.owner,phone:phone(input.phone),dateAdded:options.imported?input.dateAdded:date,updatedAt:date,updatedBy:s.actor,history:[{stage:input.stage,enteredAt:options.imported?input.dateAdded:date,movedBy:s.actor}],activities:[activity('Note',options.imported?'Lead imported':'Lead created'),...input.activities],closedAt:isOpen(input)?undefined:date};
 if(lead.owner==='unassigned'&&s.settings.autoAssign!=='Unassigned'){
   const candidates=s.users.filter(u=>u.active&&u.role==='Member');
   const chosen=s.settings.autoAssign==='Round robin'?candidates[s.sequence%candidates.length]:[...candidates].sort((a,b)=>s.leads.filter(l=>isOpen(l)&&l.owner===a.id).length-s.leads.filter(l=>isOpen(l)&&l.owner===b.id).length)[0];
   if(chosen)lead.owner=chosen.id;
 }
 if(lead.classification==='LOST')lead.nextFollowUp='';
 if(lead.classification==='WIN')lead.nextFollowUp=repeatDue(lead,s.settings);
 lead=automate(lead,'Lead created') as typeof lead;
 lead={...lead,reminders:schedule(lead,lead.nextFollowUp)};
 set(prev=>({sequence:prev.sequence+1,leads:[lead,...prev.leads],audit:[events(id,'Create'),...prev.audit]}));
 return lead;
}
const internal=['id','dateAdded','workLog','history','activities','reminders','deletedAt','updatedAt','updatedBy','snoozes','closedAt'];
export function updateLead(id:string,patch:Partial<Lead>,extra?:{note?:string;activity?:Activity;reminderStatus?:Reminder['status'];work?:string;moveFollowups?:boolean;snooze?:boolean}){
 const s=state(),previous=s.leads.find(l=>l.id===id);
 if(!previous||previous.deletedAt||!canEdit(previous))return;
 const safe=Object.fromEntries(Object.entries(patch).filter(([k])=>!internal.includes(k))) as Partial<Lead>;
 if(safe.phone!==undefined)safe.phone=phone(safe.phone);
 if(actor().role==='Member'){
   delete safe.owner;delete safe.responsible;
   if(!s.settings.memberOverride)delete safe.interval;
 }
 const changes=Object.entries(safe).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(previous[k as keyof Lead]));
 if(!changes.length&&!extra)return previous;
 let lead:Lead={...previous,...safe,updatedAt:now(),updatedBy:s.actor};
 const records:Audit[]=changes.map(([k,v])=>events(id,k,previous[k as keyof Lead],v));
 const added:Activity[]=[];
 if(lead.stage!==previous.stage){
   lead.history=[...previous.history.map((h,i)=>i===previous.history.length-1?{...h,leftAt:lead.updatedAt}:h),{stage:lead.stage,enteredAt:lead.updatedAt,movedBy:s.actor}];
   lead.nextFollowUp=safe.nextFollowUp??repeatDue(lead,s.settings);
   const stageName=(st:number)=>s.stages.find(x=>x.id===st)?.name||String(st);
   added.push(activity('Stage change',stageName(previous.stage)+' → '+stageName(lead.stage)+(extra?.note?' · '+extra.note:'')));
   lead=automate(lead,'Stage changed',safe);
 }
 if(lead.classification!==previous.classification){
   lead.closedAt=isOpen(lead)?undefined:lead.updatedAt;
   if(lead.classification==='LOST')lead.nextFollowUp='';
   else if(lead.classification==='WIN'||!isOpen(previous))lead.nextFollowUp=safe.nextFollowUp||repeatDue(lead,s.settings);
   lead=automate(lead,'Classification changed',safe);
 }
 if(changes.length)lead=automate(lead,'Field changed',safe);
 if(lead.owner!==previous.owner&&extra?.note)lead.remarks=extra.note;
 if(changes.some(([k])=>k!=='stage'))added.push(activity('Field change',changes.filter(([k])=>k!=='stage').map(([k,v])=>k==='owner'?'Owner changed '+nameFor(previous.owner,s.users)+' → '+nameFor(String(v),s.users):k+': '+String(previous[k as keyof Lead]??'—')+' → '+String(v??'—')).join(' · ')+(extra?.note?' · '+extra.note:''),lead.owner!==previous.owner?{mentions:[lead.owner]}:{}));
 if(extra?.activity){added.unshift(extra.activity);records.push(events(id,extra.activity.type,undefined,extra.activity.summary));}
 if(extra?.work){lead.workLog=[...previous.workLog,{date:lead.updatedAt,user:s.actor,note:extra.work,stage:lead.stage}];added.unshift(activity('Note','Work update: '+extra.work));records.push(events(id,'Work log',undefined,extra.work));}
 if(extra?.snooze)lead.snoozes=previous.snoozes+1;
 if(extra?.reminderStatus||lead.nextFollowUp!==previous.nextFollowUp||lead.priority!==previous.priority||lead.interval!==previous.interval)lead.reminders=schedule(lead,lead.nextFollowUp,extra?.reminderStatus,true);
 lead.activities=[...added,...lead.activities];
 set(v=>({leads:v.leads.map(l=>l.id===id?lead:l),audit:[...records,...v.audit]}));return lead;
}
export function logActivity(id:string,type:Activity['type'],summary:string,extra:Partial<Activity>={},patch:Partial<Lead>={}){
 return updateLead(id,patch,{activity:activity(type,summary,extra)});
}
export function workUpdate(id:string,note:string){return updateLead(id,{},{work:note});}
export function finishReminder(lead:Lead,outcome:string,due=repeatDue(lead,state().settings)){
 return updateLead(lead.id,{nextFollowUp:due},{activity:activity('Reminder done',outcome,{outcome}),reminderStatus:'done'});
}
export function snooze(lead:Lead,due:string){
 return updateLead(lead.id,{nextFollowUp:due},{activity:activity('Reminder snoozed','Snoozed follow-up until '+dateKey(due)),reminderStatus:'snoozed',snooze:true});
}
export function refreshReminders(){
 if(sharedMode)return;
 const s=state();
 const current=new Date(),today=dateKey(current);
 const leads=s.leads.map(l=>{
   if(l.deletedAt||!l.nextFollowUp)return l;
   const key=dateKey(l.nextFollowUp),end=at(key,s.settings.end);
   if(key>today||current<end||!l.reminders.some(r=>r.status==='pending'))return l;
   const changed=automate({...l,reminders:l.reminders.map(r=>({...r,status:r.status==='pending'?'missed':r.status}))},'Follow-up missed');
   return changed.nextFollowUp!==l.nextFollowUp?{...changed,reminders:schedule(changed,changed.nextFollowUp)}:changed;
 });
 if(leads.some((l,i)=>l!==s.leads[i]))set({leads});
}
export function trash(list:Lead[]){if(actor().role!=='Admin')return; const ids=new Set(list.map(l=>l.id));set(s=>({leads:s.leads.map(l=>ids.has(l.id)?{...l,deletedAt:now()}:l),audit:[...list.map(l=>events(l.id,'Delete')),...s.audit]}));}
export function restore(list:Lead[]){
 if(sharedMode&&list.some(previous=>{
  const latest=state().leads.find(l=>l.id===previous.id);
  return !latest||!(latest.version===Number(previous.version)+1||latest.deletedAt&&latest.version===previous.version);
 })){
  showCloudIssue('This lead changed after the action. Review its latest state before retrying.');
  return;
 }
 const lookup=new Map(list.map(l=>[l.id,l]));set(s=>({leads:s.leads.map(l=>lookup.get(l.id)??l),audit:[...list.map(l=>events(l.id,'Restore')),...s.audit]}));}
export function undoImport(record:ImportRecord){if(record.undone||+new Date()-+new Date(record.date)>86400000||!['Admin','Manager'].includes(actor().role)&&!state().settings.memberImport)return;if(sharedMode){requestRemoteUndo(record.id);set(s=>({imports:s.imports.map(r=>r.id===record.id?{...r,undone:true}:r)}));return;}const ids=new Set(record.created),prior=new Map(record.updated.map(l=>[l.id,l]));set(s=>({leads:s.leads.filter(l=>!ids.has(l.id)).map(l=>prior.get(l.id)??l),imports:s.imports.map(r=>r.id===record.id?{...r,undone:true}:r)}));audit('Undo import','',record.file);}
export const upcoming=(leads:Lead[])=>leads.filter(l=>l.nextFollowUp&&['Overdue','Due today'].includes(status(l)));
