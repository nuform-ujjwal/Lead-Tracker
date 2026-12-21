import * as XLSX from 'xlsx';
import {strFromU8,strToU8,unzipSync,zipSync} from 'fflate';
import {audit,canExport,nameFor,state} from './leadService';
import {dateKey,daysBetween,fmt} from './reminderEngine';
import {columnNames,defaultColumns} from './Leads';
import type {Lead} from './types';
export const standardFields:Record<string,string>={id:'Lead ID',...columnNames,designation:'Designation',responsible:'Person responsible',reason:'Outcome reason',expectedCycle:'Expected lead cycle',remarks:'Important remarks',interval:'Reminder interval',previous:'Previous conversations'};
const escaped=(s:string)=>s.replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]||c));
export function download(data:BlobPart,filename:string,type:string){
 const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function workbook(file:XLSX.WorkBook,filename:string,columns:string[]=[],count=1){
 const data=new Uint8Array(XLSX.write(file,{bookType:'xlsx',type:'array'}));
 if(!columns.length){download(data,filename,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');return;}
 const zip=unzipSync(data);
 const sheet='xl/worksheets/sheet1.xml',style='xl/styles.xml';
 const col=(k:string)=>XLSX.utils.encode_col(columns.indexOf(k));
 let xml=strFromU8(zip[sheet]),styles=strFromU8(zip[style]);
 styles=styles.replace(/<fonts count="1">/, '<fonts count="2">').replace('</fonts>','<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>');
 styles=styles.replace(/<fills count="2">/,'<fills count="6">').replace('</fills>',['FF5145E7','FFFEF3F2','FFFFFAEB','FFEFF8FF'].map(color=>'<fill><patternFill patternType="solid"><fgColor rgb="'+color+'"/><bgColor indexed="64"/></patternFill></fill>').join('')+'</fills>');
 styles=styles.replace(/<cellXfs count="1">/,'<cellXfs count="5">').replace('</cellXfs>','<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/>'+[3,4,5].map(n=>'<xf numFmtId="0" fontId="0" fillId="'+n+'" borderId="0" xfId="0" applyFill="1"/>').join('')+'</cellXfs>');
 xml=xml.replace(/<sheetView workbookViewId="0"\/>/,'<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>').replace(/(<sheetView\b[^>]*>)(<\/sheetView>)/,'$1<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>$2');
 xml=xml.replace(/<row r="1"[^>]*>[\s\S]*?<\/row>/,r=>r.replace(/<c (r="[A-Z]+1")/g,'<c $1 s="1"'));
 if(columns.includes('priority'))xml=xml.replace(new RegExp('<c (r="'+col('priority')+'[2-9]\\d*"[^>]*)>(<v>P([123])<\\/v>)<\\/c>','g'),(_m,attr,value,p)=>'<c '+attr+' s="'+(Number(p)+1)+'">'+value+'</c>');
 const rules:Record<string,string[]>={priority:['P1','P2','P3'],classification:['MQL','SQL','WIN','LOST'],stage:state().stages.map(s=>s.name)};
 const list=Object.entries(rules).filter(([k])=>columns.includes(k)).map(([k,values])=>'<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="'+col(k)+'2:'+col(k)+Math.max(20001,count+1)+'"><formula1>"'+escaped(values.join(','))+'"</formula1></dataValidation>');
 if(list.length){const validations='<dataValidations count="'+list.length+'">'+list.join('')+'</dataValidations>';xml=xml.includes('<ignoredErrors')?xml.replace('<ignoredErrors',validations+'<ignoredErrors'):xml.replace('</worksheet>',validations+'</worksheet>');}
 zip[sheet]=strToU8(xml);zip[style]=strToU8(styles);
 download(zipSync(zip) as Uint8Array<ArrayBuffer>,filename,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
export function exportLeads(leads:Lead[],format:string,columns:string[]=defaultColumns,extras:string[]=[],dateFormat='DD/MM/YYYY',view='view'){
 const s=state(),allowed=leads.filter(canExport);
 const cols=[...new Set(['id',...columns])];
 const date=(v:string)=>!v?'':dateFormat==='Readable'?fmt(v):dateFormat==='ISO'?v:dateKey(v).split('-').reverse().join('/')+(v.includes('T')?' '+new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(v)):'');
 const field=(l:Lead,k:string):unknown=>k==='owner'||k==='responsible'?nameFor(String(l[k]),s.users):k==='stage'?s.stages.find(st=>st.id===l.stage)?.name:['dateAdded','nextFollowUp','updatedAt'].includes(k)?date(String(l[k as 'dateAdded'])):k==='cycle'?Math.round(daysBetween(l.dateAdded)/l.expectedCycle*100)+'%':k==='days'?daysBetween(l.dateAdded):k==='tags'?l.tags.join(', '):k.startsWith('custom.')?l.custom[k.slice(7)]:l[k as keyof Lead];
 const worksheet=XLSX.utils.aoa_to_sheet([cols.map(k=>standardFields[k]||k.replace('custom.','')),...allowed.map(l=>cols.map(k=>field(l,k)))]);
 worksheet['!autofilter']={ref:worksheet['!ref']||'A1'};
 worksheet['!cols']=cols.map(k=>({wch:k==='painPoint'||k==='nextAction'?32:k==='priority'?12:21}));
 const filename='leads_'+view+'_'+dateKey();
 if(format==='CSV')download('\uFEFF'+XLSX.utils.sheet_to_csv(worksheet),filename+'.csv','text/csv;charset=utf-8');
 else{
  const file=XLSX.utils.book_new();XLSX.utils.book_append_sheet(file,worksheet,'Leads');
  if(extras.includes('Activities'))XLSX.utils.book_append_sheet(file,XLSX.utils.json_to_sheet(allowed.flatMap(l=>l.activities.map(a=>({'Lead ID':l.id,Date:a.date,Type:a.type,Note:a.summary,Outcome:a.outcome})))),'Activities');
  if(extras.includes('Work log'))XLSX.utils.book_append_sheet(file,XLSX.utils.json_to_sheet(allowed.flatMap(l=>l.workLog.map(w=>({'Lead ID':l.id,Date:w.date,User:nameFor(w.user,s.users),Note:w.note,Stage:w.stage})))),'Work log');
  if(extras.includes('Stage history'))XLSX.utils.book_append_sheet(file,XLSX.utils.json_to_sheet(allowed.flatMap(l=>l.history.map(h=>({'Lead ID':l.id,Stage:s.stages.find(st=>st.id===h.stage)?.name,Entered:h.enteredAt,Left:h.leftAt,User:nameFor(h.movedBy,s.users)})))),'Stage history');
  workbook(file,filename+'.xlsx',cols,allowed.length);
 }
 audit('Export','',undefined,allowed.length+' leads · '+format);
 return allowed.length;
}
export function downloadTemplate(){
 const cols=['name','company','designation','email','phone','source','owner','responsible','priority','stage','classification','painPoint','expectedCycle','value','remarks','nextAction','nextFollowUp','dateAdded','reason','tags','previous'];
 const ws=XLSX.utils.aoa_to_sheet([cols.map(c=>standardFields[c]),['Ravi Shah','Example Manufacturing','Procurement Lead','ravi@example.com','+919876543210','Website',nameFor(state().actor,state().users),'','P2',state().stages[0].name,'MQL','Replacing manual order tracking',45,125000,'','Schedule first contact','','','','Enterprise','Met at a trade expo']]);
 ws['!autofilter']={ref:ws['!ref']!};ws['!cols']=cols.map(()=>({wch:23}));const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,ws,'Leads');workbook(book,'leaddesk_import_template.xlsx',cols);
}
export const g3Columns=['S.No.','Agency','City / Branch','Branch In-charge (Name & Designation)','Mobile No.','Address','Email ID(s)','Office Phone / Fax','Website','Linkedin','STATUS'];
export function downloadG3Template(){
 const ws=XLSX.utils.aoa_to_sheet([g3Columns,[1,'Example Advertising','Delhi','Mr. Ravi Shah (Branch Head); Ms. Neha Rao (Account Manager)','9876543210; 9876500000','101, Example Tower, Connaught Place, New Delhi-110001','ravi@example.com; neha@example.com','011-40000000','https://www.example.com/','https://www.linkedin.com/company/example/','']]);
 ws['!autofilter']={ref:ws['!ref']!};ws['!cols']=g3Columns.map(c=>({wch:c==='Address'||c.startsWith('Branch')?40:c==='S.No.'?7:24}));const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,ws,'G3 Sales');workbook(book,'g3_sales_master_template.xlsx',g3Columns);
}
