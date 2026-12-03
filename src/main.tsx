import {Activity,ArrowDownToLine,ArrowUpRight,Bell,CalendarClock,CalendarDays,ChartNoAxesCombined,Check,ChevronDown,ChevronRight,ChevronsUpDown,Clock3,Columns3,Command,Database,Filter,House,LayoutDashboard,Layers3,List,Menu,MessageSquareText,Moon,PanelLeftClose,PanelLeftOpen,Plus,Search,Settings2,Sun,Table2,Users,UsersRound,X} from 'lucide-react';
import {useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Dashboard} from './Dashboard';
import {Leads,defaultColumns,columnNames,filtered,type LeadActions} from './Leads';
import {LeadDetail,LeadForm} from './LeadDetail';
import {Pipeline,FollowUps,Calendar} from './Workflow';
import {ImportScreen} from './Import';
import {Reports,SettingsScreen,Team} from './Admin';
import {actor,audit,canEdit,classes,finishReminder,logActivity,nameFor,priorities,refreshReminders,requiredFor,restore,set,snooze,state,trash,updateLead,useLeadStore,visible} from './leadService';
import {at,dateInput,dateKey,daysBetween,fmt,fromInput,halfLife,isOpen,repeatDue,shift,sorted,status} from './reminderEngine';
import {Avatar,Btn,EmptyState,Field,FollowUpChip,IconBtn,Modal,PriorityBadge,Select,Toast} from './ui';
import {exportLeads} from './spreadsheet';
import type {ActivityType,Filters,Lead} from './types';
import {ChangePassword,SharedWorkspaceStatus,WorkspaceGate,signOut} from './WorkspaceGate';
import {expectedLeadId} from './cloudWorkspace';
import {sharedMode} from './supabaseClient';
import {uploadAttachments} from './attachments';
import {dailyDigest} from './dailyDigest';
import './styles.css';
const nav=[
 {path:'/dashboard',label:'Dashboard',icon:LayoutDashboard},{path:'/leads',label:'Leads',icon:UsersRound},{path:'/pipeline',label:'Pipeline',icon:Columns3},{path:'/follow-ups',label:'Follow-ups',icon:Clock3},{path:'/calendar',label:'Calendar',icon:CalendarDays},{path:'/reports',label:'Reports',icon:ChartNoAxesCombined},{path:'/import',label:'Import / Export',icon:ArrowDownToLine},{path:'/team',label:'Team',icon:Users},{path:'/settings',label:'Settings',icon:Settings2}
];
const standalone=location.protocol==='file:'||import.meta.env.VITE_LEADDESK_MODE==='demo';
function route(){const p=(standalone?location.hash.slice(1):location.pathname).replace(/\/$/,'');return p===''?'/dashboard':p;}
type Dialog={kind:string;lead?:Lead;items?:Lead[];patch?:Partial<Lead>;type?:string;columns?:string[];undo?:boolean};
function App(){
 const data=useLeadStore(),user=data.users.find(u=>u.id===data.actor)!,leads=visible(data);
 const initial=route(),[page,setPage]=useState(initial.startsWith('/leads/')?'/leads':initial),[detail,setDetail]=useState(initial.startsWith('/leads/')?initial.split('/')[2]:''),[full,setFull]=useState(initial.startsWith('/leads/')),[form,setForm]=useState<Lead|string|null>(null),[filters,setFilters]=useState<Filters>({}),[dialog,setDialog]=useState<Dialog|null>(null),[popover,setPopover]=useState(''),[query,setQuery]=useState(''),[toast,setToast]=useState<{message:string;undo?:()=>void}|null>(null);
 const [mobileSidebar,setMobileSidebar]=useState(false);
 const sidebarTrigger=useRef<HTMLButtonElement|null>(null),sidebarClose=useRef<HTMLButtonElement|null>(null);
 const openMobileSidebar=(trigger:HTMLButtonElement)=>{
  sidebarTrigger.current=trigger;
  setPopover('');
  setMobileSidebar(true);
 };
 const closeMobileSidebar=useCallback(()=>{
  setMobileSidebar(false);
  requestAnimationFrame(()=>sidebarTrigger.current?.focus());
 },[]);
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),previousPage=useRef(page), searchRef=useRef<HTMLInputElement>(null);
 const [,setTick]=useState(0);
 const notify=useCallback((message:string,undo?:()=>void)=>{if(timer.current)clearTimeout(timer.current);setToast({message,undo});timer.current=setTimeout(()=>setToast(null),undo?8000:4000);},[]);
 const pathState=(path:string,replace=false,background?:string,fullPage=false)=>history[replace?'replaceState':'pushState']({background,fullPage},'',standalone?'#'+path:path);
 function go(path:string,keepFilters=false){if(!keepFilters&&path==='/leads')setFilters({});setPage(path);setDetail('');setFull(false);setPopover('');setMobileSidebar(false);setForm(null);pathState(path);window.scrollTo(0,0);}
 const open=(lead:Lead)=>{
  previousPage.current=page;setDetail(lead.id);setFull(false);setPopover('');setForm(null);pathState('/leads/'+lead.id,false,page);
 };
 const closeLead=()=>{const dest=full?'/leads':previousPage.current;setFull(false);setDetail('');pathState(dest,true);setPage(dest);};
 const filter=(f:Filters)=>{setFilters(f);go('/leads',true);};
 const add=(draft=false)=>{setPopover('');setMobileSidebar(false);setForm(draft?'draft':'new');};
 useEffect(()=>{document.documentElement.dataset.theme=data.theme;document.documentElement.dataset.density=data.density;},[data.theme,data.density]);
 useEffect(()=>{
  if(standalone?!location.hash:location.pathname==='/')pathState('/dashboard',true);
  const pop=()=>{const current=route(),isDetail=current.startsWith('/leads/');setDetail(isDetail?current.split('/')[2]:'');setFull(isDetail&&(history.state?.fullPage===true||!history.state?.background));setPage(isDetail?history.state?.background||'/leads':current);previousPage.current=history.state?.background||'/leads';setForm(null);setDialog(null);setMobileSidebar(false);};
  const key=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setMobileSidebar(false);setQuery('');setPopover('search');}if(e.key==='Escape')setPopover('');};
  window.addEventListener('popstate',pop);window.addEventListener('keydown',key);
  const sync=()=>{refreshReminders();setTick(i=>i+1);};sync();const interval=setInterval(sync,60_000);
  return()=>{window.removeEventListener('popstate',pop);window.removeEventListener('keydown',key);clearInterval(interval);};
 },[]);
 useEffect(()=>{if(popover==='search')searchRef.current?.focus();},[popover]);
 useEffect(()=>{
  if(!mobileSidebar)return;
  sidebarClose.current?.focus();
  const desktop=window.matchMedia('(min-width: 768px)');
  const resize=()=>{if(desktop.matches)setMobileSidebar(false);};
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')closeMobileSidebar();};
  desktop.addEventListener('change',resize);
  window.addEventListener('keydown',escape);
  return()=>{desktop.removeEventListener('change',resize);window.removeEventListener('keydown',escape);};
 },[mobileSidebar,closeMobileSidebar]);
 const due=leads.filter(l=>isOpen(l)&&status(l)==='Due today'),overdue=leads.filter(l=>isOpen(l)&&status(l)==='Overdue');
 const attention=sorted(leads.filter(l=>l.nextFollowUp&&['Overdue','Due today'].includes(status(l))));
 const notices=attention.map(l=>({id:l.id+l.nextFollowUp,l,text:status(l)==='Overdue'?l.nextAction:'Follow-up due today',date:l.nextFollowUp}));
 for(const l of leads){
  if(halfLife(l,data.stages)&&[l.owner,l.responsible].includes(user.id))notices.push({id:l.id+'half'+l.expectedCycle,l,text:'Half-life reached · '+daysBetween(l.dateAdded)+' of '+l.expectedCycle+' days used · '+(data.stages.find(s=>s.id===l.stage)?.name||''),date:l.updatedAt});
  if(isOpen(l)&&l.owner===user.id&&daysBetween(l.updatedAt)>=data.settings.silence)notices.push({id:l.id+'silent'+l.updatedAt,l,text:'No update in '+daysBetween(l.updatedAt)+' days',date:l.updatedAt});
  const recipient=l.priority==='P1'?user.id===l.responsible||user.role==='Manager':l.priority==='P2'?user.role==='Manager':user.id===l.owner;
  if(l.nextFollowUp&&status(l)==='Overdue'&&recipient&&daysBetween(l.nextFollowUp)>=data.settings.rules[l.priority].escalate)notices.push({id:l.id+'escalate'+l.nextFollowUp,l,text:'Escalation · '+daysBetween(l.nextFollowUp)+' days overdue',date:l.nextFollowUp});
  if(l.priority==='P1'&&user.role==='Manager'&&l.snoozes>=data.settings.snoozeLimit)notices.push({id:l.id+'snoozes'+l.snoozes,l,text:'P1 follow-up snoozed '+l.snoozes+' times',date:l.updatedAt});
  for(const a of l.activities)if(a.mentions?.includes(user.id))notices.push({id:a.id,l,text:a.summary,date:a.date});
 }
 const digest=dailyDigest(leads,user,data.stages,data.settings);
 const digestId=digest?.id;
 useEffect(()=>{
  if(!digestId)return;
  const key='leaddesk-last-digest-'+user.id;
  try{
   if(localStorage.getItem(key)===digestId)return;
   localStorage.setItem(key,digestId);
  }catch{return;}
  notify('Your daily follow-up summary is ready');
 },[digestId,user.id,notify]);
 const digestUnread=digestId&&!data.read.includes(digestId);
 const unread=data.settings.inApp?notices.filter(n=>!data.read.includes(n.id)).length+(digestUnread?1:0):0;
 const markRead=(id:string)=>set(s=>({read:[...new Set([...s.read,id])]}));
 const actualDetail=expectedLeadId(detail);
 useEffect(()=>{if(actualDetail!==detail){setDetail(actualDetail);pathState('/leads/'+actualDetail,true,page,full);}},[actualDetail,detail,page,full]);
 const current=leads.find(l=>l.id===actualDetail),active=nav.find(n=>n.path===page)||nav[0];
 const cycle=(direction:number)=>{if(!current)return;const display=sorted(page==='/leads'?filtered(leads,filters):leads),i=display.findIndex(l=>l.id===current.id),l=display[(i+direction+display.length)%display.length];if(l){setDetail(l.id);pathState('/leads/'+l.id,false,page,full);}};
 const change=(lead:Lead,patch:Partial<Lead>)=>{
  if(!canEdit(lead)){notify('This lead is read-only for your role');return;}
  if(actor().role==='Member'&&(patch.owner!==undefined||patch.responsible!==undefined)){notify('Only managers or admins can reassign leads');return;}
  if(patch.owner!==undefined&&patch.owner!==lead.owner){setDialog({kind:'reassign',lead,patch});return;}
  if(patch.classification&&patch.classification!==lead.classification&&!isOpen({...lead,...patch})&&!patch.reason){setDialog({kind:'outcome',lead,patch});return;}
  if(patch.stage!==undefined&&patch.stage!==lead.stage){const missing=requiredFor(patch.stage).filter(k=>!({...lead,...patch})[k as keyof Lead]);if(missing.length){setDialog({kind:'stage',lead,patch});return;}}
  if(patch.priority&&patch.priority!==lead.priority&&lead.interval===null&&lead.classification!=='LOST'&&patch.nextFollowUp===undefined){setDialog({kind:'priority',lead,patch});return;}
  if(isOpen({...lead,...patch})&&(patch.nextFollowUp===''||patch.nextAction!==undefined&&!patch.nextAction.trim())){notify('Open leads need a next action and a follow-up date');return;}
  const updated=updateLead(lead.id,patch);
  if(!updated)return;
  if(patch.stage!==undefined&&patch.stage!==lead.stage){
   if(updated.stage===3&&updated.painPoint&&updated.classification==='MQL')setDialog({kind:'suggest',lead:updated,patch:{classification:'SQL'}});
   else if(updated.stage===8&&isOpen(updated))setDialog({kind:'suggest',lead:updated,patch:{classification:'WIN'}});
   else setDialog({kind:'moveNote',lead:updated});
  }else notify('Lead updated');
 };
 const actions:LeadActions={open,add,go,notify,change,log:(lead,type)=>canEdit(lead)?setDialog({kind:'log',lead,type}):notify('This lead is read-only for your role'),snooze:lead=>canEdit(lead)?setDialog({kind:'snooze',lead}):notify('This lead is read-only for your role'),done:lead=>canEdit(lead)?setDialog({kind:'done',lead}):notify('This lead is read-only for your role'),remove:items=>actor().role==='Admin'&&setDialog({kind:'delete',items}),exportRows:(items,columns)=>setDialog({kind:'export',items,columns}),bulk:items=>setDialog({kind:'bulk',items})};
 const openSearch=()=>{setQuery('');setPopover('search');};
 const swapActor=(id:string)=>{set({actor:id});setPopover('');setDialog(null);setForm(null);go('/dashboard');notify('Switched to '+nameFor(id,data.users));};
 const quickActions=[{name:'New lead',icon:Plus,onClick:()=>add()},{name:'Import Excel',icon:Database,onClick:()=>go('/import')},{name:'Show my overdue P1s',icon:Clock3,onClick:()=>filter({priority:'P1',quick:'Overdue',owner:user.id})},{name:'Go to Pipeline',icon:Columns3,onClick:()=>go('/pipeline')}];
 const menuAction=(path:string)=>{
  if(path==='/leads')setFilters({});
  go(path);
  if(mobileSidebar)requestAnimationFrame(()=>document.getElementById('main')?.focus());
 };
 return <div className={'shell'+(data.collapsed?' collapsed':'')+(mobileSidebar?' mobile-sidebar-open':'')}>
  {mobileSidebar&&<button type="button" className="sidebar-backdrop" tabIndex={-1} aria-label="Close navigation backdrop" onClick={closeMobileSidebar}/>}
  <aside id="workspace-sidebar" className="sidebar" role={mobileSidebar?'dialog':undefined} aria-modal={mobileSidebar||undefined} aria-label="Workspace navigation">
   <div className="sidebar-header">
    <button className="brand" onClick={()=>menuAction('/dashboard')} title="Lead Tracker home"><span className="brand-mark"><Layers3 size={23}/></span><span className="nav-text"><strong className="logo-name">Lead Tracker</strong><small>Sales workspace</small></span></button>
    <button type="button" className="icon-btn sidebar-close" aria-label="Close navigation" ref={sidebarClose} onClick={closeMobileSidebar}><X size={20}/></button>
   </div>
   <Btn className="sidebar-add" kind="primary" aria-label="New lead" onClick={()=>add()}><Plus size={17}/><span className="nav-text">New lead</span></Btn>
   <p className="nav-label nav-text">Workspace</p><nav aria-label="Workspace">{nav.map(n=>{const count=n.path==='/leads'?leads.filter(isOpen).length:n.path==='/follow-ups'?due.length+overdue.length:0;return <button className={'nav-item '+(active.path===n.path?'active':'')} key={n.path} aria-label={n.label} aria-current={active.path===n.path?'page':undefined} title={n.label} onClick={()=>menuAction(n.path)}><n.icon size={18}/><span className="nav-text">{n.label}</span>{count>0&&<span className={'nav-count nav-text '+(n.path==='/follow-ups'&&overdue.length?'danger':'')}>{count}</span>}</button>;})}</nav>
   <div className="side-bottom"><div className="side-tools"><IconBtn label={data.theme==='dark'?'Switch to light mode':'Switch to dark mode'} onClick={()=>set({theme:data.theme==='dark'?'light':'dark'})}>{data.theme==='dark'?<Sun size={17}/>:<Moon size={17}/>}</IconBtn><IconBtn label={'Switch to '+(data.density==='compact'?'comfortable':'compact')+' density'} onClick={()=>set({density:data.density==='compact'?'comfortable':'compact'})}><List size={18}/></IconBtn><IconBtn className="icon-btn sidebar-density-toggle" label={data.collapsed?'Expand sidebar':'Collapse sidebar'} aria-controls="workspace-sidebar" aria-expanded={!data.collapsed} onClick={()=>set({collapsed:!data.collapsed})}>{data.collapsed?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}</IconBtn></div><button className="profile" aria-label={sharedMode?'Account menu':'Switch demo user'} onClick={()=>{setMobileSidebar(false);setPopover(popover==='profile'?'':'profile');}}><Avatar id={user.id} size={32}/><span className="nav-text"><strong>{user.name}</strong><small>{user.role}</small></span><ChevronsUpDown size={14} className="nav-text"/></button></div>
  </aside>
  <header className="topbar" inert={mobileSidebar}><IconBtn className="icon-btn sidebar-open" label="Open navigation" aria-controls="workspace-sidebar" aria-expanded={mobileSidebar} onClick={event=>openMobileSidebar(event.currentTarget)}><Menu size={20}/></IconBtn><div className="breadcrumb"><House size={14}/><ChevronRight size={13}/>{active.label}</div><div className="top-utilities"><button className="global-search" onClick={openSearch} aria-label="Search leads"><Search size={15}/><span>Search leads…</span><kbd>⌘ K</kbd></button><button className="today-chip" onClick={()=>go('/follow-ups')}><CalendarClock size={14}/><span>{due.length} due today <span className="today-dot">·</span> <b>{overdue.length} overdue</b></span></button><span className="top-divider"/><div className="bell"><IconBtn label={'Notifications, '+unread+' unread'} onClick={()=>setPopover(popover==='bell'?'':'bell')}><Bell size={19}/></IconBtn>{unread>0&&<i/>}</div></div></header>
  <main className="main-content" id="main" tabIndex={-1} inert={mobileSidebar}>
   {full&&detail?current?<LeadDetail key={current.id} lead={current} actions={actions} close={closeLead} full fullPage={()=>{}} previous={()=>cycle(-1)} next={()=>cycle(1)} edit={()=>setForm(current)} reassign={()=>setDialog({kind:user.role==='Member'?'request':'reassign',lead:current})}/>:<EmptyState text="This lead is unavailable in your workspace." action="Back to leads" onAction={()=>go('/leads')}/>:<>
    {page==='/dashboard'&&<Dashboard key={user.id} leads={leads} open={open} filter={filter} add={()=>add()} go={go} log={l=>actions.log(l,'Call')} snooze={actions.snooze} done={actions.done}/>}
    {page==='/leads'&&<Leads leads={leads} actions={actions} filters={filters} onFilters={setFilters}/>}
    {page==='/pipeline'&&<Pipeline leads={leads} actions={actions}/>}
    {page==='/follow-ups'&&<FollowUps leads={leads} actions={actions}/>}
    {page==='/calendar'&&<Calendar leads={leads} actions={actions}/>}
    {page==='/reports'&&<Reports leads={leads} actions={actions}/>}
    {page==='/import'&&<ImportScreen leads={leads} actions={actions}/>}
    {page==='/team'&&<Team leads={leads} actions={actions}/>}
    {page==='/settings'&&<SettingsScreen leads={leads} actions={actions}/>}
    {!nav.some(n=>n.path===page)&&<EmptyState text="This page could not be found." action="Back to dashboard" onAction={()=>go('/dashboard')}/>}
   </>}
  </main>
  {!full&&current&&<LeadDetail key={current.id} lead={current} actions={actions} close={closeLead} full={false} fullPage={()=>{setFull(true);pathState('/leads/'+current.id,false,page,true);window.scrollTo(0,0);}} previous={()=>cycle(-1)} next={()=>cycle(1)} edit={()=>setForm(current)} reassign={()=>setDialog({kind:user.role==='Member'?'request':'reassign',lead:current})}/>}
  {form&&<LeadForm key={typeof form==='string'?form:form.id} draftFirst={form==='draft'} lead={typeof form==='string'?undefined:form} close={()=>setForm(null)} onOpen={open} onSave={(l,another)=>{notify(typeof form==='string'?'Lead created':'Lead updated');if(!another){setForm(null);open(l);}}}/>}
  <nav className="mobile-nav" aria-label="Mobile workspace" inert={mobileSidebar}>{nav.slice(0,4).map(n=><button className={active.path===n.path?'active':''} key={n.path} onClick={()=>menuAction(n.path)}><n.icon size={19}/><span>{n.label}</span></button>)}<button aria-controls="workspace-sidebar" aria-expanded={mobileSidebar} onClick={event=>openMobileSidebar(event.currentTarget)}><Menu size={19}/>More</button></nav>
  <button className="mobile-add" inert={mobileSidebar} aria-label="New lead" onClick={()=>add()}><Plus size={23}/></button>
  {popover==='search'&&<Modal title="Search your workspace" wide close={()=>setPopover('')}><div className="search-field"><Search size={18}/><input ref={searchRef} aria-label="Search by name, company, email, phone or ID" placeholder="Search by name, company, email, phone or ID…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){const l=filtered(sorted(leads),{search:query})[0];if(l&&query.trim())open(l);}}}/><kbd>Esc</kbd></div><div className="search-list">{query.trim()?filtered(sorted(leads),{search:query}).slice(0,20).map(l=><button className="search-result" key={l.id} onClick={()=>open(l)}><PriorityBadge value={l.priority}/><span><strong>{l.name}</strong><small>{l.company} · {l.id}</small></span><ChevronRight size={15}/></button>):quickActions.map(q=><button className="search-result" key={q.name} onClick={q.onClick}><q.icon size={17}/><span>{q.name}</span><ChevronRight size={15}/></button>)}{query.trim()&&!filtered(leads,{search:query}).length&&<EmptyState text="No leads match your search."/>}</div></Modal>}
  {popover==='bell'&&<div className="popover notification-panel" role="region" aria-label="Notifications"><div className="popover-head"><h2>Notifications</h2><button className="text-btn" onClick={()=>set(s=>({read:[...new Set([...s.read,...notices.map(n=>n.id),...(digestId?[digestId]:[])])]}))}>Mark all read</button></div>{digest&&<article className={'daily-digest '+(digestUnread?'':'read')}>
  <CalendarDays size={18}/><div><strong>Daily follow-up summary</strong><small>{digest.overdue} overdue · {digest.due} due today · {digest.attention} leads past half-life or awaiting an update</small>
  <button className="text-btn" onClick={()=>{markRead(digest.id);go('/follow-ups');}}>Review follow-ups</button></div>
 </article>}{data.settings.inApp&&notices.length?<div className="notice-list">{notices.map(n=><article key={n.id} className={data.read.includes(n.id)?'read':''}><PriorityBadge value={n.l.priority}/><div><button className="lead-name" onClick={()=>{markRead(n.id);open(n.l);}}><strong>{n.l.name}</strong></button><small>{n.text||'Follow-up reminder'} · {fmt(n.date,true)}</small><div className="toolbar"><button className="text-btn" onClick={()=>{markRead(n.id);open(n.l);}}>Open</button>{canEdit(n.l)&&n.l.nextFollowUp&&<><button className="text-btn" onClick={()=>{markRead(n.id);setPopover('');actions.snooze(n.l);}}>Snooze</button><button className="text-btn" onClick={()=>{markRead(n.id);setPopover('');actions.done(n.l);}}>Mark done</button></>}</div></div></article>)}</div>:!digest&&<EmptyState text="You’re all caught up."/>}</div>}
  {popover==='profile'&&<div className="popover profile-panel"><div className="popover-head"><h2>{sharedMode?'Account':'Switch demo user'}</h2></div>{sharedMode&&<><button onClick={()=>setPopover('password')}>Change password</button><button onClick={signOut}>Sign out</button></>}{!sharedMode&&data.users.filter(u=>u.active).map(u=><button key={u.id} onClick={()=>swapActor(u.id)}><Avatar id={u.id} size={25}/><span>{u.name}<small>{u.role}</small></span>{u.id===user.id&&<Check size={15}/>}</button>)}</div>}
  {popover==='password'&&<ChangePassword close={()=>setPopover('')} done={()=>notify('Password updated')}/>}
  {dialog&&<ActionDialog key={dialog.kind+'-'+(dialog.lead?.id||'')} d={dialog} close={()=>setDialog(null)} next={setDialog} actions={actions}/>}
  {sharedMode&&<SharedWorkspaceStatus/>}
  {toast&&<Toast message={toast.message} undo={toast.undo?()=>{toast.undo?.();notify('Change undone');}:undefined} dismiss={()=>setToast(null)}/>}
 </div>;
}
function ActionDialog({d,close,next,actions}:{d:Dialog;close:()=>void;next:(d:Dialog)=>void;actions:LeadActions}){
 const {users,settings,stages}=useLeadStore(),l=d.lead,patch=d.patch||{},kind=d.kind;
 const [text,setText]=useState(''),[outcome,setOutcome]=useState(''),[nextStep,setNextStep]=useState(''),[due,setDue]=useState(kind==='done'&&l?dateInput(repeatDue(l,settings)):l?dateInput(l.nextFollowUp):''),[activityType,setActivityType]=useState(d.type||'Call'),[picked,setPicked]=useState(patch.owner||''),[responsible,setResponsible]=useState(l?.responsible||''),[mentioned,setMentioned]=useState<string[]>([]),[files,setFiles]=useState<File[]>([]),[attachmentError,setAttachmentError]=useState(''),[uploading,setUploading]=useState(false),[fields,setFields]=useState<Partial<Lead>>(patch),[moveFollowups,setMoveFollowups]=useState(true),[bulkKey,setBulkKey]=useState('priority'),[format,setFormat]=useState('Excel'),[exportCols,setExportCols]=useState(d.columns||defaultColumns),[extras,setExtras]=useState<string[]>([]),[dateFormat,setDateFormat]=useState('DD/MM/YYYY'),[exportScope,setExportScope]=useState('Current rows');
 const options=[...users.filter(u=>u.active).map(u=>({value:u.id,label:u.name})),{value:'unassigned',label:'Unassigned'}];
 const finish=(message:string,undo?:()=>void)=>{close();actions.notify(message,undo);};
 const apply=(data:Partial<Lead>,note?:string)=>{if(l&&updateLead(l.id,data,note?{note}:undefined))finish('Lead updated');else close();};
 const title=({delete:'Move leads to Trash?',export:'Export leads',bulk:'Bulk edit leads',reassign:'Reassign lead',request:'Request reassignment',outcome:'Mark lead '+patch.classification,stage:'Complete required fields',priority:'Update follow-up date?',suggest:'Suggested classification',moveNote:'Stage updated',log:'Log activity',done:'Complete follow-up',snooze:'Snooze follow-up'} as Record<string,string>)[kind]||'Update lead';
 const missing=l&&kind==='stage'?requiredFor(Number(patch.stage)).filter(k=>!l[k as keyof Lead]):[];
 const scheduleQuick=(mode:string)=>{if(!l)return;const now=new Date();const date=mode==='hour'?new Date(+now+3600000):at(dateKey(shift(now,mode==='tomorrow'?1:3)),settings.start);snooze(l,date.toISOString());finish('Follow-up snoozed');};
 return <Modal title={title} subtitle={l?l.name+' · '+l.company:d.items?d.items.length+' '+(d.items.length===1?'lead':'leads')+' selected':undefined} close={close} wide={kind==='export'}>
 {kind==='delete'&&<><p>Leads can be restored from Trash for 30 days.</p><div className="form-actions"><Btn onClick={close}>Cancel</Btn><Btn kind="danger" onClick={()=>{const list=d.items||[];trash(list);finish(list.length===1?'Lead moved to Trash':'Leads moved to Trash',()=>restore(list));}}>Move to Trash</Btn></div></>}
 {kind==='export'&&<><div className="form-grid"><Field label="Scope"><Select label="Export scope" value={exportScope} onChange={setExportScope} options={['Current rows','All accessible leads']}/></Field><Field label="Format"><Select label="Export format" value={format} onChange={setFormat} options={['Excel','CSV']}/></Field><Field label="Date format"><Select label="Export date format" value={dateFormat} onChange={setDateFormat} options={['DD/MM/YYYY','ISO','Readable']}/></Field></div><h3 className="dialog-label">Columns</h3><div className="export-columns">{Object.entries({...columnNames,reason:'Outcome reason',expectedCycle:'Expected lead cycle',designation:'Designation',responsible:'Person responsible',remarks:'Important remarks',interval:'Reminder interval',...Object.fromEntries(settings.customFields.map(f=>['custom.'+f.name,f.name]))}).map(([key,label])=><label className="check-label" key={key}><input type="checkbox" checked={exportCols.includes(key)} onChange={e=>setExportCols(e.target.checked?[...exportCols,key]:exportCols.filter(c=>c!==key))}/>{label}</label>)}</div>{format==='Excel'&&<><h3 className="dialog-label">Additional sheets</h3><div className="toolbar">{['Activities','Work log','Stage history'].map(k=><label className="check-label" key={k}><input type="checkbox" checked={extras.includes(k)} onChange={e=>setExtras(e.target.checked?[...extras,k]:extras.filter(c=>c!==k))}/>{k}</label>)}</div></>}<div className="form-actions"><Btn onClick={close}>Cancel</Btn><Btn kind="primary" onClick={()=>{const n=exportLeads(exportScope==='All accessible leads'?visible(state()):d.items||[],format,exportCols,extras,dateFormat,exportScope==='All accessible leads'?'all':'view');finish(n+' leads exported');}}>Download {format}</Btn></div></>}
 {kind==='bulk'&&<><div className="form-grid"><Field label="Field"><Select label="Bulk change field" value={bulkKey} options={([{value:'owner',label:'Assign to'},{value:'priority',label:'Change priority'},{value:'stage',label:'Change stage'},{value:'classification',label:'Change classification'},{value:'tags',label:'Add tag'},{value:'nextFollowUp',label:'Set follow-up'}]).filter(x=>x.value!=='owner'||actor().role!=='Member')} onChange={v=>{setBulkKey(v);setText('');}}/></Field><Field label="New value">{['owner','priority','stage','classification'].includes(bulkKey)?<Select label="New value" value={text} onChange={setText} options={[{value:'',label:'Choose a value'},...(bulkKey==='owner'?options:bulkKey==='priority'?priorities:bulkKey==='stage'?stages.map(s=>({value:s.id,label:s.name})):classes)]}/>:<input value={text} type={bulkKey==='nextFollowUp'?'datetime-local':'text'} onChange={e=>setText(e.target.value)}/>}</Field>{bulkKey==='classification'&&['WIN','LOST'].includes(text)&&<Field label="Outcome reason"><input value={outcome} onChange={e=>setOutcome(e.target.value)}/></Field>}</div><div className="form-actions"><Btn kind="primary" disabled={!text.trim()||bulkKey==='classification'&&['WIN','LOST'].includes(text)&&!outcome.trim()} onClick={()=>{const valid=(d.items||[]).filter(lead=>canEdit(lead)).filter(lead=>bulkKey!=='stage'||requiredFor(Number(text)).every(k=>lead[k as keyof Lead]));valid.forEach(lead=>updateLead(lead.id,bulkKey==='stage'?{stage:Number(text)}:bulkKey==='classification'?{classification:text as Lead['classification'],reason:outcome}:bulkKey==='tags'?{tags:[...new Set([...lead.tags,text.trim()])]}:bulkKey==='nextFollowUp'?{nextFollowUp:fromInput(text)}:{[bulkKey]:text}));finish(valid.length+' leads updated'+(valid.length!==(d.items||[]).length?' · '+((d.items||[]).length-valid.length)+' skipped':''),valid.length?()=>restore(valid):undefined);}}>Apply changes</Btn></div></>}
 {kind==='reassign'&&l&&<><div className="form-grid"><Field label="New owner"><Select label="New owner" value={picked||l.owner} onChange={setPicked} options={options}/></Field><Field label="Person responsible"><Select label="Person responsible" value={responsible} onChange={setResponsible} options={options}/></Field></div><Field label="Handover note"><textarea value={text} onChange={e=>setText(e.target.value)}/></Field><label className="check-label"><input type="checkbox" checked={moveFollowups} onChange={e=>setMoveFollowups(e.target.checked)}/> Keep the current open follow-ups with the lead</label><div className="form-actions"><Btn kind="primary" disabled={!canEdit(l)||actor().role==='Member'} onClick={()=>{updateLead(l.id,{owner:picked||l.owner,responsible,...(!moveFollowups?{nextFollowUp:repeatDue(l,settings)}:{})},{note:text||'Lead reassigned'});finish('Lead reassigned',()=>restore([l]));}}>Reassign</Btn></div></>}
 {kind==='request'&&l&&<><Field label="Why should this lead be reassigned?"><textarea value={text} onChange={e=>setText(e.target.value)}/></Field><div className="form-actions"><Btn kind="primary" disabled={!text.trim()||!canEdit(l)} onClick={()=>{logActivity(l.id,'Note','Reassignment requested: '+text,{mentions:users.filter(u=>u.role==='Manager'&&u.team===actor().team).map(u=>u.id)});finish('Reassignment request sent');}}>Send request</Btn></div></>}
 {kind==='outcome'&&l&&<><Field label="Outcome reason"><Select label="Outcome reason" value={picked} onChange={setPicked} options={[{value:'',label:'Select a reason'},...(patch.classification==='WIN'?settings.winReasons:settings.lostReasons)]}/></Field><Field label="Additional details"><textarea value={text} onChange={e=>setText(e.target.value)}/></Field><div className="form-actions"><Btn onClick={close}>Cancel</Btn><Btn kind="primary" disabled={!picked} onClick={()=>apply({...patch,reason:picked+(text.trim()?' · '+text.trim():'')})}>Mark {patch.classification}</Btn></div></>}
 {kind==='stage'&&l&&<><p>Enter the details required for {stages.find(s=>s.id===patch.stage)?.name}.</p><div className="form-grid">{missing.map(k=><Field label={columnNames[k]||k} key={k}><input type={k==='value'?'number':'text'} value={String(fields[k as keyof Lead]??'')} onChange={e=>setFields({...fields,[k]:k==='value'?Number(e.target.value):e.target.value})}/></Field>)}</div><div className="form-actions"><Btn onClick={close}>Cancel</Btn><Btn kind="primary" disabled={missing.some(k=>!fields[k as keyof Lead])} onClick={()=>{const updated=updateLead(l.id,fields);if(updated)next({kind:'moveNote',lead:updated});else close();}}>Move stage</Btn></div></>}
 {kind==='priority'&&l&&<><p>Move next follow-up to <b>{fmt(repeatDue({...l,...patch},settings),true)}</b> based on the {patch.priority} rule?</p><div className="form-actions"><Btn onClick={()=>apply(patch)}>Keep current</Btn><Btn kind="primary" onClick={()=>apply({...patch,nextFollowUp:repeatDue({...l,...patch},settings)})}>Yes, move follow-up</Btn></div></>}
 {kind==='suggest'&&l&&<><p>{patch.classification==='SQL'?'Fact Finding and a recorded pain point suggest SQL.':'Closing a deal suggests WIN.'}</p><div className="form-actions"><Btn onClick={()=>next({kind:'moveNote',lead:l})}>Keep {l.classification}</Btn><Btn kind="primary" onClick={()=>patch.classification==='WIN'?next({kind:'outcome',lead:l,patch}):apply(patch)}>Use {patch.classification}</Btn></div></>}
 {kind==='moveNote'&&l&&<><Field label="Add a note about this move"><textarea value={text} onChange={e=>setText(e.target.value)}/></Field><div className="form-actions"><Btn onClick={()=>finish('Stage updated')}>Skip</Btn><Btn kind="primary" disabled={!text.trim()} onClick={()=>{logActivity(l.id,'Note',text);finish('Stage update noted');}}>Save note</Btn></div></>}
 {kind==='log'&&l&&<><div className="form-grid"><Field label="Activity type"><Select label="Activity type" value={activityType} onChange={setActivityType} options={['Call','Meeting','Email','WhatsApp','Note']}/></Field><Field label="Next follow-up"><input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></Field></div><Field label="Summary"><textarea autoFocus value={text} onChange={e=>setText(e.target.value)}/></Field><div className="form-grid"><Field label="Outcome"><input value={outcome} onChange={e=>setOutcome(e.target.value)}/></Field><Field label="Next step"><input value={nextStep} onChange={e=>setNextStep(e.target.value)}/></Field><Field label="@Mention"><Select label="Mention user" value="" options={[{value:'',label:'Add a person'},...options.filter(o=>o.value!=='unassigned'&&!mentioned.includes(o.value))]} onChange={v=>v&&setMentioned([...mentioned,v])}/><small>{mentioned.map(id=>'@'+nameFor(id,users)).join(', ')}</small></Field><Field label="Attachments"><input type="file" multiple onChange={e=>setFiles(Array.from(e.target.files||[]))}/></Field></div><div className="form-actions"><Btn kind="primary" disabled={!text.trim()||uploading} onClick={async()=>{
  setUploading(true);setAttachmentError('');
  try{
   const attachments=await uploadAttachments(l.id,files);
   logActivity(l.id,activityType as ActivityType,text.trim(),{outcome,nextStep,mentions:mentioned,attachments},{...(due?{nextFollowUp:fromInput(due)}:{}),...(nextStep?{nextAction:nextStep}:{})});
   finish('Activity logged');
  }catch(err){setAttachmentError(err instanceof Error?err.message:'Could not save the attachment.');}
  finally{setUploading(false);}
 }}>{uploading?'Saving…':'Save activity'}</Btn>{attachmentError&&<p className="error" role="alert">{attachmentError}</p>}</div></>}
 {kind==='done'&&l&&<><Field label="Outcome"><textarea autoFocus value={text} onChange={e=>setText(e.target.value)}/></Field><Field label="Next follow-up"><input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></Field><div className="form-actions"><Btn kind="primary" disabled={!text.trim()||isOpen(l)&&!due} onClick={()=>{finishReminder(l,text.trim(),fromInput(due));finish('Follow-up completed');}}><Check size={15}/> Mark done</Btn></div></>}
 {kind==='snooze'&&l&&<><div className="snooze-options"><Btn onClick={()=>scheduleQuick('hour')}>In 1 hour</Btn><Btn onClick={()=>scheduleQuick('tomorrow')}>Tomorrow {settings.start}</Btn><Btn onClick={()=>scheduleQuick('days')}>In 3 days</Btn></div><Field label="Pick a date and time"><input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></Field><div className="form-actions"><Btn kind="primary" disabled={!due} onClick={()=>{snooze(l,fromInput(due));finish('Follow-up snoozed');}}>Snooze until date</Btn></div></>}
 </Modal>;
}
createRoot(document.getElementById('root')!).render(<WorkspaceGate><App/></WorkspaceGate>);
