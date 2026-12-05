import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FolderInput,
  FolderOpen,
  Paperclip,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { EmptyState } from '../components/common/EmptyState';
import {
  DOCUMENT_CATEGORY_OPTIONS,
  DocumentPreviewModal,
  DocumentUploadModal,
  downloadSystemDocument,
  formatFileSize,
  getDocumentCategoryLabel,
  renderDocumentIcon,
} from '../components/documents/DocumentModal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import type { DocumentCategory, ForecastMonthKey, SystemDocument } from '../types';
import {
  buildFinalReportArchiveMeta,
  buildPkkPurchaseArchiveMeta,
  buildRollingForecastArchiveMeta,
  forecastMonthKeyToPeriod,
} from '../utils/autoArchivePdf';
import { formatDateTimeIndo, formatPeriodLong } from '../utils/format';

const PRESET_PAGE_SIZES = [8, 12, 20, 50] as const;
const DOCS_PAGE_SIZE_STORAGE_KEY = 'hr_supplyhub_docs_page_size';

function loadSavedPageSize(): number {
  try {
    const raw = window.localStorage.getItem(DOCS_PAGE_SIZE_STORAGE_KEY);
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 200) {
      return parsed;
    }
  } catch {
    // Ignore storage unavailability
  }
  return 8;
}

export const DocumentsPage: React.FC = () => {
  const { user, canEditOperational, isSuperAdmin } = useAuth();
  const { language, tr } = useLanguage();
  const {
    store,
    deleteDocument,
    archiveReportToDocuments,
    archiveRollingForecastToDocuments,
    archivePkkPurchaseToDocuments,
    syncAllPendingAutoArchives,
  } = useSupplyHub();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DocumentCategory>('ALL');
  const [periodFilter, setPeriodFilter] = useState('');

  const [pageSize, setPageSize] = useState<number>(() => loadSavedPageSize());
  const [isCustomSize, setIsCustomSize] = useState<boolean>(
    () => !PRESET_PAGE_SIZES.includes(loadSavedPageSize() as (typeof PRESET_PAGE_SIZES)[number])
  );
  const [customSizeDraft, setCustomSizeDraft] = useState<string>(() => String(loadSavedPageSize()));
  const [currentPage, setCurrentPage] = useState(1);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<SystemDocument | null>(null);
  const [previewDoc, setPreviewDoc] = useState<SystemDocument | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SystemDocument | null>(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferBusyId, setTransferBusyId] = useState<string | null>(null);
  const [batchTransferring, setBatchTransferring] = useState(false);

  const documents = store.documents || [];

  // Eligible FINAL reports & validated GA Rolling Forecast months for Admin/Super Admin manual transfer
  const eligibleFinalReports = useMemo(() => {
    const existingIds = new Set(documents.map((d) => d.id));
    const existingLinked = new Set(documents.map((d) => d.linkedReportId).filter(Boolean));
    return store.reports
      .filter((r) => r.status === 'FINAL' || r.locked)
      .map((rep) => {
        const meta = buildFinalReportArchiveMeta(rep);
        const archived = existingIds.has(meta.docId) || existingLinked.has(rep.id);
        return { rep, meta, archived };
      });
  }, [documents, store.reports]);

  const eligibleForecastMonths = useMemo(() => {
    const existingIds = new Set(documents.map((d) => d.id));
    const existingRfPeriods = new Set(
      documents.filter((d) => d.category === 'ROLLING_FORECAST_GA').map((d) => d.period)
    );
    const seen = new Set<ForecastMonthKey>();
    const list: Array<{
      month: ForecastMonthKey;
      submittedByName: string;
      submittedAt: string;
      totalItemsRequested: number;
      totalUnitsRequested: number;
      fileName: string;
      title: string;
      archived: boolean;
    }> = [];
    for (const sub of store.rollingForecast.submissions || []) {
      if (seen.has(sub.month)) continue;
      seen.add(sub.month);
      const meta = buildRollingForecastArchiveMeta(store.rollingForecast, sub.month);
      const period = forecastMonthKeyToPeriod(sub.month);
      const archived = existingIds.has(meta.docId) || existingRfPeriods.has(period);
      list.push({
        month: sub.month,
        submittedByName: sub.submittedByName,
        submittedAt: sub.submittedAt,
        totalItemsRequested: sub.totalItemsRequested,
        totalUnitsRequested: sub.totalUnitsRequested,
        fileName: meta.fileName,
        title: meta.title,
        archived,
      });
    }
    return list;
  }, [documents, store.rollingForecast]);

  const eligiblePkkOrders = useMemo(() => {
    const existingIds = new Set(documents.map((d) => d.id));
    const existingLinked = new Set(documents.map((d) => d.linkedReportId).filter(Boolean));
    return [...(store.pkkPurchaseRequests || [])]
      .sort((a, b) => b.period.localeCompare(a.period))
      .map((order) => {
        const meta = buildPkkPurchaseArchiveMeta(order);
        const archived = existingIds.has(meta.docId) || existingLinked.has(order.id);
        return { order, meta, archived };
      });
  }, [documents, store.pkkPurchaseRequests]);

  const pendingTransferCount = useMemo(
    () =>
      eligibleFinalReports.filter((x) => !x.archived).length +
      eligibleForecastMonths.filter((x) => !x.archived).length +
      eligiblePkkOrders.filter((x) => x.order.status !== 'DRAFT' && !x.archived).length,
    [eligibleFinalReports, eligibleForecastMonths, eligiblePkkOrders]
  );

  const handleTransferSingleReport = async (reportId: string, alreadyArchived: boolean) => {
    if (!user || transferBusyId || batchTransferring) return;
    setTransferBusyId(reportId);
    try {
      const res = await archiveReportToDocuments(reportId, user);
      if (res.ok && res.doc) {
        toast(
          alreadyArchived
            ? tr('Arsip laporan diperbarui', 'Report archive updated')
            : tr('Laporan dipindahkan ke Arsip Dokumen', 'Report moved to Document Archive'),
          'success',
          res.doc.fileName
        );
      } else {
        toast(tr('Gagal memindahkan laporan', 'Failed to move report'), 'error', res.error);
      }
    } finally {
      setTransferBusyId(null);
    }
  };

  const handleTransferSingleForecast = async (month: ForecastMonthKey, alreadyArchived: boolean) => {
    if (!user || transferBusyId || batchTransferring) return;
    setTransferBusyId(`rf-${month}`);
    try {
      const res = await archiveRollingForecastToDocuments(month, user);
      if (res.ok && res.doc) {
        toast(
          alreadyArchived
            ? tr('Arsip Rolling Forecast diperbarui', 'Rolling Forecast archive updated')
            : tr('Rolling Forecast dipindahkan ke Arsip Dokumen', 'Rolling Forecast moved to Document Archive'),
          'success',
          res.doc.fileName
        );
      } else {
        toast(tr('Gagal memindahkan Rolling Forecast', 'Failed to move Rolling Forecast'), 'error', res.error);
      }
    } finally {
      setTransferBusyId(null);
    }
  };

  const handleTransferSinglePkkOrder = async (orderId: string, alreadyArchived: boolean) => {
    if (!user || transferBusyId || batchTransferring) return;
    setTransferBusyId(`pkk-po-${orderId}`);
    try {
      const res = await archivePkkPurchaseToDocuments(orderId, user);
      if (res.ok && res.doc) {
        toast(
          alreadyArchived
            ? tr('Arsip Request Obat PKK diperbarui', 'PKK Order archive updated')
            : tr('Request Obat PKK dipindahkan ke Arsip Dokumen', 'PKK Order moved to Document Archive'),
          'success',
          res.doc.fileName
        );
      } else {
        toast(tr('Gagal memindahkan Request Obat PKK', 'Failed to move PKK Order'), 'error', res.error);
      }
    } finally {
      setTransferBusyId(null);
    }
  };

  const handleTransferAllPending = async () => {
    if (!user || batchTransferring) return;
    setBatchTransferring(true);
    try {
      const res = await syncAllPendingAutoArchives(user, { includeDismissed: true });
      let pkkOrdersArchived = 0;
      for (const item of eligiblePkkOrders) {
        if (item.order.status !== 'DRAFT' && !item.archived) {
          const ordRes = await archivePkkPurchaseToDocuments(item.order.id, user);
          if (ordRes.ok) pkkOrdersArchived += 1;
        }
      }
      const total = res.reportsArchived + res.forecastsArchived + pkkOrdersArchived;
      if (total > 0) {
        toast(
          tr('Pemindahan massal ke Arsip Dokumen berhasil', 'Batch transfer to Document Archive complete'),
          'success',
          tr(
            `${res.reportsArchived} laporan final, ${res.forecastsArchived} Rolling Forecast GA & ${pkkOrdersArchived} Request Obat PKK dipindahkan ke Arsip Dokumen.`,
            `${res.reportsArchived} final report(s), ${res.forecastsArchived} GA Rolling Forecast(s) & ${pkkOrdersArchived} PKK Order(s) moved to Document Archive.`
          )
        );
      } else {
        toast(
          tr('Semua dokumen siap arsip sudah ada di Arsip Dokumen', 'All ready documents are already archived'),
          'info'
        );
      }
    } finally {
      setBatchTransferring(false);
    }
  };

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (categoryFilter !== 'ALL' && d.category !== categoryFilter) return false;
      if (periodFilter && d.period !== periodFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q) ||
        d.notes.toLowerCase().includes(q) ||
        d.uploadedByName.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, documents, periodFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredDocs.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, categoryFilter, periodFilter, pageSize]);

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
      window.localStorage.setItem(DOCS_PAGE_SIZE_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
  };

  const paginatedDocs = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredDocs.slice(start, start + pageSize);
  }, [filteredDocs, pageSize, safePage]);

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

  const rangeStart = filteredDocs.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(filteredDocs.length, safePage * pageSize);

  const stats = useMemo(() => {
    const reportDocs = documents.filter(
      (d) =>
        d.linkedReportId ||
        d.category === 'LAPORAN_OFFICE_SUPPLIES' ||
        d.category === 'LAPORAN_OVERHEAD_GOODS' ||
        d.category === 'LAPORAN_INVENTARIS' ||
        d.category === 'LAPORAN_OBAT_PKK' ||
        d.category === 'REQUEST_OBAT_PKK'
    ).length;
    const forecastDocs = documents.filter((d) => d.category === 'ROLLING_FORECAST_GA').length;
    const opnameHandoverDocs = documents.filter(
      (d) => d.category === 'STOCK_OPNAME' || d.category === 'BUKTI_SERAH_TERIMA'
    ).length;
    return {
      total: documents.length,
      reportDocs,
      forecastDocs,
      opnameHandoverDocs,
    };
  }, [documents]);

  const handleConfirmDelete = () => {
    if (!user || !deleteTarget) return;
    deleteDocument(deleteTarget.id, user);
    toast(tr('Dokumen dihapus dari arsip', 'Document deleted from archive'), 'success', deleteTarget.title);
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold font-display">
            {tr('Arsip & Upload Dokumen Terintegrasi', 'Integrated Document Archive & Upload')}
          </h2>
          <p className="text-xs text-neutral-500">
            {tr(
              'Unggah scan laporan A3 bertanda tangan, file Excel/PDF Rolling Forecast GA Dept., berita acara Stock Opname, dan surat jalan langsung ke database & Storage.',
              'Upload signed A3 report scans, GA Dept. Rolling Forecast Excel/PDF files, Stock Opname minutes, and delivery notes directly to the database & Storage.'
            )}
          </p>
        </div>

        {canEditOperational && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTransferModalOpen(true)}
              title={tr(
                'Khusus Admin & Super Admin: Pilih dan pindahkan Laporan Final (sudah TTD) serta GA Rolling Forecast tervalidasi ke Arsip Dokumen',
                'Admin & Super Admin only: Select and move signed FINAL Reports and validated GA Rolling Forecasts into Document Archive'
              )}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
            >
              <FolderInput className="w-4 h-4" />
              {tr('Pindahkan Report & Forecast', 'Move Reports & Forecast')}
              {pendingTransferCount > 0 && (
                <span className="ml-0.5 inline-flex items-center justify-center min-w-[18px] h-4 px-1 rounded bg-white/25 text-white text-[10px] font-mono-num font-bold">
                  {pendingTransferCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingDoc(null);
                setUploadOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold transition cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              {tr('Unggah Dokumen Baru', 'Upload New Document')}
            </button>
          </div>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">
            {tr('Total Dokumen Arsip', 'Total Archived Documents')}
          </div>
          <div className="text-2xl font-extrabold font-mono-num mt-1">{stats.total}</div>
        </div>
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">
            {tr('Dokumen Laporan Bulanan', 'Monthly Report Documents')}
          </div>
          <div className="text-2xl font-extrabold font-mono-num mt-1 text-theme-primary">
            {stats.reportDocs}
          </div>
        </div>
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">
            {tr('Dokumen Rolling Forecast GA', 'GA Rolling Forecast Docs')}
          </div>
          <div className="text-2xl font-extrabold font-mono-num mt-1 text-emerald-600">
            {stats.forecastDocs}
          </div>
        </div>
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">
            {tr('Opname & Serah Terima', 'Opname & Handover')}
          </div>
          <div className="text-2xl font-extrabold font-mono-num mt-1 text-amber-600">
            {stats.opnameHandoverDocs}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tr(
              'Cari judul dokumen, nama berkas, catatan, atau pengunggah...',
              'Search document title, filename, notes, or uploader...'
            )}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | DocumentCategory)}
          className="w-full sm:w-auto px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
        >
          <option value="ALL">{tr('Semua Kategori Dokumen', 'All Document Categories')}</option>
          {DOCUMENT_CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {language === 'en' ? opt.labelEn : opt.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5 w-full sm:w-auto">
          <Calendar className="w-4 h-4 text-neutral-400 shrink-0" />
          <input
            type="month"
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
            className="flex-1 sm:w-auto px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num"
          />
          {periodFilter && (
            <button
              type="button"
              onClick={() => setPeriodFilter('')}
              className="px-2.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
            >
              {tr('Reset', 'Reset')}
            </button>
          )}
        </div>
      </div>

      {/* Document List */}
      {filteredDocs.length === 0 ? (
        <EmptyState
          title={
            documents.length === 0
              ? tr('Belum ada dokumen yang diunggah', 'No documents uploaded yet')
              : tr('Dokumen tidak ditemukan', 'No matching documents found')
          }
          description={
            documents.length === 0
              ? tr(
                  'Mulai unggah scan PDF laporan bulanan bertanda tangan, file Excel Rolling Forecast GA Dept., atau bukti serah terima barang agar tersimpan terpusat di database.',
                  'Start uploading signed monthly report PDFs, GA Dept. Rolling Forecast Excel files, or handover receipts to store them centrally.'
                )
              : tr(
                  'Ubah kata kunci pencarian, kategori, atau filter periode bulan.',
                  'Adjust your search keywords, category, or month period filter.'
                )
          }
          actionLabel={canEditOperational ? tr('Unggah Dokumen Pertama', 'Upload First Document') : undefined}
          onAction={
            canEditOperational
              ? () => {
                  setEditingDoc(null);
                  setUploadOpen(true);
                }
              : undefined
          }
          icon={<FolderOpen className="w-6 h-6" />}
        />
      ) : (
        <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 text-left text-neutral-500">
                  <th className="p-3 font-semibold">{tr('Dokumen & Berkas', 'Document & File')}</th>
                  <th className="p-3 font-semibold">{tr('Kategori', 'Category')}</th>
                  <th className="p-3 font-semibold">{tr('Periode', 'Period')}</th>
                  <th className="p-3 font-semibold">{tr('Tautan Laporan', 'Linked Report')}</th>
                  <th className="p-3 font-semibold">{tr('Diunggah Oleh', 'Uploaded By')}</th>
                  <th className="p-3 font-semibold text-right">{tr('Aksi', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {paginatedDocs.map((doc) => {
                  const linkedReport = doc.linkedReportId
                    ? store.reports.find((r) => r.id === doc.linkedReportId)
                    : null;
                  return (
                    <tr
                      key={doc.id}
                      className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                    >
                      <td className="p-3">
                        <div className="flex items-start gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center shrink-0 mt-0.5">
                            {renderDocumentIcon(doc, 'w-4 h-4')}
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => setPreviewDoc(doc)}
                              className="font-bold text-left hover:text-theme-primary transition line-clamp-1"
                            >
                              {doc.title}
                            </button>
                            <div className="text-[11px] text-neutral-500 font-mono-num truncate max-w-[280px]">
                              {doc.fileName} · {formatFileSize(doc.fileSize)}
                            </div>
                            {doc.notes && (
                              <div className="text-[11px] text-neutral-400 mt-0.5 line-clamp-1">
                                {doc.notes}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <span className="inline-flex items-center gap-1 font-semibold text-neutral-700 dark:text-neutral-200">
                          <Paperclip className="w-3 h-3 text-theme-primary" />
                          {getDocumentCategoryLabel(doc.category, language)}
                        </span>
                      </td>
                      <td className="p-3 font-mono-num whitespace-nowrap">
                        {formatPeriodLong(doc.period, language)}
                      </td>
                      <td className="p-3">
                        {linkedReport ? (
                          <button
                            type="button"
                            onClick={() => navigate(`/app/reports?reportId=${linkedReport.id}`)}
                            className="inline-flex items-center gap-1 text-theme-primary hover:underline font-mono-num font-semibold"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            {linkedReport.documentId}
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        ) : doc.category === 'REQUEST_OBAT_PKK' ? (
                          <button
                            type="button"
                            onClick={() => navigate('/app/pkk-orders')}
                            className="inline-flex items-center gap-1 text-teal-600 hover:underline font-mono-num font-semibold"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            {tr('Request Obat PKK', 'PKK Order')}
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        ) : (
                          <span className="text-neutral-400">—</span>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <div className="font-medium">{doc.uploadedByName}</div>
                        <div className="text-[11px] text-neutral-400 font-mono-num">
                          {formatDateTimeIndo(doc.uploadedAt, language)}
                        </div>
                      </td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            title={tr('Pratinjau Dokumen', 'Preview Document')}
                            className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-theme-primary"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadSystemDocument(doc)}
                            title={tr('Unduh Dokumen', 'Download Document')}
                            className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          {canEditOperational && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDoc(doc);
                                setUploadOpen(true);
                              }}
                              title={tr('Edit Metadata / Tautan Laporan', 'Edit Metadata / Linked Report')}
                              className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {(isSuperAdmin || doc.uploadedByUserId === user?.id) && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(doc)}
                              title={tr('Hapus Dokumen', 'Delete Document')}
                              className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-600"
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

          {/* Pagination & Custom Page Size Footer */}
          <div className="px-4 py-3 border-t border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-neutral-600 dark:text-neutral-400">
              <span>
                {tr('Menampilkan', 'Showing')}{' '}
                <strong className="font-mono-num text-neutral-900 dark:text-white">
                  {rangeStart}–{rangeEnd}
                </strong>{' '}
                {tr('dari', 'of')}{' '}
                <strong className="font-mono-num text-neutral-900 dark:text-white">
                  {filteredDocs.length}
                </strong>{' '}
                {tr('dokumen', 'documents')}
              </span>

              <span className="hidden sm:inline text-neutral-300 dark:text-neutral-700">·</span>

              <div className="flex items-center gap-1.5">
                <label htmlFor="docs-page-size" className="text-neutral-500">
                  {tr('Tampilkan:', 'Show:')}
                </label>
                <select
                  id="docs-page-size"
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
                  className="px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold font-mono-num cursor-pointer"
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
                      onBlur={() => applyPageSize(Number(customSizeDraft))}
                      aria-label={tr('Jumlah dokumen per halaman', 'Documents per page')}
                      className="w-16 px-2 py-1 rounded-lg border border-theme-primary bg-white dark:bg-[#171A1F] text-xs font-mono-num font-semibold text-center"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 rounded-lg bg-theme-primary bg-theme-primary-hover text-white text-[11px] font-semibold cursor-pointer"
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
                title={tr('Halaman Pertama', 'First Page')}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronsLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                title={tr('Halaman Sebelumnya', 'Previous Page')}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              {pageNumbers.map((item, idx) =>
                item === 'ellipsis' ? (
                  <span
                    key={`ellipsis-${idx}`}
                    className="px-1.5 text-neutral-400 select-none font-mono-num"
                  >
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setCurrentPage(item)}
                    className={`min-w-[28px] h-7 px-2 rounded-lg text-xs font-mono-num font-semibold transition cursor-pointer ${
                      item === safePage
                        ? 'bg-theme-primary text-white shadow-sm'
                        : 'border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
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
                title={tr('Halaman Berikutnya', 'Next Page')}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage(totalPages)}
                title={tr('Halaman Terakhir', 'Last Page')}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ChevronsRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Upload / Edit Modal */}
      <DocumentUploadModal
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false);
          setEditingDoc(null);
        }}
        editingDoc={editingDoc}
      />

      {/* Preview Modal */}
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />

      {/* Admin & Super Admin Transfer Modal (Move Final Reports & Validated GA Rolling Forecast) */}
      {transferModalOpen && canEditOperational && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setTransferModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl flex flex-col max-h-[88vh] overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <FolderInput className="w-4 h-4 text-emerald-600" />
                  {tr('Pindahkan Report Final & Rolling Forecast ke Arsip Dokumen', 'Move Final Reports & Rolling Forecast to Document Archive')}
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {tr(
                    'Akses khusus Admin & Super Admin. Pilih laporan yang sudah TTD penuh (FINAL) atau Rolling Forecast GA tervalidasi untuk dipindahkan sebagai PDF resmi ke Arsip Dokumen.',
                    'Admin & Super Admin access only. Select fully signed FINAL reports or validated GA Rolling Forecasts to transfer as official PDFs into Document Archive.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Section 1: Final Reports */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-bold text-neutral-800 dark:text-neutral-100">
                    {tr('1. Laporan Bulanan Sudah TTD Lengkap (FINAL)', '1. Fully Signed Monthly Reports (FINAL)')} ({eligibleFinalReports.length})
                  </h4>
                </div>
                {eligibleFinalReports.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-neutral-500 text-center">
                    {tr('Belum ada laporan berstatus FINAL (selesai TTD hingga tahap akhir).', 'No FINAL fully signed reports available yet.')}
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
                    {eligibleFinalReports.map(({ rep, meta, archived }) => {
                      const isBusy = transferBusyId === rep.id;
                      return (
                        <div
                          key={rep.id}
                          className="p-3 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#171A1F] hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-neutral-900 dark:text-white truncate">
                              {meta.title}
                            </div>
                            <div className="text-[11px] text-neutral-500 font-mono-num truncate mt-0.5">
                              {rep.documentId} · {meta.fileName}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {archived ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr('Sudah di Arsip', 'Archived')}
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                {tr('Belum di Arsip', 'Not Archived')}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={isBusy || batchTransferring}
                              onClick={() => handleTransferSingleReport(rep.id, archived)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition disabled:opacity-50 cursor-pointer ${
                                archived
                                  ? 'border border-neutral-300 dark:border-neutral-700 hover:border-emerald-600 hover:text-emerald-600'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              <FolderInput className="w-3.5 h-3.5" />
                              {isBusy
                                ? tr('Memproses...', 'Moving...')
                                : archived
                                ? tr('Perbarui', 'Update')
                                : tr('Pindahkan', 'Move')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 2: Validated GA Rolling Forecast */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-bold text-neutral-800 dark:text-neutral-100">
                    {tr('2. GA Rolling Forecast Tervalidasi', '2. Validated GA Rolling Forecast')} ({eligibleForecastMonths.length})
                  </h4>
                </div>
                {eligibleForecastMonths.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-neutral-500 text-center">
                    {tr(
                      'Belum ada GA Rolling Forecast yang disimpan/divalidasi. Lakukan "Simpan & Validasi GA" di tab Forecast terlebih dahulu.',
                      'No validated GA Rolling Forecast available yet. Run "Save & Validate GA" in the Forecast tab first.'
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
                    {eligibleForecastMonths.map((item) => {
                      const isBusy = transferBusyId === `rf-${item.month}`;
                      return (
                        <div
                          key={item.month}
                          className="p-3 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#171A1F] hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-neutral-900 dark:text-white truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-neutral-500 font-mono-num truncate mt-0.5">
                              {item.fileName} · {item.totalItemsRequested} item ({item.totalUnitsRequested} unit) · {item.submittedByName}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {item.archived ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr('Sudah di Arsip', 'Archived')}
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                {tr('Belum di Arsip', 'Not Archived')}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={isBusy || batchTransferring}
                              onClick={() => handleTransferSingleForecast(item.month, item.archived)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition disabled:opacity-50 cursor-pointer ${
                                item.archived
                                  ? 'border border-neutral-300 dark:border-neutral-700 hover:border-emerald-600 hover:text-emerald-600'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              <FolderInput className="w-3.5 h-3.5" />
                              {isBusy
                                ? tr('Memproses...', 'Moving...')
                                : item.archived
                                ? tr('Perbarui', 'Update')
                                : tr('Pindahkan', 'Move')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section 3: Request / Daftar Pembelian Obat PKK */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-bold text-neutral-800 dark:text-neutral-100">
                    {tr('3. Request / Daftar Pembelian Obat PKK', '3. PKK Medicine Purchase Requests')} ({eligiblePkkOrders.length})
                  </h4>
                </div>
                {eligiblePkkOrders.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-neutral-500 text-center">
                    {tr('Belum ada formulir Request Obat PKK.', 'No PKK Medicine purchase requests found.')}
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
                    {eligiblePkkOrders.map(({ order, meta, archived }) => {
                      const isBusy = transferBusyId === `pkk-po-${order.id}`;
                      const totalReqUnits = order.rows.reduce((s, r) => s + (r.requestQty || 0), 0);
                      return (
                        <div
                          key={order.id}
                          className="p-3 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#171A1F] hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-neutral-900 dark:text-white truncate">
                              {meta.title}
                            </div>
                            <div className="text-[11px] text-neutral-500 font-mono-num truncate mt-0.5">
                              {order.documentNo} ({order.status}) · {order.rows.length} item ({totalReqUnits} unit) · {meta.fileName}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {archived ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr('Sudah di Arsip', 'Archived')}
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                {tr('Belum di Arsip', 'Not Archived')}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={isBusy || batchTransferring}
                              onClick={() => handleTransferSinglePkkOrder(order.id, archived)}
                              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition disabled:opacity-50 cursor-pointer ${
                                archived
                                  ? 'border border-neutral-300 dark:border-neutral-700 hover:border-emerald-600 hover:text-emerald-600'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              <FolderInput className="w-3.5 h-3.5" />
                              {isBusy
                                ? tr('Memproses...', 'Moving...')
                                : archived
                                ? tr('Perbarui', 'Update')
                                : tr('Pindahkan', 'Move')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114]/70 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-neutral-500">
                {pendingTransferCount > 0
                  ? tr(
                      `${pendingTransferCount} dokumen siap dipindahkan ke Arsip Dokumen.`,
                      `${pendingTransferCount} document(s) ready to move into Document Archive.`
                    )
                  : tr(
                      'Seluruh laporan Final & Rolling Forecast tervalidasi sudah berada di Arsip Dokumen.',
                      'All FINAL reports & validated Rolling Forecasts are already in Document Archive.'
                    )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTransferModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
                >
                  {tr('Tutup', 'Close')}
                </button>
                {pendingTransferCount > 0 && (
                  <button
                    type="button"
                    disabled={batchTransferring || Boolean(transferBusyId)}
                    onClick={handleTransferAllPending}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <FolderInput className="w-3.5 h-3.5" />
                    {batchTransferring
                      ? tr('Memindahkan Semua...', 'Moving All...')
                      : tr(`Pindahkan Semua (${pendingTransferCount})`, `Move All (${pendingTransferCount})`)}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs shadow-2xl">
            <h3 className="text-base font-bold text-red-600">
              {tr('Hapus Dokumen Arsip?', 'Delete Archived Document?')}
            </h3>
            <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
              {tr('Dokumen', 'Document')} <strong>{deleteTarget.title}</strong> ({deleteTarget.fileName}){' '}
              {tr(
                'akan dihapus dari database dan penyimpanan arsip. Tindakan ini dicatat di Audit Log.',
                'will be deleted from the database and archive storage. This action is recorded in the Audit Log.'
              )}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold"
              >
                {tr('Hapus Dokumen', 'Delete Document')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
