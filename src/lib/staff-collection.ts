// All amounts are accumulated in integer paise. Approved admissions are already
// represented by payment rows, and are deliberately excluded from admission totals.
type Amount = number|string|null;
type Payment = {cash:Amount;online:Amount;status:string;payment_date:string};
type Admission = {initial_cash:Amount;initial_online:Amount;status:string;initial_payment_date:string|null};
type Handover = {amount:Amount;status:string};
export function collectionSummary(day:string,payments:Payment[],admissions:Admission[],handovers:Handover[]){
 const paise=(v:Amount)=>{const n=Number(v??0);if(!Number.isFinite(n)||n<0)throw Error('Invalid collection amount');return Math.round(n*100);};
 let cash=0,online=0,approvedCount=0,pendingToday=0,pendingPayments=0,pendingAdmissions=0,rejectedToday=0,approvedCash=0,handed=0,handoverPending=0;
 for(const p of payments){const c=paise(p.cash),o=paise(p.online),onDay=p.payment_date===day;if(p.status==='approved'){approvedCash+=c;if(onDay){cash+=c;online+=o;approvedCount++;}}else if(p.status==='pending'){pendingPayments++;if(onDay)pendingToday+=c+o;}else if(p.status==='rejected'&&onDay)rejectedToday+=c+o;}
 for(const a of admissions){if(a.status==='pending'){pendingAdmissions++;if(a.initial_payment_date===day)pendingToday+=paise(a.initial_cash)+paise(a.initial_online);}else if(a.status==='rejected'&&a.initial_payment_date===day)rejectedToday+=paise(a.initial_cash)+paise(a.initial_online);}
 for(const h of handovers){if(h.status==='approved')handed+=paise(h.amount);else if(h.status==='pending')handoverPending+=paise(h.amount);}
 return {day,cash:cash/100,online:online/100,approvedTotal:(cash+online)/100,approvedCount,pendingToday:pendingToday/100,pendingPayments,pendingAdmissions,rejectedToday:rejectedToday/100,approvedCash:approvedCash/100,handed:handed/100,cashBalance:(approvedCash-handed)/100,handoverPending:handoverPending/100,availableHandover:Math.max(0,approvedCash-handed-handoverPending)/100};
}
