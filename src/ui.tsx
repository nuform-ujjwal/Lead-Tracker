import {ArrowDownRight,ArrowUpRight,CalendarDays,Check,ChevronDown,Clock3,Inbox,Plus,X} from 'lucide-react';
import {useEffect,useRef,type ButtonHTMLAttributes,type ReactNode} from 'react';
import {nameFor,useLeadStore} from './leadService';
import {daysBetween,fmt,status,timeLabel} from './reminderEngine';
import type {Lead,Priority} from './types';
export const rupee=(value:number)=>'₹'+new Intl.NumberFormat('en-IN',{maximumFractionDigits:0}).format(value);
export const compactMoney=(v:number)=>v>=1e7?'₹'+Number((v/1e7).toFixed(2))+'Cr':v>=1e5?'₹'+Number((v/1e5).toFixed(2))+'L':v>=1e3?'₹'+Number((v/1e3).toFixed(1))+'K':rupee(v);
export function Btn({className='',kind='',...props}:ButtonHTMLAttributes<HTMLButtonElement>&{kind?:string}){return <button type="button" className={'btn '+kind+' '+className} {...props}/>;}
export function IconBtn({label,children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{label:string}){return <button type="button" className="icon-btn" title={label} aria-label={label} {...props}>{children}</button>;}
export function PriorityBadge({value}:{value:Priority}){return <span className={'pill '+value.toLowerCase()}><i/>{value}</span>;}
export function ClassificationTag({value}:{value:string}){return <span className={'pill '+value.toLowerCase()}>{value}</span>;}
export function Avatar({id,named=false,size=29}:{id:string;named?:boolean;size?:number}){
 const people=useLeadStore(s=>s.users),name=nameFor(id,people),user=people.find(p=>p.id===id);
 return <span className="avatar-wrap" title={name}><span className={'avatar '+(user?.color||'neutral')} style={{width:size,height:size,fontSize:size*.36}}>{user?name.split(' ').slice(0,2).map(n=>n[0]).join(''):'?'}</span>{named&&<span>{name}</span>}</span>;
}
export function FollowUpChip({lead,compact=false}:{lead:Lead;compact?:boolean}){
 const st=status(lead);
 return <span title={fmt(lead.nextFollowUp,true)} className={'followup '+st.toLowerCase().replace(' ','-')}>{st==='None'?'—':<>{st==='Upcoming'?<CalendarDays size={13}/>:<Clock3 size={13}/>} {st==='Overdue'?('Overdue '+daysBetween(lead.nextFollowUp)+'d'):st==='Due today'?(compact?'Today':'Today, '+timeLabel(lead.nextFollowUp)):fmt(lead.nextFollowUp)}</>}</span>;
}
export function StageProgress({stage,mini=false}:{stage:number;mini?:boolean}){
 const stages=useLeadStore(s=>s.stages),index=stages.findIndex(s=>s.id===stage);
 return <span className="stage-progress"><span>{!mini&&<b>{index+1}/{stages.length} </b>}{stages[index]?.name}</span>{!mini&&<span className="stage-ticks">{stages.map((s,i)=><i key={s.id} className={i<=index?'filled':''}/>)}</span>}</span>;
}
export function CycleBar({lead}:{lead:Lead}){
 const days=daysBetween(lead.dateAdded),percent=Math.max(0,Math.floor(days/lead.expectedCycle*100));
 return <div className="cycle" title={days+' of '+lead.expectedCycle+' days'}><div><i style={{width:Math.min(100,percent)+'%'}}/><b/></div><span>{percent}%</span></div>;
}
export function PageTitle({title,subtitle,actions}:{title:string;subtitle?:string;actions?:ReactNode}){return <header className="page-title"><div><h1>{title}</h1>{subtitle&&<p>{subtitle}</p>}</div>{actions&&<div className="page-actions">{actions}</div>}</header>;}
export function Panel({title,sub,action,children,className=''}:{title:string;sub?:string;action?:ReactNode;children:ReactNode;className?:string}){return <section className={'panel '+className}><header className="panel-head"><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div>{action}</header>{children}</section>;}
export function EmptyState({text,action,onAction}:{text:string;action?:string;onAction?:()=>void}){return <div className="empty"><span><Inbox size={22}/></span><p>{text}</p>{action&&<Btn onClick={onAction}>{action}</Btn>}</div>;}
export function Modal({title,subtitle,children,close,wide=false}:{title:string;subtitle?:string;children:ReactNode;close:()=>void;wide?:boolean}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const dialog=ref.current;dialog?.showModal();return()=>dialog?.close();},[]);
 return <dialog ref={ref} className={'modal '+(wide?'wide':'')} onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}} aria-label={title}><div className="modal-inner"><header className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><IconBtn label="Close dialog" onClick={close}><X size={18}/></IconBtn></header>{children}</div></dialog>;
}
export function Select({value,onChange,options,label,disabled=false}:{value:string|number;onChange:(v:string)=>void;options:(string|{value:string|number;label:string})[];label:string;disabled?:boolean}){
 return <span className="select-wrap"><select aria-label={label} value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}>{options.map(o=>typeof o==='string'?<option key={o}>{o}</option>:<option key={o.value} value={o.value}>{o.label}</option>)}</select><ChevronDown size={14}/></span>;
}
export function Field({label,error,children}:{label:string;error?:string;children:ReactNode}){return <label className="field"><span>{label}</span>{children}{error&&<small className="error">{error}</small>}</label>;}
export function KpiTile({icon,label,value,foot,tone='',onClick}:{icon:ReactNode;label:string;value:string|number;foot:string;tone?:string;onClick:()=>void}){
 return <button className="kpi" onClick={onClick}><span className={'kpi-icon '+tone}>{icon}</span><span className="kpi-arrow"><ArrowUpRight size={15}/></span><span className="kpi-label">{label}</span><strong>{value}</strong><small>{foot}</small></button>;
}
export function Toast({message,undo,dismiss}:{message:string;undo?:()=>void;dismiss:()=>void}){return <div className="toast" role="status"><span className="toast-check"><Check size={15}/></span><span>{message}</span>{undo&&<Btn onClick={undo}>Undo</Btn>}<IconBtn label="Dismiss notification" onClick={dismiss}><X size={16}/></IconBtn></div>;}
export const AddIcon=()=> <Plus size={17}/>;
export const GrowthIcon=()=> <ArrowDownRight size={14}/>;
