import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CalendarRange,
  Clock,
  FileCheck2,
  Minus,
  Package,
  PenTool,
  Pill,
  Plus,
  Send,
  Share2,
  TrendingDown,
} from 'lucide-react';
import { CountUp } from '../components/common/CountUp';
import { ReportStepper } from '../components/common/ReportStepper';
import { ShareAccessModal } from '../components/common/ShareAccessModal';
import { PkkDedicatedDashboard } from '../components/pkk/PkkDedicatedDashboard';
import {
  PkkQuickOperationsModal,
  type PkkQuickModalTab,
} from '../components/pkk/PkkQuickOperationsModal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import type { PkkTransactionType, ReportType } from '../types';
import {
  formatDateTimeIndo,
  formatPeriodShort,
  getStageLabel,
} from '../utils/format';
import { evaluatePkkExpiry, formatPkkExpiredLabel } from '../utils/pkkExpiry';

const STORAGE_CELLS = [
  { key: 'Lemari 5 Baris 1', cabinet: 'Lemari 5', row: 'Baris 1' },
  { key: 'Lemari 5 Baris 2', cabinet: 'Lemari 5', row: 'Baris 2' },
  { key: 'Lemari 6 Baris 1', cabinet: 'Lemari 6', row: 'Baris 1' },
  { key: 'Lemari 6 Baris 2', cabinet: 'Lemari 6', row: 'Baris 2' },
  { key: 'Lemari 7 Baris 1', cabinet: 'Lemari 7', row: 'Baris 1' },
  { key: 'Lemari 7 Baris 2', cabinet: 'Lemari 7', row: 'Baris 2' },
  { key: 'Cabinet 5 Baris 1', cabinet: 'Cabinet 5', row: 'Baris 1' },
  { key: 'Cabinet 5 Baris 2', cabinet: 'Cabinet 5', row: 'Baris 2' },
  { key: 'Cabinet 6 Baris 1', cabinet: 'Cabinet 6', row: 'Baris 1' },
  { key: 'Cabinet 6 Baris 2', cabinet: 'Cabinet 6', row: 'Baris 2' },
];

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function resolveDefaultDashboardPeriod(
  reports: Array<{ period: string }>,
  transactions: Array<{ period: string }>
): string {
  const currentYM = getCurrentYearMonth();
  if (reports.length > 0) {
    if (reports.some((r) => r.period === currentYM)) {
      return currentYM;
    }
    let latest = reports[0].period;
    for (const r of reports) {
      if (r.period.localeCompare(latest) > 0) latest = r.period;
    }
    return latest;
  }
  if (transactions.length > 0) {
    if (transactions.some((t) => t.period === currentYM)) {
      return currentYM;
    }
    let latest = transactions[0].period;
    for (const t of transactions) {
      if (t.period.localeCompare(latest) > 0) latest = t.period;
    }
    return latest;
  }
  return currentYM;
}

export const DashboardPage: React.FC = () => {
  const { isPkkOnly } = useAuth();
  if (isPkkOnly) {
    return <PkkDedicatedDashboard />;
  }
  return <StandardDashboardPage />;
};

const StandardDashboardPage: React.FC = () => {
  const { user, canEditOperational, canOperatePkk } = useAuth();
  const { store, updateForecastRow } = useSupplyHub();
  const { activePreset } = useTheme();
  const { tr, language } = useLanguage();
  const { toast } = useToast();
  const navigate = useNavigate();

  const chartColors = activePreset.chartPalette;

  const defaultPeriod = useMemo(
    () => resolveDefaultDashboardPeriod(store.reports, store.transactions),
    [store.reports, store.transactions]
  );
  const [selectedPeriod, setSelectedPeriod] = useState<string>(() =>
    resolveDefaultDashboardPeriod(store.reports, store.transactions)
  );
  const userChangedPeriodRef = useRef(false);
  const [selectedReportType, setSelectedReportType] = useState<ReportType>('OFFICE_SUPPLIES');
  const [heatmapMode, setHeatmapMode] = useState<'COUNT' | 'CRITICAL'>('COUNT');
  const [shareOpen, setShareOpen] = useState(false);
  const [pkkQuickModal, setPkkQuickModal] = useState<{
    open: boolean;
    tab: PkkQuickModalTab;
    medicineId?: string;
    txType?: PkkTransactionType;
  }>({ open: false, tab: 'AMBIL' });

  useEffect(() => {
    if (userChangedPeriodRef.current) return;
    if (selectedPeriod !== defaultPeriod) {
      setSelectedPeriod(defaultPeriod);
    }
  }, [defaultPeriod, selectedPeriod]);

  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    store.reports.forEach((r) => set.add(r.period));
    if (set.size === 0) {
      store.transactions.forEach((t) => set.add(t.period));
    }
    if (set.size === 0) {
      set.add(getCurrentYearMonth());
    }
    if (selectedPeriod) {
      set.add(selectedPeriod);
    }
    return Array.from(set).sort().reverse();
  }, [selectedPeriod, store.reports, store.transactions]);

  const activeItems = useMemo(
    () =>
      store.items.filter(
        (i) =>
          !i.archived &&
          (selectedReportType === 'INVENTARIS_OVERHEAD'
            ? i.jenis === 'OVERHEAD_GOODS'
            : selectedReportType === 'OBAT_PKK'
            ? true
            : i.jenis === selectedReportType)
      ),
    [selectedReportType, store.items]
  );

  const criticalItems = useMemo(
    () => activeItems.filter((i) => i.currentStock <= i.minStock),
    [activeItems]
  );

  // Live Obat PKK & Expiry Monitoring summary
  const pkkOverview = useMemo(() => {
    const activeMeds = (store.pkkMedicines || []).filter((m) => !m.archived);
    let expired = 0;
    let critical3m = 0;
    let warning6m = 0;
    let lowStock = 0;
    const urgentList: Array<{
      id: string;
      codeObat: string;
      namaObat: string;
      expiredLabel: string;
      statusLabel: string;
      level: 'EXPIRED' | 'CRITICAL_3M' | 'WARNING_6M';
      currentStock: number;
      uom: string;
      monthsRemaining: number;
    }> = [];

    for (const med of activeMeds) {
      if (med.currentStock <= med.minStock) lowStock += 1;
      const ev = evaluatePkkExpiry(med.expiredDate, selectedPeriod);
      if (ev.level === 'EXPIRED') expired += 1;
      else if (ev.level === 'CRITICAL_3M') critical3m += 1;
      else if (ev.level === 'WARNING_6M') warning6m += 1;

      if (ev.level === 'EXPIRED' || ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M') {
        urgentList.push({
          id: med.id,
          codeObat: med.codeObat,
          namaObat: med.namaObat,
          expiredLabel: med.expiredLabel || formatPkkExpiredLabel(med.expiredDate, language),
          statusLabel: language === 'en' ? ev.labelEn : ev.labelId,
          level: ev.level,
          currentStock: med.currentStock,
          uom: med.uom,
          monthsRemaining: ev.monthsRemaining ?? 0,
        });
      }
    }

    urgentList.sort((a, b) => a.monthsRemaining - b.monthsRemaining);

    const periodPkkUsage = (store.pkkTransactions || [])
      .filter(
        (t) =>
          t.period === selectedPeriod &&
          (t.type === 'PAKAI_PKK' || t.type === 'PAKAI_DEPT' || t.type === 'PAKAI_P3K')
      )
      .reduce((sum, t) => sum + t.qty, 0);

    return {
      total: activeMeds.length,
      expired,
      critical3m,
      warning6m,
      nearTotal: expired + critical3m + warning6m,
      lowStock,
      periodPkkUsage,
      urgentList: urgentList.slice(0, 5),
    };
  }, [language, selectedPeriod, store.pkkMedicines, store.pkkTransactions]);

  const activeForecastMonth = store.rollingForecast.activeMonth;
  const forecastSummary = useMemo(() => {
    const rows = store.rollingForecast.rows;
    const filled = rows.filter((r) => (r.months[activeForecastMonth] || 0) > 0);
    const totalUnits = filled.reduce((s, r) => s + (r.months[activeForecastMonth] || 0), 0);
    return {
      filledCount: filled.length,
      totalUnits,
    };
  }, [activeForecastMonth, store.rollingForecast.rows]);

  const monthlyUsageQty = useMemo(() => {
    if (selectedReportType === 'OBAT_PKK') return pkkOverview.periodPkkUsage;
    return store.transactions
      .filter((t) => t.period === selectedPeriod && t.type === 'PAKAI')
      .reduce((sum, t) => sum + t.qty, 0);
  }, [pkkOverview.periodPkkUsage, selectedPeriod, selectedReportType, store.transactions]);

  const activeReport = useMemo(() => {
    return (
      store.reports.find(
        (r) => r.period === selectedPeriod && r.jenis === selectedReportType
      ) ||
      store.reports.find((r) => r.jenis === selectedReportType) ||
      store.reports[0]
    );
  }, [selectedPeriod, selectedReportType, store.reports]);

  // 12-Month Area Chart (Terima vs Pakai)
  const monthlySeries = useMemo(() => {
    const map = new Map<string, { period: string; label: string; terima: number; pakai: number }>();
    const months = [
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
    ];
    months.forEach((m) =>
      map.set(m, { period: m, label: formatPeriodShort(m, language), terima: 0, pakai: 0 })
    );
    store.transactions.forEach((tx) => {
      const bucket = map.get(tx.period);
      if (!bucket) return;
      if (tx.type === 'TERIMA') bucket.terima += tx.qty;
      if (tx.type === 'PAKAI') bucket.pakai += tx.qty;
    });
    return Array.from(map.values());
  }, [language, store.transactions]);

  // Donut: Stock Composition by Category (Top 5 + Lainnya)
  const categoryDonut = useMemo(() => {
    const sums = new Map<string, number>();
    activeItems.forEach((item) => {
      sums.set(item.kategori, (sums.get(item.kategori) || 0) + item.currentStock);
    });
    const sorted = Array.from(sums.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
    if (sorted.length <= 5) return sorted;
    const top5 = sorted.slice(0, 5);
    const rest = sorted.slice(5).reduce((s, r) => s + r.value, 0);
    return [...top5, { name: tr('Lainnya', 'Others'), value: rest }];
  }, [activeItems, tr]);

  // Horizontal Bar: Top 10 Usage Items
  const top10Usage = useMemo(() => {
    const sums = new Map<string, { name: string; qty: number }>();
    store.transactions
      .filter((t) => t.type === 'PAKAI')
      .forEach((t) => {
        const curr = sums.get(t.itemId) || { name: t.itemName, qty: 0 };
        curr.qty += t.qty;
        sums.set(t.itemId, curr);
      });
    return Array.from(sums.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 8)
      .map((x) => ({
        name: x.name.length > 22 ? x.name.slice(0, 22) + '…' : x.name,
        qty: x.qty,
      }));
  }, [store.transactions]);

  // Heatmap stats
  const heatmapCells = useMemo(() => {
    const allNonArchived = store.items.filter((i) => !i.archived);
    return STORAGE_CELLS.map((cell) => {
      const inCell = allNonArchived.filter((i) => i.location === cell.key);
      const critCount = inCell.filter((i) => i.currentStock <= i.minStock).length;
      return {
        ...cell,
        totalItems: inCell.length,
        totalStock: inCell.reduce((s, i) => s + i.currentStock, 0),
        critCount,
      };
    });
  }, [store.items]);

  // Pending Signatures for current user
  const pendingForMe = useMemo(() => {
    if (!user) return [];
    const list: Array<{ reportId: string; title: string; periodLabel: string; groupLabel: string; slotName: string }> = [];
    store.reports
      .filter((r) => !r.locked)
      .forEach((rep) => {
        const dilGroup = rep.signatureGroups.find((g) => g.stage === 'DILAPORKAN');
        const dicGroup = rep.signatureGroups.find((g) => g.stage === 'DICHECK');
        const dilDone = !dilGroup || dilGroup.slots.every((s) => s.status === 'SIGNED');
        const dicDone = !dicGroup || dicGroup.slots.every((s) => s.status === 'SIGNED');

        rep.signatureGroups.forEach((g) => {
          const stageReady =
            g.stage === 'DILAPORKAN' ||
            (g.stage === 'DICHECK' && dilDone) ||
            (g.stage === 'MENGETAHUI' && dilDone && dicDone);
          if (!stageReady) return;
          g.slots.forEach((s) => {
            if (s.status === 'PENDING' && (user.role === 'SUPER_ADMIN' || s.allowedUserId === user.id)) {
              list.push({
                reportId: rep.id,
                title: rep.title,
                periodLabel: rep.periodLabel,
                groupLabel: g.label.replace(',', ''),
                slotName: s.name,
              });
            }
          });
        });
      });
    return list;
  }, [store.reports, user]);

  const handleQuickAddForecast = (itemId: string) => {
    if (!user) return;
    const item = store.items.find((i) => i.id === itemId);
    if (!item) return;
    const qty = Math.max(2, item.minStock * 2 - item.currentStock);
    const norm = (s: string) => s.trim().toLowerCase();
    const match = store.rollingForecast.rows.find(
      (r) =>
        (item.codeItem && r.codeItem && norm(r.codeItem) === norm(item.codeItem)) ||
        norm(r.itemName) === norm(item.itemName) ||
        norm(r.itemDescription).includes(norm(item.itemName))
    );
    if (!match) {
      toast(
        tr('Item belum ada di daftar GA', 'Item not yet in GA list'),
        'info',
        tr(
          `Silakan tambahkan "${item.itemName}" di menu Rolling Forecast GA.`,
          `Please add "${item.itemName}" in the GA Rolling Forecast menu.`
        )
      );
      navigate('/app/forecast');
      return;
    }
    updateForecastRow(
      match.id,
      {
        rmStock: item.currentStock,
        monthQty: { month: activeForecastMonth, qty },
      },
      user
    );
    toast(
      tr(`Forecast ${activeForecastMonth} diperbarui`, `${activeForecastMonth} forecast updated`),
      'success',
      tr(
        `${match.itemName}: ${qty} ${match.uom} siap dikirim ke GA Dept.`,
        `${match.itemName}: ${qty} ${match.uom} ready for GA Dept.`
      )
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-2xl font-extrabold font-display tracking-tight">
            {tr('Ikhtisar Persediaan & Persetujuan HR', 'HR Inventory & Approval Overview')}
          </h2>
          <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 mt-0.5">
            {tr(
              'Pantau stok Office Supplies, Overhead Goods, kesiapan opname, dan status tanda tangan.',
              'Monitor Office Supplies, Overhead Goods, opname readiness, and approval signature status.'
            )}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 sm:gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[38px] py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer shrink-0"
            >
              <Share2 className="w-3.5 h-3.5 text-theme-primary" />
              <span>{tr('Berbagi', 'Share')}</span>
            </button>

            <select
              value={selectedPeriod}
              onChange={(e) => {
                userChangedPeriodRef.current = true;
                setSelectedPeriod(e.target.value);
              }}
              aria-label={tr('Filter periode bulan', 'Filter monthly period')}
              className="flex-1 sm:flex-none px-3 min-h-[38px] py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold"
            >
              {availablePeriods.map((p) => (
                <option key={p} value={p}>
                  {tr('Periode', 'Period')} {formatPeriodShort(p, language)}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-800 overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                { id: 'OFFICE_SUPPLIES', label: 'Office Supplies' },
                { id: 'OVERHEAD_GOODS', label: 'Overhead Goods' },
                { id: 'INVENTARIS_OVERHEAD', label: tr('Inventaris', 'Inventory') },
                { id: 'OBAT_PKK', label: tr('Obat PKK', 'PKK Medicines') },
              ] as Array<{ id: ReportType; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedReportType(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedReportType === tab.id
                    ? 'bg-white dark:bg-[#171A1F] text-[#1F2328] dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 5 Animated KPI Cards — Balanced across Mobile (2+2+1), Tablet (3+2), and Desktop (5) */}
      <div className="grid grid-cols-2 md:grid-cols-6 xl:grid-cols-5 gap-3 sm:gap-4">
        <div className="md:col-span-2 xl:col-span-1 p-3.5 sm:p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="flex items-center justify-between gap-1 text-neutral-500 dark:text-neutral-400">
            <span className="text-[11px] sm:text-xs font-medium truncate">{tr('Total Item Aktif', 'Active Items')}</span>
            <Package className="w-4 h-4 text-theme-primary shrink-0" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-display tabular-nums mt-1.5 sm:mt-2">
            <CountUp value={activeItems.length} />
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 truncate">
            {store.inventories.length} {tr('aset inventaris Overhead', 'Overhead inventory assets')}
          </div>
        </div>

        <div className="md:col-span-2 xl:col-span-1 p-3.5 sm:p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="flex items-center justify-between gap-1 text-neutral-500 dark:text-neutral-400">
            <span className="text-[11px] sm:text-xs font-medium truncate">{tr('Di Bawah Minimum', 'Below Minimum')}</span>
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-display tabular-nums text-amber-600 dark:text-amber-400 mt-1.5 sm:mt-2">
            <CountUp value={criticalItems.length} />
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 truncate">
            {tr('Perlu update forecast GA', 'Needs GA forecast update')}
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigate('/app/forecast')}
          className="md:col-span-2 xl:col-span-1 p-3.5 sm:p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] text-left hover:border-theme-primary transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-1 text-neutral-500 dark:text-neutral-400">
            <span className="text-[11px] sm:text-xs font-medium truncate">{tr('Rolling Forecast GA', 'GA Rolling Forecast')}</span>
            <CalendarRange className="w-4 h-4 text-theme-accent shrink-0" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-display tabular-nums mt-1.5 sm:mt-2">
            <CountUp value={forecastSummary.totalUnits} />
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 truncate">
            {activeForecastMonth} · {forecastSummary.filledCount}{' '}
            {tr('item diajukan', 'items submitted')}
          </div>
        </button>

        <div className="md:col-span-3 xl:col-span-1 p-3.5 sm:p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="flex items-center justify-between gap-1 text-neutral-500 dark:text-neutral-400">
            <span className="text-[11px] sm:text-xs font-medium truncate">{tr('Pemakaian Periode', 'Period Usage')}</span>
            <TrendingDown className="w-4 h-4 text-sky-600 shrink-0" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-display tabular-nums mt-1.5 sm:mt-2">
            <CountUp value={monthlyUsageQty} />
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 truncate">
            {tr('Total unit keluar', 'Total units issued')} ({formatPeriodShort(selectedPeriod, language)})
          </div>
        </div>

        <div className="col-span-2 md:col-span-3 xl:col-span-1 p-3.5 sm:p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="flex items-center justify-between gap-1 text-neutral-500 dark:text-neutral-400">
            <span className="text-[11px] sm:text-xs font-medium truncate">{tr('Status Laporan', 'Report Status')}</span>
            <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <div className="text-lg sm:text-xl font-extrabold font-display mt-1.5 sm:mt-2 text-emerald-700 dark:text-emerald-400 truncate">
            {activeReport ? getStageLabel(activeReport.status, language) : tr('Belum Ada', 'Not Created')}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 truncate font-mono-num">
            {activeReport ? activeReport.documentId : tr('Buat laporan periode ini', 'Create period report')}
          </div>
        </div>
      </div>

      {/* Stepper Status Laporan + Menunggu Tanda Tangan Saya */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold">
                {tr('Progres Pengesahan Laporan Bulanan', 'Monthly Report Approval Progress')}
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5 truncate">
                {activeReport
                  ? `${activeReport.title} (${activeReport.periodLabel})`
                  : tr('Belum ada laporan', 'No report yet')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/app/reports')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-theme-primary hover:underline whitespace-nowrap cursor-pointer"
            >
              {tr('Buka Laporan', 'Open Reports')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {activeReport ? (
            <ReportStepper report={activeReport} />
          ) : (
            <p className="text-xs text-neutral-500">
              {tr('Tidak ada laporan pada periode ini.', 'No report found for this period.')}
            </p>
          )}
        </div>

        <div className="xl:col-span-4 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold">
                {tr('Menunggu Tanda Tangan Saya', 'Awaiting My Signature')}
              </h3>
              <PenTool className="w-4 h-4 text-theme-primary" />
            </div>
            {pendingForMe.length === 0 ? (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                {tr(
                  'Tidak ada dokumen yang menunggu tanda tangan Anda saat ini.',
                  'There are currently no documents awaiting your signature.'
                )}
              </p>
            ) : (
              <div className="space-y-2">
                {pendingForMe.slice(0, 3).map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => navigate('/app/signatures')}
                    className="w-full text-left p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-theme-primary transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-bold truncate">{p.title}</div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">
                      {p.periodLabel} · {p.groupLabel} ({p.slotName})
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate('/app/signatures')}
            className="w-full py-2.5 rounded-xl bg-theme-primary text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {tr(
              `Buka Antrean Tanda Tangan (${pendingForMe.length})`,
              `Open Signature Queue (${pendingForMe.length})`
            )}
          </button>
        </div>
      </div>

      {/* Monitoring Obat PKK & Expired Date Card */}
      <div className="p-4 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900/60 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
              <Pill className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold">
                {tr(
                  'Monitoring Obat PKK & Peringatan Expired Date (< 6 Bulan)',
                  'PKK Medicine & Expiry Date Alert Monitoring (< 6 Months)'
                )}
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                {tr(
                  `Pelayanan Kesehatan Kerja (PKK) · Acuan periode ${formatPeriodShort(selectedPeriod, language)} · Sinkron otomatis dengan Laporan Bulanan Obat PKK`,
                  `Occupational Health Clinic (PKK) · Reference period ${formatPeriodShort(selectedPeriod, language)} · Auto-synced with Monthly PKK Medicine Report`
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canOperatePkk && (
              <>
                <button
                  type="button"
                  onClick={() => setPkkQuickModal({ open: true, tab: 'TAMBAH_STOK' })}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr('Tambah Obat', 'Add Stock')}
                </button>
                <button
                  type="button"
                  onClick={() => setPkkQuickModal({ open: true, tab: 'AMBIL' })}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                  {tr('Ambil Obat', 'Take Meds')}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => navigate('/app/pkk-medicines')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold transition cursor-pointer"
            >
              <Pill className="w-3.5 h-3.5" />
              {tr('Kelola Obat PKK', 'Manage PKK Medicines')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/app/reports')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary text-xs font-semibold transition cursor-pointer"
            >
              {tr('Buka Laporan PKK', 'Open PKK Report')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3.5 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114]">
            <div className="text-[11px] font-semibold text-neutral-500">{tr('Total Obat Aktif', 'Active Medicines')}</div>
            <div className="text-xl font-extrabold font-mono-num mt-1">{pkkOverview.total}</div>
          </div>
          <div className="p-3.5 rounded-xl border border-red-200/80 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/25">
            <div className="text-[11px] font-semibold text-red-700 dark:text-red-400">
              {tr('Sudah Expired', 'Expired')}
            </div>
            <div className="text-xl font-extrabold font-mono-num text-red-600 dark:text-red-400 mt-1">
              {pkkOverview.expired}
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25">
            <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-400">
              {tr('Kritis ≤ 3 Bulan', 'Critical ≤ 3 Mo')}
            </div>
            <div className="text-xl font-extrabold font-mono-num text-amber-700 dark:text-amber-400 mt-1">
              {pkkOverview.critical3m}
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-yellow-200/80 dark:border-yellow-900/60 bg-yellow-50/60 dark:bg-yellow-950/20">
            <div className="text-[11px] font-semibold text-yellow-800 dark:text-yellow-300">
              {tr('Waspada < 6 Bulan', 'Warning < 6 Mo')}
            </div>
            <div className="text-xl font-extrabold font-mono-num text-yellow-700 dark:text-yellow-300 mt-1">
              {pkkOverview.warning6m}
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114] col-span-2 sm:col-span-1">
            <div className="text-[11px] font-semibold text-neutral-500">
              {tr('Stok Menipis / Habis', 'Low / Empty Stock')}
            </div>
            <div className="text-xl font-extrabold font-mono-num text-theme-primary mt-1">
              {pkkOverview.lowStock}
            </div>
          </div>
        </div>

        {pkkOverview.urgentList.length > 0 && (
          <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-neutral-50 dark:bg-[#0F1114] text-[11px] text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                <tr>
                  <th className="hidden sm:table-cell py-2 px-3 font-semibold">{tr('Kode', 'Code')}</th>
                  <th className="py-2 px-3 font-semibold">{tr('Nama Obat PKK', 'PKK Medicine')}</th>
                  <th className="py-2 px-2 sm:px-3 font-semibold">{tr('Expired', 'Expiry')}</th>
                  <th className="py-2 px-2 sm:px-3 font-semibold">{tr('Status', 'Status')}</th>
                  <th className="py-2 px-3 font-semibold text-right">{tr('Stok', 'Stock')}</th>
                  {canOperatePkk && (
                    <th className="py-2 px-3 font-semibold text-right">{tr('Aksi', 'Action')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {pkkOverview.urgentList.map((med) => (
                  <tr key={med.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40">
                    <td className="hidden sm:table-cell py-2 px-3 font-mono-num text-neutral-500">{med.codeObat}</td>
                    <td className="py-2 px-3">
                      <div className="font-semibold">{med.namaObat}</div>
                      <div className="sm:hidden text-[10px] font-mono-num text-neutral-500">{med.codeObat}</div>
                    </td>
                    <td className="py-2 px-2 sm:px-3 font-mono-num whitespace-nowrap">{med.expiredLabel}</td>
                    <td className="py-2 px-2 sm:px-3">
                      <span
                        className={`font-semibold ${
                          med.level === 'EXPIRED'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {med.statusLabel}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right font-mono-num font-bold whitespace-nowrap">
                      {med.currentStock} {med.uom}
                    </td>
                    {canOperatePkk && (
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setPkkQuickModal({ open: true, tab: 'TAMBAH_STOK', medicineId: med.id })
                            }
                            title={tr('Tambah Stok', 'Add Stock')}
                            className="px-2 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold cursor-pointer"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            disabled={med.currentStock <= 0}
                            onClick={() =>
                              setPkkQuickModal({
                                open: true,
                                tab: 'AMBIL',
                                medicineId: med.id,
                                txType: med.level === 'EXPIRED' ? 'EXPIRED_DISPOSAL' : 'PAKAI_PKK',
                              })
                            }
                            title={
                              med.level === 'EXPIRED'
                                ? tr('Disposal Obat Expired', 'Dispose Expired')
                                : tr('Ambil Obat', 'Take Medicine')
                            }
                            className="px-2 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:border-rose-400 text-[10px] font-bold disabled:opacity-35 cursor-pointer"
                          >
                            -
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Charts Row: 12-Month Area Chart + Category Donut */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold">
                {tr('Tren Terima vs Pakai (12 Bulan)', 'Received vs Usage Trend (12 Months)')}
              </h3>
              <p className="text-xs text-neutral-500">
                {tr(
                  'Perbandingan volume barang masuk dan keluar',
                  'Comparison of inbound and outbound supply volume'
                )}
              </p>
            </div>
          </div>
          <div className="h-56 sm:h-64 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlySeries} margin={{ left: -12, right: 6 }}>
                <defs>
                  <linearGradient id="gradTerima" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#16A34A" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#16A34A" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gradPakai" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={activePreset.primary} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={activePreset.primary} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.18} />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} width={36} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="terima"
                  name={tr('Terima', 'Received')}
                  stroke="#16A34A"
                  strokeWidth={2}
                  fill="url(#gradTerima)"
                />
                <Area
                  type="monotone"
                  dataKey="pakai"
                  name={tr('Pakai', 'Used')}
                  stroke={activePreset.primary}
                  strokeWidth={2}
                  fill="url(#gradPakai)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-4 min-w-0 p-4 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold mb-1">
              {tr('Komposisi Stok per Kategori', 'Stock Composition by Category')}
            </h3>
            <p className="text-xs text-neutral-500 mb-3">
              {tr('Distribusi unit tersedia saat ini', 'Current available unit distribution')}
            </p>
          </div>
          <div className="h-48 sm:h-52">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categoryDonut}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={50}
                  outerRadius={76}
                  paddingAngle={2}
                >
                  {categoryDonut.map((_, index) => (
                    <Cell key={index} fill={chartColors[index % chartColors.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mt-2">
            {categoryDonut.map((c, idx) => (
              <div key={c.name} className="flex items-center justify-between gap-1 text-[11px]">
                <span className="flex items-center gap-1.5 truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: chartColors[idx % chartColors.length] }}
                  />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className="font-mono-num font-semibold shrink-0">{c.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Top 10 Horizontal Bar & Storage Heatmap */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 min-w-0 p-4 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <h3 className="text-sm font-bold mb-1">
            {tr('Item dengan Pemakaian Terbesar', 'Top Consumed Items')}
          </h3>
          <p className="text-xs text-neutral-500 mb-4">
            {tr('Akumulasi kuantitas pemakaian tercatat', 'Accumulated recorded usage quantities')}
          </p>
          <div className="h-60 sm:h-64 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={top10Usage} layout="vertical" margin={{ left: 0, right: 14 }}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="name" width={98} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar
                  dataKey="qty"
                  name={tr('Total Pakai', 'Total Used')}
                  fill={activePreset.primary}
                  radius={[0, 6, 6, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-6 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Boxes className="w-4 h-4 text-theme-accent" />
                {tr('Heatmap Penyimpanan Lemari & Cabinet', 'Cabinet & Locker Storage Heatmap')}
              </h3>
              <p className="text-xs text-neutral-500">
                {tr(
                  'Pemetaan Lemari 5, 6, 7 & Cabinet 5, 6 (Baris 1 & 2)',
                  'Mapping of Lemari 5, 6, 7 & Cabinet 5, 6 (Rows 1 & 2)'
                )}
              </p>
            </div>
            <div className="flex items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px]">
              <button
                type="button"
                onClick={() => setHeatmapMode('COUNT')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  heatmapMode === 'COUNT'
                    ? 'bg-white dark:bg-[#171A1F] shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                {tr('Jumlah Item', 'Item Count')}
              </button>
              <button
                type="button"
                onClick={() => setHeatmapMode('CRITICAL')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  heatmapMode === 'CRITICAL'
                    ? 'bg-white dark:bg-[#171A1F] shadow-sm'
                    : 'text-neutral-500'
                }`}
              >
                {tr('Tingkat Kritis', 'Critical Level')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
            {heatmapCells.map((cell) => {
              const isHighCount = heatmapMode === 'COUNT' && cell.totalItems >= 15;
              const isMedCount = heatmapMode === 'COUNT' && cell.totalItems >= 6 && cell.totalItems < 15;
              const bgClass =
                heatmapMode === 'CRITICAL'
                  ? cell.critCount >= 4
                    ? 'bg-red-500/20 border-red-400 dark:border-red-700'
                    : cell.critCount >= 1
                    ? 'bg-amber-500/15 border-amber-400 dark:border-amber-700'
                    : 'bg-emerald-500/10 border-emerald-300 dark:border-emerald-800'
                  : isHighCount || isMedCount
                  ? ''
                  : 'bg-neutral-100 dark:bg-neutral-800/70 border-neutral-200 dark:border-neutral-700';

              const dynamicStyle = isHighCount
                ? {
                    backgroundColor: 'rgba(var(--brand-primary-rgb), 0.14)',
                    borderColor: 'rgba(var(--brand-primary-rgb), 0.4)',
                  }
                : isMedCount
                ? {
                    backgroundColor: 'rgba(var(--brand-accent-rgb), 0.15)',
                    borderColor: 'rgba(var(--brand-accent-rgb), 0.42)',
                  }
                : undefined;

              return (
                <div
                  key={cell.key}
                  style={dynamicStyle}
                  className={`p-3 rounded-xl border transition-colors ${bgClass}`}
                >
                  <div className="text-[11px] font-bold">
                    {language === 'en' ? cell.cabinet.replace('Lemari', 'Locker') : cell.cabinet}
                  </div>
                  <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                    {language === 'en' ? cell.row.replace('Baris', 'Row') : cell.row}
                  </div>
                  <div className="mt-2 font-mono-num text-base font-extrabold">
                    {heatmapMode === 'CRITICAL' ? cell.critCount : cell.totalItems}
                  </div>
                  <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                    {heatmapMode === 'CRITICAL'
                      ? tr('item kritis', 'critical items')
                      : `${tr('item', 'items')} (${cell.totalStock} ${tr('unit', 'units')})`}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Critical Stock Table + Recent Activity Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">
                {tr('Peringatan Stok Kritis', 'Critical Stock Alerts')}
              </h3>
              <p className="text-xs text-neutral-500">
                {tr(
                  `Item dengan Stock Akhir ≤ Minimum Stok (${criticalItems.length} item)`,
                  `Items with Ending Stock ≤ Minimum Stock (${criticalItems.length} items)`
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/app/forecast')}
              className="text-xs font-semibold text-theme-primary hover:underline whitespace-nowrap cursor-pointer"
            >
              {tr('Kelola Rolling Forecast GA', 'Manage GA Forecast')}
            </button>
          </div>

          {/* Mobile Card List (<sm) */}
          <div className="sm:hidden space-y-2.5">
            {criticalItems.slice(0, 7).map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3 space-y-2 bg-neutral-50/40 dark:bg-[#0F1114]/50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold leading-snug">{item.itemName}</div>
                    <div className="text-[10.5px] text-neutral-500 font-mono-num truncate">
                      {item.codeItem || '-'} · {item.kategori}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono-num font-bold text-theme-primary">
                      {item.currentStock} {item.uom}
                    </div>
                    <div className="text-[10px] font-mono-num text-neutral-500">
                      Min: {item.minStock}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-neutral-200/60 dark:border-neutral-800">
                  <span className="text-[11px] text-neutral-500 truncate">{item.location}</span>
                  {canEditOperational && (
                    <button
                      type="button"
                      onClick={() => handleQuickAddForecast(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-theme-primary text-theme-primary hover:bg-theme-primary hover:text-white text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      {tr(`Ajukan RF ${activeForecastMonth}`, `Add RF ${activeForecastMonth}`)}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop/Tablet Table (sm+) */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 text-left text-neutral-500">
                  <th className="py-2 pr-3 font-semibold">{tr('Item', 'Item')}</th>
                  <th className="py-2 px-2 font-semibold text-right">{tr('Stok', 'Stock')}</th>
                  <th className="py-2 px-2 font-semibold text-right">Min</th>
                  <th className="py-2 px-2 font-semibold">{tr('Lokasi', 'Location')}</th>
                  {canEditOperational && (
                    <th className="py-2 pl-2 text-right font-semibold">{tr('Aksi', 'Action')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {criticalItems.slice(0, 7).map((item) => (
                  <tr key={item.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40">
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold">{item.itemName}</div>
                      <div className="text-[11px] text-neutral-500 font-mono-num">
                        {item.codeItem || '-'} · {item.kategori}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num font-bold text-theme-primary">
                      {item.currentStock} {item.uom}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-neutral-500">
                      {item.minStock}
                    </td>
                    <td className="py-2.5 px-2 text-neutral-600 dark:text-neutral-400">
                      {item.location}
                    </td>
                    {canEditOperational && (
                      <td className="py-2.5 pl-2 text-right">
                        <button
                          type="button"
                          onClick={() => handleQuickAddForecast(item.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-theme-primary text-theme-primary hover:bg-theme-primary hover:text-white text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          {tr(`Ajukan ke RF ${activeForecastMonth}`, `Add to RF ${activeForecastMonth}`)}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-5 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold">
              {tr('Timeline Aktivitas Terbaru', 'Recent Activity Timeline')}
            </h3>
            <Clock className="w-4 h-4 text-neutral-400" />
          </div>
          <div className="space-y-3">
            {store.auditLogs.slice(0, 6).map((log) => (
              <div
                key={log.id}
                className="flex items-start gap-3 pb-3 border-b border-neutral-100 dark:border-neutral-800 last:border-none last:pb-0"
              >
                <div className="w-7 h-7 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[10px] font-bold flex items-center justify-center shrink-0">
                  {log.action.slice(0, 3)}
                </div>
                <div className="min-w-0 flex-1 text-xs">
                  <div className="font-semibold truncate">
                    {log.userName} · <span className="text-theme-primary">{log.action}</span>
                  </div>
                  <div className="text-neutral-600 dark:text-neutral-400 truncate">
                    {log.objectType}: {log.objectLabel}
                  </div>
                  <div className="text-[10px] text-neutral-400 font-mono-num mt-0.5">
                    {formatDateTimeIndo(log.timestamp, language)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Share & Multi-Device Access Modal */}
      <ShareAccessModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        defaultTarget="PORTAL"
        activePeriod={selectedPeriod}
      />

      {/* Quick Tambah & Ambil Obat PKK Modal */}
      <PkkQuickOperationsModal
        open={pkkQuickModal.open}
        onClose={() => setPkkQuickModal((prev) => ({ ...prev, open: false }))}
        initialTab={pkkQuickModal.tab}
        initialMedicineId={pkkQuickModal.medicineId}
        initialTxType={pkkQuickModal.txType}
      />
    </div>
  );
};
