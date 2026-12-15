import React, { useMemo, useRef, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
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
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileCheck2,
  PackageX,
  PenTool,
  Pill,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useSupplyHub } from '../../context/SupplyHubContext';
import { useTheme } from '../../context/ThemeContext';
import { formatDateTimeIndo, formatPeriodLong, formatPeriodShort } from '../../utils/format';
import {
  ensurePkkPurchaseSignatureGroups,
  hasPkkItemsInRequest,
  isPkkOrderSlotReadyToSign,
  normalizePkkPurchaseOrder,
} from '../../utils/pkkAccess';
import { evaluatePkkExpiry, formatPkkExpiredLabel } from '../../utils/pkkExpiry';
import { buildPkkOrderRecommendations } from '../../utils/pkkOrderRecommendation';
import { CountUp } from '../common/CountUp';
import { ReportStepper } from '../common/ReportStepper';

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export const PkkDedicatedDashboard: React.FC = () => {
  const { user } = useAuth();
  const { store } = useSupplyHub();
  const { activePreset } = useTheme();
  const { tr, language } = useLanguage();
  const navigate = useNavigate();

  const pkkReports = useMemo(
    () =>
      store.reports
        .filter((r) => r.jenis === 'OBAT_PKK')
        .sort((a, b) => b.period.localeCompare(a.period)),
    [store.reports]
  );

  const pkkOrders = useMemo(
    () =>
      (store.pkkPurchaseRequests || [])
        .map((o) => normalizePkkPurchaseOrder(o, store.users))
        .sort((a, b) => b.period.localeCompare(a.period)),
    [store.pkkPurchaseRequests, store.users]
  );

  const defaultPeriod = useMemo(() => {
    const ym = getCurrentYearMonth();
    if (pkkReports.some((r) => r.period === ym)) return ym;
    if (pkkReports[0]?.period) return pkkReports[0].period;
    if (pkkOrders[0]?.period) return pkkOrders[0].period;
    const latestTx = [...(store.pkkTransactions || [])].sort((a, b) =>
      b.period.localeCompare(a.period)
    )[0];
    return latestTx?.period || ym;
  }, [pkkOrders, pkkReports, store.pkkTransactions]);

  const [selectedPeriod, setSelectedPeriod] = useState<string>(defaultPeriod);
  const userPickedRef = useRef(false);

  useEffect(() => {
    if (!userPickedRef.current && selectedPeriod !== defaultPeriod) {
      setSelectedPeriod(defaultPeriod);
    }
  }, [defaultPeriod, selectedPeriod]);

  const availablePeriods = useMemo(() => {
    const set = new Set<string>([selectedPeriod]);
    pkkReports.forEach((r) => set.add(r.period));
    pkkOrders.forEach((o) => set.add(o.period));
    (store.pkkTransactions || []).forEach((t) => set.add(t.period));
    return Array.from(set).sort().reverse();
  }, [pkkOrders, pkkReports, selectedPeriod, store.pkkTransactions]);

  const activeMeds = useMemo(
    () => (store.pkkMedicines || []).filter((m) => !m.archived),
    [store.pkkMedicines]
  );

  const pkkMedIds = useMemo(
    () => new Set((store.pkkMedicines || []).map((m) => m.id)),
    [store.pkkMedicines]
  );

  const pendingPkkRequests = useMemo(
    () =>
      (store.itemRequests || []).filter(
        (r) => r.status === 'MENUNGGU' && hasPkkItemsInRequest(r, pkkMedIds)
      ),
    [pkkMedIds, store.itemRequests]
  );

  const pkkMetrics = useMemo(() => {
    let expired = 0;
    let critical3m = 0;
    let warning6m = 0;
    let safeExpiry = 0;
    let criticalStock = 0;
    let outOfStock = 0;
    let totalUnits = 0;

    const urgentItems: Array<{
      id: string;
      codeObat: string;
      namaObat: string;
      uom: string;
      currentStock: number;
      minStock: number;
      expiredLabel: string;
      statusLabel: string;
      level: 'EXPIRED' | 'CRITICAL_3M' | 'WARNING_6M' | 'SAFE';
      monthsRemaining: number;
      isLowStock: boolean;
    }> = [];

    for (const med of activeMeds) {
      totalUnits += med.currentStock || 0;
      const isLow = med.currentStock <= med.minStock;
      if (med.currentStock <= 0) outOfStock += 1;
      if (isLow) criticalStock += 1;

      const ev = evaluatePkkExpiry(med.expiredDate, selectedPeriod);
      if (ev.level === 'EXPIRED') expired += 1;
      else if (ev.level === 'CRITICAL_3M') critical3m += 1;
      else if (ev.level === 'WARNING_6M') warning6m += 1;
      else safeExpiry += 1;

      if ((ev.level !== 'SAFE' && ev.level !== 'NO_EXPIRY') || isLow) {
        urgentItems.push({
          id: med.id,
          codeObat: med.codeObat,
          namaObat: med.namaObat,
          uom: med.uom,
          currentStock: med.currentStock,
          minStock: med.minStock,
          expiredLabel: med.expiredLabel || formatPkkExpiredLabel(med.expiredDate, language),
          statusLabel: language === 'en' ? ev.labelEn : ev.labelId,
          level: ev.level === 'NO_EXPIRY' ? 'SAFE' : ev.level,
          monthsRemaining: ev.monthsRemaining ?? 99,
          isLowStock: isLow,
        });
      }
    }

    urgentItems.sort((a, b) => {
      const rank = { EXPIRED: 0, CRITICAL_3M: 1, WARNING_6M: 2, SAFE: 3 };
      if (rank[a.level] !== rank[b.level]) return rank[a.level] - rank[b.level];
      return a.currentStock - b.currentStock;
    });

    const periodTxs = (store.pkkTransactions || []).filter((t) => t.period === selectedPeriod);
    let pakaiPkk = 0;
    let pakaiDept = 0;
    let pakaiP3k = 0;
    let terimaQty = 0;
    for (const tx of periodTxs) {
      if (tx.type === 'PAKAI_PKK') pakaiPkk += tx.qty;
      else if (tx.type === 'PAKAI_DEPT') pakaiDept += tx.qty;
      else if (tx.type === 'PAKAI_P3K') pakaiP3k += tx.qty;
      else if (tx.type === 'TERIMA') terimaQty += tx.qty;
    }

    return {
      totalItems: activeMeds.length,
      totalUnits,
      expired,
      critical3m,
      warning6m,
      nearTotal: expired + critical3m + warning6m,
      safeExpiry,
      criticalStock,
      outOfStock,
      pakaiPkk,
      pakaiDept,
      pakaiP3k,
      totalPakai: pakaiPkk + pakaiDept + pakaiP3k,
      terimaQty,
      periodTxCount: periodTxs.length,
      urgentItems: urgentItems.slice(0, 8),
    };
  }, [activeMeds, language, selectedPeriod, store.pkkTransactions]);

  // 8-Month PKK Inbound vs Outbound Trend
  const monthlySeries = useMemo(() => {
    const periodSet = new Set<string>();
    (store.pkkTransactions || []).forEach((t) => periodSet.add(t.period));
    if (periodSet.size === 0) periodSet.add(selectedPeriod);

    const sortedPeriods = Array.from(periodSet).sort().slice(-8);
    return sortedPeriods.map((period) => {
      let terima = 0;
      let pakai = 0;
      (store.pkkTransactions || [])
        .filter((t) => t.period === period)
        .forEach((t) => {
          if (t.type === 'TERIMA') terima += t.qty;
          else if (t.type === 'PAKAI_PKK' || t.type === 'PAKAI_DEPT' || t.type === 'PAKAI_P3K') {
            pakai += t.qty;
          }
        });
      return {
        period,
        label: formatPeriodShort(period, language),
        terima,
        pakai,
      };
    });
  }, [language, selectedPeriod, store.pkkTransactions]);

  const channelBreakdown = useMemo(
    () => [
      { name: tr('Klinik PKK', 'PKK Clinic'), value: pkkMetrics.pakaiPkk, color: '#057A55' },
      { name: tr('Departemen', 'Departments'), value: pkkMetrics.pakaiDept, color: '#0F4C81' },
      { name: tr('Kotak P3K', 'First-Aid Kits'), value: pkkMetrics.pakaiP3k, color: '#D97706' },
    ].filter((c) => c.value > 0),
    [pkkMetrics.pakaiDept, pkkMetrics.pakaiP3k, pkkMetrics.pakaiPkk, tr]
  );

  const activeOrder = useMemo(
    () => pkkOrders.find((o) => o.period === selectedPeriod) || pkkOrders[0],
    [pkkOrders, selectedPeriod]
  );

  const activeOrderRecCount = useMemo(() => {
    if (!activeOrder) return 0;
    return buildPkkOrderRecommendations(
      store.pkkMedicines || [],
      store.pkkTransactions || [],
      activeOrder.rows,
      activeOrder.period,
      language
    ).filter((r) => !r.alreadyInOrder).length;
  }, [activeOrder, language, store.pkkMedicines, store.pkkTransactions]);

  const activeReport = useMemo(
    () => pkkReports.find((r) => r.period === selectedPeriod) || pkkReports[0],
    [pkkReports, selectedPeriod]
  );

  const myPendingTasks = useMemo(() => {
    if (!user) return [];
    const tasks: Array<{
      id: string;
      kind: 'ORDER' | 'REPORT';
      docNo: string;
      title: string;
      stageLabel: string;
      to: string;
    }> = [];

    pkkOrders
      .filter((o) => !o.locked)
      .forEach((o) => {
        const groups = ensurePkkPurchaseSignatureGroups(o, store.users);
        groups.forEach((g) => {
          if (!isPkkOrderSlotReadyToSign(groups, g.stage)) return;
          g.slots.forEach((s) => {
            if (s.status === 'PENDING' && s.allowedUserId === user.id) {
              tasks.push({
                id: `${o.id}-${s.id}`,
                kind: 'ORDER',
                docNo: o.documentNo,
                title: `${tr('Request Obat PKK', 'PKK Med Order')} · ${formatPeriodLong(o.period, language)}`,
                stageLabel: g.label.replace(/,$/, ''),
                to: '/app/pkk-orders',
              });
            }
          });
        });
      });

    pkkReports
      .filter((r) => !r.locked)
      .forEach((r) => {
        const dil = r.signatureGroups.find((g) => g.stage === 'DILAPORKAN');
        const dic = r.signatureGroups.find((g) => g.stage === 'DICHECK');
        const dilDone = !dil || dil.slots.every((s) => s.status === 'SIGNED');
        const dicDone = !dic || dic.slots.every((s) => s.status === 'SIGNED');

        r.signatureGroups.forEach((g) => {
          const ready =
            g.stage === 'DILAPORKAN' ||
            (g.stage === 'DICHECK' && dilDone) ||
            (g.stage === 'MENGETAHUI' && dilDone && dicDone);
          if (!ready) return;
          g.slots.forEach((s) => {
            if (s.status === 'PENDING' && s.allowedUserId === user.id) {
              tasks.push({
                id: `${r.id}-${s.id}`,
                kind: 'REPORT',
                docNo: r.documentId,
                title: `${r.title} (${r.periodLabel})`,
                stageLabel: g.label.replace(/,$/, ''),
                to: '/app/signatures',
              });
            }
          });
        });
      });

    return tasks;
  }, [language, pkkOrders, pkkReports, store.users, tr, user]);

  const activeOrderGroups = useMemo(
    () =>
      activeOrder
        ? [...ensurePkkPurchaseSignatureGroups(activeOrder, store.users)].sort(
            (a, b) => a.order - b.order
          )
        : [],
    [activeOrder, store.users]
  );

  return (
    <div className="space-y-6">
      {/* Klinik PKK Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-gradient-to-r from-emerald-50/80 via-white to-teal-50/50 dark:from-emerald-950/30 dark:via-[#171A1F] dark:to-teal-950/20 p-5 shadow-xs">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-md bg-emerald-100 dark:bg-emerald-900/60 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200">
            <Pill className="h-3.5 w-3.5" />
            {tr('Workspace Khusus Klinik PKK · Kesehatan Kerja', 'Dedicated PKK Clinic Workspace · Occupational Health')}
          </div>
          <h2 className="mt-1.5 text-xl font-extrabold font-display text-neutral-900 dark:text-white">
            {tr('Dashboard Operasional Obat & Klinik PKK', 'PKK Clinic & Medicine Operations Dashboard')}
          </h2>
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            {tr(
              `Akses khusus ${user?.name || 'Tim PKK'} (${user?.jabatan || 'Nakes PKK'}) — memantau stok obat, expiry date, request pembelian, laporan A3 & pengesahan TTD digital PKK.`,
              `Dedicated view for ${user?.name || 'PKK Team'} (${user?.jabatan || 'PKK Medical Staff'}) — tracking medicine stock, expiry dates, purchase requests, A3 reports & digital signatures.`
            )}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
          <div className="flex items-center gap-2 px-3 min-h-[38px] py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs font-medium">
            <CalendarRange className="w-4 h-4 text-emerald-600 shrink-0" />
            <select
              value={selectedPeriod}
              onChange={(e) => {
                userPickedRef.current = true;
                setSelectedPeriod(e.target.value);
              }}
              aria-label={tr('Periode Dashboard PKK', 'PKK Dashboard Period')}
              className="w-full sm:w-auto bg-transparent font-semibold focus:outline-none cursor-pointer"
            >
              {availablePeriods.map((p) => (
                <option key={p} value={p} className="dark:bg-neutral-900">
                  {formatPeriodLong(p, language)} ({p})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/app/requests')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-300/80 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100/70 dark:hover:bg-amber-950/50 px-3.5 min-h-[38px] py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 transition cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {tr('Approval Obat PKK', 'PKK Approvals')}
                {pendingPkkRequests.length > 0 ? ` (${pendingPkkRequests.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/app/pkk-orders')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 px-3.5 min-h-[38px] py-2 text-xs font-semibold text-white shadow-xs transition cursor-pointer"
            >
              <ClipboardList className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tr('Request Obat PKK', 'PKK Orders')}</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/app/pkk-medicines')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-50 dark:hover:bg-neutral-800 px-3.5 min-h-[38px] py-2 text-xs font-semibold transition cursor-pointer"
            >
              <Pill className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">{tr('Stok & Logbook', 'Stock & Logbook')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 4 PKK KPI Cards (2x2 on mobile/tablet, 4-col on desktop) */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <div
          onClick={() => navigate('/app/pkk-medicines')}
          className="cursor-pointer rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5 hover:border-emerald-400 transition"
        >
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="truncate">{tr('Katalog Obat & Alkes PKK', 'PKK Medicine Catalog')}</span>
            <Pill className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num">
            <CountUp value={pkkMetrics.totalItems} />{' '}
            <span className="text-[11px] sm:text-xs font-sans font-semibold text-neutral-500">
              {tr('Item', 'Items')}
            </span>
          </div>
          <div className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-neutral-500 truncate">
            {tr('Stok fisik:', 'Units:')}{' '}
            <strong className="font-mono-num text-neutral-800 dark:text-neutral-200">
              {pkkMetrics.totalUnits.toLocaleString('id-ID')}
            </strong>
          </div>
        </div>

        <div
          onClick={() => navigate('/app/pkk-medicines')}
          className="cursor-pointer rounded-2xl border border-rose-200/80 dark:border-rose-900/50 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5 hover:border-rose-400 transition"
        >
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="truncate">{tr('Expiry (< 6 Bln) & Kritis', 'Expiry (< 6 Mo) & Crit')}</span>
            <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
          </div>
          <div className="mt-1.5 sm:mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
            <span className="text-xl sm:text-2xl font-extrabold font-mono-num text-rose-600">
              <CountUp value={pkkMetrics.nearTotal} />
            </span>
            <span className="text-[11px] sm:text-xs font-semibold text-neutral-500">
              ED ({pkkMetrics.expired} exp · {pkkMetrics.critical3m} &lt;3{tr('b', 'm')})
            </span>
          </div>
          <div className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-amber-700 dark:text-amber-400 truncate">
            {pkkMetrics.criticalStock} {tr('stok ≤ min', 'low stock')} ({pkkMetrics.outOfStock}{' '}
            {tr('habis', 'empty')})
          </div>
        </div>

        <div
          onClick={() => navigate('/app/pkk-medicines')}
          className="cursor-pointer rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5 hover:border-sky-400 transition"
        >
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="truncate">{tr('Pemakaian Bulan Ini', 'Monthly Clinic Usage')}</span>
            <PackageX className="w-4 h-4 text-sky-600 shrink-0" />
          </div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num text-sky-700 dark:text-sky-400">
            <CountUp value={pkkMetrics.totalPakai} />{' '}
            <span className="text-[11px] sm:text-xs font-sans font-semibold text-neutral-500">
              {tr('Unit', 'Units')}
            </span>
          </div>
          <div className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-neutral-500 truncate">
            +{pkkMetrics.terimaQty} {tr('terima', 'in')} · {pkkMetrics.periodTxCount} log
          </div>
        </div>

        <div
          onClick={() => navigate('/app/signatures')}
          className="cursor-pointer rounded-2xl border border-teal-200/80 dark:border-teal-900/50 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5 hover:border-teal-500 transition"
        >
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs text-neutral-500">
            <span className="truncate">{tr('Antrean TTD Saya', 'My Pending Signs')}</span>
            <PenTool className="w-4 h-4 text-teal-600 shrink-0" />
          </div>
          <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num text-teal-700 dark:text-teal-400">
            <CountUp value={myPendingTasks.length} />{' '}
            <span className="text-[11px] sm:text-xs font-sans font-semibold text-neutral-500">
              {tr('Dokumen', 'Docs')}
            </span>
          </div>
          <div className="mt-1 sm:mt-1.5 text-[11px] sm:text-xs text-neutral-500 truncate">
            {activeOrderRecCount > 0
              ? tr(
                  `${activeOrderRecCount} saran belum masuk request`,
                  `${activeOrderRecCount} restock items pending`
                )
              : tr('Saran order sudah lengkap', 'All restock items added')}
          </div>
        </div>
      </div>

      {/* Charts Row: Monthly PKK Usage Trend + Consumption Channel Mix */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold">
                {tr('Tren Penerimaan vs Pemakaian Obat PKK', 'PKK Medicine Receipts vs Usage Trend')}
              </h3>
              <p className="text-xs text-neutral-500">
                {tr(
                  'Perbandingan arus barang masuk (TERIMA) dengan distribusi ke Klinik PKK, Departemen, dan Kotak P3K.',
                  'Comparing inbound medicine receipts (TERIMA) with distribution to PKK Clinic, Departments, and First-Aid kits.'
                )}
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="terima"
                  name={tr('Terima (Masuk)', 'Received')}
                  stroke="#057A55"
                  fill="#057A55"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="pakai"
                  name={tr('Pakai (Keluar)', 'Consumed')}
                  stroke={activePreset.primary}
                  fill={activePreset.primary}
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 flex flex-col justify-between space-y-3">
          <div>
            <h3 className="text-sm font-bold">
              {tr('Distribusi Pemakaian Bulan Ini', 'Monthly Usage Breakdown')}
            </h3>
            <p className="text-xs text-neutral-500">
              {formatPeriodLong(selectedPeriod, language)}
            </p>
          </div>

          {channelBreakdown.length === 0 ? (
            <div className="py-12 text-center text-xs text-neutral-400">
              {tr('Belum ada transaksi keluar di periode ini.', 'No outbound usage recorded in this period.')}
            </div>
          ) : (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={channelBreakdown}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={44}
                    outerRadius={72}
                    paddingAngle={3}
                  >
                    {channelBreakdown.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-full bg-[#057A55]" />
                {tr('Klinik PKK', 'PKK Clinic')}
              </span>
              <strong className="font-mono-num">{pkkMetrics.pakaiPkk}</strong>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0F4C81]" />
                {tr('Departemen', 'Departments')}
              </span>
              <strong className="font-mono-num">{pkkMetrics.pakaiDept}</strong>
            </div>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                <span className="w-2.5 h-2.5 rounded-full bg-[#D97706]" />
                {tr('Kotak P3K', 'First-Aid Kits')}
              </span>
              <strong className="font-mono-num">{pkkMetrics.pakaiP3k}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Urgent Expiry & Stock List + My Pending Signatures / Workflow */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                {tr('Prioritas Expiry Date (< 6 Bln) & Stok Kritis PKK', 'Priority Expiry (< 6 Mo) & Critical PKK Stock')}
              </h3>
              <p className="text-xs text-neutral-500">
                {tr(
                  'Item obat yang memerlukan penggantian batch atau pengadaan segera pada form Request Obat PKK.',
                  'Medicines requiring batch replacement or urgent restock via PKK Purchase Request.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/app/pkk-orders')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {tr('Buat Request', 'Create Request')}
            </button>
          </div>

          {pkkMetrics.urgentItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 py-10 text-center text-xs text-neutral-500">
              {tr('Seluruh stok & tanggal kedaluwarsa obat PKK dalam kondisi aman.', 'All PKK medicine stocks & expiry dates are safe.')}
            </div>
          ) : (
            <>
              {/* Mobile Cards (<sm) */}
              <div className="sm:hidden space-y-2">
                {pkkMetrics.urgentItems.map((it) => (
                  <div
                    key={it.id}
                    className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3 space-y-1.5 bg-neutral-50/40 dark:bg-[#0F1114]/50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold leading-snug">{it.namaObat}</div>
                        <div className="text-[10px] font-mono-num text-neutral-500">
                          {it.codeObat} · ED: {it.expiredLabel}
                        </div>
                      </div>
                      <span
                        className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                          it.level === 'EXPIRED'
                            ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                            : it.level === 'CRITICAL_3M'
                            ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                            : it.level === 'WARNING_6M'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                        }`}
                      >
                        {it.level === 'SAFE' ? tr('STOK KRITIS', 'LOW STOCK') : it.statusLabel}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono-num text-neutral-500">
                      {tr('Stok:', 'Stock:')}{' '}
                      <strong className={it.isLowStock ? 'text-rose-600' : 'text-neutral-800 dark:text-neutral-200'}>
                        {it.currentStock}
                      </strong>{' '}
                      / {it.minStock} {it.uom}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table (sm+) */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-neutral-800 text-[11px] uppercase text-neutral-500">
                      <th className="py-2 pr-2">{tr('Obat / Alkes', 'Medicine / Supply')}</th>
                      <th className="py-2 px-2 text-center">{tr('Stok / Min', 'Stock / Min')}</th>
                      <th className="py-2 px-2">{tr('Expired', 'Expiry')}</th>
                      <th className="py-2 pl-2 text-right">{tr('Status', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {pkkMetrics.urgentItems.map((it) => (
                      <tr key={it.id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30">
                        <td className="py-2.5 pr-2">
                          <div className="font-bold text-neutral-900 dark:text-neutral-100">{it.namaObat}</div>
                          <div className="text-[10px] font-mono-num text-neutral-500">{it.codeObat}</div>
                        </td>
                        <td className="py-2.5 px-2 text-center font-mono-num">
                          <span className={it.isLowStock ? 'font-bold text-rose-600' : 'font-semibold'}>
                            {it.currentStock}
                          </span>{' '}
                          <span className="text-neutral-400">/ {it.minStock} {it.uom}</span>
                        </td>
                        <td className="py-2.5 px-2 text-[11px] text-neutral-600 dark:text-neutral-300">
                          {it.expiredLabel}
                        </td>
                        <td className="py-2.5 pl-2 text-right">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              it.level === 'EXPIRED'
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                : it.level === 'CRITICAL_3M'
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                : it.level === 'WARNING_6M'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                            }`}
                          >
                            {it.level === 'SAFE' ? tr('STOK KRITIS', 'LOW STOCK') : it.statusLabel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Right Column: Pending PKK Employee Pickup Approvals + Sign Queue + Latest PKK Request & Report Status */}
        <div className="xl:col-span-5 space-y-5">
          {pendingPkkRequests.length > 0 && (
            <div className="rounded-2xl border border-amber-200/90 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold flex items-center gap-2 text-amber-900 dark:text-amber-200">
                  <ClipboardCheck className="w-4 h-4 text-amber-600" />
                  {tr('Permintaan Obat PKK Karyawan', 'Employee PKK Medicine Requests')} ({pendingPkkRequests.length})
                </h3>
                <button
                  type="button"
                  onClick={() => navigate('/app/requests')}
                  className="text-xs font-semibold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer shrink-0"
                >
                  {tr('Proses Approval', 'Process Approvals')} →
                </button>
              </div>
              <div className="space-y-2">
                {pendingPkkRequests.slice(0, 3).map((req) => (
                  <button
                    key={req.id}
                    type="button"
                    onClick={() => navigate('/app/requests')}
                    className="w-full text-left p-3 rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-white dark:bg-[#171A1F] hover:border-amber-400 flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate text-neutral-900 dark:text-white">
                        {req.requesterName} · {req.requesterSection}
                      </div>
                      <div className="text-[11px] text-neutral-500 truncate">
                        {req.items
                          .filter((it) => it.jenis === 'OBAT_PKK' || pkkMedIds.has(it.itemId))
                          .map((it) => `${it.itemName} (${it.qty} ${it.uom})`)
                          .join(', ')}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-amber-600 text-white px-2.5 py-1 text-[11px] font-semibold shrink-0">
                      {tr('Tinjau', 'Review')}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Clock className="w-4 h-4 text-teal-600" />
                {tr('Menunggu Tanda Tangan Anda', 'Awaiting Your Signature')} ({myPendingTasks.length})
              </h3>
              <button
                type="button"
                onClick={() => navigate('/app/signatures')}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                {tr('Semua TTD', 'All Signs')} →
              </button>
            </div>

            {myPendingTasks.length === 0 ? (
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/50 p-4 flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {tr(
                  'Tidak ada dokumen PKK yang menunggu tanda tangan Anda pada tahap aktif saat ini.',
                  'No PKK documents awaiting your digital signature at the current stage.'
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {myPendingTasks.map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => navigate(task.to)}
                    className="w-full text-left p-3 rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/40 dark:bg-teal-950/20 hover:bg-teal-50 dark:hover:bg-teal-950/30 flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{task.title}</div>
                      <div className="text-[11px] text-neutral-500">
                        {task.docNo} · {task.stageLabel}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-teal-600 text-white px-2.5 py-1 text-[11px] font-semibold shrink-0">
                      <PenTool className="w-3 h-3" />
                      {tr('TTD', 'Sign')}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeOrder && (
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-1.5">
                    <FileCheck2 className="w-4 h-4 text-teal-600" />
                    {tr('Status Request Obat PKK', 'PKK Order Workflow')}
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    {activeOrder.documentNo} · {formatPeriodLong(activeOrder.period, language)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/app/pkk-orders')}
                  className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  {tr('Buka', 'Open')} <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {activeOrderGroups.map((g, i) => {
                  const slot = g.slots[0];
                  const signed = slot?.status === 'SIGNED';
                  return (
                    <div
                      key={g.id}
                      className={`rounded-xl border p-2.5 text-[11px] ${
                        signed
                          ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/20'
                          : 'border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900'
                      }`}
                    >
                      <div className="font-bold text-neutral-500">
                        {i + 1}. {g.stage === 'DILAPORKAN' ? 'Paramedis' : g.stage === 'DICHECK' ? 'Dokter' : 'Manager'}
                      </div>
                      <div className="font-semibold truncate mt-0.5 text-neutral-900 dark:text-neutral-100">
                        {slot?.name || '-'}
                      </div>
                      <div className={`text-[10px] mt-1 ${signed ? 'text-emerald-700 font-semibold' : 'text-neutral-400'}`}>
                        {signed && slot?.signedAt
                          ? formatDateTimeIndo(slot.signedAt, language)
                          : tr('Menunggu TTD', 'Pending')}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeReport && (
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold">{activeReport.title}</h3>
                  <p className="text-[11px] text-neutral-500">
                    {activeReport.documentId} · {activeReport.periodLabel}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/app/reports')}
                  className="text-xs font-semibold text-theme-primary hover:underline cursor-pointer"
                >
                  {tr('Buka Laporan', 'Open Report')} →
                </button>
              </div>
              <ReportStepper report={activeReport} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
