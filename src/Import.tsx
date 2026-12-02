import {Check,ChevronLeft,ChevronRight,CloudUpload,Download,FileSpreadsheet,FolderOpen,History,Upload} from 'lucide-react';
import {useMemo,useRef,useState} from 'react';
import * as XLSX from 'xlsx';
import {actor,audit,blankLead,canEdit,classes,createLead,matches,nameFor,phone,priorities,set,state,transaction,undoImport,updateLead,useLeadStore,validation} from './leadService';
import {at,dateKey,firstDue,fmt} from './reminderEngine';
import {downloadTemplate,standardFields,workbook} from './spreadsheet';
import {Btn,EmptyState,Field,Modal,PageTitle,Panel,Select} from './ui';
import type {Activity,ImportRecord,Lead} from './types';
import type {LeadActions} from './Leads';
import {demoMode} from './supabaseClient';
const steps=['Upload','Map columns','Map values','Defaults','Duplicates','Validate','Import'];
const clean=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
const fields=['id','name','company','designation','email','phone','source','owner','responsible','priority','stage','classification','painPoint','expectedCycle','value','remarks','nextAction','nextFollowUp','dateAdded','reason','tags','interval','previous'];
const aliases:Record<string,string>={lead:'name',name:'name',fullname:'name',contactname:'name',organisation:'company',organization:'company',organizationcompany:'company',firm:'company',companyname:'company',organisationcompany:'company',mobile:'phone',phoneno:'phone',mobileno:'phone',mobilephone:'phone',contact:'phone',contactnumber:'phone',emailid:'email',emailaddress:'email',salesperson:'owner',handledby:'owner',assignedto:'owner',status:'classification',comments:'remarks',importantremarks:'remarks',requirements:'painPoint',salesstage:'stage',lostwinreason:'reason',leadsource:'source',nextfollowupdate:'nextFollowUp'};
const autoMap=(headers:string[])=>headers.map(h=>aliases[clean(h)]||fields.find(c=>[clean(c),clean(standardFields[c]||'')].includes(clean(h)))||'');
type Raw=unknown[][];
function sampleWorkbook(){
 const rows=[['Full Name','Organisation','Phone No','E-mail ID','Handled By','Priority','Sales Stage','Status','Comments']];
 rows.push(['Aarav Shah','Aarav Packaging Pvt Ltd','9876543000','aarav.shah@example.com','Priya Sharma','High','Proposal','SQL','Existing sample contact']);
 const priority=['High','Medium','Low'];
 for(let row=1;row<500;row++){
  const number=String(row).padStart(3,'0');
  rows.push(['Sample Contact '+number,'Fictional Company '+number,'00000'+String(row).padStart(5,'0'),
    'sample'+number+'@example.com','Rahul Verma',priority[row%priority.length],'Attitude','MQL','Fictional import test']);
 }
 const book=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'Leads');
 return new File([XLSX.write(book,{type:'array',bookType:'xlsx'})],'leaddesk-500-row-sample.xlsx');
}
function toDate(value:unknown,dateMode:string){
 if(value instanceof Date)return value.toISOString();
 if(typeof value==='number'){const d=XLSX.SSF.parse_date_code(value);if(!d)return '';return at([d.y,String(d.m).padStart(2,'0'),String(d.d).padStart(2,'0')].join('-'),String(d.H).padStart(2,'0')+':'+String(d.M).padStart(2,'0')).toISOString();}
 const s=String(value||'').trim();
 if(!s)return '';
 const match=s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?$/);
 if(match){let [,d,m,y,h,min]=match;if(dateMode==='MM/DD/YYYY')[d,m]=[m,d];const iso='20'.slice(0,Math.max(0,4-y.length))+y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0');const v=at(iso,h?h.padStart(2,'0')+':'+min:'10:00');return Number.isNaN(+v)||dateKey(v)!==iso?'':v.toISOString();}
 if(/^\d{4}-\d\d-\d\d$/.test(s)){const d=at(s);return Number.isNaN(+d)||dateKey(d)!==s?'':d.toISOString();}
 const d=new Date(s);return Number.isNaN(+d)?'':d.toISOString();
}
export function ImportScreen({leads,actions}:{leads:Lead[];actions:LeadActions}){
 const {users,stages,settings,imports}=useLeadStore(),allowed=actor().role!=='Member'||settings.memberImport;
 const fileInput=useRef<HTMLInputElement>(null);
 const [book,setBook]=useState<XLSX.WorkBook|null>(null),[sheet,setSheet]=useState(''),[file,setFile]=useState(''),[raw,setRaw]=useState<Raw>([]),[map,setMap]=useState<string[]>([]),[step,setStep]=useState(0),[error,setError]=useState(''),[loading,setLoading]=useState(false),[result,setResult]=useState<ImportRecord|null>(null),[exporting,setExporting]=useState(false);
 const [dateMode,setDateMode]=useState('DD/MM/YYYY'),[unknownOwner,setUnknownOwner]=useState('unassigned'),[defaults,setDefaults]=useState({priority:'P2',stage:String(stages[0].id),classification:'MQL',owner:actor().id}),[defaultAction,setDefaultAction]=useState('Schedule initial follow-up'),[dupeMode,setDupeMode]=useState('Skip'),[choices,setChoices]=useState<Record<number,string>>({}),[fixes,setFixes]=useState<Record<number,Partial<Lead>>>({}),[rowFilter,setRowFilter]=useState('All'),[previewPage,setPreviewPage]=useState(0);
 const dupeChoices=['Skip','Fill blanks only','Overwrite','Create anyway'];
 function selectSheet(workbook:XLSX.WorkBook,name:string){
  const rows=XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name],{header:1,blankrows:false,raw:true,defval:''});
  if(rows.length>20001||rows.length<2){setError(rows.length>20001?'This sheet exceeds the 20,000-row limit.':'The sheet needs a header and at least one data row.');setRaw([]);return;}
  setError('');setSheet(name);setRaw(rows);setMap(autoMap(rows[0].map(String)));setFixes({});setChoices({});
 }
 async function upload(f?:File){
  if(!f||!allowed)return;
  if(!/\.(xlsx|xls|csv)$/i.test(f.name)||f.size>10*1024*1024){setError('Choose an .xlsx, .xls or .csv file up to 10 MB.');return;}
  setLoading(true);setResult(null);
  try{const wb=XLSX.read(await f.arrayBuffer(),{type:'array',cellDates:false});setBook(wb);setFile(f.name);selectSheet(wb,wb.SheetNames.find(n=>n!=='Activities')||wb.SheetNames[0]);}catch{setError('This file couldn’t be read. Check the format and try again.');}finally{setLoading(false);}
 }
 const updateMode=map.includes('id');
 const parsed=useMemo(()=>{
  const existing=state().leads.filter(l=>!l.deletedAt);
  const keys=(l:Partial<Lead>)=>[l.id&&'id:'+l.id,l.email&&'e:'+l.email.trim().toLowerCase(),l.phone&&'p:'+phone(l.phone),l.name&&l.company&&'n:'+l.name.trim().toLowerCase()+'|'+l.company.trim().toLowerCase()].filter(Boolean) as string[];
  const index=new Map<string,Lead>();for(const l of existing)for(const key of keys(l))if(!index.has(key))index.set(key,l);
  return raw.slice(1).map((row,i)=>{
   const input:Record<string,unknown>={},custom:Record<string,unknown>={};
   map.forEach((key,j)=>{if(key&&row[j]!==''&&row[j]!==undefined&&row[j]!==null){if(key.startsWith('custom.'))custom[key.slice(7)]=row[j];else input[key]=row[j];}});
   const text=(key:string)=>String(input[key]??'').trim();
   const patch:Partial<Lead>={};
   for(const key of ['id','name','company','designation','email','source','painPoint','remarks','nextAction','reason'] as const)if(key in input)patch[key]=text(key);
   if(input.phone)patch.phone=phone(text('phone'));
   if(input.tags)patch.tags=text('tags').split(/[,;]/).map(x=>x.trim()).filter(Boolean);
   if(Object.keys(custom).length)patch.custom=custom;
   for(const k of ['value','expectedCycle','interval'] as const)if(k in input)patch[k]=Number(text(k).replace(/[^\d.\-]/g,''));
   const priority=({high:'P1',h:'P1','1':'P1',medium:'P2',m:'P2','2':'P2',low:'P3',l:'P3','3':'P3'}[clean(text('priority'))]||text('priority').toUpperCase()) as Lead['priority'];
   const warnings:string[]=[], errors:string[]=[];
   if(priority){if(priorities.includes(priority))patch.priority=priority;else warnings.push('Unknown priority');}
   if(input.stage){const key=clean(text('stage').replace(/^\d+\/\d+\s*[·-]?\s*/,'')), match=stages.find(s=>String(s.id)===key||clean(s.name)===key)||stages.find(s=>key.length>=4&&(clean(s.name).includes(key)||key.includes(clean(s.name))));if(match)patch.stage=match.id;else warnings.push('Unknown stage');}
   if(input.classification){const c=({won:'WIN',lost:'LOST'}[clean(text('classification'))]||text('classification').toUpperCase()) as Lead['classification'];if(classes.includes(c))patch.classification=c;else warnings.push('Unknown classification');}
   for(const key of ['owner','responsible'] as const)if(input[key]){const o=users.find(u=>[clean(u.id),clean(u.name)].includes(clean(text(key))));patch[key]=o?.id||unknownOwner;if(!o&&clean(text(key))!=='unassigned')warnings.push('Unknown '+key);}
   for(const key of ['dateAdded','nextFollowUp'] as const)if(input[key]){const d=toDate(input[key],dateMode);if(d)patch[key]=d;else errors.push('Invalid '+standardFields[key].toLowerCase());}
   Object.assign(patch,fixes[i]);
   const exact=patch.id?index.get('id:'+patch.id):undefined;
   const duplicate=exact||keys(patch).map(k=>index.get(k)).find(Boolean);
   if(patch.id&&!exact)warnings.push('Lead ID not found');
   const mode=choices[i]||(exact?'Overwrite':dupeMode);
   const base=blankLead();const owner=patch.owner||defaults.owner;
   const leaf:Lead={...base,priority:defaults.priority as Lead['priority'],stage:Number(defaults.stage),classification:defaults.classification as Lead['classification'],owner,responsible:owner,source:'Excel import',nextAction:defaultAction,...patch};
   leaf.nextFollowUp=patch.nextFollowUp||firstDue(leaf.priority,settings);
   if(text('previous'))leaf.activities=[{id:crypto.randomUUID(),type:'Note',date:leaf.dateAdded,user:actor().id,summary:text('previous')}];
   else leaf.activities=[{id:crypto.randomUUID(),type:'Note',date:leaf.dateAdded,user:actor().id,summary:'Imported from '+file+' on '+dateKey()}];
   const candidate=duplicate&&mode!=='Create anyway'?{...duplicate,...(mode==='Fill blanks only'?Object.fromEntries(Object.entries(patch).filter(([k])=>!duplicate[k as keyof Lead])):patch)}:leaf;
   if(duplicate&&!exact)warnings.push('Matches '+duplicate.id);
   if(duplicate&&!canEdit(duplicate)&&mode!=='Skip'&&mode!=='Create anyway')errors.push('This lead is read-only');
   if(!(duplicate&&mode==='Skip'))errors.push(...Object.values(validation(candidate)));
   const changed=duplicate?Object.entries(patch).filter(([k,v])=>!['id','dateAdded'].includes(k)&&JSON.stringify(duplicate[k as keyof Lead])!==JSON.stringify(v)):[];
   return {i,leaf,patch,duplicate,mode,errors,warnings,changed,row};
  });
 },[raw,map,stages,users,settings,defaults,defaultAction,unknownOwner,dateMode,fixes,choices,dupeMode,file]);
 const counts={ready:parsed.filter(p=>!p.errors.length&&!p.warnings.length).length,warnings:parsed.filter(p=>!p.errors.length&&p.warnings.length).length,errors:parsed.filter(p=>p.errors.length).length};
 async function run(){
  if(!allowed||!raw.length)return;
  setLoading(true);await new Promise(r=>setTimeout(r,60));
  const record:ImportRecord={id:crypto.randomUUID(),file,user:actor().id,date:new Date().toISOString(),created:[],updated:[],skipped:0};
  try{transaction(()=>{
  const importedByKey=new Map<string,Lead>();
  for(const row of parsed){
   if(row.errors.length){record.skipped++;continue;}
   const key=(row.leaf.email||row.leaf.phone||row.leaf.name+'|'+row.leaf.company).trim().toLowerCase();
   const inFile=importedByKey.get(key);
   const duplicate=row.duplicate||inFile;
   if(duplicate&&row.mode!=='Create anyway'){
    if(row.mode==='Skip'){record.skipped++;continue;}
    const actual=state().leads.find(l=>l.id===duplicate.id)||duplicate;
    const patch=row.mode==='Fill blanks only'?Object.fromEntries(Object.entries(row.patch).filter(([k])=>!actual[k as keyof Lead])):row.patch;
    const changed=Object.fromEntries(Object.entries(patch).filter(([field,value])=>
     field!=='id'&&field!=='dateAdded'&&JSON.stringify(actual[field as keyof Lead])!==JSON.stringify(value)));
    if(!Object.keys(changed).length){record.skipped++;continue;}
    const updated=updateLead(actual.id,changed);
    if(!updated||updated===actual){record.skipped++;continue;}
    if(!record.updated.some(l=>l.id===actual.id)&&!record.created.includes(actual.id))record.updated.push(actual);
   }else{const lead=createLead(row.leaf,{imported:true});record.created.push(lead.id);importedByKey.set(key,lead);}
  }
  const activities=book?.Sheets.Activities;
  if(activities){
   const updates=new Map<string,Activity[]>();
   for(const row of XLSX.utils.sheet_to_json<Record<string,unknown>>(activities,{defval:''})){
    const id=String(row['Lead ID']||''),email=String(row.Email||row.email||'').trim().toLowerCase();
    const lead=state().leads.find(l=>!l.deletedAt&&((id&&l.id===id)||(email&&l.email.toLowerCase()===email)));
    const date=toDate(row.Date,dateMode);if(!lead||!canEdit(lead)||!date||!row.Note)continue;
    const type=String(row.Type||'Note');const summary=String(row.Note);const list=updates.get(lead.id)||[];
    if([...lead.activities,...list].some(a=>+new Date(a.date)===+new Date(date)&&a.type===type&&a.summary===summary))continue;
    if(!record.created.includes(lead.id)&&!record.updated.some(l=>l.id===lead.id))record.updated.push(lead);
    list.push({id:crypto.randomUUID(),type:['Call','Meeting','Email','WhatsApp','Note','Stage change','Field change','Reminder done','Reminder snoozed'].includes(type)?type as Activity['type']:'Note',date,user:actor().id,summary,outcome:String(row.Outcome||'')});
    updates.set(lead.id,list);
   }
   set(s=>({leads:s.leads.map(l=>updates.has(l.id)?{...l,activities:[...l.activities,...updates.get(l.id)!]}:l)}));
  }
  for(const k of map.filter(k=>k.startsWith('custom.')).map(k=>k.slice(7)))if(!state().settings.customFields.some(f=>f.name===k))set(s=>({settings:{...s.settings,customFields:[...s.settings.customFields,{name:k,type:'Text'}]}}));
  set(s=>({imports:[record,...s.imports]}));audit('Import','',undefined,file+' · '+record.created.length+' created, '+record.updated.length+' updated');});setResult(record);actions.notify('Import completed',()=>undoImport(record));
  }catch{setError('The import could not be saved in this browser. Try a smaller file or free up browser storage.');}finally{setLoading(false);}
 }
 const people=[...users.filter(u=>u.active).map(u=>({value:u.id,label:u.name})),{value:'unassigned',label:'Unassigned'}];
 const reset=()=>{setStep(0);setRaw([]);setBook(null);setFile('');setResult(null);};
 const downloadErrors=()=>{const sh=XLSX.utils.aoa_to_sheet([[...raw[0].map(String),'Error'],...parsed.filter(r=>r.errors.length).map(r=>[...r.row,r.errors.join('; ')])]);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,sh,'Errors');workbook(wb,'leaddesk_import_errors.xlsx');};
 const pageRows=parsed.filter(p=>rowFilter==='All'||rowFilter==='Error'&&p.errors.length||rowFilter==='Warning'&&!p.errors.length&&p.warnings.length||rowFilter==='Ready'&&!p.errors.length&&!p.warnings.length);
 return <div><PageTitle title="Import / Export" subtitle="Move lead records between Lead Tracker and a spreadsheet." actions={<><Btn onClick={downloadTemplate}><Download size={16}/> Download template</Btn><Btn kind="primary" onClick={()=>actions.exportRows(leads)}><Download size={16}/> Export leads</Btn></>}/>
 <div className="panel import-panel">
 <div className="import-stepper">{steps.map((t,i)=><div key={t} className={i===step?'current':i<step?'complete':''}><i>{i<step?<Check size={13}/>:i+1}</i><span>{t}</span></div>)}</div>
 {step===0&&<div className="wizard-content"><h2>Upload a spreadsheet</h2><p>Choose an Excel or CSV file with one lead per row.</p><input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" hidden onChange={e=>upload(e.target.files?.[0])}/><button className="drop-file" disabled={!allowed||loading} title={allowed?'Choose a file':'Only managers and admins can import leads'} onClick={()=>fileInput.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();upload(e.dataTransfer.files[0]);}}>{file?<FileSpreadsheet size={28}/>:<CloudUpload size={30}/>}<strong>{loading?'Reading file…':file||'Click to upload or drag and drop'}</strong><small>.xlsx, .xls or .csv · Up to 10 MB and 20,000 rows</small></button>{demoMode&&!file&&<div className="toolbar"><Btn onClick={()=>upload(sampleWorkbook())} disabled={!allowed||loading}><FileSpreadsheet size={16}/> Use 500-row sample</Btn><small>Includes one existing contact to test duplicate handling.</small></div>}{book&&<Field label="Worksheet"><Select label="Worksheet" value={sheet} options={book.SheetNames.filter(s=>s!=='Activities')} onChange={n=>selectSheet(book,n)}/></Field>}{error&&<p className="error" role="alert">{error}</p>}</div>}
 {step===1&&<div className="wizard-content"><div className="toolbar spread"><div><h2>Map spreadsheet columns</h2><p>{updateMode?'Update mode · Existing leads match on Lead ID.':'Match each spreadsheet header to a Lead Tracker field.'}</p></div><div className="toolbar"><Btn onClick={()=>{localStorage.setItem('leaddesk-import-map',JSON.stringify(Object.fromEntries(raw[0].map((h,i)=>[clean(String(h)),map[i]]))));actions.notify('Mapping saved');}}>Save mapping</Btn><Btn onClick={()=>{const stored=JSON.parse(localStorage.getItem('leaddesk-import-map')||'{}');setMap(raw[0].map((h,i)=>stored[clean(String(h))]??map[i]));}}>Use saved mapping</Btn></div></div><div className="table-scroll"><table className="standard-table"><thead><tr><th>Spreadsheet header</th><th>Sample values</th><th>Lead Tracker field</th></tr></thead><tbody>{raw[0].map((h,i)=><tr key={i}><td>{String(h||'Column '+(i+1))}</td><td>{raw.slice(1,4).map(r=>String(r[i]??'')).join(' · ')}</td><td><Select label={String(h)} value={map[i]||''} onChange={v=>setMap(map.map((m,j)=>i===j?v:m))} options={[{value:'',label:'Skip column'},...fields.map(k=>({value:k,label:standardFields[k]})),...settings.customFields.map(f=>({value:'custom.'+f.name,label:f.name})),...(!settings.customFields.some(f=>f.name===String(h))?[{value:'custom.'+h,label:'Create custom field'}]:[])]}/></td></tr>)}</tbody></table></div></div>}
 {step===2&&<div className="wizard-content"><h2>Map field values</h2><p>Priority and stage names are matched automatically. Phone numbers are standardised to international format.</p><div className="form-grid"><Field label="Date format"><Select label="Date format" value={dateMode} options={['DD/MM/YYYY','MM/DD/YYYY']} onChange={setDateMode}/></Field><Field label="Unknown owner"><Select label="Unknown owner" value={unknownOwner} options={people} onChange={setUnknownOwner}/></Field></div></div>}
 {step===3&&<div className="wizard-content"><h2>Set defaults for blanks</h2><p>Defaults apply to new records. Existing leads keep their current values when a cell is blank.</p><div className="form-grid">{Object.entries({priority:priorities,stage:stages.map(s=>({value:s.id,label:s.name})),classification:classes,owner:people}).map(([k,opts])=><Field label={standardFields[k]} key={k}><Select label={standardFields[k]} value={defaults[k as keyof typeof defaults]} onChange={v=>setDefaults({...defaults,[k]:v})} options={opts}/></Field>)}<Field label="Next action"><input value={defaultAction} onChange={e=>setDefaultAction(e.target.value)}/></Field></div></div>}
 {step===4&&<div className="wizard-content"><div className="toolbar spread"><div><h2>Review duplicates</h2><p>Matching looks at Lead ID, email, phone and name with company.</p></div><Field label="Apply to all matches"><Select label="Apply to all matches" value={dupeMode} options={dupeChoices} onChange={v=>{setDupeMode(v);setChoices(Object.fromEntries(parsed.filter(p=>p.duplicate).map(p=>[p.i,v])));}}/></Field></div>{parsed.some(p=>p.duplicate)?<div className="table-scroll wizard-table"><table className="standard-table"><thead><tr><th>Row</th><th>Existing lead</th><th>Action</th></tr></thead><tbody>{parsed.filter(p=>p.duplicate).map(p=><tr key={p.i}><td>{p.i+2}</td><td>{p.duplicate!.name} · {p.duplicate!.company} · {p.duplicate!.id}</td><td><Select label={'Duplicate action for row '+(p.i+2)} value={p.mode} options={dupeChoices} onChange={v=>setChoices({...choices,[p.i]:v})}/></td></tr>)}</tbody></table></div>:<EmptyState text="No existing leads match the uploaded records."/>}</div>}
 {step===5&&<div className="wizard-content"><div className="toolbar spread"><div><h2>{updateMode?'Preview updated fields':'Validate and preview'}</h2><p>{counts.ready} ready · {counts.warnings} warnings · {counts.errors} errors</p></div><Select label="Filter validation rows" value={rowFilter} options={['All','Ready','Warning','Error']} onChange={v=>{setRowFilter(v);setPreviewPage(0);}}/></div><div className="table-scroll wizard-table"><table className="standard-table"><thead><tr><th>Row</th><th>Lead</th><th>Company</th><th>Status</th><th>{updateMode?'Before → after':'Details'}</th></tr></thead><tbody>{pageRows.slice(previewPage*50,previewPage*50+50).map(p=><tr key={p.i}><td>{p.i+2}</td><td><input aria-label={'Lead name row '+(p.i+2)} value={p.leaf.name} onChange={e=>setFixes({...fixes,[p.i]:{...fixes[p.i],name:e.target.value}})}/></td><td><input aria-label={'Company row '+(p.i+2)} value={p.leaf.company} onChange={e=>setFixes({...fixes,[p.i]:{...fixes[p.i],company:e.target.value}})}/></td><td><span className={'pill '+(p.errors.length?'p1':p.warnings.length?'p2':'win')}>{p.errors.length?'Error':p.warnings.length?'Warning':'Ready'}</span></td><td>{[...p.errors,...p.warnings,...(updateMode?p.changed.map(([k,v])=>standardFields[k]+': '+String(p.duplicate?.[k as keyof Lead]||'—')+' → '+String(v)):[])].join(' · ')||'—'}</td></tr>)}</tbody></table></div><div className="toolbar"><Btn disabled={!previewPage} onClick={()=>setPreviewPage(previewPage-1)}>Previous rows</Btn><small>Page {previewPage+1} of {Math.max(1,Math.ceil(pageRows.length/50))}</small><Btn disabled={(previewPage+1)*50>=pageRows.length} onClick={()=>setPreviewPage(previewPage+1)}>Next rows</Btn></div></div>}
 {step===6&&<div className="wizard-content">{result?<><span className="result-check"><Check size={23}/></span><h2>Import complete</h2><p>{result.created.length} created · {result.updated.length} updated · {result.skipped} skipped</p><div className="toolbar">{counts.errors>0&&<Btn onClick={downloadErrors}>Download error rows</Btn>}<Btn disabled={imports.find(r=>r.id===result.id)?.undone} onClick={()=>{undoImport(result);actions.notify('Import undone');}}>Undo import</Btn><Btn kind="primary" onClick={()=>actions.go('/leads')}>View leads</Btn></div></>:<><h2>{loading?'Importing leads…':'Ready to import'}</h2>{error&&<p className="error" role="alert">{error}</p>}<p>{parsed.length-counts.errors} rows can be processed. {counts.errors} rows with errors will be skipped.</p>{loading&&<progress aria-label="Import progress"/>}<Btn kind="primary" disabled={loading||!allowed} onClick={run}><Upload size={15}/> Import leads</Btn></>}</div>}
 <footer className="wizard-nav"><Btn disabled={!step||loading||Boolean(result)} onClick={()=>setStep(step-1)}><ChevronLeft size={15}/> Back</Btn>{result?<Btn onClick={reset}>Start another import</Btn>:step<6?<Btn kind="primary" disabled={!raw.length||loading} onClick={()=>{setPreviewPage(0);setStep(step+1);}}>Next <ChevronRight size={15}/></Btn>:null}</footer>
 </div>
 <Panel title="Import history" sub="Recent uploads and their results." action={<History size={18}/>} className="import-history">{imports.length?<div className="table-scroll"><table className="standard-table"><thead><tr><th>File</th><th>Imported by</th><th>Date</th><th>Created</th><th>Updated</th><th>Skipped</th><th>Action</th></tr></thead><tbody>{imports.map(r=><tr key={r.id}><td>{r.file}</td><td>{nameFor(r.user,users)}</td><td>{fmt(r.date,true)}</td><td>{r.created.length}</td><td>{r.updated.length}</td><td>{r.skipped}</td><td>{r.undone?'Undone':<Btn disabled={!allowed||Date.now()-+new Date(r.date)>86400000} onClick={()=>{undoImport(r);actions.notify('Import undone');}}>Undo import</Btn>}</td></tr>)}</tbody></table></div>:<EmptyState text="No spreadsheet imports yet."/>}</Panel>
 </div>;
}
