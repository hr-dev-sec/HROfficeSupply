import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Filter,
  FolderInput,
  GripVertical,
  PenTool,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
  XCircle,
} from 'lucide-react';
import { ReportStepper } from '../components/common/ReportStepper';
import { SignatureModal } from '../components/signatures/SignatureModal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import type {
  MonthlyReport,
  PkkPurchaseRequest,
  ReportType,
  SignatureSlot,
  SignatureTemplate,
} from '../types';
import { formatDateTimeIndo, formatPeriodLong } from '../utils/format';
import {
  ensurePkkPurchaseSignatureGroups,
  isPkkOrderSlotReadyToSign,
  normalizePkkPurchaseOrder,
} from '../utils/pkkAccess';

const SIGNATURES_PAGE_SIZE_STORAGE_KEY = 'hr_supplyhub_signatures_page_size';
const PRESET_PAGE_SIZES = [4, 8, 12, 20];

type WorkflowFilterType = 'ALL' | ReportType | 'REQUEST_OBAT_PKK';

type WorkflowQueueItem =
  | { kind: 'REPORT'; period: string; updatedAt: string; rep: MonthlyReport }
  | { kind: 'PKK_ORDER'; period: string; updatedAt: string; order: PkkPurchaseRequest };

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function resolveDefaultSignaturePeriod(periods: string[]): string {
  if (periods.length === 0) return 'ALL';
  const currentYM = getCurrentYearMonth();
  if (periods.includes(currentYM)) {
    return currentYM;
  }
  return [...periods].sort((a, b) => b.localeCompare(a))[0];
}

function readStoredPageSize(): number {
  try {
    const raw = window.localStorage.getItem(SIGNATURES_PAGE_SIZE_STORAGE_KEY);
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 200) {
      return Math.floor(parsed);
    }
  } catch {
    // Ignore storage errors
  }
  return 8;
}

export const SignaturesPage: React.FC = () => {
  const { user, canEditOperational, canOperatePkk, isSuperAdmin, isPkkOnly, verifyPassword } = useAuth();
  const { language, tr } = useLanguage();
  const {
    store,
    signReportSlot,
    signPkkPurchaseSlot,
    resetPkkPurchaseSignatures,
    rejectReport,
    sendReminderNotification,
    updateUserSavedSignature,
    upsertSignatureTemplate,
    applyTemplateToReport,
    archiveReportToDocuments,
    archivePkkPurchaseToDocuments,
  } = useSupplyHub();
  const { toast } = useToast();
  const [archivingReportId, setArchivingReportId] = useState<string | null>(null);

  const [tab, setTab] = useState<'QUEUE' | 'TEMPLATES'>('QUEUE');
  const [signModal, setSignModal] = useState<{
    kind: 'REPORT' | 'PKK_ORDER';
    targetId: string;
    groupId: string;
    groupLabel: string;
    slot: SignatureSlot;
  } | null>(null);
  const [rejectModal, setRejectModal] = useState<{ reportId: string; title: string } | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const scopedReports = useMemo(
    () => (isPkkOnly ? store.reports.filter((r) => r.jenis === 'OBAT_PKK') : store.reports),
    [isPkkOnly, store.reports]
  );

  const scopedPkkOrders = useMemo(
    () =>
      (store.pkkPurchaseRequests || []).map((ord) => normalizePkkPurchaseOrder(ord, store.users)),
    [store.pkkPurchaseRequests, store.users]
  );

  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    scopedReports.forEach((r) => {
      if (r.period) set.add(r.period);
    });
    scopedPkkOrders.forEach((o) => {
      if (o.period) set.add(o.period);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [scopedPkkOrders, scopedReports]);

  // Queue Workflow Filter & Pagination State
  const defaultPeriod = useMemo(
    () => resolveDefaultSignaturePeriod(availablePeriods),
    [availablePeriods]
  );
  const [filterPeriod, setFilterPeriod] = useState<string>(() =>
    resolveDefaultSignaturePeriod(availablePeriods)
  );
  const userChangedPeriodRef = useRef(false);
  const [filterJenis, setFilterJenis] = useState<WorkflowFilterType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [pageSize, setPageSize] = useState<number>(() => readStoredPageSize());
  const [isCustomSize, setIsCustomSize] = useState<boolean>(
    () => !PRESET_PAGE_SIZES.includes(readStoredPageSize())
  );
  const [customSizeDraft, setCustomSizeDraft] = useState<string>(() =>
    String(readStoredPageSize())
  );
  const [currentPage, setCurrentPage] = useState(1);

  // Keep default period synced after async Supabase hydration unless user manually picked a period
  useEffect(() => {
    if (userChangedPeriodRef.current) return;
    if (filterPeriod !== defaultPeriod) {
      setFilterPeriod(defaultPeriod);
    }
  }, [defaultPeriod, filterPeriod]);

  // Fallback if previously chosen period no longer exists in store
  useEffect(() => {
    if (
      filterPeriod !== 'ALL' &&
      availablePeriods.length > 0 &&
      !availablePeriods.includes(filterPeriod)
    ) {
      setFilterPeriod(defaultPeriod);
    }
  }, [availablePeriods, defaultPeriod, filterPeriod]);

  const getJenisLabel = (jenis: ReportType) => {
    if (jenis === 'OFFICE_SUPPLIES') return 'Office Supplies';
    if (jenis === 'OVERHEAD_GOODS') return 'Overhead Goods';
    if (jenis === 'OBAT_PKK') return tr('Obat PKK', 'PKK Medicines');
    return tr('Inventaris Overhead', 'Overhead Inventory');
  };

  const filteredWorkflowItems = useMemo<WorkflowQueueItem[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const reportItems: WorkflowQueueItem[] = scopedReports
      .filter((rep) => {
        if (filterPeriod !== 'ALL' && rep.period !== filterPeriod) return false;
        if (filterJenis === 'REQUEST_OBAT_PKK') return false;
        if (filterJenis !== 'ALL' && rep.jenis !== filterJenis) return false;
        if (!q) return true;
        const signerText = rep.signatureGroups
          .flatMap((g) => g.slots.map((s) => `${s.name} ${s.jabatan}`))
          .join(' ')
          .toLowerCase();
        return (
          rep.title.toLowerCase().includes(q) ||
          rep.documentId.toLowerCase().includes(q) ||
          rep.periodLabel.toLowerCase().includes(q) ||
          rep.period.toLowerCase().includes(q) ||
          signerText.includes(q)
        );
      })
      .map((rep) => ({ kind: 'REPORT', period: rep.period, updatedAt: rep.updatedAt, rep }));

    const pkkOrderItems: WorkflowQueueItem[] = scopedPkkOrders
      .filter((ord) => {
        if (filterPeriod !== 'ALL' && ord.period !== filterPeriod) return false;
        if (filterJenis !== 'ALL' && filterJenis !== 'REQUEST_OBAT_PKK') return false;
        if (!q) return true;
        const groups = ensurePkkPurchaseSignatureGroups(ord, store.users);
        const signerText = groups
          .flatMap((g) => g.slots.map((s) => `${s.name} ${s.jabatan}`))
          .join(' ')
          .toLowerCase();
        const periodLbl = formatPeriodLong(ord.period, language).toLowerCase();
        return (
          ord.documentNo.toLowerCase().includes(q) ||
          ord.period.toLowerCase().includes(q) ||
          periodLbl.includes(q) ||
          'request pembelian obat pkk'.includes(q) ||
          signerText.includes(q)
        );
      })
      .map((order) => ({
        kind: 'PKK_ORDER',
        period: order.period,
        updatedAt: order.updatedAt,
        order,
      }));

    return [...reportItems, ...pkkOrderItems].sort((a, b) => {
      const periodCmp = b.period.localeCompare(a.period);
      if (periodCmp !== 0) return periodCmp;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [filterJenis, filterPeriod, language, scopedPkkOrders, scopedReports, searchQuery, store.users]);

  const totalPages = Math.max(1, Math.ceil(filteredWorkflowItems.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterPeriod, filterJenis, searchQuery, pageSize]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const applyPageSize = (next: number) => {
    const clamped = Math.max(1, Math.min(200, Math.floor(next) || 8));
    setPageSize(clamped);
    setCustomSizeDraft(String(clamped));
    try {
      window.localStorage.setItem(SIGNATURES_PAGE_SIZE_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
  };

  const paginatedItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredWorkflowItems.slice(start, start + pageSize);
  }, [filteredWorkflowItems, pageSize, safePage]);

  const pageNumbers = useMemo(() => {
    const pages: Array<number | 'ellipsis'> = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i += 1) pages.push(i);
      return pages;
    }
    pages.push(1);
    const start = Math.max(2, safePage - 1);
    const end = Math.min(totalPages - 1, safePage + 1);
    if (start > 2) pages.push('ellipsis');
    for (let i = start; i <= end; i += 1) pages.push(i);
    if (end < totalPages - 1) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  }, [safePage, totalPages]);

  const rangeStart = filteredWorkflowItems.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(filteredWorkflowItems.length, safePage * pageSize);
  const hasCustomFilter =
    filterJenis !== 'ALL' || searchQuery.trim() !== '' || filterPeriod !== defaultPeriod;

  // Template Builder State (Super Admin)
  const [editingTplId, setEditingTplId] = useState<string>(store.templates[0]?.id || '');
  const activeTemplate = useMemo(
    () => store.templates.find((t) => t.id === editingTplId) || store.templates[0],
    [editingTplId, store.templates]
  );
  const [draftTpl, setDraftTpl] = useState<SignatureTemplate>(() =>
    JSON.parse(JSON.stringify(activeTemplate))
  );
  const [autoSaveState, setAutoSaveState] = useState<'IDLE' | 'SAVING' | 'SAVED'>('IDLE');
  const [lastSyncedDraftCount, setLastSyncedDraftCount] = useState<number>(0);
  const pendingSaveTimerRef = useRef<number | null>(null);
  const latestDraftRef = useRef<SignatureTemplate>(draftTpl);
  const hasUnsavedTextRef = useRef(false);

  useEffect(() => {
    latestDraftRef.current = draftTpl;
  }, [draftTpl]);

  // Keep draftTpl synced if store.templates hydrates asynchronously from Supabase
  useEffect(() => {
    if (!activeTemplate || hasUnsavedTextRef.current) return;
    if (draftTpl.id !== activeTemplate.id) {
      setDraftTpl(JSON.parse(JSON.stringify(activeTemplate)));
      return;
    }
    const storedSerialized = JSON.stringify(activeTemplate);
    const draftSerialized = JSON.stringify(draftTpl);
    if (storedSerialized !== draftSerialized) {
      setDraftTpl(JSON.parse(JSON.stringify(activeTemplate)));
    }
  }, [activeTemplate]); // eslint-disable-line react-hooks/exhaustive-deps

  const persistTemplateNow = (
    nextTpl: SignatureTemplate,
    opts?: { showToast?: boolean; silentAudit?: boolean }
  ) => {
    if (!user) return;
    if (pendingSaveTimerRef.current !== null) {
      window.clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }
    hasUnsavedTextRef.current = false;
    const { updatedReportCount } = upsertSignatureTemplate(nextTpl, user, {
      silentAudit: opts?.silentAudit,
    });
    setLastSyncedDraftCount(updatedReportCount);
    setAutoSaveState('SAVED');
    if (opts?.showToast) {
      toast(
        tr('Template tanda tangan disimpan', 'Signature template saved'),
        'success',
        updatedReportCount > 0
          ? tr(
              `${updatedReportCount} laporan draft/aktif otomatis diperbarui. Laporan Final tidak berubah.`,
              `${updatedReportCount} draft/active report(s) updated automatically. Finalized reports remain unchanged.`
            )
          : tr(
              'Tersimpan otomatis. Laporan Final lama tidak berubah.',
              'Saved automatically. Previously finalized reports remain unchanged.'
            )
      );
    }
  };

  const updateTemplateImmediate = (
    nextTpl: SignatureTemplate,
    opts?: { showToast?: boolean }
  ) => {
    setDraftTpl(nextTpl);
    latestDraftRef.current = nextTpl;
    persistTemplateNow(nextTpl, { showToast: opts?.showToast });
  };

  const updateTemplateDebounced = (nextTpl: SignatureTemplate) => {
    setDraftTpl(nextTpl);
    latestDraftRef.current = nextTpl;
    hasUnsavedTextRef.current = true;
    setAutoSaveState('SAVING');
    if (pendingSaveTimerRef.current !== null) {
      window.clearTimeout(pendingSaveTimerRef.current);
    }
    pendingSaveTimerRef.current = window.setTimeout(() => {
      pendingSaveTimerRef.current = null;
      persistTemplateNow(latestDraftRef.current, { silentAudit: true });
    }, 450);
  };

  const flushPendingTemplateSave = () => {
    if (!hasUnsavedTextRef.current) return;
    persistTemplateNow(latestDraftRef.current, { silentAudit: true });
  };

  useEffect(() => {
    return () => {
      if (pendingSaveTimerRef.current !== null) {
        window.clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
      }
      if (hasUnsavedTextRef.current && user) {
        upsertSignatureTemplate(latestDraftRef.current, user, { silentAudit: true });
        hasUnsavedTextRef.current = false;
      }
    };
  }, [upsertSignatureTemplate, user]);

  const linkedDraftReportsCount = useMemo(() => {
    return store.reports.filter(
      (r) =>
        !r.locked &&
        r.status !== 'FINAL' &&
        r.jenis === draftTpl.jenis &&
        (r.templateId === draftTpl.id || (draftTpl.isDefault && r.status === 'DRAFT'))
    ).length;
  }, [draftTpl.id, draftTpl.isDefault, draftTpl.jenis, store.reports]);

  const selectTemplateForEdit = (tplId: string) => {
    flushPendingTemplateSave();
    const found = store.templates.find((t) => t.id === tplId);
    if (!found) return;
    setEditingTplId(tplId);
    const cloned = JSON.parse(JSON.stringify(found)) as SignatureTemplate;
    setDraftTpl(cloned);
    latestDraftRef.current = cloned;
    setAutoSaveState('IDLE');
  };

  const handleCreateNewTemplate = () => {
    flushPendingTemplateSave();
    const fresh: SignatureTemplate = {
      id: `tpl-${Date.now()}`,
      name: tr('Template Kustom Baru', 'New Custom Template'),
      jenis: 'OFFICE_SUPPLIES',
      isDefault: false,
      groups: JSON.parse(JSON.stringify(store.templates[0].groups)),
    };
    setEditingTplId(fresh.id);
    updateTemplateImmediate(fresh, { showToast: true });
  };

  const pendingMyQueue = useMemo(() => {
    if (!user) return [];
    const results: Array<{
      kind: 'REPORT' | 'PKK_ORDER';
      targetId: string;
      documentId: string;
      reportTitle: string;
      periodLabel: string;
      groupId: string;
      groupLabel: string;
      slot: SignatureSlot;
    }> = [];

    scopedReports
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
              results.push({
                kind: 'REPORT',
                targetId: rep.id,
                documentId: rep.documentId,
                reportTitle: rep.title,
                periodLabel: rep.periodLabel,
                groupId: g.id,
                groupLabel: g.label,
                slot: s,
              });
            }
          });
        });
      });

    scopedPkkOrders
      .filter((ord) => !ord.locked)
      .forEach((ord) => {
        const groups = ensurePkkPurchaseSignatureGroups(ord, store.users);
        groups.forEach((g) => {
          if (!isPkkOrderSlotReadyToSign(groups, g.stage)) return;
          g.slots.forEach((s) => {
            if (s.status === 'PENDING' && (isSuperAdmin || s.allowedUserId === user.id)) {
              results.push({
                kind: 'PKK_ORDER',
                targetId: ord.id,
                documentId: ord.documentNo,
                reportTitle: `${tr('Request Pembelian Obat PKK', 'PKK Medicine Purchase Request')} (${ord.rows.length} ${tr('Item', 'Items')})`,
                periodLabel: formatPeriodLong(ord.period, language),
                groupId: g.id,
                groupLabel: g.label,
                slot: s,
              });
            }
          });
        });
      });

    return results;
  }, [isSuperAdmin, language, scopedPkkOrders, scopedReports, store.users, tr, user]);

  // Drag reorder helpers for template slots
  const moveSlot = (groupIdx: number, slotIdx: number, dir: -1 | 1) => {
    const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
    const slots = next.groups[groupIdx].slots;
    const target = slotIdx + dir;
    if (target < 0 || target >= slots.length) return;
    const [moved] = slots.splice(slotIdx, 1);
    slots.splice(target, 0, moved);
    slots.forEach((s, i) => (s.order = i + 1));
    updateTemplateImmediate(next);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold font-display">
            {tr('Tanda Tangan Digital & Template', 'Digital Signatures & Templates')}
          </h2>
          <p className="text-xs text-neutral-500">
            {tr(
              'Kelola antrean pengesahan berjenjang (Dilaporkan · Dicheck · Mengetahui) serta konfigurasi slot tanda tangan.',
              'Manage tiered approval queues (Reported · Checked · Acknowledged) and configure signature slots.'
            )}
          </p>
        </div>

        <div className="flex items-center p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-800">
          <button
            type="button"
            onClick={() => {
              flushPendingTemplateSave();
              setTab('QUEUE');
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold ${
              tab === 'QUEUE' ? 'bg-white dark:bg-[#171A1F] shadow-sm' : 'text-neutral-500'
            }`}
          >
            {tr('Antrean & Alur', 'Queue & Workflow')} ({pendingMyQueue.length})
          </button>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setTab('TEMPLATES')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                tab === 'TEMPLATES' ? 'bg-white dark:bg-[#171A1F] shadow-sm' : 'text-neutral-500'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              {tr('Template Tanda Tangan', 'Signature Templates')}
            </button>
          )}
        </div>
      </div>

      {tab === 'QUEUE' ? (
        <div className="space-y-6">
          {/* Actionable Queue for Logged-in User */}
          <div className="p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <PenTool className="w-4 h-4 text-theme-primary" />
              {tr('Menunggu Tanda Tangan Saya', 'Awaiting My Signature')} ({pendingMyQueue.length})
            </h3>
            {pendingMyQueue.length === 0 ? (
              <p className="text-xs text-neutral-500">
                {tr(
                  'Tidak ada dokumen yang menunggu tanda tangan Anda pada tahap aktif saat ini.',
                  'There are no documents awaiting your signature at the current stage.'
                )}
              </p>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {pendingMyQueue.map((item) => (
                  <div
                    key={`${item.kind}-${item.targetId}-${item.slot.id}`}
                    className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 shrink-0">
                          {item.kind === 'PKK_ORDER' ? 'Request PKK' : 'Report A3'}
                        </span>
                        <div className="text-xs font-bold truncate">{item.reportTitle}</div>
                      </div>
                      <div className="text-[11px] text-neutral-500 mt-0.5">
                        {item.documentId} · {item.periodLabel} · {item.groupLabel.replace(',', '')} ({item.slot.name})
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSignModal({
                          kind: item.kind,
                          targetId: item.targetId,
                          groupId: item.groupId,
                          groupLabel: item.groupLabel,
                          slot: item.slot,
                        })
                      }
                      className="px-3.5 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold shrink-0"
                    >
                      {tr('Tanda Tangani', 'Sign Now')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Filter Bar for Report Workflow List */}
          <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr(
                  'Cari judul laporan, ID dokumen, periode, atau penanda tangan...',
                  'Search report title, document ID, period, or signer...'
                )}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs focus:outline-none focus:border-theme-primary"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
                <Filter className="w-3.5 h-3.5 shrink-0" />
              </div>

              <select
                value={filterJenis}
                onChange={(e) => setFilterJenis(e.target.value as WorkflowFilterType)}
                aria-label={tr('Filter Jenis Dokumen', 'Filter Document Type')}
                className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs font-medium cursor-pointer focus:outline-none focus:border-theme-primary"
              >
                <option value="ALL">{tr('Semua Jenis Data', 'All Data Types')}</option>
                {!isPkkOnly && <option value="OFFICE_SUPPLIES">Office Supplies</option>}
                {!isPkkOnly && <option value="OVERHEAD_GOODS">Overhead Goods</option>}
                {!isPkkOnly && (
                  <option value="INVENTARIS_OVERHEAD">
                    {tr('Inventaris Overhead', 'Overhead Inventory')}
                  </option>
                )}
                <option value="OBAT_PKK">{tr('Laporan Obat PKK (Klinik)', 'PKK Medicine Reports')}</option>
                <option value="REQUEST_OBAT_PKK">
                  {tr('Request Pembelian Obat PKK', 'PKK Medicine Purchase Requests')}
                </option>
              </select>

              <select
                value={filterPeriod}
                onChange={(e) => {
                  userChangedPeriodRef.current = true;
                  setFilterPeriod(e.target.value);
                }}
                aria-label={tr('Filter Periode', 'Filter Period')}
                className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs font-medium font-mono-num cursor-pointer focus:outline-none focus:border-theme-primary"
              >
                <option value="ALL">{tr('Semua Periode', 'All Periods')}</option>
                {availablePeriods.map((p) => (
                  <option key={p} value={p}>
                    {formatPeriodLong(p, language)} ({p})
                  </option>
                ))}
              </select>

              {hasCustomFilter && (
                <button
                  type="button"
                  onClick={() => {
                    userChangedPeriodRef.current = false;
                    setFilterPeriod(defaultPeriod);
                    setFilterJenis('ALL');
                    setSearchQuery('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {tr('Reset', 'Reset')}
                </button>
              )}
            </div>
          </div>

          {/* All Reports & PKK Requests Workflow List */}
          {filteredWorkflowItems.length === 0 ? (
            <div className="p-10 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] text-center space-y-3">
              <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-200">
                {tr(
                  'Tidak ada dokumen yang cocok dengan filter periode atau jenis data saat ini.',
                  'No documents match the current period or data type filter.'
                )}
              </p>
              <button
                type="button"
                onClick={() => {
                  userChangedPeriodRef.current = true;
                  setFilterPeriod('ALL');
                  setFilterJenis('ALL');
                  setSearchQuery('');
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {tr('Tampilkan Semua Dokumen', 'Show All Documents')}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {paginatedItems.map((wfItem) => {
                if (wfItem.kind === 'PKK_ORDER') {
                  const ord = wfItem.order;
                  const groups = [...ensurePkkPurchaseSignatureGroups(ord, store.users)].sort(
                    (a, b) => a.order - b.order
                  );
                  const signedSlots = groups.flatMap((g) => g.slots).filter((s) => s.status === 'SIGNED').length;
                  const totalSlots = groups.flatMap((g) => g.slots).length;
                  const totalReqQty = ord.rows.reduce((s, r) => s + (r.requestQty || 0), 0);
                  const alreadyArchived = (store.documents || []).some(
                    (d) => d.id === `doc-auto-pkk-order-${ord.id}` || d.linkedReportId === ord.id
                  );
                  const isBusy = archivingReportId === ord.id;

                  return (
                    <div
                      key={`pkk-ord-${ord.id}`}
                      className="p-5 rounded-2xl border border-teal-200/80 dark:border-teal-900/60 bg-white dark:bg-[#171A1F] space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-xs font-mono-num text-neutral-500">
                            {ord.documentNo} · {tr('Periode', 'Period')}{' '}
                            {formatPeriodLong(ord.period, language)} ·{' '}
                            <span className="font-sans font-semibold text-teal-600 dark:text-teal-400">
                              {tr('Request Pembelian Obat PKK', 'PKK Medicine Purchase Request')}
                            </span>
                          </div>
                          <h4 className="text-sm font-bold mt-0.5">
                            {tr(
                              `Daftar Pembelian Obat / Alat Medis PKK (${ord.rows.length} Item · ${totalReqQty} Unit Request)`,
                              `PKK Medicine / Medical Supply Purchase List (${ord.rows.length} Items · ${totalReqQty} Units)`
                            )}
                          </h4>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-teal-50 dark:bg-teal-950/40 px-2.5 py-1 text-[11px] font-bold text-teal-700 dark:text-teal-300">
                            {signedSlots}/{totalSlots} {tr('TTD Digital', 'Signed')}
                          </span>
                          {canEditOperational && ord.locked && user && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={async () => {
                                setArchivingReportId(ord.id);
                                try {
                                  const res = await archivePkkPurchaseToDocuments(ord.id, user);
                                  if (res.ok && res.doc) {
                                    toast(
                                      alreadyArchived
                                        ? tr('Arsip Request PKK diperbarui', 'PKK Request archive updated')
                                        : tr('Request PKK dipindahkan ke Arsip Dokumen', 'PKK Request moved to Archive'),
                                      'success',
                                      res.doc.fileName
                                    );
                                  } else {
                                    toast(
                                      tr('Gagal memindahkan ke Arsip Dokumen', 'Failed to archive request'),
                                      'error',
                                      res.error
                                    );
                                  }
                                } finally {
                                  setArchivingReportId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition disabled:opacity-50 cursor-pointer"
                            >
                              <FolderInput className="w-3.5 h-3.5" />
                              {isBusy
                                ? tr('Memindahkan...', 'Moving...')
                                : alreadyArchived
                                ? tr('Perbarui di Arsip', 'Update in Archive')
                                : tr('Pindahkan ke Arsip Dokumen', 'Move to Document Archive')}
                            </button>
                          )}
                          {signedSlots > 0 &&
                            user &&
                            (isSuperAdmin || (!ord.locked && canOperatePkk)) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const res = resetPkkPurchaseSignatures(
                                    ord.id,
                                    tr('Reset TTD dari halaman Tanda Tangan Digital', 'Reset signatures from Digital Signatures page'),
                                    user
                                  );
                                  if (res.ok) {
                                    toast(tr('Tanda tangan Request PKK direset', 'PKK Request signatures reset'), 'warning');
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-rose-200 text-rose-600 text-xs font-semibold hover:bg-rose-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                {tr('Reset TTD', 'Reset Signs')}
                              </button>
                            )}
                        </div>
                      </div>

                      <div className="grid md:grid-cols-3 gap-3 pt-1">
                        {groups.map((g, gIdx) => {
                          const ready = isPkkOrderSlotReadyToSign(groups, g.stage);
                          return (
                            <div
                              key={g.id}
                              className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0F1114] border border-neutral-200/70 dark:border-neutral-800 space-y-2.5"
                            >
                              <div className="text-xs font-bold">
                                {tr('Tahap', 'Stage')} {gIdx + 1}: {g.label.replace(/,$/, '')}
                              </div>
                              {g.slots.map((s) => (
                                <div
                                  key={s.id}
                                  className="p-2.5 rounded-lg bg-white dark:bg-[#171A1F] border border-neutral-200/70 dark:border-neutral-800 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">{s.name}</div>
                                    <div className="text-[11px] text-neutral-500 truncate">{s.jabatan}</div>
                                    {s.signedAt && (
                                      <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono-num">
                                        {formatDateTimeIndo(s.signedAt, language)}
                                      </div>
                                    )}
                                  </div>
                                  {s.status === 'SIGNED' ? (
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                  ) : !ord.locked &&
                                    ready &&
                                    user &&
                                    (isSuperAdmin || s.allowedUserId === user.id) ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSignModal({
                                          kind: 'PKK_ORDER',
                                          targetId: ord.id,
                                          groupId: g.id,
                                          groupLabel: g.label,
                                          slot: s,
                                        })
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold shrink-0"
                                    >
                                      {tr('TTD', 'Sign')}
                                    </button>
                                  ) : (
                                    <span className="text-[11px] text-neutral-400 shrink-0">
                                      {ready ? tr('Menunggu', 'Pending') : tr('Antre', 'Queued')}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                const rep = wfItem.rep;
                return (
                <div
                  key={rep.id}
                  className="p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono-num text-neutral-500">
                        {rep.documentId} · {tr('Periode', 'Period')} {rep.periodLabel} ·{' '}
                        <span className="font-sans font-semibold text-theme-primary">
                          {getJenisLabel(rep.jenis)}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold mt-0.5">{rep.title}</h4>
                    </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canEditOperational && (rep.status === 'FINAL' || rep.locked) && user && (() => {
                      const alreadyArchived = (store.documents || []).some(
                        (d) => d.linkedReportId === rep.id || d.id === `doc-auto-rep-${rep.id}`
                      );
                      const isBusy = archivingReportId === rep.id;
                      return (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setArchivingReportId(rep.id);
                            try {
                              const res = await archiveReportToDocuments(rep.id, user);
                              if (res.ok && res.doc) {
                                toast(
                                  alreadyArchived
                                    ? tr('Arsip laporan diperbarui di Arsip Dokumen', 'Report archive updated')
                                    : tr('Laporan dipindahkan ke Arsip Dokumen', 'Report moved to Document Archive'),
                                  'success',
                                  res.doc.fileName
                                );
                              } else {
                                toast(
                                  tr('Gagal memindahkan ke Arsip Dokumen', 'Failed to archive report'),
                                  'error',
                                  res.error
                                );
                              }
                            } finally {
                              setArchivingReportId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition disabled:opacity-50 cursor-pointer"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                          {isBusy
                            ? tr('Memindahkan...', 'Moving...')
                            : alreadyArchived
                            ? tr('Perbarui di Arsip', 'Update in Archive')
                            : tr('Pindahkan ke Arsip Dokumen', 'Move to Document Archive')}
                        </button>
                      );
                    })()}
                    {!rep.locked && user && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            sendReminderNotification(rep.id, user);
                            toast(
                              tr(
                                'Pengingat terkirim ke penanda tangan yang masih pending',
                                'Reminder sent to pending signers'
                              ),
                              'success'
                            );
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
                        >
                          <Bell className="w-3.5 h-3.5 text-[#C9A24B]" />
                          {tr('Kirim Pengingat', 'Send Reminder')}
                        </button>
                        {(user.role === 'SECTION_MANAGER' ||
                          user.role === 'DEPT_MANAGER' ||
                          isSuperAdmin) &&
                          rep.status !== 'DRAFT' && (
                            <button
                              type="button"
                              onClick={() => {
                                setRejectModal({ reportId: rep.id, title: rep.title });
                                setRejectNote('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-300 text-red-600 text-xs font-semibold hover:bg-red-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {tr('Tolak ke Draft', 'Return to Draft')}
                            </button>
                          )}
                      </>
                    )}
                    {isSuperAdmin && !rep.locked && (
                      <select
                        value={rep.templateId}
                        onChange={(e) => {
                          if (!user) return;
                          applyTemplateToReport(rep.id, e.target.value, user);
                          toast(
                            tr('Template tanda tangan diterapkan ke laporan ini', 'Signature template applied to this report'),
                            'info'
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs"
                      >
                        {store.templates
                          .filter((t) => t.jenis === rep.jenis)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              Template: {t.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                </div>

                <ReportStepper report={rep} />

                {/* Detailed Slot Grid */}
                <div className="grid md:grid-cols-3 gap-3 pt-2">
                  {rep.signatureGroups.map((g) => (
                    <div
                      key={g.id}
                      className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0F1114] border border-neutral-200/70 dark:border-neutral-800 space-y-2.5"
                    >
                      <div className="text-xs font-bold">{g.label}</div>
                      {g.slots.map((s) => (
                        <div
                          key={s.id}
                          className="p-2.5 rounded-lg bg-white dark:bg-[#171A1F] border border-neutral-200/70 dark:border-neutral-800 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{s.name}</div>
                            <div className="text-[11px] text-neutral-500 truncate">{s.jabatan}</div>
                            {s.signedAt && (
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono-num">
                                {formatDateTimeIndo(s.signedAt, language)}
                              </div>
                            )}
                          </div>
                          {s.status === 'SIGNED' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : !rep.locked && user && (isSuperAdmin || s.allowedUserId === user.id) ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSignModal({
                                  kind: 'REPORT',
                                  targetId: rep.id,
                                  groupId: g.id,
                                  groupLabel: g.label,
                                  slot: s,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-theme-primary bg-theme-primary-hover text-white text-[11px] font-semibold shrink-0"
                            >
                              {tr('TTD', 'Sign')}
                            </button>
                          ) : (
                            <span className="text-[11px] text-neutral-400 shrink-0">
                              {tr('Menunggu', 'Pending')}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                </div>
                );
              })}

              {/* Pagination & Custom Page Size Footer */}
              <div className="px-4 py-3 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-neutral-600 dark:text-neutral-400">
                  <span>
                    {tr('Menampilkan', 'Showing')}{' '}
                    <strong className="font-mono-num text-neutral-900 dark:text-white">
                      {rangeStart}–{rangeEnd}
                    </strong>{' '}
                    {tr('dari', 'of')}{' '}
                    <strong className="font-mono-num text-neutral-900 dark:text-white">
                      {filteredWorkflowItems.length}
                    </strong>{' '}
                    {tr('dokumen', 'documents')}
                  </span>

                  <span className="hidden sm:inline text-neutral-300 dark:text-neutral-700">·</span>

                  <div className="flex items-center gap-1.5">
                    <label htmlFor="signatures-page-size" className="text-neutral-500">
                      {tr('Tampilkan:', 'Show:')}
                    </label>
                    <select
                      id="signatures-page-size"
                      value={isCustomSize ? 'CUSTOM' : String(pageSize)}
                      onChange={(e) => {
                        if (e.target.value === 'CUSTOM') {
                          setIsCustomSize(true);
                          setCustomSizeDraft(String(pageSize));
                        } else {
                          setIsCustomSize(false);
                          applyPageSize(Number(e.target.value));
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs font-semibold font-mono-num cursor-pointer"
                    >
                      {PRESET_PAGE_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size} / {tr('halaman', 'page')}
                        </option>
                      ))}
                      <option value="CUSTOM">{tr('Custom...', 'Custom...')}</option>
                    </select>

                    {isCustomSize && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          applyPageSize(Number(customSizeDraft));
                        }}
                        className="inline-flex items-center gap-1"
                      >
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={customSizeDraft}
                          onChange={(e) => setCustomSizeDraft(e.target.value)}
                          aria-label={tr('Jumlah per halaman', 'Items per page')}
                          className="w-16 px-2 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs font-mono-num text-center"
                        />
                        <button
                          type="submit"
                          className="px-2.5 py-1 rounded-lg bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold cursor-pointer"
                        >
                          {tr('Terapkan', 'Apply')}
                        </button>
                      </form>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1 self-end sm:self-auto">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage(1)}
                    aria-label={tr('Halaman pertama', 'First page')}
                    className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronsLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    aria-label={tr('Halaman sebelumnya', 'Previous page')}
                    className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>

                  {pageNumbers.map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span
                        key={`ellipsis-${idx}`}
                        className="px-1.5 text-neutral-400 select-none"
                      >
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setCurrentPage(item)}
                        className={`min-w-[28px] h-7 px-2 rounded-lg text-xs font-semibold font-mono-num transition-colors cursor-pointer ${
                          item === safePage
                            ? 'bg-theme-primary text-white shadow-sm'
                            : 'border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300'
                        }`}
                      >
                        {item}
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    aria-label={tr('Halaman berikutnya', 'Next page')}
                    className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage(totalPages)}
                    aria-label={tr('Halaman terakhir', 'Last page')}
                    className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronsRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Super Admin Template Builder */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-4 min-w-0 p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{tr('Preset Template', 'Template Presets')}</h3>
              <button
                type="button"
                onClick={handleCreateNewTemplate}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                {tr('Baru', 'New')}
              </button>
            </div>
            <div className="space-y-2">
              {store.templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => selectTemplateForEdit(tpl.id)}
                  className={`w-full text-left p-3 rounded-xl border text-xs transition-colors ${
                    draftTpl.id === tpl.id
                      ? 'border-theme-primary bg-theme-primary-soft'
                      : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800/40'
                  }`}
                >
                  <div className="font-bold">{tpl.name}</div>
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    {tpl.jenis} {tpl.isDefault ? tr('· Bawaan', '· Default') : ''}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="xl:col-span-8 min-w-0 p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-neutral-200/70 dark:border-neutral-800">
              <div className="text-xs text-neutral-600 dark:text-neutral-400">
                {tr(
                  'Setiap perubahan penanda tangan otomatis tersimpan dan langsung mengganti slot pada laporan Draft / belum Final.',
                  'Every signer change is auto-saved and immediately synced to Draft / unlocked reports.'
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                  {linkedDraftReportsCount > 0
                    ? tr(
                        `${linkedDraftReportsCount} Draft laporan terhubung`,
                        `${linkedDraftReportsCount} Linked draft report(s)`
                      )
                    : tr('Belum ada Draft laporan terkait', 'No linked draft reports yet')}
                </span>
                {autoSaveState === 'SAVING' && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300">
                    {tr('Menyimpan...', 'Saving...')}
                  </span>
                )}
                {autoSaveState === 'SAVED' && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {lastSyncedDraftCount > 0
                      ? tr(
                          `Tersimpan & ${lastSyncedDraftCount} draft diperbarui`,
                          `Saved & ${lastSyncedDraftCount} draft(s) synced`
                        )
                      : tr('Tersimpan otomatis', 'Auto-saved')}
                  </span>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">{tr('Nama Template', 'Template Name')}</label>
                <input
                  type="text"
                  value={draftTpl.name}
                  onChange={(e) => updateTemplateDebounced({ ...draftTpl, name: e.target.value })}
                  onBlur={flushPendingTemplateSave}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{tr('Jenis Laporan', 'Report Type')}</label>
                <select
                  value={draftTpl.jenis}
                  onChange={(e) =>
                    updateTemplateImmediate({
                      ...draftTpl,
                      jenis: e.target.value as ReportType,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                >
                  <option value="OFFICE_SUPPLIES">Office Supplies</option>
                  <option value="OVERHEAD_GOODS">Overhead Goods</option>
                  <option value="INVENTARIS_OVERHEAD">{tr('Inventaris Overhead', 'Overhead Inventory')}</option>
                  <option value="OBAT_PKK">{tr('Obat PKK (Pelayanan Kesehatan Kerja)', 'PKK Medicines')}</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftTpl.isDefault}
                    onChange={(e) =>
                      updateTemplateImmediate({ ...draftTpl, isDefault: e.target.checked })
                    }
                  />
                  {tr('Jadikan preset bawaan', 'Set as default preset')}
                </label>
              </div>
            </div>

            <div className="space-y-4">
              {draftTpl.groups.map((grp, gIdx) => (
                <div
                  key={grp.id}
                  className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0F1114] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-theme-primary">{grp.stage}</span>
                      <input
                        type="text"
                        value={grp.label}
                        onChange={(e) => {
                          const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
                          next.groups[gIdx].label = e.target.value;
                          updateTemplateDebounced(next);
                        }}
                        onBlur={flushPendingTemplateSave}
                        className="px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
                        const firstUser = store.users[1] || store.users[0];
                        next.groups[gIdx].slots.push({
                          id: `slot-${Date.now()}`,
                          name: firstUser.name,
                          jabatan: firstUser.jabatan,
                          allowedUserId: firstUser.id,
                          order: next.groups[gIdx].slots.length + 1,
                        });
                        updateTemplateImmediate(next);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {tr('Tambah Slot', 'Add Slot')}
                    </button>
                  </div>

                  <div className="space-y-2">
                    {grp.slots.map((slot, sIdx) => (
                      <div
                        key={slot.id}
                        className="grid sm:grid-cols-12 gap-2 items-center p-2.5 rounded-lg bg-white dark:bg-[#171A1F] border border-neutral-200 dark:border-neutral-800 text-xs"
                      >
                        <div className="sm:col-span-1 flex items-center gap-1 text-neutral-400">
                          <GripVertical className="w-4 h-4" />
                          <button
                            type="button"
                            onClick={() => moveSlot(gIdx, sIdx, -1)}
                            aria-label={tr('Naik', 'Move up')}
                            className="hover:text-neutral-700"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveSlot(gIdx, sIdx, 1)}
                            aria-label={tr('Turun', 'Move down')}
                            className="hover:text-neutral-700"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="text"
                            value={slot.name}
                            onChange={(e) => {
                              const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
                              next.groups[gIdx].slots[sIdx].name = e.target.value;
                              updateTemplateDebounced(next);
                            }}
                            onBlur={flushPendingTemplateSave}
                            placeholder={tr('Nama Tercetak', 'Printed Name')}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <input
                            type="text"
                            value={slot.jabatan}
                            onChange={(e) => {
                              const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
                              next.groups[gIdx].slots[sIdx].jabatan = e.target.value;
                              updateTemplateDebounced(next);
                            }}
                            onBlur={flushPendingTemplateSave}
                            placeholder={tr('Jabatan', 'Job Title')}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <select
                            value={slot.allowedUserId}
                            onChange={(e) => {
                              const pickedId = e.target.value;
                              const pickedUser = store.users.find((u) => u.id === pickedId);
                              const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
                              next.groups[gIdx].slots[sIdx].allowedUserId = pickedId;
                              if (pickedUser) {
                                next.groups[gIdx].slots[sIdx].name = pickedUser.name;
                                next.groups[gIdx].slots[sIdx].jabatan = pickedUser.jabatan;
                              }
                              updateTemplateImmediate(next);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                          >
                            {store.users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name} ({u.username})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-1 text-right">
                          <button
                            type="button"
                            disabled={grp.slots.length <= 1}
                            onClick={() => {
                              const next = JSON.parse(JSON.stringify(draftTpl)) as SignatureTemplate;
                              next.groups[gIdx].slots.splice(sIdx, 1);
                              next.groups[gIdx].slots.forEach((s, i) => (s.order = i + 1));
                              updateTemplateImmediate(next);
                            }}
                            className="p-1.5 text-neutral-400 hover:text-red-600 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-neutral-500">
                {tr(
                  'Laporan yang sudah Final & terkunci tidak akan terpengaruh oleh perubahan template.',
                  'Already Final & locked reports will not be modified by template updates.'
                )}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (!user) return;
                  persistTemplateNow(draftTpl, { showToast: true });
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold"
              >
                <Save className="w-4 h-4" />
                {tr('Simpan & Sinkronkan Draft', 'Save & Sync Drafts')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Report Modal */}
      {rejectModal && user && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4">
            <h3 className="text-base font-bold">
              {tr('Tolak & Kembalikan ke Draft', 'Reject & Return to Draft')}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {tr('Menolak', 'Rejecting')} <strong>{rejectModal.title}</strong>{' '}
              {tr(
                'akan mereset tanda tangan tahap berjalan dan mengembalikannya ke Draft.',
                'will reset current-stage signatures and return the report to Draft.'
              )}
            </p>
            <textarea
              rows={3}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder={tr('Tuliskan alasan penolakan / catatan revisi...', 'Enter rejection reason / revision notes...')}
              className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  rejectReport(rejectModal.reportId, rejectNote, user);
                  setRejectModal(null);
                  toast(tr('Laporan dikembalikan ke Draft', 'Report returned to Draft'), 'warning');
                }}
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                {tr('Kembalikan ke Draft', 'Return to Draft')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sign Modal */}
      {user && (() => {
        const targetSigner = signModal
          ? store.users.find((u) => u.id === signModal.slot.allowedUserId) ||
            store.users.find(
              (u) => u.name.trim().toLowerCase() === signModal.slot.name.trim().toLowerCase()
            ) ||
            null
          : null;
        return (
          <SignatureModal
            open={Boolean(signModal)}
            onClose={() => setSignModal(null)}
            slot={signModal?.slot || null}
            groupLabel={signModal?.groupLabel || ''}
            currentUser={user}
            targetSigner={targetSigner}
            verifyPassword={verifyPassword}
            onConfirmSign={(dataUrl, saveToProfile, targetSignerId) => {
              if (!signModal) return;
              const saveUserId = targetSignerId || targetSigner?.id;
              if (saveToProfile && saveUserId) {
                updateUserSavedSignature(saveUserId, dataUrl, user);
              }
              const res =
                signModal.kind === 'PKK_ORDER'
                  ? signPkkPurchaseSlot(
                      signModal.targetId,
                      signModal.groupId,
                      signModal.slot.id,
                      dataUrl,
                      user
                    )
                  : signReportSlot(
                      signModal.targetId,
                      signModal.groupId,
                      signModal.slot.id,
                      dataUrl,
                      user
                    );
              if (!res.ok) {
                toast(tr('Gagal menandatangani', 'Signing failed'), 'error', res.error);
                return;
              }
              setSignModal(null);
              if (res.becameFinal) {
                toast(
                  signModal.kind === 'PKK_ORDER'
                    ? tr('Request Obat PKK Resmi Lengkap 3/3 TTD', 'PKK Request Fully Signed (3/3)')
                    : tr('Laporan Resmi Final & Terkunci', 'Report Finalized & Locked'),
                  'success',
                  tr(
                    'Seluruh kewenangan tanda tangan selesai. Admin / Super Admin kini dapat memindahkannya ke Arsip Dokumen.',
                    'All authority signatures complete. Admin / Super Admin can now move it to Document Archive.'
                  )
                );
              } else {
                toast(
                  tr('Tanda tangan digital berhasil dibubuhkan', 'Digital signature applied successfully'),
                  'success'
                );
              }
            }}
          />
        );
      })()}
    </div>
  );
};
