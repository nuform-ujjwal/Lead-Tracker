import {create} from 'zustand';
import {supabase} from './supabaseClient';
import type {Activity,Audit,ImportRecord,Lead,SavedView,Settings,Stage,User,WorkLogEntry} from './types';

export type SharedState={actor:string;leads:Lead[];users:User[];settings:Settings;stages:Stage[];audit:Audit[];views:SavedView[];imports:ImportRecord[]};
type WorkspaceSnapshot=SharedState&{configRevision:number};
type LeadChange={op:'create'|'update'|'delete'|'restore';id:string;version?:number;fields?:Record<string,unknown>;due?:string;dateAdded?:string;activities?:Activity[];work?:WorkLogEntry[]};
type Changes={requestId:string;leads:LeadChange[];config?:{revision:number;settings:Settings;stages:Stage[]};members?:{id:string;role:string;active:boolean}[];views?:SavedView[];import?:{id:string;file:string;skipped:number};undoImport?:string;exports?:string[]};
export const useCloudStatus=create<{busy:boolean;issue:string}>(()=>({busy:false,issue:''}));
const phase=useCloudStatus.setState;
const editableFields=['name','company','designation','email','phone','source','owner','responsible','priority','stage','classification','painPoint','expectedCycle','value','remarks','nextAction','interval','reason','tags','custom','requirements'] as const;
const different=(a:unknown,b:unknown)=>JSON.stringify(a)!==JSON.stringify(b);
let canonical:WorkspaceSnapshot|undefined;
let aliases:Record<string,string>={};
let pending:{before:SharedState;getAfter:()=>SharedState;apply:(snapshot:SharedState)=>void}|undefined;
let undoId:string|undefined;
let session=0;
let writes=0;
let refreshSequence=0;

export function resetCloud(){
 session++;writes++;refreshSequence++;
 canonical=undefined;aliases={};pending=undefined;undoId=undefined;
 phase({busy:false,issue:''});
}
export function expectedLeadId(id:string){return aliases[id]||id;}
export function requestRemoteUndo(id:string){undoId=id;}
export const clearCloudIssue=()=>phase({issue:''});
export const showCloudIssue=(issue:string)=>phase({issue});
export function canMutateCloud(){return !supabase||!useCloudStatus.getState().busy||Boolean(pending);}

function buildingChanges(before:SharedState,after:SharedState,version:number,undo?:string):Changes {
 const byId=new Map(before.leads.map(l=>[l.id,l]));
 const leads:LeadChange[]=[];
 for(const l of after.leads){
  const old=byId.get(l.id);
  if(l===old)continue;
  const op=!old?'create':l.deletedAt&&!old.deletedAt?'delete':!l.deletedAt&&old.deletedAt?'restore':'update';
  const fields=Object.fromEntries(editableFields.filter(k=>!old||different(old[k],l[k])).map(k=>[k,l[k]??null]));
  const previousActivity=new Set(old?.activities.map(a=>a.id));
  const activities=l.activities.filter(a=>!previousActivity.has(a.id));
  const work=l.workLog.slice(old?.workLog.length||0);
  const due=old?.nextFollowUp!==l.nextFollowUp?l.nextFollowUp:undefined;
  if(op==='update'&&due===undefined&&!activities.length&&!work.length&&!Object.keys(fields).length)continue;
  leads.push({op,id:l.id,version:old?.version,fields,due,activities,work,...(!old?{dateAdded:l.dateAdded}:{})});
 }
 const newImport=after.imports.find(i=>!before.imports.some(j=>i.id===j.id));
 const oldUsers=new Map(before.users.map(u=>[u.id,u]));
 const members=after.users.filter(u=>oldUsers.has(u.id)&&different(oldUsers.get(u.id),u)).map(({id,role,active})=>({id,role,active}));
 const views=after.views.filter(v=>!before.views.some(old=>old.id===v.id));
 const oldAudit=new Set(before.audit.map(a=>a.id));
 const exports=after.audit.filter(a=>a.action.startsWith('Export')&&!oldAudit.has(a.id)).map(a=>a.after||a.action);
 const config=different(before.settings,after.settings)||different(before.stages,after.stages)?{settings:after.settings,stages:after.stages,revision:version}:undefined;
 return {requestId:crypto.randomUUID(),leads:undo?[]:leads,config,...(members.length?{members}:{}),...(views.length?{views}:{}),...(exports.length?{exports}:{}),...(newImport?{import:{id:newImport.id,file:newImport.file,skipped:newImport.skipped}}:{}),...(undo?{undoImport:undo}:{})};
}

export async function reloadCloud(apply:(snapshot:SharedState)=>void,force=false){
 if(!supabase||(!force&&useCloudStatus.getState().busy))return;
 const active=session,revision=writes,refresh=++refreshSequence;
 const {data,error}=await supabase.rpc('leaddesk_workspace');
 if(active!==session||refresh!==refreshSequence||!force&&revision!==writes)return;
 if(error)throw error;
 const {configRevision,...snapshot}=data as WorkspaceSnapshot;
 canonical={...snapshot,configRevision};
 apply(snapshot);
}

export function queueCloudChange(before:SharedState,getAfter:()=>SharedState,apply:(s:SharedState)=>void){
 const client=supabase;
 if(!client||!canonical||before.actor!==canonical.actor)return;
 if(pending)return;
 pending={before,getAfter,apply};
 const active=session;
 writes++;
 phase({busy:true,issue:''});
 queueMicrotask(async()=>{
  if(active!==session||!pending)return;
  const change=pending;
  pending=undefined;
  const undo=undoId;
  undoId=undefined;
  const baseline=canonical!;
  const payload=buildingChanges(change.before,change.getAfter(),baseline.configRevision,undo);
  if(!payload.leads.length&&!payload.config&&!payload.members&&!payload.views&&!payload.import&&!payload.undoImport&&!payload.exports){phase({busy:false});return;}
  try{
   let result=await client.rpc('leaddesk_apply',{batch:payload});
   if(!result.status||result.status>=500)result=await client.rpc('leaddesk_apply',{batch:payload});
   if(active!==session)return;
   if(result.error)throw result.error;
   aliases={...aliases,...((result.data as {ids?:Record<string,string>}).ids||{})};
   await reloadCloud(change.apply,true);
  }catch(error){
   if(active!==session)return;
   const detail=typeof error==='object'&&error&&'message'in error?String(error.message):'Check your connection and try again.';
   const {configRevision:_,...last}=baseline;
   change.apply(last);
   phase({issue:'Could not confirm this change. '+detail});
   try{await reloadCloud(change.apply,true);}catch{/* Keep the confirmed snapshot available. */}
  }finally{
   if(active===session)phase({busy:false});
  }
 });
}
