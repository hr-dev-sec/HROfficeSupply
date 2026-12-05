import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  ArrowDownCircle,
  ArrowLeftRight,
  ArrowUpCircle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Pill,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import type { PkkMedicineItem, PkkMedicineTransaction, PkkTransactionType } from '../types';
import { exportPkkLogbookToExcel, exportPkkLogbookToPdf } from '../utils/exportUtils';
import {
  evaluatePkkExpiry,
  formatPkkExpiredLabel,
  getCurrentYM,
  isPkkNearOrExpired,
  type PkkExpiryLevel,
} from '../utils/pkkExpiry';

type PkkTab = 'MASTER' | 'EXPIRY' | 'TRANSACTIONS';

const PKK_UOM_OPTIONS = ['PCS', 'TAB', 'KAP', 'CAP', 'STRIP', 'BOX', 'BOTOL', 'TUBE', 'SACHET', 'AMP', 'VIAL', 'FLS', 'ROLL', 'PAC', 'SET', 'POT'];

const TX_TYPE_LABELS: Record<
  PkkTransactionType,
  { id: string; en: string; badge: string; isIn: boolean }
> = {
  TERIMA: {
    id: 'Received / Masuk',
    en: 'Received / In',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
    isIn: true,
  },
  PAKAI_PKK: {
    id: 'Pemakaian Harian PKK',
    en: 'Daily Clinic Usage',
    badge: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
    isIn: false,
  },
  PAKAI_DEPT: {
    id: 'Pemakaian Departemen',
    en: 'Dept. Request Usage',
    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900',
    isIn: false,
  },
  PAKAI_P3K: {
    id: 'Pengisian P3K Dept.',
    en: 'Dept. First-Aid Box',
    badge: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
    isIn: false,
  },
  EXPIRED_DISPOSAL: {
    id: 'Penarikan / Disposal ED',
    en: 'Expired Disposal',
    badge: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
    isIn: false,
  },
  OPNAME_ADJ: {
    id: 'Penyesuaian Opname',
    en: 'Opname Adjustment',
    badge: 'bg-neutral-100 text-neutral-700 border-neutral-300 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700',
    isIn: true,
  },
};

export const PkkMedicinePage: React.FC = () => {
  const { user, isSuperAdmin, canEditOperational } = useAuth();
  const { tr, language } = useLanguage();
  const {
    store,
    upsertPkkMedicine,
    toggleArchivePkkMedicine,
    deletePkkMedicine,
    recordPkkTransactions,
    updatePkkTransaction,
    deletePkkTransaction,
  } = useSupplyHub();
  const { toast } = useToast();
  const navigate = useNavigate();

  const medicines = store.pkkMedicines || [];
  const transactions = store.pkkTransactions || [];

  // Default reference period: latest OBAT_PKK report period if exists, otherwise current month
  const defaultRefPeriod = useMemo(() => {
    const pkkReports = store.reports
      .filter((r) => r.jenis === 'OBAT_PKK')
      .sort((a, b) => b.period.localeCompare(a.period));
    return pkkReports[0]?.period || getCurrentYM();
  }, [store.reports]);

  const [refPeriod, setRefPeriod] = useState<string>(defaultRefPeriod);
  const [activeTab, setActiveTab] = useState<PkkTab>('MASTER');

  // Master filters & pagination
  const [search, setSearch] = useState('');
  const [expiryFilter, setExpiryFilter] = useState<'ALL' | PkkExpiryLevel | 'NEAR_OR_EXPIRED'>('ALL');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'ZERO' | 'OK'>('ALL');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Transaction filters & pagination
  const [txSearch, setTxSearch] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState<'ALL' | PkkTransactionType>('ALL');
  const [txPeriodFilter, setTxPeriodFilter] = useState<string>('ALL');
  const [txPage, setTxPage] = useState(1);
  const [txPageSize, setTxPageSize] = useState(20);

  // Add / Edit Medicine Modal
  const [medModalOpen, setMedModalOpen] = useState(false);
  const [editingMed, setEditingMed] = useState<PkkMedicineItem | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formUom, setFormUom] = useState('PCS');
  const [formNoExpiry, setFormNoExpiry] = useState(false);
  const [formExpiredDate, setFormExpiredDate] = useState('');
  const [formStock, setFormStock] = useState('0');
  const [formMinStock, setFormMinStock] = useState('2');
  const [formLocation, setFormLocation] = useState('Klinik PKK');
  const [formNotes, setFormNotes] = useState('');

  // Quick Transaction Modal
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txMedId, setTxMedId] = useState('');
  const [txType, setTxType] = useState<PkkTransactionType>('PAKAI_PKK');
  const [txQty, setTxQty] = useState('1');
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txRefNo, setTxRefNo] = useState('');
  const [txNote, setTxNote] = useState('');

  // Edit / Delete PKK Logbook Transaction Modals
  const [editingTx, setEditingTx] = useState<PkkMedicineTransaction | null>(null);
  const [editTxType, setEditTxType] = useState<PkkTransactionType>('PAKAI_PKK');
  const [editTxQty, setEditTxQty] = useState('1');
  const [editTxDate, setEditTxDate] = useState('');
  const [editTxRefNo, setEditTxRefNo] = useState('');
  const [editTxNote, setEditTxNote] = useState('');
  const [deleteTxTarget, setDeleteTxTarget] = useState<PkkMedicineTransaction | null>(null);
  const [exportingLogbook, setExportingLogbook] = useState(false);

  const canWrite = canEditOperational || isSuperAdmin;

  const activeMedicines = useMemo(() => medicines.filter((m) => !m.archived), [medicines]);

  // Evaluate expiry for every medicine relative to `refPeriod`
  const evaluatedList = useMemo(() => {
    return medicines.map((m) => ({
      med: m,
      expiry: evaluatePkkExpiry(m.expiredDate, refPeriod),
    }));
  }, [medicines, refPeriod]);

  // KPI metrics
  const kpi = useMemo(() => {
    const active = evaluatedList.filter((x) => !x.med.archived);
    const expiredCount = active.filter((x) => x.expiry.level === 'EXPIRED').length;
    const critical3mCount = active.filter((x) => x.expiry.level === 'CRITICAL_3M').length;
    const warning6mCount = active.filter((x) => x.expiry.level === 'WARNING_6M').length;
    const lowStockCount = active.filter((x) => x.med.currentStock <= x.med.minStock).length;
    const zeroStockCount = active.filter((x) => x.med.currentStock === 0).length;
    const periodUsage = transactions
      .filter(
        (t) =>
          t.period === refPeriod &&
          (t.type === 'PAKAI_PKK' || t.type === 'PAKAI_DEPT' || t.type === 'PAKAI_P3K')
      )
      .reduce((s, t) => s + t.qty, 0);

    return {
      totalActive: active.length,
      expiredCount,
      critical3mCount,
      warning6mCount,
      nearOrExpiredTotal: expiredCount + critical3mCount + warning6mCount,
      lowStockCount,
      zeroStockCount,
      periodUsage,
    };
  }, [evaluatedList, refPeriod, transactions]);

  // Filtered Master list
  const filteredMaster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluatedList
      .filter(({ med, expiry }) => {
        if (!showArchived && med.archived) return false;
        if (expiryFilter === 'NEAR_OR_EXPIRED') {
          if (!isPkkNearOrExpired(med.expiredDate, refPeriod)) return false;
        } else if (expiryFilter !== 'ALL' && expiry.level !== expiryFilter) {
          return false;
        }
        if (stockFilter === 'ZERO' && med.currentStock !== 0) return false;
        if (stockFilter === 'LOW' && med.currentStock > med.minStock) return false;
        if (stockFilter === 'OK' && med.currentStock <= med.minStock) return false;
        if (q) {
          return (
            med.codeObat.toLowerCase().includes(q) ||
            med.namaObat.toLowerCase().includes(q) ||
            med.location.toLowerCase().includes(q) ||
            med.uom.toLowerCase().includes(q) ||
            formatPkkExpiredLabel(med.expiredDate, language).toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => (a.med.sortOrder ?? 9999) - (b.med.sortOrder ?? 9999));
  }, [evaluatedList, expiryFilter, language, refPeriod, search, showArchived, stockFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredMaster.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedMaster = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredMaster.slice(start, start + pageSize);
  }, [filteredMaster, pageSize, safePage]);

  // Near-Expired & Expired list (< 6 months) sorted soonest-first
  const expiryWatchlist = useMemo(() => {
    const q = search.trim().toLowerCase();
    return evaluatedList
      .filter(({ med, expiry }) => {
        if (med.archived) return false;
        if (
          expiry.level !== 'EXPIRED' &&
          expiry.level !== 'CRITICAL_3M' &&
          expiry.level !== 'WARNING_6M'
        ) {
          return false;
        }
        if (q) {
          return (
            med.codeObat.toLowerCase().includes(q) ||
            med.namaObat.toLowerCase().includes(q) ||
            formatPkkExpiredLabel(med.expiredDate, language).toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => (a.expiry.monthsRemaining ?? 999) - (b.expiry.monthsRemaining ?? 999));
  }, [evaluatedList, language, search]);

  // Available periods for tx filter
  const availableTxPeriods = useMemo(() => {
    const set = new Set<string>(transactions.map((t) => t.period));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  // Filtered transactions
  const filteredTxs = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txTypeFilter !== 'ALL' && t.type !== txTypeFilter) return false;
      if (txPeriodFilter !== 'ALL' && t.period !== txPeriodFilter) return false;
      if (q) {
        return (
          t.codeObat.toLowerCase().includes(q) ||
          t.namaObat.toLowerCase().includes(q) ||
          t.note.toLowerCase().includes(q) ||
          t.recordedByName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [transactions, txPeriodFilter, txSearch, txTypeFilter]);

  const txTotalPages = Math.max(1, Math.ceil(filteredTxs.length / txPageSize));
  const safeTxPage = Math.min(txPage, txTotalPages);
  const pagedTxs = useMemo(() => {
    const start = (safeTxPage - 1) * txPageSize;
    return filteredTxs.slice(start, start + txPageSize);
  }, [filteredTxs, safeTxPage, txPageSize]);

  const openAddMedicine = () => {
    setEditingMed(null);
    setFormCode('');
    setFormName('');
    setFormUom('PCS');
    setFormNoExpiry(false);
    setFormExpiredDate('2028-12');
    setFormStock('0');
    setFormMinStock('2');
    setFormLocation('Klinik PKK');
    setFormNotes('');
    setMedModalOpen(true);
  };

  const openEditMedicine = (med: PkkMedicineItem) => {
    setEditingMed(med);
    setFormCode(med.codeObat);
    setFormName(med.namaObat);
    setFormUom(med.uom || 'PCS');
    setFormNoExpiry(!med.expiredDate);
    setFormExpiredDate(med.expiredDate || '');
    setFormStock(String(med.currentStock));
    setFormMinStock(String(med.minStock));
    setFormLocation(med.location || 'Klinik PKK');
    setFormNotes(med.notes || '');
    setMedModalOpen(true);
  };

  const handleSaveMedicine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!formCode.trim() || !formName.trim()) {
      toast(
        tr('No ID Obat dan Nama Obat wajib diisi.', 'Medicine ID and Name are required.'),
        'error'
      );
      return;
    }
    const cleanStock = Math.max(0, Math.round(Number(formStock) || 0));
    const cleanExpiredDate = formNoExpiry ? '' : formExpiredDate;
    const saved = upsertPkkMedicine(
      {
        id: editingMed?.id,
        codeObat: formCode.trim().toUpperCase(),
        namaObat: formName.trim(),
        expiredDate: cleanExpiredDate,
        expiredLabel: formatPkkExpiredLabel(cleanExpiredDate, 'id'),
        uom: formUom.trim().toUpperCase() || 'PCS',
        stockAwal: editingMed?.stockAwal ?? cleanStock,
        currentStock: cleanStock,
        minStock: Math.max(0, Math.round(Number(formMinStock) || 0)),
        location: formLocation.trim() || 'Klinik PKK',
        notes: formNotes.trim(),
        archived: editingMed?.archived ?? false,
        sortOrder: editingMed?.sortOrder,
      },
      user
    );
    setMedModalOpen(false);
    toast(
      editingMed
        ? tr('Data Obat PKK diperbarui', 'PKK Medicine updated')
        : tr('Obat PKK baru ditambahkan', 'New PKK Medicine added'),
      'success',
      `${saved.codeObat} — ${saved.namaObat}`
    );
  };

  const openQuickTx = (
    med?: PkkMedicineItem,
    defaultType: PkkTransactionType = 'PAKAI_PKK',
    defaultQty = 1
  ) => {
    const firstMed = med || activeMedicines[0];
    setTxMedId(firstMed?.id || '');
    setTxType(defaultType);
    setTxQty(String(Math.max(1, defaultQty)));
    setTxDate(new Date().toISOString().slice(0, 10));
    setTxRefNo('');
    setTxNote(
      defaultType === 'EXPIRED_DISPOSAL'
        ? tr('Penarikan obat kadaluarsa / ED < 6 bulan', 'Expired medicine withdrawal / disposal')
        : ''
    );
    setTxModalOpen(true);
  };

  const handleSaveTransaction = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const qtyNum = Math.round(Number(txQty) || 0);
    if (!txMedId || qtyNum <= 0) {
      toast(tr('Pilih obat dan isi jumlah > 0.', 'Select a medicine and enter qty > 0.'), 'error');
      return;
    }
    const res = recordPkkTransactions(
      [
        {
          medicineId: txMedId,
          type: txType,
          qty: qtyNum,
          date: txDate,
          note: txNote.trim(),
          referenceNo: txRefNo.trim() || undefined,
        },
      ],
      user
    );
    if (!res.ok) {
      toast(tr('Transaksi gagal', 'Transaction failed'), 'error', res.error);
      return;
    }
    setTxModalOpen(false);
    toast(
      tr('Transaksi Obat PKK tercatat', 'PKK Medicine transaction recorded'),
      'success',
      tr(
        'Stok master & draf Laporan Bulanan Obat PKK periode terkait otomatis diperbarui.',
        'Master stock & matching draft PKK monthly report have been updated automatically.'
      )
    );
  };

  const renderExpiryBadge = (level: PkkExpiryLevel, label: string) => {
    if (level === 'EXPIRED') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-red-100 text-red-700 border border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800">
          <AlertOctagon className="w-3 h-3 shrink-0" />
          {label}
        </span>
      );
    }
    if (level === 'CRITICAL_3M') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          {label}
        </span>
      );
    }
    if (level === 'WARNING_6M') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
          <Clock className="w-3 h-3 shrink-0" />
          {label}
        </span>
      );
    }
    if (level === 'SAFE') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          {label}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-neutral-100 text-neutral-500 border border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700">
        {label}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-theme-primary text-white flex items-center justify-center shadow-sm">
              <Pill className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold font-display tracking-tight">
                {tr('Monitoring Obat PKK & Expired Date', 'PKK Clinic Medicines & Expiry Monitoring')}
              </h1>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {tr(
                  'Pengelolaan stok obat Pelayanan Kesehatan Kerja (PKK), kontrol masa kadaluarsa (< 6 bulan), dan sinkronisasi laporan bulanan.',
                  'Occupational Health Clinic (PKK) medicine inventory, expiry date tracking (< 6 months), and monthly report sync.'
                )}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] text-xs">
            <CalendarClock className="w-3.5 h-3.5 text-theme-primary" />
            <span className="text-neutral-500 dark:text-neutral-400 hidden sm:inline">
              {tr('Acuan ED:', 'Ref Period:')}
            </span>
            <input
              type="month"
              value={refPeriod}
              onChange={(e) => setRefPeriod(e.target.value || getCurrentYM())}
              className="bg-transparent font-semibold font-mono-num text-xs focus:outline-none cursor-pointer"
            />
          </div>

          <button
            type="button"
            onClick={() => navigate('/app/reports')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] hover:border-theme-primary text-xs font-semibold transition cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-theme-primary" />
            {tr('Laporan Obat PKK', 'PKK Reports')}
          </button>

          <button
            type="button"
            onClick={() => navigate('/app/pkk-orders')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-xs font-semibold transition cursor-pointer"
          >
            <Pill className="w-3.5 h-3.5" />
            {tr('Request Obat PKK', 'PKK Order Request')}
          </button>

          {canWrite && (
            <>
              <button
                type="button"
                onClick={() => openQuickTx()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-theme-primary/40 bg-theme-primary-soft text-theme-primary hover:bg-theme-primary hover:text-white text-xs font-semibold transition cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {tr('Catat Transaksi', 'Record Usage / In')}
              </button>
              <button
                type="button"
                onClick={openAddMedicine}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-theme-primary hover:bg-theme-primary-hover text-white text-xs font-semibold shadow-sm transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {tr('Tambah Obat PKK', 'Add Medicine')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Urgent Expiry Alert Banner */}
      {kpi.nearOrExpiredTotal > 0 && (
        <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-gradient-to-r from-red-50 via-amber-50/70 to-white dark:from-red-950/40 dark:via-amber-950/20 dark:to-[#171A1F] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-red-800 dark:text-red-300">
                {tr(
                  `Peringatan Expired Date Obat PKK (${kpi.nearOrExpiredTotal} Item Perlu Tindak Lanjut)`,
                  `PKK Medicine Expiry Alert (${kpi.nearOrExpiredTotal} Items Need Attention)`
                )}
              </div>
              <p className="text-xs text-neutral-700 dark:text-neutral-300">
                {tr(
                  `Acuan periode ${refPeriod}: ${kpi.expiredCount} obat sudah kadaluarsa, ${kpi.critical3mCount} obat kritis (≤ 3 bulan), dan ${kpi.warning6mCount} obat waspada (< 6 bulan). Otomatis masuk Tabel 2 Laporan Bulanan Obat PKK.`,
                  `Reference ${refPeriod}: ${kpi.expiredCount} expired, ${kpi.critical3mCount} critical (≤ 3 months), and ${kpi.warning6mCount} warning (< 6 months). Automatically listed in Monthly PKK Report Section 2.`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('EXPIRY')}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition cursor-pointer"
          >
            <CalendarClock className="w-3.5 h-3.5" />
            {tr('Lihat Monitoring Expired', 'View Expiry Watchlist')}
          </button>
        </div>
      )}

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {tr('Total Obat Aktif', 'Active Medicines')}
          </div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num">{kpi.totalActive}</div>
          <div className="text-[10px] text-neutral-400 mt-0.5">
            {tr('Item terdaftar Klinik PKK', 'Registered PKK items')}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setActiveTab('EXPIRY');
          }}
          className="text-left rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/25 p-3.5 hover:border-red-400 transition cursor-pointer"
        >
          <div className="text-[11px] font-semibold text-red-700 dark:text-red-400 flex items-center justify-between">
            <span>{tr('Sudah Expired', 'Expired')}</span>
            <AlertOctagon className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-red-700 dark:text-red-300">
            {kpi.expiredCount}
          </div>
          <div className="text-[10px] text-red-600/80 dark:text-red-400/80 mt-0.5">
            {tr('Segera tarik & musnahkan', 'Immediate withdrawal')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('EXPIRY');
          }}
          className="text-left rounded-2xl border border-orange-200 dark:border-orange-900/60 bg-orange-50/60 dark:bg-orange-950/25 p-3.5 hover:border-orange-400 transition cursor-pointer"
        >
          <div className="text-[11px] font-semibold text-orange-700 dark:text-orange-400 flex items-center justify-between">
            <span>{tr('Kritis ≤ 3 Bln', 'Critical ≤ 3 Mo')}</span>
            <AlertTriangle className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-orange-700 dark:text-orange-300">
            {kpi.critical3mCount}
          </div>
          <div className="text-[10px] text-orange-600/80 dark:text-orange-400/80 mt-0.5">
            {tr('Prioritas FEFO / ganti batch', 'FEFO priority / replace')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('EXPIRY');
          }}
          className="text-left rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/25 p-3.5 hover:border-amber-400 transition cursor-pointer"
        >
          <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center justify-between">
            <span>{tr('Waspada 3–6 Bln', 'Warning 3–6 Mo')}</span>
            <Clock className="w-3.5 h-3.5" />
          </div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-amber-800 dark:text-amber-300">
            {kpi.warning6mCount}
          </div>
          <div className="text-[10px] text-amber-700/80 dark:text-amber-400/80 mt-0.5">
            {tr('Masuk pantauan < 6 bulan', 'In < 6 months watchlist')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('MASTER');
            setStockFilter('LOW');
            setPage(1);
          }}
          className="text-left rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 hover:border-theme-primary transition cursor-pointer"
        >
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {tr('Stok Menipis / Habis', 'Low / Zero Stock')}
          </div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-theme-primary">
            {kpi.lowStockCount}
          </div>
          <div className="text-[10px] text-neutral-400 mt-0.5">
            {kpi.zeroStockCount} {tr('item stok 0', 'out of stock')}
          </div>
        </button>

        <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            {tr(`Pemakaian (${refPeriod})`, `Usage (${refPeriod})`)}
          </div>
          <div className="mt-1 text-2xl font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400">
            {kpi.periodUsage}
          </div>
          <div className="text-[10px] text-neutral-400 mt-0.5">
            {tr('Total unit PKK + Dept + P3K', 'Total PKK + Dept + First-Aid')}
          </div>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('MASTER')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeTab === 'MASTER'
                ? 'bg-theme-primary text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            {tr('Master Obat PKK', 'PKK Medicine Master')} ({activeMedicines.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('EXPIRY')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeTab === 'EXPIRY'
                ? 'bg-red-600 text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            {tr('Monitoring Expired (< 6 Bulan)', 'Expiry Watchlist (< 6 Mo)')}
            <span
              className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-num ${
                activeTab === 'EXPIRY'
                  ? 'bg-white/20 text-white'
                  : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
              }`}
            >
              {kpi.nearOrExpiredTotal}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('TRANSACTIONS')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
              activeTab === 'TRANSACTIONS'
                ? 'bg-theme-primary text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            {tr('Riwayat Transaksi PKK', 'PKK Transaction Log')} ({transactions.length})
          </button>
        </div>
      </div>

      {/* TAB 1: MASTER OBAT PKK */}
      {activeTab === 'MASTER' && (
        <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] overflow-hidden">
          <div className="p-4 border-b border-neutral-100 dark:border-neutral-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={tr(
                  'Cari No ID Obat (A-001), nama obat, satuan, atau ED...',
                  'Search medicine ID (A-001), name, unit, or expiry...'
                )}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs focus:outline-none focus:border-theme-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={expiryFilter}
                onChange={(e) => {
                  setExpiryFilter(e.target.value as typeof expiryFilter);
                  setPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium"
              >
                <option value="ALL">{tr('Semua Status ED', 'All Expiry Status')}</option>
                <option value="NEAR_OR_EXPIRED">{tr('Expired & < 6 Bulan', 'Expired & < 6 Mo')}</option>
                <option value="EXPIRED">{tr('Sudah Expired', 'Expired')}</option>
                <option value="CRITICAL_3M">{tr('Kritis (≤ 3 Bulan)', 'Critical (≤ 3 Mo)')}</option>
                <option value="WARNING_6M">{tr('Waspada (3–6 Bulan)', 'Warning (3–6 Mo)')}</option>
                <option value="SAFE">{tr('Aman (≥ 6 Bulan)', 'Safe (≥ 6 Mo)')}</option>
                <option value="NO_EXPIRY">{tr('Tanpa Expired Date', 'No Expiry')}</option>
              </select>

              <select
                value={stockFilter}
                onChange={(e) => {
                  setStockFilter(e.target.value as typeof stockFilter);
                  setPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium"
              >
                <option value="ALL">{tr('Semua Status Stok', 'All Stock Status')}</option>
                <option value="LOW">{tr('Stok Menipis / ≤ Min', 'Low Stock (≤ Min)')}</option>
                <option value="ZERO">{tr('Stok Habis (0)', 'Zero Stock (0)')}</option>
                <option value="OK">{tr('Stok Aman (> Min)', 'Healthy Stock')}</option>
              </select>

              <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => {
                    setShowArchived(e.target.checked);
                    setPage(1);
                  }}
                  className="accent-theme-primary"
                />
                <span>{tr('Arsip', 'Archived')}</span>
              </label>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-neutral-50 dark:bg-neutral-900/70 text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
                  <th className="py-2.5 px-3 text-center w-10">NO</th>
                  <th className="py-2.5 px-3 text-left">{tr('NO ID OBAT', 'MED ID')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('JENIS / NAMA OBAT', 'MEDICINE NAME')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('EXPIRED DATE', 'EXPIRY DATE')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('STATUS ED', 'EXPIRY STATUS')}</th>
                  <th className="py-2.5 px-3 text-center">{tr('SATUAN', 'UOM')}</th>
                  <th className="py-2.5 px-3 text-right">{tr('STOK SAAT INI', 'STOCK')}</th>
                  <th className="py-2.5 px-3 text-right">{tr('MIN', 'MIN')}</th>
                  {canWrite && (
                    <th className="py-2.5 px-3 text-right">{tr('AKSI', 'ACTIONS')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {pagedMaster.length === 0 ? (
                  <tr>
                    <td colSpan={canWrite ? 9 : 8} className="py-10 text-center text-neutral-400">
                      {tr('Tidak ada data obat PKK yang cocok dengan filter.', 'No PKK medicines match the current filter.')}
                    </td>
                  </tr>
                ) : (
                  pagedMaster.map(({ med, expiry }, idx) => {
                    const rowNo = (safePage - 1) * pageSize + idx + 1;
                    const isLow = med.currentStock <= med.minStock;
                    return (
                      <tr
                        key={med.id}
                        className={`hover:bg-neutral-50/80 dark:hover:bg-neutral-900/40 transition ${
                          med.archived ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center font-mono-num text-neutral-400">
                          {rowNo}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num font-bold text-theme-primary whitespace-nowrap">
                          {med.codeObat}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                            {med.namaObat}
                          </div>
                          {med.notes && (
                            <div className="text-[10px] text-neutral-500 mt-0.5">{med.notes}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-medium">
                          {formatPkkExpiredLabel(med.expiredDate, language)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {renderExpiryBadge(
                            expiry.level,
                            language === 'en' ? expiry.labelEn : expiry.labelId
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono-num text-neutral-600 dark:text-neutral-300">
                          {med.uom}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md font-bold ${
                              med.currentStock === 0
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                                : isLow
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            }`}
                          >
                            {med.currentStock}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-neutral-500">
                          {med.minStock}
                        </td>
                        {canWrite && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                title={tr('Catat Pemakaian / Terima', 'Record Usage / In')}
                                onClick={() => openQuickTx(med, 'PAKAI_PKK', 1)}
                                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary transition cursor-pointer"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title={tr('Edit Obat', 'Edit Medicine')}
                                onClick={() => openEditMedicine(med)}
                                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary transition cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title={
                                  med.archived
                                    ? tr('Pulihkan Obat', 'Restore')
                                    : tr('Arsipkan Obat', 'Archive')
                                }
                                onClick={() => {
                                  if (!user) return;
                                  toggleArchivePkkMedicine(med.id, !med.archived, user);
                                  toast(
                                    med.archived
                                      ? tr('Obat dipulihkan', 'Medicine restored')
                                      : tr('Obat diarsipkan', 'Medicine archived'),
                                    'info',
                                    med.namaObat
                                  );
                                }}
                                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-amber-500 hover:text-amber-600 transition cursor-pointer"
                              >
                                {med.archived ? (
                                  <RotateCcw className="w-3.5 h-3.5" />
                                ) : (
                                  <Archive className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  title={tr('Hapus Permanen', 'Delete Permanently')}
                                  onClick={() => {
                                    if (!user) return;
                                    const res = deletePkkMedicine(med.id, user);
                                    if (res.ok) {
                                      toast(tr('Obat dihapus', 'Medicine deleted'), 'success', med.namaObat);
                                    }
                                  }}
                                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-red-500 hover:text-red-600 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="text-neutral-500 dark:text-neutral-400">
              {tr('Menampilkan', 'Showing')}{' '}
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 font-mono-num">
                {filteredMaster.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
                {Math.min(safePage * pageSize, filteredMaster.length)}
              </span>{' '}
              {tr('dari', 'of')}{' '}
              <span className="font-semibold text-neutral-800 dark:text-neutral-200 font-mono-num">
                {filteredMaster.length}
              </span>{' '}
              {tr('obat PKK', 'PKK medicines')}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs"
              >
                <option value={10}>10 / {tr('hal', 'page')}</option>
                <option value={20}>20 / {tr('hal', 'page')}</option>
                <option value={50}>50 / {tr('hal', 'page')}</option>
                <option value={150}>{tr('Semua', 'All')}</option>
              </select>

              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 font-mono-num font-semibold">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MONITORING EXPIRED (< 6 BULAN & KADALUARSA) */}
      {activeTab === 'EXPIRY' && (
        <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] overflow-hidden">
          <div className="p-4 border-b border-neutral-100 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold">
                {tr(
                  `Daftar Obat Kadaluarsa & Mendekati Expired (< 6 Bulan dari ${refPeriod})`,
                  `Expired & Near-Expiry Medicines (< 6 Months from ${refPeriod})`
                )}
              </h2>
              <p className="text-xs text-neutral-500 mt-0.5">
                {tr(
                  'Diurutkan dari tanggal kadaluarsa terdekat. Gunakan tombol "Tarik / Disposal" untuk penarikan stok atau "Update Batch" setelah pengadaan obat baru.',
                  'Sorted by soonest expiry date. Use "Dispose / Withdraw" to remove expired stock or "Update Batch" after replenishment.'
                )}
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tr('Filter nama / kode obat...', 'Filter medicine...')}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs focus:outline-none focus:border-theme-primary"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-red-50/70 dark:bg-red-950/30 text-neutral-600 dark:text-neutral-300 border-b border-red-200/70 dark:border-red-900/50">
                  <th className="py-2.5 px-3 text-center w-10">NO</th>
                  <th className="py-2.5 px-3 text-left">{tr('NO ID OBAT', 'MED ID')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('JENIS OBAT', 'MEDICINE')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('EXPIRED DATE', 'EXPIRY DATE')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('TINGKAT RISIKO', 'RISK LEVEL')}</th>
                  <th className="py-2.5 px-3 text-right">{tr('STOK TERSISA', 'REMAINING STOCK')}</th>
                  {canWrite && (
                    <th className="py-2.5 px-3 text-right">{tr('TINDAK LANJUT', 'ACTION')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {expiryWatchlist.length === 0 ? (
                  <tr>
                    <td colSpan={canWrite ? 7 : 6} className="py-12 text-center">
                      <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                      <div className="font-semibold text-sm text-emerald-700 dark:text-emerald-300">
                        {tr('Semua Obat Aman (≥ 6 Bulan)', 'All Medicines Safe (≥ 6 Months)')}
                      </div>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        {tr(
                          `Tidak ada obat kadaluarsa atau mendekati ED pada acuan periode ${refPeriod}.`,
                          `No expired or near-expiry medicines for reference period ${refPeriod}.`
                        )}
                      </p>
                    </td>
                  </tr>
                ) : (
                  expiryWatchlist.map(({ med, expiry }, idx) => (
                    <tr
                      key={med.id}
                      className={
                        expiry.level === 'EXPIRED'
                          ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/80 dark:hover:bg-red-950/25'
                          : 'hover:bg-neutral-50/80 dark:hover:bg-neutral-900/40'
                      }
                    >
                      <td className="py-2.5 px-3 text-center font-mono-num text-neutral-500">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num font-bold text-theme-primary whitespace-nowrap">
                        {med.codeObat}
                      </td>
                      <td className="py-2.5 px-3 font-semibold">{med.namaObat}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-bold">
                        {formatPkkExpiredLabel(med.expiredDate, language)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {renderExpiryBadge(
                          expiry.level,
                          language === 'en' ? expiry.labelEn : expiry.labelId
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold">
                        {med.currentStock} {med.uom}
                      </td>
                      {canWrite && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {med.currentStock > 0 && (
                              <button
                                type="button"
                                onClick={() => openQuickTx(med, 'EXPIRED_DISPOSAL', med.currentStock)}
                                className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold transition cursor-pointer"
                              >
                                {tr('Tarik / Disposal', 'Dispose')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditMedicine(med)}
                              className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary text-[11px] font-semibold transition cursor-pointer"
                            >
                              {tr('Update Batch / ED', 'Update Batch')}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: RIWAYAT TRANSAKSI OBAT PKK (LOGBOOK) */}
      {activeTab === 'TRANSACTIONS' && (
        <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] overflow-hidden">
          <div className="p-4 border-b border-neutral-100 dark:border-neutral-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => {
                  setTxSearch(e.target.value);
                  setTxPage(1);
                }}
                placeholder={tr('Cari obat, catatan, atau pencatat...', 'Search medicine, note, or recorder...')}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs focus:outline-none focus:border-theme-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={txPeriodFilter}
                onChange={(e) => {
                  setTxPeriodFilter(e.target.value);
                  setTxPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium"
              >
                <option value="ALL">{tr('Semua Periode', 'All Periods')}</option>
                {availableTxPeriods.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>

              <select
                value={txTypeFilter}
                onChange={(e) => {
                  setTxTypeFilter(e.target.value as typeof txTypeFilter);
                  setTxPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium"
              >
                <option value="ALL">{tr('Semua Jenis Transaksi', 'All Transaction Types')}</option>
                {(Object.keys(TX_TYPE_LABELS) as PkkTransactionType[]).map((k) => (
                  <option key={k} value={k}>
                    {language === 'en' ? TX_TYPE_LABELS[k].en : TX_TYPE_LABELS[k].id}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={exportingLogbook || filteredTxs.length === 0}
                onClick={async () => {
                  setExportingLogbook(true);
                  try {
                    await exportPkkLogbookToExcel(filteredTxs, {
                      periodLabel: txPeriodFilter === 'ALL' ? tr('Semua Periode', 'All Periods') : txPeriodFilter,
                      language,
                    });
                    toast(
                      tr('Logbook Obat PKK berhasil diekspor ke Excel', 'PKK Medicine Logbook exported to Excel'),
                      'success'
                    );
                  } catch {
                    toast(
                      tr('Gagal mengekspor logbook PKK ke Excel', 'Failed to export PKK logbook to Excel'),
                      'error'
                    );
                  } finally {
                    setExportingLogbook(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {tr('Ekspor Excel', 'Export Excel')}
              </button>

              <button
                type="button"
                disabled={filteredTxs.length === 0}
                onClick={() => {
                  try {
                    exportPkkLogbookToPdf(filteredTxs, {
                      periodLabel: txPeriodFilter === 'ALL' ? tr('Semua Periode', 'All Periods') : txPeriodFilter,
                      language,
                    });
                    toast(
                      tr('Logbook Obat PKK berhasil diekspor ke PDF', 'PKK Medicine Logbook exported to PDF'),
                      'success'
                    );
                  } catch {
                    toast(
                      tr('Gagal mengekspor logbook PKK ke PDF', 'Failed to export PKK logbook to PDF'),
                      'error'
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 font-semibold hover:bg-red-100 dark:hover:bg-red-950/70 disabled:opacity-40 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                {tr('Ekspor PDF', 'Export PDF')}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-neutral-50 dark:bg-neutral-900/70 text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
                  <th className="py-2.5 px-3 text-left">{tr('TANGGAL', 'DATE')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('JENIS', 'TYPE')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('OBAT PKK', 'MEDICINE')}</th>
                  <th className="py-2.5 px-3 text-right">{tr('QTY', 'QTY')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('DICATAT OLEH', 'RECORDED BY')}</th>
                  <th className="py-2.5 px-3 text-left">{tr('KETERANGAN', 'NOTE')}</th>
                  {canWrite && (
                    <th className="py-2.5 px-3 text-center">{tr('AKSI', 'ACTIONS')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {pagedTxs.length === 0 ? (
                  <tr>
                    <td colSpan={canWrite ? 7 : 6} className="py-10 text-center text-neutral-400">
                      {tr('Belum ada riwayat transaksi obat PKK.', 'No PKK medicine transactions found.')}
                    </td>
                  </tr>
                ) : (
                  pagedTxs.map((tx) => {
                    const meta = TX_TYPE_LABELS[tx.type];
                    return (
                      <tr key={tx.id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-900/40">
                        <td className="py-2.5 px-3 font-mono-num whitespace-nowrap">{tx.date}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${meta.badge}`}
                          >
                            {meta.isIn ? (
                              <ArrowDownCircle className="w-3 h-3" />
                            ) : (
                              <ArrowUpCircle className="w-3 h-3" />
                            )}
                            {language === 'en' ? meta.en : meta.id}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-mono-num font-bold text-theme-primary mr-1.5">
                            {tx.codeObat}
                          </span>
                          <span className="font-semibold">{tx.namaObat}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold whitespace-nowrap">
                          <span className={meta.isIn ? 'text-emerald-600' : 'text-red-600'}>
                            {tx.type === 'OPNAME_ADJ' ? (tx.qty >= 0 ? '+' : '') : meta.isIn ? '+' : '-'}
                            {tx.qty}
                          </span>{' '}
                          <span className="text-neutral-400 font-normal">{tx.uom}</span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-neutral-600 dark:text-neutral-300">
                          {tx.recordedByName}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-400 max-w-xs truncate" title={tx.note || ''}>
                          {tx.note || '-'}
                          {tx.referenceNo ? (
                            <span className="ml-1.5 text-[10px] font-mono-num text-neutral-400">
                              [{tx.referenceNo}]
                            </span>
                          ) : null}
                        </td>
                        {canWrite && (
                          <td className="py-2.5 px-3 whitespace-nowrap text-center">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTx(tx);
                                  setEditTxType(tx.type);
                                  setEditTxQty(String(tx.qty));
                                  setEditTxDate(tx.date);
                                  setEditTxRefNo(tx.referenceNo || '');
                                  setEditTxNote(tx.note || '');
                                }}
                                title={tr('Edit catatan logbook', 'Edit logbook entry')}
                                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTxTarget(tx)}
                                title={tr('Hapus catatan logbook', 'Delete logbook entry')}
                                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-red-500 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="text-neutral-500 dark:text-neutral-400">
              {tr('Total', 'Total')}{' '}
              <span className="font-semibold font-mono-num text-neutral-800 dark:text-neutral-200">
                {filteredTxs.length}
              </span>{' '}
              {tr('transaksi', 'transactions')}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={txPageSize}
                onChange={(e) => {
                  setTxPageSize(Number(e.target.value));
                  setTxPage(1);
                }}
                className="px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs"
              >
                <option value={20}>20 / {tr('hal', 'page')}</option>
                <option value={50}>50 / {tr('hal', 'page')}</option>
                <option value={100}>100 / {tr('hal', 'page')}</option>
              </select>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={safeTxPage <= 1}
                  onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 font-mono-num font-semibold">
                  {safeTxPage} / {txTotalPages}
                </span>
                <button
                  type="button"
                  disabled={safeTxPage >= txTotalPages}
                  onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: TAMBAH / EDIT OBAT PKK */}
      {medModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <h3 className="text-sm font-bold font-display flex items-center gap-2">
                <Pill className="w-4 h-4 text-theme-primary" />
                {editingMed
                  ? tr('Edit Data Obat PKK', 'Edit PKK Medicine')
                  : tr('Tambah Master Obat PKK Baru', 'Add New PKK Medicine')}
              </h3>
              <button
                type="button"
                onClick={() => setMedModalOpen(false)}
                className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMedicine} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">
                    {tr('No ID Obat', 'Medicine ID')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="A-001"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num uppercase"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">
                    {tr('Jenis / Nama Obat', 'Medicine Name')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="PARACETAMOL 500 MG"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">{tr('Expired Date (Bulan/Tahun)', 'Expiry (Month/Year)')}</label>
                    <label className="inline-flex items-center gap-1 text-[11px] text-neutral-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formNoExpiry}
                        onChange={(e) => setFormNoExpiry(e.target.checked)}
                        className="accent-theme-primary"
                      />
                      {tr('Tanpa ED', 'No Expiry')}
                    </label>
                  </div>
                  <input
                    type="month"
                    disabled={formNoExpiry}
                    value={formNoExpiry ? '' : formExpiredDate}
                    onChange={(e) => setFormExpiredDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-40 font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">{tr('Satuan (Order)', 'Unit (UOM)')}</label>
                  <select
                    value={formUom}
                    onChange={(e) => setFormUom(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  >
                    {Array.from(new Set([...PKK_UOM_OPTIONS, formUom])).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Stok Saat Ini', 'Current Stock')}</label>
                  <input
                    type="number"
                    min={0}
                    value={formStock}
                    onChange={(e) => setFormStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Stok Minimum', 'Min Stock')}</label>
                  <input
                    type="number"
                    min={0}
                    value={formMinStock}
                    onChange={(e) => setFormMinStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Lokasi Simpan', 'Location')}</label>
                  <input
                    type="text"
                    value={formLocation}
                    onChange={(e) => setFormLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tr('Catatan (Opsional)', 'Notes (Optional)')}</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder={tr('Nomor batch, catatan penggantian, dll.', 'Batch number, replacement note, etc.')}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setMedModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold cursor-pointer"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold cursor-pointer"
                >
                  {tr('Simpan Data Obat', 'Save Medicine')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CATAT TRANSAKSI OBAT PKK */}
      {txModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <h3 className="text-sm font-bold font-display flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-theme-primary" />
                {tr('Catat Transaksi Obat PKK', 'Record PKK Medicine Transaction')}
              </h3>
              <button
                type="button"
                onClick={() => setTxModalOpen(false)}
                className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTransaction} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold mb-1">{tr('Pilih Obat PKK', 'Select Medicine')} *</label>
                <select
                  required
                  value={txMedId}
                  onChange={(e) => setTxMedId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                >
                  {activeMedicines.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.codeObat} — {m.namaObat} ({tr('Stok', 'Stock')}: {m.currentStock} {m.uom} · ED:{' '}
                      {formatPkkExpiredLabel(m.expiredDate, language)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Jenis Transaksi', 'Transaction Type')}</label>
                  <select
                    value={txType}
                    onChange={(e) => setTxType(e.target.value as PkkTransactionType)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  >
                    <option value="PAKAI_PKK">{tr('Pemakaian Harian PKK (Kolom 1–31)', 'Daily Clinic Usage (Cols 1–31)')}</option>
                    <option value="TERIMA">{tr('Received / Penerimaan Obat', 'Received / Incoming')}</option>
                    <option value="PAKAI_DEPT">{tr('Pemakaian Departemen', 'Department Request Usage')}</option>
                    <option value="PAKAI_P3K">{tr('Pengisian Kotak P3K Dept.', 'Dept. First-Aid Box')}</option>
                    <option value="EXPIRED_DISPOSAL">{tr('Penarikan / Disposal Expired', 'Expired Disposal')}</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold mb-1">{tr('Tanggal Transaksi', 'Date')}</label>
                  <input
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Jumlah (Qty)', 'Quantity')} *</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={txQty}
                    onChange={(e) => setTxQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('No Referensi (Opsional)', 'Ref No (Optional)')}</label>
                  <input
                    type="text"
                    value={txRefNo}
                    onChange={(e) => setTxRefNo(e.target.value)}
                    placeholder="SJ / No Resep"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tr('Keterangan / Catatan', 'Note')}</label>
                <input
                  type="text"
                  value={txNote}
                  onChange={(e) => setTxNote(e.target.value)}
                  placeholder={tr('Contoh: Pemakaian pasien shift 1 / Pengisian P3K Produksi', 'e.g., Shift 1 clinic usage / First-Aid box refill')}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                />
              </div>

              <div className="p-3 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60 text-[11px] text-sky-800 dark:text-sky-300">
                {tr(
                  'Transaksi otomatis memperbarui Stok Master Obat PKK dan langsung tersinkronisasi ke draf Laporan Bulanan Obat PKK pada periode bulan terkait.',
                  'Transactions automatically update PKK Master Stock and sync directly into the matching monthly PKK draft report.'
                )}
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setTxModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold cursor-pointer"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-theme-primary hover:bg-theme-primary-hover text-white font-semibold cursor-pointer"
                >
                  {tr('Simpan Transaksi', 'Save Transaction')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT TRANSAKSI LOGBOOK OBAT PKK */}
      {editingTx && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#171A1F] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-theme-primary" />
                {tr('Edit Catatan Logbook Obat PKK', 'Edit PKK Logbook Entry')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!user || !editingTx) return;
                const res = updatePkkTransaction(
                  editingTx.id,
                  {
                    type: editTxType,
                    qty: Number(editTxQty),
                    date: editTxDate,
                    note: editTxNote,
                    referenceNo: editTxRefNo,
                  },
                  user
                );
                if (!res.ok) {
                  toast(tr('Gagal memperbarui transaksi', 'Failed to update transaction'), 'error', res.error);
                  return;
                }
                setEditingTx(null);
                toast(
                  tr('Logbook Obat PKK diperbarui', 'PKK Logbook entry updated'),
                  'success',
                  tr('Stok master & draf laporan PKK ikut tersinkron.', 'Master stock & PKK draft reports synced.')
                );
              }}
              className="p-5 space-y-3 text-xs"
            >
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                <div className="font-mono-num font-bold text-theme-primary">{editingTx.codeObat}</div>
                <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {editingTx.namaObat} ({editingTx.uom})
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Jenis Transaksi', 'Type')}</label>
                  <select
                    value={editTxType}
                    onChange={(e) => setEditTxType(e.target.value as PkkTransactionType)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  >
                    {(Object.keys(TX_TYPE_LABELS) as PkkTransactionType[]).map((k) => (
                      <option key={k} value={k}>
                        {language === 'en' ? TX_TYPE_LABELS[k].en : TX_TYPE_LABELS[k].id}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Tanggal', 'Date')}</label>
                  <input
                    type="date"
                    required
                    value={editTxDate}
                    onChange={(e) => setEditTxDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Jumlah (Qty)', 'Quantity')}</label>
                  <input
                    type="number"
                    min={editTxType === 'OPNAME_ADJ' ? undefined : 1}
                    required
                    value={editTxQty}
                    onChange={(e) => setEditTxQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('No Referensi', 'Ref No')}</label>
                  <input
                    type="text"
                    value={editTxRefNo}
                    onChange={(e) => setEditTxRefNo(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tr('Keterangan', 'Note')}</label>
                <input
                  type="text"
                  value={editTxNote}
                  onChange={(e) => setEditTxNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold cursor-pointer"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold cursor-pointer"
                >
                  {tr('Simpan Perubahan', 'Save Changes')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: KONFIRMASI HAPUS TRANSAKSI LOGBOOK OBAT PKK */}
      {deleteTxTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#171A1F] border border-neutral-200 dark:border-neutral-800 p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  {tr('Hapus Catatan Logbook Obat PKK?', 'Delete PKK Logbook Entry?')}
                </h3>
                <p className="text-neutral-600 dark:text-neutral-400">
                  {tr(
                    'Stok master obat dan draf Laporan Bulanan Obat PKK pada periode terkait akan otomatis disesuaikan kembali.',
                    'Medicine master stock and matching monthly PKK draft reports will automatically reconcile.'
                  )}
                </p>
                <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 mt-2">
                  <div className="font-bold">
                    {deleteTxTarget.codeObat} · {deleteTxTarget.namaObat}
                  </div>
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    {deleteTxTarget.date} · {deleteTxTarget.type} ({deleteTxTarget.qty} {deleteTxTarget.uom})
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTxTarget(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!user || !deleteTxTarget) return;
                  const res = deletePkkTransaction(deleteTxTarget.id, user);
                  if (!res.ok) {
                    toast(tr('Gagal menghapus catatan', 'Failed to delete entry'), 'error', res.error);
                    return;
                  }
                  setDeleteTxTarget(null);
                  toast(tr('Catatan logbook Obat PKK dihapus', 'PKK logbook entry deleted'), 'success');
                }}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                {tr('Ya, Hapus', 'Yes, Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
