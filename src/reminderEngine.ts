import type {Lead, Priority, Settings, Stage} from './types';
export const DAY=86_400_000;
export const IST='Asia/Kolkata';
export const dateKey=(input:string|Date=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:IST,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(input));
export const at=(day:string,time='10:00')=>new Date(day+'T'+time+':00+05:30');
export const shift=(input:string|Date,days:number)=>new Date(+new Date(input)+days*DAY);
export const daysBetween=(start:string,end:string|Date=new Date())=>Math.round((+at(dateKey(end)) - +at(dateKey(start)))/DAY);
export const fmt=(input:string, time=false)=>input?new Intl.DateTimeFormat('en-IN',{timeZone:IST,day:'numeric',month:'short',...(time?{hour:'numeric',minute:'2-digit',hour12:true}:{year:'numeric'})}).format(new Date(input)).toLowerCase().replace(/\b[a-z]{3}\b/g,m=>['am','pm'].includes(m)?m:m[0].toUpperCase()+m.slice(1)):'—';
export const timeLabel=(input:string)=>input?new Intl.DateTimeFormat('en-IN',{timeZone:IST,hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(input)).toLowerCase():'—';
export const dateInput=(input:string)=>input?dateKey(input)+'T'+new Intl.DateTimeFormat('en-GB',{timeZone:IST,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(input)):'';
export const fromInput=(input:string)=>input?new Date(input+':00+05:30').toISOString():'';
export const isOpen=(l:Lead)=>l.classification!=='WIN'&&l.classification!=='LOST';
export const status=(l:Lead,now=new Date())=>{
 if(!l.nextFollowUp)return 'None';
 const day=dateKey(l.nextFollowUp),today=dateKey(now);
 if(day<today||l.reminders.some(r=>r.status==='missed'&&+new Date(r.dueAt)===+new Date(l.nextFollowUp)))return 'Overdue';
 return day===today?'Due today':'Upcoming';
};
export function sorted(leads:Lead[]){return [...leads].sort((a,b)=>a.priority.localeCompare(b.priority)||(a.nextFollowUp||'z').localeCompare(b.nextFollowUp||'z')||b.updatedAt.localeCompare(a.updatedAt));}
export function halfLife(lead:Lead,stages:Stage[],now=new Date()){return isOpen(lead)&&daysBetween(lead.dateAdded,now)/lead.expectedCycle>=.5&&stages.findIndex(s=>s.id===lead.stage)<stages.findIndex(s=>s.id===7);}
function working(d:Date,settings:Settings){return settings.workingDays.includes(new Date(dateKey(d)+'T12:00Z').getUTCDay());}
function nextDay(d:Date,settings:Settings){let next=at(dateKey(shift(d,1)),settings.start);while(!working(next,settings))next=shift(next,1);return next;}
export function firstDue(priority:Priority,settings:Settings,now=new Date()){
  const rule=settings.rules[priority];
  if(rule.unit==='days'){let due=at(dateKey(now),settings.start);for(let i=0;i<rule.first;i++)due=nextDay(due,settings);return due.toISOString();}
  let cursor=new Date(now), remaining=rule.first*3_600_000;
  while(remaining>0){
    const start=at(dateKey(cursor),settings.start),end=at(dateKey(cursor),settings.end);
    if(!working(cursor,settings)||cursor>=end){cursor=nextDay(cursor,settings);continue;}
    if(cursor<start)cursor=start;
    const available=+end-+cursor;
    if(remaining<=available)return new Date(+cursor+remaining).toISOString();
    remaining-=available;cursor=nextDay(cursor,settings);
  }
  return cursor.toISOString();
}
export function repeatDue(lead:Lead,settings:Settings,now=new Date()){
  const days=lead.interval??(lead.classification==='WIN'?settings.won:[8,9].includes(lead.stage)?settings.postSale:settings.rules[lead.priority].repeat);
  if(!days||lead.classification==='LOST')return '';
  let due=at(dateKey(shift(now,days)),settings.start);while(!working(due,settings))due=shift(due,1);return due.toISOString();
}
