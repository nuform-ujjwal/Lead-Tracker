import {Check,ChevronLeft,ChevronRight,CloudUpload,Download,FileSpreadsheet,FolderOpen,History,Upload} from 'lucide-react';
import {useEffect,useMemo,useRef,useState} from 'react';
import * as XLSX from 'xlsx';
import {actor,audit,blankLead,canEdit,classes,createLead,matches,nameFor,phone,priorities,set,state,transaction,undoImport,updateLead,useLeadStore,validation} from './leadService';
import {at,dateKey,firstDue,fmt} from './reminderEngine';
import {downloadG3Template,downloadTemplate,standardFields,workbook} from './spreadsheet';
import {Btn,EmptyState,Field,Modal,PageTitle,Panel,Select} from './ui';
import type {Activity,ImportRecord,Lead} from './types';
import type {LeadActions} from './Leads';
import {demoMode} from './supabaseClient';
const steps=['Upload','Map columns','Map values','Defaults','Duplicates','Validate','Import'];
const clean=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
const fields=['id','name','company','designation','email','phone','source','owner','responsible','priority','stage','classification','painPoint','expectedCycle','value','remarks','nextAction','nextFollowUp','dateAdded','reason','tags','interval','previous'];
const aliases:Record<string,string>={lead:'name',name:'name',fullname:'name',contactname:'name',organisation:'company',organization:'company',organizationcompany:'company',firm:'company',companyname:'company',organisationcompany:'company',mobile:'phone',phoneno:'phone',mobileno:'phone',mobilephone:'phone',contact:'phone',contactnumber:'phone',emailid:'email',emailaddress:'email',salesperson:'owner',handledby:'owner',assignedto:'owner',status:'classification',comments:'remarks',importantremarks:'remarks',requirements:'painPoint',salesstage:'stage',lostwinreason:'reason',leadsource:'source',nextfollowupdate:'nextFollowUp',agency:'company',agencyname:'company',branchincharge:'name',branchinchargenamedesignation:'name',emailids:'email',citybranch:'custom.City / Branch',city:'custom.City / Branch',address:'custom.Address',officephonefax:'custom.Office Phone / Fax',officephone:'custom.Office Phone / Fax',website:'custom.Website',linkedin:'custom.Linkedin'};
const autoMap=(headers:string[])=>headers.map(h=>aliases[clean(h)]||fields.find(c=>[clean(c),clean(standardFields[c]||'')].includes(clean(h)))||'');
const splitCell=(s:string,pattern:RegExp)=>s.split(pattern).map(x=>x.trim()).filter(Boolean);
// G3-style sheets list several contacts, mobiles or emails in one cell: the first fills the lead, the rest are kept as custom fields.
function contactParts(cell:string){
 const [first='',...others]=splitCell(cell,/;|\n/);
 const match=first.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
 return {name:(match?match[1]:first).replace(/^(mr|mrs|ms|dr)\.?\s+/i,'').trim(),designation:match?.[2].trim()||'',others:others.join('; ')};
}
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
  setError('');setResult(null);setSheet(name);setRaw(rows);setMap(autoMap(rows[0].map(String)));setFixes({});setChoices({});
 }
 async function upload(f?:File){
  if(!f||!allowed)return;
  if(!/\.(xlsx|xls|csv)$/i.test(f.name)||f.size>10*1024*1024){setError('Choose an .xlsx, .xls or .csv file up to 10 MB.');return;}
  setLoading(true);setResult(null);
  try{const wb=XLSX.read(await f.arrayBuffer(),{type:'array',cellDates:false});setBook(wb);setFile(f.name);selectSheet(wb,wb.SheetNames.find(n=>n!=='Activities')||wb.SheetNames[0]);setPending(true);}catch{setError('This file couldn’t be read. Check the format and try again.');}finally{setLoading(false);}
 }
 const [pending,setPending]=useState(false);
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
   if(input.name){const c=contactParts(text('name'));patch.name=c.name;if(c.designation&&!text('designation'))patch.designation=c.designation;if(c.others)custom['Other contacts']=c.others;}
   if(input.phone){const [first='',...rest]=splitCell(text('phone'),/[;,\/\n]/);patch.phone=phone(first);if(rest.length)custom['Alternate mobile']=rest.join('; ');}
   if(input.email){const [first='',...rest]=splitCell(text('email'),/[;,\s]+/);patch.email=first;if(rest.length)custom['Other emails']=rest.join('; ');}
   if(input.tags)patch.tags=text('tags').split(/[,;]/).map(x=>x.trim()).filter(Boolean);
   for(const k of ['value','expectedCycle','interval'] as const)if(k in input)patch[k]=Number(text(k).replace(/[^\d.\-]/g,''));
   const priority=({high:'P1',h:'P1','1':'P1',medium:'P2',m:'P2','2':'P2',low:'P3',l:'P3','3':'P3'}[clean(text('priority'))]||text('priority').toUpperCase()) as Lead['priority'];
   const warnings:string[]=[], errors:string[]=[];
   if(priority){if(priorities.includes(priority))patch.priority=priority;else warnings.push('Unknown priority');}
   if(input.stage){const key=clean(text('stage').replace(/^\d+\/\d+\s*[·-]?\s*/,'')), match=stages.find(s=>String(s.id)===key||clean(s.name)===key)||stages.find(s=>key.length>=4&&(clean(s.name).includes(key)||key.includes(clean(s.name))));if(match)patch.stage=match.id;else warnings.push('Unknown stage');}
   if(input.classification){const c=({won:'WIN',lost:'LOST'}[clean(text('classification'))]||text('classification').toUpperCase()) as Lead['classification'];if(classes.includes(c))patch.classification=c;else{custom.Status=text('classification');warnings.push('Status kept as a custom field');}}
   for(const key of ['owner','responsible'] as const)if(input[key]){const o=users.find(u=>[clean(u.id),clean(u.name)].includes(clean(text(key))));patch[key]=o?.id||unknownOwner;if(!o&&clean(text(key))!=='unassigned')warnings.push('Unknown '+key);}
   for(const key of ['dateAdded','nextFollowUp'] as const)if(input[key]){const d=toDate(input[key],dateMode);if(d)patch[key]=d;else errors.push('Invalid '+standardFields[key].toLowerCase());}
   if(Object.keys(custom).length)patch.custom=custom;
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
 useEffect(()=>{if(pending&&raw.length){setPending(false);void run();}else if(pending&&error)setPending(false);},[pending,raw,error]);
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
  for(const k of new Set([...map.filter(k=>k.startsWith('custom.')).map(k=>k.slice(7)),...parsed.flatMap(p=>p.errors.length?[]:Object.keys(p.patch.custom||{}))]))if(!state().settings.customFields.some(f=>f.name===k))set(s=>({settings:{...s.settings,customFields:[...s.settings.customFields,{name:k,type:'Text'}]}}));
  set(s=>({imports:[record,...s.imports]}));audit('Import','',undefined,file+' · '+record.created.length+' created, '+record.updated.length+' updated');});setResult(record);actions.notify('Import completed',()=>undoImport(record));
  }catch{setError('The import could not be saved in this browser. Try a smaller file or free up browser storage.');}finally{setLoading(false);}
 }
 const people=[...users.filter(u=>u.active).map(u=>({value:u.id,label:u.name})),{value:'unassigned',label:'Unassigned'}];
 const reset=()=>{setStep(0);setRaw([]);setBook(null);setFile('');setResult(null);};
 const downloadErrors=()=>{const sh=XLSX.utils.aoa_to_sheet([[...raw[0].map(String),'Error'],...parsed.filter(r=>r.errors.length).map(r=>[...r.row,r.errors.join('; ')])]);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,sh,'Errors');workbook(wb,'leaddesk_import_errors.xlsx');};
 const pageRows=parsed.filter(p=>rowFilter==='All'||rowFilter==='Error'&&p.errors.length||rowFilter==='Warning'&&!p.errors.length&&p.warnings.length||rowFilter==='Ready'&&!p.errors.length&&!p.warnings.length);
  return <div><PageTitle title="Import leads" subtitle="Download the template, fill one lead per row, then upload it."/>
  <div className="panel simple-import">
   <input ref={fileInput} type="file" accept=".xlsx,.xls,.csv" hidden onChange={e=>{upload(e.target.files?.[0]);e.target.value='';}}/>
   <div className="toolbar">
    <Btn onClick={downloadG3Template}><Download size={16}/> Download template</Btn>
    <Btn kind="primary" disabled={!allowed||loading} title={allowed?undefined:'Only managers and admins can import leads'} onClick={()=>fileInput.current?.click()}><Upload size={16}/> {loading?'Importing…':'Upload Excel'}</Btn>
   </div>
   {error&&<p className="error" role="alert">{error}</p>}
   {result&&<p role="status">{result.created.length} leads added{result.updated.length?' · '+result.updated.length+' updated':''}{result.skipped?' · '+result.skipped+' skipped (already added or missing a name/company)':''}.</p>}
  </div>
 </div>;
}
