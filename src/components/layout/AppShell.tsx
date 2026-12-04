import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  Bell,
  Bot,
  Box,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  CloudDownload,
  CloudUpload,
  Database,
  FileSpreadsheet,
  FolderUp,
  LayoutDashboard,
  LogOut,
  Maximize2,
  Menu,
  Minimize2,
  Package,
  Presentation,
  RotateCcw,
  Search,
  Settings,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useSupplyHub } from '../../context/SupplyHubContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import type { UserRole } from '../../types';
import { formatDateTimeIndo, getRoleLabel, getStageLabel } from '../../utils/format';
import { evaluatePkkExpiry } from '../../utils/pkkExpiry';
import { AppearanceControls } from '../common/AppearanceControls';
import { AjiuLogoBadge, HseLogoBadge } from '../common/BrandEmblems';

interface NavEntry {
  to: string;
  matchPaths: string[];
  label: string;
  labelEn: string;
  subtitle?: string;
  subtitleEn?: string;
  icon: React.FC<{ className?: string }>;
  roles?: UserRole[];
  badgeKey?: 'requests' | 'signatures' | 'pkk';
}

const NAV_ITEMS: NavEntry[] = [
  {
    to: '/app/dashboard',
    matchPaths: ['/app/dashboard'],
    label: 'Dashboard',
    labelEn: 'Dashboard',
    icon: LayoutDashboard,
  },
  {
    to: '/app/executive-briefing',
    matchPaths: ['/app/executive-briefing'],
    label: 'Report to Management',
    labelEn: 'Report to Management',
    icon: Presentation,
  },
  {
    to: '/app/items',
    matchPaths: ['/app/items', '/app/transactions', '/app/opname'],
    label: 'Stok & Inventori',
    labelEn: 'Stock & Inventory',
    subtitle: 'Master · Transaksi · Opname',
    subtitleEn: 'Master · Transactions · Opname',
    icon: Package,
    roles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
  },
  {
    to: '/app/inventory',
    matchPaths: ['/app/inventory', '/app/pkk-medicines'],
    label: 'Aset & Obat PKK',
    labelEn: 'Assets & PKK Meds',
    subtitle: 'Inventaris · Klinik PKK',
    subtitleEn: 'Overhead · PKK Clinic',
    icon: Box,
    roles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
    badgeKey: 'pkk',
  },
  {
    to: '/app/requests',
    matchPaths: ['/app/requests', '/app/forecast'],
    label: 'Pengambilan & Forecast',
    labelEn: 'Requests & Forecast',
    subtitle: 'Approval · Rolling GA',
    subtitleEn: 'Approval · GA Forecast',
    icon: ClipboardList,
    roles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
    badgeKey: 'requests',
  },
  {
    to: '/app/reports',
    matchPaths: ['/app/reports', '/app/signatures'],
    label: 'Laporan & Pengesahan',
    labelEn: 'Reports & Approvals',
    subtitle: 'Laporan A3 · TTD Digital',
    subtitleEn: 'A3 Reports · Signatures',
    icon: FileSpreadsheet,
    badgeKey: 'signatures',
  },
  {
    to: '/app/documents',
    matchPaths: ['/app/documents'],
    label: 'Arsip Dokumen',
    labelEn: 'Document Archive',
    icon: FolderUp,
    roles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
  },
  {
    to: '/app/assistant',
    matchPaths: ['/app/assistant'],
    label: 'HR Assistant',
    labelEn: 'HR Assistant',
    icon: Bot,
    roles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
  },
  {
    to: '/app/settings',
    matchPaths: ['/app/settings', '/app/audit'],
    label: 'Pengaturan & Audit',
    labelEn: 'Settings & Audit',
    subtitle: 'Sistem · Akun · Audit Log',
    subtitleEn: 'System · Users · Audit Log',
    icon: Settings,
    roles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
  },
];

export const AppShell: React.FC = () => {
  const {
    user,
    isSuperAdmin,
    canEditOperational,
    logout,
    isTimeoutWarningOpen,
    remainingTimeoutSeconds,
    sessionTimeoutMinutes,
    extendSession,
  } = useAuth();
  const {
    store,
    isSupabaseConnected,
    supabaseHost,
    syncStatus,
    lastHealthReport,
    testSupabaseConnection,
    syncAllToSupabase,
    refreshFromSupabase,
    markNotificationRead,
    markAllNotificationsRead,
    resetDemoData,
  } = useSupplyHub();
  const { activePreset } = useTheme();
  const { tr, language } = useLanguage();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isFullscreenMode, setIsFullscreenMode] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dbMenuOpen, setDbMenuOpen] = useState(false);
  const [dbBusy, setDbBusy] = useState<'test' | 'pull' | 'push' | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const nativeFsEnteredRef = React.useRef(false);

  const getNativeFullscreenElement = (): Element | null => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      msFullscreenElement?: Element | null;
    };
    return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null;
  };

  const toggleFullscreenMode = async () => {
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void> | void;
      msExitFullscreen?: () => Promise<void> | void;
    };
    const rootEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      msRequestFullscreen?: () => Promise<void> | void;
    };

    if (!isFullscreenMode) {
      setIsFullscreenMode(true);
      setMobileOpen(false);
      setDbMenuOpen(false);
      setNotifOpen(false);
      setProfileOpen(false);
      try {
        if (!getNativeFullscreenElement()) {
          if (rootEl.requestFullscreen) {
            await rootEl.requestFullscreen();
            nativeFsEnteredRef.current = true;
          } else if (rootEl.webkitRequestFullscreen) {
            await rootEl.webkitRequestFullscreen();
            nativeFsEnteredRef.current = true;
          } else if (rootEl.msRequestFullscreen) {
            await rootEl.msRequestFullscreen();
            nativeFsEnteredRef.current = true;
          }
        }
      } catch {
        // Fallback smoothly to full-viewport workspace expansion when browser/iframe blocks native Fullscreen API
        nativeFsEnteredRef.current = false;
      }
    } else {
      setIsFullscreenMode(false);
      nativeFsEnteredRef.current = false;
      try {
        if (getNativeFullscreenElement()) {
          if (doc.exitFullscreen) {
            await doc.exitFullscreen();
          } else if (doc.webkitExitFullscreen) {
            await doc.webkitExitFullscreen();
          } else if (doc.msExitFullscreen) {
            await doc.msExitFullscreen();
          }
        }
      } catch {
        // Ignore browser exit errors
      }
    }
  };

  // Sync UI state when user exits native browser fullscreen (e.g. via Esc or F11)
  useEffect(() => {
    const handleFsChange = () => {
      const activeNative = Boolean(getNativeFullscreenElement());
      if (activeNative) {
        nativeFsEnteredRef.current = true;
        setIsFullscreenMode(true);
      } else if (nativeFsEnteredRef.current) {
        nativeFsEnteredRef.current = false;
        setIsFullscreenMode(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  // Redirect if not logged in
  useEffect(() => {
    if (!user) {
      navigate('/login', { replace: true });
    }
  }, [user, navigate]);

  // Ctrl+K global shortcut & Escape handler
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        if (searchOpen || dbMenuOpen || notifOpen || profileOpen || mobileOpen) {
          setSearchOpen(false);
          setDbMenuOpen(false);
          setNotifOpen(false);
          setProfileOpen(false);
          setMobileOpen(false);
        } else if (isFullscreenMode && !getNativeFullscreenElement()) {
          setIsFullscreenMode(false);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [searchOpen, dbMenuOpen, notifOpen, profileOpen, mobileOpen, isFullscreenMode]);

  const visibleNav = useMemo(() => {
    if (!user) return [];
    return NAV_ITEMS.filter((item) => !item.roles || item.roles.includes(user.role));
  }, [user]);

  const userNotifications = useMemo(() => {
    if (!user) return [];
    return store.notifications.filter(
      (n) =>
        (!n.targetUserId && !n.targetRoles) ||
        n.targetUserId === user.id ||
        (n.targetRoles && n.targetRoles.includes(user.role))
    );
  }, [store.notifications, user]);

  const unreadCount = userNotifications.filter((n) => !n.read).length;

  const globalResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activePkk = (store.pkkMedicines || []).filter((m) => !m.archived);
    if (!q) {
      return {
        items: store.items.filter((i) => !i.archived).slice(0, 4),
        pkkMedicines: activePkk.slice(0, 3),
        reports: store.reports.slice(0, 3),
        inventories: store.inventories.slice(0, 3),
      };
    }
    return {
      items: store.items
        .filter(
          (i) =>
            !i.archived &&
            (i.itemName.toLowerCase().includes(q) ||
              i.codeItem.toLowerCase().includes(q) ||
              i.kategori.toLowerCase().includes(q) ||
              i.location.toLowerCase().includes(q))
        )
        .slice(0, 6),
      pkkMedicines: activePkk
        .filter(
          (m) =>
            m.namaObat.toLowerCase().includes(q) ||
            m.codeObat.toLowerCase().includes(q) ||
            (m.expiredLabel || '').toLowerCase().includes(q)
        )
        .slice(0, 5),
      reports: store.reports
        .filter(
          (r) =>
            r.title.toLowerCase().includes(q) ||
            r.documentId.toLowerCase().includes(q) ||
            r.periodLabel.toLowerCase().includes(q)
        )
        .slice(0, 4),
      inventories: store.inventories
        .filter(
          (inv) =>
            inv.itemName.toLowerCase().includes(q) ||
            inv.partId.toLowerCase().includes(q)
        )
        .slice(0, 4),
    };
  }, [searchQuery, store.inventories, store.items, store.pkkMedicines, store.reports]);

  const navBadges = useMemo(() => {
    const requests = (store.itemRequests || []).filter((r) => r.status === 'MENUNGGU').length;
    const pkk = (store.pkkMedicines || []).filter((m) => {
      if (m.archived || !m.expiredDate) return false;
      const ev = evaluatePkkExpiry(m.expiredDate);
      return ev.level === 'EXPIRED' || ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M';
    }).length;
    let signatures = 0;
    if (user) {
      store.reports
        .filter((r) => !r.locked)
        .forEach((rep) => {
          const dilGroup = rep.signatureGroups.find((g) => g.stage === 'DILAPORKAN');
          const dicGroup = rep.signatureGroups.find((g) => g.stage === 'DICHECK');
          const dilDone = !dilGroup || dilGroup.slots.every((s) => s.status === 'SIGNED');
          const dicDone = !dicGroup || dicGroup.slots.every((s) => s.status === 'SIGNED');
          rep.signatureGroups.forEach((g) => {
            const ready =
              g.stage === 'DILAPORKAN' ||
              (g.stage === 'DICHECK' && dilDone) ||
              (g.stage === 'MENGETAHUI' && dilDone && dicDone);
            if (!ready) return;
            g.slots.forEach((s) => {
              if (s.status === 'PENDING' && (isSuperAdmin || s.allowedUserId === user.id)) {
                signatures += 1;
              }
            });
          });
        });
    }
    return { requests, signatures, pkk };
  }, [isSuperAdmin, store.itemRequests, store.pkkMedicines, store.reports, user]);

  if (!user) return null;

  const isNavItemActive = (item: NavEntry) =>
    item.matchPaths.some(
      (p) => location.pathname === p || location.pathname.startsWith(`${p}/`)
    );

  const activeNav = NAV_ITEMS.find(isNavItemActive);

  const handleResetDemo = () => {
    resetDemoData(user);
    setProfileOpen(false);
    toast(
      tr('Data demo berhasil dipulihkan', 'Demo data restored'),
      'success',
      tr(
        'Seluruh data kembali ke kondisi awal PDF September 2026.',
        'All records have been reset to the initial September 2026 baseline.'
      )
    );
  };

  const handleQuickDbTest = async () => {
    setDbBusy('test');
    const report = await testSupabaseConnection();
    setDbBusy(null);
    if (report.connected && report.canWrite && report.summary.tablesOk === report.summary.tablesTotal) {
      toast(
        tr('Koneksi Supabase aktif & normal', 'Supabase connection healthy'),
        'success',
        tr(
          `${report.summary.tablesOk}/${report.summary.tablesTotal} tabel · ${report.summary.bucketsOk}/${report.summary.bucketsTotal} bucket · Write OK (${report.latencyMs} ms)`,
          `${report.summary.tablesOk}/${report.summary.tablesTotal} tables · ${report.summary.bucketsOk}/${report.summary.bucketsTotal} buckets · Write OK (${report.latencyMs} ms)`
        )
      );
    } else {
      toast(
        tr('Koneksi Supabase bermasalah', 'Supabase connection issue'),
        'error',
        report.writeError ||
          tr(
            `${report.summary.tablesOk}/${report.summary.tablesTotal} tabel terbaca.`,
            `${report.summary.tablesOk}/${report.summary.tablesTotal} tables reachable.`
          )
      );
    }
  };

  const handleQuickDbPull = async () => {
    setDbBusy('pull');
    const ok = await refreshFromSupabase();
    setDbBusy(null);
    if (ok) {
      toast(
        tr('Pull database berhasil', 'Database pull succeeded'),
        'success',
        tr('Data terbaru dari Supabase telah dimuat.', 'Latest records from Supabase loaded.')
      );
    } else {
      toast(tr('Gagal menarik data dari Supabase', 'Failed to pull data from Supabase'), 'error');
    }
  };

  const handleQuickDbPush = async () => {
    setDbBusy('push');
    const res = await syncAllToSupabase();
    setDbBusy(null);
    if (res.ok) {
      toast(
        tr('Push ke database berhasil', 'Database push succeeded'),
        'success',
        tr(
          'Seluruh data, foto & dokumen telah tersimpan ke Supabase.',
          'All records, photos & documents have been pushed to Supabase.'
        )
      );
    } else {
      toast(tr('Gagal mengirim data ke Supabase', 'Failed to push data to Supabase'), 'error', res.error);
    }
  };

  const dbDotClass = !isSupabaseConnected
    ? 'bg-amber-500'
    : syncStatus.state === 'error'
    ? 'bg-red-500'
    : syncStatus.state === 'syncing' || dbBusy !== null
    ? 'bg-sky-500 animate-pulse'
    : 'bg-emerald-500';

  const dbLabelShort = !isSupabaseConnected
    ? tr('Lokal', 'Local')
    : syncStatus.state === 'error'
    ? tr('DB Error', 'DB Error')
    : syncStatus.state === 'syncing' || dbBusy !== null
    ? tr('Sync...', 'Syncing...')
    : tr('DB Aktif', 'DB Live');

  return (
    <div className="min-h-screen flex bg-theme-canvas text-[#1F2328] dark:text-[#F1F3F5] transition-colors duration-300">
      {/* Mobile / Fullscreen Drawer Backdrop */}
      {mobileOpen && (
        <div
          className={`no-print fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] ${
            isFullscreenMode ? '' : 'xl:hidden'
          }`}
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`no-print fixed top-0 left-0 z-50 h-screen flex flex-col border-r border-neutral-200/80 dark:border-neutral-800 bg-white/95 dark:bg-[#171A1F]/95 backdrop-blur-md transition-all duration-200 shrink-0 ${
          collapsed && !isFullscreenMode ? 'w-[76px]' : 'w-[252px]'
        } ${
          isFullscreenMode
            ? mobileOpen
              ? 'translate-x-0 shadow-2xl'
              : '-translate-x-full'
            : `xl:sticky ${mobileOpen ? 'translate-x-0' : '-translate-x-full xl:translate-x-0'}`
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-neutral-200/70 dark:border-neutral-800 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/app/dashboard')}
            className="flex items-center gap-2.5 min-w-0 text-left"
          >
            <img
              src={store.settings.logoUrl}
              alt="Logo Ajinomoto"
              className="h-8 w-8 object-contain shrink-0 rounded-lg bg-white p-0.5"
            />
            {(!collapsed || isFullscreenMode) && (
              <span className="font-display font-bold text-base tracking-tight truncate">
                HR SupplyHub
              </span>
            )}
          </button>
          {!isFullscreenMode && (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden xl:inline-flex p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              aria-label={collapsed ? tr('Perluas sidebar', 'Expand sidebar') : tr('Ciutkan sidebar', 'Collapse sidebar')}
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className={`${isFullscreenMode ? 'inline-flex' : 'xl:hidden'} p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer`}
            aria-label={tr('Tutup menu', 'Close menu')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const navLabel = tr(item.label, item.labelEn);
            const navSub = item.subtitle ? tr(item.subtitle, item.subtitleEn || item.subtitle) : '';
            const showCollapsed = collapsed && !isFullscreenMode;
            const active = isNavItemActive(item);
            const badgeCount = item.badgeKey ? navBadges[item.badgeKey] : 0;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                title={showCollapsed ? navLabel : undefined}
                className={`relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-theme-primary text-white shadow-sm'
                    : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800/80'
                } ${showCollapsed ? 'justify-center px-2' : ''}`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {!showCollapsed && (
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold leading-tight">{navLabel}</div>
                    {navSub && (
                      <div
                        className={`text-[10px] truncate mt-0.5 ${
                          active ? 'text-white/80' : 'text-neutral-400 dark:text-neutral-500'
                        }`}
                      >
                        {navSub}
                      </div>
                    )}
                  </div>
                )}
                {badgeCount > 0 &&
                  (showCollapsed ? (
                    <span
                      className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                        item.badgeKey === 'pkk' ? 'bg-red-500' : 'bg-amber-500'
                      }`}
                    />
                  ) : (
                    <span
                      className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md text-[10px] font-bold font-mono-num shrink-0 ${
                        active
                          ? 'bg-white/20 text-white'
                          : item.badgeKey === 'pkk'
                          ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  ))}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-neutral-200/70 dark:border-neutral-800">
          <div
            className={`flex items-center gap-2.5 p-2 rounded-xl bg-neutral-100/80 dark:bg-neutral-800/60 ${
              collapsed && !isFullscreenMode ? 'justify-center' : ''
            }`}
          >
            <div
              className="w-8 h-8 rounded-lg text-white flex items-center justify-center text-xs font-bold shrink-0"
              style={{ backgroundColor: activePreset.primary }}
            >
              {user.avatarInitials}
            </div>
            {(!collapsed || isFullscreenMode) && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold truncate">{user.name}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {user.jabatan}
                </p>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-x-clip print:overflow-visible">
        {/* Topbar */}
        <header className="no-print sticky top-0 z-30 h-16 px-3 sm:px-6 border-b border-neutral-200/80 dark:border-neutral-800 glass-surface flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className={`${
                isFullscreenMode ? 'inline-flex' : 'xl:hidden inline-flex'
              } items-center justify-center w-9 h-9 rounded-xl border border-neutral-200/90 dark:border-neutral-700 bg-white/85 dark:bg-[#171A1F] hover:border-theme-primary hover:text-theme-primary transition-colors cursor-pointer shrink-0`}
              aria-label={tr('Buka navigasi', 'Open navigation')}
              title={tr('Buka menu navigasi tab', 'Open tab navigation menu')}
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 hidden sm:block truncate">
                HR Dept. · PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory
              </div>
              <h1 className="text-sm sm:text-base font-bold truncate font-display">
                {activeNav ? tr(activeNav.label, activeNav.labelEn) : 'HR SupplyHub'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="hidden 2xl:flex items-center gap-1.5 pr-1">
              <AjiuLogoBadge size="sm" />
              <HseLogoBadge size="sm" />
            </div>

            {/* Global Search Trigger */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 h-9 px-2.5 sm:px-3 rounded-xl border border-neutral-200/90 dark:border-neutral-700 bg-white/85 dark:bg-[#171A1F] text-xs text-neutral-500 hover:border-neutral-300 dark:hover:border-neutral-600 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Search className="w-4 h-4 text-neutral-400 shrink-0" />
              <span className="hidden lg:inline">
                {tr('Cari item, kode, laporan...', 'Search items, codes, reports...')}
              </span>
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-mono-num">
                Ctrl+K
              </kbd>
            </button>

            <span className="hidden md:block h-5 w-px bg-neutral-200/90 dark:bg-neutral-800 mx-0.5" />

            {/* Theme Palette, Language & Dark Mode Controls */}
            <AppearanceControls compact />

            {/* Universal Dashboard Full Screen Toggle (Works Across All Tabs) */}
            <button
              type="button"
              onClick={toggleFullscreenMode}
              aria-label={
                isFullscreenMode
                  ? tr('Keluar dari mode layar penuh', 'Exit full screen mode')
                  : tr('Aktifkan mode layar penuh untuk semua tab', 'Enable full screen mode for all tabs')
              }
              title={
                isFullscreenMode
                  ? tr('Keluar Layar Penuh (Esc)', 'Exit Full Screen (Esc)')
                  : tr('Mode Layar Penuh (Berfungsi di Semua Tab)', 'Full Screen Mode (Works on All Tabs)')
              }
              className={`inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border text-[11px] font-semibold transition-all duration-200 cursor-pointer shrink-0 whitespace-nowrap ${
                isFullscreenMode
                  ? 'px-3 bg-theme-primary bg-theme-primary-hover text-white border-transparent shadow-sm'
                  : 'w-9 2xl:w-auto 2xl:px-3 border-neutral-200/90 dark:border-neutral-700 bg-white/85 dark:bg-[#171A1F] text-neutral-700 dark:text-neutral-200 hover:border-theme-primary hover:text-theme-primary hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              {isFullscreenMode ? (
                <>
                  <Minimize2 className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">
                    {tr('Keluar Full Screen', 'Exit Full Screen')}
                  </span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-4 h-4 shrink-0" />
                  <span className="hidden 2xl:inline">
                    {tr('Full Screen', 'Full Screen')}
                  </span>
                </>
              )}
            </button>

            <span className="hidden sm:block h-5 w-px bg-neutral-200/90 dark:bg-neutral-800 mx-0.5" />

            {/* Database Connection Icon & Quick Control Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen((v) => !v);
                  setNotifOpen(false);
                  setProfileOpen(false);
                }}
                aria-label={tr('Kontrol Koneksi Database Supabase', 'Supabase Database Connection Control')}
                title={
                  isSupabaseConnected
                    ? tr(
                        `Terhubung ke Supabase (${supabaseHost}) — klik untuk kontrol database`,
                        `Connected to Supabase (${supabaseHost}) — click for database controls`
                      )
                    : tr('Mode Penyimpanan Lokal — klik untuk detail', 'Local Storage Mode — click for details')
                }
                className="relative flex items-center gap-1.5 h-9 px-2.5 rounded-xl border border-neutral-200/90 dark:border-neutral-700 bg-white/85 dark:bg-[#171A1F] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
              >
                <span className="relative inline-flex">
                  <Database
                    className={`w-4 h-4 ${
                      !isSupabaseConnected
                        ? 'text-amber-600 dark:text-amber-400'
                        : syncStatus.state === 'error'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  />
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white dark:ring-[#171A1F] ${dbDotClass}`}
                  />
                </span>
                <span className="hidden md:inline text-[11px] font-semibold whitespace-nowrap">
                  {dbLabelShort}
                </span>
              </button>

              {dbMenuOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-bold">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dbDotClass}`} />
                        <span className="truncate">
                          {isSupabaseConnected
                            ? syncStatus.state === 'error'
                              ? tr('Koneksi Supabase Bermasalah', 'Supabase Sync Error')
                              : tr('Terhubung ke Supabase', 'Connected to Supabase')
                            : tr('Mode Lokal (Offline)', 'Local Mode (Offline)')}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono-num truncate mt-0.5">
                        {isSupabaseConnected
                          ? supabaseHost
                          : tr('Env Supabase belum dikonfigurasi', 'Supabase env not configured')}
                      </div>
                    </div>
                    {lastHealthReport && (
                      <span className="text-[10px] font-mono-num font-semibold text-neutral-500 shrink-0">
                        {lastHealthReport.latencyMs} ms
                      </span>
                    )}
                  </div>

                  <div className="p-3 space-y-2.5 text-xs">
                    {lastHealthReport && (
                      <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/70 border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          {lastHealthReport.connected && lastHealthReport.canWrite ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          )}
                          {lastHealthReport.summary.tablesOk}/{lastHealthReport.summary.tablesTotal}{' '}
                          {tr('tabel', 'tables')} · {lastHealthReport.summary.bucketsOk}/
                          {lastHealthReport.summary.bucketsTotal} bucket
                        </span>
                        <span
                          className={`font-semibold ${
                            lastHealthReport.canWrite ? 'text-emerald-600' : 'text-red-600'
                          }`}
                        >
                          {lastHealthReport.canWrite ? 'Write OK' : 'Read-Only'}
                        </span>
                      </div>
                    )}

                    {syncStatus.lastSyncedAt && (
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center justify-between px-1">
                        <span>{tr('Sinkron terakhir', 'Last synced')}</span>
                        <span className="font-mono-num">
                          {formatDateTimeIndo(syncStatus.lastSyncedAt, language)}
                        </span>
                      </div>
                    )}

                    {syncStatus.lastError && (
                      <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-[11px] text-red-700 dark:text-red-300">
                        {syncStatus.lastError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={!isSupabaseConnected || dbBusy !== null}
                        onClick={handleQuickDbTest}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary disabled:opacity-50 font-semibold transition cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Activity
                            className={`w-3.5 h-3.5 text-theme-primary ${
                              dbBusy === 'test' ? 'animate-pulse' : ''
                            }`}
                          />
                          {dbBusy === 'test'
                            ? tr('Menguji koneksi...', 'Testing connection...')
                            : tr('Uji Koneksi Database', 'Test Database Connection')}
                        </span>
                        <span className="text-[10px] text-neutral-400 font-mono-num">21 tbl</span>
                      </button>

                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={!isSupabaseConnected || dbBusy !== null}
                          onClick={handleQuickDbPull}
                          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary disabled:opacity-50 font-semibold transition cursor-pointer"
                        >
                          <CloudDownload
                            className={`w-3.5 h-3.5 text-sky-600 ${
                              dbBusy === 'pull' ? 'animate-bounce' : ''
                            }`}
                          />
                          {dbBusy === 'pull' ? tr('Pull...', 'Pulling...') : tr('Pull DB', 'Pull DB')}
                        </button>
                        <button
                          type="button"
                          disabled={
                            !isSupabaseConnected || dbBusy !== null || (!isSuperAdmin && !canEditOperational)
                          }
                          onClick={handleQuickDbPush}
                          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-theme-primary text-white disabled:opacity-50 font-semibold transition cursor-pointer"
                        >
                          <CloudUpload
                            className={`w-3.5 h-3.5 ${dbBusy === 'push' ? 'animate-bounce' : ''}`}
                          />
                          {dbBusy === 'push' ? tr('Push...', 'Pushing...') : tr('Push DB', 'Push DB')}
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setDbMenuOpen(false);
                        navigate('/app/settings#supabase-control');
                      }}
                      className="w-full pt-2 border-t border-neutral-100 dark:border-neutral-800 text-[11px] font-semibold text-theme-primary hover:underline text-center cursor-pointer"
                    >
                      {tr('Buka Pusat Kontrol Database Lengkap →', 'Open Full Database Control Center →')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  setProfileOpen(false);
                  setDbMenuOpen(false);
                }}
                aria-label={tr('Notifikasi', 'Notifications')}
                className="relative w-9 h-9 flex items-center justify-center rounded-xl border border-neutral-200/90 dark:border-neutral-700 bg-white/85 dark:bg-[#171A1F] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span
                    className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-white text-[10px] font-bold flex items-center justify-center tabular-nums"
                    style={{ backgroundColor: activePreset.primary }}
                  >
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-xl overflow-hidden z-50">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
                    <span className="text-sm font-bold">
                      {tr(`Notifikasi (${unreadCount} baru)`, `Notifications (${unreadCount} new)`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => markAllNotificationsRead()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-theme-primary hover:underline cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      {tr('Tandai dibaca', 'Mark all read')}
                    </button>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800">
                    {userNotifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-neutral-500">
                        {tr('Belum ada notifikasi.', 'No notifications yet.')}
                      </div>
                    ) : (
                      userNotifications.slice(0, 12).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            markNotificationRead(n.id);
                            setNotifOpen(false);
                            navigate(n.linkTo);
                          }}
                          style={
                            !n.read
                              ? { backgroundColor: 'rgba(var(--brand-primary-rgb), 0.045)' }
                              : undefined
                          }
                          className="w-full text-left px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-800/60 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#1F2328] dark:text-neutral-100">
                              {n.title}
                            </span>
                            <span className="text-[10px] text-neutral-400">
                              {formatDateTimeIndo(n.createdAt, language)}
                            </span>
                          </div>
                          <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1 line-clamp-2">
                            {n.message}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((v) => !v);
                  setNotifOpen(false);
                  setDbMenuOpen(false);
                }}
                className="flex items-center gap-2 h-9 pl-1.5 pr-2.5 rounded-xl border border-neutral-200/90 dark:border-neutral-700 bg-white/85 dark:bg-[#171A1F] hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <div
                  className="w-6 h-6 rounded-lg text-white text-[11px] font-bold flex items-center justify-center shrink-0"
                  style={{ backgroundColor: activePreset.primary }}
                >
                  {user.avatarInitials}
                </div>
                <div className="hidden sm:block text-left">
                  <div className="text-xs font-semibold leading-tight max-w-[120px] truncate">
                    {user.name}
                  </div>
                  <div className="text-[10px] text-neutral-500 dark:text-neutral-400 leading-tight">
                    {getRoleLabel(user.role)}
                  </div>
                </div>
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-xl p-2 z-50">
                  <div className="px-3 py-2 border-b border-neutral-100 dark:border-neutral-800 mb-1">
                    <div className="text-xs font-bold">{user.name}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {user.jabatan} · {user.seksi}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      navigate('/app/settings');
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    <UserIcon className="w-4 h-4 text-neutral-500" />
                    {tr('Profil & Pengaturan', 'Profile & Settings')}
                  </button>
                  <button
                    type="button"
                    onClick={handleResetDemo}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    {tr('Reset Data Demo', 'Reset Demo Data')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      navigate('/login');
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    {tr('Keluar dari Sistem', 'Sign Out')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main
          className={`flex-1 w-full mx-auto min-w-0 print:p-0 print:max-w-none transition-all duration-200 ${
            isFullscreenMode
              ? 'p-4 sm:p-6 lg:p-7 max-w-none'
              : 'p-3 sm:p-5 lg:p-6 xl:p-7 max-w-[1920px]'
          }`}
        >
          <Outlet />
        </main>
      </div>

      {/* Global Search Ctrl+K Modal */}
      {searchOpen && (
        <div
          className="no-print fixed inset-0 z-[70] flex items-start justify-center pt-16 px-4 bg-black/50 backdrop-blur-sm"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-neutral-200 dark:border-neutral-800">
              <Search className="w-5 h-5 text-neutral-400" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr(
                  'Ketik nama item, kode barang, Part_Id, atau ID laporan...',
                  'Type item name, code, Part_Id, or report ID...'
                )}
                className="flex-1 bg-transparent text-sm focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-mono-num"
              >
                ESC
              </button>
            </div>
            <div className="max-h-[420px] overflow-y-auto p-3 space-y-4">
              <div>
                <div className="px-2 text-[11px] font-semibold text-neutral-400 mb-1.5">
                  {tr('Master Item', 'Item Master')} ({globalResults.items.length})
                </div>
                <div className="space-y-1">
                  {globalResults.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        navigate('/app/items');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-left text-xs"
                    >
                      <div>
                        <span className="font-mono-num text-neutral-500 mr-2">
                          {item.codeItem || '-'}
                        </span>
                        <span className="font-semibold">{item.itemName}</span>
                        <span className="text-neutral-500 ml-2">· {item.location}</span>
                      </div>
                      <span className="font-mono-num font-semibold">
                        {item.currentStock} {item.uom}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="px-2 text-[11px] font-semibold text-neutral-400 mb-1.5">
                  {tr('Obat PKK', 'PKK Medicines')} ({globalResults.pkkMedicines.length})
                </div>
                <div className="space-y-1">
                  {globalResults.pkkMedicines.map((med) => (
                    <button
                      key={med.id}
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        navigate('/app/pkk-medicines');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-left text-xs"
                    >
                      <div>
                        <span className="font-mono-num font-semibold text-theme-primary mr-2">
                          {med.codeObat}
                        </span>
                        <span className="font-semibold">{med.namaObat}</span>
                        {med.expiredLabel && med.expiredLabel !== '-' && (
                          <span className="text-neutral-500 ml-2">· ED {med.expiredLabel}</span>
                        )}
                      </div>
                      <span className="font-mono-num font-semibold">
                        {med.currentStock} {med.uom}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="px-2 text-[11px] font-semibold text-neutral-400 mb-1.5">
                  {tr('Laporan Bulanan', 'Monthly Reports')} ({globalResults.reports.length})
                </div>
                <div className="space-y-1">
                  {globalResults.reports.map((rep) => (
                    <button
                      key={rep.id}
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        navigate('/app/reports');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-left text-xs"
                    >
                      <div>
                        <span className="font-mono-num text-neutral-500 mr-2">
                          {rep.documentId}
                        </span>
                        <span className="font-semibold">{rep.title}</span>
                      </div>
                      <span className="text-neutral-500">
                        {rep.periodLabel} · {getStageLabel(rep.status, language)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="px-2 text-[11px] font-semibold text-neutral-400 mb-1.5">
                  {tr('Inventaris Overhead', 'Overhead Inventory')} ({globalResults.inventories.length})
                </div>
                <div className="space-y-1">
                  {globalResults.inventories.map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        navigate('/app/inventory');
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-left text-xs"
                    >
                      <div>
                        <span className="font-mono-num font-semibold text-theme-primary mr-2">
                          {inv.partId}
                        </span>
                        <span className="font-semibold">{inv.itemName}</span>
                      </div>
                      <span className="font-mono-num">
                        {inv.qty} {inv.uom} ·{' '}
                        {inv.condition === 'BAGUS' ? tr('Bagus', 'Good') : tr('Rusak', 'Damaged')}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Session Idle Timeout Warning Modal (60 detik sebelum keluar otomatis) */}
      {isTimeoutWarningOpen && (
        <div className="no-print fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 shadow-2xl space-y-5">
            <div className="flex items-start gap-3.5">
              <div
                className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0"
                style={{ backgroundColor: activePreset.primary }}
              >
                <Clock className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-extrabold font-display">
                  {tr('Sesi Akan Berakhir Otomatis', 'Session About to Expire')}
                </h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {tr(
                    `Tidak ada aktivitas terdeteksi menjelang batas ${sessionTimeoutMinutes} menit. Demi keamanan sistem HR, Anda akan dikembalikan ke halaman Login dalam:`,
                    `No activity detected approaching the ${sessionTimeoutMinutes}-minute limit. For HR system security, you will be signed out in:`
                  )}
                </p>
              </div>
            </div>

            <div className="py-4 rounded-xl bg-neutral-100/80 dark:bg-neutral-900/70 border border-neutral-200/80 dark:border-neutral-800 text-center">
              <div className="text-3xl font-extrabold font-mono-num tracking-tight text-theme-primary">
                00:{String(remainingTimeoutSeconds).padStart(2, '0')}
              </div>
              <div className="text-[11px] text-neutral-500 mt-1">
                {tr('detik tersisa sebelum logout otomatis', 'seconds remaining before automatic sign-out')}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  logout('MANUAL');
                  navigate('/login');
                }}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 transition cursor-pointer"
              >
                {tr('Keluar Sekarang', 'Sign Out Now')}
              </button>
              <button
                type="button"
                onClick={() => {
                  extendSession();
                  toast(
                    tr('Sesi diperpanjang', 'Session extended'),
                    'success',
                    tr(
                      `Batas tidak aktif diatur ulang ke ${sessionTimeoutMinutes} menit.`,
                      `Inactivity timer reset to ${sessionTimeoutMinutes} minutes.`
                    )
                  );
                }}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-theme-primary text-white text-xs font-semibold transition cursor-pointer"
              >
                {tr('Tetap Masuk', 'Stay Signed In')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
