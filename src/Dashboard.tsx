import {Activity,CalendarClock,CalendarDays,Check,ChevronRight,Clock3,Phone,Plus,TriangleAlert,Users} from 'lucide-react';
import {useState} from 'react';
import {Avatar,Btn,EmptyState,IconBtn,KpiTile,Panel,PriorityBadge,Select} from './ui';
import {canEdit,useLeadStore} from './leadService';
import {daysBetween,halfLife,isOpen,sorted,status} from './reminderEngine';
import type {Filters,Lead} from './types';

type Props = {
 leads:Lead[];
 open:(lead:Lead)=>void;
 filter:(filters:Filters)=>void;
 log:(lead:Lead)=>void;
 snooze:(lead:Lead)=>void;
 done:(lead:Lead)=>void;
 add:()=>void;
 go:(path:string)=>void;
};

export function Dashboard({leads,open,filter,log,snooze,done,add,go}:Props){
 const {stages,settings,users,actor}=useLeadStore();
 const user=users.find(person=>person.id===actor)!;
 const [scope,setScope]=useState(user.role==='Member'?'My leads':'My team');
 const teamIds=new Set(users.filter(person=>person.team===user.team).map(person=>person.id));
 const active=leads.filter(lead=>isOpen(lead)&&(
  scope==='Everyone'||(scope==='My leads'?lead.owner===actor:lead.owner==='unassigned'||teamIds.has(lead.owner))
 ));
 const overdue=active.filter(lead=>status(lead)==='Overdue');
 const due=active.filter(lead=>status(lead)==='Due today');
 const atRisk=active.filter(lead=>halfLife(lead,stages)||daysBetween(lead.updatedAt)>=settings.silence);
 const unassigned=active.filter(lead=>lead.owner==='unassigned').length;
 const overdueP1=overdue.filter(lead=>lead.priority==='P1').length;
 const reason=(lead:Lead)=>{
  const timing=status(lead);
  if(timing==='Overdue'){
   const days=daysBetween(lead.nextFollowUp);
   return {rank:lead.priority==='P1'?1:2,label:days?'Overdue '+days+'d':'Overdue',tone:'overdue',Icon:Clock3};
  }
  if(timing==='Due today')return {rank:3,label:'Due today',tone:'today',Icon:CalendarClock};
  if(halfLife(lead,stages))return {rank:4,label:'Past half-life',tone:'half',Icon:TriangleAlert};
  const silence=daysBetween(lead.updatedAt);
  if(silence>=settings.silence)return {rank:5,label:'No update in '+silence+'d',tone:'silent',Icon:Activity};
  return null;
 };
 const attention=sorted(active).flatMap(lead=>{
  const issue=reason(lead);
  return issue?[{lead,issue}]:[];
 }).sort((a,b)=>a.issue.rank-b.issue.rank);
 const dateTitle=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format();
 const view=(quick:string)=>filter({quick,scope});
 const scopes=user.role==='Admin'?['My leads','My team','Everyone']:['My leads','My team'];

 return <div className="dashboard dashboard-focus">
  <header className="dashboard-heading">
   <div>
    <div className="date-line"><CalendarDays size={17}/>{dateTitle}</div>
    <h1>Sales dashboard</h1>
   </div>
   <div className="page-actions">
    <span className="scope"><Users size={17}/><Select label="Dashboard scope" value={scope} onChange={setScope} options={scopes}/></span>
    <Btn kind="primary" onClick={add}><Plus size={18}/> New lead</Btn>
   </div>
  </header>
  <div className="kpi-grid" aria-label="Follow-up priorities">
   <KpiTile icon={<TriangleAlert size={20}/>} tone="red" label="Overdue follow-ups" value={overdue.length} foot={overdueP1+' high-priority overdue'} onClick={()=>view('Overdue')}/>
   <KpiTile icon={<CalendarClock size={20}/>} tone="amber" label="Due today" value={due.length} foot="Follow-ups scheduled today" onClick={()=>view('Due today')}/>
   <KpiTile icon={<Activity size={20}/>} label="At-risk leads" value={atRisk.length} foot="Past half-life or awaiting an update" onClick={()=>view('At risk')}/>
  </div>
  <Panel title="Needs attention" className="attention" action={<button className="text-btn" onClick={()=>go('/follow-ups')}>Follow-up inbox</button>}>
   {attention.length?<>
    <div className="attention-table">
     <div className="attention-labels"><span>Lead</span><span>Next action</span><span>Owner</span><span>Reason</span><span>Actions</span></div>
     {attention.slice(0,6).map(({lead,issue})=>{
      const stage=stages.find(item=>item.id===lead.stage)?.name;
      const editable=canEdit(lead);
      return <div className="attention-row" key={lead.id}>
       <div className="attention-person"><PriorityBadge value={lead.priority}/><button onClick={()=>open(lead)}><strong>{lead.name}</strong><small>{lead.company}</small></button></div>
       <div className="attention-next"><strong title={lead.nextAction}>{lead.nextAction||'No next action'}</strong>{stage&&<small>{stage}</small>}</div>
       <span className="attention-owner"><Avatar id={lead.owner} size={30} named/></span>
       <span className={'reason '+issue.tone}><issue.Icon size={15}/>{issue.label}</span>
       <div className="row-icons">
        {editable&&<IconBtn label={'Log call with '+lead.name} onClick={()=>log(lead)}><Phone size={16}/></IconBtn>}
        {editable&&lead.nextFollowUp&&<>
         <IconBtn label={'Snooze '+lead.name} onClick={()=>snooze(lead)}><Clock3 size={17}/></IconBtn>
         <IconBtn label={'Complete follow-up for '+lead.name} onClick={()=>done(lead)}><Check size={18}/></IconBtn>
        </>}
        <IconBtn label={'Open '+lead.name} onClick={()=>open(lead)}><ChevronRight size={20}/></IconBtn>
       </div>
      </div>;
     })}
    </div>
    <footer className="panel-foot"><span>Showing {Math.min(attention.length,6)} of {attention.length} leads</span><button className="text-btn" onClick={()=>view('Needs attention')}>View all attention items</button></footer>
   </>:<EmptyState text="You’re caught up for now."/>}
  </Panel>
  {user.role!=='Member'&&unassigned>0&&<div className="pinned-note dashboard-queue"><Users size={18}/><span><strong>{unassigned} unassigned {unassigned===1?'lead':'leads'}</strong></span><button className="text-btn" onClick={()=>filter({quick:'Unassigned',open:'yes',scope})}>Review unassigned</button></div>}
 </div>;
}
