import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

registerHooks({resolve(specifier, context, next) {
 const tsModule=specifier.startsWith('.')&&context.parentURL?.includes('/src/')&&!/\.[a-z]+$/i.test(specifier);
 return next(tsModule?specifier+'.ts':specifier,context);
}});

const {dailyDigest}=await import('../src/dailyDigest.ts');
const {seedLeads,settings,stages,users}=await import('../src/seed.ts');
const {at,dateKey,shift}=await import('../src/reminderEngine.ts');
const [manager,member]=users;
const date='2026-12-06';
const before=at(date,'09:29');
const after=at(date,'09:30');
const make=(index,owner,day)=>({...seedLeads[index],owner,classification:'MQL',stage:1,
 dateAdded:shift(after,-25).toISOString(),updatedAt:after.toISOString(),nextFollowUp:at(day).toISOString(),reminders:[]});
const leads=[make(0,member.id,'2026-12-05'),make(1,member.id,date),make(2,users[2].id,date),
 {...make(3,member.id,'2026-12-05'),classification:'LOST'}];

assert.equal(dailyDigest(leads,manager,stages,settings,before),null);
assert.deepEqual(dailyDigest(leads,manager,stages,settings,after),{
 id:'daily-digest:anita:'+date,overdue:1,due:2,attention:3
});
assert.deepEqual(dailyDigest(leads,member,stages,settings,after),{
 id:'daily-digest:priya:'+date,overdue:1,due:1,attention:2
});
assert.equal(dailyDigest(leads,manager,stages,{...settings,inApp:false},after),null);
assert.equal(dailyDigest(leads,manager,stages,{...settings,digest:'10:00'},after),null);
assert.equal(dailyDigest(leads,manager,stages,settings,shift(after,1)).id,'daily-digest:anita:'+dateKey(shift(after,1)));
console.log('Daily digest timing, day changes, ownership scope, outcome filtering, and preferences passed.');
