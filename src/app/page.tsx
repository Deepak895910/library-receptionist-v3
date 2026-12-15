"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";


export default function LoginPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"library" | "admin" | "staff">("library");

  // Library Owner Form State
  const [phone, setPhone] = useState("");
  const [libPassword, setLibPassword] = useState("");

  // Super Admin Form State
  const [adminUsername, setAdminUsername] = useState("admin");
  const [adminPin, setAdminPin] = useState("");

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();setLoading(true);setErrorMsg("");
    try {const role=activeTab==='library'?'owner':activeTab;
      const r=await fetch('/api/app-auth',{method:'POST',headers:{'Content-Type':'application/json','x-library-app':'1'},body:JSON.stringify({role,login:role==='admin'?adminUsername:phone,password:role==='admin'?adminPin:libPassword})});const data=await r.json();if(!r.ok)throw Error(data.error);
      for(const k of Object.keys(localStorage))if(k.startsWith('lib_full_cache_'))localStorage.removeItem(k);
      localStorage.removeItem('auth_token');localStorage.removeItem('active_library_id');sessionStorage.clear();
      if(role==='owner'||role==='staff'){localStorage.setItem('active_library_id',data.actor.library_id);router.replace('/library?id='+data.actor.library_id);}else router.replace(role==='admin'?'/admin':'/staff');
    }catch(e){setErrorMsg(e instanceof Error?e.message:'Login failed');}finally{setLoading(false);}
  }
  useEffect(()=>{let alive=true;let busy=false;const restore=async()=>{if(busy||!alive)return;busy=true;try{const r=await fetch('/api/app-auth',{cache:'no-store'});if(!r.ok||!alive)return;const {actor}=await r.json();if(!alive)return;if(actor.role==='owner'||actor.role==='staff'){localStorage.setItem('active_library_id',actor.library_id);router.replace('/library?id='+actor.library_id);}else if(actor.role==='admin')router.replace('/admin');}catch{}finally{busy=false;}};void restore();window.addEventListener('online',restore);return()=>{alive=false;window.removeEventListener('online',restore);};},[router]);
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="max-w-md w-full space-y-6">
        
        {/* Top Branding Header */}
        <div className="text-center space-y-2">
          <div className="w-14 h-14 bg-indigo-600 rounded-2xl flex items-center justify-center mx-auto text-2xl shadow-lg shadow-indigo-600/30">
            📖
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            Library Cloud Portal
          </h1>
          <p className="text-xs sm:text-sm text-slate-400">
            Login karne ke liye apna portal chunein
          </p>
        </div>

        {/* Login Box */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          
          {/* Tab Selector */}
          <div className="grid grid-cols-3 p-1 bg-slate-950 rounded-2xl border border-slate-800">
            <button
              type="button"
              onClick={() => { setActiveTab("library"); setErrorMsg(""); }}
              className={`py-2 text-xs sm:text-sm font-semibold rounded-xl transition ${
                activeTab === "library"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Library Owner
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab("admin"); setErrorMsg(""); }}
              className={`py-2 text-xs sm:text-sm font-semibold rounded-xl transition ${
                activeTab === "admin"
                  ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Super Admin
            </button>
            <button type="button" onClick={()=>{setActiveTab('staff');setErrorMsg('');}} className={`py-2 text-xs font-semibold rounded-xl ${activeTab==='staff'?'bg-blue-600 text-white':'text-slate-400'}`}>Receptionist</button>
          </div>

          {/* Error Message */}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs text-center font-medium">
              ⚠️ {errorMsg}
            </div>
          )}

          {/* Library Owner Login Form */}
          {activeTab !== "admin" ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="text-xs uppercase font-semibold text-slate-400 tracking-wider">
                  Registered Phone Number
                </label>
                <input
                  required
                  type="tel"
                  maxLength={10}
                  placeholder="e.g. 9876543210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full mt-1.5 p-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm outline-none focus:border-blue-500 transition font-mono"
                />
              </div>

              <div>
                <label className="text-xs uppercase font-semibold text-slate-400 tracking-wider">
                  Library Password
                </label>
                <input
                  required
                  type="password"
                  placeholder="Enter library password"
                  value={libPassword}
                  onChange={(e) => setLibPassword(e.target.value)}
                  className="w-full mt-1.5 p-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm outline-none focus:border-blue-500 transition font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition shadow-lg shadow-blue-600/25 text-sm"
              >
                {loading ? "Checking Database..." : "Login to Library Dashboard →"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="text-xs uppercase font-semibold text-slate-400 tracking-wider">
                  Admin Username
                </label>
                <input
                  required
                  type="text"
                  placeholder="admin"
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  className="w-full mt-1.5 p-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm outline-none focus:border-indigo-500 transition font-mono"
                />
              </div>

              <div>
                <label className="text-xs uppercase font-semibold text-slate-400 tracking-wider">
                  Admin Password
                </label>
                <input
                  required
                  type="password"
                  placeholder="Enter database password"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  className="w-full mt-1.5 p-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm outline-none focus:border-indigo-500 transition font-mono"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full mt-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition shadow-lg shadow-indigo-600/25 text-sm"
              >
                {loading ? "Verifying with Database..." : "Unlock Super Admin Panel ⚙"}
              </button>
            </form>
          )}

        </div>

        <p className="text-center text-xs text-slate-500">
          Apex SaaS Platform · 100% Database-Driven Authentication
        </p>

      </div>
    </div>
  );
}