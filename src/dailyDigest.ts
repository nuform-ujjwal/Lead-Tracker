import {dateInput,dateKey,daysBetween,halfLife,isOpen,status} from './reminderEngine';
import type {Lead,Settings,Stage,User} from './types';

export function dailyDigest(leads:Lead[],user:User,stages:Stage[],settings:Settings,now=new Date()){
 if(!settings.inApp||dateInput(now.toISOString()).slice(-5)<settings.digest)return null;
 const day=dateKey(now);
 const open=leads.filter(lead=>isOpen(lead)&&(user.role!=='Member'||lead.owner===user.id));
 return {
  id:'daily-digest:'+user.id+':'+day,
  overdue:open.filter(lead=>status(lead,now)==='Overdue').length,
  due:open.filter(lead=>status(lead,now)==='Due today').length,
  attention:open.filter(lead=>halfLife(lead,stages,now)||daysBetween(lead.updatedAt,now)>=settings.silence).length
 };
}
