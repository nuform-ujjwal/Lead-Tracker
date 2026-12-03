import {Check,ChevronRight,Columns3,Download,Ellipsis,Filter,ListFilter,Mail,MessageCircle,Phone,Plus,RotateCcw,Search,Sparkles,Upload,X} from 'lucide-react';
import {useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {getCoreRowModel,useReactTable,type ColumnDef} from '@tanstack/react-table';
import {useVirtualizer} from '@tanstack/react-virtual';
import {actor,canEdit,classes,nameFor,priorities,set,state,useLeadStore} from './leadService';
import {dateInput,dateKey,daysBetween,fmt,fromInput,halfLife,isOpen,sorted,status} from './reminderEngine';
import {Avatar,Btn,ClassificationTag,CycleBar,EmptyState,Field,FollowUpChip,IconBtn,Modal,PageTitle,PriorityBadge,Select,StageProgress,rupee} from './ui';
import type {Filters,Lead} from './types';
import {sharedMode} from './supabaseClient';
export type LeadActions={open:(l:Lead)=>void;add:(draft?:boolean)=>void;go:(path:string)=>void;notify:(text:string,undo?:()=>void)=>void;change:(l:Lead,patch:Partial<Lead>)=>void;log:(l:Lead,type?:string)=>void;snooze:(l:Lead)=>void;done:(l:Lead)=>void;remove:(leads:Lead[])=>void;exportRows:(leads:Lead[],columns?:string[])=>void;bulk:(leads:Lead[])=>void};
export const quicks=['My leads','Overdue','Due today','No next action','Past half-life','Unassigned'];
export const columnNames:Record<string,string>={priority:'Priority',name:'Lead name',company:'Company',owner:'Owner',stage:'Stage',classification:'Classification',painPoint:'Pain point',updatedAt:'Last update',nextFollowUp:'Next follow-up',nextAction:'Next action',source:'Source',dateAdded:'Date added',days:'Days in pipeline',cycle:'Cycle progress',email:'Email',phone:'Phone',value:'Deal value',tags:'Tags'};
export const defaultColumns=Object.keys(columnNames);
const compactColumns=['priority','name','company','owner','stage','classification','nextFollowUp','nextAction'];
const editable=['priority','stage','classification','owner','nextFollowUp','nextAction'];
export function filtered(leads:Lead[],f:Filters){
 const s=state(),u=actor();
 return leads.filter(l=>Object.entries(f).every(([k,v])=>{
  if(!v||v==='All'||v==='Everyone')return true;
  if(k==='scope')return v==='My leads'?l.owner===u.id:l.owner==='unassigned'||s.users.find(p=>p.id===l.owner)?.team===u.team;
  if(k==='open')return isOpen(l);
  if(k==='closed')return !isOpen(l)&&(v==='month'?dateKey(l.closedAt||l.updatedAt).slice(0,7)===dateKey().slice(0,7):daysBetween(l.closedAt||l.updatedAt)<=90);
  if(k==='search')return [l.name,l.company,l.email,l.phone,l.id].join(' ').toLowerCase().includes(v.toLowerCase());
  if(k==='quick')return v==='My leads'?l.owner===s.actor:v==='Unassigned'?l.owner==='unassigned':v==='No next action'?isOpen(l)&&!l.nextAction:v==='Past half-life'?halfLife(l,s.stages):v==='At risk'?isOpen(l)&&(halfLife(l,s.stages)||daysBetween(l.updatedAt)>=s.settings.silence):v==='Needs attention'?isOpen(l)&&(['Overdue','Due today'].includes(status(l))||halfLife(l,s.stages)||daysBetween(l.updatedAt)>=s.settings.silence):isOpen(l)&&status(l)===v;
  if(k==='followDate')return l.nextFollowUp&&dateKey(l.nextFollowUp)===v;
  if(['dateAdded','updatedAt','nextFollowUp'].includes(k))return l[k as 'dateAdded']&&dateKey(l[k as 'dateAdded'])===v;
  if(k==='value')return l.value>=Number(v);
  if(k==='tags')return l.tags.includes(v);
  if(k.startsWith('custom.'))return String(l.custom[k.slice(7)]??'').toLowerCase().includes(v.toLowerCase());
  return String(l[k as keyof Lead])===v;
 }));
}
export function FilterBuilder({filters,change,close}:{filters:Filters;change:(f:Filters)=>void;close:()=>void}){
 const {users,stages,settings}=useLeadStore();
 const [draft,setDraft]=useState(filters);
 const options={owner:[...users.map(u=>({value:u.id,label:u.name})),{value:'unassigned',label:'Unassigned'}],responsible:users.map(u=>({value:u.id,label:u.name})),stage:stages.map(s=>({value:s.id,label:s.name})),classification:classes,source:settings.sources,tags:settings.tags};
 const labels:Record<string,string>={responsible:'Person responsible',value:'Minimum deal value'};
 const setF=(k:string,v:string)=>setDraft({...draft,[k]:v});
 return <Modal title="Filters" subtitle="Choose which leads appear in this view." close={close}><div className="form-grid">
 {Object.entries(options).map(([k,o])=><Field key={k} label={labels[k]||columnNames[k]}><Select label={k} options={[{value:'',label:'Any'},...o]} value={draft[k]||''} onChange={v=>setF(k,v)}/></Field>)}
 {['dateAdded','updatedAt','nextFollowUp','value',...settings.customFields.map(f=>'custom.'+f.name)].map(k=><Field key={k} label={labels[k]||columnNames[k]||k.slice(7)}><input type={k==='value'?'number':k.startsWith('custom.')?'text':'date'} value={draft[k]||''} onChange={e=>setF(k,e.target.value)}/></Field>)}
 </div><div className="form-actions"><Btn onClick={()=>{change({});close();}}>Clear all</Btn><Btn kind="primary" onClick={()=>{change(draft);close();}}>Apply filters</Btn></div></Modal>;
}
export function Leads({leads,filters,onFilters,actions}:{leads:Lead[];filters:Filters;onFilters:(f:Filters)=>void;actions:LeadActions}){
 const {users,stages,views,actor:densityActor,density}=useLeadStore();
 const [columns,setColumns]=useState(compactColumns),[group,setGroup]=useState('Priority'),[sort,setSort]=useState('Priority order'),[modal,setModal]=useState(''),[viewName,setViewName]=useState(''),[shared,setShared]=useState(false),[selected,setSelected]=useState<string[]>([]),[cell,setCell]=useState<{id:string;key:string;value:string}|null>(null);
 const shown=filtered(leads,filters);
 const display=useMemo(()=>sort==='Name'?[...shown].sort((a,b)=>a.name.localeCompare(b.name)):sort==='Deal value'?[...shown].sort((a,b)=>b.value-a.value):sort==='Last updated'?[...shown].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)):sorted(shown),[shown,sort]);
 const groups=group==='None'?[['',display] as const]:Object.entries(display.reduce<Record<string,Lead[]>>((r,l)=>{const k=group==='Priority'?l.priority:group==='Stage'?stages.find(s=>s.id===l.stage)?.name||'':group==='Owner'?nameFor(l.owner,users):l.classification;(r[k]??=[]).push(l);return r;},{}));
 const data=groups.flatMap(([title,rows])=>[...(title?[{title,count:rows.length}]:[]),...rows]);
 const definitions=useMemo<ColumnDef<Lead>[]>(()=>columns.map(k=>({id:k,header:columnNames[k],accessorFn:l=>l[k as keyof Lead]})),[columns]);
 const table=useReactTable({data:display,columns:definitions,getCoreRowModel:getCoreRowModel()});
 const grid=useRef<HTMLDivElement>(null);
 const virtual=useVirtualizer({count:data.length,getScrollElement:()=>grid.current,estimateSize:i=>'title'in data[i]?30:density==='compact'?42:49,overscan:8});
 const rowIds=selected.filter(id=>display.some(l=>l.id===id));
 const toggle=(id:string)=>setSelected(selected.includes(id)?selected.filter(x=>x!==id):[...selected,id]);
 const setFilter=(k:string,v:string)=>onFilters({...filters,[k]:v});
 const start=(l:Lead,k:string)=>{if(editable.includes(k)&&canEdit(l))setCell({id:l.id,key:k,value:k==='nextFollowUp'?dateInput(l.nextFollowUp):String(l[k as keyof Lead])});};
 const commit=()=>{if(!cell)return;const l=display.find(d=>d.id===cell.id);if(l)actions.change(l,{[cell.key]:cell.key==='stage'?Number(cell.value):cell.key==='nextFollowUp'?fromInput(cell.value):cell.value});setCell(null);};
 const keyAt=(e:KeyboardEvent,l:Lead,k:string)=>{
  const i=display.findIndex(r=>r.id===l.id), col=columns.indexOf(k);
  if(e.key==='Escape'){setCell(null);return;}
  if(e.key==='Tab'&&cell){commit();const target=columns.slice(col+1).find(c=>editable.includes(c));if(target){e.preventDefault();setTimeout(()=>start(l,target),0);}return;}
  if(e.key==='Enter'){e.preventDefault();if(cell)commit();else start(l,k);return;}
  const arrows:Record<string,number[]>={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]};
  if(!cell&&arrows[e.key]){const [dr,dc]=arrows[e.key];const row=display[i+dr];const key=columns[col+dc];if(row&&key){e.preventDefault();document.getElementById(row.id+'-'+key)?.focus();}}
 };
 const cellView=(l:Lead,k:string)=>{
  if(cell?.id===l.id&&cell.key===k){
   const onChange=(value:string)=>setCell({...cell,value});
   const opts=k==='priority'?priorities:k==='stage'?stages.map(s=>({value:s.id,label:s.name})):k==='classification'?classes:k==='owner'?[...users.filter(u=>u.active).map(u=>({value:u.id,label:u.name})),{value:'unassigned',label:'Unassigned'}]:null;
   return opts?<select autoFocus value={cell.value} onChange={e=>onChange(e.target.value)} onBlur={commit} aria-label={columnNames[k]}>{opts.map(o=>typeof o==='string'?<option key={o}>{o}</option>:<option key={o.value} value={o.value}>{o.label}</option>)}</select>:<input autoFocus type={k==='nextFollowUp'?'datetime-local':'text'} value={cell.value} onChange={e=>onChange(e.target.value)} onBlur={commit} aria-label={columnNames[k]}/>;
  }
  switch(k){
   case 'priority':return <PriorityBadge value={l.priority}/>;
   case 'classification':return <ClassificationTag value={l.classification}/>;
   case 'name':return <button className="lead-name" onClick={()=>actions.open(l)}><strong>{l.name}</strong><small>{l.designation}</small></button>;
   case 'owner':return <Avatar id={l.owner} named size={25}/>;
   case 'stage':return <StageProgress stage={l.stage}/>;
   case 'nextFollowUp':return <FollowUpChip lead={l}/>;
   case 'updatedAt':return <span title={fmt(l.updatedAt,true)}>{daysBetween(l.updatedAt)?daysBetween(l.updatedAt)+'d ago':'Today'} · {nameFor(l.updatedBy,users).split(' ')[0]}</span>;
   case 'dateAdded':return <span className="mono">{fmt(l.dateAdded)}</span>;
   case 'days':return <span className="mono">{daysBetween(l.dateAdded)}d</span>;
   case 'cycle':return <CycleBar lead={l}/>;
   case 'value':return rupee(l.value);
   case 'tags':return l.tags.join(', ')||'—';
   default:return <span title={String(l[k as keyof Lead]??'')}>{String(l[k as keyof Lead]||'—')}</span>;
  }
 };
 const rowsWidth='38px '+columns.map(k=>({priority:'72px',name:'155px',company:'145px',owner:'126px',stage:'124px',classification:'107px',painPoint:'190px',updatedAt:'138px',nextFollowUp:'130px',nextAction:'155px',source:'125px',dateAdded:'125px',days:'110px',cycle:'125px',email:'190px',phone:'130px',value:'110px',tags:'120px'}[k]||'130px')).join(' ')+' 110px';
 return <div className="leads-page">
 <PageTitle title="Leads" subtitle={leads.length+' leads in your workspace'} actions={<><Btn onClick={()=>actions.go('/import')}><Upload size={15}/> Import Excel</Btn><Btn onClick={()=>actions.exportRows(display,columns)}><Download size={15}/> Export</Btn>{sharedMode&&<Btn onClick={()=>actions.add(true)}><Sparkles size={16}/> Draft with Claude</Btn>}<Btn kind="primary" onClick={()=>actions.add()}><Plus size={16}/> New lead</Btn></>}/>
 <div className="panel grid-panel"><div className="grid-tools">
 <div className="toolbar spread"><div className="segmented" aria-label="Priority filters">{['All',...priorities].map(p=><button key={p} className={(filters.priority||'All')===p?'active':''} onClick={()=>setFilter('priority',p)}>{p} <small>{p==='All'?leads.length:leads.filter(l=>l.priority===p).length}</small></button>)}</div>
 <div className="toolbar"><Select label="Saved views" value="" options={[{value:'',label:'Saved views'},...views.filter(v=>v.shared||v.owner===densityActor).map(v=>({value:v.id,label:v.name})),{value:'save',label:'Save current view'}]} onChange={id=>{if(id==='save'){setModal('view');return;}const v=views.find(x=>x.id===id);if(v){onFilters(v.filters);setColumns(v.columns);setGroup(v.group);setSort(v.sort);}}}/><Btn onClick={()=>setModal('filters')}><Filter size={15}/> Filters</Btn><Btn onClick={()=>setModal('columns')}><Columns3 size={15}/> Columns</Btn></div></div>
 <div className="toolbar spread"><div className="toolbar">{quicks.map(q=><button key={q} className={'chip '+(filters.quick===q?'active':'')} onClick={()=>setFilter('quick',filters.quick===q?'':q)}>{q}</button>)}</div><div className="toolbar"><Select label="Group leads" value={group} onChange={setGroup} options={['Priority','Stage','Owner','Classification','None']}/><Select label="Sort leads" value={sort} onChange={setSort} options={['Priority order','Name','Deal value','Last updated']}/><IconBtn label="Reset to priority order" onClick={()=>setSort('Priority order')}><RotateCcw size={16}/></IconBtn></div></div>
 {Object.entries(filters).some(([,v])=>v&&v!=='All')&&<div className="toolbar">{Object.entries(filters).filter(([,v])=>v&&v!=='All').map(([k,v])=><button className="chip active" key={k} onClick={()=>setFilter(k,'')}>{k==='stage'?stages.find(s=>String(s.id)===v)?.name:['owner','responsible'].includes(k)?nameFor(v,users):k==='open'?'Open leads':k==='closed'?v==='month'?'Closed this month':'Closed in last 90 days':v}<X size={12}/></button>)}<button className="text-btn" onClick={()=>onFilters({})}>Clear all</button></div>}
 {rowIds.length>0&&<div className="bulk-bar"><b>{rowIds.length} selected</b><Btn onClick={()=>actions.bulk(display.filter(l=>rowIds.includes(l.id)))}>Bulk edit</Btn><Btn onClick={()=>actions.exportRows(display.filter(l=>rowIds.includes(l.id)),columns)}>Export selected</Btn><Btn kind="danger" title={actor().role==='Admin'?'Delete selected':'Only admins can delete leads'} disabled={actor().role!=='Admin'} onClick={()=>actions.remove(display.filter(l=>rowIds.includes(l.id)))}>Delete</Btn><IconBtn label="Clear selected" onClick={()=>setSelected([])}><X size={15}/></IconBtn></div>}
 </div>
 {display.length?<div className="grid-scroll" ref={grid} role="table" aria-label="Leads"><div className="grid-head grid-line" role="row" style={{gridTemplateColumns:rowsWidth}}><span role="columnheader"><input aria-label="Select all leads" type="checkbox" checked={rowIds.length===display.length} onChange={e=>setSelected(e.target.checked?display.map(l=>l.id):[])}/></span>{table.getAllLeafColumns().map(c=><span role="columnheader" key={c.id}>{columnNames[c.id]}</span>)}<span role="columnheader">Actions</span></div>
 <div style={{height:virtual.getTotalSize(),position:'relative',width:'max-content',minWidth:'100%'}}>{virtual.getVirtualItems().map(v=>{const l=data[v.index];return 'title'in l?<div key={v.key} className="grid-group grid-position" style={{transform:'translateY('+v.start+'px)',height:v.size}}>{priorities.includes(l.title as never)?<PriorityBadge value={l.title as Lead['priority']}/>:<b>{l.title}</b>}<span>{l.count} leads</span></div>:<div role="row" className="grid-line grid-position" key={l.id} style={{gridTemplateColumns:rowsWidth,transform:'translateY('+v.start+'px)',height:v.size}}><span role="cell"><input aria-label={'Select '+l.name} type="checkbox" checked={selected.includes(l.id)} onChange={()=>toggle(l.id)}/></span>{columns.map(k=><span key={k} role="cell" className={editable.includes(k)&&canEdit(l)?'editable':''} id={l.id+'-'+k} tabIndex={0} onClick={()=>start(l,k)} onKeyDown={e=>keyAt(e,l,k)}>{cellView(l,k)}</span>)}<span role="cell" className="row-icons"><IconBtn label="Log activity" onClick={()=>actions.log(l)}><Plus size={15}/></IconBtn><IconBtn label="More lead actions" onClick={()=>actions.open(l)}><Ellipsis size={15}/></IconBtn><IconBtn label="Open lead" onClick={()=>actions.open(l)}><ChevronRight size={16}/></IconBtn></span></div>;})}</div></div>:<EmptyState text={leads.length?'No leads match these filters':'No leads yet'} action={leads.length?'Clear filters':'Import from Excel'} onAction={()=>leads.length?onFilters({}):actions.go('/import')}/>}
 <div className="mobile-leads">{display.slice(0,200).map(l=><button key={l.id} onClick={()=>actions.open(l)}><PriorityBadge value={l.priority}/><strong>{l.name}</strong><small>{l.company}</small><StageProgress stage={l.stage} mini/><FollowUpChip lead={l} compact/></button>)}</div>
 <footer className="panel-foot"><span>{display.length} rows</span><span>Total deal value <b>{rupee(display.reduce((a,l)=>a+l.value,0))}</b></span></footer>
 </div>
 {modal==='filters'&&<FilterBuilder filters={filters} change={onFilters} close={()=>setModal('')}/>}
 {modal==='columns'&&<Modal title="Columns" close={()=>setModal('')}><div className="column-list">{Object.keys(columnNames).sort((a,b)=>(columns.indexOf(a)<0?999:columns.indexOf(a))-(columns.indexOf(b)<0?999:columns.indexOf(b))).map(k=><div key={k}><label><input type="checkbox" disabled={['priority','name'].includes(k)} checked={columns.includes(k)} onChange={e=>setColumns(e.target.checked?[...columns,k]:columns.filter(c=>c!==k))}/>{columnNames[k]}</label>{columns.indexOf(k)>2&&<button className="text-btn" onClick={()=>{const list=[...columns],i=list.indexOf(k);[list[i-1],list[i]]=[list[i],list[i-1]];setColumns(list);}}>Move up</button>}</div>)}</div><div className="form-actions"><Btn onClick={()=>setColumns(compactColumns)}>Reset columns</Btn><Btn kind="primary" onClick={()=>setModal('')}>Done</Btn></div></Modal>}
 {modal==='view'&&<Modal title="Save current view" close={()=>setModal('')}><Field label="View name"><input value={viewName} onChange={e=>setViewName(e.target.value)} placeholder="My P1 this week"/></Field><label className="check-label"><input type="checkbox" checked={shared} onChange={e=>setShared(e.target.checked)}/> Share with the team</label><div className="form-actions"><Btn kind="primary" disabled={!viewName.trim()} onClick={()=>{set(s=>({views:[...s.views,{id:crypto.randomUUID(),name:viewName,owner:densityActor,shared,filters,group,columns,sort}]}));setModal('');setViewName('');actions.notify('View saved');}}>Save view</Btn></div></Modal>}
 </div>;
}
