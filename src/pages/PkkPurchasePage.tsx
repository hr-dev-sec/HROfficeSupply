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
  Lock,
  Paperclip,
  PenTool,
  Pill,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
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
import { SignatureModal } from '../components/signatures/SignatureModal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import type {
  PkkPurchaseOrderRow,
  PkkPurchaseRequest,
  PkkPurchaseStatus,
  PkkRecommendationReason,
  SignatureGroup,
  SignatureSlot,
  SystemDocument,
} from '../types';
import { buildPkkPurchaseArchiveMeta } from '../utils/autoArchivePdf';
import { exportPkkPurchaseToExcel, exportPkkPurchaseToPdf } from '../utils/exportUtils';
import { formatDateTimeIndo, formatPeriodLong, getNextPeriod } from '../utils/format';
import {
  ensurePkkPurchaseSignatureGroups,
  isPkkOrderSlotReadyToSign,
} from '../utils/pkkAccess';
import { evaluatePkkExpiry } from '../utils/pkkExpiry';
import {
  buildPkkOrderRecommendations,
  resolvePkkFunctionDescription,
  type PkkOrderRecommendation,
} from '../utils/pkkOrderRecommendation';

const REASON_BADGE: Record<
  Exclude<PkkRecommendationReason, 'MANUAL'>,
  { bg: string; border: string; labelId: string; labelEn: string }
> = {
  ZERO_STOCK: {
    bg: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300',
    border: 'border-rose-200 dark:border-rose-800/70',
    labelId: 'Stok Habis / ED',
    labelEn: 'Out of Stock / Exp',
  },
  EXPIRY_REPLACEMENT: {
    bg: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300',
    border: 'border-red-200 dark:border-red-800/70',
    labelId: 'Ganti ED < 6 Bln',
    labelEn: 'Replace Exp < 6 Mo',
  },
  LOW_STOCK: {
    bg: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
    border: 'border-amber-200 dark:border-amber-800/70',
    labelId: 'Stok Menipis (≤ Min)',
    labelEn: 'Low Stock (≤ Min)',
  },
  HIGH_USAGE: {
    bg: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
    border: 'border-sky-200 dark:border-sky-800/70',
    labelId: 'Fast-Moving',
    labelEn: 'Fast-Moving',
  },
};

const STATUS_BADGE: Record<PkkPurchaseStatus, string> = {
  DRAFT: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300',
  TERVALIDASI: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  SELESAI: 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-300',
};

export const PkkPurchasePage: React.FC = () => {
  const { user, canEditOperational, canOperatePkk, isSuperAdmin, verifyPassword } = useAuth();
  const { language, tr } = useLanguage();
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
    signPkkPurchaseSlot,
    resetPkkPurchaseSignatures,
    updateUserSavedSignature,
    archivePkkPurchaseToDocuments,
    deleteDocument,
  } = useSupplyHub();
  const { toast } = useToast();

  const getPurchaseStatusLabel = (status: PkkPurchaseStatus) => {
    if (status === 'DRAFT') return 'DRAFT';
    if (status === 'TERVALIDASI') return tr('TERVALIDASI', 'VALIDATED');
    return tr('SELESAI', 'COMPLETED');
  };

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

  // Documents & signature modal
  const [uploadDocOpen, setUploadDocOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<SystemDocument | null>(null);
  const [signModal, setSignModal] = useState<{
    orderId: string;
    groupId: string;
    groupLabel: string;
    slot: SignatureSlot;
  } | null>(null);

  const canModifyActiveOrder = Boolean(canOperatePkk && (!activeOrder?.locked || isSuperAdmin));

  const activeSignatureGroups = useMemo(() => {
    if (!activeOrder) return [];
    return [...ensurePkkPurchaseSignatureGroups(activeOrder, store.users)].sort(
      (a, b) => a.order - b.order
    );
  }, [activeOrder, store.users]);

  const signatureSummary = useMemo(() => {
    const slots = activeSignatureGroups.flatMap((g) => g.slots);
    const signed = slots.filter((s) => s.status === 'SIGNED').length;
    return { signed, total: slots.length };
  }, [activeSignatureGroups]);

  const canUserSignSlot = (_group: SignatureGroup, slot: SignatureSlot) => {
    if (!user || !activeOrder || activeOrder.locked) return false;
    return isSuperAdmin || slot.allowedUserId === user.id;
  };

  const recommendations = useMemo(() => {
    if (!activeOrder) return [];
    return buildPkkOrderRecommendations(
      store.pkkMedicines || [],
      store.pkkTransactions || [],
      activeOrder.rows,
      activeOrder.period,
      language
    );
  }, [activeOrder, language, store.pkkMedicines, store.pkkTransactions]);

  const filteredRecommendations = useMemo(() => {
    const q = recSearch.trim().toLowerCase();
    return recommendations.filter((rec) => {
      if (recReasonFilter !== 'ALL' && rec.reason !== recReasonFilter) return false;
      if (q) {
        const detail = language === 'en' ? rec.detailTextEn : rec.detailTextId;
        return (
          rec.namaBarang.toLowerCase().includes(q) ||
          rec.codeObat.toLowerCase().includes(q) ||
          detail.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [language, recReasonFilter, recSearch, recommendations]);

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
    if (!user || !canModifyActiveOrder || !activeOrder) return;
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
        rec.alreadyInOrder
          ? tr('Qty Request Diperbarui', 'Request Qty Updated')
          : tr('Ditambahkan ke Request', 'Added to Request'),
        'success',
        `${rec.namaBarang} (${qty} ${rec.satuan})`
      );
    }
  };

  const handleApplyAllUnadded = () => {
    if (!user || !canModifyActiveOrder || !activeOrder) return;
    const targets = unaddedRecommendations;
    if (targets.length === 0) {
      toast(
        tr('Sudah Lengkap', 'Already Complete'),
        'info',
        tr(
          'Semua item rekomendasi stok tersisa sudah masuk ke tabel request.',
          'All remaining-stock recommended items are already in the request table.'
        )
      );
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
      tr('Rekomendasi Diterapkan', 'Recommendations Applied'),
      'success',
      tr(
        `${count} item obat/alkes berdasarkan sisa stok ditambahkan ke Daftar Request.`,
        `${count} medicine/supply items based on remaining stock were added to the Request List.`
      )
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
      keterangan: tr('Untuk stok bulanan obat PKK', 'For monthly PKK medicine stock'),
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
      lampiranFungsi: prev.lampiranFungsi || resolvePkkFunctionDescription(cleanName, language),
    }));
  };

  const handleSaveRowModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canModifyActiveOrder || !activeOrder) return;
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
      toast(
        tr('Gagal Menyimpan Item', 'Failed to Save Item'),
        'warning',
        res.error || tr('Periksa kembali data item.', 'Please check item details again.')
      );
      return;
    }
    setRowModalOpen(false);
    toast(
      editingRowId ? tr('Baris Diperbarui', 'Row Updated') : tr('Item Request Ditambahkan', 'Request Item Added'),
      'success',
      `${rowForm.namaBarang} (${rowForm.requestQty} ${rowForm.satuan})`
    );
  };

  const handleInlineRowPatch = (
    row: PkkPurchaseOrderRow,
    patch: Partial<Pick<PkkPurchaseOrderRow, 'stokAkhir' | 'requestQty' | 'keterangan'>>
  ) => {
    if (!user || !canModifyActiveOrder || !activeOrder) return;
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
    if (!user || !canOperatePkk) return;
    if (!/^\d{4}-\d{2}$/.test(newPeriodForm.period)) {
      toast(
        tr('Format Periode Salah', 'Invalid Period Format'),
        'warning',
        tr('Gunakan format YYYY-MM (misal: 2027-01).', 'Use YYYY-MM format (e.g., 2027-01).')
      );
      return;
    }
    const existing = orders.find((o) => o.period === newPeriodForm.period);
    if (existing) {
      setSelectedOrderId(existing.id);
      setNewPeriodOpen(false);
      toast(
        tr('Periode Sudah Ada', 'Period Already Exists'),
        'info',
        tr(
          `Dialihkan ke dokumen periode ${formatPeriodLong(existing.period, language)}.`,
          `Switched to period document ${formatPeriodLong(existing.period, language)}.`
        )
      );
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
      tr('Periode Request Dibuat', 'Request Period Created'),
      'success',
      tr(
        `${created.documentNo} (${formatPeriodLong(created.period, language)}) siap dilengkapi (${created.rows.length} item).`,
        `${created.documentNo} (${formatPeriodLong(created.period, language)}) ready to complete (${created.rows.length} items).`
      )
    );
  };

  const handleExportExcel = async () => {
    if (!activeOrder) return;
    setExportingExcel(true);
    try {
      await exportPkkPurchaseToExcel(activeOrder);
      const periodName = formatPeriodLong(activeOrder.period, language);
      toast(
        tr('Excel Diekspor', 'Excel Exported'),
        'success',
        tr(
          `Formulir & Lampiran ${periodName} berhasil diunduh.`,
          `Form & Attachment ${periodName} downloaded successfully.`
        )
      );
    } catch (err) {
      toast(
        tr('Gagal Ekspor Excel', 'Excel Export Failed'),
        'error',
        err instanceof Error ? err.message : tr('Terjadi kesalahan.', 'An error occurred.')
      );
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = async () => {
    if (!activeOrder) return;
    setExportingPdf(true);
    try {
      const fileName = await exportPkkPurchaseToPdf(activeOrder, store.settings);
      toast(
        tr('PDF Resmi Diekspor', 'Official PDF Exported'),
        'success',
        tr(`${fileName} berhasil diunduh.`, `${fileName} downloaded successfully.`)
      );
    } catch (err) {
      toast(
        tr('Gagal Ekspor PDF', 'PDF Export Failed'),
        'error',
        err instanceof Error ? err.message : tr('Terjadi kesalahan.', 'An error occurred.')
      );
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
        toast(
          tr('Gagal Memindahkan ke Arsip', 'Failed to Move to Archive'),
          'warning',
          res.error || tr('Terjadi kesalahan.', 'An error occurred.')
        );
        return;
      }
      toast(
        tr('Berhasil Dipindahkan ke Arsip Dokumen', 'Moved to Document Archive'),
        'success',
        tr(
          `${res.doc?.fileName || activeOrder.documentNo} kini tersimpan di Document Archive.`,
          `${res.doc?.fileName || activeOrder.documentNo} is now saved in Document Archive.`
        )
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
    if (!user || !canModifyActiveOrder || !activeOrder) return;
    updatePkkPurchaseMeta(activeOrder.id, metaForm, user);
    setMetaModalOpen(false);
    toast(
      tr('Pejabat TTD & Header Disimpan', 'Signatories & Header Saved'),
      'success',
      tr(
        'Perubahan langsung diterapkan ke pratinjau & PDF.',
        'Changes immediately applied to preview & PDF.'
      )
    );
  };

  const handleOpenValidateModal = () => {
    if (!activeOrder) return;
    setValidateStatus(activeOrder.status === 'DRAFT' ? 'TERVALIDASI' : activeOrder.status);
    setValidateNote(activeOrder.note || '');
    setValidateModalOpen(true);
  };

  const handleSubmitValidation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canOperatePkk || !activeOrder) return;
    const res = validatePkkPurchaseOrder(activeOrder.id, validateStatus, validateNote, user);
    if (!res.ok) {
      toast(
        tr('Validasi Gagal', 'Validation Failed'),
        'warning',
        res.error || tr('Terjadi kesalahan.', 'An error occurred.')
      );
      return;
    }
    setValidateModalOpen(false);
    const periodName = formatPeriodLong(activeOrder.period, language);
    toast(
      `${tr('Status Request', 'Request Status')}: ${getPurchaseStatusLabel(validateStatus)}`,
      'success',
      tr(
        `${activeOrder.documentNo} (${periodName}) telah diperbarui. Anda dapat memindahkannya ke Arsip Dokumen secara manual kapan saja.`,
        `${activeOrder.documentNo} (${periodName}) has been updated. You can move it to Document Archive manually anytime.`
      )
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col gap-4 rounded-xl border border-neutral-200 bg-white p-4 sm:p-5 shadow-xs dark:border-neutral-800 dark:bg-neutral-900 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 dark:bg-teal-950/50 dark:text-teal-300">
              <Pill className="h-3.5 w-3.5" />
              {tr('Klinik PKK · Pemesanan Obat & Alat Medis', 'PKK Clinic · Medicine & Medical Supply Orders')}
            </span>
            {activeOrder && (
              <span
                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold uppercase ${
                  STATUS_BADGE[activeOrder.status]
                }`}
              >
                {getPurchaseStatusLabel(activeOrder.status)}
              </span>
            )}
            {activeArchiveDoc && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                {tr('Sudah di Arsip Dokumen', 'Saved in Document Archive')}
              </span>
            )}
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
            {tr('Request / Daftar Pembelian Obat PKK', 'PKK Medicine Purchase Request List')}
          </h1>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            {tr(
              'Pengajuan pengadaan obat & alkes Klinik PKK terhubung langsung dengan sisa stok & status expired Master Obat PKK.',
              'PKK Clinic medicine & medical supply procurement requests linked directly to remaining stock & expiry status in Master PKK Medicines.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Picker */}
          <div className="flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 dark:border-neutral-700 dark:bg-neutral-800">
            <span className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
              {tr('Periode:', 'Period:')}
            </span>
            <select
              value={activeOrder?.id || ''}
              onChange={(e) => setSelectedOrderId(e.target.value)}
              className="bg-transparent text-xs font-bold text-neutral-900 outline-none dark:text-neutral-100"
            >
              {orders.map((o) => (
                <option key={o.id} value={o.id} className="dark:bg-neutral-900">
                  {formatPeriodLong(o.period, language)} ({o.documentNo})
                </option>
              ))}
            </select>
          </div>

          {canOperatePkk && (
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
              {tr('Periode Baru', 'New Period')}
            </button>
          )}

          <button
            type="button"
            disabled={exportingExcel || !activeOrder}
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            {exportingExcel ? tr('Menyiapkan...', 'Preparing...') : 'Excel (.xlsx)'}
          </button>

          <button
            type="button"
            disabled={exportingPdf || !activeOrder}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold text-neutral-800 transition hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
          >
            <Download className="h-3.5 w-3.5 text-rose-600" />
            {exportingPdf ? tr('Mencetak...', 'Printing...') : tr('PDF Resmi', 'Official PDF')}
          </button>

          {canOperatePkk && activeOrder && (
            <button
              type="button"
              onClick={handleOpenValidateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-700"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {tr('Validasi Request', 'Validate Request')}
            </button>
          )}

          {canEditOperational && activeOrder && (
            <button
              type="button"
              disabled={archivingDoc}
              onClick={handleMoveToArchive}
              title={tr(
                'Pindahkan salinan PDF resmi Request Obat PKK ke menu Document Archive (khusus Admin & Super Admin)',
                'Move official PKK Medicine Request PDF copy to Document Archive (Admin & Super Admin only)'
              )}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-50"
            >
              <FolderInput className="h-3.5 w-3.5" />
              {archivingDoc
                ? tr('Mengarsipkan...', 'Archiving...')
                : activeArchiveDoc
                ? tr('Perbarui Arsip PDF', 'Update PDF Archive')
                : tr('Pindahkan ke Arsip', 'Move to Archive')}
            </button>
          )}
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 sm:p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            {tr('Dokumen Periode Aktif', 'Active Period Document')}
          </div>
          <div className="mt-1 sm:mt-1.5 text-base sm:text-lg font-bold text-neutral-900 dark:text-neutral-100 truncate">
            {activeOrder ? formatPeriodLong(activeOrder.period, language) : '-'}
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {activeOrder?.documentNo} · {activeOrder ? getPurchaseStatusLabel(activeOrder.status) : '-'}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 sm:p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            {tr('Total Item & Qty Request', 'Total Items & Request Qty')}
          </div>
          <div className="mt-1 sm:mt-1.5 text-base sm:text-lg font-bold text-teal-700 dark:text-teal-400 tabular-nums">
            {stats.itemCount} {tr('Item', 'Items')}{' '}
            <span className="text-xs sm:text-sm font-semibold text-neutral-500">
              · {stats.totalRequestUnits} {tr('Unit', 'Units')}
            </span>
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400">
            {tr('Stok akhir berjalan:', 'Current closing stock:')} {stats.totalStokAkhir} {tr('unit', 'units')}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 sm:p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            {tr('Rekomendasi Stok Tersisa', 'Remaining-Stock Recommendations')}
          </div>
          <div className="mt-1 sm:mt-1.5 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
            <span className="text-base sm:text-lg font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              {recommendations.length} {tr('Item', 'Items')}
            </span>
            <span className="text-[11px] sm:text-xs font-semibold text-amber-600 dark:text-amber-400">
              ({stats.urgentRecCount} {tr('habis/ED', 'empty/exp')} · {stats.unaddedCount}{' '}
              {tr('belum di form', 'not yet added')})
            </span>
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400">
            {tr(
              'Analisis otomatis stok aktif, min. stok & ED < 6 bln',
              'Auto scan of active stock, min. stock & expiry < 6 mo'
            )}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-3.5 sm:p-4 shadow-xs dark:border-neutral-800 dark:bg-neutral-900">
          <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            {tr('Total Estimasi Stok', 'Total Estimated Stock')}
          </div>
          <div className="mt-1 sm:mt-1.5 text-base sm:text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {stats.totalEstimasi} {tr('Unit', 'Units')}
          </div>
          <div className="mt-1 text-[11px] sm:text-xs text-neutral-500 dark:text-neutral-400">
            {tr('Proyeksi stok akhir + request bulan', 'Projected closing + request for')}{' '}
            {activeOrder ? formatPeriodLong(activeOrder.period, language) : '-'}
          </div>
        </div>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-2 dark:border-neutral-800">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full pb-0.5">
          <button
            type="button"
            onClick={() => setTab('FORM')}
            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'FORM'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {tr('Form Request & Rekomendasi Stok', 'Request Form & Stock Recommendations')}
          </button>
          <button
            type="button"
            onClick={() => setTab('DOCUMENT')}
            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'DOCUMENT'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            {tr('Pratinjau Dokumen Resmi & Lampiran', 'Official Document & Attachment Preview')}
          </button>
          <button
            type="button"
            onClick={() => setTab('HISTORY')}
            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'HISTORY'
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            {tr('Riwayat Periode & Arsip Request', 'Period History & Request Archive')} ({orders.length})
          </button>
        </div>

        {canModifyActiveOrder && activeOrder && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openMetaModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
            >
              <UserCheck className="h-3.5 w-3.5 text-teal-600" />
              {tr('Pejabat TTD & Tanggal', 'Signatories & Date')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!user) return;
                const count = syncPkkPurchaseStockFromMaster(activeOrder.id, user);
                toast(
                  tr('Stok Disinkronkan', 'Stock Synced'),
                  'success',
                  count > 0
                    ? tr(
                        `${count} item diperbarui mengikuti stok layak pakai terbaru di Master Obat PKK.`,
                        `${count} items updated based on latest usable stock in Master PKK Medicines.`
                      )
                    : tr(
                        'Seluruh stok akhir di formulir sudah sesuai Master Obat PKK.',
                        'All closing stocks in the form already match Master PKK Medicines.'
                      )
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
            >
              <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
              {tr('Sinkron Stok Master PKK', 'Sync Master PKK Stock')}
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: FORM & SMART RECOMMENDATIONS */}
      {tab === 'FORM' && activeOrder && (
        <div className="space-y-6">
          {/* 3-Stage Digital Signature Workflow Card */}
          <div className="overflow-hidden rounded-xl border border-teal-200 bg-white shadow-xs dark:border-teal-900/60 dark:bg-neutral-900">
            <div className="flex flex-col gap-3 border-b border-teal-100 bg-gradient-to-r from-teal-50/80 via-emerald-50/40 to-white px-5 py-3.5 dark:border-teal-900/50 dark:from-teal-950/30 dark:via-neutral-900 dark:to-neutral-900 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white shadow-xs">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                      {tr(
                        'Alur Tanda Tangan Digital Request Obat PKK',
                        'PKK Medicine Request Digital Signature Workflow'
                      )}
                    </h2>
                    <span className="rounded-md bg-teal-100 px-2 py-0.5 text-[11px] font-bold text-teal-800 dark:bg-teal-900/60 dark:text-teal-200">
                      {signatureSummary.signed}/{signatureSummary.total} {tr('TTD Lengkap', 'Signed')}
                    </span>
                    {activeOrder.locked && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                        <Lock className="h-3 w-3" />
                        {tr('Terkunci Final', 'Final Locked')}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                    {tr(
                      'Pengesahan berurutan: 1) Paramedis / GL (Niswatul K.) → 2) Dokter Klinik (dr. Farah Shania) → 3) Dept. Manager (Mujibur Rokhman).',
                      'Sequential approval: 1) Paramedic / GL (Niswatul K.) → 2) Clinic Doctor (dr. Farah Shania) → 3) Dept. Manager (Mujibur Rokhman).'
                    )}
                  </p>
                </div>
              </div>

              {signatureSummary.signed > 0 &&
                user &&
                (isSuperAdmin || (!activeOrder.locked && canOperatePkk)) && (
                  <button
                    type="button"
                    onClick={() => {
                      const res = resetPkkPurchaseSignatures(
                        activeOrder.id,
                        tr(
                          'Reset TTD digital dari form Request Obat PKK',
                          'Digital signatures reset from PKK Medicine Request form'
                        ),
                        user
                      );
                      if (!res.ok) {
                        toast(tr('Gagal Reset TTD', 'Reset Failed'), 'warning', res.error || '');
                      } else {
                        toast(
                          tr('Tanda Tangan Direset', 'Signatures Reset'),
                          'info',
                          tr(
                            'Slot TTD digital dikembalikan ke status menunggu.',
                            'Digital signature slots returned to pending.'
                          )
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {tr('Reset TTD', 'Reset Signatures')}
                  </button>
                )}
            </div>

            <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
              {activeSignatureGroups.map((grp, idx) => {
                const slot = grp.slots[0];
                if (!slot) return null;
                const isSigned = slot.status === 'SIGNED';
                const readyByOrder = isPkkOrderSlotReadyToSign(activeSignatureGroups, grp.stage);
                const canSignNow = !isSigned && readyByOrder && canUserSignSlot(grp, slot);

                return (
                  <div
                    key={grp.id}
                    className={`flex flex-col justify-between rounded-xl border p-3.5 transition ${
                      isSigned
                        ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                        : readyByOrder
                        ? 'border-teal-200 bg-teal-50/30 dark:border-teal-900/60 dark:bg-teal-950/10'
                        : 'border-neutral-200 bg-neutral-50/70 dark:border-neutral-800 dark:bg-neutral-800/40'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          {tr('Tahap', 'Stage')} {idx + 1} · {grp.label.replace(/,$/, '')}
                        </span>
                        {isSigned ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {tr('Sah', 'Signed')}
                          </span>
                        ) : readyByOrder ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
                            {tr('Giliran TTD', 'Ready')}
                          </span>
                        ) : (
                          <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300">
                            {tr('Antre', 'Queued')}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex h-14 items-center justify-center rounded-lg border border-dashed border-neutral-200 bg-white px-2 dark:border-neutral-700 dark:bg-neutral-900">
                        {isSigned && slot.signatureImageUrl ? (
                          <img
                            src={slot.signatureImageUrl}
                            alt={slot.name}
                            className="max-h-12 max-w-[140px] object-contain"
                          />
                        ) : isSigned ? (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            ✓ {tr('Tertandatangani Digital', 'Digitally Signed')}
                          </span>
                        ) : (
                          <span className="text-[11px] italic text-neutral-400">
                            {readyByOrder
                              ? tr('Siap ditandatangani', 'Ready for signature')
                              : tr('Menunggu tahap sebelumnya', 'Waiting prior stage')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-neutral-900 dark:text-neutral-100">
                          {slot.name}
                        </div>
                        <div className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                          {slot.jabatan}
                        </div>
                        {slot.signedAt && (
                          <div className="mt-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                            {formatDateTimeIndo(slot.signedAt, language)}
                          </div>
                        )}
                      </div>

                      {canSignNow && (
                        <button
                          type="button"
                          onClick={() =>
                            setSignModal({
                              orderId: activeOrder.id,
                              groupId: grp.id,
                              groupLabel: grp.label,
                              slot,
                            })
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-700"
                        >
                          <PenTool className="h-3 w-3" />
                          {tr('Tanda Tangani', 'Sign')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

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
                      {tr(
                        'Rekomendasi Item Request Berdasarkan Sisa Stok & Expiry Obat PKK',
                        'Recommended Request Items Based on Remaining Stock & Expiry'
                      )}
                    </h2>
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      {recommendations.length} {tr('Rekomendasi', 'Recommendations')}
                    </span>
                    {unaddedRecommendations.length > 0 && (
                      <span className="rounded-md bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                        {unaddedRecommendations.length} {tr('Belum Masuk Form', 'Not Yet in Form')}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400">
                    {tr(
                      'Sistem memindai Master Obat PKK & Logbook Pemakaian untuk menyarankan item habis (0), stok menipis (≤ Min. Stok), penggantian batch ED < 6 bulan, dan item fast-moving.',
                      'The system scans Master PKK Medicines & Usage Logbook to suggest out-of-stock (0), low-stock (≤ Min. Stock), expiring (< 6 mo) batch replacements, and fast-moving items.'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canModifyActiveOrder && unaddedRecommendations.length > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyAllUnadded}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-amber-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {tr('Tambah Semua Belum Masuk', 'Add All Missing')} ({unaddedRecommendations.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRecOpen((v) => !v)}
                  className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  {recOpen
                    ? tr('Sembunyikan Panel', 'Hide Panel')
                    : tr('Tampilkan Rekomendasi', 'Show Recommendations')}
                </button>
              </div>
            </div>

            {recOpen && (
              <div className="space-y-3 p-4">
                <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['ALL', `${tr('Semua', 'All')} (${recommendations.length})`],
                        [
                          'ZERO_STOCK',
                          `${tr('Stok Habis / ED', 'Out of Stock / Exp')} (${
                            recommendations.filter((r) => r.reason === 'ZERO_STOCK').length
                          })`,
                        ],
                        [
                          'EXPIRY_REPLACEMENT',
                          `${tr('Ganti ED < 6 Bln', 'Replace Exp < 6 Mo')} (${
                            recommendations.filter((r) => r.reason === 'EXPIRY_REPLACEMENT').length
                          })`,
                        ],
                        [
                          'LOW_STOCK',
                          `${tr('Stok Menipis', 'Low Stock')} (${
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
                      placeholder={tr('Cari obat rekomendasi...', 'Search recommended medicines...')}
                      className="w-full rounded-lg border border-neutral-200 bg-neutral-50 py-1.5 pr-3 pl-8 text-xs text-neutral-900 outline-none focus:border-amber-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                    />
                  </div>
                </div>

                {filteredRecommendations.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-neutral-200 py-6 text-center text-xs text-neutral-500 dark:border-neutral-700">
                    {tr(
                      'Tidak ada item rekomendasi pada filter ini — stok aman!',
                      'No recommended items in this filter — stock is safe!'
                    )}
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
                                  {tr('Kode:', 'Code:')} {rec.codeObat} · {tr('Satuan:', 'UOM:')} {rec.satuan}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold ${badge.bg} ${badge.border}`}
                              >
                                {language === 'en' ? badge.labelEn : badge.labelId}
                              </span>
                            </div>

                            <p className="mt-2 text-[11px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                              {language === 'en' ? rec.detailTextEn : rec.detailTextId}
                            </p>
                          </div>

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-neutral-100 pt-2 dark:border-neutral-700/60">
                            <div className="flex items-center gap-1.5 text-[11px]">
                              <span className="font-semibold text-neutral-600 dark:text-neutral-400">
                                {tr('Sisa:', 'Stock:')} <strong className="text-rose-600">{rec.stokAkhir}</strong>
                              </span>
                              <span className="text-neutral-400">·</span>
                              <label className="flex items-center gap-1 font-semibold text-neutral-700 dark:text-neutral-300">
                                {tr('Saran:', 'Suggest:')}
                                <input
                                  type="number"
                                  min={1}
                                  disabled={!canModifyActiveOrder}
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

                            {canModifyActiveOrder && (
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
                                    {tr('Di Form', 'In Form')} ({rec.existingOrderQty}) · {tr('Update', 'Update')}
                                  </>
                                ) : (
                                  <>
                                    <Plus className="h-3 w-3" />
                                    {tr('Tambah', 'Add')}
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
                    placeholder={tr(
                      'Cari nama barang, satuan, keterangan...',
                      'Search item name, UOM, remarks...'
                    )}
                    className="w-full rounded-lg border border-neutral-200 bg-neutral-50 py-2 pr-3 pl-9 text-xs text-neutral-900 outline-none focus:border-teal-500 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  />
                </div>
                <div className="text-xs text-neutral-500 dark:text-neutral-400">
                  {tr('Menampilkan', 'Showing')} <strong>{filteredRows.length}</strong> {tr('dari', 'of')}{' '}
                  <strong>{activeOrder.rows.length}</strong> {tr('baris pengajuan', 'request rows')}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canModifyActiveOrder && (
                  <button
                    type="button"
                    onClick={openAddRowModal}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {tr('Tambah Item Request', 'Add Request Item')}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-bold uppercase tracking-wider text-neutral-600 dark:border-neutral-800 dark:bg-neutral-800/60 dark:text-neutral-300">
                    <th className="w-12 px-3 py-3 text-center">No</th>
                    <th className="min-w-[210px] px-3 py-3">
                      {tr('Nama Barang & Fungsi Lampiran', 'Item Name & Clinical Function')}
                    </th>
                    <th className="w-24 px-3 py-3 text-center">{tr('Satuan', 'UOM')}</th>
                    <th className="w-28 px-3 py-3 text-center">{tr('Stok Akhir', 'Closing Stock')}</th>
                    <th className="w-28 px-3 py-3 text-center">Request</th>
                    <th className="w-32 px-3 py-3 text-center">{tr('Total Estimasi Stok', 'Total Est. Stock')}</th>
                    <th className="min-w-[200px] px-3 py-3">{tr('Keterangan', 'Remarks')}</th>
                    {canModifyActiveOrder && <th className="w-24 px-3 py-3 text-center">{tr('Aksi', 'Actions')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canModifyActiveOrder ? 8 : 7}
                        className="px-4 py-10 text-center text-xs text-neutral-500"
                      >
                        {tr(
                          'Belum ada item di daftar pembelian ini. Gunakan panel Rekomendasi di atas atau klik "Tambah Item Request".',
                          'No items in this purchase list yet. Use the Recommendations panel above or click "Add Request Item".'
                        )}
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
                                {tr('Lampiran:', 'Attachment:')} {row.lampiranFungsi}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center font-semibold text-neutral-700 dark:text-neutral-300">
                            {row.satuan}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            {canModifyActiveOrder ? (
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
                            {canModifyActiveOrder ? (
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
                            {canModifyActiveOrder ? (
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
                          {canModifyActiveOrder && (
                            <td className="px-3 py-2.5 text-center">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditRowModal(row)}
                                  title={tr('Edit detail & lampiran fungsi', 'Edit details & clinical attachment')}
                                  className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-teal-700 dark:hover:bg-neutral-800"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!user) return;
                                    deletePkkPurchaseRow(activeOrder.id, row.id, user);
                                    toast(
                                      tr('Item Dihapus', 'Item Deleted'),
                                      'info',
                                      tr(
                                        `${row.namaBarang} dihapus dari daftar request.`,
                                        `${row.namaBarang} removed from request list.`
                                      )
                                    );
                                  }}
                                  title={tr('Hapus baris', 'Delete row')}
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
                        {tr(
                          `TOTAL KESELURUHAN (${activeOrder.rows.length} ITEM)`,
                          `GRAND TOTAL (${activeOrder.rows.length} ITEMS)`
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">{stats.totalStokAkhir}</td>
                      <td className="px-3 py-3 text-center text-amber-700 dark:text-amber-300">
                        {stats.totalRequestUnits}
                      </td>
                      <td className="px-3 py-3 text-center text-emerald-700 dark:text-emerald-300">
                        {stats.totalEstimasi}
                      </td>
                      <td colSpan={canModifyActiveOrder ? 2 : 1} className="px-3 py-3 text-[11px] font-normal text-neutral-500">
                        {tr('Pejabat TTD:', 'Signatories:')} {activeOrder.approverName} · {activeOrder.doctorName} ·{' '}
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
              {tr('Pratinjau resmi formulir', 'Official form preview')}{' '}
              <strong>{activeOrder.documentNo}</strong>{' '}
              {tr('beserta halaman', 'with')}{' '}
              <strong>{tr('Lampiran Fungsi Obat', 'Medicine Function Attachment')}</strong>{' '}
              {tr('siap TTD digital & ekspor ke PDF / Excel.', 'ready for digital signature & PDF / Excel export.')}
            </div>
            <div className="flex flex-wrap gap-2">
              {canModifyActiveOrder && (
                <button
                  type="button"
                  onClick={openMetaModal}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-semibold text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {tr('Ubah Tanggal / Nama TTD', 'Edit Date / Signatories')}
                </button>
              )}
              <button
                type="button"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-3 py-1.5 font-semibold text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900"
              >
                <Download className="h-3.5 w-3.5" />
                {tr('Unduh PDF Resmi', 'Download Official PDF')}
              </button>
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-neutral-100 p-4 dark:border-neutral-800 dark:bg-neutral-950">
            <PkkPurchaseDocument
              order={activeOrder}
              settings={store.settings}
              canSignSlot={canUserSignSlot}
              onSignSlotClick={(group, slot) =>
                setSignModal({
                  orderId: activeOrder.id,
                  groupId: group.id,
                  groupLabel: group.label,
                  slot,
                })
              }
            />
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
                  {tr('Daftar Periode Request Obat PKK', 'PKK Medicine Request Period List')}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {tr(
                    'Klik periode untuk membuka formulir atau duplikasi ke bulan berikutnya.',
                    'Click a period to open its form or duplicate to next month.'
                  )}
                </p>
              </div>
              {canOperatePkk && (
                <button
                  type="button"
                  onClick={() => setNewPeriodOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {tr('Buat Periode', 'Create Period')}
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
                            {formatPeriodLong(ord.period, language)}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              STATUS_BADGE[ord.status]
                            }`}
                          >
                            {getPurchaseStatusLabel(ord.status)}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                          {ord.documentNo} · {ord.rows.length} {tr('item', 'items')} ·{' '}
                          {tr('Total Request:', 'Total Request:')} <strong>{reqUnits}</strong> {tr('unit', 'units')}
                        </div>
                        {ord.validatedByName && (
                          <div className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                            {tr('Divalidasi:', 'Validated:')} {ord.validatedByName} (
                            {formatDateTimeIndo(ord.validatedAt || ord.updatedAt, language)})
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
                          {tr('Buka', 'Open')}
                        </button>
                        {canOperatePkk && (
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
                            title={tr('Salin ke bulan berikutnya', 'Copy to next month')}
                            className="rounded-lg border border-neutral-300 bg-white p-1.5 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canOperatePkk && orders.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!user) return;
                              const res = deletePkkPurchasePeriod(ord.id, user);
                              if (!res.ok) {
                                toast(tr('Tidak Dapat Menghapus', 'Cannot Delete'), 'warning', res.error || '');
                              } else {
                                toast(
                                  tr('Periode Dihapus', 'Period Deleted'),
                                  'info',
                                  tr(`${ord.documentNo} telah dihapus.`, `${ord.documentNo} has been deleted.`)
                                );
                              }
                            }}
                            title={tr('Hapus periode', 'Delete period')}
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
                  {tr('Arsip Dokumen Request Obat PKK', 'Archived PKK Medicine Requests')}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {tr(
                    'Pemindahan dilakukan manual oleh Admin / Super Admin atau upload scan TTD basah.',
                    'Moved manually by Admin / Super Admin or via wet-signed scan upload.'
                  )}
                </p>
              </div>
              {canOperatePkk && (
                <button
                  type="button"
                  onClick={() => setUploadDocOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {tr('Upload Scan PDF', 'Upload Scanned PDF')}
                </button>
              )}
            </div>

            {pkkPurchaseDocs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 py-10 text-center dark:border-neutral-700">
                <Paperclip className="mx-auto h-7 w-7 text-neutral-400" />
                <p className="mt-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  {tr(
                    'Belum ada dokumen Request Obat PKK yang dipindahkan ke Arsip.',
                    'No PKK Medicine Request documents moved to Archive yet.'
                  )}
                </p>
                <p className="mt-1 text-[11px] text-neutral-500">
                  {tr(
                    'Klik tombol "Pindahkan ke Arsip" di kanan atas setelah request selesai diperiksa.',
                    'Click "Move to Archive" at top right once the request is verified.'
                  )}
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
                        title={tr('Lihat pratinjau', 'Preview document')}
                      >
                        <Eye className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadSystemDocument(doc)}
                        className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                        title={tr('Unduh berkas', 'Download file')}
                      >
                        <Download className="h-4 w-4" />
                      </button>
                      {canEditOperational && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!user) return;
                            deleteDocument(doc.id, user);
                            toast(
                              tr('Arsip Dihapus', 'Archive Deleted'),
                              'info',
                              tr(`${doc.title} dihapus dari arsip.`, `${doc.title} removed from archive.`)
                            );
                          }}
                          className="rounded-md p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title={tr('Hapus arsip', 'Delete archive')}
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
                {tr('Buat Periode Request Obat PKK Baru', 'Create New PKK Medicine Request Period')}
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
                  {tr('Periode Bulan (YYYY-MM)', 'Month Period (YYYY-MM)')}
                </label>
                <input
                  type="month"
                  required
                  value={newPeriodForm.period}
                  onChange={(e) => setNewPeriodForm((p) => ({ ...p, period: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
                <p className="mt-1 text-[11px] text-neutral-500">
                  {tr('Label dokumen: PERIODE BULAN', 'Document label: PERIOD')}{' '}
                  {(/^\d{4}-\d{2}$/.test(newPeriodForm.period)
                    ? formatPeriodLong(newPeriodForm.period, language)
                    : '-'
                  ).toUpperCase()}
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  {tr('Metode Pengisian Awal', 'Initial Fill Method')}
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
                        {tr(
                          'Isi Otomatis dari Rekomendasi Sisa Stok & ED',
                          'Auto-Fill from Remaining Stock & Expiry Recommendations'
                        )}
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        {tr(
                          'Otomatis memasukkan item habis, menipis, & ED < 6 bln beserta saran Qty.',
                          'Automatically includes empty, low-stock & expiring (< 6 mo) items with suggested qty.'
                        )}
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
                        {tr(
                          'Salin Daftar Item dari Periode Sebelumnya',
                          'Copy Item List from Previous Period'
                        )}
                      </div>
                      <div className="text-[11px] text-neutral-500">
                        {tr(
                          'Menyalin item lalu menyinkronkan Stok Akhir terbaru dari Master PKK.',
                          'Copies items and syncs latest Closing Stock from Master PKK.'
                        )}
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
                              {formatPeriodLong(o.period, language)} ({o.rows.length} {tr('item', 'items')})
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
                        {tr('Formulir Kosong (Input Manual)', 'Blank Form (Manual Entry)')}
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
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  {tr('Buat Dokumen Periode', 'Create Period Document')}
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
                {editingRowId
                  ? tr('Edit Item Request Obat / Alkes PKK', 'Edit PKK Medicine / Supply Request Item')
                  : tr('Tambah Item Request Obat PKK', 'Add PKK Medicine Request Item')}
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
                  {tr(
                    'Pilih dari Master Obat PKK (Opsional — isi otomatis)',
                    'Select from Master PKK Medicines (Optional — auto-fill)'
                  )}
                </label>
                <select
                  value={rowForm.medicineId}
                  onChange={(e) => handleSelectMasterMedInModal(e.target.value)}
                  className="w-full rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                >
                  <option value="">
                    {tr('-- Input Manual / Pilih Obat Master --', '-- Manual Input / Select Master Medicine --')}
                  </option>
                  {activeMedicinesMaster.map((m) => (
                    <option key={m.id} value={m.id}>
                      [{m.codeObat}] {m.namaObat} — {tr('Sisa', 'Stock')} {m.currentStock} {m.uom}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    {tr('Nama Barang / Obat / Alkes *', 'Item / Medicine / Supply Name *')}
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
                          : resolvePkkFunctionDescription(val, language),
                      }));
                    }}
                    placeholder={tr('Contoh: CATAFLAM 50 mg', 'e.g., CATAFLAM 50 mg')}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    {tr('Satuan *', 'UOM *')}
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    {tr('Stok Akhir', 'Closing Stock')}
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
                    {tr('Qty Request *', 'Request Qty *')}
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
                    {tr('Estimasi Stok', 'Est. Stock')}
                  </label>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-center text-xs font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {rowForm.stokAkhir + rowForm.requestQty}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  {tr('Keterangan', 'Remarks')}
                </label>
                <input
                  type="text"
                  value={rowForm.keterangan}
                  onChange={(e) => setRowForm((p) => ({ ...p, keterangan: e.target.value }))}
                  placeholder={tr(
                    'Untuk stok bulanan obat PKK / Untuk stok P3K PKK dan Departemen',
                    'For monthly PKK medicine stock / For PKK clinic & dept first aid'
                  )}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  {tr(
                    'Lampiran (Penjelasan Fungsi Klinis / Medis)',
                    'Attachment (Clinical / Medical Function Description)'
                  )}
                </label>
                <textarea
                  rows={3}
                  value={rowForm.lampiranFungsi}
                  onChange={(e) => setRowForm((p) => ({ ...p, lampiranFungsi: e.target.value }))}
                  placeholder={tr(
                    'Penjelasan indikasi/kegunaan obat atau alat medis untuk lampiran formulir...',
                    'Clinical indication or usage explanation for form attachment...'
                  )}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRowModalOpen(false)}
                  className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 dark:border-neutral-700 dark:text-neutral-300"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  {editingRowId
                    ? tr('Simpan Perubahan', 'Save Changes')
                    : tr('Tambahkan ke Daftar', 'Add to List')}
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
                {tr(
                  'Pengaturan Tanggal & Pejabat TTD Request Obat PKK',
                  'PKK Medicine Request Date & Signatory Settings'
                )}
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
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Nomor Dokumen', 'Document Number')}
                  </label>
                  <input
                    type="text"
                    required
                    value={metaForm.documentNo}
                    onChange={(e) => setMetaForm((p) => ({ ...p, documentNo: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Tempat & Tanggal TTD', 'Place & Signature Date')}
                  </label>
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
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Nama Menyetujui', 'Approver Name')}
                  </label>
                  <input
                    type="text"
                    required
                    value={metaForm.approverName}
                    onChange={(e) => setMetaForm((p) => ({ ...p, approverName: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Jabatan Menyetujui', 'Approver Title')}
                  </label>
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
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Nama Dokter (Mengetahui 1)', 'Doctor Name (Acknowledged 1)')}
                  </label>
                  <input
                    type="text"
                    required
                    value={metaForm.doctorName}
                    onChange={(e) => setMetaForm((p) => ({ ...p, doctorName: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Jabatan Dokter', 'Doctor Title')}
                  </label>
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
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Nama Paramedis / GL (Mengetahui 2)', 'Paramedic / GL Name (Acknowledged 2)')}
                  </label>
                  <input
                    type="text"
                    required
                    value={metaForm.paramedicName}
                    onChange={(e) => setMetaForm((p) => ({ ...p, paramedicName: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs dark:border-neutral-700 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">
                    {tr('Jabatan Paramedis / GL', 'Paramedic / GL Title')}
                  </label>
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
                <label className="mb-1 block text-xs font-semibold">
                  {tr('Catatan Internal Dokumen', 'Internal Document Notes')}
                </label>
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
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  {tr('Simpan Pengaturan', 'Save Settings')}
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
                {tr('Validasi Request Obat PKK', 'Validate PKK Medicine Request')}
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
                    {tr(
                      'Validasi akan mengonfirmasi status dokumen',
                      'Validation will confirm document status'
                    )}{' '}
                    <strong>{activeOrder.documentNo}</strong> ({activeOrder.rows.length}{' '}
                    {tr('item', 'items')} · {stats.totalRequestUnits} {tr('unit', 'units')}).{' '}
                    {tr('Pemindahan ke', 'Moving to')}{' '}
                    <strong>{tr('Arsip Dokumen', 'Document Archive')}</strong>{' '}
                    {tr(
                      'tetap dilakukan secara manual oleh Admin / Super Admin melalui tombol',
                      'remains a manual action for Admin / Super Admin via the button'
                    )}{' '}
                    <strong>&quot;{tr('Pindahkan ke Arsip', 'Move to Archive')}&quot;</strong>.
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {tr('Status Request', 'Request Status')}
                </label>
                <select
                  value={validateStatus}
                  onChange={(e) => setValidateStatus(e.target.value as PkkPurchaseStatus)}
                  className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-semibold dark:border-neutral-700 dark:bg-neutral-800"
                >
                  <option value="DRAFT">
                    {tr('DRAFT (Masih Penyusunan)', 'DRAFT (In Preparation)')}
                  </option>
                  <option value="TERVALIDASI">
                    {tr('TERVALIDASI (Siap Pengajuan / Pembelian)', 'VALIDATED (Ready for Submission / Purchase)')}
                  </option>
                  <option value="SELESAI">
                    {tr('SELESAI (Pengadaan Sudah Selesai / Diterima)', 'COMPLETED (Procurement Completed / Received)')}
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold">
                  {tr('Catatan Validasi', 'Validation Notes')}
                </label>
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
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  {tr('Simpan Status Validasi', 'Save Validation Status')}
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

      {/* Digital Signature Modal */}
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
              const res = signPkkPurchaseSlot(
                signModal.orderId,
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
                  tr('Request Obat PKK Resmi Lengkap 3/3 TTD', 'PKK Request Fully Signed (3/3)'),
                  'success',
                  tr(
                    'Seluruh kewenangan tanda tangan digital telah lengkap dan status diperbarui ke TERVALIDASI.',
                    'All digital signature approvals are complete and status is updated to VALIDATED.'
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
