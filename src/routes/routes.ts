import { LucideIcon, LayoutDashboard, BedDouble, Users, IndianRupee, Settings, StickyNote, CreditCard, Wallet } from 'lucide-react';

// Route metadata with path + label
export interface RouteConfig {
  path: string;
  label: string;
  icon?: LucideIcon;
}

export const ROUTES = {
  home: { path: '/', label: 'Home' },
  dashboard: { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  rooms: { path: '/rooms', label: 'Rooms & Beds', icon: BedDouble },
  residents: { path: '/residents', label: 'Residents', icon: Users },
  payments: { path: '/payments', label: 'Payments', icon: IndianRupee },
  subscription: { path: '/subscription', label: 'Subscription', icon: CreditCard },
  settings: { path: '/settings', label: 'Settings', icon: Settings },
  notes: { path: '/notes', label: 'Notes', icon: StickyNote },
  expenses: { path: '/expenses', label: 'Expenses', icon: Wallet },
  monthlyOverview: { path: '/monthly-overview', label: 'Monthly Overview' },
  adminSubscriptions: { path: '/admin/subscriptions', label: 'Subscription Admin' },
  login: { path: '/login', label: 'Log In' },
  signup: { path: '/signup', label: 'Sign Up' },
  onboarding: { path: '/onboarding', label: 'Onboarding' },
  join: { path: '/join', label: 'Join' }, // used as prefix: /join/:slug
} as const;
// Route keys that have icons (for sidebar use)
export type SidebarRouteKey = 'dashboard' | 'rooms' | 'residents' | 'payments' | 'subscription' | 'settings';

// Sidebar navigation items in display order
export const SIDEBAR_NAV_ITEMS: { routeKey: SidebarRouteKey; tabId: string }[] = [
  { routeKey: 'dashboard', tabId: 'dashboard' },
  { routeKey: 'rooms', tabId: 'building' },
  { routeKey: 'residents', tabId: 'residents' },
  { routeKey: 'payments', tabId: 'payments' },
  { routeKey: 'subscription', tabId: 'subscription' },
  { routeKey: 'settings', tabId: 'settings' },
];

// Map internal tab IDs (used in sidebar) to route paths
export const TAB_TO_ROUTE: Record<string, string> = {
  dashboard: ROUTES.dashboard.path,
  building: ROUTES.rooms.path,
  residents: ROUTES.residents.path,
  payments: ROUTES.payments.path,
  subscription: ROUTES.subscription.path,
  expenses: ROUTES.expenses.path,
  settings: ROUTES.settings.path,
};

// Map route paths back to tab IDs (for sidebar active state)
export const ROUTE_TO_TAB: Record<string, string> = {
  [ROUTES.dashboard.path]: 'dashboard',
  [ROUTES.rooms.path]: 'building',
  [ROUTES.residents.path]: 'residents',
  [ROUTES.payments.path]: 'payments',
  [ROUTES.subscription.path]: 'subscription',
  [ROUTES.notes.path]: 'personal',
  [ROUTES.expenses.path]: 'personal',
  [ROUTES.settings.path]: 'settings',
};
