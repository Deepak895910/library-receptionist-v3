import 'server-only';
import {db} from '@/lib/staff-auth';
import {makeReceipt} from '@/lib/receipt-v3';
import {normalizeIndianPhone,sendCrm,isMessagingLibrary,isActiveLibrary} from '@/lib/whatsapp-server';
import {waAllowed,waColumns} from '@/lib/wa-settings';
type Db=ReturnType<typeof db>;
async function flags(s:Db,lib:string){return s.from('libraries').select('plan_status,expiry_date,'+waColumns).eq('id',lib).maybeSingle();}
export async function sendReceipt(s:Db,r:any){
 if(r.status!=='approved')return 'not_ready';
 if(r.receipt_status!=='queued')return r.receipt_status;
 const [flag,admission]=await Promise.all([flags(s,r.library_id),s.from('staff_admission_requests_v3').select('id').eq('library_id',r.library_id).eq('initial_payment_id',r.id).eq('status','approved').limit(1)]);
 if(flag.error||admission.error)return 'queued';
 const kind=admission.data?.length?'admissionReceipt':'feeReceipt';
 if(!isActiveLibrary((flag.data||{}) as any)||!waAllowed(flag.data,kind)){
  await s.from('staff_payment_requests_v3').update({receipt_status:'disabled'}).eq('id',r.id).eq('library_id',r.library_id).eq('receipt_status','queued');return 'disabled';
 }
 const {data:claim,error}=await s.from('staff_payment_requests_v3').update({receipt_status:'sending'}).eq('id',r.id).eq('library_id',r.library_id).eq('receipt_status','queued').select('*').maybeSingle();
 if(error||!claim)return r.receipt_status;let state='failed';
 try{
  const phone=normalizeIndianPhone(claim.student_phone);if(!phone||!isMessagingLibrary(r.library_id))throw Error('Invalid recipient or library messaging not configured');
  const pdf=await buildApprovedReceipt(s,claim);
  const latest=await flags(s,r.library_id);
  if(latest.error||!isActiveLibrary((latest.data||{}) as any)||!waAllowed(latest.data,kind))state=latest.error?'queued':'disabled';
  else{
   const result=await sendCrm({phone,message:`${kind==='admissionReceipt'?'Admission fee receipt':'Fee receipt'}: ${claim.student_name}\nCash: INR ${claim.cash}\nOnline: INR ${claim.online}\nReceived: INR ${claim.amount}\nRemaining due: INR ${claim.remaining_due}`,fileBase64:pdf,fileType:'pdf',fileName:'Fee_Receipt.pdf'},'receipt-'+claim.id);
   state=result.ok?'submitted':result.error==='CRM authentication failed; check server configuration'||result.status===503||result.status===404?'failed':'check_delivery';
  }
 }catch{state='failed';}
 await s.from('staff_payment_requests_v3').update({receipt_status:state}).eq('id',claim.id).eq('library_id',r.library_id).eq('receipt_status','sending');return state;
}
export async function buildApprovedReceipt(s:Db,claim:any){
 if(claim.status!=='approved'||!claim.ledger_id)throw Error('Approved payment required');
 const [lib,ledger]=await Promise.all([s.from('libraries').select('name,owner_name,phone').eq('id',claim.library_id).single(),s.from('fee_payments').select('paid_until_date').eq('id',claim.ledger_id).eq('library_id',claim.library_id).single()]);
 if(lib.error||ledger.error||!lib.data||!ledger.data)throw Error('Receipt unavailable');
 const mode=Number(claim.cash)>0&&Number(claim.online)>0?'Cash + Online':Number(claim.cash)>0?'Cash':'UPI/Online';
 return makeReceipt(lib.data.name,lib.data.owner_name,lib.data.phone,{name:claim.student_name,phone:claim.student_phone,seatNo:claim.seat_no||'FLOATING',shift:claim.shift||'',gender:claim.student_gender||null},Number(claim.amount),claim.days?`${claim.days} Days`:`${claim.months} Month(s)`,mode,claim.payment_date,ledger.data.paid_until_date||undefined,{cash:Number(claim.cash),online:Number(claim.online),due:Number(claim.remaining_due),discount:Number(claim.discount_amount||0),receiptNo:'LIB-'+claim.id.slice(0,8)});
}
