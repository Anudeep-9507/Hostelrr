import React, { useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { ROUTES, ROUTE_TO_TAB, TAB_TO_ROUTE, SIDEBAR_NAV_ITEMS } from '../routes/routes';
import { FLAGS } from '../core/env';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  BedDouble,
  QrCode,
  Users,
  Bell,
  Activity,
  Menu,
  X,
  LogOut,
  HelpCircle,
  History,
  ChevronDown,
  UserRound
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Toaster, toast } from 'sonner';
import { addDaysToDateOnly, cn, getNamesFromIds, getTodayIST, isResidentReserved } from '../lib/utils';
import { subscriptionDaysUntilExpiryIst } from '../lib/subscriptionPricing';
import { logoutCurrentSession } from '../lib/logout';
import AddResidentModal from '../components/AddResidentModal';
import QRCodeModal from '../components/QRCodeModal';
import ContactSupportModal from '../components/ContactSupportModal';
import SubscriptionAccessModal from '../components/SubscriptionAccessModal';
import DefaultAvatar from '../components/DefaultAvatar';
import { BorderBeam } from '../components/ui/border-beam';
import { supabase } from '../supabaseClient';
import ErrorBoundary from '../components/ErrorBoundary';
import useSmoothScroll from '../hooks/useSmoothScroll';

export default function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const scroller = useSmoothScroll<HTMLDivElement>({ resetKey: location.pathname });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isPersonalOpen, setIsPersonalOpen] = useState(true);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [seenActivityIds, setSeenActivityIds] = useState<Set<string | number>>(new Set());
  const [hasLoadedSeenActivityIds, setHasLoadedSeenActivityIds] = useState(false);
  const { residents, floors, setGlobalSelectedResidentId, setGlobalSelectedRoomId, addJoinRequest, joinRequests, isDemoMode, toggleDemoMode, hostelProfile, activities, subscriptionOverview, isDataLoading, isSupportModalOpen, setIsSupportModalOpen, openSupportModal } = useApp();
  const [isAddResidentModalOpen, setIsAddResidentModalOpen] = useState(false);
  const [addResidentData, setAddResidentData] = useState<any>(null);
  const [isQRModalOpen, setIsQRModalOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isSubscriptionAccessModalOpen, setIsSubscriptionAccessModalOpen] = useState(false);
  const [isTrialEndingModalOpen, setIsTrialEndingModalOpen] = useState(false);
  const trialPromptShownForHostel = React.useRef<string | null>(null);
  const profileMenuRef = React.useRef<HTMLDivElement | null>(null);
  const subscriptionReadOnly = !isDemoMode && Boolean(subscriptionOverview) && subscriptionOverview.writable === false;
  const subscriptionManagementPage = location.pathname === ROUTES.subscription.path || location.pathname === ROUTES.adminSubscriptions.path;
  const promptSubscriptionRenewal = () => setIsSubscriptionAccessModalOpen(true);

  React.useEffect(() => {
    const hostelId = hostelProfile?.id;
    const subscription = subscriptionOverview?.subscription;
    if (isDataLoading || isDemoMode || !hostelId || trialPromptShownForHostel.current === hostelId) return;
    const daysUntilTrialEnd = subscription?.status === 'trialing'
      ? subscriptionDaysUntilExpiryIst(subscription.trial_ends_at)
      : null;
    if (daysUntilTrialEnd !== null && daysUntilTrialEnd >= 0 && daysUntilTrialEnd <= 3) {
      trialPromptShownForHostel.current = hostelId;
      setIsTrialEndingModalOpen(true);
    }
  }, [isDataLoading, isDemoMode, hostelProfile?.id, subscriptionOverview]);

  const getSeenActivityStorageKey = () => `hostelrr_seen_activity_ids:${hostelProfile?.id || 'default'}`;

  const loadSeenActivityIds = React.useCallback(() => {
    try {
      const rawValue = localStorage.getItem(getSeenActivityStorageKey());
      if (!rawValue) {
        setSeenActivityIds(new Set());
        return;
      }

      const parsedValue = JSON.parse(rawValue);
      if (Array.isArray(parsedValue)) {
        setSeenActivityIds(new Set(parsedValue));
      }
    } catch {
      setSeenActivityIds(new Set());
    } finally {
      setHasLoadedSeenActivityIds(true);
    }
  }, [hostelProfile?.id]);

  React.useEffect(() => {
    setHasLoadedSeenActivityIds(false);
    loadSeenActivityIds();
  }, [hostelProfile?.id, loadSeenActivityIds]);

  React.useEffect(() => {
    const handleActivitySeenUpdate = () => {
      loadSeenActivityIds();
    };

    window.addEventListener('activity-seen-updated', handleActivitySeenUpdate);
    return () => window.removeEventListener('activity-seen-updated', handleActivitySeenUpdate);
  }, [loadSeenActivityIds]);

  React.useEffect(() => {
    if (!hasLoadedSeenActivityIds) return;

    try {
      localStorage.setItem(getSeenActivityStorageKey(), JSON.stringify([...seenActivityIds]));
    } catch {
      // Ignore storage errors.
    }
  }, [hasLoadedSeenActivityIds, seenActivityIds, hostelProfile?.id]);

  const unseenActivityCount = activities ? activities.filter(a => !seenActivityIds.has(a.id)).length : 0;
  const dueTodayCount = residents.filter((resident) =>
    resident.status !== 'reserved' &&
    !floors.some(floor => floor.rooms.some(room => room.beds.some(bed =>
      bed.id === resident.bedId && bed.status === 'reserved'
    ))) &&
    (resident.dueAmount || 0) > 0 && (
      resident.pendingDueToday === true ||
      (resident.pendingDueToday == null && resident.paymentStatus === 'due' && resident.dueDate === getTodayIST())
    )
  ).length;
  const today = getTodayIST();
  const fourteenDaysFromNow = addDaysToDateOnly(today, 14);
  const vacatingSoonCount = residents.filter((resident) =>
    !isResidentReserved(resident, floors) &&
    Boolean(resident.vacatingDate) &&
    String(resident.vacatingDate).slice(0, 10) >= today &&
    String(resident.vacatingDate).slice(0, 10) <= fourteenDaysFromNow
  ).length;

  const joinRequestNotificationState = React.useRef<{ hostelId: string; ids: Set<string> } | null>(null);
  const vacatingNotificationState = React.useRef<{ hostelId: string; keys: Set<string> } | null>(null);

  React.useEffect(() => {
    if (isDataLoading || !hostelProfile?.id) {
      joinRequestNotificationState.current = null;
      return;
    }

    const pendingRequests = joinRequests.filter(request => request.status === 'pending');
    const currentIds = new Set(pendingRequests.map(request => request.id));
    const previousState = joinRequestNotificationState.current;

    if (!previousState || previousState.hostelId !== hostelProfile.id) {
      joinRequestNotificationState.current = { hostelId: hostelProfile.id, ids: currentIds };
      return;
    }

    pendingRequests
      .filter(request => !previousState.ids.has(request.id))
      .forEach(request => {
        toast.custom((toastId) => (
          <button
            type="button"
            onClick={() => {
              toast.dismiss(toastId);
              if (subscriptionReadOnly) {
                promptSubscriptionRenewal();
                return;
              }
              navigate(ROUTES.dashboard.path, { state: { showJoinRequests: true } });
            }}
            className="w-full rounded-xl border border-blue-200 bg-white p-4 text-left shadow-lg transition-colors hover:bg-blue-50"
          >
            <p className="text-sm font-bold text-gray-900">New join request</p>
            <p className="mt-1 text-sm text-gray-600">{request.name} has requested to join your hostel.</p>
            <p className="mt-2 text-xs font-semibold text-blue-700">Click to review</p>
          </button>
        ), { duration: 10000 });
      });

    joinRequestNotificationState.current = { hostelId: hostelProfile.id, ids: currentIds };
  }, [isDataLoading, joinRequests, hostelProfile?.id, navigate, subscriptionReadOnly]);

  React.useEffect(() => {
    if (isDataLoading || !hostelProfile?.id) {
      vacatingNotificationState.current = null;
      return;
    }

    const today = getTodayIST();
    const tomorrow = addDaysToDateOnly(today, 1);
    const vacatingSoonResidents = residents.filter(resident =>
      resident.status !== 'left' &&
      Boolean(resident.vacatingDate) &&
      resident.vacatingDate! >= today &&
      resident.vacatingDate! <= tomorrow
    );
    const currentKeys = new Set(
      vacatingSoonResidents.map(resident => `${resident.id}:${resident.vacatingDate}`)
    );
    const previousState = vacatingNotificationState.current;

    if (!previousState || previousState.hostelId !== hostelProfile.id) {
      vacatingNotificationState.current = { hostelId: hostelProfile.id, keys: currentKeys };
      return;
    }

    vacatingSoonResidents
      .filter(resident => !previousState.keys.has(`${resident.id}:${resident.vacatingDate}`))
      .forEach(resident => {
        toast.custom((toastId) => (
          <button
            type="button"
            onClick={() => {
              toast.dismiss(toastId);
              if (subscriptionReadOnly) {
                promptSubscriptionRenewal();
                return;
              }
              navigate(ROUTES.residents.path, { state: { showVacatingSoon: true } });
            }}
            className="w-full rounded-xl border border-orange-200 bg-white p-4 text-left shadow-lg transition-colors hover:bg-orange-50"
          >
            <p className="text-sm font-bold text-gray-900">Resident vacating soon</p>
            <p className="mt-1 text-sm text-gray-600">{resident.name} is vacating within 1 day.</p>
            <p className="mt-2 text-xs font-semibold text-orange-700">Click to view residents</p>
          </button>
        ), { duration: 10000 });
      });

    vacatingNotificationState.current = { hostelId: hostelProfile.id, keys: currentKeys };
  }, [isDataLoading, residents, hostelProfile?.id, navigate, subscriptionReadOnly]);

  const hostelDisplayName = hostelProfile?.hostelName || 'My Hostel';
  const ownerDisplayName = hostelProfile?.ownerName || 'Hostel Owner';

  React.useEffect(() => {
    if (!subscriptionReadOnly) {
      setIsSubscriptionAccessModalOpen(false);
      return;
    }
    setIsAddResidentModalOpen(false);
    setIsQRModalOpen(false);
  }, [subscriptionReadOnly]);

  // Derive active tab from current route
  const activeTab = ROUTE_TO_TAB[location.pathname] || 'dashboard';

  const previousPathname = React.useRef(location.pathname);
  React.useEffect(() => {
    const isEnteringSubscription =
      location.pathname === ROUTES.subscription.path &&
      previousPathname.current !== ROUTES.subscription.path;
    previousPathname.current = location.pathname;

    if (isEnteringSubscription) {
      window.location.reload();
    }
  }, [location.pathname]);

  React.useEffect(() => {
    if (!isProfileMenuOpen) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target || !profileMenuRef.current?.contains(target)) {
        setIsProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsProfileMenuOpen(false);
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isProfileMenuOpen]);

  React.useEffect(() => {
    const handleOpenAddModal = (e: any) => {
      if (subscriptionReadOnly) {
        promptSubscriptionRenewal();
        return;
      }
      if (e.detail) {
        setAddResidentData(e.detail);
      } else {
        setAddResidentData({ id: 'new', name: '', phone: '' });
      }
      setIsAddResidentModalOpen(true);
    };

    window.addEventListener('open-add-resident-modal', handleOpenAddModal);
    return () => window.removeEventListener('open-add-resident-modal', handleOpenAddModal);
  }, [subscriptionReadOnly]);

  const navItems = SIDEBAR_NAV_ITEMS.map(({ routeKey, tabId }) => {
    const route = ROUTES[routeKey];
    return { id: tabId, label: route.label, icon: route.icon };
  });

  // The Personal group sits directly below Payments in the sidebar.
  const paymentsNavIndex = navItems.findIndex((item) => item.id === 'payments');
  const navItemsBeforePersonal = paymentsNavIndex >= 0 ? navItems.slice(0, paymentsNavIndex + 1) : navItems;
  const navItemsAfterPersonal = paymentsNavIndex >= 0 ? navItems.slice(paymentsNavIndex + 1) : [];

  type SearchRoomResult = {
    floorName: string;
    number: string;
    id: string;
    residents: typeof residents;
  };

  const handleGlobalSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setGlobalSearch(e.target.value);
    setIsSearchOpen(true);
  };

  const calculateSearchResults = () => {
    if (!globalSearch.trim()) return { residents: [], rooms: [] };

    const query = globalSearch.toLowerCase();

    const matchedResidents = residents.filter(r =>
      r.name.toLowerCase().includes(query) ||
      r.phone.includes(query) ||
      r.roomId.toLowerCase().includes(query)
    );

    const matchedRooms: SearchRoomResult[] = [];
    floors.forEach(floor => {
      floor.rooms.forEach(room => {
        if (room.number.toLowerCase().includes(query)) {
          const roomResidents = residents
            .filter(resident => resident.roomId === room.id)
            .sort((left, right) => {
              const leftBed = getNamesFromIds(floors, left.roomId, left.bedId).bedName || '';
              const rightBed = getNamesFromIds(floors, right.roomId, right.bedId).bedName || '';

              return leftBed.localeCompare(rightBed, undefined, { numeric: true, sensitivity: 'base' }) ||
                left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
            });

          matchedRooms.push({
            floorName: floor.name,
            number: room.number,
            id: room.id,
            residents: roomResidents,
          });
        }
      });
    });

    return { residents: matchedResidents, rooms: matchedRooms };
  };

  const searchResults = calculateSearchResults();

  const handleSelectResident = (residentId: string) => {
    if (subscriptionReadOnly) {
      promptSubscriptionRenewal();
      return;
    }
    setGlobalSearch('');
    setIsSearchOpen(false);
    setGlobalSelectedResidentId(residentId);
    navigate(ROUTES.residents.path);
  };

  const handleSelectRoom = (roomId: string) => {
    if (subscriptionReadOnly) {
      promptSubscriptionRenewal();
      return;
    }
    setGlobalSearch('');
    setIsSearchOpen(false);
    setGlobalSelectedRoomId(roomId);
    navigate(ROUTES.rooms.path);
  };

  const renderNavItem = (item: (typeof navItems)[number]) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    const badgeCount = item.id === 'dashboard'
      ? joinRequests.length
      : item.id === 'payments'
        ? dueTodayCount
        : item.id === 'residents'
          ? vacatingSoonCount
          : 0;

    return (
      <button
        key={item.id}
        onClick={() => {
          if (subscriptionReadOnly && TAB_TO_ROUTE[item.id] !== ROUTES.subscription.path) {
            promptSubscriptionRenewal();
          } else {
            navigate(TAB_TO_ROUTE[item.id] || ROUTES.dashboard.path);
          }
          setIsMobileMenuOpen(false);
        }}
        title={isSidebarCollapsed ? item.label : undefined}
        className={cn(
          "w-full flex items-center px-3.5 py-2.5 rounded-xl text-sm transition-all duration-150 relative group",
          isSidebarCollapsed ? "md:justify-center justify-between" : "justify-between",
          isActive
            ? "bg-gradient-to-r from-blue-50/90 to-indigo-50/30 text-blue-700 font-bold border border-blue-100/80 shadow-[0_1px_3px_rgba(21,93,252,0.08)]"
            : "text-slate-600 font-medium hover:bg-slate-100/70 hover:text-slate-950 border border-transparent"
        )}
      >
        {isActive && (
          <span className="absolute left-0 top-2 bottom-2 w-1 bg-blue-600 rounded-r-full shadow-[0_0_8px_rgba(37,99,235,0.4)]" />
        )}
        <div className={cn("flex items-center gap-3", isSidebarCollapsed && "md:justify-center")}>
          <Icon className={cn(
            "w-5 h-5 shrink-0 transition-all duration-150",
            isActive ? "text-blue-600 stroke-[2.25]" : "text-slate-400 group-hover:text-slate-600 group-hover:scale-105"
          )} />
          <span className={cn(isSidebarCollapsed ? "md:hidden" : "block", isActive ? "text-blue-900 font-bold tracking-tight" : "text-slate-700 font-medium")}>{item.label}</span>
        </div>
        {badgeCount > 0 && (
          <span className={cn(
            "flex items-center justify-center text-[10px] font-bold h-5 w-5 rounded-full shrink-0 transition-all",
            isActive
              ? "bg-blue-600 text-white shadow-xs ring-2 ring-blue-100"
              : "bg-slate-200 text-slate-700",
            isSidebarCollapsed && "md:absolute md:top-2 md:right-2 md:h-4 md:w-4 md:text-[9px]"
          )}>
            {badgeCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="h-dvh bg-[#f1f8fa] flex font-sans overflow-hidden">

      {/* Mobile Sidebar Overlay */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-gray-900/50 z-30 md:hidden backdrop-blur-sm"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

{/* Sidebar */}
       <aside className={cn(
         "bg-[#fbfcfd] border-r border-[#432dd7]/40 flex flex-col fixed h-full z-40 transition-all duration-300",
         isSidebarCollapsed ? "md:w-20" : "md:w-64",
         "w-64 md:translate-x-0",
         isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"
       )}>
         {/* Collapse toggle button (desktop only) */}
         <button
           onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
           className="hidden md:flex absolute -right-3 top-8 w-6 h-6 bg-white border border-gray-200 rounded-full items-center justify-center text-gray-500 hover:text-gray-700 hover:bg-gray-50 shadow-sm transition-colors z-20 cursor-pointer"
         >
           {isSidebarCollapsed ? (
             <ChevronRight className="w-3 h-3" />
           ) : (
             <ChevronLeft className="w-3 h-3" />
           )}
         </button>
         {/* Close button (mobile only) */}
         <button
           onClick={() => setIsMobileMenuOpen(false)}
           className="md:hidden absolute right-4 top-6 text-gray-400 hover:text-gray-600 focus:outline-none"
         >
           <X className="w-5 h-5" />
         </button>

         <div className={cn("flex flex-col transition-all", isSidebarCollapsed ? "md:items-center" : "gap-2")}>
           <div className="flex items-center gap-2 px-2 py-4 pl-6 text-[#155dfc]">
             <img
               src="https://res.cloudinary.com/dfkfysygf/image/upload/v1795005162/hostelrr_selected_logo_sgnck0.png"
               alt="Hostelrr Logo"
               className="w-10 h-10 shrink-0 rounded-lg object-cover"
             />
             <span className={cn("brand-gradient text-2xl font-extrabold tracking-[-0.04em] transition-opacity", isSidebarCollapsed ? "md:hidden" : "block")}>Hostelrr</span>
           </div>
           <div className={cn("mx-2 px-3 py-2.5 border border-gray-200 rounded-lg transition-opacity", isSidebarCollapsed ? "md:hidden" : "block", "md:hidden")}>
             <span className="text-base font-bold text-blue-900 block text-center truncate">
               {hostelDisplayName}
             </span>
           </div>
         </div>

         <nav className="flex-1 px-4 space-y-1 mt-4">
            {navItemsBeforePersonal.map(renderNavItem)}
           <div className="pt-1">
             <button type="button" onClick={() => setIsPersonalOpen(value => !value)} title={isSidebarCollapsed ? 'Personal' : undefined} className={cn("w-full flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm font-medium", activeTab === 'personal' ? "border-blue-100 bg-blue-50/70 text-blue-800" : "border-transparent text-slate-600 hover:bg-slate-100/70", isSidebarCollapsed && "md:justify-center")}>
               <span className="flex items-center gap-3"><UserRound className="h-5 w-5 text-slate-400"/><span className={cn(isSidebarCollapsed ? "md:hidden" : "")}>Personal</span></span>
               <ChevronDown className={cn("h-4 w-4 transition-transform", isPersonalOpen && "rotate-180", isSidebarCollapsed && "md:hidden")}/>
             </button>
             {isPersonalOpen && <div className={cn("mt-1 space-y-1", !isSidebarCollapsed && "ml-4 border-l border-slate-200 pl-2", isSidebarCollapsed && "md:mt-1")}>
               {[{id:'notes', label:'Notes', path:ROUTES.notes.path, icon:ROUTES.notes.icon!},{id:'expenses', label:'Expenses', path:ROUTES.expenses.path, icon:ROUTES.expenses.icon!}].map(item => {
                 const Icon = item.icon; const selected = location.pathname === item.path;
                 return <button key={item.id} type="button" onClick={() => { if (subscriptionReadOnly) promptSubscriptionRenewal(); else navigate(item.path); setIsMobileMenuOpen(false); }} title={isSidebarCollapsed ? item.label : undefined} className={cn("group relative flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-sm", isSidebarCollapsed && "md:justify-center", selected ? "border-blue-100 bg-blue-50 text-blue-800 font-semibold" : "border-transparent text-slate-600 hover:bg-slate-100/70")}><Icon className={cn("h-4 w-4 shrink-0",selected?"text-blue-600":"text-slate-400")}/><span className={cn(isSidebarCollapsed && "md:hidden")}>{item.label}</span></button>
               })}
             </div>}
           </div>
            {navItemsAfterPersonal.map(renderNavItem)}

{/* Help button — mobile sidebar only */}
          <button
            onClick={() => {
              openSupportModal();
              setIsMobileMenuOpen(false);
            }}
            className="md:hidden w-full flex items-center px-3 py-2.5 rounded-xl text-sm font-medium transition-colors text-gray-600 hover:bg-gray-50 hover:text-gray-900"
          >
            <div className="flex items-center gap-3">
              <HelpCircle className="w-5 h-5 shrink-0 text-gray-400" />
              <span>Help</span>
            </div>
          </button>
        </nav>

          {FLAGS.demoMode && (
            <div className="mx-4 mb-4 mt-2">
              {isSidebarCollapsed ? (
                <button
                  onClick={() => toggleDemoMode(!isDemoMode)}
                  title="Toggle Demo Mode"
                  className="w-full hidden md:flex justify-center items-center p-3 rounded-xl bg-indigo-50 text-indigo-600 hover:bg-indigo-100 transition-colors"
                >
                  <Activity className="w-5 h-5" />
                </button>
              ) : null}

              <label className={cn(
                "flex items-center justify-between p-3 bg-indigo-50 border border-indigo-100 rounded-xl cursor-pointer hover:bg-indigo-100/70 transition-colors",
                isSidebarCollapsed ? "md:hidden" : "flex"
              )}>
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-bold text-indigo-900">Demo Mode</span>
                </div>
                <div className={cn("relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none", isDemoMode ? "bg-indigo-600" : "bg-gray-300")}>
                  <span className="sr-only">Toggle Demo Mode</span>
                  <span aria-hidden="true" className={cn("pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white ring-0 transition duration-200 ease-in-out", isDemoMode ? "translate-x-2" : "-translate-x-2")} />
                </div>
                <input type="checkbox" className="sr-only" checked={isDemoMode} onChange={(e) => toggleDemoMode(e.target.checked)} />
              </label>
            </div>
          )}
        <div ref={profileMenuRef} className="p-4 border-t border-gray-100 relative">
          <AnimatePresence>
            {isProfileMenuOpen && (
              <motion.div
                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                className="absolute bottom-20 left-4 right-4 bg-white border border-gray-200 rounded-2xl shadow-xl z-50 overflow-hidden"
              >
                <button
                  onClick={async () => {
                    try {
                      await logoutCurrentSession();
                      toast.success('Logged out.');
                      navigate(ROUTES.login.path, { replace: true });
                    } catch (error) {
                      console.error('Could not clear the local authentication session:', error);
                      toast.error('Could not clear this device’s authentication session. Please try again.');
                    }
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-red-600 hover:bg-red-50 transition-colors font-semibold text-sm"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Logout</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <div
            onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
            className={cn(
              "flex items-center gap-3 px-2 py-2 rounded-xl bg-gray-50 border border-gray-100 cursor-pointer transition-all hover:bg-gray-100",
              isSidebarCollapsed && "md:justify-center md:px-0 md:bg-transparent md:border-transparent",
              isProfileMenuOpen && "bg-gray-100 ring-2 ring-gray-200/50"
            )}
          >
            <div className="w-9 h-9 flex items-center justify-center rounded-full bg-white border border-gray-200 text-gray-400 overflow-hidden shrink-0">
              <DefaultAvatar className="w-full h-full" />
            </div>
            <div className={cn("flex-1 min-w-0 transition-opacity", isSidebarCollapsed ? "md:hidden" : "block")}>
              <p className="text-sm font-medium text-gray-900 truncate">{ownerDisplayName}</p>
              <p className="text-xs text-gray-500 truncate">Owner</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className={cn("flex-1 flex flex-col overflow-hidden relative transition-all duration-300 w-full min-w-0", isSidebarCollapsed ? "md:ml-20" : "md:ml-64")}>
        {/* Top Navbar */}
        <header className="h-16 md:h-[72px] bg-[#fbfcfd]/95 backdrop-blur-md border-b border-slate-200/80 flex items-center justify-between gap-2 px-3 md:px-8 sticky top-0 z-20">
          <div className="flex items-center gap-2 md:gap-4 shrink-0">
            <button
              onClick={() => setIsMobileMenuOpen(true)}
              className="md:hidden p-2 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative hidden sm:flex items-center gap-2 py-1.5 px-4 overflow-hidden border border-gray-200 rounded-xl bg-gray-50/50 shadow-sm">
              <span className="font-semibold text-gray-800">{hostelDisplayName}</span>
              <BorderBeam size={200} duration={12} borderWidth={1} colorFrom="#3b82f6" colorTo="#6366f1" />
            </div>
          </div>

          <div className="flex flex-1 md:flex-none min-w-0 items-center justify-end gap-2 md:gap-6">
            <div className="relative z-50 min-w-0 flex-1 sm:flex-none">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Search residents and rooms"
                placeholder="Search residents or rooms"
                value={globalSearch}
                onChange={handleGlobalSearchChange}
                onFocus={() => { if(globalSearch) setIsSearchOpen(true) }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setGlobalSearch('');
                    setIsSearchOpen(false);
                    event.currentTarget.blur();
                  }
                }}
                className="h-11 w-full appearance-none rounded-xl border border-slate-200/90 bg-white pl-10 pr-10 text-sm font-medium text-slate-800 shadow-[0_1px_3px_rgba(15,23,42,0.06)] outline-none placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300 hover:shadow-[0_3px_10px_rgba(15,23,42,0.08)] focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 sm:w-72 md:w-96 [&::-webkit-search-cancel-button]:hidden"
              />
              {globalSearch ? (
                <button
                  type="button"
                  onClick={() => {
                    setGlobalSearch('');
                    setIsSearchOpen(false);
                  }}
                  className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}

              {/* Global Search Dropdown */}
              {isSearchOpen && globalSearch.trim().length > 0 && (
                <>
                  <div className="fixed inset-0 z-[-1]" onClick={() => setIsSearchOpen(false)}></div>
                  <div className="fixed left-3 right-3 top-16 max-h-[min(70dvh,400px)] overflow-y-auto bg-white shadow-xl border border-gray-100 rounded-2xl py-2 sm:absolute sm:left-auto sm:top-12 sm:right-0 sm:w-80">

                    {searchResults.residents.length === 0 && searchResults.rooms.length === 0 ? (
                      <div className="p-6 text-center text-gray-500 text-sm">
                        No results found for "{globalSearch}"
                      </div>
                    ) : (
                      <>
                        {searchResults.residents.length > 0 && (
                          <div className="px-3 pb-2 pt-1 mb-1 border-b border-gray-100">
                            <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider px-2 block mb-2">Residents</span>
                            {searchResults.residents.map(r => (
                              <button
                                key={r.id}
                                onClick={() => handleSelectResident(r.id)}
                                className="w-full text-left flex items-center justify-between p-2 hover:bg-gray-50 rounded-xl transition-colors cursor-pointer"
                              >
                                <div>
                                  <div className="text-sm font-medium text-gray-900">{r.name}</div>
                                  <div className="text-xs text-gray-500">{getNamesFromIds(floors, r.roomId, undefined).roomName}</div>
                                </div>
                                <Users className="w-4 h-4 text-gray-400" />
                              </button>
                            ))}
                          </div>
                        )}

                        {searchResults.rooms.length > 0 && (
                          <div className="px-3 py-1">
                            <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider px-2 block mb-2">Rooms</span>
                            {searchResults.rooms.map(room => (
                              <div
                                key={room.id}
                                className="w-full text-left p-2 hover:bg-gray-50 rounded-xl transition-colors cursor-pointer"
                                role="button"
                                tabIndex={0}
                                onClick={() => handleSelectRoom(room.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleSelectRoom(room.id);
                                  }
                                }}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div>
                                    <div className="text-sm font-medium text-gray-900">{room.number}</div>
                                    <div className="text-xs text-gray-500">{room.floorName}</div>
                                  </div>
                                  <BedDouble className="w-4 h-4 text-gray-400 shrink-0 mt-0.5" />
                                </div>

                                <div className="mt-2 space-y-1.5 border-t border-gray-100 pt-2">
                                  <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 px-1">Residents</div>
                                  {room.residents.length > 0 ? (
                                    room.residents.map((resident) => {
                                      const { bedName } = getNamesFromIds(floors, resident.roomId, resident.bedId);
                                      return (
                                        <button
                                          key={resident.id}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleSelectResident(resident.id);
                                          }}
                                          className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-blue-50 transition-colors"
                                        >
                                          <span className="text-xs font-medium text-gray-700 truncate">{resident.name}</span>
                                          <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider shrink-0 ml-2">{bedName ? `Bed ${bedName}` : 'Resident'}</span>
                                        </button>
                                      );
                                    })
                                  ) : (
                                    <div className="px-2 py-1 text-xs text-gray-400">No residents in this room</div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
            <button
              onClick={() => subscriptionReadOnly ? promptSubscriptionRenewal() : setIsQRModalOpen(true)}
              className="flex h-10 shrink-0 items-center gap-2 bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 text-indigo-700 px-2.5 sm:px-3 py-2 rounded-xl text-sm font-semibold transition-colors"
            >
              <QrCode className="w-4 h-4" />
              <span className="hidden sm:inline">Hostel QR</span>
            </button>
            {/* Notifications */}
            <button
              onClick={() => {
                if (subscriptionReadOnly) {
                  promptSubscriptionRenewal();
                } else {
                  navigate(ROUTES.dashboard.path, { state: { showActivity: true } });
                }
              }}
              className="flex h-10 shrink-0 items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-2 text-sm font-semibold text-blue-700 transition-colors relative hover:bg-blue-100"
            >
              <Bell className="w-4 h-4" />
              {unseenActivityCount > 0 && (
                <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold leading-none text-white">
                  {unseenActivityCount > 99 ? '99+' : unseenActivityCount}
                </span>
              )}
            </button>
            <button
              onClick={() => openSupportModal()}
              className="hidden md:flex h-10 shrink-0 items-center gap-2 bg-gray-50 border border-gray-200 hover:bg-gray-100 text-gray-700 px-2.5 sm:px-3 py-2 rounded-xl text-sm font-semibold transition-colors"
            >
              <HelpCircle className="w-4 h-4" />
              <span className="hidden sm:inline">Help</span>
            </button>
          </div>
        </header>

        {/* Page Content — rendered by React Router */}
        <div
          ref={scroller.containerRef}
          className="app-surface app-scroll-container flex-1 min-w-0 overflow-x-hidden overflow-y-auto overscroll-y-contain pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0"
        >
          <div ref={scroller.contentRef} className="relative min-h-full">
            {subscriptionReadOnly && !subscriptionManagementPage && (
              <div className="sticky top-0 z-10 flex flex-col gap-2 border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between sm:px-8">
                <span>Your subscription has expired. The dashboard is read-only.</span>
                <button onClick={() => navigate(ROUTES.subscription.path)} className="font-bold text-indigo-700 underline underline-offset-2">Review renewal options</button>
              </div>
            )}
            <div inert={subscriptionReadOnly && !subscriptionManagementPage ? true : undefined}>
              <ErrorBoundary>
                <Outlet />
              </ErrorBoundary>
            </div>
            {subscriptionReadOnly && !subscriptionManagementPage && (
              <button
                type="button"
                aria-label="Subscription expired. Open renewal options."
                onClick={promptSubscriptionRenewal}
                className="absolute inset-0 z-20 min-h-full w-full cursor-not-allowed bg-transparent"
              />
            )}
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white/95 px-1.5 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] shadow-[0_-10px_30px_rgba(15,23,42,0.08)] backdrop-blur md:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
          {navItems.filter((item) => item.id !== 'notes' && item.id !== 'subscription').map((item) => {
            const isHistorySlot = item.id === 'settings';
            const Icon = isHistorySlot ? History : item.icon;
            const paymentsView = (location.state as any)?.paymentsView;
            const isHistoryActive = isHistorySlot && location.pathname === ROUTES.payments.path && paymentsView === 'history';
            const isPaymentsActive = item.id === 'payments' && location.pathname === ROUTES.payments.path && paymentsView !== 'history';
            const isActive = isHistorySlot ? isHistoryActive : (item.id === 'payments' ? isPaymentsActive : activeTab === item.id);
            const badgeCount = item.id === 'dashboard'
              ? joinRequests.length
              : item.id === 'residents'
                ? vacatingSoonCount
                : item.id === 'payments'
                  ? dueTodayCount
                : 0;

            return (
              <button
                key={item.id}
                onClick={() => {
                  if (subscriptionReadOnly) {
                    promptSubscriptionRenewal();
                  } else if (isHistorySlot) {
                    navigate(ROUTES.payments.path, { state: { paymentsView: 'history' } });
                  } else if (item.id === 'payments') {
                    navigate(ROUTES.payments.path, { state: { paymentsView: 'payments' } });
                  } else {
                    navigate(TAB_TO_ROUTE[item.id] || ROUTES.dashboard.path);
                  }
                  setIsMobileMenuOpen(false);
                }}
                className={cn(
                  "relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[11px] font-semibold transition-all duration-150",
                  isActive
                    ? "bg-blue-50/80 text-blue-700 font-bold border border-blue-100 shadow-xs"
                    : "text-gray-500 hover:bg-gray-50 hover:text-gray-900 border border-transparent"
                )}
              >
                <Icon className={cn("h-5 w-5 shrink-0", isActive ? "text-blue-600" : "text-gray-400")} />
                <span className="max-w-full truncate leading-none">{isHistorySlot ? 'History' : item.label.replace(' & Beds', '')}</span>
                {badgeCount > 0 && (
                  <span className="absolute right-3 top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold leading-none text-white">
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <AddResidentModal
        isOpen={isAddResidentModalOpen}
        onClose={() => setIsAddResidentModalOpen(false)}
        reAddData={addResidentData}
      />
      <QRCodeModal
        isOpen={isQRModalOpen}
        onClose={() => setIsQRModalOpen(false)}
      />
      <ContactSupportModal
        isOpen={isSupportModalOpen}
        onClose={() => setIsSupportModalOpen(false)}
      />
      <SubscriptionAccessModal
        isOpen={isSubscriptionAccessModalOpen}
        onClose={() => setIsSubscriptionAccessModalOpen(false)}
        onRenew={() => {
          setIsSubscriptionAccessModalOpen(false);
          navigate(ROUTES.subscription.path);
        }}
        onHelp={() => {
          setIsSubscriptionAccessModalOpen(false);
          openSupportModal();
        }}
      />
      <SubscriptionAccessModal
        isOpen={isTrialEndingModalOpen}
        onClose={() => setIsTrialEndingModalOpen(false)}
        onRenew={() => {
          setIsTrialEndingModalOpen(false);
          navigate(ROUTES.subscription.path);
        }}
        onHelp={() => {
          setIsTrialEndingModalOpen(false);
          openSupportModal();
        }}
        variant="trial-ending"
        trialEndsAt={subscriptionOverview?.subscription?.trial_ends_at}
      />
      <Toaster position="top-right" richColors expand={true} visibleToasts={9} closeButton />
    </div>
  );
}
