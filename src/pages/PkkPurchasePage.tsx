import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderInput,
  History,
  Paperclip,
  Pill,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  DocumentPreviewModal,
  DocumentUploadModal,
  downloadSystemDocument,
  formatFileSize,
  renderDocumentIcon,
} from '../components/documents/DocumentModal';
import { PkkPurchaseDocument } from '../components/pkk/PkkPurchaseDocument';
import { useAuth } from '../context/AuthContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import type {
  PkkPurchaseOrderRow,
  PkkPurchaseRequest,
  PkkPurchaseStatus,
  PkkRecommendationReason,
  SystemDocument,
} from '../types';
import { buildPkkPurchaseArchiveMeta } from '../utils/autoArchivePdf';
import { exportPkkPurchaseToExcel, exportPkkPurchaseToPdf } from '../utils/exportUtils';
import { formatDateTimeIndo, formatPeriodLong, getNextPeriod } from '../utils/format';
import { evaluatePkkExpiry } from '../utils/pkkExpiry';
import {
  buildPkkOrderRecommendations,
  resolvePkkFunctionDescription,
  type PkkOrderRecommendation,
} from '../utils/pkkOrderRecommendation';

const REASON_BADGE: Record<
  Exclude<PkkRecommendationReason, 'MANUAL'>,
  { bg: string; border: string; label: string }
> = {
  ZERO_STOCK: {
    bg: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300',
    border: 'border-rose-200 dark:border-rose-800/70',
    label: 'Stok Habis / ED',
  },
  EXPIRY_REPLACEMENT: {
    bg: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
    border: 'border-red-200 dark:border-red-800/70',
    label: 'Ganti ED < 6 Bln',
  },
  LOW_STOCK: {
    bg: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
    border: 'border-amber-200 dark:border-amber-800/70',
    label: 'Stok Menipis (≤ Min)',
  },
  HIGH_USAGE: {
    bg: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
    border: 'border-sky-200 dark:border-sky-800/70',
    label: 'Fast-Moving',
  },
};

const STATUS_BADGE: Record<PkkPurchaseStatus, string> = {
  DRAFT: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  TERVALIDASI: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  SELESAI: 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
};

export const PkkPurchasePage: React.FC = () => {
  const { user, canEditOperational } = useAuth();
  const {
    store,
    createPkkPurchasePeriod,
    deletePkkPurchasePeriod,
    updatePkkPurchaseMeta,
    upsertPkkPurchaseRow,
    deletePkkPurchaseRow,
    syncPkkPurchaseStockFromMaster,
    applyPkkOrderRecommendations,
    validatePkkPurchaseOrder,
    archivePkkPurchaseToDocuments,
    deleteDocument,
  } = useSupplyHub();
  const { toast } = useToast();

  const orders = useMemo(
    () =>
      [...(store.pkkPurchaseRequests || [])].sort((a, b) => b.period.localeCompare(a.period)),
    [store.pkkPurchaseRequests]
  );

  const [selectedOrderId, setSelectedOrderId] = useState<string>(() => orders[0]?.id || '');
  useEffect(() => {
    if (orders.length > 0 && !orders.some((o) => o.id === selectedOrderId)) {
      setSelectedOrderId(orders[0].id);
    }
  }, [orders, selectedOrderId]);

  const activeOrder: PkkPurchaseRequest | undefined =
    orders.find((o) => o.id === selectedOrderId) || orders[0];

  const [tab, setTab] = useState<'FORM' | 'DOCUMENT' | 'HISTORY'>('FORM');
  const [tableSearch, setTableSearch] = useState('');

  // Smart stock recommendation UI state
  const [recOpen, setRecOpen] = useState(true);
  const [recReasonFilter, setRecReasonFilter] = useState<
    'ALL' | Exclude<PkkRecommendationReason, 'MANUAL'>
  >('ALL');
  const [recSearch, setRecSearch] = useState('');
  const [recQtyDrafts, setRecQtyDrafts] = useState<Record<string, number>>({});

  // Export & Archive action states
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [archivingDoc, setArchivingDoc] = useState(false);

  // Create period modal
  const [newPeriodOpen, setNewPeriodOpen] = useState(false);
  const [newPeriodForm, setNewPeriodForm] = useState({
    period: orders[0]?.period ? getNextPeriod(orders[0].period) : '2027-01',
    sourceMode: 'RECOMMENDATIONS' as 'RECOMMENDATIONS' | 'COPY_PREV' | 'EMPTY',
    copyFromOrderId: orders[0]?.id || '',
  });

  // Add / Edit Row modal
  const [rowModalOpen, setRowModalOpen] = useState(false);
  const [editingRowId, setEditingRowId] = useState<string | undefined>(undefined);
  const [rowForm, setRowForm] = useState({
    medicineId: '',
    codeObat: '',
    namaBarang: '',
    satuan: 'PCS',
    stokAkhir: 0,
    requestQty: 1,
    keterangan: 'Untuk stok bulanan obat PKK',
    lampiranFungsi: '',
    recommendationReason: 'MANUAL' as PkkRecommendationReason,
  });

  // Meta & Signers modal
  const [metaModalOpen, setMetaModalOpen] = useState(false);
  const [metaForm, setMetaForm] = useState({
    documentNo: '',
    placeDateText: '',
    approverName: '',
    approverTitle: '',
    doctorName: '',
    doctorTitle: '',
    paramedicName: '',
    paramedicTitle: '',
    note: '',
  });

  // Validate status modal
  const [validateModalOpen, setValidateModalOpen] = useState(false);
  const [validateStatus, setValidateStatus] = useState<PkkPurchaseStatus>('TERVALIDASI');
  const [validateNote, setValidateNote] = useState('');

  // Documents modal
  const [uploadDocOpen, setUploadDocOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<SystemDocument | null>(null);

  const recommendations = useMemo(() => {
    if (!activeOrder) return [];
    return buildPkkOrderRecommendations(
      store.pkkMedicines || [],
      store.pkkTransactions || [],
      activeOrder.rows,
      activeOrder.period
    );
  }, [activeOrder, store.pkkMedicines, store.pkkTransactions]);

  const filteredRecommendations = useMemo(() => {
    const q = recSearch.trim().toLowerCase();
    return recommendations.filter((rec) => {
      if (recReasonFilter !== 'ALL' && rec.reason !== recReasonFilter) return false;
      if (q) {
        return (
          rec.namaBarang.toLowerCase().includes(q) ||
          rec.codeObat.toLowerCase().includes(q) ||
          rec.detailTextId.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [recReasonFilter, recSearch, recommendations]);

  const unaddedRecommendations = useMemo(
    () => recommendations.filter((r) => !r.alreadyInOrder),
    [recommendations]
  );

  const filteredRows = useMemo(() => {
    if (!activeOrder) return [];
    const q = tableSearch.trim().toLowerCase();
    const sorted = [...activeOrder.rows].sort((a, b) => a.no - b.no);
    if (!q) return sorted;
    return sorted.filter(
      (r) =>
        r.namaBarang.toLowerCase().includes(q) ||
        r.satuan.toLowerCase().includes(q) ||
        r.keterangan.toLowerCase().includes(q) ||
        (r.codeObat || '').toLowerCase().includes(q)
    );
  }, [activeOrder, tableSearch]);

  const pkkPurchaseDocs = useMemo(
    () =>
      (store.documents || []).filter(
        (d) =>
          d.category === 'REQUEST_OBAT_PKK' ||
          (d.linkedModule === 'PKK' && d.title.toLowerCase().includes('pembelian'))
      ),
    [store.documents]
  );

  const activeArchiveDoc = useMemo(() => {
    if (!activeOrder) return undefined;
    const expectedMeta = buildPkkPurchaseArchiveMeta(activeOrder);
    return (store.documents || []).find(
      (d) => d.id === expectedMeta.docId || d.linkedReportId === activeOrder.id
    );
  }, [activeOrder, store.documents]);

  const stats = useMemo(() => {
    if (!activeOrder) {
      return {
        itemCount: 0,
        totalRequestUnits: 0,
        totalStokAkhir: 0,
        totalEstimasi: 0,
        urgentRecCount: 0,
        unaddedCount: 0,
      };
    }
    const itemCount = activeOrder.rows.length;
    const totalRequestUnits = activeOrder.rows.reduce((s, r) => s + (r.requestQty || 0), 0);
    const totalStokAkhir = activeOrder.rows.reduce((s, r) => s + (r.stokAkhir || 0), 0);
    const totalEstimasi = activeOrder.rows.reduce(
      (s, r) => s + (r.stokAkhir || 0) + (r.requestQty || 0),
      0
    );
    const urgentRecCount = recommendations.filter(
      (r) => r.reason === 'ZERO_STOCK' || r.reason === 'EXPIRY_REPLACEMENT'
    ).length;
    return {
      itemCount,
      totalRequestUnits,
      totalStokAkhir,
      totalEstimasi,
      urgentRecCount,
      unaddedCount: unaddedRecommendations.length,
    };
  }, [activeOrder, recommendations, unaddedRecommendations.length]);

  const activeMedicinesMaster = useMemo(
    () => (store.pkkMedicines || []).filter((m) => !m.archived),
    [store.pkkMedicines]
  );

  const getRecQty = (rec: PkkOrderRecommendation): number => {
    const val = recQtyDrafts[rec.key];
    return val !== undefined ? val : rec.suggestedQty;
  };

  const handleApplySingleRec = (rec: PkkOrderRecommendation) => {
    if (!user || !canEditOperational || !activeOrder) return;
    const qty = Math.max(1, Math.round(getRecQty(rec) || 1));
    const count = applyPkkOrderRecommendations(
      activeOrder.id,
      [
        {
          medicineId: rec.medicineId,
          codeObat: rec.codeObat,
          namaBarang: rec.namaBarang,
          satuan: rec.satuan,
          stokAkhir: rec.stokAkhir,
          requestQty: qty,
          keterangan: rec.defaultKeterangan,
          lampiranFungsi: rec.lampiranFungsi,
          reason: rec.reason,
        },
      ],
      user
    );
    if (count > 0) {
      toast(
        rec.alreadyInOrder ? 'Qty Request Diperbarui' : 'Ditambahkan ke Request',
        'success',
        `${rec.namaBarang} (${qty} ${rec.satuan})`
      );
    }
  };

  const handleApplyAllUnadded = () => {
    if (!user || !canEditOperational || !activeOrder) return;
    const targets = unaddedRecommendations;
    if (targets.length === 0) {
      toast('Sudah Lengkap', 'info', 'Semua item rekomendasi stok tersisa sudah masuk ke tabel request.');
      return;
    }
    const count = applyPkkOrderRecommendations(
      activeOrder.id,
      targets.map((rec) => ({
        medicineId: rec.medicineId,
        codeObat: rec.codeObat,
        namaBarang: rec.namaBarang,
        satuan: rec.satuan,
        stokAkhir: rec.stokAkhir,
        requestQty: Math.max(1, Math.round(getRecQty(rec) || 1)),
        keterangan: rec.defaultKeterangan,
        lampiranFungsi: rec.lampiranFungsi,
        reason: rec.reason,
      })),
      user
    );
    toast(
      'Rekomendasi Diterapkan',
      'success',
      `${count} item obat/alkes berdasarkan sisa stok ditambahkan ke Daftar Request.`
    );
  };

  const openAddRowModal = () => {
    setEditingRowId(undefined);
    setRowForm({
      medicineId: '',
      codeObat: '',
      namaBarang: '',
      satuan: 'PCS',
      stokAkhir: 0,
      requestQty: 1,
      keterangan: 'Untuk stok bulanan obat PKK',
      lampiranFungsi: '',
      recommendationReason: 'MANUAL',
    });
    setRowModalOpen(true);
  };

  const openEditRowModal = (row: PkkPurchaseOrderRow) => {
    setEditingRowId(row.id);
    setRowForm({
      medicineId: row.medicineId || '',
      codeObat: row.codeObat || '',
      namaBarang: row.namaBarang,
      satuan: row.satuan,
      stokAkhir: row.stokAkhir,
      requestQty: row.requestQty,
      keterangan: row.keterangan,
      lampiranFungsi: row.lampiranFungsi,
      recommendationReason: row.recommendationReason || 'MANUAL',
    });
    setRowModalOpen(true);
  };

  const handleSelectMasterMedInModal = (medId: string) => {
    const med = activeMedicinesMaster.find((m) => m.id === medId);
    if (!med) return;
    const cleanName = med.namaObat.replace(/\(ED\s+[^)]+\)/gi, '').replace(/\s+/g, ' ').trim();
    const isExpired = activeOrder
      ? evaluatePkkExpiry(med.expiredDate, activeOrder.period).level === 'EXPIRED'
      : false;
    setRowForm((prev) => ({
      ...prev,
      medicineId: med.id,
      codeObat: med.codeObat,
      namaBarang: cleanName,
      satuan: med.uom || prev.satuan,
      stokAkhir: isExpired ? 0 : med.currentStock,
      lampiranFungsi: prev.lampiranFungsi || resolvePkkFunctionDescription(cleanName),
    }));
  };

  const handleSaveRowModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditOperational || !activeOrder) return;
    const res = upsertPkkPurchaseRow(
      activeOrder.id,
      {
        id: editingRowId,
        medicineId: rowForm.medicineId || undefined,
        codeObat: rowForm.codeObat || undefined,
        namaBarang: rowForm.namaBarang,
        satuan: rowForm.satuan,
        stokAkhir: rowForm.stokAkhir,
        requestQty: rowForm.requestQty,
        keterangan: rowForm.keterangan,
        lampiranFungsi: rowForm.lampiranFungsi,
        recommendationReason: rowForm.recommendationReason,
      },
      user
    );
    if (!res.ok) {
      toast('Gagal Menyimpan Item', 'warning', res.error || 'Periksa kembali data item.');
      return;
    }
    setRowModalOpen(false);
    toast(
      editingRowId ? 'Baris Diperbarui' : 'Item Request Ditambahkan',
      'success',
      `${rowForm.namaBarang} (${rowForm.requestQty} ${rowForm.satuan})`
    );
  };

  const handleInlineRowPatch = (
    row: PkkPurchaseOrderRow,
    patch: Partial<Pick<PkkPurchaseOrderRow, 'stokAkhir' | 'requestQty' | 'keterangan'>>
  ) => {
    if (!user || !canEditOperational || !activeOrder) return;
    upsertPkkPurchaseRow(
      activeOrder.id,
      {
        id: row.id,
        medicineId: row.medicineId,
        codeObat: row.codeObat,
        namaBarang: row.namaBarang,
        satuan: row.satuan,
        stokAkhir: patch.stokAkhir !== undefined ? patch.stokAkhir : row.stokAkhir,
        requestQty: patch.requestQty !== undefined ? patch.requestQty : row.requestQty,
        keterangan: patch.keterangan !== undefined ? patch.keterangan : row.keterangan,
        lampiranFungsi: row.lampiranFungsi,
        recommendationReason: row.recommendationReason,
      },
      user
    );
  };

  const handleCreatePeriod = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditOperational) return;
    if (!/^\d{4}-\d{2}$/.test(newPeriodForm.period)) {
      toast('Format Periode Salah', 'warning', 'Gunakan format YYYY-MM (misal: 2027-01).');
      return;
    }
    const existing = orders.find((o) => o.period === newPeriodForm.period);
    if (existing) {
      setSelectedOrderId(existing.id);
      setNewPeriodOpen(false);
      toast('Periode Sudah Ada', 'info', `Dialihkan ke dokumen periode ${existing.periodLabel}.`);
      return;
    }

    const created = createPkkPurchasePeriod(newPeriodForm.period, user, {
      copyFromOrderId:
        newPeriodForm.sourceMode === 'COPY_PREV' ? newPeriodForm.copyFromOrderId : undefined,
      prefillRecommendations: newPeriodForm.sourceMode === 'RECOMMENDATIONS',
    });
    setSelectedOrderId(created.id);
    setNewPeriodOpen(false);
    toast(
      'Periode Request Dibuat',
      'success',
      `${created.documentNo} (${created.periodLabel}) siap dilengkapi (${created.rows.length} item).`
    );
  };

  const handleExportExcel = async () => {
    if (!activeOrder) return;
    setExportingExcel(true);
    try {
      await exportPkkPurchaseToExcel(activeOrder);
      toast('Excel Diekspor', 'success', `Formulir & Lampiran ${activeOrder.periodLabel} berhasil diunduh.`);
    } catch (err) {
      toast('Gagal Ekspor Excel', 'error', err instanceof Error ? err.message : 'Terjadi kesalahan.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = async () => {
    if (!activeOrder) return;
    setExportingPdf(true);
    try {
      const fileName = await exportPkkPurchaseToPdf(activeOrder, store.settings);
      toast('PDF Resmi Diekspor', 'success', `${fileName} berhasil diunduh.`);
    } catch (err) {
      toast('Gagal Ekspor PDF', 'error', err instanceof Error ? err.message : 'Terjadi kesalahan.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleMoveToArchive = async () => {
    if (!user || !canEditOperational || !activeOrder) return;
    setArchivingDoc(true);
    try {
      const res = await archivePkkPurchaseToDocuments(activeOrder.id, user);
      if (!res.ok) {
        toast('Gagal Memindahkan ke Arsip', 'warning', res.error || 'Terjadi kesalahan.');
        return;
      }
      toast(
        'Berhasil Dipindahkan ke Arsip Dokumen',
        'success',
        `${res.doc?.fileName || activeOrder.documentNo} kini tersimpan di Document Archive.`
      );
    } finally {
      setArchivingDoc(false);
    }
  };

  const openMetaModal = () => {
    if (!activeOrder) return;
    setMetaForm({
      documentNo: activeOrder.documentNo,
      placeDateText: activeOrder.placeDateText,
      approverName: activeOrder.approverName,
      approverTitle: activeOrder.approverTitle,
      doctorName: activeOrder.doctorName,
      doctorTitle: activeOrder.doctorTitle,
      paramedicName: activeOrder.paramedicName,
      paramedicTitle: activeOrder.paramedicTitle,
      note: activeOrder.note,
    });
    setMetaModalOpen(true);
  };

  const handleSaveMeta = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditOperational || !activeOrder) return;
    updatePkkPurchaseMeta(activeOrder.id, metaForm, user);
    setMetaModalOpen(false);
    toast('Pejabat TTD & Header Disimpan', 'success', 'Perubahan langsung diterapkan ke pratinjau & PDF.');
  };

  const handleOpenValidateModal = () => {
    if (!activeOrder) return;
    setValidateStatus(activeOrder.status === 'DRAFT' ? 'TERVALIDASI' : activeOrder.status);
    setValidateNote(activeOrder.note || '');
    setValidateModalOpen(true);
  };

  const handleSubmitValidation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEditOperational || !activeOrder) return;
    const res = validatePkkPurchaseOrder(activeOrder.id, validateStatus, validateNote, user);
    if (!res.ok) {
      toast('Validasi Gagal', 'warning', res.error || 'Terjadi kesalahan.');
      return;
    }
    setValidateModalOpen(false);
    toast(
      `Status Request: ${validateStatus}`,
      'success',
      `${activeOrder.documentNo} (${activeOrder.periodLabel}) telah diperbarui. Anda dapat memindahkannya ke Arsip Dokumen secara manual kapan saja.`
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-white p-5 shadow-xs dark:border-neutral-800 dark:bg-neutral-900 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 dark:bg-teal-950/50 dark:text-teal-300">
              <Pill className="h-3.5 w-3.5" />
              Klinik PKK · Pemesanan Obat & Alat Medis
            </span>
            {activeOrder && (
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase ${
                  STATUS_BADGE[activeOrder.status]
                }`}
              >
                {activeOrder.status}
              </span>
            )}
            {activeArchiveDoc && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Sudah di Arsip Dokumen
              </span>
            )}
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
            Request / Daftar Pembelian Obat PKK
          </h1>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            Pengajuan pengadaan obat & alkes Klinik PKK terhubung langsung dengan sisa stok & status expired Master Obat PKK.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Picker */}
          <div className="flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 dark:border-neutral-700 dark:bg-neutral-800">
            <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              Periode:
            </span>
            <select
              value={activeOrder?.id || ''}
              onChange={(e) => setSelectedOrderId(e.target.value)}
              className="bg-transparent text-xs font-bold text-neutral-900 outline-none dark:text-neutral-100"
            >
              {orders.map((o) => (
                <option key={o.id} value={o.id} className="dark:bg-neutral-900">
                  {o.periodLabel} ({o.documentNo})
                </option>
              ))}
            </select>
          </div>

          {canEditOperational && (
            <button
              type="button"
              onClick={() => {
                const latest = orders[0]?.period || '2026-12';
                setNewPeriodForm({
                  period: getNextPeriod(latest),
                  sourceMode: 'RECOMMENDATIONS',
                  copyFromOrderId: activeOrder?.id || orders[0]?.id || '',
                });
                setNewPeriodOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
            >
              <CalendarPlus className="h-3.5 w-3.5 text-teal-600" />
              Periode Baru
            </button>
          )}

          <button
            type="button"
            disabled={exportingExcel || !activeOrder}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {exportingExcel ? 'Menyiapkan...' : 'Excel (.xlsx)'}
          </button>

          <button
            type="button"
            disabled={exportingPdf || !activeOrder}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 transition hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
          >
            <Download className="h-3.5 w-3.5 text-rose-600" />
            {exportingPdf ? 'Mencetak...' : 'PDF Resmi'}
          </button>

          {canEditOperational && activeOrder && (
            <>
              <button
                type="button"
                onClick={handleOpenValidateModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-700"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Validasi Request
              </button>

              <button
                type="button"
                disabled={archivingDoc}
                onClick={handleMoveToArchive}
                title="Pindahkan salinan PDF resmi Request Obat PKK ke menu Document Archive (khusus Admin & Super Admin)"
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-50"
              >
                <FolderInput className="h-3.5 w-3.5" />
                {archivingDoc
                  ? 'Mengarsipkan...'
                  : activeArchiveDoc
                  ? 'Perbarui Arsip PDF'
                  : 'Pindahkan ke Arsip'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Dokumen Periode Aktif
          </div>
          <div className="mt-1.5 text-lg font-bold text-neutral-900 dark:text-neutral-100">
            {activeOrder?.periodLabel || '-'}
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            {activeOrder?.documentNo} · {activeOrder?.status}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Total Item & Qty Request
          </div>
          <div className="mt-1.5 text-lg font-bold text-teal-700 dark:text-teal-400">
            {stats.itemCount} Item <span className="text-sm font-semibold text-neutral-500">· {stats.totalRequestUnits} Unit</span>
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Stok akhir berjalan: {stats.totalStokAkhir} unit
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Rekomendasi Stok Tersisa
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-lg font-bold text-rose-600 dark:text-rose-400">
              {recommendations.length} Item
            </span>
            <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
              ({stats.urgentRecCount} habis/ED · {stats.unaddedCount} belum di form)
            </span>
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Analisis otomatis stok aktif, min. stok & ED &lt; 6 bln
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Total Estimasi Stok
          </div>
          <div className="mt-1.5 text-lg font-bold text-emerald-700 dark:text-emerald-400">
            {stats.totalEstimasi} Unit
          </div>
          <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Proyeksi stok akhir + request bulan {activeOrder?.periodLabel || '-'}
          </div>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-2 dark:border-neutral-800">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('FORM')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'FORM'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Form Request & Rekomendasi Stok
          </button>
          <button
            type="button"
            onClick={() => setTab('DOCUMENT')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'DOCUMENT'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Pratinjau Dokumen Resmi & Lampiran
          </button>
          <button
            type="button"
            onClick={() => setTab('HISTORY')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'HISTORY'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Riwayat Periode & Arsip Request ({orders.length})
          </button>
        </div>

        {canEditOperational && activeOrder && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openMetaModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
            >
              <UserCheck className="h-3.5 w-3.5 text-teal-600" />
              Pejabat TTD & Tanggal
            </button>
            <button
              type="button"
              onClick={() => {
                if (!user) return;
                const count = syncPkkPurchaseStockFromMaster(activeOrder.id, user);
                toast(
                  'Stok Disinkronkan',
                  'success',
                  count > 0
                    ? `${count} item diperbarui mengikuti stok layak pakai terbaru di Master Obat PKK.`
                    : 'Seluruh stok akhir di formulir sudah sesuai Master Obat PKK.'
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
            >
              <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
              Sinkron Stok Master PKK
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: FORM & SMART RECOMMENDATIONS */}
      {tab === 'FORM' && activeOrder && (
        <div className="space-y-6">
          {/* Smart Stock-Based Recommendation Panel */}
          <div className="overflow-hidden rounded-xl border border-amber-200 bg-white shadow-xs dark:border-amber-800/60 dark:bg-neutral-900">
            <div className="flex flex-col gap-3 border-b border-amber-100 bg-gradient-to-r from-amber-50 via-orange-50/60 to-white px-5 py-3.5 dark:border-amber-900/50 dark:from-amber-950/30 dark:via-neutral-900 dark:to-neutral-900 md:flex-row md:items-center md:justify-between">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white shadow-xs">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                      Rekomendasi Item Request Berdasarkan Sisa Stok & Expiry Obat PKK
                    </h2>
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      {recommendations.length} Rekomendasi
                    </span>
                    {unaddedRecommendations.length > 0 && (
                      <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                        {unaddedRecommendations.length} Belum Masuk Form
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                    Sistem memindai Master Obat PKK & Logbook Pemakaian untuk menyarankan item habis (0), stok menipis (≤ Min. Stok), penggantian batch ED &lt; 6 bulan, dan item fast-moving.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEditOperational && unaddedRecommendations.length > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyAllUnadded}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Semua Belum Masuk ({unaddedRecommendations.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRecOpen((v) => !v)}
                  className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  {recOpen ? 'Sembunyikan Panel' : 'Tampilkan Rekomendasi'}
                </button>
              </div>
            </div>

            {recOpen && (
              <div className="space-y-3 p-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['ALL', `Semua (${recommendations.length})`],
                        [
                          'ZERO_STOCK',
                          `Stok Habis / ED (${
                            recommendations.filter((r) => r.reason === 'ZERO_STOCK').length
                          })`,
                        ],
                        [
                          'EXPIRY_REPLACEMENT',
                          `Ganti ED < 6 Bln (${
                            recommendations.filter((r) => r.reason === 'EXPIRY_REPLACEMENT').length
                          })`,
                        ],
                        [
                          'LOW_STOCK',
                          `Stok Menipis (${
                            recommendations.filter((r) => r.reason === 'LOW_STOCK').length
                          })`,
                        ],
                        [
                          'HIGH_USAGE',
                          `Fast-Moving (${
                            recommendations.filter((r) => r.reason === 'HIGH_USAGE').length
                          })`,
                        ],
                      ] as const
                    ).map(([key, lbl]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRecReasonFilter(key)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          recReasonFilter === key
                            ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900'
                            : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                    <input
                      type="text"
                      value={recSearch}
                      onChange={(e) => setRecSearch(e.target.value)}
                      placeholder="Cari obat rekomendasi..."
                      className="w-full rounded-lg border border-neutral-200 bg-neutral-50 py-1.5 pr-3 pl-8 text-xs text-neutral-900 outline-none focus:border-amber-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                    />
                  </div>
                </div>

                {filteredRecommendations.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-neutral-200 py-6 text-center text-xs text-neutral-500 dark:border-neutral-700">
                    Tidak ada item rekomendasi pada filter ini — stok aman!
                  </div>
                ) : (
                  <div className="grid max-h-[340px] grid-cols-1 gap-2.5 overflow-y-auto pr-1 md:grid-cols-2 xl:grid-cols-3">
                    {filteredRecommendations.map((rec) => {
                      const badge = REASON_BADGE[rec.reason];
                      return (
                        <div
                          key={rec.key}
                          className={`flex flex-col justify-between rounded-lg border p-3 transition ${
                            rec.alreadyInOrder
                              ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                              : `${badge.border} bg-white dark:bg-neutral-800/70`
                          }`}
                        >
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                                  {rec.namaBarang}
                                </div>
                                <div className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                                  Kode: {rec.codeObat} · Satuan: {rec.satuan}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${badge.bg} ${badge.border}`}
                              >
                                {badge.label}
                              </span>
                            </div>

                            <p className="mt-2 text-[11px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                              {rec.detailTextId}
                            </p>
                          </div>

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-neutral-100 pt-2 dark:border-neutral-700/60">
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <span className="font-semibold text-neutral-600 dark:text-neutral-400">
                                Sisa: <strong className="text-rose-600">{rec.stokAkhir}</strong>
                              </span>
                              <span className="text-neutral-400">·</span>
                              <label className="flex items-center gap-1 font-semibold text-neutral-700 dark:text-neutral-300">
                                Saran:
                                <input
                                  type="number"
                                  min={1}
                                  disabled={!canEditOperational}
                                  value={getRecQty(rec)}
                                  onChange={(e) =>
                                    setRecQtyDrafts((prev) => ({
                                      ...prev,
                                      [rec.key]: Math.max(1, Number(e.target.value) || 1),
                                    }))
                                  }
                                  className="w-14 rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-center text-xs font-bold text-neutral-900 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-100"
                                />
                              </label>
                            </div>

                            {canEditOperational && (
                              <button
                                type="button"
                                onClick={() => handleApplySingleRec(rec)}
                                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                                  rec.alreadyInOrder
                                    ? 'border border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200'
                                    : 'bg-teal-600 text-white hover:bg-teal-700'
                                }`}
                              >
                                {rec.alreadyInOrder ? (
                                  <>
                                    <CheckCircle2 className="h-3 w-3" />
                                    Di Form ({rec.existingOrderQty}) · Update
                                  </>
                                ) : (
                                  <>
                                    <Plus className="h-3 w-3" />
                                    Tambah
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Interactive Purchase Order Table */}
          <div className="rounded-xl border border-neutral-200 bg-white shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
            <div className="flex flex-col gap-3 border-b border-neutral-200 p-4 dark:border-neutral-800 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Cari nama barang, satuan, keterangan..."
                    className="w-full rounded-lg border border-neutral-200 bg-neutral-50 py-2 pr-3 pl-9 text-xs text-neutral-900 outline-none focus:border-teal-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  />
                </div>
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  Menampilkan <strong>{filteredRows.length}</strong> dari{' '}
                  <strong>{activeOrder.rows.length}</strong> baris pengajuan
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEditOperational && (
                  <button
                    type="button"
                    onClick={openAddRowModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Item Request
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-bold uppercase tracking-wider text-neutral-600 dark:border-neutral-800 dark:bg-neutral-800/60 dark:text-neutral-300">
                    <th className="w-12 px-3 py-3 text-center">No</th>
                    <th className="min-w-[210px] px-3 py-3">Nama Barang & Fungsi Lampiran</th>
                    <th className="w-24 px-3 py-3 text-center">Satuan</th>
                    <th className="w-28 px-3 py-3 text-center">Stok Akhir</th>
                    <th className="w-28 px-3 py-3 text-center">Request</th>
                    <th className="w-32 px-3 py-3 text-center">Total Estimasi Stok</th>
                    <th className="min-w-[200px] px-3 py-3">Keterangan</th>
                    {canEditOperational && <th className="w-24 px-3 py-3 text-center">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEditOperational ? 8 : 7}
                        className="px-4 py-10 text-center text-xs text-neutral-500"
                      >
                        Belum ada item di daftar pembelian ini. Gunakan panel Rekomendasi di atas atau klik &quot;Tambah Item Request&quot;.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => {
                      const totalEst = (row.stokAkhir || 0) + (row.requestQty || 0);
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                        >
                          <td className="px-3 py-2.5 text-center font-semibold text-neutral-500">
                            {row.no}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-neutral-900 dark:text-neutral-100">
                                {row.namaBarang}
                              </span>
                              {row.codeObat && (
                                <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                                  {row.codeObat}
                                </span>
                              )}
                            </div>
                            {row.lampiranFungsi && (
                              <div className="mt-0.5 line-clamp-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                                Lampiran: {row.lampiranFungsi}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center font-semibold text-neutral-700 dark:text-neutral-300">
                            {row.satuan}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            {canEditOperational ? (
                              <input
                                type="number"
                                min={0}
                                value={row.stokAkhir}
                                onChange={(e) =>
                                  handleInlineRowPatch(row, {
                                    stokAkhir: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-20 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1 text-center font-semibold text-neutral-900 outline-none focus:border-teal-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                              />
                            ) : (
                              <span className="font-semibold">{row.stokAkhir}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            {canEditOperational ? (
                              <input
                                type="number"
                                min={0}
                                value={row.requestQty}
                                onChange={(e) =>
                                  handleInlineRowPatch(row, {
                                    requestQty: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-20 rounded-md border border-amber-300 bg-amber-50/70 px-2 py-1 text-center font-bold text-amber-900 outline-none focus:border-teal-600 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                              />
                            ) : (
                              <span className="font-bold text-teal-700 dark:text-teal-400">
                                {row.requestQty}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span className="inline-flex min-w-[3rem] justify-center rounded-md bg-emerald-50 px-2 py-1 font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                              {totalEst}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            {canEditOperational ? (
                              <input
                                type="text"
                                value={row.keterangan}
                                onChange={(e) =>
                                  handleInlineRowPatch(row, { keterangan: e.target.value })
                                }
                                className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-xs text-neutral-700 outline-none hover:border-neutral-200 focus:border-teal-500 focus:bg-white dark:text-neutral-200 dark:focus:bg-neutral-800"
                              />
                            ) : (
                              <span>{row.keterangan}</span>
                            )}
                          </td>
                          {canEditOperational && (
                            <td className="px-3 py-2.5 text-center">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditRowModal(row)}
                                  title="Edit detail & lampiran fungsi"
                                  className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-teal-700 dark:hover:bg-neutral-800"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!user) return;
                                    deletePkkPurchaseRow(activeOrder.id, row.id, user);
                                    toast('Item Dihapus', 'info', `${row.namaBarang} dihapus dari daftar request.`);
                                  }}
                                  title="Hapus baris"
                                  className="rounded-md p-1.5 text-neutral-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {activeOrder.rows.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-neutral-200 bg-neutral-50 font-bold text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800/70 dark:text-neutral-100">
                      <td colSpan={3} className="px-3 py-3 text-right">
                        TOTAL KESELURUHAN ({activeOrder.rows.length} ITEM)
                      </td>
                      <td className="px-3 py-3 text-center">{stats.totalStokAkhir}</td>
                      <td className="px-3 py-3 text-center text-amber-700 dark:text-amber-300">
                        {stats.totalRequestUnits}
                      </td>
                      <td className="px-3 py-3 text-center text-emerald-700 dark:text-emerald-300">
                        {stats.totalEstimasi}
                      </td>
                      <td colSpan={canEditOperational ? 2 : 1} className="px-3 py-3 text-[11px] font-normal text-neutral-500">
                        Pejabat TTD: {activeOrder.approverName} · {activeOrder.doctorName} ·{' '}
                        {activeOrder.paramedicName}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: OFFICIAL DOCUMENT PREVIEW */}
      {tab === 'DOCUMENT' && activeOrder && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-xs dark:border-neutral-800 dark:bg-neutral-900">
            <div className="text-neutral-600 dark:text-neutral-300">
              Pratinjau resmi formulir <strong>{activeOrder.documentNo}</strong> beserta halaman <strong>Lampiran Fungsi Obat</strong> siap ekspor ke PDF / Excel.
            </div>
            <div className="flex flex-wrap gap-2">
              {canEditOperational && (
                <button
                  type="button"
                  onClick={openMetaModal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Ubah Tanggal / Nama TTD
                </button>
              )}
              <button
                type="button"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3 py-1.5 font-semibold text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh PDF Resmi
              </button>
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-neutral-100 p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <PkkPurchaseDocument order={activeOrder} settings={store.settings} />
          </div>
        </div>
      )}

      {/* TAB 3: HISTORY & ARCHIVED REQUESTS */}
      {tab === 'HISTORY' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Period Orders List */}
          <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Daftar Periode Request Obat PKK
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Klik periode untuk membuka formulir atau duplikasi ke bulan berikutnya.
                </p>
              </div>
              {canEditOperational && (
                <button
                  type="button"
                  onClick={() => setNewPeriodOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Buat Periode
                </button>
              )}
            </div>

            <div className="space-y-3">
              {orders.map((ord) => {
                const isSelected = ord.id === activeOrder?.id;
                const reqUnits = ord.rows.reduce((s, r) => s + (r.requestQty || 0), 0);
                return (
                  <div
                    key={ord.id}
                    className={`rounded-xl border p-4 transition ${
                      isSelected
                        ? 'border-teal-500 bg-teal-50/40 dark:border-teal-700 dark:bg-teal-950/20'
                        : 'border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                            {ord.periodLabel}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              STATUS_BADGE[ord.status]
                            }`}
                          >
                            {ord.status}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                          {ord.documentNo} · {ord.rows.length} item · Total Request:{' '}
                          <strong>{reqUnits}</strong> unit
                        </div>
                        {ord.validatedByName && (
                          <div className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                            Divalidasi: {ord.validatedByName} (
                            {formatDateTimeIndo(ord.validatedAt || ord.updatedAt, 'id')})
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOrderId(ord.id);
                            setTab('FORM');
                          }}
                          className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                        >
                          Buka
                        </button>
                        {canEditOperational && (
                          <button
                            type="button"
                            onClick={() => {
                              setNewPeriodForm({
                                period: getNextPeriod(ord.period),
                                sourceMode: 'COPY_PREV',
                                copyFromOrderId: ord.id,
                              });
                              setNewPeriodOpen(true);
                            }}
                            title="Salin ke bulan berikutnya"
                            className="rounded-lg border border-neutral-300 bg-white p-1.5 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canEditOperational && orders.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!user) return;
                              const res = deletePkkPurchasePeriod(ord.id, user);
                              if (!res.ok) {
                                toast('Tidak Dapat Menghapus', 'warning', res.error || '');
                              } else {
                                toast('Periode Dihapus', 'info', `${ord.documentNo} telah dihapus.`);
                              }
                            }}
                            title="Hapus periode"
                            className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-600 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Archived PDF Documents for PKK Purchase Orders */}
          <div className="rounded-xl border border-neutral-200 bg-white p-5 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  Arsip Dokumen Request Obat PKK
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Pemindahan dilakukan manual oleh Admin / Super Admin atau upload scan TTD basah.
                </p>
              </div>
              {canEditOperational && (
                <button
                  type="button"
                  onClick={() => setUploadDocOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload Scan PDF
                </button>
              )}
            </div>

            {pkkPurchaseDocs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 py-10 text-center dark:border-neutral-700">
                <Paperclip className="mx-auto h-7 w-7 text-neutral-400" />
                <p className="mt-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Belum ada dokumen Request Obat PKK yang dipindahkan ke Arsip.
                </p>
                <p className="mt-1 text-[11px] text-neutral-500">
                  Klik tombol &quot;Pindahkan ke Arsip&quot; di kanan atas setelah request selesai diperiksa.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {pkkPurchaseDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100 dark:bg-neutral-800">
                        {renderDocumentIcon(doc)}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-neutral-900 dark:text-neutral-100">
                          {doc.title}
                        </div>
                        <div className="truncate text-[11px] text-neutral-500">
                          {doc.fileName} · {formatFileSize(doc.fileSize)} · {doc.uploadedByName}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPreviewDoc(doc)}
                        className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                        title="Lihat pratinjau"
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadSystemDocument(doc)}
                        className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                        title="Unduh berkas"
                      >
                        <Download className="h-4 w-4" />
                      </button>
                      {canEditOperational && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!user) return;
                            deleteDocument(doc.id, user);
                            toast('Arsip Dihapus', 'info', `${doc.title} dihapus dari arsip.`);
                          }}
                          className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Hapus arsip"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: Create New Period */}
      {newPeriodOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                Buat Periode Request Obat PKK Baru
              </h3>
              <button
                type="button"
                onClick={() => setNewPeriodOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePeriod} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Periode Bulan (YYYY-MM)
                </label>
                <input
                  type="month"
                  required
                  value={newPeriodForm.period}
                  onChange={(e) => setNewPeriodForm((p) => ({ ...p, period: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
                <p className="mt-1 text-[11px] text-neutral-500">
                  Label dokumen: PERIODE BULAN{' '}
                  {(/^\d{4}-\d{2}$/.test(newPeriodForm.period)
                    ? formatPeriodLong(newPeriodForm.period, 'id')
                    : '-'
                  ).toUpperCase()}
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Metode Pengisian Awal
                </label>
                <div className="space-y-2 text-xs">
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-neutral-200 p-2.5 dark:border-neutral-700">
                    <input
                      type="radio"
                      name="sourceMode"
                      checked={newPeriodForm.sourceMode === 'RECOMMENDATIONS'}
                      onChange={() =>
                        setNewPeriodForm((p) => ({ ...p, sourceMode: 'RECOMMENDATIONS' }))
                      }
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                        Isi Otomatis dari Rekomendasi Sisa Stok & ED
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        Otomatis memasukkan item habis, menipis, & ED &lt; 6 bln beserta saran Qty.
                      </div>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-neutral-200 p-2.5 dark:border-neutral-700">
                    <input
                      type="radio"
                      name="sourceMode"
                      checked={newPeriodForm.sourceMode === 'COPY_PREV'}
                      onChange={() => setNewPeriodForm((p) => ({ ...p, sourceMode: 'COPY_PREV' }))}
                      className="mt-0.5"
                    />
                    <div className="flex-1">
                      <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                        Salin Daftar Item dari Periode Sebelumnya
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        Menyalin item lalu menyinkronkan Stok Akhir terbaru dari Master PKK.
                      </div>
                      {newPeriodForm.sourceMode === 'COPY_PREV' && (
                        <select
                          value={newPeriodForm.copyFromOrderId}
                          onChange={(e) =>
                            setNewPeriodForm((p) => ({ ...p, copyFromOrderId: e.target.value }))
                          }
                          className="mt-2 w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs dark:border-neutral-600 dark:bg-neutral-800"
                        >
                          {orders.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.periodLabel} ({o.rows.length} item)
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-neutral-200 p-2.5 dark:border-neutral-700">
                    <input
                      type="radio"
                      name="sourceMode"
                      checked={newPeriodForm.sourceMode === 'EMPTY'}
                      onChange={() => setNewPeriodForm((p) => ({ ...p, sourceMode: 'EMPTY' }))}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                        Formulir Kosong (Input Manual)
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewPeriodOpen(false)}
                  className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  Buat Dokumen Periode
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Add / Edit Purchase Row */}
      {rowModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                {editingRowId ? 'Edit Item Request Obat / Alkes PKK' : 'Tambah Item Request Obat PKK'}
              </h3>
              <button
                type="button"
                onClick={() => setRowModalOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRowModal} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Pilih dari Master Obat PKK (Opsional — isi otomatis)
                </label>
                <select
                  value={rowForm.medicineId}
                  onChange={(e) => handleSelectMasterMedInModal(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                >
                  <option value="">-- Input Manual / Pilih Obat Master --</option>
                  {activeMedicinesMaster.map((m) => (
                    <option key={m.id} value={m.id}>
                      [{m.codeObat}] {m.namaObat} — Sisa {m.currentStock} {m.uom}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Nama Barang / Obat / Alkes *
                  </label>
                  <input
                    type="text"
                    required
                    value={rowForm.namaBarang}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRowForm((p) => ({
                        ...p,
                        namaBarang: val,
                        lampiranFungsi: editingRowId
                          ? p.lampiranFungsi
                          : resolvePkkFunctionDescription(val),
                      }));
                    }}
                    placeholder="Contoh: CATAFLAM 50 mg"
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Satuan *
                  </label>
                  <input
                    type="text"
                    required
                    value={rowForm.satuan}
                    onChange={(e) => setRowForm((p) => ({ ...p, satuan: e.target.value }))}
                    placeholder="PCS / BOX / TUBE"
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs uppercase text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Stok Akhir
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={rowForm.stokAkhir}
                    onChange={(e) =>
                      setRowForm((p) => ({ ...p, stokAkhir: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Qty Request *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={rowForm.requestQty}
                    onChange={(e) =>
                      setRowForm((p) => ({ ...p, requestQty: Math.max(0, Number(e.target.value) || 0) }))
                    }
                    className="w-full rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    Estimasi Stok
                  </label>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {rowForm.stokAkhir + rowForm.requestQty}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Keterangan
                </label>
                <input
                  type="text"
                  value={rowForm.keterangan}
                  onChange={(e) => setRowForm((p) => ({ ...p, keterangan: e.target.value }))}
                  placeholder="Untuk stok bulanan obat PKK / Untuk stok P3K PKK dan Departemen"
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Lampiran (Penjelasan Fungsi Klinis / Medis)
                </label>
                <textarea
                  rows={3}
                  value={rowForm.lampiranFungsi}
                  onChange={(e) => setRowForm((p) => ({ ...p, lampiranFungsi: e.target.value }))}
                  placeholder="Penjelasan indikasi/kegunaan obat atau alat medis untuk lampiran formulir..."
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRowModalOpen(false)}
                  className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  {editingRowId ? 'Simpan Perubahan' : 'Tambahkan ke Daftar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Metadata & Pejabat Tanda Tangan */}
      {metaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                Pengaturan Tanggal & Pejabat TTD Request Obat PKK
              </h3>
              <button
                type="button"
                onClick={() => setMetaModalOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMeta} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Nomor Dokumen</label>
                  <input
                    type="text"
                    required
                    value={metaForm.documentNo}
                    onChange={(e) => setMetaForm((p) => ({ ...p, documentNo: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Tempat & Tanggal TTD</label>
                  <input
                    type="text"
                    required
                    value={metaForm.placeDateText}
                    onChange={(e) => setMetaForm((p) => ({ ...p, placeDateText: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Nama Menyetujui</label>
                  <input
                    type="text"
                    required
                    value={metaForm.approverName}
                    onChange={(e) => setMetaForm((p) => ({ ...p, approverName: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Jabatan Menyetujui</label>
                  <input
                    type="text"
                    required
                    value={metaForm.approverTitle}
                    onChange={(e) => setMetaForm((p) => ({ ...p, approverTitle: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Nama Dokter (Mengetahui 1)</label>
                  <input
                    type="text"
                    required
                    value={metaForm.doctorName}
                    onChange={(e) => setMetaForm((p) => ({ ...p, doctorName: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Jabatan Dokter</label>
                  <input
                    type="text"
                    required
                    value={metaForm.doctorTitle}
                    onChange={(e) => setMetaForm((p) => ({ ...p, doctorTitle: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Nama Paramedis / GL (Mengetahui 2)</label>
                  <input
                    type="text"
                    required
                    value={metaForm.paramedicName}
                    onChange={(e) => setMetaForm((p) => ({ ...p, paramedicName: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Jabatan Paramedis / GL</label>
                  <input
                    type="text"
                    required
                    value={metaForm.paramedicTitle}
                    onChange={(e) => setMetaForm((p) => ({ ...p, paramedicTitle: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">Catatan Internal Dokumen</label>
                <textarea
                  rows={2}
                  value={metaForm.note}
                  onChange={(e) => setMetaForm((p) => ({ ...p, note: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMetaModalOpen(false)}
                  className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold dark:border-neutral-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  Simpan Pengaturan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Validate Request Status */}
      {validateModalOpen && activeOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">
                Validasi Request Obat PKK
              </h3>
              <button
                type="button"
                onClick={() => setValidateModalOpen(false)}
                className="rounded-lg p-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitValidation} className="space-y-4">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    Validasi akan mengonfirmasi status dokumen <strong>{activeOrder.documentNo}</strong> ({activeOrder.rows.length} item · {stats.totalRequestUnits} unit). Pemindahan ke <strong>Arsip Dokumen</strong> tetap dilakukan secara manual oleh Admin / Super Admin melalui tombol <strong>&quot;Pindahkan ke Arsip&quot;</strong>.
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">Status Request</label>
                <select
                  value={validateStatus}
                  onChange={(e) => setValidateStatus(e.target.value as PkkPurchaseStatus)}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold dark:border-neutral-700 dark:bg-neutral-800"
                >
                  <option value="DRAFT">DRAFT (Masih Penyusunan)</option>
                  <option value="TERVALIDASI">TERVALIDASI (Siap Pengajuan / Pembelian)</option>
                  <option value="SELESAI">SELESAI (Pengadaan Sudah Selesai / Diterima)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">Catatan Validasi</label>
                <textarea
                  rows={3}
                  value={validateNote}
                  onChange={(e) => setValidateNote(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setValidateModalOpen(false)}
                  className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold dark:border-neutral-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  Simpan Status Validasi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload & Preview Document Modals */}
      <DocumentUploadModal
        open={uploadDocOpen}
        onClose={() => setUploadDocOpen(false)}
        defaultCategory="REQUEST_OBAT_PKK"
        defaultLinkedModule="PKK"
        defaultPeriod={activeOrder?.period || '2026-12'}
      />
      <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  );
};
