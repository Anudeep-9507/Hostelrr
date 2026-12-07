import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Activity, ArrowUpRight, Building2, ChevronLeft, CircleDollarSign, CreditCard, LayoutDashboard, LogOut, Settings2, Shield, Users, ScrollText, ClipboardList, Search, X } from 'lucide-react';
import { callAdmin } from '../lib/adminAPI';
import { logoutCurrentSession } from '../lib/logout';
import { Toaster } from 'sonner';
import { Capacitor } from '@capacitor/core';
import useSmoothScroll from '../hooks/useSmoothScroll';

const nav = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/users', label: 'Owners', icon: Users },
  { to: '/admin/hostels', label: 'Hostels', icon: Building2 },
  { to: '/admin/demo-requests', label: 'Demo requests', icon: ClipboardList },
  { to: '/admin/subscriptions', label: 'Subscriptions', icon: CircleDollarSign },
  { to: '/admin/payments', label: 'Payments', icon: CreditCard },
  { to: '/admin/system', label: 'System', icon: Activity },
  { to: '/admin/audit-logs', label: 'Audit log', icon: ScrollText },
];

export default function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const adminScroll = useSmoothScroll<HTMLElement>({ resetKey: location.pathname });
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  useEffect(() => {
    let active = true;
    const loadCounts = () => callAdmin<Record<string, number>>('sidebar_counts')
      .then((result) => { if (active) setCounts(result); })
      .catch(() => { if (active) setCounts({}); });
    void loadCounts();
    const timer = window.setInterval(loadCounts, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [location.pathname]);
  useEffect(() => {
    const query = searchQuery.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      setSearchLoading(true);
      callAdmin<{ results: any[] }>('global_search', { query })
        .then((result) => { if (active) setSearchResults(result.results || []); })
        .catch(() => { if (active) setSearchResults([]); })
        .finally(() => { if (active) setSearchLoading(false); });
    }, 220);
    return () => { active = false; window.clearTimeout(timer); };
  }, [searchQuery]);
  const badgeFor = (to: string) => to === '/admin/subscriptions' ? counts.awaiting_subscriptions
    : to === '/admin/payments' ? counts.pending_payments
      : to === '/admin/demo-requests' ? counts.demo_requests : 0;
  const badge = (count?: number) => count ? <span className="ml-auto min-w-5 rounded-full bg-rose-100 px-1.5 py-0.5 text-center text-[10px] font-extrabold tabular-nums text-rose-700">{count > 99 ? '99+' : count}</span> : null;
  const logout = async () => {
    const auditLog = callAdmin('admin_event', { event: 'admin_logout' }).catch(() => undefined);
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        auditLog,
        new Promise<void>((resolve) => { timeout = setTimeout(resolve, 2500); }),
      ]);
      if (timeout) clearTimeout(timeout);
    } else {
      await auditLog;
    }
    await logoutCurrentSession();
    navigate('/admin/login', { replace: true });
  };
  return <div className="flex h-dvh overflow-hidden bg-[#f6f7fb] text-slate-900">
    <aside className="hidden w-[250px] shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
      <div className="flex h-[76px] items-center gap-3 border-b border-slate-100 px-6">
        <img
          src="https://res.cloudinary.com/dfkfysygf/image/upload/v1795005162/hostelrr_selected_logo_sgnck0.png" 
          alt="Hostelrr Logo" 
          className="h-9 w-9 shrink-0 rounded-lg object-cover"
        />
        <div>
          <div className="brand-gradient text-[15px] font-extrabold tracking-tight">Hostelrr</div>
          <div className="text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Platform control</div>
        </div>
      </div>
      <div className="px-4 pt-6"><div className="mb-3 px-3 text-[10px] font-extrabold uppercase tracking-[.18em] text-slate-400">Administration</div><nav className="space-y-1">{nav.map(({to,label,icon:Icon,end})=><NavLink key={to} to={to} end={end} className={({isActive})=>`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition ${isActive?'bg-gradient-to-r from-blue-50/90 to-indigo-50/30 text-blue-700 font-bold border border-blue-100/80 shadow-[0_1px_3px_rgba(21,93,252,0.08)]':'text-slate-500 font-medium hover:bg-slate-50 hover:text-slate-900 border border-transparent'}`}>{({isActive})=><>{isActive&&<span className="absolute left-0 top-2 bottom-2 w-1 bg-blue-600 rounded-r-full shadow-[0_0_8px_rgba(37,99,235,0.4)]"/>}<Icon size={17} className={isActive?'text-blue-600 stroke-[2.25]':'text-slate-400'}/>{label}{badge(badgeFor(to))}</>}</NavLink>)}</nav></div>
      <div className="mt-auto space-y-1 border-t border-slate-100 p-4"><NavLink to="/admin/admins" className={({isActive})=>`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition ${isActive?'bg-gradient-to-r from-blue-50/90 to-indigo-50/30 text-blue-700 font-bold border border-blue-100/80 shadow-[0_1px_3px_rgba(21,93,252,0.08)]':'text-slate-500 font-medium hover:bg-slate-50 border border-transparent'}`}>{({isActive})=><>{isActive&&<span className="absolute left-0 top-2 bottom-2 w-1 bg-blue-600 rounded-r-full shadow-[0_0_8px_rgba(37,99,235,0.4)]"/>}<Shield size={17} className={isActive?'text-blue-600 stroke-[2.25]':'text-slate-400'}/> Administrator</>}</NavLink><NavLink to="/admin/settings" className={({isActive})=>`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition ${isActive?'bg-gradient-to-r from-blue-50/90 to-indigo-50/30 text-blue-700 font-bold border border-blue-100/80 shadow-[0_1px_3px_rgba(21,93,252,0.08)]':'text-slate-500 font-medium hover:bg-slate-50 border border-transparent'}`}>{({isActive})=><>{isActive&&<span className="absolute left-0 top-2 bottom-2 w-1 bg-blue-600 rounded-r-full shadow-[0_0_8px_rgba(37,99,235,0.4)]"/>}<Settings2 size={17} className={isActive?'text-blue-600 stroke-[2.25]':'text-slate-400'}/> Platform settings</>}</NavLink><button onClick={()=>void logout()} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold text-slate-500 hover:bg-slate-50 hover:text-slate-900"><LogOut size={17}/> Sign out</button></div>
      <div className="mx-4 mb-4 rounded-xl bg-slate-50 px-3 py-2.5"><div className="flex items-center gap-2 text-[11px] font-bold text-slate-700"><span className="h-2 w-2 rounded-full bg-emerald-500"/>Production project</div><div className="mt-1 truncate pl-4 text-[10px] text-slate-400">hostelrr-prod · ap-south-1</div></div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden"><header className="relative z-20 flex h-[76px] shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 sm:px-7"><div className="flex shrink-0 items-center gap-3"><span className="rounded-lg bg-indigo-50 p-2 text-indigo-600 lg:hidden"><img src="https://res.cloudinary.com/dfkfysygf/image/upload/v1795005162/hostelrr_selected_logo_sgnck0.png" alt="Hostelrr Logo" className="h-5 w-5 rounded object-cover" /></span><div className="hidden text-[13px] text-slate-400 sm:block"><span className="brand-gradient font-bold">Hostelrr</span> <span className="px-1 text-slate-300">/</span><span className="font-semibold text-slate-700">Super Admin</span></div></div><div className="relative min-w-0 max-w-xl flex-1"><Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"/><input type="search" aria-label="Search hostels and owners" placeholder="Search hostels or owners" value={searchQuery} onFocus={()=>setSearchOpen(true)} onChange={event=>{setSearchQuery(event.target.value);setSearchOpen(true);}} onKeyDown={event=>{if(event.key==='Escape'){setSearchQuery('');setSearchResults([]);setSearchOpen(false);}else if(event.key==='Enter'&&searchResults[0]){const result=searchResults[0];navigate(result.kind==='owner'?`/admin/users/${result.id}`:`/admin/hostels/${result.id}`);setSearchOpen(false);setSearchQuery('');}}} className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-9 text-sm outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-500/10"/>{searchQuery&&<button type="button" aria-label="Clear search" onClick={()=>{setSearchQuery('');setSearchResults([]);setSearchOpen(false);}} className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X size={15}/></button>}{searchOpen&&searchQuery.trim().length>0&&<><button aria-label="Close search results" className="fixed inset-0 z-[-1] cursor-default" onClick={()=>setSearchOpen(false)}/><div className="absolute left-0 right-0 top-12 z-30 max-h-[min(70dvh,440px)] overflow-y-auto rounded-2xl border border-slate-200 bg-white py-2 shadow-xl">{searchQuery.trim().length<2?<p className="px-4 py-3 text-xs text-slate-500">Type at least 2 characters to search.</p>:searchLoading?<p className="px-4 py-3 text-xs text-slate-500">Searching hostels and owners…</p>:searchResults.length?searchResults.map((result,index)=><button key={`${result.kind}-${result.id}`} onClick={()=>{navigate(result.kind==='owner'?`/admin/users/${result.id}`:`/admin/hostels/${result.id}`);setSearchQuery('');setSearchResults([]);setSearchOpen(false);}} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-indigo-50"><span className="mt-0.5 rounded-lg bg-slate-100 p-1.5 text-slate-500">{result.kind==='owner'?<Users size={14}/>:<Building2 size={14}/>}</span><span className="min-w-0"><span className="block truncate text-xs font-bold text-slate-800">{result.title}</span><span className="mt-1 block truncate text-[10px] text-slate-500">{result.kind==='owner'?'Owner':'Hostel'} · {result.subtitle||'—'}</span></span></button>):<p className="px-4 py-4 text-center text-xs text-slate-500">No matching hostel or owner found.</p>}</div></>}</div><div className="flex shrink-0 items-center gap-2 sm:gap-3"><span className="hidden rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-700 xl:inline-flex">● Admin session active</span><button onClick={()=>void logout()} className="grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-slate-600 lg:hidden" aria-label="Sign out"><LogOut size={16}/></button><div className="grid h-9 w-9 place-items-center rounded-full bg-[#25253c] text-xs font-bold text-white">SA</div></div></header><nav className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden">{nav.map(({to,label,icon:Icon,end})=><NavLink key={to} to={to} end={end} className={({isActive})=>`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-[10px] font-bold ${isActive?'bg-indigo-50 text-indigo-700':'text-slate-500'}`}><Icon size={14}/>{label}{badge(badgeFor(to))}</NavLink>)}</nav><main ref={adminScroll.containerRef} className="app-scroll-container min-h-0 flex-1 overflow-auto"><div ref={adminScroll.contentRef}><Outlet/></div></main><Toaster position="top-right" richColors expand visibleToasts={9} closeButton /></div>
  </div>;
}
