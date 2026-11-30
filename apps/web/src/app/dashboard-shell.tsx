"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  Menu,
  X,
  LayoutDashboard,
  Building2,
  Settings,
  UserPlus,
  Radio,
  ShieldCheck,
  FileBarChart,
  FlaskConical,
  BrainCircuit,
  BarChart3,
  ChartNoAxesCombined,
  Users,
  ArrowUpRight,
  Store,
  ArrowLeftRight,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import NotificationCentre from './notification-centre';

export const dashboardNavigation: Record<string, { label: string; href: string }[]> = {
  SUPER_ADMIN: [
    { label: 'Overview', href: '/dashboard' },
    { label: 'Organisations', href: '/dashboard#organisations' },
    { label: 'Platform settings', href: '/dashboard/settings' },
    { label: 'Audit Logs', href: '/dashboard/activity' },
    { label: 'Onboarding', href: '/dashboard/onboarding' },
    { label: 'Streaming operations', href: '/dashboard/streaming' },
    { label: 'Detection Rules', href: '/dashboard/rules' },
    { label: 'Reports', href: '/dashboard/reports' },
    { label: 'Transaction Simulator', href: '/dashboard/transaction-simulator' },
    { label: 'ML Health', href: '/dashboard/ml-health' },
    { label: 'Transaction Channel Count', href: '/dashboard/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/dashboard/live-risk-distribution' },
  ],
  ADMIN: [
    { label: 'Overview', href: '/tenant' },
    { label: 'User management', href: '/tenant/users' },
    { label: 'Investigations', href: '/tenant/investigations' },
    { label: 'Escalations', href: '/tenant#escalations' },
    { label: 'Audit Logs', href: '/tenant/activity' },
    { label: 'Onboarding', href: '/tenant/onboarding' },
    { label: 'Merchants', href: '/tenant#merchants' },
    { label: 'Transactions', href: '/tenant#transaction-records' },
    { label: 'Live Transactions', href: '/tenant/live' },
    { label: 'Detection Rules', href: '/tenant/rules' },
    { label: 'Reports', href: '/tenant/reports' },
    { label: 'Transaction Simulator', href: '/tenant/transaction-simulator' },
    { label: 'ML Health', href: '/tenant/ml-health' },
    { label: 'Transaction Channel Count', href: '/tenant/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/tenant/live-risk-distribution' },
  ],
  ANALYST: [
    { label: 'Overview', href: '/analyst' },
    { label: 'Investigation queue', href: '/analyst#analyst-review-queue' },
    { label: 'Detection Rules', href: '/analyst/rules' },
    { label: 'Reports', href: '/analyst/reports' },
    { label: 'ML Health', href: '/analyst/ml-health' },
    { label: 'Transaction Channel Count', href: '/analyst/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/analyst/live-risk-distribution' },
  ],
  MERCHANT_OWNER: [
    { label: 'Overview', href: '/merchant' },
    { label: 'Transactions', href: '/merchant#transaction-records' },
    { label: 'Reports', href: '/merchant/reports' },
    { label: 'ML Health', href: '/merchant/ml-health' },
    { label: 'Transaction Channel Count', href: '/merchant/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/merchant/live-risk-distribution' },
  ],
  VIEWER: [
    { label: 'Overview', href: '/viewer' },
    { label: 'Transactions', href: '/viewer#transaction-records' },
    { label: 'Detection Rules', href: '/viewer/rules' },
    { label: 'Reports', href: '/viewer/reports' },
    { label: 'ML Health', href: '/viewer/ml-health' },
    { label: 'Transaction Channel Count', href: '/viewer/transaction-channel-count' },
    { label: 'Live Risk Distribution', href: '/viewer/live-risk-distribution' },
  ],
};

const navigationIcons = {
  Overview: LayoutDashboard,
  Organisations: Building2,
  'Platform settings': Settings,
  'Audit Logs': Activity,
  Onboarding: UserPlus,
  'Streaming operations': Radio,
  'Detection Rules': ShieldCheck,
  Reports: FileBarChart,
  'Transaction Simulator': FlaskConical,
  'ML Health': BrainCircuit,
  'Transaction Channel Count': BarChart3,
  'Live Risk Distribution': ChartNoAxesCombined,
  'User management': Users,
  Investigations: ListChecks,
  Escalations: ArrowUpRight,
  Merchants: Store,
  Transactions: ArrowLeftRight,
  'Live Transactions': Radio,
  'Investigation queue': ListChecks,
};

export default function DashboardShell({
  role,
  children,
}: {
  role: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [hash, setHash] = useState('');
  const [collapsed, setCollapsed] = useState(false);

  const drawer = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);

  const items = dashboardNavigation[role] ?? [];

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(
        'fraudsentinel.sidebar.collapsed'
      );

      if (saved === 'true' || saved === 'false') {
        setCollapsed(saved === 'true');
      }
    } catch {
      // Navigation remains usable when storage is unavailable.
    }
  }, []);

  function toggleSidebar() {
    const next = !collapsed;

    setCollapsed(next);

    try {
      window.localStorage.setItem(
        'fraudsentinel.sidebar.collapsed',
        String(next)
      );
    } catch {
      // The current session remains functional without storage.
    }
  }

  useEffect(() => {
    const update = () => setHash(window.location.hash);

    update();

    window.addEventListener('hashchange', update);
    window.addEventListener('popstate', update);

    return () => {
      window.removeEventListener('hashchange', update);
      window.removeEventListener('popstate', update);
    };
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');

    const close = () => {
      if (desktop.matches) setOpen(false);
    };

    desktop.addEventListener('change', close);

    return () => desktop.removeEventListener('change', close);
  }, []);

  useEffect(() => {
    if (!open) return;

    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    drawer.current?.querySelector<HTMLElement>('button, a')?.focus();

    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        menu.current?.focus();
      }

      if (event.key !== 'Tab') return;

      const nodes =
        drawer.current?.querySelectorAll<HTMLElement>('button, a[href]');

      if (!nodes?.length) return;

      const first = nodes[0];
      const last = nodes[nodes.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', key);

    return () => {
      document.body.style.overflow = original;
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  function links(compact = false) {
    return (
      <nav
        aria-label="Dashboard navigation"
        className={compact ? "space-y-2 p-2" : "space-y-2 p-4"}
      >
        {items.map(item => {
          const NavigationIcon =
            navigationIcons[item.label as keyof typeof navigationIcons] ??
            LayoutDashboard;
          const [path, anchor] = item.href.split('#');

          const active =
            pathname === path &&
            (anchor ? hash === '#' + anchor : !hash);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
              title={compact ? item.label : undefined}
              className={
                'flex items-center rounded-lg py-3 text-sm focus-visible:outline-2 focus-visible:outline-blue-300 ' +
                (compact ? 'justify-center px-2 ' : 'gap-3 px-4 ') +
                (active
                  ? 'bg-blue-500/15 text-blue-300'
                  : 'text-slate-300 hover:bg-white/5')
              }
              onClick={event => {
                if (
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey ||
                  event.altKey
                ) {
                  return;
                }

                setOpen(false);

                if (pathname === path) {
                  event.preventDefault();

                  const nextHash = anchor ? '#' + anchor : '';

                  if (window.location.hash !== nextHash) {
                    window.history.pushState(null, '', item.href);
                  }

                  setHash(nextHash);

                  if (anchor) {
                    const target = document.getElementById(anchor);

                    target?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });

                    if (target) {
                      target.tabIndex = -1;
                      target.focus({ preventScroll: true });
                    }
                  } else {
                    window.scrollTo({
                      top: 0,
                      behavior: 'smooth',
                    });
                  }
                }
              }}
            >
              <NavigationIcon
                aria-hidden="true"
                size={18}
                className="shrink-0"
              />
              <span className={compact ? 'sr-only' : undefined}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </nav>
    );
  }

  const brand = (
    <div className="border-b border-white/10 p-6">
      <p className="font-bold">FraudSentinel</p>
      <p className="mt-1 text-xs text-slate-400">
        {role.replaceAll('_', ' ')}
      </p>
    </div>
  );

  return (
    <div className="min-h-screen min-w-0 bg-[#080d18] text-white">
      <aside
        id="desktop-dashboard-navigation"
        className={
          'fixed inset-y-0 left-0 z-40 hidden overflow-y-auto overflow-x-hidden border-r border-white/10 bg-[#0c1424] lg:block transition-[width] duration-200 motion-reduce:transition-none ' +
          (collapsed ? 'w-[72px]' : 'w-64')
        }
      >
        {collapsed ? (
          <div className="flex justify-center border-b border-white/10 py-6">
            <span className="font-bold" aria-label="FraudSentinel">
              FS
            </span>
          </div>
        ) : brand}

        <div className={
          'flex px-3 pt-3 ' +
          (collapsed ? 'justify-center' : 'justify-end')
        }>
          <button
            type="button"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-controls="desktop-dashboard-navigation"
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
            className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-300"
          >
            {collapsed ? (
              <PanelLeftOpen size={20} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={20} aria-hidden="true" />
            )}
          </button>
        </div>

        {links(collapsed)}
      </aside>

      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/10 bg-[#0c1424] p-3 lg:hidden">
        <button
          ref={menu}
          aria-label="Open navigation"
          aria-controls="mobile-dashboard-navigation"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <Menu />
        </button>

        <span>FraudSentinel</span>
      </header>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/60 lg:hidden"
          onClick={() => {
            setOpen(false);
            menu.current?.focus();
          }}
        >
          <aside
            ref={drawer}
            id="mobile-dashboard-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Dashboard navigation"
            className="h-dvh w-64 max-w-[85vw] overflow-y-auto bg-[#0c1424]"
            onClick={event => event.stopPropagation()}
          >
            <button
              className="m-4"
              aria-label="Close navigation"
              onClick={() => {
                setOpen(false);
                menu.current?.focus();
              }}
            >
              <X />
            </button>

            {brand}
            {links()}
          </aside>
        </div>
      )}

      <div className={
        'min-w-0 transition-[padding-left] duration-200 motion-reduce:transition-none ' +
        (collapsed ? 'lg:pl-[72px]' : 'lg:pl-64')
      }>
        {(role === 'ADMIN' || role === 'ANALYST') && (
          <div className="flex justify-end border-b border-white/10 bg-[#0c1424] p-3">
            <NotificationCentre role={role} />
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
