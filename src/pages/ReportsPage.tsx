import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileUp,
  Filter,
  FolderInput,
  History,
  ListFilter,
  Lock,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { EmptyState } from '../components/common/EmptyState';
import { ReportStepper } from '../components/common/ReportStepper';
import {
  DocumentPreviewModal,
  DocumentUploadModal,
  downloadSystemDocument,
  formatFileSize,
  renderDocumentIcon,
} from '../components/documents/DocumentModal';
import { A3ReportDocument } from '../components/reports/A3ReportDocument';
import { SignatureModal } from '../components/signatures/SignatureModal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import type {
  DocumentCategory,
  MonthlyReport,
  ReportCheckRow,
  ReportInventoryRow,
  ReportPkkRow,
  ReportType,
  SignatureSlot,
  SystemDocument,
  WorkflowStage,
} from '../types';
import { exportElementToA3Pdf, exportReportToExcel } from '../utils/exportUtils';
import { formatDateTimeIndo, formatPeriodLong, getNextPeriod, getStageLabel } from '../utils/format';
import { parseReportExcelFile, type ParsedReportExcelResult } from '../utils/reportExcelImport';
import { AUTO_REMARK_SCHEME_RULES, resolveCheckRowRemark } from '../utils/reportRemarks';

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function resolveDefaultReportPeriod(reports: MonthlyReport[]): string {
  if (reports.length === 0) return 'ALL';
  const currentYM = getCurrentYearMonth();
  if (reports.some((r) => r.period === currentYM)) {
    return currentYM;
  }
  let latest = reports[0].period;
  for (const r of reports) {
    if (r.period.localeCompare(latest) > 0) latest = r.period;
  }
  return latest;
}

function buildDefaultPlaceDate(period: string): string {
  const next = getNextPeriod(period);
  return `Mojokerto, 05 ${formatPeriodLong(next, 'id')}`;
}

export const ReportsPage: React.FC = () => {
  const { user, canEditOperational, isSuperAdmin, isPkkOnly, canOperatePkk, verifyPassword } = useAuth();
  const { language, tr } = useLanguage();
  const {
    store,
    createMonthlyReport,
    updateReportPlaceDate,
    updateReportCheckRow,
    updateReportInventoryRow,
    updateReportPkkRow,
    recalculateReportRemarks,
    duplicateReportCustom,
    deleteMonthlyReport,
    syncReportWithMaster,
    importReportDataFromExcel,
    signReportSlot,
    updateUserSavedSignature,
    deleteDocument,
    archiveReportToDocuments,
    logAction,
  } = useSupplyHub();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();

  const scopedReports = useMemo(
    () => (isPkkOnly ? store.reports.filter((r) => r.jenis === 'OBAT_PKK') : store.reports),
    [isPkkOnly, store.reports]
  );

  const canModifyReports = canEditOperational || canOperatePkk;

  const defaultPeriod = useMemo(
    () => resolveDefaultReportPeriod(scopedReports),
    [scopedReports]
  );

  // Filter & Management panel state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterJenis, setFilterJenis] = useState<'ALL' | ReportType>(() =>
    isPkkOnly ? 'OBAT_PKK' : 'ALL'
  );
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'DRAFT' | 'IN_PROGRESS' | 'FINAL'>('ALL');
  const [filterPeriod, setFilterPeriod] = useState<string>(() => {
    const paramId = searchParams.get('reportId');
    if (paramId) {
      const target = scopedReports.find((r) => r.id === paramId);
      if (target) return target.period;
    }
    return resolveDefaultReportPeriod(scopedReports);
  });
  const userChangedPeriodFilterRef = useRef(false);
  const [manageListOpen, setManageListOpen] = useState(false);

  const [selectedReportId, setSelectedReportId] = useState<string>(() => {
    const paramId = searchParams.get('reportId');
    if (paramId && scopedReports.some((r) => r.id === paramId)) return paramId;
    const initPeriod = resolveDefaultReportPeriod(scopedReports);
    const inPeriod = scopedReports
      .filter((r) => initPeriod === 'ALL' || r.period === initPeriod)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return inPeriod[0]?.id || scopedReports[0]?.id || '';
  });

  // Align period filter & selection when URL ?reportId=... changes
  useEffect(() => {
    const paramId = searchParams.get('reportId');
    if (paramId) {
      const target = scopedReports.find((r) => r.id === paramId);
      if (target) {
        setSelectedReportId(paramId);
        setFilterPeriod(target.period);
        userChangedPeriodFilterRef.current = true;
      }
    }
  }, [scopedReports, searchParams]);

  // Ensure filterJenis & newJenis stay locked to OBAT_PKK when isPkkOnly
  useEffect(() => {
    if (isPkkOnly) {
      setFilterJenis('OBAT_PKK');
      setNewJenis('OBAT_PKK');
    }
  }, [isPkkOnly]);

  // Keep default period synced after async Supabase hydration if user hasn't manually changed it
  useEffect(() => {
    if (userChangedPeriodFilterRef.current) return;
    if (searchParams.get('reportId')) return;
    if (filterPeriod !== defaultPeriod) {
      setFilterPeriod(defaultPeriod);
    }
  }, [defaultPeriod, filterPeriod, searchParams]);

  const [editMode, setEditMode] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [uploadDocOpen, setUploadDocOpen] = useState(false);
  const [archivingReport, setArchivingReport] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<SystemDocument | null>(null);
  const [newJenis, setNewJenis] = useState<ReportType>(() =>
    isPkkOnly ? 'OBAT_PKK' : 'OFFICE_SUPPLIES'
  );
  const [newPeriod, setNewPeriod] = useState(() => getCurrentYearMonth());
  const [newPlaceDate, setNewPlaceDate] = useState(() => buildDefaultPlaceDate(getCurrentYearMonth()));
  const [newTplId, setNewTplId] = useState('');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  // Duplicate Report Modal state
  const [duplicateTarget, setDuplicateTarget] = useState<MonthlyReport | null>(null);
  const [dupPeriod, setDupPeriod] = useState('2026-11');
  const [dupPlaceDate, setDupPlaceDate] = useState('Mojokerto, 05 Desember 2026');
  const [dupMode, setDupMode] = useState<'ROLLOVER_NEXT' | 'EXACT_COPY'>('ROLLOVER_NEXT');

  // Delete Report Confirmation Modal state
  const [deleteTarget, setDeleteTarget] = useState<MonthlyReport | null>(null);

  // Excel Import & Auto-Adjust Modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importParsing, setImportParsing] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importParsed, setImportParsed] = useState<ParsedReportExcelResult | null>(null);
  const [importJenis, setImportJenis] = useState<ReportType>('OFFICE_SUPPLIES');
  const [importPeriod, setImportPeriod] = useState('2026-10');
  const [importPlaceDate, setImportPlaceDate] = useState('Mojokerto, 05 November 2026');
  const [importMode, setImportMode] = useState<'REPLACE_ACTIVE' | 'CREATE_NEW'>('REPLACE_ACTIVE');
  const [importSyncToMaster, setImportSyncToMaster] = useState(true);
  const [importNeedSigResetConfirm, setImportNeedSigResetConfirm] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  // Remark calculation scheme modal
  const [remarkSchemeOpen, setRemarkSchemeOpen] = useState(false);

  // Confirm reset signatures dialog when editing after signing
  const [pendingRowEdit, setPendingRowEdit] = useState<
    | {
        kind: 'CHECK';
        itemId: string;
        patch: Partial<
          Pick<ReportCheckRow, 'stokAwal' | 'terima' | 'pakai' | 'minStock' | 'notes' | 'notesManual'>
        >;
      }
    | {
        kind: 'INVENTORY';
        inventoryId: string;
        patch: Partial<Pick<ReportInventoryRow, 'qty' | 'location' | 'condition' | 'notes'>>;
      }
    | {
        kind: 'PKK';
        medicineId: string;
        patch: Partial<
          Pick<
            ReportPkkRow,
            | 'stockAwal'
            | 'received'
            | 'dailyUsage'
            | 'totalPemakaianDept'
            | 'totalPemakaianP3k'
            | 'expiredDate'
            | 'notes'
          >
        >;
      }
    | null
  >(null);

  // Signing modal
  const [signTarget, setSignTarget] = useState<{ groupId: string; slot: SignatureSlot; groupLabel: string } | null>(
    null
  );

  const reportRef = useRef<HTMLDivElement | null>(null);

  // Available unique periods sorted descending
  const availablePeriods = useMemo(() => {
    const map = new Map<string, string>();
    scopedReports.forEach((r) => {
      if (!map.has(r.period)) map.set(r.period, r.periodLabel);
    });
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [scopedReports]);

  // Filtered & sorted reports
  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...scopedReports]
      .filter((r) => {
        if (filterJenis !== 'ALL' && r.jenis !== filterJenis) return false;
        if (filterStatus === 'DRAFT' && r.status !== 'DRAFT') return false;
        if (filterStatus === 'FINAL' && r.status !== 'FINAL') return false;
        if (
          filterStatus === 'IN_PROGRESS' &&
          r.status !== 'DILAPORKAN' &&
          r.status !== 'DICHECK' &&
          r.status !== 'MENGETAHUI'
        ) {
          return false;
        }
        if (filterPeriod !== 'ALL' && r.period !== filterPeriod) return false;
        if (q) {
          const hay = `${r.documentId} ${r.title} ${r.periodLabel} ${r.period} ${r.status}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const pCmp = b.period.localeCompare(a.period);
        if (pCmp !== 0) return pCmp;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [scopedReports, searchQuery, filterJenis, filterStatus, filterPeriod]);

  const hasActiveFilter =
    searchQuery.trim().length > 0 ||
    (!isPkkOnly && filterJenis !== 'ALL') ||
    filterStatus !== 'ALL' ||
    filterPeriod !== defaultPeriod;

  // Keep selected report aligned with existing reports & active filters
  useEffect(() => {
    if (filteredReports.length > 0 && !filteredReports.some((r) => r.id === selectedReportId)) {
      setSelectedReportId(filteredReports[0].id);
      setEditMode(false);
    } else if (scopedReports.length === 0 && selectedReportId !== '') {
      setSelectedReportId('');
      setEditMode(false);
    }
  }, [filteredReports, selectedReportId, scopedReports.length]);

  const report = useMemo(() => {
    if (filteredReports.length > 0) {
      return filteredReports.find((r) => r.id === selectedReportId) || filteredReports[0];
    }
    if (hasActiveFilter) return null;
    return scopedReports.find((r) => r.id === selectedReportId) || scopedReports[0] || null;
  }, [filteredReports, hasActiveFilter, selectedReportId, scopedReports]);

  const instructions = useMemo(() => {
    if (!report) return store.settings.instructionsCheck;
    if (report.jenis === 'INVENTARIS_OVERHEAD') {
      if (language === 'en') {
        return store.settings.instructionsInventory.map((line) =>
          line.startsWith('Pengisian kondisi aset dilakukan rutin')
            ? 'Asset condition checks are conducted routinely once per month based on physical inspection.'
            : line.startsWith('Jika terdapat aset berstatus Rusak')
            ? 'If an asset is marked Damaged, attach supporting details in Remarks for disposal or replacement follow-up.'
            : line
        );
      }
      return store.settings.instructionsInventory;
    }
    if (report.jenis === 'OBAT_PKK') {
      return [
        tr(
          'Pengisian pemakaian harian (tanggal 1 s/d akhir bulan) wajib dilakukan sesuai kartu kontrol / transaksi klinik PKK & permintaan departemen.',
          'Daily usage entries (date 1 through end of month) must be recorded per PKK clinic control cards / transactions & department requests.'
        ),
        tr(
          'Obat yang telah Expired atau akan Expired < 6 bulan secara otomatis tampil pada tabel monitoring bawah dan wajib ditindaklanjuti (FEFO / karantina disposal).',
          'Medicines that are expired or expiring within < 6 months automatically appear in the monitoring table below and require follow-up (FEFO / quarantine disposal).'
        ),
        tr(
          'Laporan Obat PKK disahkan secara berjenjang oleh Stock Keeper (Nakes PKK), Dilaporkan Oleh (GL Adm. & Opr.), dan Mengetahui (SM Adm. & Opr.).',
          'PKK Medicine reports are approved hierarchically by Stock Keeper (PKK Paramedic), Reported By (GL Adm. & Opr.), and Acknowledged By (SM Adm. & Opr.).'
        ),
      ];
    }
    if (language === 'en') {
      return store.settings.instructionsCheck.map((line) =>
        line.startsWith('Pengecekan fisik dilakukan')
          ? 'Physical checks are performed at the end of every month before closing.'
          : line.startsWith('Jika stok akhir')
          ? 'If closing stock is ≤ minimum stock, request replenishment immediately via Purchasing / GA.'
          : line
      );
    }
    return store.settings.instructionsCheck;
  }, [language, report, store.settings, tr]);

  const attachedDocuments = useMemo(() => {
    if (!report) return [];
    return (store.documents || []).filter((d) => d.linkedReportId === report.id);
  }, [report, store.documents]);

  const defaultDocCategory: DocumentCategory = useMemo(() => {
    if (!report) return 'LAPORAN_OFFICE_SUPPLIES';
    if (report.jenis === 'OVERHEAD_GOODS') return 'LAPORAN_OVERHEAD_GOODS';
    if (report.jenis === 'INVENTARIS_OVERHEAD') return 'LAPORAN_INVENTARIS';
    if (report.jenis === 'OBAT_PKK') return 'LAPORAN_OBAT_PKK';
    return 'LAPORAN_OFFICE_SUPPLIES';
  }, [report]);

  const getJenisLabel = (jenis: ReportType) => {
    if (jenis === 'OFFICE_SUPPLIES') return 'Office Supplies';
    if (jenis === 'OVERHEAD_GOODS') return 'Overhead Goods';
    if (jenis === 'OBAT_PKK') return tr('Obat PKK', 'PKK Medicines');
    return tr('Inventaris Overhead', 'Overhead Inventory');
  };

  const getStatusLabel = (status: WorkflowStage) => getStageLabel(status, language);

  const getSignatureProgress = (rep: MonthlyReport) => {
    const total = rep.signatureGroups.reduce((acc, g) => acc + g.slots.length, 0);
    const signed = rep.signatureGroups.reduce(
      (acc, g) => acc + g.slots.filter((s) => s.status === 'SIGNED').length,
      0
    );
    return { signed, total };
  };

  const resetAllFilters = () => {
    setSearchQuery('');
    setFilterJenis(isPkkOnly ? 'OBAT_PKK' : 'ALL');
    setFilterStatus('ALL');
    userChangedPeriodFilterRef.current = false;
    setFilterPeriod(defaultPeriod);
  };

  const handlePrintA3 = () => {
    if (report && user) {
      logAction({
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        action: 'EXPORT',
        objectType: 'Cetak Laporan A3',
        objectLabel: report.documentId,
      });
    }
    window.print();
  };

  const handleExportPdf = async () => {
    if (!reportRef.current || !report) return;
    const wasEditMode = editMode;
    try {
      setExportingPdf(true);
      if (wasEditMode) {
        setEditMode(false);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
      await exportElementToA3Pdf(
        reportRef.current,
        `${report.documentId}_${report.period}.pdf`
      );
      if (user) {
        logAction({
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          action: 'EXPORT',
          objectType: 'Ekspor PDF A3',
          objectLabel: report.documentId,
        });
      }
      toast(tr('PDF A3 Landscape berhasil diunduh', 'A3 Landscape PDF downloaded'), 'success');
    } catch (err) {
      console.error('[HR SupplyHub] Export A3 PDF failed:', err);
      const detail = err instanceof Error ? err.message : String(err || '');
      toast(
        tr('Gagal mengekspor PDF A3', 'Failed to export A3 PDF'),
        'error',
        detail || tr('Silakan coba lagi atau gunakan Cetak A3.', 'Please retry or use Print A3.')
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportExcel = async () => {
    if (!report) return;
    try {
      setExportingExcel(true);
      await exportReportToExcel(report);
      if (user) {
        logAction({
          userId: user.id,
          userName: user.name,
          userRole: user.role,
          action: 'EXPORT',
          objectType: 'Ekspor Excel Laporan',
          objectLabel: report.documentId,
        });
      }
      toast(tr('Laporan Excel berhasil diunduh', 'Excel report downloaded'), 'success');
    } catch (err) {
      console.error('[HR SupplyHub] Export Excel report failed:', err);
      const detail = err instanceof Error ? err.message : String(err || '');
      toast(tr('Gagal mengekspor Excel', 'Failed to export Excel'), 'error', detail || undefined);
    } finally {
      setExportingExcel(false);
    }
  };

  const handleCreateReport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const targetJenis = isPkkOnly ? 'OBAT_PKK' : newJenis;
    const created = createMonthlyReport(
      targetJenis,
      newPeriod,
      newPlaceDate,
      newTplId || undefined,
      user
    );
    setSearchQuery('');
    setFilterJenis(isPkkOnly ? 'OBAT_PKK' : 'ALL');
    setFilterStatus('ALL');
    userChangedPeriodFilterRef.current = true;
    setFilterPeriod(created.period);
    setSelectedReportId(created.id);
    setCreateOpen(false);
    toast(
      tr('Laporan bulanan baru dibuat', 'New monthly report created'),
      'success',
      newJenis === 'INVENTARIS_OVERHEAD'
        ? tr(
            'Data aset & ringkasan mutasi bulan berjalan otomatis ditarik dari Master Inventaris Overhead.',
            'Asset records & monthly mutation summary are automatically pulled from Master Overhead Inventory.'
          )
        : newJenis === 'OBAT_PKK'
        ? tr(
            'Data obat PKK, pemakaian harian, permintaan departemen, dan daftar Expired < 6 bulan otomatis ditarik dari Master Obat PKK.',
            'PKK medicine data, daily usage, department requests, and < 6 month expiry alerts were pulled from Master PKK Medicines.'
          )
        : tr(
            'Stok Awal & Minimum Stok otomatis disinkronkan dari laporan Final sebelumnya dan Master Item.',
            'Opening Stock & Minimum Stock are automatically synced from the previous Final report and Master Items.'
          )
    );
  };

  const openDuplicateModal = (src: MonthlyReport) => {
    const nextP = getNextPeriod(src.period);
    setDuplicateTarget(src);
    setDupPeriod(nextP);
    setDupPlaceDate(buildDefaultPlaceDate(nextP));
    setDupMode('ROLLOVER_NEXT');
  };

  const handleConfirmDuplicate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !duplicateTarget) return;
    const created = duplicateReportCustom(
      duplicateTarget.id,
      dupPeriod,
      dupPlaceDate,
      dupMode,
      user
    );
    if (created) {
      setSearchQuery('');
      setFilterJenis(isPkkOnly ? 'OBAT_PKK' : 'ALL');
      setFilterStatus('ALL');
      userChangedPeriodFilterRef.current = true;
      setFilterPeriod(created.period);
      setSelectedReportId(created.id);
      setEditMode(false);
      setDuplicateTarget(null);
      toast(
        tr(
          `Laporan diduplikasi ke ${formatPeriodLong(dupPeriod, language)}`,
          `Report duplicated to ${formatPeriodLong(dupPeriod, language)}`
        ),
        'success',
        dupMode === 'ROLLOVER_NEXT'
          ? duplicateTarget.jenis === 'INVENTARIS_OVERHEAD'
            ? tr(
                'Data aset terbaru & mutasi periode tujuan otomatis ditarik dari Master Inventaris Overhead.',
                'Latest asset data & target period mutations were pulled from Master Overhead Inventory.'
              )
            : duplicateTarget.jenis === 'OBAT_PKK'
            ? tr(
                'Stock Akhir obat menjadi Stock Awal periode tujuan + menarik transaksi PKK & monitoring Expired terbaru.',
                'Source closing stock became opening stock + pulled latest PKK transactions & expiry status.'
              )
            : tr(
                'Stock Akhir sumber menjadi Stok Awal periode tujuan + Minimum Stok terbaru dari Master Item.',
                'Source closing stock became opening stock + latest Minimum Stock from Master Items.'
              )
          : tr(
              'Seluruh baris dan angka laporan berhasil disalin sebagai Draft baru.',
              'All report rows and numbers were cloned as a new Draft.'
            )
      );
    }
  };

  const handleConfirmDelete = () => {
    if (!user || !deleteTarget) return;
    const deletedId = deleteTarget.id;
    const deletedLabel = `${deleteTarget.periodLabel} · ${deleteTarget.documentId}`;
    const res = deleteMonthlyReport(deletedId, user);
    if (!res.ok) {
      toast(tr('Gagal menghapus laporan', 'Failed to delete report'), 'error', res.error);
      return;
    }
    setDeleteTarget(null);
    const remaining = scopedReports.filter((r) => r.id !== deletedId);
    if (filterPeriod !== 'ALL' && !remaining.some((r) => r.period === filterPeriod)) {
      userChangedPeriodFilterRef.current = false;
      setFilterPeriod(resolveDefaultReportPeriod(remaining));
    }
    if (selectedReportId === deletedId) {
      setSelectedReportId(remaining[0]?.id || '');
      setEditMode(false);
    }
    toast(
      tr('Laporan bulanan dihapus', 'Monthly report deleted'),
      'success',
      deletedLabel
    );
  };

  const handleSyncMaster = () => {
    if (!user || !report) return;
    const res = syncReportWithMaster(report.id, user);
    if (!res.ok) {
      toast(tr('Gagal sinkronisasi Master', 'Master sync failed'), 'error', res.error);
      return;
    }
    const isInv = report.jenis === 'INVENTARIS_OVERHEAD';
    const isPkk = report.jenis === 'OBAT_PKK';
    if (res.updatedCount === 0 && res.addedCount === 0) {
      toast(
        isInv
          ? tr(
              'Laporan sudah sesuai dengan Master Inventaris Overhead terbaru',
              'Report is already up to date with Master Overhead Inventory'
            )
          : isPkk
          ? tr(
              'Laporan sudah sesuai dengan Master & Transaksi Obat PKK terbaru',
              'Report is already up to date with Master & PKK Medicine Transactions'
            )
          : tr(
              'Laporan sudah sesuai dengan Master Item terbaru',
              'Report is already up to date with Master Items'
            ),
        'info'
      );
    } else {
      toast(
        isInv
          ? tr(
              'Laporan disinkronkan dengan Master Inventaris Overhead',
              'Report synced with Master Overhead Inventory'
            )
          : isPkk
          ? tr(
              'Laporan disinkronkan dengan Master Obat PKK',
              'Report synced with Master PKK Medicines'
            )
          : tr('Laporan disinkronkan dengan Master Item', 'Report synced with Master Items'),
        'success',
        isInv
          ? tr(
              `${res.updatedCount} aset diperbarui (QTY, lokasi, kondisi & mutasi bulan ini), ${res.addedCount} aset baru ditambahkan.`,
              `${res.updatedCount} assets updated (QTY, location, condition & monthly mutations), ${res.addedCount} new assets added.`
            )
          : isPkk
          ? tr(
              `${res.updatedCount} obat PKK diperbarui (Expired Date, pemakaian harian & Dept), ${res.addedCount} obat baru ditambahkan.`,
              `${res.updatedCount} PKK medicines updated (Expiry Date, daily & Dept usage), ${res.addedCount} new medicines added.`
            )
          : tr(
              `${res.updatedCount} item diperbarui (termasuk Minimum Stok & lokasi), ${res.addedCount} item baru ditambahkan.`,
              `${res.updatedCount} items updated (including Min. Stock & location), ${res.addedCount} new items added.`
            )
      );
    }
  };

  const openExcelImportModal = () => {
    setImportError(null);
    setImportParsed(null);
    setImportNeedSigResetConfirm(false);
    const baseJenis = report?.jenis || 'OFFICE_SUPPLIES';
    const basePeriod = report?.period || newPeriod;
    setImportJenis(baseJenis);
    setImportPeriod(basePeriod);
    setImportPlaceDate(report?.placeDateText || buildDefaultPlaceDate(basePeriod));
    setImportMode(report && !report.locked ? 'REPLACE_ACTIVE' : 'CREATE_NEW');
    setImportSyncToMaster(true);
    setImportOpen(true);
  };

  const handleSelectExcelFile = async (file: File | null) => {
    if (!file) return;
    setImportParsing(true);
    setImportError(null);
    setImportNeedSigResetConfirm(false);
    try {
      const parsed = await parseReportExcelFile(
        file,
        report?.jenis || 'OFFICE_SUPPLIES',
        store.items,
        store.inventories
      );
      setImportParsed(parsed);
      setImportJenis(parsed.detectedJenis);
      const nextPeriod = parsed.detectedPeriod || report?.period || newPeriod;
      setImportPeriod(nextPeriod);
      setImportPlaceDate(
        report && !report.locked && parsed.detectedPeriod === report.period
          ? report.placeDateText
          : buildDefaultPlaceDate(nextPeriod)
      );

      // Automatically choose REPLACE_ACTIVE only if active report is unlocked and compatible kind
      const activeIsInv = report?.jenis === 'INVENTARIS_OVERHEAD';
      const parsedIsInv = parsed.detectedJenis === 'INVENTARIS_OVERHEAD';
      if (report && !report.locked && report.jenis !== 'OBAT_PKK' && activeIsInv === parsedIsInv) {
        setImportMode('REPLACE_ACTIVE');
      } else {
        setImportMode('CREATE_NEW');
      }
    } catch (err) {
      setImportParsed(null);
      setImportError(
        err instanceof Error
          ? err.message
          : tr('Gagal membaca file Excel.', 'Failed to read Excel file.')
      );
    } finally {
      setImportParsing(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleApplyExcelImport = (confirmResetSignatures = false) => {
    if (!user || !importParsed) return;
    const isInv = importJenis === 'INVENTARIS_OVERHEAD';

    const cleanCheckRows: ReportCheckRow[] | undefined = isInv
      ? undefined
      : importParsed.checkRows.map(({ matchedMaster: _m, excelRowNumber: _r, ...row }) => row);

    const cleanInvRows: ReportInventoryRow[] | undefined = isInv
      ? importParsed.inventoryRows.map(({ matchedMaster: _m, excelRowNumber: _r, ...row }) => row)
      : undefined;

    const res = importReportDataFromExcel(
      {
        mode: importMode,
        targetReportId: importMode === 'REPLACE_ACTIVE' ? report?.id : undefined,
        jenis: importJenis,
        period: importPeriod,
        placeDateText: importPlaceDate,
        checkRows: cleanCheckRows,
        inventoryRows: cleanInvRows,
        syncToMaster: importSyncToMaster,
        confirmResetSignatures,
      },
      user
    );

    if (res.requiresSignatureResetConfirm) {
      setImportNeedSigResetConfirm(true);
      return;
    }

    if (!res.ok || !res.report) {
      toast(tr('Gagal menerapkan impor Excel', 'Failed to apply Excel import'), 'error', res.error);
      return;
    }

    setSearchQuery('');
    setFilterJenis('ALL');
    setFilterStatus('ALL');
    userChangedPeriodFilterRef.current = true;
    setFilterPeriod(res.report.period);
    setSelectedReportId(res.report.id);
    setEditMode(false);
    setImportOpen(false);
    setImportParsed(null);
    setImportNeedSigResetConfirm(false);

    const rowCount = isInv
      ? importParsed.inventoryRows.length
      : importParsed.checkRows.length;

    toast(
      importMode === 'REPLACE_ACTIVE'
        ? tr('Data laporan berhasil disesuaikan dari Excel', 'Report data successfully updated from Excel')
        : tr('Laporan Draft baru berhasil dibuat dari Excel', 'New Draft report created from Excel'),
      'success',
      tr(
        `${rowCount} baris diterapkan (${importParsed.matchedCount} cocok Master)${
          importSyncToMaster ? ' & disinkronkan ke Master Item' : ''
        }.`,
        `${rowCount} rows applied (${importParsed.matchedCount} matched Master)${
          importSyncToMaster ? ' & synced to Master Items' : ''
        }.`
      )
    );
  };

  const handleEditRow = (
    itemId: string,
    patch: Partial<Pick<ReportCheckRow, 'stokAwal' | 'terima' | 'pakai' | 'minStock' | 'notes' | 'notesManual'>>
  ) => {
    if (!user || !report) return;
    const res = updateReportCheckRow(report.id, itemId, patch, user, false);
    if (res.requiresSignatureResetConfirm) {
      setPendingRowEdit({ kind: 'CHECK', itemId, patch });
    }
  };

  const handleEditInventoryRow = (
    inventoryId: string,
    patch: Partial<Pick<ReportInventoryRow, 'qty' | 'location' | 'condition' | 'notes'>>
  ) => {
    if (!user || !report) return;
    const res = updateReportInventoryRow(report.id, inventoryId, patch, user, {
      syncToMaster: true,
      confirmResetSignatures: false,
    });
    if (res.requiresSignatureResetConfirm) {
      setPendingRowEdit({ kind: 'INVENTORY', inventoryId, patch });
    }
  };

  const handleEditPkkRow = (
    medicineId: string,
    patch: Partial<
      Pick<
        ReportPkkRow,
        | 'stockAwal'
        | 'received'
        | 'dailyUsage'
        | 'totalPemakaianDept'
        | 'totalPemakaianP3k'
        | 'expiredDate'
        | 'notes'
      >
    >
  ) => {
    if (!user || !report) return;
    const res = updateReportPkkRow(report.id, medicineId, patch, user, false);
    if (res.requiresSignatureResetConfirm) {
      setPendingRowEdit({ kind: 'PKK', medicineId, patch });
    }
  };

  const remarkSummary = useMemo(() => {
    const rows = report?.checkRows || [];
    let critical = 0;
    let warning = 0;
    let safe = 0;
    let manual = 0;
    rows.forEach((row) => {
      const r = resolveCheckRowRemark(row, language);
      if (r.isManual) manual += 1;
      if (r.auto.level === 'CRITICAL') critical += 1;
      else if (r.auto.level === 'WARNING' || r.auto.level === 'WATCH') warning += 1;
      else safe += 1;
    });
    return { total: rows.length, critical, warning, safe, manual };
  }, [language, report]);

  const canReplaceActiveWithParsed = useMemo(() => {
    if (!report || report.locked || !importParsed) return false;
    if (report.jenis === 'OBAT_PKK') return false;
    const activeIsInv = report.jenis === 'INVENTARIS_OVERHEAD';
    const parsedIsInv = importJenis === 'INVENTARIS_OVERHEAD';
    return activeIsInv === parsedIsInv;
  }, [report, importParsed, importJenis]);

  return (
    <div className="space-y-5">
      {/* Controls Bar (hidden on print) */}
      <div className="no-print space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold font-display">
              {tr('Laporan Bulanan Standar A3', 'Standard A3 Monthly Reports')}
            </h2>
            <p className="text-xs text-neutral-500">
              {tr(
                'Format resmi PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory lengkap dengan merge kategori, tanda tangan digital, impor Excel otomatis, dan QR verifikasi.',
                'Official PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory format with merged categories, digital signatures, automatic Excel import, and verification QR.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canModifyReports && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                {tr('Buat Laporan Baru', 'Create New Report')}
              </button>
            )}
            {canEditOperational && (
              <button
                type="button"
                onClick={openExcelImportModal}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-theme-primary bg-theme-primary-soft text-theme-primary text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5" />
                {tr('Impor Excel', 'Import Excel')}
              </button>
            )}
            <button
              type="button"
              onClick={handlePrintA3}
              disabled={!report}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {tr('Cetak A3', 'Print A3')}
            </button>
            <button
              type="button"
              disabled={exportingPdf || !report}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingPdf ? tr('Memproses PDF...', 'Processing PDF...') : tr('Ekspor PDF A3', 'Export A3 PDF')}
            </button>
            <button
              type="button"
              disabled={exportingExcel || !report}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {exportingExcel ? tr('Memproses Excel...', 'Processing Excel...') : tr('Ekspor Excel', 'Export Excel')}
            </button>
            {canEditOperational && report && (report.status === 'FINAL' || report.locked) && (() => {
              const alreadyArchived = (store.documents || []).some(
                (d) => d.linkedReportId === report.id || d.id === `doc-auto-rep-${report.id}`
              );
              return (
                <button
                  type="button"
                  disabled={archivingReport}
                  onClick={async () => {
                    if (!user || !report) return;
                    setArchivingReport(true);
                    try {
                      const res = await archiveReportToDocuments(report.id, user);
                      if (res.ok && res.doc) {
                        toast(
                          alreadyArchived
                            ? tr('Arsip laporan diperbarui di Arsip Dokumen', 'Report archive updated in Document Archive')
                            : tr('Laporan berhasil dipindahkan ke Arsip Dokumen', 'Report moved to Document Archive'),
                          'success',
                          res.doc.fileName
                        );
                      } else {
                        toast(
                          tr('Gagal memindahkan ke Arsip Dokumen', 'Failed to move to Document Archive'),
                          'error',
                          res.error
                        );
                      }
                    } finally {
                      setArchivingReport(false);
                    }
                  }}
                  title={tr(
                    'Khusus Admin & Super Admin: Pindahkan laporan FINAL bertanda tangan lengkap ke Arsip Dokumen',
                    'Admin & Super Admin only: Move fully signed FINAL report to Document Archive'
                  )}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  {archivingReport
                    ? tr('Memindahkan...', 'Archiving...')
                    : alreadyArchived
                    ? tr('Perbarui di Arsip Dokumen', 'Update in Document Archive')
                    : tr('Pindahkan ke Arsip Dokumen', 'Move to Document Archive')}
                </button>
              );
            })()}
          </div>
        </div>

        {/* Report Filter, Management & Tools Card */}
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-neutral-100 dark:border-neutral-800">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tr('Cari judul, ID dokumen, atau periode...', 'Search title, doc ID, or period...')}
                className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-neutral-500">
              <Filter className="w-3.5 h-3.5 shrink-0 hidden sm:block" />
            </div>

            {!isPkkOnly && (
              <select
                value={filterJenis}
                onChange={(e) => setFilterJenis(e.target.value as 'ALL' | ReportType)}
                aria-label={tr('Filter Jenis Laporan', 'Filter Report Type')}
                className="px-2.5 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] text-xs font-medium"
              >
                <option value="ALL">{tr('Semua Jenis', 'All Types')}</option>
                <option value="OFFICE_SUPPLIES">Office Supplies</option>
                <option value="OVERHEAD_GOODS">Overhead Goods</option>
                <option value="INVENTARIS_OVERHEAD">{tr('Inventaris Overhead', 'Overhead Inventory')}</option>
                <option value="OBAT_PKK">{tr('Obat PKK (Klinik)', 'PKK Medicines')}</option>
              </select>
            )}

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'ALL' | 'DRAFT' | 'IN_PROGRESS' | 'FINAL')}
              aria-label={tr('Filter Status Laporan', 'Filter Report Status')}
              className="px-2.5 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] text-xs font-medium"
            >
              <option value="ALL">{tr('Semua Status', 'All Statuses')}</option>
              <option value="DRAFT">Draft</option>
              <option value="IN_PROGRESS">{tr('Proses TTD', 'In Progress')}</option>
              <option value="FINAL">Final</option>
            </select>

            <select
              value={filterPeriod}
              onChange={(e) => {
                userChangedPeriodFilterRef.current = true;
                setFilterPeriod(e.target.value);
              }}
              aria-label={tr('Filter Periode', 'Filter Period')}
              className="px-2.5 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] text-xs font-medium font-mono-num"
            >
              <option value="ALL">{tr('Semua Periode', 'All Periods')}</option>
              {availablePeriods.map(([period, label]) => (
                <option key={period} value={period}>
                  {label} ({period})
                </option>
              ))}
            </select>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                {tr('Reset Filter', 'Reset')}
              </button>
            )}

            <button
              type="button"
              onClick={() => setManageListOpen((v) => !v)}
              className={`ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                manageListOpen
                  ? 'border-theme-primary bg-theme-primary-soft text-theme-primary'
                  : 'border-neutral-300 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              <ListFilter className="w-3.5 h-3.5" />
              {tr('Kelola Laporan', 'Manage Reports')} ({filteredReports.length}
              {filteredReports.length !== scopedReports.length ? `/${scopedReports.length}` : ''})
              {manageListOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Expandable Report Management Table */}
          {manageListOpen && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-neutral-50/40 dark:bg-[#0F1114]/60">
              <div className="px-3.5 py-2.5 bg-neutral-50 dark:bg-[#0F1114] border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-bold text-neutral-700 dark:text-neutral-200">
                  {tr('Daftar Manajemen Laporan Bulanan', 'Monthly Reports Management List')}
                  <span className="font-normal text-neutral-500 ml-2">
                    {filteredReports.length} {tr('laporan ditampilkan', 'reports shown')}
                  </span>
                </div>
                {canModifyReports && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCreateOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-theme-primary text-white text-[11px] font-semibold cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      {tr('Tambah Baru', 'Add New')}
                    </button>
                    {canEditOperational && (
                      <button
                        type="button"
                        onClick={openExcelImportModal}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-theme-primary text-theme-primary text-[11px] font-semibold cursor-pointer"
                      >
                        <FileUp className="w-3 h-3" />
                        {tr('Impor Excel', 'Import Excel')}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {filteredReports.length === 0 ? (
                <div className="p-6 text-center text-xs text-neutral-500">
                  {tr(
                    'Tidak ada laporan yang cocok dengan filter aktif.',
                    'No reports match the active filters.'
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-neutral-100/95 dark:bg-[#171A1F]/95 text-[11px] text-neutral-600 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
                      <tr>
                        <th className="py-2 px-3 font-semibold">{tr('Periode', 'Period')}</th>
                        <th className="py-2 px-3 font-semibold">{tr('Dokumen & Judul', 'Document & Title')}</th>
                        <th className="py-2 px-3 font-semibold">{tr('Jenis', 'Type')}</th>
                        <th className="py-2 px-3 font-semibold">{tr('Status & TTD', 'Status & Sign')}</th>
                        <th className="py-2 px-3 font-semibold text-right">{tr('Baris', 'Rows')}</th>
                        <th className="py-2 px-3 font-semibold text-right">{tr('Aksi', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
                      {filteredReports.map((r) => {
                        const isActive = report?.id === r.id;
                        const sig = getSignatureProgress(r);
                        const rowCount =
                          r.jenis === 'INVENTARIS_OVERHEAD'
                            ? r.inventoryRows?.length || 0
                            : r.jenis === 'OBAT_PKK'
                            ? r.pkkRows?.length || 0
                            : r.checkRows?.length || 0;
                        const canDeleteRow = (!r.locked && canModifyReports) || isSuperAdmin;
                        return (
                          <tr
                            key={r.id}
                            className={`transition ${
                              isActive
                                ? 'bg-theme-primary-soft/60 dark:bg-theme-primary-soft/20'
                                : 'hover:bg-white dark:hover:bg-[#171A1F]'
                            }`}
                          >
                            <td className="py-2 px-3 whitespace-nowrap">
                              <div className="font-bold font-mono-num">{r.periodLabel}</div>
                              <div className="text-[10px] text-neutral-500 font-mono-num">{r.period}</div>
                            </td>
                            <td className="py-2 px-3 min-w-[220px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedReportId(r.id);
                                  setEditMode(false);
                                }}
                                className="text-left group cursor-pointer"
                              >
                                <div className="font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-theme-primary transition">
                                  {r.title}
                                </div>
                                <div className="text-[10px] text-neutral-500 font-mono-num">
                                  {r.documentId} · Rev {r.version}
                                </div>
                              </button>
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {getJenisLabel(r.jenis)}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5 font-semibold">
                                {r.locked && <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />}
                                <span
                                  className={
                                    r.status === 'FINAL'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : r.status !== 'DRAFT'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-neutral-600 dark:text-neutral-400'
                                  }
                                >
                                  {getStatusLabel(r.status)}
                                </span>
                                <span className="text-neutral-400">·</span>
                                <span className="font-mono-num text-[11px] text-neutral-500">
                                  {sig.signed}/{sig.total} {tr('TTD', 'Signed')}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono-num whitespace-nowrap">
                              {rowCount}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedReportId(r.id);
                                    setEditMode(false);
                                  }}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                                    isActive
                                      ? 'bg-theme-primary text-white'
                                      : 'border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                                  }`}
                                >
                                  {isActive ? tr('Aktif', 'Active') : tr('Buka', 'Open')}
                                </button>
                                {canModifyReports && (
                                  <button
                                    type="button"
                                    onClick={() => openDuplicateModal(r)}
                                    title={tr('Duplikat Laporan', 'Duplicate Report')}
                                    className="p-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canDeleteRow && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget(r)}
                                    title={tr('Hapus Laporan', 'Delete Report')}
                                    className="p-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Active Report Quick Selector & Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
              <select
                value={report?.id || ''}
                onChange={(e) => {
                  setSelectedReportId(e.target.value);
                  setEditMode(false);
                }}
                disabled={filteredReports.length === 0}
                className="w-full sm:w-auto sm:min-w-[280px] max-w-full min-w-0 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] text-xs font-semibold disabled:opacity-60"
              >
                {filteredReports.length === 0 ? (
                  <option value="">{tr('Tidak ada laporan sesuai filter', 'No matching reports')}</option>
                ) : (
                  filteredReports.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.periodLabel} · {r.title} ({r.status})
                    </option>
                  ))
                )}
              </select>

              {report?.locked && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  <Lock className="w-3.5 h-3.5" />
                  {tr('Final & Terkunci (Snapshot)', 'Final & Locked (Snapshot)')}
                </span>
              )}
            </div>

            {report && (
              <div className="flex flex-wrap items-center gap-2">
                {canModifyReports && !report.locked && (
                  <button
                    type="button"
                    onClick={handleSyncMaster}
                    title={
                      report.jenis === 'INVENTARIS_OVERHEAD'
                        ? tr(
                            'Tarik QTY, Lokasi, Kondisi, aset baru & ringkasan mutasi bulan ini dari Master Inventaris Overhead ke laporan draft ini',
                            'Pull latest QTY, Location, Condition, new assets & monthly mutation summary from Master Overhead Inventory into this draft report'
                          )
                        : report.jenis === 'OBAT_PKK'
                        ? tr(
                            'Tarik Expired Date terbaru, pemakaian harian PKK, permintaan departemen & item obat baru dari Master Obat PKK ke laporan draft ini',
                            'Pull latest Expiry Dates, daily PKK usage, department requests & new medicines from Master PKK Medicines into this draft report'
                          )
                        : tr(
                            'Tarik Minimum Stok, Lokasi, Nama & item aktif terbaru dari Master Item ke laporan draft ini',
                            'Pull latest Minimum Stock, Location, Name & active items from Master Items into this draft report'
                          )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-theme-primary" />
                    {tr('Sinkron Master', 'Sync Master')}
                  </button>
                )}
                {report.jenis !== 'INVENTARIS_OVERHEAD' && report.jenis !== 'OBAT_PKK' && (
                  <button
                    type="button"
                    onClick={() => setRemarkSchemeOpen(true)}
                    title={tr(
                      'Lihat rumus skema Keterangan otomatis & opsi hitung ulang',
                      'View automatic Remark calculation scheme & recalculate options'
                    )}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <Calculator className="w-3.5 h-3.5 text-theme-primary" />
                    {tr('Skema Keterangan', 'Remark Formula')}
                  </button>
                )}
                {canModifyReports && !report.locked && (
                  <button
                    type="button"
                    onClick={() => setEditMode((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                      editMode
                        ? 'border-theme-primary bg-theme-primary-soft text-theme-primary'
                        : 'border-neutral-300 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    {editMode
                      ? tr('Selesai Ubah Data', 'Done Editing')
                      : report.jenis === 'INVENTARIS_OVERHEAD'
                      ? tr('Ubah Data Inventaris', 'Edit Inventory Data')
                      : report.jenis === 'OBAT_PKK'
                      ? tr('Ubah Data Obat PKK', 'Edit PKK Medicine Data')
                      : tr('Ubah Angka Laporan', 'Edit Report Numbers')}
                  </button>
                )}
                {canModifyReports && (
                  <button
                    type="button"
                    onClick={() => openDuplicateModal(report)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {tr('Duplikat', 'Duplicate')}
                  </button>
                )}
                {((!report.locked && canModifyReports) || isSuperAdmin) && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(report)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-200 dark:border-red-900/70 text-red-600 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {tr('Hapus', 'Delete')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  {tr('Riwayat Versi', 'Version History')} ({report.versions.length})
                </button>
              </div>
            )}
          </div>

          {report && <ReportStepper report={report} />}

          {/* Lampiran Dokumen Laporan */}
          {report && (
            <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold flex items-center gap-1.5 text-neutral-700 dark:text-neutral-200">
                  <Paperclip className="w-3.5 h-3.5 text-theme-primary" />
                  {tr('Lampiran Dokumen Laporan', 'Report Document Attachments')} ({attachedDocuments.length})
                  <span className="font-normal text-[11px] text-neutral-500">
                    — {tr('Scan PDF bertanda tangan, file Excel, atau bukti pendukung', 'Signed PDF scans, Excel files, or supporting evidence')}
                  </span>
                </div>
                {canModifyReports && (
                  <button
                    type="button"
                    onClick={() => setUploadDocOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-theme-primary bg-theme-primary-soft text-theme-primary font-semibold transition cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {tr('Unggah Dokumen Laporan', 'Upload Report Document')}
                  </button>
                )}
              </div>

              {attachedDocuments.length > 0 && (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {attachedDocuments.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114]"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewDoc(doc)}
                        className="flex items-center gap-2 min-w-0 text-left flex-1 group"
                      >
                        {renderDocumentIcon(doc, 'w-4 h-4 shrink-0')}
                        <div className="min-w-0">
                          <div className="font-semibold truncate group-hover:text-theme-primary transition">
                            {doc.title}
                          </div>
                          <div className="text-[10px] text-neutral-500 font-mono-num truncate">
                            {doc.fileName} · {formatFileSize(doc.fileSize)}
                          </div>
                        </div>
                      </button>
                      <div className="inline-flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          title={tr('Pratinjau', 'Preview')}
                          className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-neutral-800 text-theme-primary"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadSystemDocument(doc)}
                          title={tr('Unduh', 'Download')}
                          className="p-1.5 rounded-lg hover:bg-white dark:hover:bg-neutral-800"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {(isSuperAdmin || doc.uploadedByUserId === user?.id) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!user) return;
                              deleteDocument(doc.id, user);
                              toast(tr('Lampiran dokumen dihapus', 'Document attachment removed'), 'success');
                            }}
                            title={tr('Hapus Lampiran', 'Remove Attachment')}
                            className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Report Document A3 Canvas */}
      {!report ? (
        <EmptyState
          title={
            hasActiveFilter
              ? tr('Tidak ada laporan yang cocok dengan filter', 'No reports match the current filter')
              : tr('Belum ada laporan bulanan', 'No monthly reports yet')
          }
          description={
            hasActiveFilter
              ? tr(
                  'Ubah kata kunci pencarian atau reset filter untuk melihat laporan lainnya.',
                  'Adjust your search keywords or reset filters to view other reports.'
                )
              : tr(
                  'Buat laporan baru atau impor langsung dari file Excel laporan yang sudah ada.',
                  'Create a new report or import directly from an existing Excel report file.'
                )
          }
          actionLabel={
            hasActiveFilter
              ? tr('Reset Filter', 'Reset Filters')
              : canModifyReports
              ? tr('Buat Laporan Baru', 'Create New Report')
              : undefined
          }
          onAction={
            hasActiveFilter
              ? resetAllFilters
              : canModifyReports
              ? () => setCreateOpen(true)
              : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {editMode && !report.locked && report.jenis === 'INVENTARIS_OVERHEAD' && (
            <div className="no-print px-4 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/25 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{tr('Mode Ubah Inventaris Aktif:', 'Inventory Edit Mode Active:')}</strong>{' '}
                {tr(
                  'Perubahan QTY, Lokasi, Kondisi (Bagus/Rusak), dan Keterangan di tabel laporan ini otomatis tersinkronisasi 2 arah ke Master Inventaris Overhead & riwayat mutasi bulan berjalan.',
                  'Edits to QTY, Location, Condition (Good/Damaged), and Notes automatically sync 2-way to Master Overhead Inventory & monthly mutation logs.'
                )}
              </span>
              <button
                type="button"
                onClick={() => setEditMode(false)}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
              >
                {tr('Selesai', 'Done')}
              </button>
            </div>
          )}
          <div className="print-only-container overflow-x-auto pb-4">
            <div ref={reportRef}>
              <A3ReportDocument
                report={report}
                instructions={instructions}
                logoUrl={store.settings.logoUrl}
                editable={editMode}
                canQuickEditNotes={canModifyReports}
                currentUserId={user?.id}
                isSuperAdmin={isSuperAdmin}
                locations={store.masterData.locations}
                onEditCheckRow={handleEditRow}
                onEditInventoryRow={handleEditInventoryRow}
                onEditPkkRow={handleEditPkkRow}
                onEditPlaceDate={(val) => user && updateReportPlaceDate(report.id, val, user)}
                onClickSignSlot={(groupId, slot) => {
                  const grp = report.signatureGroups.find((g) => g.id === groupId);
                  setSignTarget({ groupId, slot, groupLabel: grp?.label || '' });
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create Report */}
      {createOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <form
            onSubmit={handleCreateReport}
            className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {tr('Buat Laporan Bulanan Baru', 'Create New Monthly Report')}
              </h3>
              <button type="button" onClick={() => setCreateOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1">{tr('Jenis Laporan', 'Report Type')}</label>
              <select
                value={isPkkOnly ? 'OBAT_PKK' : newJenis}
                disabled={isPkkOnly}
                onChange={(e) => setNewJenis(e.target.value as ReportType)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] disabled:opacity-70"
              >
                {!isPkkOnly && (
                  <>
                    <option value="OFFICE_SUPPLIES">
                      {tr('List Pengechekan Office Supplies', 'Office Supplies Stock Check List')}
                    </option>
                    <option value="OVERHEAD_GOODS">
                      {tr('List Pengechekan Overhead Goods', 'Overhead Goods Stock Check List')}
                    </option>
                    <option value="INVENTARIS_OVERHEAD">
                      {tr('List Inventaris Overhead', 'Overhead Inventory List')}
                    </option>
                  </>
                )}
                <option value="OBAT_PKK">
                  {tr('Laporan Obat Pelayanan Kesehatan Kerja (PKK)', 'PKK Clinic Medicine Report')}
                </option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">{tr('Periode Bulan', 'Month Period')}</label>
              <input
                type="month"
                required
                value={newPeriod}
                onChange={(e) => {
                  setNewPeriod(e.target.value);
                  if (e.target.value) setNewPlaceDate(buildDefaultPlaceDate(e.target.value));
                }}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">
                {tr('Tempat & Tanggal Tanda Tangan', 'Signature Place & Date')}
              </label>
              <input
                type="text"
                required
                value={newPlaceDate}
                onChange={(e) => setNewPlaceDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">{tr('Template Tanda Tangan', 'Signature Template')}</label>
              <select
                value={newTplId}
                onChange={(e) => setNewTplId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
              >
                <option value="">{tr('Template Bawaan Sesuai Jenis', 'Default Template by Type')}</option>
                {store.templates
                  .filter((t) => t.jenis === newJenis)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold"
              >
                {tr('Buat Draf Laporan', 'Create Report Draft')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Excel Import & Auto-Adjust */}
      {importOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl text-xs overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-theme-primary" />
                  {tr('Impor & Sesuaikan Data Laporan dari Excel', 'Import & Auto-Adjust Report Data from Excel')}
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {tr(
                    'Unggah file Excel (.xlsx / .csv) format laporan bulanan yang sudah dibuat sebelumnya — sistem otomatis membaca kolom, merge kategori, jenis, periode, serta mencocokkan Master Item.',
                    'Upload an existing monthly report Excel (.xlsx / .csv) file — the system automatically reads columns, merged categories, type, period, and matches Master Items.'
                  )}
                </p>
              </div>
              <button type="button" onClick={() => setImportOpen(false)} className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              {/* Upload dropzone + template download */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <label className="flex-1 flex items-center gap-3 p-4 rounded-xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 hover:border-theme-primary bg-neutral-50/70 dark:bg-[#0F1114] cursor-pointer transition">
                  <FileUp className="w-6 h-6 text-theme-primary shrink-0" />
                  <div className="min-w-0">
                    <div className="font-bold text-neutral-800 dark:text-neutral-100">
                      {importParsing
                        ? tr('Membaca struktur file Excel...', 'Parsing Excel structure...')
                        : importParsed
                        ? `${importParsed.fileName} (${importParsed.sheetName})`
                        : tr('Pilih File Excel Laporan (.xlsx / .csv)', 'Choose Report Excel File (.xlsx / .csv)')}
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {tr(
                        'Mendukung format ekspor HR SupplyHub maupun tabel Excel manual dengan header Item_Name, Stok Awal, Terima, Pakai, Stock Akhir, Minimum Stok.',
                        'Supports HR SupplyHub export format and manual Excel tables with Item_Name, Opening, Receive, Usage, Closing, and Min. Stock headers.'
                      )}
                    </div>
                  </div>
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => handleSelectExcelFile(e.target.files?.[0] || null)}
                  />
                </label>

                {report && (
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={exportingExcel}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 shrink-0 cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-theme-primary" />
                    {tr('Unduh Format Aktif', 'Download Active Format')}
                  </button>
                )}
              </div>

              {importError && (
                <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}

              {importParsed && (
                <>
                  {/* Detection Summary */}
                  <div className="p-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        {tr('Struktur Excel Berhasil Terbaca Otomatis', 'Excel Structure Auto-Detected Successfully')}
                      </div>
                      <div className="text-[11px] text-neutral-600 dark:text-neutral-400 font-mono-num">
                        {importJenis === 'INVENTARIS_OVERHEAD'
                          ? importParsed.inventoryRows.length
                          : importParsed.checkRows.length}{' '}
                        {tr('baris', 'rows')} · {importParsed.matchedCount} {tr('cocok Master', 'matched Master')} ·{' '}
                        {importParsed.unmatchedCount} {tr('item baru', 'new items')}
                      </div>
                    </div>

                    {importParsed.warnings.length > 0 && (
                      <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 text-[11px] space-y-1">
                        {importParsed.warnings.map((w, idx) => (
                          <div key={idx} className="flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{w}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Target Configuration */}
                    <div className="grid sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">{tr('Jenis Laporan', 'Report Type')}</label>
                        <select
                          value={importJenis}
                          disabled={importParsed.detectedJenis === 'INVENTARIS_OVERHEAD'}
                          onChange={(e) => setImportJenis(e.target.value as ReportType)}
                          className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] disabled:opacity-60"
                        >
                          {importParsed.detectedJenis === 'INVENTARIS_OVERHEAD' ? (
                            <option value="INVENTARIS_OVERHEAD">
                              {tr('Inventaris Overhead', 'Overhead Inventory')}
                            </option>
                          ) : (
                            <>
                              <option value="OFFICE_SUPPLIES">Office Supplies</option>
                              <option value="OVERHEAD_GOODS">Overhead Goods</option>
                            </>
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">{tr('Periode Laporan', 'Report Period')}</label>
                        <input
                          type="month"
                          value={importPeriod}
                          onChange={(e) => {
                            setImportPeriod(e.target.value);
                            if (e.target.value) setImportPlaceDate(buildDefaultPlaceDate(e.target.value));
                          }}
                          className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">
                          {tr('Tempat & Tanggal TTD', 'Signature Place & Date')}
                        </label>
                        <input
                          type="text"
                          value={importPlaceDate}
                          onChange={(e) => setImportPlaceDate(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F]"
                        />
                      </div>
                    </div>

                    {/* Apply Mode */}
                    <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                      <label
                        className={`flex items-start gap-2.5 p-3 rounded-xl border transition ${
                          !canReplaceActiveWithParsed
                            ? 'opacity-50 cursor-not-allowed border-neutral-200 dark:border-neutral-800'
                            : importMode === 'REPLACE_ACTIVE'
                            ? 'border-theme-primary bg-theme-primary-soft/50 cursor-pointer'
                            : 'border-neutral-300 dark:border-neutral-700 cursor-pointer'
                        }`}
                      >
                        <input
                          type="radio"
                          name="importMode"
                          checked={importMode === 'REPLACE_ACTIVE'}
                          disabled={!canReplaceActiveWithParsed}
                          onChange={() => {
                            setImportMode('REPLACE_ACTIVE');
                            setImportNeedSigResetConfirm(false);
                          }}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-bold">
                            {tr('Sesuaikan / Timpa Laporan Aktif', 'Adjust / Replace Active Report')}
                          </div>
                          <div className="text-[11px] text-neutral-500 mt-0.5">
                            {report
                              ? report.locked
                                ? tr(
                                    'Laporan aktif sudah Final & terkunci.',
                                    'Active report is Final & locked.'
                                  )
                                : !canReplaceActiveWithParsed
                                ? tr(
                                    'Jenis Excel tidak cocok dengan laporan aktif (Stok vs Inventaris).',
                                    'Excel type does not match active report (Stock vs Inventory).'
                                  )
                                : `${report.periodLabel} · ${report.documentId}`
                              : tr('Belum ada laporan aktif.', 'No active report.')}
                          </div>
                        </div>
                      </label>

                      <label
                        className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                          importMode === 'CREATE_NEW'
                            ? 'border-theme-primary bg-theme-primary-soft/50'
                            : 'border-neutral-300 dark:border-neutral-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name="importMode"
                          checked={importMode === 'CREATE_NEW'}
                          onChange={() => {
                            setImportMode('CREATE_NEW');
                            setImportNeedSigResetConfirm(false);
                          }}
                          className="mt-0.5"
                        />
                        <div>
                          <div className="font-bold">
                            {tr('Buat sebagai Laporan Draft Baru', 'Create as New Draft Report')}
                          </div>
                          <div className="text-[11px] text-neutral-500 mt-0.5">
                            {tr(
                              'Membuat dokumen laporan Draft baru tanpa mengubah laporan yang sudah ada.',
                              'Creates a new Draft report without modifying existing reports.'
                            )}
                          </div>
                        </div>
                      </label>
                    </div>

                    <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={importSyncToMaster}
                        onChange={(e) => setImportSyncToMaster(e.target.checked)}
                        className="rounded"
                      />
                      <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                        {importJenis === 'INVENTARIS_OVERHEAD'
                          ? tr(
                              'Sekaligus sinkronkan QTY, Lokasi & Kondisi ke Master Inventaris Overhead',
                              'Also sync QTY, Location & Condition to Master Overhead Inventory'
                            )
                          : tr(
                              'Sekaligus sinkronkan Minimum Stok, Lokasi & Stock Akhir ke Master Item',
                              'Also sync Minimum Stock, Location & Closing Stock to Master Items'
                            )}
                      </span>
                    </label>
                  </div>

                  {/* Preview Table */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                    <div className="px-3.5 py-2 bg-neutral-50 dark:bg-[#0F1114] border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-[11px]">
                      <span className="font-bold">
                        {tr('Pratinjau Data Excel', 'Excel Data Preview')}
                      </span>
                      <span className="text-neutral-500">
                        {tr('Menampilkan maks. 12 baris pertama', 'Showing up to first 12 rows')}
                      </span>
                    </div>
                    <div className="overflow-x-auto max-h-56 overflow-y-auto">
                      {importJenis === 'INVENTARIS_OVERHEAD' ? (
                        <table className="w-full text-[11px] text-left border-collapse">
                          <thead className="sticky top-0 bg-neutral-100 dark:bg-[#171A1F] border-b border-neutral-200 dark:border-neutral-800">
                            <tr>
                              <th className="py-1.5 px-2.5">#</th>
                              <th className="py-1.5 px-2.5">{tr('Kategori', 'Category')}</th>
                              <th className="py-1.5 px-2.5">Part_Id</th>
                              <th className="py-1.5 px-2.5">{tr('Nama Aset', 'Asset Name')}</th>
                              <th className="py-1.5 px-2.5 text-right">QTY</th>
                              <th className="py-1.5 px-2.5">{tr('Lokasi', 'Location')}</th>
                              <th className="py-1.5 px-2.5">{tr('Kondisi', 'Condition')}</th>
                              <th className="py-1.5 px-2.5">Master</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800">
                            {importParsed.inventoryRows.slice(0, 12).map((row, idx) => (
                              <tr key={idx}>
                                <td className="py-1.5 px-2.5 font-mono-num text-neutral-500">{row.excelRowNumber}</td>
                                <td className="py-1.5 px-2.5">{row.kategori}</td>
                                <td className="py-1.5 px-2.5 font-mono-num">{row.partId}</td>
                                <td className="py-1.5 px-2.5 font-medium">{row.itemName}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono-num">{row.qty}</td>
                                <td className="py-1.5 px-2.5">{row.location}</td>
                                <td className="py-1.5 px-2.5">{row.condition}</td>
                                <td className="py-1.5 px-2.5">
                                  <span
                                    className={
                                      row.matchedMaster
                                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                        : 'text-amber-700 dark:text-amber-400 font-semibold'
                                    }
                                  >
                                    {row.matchedMaster ? tr('Cocok', 'Matched') : tr('Baru', 'New')}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <table className="w-full text-[11px] text-left border-collapse">
                          <thead className="sticky top-0 bg-neutral-100 dark:bg-[#171A1F] border-b border-neutral-200 dark:border-neutral-800">
                            <tr>
                              <th className="py-1.5 px-2.5">#</th>
                              <th className="py-1.5 px-2.5">{tr('Kategori', 'Category')}</th>
                              <th className="py-1.5 px-2.5">Code</th>
                              <th className="py-1.5 px-2.5">{tr('Nama Barang', 'Item Name')}</th>
                              <th className="py-1.5 px-2.5 text-right">{tr('Awal', 'Open')}</th>
                              <th className="py-1.5 px-2.5 text-right">{tr('Terima', 'In')}</th>
                              <th className="py-1.5 px-2.5 text-right">{tr('Pakai', 'Out')}</th>
                              <th className="py-1.5 px-2.5 text-right">{tr('Akhir', 'Close')}</th>
                              <th className="py-1.5 px-2.5 text-right">{tr('Min.', 'Min.')}</th>
                              <th className="py-1.5 px-2.5">Master</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800">
                            {importParsed.checkRows.slice(0, 12).map((row, idx) => (
                              <tr key={idx}>
                                <td className="py-1.5 px-2.5 font-mono-num text-neutral-500">{row.excelRowNumber}</td>
                                <td className="py-1.5 px-2.5">{row.kategori}</td>
                                <td className="py-1.5 px-2.5 font-mono-num">{row.codeItem || '-'}</td>
                                <td className="py-1.5 px-2.5 font-medium">{row.itemName}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono-num">{row.stokAwal}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono-num">{row.terima}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono-num">{row.pakai}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">{row.stockAkhir}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono-num text-theme-primary font-semibold">
                                  {row.minStock}
                                </td>
                                <td className="py-1.5 px-2.5">
                                  <span
                                    className={
                                      row.matchedMaster
                                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                        : 'text-amber-700 dark:text-amber-400 font-semibold'
                                    }
                                  >
                                    {row.matchedMaster ? tr('Cocok', 'Matched') : tr('Baru', 'New')}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>

                  {/* Signature Reset Warning if Replacing Signed Report */}
                  {importNeedSigResetConfirm && (
                    <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="font-bold text-amber-900 dark:text-amber-200">
                          {tr('Konfirmasi Reset Tanda Tangan', 'Confirm Signature Reset')}
                        </div>
                        <p className="text-[11px] text-amber-800 dark:text-amber-300">
                          {tr(
                            'Laporan aktif ini sudah memiliki tanda tangan digital. Menimpa datanya dari Excel akan mengembalikan status ke Draft dan mereset tanda tangan yang sudah masuk.',
                            'This active report already has digital signatures. Replacing its data from Excel will revert status to Draft and reset collected signatures.'
                          )}
                        </p>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-end gap-2 bg-neutral-50/70 dark:bg-[#0F1114]">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              {importNeedSigResetConfirm ? (
                <button
                  type="button"
                  onClick={() => handleApplyExcelImport(true)}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  {tr('Ya, Timpa & Reset TTD', 'Yes, Replace & Reset Signatures')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!importParsed || importParsing}
                  onClick={() => handleApplyExcelImport(false)}
                  className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {importMode === 'REPLACE_ACTIVE'
                    ? tr('Terapkan ke Laporan Aktif', 'Apply to Active Report')
                    : tr('Buat Laporan Draft dari Excel', 'Create Draft Report from Excel')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Duplicate Report */}
      {duplicateTarget && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmDuplicate}
            className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Copy className="w-4 h-4 text-theme-primary" />
                {tr('Duplikat Laporan Bulanan', 'Duplicate Monthly Report')}
              </h3>
              <button type="button" onClick={() => setDuplicateTarget(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0F1114] border border-neutral-200 dark:border-neutral-800">
              <div className="text-[11px] text-neutral-500">{tr('Laporan Sumber', 'Source Report')}</div>
              <div className="font-bold mt-0.5">{duplicateTarget.title}</div>
              <div className="text-[11px] font-mono-num text-neutral-500 mt-0.5">
                {duplicateTarget.periodLabel} · {duplicateTarget.documentId} ({duplicateTarget.status})
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">{tr('Periode Tujuan', 'Target Period')}</label>
              <input
                type="month"
                required
                value={dupPeriod}
                onChange={(e) => {
                  setDupPeriod(e.target.value);
                  if (e.target.value) setDupPlaceDate(buildDefaultPlaceDate(e.target.value));
                }}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr('Tempat & Tanggal Tanda Tangan', 'Signature Place & Date')}
              </label>
              <input
                type="text"
                required
                value={dupPlaceDate}
                onChange={(e) => setDupPlaceDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
              />
            </div>

            <div className="space-y-2">
              <div className="font-semibold">{tr('Mode Duplikasi', 'Duplication Mode')}</div>
              <label
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${
                  dupMode === 'ROLLOVER_NEXT'
                    ? 'border-theme-primary bg-theme-primary-soft/50'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
              >
                <input
                  type="radio"
                  name="dupMode"
                  checked={dupMode === 'ROLLOVER_NEXT'}
                  onChange={() => setDupMode('ROLLOVER_NEXT')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-bold">
                    {tr('Rollover Periode Berikutnya (Direkomendasikan)', 'Next Period Rollover (Recommended)')}
                  </div>
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    {duplicateTarget.jenis === 'INVENTARIS_OVERHEAD'
                      ? tr(
                          'Menarik data aset terbaru (QTY, Lokasi, Kondisi) dari Master Inventaris Overhead beserta ringkasan mutasi yang tercatat di periode tujuan.',
                          'Pulls latest asset data (QTY, Location, Condition) from Master Overhead Inventory along with mutations recorded in the target period.'
                        )
                      : duplicateTarget.jenis === 'OBAT_PKK'
                      ? tr(
                          'Stock Akhir obat periode sumber menjadi Stock Awal periode tujuan, sekaligus menarik transaksi harian PKK, permintaan Dept, serta status Expired < 6 bulan terbaru.',
                          'Source closing stock becomes target opening stock, pulling daily PKK transactions, Dept requests, and updated < 6 month expiry alerts.'
                        )
                      : tr(
                          'Stock Akhir sumber otomatis menjadi Stok Awal periode tujuan, menarik transaksi bulan tujuan, serta memakai Minimum Stok terbaru dari Master Item.',
                          'Source closing stock becomes target opening stock, pulls target period transactions, and uses latest Master Item Min. Stock.'
                        )}
                  </div>
                </div>
              </label>
              <label
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${
                  dupMode === 'EXACT_COPY'
                    ? 'border-theme-primary bg-theme-primary-soft/50'
                    : 'border-neutral-300 dark:border-neutral-700'
                }`}
              >
                <input
                  type="radio"
                  name="dupMode"
                  checked={dupMode === 'EXACT_COPY'}
                  onChange={() => setDupMode('EXACT_COPY')}
                  className="mt-0.5"
                />
                <div>
                  <div className="font-bold">{tr('Salin Persis (Exact Copy)', 'Exact Copy (Clone Rows)')}</div>
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    {tr(
                      'Menyalin persis seluruh angka & baris laporan sumber sebagai dokumen Draft baru.',
                      'Clones all rows and numbers from the source report as a new Draft document.'
                    )}
                  </div>
                </div>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDuplicateTarget(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold cursor-pointer"
              >
                {tr('Duplikat Laporan', 'Duplicate Report')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Delete Confirmation */}
      {deleteTarget && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                  {tr('Hapus Laporan Bulanan?', 'Delete Monthly Report?')}
                </h3>
                <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {tr(
                    'Laporan berikut akan dihapus secara permanen dari sistem dan database Supabase:',
                    'The following report will be permanently removed from the system and Supabase database:'
                  )}
                </p>
                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-[#0F1114] border border-neutral-200 dark:border-neutral-800">
                  <div className="font-bold">{deleteTarget.title}</div>
                  <div className="font-mono-num text-[11px] text-neutral-500 mt-0.5">
                    {deleteTarget.periodLabel} · {deleteTarget.documentId} ({deleteTarget.status})
                  </div>
                </div>
                {deleteTarget.locked && (
                  <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                    {tr(
                      'Perhatian: Laporan ini berstatus FINAL & terkunci. Penghapusan hanya diizinkan karena Anda login sebagai Super Admin.',
                      'Warning: This report is FINAL & locked. Deletion is allowed only because you are signed in as Super Admin.'
                    )}
                  </p>
                )}
                <p className="text-[11px] text-neutral-500">
                  {tr(
                    'File lampiran yang sudah diunggah tetap aman tersimpan di menu Arsip Dokumen.',
                    'Any uploaded document attachments remain safely preserved in Document Archive.'
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                {tr('Ya, Hapus Laporan', 'Yes, Delete Report')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Version History */}
      {historyOpen && report && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {tr('Riwayat Versi & Penolakan', 'Version & Rejection History')}
              </h3>
              <button type="button" onClick={() => setHistoryOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto text-xs">
              {report.versions.map((v) => (
                <div
                  key={v.version}
                  className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800"
                >
                  <div className="flex items-center justify-between font-bold">
                    <span>{tr('Revisi', 'Revision')} {v.version}</span>
                    <span className="font-mono-num text-neutral-500">
                      {formatDateTimeIndo(v.savedAt, language)}
                    </span>
                  </div>
                  <div className="text-neutral-600 dark:text-neutral-400 mt-1">
                    {tr('Oleh', 'By')} {v.savedBy}: {v.note}
                  </div>
                </div>
              ))}
              {report.rejectionHistory.length > 0 && (
                <div className="pt-2">
                  <div className="font-bold text-red-600 mb-1.5">
                    {tr('Riwayat Penolakan:', 'Rejection History:')}
                  </div>
                  {report.rejectionHistory.map((rj, i) => (
                    <div
                      key={i}
                      className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs"
                    >
                      <strong>{rj.byName}</strong> ({rj.stage}): {rj.note}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Skema Perhitungan Otomatis Kolom Keterangan */}
      {remarkSchemeOpen &&
        report &&
        report.jenis !== 'INVENTARIS_OVERHEAD' &&
        report.jenis !== 'OBAT_PKK' && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl text-xs overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-theme-primary" />
                  {tr('Skema Perhitungan Otomatis Kolom Keterangan', 'Automatic Remark Calculation Scheme')}
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {tr(
                    'Hasil dihitung otomatis berdasarkan Stock Akhir, Minimum Stok, Terima, dan Pakai. Admin tetap dapat klik langsung sel Keterangan untuk mengubahnya manual.',
                    'Automatically computed from Closing Stock, Minimum Stock, Receive, and Usage. Admins can click any Remark cell directly to edit manually.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRemarkSchemeOpen(false)}
                className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {/* Formula Box */}
              <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0F1114] border border-neutral-200 dark:border-neutral-800 space-y-1.5">
                <div className="font-bold text-neutral-800 dark:text-neutral-100">
                  {tr('Rumus Rekomendasi Jumlah Order', 'Recommended Order Qty Formula')}
                </div>
                <div className="font-mono-num text-[11px] text-neutral-700 dark:text-neutral-300 space-y-0.5">
                  <div>
                    1. <strong>{tr('Target Stok Ideal', 'Ideal Stock Target')}</strong> ={' '}
                    {tr(
                      'max(2 × Minimum Stok, Minimum Stok + Pakai Bulan Ini)',
                      'max(2 × Min. Stock, Min. Stock + Current Month Usage)'
                    )}
                  </div>
                  <div>
                    2. <strong>{tr('Rekomendasi Order', 'Recommended Order')}</strong> ={' '}
                    {tr(
                      'max(1, Target Stok Ideal − max(0, Stock Akhir))',
                      'max(1, Ideal Stock Target − max(0, Closing Stock))'
                    )}
                  </div>
                </div>
              </div>

              {/* Active Report Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-red-50/50 dark:bg-red-950/20">
                  <div className="text-lg font-extrabold font-mono-num text-[#B91C1C]">{remarkSummary.critical}</div>
                  <div className="text-[10px] text-neutral-600 dark:text-neutral-400">
                    {tr('Kritis / Order', 'Critical / Order')}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-amber-50/60 dark:bg-amber-950/20">
                  <div className="text-lg font-extrabold font-mono-num text-[#B45309]">{remarkSummary.warning}</div>
                  <div className="text-[10px] text-neutral-600 dark:text-neutral-400">
                    {tr('Batas / Pantau', 'Warning / Watch')}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-emerald-50/50 dark:bg-emerald-950/20">
                  <div className="text-lg font-extrabold font-mono-num text-[#15803D]">{remarkSummary.safe}</div>
                  <div className="text-[10px] text-neutral-600 dark:text-neutral-400">
                    {tr('Stok Aman', 'Safe Stock')}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0F1114]">
                  <div className="text-lg font-extrabold font-mono-num">{remarkSummary.manual}</div>
                  <div className="text-[10px] text-neutral-600 dark:text-neutral-400">
                    {tr('Edit Manual Admin', 'Manual Admin Edits')}
                  </div>
                </div>
              </div>

              {/* 6-Level Evaluation Table */}
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                <table className="w-full text-[11px] text-left border-collapse">
                  <thead className="bg-neutral-100 dark:bg-[#0F1114] border-b border-neutral-200 dark:border-neutral-800">
                    <tr>
                      <th className="py-2 px-3 font-semibold w-8">#</th>
                      <th className="py-2 px-3 font-semibold">{tr('Kondisi Perhitungan', 'Evaluation Condition')}</th>
                      <th className="py-2 px-3 font-semibold">{tr('Hasil Keterangan Otomatis', 'Automatic Remark Result')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800">
                    {AUTO_REMARK_SCHEME_RULES.map((rule, idx) => (
                      <tr key={rule.code}>
                        <td className="py-2 px-3 font-mono-num text-neutral-500">{idx + 1}</td>
                        <td className="py-2 px-3 font-medium text-neutral-800 dark:text-neutral-200">
                          {language === 'en' ? rule.conditionEn : rule.conditionId}
                        </td>
                        <td
                          className={`py-2 px-3 font-semibold ${
                            rule.level === 'CRITICAL'
                              ? 'text-[#B91C1C]'
                              : rule.level === 'WARNING' || rule.level === 'WATCH'
                              ? 'text-[#B45309]'
                              : 'text-[#15803D]'
                          }`}
                        >
                          {language === 'en' ? rule.resultTemplateEn : rule.resultTemplateId}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="text-[11px] text-neutral-500 leading-relaxed">
                {tr(
                  'Tip Admin: Klik langsung teks pada kolom Keterangan di tabel laporan (atau aktifkan "Ubah Angka Laporan") untuk mengubah teks secara manual. Ikon panah putar (↺) akan muncul untuk mengembalikan baris tersebut ke hasil otomatis kapan saja.',
                  'Admin Tip: Click directly on any text in the Remark column of the report table (or enable "Edit Report Numbers") to customize it manually. A reset arrow (↺) appears so you can revert that row back to automatic calculation anytime.'
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114] flex flex-wrap items-center justify-between gap-2">
              {canEditOperational && !report.locked && user ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const res = recalculateReportRemarks(report.id, false, user);
                      if (res.ok) {
                        toast(
                          tr('Keterangan otomatis diperbarui', 'Automatic remarks recalculated'),
                          'success',
                          tr(
                            `${res.updatedCount} baris disinkronkan (catatan manual admin tetap dipertahankan).`,
                            `${res.updatedCount} rows updated (manual admin edits preserved).`
                          )
                        );
                        setRemarkSchemeOpen(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {tr('Simpan Hasil Otomatis ke Laporan', 'Save Auto Results to Report')}
                  </button>
                  {remarkSummary.manual > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const res = recalculateReportRemarks(report.id, true, user);
                        if (res.ok) {
                          toast(
                            tr('Seluruh Keterangan direset ke otomatis', 'All remarks reset to automatic'),
                            'success',
                            tr(`${res.updatedCount} baris diperbarui.`, `${res.updatedCount} rows updated.`)
                          );
                          setRemarkSchemeOpen(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {tr('Reset Semua ke Otomatis', 'Reset All to Auto')} ({remarkSummary.manual})
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-[11px] text-neutral-500">
                  {report.locked
                    ? tr('Laporan Final terkunci (hanya baca).', 'Final report is locked (read-only).')
                    : ''}
                </span>
              )}
              <button
                type="button"
                onClick={() => setRemarkSchemeOpen(false)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Tutup', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirm Signature Reset on Edit */}
      {pendingRowEdit && report && user && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
              <div>
                <h3 className="text-base font-bold">
                  {tr('Konfirmasi Reset Tanda Tangan', 'Confirm Signature Reset')}
                </h3>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1 leading-relaxed">
                  {tr(
                    'Laporan ini sudah memiliki tanda tangan digital. Mengubah data angka akan mengembalikan status ke Draft dan mereset seluruh tanda tangan yang sudah masuk. Lanjutkan?',
                    'This report already has digital signatures. Editing numbers will revert its status to Draft and reset all collected signatures. Continue?'
                  )}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRowEdit(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pendingRowEdit.kind === 'CHECK') {
                    updateReportCheckRow(
                      report.id,
                      pendingRowEdit.itemId,
                      pendingRowEdit.patch,
                      user,
                      true
                    );
                  } else if (pendingRowEdit.kind === 'INVENTORY') {
                    updateReportInventoryRow(
                      report.id,
                      pendingRowEdit.inventoryId,
                      pendingRowEdit.patch,
                      user,
                      { syncToMaster: true, confirmResetSignatures: true }
                    );
                  } else {
                    updateReportPkkRow(
                      report.id,
                      pendingRowEdit.medicineId,
                      pendingRowEdit.patch,
                      user,
                      true
                    );
                  }
                  setPendingRowEdit(null);
                  toast(
                    tr('Data diperbarui & tanda tangan direset ke Draft', 'Data updated & signatures reset to Draft'),
                    'warning'
                  );
                }}
                className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold"
              >
                {tr('Ya, Ubah & Reset TTD', 'Yes, Edit & Reset Signatures')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Signing Modal */}
      {user && report && (() => {
        const targetSigner = signTarget
          ? store.users.find((u) => u.id === signTarget.slot.allowedUserId) ||
            store.users.find(
              (u) => u.name.trim().toLowerCase() === signTarget.slot.name.trim().toLowerCase()
            ) ||
            null
          : null;
        return (
          <SignatureModal
            open={Boolean(signTarget)}
            onClose={() => setSignTarget(null)}
            slot={signTarget?.slot || null}
            groupLabel={signTarget?.groupLabel || ''}
            currentUser={user}
            targetSigner={targetSigner}
            verifyPassword={verifyPassword}
            onConfirmSign={(dataUrl, saveToProfile, targetSignerId) => {
              if (!signTarget) return;
              const saveUserId = targetSignerId || targetSigner?.id;
              if (saveToProfile && saveUserId) {
                updateUserSavedSignature(saveUserId, dataUrl, user);
              }
              const res = signReportSlot(
                report.id,
                signTarget.groupId,
                signTarget.slot.id,
                dataUrl,
                user
              );
              if (!res.ok) {
                toast(tr('Gagal menandatangani', 'Signing failed'), 'error', res.error);
                return;
              }
              setSignTarget(null);
              if (res.becameFinal) {
                toast(
                  tr('Laporan Resmi Final & Terkunci', 'Report Finalized & Locked'),
                  'success',
                  tr(
                    'Seluruh kewenangan tanda tangan selesai. Admin / Super Admin kini dapat memindahkannya ke Arsip Dokumen.',
                    'All authority signatures complete. Admin / Super Admin can now move it to Document Archive.'
                  )
                );
              } else {
                toast(tr('Tanda tangan digital berhasil dibubuhkan', 'Digital signature applied successfully'), 'success');
              }
            }}
          />
        );
      })()}
      {/* Upload & Preview Modals for Report Attachments */}
      {report && (
        <DocumentUploadModal
          open={uploadDocOpen}
          onClose={() => setUploadDocOpen(false)}
          defaultCategory={defaultDocCategory}
          defaultPeriod={report.period}
          defaultLinkedReportId={report.id}
          defaultLinkedModule="REPORTS"
        />
      )}
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
};
