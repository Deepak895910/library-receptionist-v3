"use client";
import {privateMutation,cacheGeneration,readPrivateMemory,writePrivateMemory,clearPrivateMemory} from "@/lib/private-memory-cache";

import { useMemo, useState, useEffect, Suspense, useRef, useDeferredValue } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import {usePrivateIdentity} from "@/components/private-session-gate";
import AdmissionWelcomeSettings from "@/components/admission-welcome-settings";
import StaffCollectionCard from "@/components/staff-collection-card";
import { sendLibraryWhatsApp as sendWhatsAppAlert, clearMessagingSession } from "@/lib/whatsapp-client";

type Shift = "Morning" | "Evening" | "Full Day" | "Random";
type Status = "Paid" | "Due Today" | "Overdue" | "Left" | "On Hold";
type Filter = "all" | "due" | "overdue" | "paid" | "left" | "hold" | "custom";
type PaymentMode = "Cash" | "UPI/Online" | "Cash + Online";
type DashboardTab = "students" | "seats" | "inquiries" | "feedbacks" | "payments";
type PaymentDatePreset = "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month" | "this_year" | "last_year" | "all_time" | "custom";
type PaymentModeFilter = "all" | "cash" | "online";

type Student = {
  id: string;
  seatNo: string;
  name: string;
  phone: string;
  shift: Shift;
  monthlyFee: number;
  joiningDate: string;
  billingCycleDay?: number;
  lastPaidDate: string | null;
  lastPaymentDate?: string | null;
  lastPaymentMode?: string | null;
  dueDate: string;
  status: Status;
  pendingMonths: number;
  balanceDue?: number;
  reminderPauseUntil?: string | null;
  gender?: string | null;
  photoPath?: string | null;
  photoUrl?: string | null;
};

type FeedbackItem = {
  id: string;
  library_id: string;
  student_name: string;
  phone: string;
  seat_no?: string | null;
  rating: number;
  category: string;
  message: string;
  status: string;
  created_at: string;
};

type Inquiry = {
  id: string;
  name: string;
  phone: string;
  interested_shift: Shift;
  interested_seat?: string | null;
  notes: string;
  status: "pending" | "interested" | "admitted" | "closed";
  gender?: string|null; expected_joining_date?:string|null; follow_up_date?:string|null; whatsapp_opt_in?:boolean;
  created_at: string;
  last_called_at?: string | null;
};

type PaymentRecord = {
  id: string;
  library_id?: string;
  student_id?: string;
  student_name?: string | null;
  seat_no?: string | null;
  cash_amount?: number | null;
  online_amount?: number | null;
  remaining_due?: number | null;
  staff_request_id?: string | null;
  collected_by?: string | null;
  collector_kind?: string | null;
  amount_paid: number;
  months_count: number;
  payment_mode: string;
  payment_date: string;
  paid_until_date: string | null;
  created_at: string;
};

type LibraryNote = { id: string; library_id: string; title: string; content: string; created_at: string; updated_at?: string };
type LibraryLocker = { id: string; library_id: string; locker_no: string; student_id: string | null; student_name: string | null; remarks: string | null; created_at: string };

type ExpenseRecord = {
  id: string;
  library_id: string;
  title: string;
  amount: number;
  category: string;
  expense_date: string;
  created_at: string;
};

type LibraryInfo = {
  id: string;
  name: string;
  owner_name: string;
  phone: string;
  plan_status: string;
  expiry_date: string;
  seats_config?: string;
  logo_url?: string;
  auto_reminder_enabled?: boolean;
  whatsapp_crm_enabled?: boolean;
};

const SUPER_ADMIN_WHATSAPP = "919301530783";
function formatINR(amount: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(dateStr: string | null) {
  if (!dateStr) return "-";
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function shiftBadge(shift: Shift) {
  if (shift === "Morning") return "bg-amber-100 text-amber-900 border border-amber-300 font-bold";
  if (shift === "Evening") return "bg-blue-100 text-blue-900 border border-blue-300 font-bold";
  if (shift === "Full Day") return "bg-purple-100 text-purple-900 border border-purple-300 font-bold";
  return "bg-rose-100 text-rose-900 border border-rose-300 font-bold";
}

function statusBadge(status: Status) {
  if (status === "Paid") return "bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold";
  if (status === "Overdue") return "bg-rose-100 text-rose-800 border border-rose-300 font-bold";
  if (status === "On Hold") return "bg-amber-100 text-amber-900 border border-amber-300 font-bold";
  if (status === "Left") return "bg-slate-100 text-slate-600 border border-slate-300 font-bold";
  return "bg-amber-100 text-amber-800 border border-amber-300 font-bold";
}

const SEAT_COLLATOR = { numeric: true, sensitivity: "base" } as const;

function parseCustomSeats(input: string): string[] {
  const parts = input.split(",").map((p) => p.trim()).filter(Boolean);
  const result: string[] = [];

  parts.forEach((part) => {
    const match = part.match(/^([A-Za-z_-]*)(\d+)\s*-\s*([A-Za-z_-]*)(\d+)$/);
    if (match) {
      const prefix1 = match[1] || "";
      const start = parseInt(match[2], 10);
      const prefix2 = match[3] || prefix1;
      const end = parseInt(match[4], 10);

      const prefix = prefix1 || prefix2;
      const min = Math.min(start, end);
      const max = Math.max(start, end);

      for (let i = min; i <= max; i++) {
        result.push(`${prefix}${i}`);
      }
    } else {
      result.push(part);
    }
  });

  return Array.from(new Set(result));
}

function getLocalDateString(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getPaymentDateBounds(
  preset: PaymentDatePreset,
  customFrom: string,
  customTo: string,
  now: Date = new Date()
): { from: string | null; to: string | null } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dateString = (date: Date) => getLocalDateString(date);
  const addDays = (date: Date, days: number) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

  switch (preset) {
    case "today":
      return { from: dateString(today), to: dateString(today) };
    case "yesterday": {
      const yesterday = addDays(today, -1);
      return { from: dateString(yesterday), to: dateString(yesterday) };
    }
    case "this_week": {
      const monday = addDays(today, -((today.getDay() + 6) % 7));
      return { from: dateString(monday), to: dateString(today) };
    }
    case "last_week": {
      const thisMonday = addDays(today, -((today.getDay() + 6) % 7));
      const lastMonday = addDays(thisMonday, -7);
      return { from: dateString(lastMonday), to: dateString(addDays(thisMonday, -1)) };
    }
    case "this_month":
      return { from: dateString(new Date(today.getFullYear(), today.getMonth(), 1)), to: dateString(today) };
    case "last_month":
      return {
        from: dateString(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
        to: dateString(new Date(today.getFullYear(), today.getMonth(), 0)),
      };
    case "this_year":
      return { from: dateString(new Date(today.getFullYear(), 0, 1)), to: dateString(today) };
    case "last_year":
      return {
        from: dateString(new Date(today.getFullYear() - 1, 0, 1)),
        to: dateString(new Date(today.getFullYear() - 1, 11, 31)),
      };
    case "custom":
      return { from: customFrom || null, to: customTo || null };
    case "all_time":
    default:
      return { from: null, to: null };
  }
}

function cashPart(p:PaymentRecord){return p.cash_amount!=null?Number(p.cash_amount):isCashPayment(p.payment_mode)?Number(p.amount_paid):0;}
function onlinePart(p:PaymentRecord){return p.online_amount!=null?Number(p.online_amount):!isCashPayment(p.payment_mode)?Number(p.amount_paid):0;}
function paymentLabel(p:PaymentRecord){return cashPart(p)>0&&onlinePart(p)>0?`Cash ₹${cashPart(p)} + Online ₹${onlinePart(p)}`:p.payment_mode;}
function isCashPayment(mode: string | null | undefined): boolean {
  return (mode || "").trim().toLowerCase() === "cash";
}

async function downloadReceiptPDF(libName:string,ownerName:string,ownerPhone:string,student:Student,amount:number,durationLabel:string,mode:string,paymentDateStr=getLocalDateString(),validUntilDateStr?:string,detail?:{cash?:number;online?:number;due?:number;discount?:number;receiptNo?:string;collectedBy?:string}) {try{const {makeReceipt}=await import("@/lib/receipt-v3");return makeReceipt(libName,ownerName,ownerPhone,student,amount,durationLabel,mode,paymentDateStr,validUntilDateStr,detail,true);}catch{alert("Receipt PDF could not open. Download it from payment history.");}}

function calculateMonthlyDue(
  joiningDateStr: string,
  lastPaidDateStr: string | null,
  rawStatus?: string
): { dueDateText: string; status: Status; pendingMonths: number } {
  if (rawStatus === "left") {
    return { dueDateText: "-", status: "Left", pendingMonths: 0 };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const jParts = (joiningDateStr || getLocalDateString()).split("-").map(Number);
  const joinYear = jParts[0];
  const joinMonth = jParts[1] - 1;
  const joinDay = jParts[2] || 1;

  if (!lastPaidDateStr) {
    const firstDueDate = new Date(joinYear, joinMonth, joinDay);
    firstDueDate.setHours(0, 0, 0, 0);

    const dueDateText = firstDueDate.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

    const diffTime = today.getTime() - firstDueDate.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 0) {
      return { dueDateText, status: "Due Today", pendingMonths: 1 };
    } else if (diffDays > 0) {
      const monthDiff = diffDays > 30 ? Math.max(2, Math.floor(diffDays / 30) + 1) : 1;
      return { dueDateText, status: "Overdue", pendingMonths: monthDiff };
    } else {
      return { dueDateText, status: "Paid", pendingMonths: 0 };
    }
  }

  const pParts = lastPaidDateStr.split("-").map(Number);
  const targetDue = new Date(pParts[0], pParts[1] - 1, pParts[2] || joinDay);
  targetDue.setHours(0, 0, 0, 0);

  const dueDateText = targetDue.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const diffTime = today.getTime() - targetDue.getTime();
  const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return { dueDateText, status: "Due Today", pendingMonths: 1 };
  } else if (diffDays > 0) {
    const monthDiff = diffDays > 30 ? Math.max(2, Math.floor(diffDays / 30) + 1) : 1;
    return { dueDateText, status: "Overdue", pendingMonths: monthDiff };
  } else {
    return { dueDateText, status: "Paid", pendingMonths: 0 };
  }
}

function LibraryView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const libId = searchParams.get("id");
  const identity=usePrivateIdentity();
  const verifiedRole=identity?.role;const verifiedLibraryId=identity?.libraryId;

  const [activeTab, setActiveTab] = useState<DashboardTab>("students");
  const role=verifiedRole==="staff"?"staff":"owner";
  const [staffPending,setStaffPending]=useState<string[]>([]);
  const [staffPermissions,setStaffPermissions]=useState<{students?:boolean;collect?:boolean;admission?:boolean;photo?:boolean;discount?:boolean;inquiries?:boolean;inquiry_delete?:boolean}>({});
  const isStaff=role==="staff";
  const [snapshotVisible,setSnapshotVisible]=useState(false);
  const [dashboardReady,setDashboardReady]=useState(false);
  const [dashboardError,setDashboardError]=useState("");
  const canCollect=dashboardReady&&!snapshotVisible&&(!isStaff||staffPermissions.collect===true);
  const canAdmit=dashboardReady&&!snapshotVisible&&(!isStaff||staffPermissions.admission===true);
  const canInquiry=dashboardReady&&!snapshotVisible&&(!isStaff||staffPermissions.inquiries===true);
  const canDeleteInquiry=canInquiry&&(!isStaff||staffPermissions.inquiry_delete===true);
  const [isAuthorized, setIsAuthorized] = useState<boolean | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [currentLib, setCurrentLib] = useState<LibraryInfo | null>(null);
  const [isLibraryActive, setIsLibraryActive] = useState<boolean | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [inquiryCount,setInquiryCount]=useState(0),[feedbackCount,setFeedbackCount]=useState(0);
  const [inquiryBusy,setInquiryBusy]=useState(false),[inquiryError,setInquiryError]=useState("");
  const [inquiryFilter,setInquiryFilter]=useState("all"),[inquirySearch,setInquirySearch]=useState("");
  const [inquiryLoading,setInquiryLoading]=useState(false),[inquiryRefresh,setInquiryRefresh]=useState(0);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const deferredQuery=useDeferredValue(query);
  const [studentLimit,setStudentLimit]=useState(40);
  const [genderFilter,setGenderFilter]=useState("all");
  const paymentRequestId=useRef("");
  const [showModal, setShowModal] = useState(false);
  const [showWelcomeSettings,setShowWelcomeSettings]=useState(false);
  const [welcomeOptIn,setWelcomeOptIn]=useState(false);
  const [admissionCash,setAdmissionCash]=useState("0");
  const [admissionOnline,setAdmissionOnline]=useState("0");
  const [admissionDiscount,setAdmissionDiscount]=useState("0");
  const [admissionDiscountReason,setAdmissionDiscountReason]=useState("");
  const [reservedAdmissions,setReservedAdmissions]=useState<{seat_no:string;shift:string}[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [showNotesModal, setShowNotesModal] = useState(false);
  const [showLockersModal, setShowLockersModal] = useState(false);
  const [libraryNotes, setLibraryNotes] = useState<LibraryNote[]>([]);
  const [libraryLockers, setLibraryLockers] = useState<LibraryLocker[]>([]);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [lockerNo, setLockerNo] = useState("");
  const [lockerStudentId, setLockerStudentId] = useState("");
  const [lockerRemarks, setLockerRemarks] = useState("");
  const [editingLockerId, setEditingLockerId] = useState<string | null>(null);
  const [managerLoading, setManagerLoading] = useState(false);
  const [managerSaving, setManagerSaving] = useState(false);

  // Top Menu Dropdown State
  const [showTopMenu, setShowTopMenu] = useState(false);
  const [pendingApprovals,setPendingApprovals]=useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  const [showQrModal, setShowQrModal] = useState(false);

  const [showCustomFilter, setShowCustomFilter] = useState(false);
  const [customFilterShift, setCustomFilterShift] = useState<string>("All");
  const [customDateFrom, setCustomDateFrom] = useState<string>("");
  const [customDateTo, setCustomDateTo] = useState<string>("");

  const [viewStudent, setViewStudent] = useState<Student | null>(null);

  const [savingStudent, setSavingStudent] = useState(false);
  const [studentPhotoFile, setStudentPhotoFile] = useState<File | null>(null);
  const [removeStudentPhoto, setRemoveStudentPhoto] = useState(false);
  const [rejoiningStudent, setRejoiningStudent] = useState<Student | null>(null);

  const [allSeatNames, setAllSeatNames] = useState<string[]>([]);
  const [seatConfigInput, setSeatConfigInput] = useState("A1-A25, B1-B25");
  const [showVacantModal, setShowVacantModal] = useState(false);
  const [seatShiftView, setSeatShiftView] = useState<Shift | "All">("Morning");
  useEffect(()=>{try{const x=localStorage.getItem('v3-ui-seat-shift');if(x&&['Morning','Evening','Full Day','Random','All'].includes(x))setSeatShiftView(x as Shift|'All');}catch{}},[]);
  useEffect(()=>{try{localStorage.setItem('v3-ui-seat-shift',seatShiftView);}catch{}},[seatShiftView]);
  const [vacantShiftFilter, setVacantShiftFilter] = useState<Shift | "All">("All");

  // Multi-select for students
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [bulkProcessing, setBulkProcessing] = useState(false);

  // Student Broadcast (Auto API)
  const [showStudentBroadcastModal, setShowStudentBroadcastModal] = useState(false);
  const [studentBroadcastMsg, setStudentBroadcastMsg] = useState("");
  const [broadcastingStudents, setBroadcastingStudents] = useState(false);
  const [broadcastStudentProgress, setBroadcastStudentProgress] = useState({ current: 0, total: 0 });

  // Individual WhatsApp message and per-student reminder pause
  const [whatsAppStudent, setWhatsAppStudent] = useState<Student | null>(null);
  const [whatsAppMessage, setWhatsAppMessage] = useState("");
  const [sendingWhatsAppMessage, setSendingWhatsAppMessage] = useState(false);
  const [whatsappPurpose,setWhatsappPurpose]=useState<"manualReminder"|"custom">("manualReminder");
  const [reminderPauseDate, setReminderPauseDate] = useState("");
  const [savingReminderPause, setSavingReminderPause] = useState(false);

  // Inquiries / Leads Multi-select & Broadcast (Auto API)
  const [selectedInquiryIds, setSelectedInquiryIds] = useState<string[]>([]);
  const [showInquiryBroadcastModal, setShowInquiryBroadcastModal] = useState(false);
  const [inquiryBroadcastMsg, setInquiryBroadcastMsg] = useState(
    "Namaste! Hamari library me peaceful environment aur comfortable study seats available hain. Aaj hi visit karein aur trial slot book karein!"
  );
  const [broadcastingInquiries, setBroadcastingInquiries] = useState(false);
  const [broadcastInquiryProgress, setBroadcastInquiryProgress] = useState({ current: 0, total: 0 });

  // Fee Collection & Custom Duration
  const [collectStudent, setCollectStudent] = useState<Student | null>(null);
  const [durationMode, setDurationMode] = useState<"months" | "days">("months");
  const [collectMonths, setCollectMonths] = useState<number>(1);
  const [customDaysCount, setCustomDaysCount] = useState<number>(15);
  const [customAmount, setCustomAmount] = useState<string>("");
  const [isFullSettlement, setIsFullSettlement] = useState<boolean>(false);
  const [discountAmount,setDiscountAmount]=useState("");
  const [discountReason,setDiscountReason]=useState("");
  const [mixedCash,setMixedCash]=useState("");
  const [mixedOnline,setMixedOnline]=useState("");
  const [savingFee,setSavingFee]=useState(false);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("Cash");
  const [collectCustomDate, setCollectCustomDate] = useState<string>(getLocalDateString());

  // Direct Date Extension
  const [extendStudent, setExtendStudent] = useState<Student | null>(null);
  const [extendDays, setExtendDays] = useState<number>(15);
  const [extendingDate, setExtendingDate] = useState(false);

  const [historyStudent, setHistoryStudent] = useState<Student | null>(null);
  const [paymentHistory, setPaymentHistory] = useState<PaymentRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Library-wide payment ledger tab
  const [ledgerPayments, setLedgerPayments] = useState<PaymentRecord[]>([]);
  const [loadingLedgerPayments, setLoadingLedgerPayments] = useState(false);
  const [ledgerPaymentError, setLedgerPaymentError] = useState<string | null>(null);
  const [paymentDatePreset, setPaymentDatePreset] = useState<PaymentDatePreset>("this_month");
  const [paymentCustomFrom, setPaymentCustomFrom] = useState("");
  const [paymentCustomTo, setPaymentCustomTo] = useState("");
  const [paymentModeFilter, setPaymentModeFilter] = useState<PaymentModeFilter>("all");
  const [collectorFilter,setCollectorFilter]=useState('all');
  const [collectors,setCollectors]=useState<{id:string;name:string;active:boolean}[]>([]);
  useEffect(()=>{if(!isAuthorized||isStaff||activeTab!=='payments')return;let live=true;fetch('/api/v3-tools?view=collectors',{cache:'no-store'}).then(async r=>{if(!r.ok)throw Error();return r.json();}).then(v=>{if(live)setCollectors(v.members||[]);}).catch(()=>{});return()=>{live=false;};},[isAuthorized,isStaff,activeTab]);
  const collectorKey=(p:PaymentRecord)=>p.collected_by||((p.collector_kind==='owner'||p.staff_request_id)?'owner':'legacy');
  const collectorName=(p:PaymentRecord)=>{const key=collectorKey(p);return key==='owner'?'Owner':key==='legacy'?'Legacy / Unknown':collectors.find(x=>x.id===key)?.name||'Former staff ('+key.slice(0,8)+')';};

  // Expenses Modal (Managed via Top-right menu)
  const [showExpenseListModal, setShowExpenseListModal] = useState(false);
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    title: "",
    amount: "",
    category: "Rent",
    expense_date: getLocalDateString(),
  });

  const [showInquiryModal, setShowInquiryModal] = useState(false);
  const [editingInquiryId, setEditingInquiryId] = useState<string | null>(null);
  const emptyInquiry=()=>({name:"",phone:"",shift:"Morning" as Shift,notes:"",seat:"",gender:"",expected:"",followUp:"",status:"pending" as Inquiry["status"],whatsapp:false});
  const [inquiryForm, setInquiryForm] = useState(emptyInquiry);

  const todayStr = getLocalDateString();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    seatNo: "",
    name: "",
    phone: "",
    shift: "Morning" as Shift,
    monthlyFee: "600",
    gender: "",
    joiningDate: todayStr,
  });

  // Toggle Auto Reminder Handler
  async function handleToggleAutoReminder() {
    if (!checkOnlineStatus()) return;
    if (!currentLib?.id) return;
    const newStatus = !(currentLib.auto_reminder_enabled !== false);

    const { error } = await supabase
      .from("libraries")
      .update({ auto_reminder_enabled: newStatus })
      .eq("id", currentLib.id);

    if (!error) {
      setCurrentLib((prev) => (prev ? { ...prev, auto_reminder_enabled: newStatus } : null));
      showToast(newStatus ? "✅ Auto WhatsApp Reminders ON ho gaye!" : "⏸️ Auto Reminders Pause ho gaye!");
    } else {
      alert("Error updating auto reminder setting: " + error.message);
    }
  }

  async function openManager(kind: "notes" | "lockers") {
    if (!currentLib?.id) return;
    setShowTopMenu(false);
    if (kind === "notes") setShowNotesModal(true);
    else setShowLockersModal(true);
    setManagerLoading(true);
    try {
      const table = kind === "notes" ? "library_notes" : "library_lockers";
      const { data, error } = await supabase.from(table).select("*").eq("library_id", currentLib.id).order("created_at", { ascending: false });
      if (error) throw error;
      if (kind === "notes") setLibraryNotes((data || []) as LibraryNote[]);
      else setLibraryLockers((data || []) as LibraryLocker[]);
    } catch (err: any) {
      alert("Data load failed: " + (err?.message || "Unknown error") + ". Supabase SQL/RLS setup check karein.");
    } finally { setManagerLoading(false); }
  }

  async function saveLibraryNote(e: React.FormEvent) {
    e.preventDefault();
    if (!currentLib?.id || !noteTitle.trim() || !noteContent.trim() || managerSaving) return;
    setManagerSaving(true);
    try {
      const payload = { title: noteTitle.trim(), content: noteContent.trim(), updated_at: new Date().toISOString() };
      const query = editingNoteId
        ? supabase.from("library_notes").update(payload).eq("id", editingNoteId).eq("library_id", currentLib.id)
        : supabase.from("library_notes").insert({ ...payload, library_id: currentLib.id });
      const { error } = await query;
      if (error) throw error;
      setNoteTitle(""); setNoteContent(""); setEditingNoteId(null);
      await openManager("notes");
      showToast("Note saved successfully");
    } catch (err: any) { alert("Note save failed: " + err.message); }
    finally { setManagerSaving(false); }
  }

  async function deleteLibraryNote(id: string) {
    if (!currentLib?.id || !confirm("Delete this note?")) return;
    const { error } = await supabase.from("library_notes").delete().eq("id", id).eq("library_id", currentLib.id);
    if (error) alert("Delete failed: " + error.message);
    else setLibraryNotes(prev => prev.filter(n => n.id !== id));
  }

  async function saveLibraryLocker(e: React.FormEvent) {
    e.preventDefault();
    if (!currentLib?.id || !lockerNo.trim() || managerSaving) return;
    setManagerSaving(true);
    try {
      const student = students.find(s => s.id === lockerStudentId);
      const payload = { locker_no: lockerNo.trim(), student_id: student?.id || null, student_name: student?.name || null, remarks: lockerRemarks.trim() || null };
      const query = editingLockerId
        ? supabase.from("library_lockers").update(payload).eq("id", editingLockerId).eq("library_id", currentLib.id)
        : supabase.from("library_lockers").insert({ ...payload, library_id: currentLib.id });
      const { error } = await query;
      if (error) throw error;
      setLockerNo(""); setLockerStudentId(""); setLockerRemarks(""); setEditingLockerId(null);
      await openManager("lockers");
      showToast("Locker saved successfully");
    } catch (err: any) { alert("Locker save failed: " + err.message); }
    finally { setManagerSaving(false); }
  }

  async function deleteLibraryLocker(id: string) {
    if (!currentLib?.id || !confirm("Delete this locker record?")) return;
    const { error } = await supabase.from("library_lockers").delete().eq("id", id).eq("library_id", currentLib.id);
    if (error) alert("Delete failed: " + error.message);
    else setLibraryLockers(prev => prev.filter(l => l.id !== id));
  }

  // Close three-dot menu on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setShowTopMenu(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsOnline(navigator.onLine);
      const onOn = () => setIsOnline(true);
      const onOff = () => setIsOnline(false);
      window.addEventListener("online", onOn);
      window.addEventListener("offline", onOff);

      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      }

      return () => {
        window.removeEventListener("online", onOn);
        window.removeEventListener("offline", onOff);
      };
    }
  }, []);

  const checkOnlineStatus = (): boolean => {
    if (typeof window !== "undefined" && !navigator.onLine) {
      alert("⚠️ Internet band hai! Kripya internet on karein.");
      return false;
    }
    return true;
  };

  const handleLogout = async () => {
    if (!confirm("Kya aap sach me logout karna chahte hain?")) return;
    await clearMessagingSession();
    try {const r=await privateMutation("/api/app-auth",{method:"POST",headers:{"Content-Type":"application/json","x-library-app":"1"},body:JSON.stringify({logout:true})});if(!r.ok)throw Error();}catch{alert("Logout could not be confirmed. Reconnect and try again.");return;}
    if (typeof window !== "undefined") {
      localStorage.removeItem("active_library_id");
      localStorage.removeItem("auth_token");
      for(const k of Object.keys(localStorage))if(k.startsWith("lib_full_cache_"))localStorage.removeItem(k);
      sessionStorage.clear();
      document.cookie = "active_library_id=; path=/; max-age=0;";
    }
    clearPrivateMemory();
    window.location.replace("/");
  };

  useEffect(() => {
    if (typeof window === "undefined") return;

    if((verifiedRole!=='owner'&&verifiedRole!=='staff')||!verifiedLibraryId){router.replace('/');return;}
    localStorage.setItem('active_library_id',verifiedLibraryId);
    if(libId!==verifiedLibraryId){setIsAuthorized(null);router.replace('/library?id='+verifiedLibraryId);return;}setIsAuthorized(true);
  }, [libId, router,verifiedRole,verifiedLibraryId]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    window.history.pushState({ isRoot: true }, "", window.location.href);

    const handlePopState = () => {
      if (
        showModal ||
        showVacantModal ||
        showInquiryModal ||
        showStudentBroadcastModal ||
        showInquiryBroadcastModal ||
        showExpenseModal ||
        showExpenseListModal ||
        showQrModal ||
        viewStudent ||
        collectStudent ||
        extendStudent ||
        historyStudent
      ) {
        setShowModal(false);
        setShowVacantModal(false);
        setShowInquiryModal(false);
        setShowStudentBroadcastModal(false);
        setShowInquiryBroadcastModal(false);
        setShowExpenseModal(false);
        setShowExpenseListModal(false);
        setShowQrModal(false);
        setViewStudent(null);
        setEditingInquiryId(null);
        setCollectStudent(null);
        setExtendStudent(null);
        setHistoryStudent(null);
        window.history.pushState({ isRoot: true }, "", window.location.href);
        return;
      }

      if (window.navigator && (window.navigator as any).app && (window.navigator as any).app.exitApp) {
        (window.navigator as any).app.exitApp();
        return;
      }
      window.close();

      window.history.pushState({ isRoot: true }, "", window.location.href);
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [
    showModal,
    showVacantModal,
    showInquiryModal,
    showStudentBroadcastModal,
    showInquiryBroadcastModal,
    showExpenseModal,
    showExpenseListModal,
    showQrModal,
    viewStudent,
    collectStudent,
    extendStudent,
    historyStudent,
  ]);

  const dashboardLoadSequence=useRef(0);
  const dashboardAbort=useRef<AbortController|null>(null);
  const signedPhotos=useRef(new Map<string,{path:string;url:string;expires:number}>());
  const applyDashboardData=(libData:any,stuData:any,staffData:any)=>{
      if(staffData){setStaffPermissions(staffData.permissions||{});setStaffPending(staffData.pending||[]);setReservedAdmissions(staffData.reserved||[]);setPendingApprovals(Number(staffData.pendingApprovals)||0);setInquiryCount(Number(staffData.inquiryCount)||0);setFeedbackCount(Number(staffData.feedbackCount)||0);setExpenses(staffData.expenses||[]);}
      const selected = libData as LibraryInfo;
      setCurrentLib(selected);

      const savedConfig = selected.seats_config || "A1-A25, B1-B25";
      setSeatConfigInput(savedConfig);
      const parsedSeatNames = parseCustomSeats(savedConfig);
      setAllSeatNames(parsedSeatNames);

      const isDateExpired = selected.expiry_date
        ? new Date(selected.expiry_date).getTime() < new Date().setHours(0, 0, 0, 0)
        : false;

      if (selected.plan_status === "inactive" || isDateExpired) {
        setIsLibraryActive(false);
        setLoading(false);
        return false;
      }

      setIsLibraryActive(true);

      let formattedStudents: Student[] = [];
      if (stuData) {
        formattedStudents = stuData.map((item: any) => {
          const joining = item.joining_date || item.due_date || todayStr;
          const lastPaid = item.last_paid_date || null;
          const lastPayment = item.last_payment_date || null;
          const { dueDateText, status, pendingMonths } = calculateMonthlyDue(joining, lastPaid, item.status);
          const balance = Number(item.balance_due || 0);

          return {
            id: item.id,
            seatNo: item.seat_no || "FLOATING",
            name: item.name,
            gender: item.gender || null,
            phone: item.phone,
            shift: (item.shift || "Morning") as Shift,
            monthlyFee: Number(item.monthly_fee),
            joiningDate: joining,
            billingCycleDay: Number(item.billing_cycle_day) || Number(joining.split("-")[2]) || 1,
            lastPaidDate: lastPaid,
            lastPaymentDate: lastPayment,
            lastPaymentMode: item.last_payment_mode || "Cash",
            dueDate: item.due_date || dueDateText,
            status: item.status === "hold" ? "On Hold" : item.status === "left" ? "Left" : balance > 0 ? "Due Today" : status,
            pendingMonths: pendingMonths,
            balanceDue: balance,
            photoPath: item.photo_path || null,
            photoUrl: signedPhotos.current.get(item.id)?.path===item.photo_path && (signedPhotos.current.get(item.id)?.expires||0)>Date.now()?signedPhotos.current.get(item.id)!.url:null,
            reminderPauseUntil: item.reminder_pause_until || null,
          };
        });
        // Private bucket: generate temporary URLs for the student list/profile.
        setStudents(formattedStudents);
      }

      return true;
  };
  const loadData = async () => {
    const targetId=verifiedLibraryId;if(!targetId||targetId!==libId)return;
    const seq=++dashboardLoadSequence.current,started=cacheGeneration(),scope=identity?.cacheScope;
    dashboardAbort.current?.abort();const controller=new AbortController();dashboardAbort.current=controller;
    const timeout=setTimeout(()=>controller.abort(),20000);
    setDashboardReady(false);setDashboardError("");
    try {
      const r=await fetch('/api/library-dashboard',{cache:'no-store',signal:controller.signal});
      const v=await r.json();if(seq!==dashboardLoadSequence.current)return;
      if(r.status===401||r.status===403){clearPrivateMemory();setStudents([]);setIsAuthorized(null);router.replace('/');return;}
      if(!r.ok)throw Error(v.error||'Dashboard unavailable');
      if(v.actor?.library_id!==targetId||v.actor?.role!==verifiedRole)throw Error('Session changed');
      if(isStaff)writePrivateMemory(scope,'student-dashboard',v,started);
      if(applyDashboardData(v.library,v.students,v)){setDashboardReady(true);setSnapshotVisible(false);}
    }catch(err){
      if(seq!==dashboardLoadSequence.current)return;
      setDashboardError(err instanceof Error&&err.name!=='AbortError'?err.message:'Network timeout. Please retry.');
      clearPrivateMemory();setSnapshotVisible(false);setStudents([]);setStaffPending([]);setStaffPermissions({});
      setInquiries([]);setExpenses([]);setFeedbacks([]);setCurrentLib(null);
    }finally{clearTimeout(timeout);if(seq===dashboardLoadSequence.current){setLoading(false);dashboardAbort.current=null;}}
  };

  useEffect(()=>{
    if(isAuthorized)void loadData();
    return()=>{dashboardLoadSequence.current++;dashboardAbort.current?.abort();};
  },[isAuthorized,libId,verifiedRole,identity?.cacheScope]);
  useEffect(()=>{if(!isAuthorized||!isStaff||!loading||!identity?.cacheReady)return;const v=readPrivateMemory<any>(identity.cacheScope,'student-dashboard');if(v){setSnapshotVisible(true);applyDashboardData(v.library,v.students,v);setLoading(false);}},[isAuthorized,isStaff,loading,identity?.cacheReady,identity?.cacheScope]);
  useEffect(()=>{
    if(!isAuthorized)return;
    const refresh=()=>{void loadData();setInquiryRefresh(n=>n+1);window.dispatchEvent(new Event('staff-collection-changed'));};
    window.addEventListener('v3-request-changed',refresh);
    let alive=true,busy=false;
    const meta=async()=>{if(!alive||busy||dashboardAbort.current||document.hidden)return;busy=true;try{
      const r=await fetch('/api/library-dashboard?view=meta',{cache:'no-store'});if(!r.ok)return;const v=await r.json();if(!alive)return;
      setReservedAdmissions(v.reserved||[]);setPendingApprovals(Number(v.pendingApprovals)||0);setStaffPending(v.pending||[]);setInquiryCount(Number(v.inquiryCount)||0);setFeedbackCount(Number(v.feedbackCount)||0);
    }catch{}finally{busy=false;}};
    const timer=setInterval(meta,45000);
    return()=>{alive=false;clearInterval(timer);window.removeEventListener('v3-request-changed',refresh);};
  },[isAuthorized,libId,verifiedRole,identity?.cacheScope]);
  useEffect(()=>{
    if(!isAuthorized||!canInquiry||activeTab!=='inquiries')return;
    const controller=new AbortController();let alive=true;setInquiryLoading(true);setInquiryError("");
    fetch('/api/inquiries',{cache:'no-store',signal:controller.signal}).then(async r=>{const v=await r.json();if(!r.ok)throw Error(v.error);if(alive){setInquiries(v.inquiries||[]);setInquiryCount((v.inquiries||[]).length);}}).catch(e=>{if(alive)setInquiryError(e.message||'Inquiry unavailable');}).finally(()=>{if(alive)setInquiryLoading(false);});
    return()=>{alive=false;controller.abort();};
  },[isAuthorized,canInquiry,activeTab,inquiryRefresh]);
  useEffect(()=>{
    if(!isAuthorized||isStaff||activeTab!=='feedbacks'||!dashboardReady)return;
    const controller=new AbortController();let alive=true;fetch('/api/library-dashboard?view=feedbacks',{cache:'no-store',signal:controller.signal}).then(async r=>{if(!r.ok)throw Error('Feedback unavailable');return r.json();}).then(v=>{if(alive){setFeedbacks(v.feedbacks||[]);setFeedbackCount((v.feedbacks||[]).length);}}).catch(e=>{if(alive)showToast(e.message);});
    return()=>{alive=false;controller.abort();};
  },[isAuthorized,isStaff,activeTab,dashboardReady]);
  const openedInquiryFromUrl=useRef(false);
  useEffect(()=>{if(!openedInquiryFromUrl.current&&searchParams.get('tab')==='inquiries'&&canInquiry){openedInquiryFromUrl.current=true;setActiveTab('inquiries');}},[searchParams,canInquiry]);
  const paymentDateBounds = useMemo(
    () => getPaymentDateBounds(paymentDatePreset, paymentCustomFrom, paymentCustomTo),
    [paymentDatePreset, paymentCustomFrom, paymentCustomTo]
  );

  useEffect(() => {
    if (isStaff || activeTab !== "payments" || !currentLib?.id) return;

    let cancelled = false;
    async function loadLibraryPaymentLedger() {
      setLoadingLedgerPayments(true);
      setLedgerPaymentError(null);
      try {
        const pageSize = 1000;
        let from = 0;
        let allRows: PaymentRecord[] = [];
        while (true) {
          let request = supabase
            .from("fee_payments")
            .select("*")
            .eq("library_id", currentLib!.id)
            .order("payment_date", { ascending: false })
            .order("created_at", { ascending: false })
            .range(from, from + pageSize - 1);

          if (paymentDateBounds.from) request = request.gte("payment_date", paymentDateBounds.from);
          if (paymentDateBounds.to) request = request.lte("payment_date", paymentDateBounds.to);

          const { data, error } = await request;
          if (error) throw error;
          const batch = (data || []) as PaymentRecord[];
          allRows = allRows.concat(batch);
          if (batch.length < pageSize) break;
          from += pageSize;
        }
        if (!cancelled) setLedgerPayments(allRows);
      } catch (error: any) {
        if (!cancelled) {
          setLedgerPayments([]);
          setLedgerPaymentError(error?.message || "Payment history load nahi ho payi.");
        }
      } finally {
        if (!cancelled) setLoadingLedgerPayments(false);
      }
    }

    loadLibraryPaymentLedger();
    return () => { cancelled = true; };
  }, [activeTab, currentLib?.id, paymentDateBounds.from, paymentDateBounds.to]);

  const visibleLedgerPayments = useMemo(() => {
    return ledgerPayments.filter((payment) => {
      if(collectorFilter!=="all"&&collectorKey(payment)!==collectorFilter)return false;
      if (paymentModeFilter === "cash") return cashPart(payment)>0;
      if (paymentModeFilter === "online") return onlinePart(payment)>0;
      return true;
    });
  }, [ledgerPayments, paymentModeFilter,collectorFilter]);

  const paymentCollectionTotals = useMemo(() => {
    return visibleLedgerPayments.reduce(
      (totals, payment) => {
        const c=paymentModeFilter==='online'?0:cashPart(payment);const o=paymentModeFilter==='cash'?0:onlinePart(payment);totals.cash+=c;totals.online+=o;totals.total+=c+o;
        return totals;
      },
      { cash: 0, online: 0, total: 0 }
    );
  }, [visibleLedgerPayments,paymentModeFilter]);

  function handleExportPaymentHistoryCSV() {
    if (visibleLedgerPayments.length === 0) {
      alert("Export karne ke liye koi payment record nahi hai!");
      return;
    }
    const csvCell = (value: unknown) => {
      const raw = String(value ?? "");
      const text = /^[=+@\-\t\r]/.test(raw) ? "'"+raw : raw;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const headers = [
      "Payment Date", "Student Name", "Seat Number", "Amount Paid",
      "Payment Mode", "Months Count", "Paid Until Date", "Cash", "Online", "Remaining Due", "Collected By",
    ];
    const rows = visibleLedgerPayments.map((payment) => [
      payment.payment_date,
      payment.student_name || students.find((s) => s.id === payment.student_id)?.name || "Unknown Student",
      payment.seat_no || students.find((s) => s.id === payment.student_id)?.seatNo || "—",
      Number(payment.amount_paid) || 0,
      paymentLabel(payment) || "Unknown",
      Number(payment.months_count) || 0,
      payment.paid_until_date || "", cashPart(payment),onlinePart(payment),payment.remaining_due??"",collectorName(payment),
    ]);
    const totalRows = [
      ["Cash Total", "", "", paymentCollectionTotals.cash, "", "", ""],
      ["Online Total", "", "", paymentCollectionTotals.online, "", "", ""],
      ["Grand Total", "", "", paymentCollectionTotals.total, "", "", ""],
    ];
    const csv = "\uFEFF" + [
      headers.map(csvCell).join(","),
      ...rows.map((row) => row.map(csvCell).join(",")),
      "",
      ...totalRows.map((row) => row.map(csvCell).join(",")),
    ].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(currentLib?.name || "Library").replace(/[^a-z0-9-_]/gi, "_")}_Payment_History_${getLocalDateString()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`${visibleLedgerPayments.length} payment records CSV export ho gaye!`);
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!checkOnlineStatus()) return;
    const file = e.target.files?.[0];
    if (!file || !currentLib?.id) return;

    try {
      setUploadingLogo(true);
      const fileExt = file.name.split(".").pop();
      const fileName = `logo-${currentLib.id}-${Date.now()}.${fileExt}`;
      const filePath = `${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from("library-logos")
        .upload(filePath, file, { upsert: true });

      if (uploadError) throw uploadError;

      const { data: publicUrlData } = supabase.storage
        .from("library-logos")
        .getPublicUrl(filePath);

      const publicUrl = publicUrlData.publicUrl;

      const { error: updateError } = await supabase
        .from("libraries")
        .update({ logo_url: publicUrl })
        .eq("id", currentLib.id);

      if (updateError) throw updateError;

      setCurrentLib((prev) => (prev ? { ...prev, logo_url: publicUrl } : null));
      showToast("Library logo successfully updated!");
    } catch (err: any) {
      alert("Logo upload failed: " + (err.message || "Unknown error"));
    } finally {
      setUploadingLogo(false);
    }
  }

  const activeStudents = useMemo(() => students.filter((s) => s.status !== "Left" && s.status !== "On Hold"), [students]);
  const heldStudents = useMemo(() => students.filter(s=>s.status === "On Hold"),[students]);
  const leftStudents = useMemo(() => students.filter((s) => s.status === "Left"), [students]);

  const randomStudentsCount = activeStudents.filter(
    (s) => s.shift === "Random" || s.seatNo === "FLOATING"
  ).length;
  const fixedStudents = activeStudents.filter(
    (s) => s.shift !== "Random" && s.seatNo !== "FLOATING"
  );
  const bookedSeatNumbers = useMemo(() => {
    return Array.from(new Set(fixedStudents.map((s) => s.seatNo.toUpperCase())));
  }, [fixedStudents]);

  const seatGridOccupantMap = useMemo(() => {
    const map = new Map<string, Student>();
    activeStudents.forEach((s) => {
      if (s.seatNo !== "FLOATING" && s.seatNo !== "VACATED" && s.shift !== "Random") {
        if (
          seatShiftView === "All" ||
          s.shift === seatShiftView ||
          s.shift === "Full Day" ||
          seatShiftView === "Full Day"
        ) {
          map.set(s.seatNo.trim().toUpperCase(), s);
        }
      }
    });
    return map;
  }, [activeStudents, seatShiftView]);

  const vacantSeatList = useMemo(() => {
    const bookedSet = new Set(
      activeStudents
        .filter((s) => {
          if (s.shift === "Random" || s.seatNo === "FLOATING") return false;
          if (vacantShiftFilter === "All") return true;
          if (s.shift === "Full Day" || vacantShiftFilter === "Full Day") return true;
          return s.shift === vacantShiftFilter;
        })
        .map((s) => s.seatNo.trim().toUpperCase())
    );

    reservedAdmissions.forEach(a=>{if(vacantShiftFilter==="All"||a.shift===vacantShiftFilter||a.shift==="Full Day"||vacantShiftFilter==="Full Day")bookedSet.add(a.seat_no.trim().toUpperCase());});
    return allSeatNames.filter((seat) => !bookedSet.has(seat.trim().toUpperCase()));
  }, [allSeatNames, activeStudents, vacantShiftFilter,reservedAdmissions]);

  const dueToday = activeStudents.filter((s) => s.status === "Due Today");
  const overdue = activeStudents.filter((s) => s.status === "Overdue");
  const paid = activeStudents.filter((s) => s.status === "Paid");
  
  const dueTotalAmount = [...dueToday, ...overdue].reduce((sum, s) => {
    if ((s.balanceDue || 0) > 0) return sum + s.balanceDue!;
    return sum + s.monthlyFee * Math.max(1, s.pendingMonths);
  }, 0);

  const monthRevenue = paid.reduce((sum, s) => sum + s.monthlyFee, 0);
  const totalExpensesAmount = expenses.reduce((sum, e) => sum + Number(e.amount), 0);
  const netProfit = monthRevenue - totalExpensesAmount;

  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: `Active (${activeStudents.length})` },
    { id: "due", label: `Due Today (${dueToday.length})` },
    { id: "overdue", label: `Overdue (${overdue.length})` },
    { id: "paid", label: `Paid (${paid.length})` },
    { id: "hold", label: `On Hold (${heldStudents.length})` },
    { id: "left", label: `Left (${leftStudents.length})` },
  ];

  const filtered = useMemo(() => {
    let baseList =
      filter === "due"
        ? dueToday
        : filter === "overdue"
          ? overdue
          : filter === "paid"
            ? paid
            : filter === "left"
              ? leftStudents
              : filter === "hold" ? heldStudents : activeStudents;

    if (customFilterShift !== "All") {
      baseList = baseList.filter((s) => s.shift === customFilterShift);
    }
    if (customDateFrom) {
      baseList = baseList.filter((s) => s.joiningDate >= customDateFrom);
    }
    if (customDateTo) {
      baseList = baseList.filter((s) => s.joiningDate <= customDateTo);
    }

    if(genderFilter!=="all")baseList=baseList.filter(s=>(s.gender||"")===genderFilter);
    const q = deferredQuery.trim().toLowerCase();
    const matched = !q
      ? baseList
      : baseList.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.seatNo.toLowerCase().includes(q) ||
            s.phone.includes(q)
        );

    return [...matched].sort((a, b) =>
      a.seatNo.localeCompare(b.seatNo, undefined, SEAT_COLLATOR)
    );
  }, [
    activeStudents,
    dueToday,
    filter,
    leftStudents,heldStudents,
    overdue,
    paid,
    customFilterShift,
    customDateFrom,
    customDateTo,
    deferredQuery,genderFilter,
  ]);
  useEffect(()=>{setStudentLimit(40);},[deferredQuery,filter,genderFilter,customFilterShift,customDateFrom,customDateTo]);
  const visibleStudents=useMemo(()=>filtered.slice(0,studentLimit),[filtered,studentLimit]);
  const photoIds=useMemo(()=>{
    const list=activeTab==='students'?visibleStudents:[];const selected=viewStudent?[viewStudent]:[];
    return [...new Set([...list,...selected].filter(x=>x.photoPath).map(x=>x.id))].sort().join(',');
  },[activeTab,visibleStudents,viewStudent?.id,viewStudent?.photoPath]);
  useEffect(()=>{
    if(!dashboardReady||!photoIds)return;
    const controller=new AbortController();let live=true;
    const ids=photoIds.split(',').filter(id=>{const st=students.find(x=>x.id===id);const entry=signedPhotos.current.get(id);return !entry||entry.path!==st?.photoPath||entry.expires<Date.now();});
    async function load(){
      for(let i=0;i<ids.length;i+=60){
        if(!live)return;
        try{const r=await fetch('/api/library-dashboard?view=photos&ids='+encodeURIComponent(ids.slice(i,i+60).join(',')),{cache:'no-store',signal:controller.signal});if(!r.ok)return;const v=await r.json();if(!live)return;
        const map=new Map<string,{id:string;path:string;url:string|null}>((v.photos||[]).map((x:any)=>[x.id,x]));
        for(const x of map.values())if(x.url)signedPhotos.current.set(x.id,{path:x.path,url:x.url,expires:Date.now()+240000});
        setStudents(prev=>prev.map(x=>{const ph=map.get(x.id);return ph&&ph.path===x.photoPath?{...x,photoUrl:ph.url}:x;}));
        setViewStudent(prev=>{if(!prev)return prev;const ph=map.get(prev.id);return ph&&ph.path===prev.photoPath?{...prev,photoUrl:ph.url}:prev;});
        }catch{return;}
      }
    }
    const timer=setTimeout(()=>void load(),150);
    return()=>{live=false;clearTimeout(timer);controller.abort();};
  },[photoIds,dashboardReady]);
  const visibleInquiries=useMemo(()=>inquiries.filter(i=>(inquiryFilter==='all'||(i.status||'pending')===inquiryFilter)&&(!inquirySearch.trim()||String(i.name).toLowerCase().includes(inquirySearch.toLowerCase().trim())||String(i.phone).includes(inquirySearch.trim()))),[inquiries,inquiryFilter,inquirySearch]);


  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(null), 2500);
  }

  function reminderText(student: Student) {
    const contact = currentLib?.phone || "9301530783";
    const seatInfo =
      student.shift === "Random" || student.seatNo === "FLOATING"
        ? "Floating Slot"
        : student.seatNo;

    const totalAmount =
      (student.balanceDue || 0) > 0
        ? student.balanceDue!
        : student.monthlyFee * Math.max(1, student.pendingMonths);
    const formattedAmt = `₹${totalAmount}`;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let diffDays = 0;
    if (student.dueDate && student.dueDate !== "-") {
      let due = new Date(student.dueDate);
      if (isNaN(due.getTime())) {
        const monthsMap: Record<string, number> = {
          jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
          jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
        };
        const parts = student.dueDate.replace(/,/g, "").split(/\s+/);
        if (parts.length >= 3) {
          const day = parseInt(parts[0], 10);
          const monthKey = parts[1].slice(0, 3).toLowerCase();
          const year = parseInt(parts[2], 10);
          if (!isNaN(day) && monthsMap[monthKey] !== undefined && !isNaN(year)) {
            due = new Date(year, monthsMap[monthKey], day);
          }
        }
      }

      if (!isNaN(due.getTime())) {
        due.setHours(0, 0, 0, 0);
        const diffMs = today.getTime() - due.getTime();
        diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      }
    }

    if (diffDays <= 0) {
      return `*📚 लाइब्रेरी फीस सूचना (Day 1)*
--------------------------------
*विद्यार्थी का नाम:* ${student.name}
*सीट नंबर:* ${seatInfo}
*अंतिम तिथि:* ${student.dueDate}
*कुल फीस:* ${formattedAmt}

नमस्ते ${student.name}, आपकी लाइब्रेरी की मासिक फीस का समय हो चुका है। कृपया अपनी पढ़ाई बिना किसी रुकावट के जारी रखने के लिए समय पर फीस जमा करें।

📞 *हेल्पडेस्क / UPI:* ${contact}`;
    }

    if (diffDays === 1) {
      return `*⏳ लाइब्रेरी फीस स्मरण (Day 2)*
--------------------------------
*विद्यार्थी का नाम:* ${student.name}
*सीट नंबर:* ${seatInfo}
*बकाया राशि:* ${formattedAmt}

नमस्ते ${student.name}, आपकी मासिक फीस कल देय थी जो अभी तक प्राप्त नहीं हुई है। असुविधा से बचने के लिए कृपया आज अपनी फीस जमा कराएं।

📞 *हेल्पडेस्क / UPI:* ${contact}`;
    }

    if (diffDays === 2 || diffDays === 3) {
      return `*⚠️ लाइब्रेरी फीस बकाया सूचना (Day 3)*
--------------------------------
*विद्यार्थी का नाम:* ${student.name}
*सीट नंबर:* ${seatInfo}
*बकाया राशि:* ${formattedAmt}

नमस्ते ${student.name}, आपकी लाइब्रेरी फीस पिछले 3 दिनों से बकाया है। कृपया आज ही अपनी सीट का नवीनीकरण (रिन्यू) कराएं। 

यदि आप फीस जमा कर चुके हैं, तो कृपया रसीद साझा करें।

📞 *हेल्पडेस्क / UPI:* ${contact}`;
    }

    if (diffDays === 4) {
      return `*🚨 जरूरी सूचना: (Day 4)*
--------------------------------
*विद्यार्थी का नाम:* ${student.name}
*सीट नंबर:* ${seatInfo}
*बकाया राशि:* ${formattedAmt}

नमस्ते ${student.name} जी, आपकी मासिक फीस पिछले 4 दिनों से बकाया चल रही है। नए विद्यार्थियों के आग्रह के कारण कृपया हमें यह अवगत कराएं कि क्या आप इसी सीट (${seatInfo}) को आगे जारी रखना चाहते हैं? 

कृपया आज संपर्क कर अपनी सीट सुनिश्चित करा लें।

📞 *तुरंत संपर्क करें:* ${contact}`;
    }

    return `*❌ अंतिम नोटिस: (Day 5)*
--------------------------------
*विद्यार्थी का नाम:* ${student.name}
*सीट नंबर:* ${seatInfo}
*बकाया राशि:* ${formattedAmt}

नमस्ते ${student.name} जी, आपकी लाइब्रेरी फीस 5 दिनों से लंबित है। सीट की निरंतरता बनाए रखने के लिए आपसे सविनय निवेदन है कि आज प्रबंधन से संपर्क कर अपनी स्थिति स्पष्ट करने की कृपा करें, ताकि हम आपकी सीट सुरक्षित रख सकें।

यदि आप अपनी सीट सुरक्षित रखना चाहते हैं, तो तुरंत संपर्क करें:
📞 *एडमिन:* ${contact}`;
  }

  function openWhatsApp(student: Student) {
    if(isStaff)return;
    const suggestedDate = new Date();
    suggestedDate.setDate(suggestedDate.getDate() + 2);
    setWhatsAppStudent(student);
    setWhatsAppMessage(reminderText(student));setWhatsappPurpose("manualReminder");
    setReminderPauseDate(getLocalDateString(suggestedDate));
  }

  async function handleSendIndividualWhatsApp() {
    if (!whatsAppStudent || !whatsAppMessage.trim()) {
      alert("Kripya WhatsApp message likhein.");
      return;
    }
    setSendingWhatsAppMessage(true);
    try {
      const sent = await sendWhatsAppAlert(whatsAppStudent.phone, whatsAppMessage.trim(),undefined,"pdf",undefined,whatsappPurpose);
      if (!sent) {
        alert("WhatsApp message send nahi hua. API/server connection check karein.");
        return;
      }
      showToast(`WhatsApp message ${whatsAppStudent.name} ke liye submit ho gaya. Delivery check karein.`);
      setWhatsAppStudent(null);
    } finally {
      setSendingWhatsAppMessage(false);
    }
  }

  async function handleSaveReminderPause() {
    if (!whatsAppStudent || !currentLib?.id || !reminderPauseDate) {
      alert("Kripya reminder resume hone ki date select karein.");
      return;
    }
    if (reminderPauseDate < getLocalDateString()) {
      alert("Aaj ya aaj ke baad ki date select karein.");
      return;
    }
    setSavingReminderPause(true);
    try {
      const { error } = await supabase
        .from("students")
        .update({ reminder_pause_until: reminderPauseDate })
        .eq("id", whatsAppStudent.id)
        .eq("library_id", currentLib.id);
      if (error) throw error;
      setStudents((prev) => prev.map((student) => student.id === whatsAppStudent.id
        ? { ...student, reminderPauseUntil: reminderPauseDate }
        : student));
      setWhatsAppStudent(null);
      showToast(`${whatsAppStudent.name} ka auto reminder ${formatDate(reminderPauseDate)} tak pause rahega.`);
    } catch (error: any) {
      alert("Reminder pause save nahi hua: " + (error?.message || "Unknown error"));
    } finally {
      setSavingReminderPause(false);
    }
  }

  async function handleResumeStudentReminder(student: Student) {
    if (!currentLib?.id) return;
    const { error } = await supabase
      .from("students")
      .update({ reminder_pause_until: null })
      .eq("id", student.id)
      .eq("library_id", currentLib.id);
    if (error) {
      alert("Reminder resume nahi hua: " + error.message);
      return;
    }
    setStudents((prev) => prev.map((item) => item.id === student.id
      ? { ...item, reminderPauseUntil: null }
      : item));
    if (whatsAppStudent?.id === student.id) setWhatsAppStudent(null);
    showToast(`${student.name} ke auto reminders resume ho gaye.`);
  }

  const handlePhoneChange = (enteredPhone: string) => {
    setWelcomeOptIn(false);
    const cleanPhone = enteredPhone.replace(/\D/g, "").slice(-10);
    if (cleanPhone.length < 10) setRejoiningStudent(null);
    setForm((prev) => ({ ...prev, phone: cleanPhone }));

    if (!editingId && cleanPhone.length === 10) {
      const existing = students.find((s) => s.phone === cleanPhone);
      if (existing) {
        if (existing.status === "Left") {
          setRejoiningStudent(existing);
          setStudentPhotoFile(null);
          setRemoveStudentPhoto(false);
          setForm((prev) => ({
            ...prev,
            name: existing.name,
            gender: existing.gender || "",
            monthlyFee: String(existing.monthlyFee),
            shift: existing.shift,
          }));
          showToast(`Purana student found (${existing.name})! Re-admission mode active.`);
        } else {
          setFormError(`⚠️ Yeh student already active hai (Seat: #${existing.seatNo})!`);
        }
      } else {
        setRejoiningStudent(null);
        setFormError("");
      }
    }
  };

  async function inquiryMutation(body:Record<string,unknown>){
    const r=await privateMutation('/api/inquiries',{method:'POST',headers:{'Content-Type':'application/json','x-library-app':'1'},body:JSON.stringify(body)});
    const v=await r.json();if(!r.ok)throw Error(v.error||'Inquiry request failed');return v;
  }
  const handleCallInquiry=(inqId:string,phone:string)=>{
    if(!canInquiry)return;
    const link=document.createElement('a');link.href='tel:'+phone;link.click();
    void inquiryMutation({action:'call',id:inqId}).then(v=>setInquiries(prev=>prev.map(i=>i.id===inqId?v.inquiry:i))).catch(e=>showToast(e.message));
  };
  function handleOpenEditInquiry(inq:Inquiry){
    if(!canInquiry)return;setEditingInquiryId(inq.id);setInquiryError("");
    setInquiryForm({name:inq.name,phone:inq.phone,shift:inq.interested_shift||"Morning",notes:inq.notes||"",seat:inq.interested_seat||"",gender:inq.gender||"",expected:inq.expected_joining_date||"",followUp:inq.follow_up_date||"",status:inq.status||"pending",whatsapp:inq.whatsapp_opt_in===true});setShowInquiryModal(true);
  }
  async function handleAddInquiry(e:React.FormEvent){
    e.preventDefault();if(!canInquiry||!checkOnlineStatus()||inquiryBusy)return;
    setInquiryBusy(true);setInquiryError("");
    try{
      const v=await inquiryMutation({action:editingInquiryId?"edit":"create",id:editingInquiryId,name:inquiryForm.name,phone:inquiryForm.phone,interested_shift:inquiryForm.shift,interested_seat:inquiryForm.seat,gender:inquiryForm.gender,notes:inquiryForm.notes,status:inquiryForm.status,expected_joining_date:inquiryForm.expected,follow_up_date:inquiryForm.followUp,whatsapp_opt_in:inquiryForm.whatsapp});
      setInquiries(prev=>editingInquiryId?prev.map(i=>i.id===v.inquiry.id?v.inquiry:i):[v.inquiry,...prev]);
      if(!editingInquiryId)setInquiryCount(n=>n+1);
      setShowInquiryModal(false);setEditingInquiryId(null);setInquiryForm(emptyInquiry());showToast("Inquiry saved directly. No approval needed.");
    }catch(e){setInquiryError(e instanceof Error?e.message:"Inquiry save failed");}finally{setInquiryBusy(false);}
  }
  async function handleDeleteInquiry(id:string){
    if(!canDeleteInquiry||!checkOnlineStatus()||inquiryBusy||!confirm("Delete this inquiry?"))return;
    setInquiryBusy(true);try{await inquiryMutation({action:'delete',id});setInquiries(prev=>prev.filter(i=>i.id!==id));setInquiryCount(n=>Math.max(0,n-1));setSelectedInquiryIds(prev=>prev.filter(i=>i!==id));showToast("Inquiry deleted.");}catch(e){alert(e instanceof Error?e.message:"Delete failed");}finally{setInquiryBusy(false);}
  }
  function handleConvertInquiryToStudent(inq:Inquiry){
    if(!canAdmit||inq.status==='admitted'||inq.status==='closed')return;
    handleOpenAdd(inq.interested_seat||"");
    const existing=students.find(s=>s.phone===inq.phone&&s.status==='Left');
    if(existing&&!isStaff)setRejoiningStudent(existing);
    setForm({seatNo:inq.interested_seat||"",name:inq.name,phone:inq.phone,shift:inq.interested_shift||"Morning",monthlyFee:"600",gender:inq.gender||"",joiningDate:inq.expected_joining_date||todayStr});
    setActiveTab("students");
  }
  async function handleInquiryWhatsApp(inq:Inquiry){
    if(!canInquiry||!inq.whatsapp_opt_in)return;
    const message=prompt("WhatsApp message for this consenting lead",`Namaste ${inq.name}, thank you for contacting ${currentLib?.name||"our library"}. Would you like to schedule your trial slot?`);
    if(!message?.trim())return;const ok=await sendWhatsAppAlert(inq.phone,message.trim(),undefined,"pdf",undefined,"inquiry");
    showToast(ok?"Inquiry message submitted.":"Message not sent. Check WhatsApp settings and connection.");
  }

  // Automated Inquiries Broadcast via Render API
  async function handleSendInquiriesBroadcast() {
    if (!inquiryBroadcastMsg.trim()) {
      alert("Kripya broadcast message likhein!");
      return;
    }

    const targets = inquiries.filter((i) => selectedInquiryIds.includes(i.id)&&i.whatsapp_opt_in);
    if (targets.length === 0) {alert("No selected inquiries have WhatsApp consent.");return;}

    setBroadcastingInquiries(true);
    setBroadcastInquiryProgress({ current: 0, total: targets.length });

    let submitted = 0;
    try {
      for (const [index, lead] of targets.entries()) {
        if (await sendWhatsAppAlert(lead.phone, inquiryBroadcastMsg,undefined,"pdf",undefined,"inquiry")) submitted++;
        setBroadcastInquiryProgress({ current: index + 1, total: targets.length });
        if (index < targets.length - 1) await new Promise(resolve => setTimeout(resolve, 1500));
      }
      showToast(`${submitted}/${targets.length} WhatsApp submissions confirmed; check unconfirmed before retrying.`);
      if (submitted === targets.length) { setShowInquiryBroadcastModal(false); setSelectedInquiryIds([]); }
    } finally { setBroadcastingInquiries(false); }
  }

  // Automated Students Broadcast via Render API
  async function handleSendStudentBroadcast() {
    if (!studentBroadcastMsg.trim()) {
      alert("Kripya broadcast message likhein!");
      return;
    }

    const targets = students.filter((s) => selectedStudentIds.includes(s.id));
    if (targets.length === 0) return;

    setBroadcastingStudents(true);
    setBroadcastStudentProgress({ current: 0, total: targets.length });

    let submitted = 0;
    try {
      for (const [index, stu] of targets.entries()) {
        if (await sendWhatsAppAlert(stu.phone, studentBroadcastMsg)) submitted++;
        setBroadcastStudentProgress({ current: index + 1, total: targets.length });
        if (index < targets.length - 1) await new Promise(resolve => setTimeout(resolve, 1500));
      }
      showToast(`${submitted}/${targets.length} WhatsApp submissions confirmed; check unconfirmed before retrying.`);
      if (submitted === targets.length) { setShowStudentBroadcastModal(false); setSelectedStudentIds([]); }
    } finally { setBroadcastingStudents(false); }
  }

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!checkOnlineStatus()) return;
    if (!currentLib?.id) return;

    const payload = {
      library_id: currentLib.id,
      title: expenseForm.title.trim(),
      amount: Number(expenseForm.amount),
      category: expenseForm.category,
      expense_date: expenseForm.expense_date,
    };

    const { data, error } = await supabase.from("library_expenses").insert([payload]).select();
    if (!error && data) {
      setExpenses((prev) => [data[0] as ExpenseRecord, ...prev]);
      setShowExpenseModal(false);
      setExpenseForm({ title: "", amount: "", category: "Rent", expense_date: getLocalDateString() });
      showToast("Kharcha / Expense successfully add ho gaya!");
    } else {
      alert("Error saving expense: " + (error?.message || "Unknown error"));
    }
  }

  async function handleDeleteExpense(id: string) {
    if (!checkOnlineStatus()) return;
    if (!confirm("Kya aap is expense ko delete karna chahte hain?")) return;

    const { error } = await supabase.from("library_expenses").delete().eq("id", id);
    if (!error) {
      setExpenses((prev) => prev.filter((e) => e.id !== id));
      showToast("Expense deleted.");
    }
  }

  function handleExportCSV() {
    const dataToExport = filtered;

    if (dataToExport.length === 0) {
      alert("Export karne ke liye koi data nahi hai!");
      return;
    }

    const headers = [
      "Seat No",
      "Student Name",
      "Phone Number",
      "Shift",
      "Monthly Fee",
      "Joining Date",
      "Valid Until (Next Due)",
      "Pending Balance Due",
      "Status",
    ];

    const rows = dataToExport.map((s) => {
      const pendingAmount =
        (s.balanceDue || 0) > 0
          ? s.balanceDue!
          : s.status === "Paid"
            ? 0
            : s.monthlyFee * Math.max(1, s.pendingMonths);

      const validUntilValue = s.lastPaidDate ? s.lastPaidDate : "Never Paid";

      return [
        `"${s.seatNo}"`,
        `"${s.name}"`,
        `"${s.phone}"`,
        `"${s.shift}"`,
        s.monthlyFee,
        `"${s.joiningDate || "N/A"}"`,
        `"${validUntilValue}"`,
        pendingAmount,
        `"${(s.balanceDue || 0) > 0 ? "Partial Due" : s.status}"`,
      ];
    });

    const csvContent =
      "data:text/csv;charset=utf-8,\uFEFF" +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `${currentLib?.name || "Library"}_${filter.toUpperCase()}_Students_${todayStr}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(`✓ ${dataToExport.length} ${filter} records export ho gaye!`);
  }

  function handleOpenAdd(suggestedSeat = "") {
    if(!canAdmit)return;
    setWelcomeOptIn(false);
    setAdmissionCash("0");setAdmissionOnline("0");setAdmissionDiscount("0");setAdmissionDiscountReason("");
    setStudentPhotoFile(null);
    setRemoveStudentPhoto(false);
    setEditingId(null);
    setRejoiningStudent(null);
    setSavingStudent(false);
    setForm({
      seatNo: suggestedSeat,
      name: "",
      phone: "",
      shift: "Morning",
      monthlyFee: "600",
      gender: "",
      joiningDate: todayStr,
    });
    setFormError("");
    setShowModal(true);
  }

  function handleOpenEdit(student: Student) {
    setWelcomeOptIn(false);
    if(student.status === "On Hold"){router.push("/staff?tab=holds");return;}
    if(isStaff)return;
    setStudentPhotoFile(null);
    setRemoveStudentPhoto(false);
    setEditingId(student.id);
    setRejoiningStudent(null);
    setSavingStudent(false);
    setForm({
      seatNo: student.seatNo === "FLOATING" ? "" : student.seatNo,
      name: student.name,
      phone: student.phone,
      shift: student.shift,
      monthlyFee: String(student.monthlyFee),
      gender: student.gender || "",
      joiningDate: student.joiningDate || todayStr,
    });
    setFormError("");
    setShowModal(true);
  }

  async function handleMarkLeft(student: Student) {
    if(student.status === "On Hold"){router.push("/staff?tab=holds");return;}
    if(isStaff)return;
    if (!checkOnlineStatus()) return;
    if (
      !confirm(
        `Kya aap ${student.name} ki seat khali karke status 'Left' karna chahte hain? Inka purana record safe rahega.`
      )
    )
      return;

    const { error } = await supabase
      .from("students")
      .update({ status: "left", seat_no: "VACATED" })
      .eq("id", student.id);

    if (!error) {
      setStudents((prev) =>
        prev.map((s) => (s.id === student.id ? { ...s, status: "Left" as const, seatNo: "VACATED" } : s))
      );
      showToast(`${student.name} ki seat khali ho gayi.`);
    }
  }

  async function handleDelete(id: string, name: string) {
    if(isStaff)return;
    if (!checkOnlineStatus()) return;
    if (!confirm(`Permanently Delete: Kya aap sach me ${name} ka record poori tarah hatana chahte hain?`))
      return;

    const { error } = await supabase.from("students").delete().eq("id", id);
    if (!error) {
      setStudents((prev) => prev.filter((s) => s.id !== id));
      showToast(`${name} ka record permanently hata diya gaya.`);
    }
  }

  function toggleSelectAll() {
    if (selectedStudentIds.length === filtered.length) {
      setSelectedStudentIds([]);
    } else {
      setSelectedStudentIds(filtered.map((s) => s.id));
    }
  }

  function toggleSelectStudent(id: string) {
    setSelectedStudentIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllInquiries() {
    if (selectedInquiryIds.length === inquiries.length) {
      setSelectedInquiryIds([]);
    } else {
      setSelectedInquiryIds(inquiries.map((i) => i.id));
    }
  }

  function toggleSelectInquiry(id: string) {
    setSelectedInquiryIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleBulkMarkPaid() {
    if (selectedStudentIds.length === 0) return;
    if (!checkOnlineStatus()) return;
    if (
      !confirm(
        `Kya aap selected ${selectedStudentIds.length} students ko Paid mark karna chahte hain? Sabhi students ka cycle unki personal joining date ke hisaab se update hoga.`
      )
    )
      return;

    setBulkProcessing(true);
    let receiptSubmitted = 0;
    const pendingReceipts: { phone: string; message: string }[] = [];
    try {
      const today = getLocalDateString();
      const studentsToUpdate = students.filter((s) => selectedStudentIds.includes(s.id));

      const ledgerInserts: any[] = [];
      const updatedMap = new Map<string, Partial<Student>>();

      for (const s of studentsToUpdate) {
        // Payment date means the date money is actually received, not the joining date.
        const paymentDateUsed = today;

        const jParts = (s.joiningDate || today).split("-").map(Number);
        const joinDay = jParts[2] || 1;
        const cycleDay = Math.min(31, Math.max(1, Number(s.billingCycleDay) || joinDay));

        let baseCycleDate;
        if (s.lastPaidDate) {
          const lp = s.lastPaidDate.split("-").map(Number);
          baseCycleDate = new Date(lp[0], lp[1] - 1, lp[2] || joinDay);
        } else {
          baseCycleDate = new Date(jParts[0], jParts[1] - 1, joinDay);
        }

        const paidUntil = new Date(baseCycleDate.getFullYear(), baseCycleDate.getMonth() + 1, 1);
        const maxDays = new Date(paidUntil.getFullYear(), paidUntil.getMonth() + 1, 0).getDate();
        paidUntil.setDate(Math.min(cycleDay, maxDays));
        const paidUntilStr = getLocalDateString(paidUntil);

        ledgerInserts.push({
          library_id: currentLib?.id,
          student_id: s.id,
          student_name: s.name,
          seat_no: s.seatNo || "FLOATING",
          amount_paid: s.monthlyFee,
          months_count: 1,
          payment_mode: "Cash",
          payment_date: paymentDateUsed,
          paid_until_date: paidUntilStr,
        });

        const { dueDateText, status } = calculateMonthlyDue(s.joiningDate, paidUntilStr);

        updatedMap.set(s.id, {
          status: status,
          lastPaidDate: paidUntilStr,
          lastPaymentDate: paymentDateUsed,
          lastPaymentMode: "Cash",
          dueDate: dueDateText,
          balanceDue: 0,
          pendingMonths: 0,
        });

        await supabase
          .from("students")
          .update({
            status: "paid",
            balance_due: 0,
            last_paid_date: paidUntilStr,
            last_payment_date: paymentDateUsed,
            due_date: dueDateText,
            last_payment_mode: "Cash",
            last_reminder_date: null,
            reminder_pause_until: null,
          })
          .eq("id", s.id);

        const autoReceiptMsg = `*🧾 लाइब्रेरी फीस रसीद (Fee Slip)*
--------------------------------
*संस्था:* ${currentLib?.name || "Library Management"}
*विद्यार्थी का नाम:* ${s.name}
*सीट नंबर:* ${s.seatNo || "FLOATING"}
*जमा राशि:* ${formatINR(s.monthlyFee)}
*भुगतान माध्यम:* Cash
*वैधता:* ${formatDate(paidUntilStr)}
*स्थिति:* सफल (Paid) ✅

धन्यवाद! संपर्क: +91 ${currentLib?.phone || "9301530783"}`;

        pendingReceipts.push({ phone: s.phone, message: autoReceiptMsg });
      }

      if (ledgerInserts.length > 0) {
        await supabase.from("fee_payments").insert(ledgerInserts);
      }

      setStudents((prev) =>
        prev.map((s) => {
          const updated = updatedMap.get(s.id);
          return updated ? ({ ...s, ...updated } as Student) : s;
        })
      );

      setSelectedStudentIds([]);
      for (const receipt of pendingReceipts) {
        if (await sendWhatsAppAlert(receipt.phone, receipt.message,undefined,"pdf",undefined,"feeReceipt")) receiptSubmitted++;
      }
      showToast(`✓ ${studentsToUpdate.length} students paid! ${receiptSubmitted}/${studentsToUpdate.length} receipts submitted on WhatsApp.`);
    } catch (err: any) {
      alert("Bulk payment me error: " + (err.message || "Unknown error"));
    } finally {
      setBulkProcessing(false);
    }
  }

  async function handleBulkWhatsAppReminders() {
    const selected = students.filter((s) => selectedStudentIds.includes(s.id));
    const today = getLocalDateString();
    const dueStudents = selected.filter((s) =>
      s.status !== "Paid" && s.status !== "Left" &&
      !(s.reminderPauseUntil && s.reminderPauseUntil >= today)
    );

    if (dueStudents.length === 0) {
      alert("Selected students me pending fees wala koi eligible student nahi hai. Ho sakta hai sabke reminders pause hon.");
      return;
    }

    if (
      !confirm(
        `Selected ${dueStudents.length} pending students ko automated WhatsApp reminders deliver karein?`
      )
    )
      return;

    let submitted = 0;
    for (const [index, student] of dueStudents.entries()) {
      if (await sendWhatsAppAlert(student.phone, reminderText(student),undefined,"pdf",undefined,"manualReminder")) submitted++;
      if (index < dueStudents.length - 1) await new Promise(resolve => setTimeout(resolve, 2000));
    }
    showToast(`${submitted}/${dueStudents.length} reminders submitted; check unconfirmed before retrying.`);
    if (submitted === dueStudents.length) setSelectedStudentIds([]);
  }

  async function handleSwapSeats() {
    if (selectedStudentIds.length !== 2) {
      alert("Seat swap karne ke liye theek 2 students select karein!");
      return;
    }

    const s1 = students.find((s) => s.id === selectedStudentIds[0]);
    const s2 = students.find((s) => s.id === selectedStudentIds[1]);
    if (!s1 || !s2) return;

    if (
      !confirm(
        `Kya aap ${s1.name} (Seat: ${s1.seatNo}) aur ${s2.name} (Seat: ${s2.seatNo}) ki seats aapas me badalna chahte hain?`
      )
    )
      return;

    setBulkProcessing(true);
    try {
      const seatA = s1.seatNo;
      const seatB = s2.seatNo;

      await supabase.from("students").update({ seat_no: seatB }).eq("id", s1.id);
      await supabase.from("students").update({ seat_no: seatA }).eq("id", s2.id);

      setStudents((prev) =>
        prev.map((s) => {
          if (s.id === s1.id) return { ...s, seatNo: seatB };
          if (s.id === s2.id) return { ...s, seatNo: seatA };
          return s;
        })
      );

      setSelectedStudentIds([]);
      showToast(`✓ Seats swap ho gayi: ${s1.name} (#${seatB}) ⇄ ${s2.name} (#${seatA})!`);
    } catch (err: any) {
      alert("Swap me error: " + (err.message || "Unknown error"));
    } finally {
      setBulkProcessing(false);
    }
  }

  function handleOpenCollect(student: Student) {
    if(student.status === "On Hold"){router.push("/staff?tab=holds");return;}
    if(!canCollect)return;
    if(isStaff&&staffPending.includes(student.id)){showToast("Payment already pending owner approval");return;}
    paymentRequestId.current=crypto.randomUUID();
    const defaultMonths = (student.balanceDue||0)>0?1:Math.min(12,Math.max(1, student.pendingMonths));
    setCollectStudent(student);
    setDurationMode("months");
    setCollectMonths(defaultMonths);
    setCustomDaysCount(15);
    const defaultAmt =
      (student.balanceDue || 0) > 0 ? student.balanceDue! : student.monthlyFee * defaultMonths;
    setCustomAmount(String(defaultAmt));
    setIsFullSettlement(false);setDiscountAmount("");setDiscountReason("");
    setPaymentMode("Cash");
    setMixedCash("");setMixedOnline("");

    // Default to today; the user can still select a different received date.
    setCollectCustomDate(getLocalDateString());
  }

  function handleOpenExtend(student: Student) {
    if(student.status === "On Hold"){router.push("/staff?tab=holds");return;}
    if(isStaff)return;
    setExtendStudent(student);
    setExtendDays(15);
  }

  async function submitExtendValidity(e: React.FormEvent) {
    e.preventDefault();
    if (!checkOnlineStatus()) return;
    if (!extendStudent || extendDays <= 0) return;

    setExtendingDate(true);
    try {
      let baseDate: Date;
      if (extendStudent.lastPaidDate) {
        const lp = extendStudent.lastPaidDate.split("-").map(Number);
        baseDate = new Date(lp[0], lp[1] - 1, lp[2] || 1);
      } else if (extendStudent.joiningDate) {
        const j = extendStudent.joiningDate.split("-").map(Number);
        baseDate = new Date(j[0], j[1] - 1, j[2] || 1);
      } else {
        baseDate = new Date();
      }

      baseDate.setDate(baseDate.getDate() + Number(extendDays));
      const newPaidUntilStr = getLocalDateString(baseDate);

      const { dueDateText, status } = calculateMonthlyDue(extendStudent.joiningDate, newPaidUntilStr);

      const { error } = await supabase
        .from("students")
        .update({
          last_paid_date: newPaidUntilStr,
          billing_cycle_day: Number(newPaidUntilStr.split("-")[2]) || 1,
          due_date: dueDateText,
          status: status === "Paid" ? "paid" : "due",
          last_reminder_date: null,
          reminder_pause_until: null,
        })
        .eq("id", extendStudent.id);

      if (error) throw error;

      setStudents((prev) =>
        prev.map((s) =>
          s.id === extendStudent.id
            ? {
                ...s,
                lastPaidDate: newPaidUntilStr,
                billingCycleDay: Number(newPaidUntilStr.split("-")[2]) || 1,
                dueDate: dueDateText,
                status: status,
                pendingMonths: status === "Paid" ? 0 : s.pendingMonths,
              }
            : s
        )
      );

      showToast(`✓ ${extendStudent.name} ki validity +${extendDays} din badhakar ${dueDateText} kar di gayi!`);
      setExtendStudent(null);
    } catch (err: any) {
      alert("Date extend karne me samasya: " + (err.message || "Unknown error"));
    } finally {
      setExtendingDate(false);
    }
  }

  async function handleOpenHistory(student: Student) {
    if(isStaff){router.push("/staff");return;}
    setHistoryStudent(student);
    setLoadingHistory(true);

    const { data, error } = await supabase
      .from("fee_payments")
      .select("*")
      .eq("student_id", student.id)
      .order("created_at", { ascending: false });

    if (!error && data) {
      setPaymentHistory(data as PaymentRecord[]);
    } else {
      setPaymentHistory([]);
    }
    setLoadingHistory(false);
  }

  async function handleDeletePaymentRecord(recordId: string) {
    if(paymentHistory.some(p=>p.id===recordId&&p.staff_request_id)){alert("Approved ledger records cannot be deleted here.");return;}
    if (!checkOnlineStatus()) return;
    if (!historyStudent) return;
    if (!confirm("Kya aap sach me is payment entry ko delete karna chahte hain? Isse student ka status recalculate ho jayega.")) return;

    try {
      const { error } = await supabase.from("fee_payments").delete().eq("id", recordId);
      if (error) throw error;

      const remainingHistory = paymentHistory.filter((p) => p.id !== recordId);
      setPaymentHistory(remainingHistory);

      const sorted = [...remainingHistory].sort(
        (a, b) => new Date(b.payment_date).getTime() - new Date(a.payment_date).getTime()
      );
      const latestValidDate = sorted.length > 0 ? sorted[0].paid_until_date : null;
      const latestPaymentDate = sorted.length > 0 ? sorted[0].payment_date : null;

      const { dueDateText, status, pendingMonths } = calculateMonthlyDue(
        historyStudent.joiningDate,
        latestValidDate
      );

      await supabase
        .from("students")
        .update({
          last_paid_date: latestValidDate,
          last_payment_date: latestPaymentDate,
          due_date: dueDateText,
          status: status === "Paid" ? "paid" : "due",
        })
        .eq("id", historyStudent.id);

      setStudents((prev) =>
        prev.map((s) =>
          s.id === historyStudent.id
            ? {
                ...s,
                lastPaidDate: latestValidDate,
                lastPaymentDate: latestPaymentDate,
                dueDate: dueDateText,
                status: status,
                pendingMonths: pendingMonths,
              }
            : s
        )
      );

      setHistoryStudent((prev) => (prev ? { ...prev, lastPaidDate: latestValidDate, lastPaymentDate: latestPaymentDate, status, dueDate: dueDateText } : null));
      showToast("Payment delete ho gayi aur student ka due status update ho gaya!");
    } catch (err: any) {
      alert("Delete failed: " + (err.message || "Unknown error"));
    }
  }

  async function submitCollectFee(e: React.FormEvent) {
    e.preventDefault();if(!canCollect||!collectStudent||!currentLib||savingFee||!checkOnlineStatus())return;
    const student=collectStudent;const lib=currentLib;const mode=paymentMode;const cash=mode==='Cash + Online'?Number(mixedCash):mode==='Cash'?Number(customAmount):0;const online=mode==='Cash + Online'?Number(mixedOnline):mode==='UPI/Online'?Number(customAmount):0;
    if(!Number.isFinite(cash)||!Number.isFinite(online)||cash<0||online<0||cash+online<=0||(mode==='Cash + Online'&&(cash<=0||online<=0))){alert('Enter valid payment amounts');return;}
    setSavingFee(true);try{const r=await privateMutation('/api/staff',{method:'POST',headers:{'Content-Type':'application/json','x-library-app':'1'},body:JSON.stringify({action:'payment',id:paymentRequestId.current||crypto.randomUUID(),student:student.id,cash,online,months:durationMode==='months'?collectMonths:1,days:durationMode==='days'?customDaysCount:0,date:collectCustomDate,discount:!isStaff&&isFullSettlement,discountAmount:Number(discountAmount||0),discountReason})});const data=await r.json();if(!r.ok)throw Error(data.error);const row=data.payment;setCollectStudent(null);if(isStaff){setStaffPending(prev=>prev.includes(student.id)?prev:[...prev,student.id]);showToast("Payment submitted for owner approval. No receipt issued yet.");window.dispatchEvent(new Event("staff-collection-changed"));return;}void loadData();const paidUntil=Number(row.remaining_due)===0?row.target_date:student.lastPaidDate;downloadReceiptPDF(lib.name,lib.owner_name,lib.phone,student,cash+online,durationMode==='days'?`${customDaysCount} Days`:`${collectMonths} Month(s)`,mode,collectCustomDate,paidUntil||undefined,{cash,online,due:Number(row.remaining_due),discount:Number(row.discount_amount||0),receiptNo:'LIB-'+row.id.slice(0,8)});showToast('Payment saved. WhatsApp: '+row.receipt_status);}catch(err){alert((err instanceof Error?err.message:'Payment failed')+'. Check history before retrying.');}finally{setSavingFee(false);}
  }

  async function handleSaveSeatConfiguration() {
    if(isStaff)return;
    if (!checkOnlineStatus()) return;
    const parsed = parseCustomSeats(seatConfigInput);
    if (parsed.length === 0) {
      alert("Kripya valid seat pattern dalein (jaise A1-A20, B1-B20)");
      return;
    }

    const targetId = libId || localStorage.getItem("active_library_id");
    if (!targetId) return;

    const { error } = await supabase
      .from("libraries")
      .update({ seats_config: seatConfigInput })
      .eq("id", targetId);

    if (error) {
      alert("Error saving seats to database: " + error.message);
      return;
    }

    setAllSeatNames(parsed);
    showToast(`Total ${parsed.length} seats Supabase me save ho gayi!`);
  }

  // Compress locally before upload; the original camera photo is never sent to Storage.
  async function compressStudentPhoto(file: File): Promise<File> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      throw new Error("Sirf JPG, PNG ya WEBP photo select karein.");
    }
    if (file.size > 20 * 1024 * 1024) {
      throw new Error("Original photo 20 MB se chhoti honi chahiye.");
    }
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Photo compression available nahi hai.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const toBlob = (quality: number) => new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Photo compress nahi ho payi.")), "image/webp", quality);
      });
      let blob = await toBlob(0.78);
      if (blob.type !== "image/webp") throw new Error("Browser WebP compression support nahi karta.");
      for (const quality of [0.65, 0.5, 0.35]) {
        if (blob.size <= 2 * 1024 * 1024) break;
        blob = await toBlob(quality);
      }
      if (blob.size > 2 * 1024 * 1024) throw new Error("Compressed photo 2 MB se badi hai.");
      return new File([blob], "student-photo.webp", { type: "image/webp", lastModified: Date.now() });
    } finally {
      bitmap.close();
    }
  }

  async function saveStudentPhoto(studentId: string, oldPath?: string | null, compressedFile?: File | null) {
    if (!currentLib?.id) return { photoPath: oldPath || null, photoUrl: null as string | null };
    if (removeStudentPhoto && !studentPhotoFile) {
      if (oldPath) {
        const { error } = await supabase.storage.from("student-photos").remove([oldPath]);
        if (error) throw error;
      }
      return { photoPath: null, photoUrl: null };
    }
    if (!studentPhotoFile) return { photoPath: oldPath || null, photoUrl: null };
    const file = compressedFile || await compressStudentPhoto(studentPhotoFile);
    const path = `${currentLib.id}/${studentId}/${Date.now()}.webp`;
    const { error } = await supabase.storage.from("student-photos").upload(path, file, { upsert: false, contentType: file.type });
    if (error) throw error;
    const { data } = await supabase.storage.from("student-photos").createSignedUrl(path, 3600);
    return { photoPath: path, photoUrl: data?.signedUrl || null };
  }

  async function handleSaveStudent(event: React.FormEvent) {
    event.preventDefault();
    if (!checkOnlineStatus()) return;

    if (savingStudent||!dashboardReady) return;
    setSavingStudent(true);
    setFormError("");

    try {
      const isRandom = form.shift === "Random";
      const seatNo =
        isRandom || !form.seatNo.trim()
          ? form.seatNo.trim().toUpperCase() || "FLOATING"
          : form.seatNo.trim().toUpperCase();

      const fee = Number(form.monthlyFee) || 600;
      const cleanPhone = form.phone.replace(/\D/g, "").slice(-10);

      if (!isRandom && seatNo !== "FLOATING" && seatNo !== "WAITING" && seatNo !== "HOLD") {
        if(!editingId&&reservedAdmissions.some(a=>a.seat_no===seatNo&&(a.shift===form.shift||a.shift==="Full Day"||form.shift==="Full Day")))throw Error("Seat reserved for pending admission");
        const targetId = editingId || rejoiningStudent?.id;
        const isBooked = activeStudents.some(
          (s) =>
            s.id !== targetId &&
            s.shift !== "Random" &&
            s.seatNo !== "FLOATING" &&
            s.seatNo.toUpperCase() === seatNo &&
            (s.shift === form.shift || s.shift === "Full Day" || form.shift === "Full Day")
        );

        if (isBooked) {
          setFormError(`Seat ${seatNo} pehle se is slot/shift me booked hai (Shift Collision)!`);
          setSavingStudent(false);
          return;
        }
      }

      if(isStaff){
        if(!canAdmit||editingId||rejoiningStudent)throw Error("Only new admission requests are available for staff");
        const cash=Number(admissionCash||0),online=Number(admissionOnline||0),discount=Number(admissionDiscount||0),monthly=Number(form.monthlyFee);
        if(![cash,online,discount,monthly].every(Number.isFinite)||cash<0||online<0||discount<0||monthly<=0||cash+online+discount>monthly+0.000001)throw Error("Payment plus discount cannot exceed monthly fee");
        if(discount>=monthly)throw Error("Full fee waiver requires separate owner handling");
        if(cash+online>0&&!canCollect)throw Error("Collection permission required");
        if(discount>0&&(!staffPermissions.discount||!admissionDiscountReason.trim()))throw Error("Discount permission and reason required");
        let photo:string|null=null; if(studentPhotoFile){if(!staffPermissions.photo)throw Error("Photo permission required");const file=await compressStudentPhoto(studentPhotoFile);const bytes=new Uint8Array(await file.arrayBuffer());let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));photo=btoa(binary);}
        const r=await privateMutation("/api/admissions",{method:"POST",headers:{"Content-Type":"application/json","x-library-app":"1"},body:JSON.stringify({action:"submit",name:form.name.trim(),phone:cleanPhone,gender:form.gender,seat:seatNo,shift:form.shift,fee:Number(form.monthlyFee),joining:form.joiningDate,photo,cash,online,discount,discountReason:admissionDiscountReason,welcomeOptIn:welcomeOptIn&&["male","female"].includes(form.gender)})});const v=await r.json();if(!r.ok)throw Error(v.error);setShowModal(false);window.dispatchEvent(new Event("staff-collection-changed"));showToast("Admission and initial payment submitted for one owner approval. No receipt until approved.");setReservedAdmissions(prev=>seatNo!=="FLOATING"&&seatNo!=="WAITING"&&seatNo!=="HOLD"&&form.shift!=="Random"?[...prev,{seat_no:seatNo,shift:form.shift}]:prev);return;
      }
      const compressedPhoto = studentPhotoFile ? await compressStudentPhoto(studentPhotoFile) : null;

      if (rejoiningStudent) {
        const { dueDateText, status, pendingMonths } = calculateMonthlyDue(form.joiningDate, null);
        const rePayload: any = {
          name: form.name.trim(),
          gender: form.gender || null,
          phone: cleanPhone,
          seat_no: seatNo,
          shift: form.shift,
          monthly_fee: fee,
          joining_date: form.joiningDate,
          billing_cycle_day: Number(form.joiningDate.split("-")[2]) || 1,
          due_date: dueDateText,
          last_paid_date: null,
          last_payment_date: null,
          status: "due",
          balance_due: 0,
          library_id: currentLib?.id,
        };

        const { error } = await supabase
          .from("students")
          .update(rePayload)
          .eq("id", rejoiningStudent.id);

        if (error) throw error;
        let photoResult = { photoPath: rejoiningStudent.photoPath || null, photoUrl: rejoiningStudent.photoUrl || null };
        if (studentPhotoFile || removeStudentPhoto) {
          photoResult = await saveStudentPhoto(rejoiningStudent.id, rejoiningStudent.photoPath, compressedPhoto);
          const { error: photoDbError } = await supabase.from("students").update({ photo_path: photoResult.photoPath }).eq("id", rejoiningStudent.id).eq("library_id", currentLib?.id);
          if (photoDbError) throw photoDbError;
        }

        setStudents((prev) =>
          prev.map((s) =>
            s.id === rejoiningStudent.id
              ? {
                  ...s,
                  ...rePayload,
                  ...photoResult,
                  joiningDate: form.joiningDate,
                  seatNo,
                  billingCycleDay: Number(form.joiningDate.split("-")[2]) || 1,
                  lastPaidDate: null,
                  lastPaymentDate: null,
                  status,
                  pendingMonths,
                  balanceDue: 0,
                }
              : s
          )
        );

        showToast(`Welcome back! ${rePayload.name} ka re-admission ho gaya.`);
        setShowModal(false);
        setRejoiningStudent(null);
        return;
      }

      if (editingId) {
        const curr = students.find((s) => s.id === editingId);
        const joining = form.joiningDate || curr?.joiningDate || todayStr;
        const joiningDateChanged = Boolean(curr && joining !== curr.joiningDate);
        let lastPaid = curr?.lastPaidDate || null;

        // Joining date is the monthly billing-cycle anchor. When it changes,
        // align the paid-through date to the new cycle day, clamping short months.
        if (joiningDateChanged && lastPaid) {
          const joiningDay = Number(joining.split("-")[2]) || 1;
          const paidParts = lastPaid.split("-").map(Number);
          const paidYear = paidParts[0];
          const paidMonth = paidParts[1] - 1;
          const lastDayOfPaidMonth = new Date(paidYear, paidMonth + 1, 0).getDate();
          const adjustedDay = Math.min(joiningDay, lastDayOfPaidMonth);
          lastPaid = `${paidYear}-${String(paidMonth + 1).padStart(2, "0")}-${String(adjustedDay).padStart(2, "0")}`;
        }
        const { dueDateText, status, pendingMonths } = calculateMonthlyDue(joining, lastPaid, curr?.status);

        const editPayload: any = {
          name: form.name.trim(),
          gender: form.gender || null,
          phone: cleanPhone,
          seat_no: seatNo,
          shift: form.shift,
          monthly_fee: fee,
          joining_date: joining,
          due_date: dueDateText,
          status: (curr?.balanceDue || 0) > 0 ? "due" : status === "Paid" ? "paid" : "due",
        };
        if (joiningDateChanged) {
          editPayload.last_paid_date = lastPaid;
          editPayload.billing_cycle_day = Number(joining.split("-")[2]) || 1;
        }

        const { error } = await supabase
          .from("students")
          .update(editPayload)
          .eq("id", editingId);

        if (error) throw error;
        let photoResult = { photoPath: curr?.photoPath || null, photoUrl: curr?.photoUrl || null };
        if (studentPhotoFile || removeStudentPhoto) {
          photoResult = await saveStudentPhoto(editingId, curr?.photoPath, compressedPhoto);
          const { error: photoDbError } = await supabase.from("students").update({ photo_path: photoResult.photoPath }).eq("id", editingId).eq("library_id", currentLib?.id);
          if (photoDbError) throw photoDbError;
        }

        setStudents((prev) =>
          prev.map((s) =>
            s.id === editingId
              ? {
                  ...s,
                  ...photoResult,
                  seatNo,
                  name: editPayload.name,
                  gender: form.gender || null,
                  phone: editPayload.phone,
                  shift: form.shift,
                  monthlyFee: fee,
                  joiningDate: joining,
                  billingCycleDay: joiningDateChanged
                    ? (Number(joining.split("-")[2]) || 1)
                    : (curr?.billingCycleDay || Number(joining.split("-")[2]) || 1),
                  lastPaidDate: lastPaid,
                  dueDate: dueDateText,
                  status: (curr?.balanceDue || 0) > 0 ? ("Due Today" as Status) : status,
                  pendingMonths: (curr?.balanceDue || 0) > 0 ? 1 : pendingMonths,
                }
              : s
          )
        );

        showToast(joiningDateChanged
          ? "Joining Date update ho gayi! Ab monthly Due Date naye cycle day ke hisaab se chalegi."
          : "Seat change ho gayi! Payment record safe hai.");
        setShowModal(false);
        return;
      }

      const { data: existingCheck } = await supabase
        .from("students")
        .select("id, status")
        .eq("library_id", currentLib?.id)
        .eq("phone", cleanPhone)
        .maybeSingle();

      if (existingCheck && existingCheck.status !== "left") {
        setFormError("Yeh phone number already library me active hai!");
        setSavingStudent(false);
        return;
      }

      const { dueDateText, status, pendingMonths } = calculateMonthlyDue(form.joiningDate, null);
      const newPayload: any = {
        ...(welcomeOptIn&&["male","female"].includes(form.gender)?{welcome_opt_in:true}:{}),
        name: form.name.trim(),
          gender: form.gender || null,
        phone: cleanPhone,
        seat_no: seatNo,
        shift: form.shift,
        monthly_fee: fee,
        joining_date: form.joiningDate,
        billing_cycle_day: Number(form.joiningDate.split("-")[2]) || 1,
        due_date: dueDateText,
        last_paid_date: null,
        last_payment_date: null,
        status: "due",
        balance_due: 0,
        library_id: currentLib?.id,
      };

      const { data, error } = await supabase.from("students").insert([newPayload]).select();
      if (error) throw error;

      if (data && data.length > 0) {
        const added = data[0];
        let photoResult = { photoPath: null as string | null, photoUrl: null as string | null };
        if (studentPhotoFile) {
          photoResult = await saveStudentPhoto(added.id, null, compressedPhoto);
          const { error: photoDbError } = await supabase.from("students").update({ photo_path: photoResult.photoPath }).eq("id", added.id).eq("library_id", currentLib?.id);
          if (photoDbError) throw photoDbError;
        }
        setStudents((prev) => [
          {
            id: added.id,
            ...photoResult,
            seatNo: added.seat_no,
            name: added.name,
            gender: added.gender || null,
            phone: added.phone,
            shift: added.shift as Shift,
            monthlyFee: Number(added.monthly_fee),
            joiningDate: form.joiningDate,
            billingCycleDay: Number(form.joiningDate.split("-")[2]) || 1,
            lastPaidDate: null,
            lastPaymentDate: null,
            lastPaymentMode: "Cash",
            dueDate: dueDateText,
            status: "Due Today",
            pendingMonths: 1,
            balanceDue: 0,
          },
          ...prev,
        ]);
        showToast(
          seatNo === "FLOATING"
            ? `${newPayload.name} ko Advance/Floating slot me add kar diya.`
            : `${newPayload.name} ko seat ${seatNo} par jod diya.`
        );
      }

      setShowModal(false);
    } catch (err: any) {
      alert("Student save karne me error aaya: " + (err.message || "Unknown error"));
    } finally {
      setSavingStudent(false);
    }
  }

  if (isAuthorized === null) {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col items-center justify-center gap-3 text-slate-400 text-sm">
        <img src="/logo.png" alt="Logo" className="w-14 h-14 rounded-2xl animate-pulse" />
        <p>Verifying Session Access...</p>
      </div>
    );
  }

  if (isLibraryActive === false) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 text-center">
        <div className="max-w-md w-full bg-slate-800 border border-rose-500/30 rounded-3xl p-8 shadow-2xl space-y-6">
          <div className="w-16 h-16 bg-rose-500/10 border border-rose-500/20 rounded-2xl flex items-center justify-center mx-auto text-3xl">
            🔒
          </div>
          <div>
            <h2 className="text-2xl font-bold text-white tracking-tight">Account Deactivated / Expired</h2>
            <p className="text-slate-400 text-sm mt-2">
              <strong className="text-white">{currentLib?.name || "Library"}</strong> ka subscription plan abhi inactive ya expired hai.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <a
              href={`https://wa.me/${SUPER_ADMIN_WHATSAPP}?text=${encodeURIComponent(
                `Namaste Admin, meri library (${currentLib?.name || "Library"}) ka account expired/deactivated hai.`
              )}`}
              target="_blank"
              rel="noreferrer"
              className="w-full inline-block bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-3 px-6 rounded-xl transition text-sm"
            >
              Contact Support on WhatsApp
            </a>
            <button onClick={handleLogout} className="w-full py-2.5 text-xs text-slate-400 hover:text-white">
              Back to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 pb-28 md:pb-12 font-sans antialiased">
      {verifiedRole==="owner"&&showWelcomeSettings&&<AdmissionWelcomeSettings onClose={()=>setShowWelcomeSettings(false)} onSaved={v=>setCurrentLib(prev=>prev?{...prev,whatsapp_crm_enabled:v.master,auto_reminder_enabled:v.autoReminder}:prev)}/>}
      {!isOnline && (
        <div className="bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 text-xs font-bold py-1.5 px-4 text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-2">
          <span>⚡ Offline Mode:</span>
          <span>Aap student data dekh sakte hain. Naya admission ya fees update karne ke liye internet connect karein.</span>
        </div>
      )}

      {/* HEADER: Cleaned up with Three-dot dropdown menu */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-200/80 shadow-xs">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-2.5 sm:px-6 lg:px-8">
          
          <div className="flex items-center gap-3">
            <label
              title="Click to change logo"
              className="relative cursor-pointer group flex items-center justify-center"
            >
              <img
                src={currentLib?.logo_url || "/logo.png"}
                alt="Library Logo"
                onError={(e) => {
                  (e.target as any).src = "/logo.png";
                }}
                className="h-10 w-10 sm:h-11 sm:w-11 rounded-2xl object-cover border border-slate-200 shadow-sm transition duration-200 group-hover:scale-105 group-hover:ring-2 group-hover:ring-indigo-500"
              />
              <div className="absolute inset-0 bg-black/40 rounded-2xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition text-white text-[10px] font-bold">
                ✏️
              </div>
              <input
                type="file"
                ref={fileInputRef}
                accept="image/*"
                onChange={handleLogoUpload}
                disabled={uploadingLogo||isStaff}
                className="hidden"
              />
            </label>

            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm sm:text-base md:text-lg font-black tracking-tight text-slate-950 leading-tight">
                  {currentLib?.name || "LIBRARY MANAGEMENT"}
                </p>
                <span className="hidden sm:inline-block text-[10px] font-extrabold bg-gradient-to-r from-indigo-500 to-purple-600 text-white px-2 py-0.5 rounded-full uppercase tracking-wider shadow-xs">
                  Pro App
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                {isStaff?"Receptionist":"Head: "+(currentLib?.owner_name || "Manager")}
                {uploadingLogo && <span className="ml-2 text-indigo-600 font-bold animate-pulse">(Updating Logo...)</span>}
              </p>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <div className="hidden md:flex items-center gap-1.5 bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/60">
            <button
              type="button"
              onClick={() => setActiveTab("students")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "students"
                  ? "bg-white text-indigo-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>🎓 Students</span>
              <span className="text-[11px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-extrabold">
                {activeStudents.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("seats")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "seats"
                  ? "bg-white text-indigo-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>🪑 Seat Grid Map</span>
            </button>
            {canInquiry&&(<button
              type="button"
              onClick={() => setActiveTab("inquiries")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "inquiries"
                  ? "bg-white text-purple-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>📋 Inquiries</span>
              <span className="text-[11px] bg-purple-50 text-purple-700 px-2 py-0.5 rounded-full font-extrabold">
                {inquiryCount}
              </span>
            </button>)}
            <button
              type="button"
              onClick={() => isStaff?router.push("/staff"):setActiveTab("payments")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "payments"
                  ? "bg-white text-emerald-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>💳 Payment History</span>
            </button>
            {!isStaff&&(<button
              type="button"
              onClick={() => setActiveTab("feedbacks")}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                activeTab === "feedbacks"
                  ? "bg-white text-amber-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>💬 Feedbacks</span>
              {feedbacks.length > 0 && (
                <span className="text-[11px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-black">
                  {feedbacks.length}
                </span>
              )}
            </button>)}
          </div>

          {/* Header Action Buttons & Three-Dot Menu */}
          <div className="flex items-center gap-2">
            {canAdmit&&(<button
              type="button"
              onClick={() => handleOpenAdd("")}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-violet-700 active:scale-95"
            >
              <span className="text-base leading-none">+</span>
              <span className="hidden sm:inline">Add Student</span>
              <span className="sm:hidden">Add</span>
            </button>)}

            {/* THREE-DOT MENU */}
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setShowTopMenu(!showTopMenu)}
                className="w-9 h-9 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center text-base font-black shadow-xs transition active:scale-95"
                title="More Options"
              >
                ⋮
              </button>

              {showTopMenu && (
                <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white p-2 shadow-2xl border border-slate-100 text-xs font-medium space-y-1 z-50 animate-in fade-in zoom-in-95">
                  <button type="button" onClick={()=>router.push("/staff")} className="w-full text-left font-bold px-3 py-2 rounded-xl bg-indigo-50 text-indigo-700">{isStaff?"My Payments & Requests":"Manage Staff & Approvals"} {!isStaff&&pendingApprovals>0?`(${pendingApprovals})`:""}</button>
                  {!isStaff&&<>
                  {/* Financial Stats in Menu */}
                  <div className="p-2.5 rounded-xl bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-100 text-slate-800 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] text-slate-500 font-bold uppercase">Gross Collected:</span>
                      <strong className="text-purple-700 font-black">{formatINR(monthRevenue)}</strong>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] text-slate-500 font-bold uppercase">Net Profit:</span>
                      <strong className={`font-black ${netProfit >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                        {formatINR(netProfit)}
                      </strong>
                    </div>
                  </div>

                  <button type="button" onClick={() => openManager("notes")} className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 rounded-xl transition text-left font-bold"><span>📝</span><span>Notes Management</span></button>
                  <button type="button" onClick={() => openManager("lockers")} className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 rounded-xl transition text-left font-bold"><span>🔐</span><span>Locker Management</span></button>

                  <button type="button" className="w-full flex items-center justify-between rounded-xl px-3 py-2 font-bold text-slate-700 hover:bg-indigo-50" onClick={async()=>{const enabled=!currentLib?.whatsapp_crm_enabled;if(enabled&&!confirm('Enable WhatsApp for this library? Live cron stays separate.'))return;try{const r=await privateMutation('/api/v3-tools',{method:'POST',headers:{'Content-Type':'application/json','x-library-app':'1'},body:JSON.stringify({action:'whatsapp',enabled})});const v=await r.json();if(!r.ok)throw Error(v.error);setCurrentLib(prev=>prev?{...prev,whatsapp_crm_enabled:v.enabled}:prev);showToast('WhatsApp CRM '+(v.enabled?'ON':'OFF'));}catch(e){alert(e instanceof Error?e.message:'Could not update CRM');}}}>WhatsApp CRM <span className={currentLib?.whatsapp_crm_enabled?'text-emerald-700':'text-rose-700'}>{currentLib?.whatsapp_crm_enabled?'ON':'OFF'}</span></button>
                  <button type="button" onClick={()=>{setShowTopMenu(false);setShowWelcomeSettings(true);}} className="w-full text-left px-3 py-2 rounded-xl font-bold text-slate-700 hover:bg-indigo-50">WhatsApp Settings & Group Links</button>
                  {/* AUTO REMINDER TOGGLE BUTTON */}
                  <button
                    type="button"
                    onClick={handleToggleAutoReminder}
                    className="w-full flex items-center justify-between px-3 py-2 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 rounded-xl transition text-left font-bold"
                  >
                    <span className="flex items-center gap-2">
                      <span>🤖</span>
                      <span>Auto Reminders</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                        currentLib?.auto_reminder_enabled !== false
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {currentLib?.auto_reminder_enabled !== false ? "ON" : "OFF"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTopMenu(false);
                      setShowExpenseListModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 hover:bg-rose-50 hover:text-rose-700 rounded-xl transition text-left font-bold"
                  >
                    <span>💰</span>
                    <span>Kharcha / Expenses ({expenses.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTopMenu(false);
                      setShowQrModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 rounded-xl transition text-left font-bold"
                  >
                    <span>📱</span>
                    <span>Student Self-Inquiry QR</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTopMenu(false);
                      handleExportCSV();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 hover:bg-slate-50 rounded-xl transition text-left"
                  >
                    <span>📥</span>
                    <span>Export Students (CSV)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTopMenu(false);
                      setShowVacantModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-slate-700 hover:bg-slate-50 rounded-xl transition text-left"
                  >
                    <span>⚙️</span>
                    <span>Configure Fixed Seats</span>
                  </button>

                  </>}
                  <div className="border-t border-slate-100 my-1"></div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowTopMenu(false);
                      handleLogout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-xl transition text-left font-bold"
                  >
                    <span>🚪</span>
                    <span>Logout Account</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
        
        {dashboardError&&<div role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{dashboardError} <button type="button" className="ml-2 underline font-bold" onClick={()=>void loadData()}>Retry</button></div>}
        {snapshotVisible&&<p role="status" className="mb-3 rounded-xl bg-indigo-50 p-3 text-xs text-indigo-800">Showing recent data. Updating live seat and payment status; new payment and admission actions will be available after refresh.</p>}
        {reservedAdmissions.length>0&&<div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><strong>Pending admission seats (reserved):</strong> {reservedAdmissions.map(x=>`${x.seat_no} (${x.shift})`).join(', ')}. These seats cannot be allocated until the request is reviewed.</div>}
        {isStaff&&<div className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50 p-3 flex items-center justify-between gap-2 text-xs text-indigo-800"><span>{staffPermissions.students||staffPermissions.collect||staffPermissions.admission?"Admissions and fee collection require Owner Approval.":"Your student access is not enabled. Ask the owner to update permissions."} {staffPending.length>0?`${staffPending.length} payment(s) awaiting approval.`:""}</span><button type="button" onClick={()=>loadData()} className="rounded-lg bg-white border px-3 py-2 font-bold">Refresh</button></div>}
        {isStaff&&dashboardReady&&<StaffCollectionCard openRequests={()=>router.push("/staff")}/>}
        {(!isStaff||staffPermissions.students)&&<button className="w-full mb-3 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 p-3 flex justify-between font-bold" onClick={()=>router.push('/staff?tab=holds')}><span>Student Hold & Resume</span><span>{heldStudents.length} on hold →</span></button>}
        {/* TOP 3 SUMMARY CARDS ONLY (Gross and Net moved to menu) */}
        <section className="grid gap-3 sm:gap-4 grid-cols-1 sm:grid-cols-3 mb-6">
          <article className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/70 via-white to-white p-4 shadow-[0_2px_12px_-4px_rgba(79,70,229,0.08)]">
            <div className="flex justify-between items-start">
              <p className="text-xs font-bold text-indigo-950 uppercase tracking-wide">Total Enrolled</p>
              <span className="p-2 rounded-xl bg-indigo-600 text-white text-xs shadow-sm">🎓</span>
            </div>
            <p className="mt-2 text-2xl sm:text-3xl font-black tracking-tight text-indigo-950">{activeStudents.length}</p>
            <p className="mt-1 text-xs text-slate-600 font-medium">
              <span className="font-extrabold text-slate-900">{bookedSeatNumbers.length}</span> Fixed ·{" "}
              <span className="font-extrabold text-rose-600">{randomStudentsCount}</span> Floating/Hold
            </p>
          </article>

          <article
            onClick={() => setShowVacantModal(true)}
            className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50/70 via-white to-white p-4 shadow-[0_2px_12px_-4px_rgba(160,185,129,0.08)] cursor-pointer hover:border-emerald-300 transition hover:-translate-y-0.5"
          >
            <div className="flex justify-between items-start">
              <p className="text-xs font-bold text-emerald-950 uppercase tracking-wide">Vacant Seats</p>
              <span className="text-[10px] bg-emerald-600 text-white px-2 py-0.5 rounded-full font-bold shadow-xs">
                Manage
              </span>
            </div>
            <p className="mt-2 text-2xl sm:text-3xl font-black tracking-tight text-emerald-900">
              {vacantSeatList.length}
            </p>
            <p className="mt-1 text-xs text-emerald-700 font-semibold">Out of {allSeatNames.length} fixed seats</p>
          </article>

          <article className="rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/80 via-white to-white p-4 shadow-[0_2px_12px_-4px_rgba(245,158,11,0.1)]">
            <div className="flex justify-between items-start">
              <p className="text-xs font-bold text-amber-950 uppercase tracking-wide">Pending Fees</p>
              <span className="p-2 rounded-xl bg-amber-500 text-white text-xs shadow-sm">⚡</span>
            </div>
            <p className="mt-2 text-2xl sm:text-3xl font-black tracking-tight text-amber-700">
              {formatINR(dueTotalAmount)}
            </p>
            <p className="mt-1 text-xs font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full w-max border border-rose-200">
              {dueToday.length + overdue.length} Students Due
            </p>
          </article>
        </section>

        {/* TAB 1: SEAT MAP */}
        {activeTab === "seats" && (
          <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm mb-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>Interactive Graphical Seat Map</span>
                  <span className="text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full font-bold">
                    {allSeatNames.length} Total Configured
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Green seat par tap karke instant admission dein. Red/Yellow par tap karke student details dekhein.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                {(["All", "Morning", "Evening", "Full Day"] as const).map((sh) => (
                  <button
                    key={sh}
                    onClick={() => setSeatShiftView(sh)}
                    className={`text-xs px-3.5 py-1.5 rounded-lg font-bold transition-all ${
                      seatShiftView === sh
                        ? "bg-white text-indigo-600 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {sh}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-4 py-3 text-xs text-slate-600 font-semibold border-b border-slate-100 mb-5">
              <div className="flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-emerald-500 shadow-sm"></span>
                <span>Vacant</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-rose-500 shadow-sm"></span>
                <span>Occupied (Paid)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-3.5 h-3.5 rounded bg-amber-500 shadow-sm"></span>
                <span>Fee Due / Overdue</span>
              </div>
              <div className="flex items-center gap-1.5"><span className="w-3.5 h-3.5 rounded bg-violet-400"></span><span>Reserved</span></div>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2.5 max-h-[600px] overflow-y-auto p-1">
              {allSeatNames.map((seatNum) => {
                const occupant = seatGridOccupantMap.get(seatNum.toUpperCase());

                if (occupant) {
                  const isDue =
                    occupant.status === "Due Today" ||
                    occupant.status === "Overdue" ||
                    (occupant.balanceDue || 0) > 0;
                  return (
                    <div
                      key={seatNum}
                      onClick={() => {
                        setViewStudent(occupant);
                      }}
                      className={`cursor-pointer p-2.5 rounded-2xl border text-center transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                        isDue
                          ? "bg-amber-50 border-amber-300 text-amber-950"
                          : "bg-rose-50 border-rose-200 text-rose-950"
                      }`}
                      title={`${occupant.name} (${occupant.phone}) - Click to view detail`}
                    >
                      <span className="text-[10px] block font-mono font-black opacity-80">#{seatNum}</span>
                      <p className="text-xs font-extrabold truncate mt-0.5">{occupant.name}</p>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold mt-1 inline-block ${
                          isDue ? "bg-amber-200 text-amber-900" : "bg-rose-200 text-rose-900"
                        }`}
                      >
                        {(occupant.balanceDue || 0) > 0 ? "Partial" : occupant.status}
                      </span>
                    </div>
                  );
                }

                const reserved=reservedAdmissions.some(a=>a.seat_no.trim().toUpperCase()===seatNum.trim().toUpperCase()&&(seatShiftView==="All"||a.shift===seatShiftView||a.shift==="Full Day"||seatShiftView==="Full Day"));
                if(reserved)return <div key={seatNum} className="rounded-2xl border border-violet-300 bg-violet-50 text-violet-900 p-2.5 text-center"><span className="text-[10px] block font-mono font-black">#{seatNum}</span><span className="text-[11px] font-bold">Reserved</span></div>;
                return (
                  (<button
                    disabled={!canAdmit}
                    key={seatNum}
                    type="button"
                    onClick={() => handleOpenAdd(seatNum)}
                    className="p-2.5 rounded-2xl border-2 border-emerald-300/80 bg-emerald-50/60 hover:bg-emerald-500 hover:text-white hover:border-emerald-500 text-emerald-800 text-center transition-all duration-200 hover:-translate-y-0.5 hover:shadow-sm active:scale-95 group"
                  >
                    <span className="text-[10px] block font-mono font-black text-emerald-600 group-hover:text-white">#{seatNum}</span>
                    <span className="text-[11px] font-bold block mt-0.5 uppercase">{canAdmit?"+ Free":"Free"}</span>
                  </button>)
                );
              })}
            </div>
          </div>
        )}

        {/* TAB: LIBRARY-WIDE PAYMENT HISTORY */}
        {activeTab === "payments" && (
          <section className="mb-8 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">Payment History</h2>
                <p className="text-xs text-slate-500 mt-0.5">Current library ke fee ledger ke sabhi transactions.</p>
              </div>
              <button
                type="button"
                onClick={handleExportPaymentHistoryCSV}
                disabled={loadingLedgerPayments || visibleLedgerPayments.length === 0}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2.5 text-xs font-bold text-white shadow-sm transition"
              >
                <span>📥</span> Export CSV
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <article className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">Cash Collection</p>
                <p className="mt-2 text-2xl font-black text-amber-900">{formatINR(paymentCollectionTotals.cash)}</p>
              </article>
              <article className="rounded-2xl border border-sky-200 bg-gradient-to-br from-sky-50 to-white p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase tracking-wide text-sky-800">Online Collection</p>
                <p className="mt-2 text-2xl font-black text-sky-900">{formatINR(paymentCollectionTotals.online)}</p>
              </article>
              <article className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-800">Total Collection</p>
                <p className="mt-2 text-2xl font-black text-emerald-900">{formatINR(paymentCollectionTotals.total)}</p>
              </article>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1.5">Date Range</label>
                  <select
                    value={paymentDatePreset}
                    onChange={(e) => setPaymentDatePreset(e.target.value as PaymentDatePreset)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    <option value="today">Today</option>
                    <option value="yesterday">Yesterday</option>
                    <option value="this_week">This Week</option>
                    <option value="last_week">Last Week</option>
                    <option value="this_month">This Month</option>
                    <option value="last_month">Last Month</option>
                    <option value="this_year">This Year</option>
                    <option value="last_year">Last Year</option>
                    <option value="all_time">All Time</option>
                    <option value="custom">Custom Date Range</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1.5">Payment Mode</label>
                  <select
                    value={paymentModeFilter}
                    onChange={(e) => setPaymentModeFilter(e.target.value as PaymentModeFilter)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    <option value="all">All Modes</option>
                    <option value="cash">Cash</option>
                    <option value="online">Online</option>
                  </select>
                </div>
                <div><label className="block text-[11px] font-bold text-slate-500 mb-1.5">Collected By</label><select className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold" value={collectorFilter} onChange={e=>setCollectorFilter(e.target.value)}><option value="all">All collectors</option><option value="owner">Owner</option><option value="legacy">Legacy / Unknown</option>{collectors.map(x=><option key={x.id} value={x.id}>{x.name}{x.active?'':' (inactive)'}</option>)}{[...new Set(ledgerPayments.map(collectorKey))].filter(x=>!['owner','legacy'].includes(x)&&!collectors.some(c=>c.id===x)).map(x=><option key={x} value={x}>Former staff ({x.slice(0,8)})</option>)}</select></div>
                {paymentDatePreset === "custom" && (
                  <>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1.5">From Date</label>
                      <input
                        type="date"
                        value={paymentCustomFrom}
                        max={paymentCustomTo || undefined}
                        onChange={(e) => setPaymentCustomFrom(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-500 mb-1.5">To Date</label>
                      <input
                        type="date"
                        value={paymentCustomTo}
                        min={paymentCustomFrom || undefined}
                        onChange={(e) => setPaymentCustomTo(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold"
                      />
                    </div>
                  </>
                )}
              </div>
              {paymentDatePreset === "custom" && paymentCustomFrom && paymentCustomTo && paymentCustomFrom > paymentCustomTo && (
                <p className="mt-2 text-xs font-semibold text-rose-600">From Date, To Date se aage nahi ho sakti.</p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-4 border-b border-slate-100">
                <div>
                  <h3 className="font-extrabold text-slate-900">All Fee Transactions</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">{visibleLedgerPayments.length} matching payment(s)</p>
                </div>
                <span className="text-[11px] font-bold text-slate-500">Newest payment first</span>
              </div>
              {loadingLedgerPayments ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  <span className="inline-block animate-spin mr-2">⏳</span> Loading payment history...
                </div>
              ) : ledgerPaymentError ? (
                <div className="p-8 text-center">
                  <p className="text-sm font-bold text-rose-700">Payment history load nahi ho payi.</p>
                  <p className="text-xs text-rose-600 mt-1 break-words">{ledgerPaymentError}</p>
                </div>
              ) : visibleLedgerPayments.length === 0 ? (
                <div className="p-10 text-center">
                  <p className="text-2xl mb-2">🧾</p>
                  <p className="text-sm font-bold text-slate-700">No payment records found</p>
                  <p className="text-xs text-slate-500 mt-1">Selected date range aur payment mode me koi transaction nahi hai.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="px-4 py-3">Payment Date</th>
                        <th className="px-4 py-3">Student Name</th>
                        <th className="px-4 py-3">Seat No.</th>
                        <th className="px-4 py-3 text-right">Amount Paid</th>
                        <th className="px-4 py-3">Payment Mode</th>
                        <th className="px-4 py-3 text-center">Months</th>
                        <th className="px-4 py-3">Paid Until</th><th className="px-4 py-3">Collected By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleLedgerPayments.map((payment) => {
                        const linkedStudent = students.find((student) => student.id === payment.student_id);
                        return (
                          <tr key={payment.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3 whitespace-nowrap font-semibold text-slate-700">{formatDate(payment.payment_date)}</td>
                            <td className="px-4 py-3 font-bold text-slate-900">{payment.student_name || linkedStudent?.name || "Unknown Student"}</td>
                            <td className="px-4 py-3 font-mono font-bold text-slate-600">{payment.seat_no || linkedStudent?.seatNo || "—"}</td>
                            <td className="px-4 py-3 text-right font-black text-slate-900">{formatINR(Number(payment.amount_paid) || 0)}</td>
                            <td className="px-4 py-3">
                              <span className={`inline-flex rounded-lg px-2 py-1 text-[10px] font-bold border ${
                                isCashPayment(payment.payment_mode)
                                  ? "bg-amber-50 border-amber-200 text-amber-800"
                                  : "bg-sky-50 border-sky-200 text-sky-800"
                              }`}>{paymentLabel(payment) || "Unknown"}</span>
                            </td>
                            <td className="px-4 py-3 text-center font-semibold text-slate-600">{payment.months_count ?? "—"}</td>
                            <td className="px-4 py-3 whitespace-nowrap text-slate-600">{formatDate(payment.paid_until_date)}</td><td className="px-4 py-3 font-semibold">{collectorName(payment)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-slate-50 border-t border-slate-200">
                      <tr>
                        <td colSpan={3} className="px-4 py-3 text-right font-bold text-slate-600">Filtered Total</td>
                        <td className="px-4 py-3 text-right font-black text-emerald-700">{formatINR(paymentCollectionTotals.total)}</td>
                        <td colSpan={4} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 2: STUDENTS VIEW */}
        {activeTab === "students" && (
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden mb-8">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  {filters.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                        filter === item.id
                          ? "bg-slate-900 text-white shadow-sm"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowCustomFilter(!showCustomFilter)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-bold transition border flex items-center gap-1.5 ${
                      showCustomFilter || customFilterShift !== "All" || customDateFrom || customDateTo
                        ? "bg-indigo-50 border-indigo-300 text-indigo-700 shadow-xs"
                        : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>⚙️ Custom Filter</span>
                    {(customFilterShift !== "All" || customDateFrom || customDateTo) && (
                      <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                    )}
                  </button>
                </div>

                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, seat, or phone..."
                  className="w-full sm:max-w-xs rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs outline-none focus:bg-white focus:ring-2 focus:ring-indigo-500/20"
                /><select aria-label="Gender filter" value={genderFilter} onChange={e=>setGenderFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs"><option value="all">All genders</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option><option value="">Not specified</option></select>
              </div>

              {showCustomFilter && (
                <div className="p-3 bg-slate-50/80 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3 animate-in fade-in">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-1">Shift:</label>
                    <select
                      value={customFilterShift}
                      onChange={(e) => setCustomFilterShift(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold"
                    >
                      <option value="All">All Shifts</option>
                      <option value="Morning">Morning</option>
                      <option value="Evening">Evening</option>
                      <option value="Full Day">Full Day</option>
                      <option value="Random">Random / Floating</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-1">Joining From:</label>
                    <input
                      type="date"
                      value={customDateFrom}
                      onChange={(e) => setCustomDateFrom(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block mb-1">Joining To:</label>
                    <input
                      type="date"
                      value={customDateTo}
                      onChange={(e) => setCustomDateTo(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
                    />
                  </div>

                  {(customFilterShift !== "All" || customDateFrom || customDateTo) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomFilterShift("All");
                        setCustomDateFrom("");
                        setCustomDateTo("");
                      }}
                      className="text-xs text-rose-600 font-bold self-end py-1 hover:underline ml-auto"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Mobile View */}
            <div className="md:hidden divide-y divide-slate-100 p-2 space-y-2.5">
              {loading && students.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">Loading data...</div>
              ) : filtered.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-xs">Koi student nahi mila.</div>
              ) : (
                visibleStudents.map((student) => {
                  const isSelected = selectedStudentIds.includes(student.id);
                  const isDue = student.status === "Due Today" || student.status === "Overdue" || (student.balanceDue || 0) > 0;
                  return (
                    <div
                      key={student.id}
                      className={`p-3.5 rounded-2xl border transition duration-150 ${
                        isSelected
                          ? "bg-indigo-50/70 border-indigo-300 ring-2 ring-indigo-500/20"
                          : isDue
                            ? "bg-white border-amber-200/90 shadow-xs"
                            : "bg-white border-slate-200/80 shadow-xs"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          {!isStaff&&(<input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectStudent(student.id)}
                            className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />)}
                          <button
                            type="button"
                            onClick={() => setViewStudent(student)}
                            className="text-left flex items-center gap-2 min-w-0"
                          >
                            <span
                              className={`inline-flex min-w-[2.75rem] items-center justify-center rounded-lg px-2 py-0.5 font-mono text-xs font-black ${
                                student.status === "Left"
                                  ? "bg-slate-200 text-slate-600"
                                  : student.shift === "Random" || student.seatNo === "FLOATING"
                                    ? "bg-rose-100 text-rose-800 border border-rose-200"
                                    : "bg-slate-900 text-white"
                              }`}
                            >
                              {student.seatNo}
                            </span>
                            {student.photoUrl ? <img loading="lazy" decoding="async" src={student.photoUrl} alt="" className="h-8 w-8 rounded-full object-cover border border-slate-200 shrink-0" /> : <span className="h-8 w-8 rounded-full bg-indigo-50 text-indigo-700 flex items-center justify-center text-xs font-bold shrink-0">{student.name.charAt(0)}</span>}
                            <span className="font-extrabold text-slate-900 text-sm truncate hover:text-indigo-600 underline-offset-2 hover:underline">
                              {student.name}
                            </span>
                          </button>
                          {isStaff&&staffPending.includes(student.id)&&<span className="block text-[10px] font-bold text-amber-800">My payment pending approval</span>}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={`tel:${student.phone}`}
                            title="Call Student"
                            className="inline-flex items-center justify-center w-7 h-7 rounded-xl bg-indigo-50 text-indigo-600 border border-indigo-200 text-xs font-bold"
                          >
                            📞
                          </a>
                        </div>
                      </div>

                      <div
                        onClick={() => setViewStudent(student)}
                        className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-xs cursor-pointer"
                      >
                        <div className="space-y-0.5">
                          <p className="font-mono text-slate-600 font-semibold text-[11px]">{student.phone}</p>
                          <span className={`inline-flex rounded-md px-2 py-0.5 text-[9px] font-bold ${shiftBadge(student.shift)}`}>
                            {student.shift}
                          </span>
                        </div>

                        <div className="text-right">
                          {(student.balanceDue || 0) > 0 ? (
                            <div>
                              <span className="font-black text-rose-700 text-xs">{formatINR(student.balanceDue!)}</span>
                              <span className="block text-[9px] text-amber-700 font-bold">Partial Balance</span>
                            </div>
                          ) : student.status === "Paid" ? (
                            <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 text-[10px]">
                              Paid (All Clear)
                            </span>
                          ) : (
                            <div>
                              <span className="font-black text-rose-700 text-xs">
                                {formatINR(student.monthlyFee * Math.max(1, student.pendingMonths))}
                              </span>
                              <span className="block text-[9px] text-rose-600 font-bold">
                                {student.status} {student.pendingMonths > 1 && `(${student.pendingMonths}M)`}
                              </span>
                            </div>
                          )}
                          <span className="text-[10px] text-slate-400 block mt-0.5">
                            Due: {student.dueDate}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5 flex-wrap">
                        {student.status !== "Left" && student.status !== "On Hold" && (
                          <>
                            {canCollect&&(<button
                              type="button"
                              onClick={() => handleOpenCollect(student)}
                              className="flex-1 bg-indigo-600 text-white font-bold py-1.5 px-2 rounded-xl text-xs shadow-xs hover:bg-indigo-700 active:scale-95 text-center min-w-[90px]"
                            >
                              Collect Fee ₹
                            </button>)}
                            {!isStaff&&(<button
                              type="button"
                              onClick={() => handleOpenExtend(student)}
                              className="bg-purple-50 text-purple-700 border border-purple-200 font-bold py-1.5 px-2 rounded-xl text-xs hover:bg-purple-100 active:scale-95"
                            >
                              ⏳ Extend
                            </button>)}
                            {!isStaff&&(<button
                              type="button"
                              onClick={() => openWhatsApp(student)}
                              className="bg-emerald-500 text-white font-bold py-1.5 px-2.5 rounded-xl text-xs shadow-xs hover:bg-emerald-600 active:scale-95"
                            >
                              💬 WA
                            </button>)}
                            {student.reminderPauseUntil && student.reminderPauseUntil >= todayStr && (
                              (!isStaff?(<button type="button" onClick={() => handleResumeStudentReminder(student)}
                                className="bg-amber-50 text-amber-800 border border-amber-200 font-bold py-1.5 px-2 rounded-xl text-[10px]">
                                ⏸ {formatDate(student.reminderPauseUntil)} · Resume
                              </button>):null)
                            )}
                          </>
                        )}
                        {!isStaff&&(<button
                          type="button"
                          onClick={() => handleOpenHistory(student)}
                          className="bg-slate-100 text-slate-700 border border-slate-200 font-bold py-1.5 px-2.5 rounded-xl text-xs hover:bg-slate-200 active:scale-95"
                        >
                          📜
                        </button>)}
                        {!isStaff&&(<button
                          type="button"
                          onClick={() => handleOpenEdit(student)}
                          className="bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold py-1.5 px-2.5 rounded-xl text-xs hover:bg-indigo-100 active:scale-95"
                        >
                          ✏️
                        </button>)}
                        {student.status === "On Hold" ? (<button className="rounded-lg border border-amber-300 px-2 py-1 text-xs font-bold" onClick={()=>router.push("/staff?tab=holds")}>Resume</button>) : student.status !== "Left" ? (
                          (!isStaff?(<button
                            type="button"
                            onClick={() => handleMarkLeft(student)}
                            className="bg-amber-50 text-amber-800 border border-amber-200 font-bold py-1.5 px-2 rounded-xl text-xs hover:bg-amber-100 active:scale-95"
                          >
                            Vacate
                          </button>):null)
                        ) : (
                          (!isStaff?(<button
                            type="button"
                            onClick={() => handleDelete(student.id, student.name)}
                            className="bg-red-50 text-red-600 border border-red-200 font-bold py-1.5 px-2 rounded-xl text-xs hover:bg-red-100"
                          >
                            ✕
                          </button>):null)
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-200/70">
                  <tr>
                    <th className="px-3 py-3.5 w-10 text-center">
                      {!isStaff&&(<input
                        type="checkbox"
                        checked={filtered.length > 0 && selectedStudentIds.length === filtered.length}
                        onChange={toggleSelectAll}
                        className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        title="Select All Students"
                      />)}
                    </th>
                    <th className="px-4 py-3.5 font-bold">Seat No</th>
                    <th className="px-5 py-3.5 font-bold">Student Name</th>
                    <th className="px-5 py-3.5 font-bold">Phone & Contact</th>
                    <th className="px-5 py-3.5 font-bold">Shift</th>
                    <th className="px-5 py-3.5 font-bold">Monthly Fee</th>
                    <th className="px-5 py-3.5 font-bold">Joining Date</th>
                    <th className="px-5 py-3.5 font-bold">Last Payment Date</th>
                    <th className="px-5 py-3.5 font-bold">Valid Until (Next Due)</th>
                    <th className="px-5 py-3.5 font-bold">Pending Dues</th>
                    <th className="px-5 py-3.5 font-bold">Status</th>
                    <th className="px-5 py-3.5 font-bold text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {loading && students.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-5 py-10 text-center text-slate-400">Loading data...</td>
                    </tr>
                  ) : filtered.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-5 py-10 text-center text-slate-500">Koi student nahi mila.</td>
                    </tr>
                  ) : (
                    visibleStudents.map((student) => {
                      const isSelected = selectedStudentIds.includes(student.id);
                      return (
                        <tr
                          key={student.id}
                          className={`hover:bg-slate-50/80 transition ${
                            isSelected ? "bg-indigo-50/40" : ""
                          }`}
                        >
                          <td className="px-3 py-3.5 text-center">
                            {!isStaff&&(<input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectStudent(student.id)}
                              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            />)}
                          </td>
                          <td className="px-4 py-3.5">
                            <button
                              type="button"
                              onClick={() => setViewStudent(student)}
                              className={`inline-flex min-w-[3.25rem] items-center justify-center rounded-lg px-2.5 py-1 font-mono font-black ${
                                student.status === "Left"
                                  ? "bg-slate-200 text-slate-600"
                                  : student.shift === "Random" || student.seatNo === "FLOATING"
                                    ? "bg-rose-100 text-rose-800 border border-rose-200"
                                    : "bg-slate-900 text-white"
                              }`}
                            >
                              {student.seatNo}
                            </button>
                          </td>
                          <td className="px-5 py-3.5 font-bold text-slate-900">
                            <button
                              type="button"
                              onClick={() => setViewStudent(student)}
                              className="hover:text-indigo-600 transition text-left"
                            >
                              {student.name}
                            </button>
                            {isStaff&&staffPending.includes(student.id)&&<span className="block text-[10px] font-bold text-amber-800">My payment pending approval</span>}
                          </td>
                          <td className="px-5 py-3.5 tabular-nums text-slate-600">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold">{student.phone}</span>
                              <a
                                href={`tel:${student.phone}`}
                                title="Call Student"
                                className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-indigo-50 text-indigo-600 hover:bg-indigo-100 border border-indigo-200 text-xs font-bold"
                              >
                                📞
                              </a>
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <span className={`inline-flex rounded-md px-2.5 py-0.5 text-[10px] font-bold ${shiftBadge(student.shift)}`}>
                              {student.shift}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 font-extrabold text-slate-900">{formatINR(student.monthlyFee)}</td>
                          <td className="px-5 py-3.5 text-slate-500">{formatDate(student.joiningDate)}</td>
                          <td className="px-5 py-3.5 text-slate-600">{student.lastPaymentDate ? formatDate(student.lastPaymentDate) : "Never / New"}</td>
                          <td className="px-5 py-3.5">
                            {student.lastPaidDate ? (
                              <div>
                                <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md inline-block">
                                  {formatDate(student.lastPaidDate)}
                                </span>
                                <span className="block text-[10px] text-slate-400 mt-0.5 font-medium">
                                  Mode: {student.lastPaymentMode || "Cash"}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 italic">Never / New</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5">
                            {student.status === "Left" ? (
                              <span className="text-slate-400">Vacated</span>
                            ) : (student.balanceDue || 0) > 0 ? (
                              <div>
                                <span className="font-black text-rose-700">
                                  {formatINR(student.balanceDue!)}
                                </span>
                                <span className="block text-[10px] text-amber-700 font-bold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 mt-0.5 w-max">
                                  Partial Balance
                                </span>
                              </div>
                            ) : student.status === "Paid" ? (
                              <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                All Clear
                              </span>
                            ) : (
                              <div>
                                <span className="font-black text-rose-700">
                                  {formatINR(student.monthlyFee * Math.max(1, student.pendingMonths))}
                                </span>
                                {student.pendingMonths > 1 && (
                                  <span className="block text-[10px] text-rose-600 font-bold">
                                    ({student.pendingMonths} Months Overdue)
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3.5">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              (student.balanceDue || 0) > 0 ? "bg-amber-100 text-amber-800 border border-amber-300 font-bold" : statusBadge(student.status)
                            }`}>
                              {student.status === "On Hold" ? "On Hold" : (student.balanceDue || 0) > 0 ? "Partial" : student.status}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              {student.status !== "Left" && student.status !== "On Hold" && (
                                <>
                                  {!isStaff&&(<button
                                    type="button"
                                    title="Send WhatsApp Reminder"
                                    onClick={() => openWhatsApp(student)}
                                    className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-600 transition shadow-xs"
                                  >
                                    💬 WA
                                  </button>)}
                                  {student.reminderPauseUntil && student.reminderPauseUntil >= todayStr && (
                                    (!isStaff?(<button type="button" title={`Auto reminders paused until ${student.reminderPauseUntil}`}
                                      onClick={() => handleResumeStudentReminder(student)}
                                      className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-800">
                                      ⏸ Resume ({formatDate(student.reminderPauseUntil)})
                                    </button>):null)
                                  )}
                                  {canCollect&&(<button
                                    type="button"
                                    onClick={() => handleOpenCollect(student)}
                                    className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700 transition shadow-xs"
                                  >
                                    Collect Fee ₹
                                  </button>)}
                                  {!isStaff&&(<button
                                    type="button"
                                    onClick={() => handleOpenExtend(student)}
                                    title="Extend Expiry Date directly"
                                    className="rounded-lg border border-purple-200 bg-purple-50 px-2 py-1 text-xs font-bold text-purple-700 hover:bg-purple-100 transition"
                                  >
                                    ⏳ Extend
                                  </button>)}
                                </>
                              )}
                              {!isStaff&&(<button
                                type="button"
                                title="View Payment History & Receipts"
                                onClick={() => handleOpenHistory(student)}
                                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                              >
                                📜 History
                              </button>)}
                              {!isStaff&&(<button
                                type="button"
                                onClick={() => handleOpenEdit(student)}
                                className="rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition"
                              >
                                Edit
                              </button>)}
                              {student.status === "On Hold" ? (<button className="rounded-lg border border-amber-300 px-2 py-1 text-xs font-bold" onClick={()=>router.push("/staff?tab=holds")}>Resume</button>) : student.status !== "Left" ? (
                                (!isStaff?(<button
                                  type="button"
                                  title="Mark Left / Vacate Seat"
                                  onClick={() => handleMarkLeft(student)}
                                  className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-bold text-amber-800 hover:bg-amber-100 transition"
                                >
                                  Vacate
                                </button>):null)
                              ) : (
                                (!isStaff?(<button
                                  type="button"
                                  title="Delete Permanently"
                                  onClick={() => handleDelete(student.id, student.name)}
                                  className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-100 transition"
                                >
                                  ✕
                                </button>):null)
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {filtered.length>studentLimit&&<div className="border-t p-3 text-center"><button type="button" onClick={()=>setStudentLimit(n=>n+40)} className="rounded-xl bg-indigo-50 px-4 py-2 text-sm font-bold text-indigo-700">Show more ({visibleStudents.length} / {filtered.length})</button></div>}
          </section>
        )}

        {/* TAB 3: INQUIRIES VIEW (With Selection & Auto API Broadcast) */}
        {activeTab === "inquiries" && canInquiry && (
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden mb-8">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row gap-3 sm:items-center justify-between bg-slate-50/70">
              <div>
                <h3 className="font-extrabold text-slate-900">New Admission Leads & Inquiries</h3>
                <p className="text-xs text-slate-500">Direct entry and follow-up · No approval required. Admission still requires approval for staff.</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingInquiryId(null);
                    setInquiryForm(emptyInquiry());setInquiryError("");
                    setShowInquiryModal(true);
                  }}
                  className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold px-3.5 py-1.5 rounded-xl shadow-xs transition"
                >
                  + Add Inquiry
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 border-b p-3"><input value={inquirySearch} onChange={e=>setInquirySearch(e.target.value)} placeholder="Search name or mobile" className="rounded-xl border px-3 py-2 text-xs flex-1 min-w-36"/><select aria-label="Inquiry status" value={inquiryFilter} onChange={e=>setInquiryFilter(e.target.value)} className="rounded-xl border px-3 py-2 text-xs">{["all","pending","interested","admitted","closed"].map(x=><option key={x} value={x}>{x==="admitted"?"Converted":x}</option>)}</select><button type="button" onClick={()=>setInquiryRefresh(n=>n+1)} className="rounded-xl border px-3 py-2 text-xs font-bold">Refresh</button></div>
            {inquiryError&&!showInquiryModal&&<p role="alert" className="p-3 text-rose-700 text-xs">{inquiryError}</p>}
            {inquiryLoading&&<p className="p-3 text-slate-500 text-xs">Loading inquiries…</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="px-3 py-3 w-10 text-center">
                      {!isStaff&&(<input
                        type="checkbox"
                        checked={inquiries.length > 0 && selectedInquiryIds.length === inquiries.length}
                        onChange={toggleSelectAllInquiries}
                        className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                        title="Select All Inquiries"
                      />)}
                    </th>
                    <th className="px-5 py-3 font-bold">Candidate Name</th>
                    <th className="px-5 py-3 font-bold">Phone & Contact</th>
                    <th className="px-5 py-3 font-bold">Interested Shift</th>
                    <th className="px-5 py-3 font-bold">Preferred Seat</th>
                    <th className="px-5 py-3 font-bold">Notes / Requirement</th>
                    <th className="px-5 py-3 font-bold">Inquiry Date</th>
                    <th className="px-5 py-3 font-bold text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {visibleInquiries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-5 py-12 text-center text-slate-400">
                        Abhi tak koi inquiry entry nahi hai. "+ Add Inquiry" se jod sakte hain.
                      </td>
                    </tr>
                  ) : (
                    visibleInquiries.map((inq) => {
                      const isSelected = selectedInquiryIds.includes(inq.id);
                      return (
                        <tr key={inq.id} className={`hover:bg-slate-50/70 transition ${isSelected ? "bg-purple-50/40" : ""}`}>
                          <td className="px-3 py-3.5 text-center">
                            {!isStaff&&(<input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectInquiry(inq.id)}
                              className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                            />)}
                          </td>
                          <td className="px-5 py-3.5 font-bold text-slate-900">{inq.name}<span className="block text-xs font-medium text-indigo-700 capitalize">{inq.status==="admitted"?"Converted":inq.status||"pending"}</span><span className="block text-[10px] text-slate-500">{inq.gender||""}</span></td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-slate-700 font-bold">{inq.phone}</span>
                              <button
                                type="button"
                                onClick={() => handleCallInquiry(inq.id, inq.phone)}
                                title="Call Candidate & Log Time"
                                className="w-6 h-6 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md flex items-center justify-center text-xs font-bold transition"
                              >
                                📞
                              </button>
                              <button type="button" onClick={()=>void handleInquiryWhatsApp(inq)} disabled={!inq.whatsapp_opt_in} title={inq.whatsapp_opt_in?"WhatsApp inquiry message":"WhatsApp consent required"} className="w-6 h-6 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md disabled:opacity-30">💬</button>
                            </div>
                            <div className="mt-1">
                              {inq.last_called_at ? (
                                <span className="text-[10px] text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded font-medium border border-indigo-100 inline-block">
                                  🕒 Called: {new Date(inq.last_called_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, {new Date(inq.last_called_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-400 italic">Not called yet</span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <span className={`inline-flex rounded-md px-2.5 py-0.5 text-[10px] font-bold ${shiftBadge(inq.interested_shift)}`}>
                              {inq.interested_shift}
                            </span>
                          </td>
                          <td className="px-5 py-3.5">
                            {inq.interested_seat ? (
                              <span className="inline-block bg-indigo-100 border border-indigo-300 text-indigo-900 font-mono font-black text-xs px-2.5 py-0.5 rounded-lg">
                                #{inq.interested_seat}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">Not selected</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-slate-600">{inq.notes || "General Inquiry"}{inq.follow_up_date&&<span className="block text-indigo-700 text-xs">Follow-up: {formatDate(inq.follow_up_date)}</span>}{inq.expected_joining_date&&<span className="block text-xs">Expected: {formatDate(inq.expected_joining_date)}</span>}</td>
                          <td className="px-5 py-3.5 text-slate-500">{formatDate(inq.created_at)}</td>
                          <td className="px-5 py-3.5 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleConvertInquiryToStudent(inq)} disabled={!canAdmit||inq.status==="closed"||inq.status==="admitted"}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-2.5 py-1 rounded-md shadow-xs transition"
                              >
                                Enroll 🎓
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditInquiry(inq)}
                                title="Edit Lead"
                                className="rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition"
                              >
                                ✏️
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteInquiry(inq.id)} disabled={!canDeleteInquiry||inquiryBusy}
                                className="text-red-500 hover:text-red-700 font-bold px-2 py-1"
                                title="Delete Lead"
                              >
                                ✕
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 4: FEEDBACKS VIEW */}
        {activeTab === "feedbacks" && (
          <section className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden mb-8">
            <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row gap-3 sm:items-center justify-between bg-slate-50/70">
              <div>
                <h3 className="font-extrabold text-slate-900">Student Feedbacks & Grievances</h3>
                <p className="text-xs text-slate-500">Desk QR se students ke dwara bheje gaye sujhav aur complaints.</p>
              </div>
              <a
                href={`https://quickchart.io/qr?text=${encodeURIComponent(
                  `${typeof window !== "undefined" ? window.location.origin : ""}/feedback?lib_id=${currentLib?.id}`
                )}&size=300`}
                target="_blank"
                rel="noreferrer"
                className="bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-bold px-3 py-1.5 rounded-xl shadow-xs hover:bg-indigo-100 transition self-start sm:self-auto"
              >
                🖨️ Feedback QR Nikalein
              </a>
            </div>

            <div className="divide-y divide-slate-100 p-3 space-y-2">
              {feedbacks.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">Abhi tak koi feedback prapt nahi hua hai.</div>
              ) : (
                feedbacks.map((fb) => (
                  <div key={fb.id} className="p-3.5 rounded-2xl bg-white border border-slate-100 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-slate-900 text-sm">{fb.student_name}</span>
                        {fb.seat_no && (
                          <span className="font-mono text-xs font-bold bg-slate-100 px-2 py-0.5 rounded text-slate-700">
                            Seat: #{fb.seat_no}
                          </span>
                        )}
                        <span className="text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                          {fb.category}
                        </span>
                        <span className="text-xs">{"⭐".repeat(fb.rating || 5)}</span>
                      </div>
                      <p className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-200/60 font-medium">
                        "{fb.message}"
                      </p>
                      <span className="text-[10px] text-slate-400 block">
                        Phone: {fb.phone} · Date: {formatDate(fb.created_at)}
                      </span>
                    </div>

                    <a
                      href={`https://wa.me/91${fb.phone}?text=${encodeURIComponent(
                        `Namaste ${fb.student_name}, aapka feedback ("${fb.category}") hume prapt hua hai. Hum is par turant dhyan de rahe hain.`
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                      className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold px-3 py-2 rounded-xl transition shrink-0"
                    >
                      💬 WhatsApp Reply
                    </a>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </main>

      {/* FLOATING BULK TOOLBAR: STUDENTS */}
      {!isStaff&&selectedStudentIds.length > 0 && (
        <aside aria-label="Bulk actions toolbar" className="fixed bottom-16 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl flex flex-wrap items-center gap-2.5 border border-slate-700 backdrop-blur-md animate-in fade-in slide-in-from-bottom-3 max-w-[95vw]">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-black">
              {selectedStudentIds.length}
            </span>
            <span className="text-xs font-bold text-slate-300">Selected</span>
          </div>

          <div className="h-4 w-px bg-slate-700 hidden sm:block" />

          <button
            type="button"
            disabled={bulkProcessing}
            onClick={handleBulkMarkPaid}
            className="bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-bold px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-sm disabled:opacity-50"
          >
            <span>{bulkProcessing ? "..." : "⚡ Mark Paid & Send Slips"}</span>
          </button>

          <button
            type="button"
            onClick={handleBulkWhatsAppReminders}
            className="bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white text-xs font-bold px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-sm"
          >
            <span>💬 Reminders</span>
          </button>

          {/* CUSTOM BROADCAST VIA AUTO API */}
          <button
            type="button"
            onClick={() => {
              setStudentBroadcastMsg(
                `Namaste! Library ki taraf se zaroori soochana:\n\n[Apna message yahan likhein]\n\nSampark: +91 ${currentLib?.phone || "9301530783"}`
              );
              setShowStudentBroadcastModal(true);
            }}
            className="bg-purple-600 hover:bg-purple-500 active:scale-95 text-white text-xs font-bold px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-sm"
          >
            <span>📢 Auto API Broadcast</span>
          </button>

          {selectedStudentIds.length === 2 && (
            <button
              type="button"
              disabled={bulkProcessing}
              onClick={handleSwapSeats}
              className="bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white text-xs font-bold px-3 py-1.5 rounded-xl transition flex items-center gap-1 shadow-sm disabled:opacity-50"
            >
              <span>⇄ Swap Seats</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSelectedStudentIds([])}
            className="text-xs text-slate-400 hover:text-white font-semibold transition ml-auto"
          >
            Clear
          </button>
        </aside>
      )}

      {/* FLOATING BULK TOOLBAR: INQUIRIES LEADS */}
      {selectedInquiryIds.length > 0 && (
        <aside aria-label="Bulk inquiry actions" className="fixed bottom-16 md:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-purple-950 text-white px-5 py-3 rounded-2xl shadow-2xl flex flex-wrap items-center gap-3 border border-purple-800 backdrop-blur-md animate-in fade-in slide-in-from-bottom-3 max-w-[95vw]">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-purple-600 text-[11px] font-black">
              {selectedInquiryIds.length}
            </span>
            <span className="text-xs font-bold text-purple-200">Leads Selected</span>
          </div>

          <div className="h-4 w-px bg-purple-800 hidden sm:block" />

          <button
            type="button"
            onClick={() => setShowInquiryBroadcastModal(true)}
            className="bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white text-xs font-bold px-3.5 py-1.5 rounded-xl transition flex items-center gap-1.5 shadow-sm"
          >
            <span>📢 Broadcast to Selected (Auto API)</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedInquiryIds([])}
            className="text-xs text-purple-300 hover:text-white font-semibold transition ml-auto"
          >
            Clear
          </button>
        </aside>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-lg border-t border-slate-200 px-2 py-2 flex items-center justify-around shadow-lg">
        <button
          type="button"
          onClick={() => setActiveTab("students")}
          className={`flex-1 flex flex-col items-center py-1 rounded-xl transition ${
            activeTab === "students" ? "text-indigo-600 bg-indigo-50/60 font-bold" : "text-slate-500"
          }`}
        >
          <span className="text-lg leading-none">🎓</span>
          <span className="text-[10px] mt-1">Students</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("seats")}
          className={`flex-1 flex flex-col items-center py-1 rounded-xl transition ${
            activeTab === "seats" ? "text-indigo-600 bg-indigo-50/60 font-bold" : "text-slate-500"
          }`}
        >
          <span className="text-lg leading-none">🪑</span>
          <span className="text-[10px] mt-1">Seats</span>
        </button>

        {canInquiry&&(<button
          type="button"
          onClick={() => setActiveTab("inquiries")}
          className={`flex-1 flex flex-col items-center py-1 rounded-xl transition ${
            activeTab === "inquiries" ? "text-purple-600 bg-purple-50/60 font-bold" : "text-slate-500"
          }`}
        >
          <span className="text-lg leading-none">📋</span>
          <span className="text-[10px] mt-1">Inquiry</span>
        </button>)}

        <button
          type="button"
          onClick={() => isStaff?router.push("/staff"):setActiveTab("payments")}
          className={`flex-1 flex flex-col items-center py-1 rounded-xl transition ${
            activeTab === "payments" ? "text-emerald-600 bg-emerald-50/60 font-bold" : "text-slate-500"
          }`}
        >
          <span className="text-lg leading-none">💳</span>
          <span className="text-[10px] mt-1">Payments</span>
        </button>

        {!isStaff&&(<button
          type="button"
          onClick={() => setActiveTab("feedbacks")}
          className={`flex-1 flex flex-col items-center py-1 rounded-xl transition ${
            activeTab === "feedbacks" ? "text-amber-600 bg-amber-50/60 font-bold" : "text-slate-500"
          }`}
        >
          <span className="text-lg leading-none">💬</span>
          <span className="text-[10px] mt-1">Feedbacks</span>
        </button>)}
      </nav>

      {/* Modal: Student Auto API Broadcast */}
      {showStudentBroadcastModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Broadcast to Selected Students</h3>
                <p className="text-xs text-slate-500">
                  Kul <strong>{selectedStudentIds.length} students</strong> ko background me auto API se personal message jayega.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStudentBroadcastModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold text-xs"
              >
                ✕
              </button>
            </div>

            {/* Quick Template Chips */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setStudentBroadcastMsg(
                    `Namaste! Library ki taraf se zaroori soochana:\n\nKal library ka samay subah 8:00 AM se shaam 8:00 PM tak rahega.\n\nSampark: +91 ${currentLib?.phone || "9301530783"}`
                  )
                }
                className="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-1 rounded-lg font-bold"
              >
                📢 Timing Notice
              </button>
              <button
                type="button"
                onClick={() =>
                  setStudentBroadcastMsg(
                    `Namaste! Apex Study Library ke sabhi boys students zaroori updates ke liye official WhatsApp group join karein:\n\n🔗 Group Link: https://chat.whatsapp.com/BOYS_GROUP_LINK\n\nSampark: +91 ${currentLib?.phone || "9301530783"}`
                  )
                }
                className="text-[11px] bg-blue-50 hover:bg-blue-100 text-blue-700 px-2.5 py-1 rounded-lg font-bold border border-blue-200"
              >
                👦 Boys Group Link
              </button>
              <button
                type="button"
                onClick={() =>
                  setStudentBroadcastMsg(
                    `Namaste! Apex Study Library ki sabhi girls students zaroori updates ke liye official WhatsApp group join karein:\n\n🔗 Group Link: https://chat.whatsapp.com/GIRLS_GROUP_LINK\n\nSampark: +91 ${currentLib?.phone || "9301530783"}`
                  )
                }
                className="text-[11px] bg-rose-50 hover:bg-rose-100 text-rose-700 px-2.5 py-1 rounded-lg font-bold border border-rose-200"
              >
                👧 Girls Group Link
              </button>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 mb-1 block">Message Content:</label>
              <textarea
                rows={5}
                value={studentBroadcastMsg}
                onChange={(e) => setStudentBroadcastMsg(e.target.value)}
                placeholder="Yahan apna message ya group link likhein..."
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-medium outline-none focus:ring-2 focus:ring-purple-500/20"
              />
            </div>

            {broadcastingStudents && (
              <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 text-xs text-purple-900 font-bold flex items-center justify-between animate-pulse">
                <span>Sending Broadcast Messages...</span>
                <span>{broadcastStudentProgress.current} / {broadcastStudentProgress.total} Delivered</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowStudentBroadcastModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={broadcastingStudents}
                onClick={handleSendStudentBroadcast}
                className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 transition disabled:opacity-50"
              >
                <span>{broadcastingStudents ? "Sending..." : "🚀 Auto API Send"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Individual Custom WhatsApp Message + Reminder Pause */}
      {whatsAppStudent && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">WhatsApp Message</h3>
                <p className="text-xs text-slate-500">{whatsAppStudent.name} · {whatsAppStudent.phone} · Seat {whatsAppStudent.seatNo}</p>
              </div>
              <button type="button" onClick={() => setWhatsAppStudent(null)} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700">Message (aap edit kar sakte hain)</label>
                <button type="button" onClick={() => {setWhatsAppMessage(reminderText(whatsAppStudent));setWhatsappPurpose("manualReminder");}}
                  className="text-[11px] rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-200">
                  Default Fee Reminder
                </button>
              </div>
              <select aria-label="WhatsApp message type" className="mb-2 w-full rounded-xl border p-2 text-xs" value={whatsappPurpose} onChange={e=>setWhatsappPurpose(e.target.value as "manualReminder"|"custom")}><option value="manualReminder">Manual fee reminder</option><option value="custom">Custom message</option></select><textarea rows={7} value={whatsAppMessage} onChange={(e) => setWhatsAppMessage(e.target.value)}
                placeholder="Yahan apna custom WhatsApp message likhein..."
                className="w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:ring-2 focus:ring-emerald-500/20" />
              <button type="button" disabled={sendingWhatsAppMessage || !whatsAppMessage.trim()} onClick={handleSendIndividualWhatsApp}
                className="mt-2 w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50">
                {sendingWhatsAppMessage ? "Sending..." : "💬 Send WhatsApp Message"}
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2.5">
              <div>
                <h4 className="text-sm font-extrabold text-amber-900">⏸ Auto Reminder Pause</h4>
                <p className="mt-0.5 text-[11px] text-amber-800">Student ne fees baad me dene ko kaha hai? Is date tak automatic fee reminders rok dein.</p>
              </div>
              <label className="block text-xs font-bold text-slate-700">Reminder dobara kab shuru ho?</label>
              <input type="date" min={getLocalDateString()} value={reminderPauseDate} onChange={(e) => setReminderPauseDate(e.target.value)}
                className="w-full rounded-lg border border-amber-200 bg-white p-2.5 text-sm font-semibold text-slate-800" />
              {whatsAppStudent.reminderPauseUntil && (
                <p className="text-[11px] font-semibold text-amber-900">Abhi pause: {formatDate(whatsAppStudent.reminderPauseUntil)} tak</p>
              )}
              <div className="flex flex-wrap gap-2">
                {[2, 3, 5, 7].map((days) => {
                  const d = new Date(); d.setDate(d.getDate() + days);
                  const date = getLocalDateString(d);
                  return <button key={days} type="button" onClick={() => setReminderPauseDate(date)}
                    className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold ${reminderPauseDate === date ? "border-amber-500 bg-amber-200 text-amber-950" : "border-amber-200 bg-white text-amber-800"}`}>
                    {days} din
                  </button>;
                })}
              </div>
              <button type="button" disabled={savingReminderPause || !reminderPauseDate} onClick={handleSaveReminderPause}
                className="w-full rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-extrabold text-white hover:bg-amber-700 disabled:opacity-50">
                {savingReminderPause ? "Saving..." : "⏸ Save & Pause Auto Reminder"}
              </button>
              {whatsAppStudent.reminderPauseUntil && (
                (!isStaff?(<button type="button" onClick={() => handleResumeStudentReminder(whatsAppStudent)}
                  className="w-full rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100">
                  ▶ Resume Reminder Now
                </button>):null)
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Leads / Inquiries Auto API Broadcast */}
      {showInquiryBroadcastModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Broadcast to Selected Inquiries</h3>
                <p className="text-xs text-slate-500">
                  Kul <strong>{selectedInquiryIds.length} candidate leads</strong> ko background me auto API se personal WhatsApp message deliver hoga.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInquiryBroadcastModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600 mb-1 block">Inquiry Offer / Message:</label>
              <textarea
                rows={5}
                value={inquiryBroadcastMsg}
                onChange={(e) => setInquiryBroadcastMsg(e.target.value)}
                placeholder="Message for admission leads..."
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-medium outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            {broadcastingInquiries && (
              <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs text-emerald-900 font-bold flex items-center justify-between animate-pulse">
                <span>Sending Leads Messages...</span>
                <span>{broadcastInquiryProgress.current} / {broadcastInquiryProgress.total} Delivered</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowInquiryBroadcastModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={broadcastingInquiries}
                onClick={handleSendInquiriesBroadcast}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 transition disabled:opacity-50"
              >
                <span>{broadcastingInquiries ? "Sending..." : "🚀 Auto API Send"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Full Expenses Manager (Opened via ⋮ menu) */}
      {showExpenseListModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-3xl bg-white p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900">Monthly Expenses & Bills</h3>
                <p className="text-xs text-slate-500">
                  Total Monthly Kharcha: <strong className="text-rose-600">{formatINR(totalExpensesAmount)}</strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExpenseModal(true)}
                  className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-3 py-1.5 rounded-xl shadow-xs transition"
                >
                  + Add Kharcha
                </button>
                <button
                  type="button"
                  onClick={() => setShowExpenseListModal(false)}
                  className="text-slate-400 hover:text-slate-600 font-bold text-sm"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1">
              {expenses.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-10">Koi kharcha add nahi hua hai.</p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {expenses.map((exp) => (
                    <div key={exp.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-bold text-slate-900">{exp.title}</p>
                        <p className="text-[11px] text-slate-500">
                          {exp.category} · {formatDate(exp.expense_date)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-black text-rose-600 text-sm">{formatINR(exp.amount)}</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteExpense(exp.id)}
                          className="text-slate-400 hover:text-rose-600 font-bold"
                          title="Delete expense"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowExpenseListModal(false)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: QR */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl text-center space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <h3 className="text-sm font-extrabold text-slate-900">Student Self-Inquiry QR</h3>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Is QR ko student scan karke apni self-inquiry bharenge aur vacant seats check karenge.
            </p>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-center">
              <img
                src={`https://quickchart.io/qr?text=${encodeURIComponent(
                  `${typeof window !== "undefined" ? window.location.origin : ""}/inquiry?lib_id=${currentLib?.id}`
                )}&size=240&margin=2`}
                alt="Inquiry QR Code"
                className="w-48 h-48 rounded-xl shadow-xs"
              />
            </div>

            <p className="text-[11px] font-mono font-bold text-slate-600 bg-slate-100 py-1.5 px-3 rounded-lg truncate">
              {typeof window !== "undefined" ? window.location.origin : ""}/inquiry?lib_id={currentLib?.id}
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2 rounded-xl text-xs transition"
              >
                🖨️ Print QR Poster
              </button>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-4 py-2 rounded-xl text-xs transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Student Detail */}
      {viewStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl space-y-4 animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-black uppercase text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
                  Student Profile
                </span>
                <div className="flex items-center gap-3 mt-2">
                  {viewStudent.photoUrl ? <img src={viewStudent.photoUrl} alt="Student" className="h-14 w-14 rounded-2xl object-cover border border-slate-200" /> : <div className="h-14 w-14 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-black text-xl">{viewStudent.name.charAt(0)}</div>}
                  <h3 className="text-lg font-black text-slate-950">{viewStudent.name}</h3><span className="text-xs capitalize">{viewStudent.gender||"Gender not specified"}</span>
                </div>
                <p className="text-xs text-slate-500 font-mono">Phone: {viewStudent.phone}</p>
              </div>
              <button
                type="button"
                onClick={() => setViewStudent(null)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 flex items-center justify-center font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200/70">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 block">Seat Assigned</span>
                  <span className="text-sm font-black text-slate-900">
                    {viewStudent.seatNo === "FLOATING" ? "Floating" : `#${viewStudent.seatNo}`}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 block">Shift</span>
                  <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold mt-0.5 ${shiftBadge(viewStudent.shift)}`}>
                    {viewStudent.shift}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl border border-slate-100 bg-white shadow-2xs">
                  <span className="text-[10px] font-bold text-slate-400 block">Monthly Fee</span>
                  <span className="text-xs font-black text-slate-900">{formatINR(viewStudent.monthlyFee)}</span>
                </div>
                <div className="p-2.5 rounded-xl border border-slate-100 bg-white shadow-2xs">
                  <span className="text-[10px] font-bold text-slate-400 block">Current Status</span>
                  <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold mt-0.5 ${statusBadge(viewStudent.status)}`}>
                    {viewStudent.status === "On Hold" ? "On Hold" : (viewStudent.balanceDue || 0) > 0 ? "Partial Due" : viewStudent.status}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-indigo-50/50 border border-indigo-100 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Admission / Joining:</span>
                  <span className="font-bold text-slate-900">{formatDate(viewStudent.joiningDate)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Last Payment Received:</span>
                  <span className="font-bold text-slate-900">
                    {viewStudent.lastPaymentDate ? formatDate(viewStudent.lastPaymentDate) : "Never (New)"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Paid Validity Until:</span>
                  <span className="font-bold text-emerald-800">{viewStudent.lastPaidDate ? formatDate(viewStudent.lastPaidDate) : "-"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Next Due Date:</span>
                  <span className="font-bold text-emerald-800">{viewStudent.dueDate}</span>
                </div>
                <div className="flex justify-between border-t border-indigo-100 pt-1.5">
                  <span className="text-slate-700 font-bold">Total Pending Amount:</span>
                  <span className="font-black text-rose-700 text-sm">
                    {(viewStudent.balanceDue || 0) > 0
                      ? formatINR(viewStudent.balanceDue!)
                      : viewStudent.status === "Paid"
                        ? "₹0 (Clear)"
                        : formatINR(viewStudent.monthlyFee * Math.max(1, viewStudent.pendingMonths))}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {canCollect&&(<button
                type="button"
                onClick={() => {
                  const s = viewStudent;
                  setViewStudent(null);
                  handleOpenCollect(s);
                }}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 px-3 rounded-xl text-xs shadow-sm transition active:scale-95"
              >
                Collect Fee ₹
              </button>)}
              {!isStaff&&(<button
                type="button"
                onClick={() => {
                  const s = viewStudent;
                  setViewStudent(null);
                  handleOpenHistory(s);
                }}
                className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-2.5 px-3 rounded-xl text-xs transition active:scale-95"
              >
                📜 Full History
              </button>)}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Expense */}
      {showExpenseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleAddExpense} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-bold text-slate-900">Add Library Expense / Kharcha</h3>
              <button
                type="button"
                onClick={() => setShowExpenseModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Expense Name / Title:</label>
              <input
                required
                placeholder="e.g. Electricity Bill, Room Rent, Wi-Fi"
                value={expenseForm.title}
                onChange={(e) => setExpenseForm({ ...expenseForm, title: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Category:</label>
              <select
                value={expenseForm.category}
                onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
              >
                <option value="Rent">Rent</option>
                <option value="Electricity">Electricity / Bijli</option>
                <option value="Internet">Internet / Wi-Fi</option>
                <option value="Water">Water Bottles</option>
                <option value="Maintenance">Maintenance & Repairs</option>
                <option value="Other">Other Expenses</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-500 mb-1 block">Amount (₹):</label>
                <input
                  required
                  type="number"
                  placeholder="Amount"
                  value={expenseForm.amount}
                  onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-500 mb-1 block">Date:</label>
                <input
                  required
                  type="date"
                  value={expenseForm.expense_date}
                  onChange={(e) => setExpenseForm({ ...expenseForm, expense_date: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowExpenseModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-4 py-2 rounded-xl"
              >
                Save Expense
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Inquiry */}
      {showInquiryModal && canInquiry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleAddInquiry} className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-bold text-slate-900">
                {editingInquiryId ? "Edit Admission Lead" : "Add New Admission Lead"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowInquiryModal(false);
                  setEditingInquiryId(null);
                }}
                className="text-slate-400 hover:text-slate-600 font-bold text-xs"
              >
                ✕
              </button>
            </div>

            <input
              required
              placeholder="Candidate Name"
              value={inquiryForm.name}
              onChange={(e) => setInquiryForm({ ...inquiryForm, name: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <input
              required
              placeholder="Phone (10 digits)"
              value={inquiryForm.phone}
              onChange={(e) => setInquiryForm({ ...inquiryForm, phone: e.target.value, whatsapp:false })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <div>
              <label className="text-xs font-semibold text-slate-500 mb-1 block">Interested Shift:</label>
              <select
                value={inquiryForm.shift}
                onChange={(e) => setInquiryForm({ ...inquiryForm, shift: e.target.value as Shift })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
              >
                <option value="Morning">Morning</option>
                <option value="Evening">Evening</option>
                <option value="Full Day">Full Day</option>
                <option value="Random">Random / Flexible</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2"><label className="text-xs font-bold">Preferred seat<input value={inquiryForm.seat} onChange={e=>setInquiryForm({...inquiryForm,seat:e.target.value})} maxLength={80} className="w-full rounded-xl border p-2"/></label><label className="text-xs font-bold">Gender<select value={inquiryForm.gender} onChange={e=>setInquiryForm({...inquiryForm,gender:e.target.value})} className="w-full rounded-xl border p-2"><option value="">Not specified</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></label></div>
            <div className="grid grid-cols-2 gap-2"><label className="text-xs font-bold">Expected joining<input type="date" value={inquiryForm.expected} onChange={e=>setInquiryForm({...inquiryForm,expected:e.target.value})} className="w-full rounded-xl border p-2"/></label><label className="text-xs font-bold">Follow-up date<input type="date" value={inquiryForm.followUp} onChange={e=>setInquiryForm({...inquiryForm,followUp:e.target.value})} className="w-full rounded-xl border p-2"/></label></div>
            <label className="block text-xs font-bold">Inquiry status<select disabled={inquiryForm.status==="admitted"} value={inquiryForm.status} onChange={e=>setInquiryForm({...inquiryForm,status:e.target.value as Inquiry["status"]})} className="w-full rounded-xl border p-2"><option value="pending">Pending</option><option value="interested">Interested</option><option value="closed">Closed</option>{inquiryForm.status==="admitted"&&<option value="admitted">Converted</option>}</select></label>
            <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={inquiryForm.whatsapp} onChange={e=>setInquiryForm({...inquiryForm,whatsapp:e.target.checked})}/> Candidate agrees to receive inquiry follow-up via WhatsApp.</label>
            {inquiryError&&<p role="alert" className="text-rose-700 text-xs">{inquiryError}</p>}
            <textarea
              placeholder="Notes (e.g. Demanded Seat 12, Looking for demo slot)"
              value={inquiryForm.notes}
              onChange={(e) => setInquiryForm({ ...inquiryForm, notes: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs h-20"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowInquiryModal(false);
                  setEditingInquiryId(null);
                }}
                className="px-4 py-2 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit" disabled={inquiryBusy}
                className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold px-4 py-2 rounded-xl disabled:opacity-50"
              >
                {editingInquiryId ? "Update Lead" : "Save Inquiry"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add/Edit Student */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 sm:items-center backdrop-blur-xs">
          <form onSubmit={handleSaveStudent} className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-3">
            <div className="flex justify-between items-center">
              <h2 className="text-base font-bold text-slate-900">
                {editingId ? "Edit Student Details" : rejoiningStudent ? "Re-Admit Old Student 🔄" : "Add New Student"}
              </h2>
              <button 
                type="button" 
                onClick={() => setShowModal(false)} 
                className="text-slate-400 hover:text-slate-600 text-xs font-bold"
              >
                ✕
              </button>
            </div>

            {rejoiningStudent && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] p-2.5 rounded-xl flex items-center justify-between font-medium">
                <span>✨ <strong>Old Student Recognized:</strong> {rejoiningStudent.name} (Purani payment history linked rahegi)</span>
                <button 
                  type="button" 
                  onClick={() => setRejoiningStudent(null)} 
                  className="text-emerald-950 font-bold ml-2 text-xs"
                >
                  ✕
                </button>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
              <label className="text-xs font-bold text-slate-700 block mb-2">{isStaff&&!staffPermissions.photo?"Student photo: permission required":"Student Photo (Optional, auto-compress to WebP 800px; original max 20 MB)"}</label>
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={isStaff&&!staffPermissions.photo} onChange={(e) => { setStudentPhotoFile(e.target.files?.[0] || null); setRemoveStudentPhoto(false); }} className="block w-full text-xs" />
              {(editingId || rejoiningStudent) && <label className="flex gap-2 items-center mt-2 text-xs text-slate-600"><input type="checkbox" checked={removeStudentPhoto} onChange={(e) => { setRemoveStudentPhoto(e.target.checked); if(e.target.checked) setStudentPhotoFile(null); }} /> Remove existing photo</label>}
            </div>
            {formError && <div className="text-xs text-red-600 font-bold bg-red-50 p-2 rounded-lg border border-red-200">⚠️ {formError}</div>}
            
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 mb-1 block">Shift:</label>
                  <select
                    value={form.shift}
                    onChange={(e) => setForm({ ...form, shift: e.target.value as Shift })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold bg-white"
                  >
                    <option value="Morning">Morning</option>
                    <option value="Evening">Evening</option>
                    <option value="Full Day">Full Day</option>
                    <option value="Random">Random</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 mb-1 block">
                    Seat No: <span className="text-slate-400 font-normal">(Optional for Advance)</span>
                  </label>
                  <input
                    placeholder="e.g. A01 ya WAITING / HOLD"
                    value={form.seatNo}
                    onChange={(e) => setForm({ ...form, seatNo: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold outline-none bg-white font-mono"
                  />
                </div>
              </div>

              {form.shift === "Random" && (
                <p className="text-[11px] text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-200">
                  ℹ <strong>Random Shift:</strong> Seat number khali chhodne par ise automatically floating seat allot ho jayegi.
                </p>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-500 mb-1 block">Student Full Name:</label>
                <input
                  required
                  placeholder="Student Name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none bg-white font-medium"
                />
              </div>

              <div><label className="text-xs font-semibold text-slate-500 mb-1 block">Gender</label><select value={form.gender} onChange={e=>{setWelcomeOptIn(false);setForm({...form,gender:e.target.value});}} className="w-full rounded-xl border border-slate-200 p-2 text-xs"><option value="">Not specified</option><option value="male">Male</option><option value="female">Female</option><option value="other">Other</option></select></div>
              <div>
                <label className="text-xs font-semibold text-slate-500 mb-1 block">Phone / WhatsApp Number:</label>
                <input
                  required
                  placeholder="10 Digits Mobile Number"
                  value={form.phone}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none bg-white font-mono font-medium"
                />
              </div>

              {!editingId&&!rejoiningStudent&&["male","female"].includes(form.gender)&&<label className="flex items-start gap-2 rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-xs text-slate-800"><input type="checkbox" checked={welcomeOptIn} onChange={e=>setWelcomeOptIn(e.target.checked)} className="mt-0.5"/><span><strong>Send WhatsApp welcome + group invitation</strong><span className="block mt-1">Tick only with the student’s consent. Joining a WhatsApp group may reveal their number to other members. Sent after successful admission{isStaff?" and owner approval":""}, if enabled by the owner.</span></span></label>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-500 mb-1 block">Monthly Fee (₹):</label>
                  <input
                    required
                    type="number"
                    placeholder="Monthly Fee (₹)"
                    value={form.monthlyFee}
                    onChange={(e) => setForm({ ...form, monthlyFee: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-500 mb-1 block">Joining Date:</label>
                  <input
                    required
                    type="date"
                    value={form.joiningDate}
                    onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white font-bold"
                  />
                </div>
              </div>
            </div>

            {isStaff&&!editingId&&!rejoiningStudent&&<section className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-2">
              <h3 className="text-sm font-bold text-indigo-900">Admission + first month fee</h3>
              <p className="text-xs text-slate-600">One approval for admission, photo and initial payment. Leave both amounts at zero for unpaid admission.</p>
              {canCollect&&<div className="grid grid-cols-2 gap-2"><label className="text-xs font-semibold">Cash (₹)<input type="number" min="0" step="0.01" className="w-full rounded-lg border bg-white p-2" value={admissionCash} onChange={e=>setAdmissionCash(e.target.value)}/></label><label className="text-xs font-semibold">Online (₹)<input type="number" min="0" step="0.01" className="w-full rounded-lg border bg-white p-2" value={admissionOnline} onChange={e=>setAdmissionOnline(e.target.value)}/></label></div>}
              {!canCollect&&<p className="text-xs">Fee collection permission is disabled. Unpaid admission only.</p>}
              {staffPermissions.discount&&<><label className="block text-xs font-semibold">One-time discount (₹)<input type="number" min="0" step="0.01" className="w-full rounded-lg border bg-white p-2" value={admissionDiscount} onChange={e=>setAdmissionDiscount(e.target.value)}/></label>{Number(admissionDiscount)>0&&<input className="w-full rounded-lg border bg-white p-2 text-xs" required maxLength={300} placeholder="Discount reason" value={admissionDiscountReason} onChange={e=>setAdmissionDiscountReason(e.target.value)}/>}</>}
              <div className="text-xs space-y-1 border-t pt-2"><div>Payable after discount: <strong>{formatINR(Math.max(0,Number(form.monthlyFee||0)-Number(admissionDiscount||0)))}</strong></div><div>Received: <strong>{formatINR(Number(admissionCash||0)+Number(admissionOnline||0))}</strong></div><div>Remaining due: <strong>{formatINR(Math.max(0,Number(form.monthlyFee||0)-Number(admissionDiscount||0)-Number(admissionCash||0)-Number(admissionOnline||0)))}</strong></div></div>
            </section>}

            <div className="mt-4 flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-xl px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStudent}
                className={`rounded-xl px-4 py-2 text-xs font-bold text-white shadow-sm transition ${
                  savingStudent
                    ? "bg-slate-400 cursor-not-allowed"
                    : "bg-indigo-600 hover:bg-indigo-700 active:scale-95"
                }`}
              >
                {savingStudent ? "Saving Student..." : isStaff ? "Submit Admission + Payment for Approval" : rejoiningStudent ? "Re-Admit Student 🔄" : "Save Student"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Collect Fee (With Custom Days Subscription) */}
      {collectStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={submitCollectFee} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">Collect Student Fee</h3>
            <p className="text-xs text-slate-500 mt-1">
              Student: <strong className="text-slate-800">{collectStudent.name}</strong> ({collectStudent.shift === "Random" || collectStudent.seatNo === "FLOATING" ? "Floating Slot" : `Seat ${collectStudent.seatNo}`})
            </p>

            <div className="mt-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-slate-700">Payment Date Received:</label>
                  <span className="text-[10px] text-indigo-600 font-semibold">
                    {!collectStudent.lastPaidDate ? "(Auto Joining Date)" : "(Auto Today)"}
                  </span>
                </div>
                <input
                  type="date"
                  value={collectCustomDate}
                  disabled={isStaff} onChange={(e) => setCollectCustomDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 p-2 text-xs font-bold bg-slate-50 text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              {/* Plan Mode Selector: Months vs Custom Days */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Subscription Plan Type:</label>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDurationMode("months");
                      const def = (collectStudent.balanceDue || 0) > 0 ? collectStudent.balanceDue! : collectStudent.monthlyFee * collectMonths;
                      setCustomAmount(String(def));
                    }}
                    className={`py-1.5 text-xs font-bold rounded-xl border transition ${
                      durationMode === "months"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-50 text-slate-600 border-slate-200"
                    }`}
                  >
                    📅 Standard (Months)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDurationMode("days");
                      const perDay = collectStudent.monthlyFee / 30;
                      const def = Math.round(perDay * customDaysCount);
                      setCustomAmount(String(def));
                    }}
                    className={`py-1.5 text-xs font-bold rounded-xl border transition ${
                      durationMode === "days"
                        ? "bg-purple-600 text-white border-purple-600"
                        : "bg-slate-50 text-slate-600 border-slate-200"
                    }`}
                  >
                    ⚡ Custom Days
                  </button>
                </div>

                {durationMode === "months" ? (
                  <select
                    value={collectMonths}
                    onChange={(e) => {
                      const m = Number(e.target.value);
                      setCollectMonths(m);
                      const def = (collectStudent.balanceDue || 0) > 0 ? collectStudent.balanceDue! : collectStudent.monthlyFee * m;
                      setCustomAmount(String(def));
                    }}
                    className="w-full rounded-xl border border-slate-200 p-2 text-xs font-bold bg-slate-50 text-slate-900"
                  >
                    <option value={1}>1 Month (Current Cycle)</option>
                    <option value={2}>2 Months (+2 Cycles)</option>
                    <option value={3}>3 Months (+3 Cycles)</option>
                    <option value={4}>4 Months (+4 Cycles)</option>
                    <option value={6}>6 Months (Half Year)</option>
                    <option value={12}>12 Months (Full Year)</option>
                  </select>
                ) : (
                  <div>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      placeholder="e.g. 10, 15, 45 din"
                      value={customDaysCount}
                      onChange={(e) => {
                        const d = Math.max(1, Number(e.target.value));
                        setCustomDaysCount(d);
                        const perDay = collectStudent.monthlyFee / 30;
                        setCustomAmount(String(Math.round(perDay * d)));
                      }}
                      className="w-full rounded-xl border border-slate-200 p-2 text-xs font-bold bg-slate-50 text-slate-900 outline-none"
                    />
                    <span className="text-[10px] text-slate-400 mt-1 block">
                      Per day rate (~₹{(collectStudent.monthlyFee / 30).toFixed(1)}/day) ke anusar calculation.
                    </span>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Paying Amount (₹):
                  </label>
                  <span className="text-[10px] text-indigo-600 font-semibold">(Custom allowed)</span>
                </div>
                <input
                  type="number"
                  required
                  value={paymentMode==="Cash + Online"?String(Number(mixedCash||0)+Number(mixedOnline||0)):customAmount}
                  readOnly={paymentMode==="Cash + Online"}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 p-2 text-sm font-black text-emerald-700 bg-slate-50 outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <span className="text-[10px] text-slate-400 mt-1 block">
                  {(collectStudent.balanceDue || 0) > 0 
                    ? `Pending Balance Due: ${formatINR(collectStudent.balanceDue!)}`
                    : durationMode === "months"
                      ? `Standard Fee: ${formatINR(collectStudent.monthlyFee * collectMonths)} (${collectMonths} Month)`
                      : `Standard Rate: ${customDaysCount} Din ke liye`}
                </span>
              </div>

              <div className="flex items-center gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200">
                <input
                  type="checkbox"
                  id="fullSettlementToggle"
                  disabled={isStaff} checked={isFullSettlement}
                  onChange={(e) => {setIsFullSettlement(e.target.checked);if(e.target.checked){setDiscountAmount("");setDiscountReason("");}}}
                  className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                />
                <label htmlFor="fullSettlementToggle" className="text-[11px] text-slate-700 font-semibold cursor-pointer select-none">
                  Discount / Concession (Bacha balance due na bane)
                </label>
              </div>

              {(!isStaff||staffPermissions.discount)&&!isFullSettlement&&<div className="rounded-xl border p-3 space-y-2"><label className="block text-xs font-bold">One-time discount (INR){isStaff?" — owner approval required":""}</label><input type="number" min="0" step="0.01" className="w-full border rounded-lg p-2" value={discountAmount} onChange={e=>setDiscountAmount(e.target.value)}/>{Number(discountAmount)>0&&<input required maxLength={300} placeholder="Discount reason" className="w-full border rounded-lg p-2" value={discountReason} onChange={e=>setDiscountReason(e.target.value)}/>}<p className="text-xs text-slate-600">Estimated remaining due: {formatINR(Math.max(0,((collectStudent.balanceDue||0)>0?collectStudent.balanceDue!:durationMode==="months"?collectStudent.monthlyFee*collectMonths:Math.round(collectStudent.monthlyFee*customDaysCount/30))-(paymentMode==="Cash + Online"?Number(mixedCash||0)+Number(mixedOnline||0):Number(customAmount||0))-Number(discountAmount||0)))} · Final amount verified by server.</p></div>}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Payment Mode:</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMode("Cash")}
                    className={`py-2 text-xs font-bold rounded-xl border transition ${
                      paymentMode === "Cash"
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    💵 Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode("UPI/Online")}
                    className={`py-2 text-xs font-bold rounded-xl border transition ${
                      paymentMode === "UPI/Online"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    📱 UPI / Online
                  </button>
                  <button type="button" onClick={()=>setPaymentMode("Cash + Online")} className={`col-span-2 rounded-xl border py-2 text-xs font-bold ${paymentMode==="Cash + Online"?"bg-indigo-600 text-white":"bg-white text-slate-700"}`}>Cash + Online</button>
                </div>
                {paymentMode==="Cash + Online"&&<div className="grid grid-cols-2 gap-2 mt-2"><label className="text-xs">Cash (₹)<input type="number" min="0.01" step="0.01" required value={mixedCash} onChange={e=>setMixedCash(e.target.value)} className="w-full border rounded-xl p-2"/></label><label className="text-xs">Online (₹)<input type="number" min="0.01" step="0.01" required value={mixedOnline} onChange={e=>setMixedOnline(e.target.value)} className="w-full border rounded-xl p-2"/></label></div>}
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCollectStudent(null)}
                className="rounded-xl px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFee}
                className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm"
              >
                {isStaff?"Submit for Owner Approval":"Confirm & Mark Paid"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Direct Extend Expiry Date */}
      {extendStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={submitExtendValidity} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Extend Seat Validity</h3>
                <p className="text-xs text-slate-500">Student: <strong>{extendStudent.name}</strong></p>
              </div>
              <button type="button" onClick={() => setExtendStudent(null)} className="text-slate-400 hover:text-slate-600 font-bold text-xs">
                ✕
              </button>
            </div>

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs space-y-1">
              <div className="flex justify-between text-slate-600">
                <span>Current Next Due / Valid Till:</span>
                <span className="font-bold text-slate-900">{extendStudent.dueDate}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Kitne din extend karna chahte hain?</label>
              <input
                required
                type="number"
                min={1}
                max={365}
                value={extendDays}
                onChange={(e) => setExtendDays(Number(e.target.value))}
                placeholder="e.g. 5, 10, 15, 30 din"
                className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-bold bg-white text-slate-900 outline-none focus:ring-2 focus:ring-purple-500/20"
              />
              <span className="text-[10px] text-slate-400 mt-1 block">
                Yeh expiry date ko turant aage badha dega bina kisi extra payment record ke.
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setExtendStudent(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={extendingDate}
                className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition disabled:opacity-50"
              >
                {extendingDate ? "Extending..." : "Save & Extend Date"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Vacant Seats */}
      {showVacantModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Seat Capacity & Vacant Seats</h3>
                <p className="text-xs text-slate-500">Synced directly with Supabase Database</p>
              </div>
              <button onClick={() => setShowVacantModal(false)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="mt-4 space-y-4">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Configure Fixed Seats (e.g. A1-A25, B1-B25, HALL-1):
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    disabled={isStaff} value={seatConfigInput}
                    onChange={(e) => setSeatConfigInput(e.target.value)}
                    placeholder="A1-A10, B1-B10"
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white font-mono font-medium"
                  />
                  {!isStaff&&(<button
                    type="button"
                    onClick={handleSaveSeatConfiguration}
                    className="bg-indigo-600 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold hover:bg-indigo-700"
                  >
                    Save to DB
                  </button>)}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-600">Check Available Seats In Shift:</span>
                  <span className="text-xs font-bold text-emerald-700">
                    {vacantSeatList.length} Seats Available
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(["All", "Morning", "Evening", "Full Day"] as const).map((shift) => (
                    <button
                      key={shift}
                      type="button"
                      onClick={() => setVacantShiftFilter(shift)}
                      className={`text-xs px-3 py-1 rounded-lg font-bold transition ${
                        vacantShiftFilter === shift
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {shift}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-[11px] text-slate-400 mb-1.5 font-medium">
                  {isStaff?"Select a vacant seat to request admission (owner approval required).":"Click on any green seat to allocate student immediately:"}
                </p>
                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-3 bg-emerald-50/40 rounded-xl border border-emerald-100">
                  {vacantSeatList.length === 0 ? (
                    <span className="text-xs text-slate-400">Is shift me saari seats booked hain!</span>
                  ) : (
                    vacantSeatList.map((seat) => (
                      (<button
                        disabled={!canAdmit}
                        key={seat}
                        type="button"
                        onClick={() => {
                          setShowVacantModal(false);
                          handleOpenAdd(seat);
                        }}
                        className="bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 text-emerald-900 text-xs px-2.5 py-1 rounded-lg font-black transition shadow-xs"
                      >
                        {seat} {canAdmit?"+":""}
                      </button>)
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowVacantModal(false)}
                className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: History */}
      {historyStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Payment History & Receipts</h3>
                <p className="text-xs text-slate-500">
                  Student: <strong className="text-slate-800">{historyStudent.name}</strong> ({historyStudent.shift === "Random" || historyStudent.seatNo === "FLOATING" ? "Floating Seat" : `Seat ${historyStudent.seatNo}`})
                </p>
              </div>
              <button onClick={() => setHistoryStudent(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="mt-4 max-h-72 overflow-y-auto">
              {loadingHistory ? (
                <p className="text-xs text-slate-400 text-center py-8">Loading transactions...</p>
              ) : paymentHistory.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">Abhi tak koi payment record nahi mila.</p>
              ) : (
                <div className="space-y-2.5">
                  {paymentHistory.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-black text-slate-900">{formatINR(item.amount_paid)}</span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                            {paymentLabel(item)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1 font-medium">
                          Date: {formatDate(item.payment_date)} · {item.months_count} Month(s) Duration
                        </p>
                        {item.paid_until_date && (
                          <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">
                            Valid Till: {formatDate(item.paid_until_date)}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Download this Receipt again"
                          onClick={() => {
                            if (!historyStudent) return;
                            downloadReceiptPDF(
                              currentLib?.name || "LIBRARY MANAGEMENT",
                              currentLib?.owner_name || "Manager",
                              currentLib?.phone || "9301530783",
                              historyStudent,
                              item.amount_paid,
                              `${item.months_count} Month(s)`,
                              paymentLabel(item),
                              item.payment_date,
                              item.paid_until_date || undefined,{cash:cashPart(item),online:onlinePart(item),due:item.remaining_due??undefined,receiptNo:item.staff_request_id?"LIB-"+item.staff_request_id.slice(0,8):undefined}
                            );
                          }}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-2.5 py-1.5 text-xs font-bold transition flex items-center gap-1 shadow-xs whitespace-nowrap active:scale-95"
                        >
                          <span>📥 PDF</span>
                        </button>
                        <button
                          type="button"
                          title="Delete this payment entry"
                          disabled={!!item.staff_request_id}
                          onClick={() => handleDeletePaymentRecord(item.id)}
                          className="rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 px-2.5 py-1.5 text-xs font-bold transition active:scale-95"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setHistoryStudent(null)}
                className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Notes Management — independent from existing student/seat features */}
      {showNotesModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex justify-between items-center mb-4"><h2 className="text-lg font-black text-slate-900">📝 Library Notes</h2><button type="button" onClick={() => setShowNotesModal(false)} className="text-xl font-bold text-slate-500">✕</button></div>
            <form onSubmit={saveLibraryNote} className="space-y-3 rounded-xl bg-slate-50 border border-slate-200 p-4">
              <input required maxLength={120} value={noteTitle} onChange={e => setNoteTitle(e.target.value)} placeholder="Note title" className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" />
              <textarea required rows={4} value={noteContent} onChange={e => setNoteContent(e.target.value)} placeholder="Write your note..." className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" />
              <div className="flex gap-2"><button disabled={managerSaving} className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{editingNoteId ? "Update Note" : "Save Note"}</button>{editingNoteId && <button type="button" onClick={() => {setEditingNoteId(null);setNoteTitle("");setNoteContent("");}} className="rounded-lg bg-white border px-4 py-2 text-xs">Cancel Edit</button>}</div>
            </form>
            <div className="mt-4 space-y-2">{managerLoading ? <p className="text-sm">Loading...</p> : libraryNotes.length === 0 ? <p className="text-sm text-slate-500">No notes yet.</p> : libraryNotes.map(note => <div key={note.id} className="rounded-xl border p-3"><div className="flex items-start justify-between gap-2"><div><h3 className="font-bold text-sm">{note.title}</h3><p className="whitespace-pre-wrap break-words text-xs text-slate-600 mt-1">{note.content}</p></div><div className="flex gap-2 shrink-0"><button type="button" onClick={() => {setEditingNoteId(note.id);setNoteTitle(note.title);setNoteContent(note.content);}} className="text-xs text-indigo-600 font-bold">Edit</button><button type="button" onClick={() => deleteLibraryNote(note.id)} className="text-xs text-rose-600 font-bold">Delete</button></div></div></div>)}</div>
          </div>
        </div>
      )}

      {/* Locker Management */}
      {showLockersModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex justify-between items-center mb-4"><h2 className="text-lg font-black text-slate-900">🔐 Locker Management</h2><button type="button" onClick={() => setShowLockersModal(false)} className="text-xl font-bold text-slate-500">✕</button></div>
            <div className="flex gap-2 mb-4 text-xs font-bold"><span className="rounded-lg bg-slate-100 px-3 py-2">Total: {libraryLockers.length}</span><span className="rounded-lg bg-emerald-50 text-emerald-700 px-3 py-2">Available: {libraryLockers.filter(l => !l.student_id).length}</span><span className="rounded-lg bg-amber-50 text-amber-700 px-3 py-2">Occupied: {libraryLockers.filter(l => !!l.student_id).length}</span></div>
            <form onSubmit={saveLibraryLocker} className="space-y-3 rounded-xl bg-slate-50 border border-slate-200 p-4">
              <input required maxLength={30} value={lockerNo} onChange={e => setLockerNo(e.target.value)} placeholder="Locker number (e.g. L01)" className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" />
              <select value={lockerStudentId} onChange={e => setLockerStudentId(e.target.value)} className="w-full rounded-lg border border-slate-200 p-2.5 text-sm"><option value="">Available — not assigned</option>{students.filter(s => s.status !== "Left").map(s => <option key={s.id} value={s.id}>{s.name} · Seat {s.seatNo}</option>)}</select>
              <input value={lockerRemarks} onChange={e => setLockerRemarks(e.target.value)} placeholder="Remarks (optional)" className="w-full rounded-lg border border-slate-200 p-2.5 text-sm" />
              <div className="flex gap-2"><button disabled={managerSaving} className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{editingLockerId ? "Update Locker" : "Add Locker"}</button>{editingLockerId && <button type="button" onClick={() => {setEditingLockerId(null);setLockerNo("");setLockerStudentId("");setLockerRemarks("");}} className="rounded-lg bg-white border px-4 py-2 text-xs">Cancel Edit</button>}</div>
            </form>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">{managerLoading ? <p className="text-sm">Loading...</p> : libraryLockers.map(locker => <div key={locker.id} className="rounded-xl border border-slate-200 p-3"><div className="flex justify-between"><strong className="text-sm">🔐 {locker.locker_no}</strong><span className={`text-[10px] font-bold rounded-full px-2 py-1 ${locker.student_id ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>{locker.student_id ? "Occupied" : "Available"}</span></div><p className="text-xs text-slate-600 mt-2">{locker.student_name || "Unassigned"}</p>{locker.remarks && <p className="text-xs text-slate-500 mt-1">{locker.remarks}</p>}<div className="flex gap-3 mt-3"><button type="button" onClick={() => {setEditingLockerId(locker.id);setLockerNo(locker.locker_no);setLockerStudentId(locker.student_id || "");setLockerRemarks(locker.remarks || "");}} className="text-xs text-indigo-600 font-bold">Edit / Assign</button><button type="button" onClick={() => deleteLibraryLocker(locker.id)} className="text-xs text-rose-600 font-bold">Delete</button></div></div>)}</div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-slate-500 text-xs">Loading library...</div>}>
      <LibraryView />
    </Suspense>
  );
}
