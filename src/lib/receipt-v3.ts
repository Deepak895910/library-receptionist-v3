import jsPDF from "jspdf";
function formatDate(v:string){if(!v)return "-";const d=new Date(v+(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)?"T00:00:00Z":""));return isNaN(d.getTime())?v:d.toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});}
export function makeReceipt(
  libName: string,
  ownerName: string,
  ownerPhone: string,
  student: {name:string;phone:string;shift:string;seatNo:string;gender?:string|null},
  amount: number,
  durationLabel: string,
  mode: string,
  paymentDateStr: string,
  validUntilDateStr?: string,
  detail?: {cash?:number;online?:number;due?:number;discount?:number;receiptNo?:string;collectedBy?:string},
  download=false
): string {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a5" });
  const receiptNo = detail?.receiptNo || `LIB-${Date.now().toString().slice(-6)}`;
  const dateStr = formatDate(paymentDateStr);

  const validTill = validUntilDateStr ? formatDate(validUntilDateStr) : 'Not recorded';

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.8);
  doc.rect(8, 8, 132, 194, "S");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text((libName || "LIBRARY MANAGEMENT").toUpperCase(), 74, 22, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Contact: +91 ${ownerPhone || "9301530783"}`, 74, 28, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text("FEE PAYMENT RECEIPT", 74, 35, { align: "center" });

  doc.setDrawColor(226, 232, 240);
  doc.line(14, 39, 134, 39);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Receipt No: ${receiptNo}`, 14, 46);
  doc.text(`Payment Date: ${dateStr}`, 14, 52);
  doc.text(detail?.due!=null&&detail.due>0?"Status: PART PAYMENT":"Status: PAYMENT RECEIVED",134,46,{align:"right"});
  doc.text(`Payment Mode: ${mode.startsWith("Cash ₹")?"Cash + Online":mode}`, 134, 52, { align: "right" });

  doc.setFillColor(248, 250, 252);
  doc.rect(14, 57, 120, 26, "F");
  doc.setDrawColor(226, 232, 240);
  doc.rect(14, 57, 120, 26, "S");

  doc.setFont("helvetica", "bold");
  doc.setTextColor(15, 23, 42);
  doc.text(`Student: ${student.name}`, 18, 64);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(71, 85, 105);
  doc.text(`Phone: +91 ${student.phone}`, 18, 70);
  doc.text(`Shift: ${student.shift} Shift`, 18, 76);
  doc.text(`Gender: ${student.gender || "Not specified"}`, 130, 76, {align:"right"});

  const seatLabel =
    student.shift === "Random" || student.seatNo === "FLOATING"
      ? "Floating Seat (Unassigned)"
      : `Seat No: ${student.seatNo}`;
  doc.setFont("helvetica", "bold");
  doc.text(seatLabel, 130, 64, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text("Description", 14, 93);
  doc.text("Duration / Plan", 80, 93);
  doc.text("Amount", 134, 93, { align: "right" });
  doc.line(14, 96, 134, 96);

  doc.setFont("helvetica", "normal");
  doc.text("Library Seat Fee Payment", 14, 104);
  doc.text(`${durationLabel}`, 80, 104);
  doc.setFont("helvetica", "bold");
  doc.text(`INR ${amount}`, 134, 104, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Valid Till: ${validTill}`,14,110);
  if(detail?.due!=null)doc.text(`Remaining Due: INR ${detail.due}`,134,110,{align:"right"});
  if(detail?.cash!=null&&detail?.online!=null)doc.text(`Cash: INR ${detail.cash}   Online: INR ${detail.online}`,14,115);

  doc.setFillColor(241, 245, 249);
  doc.rect(14, 120, 120, 14, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text("Total Amount Paid:", 18, 129);
  doc.setTextColor(4, 120, 87);
  doc.text(`INR ${amount}`, 130, 129, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  if(detail?.discount)doc.text(`Discount: INR ${detail.discount}`,134,140,{align:"right"});
  if(detail?.collectedBy)doc.text(`Collected by: ${detail.collectedBy.slice(0,55)}`,14,140);
  doc.text("* Fee once paid is non-refundable.", 14, 146);
  doc.text("* Maintain discipline inside library premises.", 14, 151);
  doc.text("* Seat change is strictly not allowed.", 14, 156);

  doc.line(90, 172, 132, 172);
  doc.setFontSize(8);
  doc.text("Authorized Signatory", 111, 177, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 41, 59);
  doc.text(ownerName || "Manager", 111, 182, { align: "center" });

  if(download)doc.save(`${student.name.replace(/\s+/g, "_")}_Fee_Receipt.pdf`);

  const rawDataUri = doc.output("datauristring");
  return rawDataUri.split(",")[1];
}

