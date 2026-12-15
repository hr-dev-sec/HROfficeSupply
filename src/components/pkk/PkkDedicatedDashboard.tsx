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
  ArrowDownCircle,
  ArrowRight,
  ArrowUpCircle,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileCheck2,
  Minus,
  PackageX,
  PenTool,
  Pill,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useSupplyHub } from '../../context/SupplyHubContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import type { PkkTransactionType } from '../../types';
import { formatDateTimeIndo, formatPeriodLong, formatPeriodShort } from '../../utils/format';
import {
  ensurePkkPurchaseSignatureGroups,
  isPkkOrderSlotReadyToSign,
  normalizePkkPurchaseOrder,
} from '../../utils/pkkAccess';
import { evaluatePkkExpiry, formatPkkExpiredLabel } from '../../utils/pkkExpiry';
import { buildPkkOrderRecommendations } from '../../utils/pkkOrderRecommendation';
import { CountUp } from '../common/CountUp';
import { ReportStepper } from '../common/ReportStepper';
import { PkkQuickOperationsModal, type PkkQuickModalTab } from './PkkQuickOperationsModal';

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export const PkkDedicatedDashboard: React.FC = () => {
  const { user, canOperatePkk } = useAuth();
  const { store, recordPkkTransactions } = useSupplyHub();
  const { activePreset } = useTheme();
  const { tr, language } = useLanguage();
  const { toast } = useToast();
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
    () =>
      (store.pkkMedicines || [])
        .filter((m) => !m.archived)
        .sort((a, b) => a.codeObat.localeCompare(b.codeObat, 'id')),
    [store.pkkMedicines]
  );

  // Quick Dashboard Modal & Inline Operasional Tambah/Ambil state
  const [quickModal, setQuickModal] = useState<{
    open: boolean;
    tab: PkkQuickModalTab;
    medicineId?: string;
    txType?: PkkTransactionType;
  }>({ open: false, tab: 'AMBIL' });

  const [opsSearch, setOpsSearch] = useState('');
  const [opsFilter, setOpsFilter] = useState<'ALL' | 'AVAILABLE' | 'LOW_OR_ED'>('ALL');
  const [inlineMedId, setInlineMedId] = useState<string>('');
  const [inlineMode, setInlineMode] = useState<'AMBIL' | 'TAMBAH'>('AMBIL');
  const [inlineTakeType, setInlineTakeType] = useState<
    'PAKAI_PKK' | 'PAKAI_DEPT' | 'PAKAI_P3K' | 'EXPIRED_DISPOSAL'
  >('PAKAI_PKK');
  const [inlineQty, setInlineQty] = useState<number>(1);
  const [inlineDate, setInlineDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [inlineNote, setInlineNote] = useState('');

  useEffect(() => {
    if (!inlineMedId && activeMeds.length > 0) {
      const firstAvail = activeMeds.find((m) => m.currentStock > 0) || activeMeds[0];
      setInlineMedId(firstAvail.id);
    }
  }, [activeMeds, inlineMedId]);

  const filteredOpsMeds = useMemo(() => {
    const q = opsSearch.trim().toLowerCase();
    return activeMeds.filter((m) => {
      const ev = evaluatePkkExpiry(m.expiredDate, selectedPeriod);
      const isCrit =
        m.currentStock <= m.minStock ||
        ev.level === 'EXPIRED' ||
        ev.level === 'CRITICAL_3M' ||
        ev.level === 'WARNING_6M';
      if (opsFilter === 'AVAILABLE' && (m.currentStock <= 0 || ev.level === 'EXPIRED')) return false;
      if (opsFilter === 'LOW_OR_ED' && !isCrit) return false;
      if (!q) return true;
      return (
        m.namaObat.toLowerCase().includes(q) ||
        m.codeObat.toLowerCase().includes(q) ||
        (m.location || '').toLowerCase().includes(q)
      );
    });
  }, [activeMeds, opsFilter, opsSearch, selectedPeriod]);

  const selectedInlineMed = useMemo(
    () => activeMeds.find((m) => m.id === inlineMedId) || activeMeds[0],
    [activeMeds, inlineMedId]
  );

  const selectedInlineExpiry = useMemo(
    () => (selectedInlineMed ? evaluatePkkExpiry(selectedInlineMed.expiredDate, selectedPeriod) : null),
    [selectedInlineMed, selectedPeriod]
  );

  const recentPkkTxs = useMemo(
    () =>
      [...(store.pkkTransactions || [])]
        .sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date))
        .slice(0, 4),
    [store.pkkTransactions]
  );

  const openQuickActionModal = (
    tab: PkkQuickModalTab,
    medicineId?: string,
    txType?: PkkTransactionType
  ) => {
    setQuickModal({ open: true, tab, medicineId, txType });
  };

  const handleSelectInlineMed = (medId: string, nextMode?: 'AMBIL' | 'TAMBAH') => {
    setInlineMedId(medId);
    const med = activeMeds.find((m) => m.id === medId);
    if (nextMode) setInlineMode(nextMode);
    if (nextMode !== 'TAMBAH' && med && evaluatePkkExpiry(med.expiredDate, selectedPeriod).level === 'EXPIRED') {
      setInlineTakeType('EXPIRED_DISPOSAL');
    } else if (inlineTakeType === 'EXPIRED_DISPOSAL' && med && evaluatePkkExpiry(med.expiredDate, selectedPeriod).level !== 'EXPIRED') {
      setInlineTakeType('PAKAI_PKK');
    }
    setInlineQty(1);
  };

  const handleInlineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canOperatePkk || !selectedInlineMed) return;
    const isExpired = selectedInlineExpiry?.level === 'EXPIRED';
    if (inlineMode === 'AMBIL') {
      if (selectedInlineMed.currentStock <= 0) {
        toast(
          tr('Stok obat kosong', 'Medicine is out of stock'),
          'error',
          tr('Gunakan mode Tambah Stok terlebih dahulu.', 'Use Add Stock mode first.')
        );
        return;
      }
      if (isExpired && inlineTakeType !== 'EXPIRED_DISPOSAL') {
        toast(
          tr('Obat sudah Expired', 'Medicine is expired'),
          'error',
          tr(
            'Obat Expired tidak dapat dipakai. Pilih Penarikan / Disposal Expired.',
            'Expired medicine cannot be used. Switch to Expired Disposal.'
          )
        );
        return;
      }
    }

    const safeQty =
      inlineMode === 'AMBIL'
        ? Math.max(1, Math.min(selectedInlineMed.currentStock, Math.round(inlineQty || 1)))
        : Math.max(1, Math.round(inlineQty || 1));

    const res = recordPkkTransactions(
      [
        {
          medicineId: selectedInlineMed.id,
          type: inlineMode === 'TAMBAH' ? 'TERIMA' : inlineTakeType,
          qty: safeQty,
          date: inlineDate,
          note: inlineNote.trim(),
        },
      ],
      user
    );
    if (!res.ok) {
      toast(tr('Transaksi Obat PKK gagal', 'PKK transaction failed'), 'error', res.error);
      return;
    }

    toast(
      inlineMode === 'TAMBAH'
        ? tr('Stok Obat PKK bertambah', 'PKK medicine stock added')
        : tr('Pengambilan Obat PKK tercatat', 'PKK medicine dispense recorded'),
      'success',
      `${selectedInlineMed.namaObat} (${inlineMode === 'TAMBAH' ? '+' : '-'}${safeQty} ${selectedInlineMed.uom})`
    );
    setInlineQty(1);
    setInlineNote('');
  };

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
            {canOperatePkk && (
              <>
                <button
                  type="button"
                  onClick={() => openQuickActionModal('TAMBAH_STOK')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 min-h-[38px] py-2 text-xs font-semibold text-white shadow-xs transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tr('Tambah Obat / Stok', 'Add Stock / Meds')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => openQuickActionModal('AMBIL')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-3.5 min-h-[38px] py-2 text-xs font-semibold text-white shadow-xs transition cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{tr('Ambil Obat PKK', 'Dispense Medicine')}</span>
                </button>
              </>
            )}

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

      {/* OPERASIONAL CEPAT: TAMBAH & AMBIL OBAT PKK LANGSUNG DARI DASHBOARD */}
      {canOperatePkk && (
        <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-white dark:bg-[#171A1F] p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold flex items-center gap-2">
                <Pill className="w-4 h-4 text-emerald-600 shrink-0" />
                {tr(
                  'Operasional Cepat: Tambah & Ambil Obat PKK',
                  'Quick Operations: Add & Dispense PKK Medicines'
                )}
              </h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                {tr(
                  'Pilih obat di daftar untuk langsung mencatat penambahan stok (TERIMA) atau pengambilan pemakaian Klinik PKK / Departemen / Kotak P3K.',
                  'Pick any medicine below to immediately record incoming stock (TERIMA) or dispense usage for PKK Clinic / Department / First-Aid Kits.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openQuickActionModal('OBAT_BARU')}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 text-xs font-semibold transition shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {tr('+ Jenis Obat Baru', '+ New Medicine Item')}
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Left: Quick Catalog Picker */}
            <div className="xl:col-span-7 space-y-3 min-w-0">
              <div className="flex flex-col sm:flex-row gap-2 text-xs">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={opsSearch}
                    onChange={(e) => setOpsSearch(e.target.value)}
                    placeholder={tr(
                      'Cari nama obat, kode (A-001), atau lokasi...',
                      'Search medicine name, code (A-001), or location...'
                    )}
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]"
                  />
                </div>
                <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800 shrink-0 overflow-x-auto">
                  {(
                    [
                      { id: 'ALL', label: tr('Semua', 'All') },
                      { id: 'AVAILABLE', label: tr('Tersedia', 'Available') },
                      { id: 'LOW_OR_ED', label: tr('Kritis / ED', 'Critical / ED') },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setOpsFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg font-semibold whitespace-nowrap transition cursor-pointer ${
                        opsFilter === f.id
                          ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                          : 'text-neutral-500'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-[340px] overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200/80 dark:border-neutral-800 rounded-xl">
                {filteredOpsMeds.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-500">
                    {tr('Tidak ada obat PKK yang sesuai filter.', 'No PKK medicines match the filter.')}
                  </div>
                ) : (
                  filteredOpsMeds.map((med) => {
                    const ev = evaluatePkkExpiry(med.expiredDate, selectedPeriod);
                    const isExpired = ev.level === 'EXPIRED';
                    const isSelected = selectedInlineMed?.id === med.id;
                    return (
                      <div
                        key={med.id}
                        onClick={() => handleSelectInlineMed(med.id)}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/25'
                            : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/35'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span className="font-mono-num text-[10px] font-bold text-theme-primary">
                              {med.codeObat}
                            </span>
                            <span className="font-bold text-neutral-900 dark:text-white truncate">
                              {med.namaObat}
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-500 flex flex-wrap items-center gap-x-2 mt-0.5">
                            <span className="font-mono-num">
                              {tr('Stok:', 'Stock:')}{' '}
                              <strong
                                className={
                                  med.currentStock <= 0
                                    ? 'text-red-600'
                                    : med.currentStock <= med.minStock
                                    ? 'text-amber-600'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {med.currentStock} {med.uom}
                              </strong>
                            </span>
                            {med.expiredDate && (
                              <span
                                className={
                                  isExpired
                                    ? 'text-red-600 font-semibold'
                                    : ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M'
                                    ? 'text-amber-600 font-semibold'
                                    : ''
                                }
                              >
                                ED: {med.expiredLabel || formatPkkExpiredLabel(med.expiredDate, language)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-1.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectInlineMed(med.id, 'TAMBAH')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            {tr('Tambah', 'Add')}
                          </button>
                          <button
                            type="button"
                            disabled={med.currentStock <= 0}
                            onClick={() => handleSelectInlineMed(med.id, 'AMBIL')}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
                              isExpired
                                ? 'border border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                : 'border border-neutral-300 dark:border-neutral-700 hover:border-rose-400 hover:text-rose-600'
                            }`}
                          >
                            <Minus className="w-3 h-3" />
                            {isExpired ? tr('Disposal', 'Dispose') : tr('Ambil', 'Take')}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right: Instant Tambah / Ambil Execution Form + Recent Logbook */}
            <div className="xl:col-span-5 space-y-3 min-w-0">
              <form
                onSubmit={handleInlineSubmit}
                className="rounded-xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0F1114]/80 p-4 space-y-3 text-xs"
              >
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-800">
                  <button
                    type="button"
                    onClick={() => {
                      setInlineMode('AMBIL');
                      setInlineQty(1);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                      inlineMode === 'AMBIL'
                        ? 'bg-white dark:bg-[#171A1F] text-rose-700 dark:text-rose-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    {tr('Ambil Obat (-)', 'Dispense (-)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInlineMode('TAMBAH');
                      setInlineQty(1);
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                      inlineMode === 'TAMBAH'
                        ? 'bg-white dark:bg-[#171A1F] text-emerald-700 dark:text-emerald-400 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                    }`}
                  >
                    <ArrowDownCircle className="w-3.5 h-3.5" />
                    {tr('Tambah Stok (+)', 'Add Stock (+)')}
                  </button>
                </div>

                {selectedInlineMed ? (
                  <>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#171A1F] border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono-num text-[10px] font-bold text-theme-primary">
                          {selectedInlineMed.codeObat}
                        </div>
                        <div className="font-bold text-neutral-900 dark:text-white truncate">
                          {selectedInlineMed.namaObat}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[10px] text-neutral-500">{tr('Stok', 'Stock')}</div>
                        <div
                          className={`font-mono-num font-extrabold ${
                            selectedInlineMed.currentStock <= 0
                              ? 'text-red-600'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {selectedInlineMed.currentStock} {selectedInlineMed.uom}
                        </div>
                      </div>
                    </div>

                    {inlineMode === 'AMBIL' && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: 'PAKAI_PKK', label: tr('Klinik PKK', 'PKK Clinic') },
                            { id: 'PAKAI_DEPT', label: tr('Dept. / Karyawan', 'Dept. / Staff') },
                            { id: 'PAKAI_P3K', label: tr('Kotak P3K', 'First-Aid Kit') },
                            { id: 'EXPIRED_DISPOSAL', label: tr('Disposal ED', 'ED Disposal') },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setInlineTakeType(opt.id)}
                            className={`px-2.5 py-1.5 rounded-lg border text-left font-semibold transition cursor-pointer ${
                              inlineTakeType === opt.id
                                ? opt.id === 'EXPIRED_DISPOSAL'
                                  ? 'border-red-500 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                  : 'border-theme-primary bg-emerald-50/70 dark:bg-emerald-950/30 text-theme-primary'
                                : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-neutral-600 dark:text-neutral-300'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {inlineMode === 'AMBIL' &&
                      selectedInlineExpiry?.level === 'EXPIRED' &&
                      inlineTakeType !== 'EXPIRED_DISPOSAL' && (
                        <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-900 text-red-700 dark:text-red-300 flex items-center justify-between gap-2 text-[11px]">
                          <span>{tr('Obat sudah Expired! Gunakan Disposal ED.', 'Expired! Use ED Disposal.')}</span>
                          <button
                            type="button"
                            onClick={() => setInlineTakeType('EXPIRED_DISPOSAL')}
                            className="px-2 py-1 rounded-lg bg-red-600 text-white font-semibold shrink-0 cursor-pointer"
                          >
                            {tr('Disposal', 'Dispose')}
                          </button>
                        </div>
                      )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-semibold mb-1">
                          {tr('Jumlah', 'Qty')} ({selectedInlineMed.uom})
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setInlineQty((v) => Math.max(1, v - 1))}
                            className="w-8 h-8 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={
                              inlineMode === 'AMBIL'
                                ? Math.max(1, selectedInlineMed.currentStock)
                                : undefined
                            }
                            value={inlineQty}
                            onChange={(e) => setInlineQty(Math.max(1, Number(e.target.value) || 1))}
                            className="w-full px-2 py-1.5 text-center rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] font-mono-num font-bold"
                          />
                          <button
                            type="button"
                            disabled={
                              inlineMode === 'AMBIL' && inlineQty >= selectedInlineMed.currentStock
                            }
                            onClick={() => setInlineQty((v) => v + 1)}
                            className="w-8 h-8 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block font-semibold mb-1">{tr('Tanggal', 'Date')}</label>
                        <input
                          type="date"
                          required
                          value={inlineDate}
                          onChange={(e) => setInlineDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] font-mono-num"
                        />
                      </div>
                    </div>

                    <input
                      type="text"
                      value={inlineNote}
                      onChange={(e) => setInlineNote(e.target.value)}
                      placeholder={
                        inlineMode === 'TAMBAH'
                          ? tr('Catatan terima (opsional, mis: PO/SJ)...', 'Receipt note (optional)...')
                          : tr('Penerima / pasien / departemen (opsional)...', 'Recipient / patient / dept (optional)...')
                      }
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F]"
                    />

                    <button
                      type="submit"
                      disabled={
                        inlineMode === 'AMBIL' &&
                        (selectedInlineMed.currentStock <= 0 ||
                          (selectedInlineExpiry?.level === 'EXPIRED' &&
                            inlineTakeType !== 'EXPIRED_DISPOSAL'))
                      }
                      className={`w-full py-2.5 rounded-xl text-white font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer ${
                        inlineMode === 'TAMBAH'
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : inlineTakeType === 'EXPIRED_DISPOSAL'
                          ? 'bg-red-600 hover:bg-red-700'
                          : 'bg-theme-primary bg-theme-primary-hover'
                      }`}
                    >
                      {inlineMode === 'TAMBAH' ? (
                        <>
                          <Plus className="w-3.5 h-3.5" />
                          {tr('Simpan Tambah Stok', 'Save Stock Addition')}
                        </>
                      ) : (
                        <>
                          <Minus className="w-3.5 h-3.5" />
                          {tr('Simpan Ambil Obat', 'Save Medicine Dispense')}
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <div className="py-6 text-center text-neutral-500">
                    {tr('Belum ada data obat PKK.', 'No PKK medicine data yet.')}
                  </div>
                )}
              </form>

              {recentPkkTxs.length > 0 && (
                <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between font-semibold text-neutral-500">
                    <span>{tr('Aktivitas Obat Terbaru', 'Recent Medicine Activity')}</span>
                    <button
                      type="button"
                      onClick={() => navigate('/app/pkk-medicines')}
                      className="text-theme-primary hover:underline cursor-pointer"
                    >
                      {tr('Logbook Lengkap', 'Full Logbook')} →
                    </button>
                  </div>
                  <div className="space-y-1">
                    {recentPkkTxs.map((tx) => (
                      <div key={tx.id} className="flex items-center justify-between gap-2">
                        <span className="truncate text-neutral-700 dark:text-neutral-300">
                          <strong className="font-mono-num text-neutral-500">{tx.date}</strong> ·{' '}
                          {tx.namaObat}
                        </span>
                        <span
                          className={`font-mono-num font-bold shrink-0 ${
                            tx.type === 'TERIMA' ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {tx.type === 'TERIMA' ? `+${tx.qty}` : `-${tx.qty}`} {tx.uom}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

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
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-mono-num text-neutral-500">
                        {tr('Stok:', 'Stock:')}{' '}
                        <strong className={it.isLowStock ? 'text-rose-600' : 'text-neutral-800 dark:text-neutral-200'}>
                          {it.currentStock}
                        </strong>{' '}
                        / {it.minStock} {it.uom}
                      </div>
                      {canOperatePkk && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openQuickActionModal('TAMBAH_STOK', it.id)}
                            className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold cursor-pointer"
                          >
                            + {tr('Tambah', 'Add')}
                          </button>
                          <button
                            type="button"
                            disabled={it.currentStock <= 0}
                            onClick={() =>
                              openQuickActionModal(
                                'AMBIL',
                                it.id,
                                it.level === 'EXPIRED' ? 'EXPIRED_DISPOSAL' : 'PAKAI_PKK'
                              )
                            }
                            className="px-2 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 text-[10px] font-bold disabled:opacity-40 cursor-pointer"
                          >
                            - {it.level === 'EXPIRED' ? tr('Disposal', 'Dispose') : tr('Ambil', 'Take')}
                          </button>
                        </div>
                      )}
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
                      <th className="py-2 px-2 text-right">{tr('Status', 'Status')}</th>
                      {canOperatePkk && (
                        <th className="py-2 pl-2 text-right">{tr('Aksi Cepat', 'Quick Action')}</th>
                      )}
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
                        <td className="py-2.5 px-2 text-right">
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
                        {canOperatePkk && (
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openQuickActionModal('TAMBAH_STOK', it.id)}
                                title={tr('Tambah Stok', 'Add Stock')}
                                className="px-2 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold cursor-pointer"
                              >
                                +
                              </button>
                              <button
                                type="button"
                                disabled={it.currentStock <= 0}
                                onClick={() =>
                                  openQuickActionModal(
                                    'AMBIL',
                                    it.id,
                                    it.level === 'EXPIRED' ? 'EXPIRED_DISPOSAL' : 'PAKAI_PKK'
                                  )
                                }
                                title={
                                  it.level === 'EXPIRED'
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
            </>
          )}
        </div>

        {/* Right Column: Sign Queue + Latest PKK Request & Report Status */}
        <div className="xl:col-span-5 space-y-5">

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

      <PkkQuickOperationsModal
        open={quickModal.open}
        onClose={() => setQuickModal((prev) => ({ ...prev, open: false }))}
        initialTab={quickModal.tab}
        initialMedicineId={quickModal.medicineId}
        initialTxType={quickModal.txType}
      />
    </div>
  );
};
