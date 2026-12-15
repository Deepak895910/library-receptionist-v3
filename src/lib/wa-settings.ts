export const waKeys=['master','feeReceipt','admissionReceipt','autoReminder','manualReminder','custom','inquiry','hold','resume'] as const;
export type WaKey=typeof waKeys[number];
export type WaSettings=Record<WaKey,boolean>;
export const waColumns='whatsapp_crm_enabled,wa_fee_receipt_enabled,wa_admission_receipt_enabled,auto_reminder_enabled,wa_manual_reminder_enabled,wa_custom_message_enabled,wa_inquiry_message_enabled,wa_hold_enabled,wa_resume_enabled';
export function waSettings(row:any):WaSettings {
 return {master:row?.whatsapp_crm_enabled===true,feeReceipt:row?.wa_fee_receipt_enabled===true,admissionReceipt:row?.wa_admission_receipt_enabled===true,autoReminder:row?.auto_reminder_enabled!==false,manualReminder:row?.wa_manual_reminder_enabled===true,custom:row?.wa_custom_message_enabled===true,inquiry:row?.wa_inquiry_message_enabled===true,hold:row?.wa_hold_enabled===true,resume:row?.wa_resume_enabled===true};
}
export function waAllowed(row:any,kind:Exclude<WaKey,'master'>){const flags=waSettings(row);return flags.master&&flags[kind]===true;}
export function validWaSettings(x:unknown):x is WaSettings{return !!x&&typeof x==='object'&&waKeys.every(k=>typeof (x as Record<string,unknown>)[k]==='boolean');}
export type ManualWaPurpose='feeReceipt'|'manualReminder'|'custom'|'inquiry';
