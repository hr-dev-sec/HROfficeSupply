import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { isSuperAdminJobTitle, useSupplyHub } from '../context/SupplyHubContext';
import { useToast } from '../context/ToastContext';
import {
  getHrJobTitles,
  getHrSections,
  HR_JOB_TITLES,
  HR_SECTIONS,
  type HrEmployee,
  type HrSection,
  type ItemRequest,
  type RequestItemType,
} from '../types';
import { formatDateIndo, formatDateTimeIndo } from '../utils/format';
import { getPkkOnlyRequestLines, hasPkkItemsInRequest } from '../utils/pkkAccess';
import { evaluatePkkExpiry } from '../utils/pkkExpiry';

type ActiveTab = 'APPROVAL' | 'EMPLOYEES';

const EMP_PRESET_PAGE_SIZES = [8, 12, 20, 50] as const;
const EMP_PAGE_SIZE_STORAGE_KEY = 'hr_supplyhub_employees_page_size';

function loadSavedEmpPageSize(): number {
  try {
    const raw = window.localStorage.getItem(EMP_PAGE_SIZE_STORAGE_KEY);
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 200) {
      return Math.floor(parsed);
    }
  } catch {
    // Ignore storage errors
  }
  return 8;
}

interface WalkinLine {
  itemId: string;
  itemName: string;
  jenis: RequestItemType;
  uom: string;
  qty: number;
}

export const RequestsPage: React.FC = () => {
  const { user, canEditOperational, canApproveSM, isPkkOnly } = useAuth();
  const { language, tr } = useLanguage();
  const {
    store,
    upsertEmployee,
    deleteEmployee,
    importEmployeesBatch,
    createItemRequest,
    updateItemRequest,
    deleteItemRequest,
    updateHrOrgOptions,
    processItemRequest,
  } = useSupplyHub();
  const { toast } = useToast();
  const navigate = useNavigate();

  const canManage = canEditOperational || canApproveSM;
  const canApproveRequests = canManage || isPkkOnly;

  const [activeTab, setActiveTab] = useState<ActiveTab>('APPROVAL');

  // Approval Queue filters
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK'>('ALL');
  const [sectionFilter, setSectionFilter] = useState<'ALL' | HrSection>('ALL');
  const [reqSearch, setReqSearch] = useState('');

  // Rejection modal state
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Walk-in / Admin Input Request modal
  const [showWalkinModal, setShowWalkinModal] = useState(false);
  const [walkinEmpId, setWalkinEmpId] = useState('');
  const [walkinItemId, setWalkinItemId] = useState('');
  const [walkinQty, setWalkinQty] = useState(1);
  const [walkinLines, setWalkinLines] = useState<WalkinLine[]>([]);
  const [walkinNote, setWalkinNote] = useState('');
  const [walkinAutoApprove, setWalkinAutoApprove] = useState(true);

  // Employee DB filters, pagination & modal
  const [empSearch, setEmpSearch] = useState('');
  const [empSectionFilter, setEmpSectionFilter] = useState<'ALL' | HrSection>('ALL');
  const [empPageSize, setEmpPageSize] = useState<number>(() => loadSavedEmpPageSize());
  const [isEmpCustomSize, setIsEmpCustomSize] = useState<boolean>(
    () => !EMP_PRESET_PAGE_SIZES.includes(loadSavedEmpPageSize() as (typeof EMP_PRESET_PAGE_SIZES)[number])
  );
  const [empCustomSizeDraft, setEmpCustomSizeDraft] = useState<string>(() => String(loadSavedEmpPageSize()));
  const [empCurrentPage, setEmpCurrentPage] = useState(1);
  const [empModal, setEmpModal] = useState<{
    id?: string;
    nik: string;
    name: string;
    section: HrSection;
    jabatan: string;
    active: boolean;
  } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  // Edit & Delete Request modals (Antrean Approval Management)
  const [editReqModal, setEditReqModal] = useState<{
    id: string;
    status: ItemRequest['status'];
    employeeId: string;
    requesterNik: string;
    requesterName: string;
    requesterSection: string;
    requestDate: string;
    note: string;
    rejectionNote: string;
    reopenToPending: boolean;
    items: ItemRequest['items'];
  } | null>(null);
  const [editReqAddItemId, setEditReqAddItemId] = useState('');
  const [editReqAddQty, setEditReqAddQty] = useState(1);
  const [deleteReqTarget, setDeleteReqTarget] = useState<ItemRequest | null>(null);

  // Master Seksi & Jabatan HR modal
  const [orgOptionsModal, setOrgOptionsModal] = useState<{
    tab: 'SECTIONS' | 'TITLES';
    sections: Array<{ key: string; original?: string; value: string }>;
    titles: Array<{ key: string; original?: string; value: string }>;
    newInput: string;
    editingKey: string | null;
    editingDraft: string;
  } | null>(null);

  const hrSections = useMemo(() => getHrSections(store.masterData), [store.masterData]);
  const hrJobTitles = useMemo(() => getHrJobTitles(store.masterData), [store.masterData]);

  // Reset filter seksi jika seksi aktif dihapus/diubah
  useEffect(() => {
    if (sectionFilter !== 'ALL' && !hrSections.includes(sectionFilter)) {
      setSectionFilter('ALL');
    }
    if (empSectionFilter !== 'ALL' && !hrSections.includes(empSectionFilter)) {
      setEmpSectionFilter('ALL');
    }
  }, [empSectionFilter, hrSections, sectionFilter]);

  const employees = store.employees || [];
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.active).sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [employees]
  );

  const pkkMedIds = useMemo(
    () => new Set((store.pkkMedicines || []).map((m) => m.id)),
    [store.pkkMedicines]
  );

  const itemMap = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        itemName: string;
        jenis: RequestItemType;
        uom: string;
        currentStock: number;
        archived: boolean;
        isExpired?: boolean;
      }
    >();
    for (const it of store.items) {
      map.set(it.id, {
        id: it.id,
        itemName: it.itemName,
        jenis: it.jenis,
        uom: it.uom,
        currentStock: it.currentStock,
        archived: it.archived,
      });
    }
    for (const med of store.pkkMedicines || []) {
      map.set(med.id, {
        id: med.id,
        itemName: med.namaObat,
        jenis: 'OBAT_PKK',
        uom: med.uom,
        currentStock: med.currentStock,
        archived: med.archived,
        isExpired: evaluatePkkExpiry(med.expiredDate).level === 'EXPIRED',
      });
    }
    return map;
  }, [store.items, store.pkkMedicines]);

  const scopedRequests = useMemo(
    () =>
      isPkkOnly
        ? store.itemRequests.filter((r) => hasPkkItemsInRequest(r, pkkMedIds))
        : store.itemRequests,
    [isPkkOnly, pkkMedIds, store.itemRequests]
  );

  const stats = useMemo(() => {
    const menunggu = scopedRequests.filter((r) => r.status === 'MENUNGGU').length;
    const disetujui = scopedRequests.filter((r) => r.status === 'DISETUJUI').length;
    const ditolak = scopedRequests.filter((r) => r.status === 'DITOLAK').length;
    const sectionCounts = hrSections.map((sec) => ({
      section: sec,
      shortLabel:
        sec === 'Department Manager'
          ? 'DM'
          : sec === 'HR Development'
          ? 'HR Dev'
          : sec === 'Administration & Operation'
          ? 'Adm & Ops'
          : sec.length > 14
          ? `${sec.slice(0, 12)}…`
          : sec,
      count: activeEmployees.filter((e) => e.section === sec).length,
    }));
    return { menunggu, disetujui, ditolak, sectionCounts };
  }, [activeEmployees, hrSections, scopedRequests]);

  const filteredRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return scopedRequests.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (sectionFilter !== 'ALL' && r.requesterSection !== sectionFilter) return false;
      if (!q) return true;
      const visibleItems = isPkkOnly ? getPkkOnlyRequestLines(r, pkkMedIds) : r.items;
      return (
        r.requesterName.toLowerCase().includes(q) ||
        (r.requesterNik || '').toLowerCase().includes(q) ||
        r.requesterSection.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q) ||
        visibleItems.some((it) => it.itemName.toLowerCase().includes(q))
      );
    });
  }, [isPkkOnly, pkkMedIds, reqSearch, scopedRequests, sectionFilter, statusFilter]);

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return [...employees]
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
      .filter((e) => {
        if (empSectionFilter !== 'ALL' && e.section !== empSectionFilter) return false;
        if (!q) return true;
        return (
          e.name.toLowerCase().includes(q) ||
          e.nik.toLowerCase().includes(q) ||
          e.jabatan.toLowerCase().includes(q) ||
          e.section.toLowerCase().includes(q)
        );
      });
  }, [empSearch, empSectionFilter, employees]);

  const empTotalPages = Math.max(1, Math.ceil(filteredEmployees.length / empPageSize));
  const empSafePage = Math.min(empCurrentPage, empTotalPages);

  useEffect(() => {
    setEmpCurrentPage(1);
  }, [empSearch, empSectionFilter, empPageSize]);

  useEffect(() => {
    if (empCurrentPage > empTotalPages) {
      setEmpCurrentPage(empTotalPages);
    }
  }, [empCurrentPage, empTotalPages]);

  const applyEmpPageSize = (next: number) => {
    const clamped = Math.max(1, Math.min(200, Math.floor(next) || 8));
    setEmpPageSize(clamped);
    setEmpCustomSizeDraft(String(clamped));
    try {
      window.localStorage.setItem(EMP_PAGE_SIZE_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
  };

  const paginatedEmployees = useMemo(() => {
    const start = (empSafePage - 1) * empPageSize;
    return filteredEmployees.slice(start, start + empPageSize);
  }, [empPageSize, empSafePage, filteredEmployees]);

  const empPageNumbers = useMemo(() => {
    const pages: Array<number | 'ellipsis'> = [];
    if (empTotalPages <= 7) {
      for (let i = 1; i <= empTotalPages; i += 1) pages.push(i);
      return pages;
    }
    pages.push(1);
    const start = Math.max(2, empSafePage - 1);
    const end = Math.min(empTotalPages - 1, empSafePage + 1);
    if (start > 2) pages.push('ellipsis');
    for (let i = start; i <= end; i += 1) pages.push(i);
    if (end < empTotalPages - 1) pages.push('ellipsis');
    pages.push(empTotalPages);
    return pages;
  }, [empSafePage, empTotalPages]);

  const empRangeStart = filteredEmployees.length === 0 ? 0 : (empSafePage - 1) * empPageSize + 1;
  const empRangeEnd = Math.min(filteredEmployees.length, empSafePage * empPageSize);

  const handleCopyPortalLink = async () => {
    const url = `${window.location.origin}/pengambilan`;
    try {
      await navigator.clipboard.writeText(url);
      toast(tr('Tautan Form Pengambilan disalin', 'Supply Request Form link copied'), 'success', url);
    } catch {
      toast(tr('Tautan Form Pengambilan', 'Supply Request Form Link'), 'info', url);
    }
  };

  const handleApproveRequest = (reqId: string) => {
    if (!user) return;
    const res = processItemRequest(reqId, true, user);
    if (!res.ok) {
      toast(tr('Gagal menyetujui pengambilan', 'Failed to approve request'), 'error', res.error);
      return;
    }
    toast(
      tr(
        'Permintaan disetujui & stok otomatis tercatat Pakai',
        'Request approved & stock automatically recorded as Usage'
      ),
      'success'
    );
  };

  const handleConfirmReject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !rejectTargetId) return;
    const res = processItemRequest(rejectTargetId, false, user, rejectReason);
    if (!res.ok) {
      toast(tr('Gagal menolak permintaan', 'Failed to reject request'), 'error', res.error);
      return;
    }
    setRejectTargetId(null);
    setRejectReason('');
    toast(tr('Permintaan ditolak', 'Request rejected'), 'warning');
  };

  // Edit & Delete Request handlers (Antrean Approval Management)
  const openEditRequestModal = (req: ItemRequest) => {
    const firstAvailItem = store.items.find((i) => !i.archived && i.currentStock > 0)?.id || store.items.find((i) => !i.archived)?.id || '';
    setEditReqAddItemId(firstAvailItem);
    setEditReqAddQty(1);
    setEditReqModal({
      id: req.id,
      status: req.status,
      employeeId: req.employeeId || '',
      requesterNik: req.requesterNik || '',
      requesterName: req.requesterName,
      requesterSection: req.requesterSection,
      requestDate: req.requestDate,
      note: req.note || '',
      rejectionNote: req.rejectionNote || '',
      reopenToPending: false,
      items: req.items.map((it) => ({ ...it })),
    });
  };

  const handleEditReqAddLine = () => {
    if (!editReqModal || !editReqAddItemId) return;
    const item = itemMap.get(editReqAddItemId);
    if (!item) return;
    const addQty = Math.max(1, Math.round(editReqAddQty) || 1);
    setEditReqModal((prev) => {
      if (!prev) return prev;
      const existing = prev.items.find((l) => l.itemId === item.id);
      if (existing) {
        return {
          ...prev,
          items: prev.items.map((l) =>
            l.itemId === item.id ? { ...l, qty: l.qty + addQty } : l
          ),
        };
      }
      return {
        ...prev,
        items: [
          ...prev.items,
          {
            itemId: item.id,
            itemName: item.itemName,
            jenis: item.jenis,
            uom: item.uom,
            qty: addQty,
          },
        ],
      };
    });
    setEditReqAddQty(1);
  };

  const handleSaveEditRequest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editReqModal) return;
    const res = updateItemRequest(
      editReqModal.id,
      {
        employeeId: editReqModal.employeeId || undefined,
        requesterNik: editReqModal.requesterNik || undefined,
        requesterName: editReqModal.requesterName,
        requesterSection: editReqModal.requesterSection,
        requestDate: editReqModal.requestDate,
        note: editReqModal.note,
        rejectionNote: editReqModal.rejectionNote,
        items: editReqModal.status !== 'DISETUJUI' ? editReqModal.items : undefined,
        reopenToPending: editReqModal.status === 'DITOLAK' ? editReqModal.reopenToPending : false,
      },
      user
    );
    if (!res.ok) {
      toast(tr('Gagal memperbarui permintaan', 'Failed to update request'), 'error', res.error);
      return;
    }
    toast(
      editReqModal.reopenToPending
        ? tr('Permintaan diperbarui & dikembalikan ke Menunggu Approval', 'Request updated & reopened for approval')
        : tr('Data antrean approval berhasil diperbarui', 'Approval queue entry updated'),
      'success'
    );
    setEditReqModal(null);
  };

  const handleConfirmDeleteRequest = () => {
    if (!user || !deleteReqTarget) return;
    const res = deleteItemRequest(deleteReqTarget.id, user);
    if (!res.ok) {
      toast(tr('Gagal menghapus permintaan', 'Failed to delete request'), 'error', res.error);
      return;
    }
    toast(
      tr(
        `Permintaan atas nama ${deleteReqTarget.requesterName} dihapus dari antrean`,
        `Request for ${deleteReqTarget.requesterName} deleted from queue`
      ),
      'info'
    );
    setDeleteReqTarget(null);
  };

  // Master Seksi & Jabatan HR modal handlers
  const openOrgOptionsModal = (initialTab: 'SECTIONS' | 'TITLES' = 'SECTIONS') => {
    setOrgOptionsModal({
      tab: initialTab,
      sections: hrSections.map((s, idx) => ({ key: `sec-${idx}-${s}`, original: s, value: s })),
      titles: hrJobTitles.map((t, idx) => ({ key: `title-${idx}-${t}`, original: t, value: t })),
      newInput: '',
      editingKey: null,
      editingDraft: '',
    });
  };

  const handleAddOrgOption = () => {
    if (!orgOptionsModal) return;
    const val = orgOptionsModal.newInput.trim();
    if (!val) return;
    const field = orgOptionsModal.tab === 'SECTIONS' ? 'sections' : 'titles';
    const current = orgOptionsModal[field];
    if (current.some((item) => item.value.toLowerCase() === val.toLowerCase())) {
      toast(
        orgOptionsModal.tab === 'SECTIONS'
          ? tr('Nama seksi sudah ada dalam daftar', 'Section name already exists in list')
          : tr('Nama jabatan sudah ada dalam daftar', 'Job title already exists in list'),
        'warning'
      );
      return;
    }
    setOrgOptionsModal({
      ...orgOptionsModal,
      [field]: [...current, { key: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, value: val }],
      newInput: '',
    });
  };

  const handleSaveInlineOrgOption = (key: string) => {
    if (!orgOptionsModal) return;
    const draft = orgOptionsModal.editingDraft.trim();
    if (!draft) return;
    const field = orgOptionsModal.tab === 'SECTIONS' ? 'sections' : 'titles';
    const current = orgOptionsModal[field];
    if (current.some((item) => item.key !== key && item.value.toLowerCase() === draft.toLowerCase())) {
      toast(tr('Nama opsi duplikat dengan item lain', 'Duplicate option name'), 'warning');
      return;
    }
    setOrgOptionsModal({
      ...orgOptionsModal,
      [field]: current.map((item) => (item.key === key ? { ...item, value: draft } : item)),
      editingKey: null,
      editingDraft: '',
    });
  };

  const handleMoveOrgOption = (idx: number, dir: -1 | 1) => {
    if (!orgOptionsModal) return;
    const field = orgOptionsModal.tab === 'SECTIONS' ? 'sections' : 'titles';
    const current = [...orgOptionsModal[field]];
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= current.length) return;
    const [moved] = current.splice(idx, 1);
    current.splice(targetIdx, 0, moved);
    setOrgOptionsModal({ ...orgOptionsModal, [field]: current });
  };

  const handleDeleteOrgOption = (key: string) => {
    if (!orgOptionsModal) return;
    const field = orgOptionsModal.tab === 'SECTIONS' ? 'sections' : 'titles';
    const current = orgOptionsModal[field];
    if (current.length <= 1) {
      toast(
        orgOptionsModal.tab === 'SECTIONS'
          ? tr('Minimal harus menyisakan 1 Seksi HR', 'At least 1 HR Section is required')
          : tr('Minimal harus menyisakan 1 Jabatan', 'At least 1 Job Title is required'),
        'warning'
      );
      return;
    }
    setOrgOptionsModal({
      ...orgOptionsModal,
      [field]: current.filter((item) => item.key !== key),
      editingKey: orgOptionsModal.editingKey === key ? null : orgOptionsModal.editingKey,
    });
  };

  const handleResetOrgOptionsTab = () => {
    if (!orgOptionsModal) return;
    if (orgOptionsModal.tab === 'SECTIONS') {
      setOrgOptionsModal({
        ...orgOptionsModal,
        sections: HR_SECTIONS.map((s, idx) => ({ key: `def-sec-${idx}-${s}`, original: s, value: s })),
        editingKey: null,
        editingDraft: '',
      });
    } else {
      setOrgOptionsModal({
        ...orgOptionsModal,
        titles: HR_JOB_TITLES.map((t, idx) => ({ key: `def-title-${idx}-${t}`, original: t, value: t })),
        editingKey: null,
        editingDraft: '',
      });
    }
  };

  const handleSaveOrgOptions = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !orgOptionsModal) return;

    const renamedSections: Record<string, string> = {};
    for (const item of orgOptionsModal.sections) {
      if (item.original && item.original !== item.value.trim()) {
        renamedSections[item.original] = item.value.trim();
      }
    }
    const renamedJobTitles: Record<string, string> = {};
    for (const item of orgOptionsModal.titles) {
      if (item.original && item.original !== item.value.trim()) {
        renamedJobTitles[item.original] = item.value.trim();
      }
    }

    const res = updateHrOrgOptions(
      {
        hrSections: orgOptionsModal.sections.map((s) => s.value),
        hrJobTitles: orgOptionsModal.titles.map((t) => t.value),
        renamedSections,
        renamedJobTitles,
      },
      user
    );
    if (!res.ok) {
      toast(tr('Gagal menyimpan master seksi & jabatan', 'Failed to save sections & job titles'), 'error', res.error);
      return;
    }

    // Jika modal Edit/Tambah Karyawan sedang terbuka di belakang, selaraskan nilainya
    setEmpModal((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        section: renamedSections[prev.section] ?? prev.section,
        jabatan: renamedJobTitles[prev.jabatan] ?? prev.jabatan,
      };
    });

    toast(
      tr('Opsi Seksi & Jabatan HR berhasil diperbarui', 'HR Section & Job Title options updated'),
      'success',
      res.updatedEmployees > 0 || res.updatedRequests > 0
        ? tr(
            `${res.updatedEmployees} data karyawan & ${res.updatedRequests} data antrean ikut diselaraskan otomatis.`,
            `${res.updatedEmployees} employee record(s) & ${res.updatedRequests} queue record(s) synced automatically.`
          )
        : tr(
            'Seluruh dropdown dan filter di sistem langsung diperbarui.',
            'All dropdowns and filters across the system have been updated.'
          )
    );
    setOrgOptionsModal(null);
  };

  // Walk-in handlers
  const openWalkinModal = () => {
    const firstEmp = activeEmployees[0]?.id || '';
    const firstItem = store.items.find((i) => !i.archived && i.currentStock > 0)?.id || '';
    setWalkinEmpId(firstEmp);
    setWalkinItemId(firstItem);
    setWalkinQty(1);
    setWalkinLines([]);
    setWalkinNote('');
    setWalkinAutoApprove(true);
    setShowWalkinModal(true);
  };

  const handleAddWalkinLine = () => {
    const item = itemMap.get(walkinItemId);
    if (!item) return;
    if (item.currentStock <= 0) {
      toast(tr('Stok barang habis', 'Item is out of stock'), 'warning');
      return;
    }
    setWalkinLines((prev) => {
      const existing = prev.find((l) => l.itemId === item.id);
      if (existing) {
        return prev.map((l) =>
          l.itemId === item.id
            ? { ...l, qty: Math.min(item.currentStock, l.qty + Math.max(1, walkinQty)) }
            : l
        );
      }
      return [
        ...prev,
        {
          itemId: item.id,
          itemName: item.itemName,
          jenis: item.jenis,
          uom: item.uom,
          qty: Math.min(item.currentStock, Math.max(1, walkinQty)),
        },
      ];
    });
    setWalkinQty(1);
  };

  const handleSubmitWalkin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const emp = activeEmployees.find((em) => em.id === walkinEmpId);
    if (!emp) {
      toast(tr('Pilih karyawan Dept. HR terlebih dahulu', 'Please select an HR Dept. employee first'), 'warning');
      return;
    }
    let finalLines = [...walkinLines];
    if (finalLines.length === 0 && walkinItemId) {
      const item = itemMap.get(walkinItemId);
      if (item && item.currentStock > 0) {
        finalLines = [
          {
            itemId: item.id,
            itemName: item.itemName,
            jenis: item.jenis,
            uom: item.uom,
            qty: Math.min(item.currentStock, Math.max(1, walkinQty)),
          },
        ];
      }
    }
    if (finalLines.length === 0) {
      toast(tr('Tambahkan minimal 1 barang', 'Add at least 1 item'), 'warning');
      return;
    }

    const created = createItemRequest(
      {
        employeeId: emp.id,
        requesterNik: emp.nik || undefined,
        requesterName: emp.name,
        requesterSection: emp.section,
        requestDate: new Date().toISOString().slice(0, 10),
        source: 'ADMIN',
        items: finalLines,
        note: walkinNote.trim() || tr(`Pengambilan langsung ${emp.section}`, `Direct pickup ${emp.section}`),
      },
      user
    );

    if (walkinAutoApprove) {
      const res = processItemRequest(created.id, true, user);
      if (!res.ok) {
        toast(
          tr('Permintaan tersimpan, tetapi gagal auto-approve', 'Request saved, but auto-approve failed'),
          'warning',
          res.error
        );
      } else {
        toast(tr('Pengambilan dicatat & langsung disetujui', 'Pickup recorded & approved immediately'), 'success');
      }
    } else {
      toast(tr('Permintaan pengambilan berhasil ditambahkan ke antrean', 'Supply request added to queue'), 'success');
    }
    setShowWalkinModal(false);
  };

  // Employee CRUD & Excel Import handlers
  const handleSaveEmployee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !empModal) return;
    const res = upsertEmployee(empModal, user);
    if (!res.ok) {
      toast(tr('Gagal menyimpan data karyawan', 'Failed to save employee record'), 'error', res.error);
      return;
    }
    const syncDetail =
      res.superAdminSync?.action === 'CREATED'
        ? tr(
            `Akun Super Admin dibuat otomatis (username: ${res.superAdminSync.username}, password default: ${res.superAdminSync.defaultPassword}).`,
            `Super Admin account auto-created (username: ${res.superAdminSync.username}, default password: ${res.superAdminSync.defaultPassword}).`
          )
        : res.superAdminSync?.action === 'PROMOTED'
        ? tr(
            `Kewenangan penuh Super Admin aktif untuk akun @${res.superAdminSync.username}.`,
            `Full Super Admin authority activated for account @${res.superAdminSync.username}.`
          )
        : res.superAdminSync?.action === 'DEMOTED'
        ? tr(
            `Kewenangan akun @${res.superAdminSync.username} disesuaikan dengan jabatan terbaru.`,
            `Account @${res.superAdminSync.username} permissions adjusted to match the updated position.`
          )
        : undefined;
    toast(
      empModal.id
        ? tr('Data karyawan diperbarui', 'Employee record updated')
        : tr('Karyawan baru ditambahkan', 'New employee added'),
      'success',
      syncDetail
    );
    setEmpModal(null);
  };

  const handleDownloadEmployeeTemplate = () => {
    const sampleRows = [
      {
        NIK: 'HR-009',
        'Nama Lengkap': 'Contoh Nama Pimpinan',
        Seksi: 'Department Manager',
        Jabatan: 'Department Manager (DM)',
      },
      {
        NIK: 'HR-010',
        'Nama Lengkap': 'Contoh Nama Karyawan 1',
        Seksi: 'HR Development',
        Jabatan: 'Staff (SF)',
      },
      {
        NIK: 'HR-011',
        'Nama Lengkap': 'Contoh Nama Karyawan 2',
        Seksi: 'Administration & Operation',
        Jabatan: 'Staff (SF)',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    ws['!cols'] = [{ wch: 14 }, { wch: 28 }, { wch: 28 }, { wch: 28 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Karyawan HR');
    XLSX.writeFile(wb, 'Template_Database_Karyawan_HR.xlsx');
    toast(tr('Template Excel Karyawan HR berhasil diunduh', 'HR Employee Excel template downloaded'), 'success');
  };

  const handleImportEmployeesFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const parsed: Array<{ nik: string; name: string; section: HrSection; jabatan: string }> = [];
      for (const row of rawRows) {
        const entries = Object.entries(row);
        const getVal = (keys: string[]) => {
          const found = entries.find(([k]) =>
            keys.some((target) => k.trim().toLowerCase().includes(target))
          );
          return found ? String(found[1] ?? '').trim() : '';
        };

        const name = getVal(['nama', 'name', 'karyawan', 'employee']);
        if (!name) continue;
        const nik = getVal(['nik', 'npk', 'id karyawan', 'badge']);
        const secRaw = getVal(['seksi', 'section', 'unit']);
        const exactSection = hrSections.find(
          (s) => s.toLowerCase() === secRaw.trim().toLowerCase()
        );
        const partialSection = !exactSection && secRaw.trim()
          ? hrSections.find(
              (s) =>
                s.toLowerCase().includes(secRaw.trim().toLowerCase()) ||
                secRaw.trim().toLowerCase().includes(s.toLowerCase())
            )
          : undefined;
        const section: HrSection =
          exactSection ||
          partialSection ||
          (/dept|departemen|department|manager|\bdm\b/i.test(secRaw)
            ? hrSections.find((s) => /department\s*manager/i.test(s)) || 'Department Manager'
            : /dev/i.test(secRaw)
            ? hrSections.find((s) => /dev/i.test(s)) || 'HR Development'
            : secRaw.trim() || hrSections[hrSections.length - 1] || 'Administration & Operation');
        const jabatan = getVal(['jabatan', 'posisi', 'title', 'role']);
        parsed.push({ nik, name, section, jabatan });
      }

      if (parsed.length === 0) {
        toast(
          tr('Tidak ada baris valid', 'No valid rows found'),
          'warning',
          tr(
            'Pastikan file memiliki kolom Nama Lengkap, NIK, Seksi, dan Jabatan.',
            'Ensure the file contains Full Name, NIK, Section, and Position columns.'
          )
        );
        return;
      }

      const res = importEmployeesBatch(parsed, user);
      toast(
        tr('Import Database Karyawan HR selesai', 'HR Employee Database import completed'),
        'success',
        tr(
          `${res.added} karyawan baru ditambahkan, ${res.updated} data diperbarui.`,
          `${res.added} new employees added, ${res.updated} records updated.`
        )
      );
    } catch {
      toast(
        tr('Gagal membaca file Excel/CSV', 'Failed to read Excel/CSV file'),
        'error',
        tr('Pastikan format file .xlsx, .xls, atau .csv valid.', 'Ensure the .xlsx, .xls, or .csv file is valid.')
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold font-display">
            {isPkkOnly
              ? tr('Approval Pengambilan Obat PKK', 'PKK Medicine Pickup Approvals')
              : tr('Pengambilan Barang & Approval Karyawan HR', 'HR Employee Supply Pickup & Approvals')}
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            {isPkkOnly
              ? tr(
                  `Kelola persetujuan permintaan Obat Klinik PKK dari karyawan Departemen HR (${hrSections.join(', ')}). Stok obat otomatis terpotong setelah disetujui.`,
                  `Manage HR Department (${hrSections.join(', ')}) employee pickup approvals for PKK Clinic Medicines only. Medicine stock is deducted automatically upon approval.`
                )
              : tr(
                  `Kelola persetujuan pengambilan Office Supplies, Overhead Goods & Obat PKK untuk Seksi ${hrSections.join(', ')}. Stok otomatis terpotong setelah disetujui.`,
                  `Manage Office Supplies, Overhead Goods & PKK Medicine pickup approvals for ${hrSections.join(', ')} sections. Stock is deducted automatically upon approval.`
                )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyPortalLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary text-xs font-semibold transition whitespace-nowrap cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            {tr('Salin Link Form Depan', 'Copy Public Form Link')}
          </button>
          <button
            type="button"
            onClick={() => navigate('/pengambilan')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary text-xs font-semibold transition whitespace-nowrap cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            {tr('Buka Form Karyawan', 'Open Employee Form')}
          </button>
          {!isPkkOnly && (
            <button
              type="button"
              onClick={() => navigate('/app/forecast')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#C9A24B]/50 bg-[#C9A24B]/10 hover:bg-[#C9A24B]/20 text-xs font-semibold transition whitespace-nowrap cursor-pointer"
            >
              <CalendarRange className="w-3.5 h-3.5 text-[#C9A24B]" />
              {tr('Rolling Forecast GA', 'GA Rolling Forecast')}
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className={`grid gap-3.5 ${isPkkOnly ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 lg:grid-cols-4'}`}>
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">
            {isPkkOnly
              ? tr('Menunggu Approval Obat PKK', 'Pending PKK Medicine Approval')
              : tr('Menunggu Approval', 'Pending Approval')}
          </div>
          <div className="text-2xl font-extrabold font-mono-num mt-1 text-amber-600">
            {stats.menunggu}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {isPkkOnly
              ? tr('Perlu persetujuan Tim Klinik PKK', 'Needs PKK Clinic Team approval')
              : tr('Perlu persetujuan PIC / Admin', 'Needs PIC / Admin approval')}
          </div>
        </div>
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">
            {tr('Disetujui & Tercatat', 'Approved & Recorded')}
          </div>
          <div className="text-2xl font-extrabold font-mono-num mt-1 text-emerald-600">
            {stats.disetujui}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {isPkkOnly
              ? tr('Otomatis masuk logbook Obat PKK', 'Auto-posted to PKK Medicine logbook')
              : tr('Otomatis masuk transaksi Pakai', 'Auto-posted to Usage ledger')}
          </div>
        </div>
        <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
          <div className="text-[11px] font-semibold text-neutral-500">{tr('Ditolak', 'Rejected')}</div>
          <div className="text-2xl font-extrabold font-mono-num mt-1 text-red-600">
            {stats.ditolak}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {tr('Stok tidak berkurang', 'Stock remains unchanged')}
          </div>
        </div>
        {!isPkkOnly && (
          <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F]">
            <div className="text-[11px] font-semibold text-neutral-500">
              {tr('Karyawan HR Terdaftar', 'Registered HR Employees')}
            </div>
            <div className="text-2xl font-extrabold font-mono-num mt-1">
              {activeEmployees.length}
            </div>
            <div className="text-[11px] text-neutral-500 mt-0.5 font-mono-num truncate">
              {stats.sectionCounts.map((sc) => `${sc.shortLabel}: ${sc.count}`).join(' · ')}
            </div>
          </div>
        )}
      </div>

      {/* Main Segmented Tab Control + Primary CTA */}
      {!isPkkOnly && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800/90 text-xs w-fit">
            <button
              type="button"
              onClick={() => setActiveTab('APPROVAL')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === 'APPROVAL'
                  ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              {tr('Antrean Approval', 'Approval Queue')} ({stats.menunggu})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('EMPLOYEES')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === 'EMPLOYEES'
                  ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              {tr('Database Karyawan HR', 'HR Employee Database')} ({employees.length})
            </button>
          </div>

          {activeTab === 'APPROVAL' && canManage && (
            <button
              type="button"
              onClick={openWalkinModal}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold transition whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {tr('Catat Pengambilan Langsung', 'Record Direct Pickup')}
            </button>
          )}

        {activeTab === 'EMPLOYEES' && canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={handleImportEmployeesFile}
            />
            <button
              type="button"
              onClick={() => openOrgOptionsModal('TITLES')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary text-xs font-semibold transition whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {tr('Kelola Seksi & Jabatan', 'Manage Sections & Titles')}
            </button>
            <button
              type="button"
              onClick={handleDownloadEmployeeTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary text-xs font-semibold transition whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {tr('Template Excel', 'Excel Template')}
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary text-xs font-semibold transition whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {tr('Import Excel / CSV', 'Import Excel / CSV')}
            </button>
            <button
              type="button"
              onClick={() =>
                setEmpModal({
                  nik: '',
                  name: '',
                  section: hrSections[0] || 'HR Development',
                  jabatan: '',
                  active: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold transition whitespace-nowrap cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {tr('Tambah Karyawan', 'Add Employee')}
            </button>
          </div>
        )}
      </div>
      )}

      {/* TAB 1: ANTREAN APPROVAL & PENGAMBILAN */}
      {(isPkkOnly || activeTab === 'APPROVAL') && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="p-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-wrap items-center gap-3 text-xs">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
                placeholder={tr(
                  'Cari nama karyawan, NIK, barang, atau keperluan...',
                  'Search employee name, NIK, item, or purpose...'
                )}
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]"
              />
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800">
              {(
                [
                  { id: 'ALL', label: tr('Semua', 'All') },
                  { id: 'MENUNGGU', label: tr('Menunggu', 'Pending') },
                  { id: 'DISETUJUI', label: tr('Disetujui', 'Approved') },
                  { id: 'DITOLAK', label: tr('Ditolak', 'Rejected') },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer ${
                    statusFilter === st.id
                      ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value as 'ALL' | HrSection)}
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-semibold"
            >
              <option value="ALL">{tr('Semua Seksi HR', 'All HR Sections')}</option>
              {hrSections.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>

          {/* Request List */}
          {filteredRequests.length === 0 ? (
            <div className="p-10 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] text-center text-xs text-neutral-500">
              {tr(
                'Tidak ada permintaan pengambilan barang yang sesuai dengan filter.',
                'No supply pickup requests match the current filter.'
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((req) => {
                const visibleItems = isPkkOnly
                  ? getPkkOnlyRequestLines(req, pkkMedIds)
                  : req.items;
                const stockIssues =
                  req.status === 'MENUNGGU'
                    ? visibleItems.filter((it) => {
                        const live = itemMap.get(it.itemId);
                        return !live || live.currentStock < it.qty;
                      })
                    : [];

                return (
                  <div
                    key={req.id}
                    className="p-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-bold text-sm text-neutral-900 dark:text-white">
                          {req.requesterName}
                        </span>
                        {req.requesterNik && (
                          <span className="font-mono-num text-neutral-500">· {req.requesterNik}</span>
                        )}
                        <span className="text-neutral-500">· {req.requesterSection}</span>
                        <span className="text-neutral-400">·</span>
                        <span className="text-neutral-500">
                          {req.source === 'ADMIN'
                            ? tr('Input Admin', 'Admin Entry')
                            : tr('Form Depan Karyawan', 'Employee Public Form')}
                        </span>
                      </div>

                      <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 border border-neutral-200/70 dark:border-neutral-800 rounded-xl overflow-hidden">
                        {visibleItems.map((it, idx) => {
                          const live = itemMap.get(it.itemId);
                          const insufficient =
                            req.status === 'MENUNGGU' && (!live || live.currentStock < it.qty);
                          return (
                            <div
                              key={`${req.id}-${it.itemId}-${idx}`}
                              className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 bg-neutral-50/50 dark:bg-[#0F1114]/50"
                            >
                              <div className="font-medium text-neutral-800 dark:text-neutral-200">
                                {it.itemName}
                                <span className="text-neutral-400 text-[11px] ml-1.5">
                                  ({live?.jenis === 'OBAT_PKK' || it.jenis === 'OBAT_PKK'
                                    ? tr('Obat PKK', 'PKK Medicines')
                                    : live?.jenis === 'OVERHEAD_GOODS' || it.jenis === 'OVERHEAD_GOODS'
                                    ? 'Overhead Goods'
                                    : 'Office Supplies'})
                                </span>
                                {live?.isExpired && (
                                  <span className="ml-1.5 text-[10px] font-bold text-red-600">
                                    · {tr('Expired', 'Expired')}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-3 font-mono-num">
                                <span className="font-bold text-neutral-900 dark:text-white">
                                  {tr('Diminta', 'Requested')}: {it.qty} {it.uom}
                                </span>
                                {req.status === 'MENUNGGU' && live && (
                                  <span
                                    className={
                                      insufficient
                                        ? 'text-red-600 font-semibold'
                                        : 'text-neutral-500'
                                    }
                                  >
                                    {tr('Stok saat ini', 'Current stock')}: {live.currentStock} {live.uom}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="text-[11px] text-neutral-500 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-mono-num">{formatDateIndo(req.requestDate, language)}</span>
                        <span>·</span>
                        <span>{tr('Keperluan', 'Purpose')}: {req.note}</span>
                        {req.processedByName && req.processedAt && (
                          <>
                            <span>·</span>
                            <span>
                              {tr('Diproses', 'Processed by')} {req.processedByName} (
                              {formatDateTimeIndo(req.processedAt, language)})
                            </span>
                          </>
                        )}
                      </div>

                      {req.status === 'DITOLAK' && req.rejectionNote && (
                        <div className="text-[11px] text-red-600 font-medium">
                          {tr('Alasan Penolakan', 'Rejection Reason')}: {req.rejectionNote}
                        </div>
                      )}

                      {stockIssues.length > 0 && (
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          {tr(
                            `Stok saat ini tidak mencukupi untuk ${stockIssues.length} item di atas.`,
                            `Current stock is insufficient for ${stockIssues.length} item(s) above.`
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap lg:flex-col items-center lg:items-end gap-2 shrink-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {req.status === 'MENUNGGU' && canApproveRequests && user ? (
                          <>
                            <button
                              type="button"
                              disabled={stockIssues.length > 0}
                              onClick={() => handleApproveRequest(req.id)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed text-white font-semibold transition cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {tr('Setujui & Catat Pakai', 'Approve & Record Usage')}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectTargetId(req.id);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-300 dark:border-red-800 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 font-semibold transition cursor-pointer whitespace-nowrap"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              {tr('Tolak', 'Reject')}
                            </button>
                          </>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1.5 font-bold ${
                              req.status === 'DISETUJUI'
                                ? 'text-emerald-600'
                                : req.status === 'DITOLAK'
                                ? 'text-red-600'
                                : 'text-amber-600'
                            }`}
                          >
                            {req.status === 'MENUNGGU' && <Clock className="w-3.5 h-3.5" />}
                            {req.status === 'DISETUJUI' && <CheckCircle2 className="w-3.5 h-3.5" />}
                            {req.status === 'DITOLAK' && <XCircle className="w-3.5 h-3.5" />}
                            {req.status === 'MENUNGGU'
                              ? tr('Menunggu Approval', 'Pending Approval')
                              : req.status === 'DISETUJUI'
                              ? tr('Disetujui', 'Approved')
                              : tr('Ditolak', 'Rejected')}
                          </span>
                        )}
                      </div>

                      {canManage && user && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditRequestModal(req)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary font-semibold transition cursor-pointer whitespace-nowrap"
                            title={tr('Edit permintaan ini', 'Edit this request')}
                          >
                            <Pencil className="w-3 h-3" />
                            {tr('Edit', 'Edit')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteReqTarget(req)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:border-red-400 hover:text-red-600 font-semibold transition cursor-pointer whitespace-nowrap"
                            title={tr('Hapus permintaan dari antrean', 'Delete request from queue')}
                          >
                            <Trash2 className="w-3 h-3" />
                            {tr('Hapus', 'Delete')}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: DATABASE KARYAWAN DEPT. HR */}
      {!isPkkOnly && activeTab === 'EMPLOYEES' && (
        <div className="p-5 sm:p-6 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">
                {tr('Database Karyawan Departemen Human Resources', 'Human Resources Department Employee Database')}
              </h3>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {tr(
                  'Daftar karyawan aktif di bawah ini otomatis muncul pada Form Pengambilan Karyawan di halaman depan sebelum login. Jika kolom NIK diisi, karyawan wajib memverifikasi NIK-nya saat mengambil barang.',
                  'Active employees listed below automatically appear on the public Employee Supply Pickup Form before login. When NIK is filled, employees must verify their NIK when picking up supplies.'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={empSearch}
                onChange={(e) => setEmpSearch(e.target.value)}
                placeholder={tr(
                  'Cari nama karyawan, NIK, atau jabatan...',
                  'Search employee name, NIK, or position...'
                )}
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]"
              />
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800 overflow-x-auto max-w-full">
              {(['ALL', ...hrSections] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setEmpSectionFilter(sec)}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                    empSectionFilter === sec
                      ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500'
                  }`}
                >
                  {sec === 'ALL' ? tr('Semua Seksi', 'All Sections') : sec}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 text-left text-neutral-500">
                  <th className="py-2.5 pr-3">NIK</th>
                  <th className="py-2.5 px-3">{tr('Nama Lengkap', 'Full Name')}</th>
                  <th className="py-2.5 px-3">{tr('Seksi', 'Section')}</th>
                  <th className="py-2.5 px-3">{tr('Jabatan', 'Position')}</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                  {canManage && <th className="py-2.5 pl-3 text-right">{tr('Aksi', 'Actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {filteredEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="py-8 text-center text-neutral-500">
                      {tr('Belum ada data karyawan yang sesuai filter.', 'No employees match the current filter.')}
                    </td>
                  </tr>
                ) : (
                  paginatedEmployees.map((emp: HrEmployee) => {
                    const isEmpSuperAdmin = emp.active && isSuperAdminJobTitle(emp.jabatan);
                    return (
                      <tr
                        key={emp.id}
                        className={`hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30 ${
                          !emp.active ? 'opacity-55' : ''
                        }`}
                      >
                        <td className="py-2.5 pr-3 font-mono-num font-semibold text-neutral-700 dark:text-neutral-300">
                          {emp.nik || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-neutral-900 dark:text-white">
                          {emp.name}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-300">
                          {emp.section}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-500">
                          {isEmpSuperAdmin ? (
                            <span
                              className="inline-flex items-center gap-1.5 font-semibold text-theme-primary"
                              title={tr(
                                'Memiliki kewenangan penuh setara Super Admin sistem',
                                'Has full system Super Admin authority'
                              )}
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              {emp.jabatan}
                            </span>
                          ) : (
                            emp.jabatan || '—'
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {canManage && user ? (
                            <button
                              type="button"
                              onClick={() => {
                                upsertEmployee({ ...emp, active: !emp.active }, user);
                                toast(
                                  `${emp.name} ${
                                    !emp.active
                                      ? tr('diaktifkan', 'activated')
                                      : tr('dinonaktifkan', 'deactivated')
                                  }`,
                                  'success'
                                );
                              }}
                              className={`font-semibold cursor-pointer ${
                                emp.active ? 'text-emerald-600' : 'text-red-600'
                              }`}
                            >
                              {emp.active ? tr('Aktif', 'Active') : tr('Nonaktif', 'Inactive')}
                            </button>
                          ) : (
                            <span
                              className={
                                emp.active ? 'text-emerald-600 font-semibold' : 'text-red-600 font-semibold'
                              }
                            >
                              {emp.active ? tr('Aktif', 'Active') : tr('Nonaktif', 'Inactive')}
                            </span>
                          )}
                        </td>
                        {canManage && user && (
                          <td className="py-2.5 pl-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setEmpModal({
                                    id: emp.id,
                                    nik: emp.nik,
                                    name: emp.name,
                                    section: emp.section,
                                    jabatan: emp.jabatan,
                                    active: emp.active,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary font-semibold transition cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  deleteEmployee(emp.id, user);
                                  toast(
                                    tr(
                                      `${emp.name} dihapus dari database karyawan HR`,
                                      `${emp.name} removed from HR employee database`
                                    ),
                                    'info'
                                  );
                                }}
                                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-400 hover:border-red-400 hover:text-red-600 transition cursor-pointer"
                                title={tr('Hapus karyawan', 'Delete employee')}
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

          {filteredEmployees.length > 0 && (
            <div className="pt-3 border-t border-neutral-200/80 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3 text-neutral-600 dark:text-neutral-400">
                <span>
                  {tr('Menampilkan', 'Showing')}{' '}
                  <strong className="font-mono-num text-neutral-900 dark:text-white">
                    {empRangeStart}–{empRangeEnd}
                  </strong>{' '}
                  {tr('dari', 'of')}{' '}
                  <strong className="font-mono-num text-neutral-900 dark:text-white">
                    {filteredEmployees.length}
                  </strong>{' '}
                  {tr('karyawan', 'employees')}
                </span>

                <span className="hidden sm:inline text-neutral-300 dark:text-neutral-700">·</span>

                <div className="flex items-center gap-1.5">
                  <label htmlFor="emp-page-size" className="text-neutral-500">
                    {tr('Tampilkan:', 'Show:')}
                  </label>
                  <select
                    id="emp-page-size"
                    value={isEmpCustomSize ? 'CUSTOM' : String(empPageSize)}
                    onChange={(e) => {
                      if (e.target.value === 'CUSTOM') {
                        setIsEmpCustomSize(true);
                        setEmpCustomSizeDraft(String(empPageSize));
                      } else {
                        setIsEmpCustomSize(false);
                        applyEmpPageSize(Number(e.target.value));
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#171A1F] text-xs font-semibold font-mono-num cursor-pointer"
                  >
                    {EMP_PRESET_PAGE_SIZES.map((size) => (
                      <option key={size} value={size}>
                        {size} / {tr('halaman', 'page')}
                      </option>
                    ))}
                    <option value="CUSTOM">{tr('Custom...', 'Custom...')}</option>
                  </select>

                  {isEmpCustomSize && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        applyEmpPageSize(Number(empCustomSizeDraft));
                      }}
                      className="inline-flex items-center gap-1"
                    >
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={empCustomSizeDraft}
                        onChange={(e) => setEmpCustomSizeDraft(e.target.value)}
                        onBlur={() => applyEmpPageSize(Number(empCustomSizeDraft))}
                        aria-label={tr('Jumlah karyawan per halaman', 'Employees per page')}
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
                  disabled={empSafePage <= 1}
                  onClick={() => setEmpCurrentPage(1)}
                  title={tr('Halaman Pertama', 'First Page')}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronsLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={empSafePage <= 1}
                  onClick={() => setEmpCurrentPage((p) => Math.max(1, p - 1))}
                  title={tr('Halaman Sebelumnya', 'Previous Page')}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>

                {empPageNumbers.map((item, idx) =>
                  item === 'ellipsis' ? (
                    <span
                      key={`emp-ellipsis-${idx}`}
                      className="px-1.5 text-neutral-400 select-none font-mono-num"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setEmpCurrentPage(item)}
                      className={`min-w-[28px] h-7 px-2 rounded-lg text-xs font-mono-num font-semibold transition cursor-pointer ${
                        item === empSafePage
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
                  disabled={empSafePage >= empTotalPages}
                  onClick={() => setEmpCurrentPage((p) => Math.min(empTotalPages, p + 1))}
                  title={tr('Halaman Berikutnya', 'Next Page')}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={empSafePage >= empTotalPages}
                  onClick={() => setEmpCurrentPage(empTotalPages)}
                  title={tr('Halaman Terakhir', 'Last Page')}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#171A1F] hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ChevronsRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal Tolak Permintaan dengan Alasan */}
      {rejectTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmReject}
            className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">
                {tr('Tolak Permintaan Pengambilan', 'Reject Supply Request')}
              </h3>
              <button
                type="button"
                onClick={() => setRejectTargetId(null)}
                className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-semibold mb-1.5">
                {tr('Alasan Penolakan (opsional)', 'Rejection Reason (optional)')}
              </label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={tr(
                  'Contoh: Stok sedang dialokasikan untuk jadwal training minggu ini...',
                  'Example: Stock is reserved for this week’s training schedule...'
                )}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTargetId(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                {tr('Konfirmasi Tolak', 'Confirm Reject')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Catat Pengambilan Langsung (Admin) */}
      {showWalkinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form
            onSubmit={handleSubmitWalkin}
            className="w-full max-w-xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  {tr('Catat Pengambilan Barang Karyawan HR', 'Record HR Employee Supply Pickup')}
                </h3>
                <p className="text-[11px] text-neutral-500">
                  {tr(
                    'Input pengambilan langsung oleh PIC / Admin atas nama karyawan Dept. HR.',
                    'Direct pickup entry by PIC / Admin on behalf of an HR Dept. employee.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowWalkinModal(false)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block font-semibold mb-1">
                {tr('Pilih Karyawan Dept. HR *', 'Select HR Dept. Employee *')}
              </label>
              <select
                required
                value={walkinEmpId}
                onChange={(e) => setWalkinEmpId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
              >
                <option value="">{tr('-- Pilih Karyawan --', '-- Select Employee --')}</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} {emp.nik ? `(${emp.nik})` : ''} — {emp.section}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="block font-semibold">
                {tr(
                  'Tambah Barang (Office Supplies / Overhead Goods / Obat PKK)',
                  'Add Item (Office Supplies / Overhead Goods / PKK Medicines)'
                )}
              </label>
              <div className="flex gap-2">
                <select
                  value={walkinItemId}
                  onChange={(e) => setWalkinItemId(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                >
                  <optgroup label="Office Supplies & Overhead Goods">
                    {store.items
                      .filter((i) => !i.archived && i.currentStock > 0)
                      .map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.itemName} ({tr('Stok', 'Stock')}: {it.currentStock} {it.uom})
                        </option>
                      ))}
                  </optgroup>
                  <optgroup label={tr('Obat PKK (Klinik)', 'PKK Medicines')}>
                    {(store.pkkMedicines || [])
                      .filter(
                        (m) =>
                          !m.archived &&
                          m.currentStock > 0 &&
                          evaluatePkkExpiry(m.expiredDate).level !== 'EXPIRED'
                      )
                      .map((med) => (
                        <option key={med.id} value={med.id}>
                          [PKK] {med.namaObat} ({tr('Stok', 'Stock')}: {med.currentStock} {med.uom})
                        </option>
                      ))}
                  </optgroup>
                </select>
                <input
                  type="number"
                  min={1}
                  value={walkinQty}
                  onChange={(e) => setWalkinQty(Math.max(1, Number(e.target.value)))}
                  className="w-20 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num"
                />
                <button
                  type="button"
                  onClick={handleAddWalkinLine}
                  className="px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary font-semibold shrink-0 cursor-pointer"
                >
                  + {tr('Tambah', 'Add')}
                </button>
              </div>

              {walkinLines.length > 0 && (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl">
                  {walkinLines.map((line) => (
                    <div key={line.itemId} className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="font-medium truncate">{line.itemName}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setWalkinLines((prev) =>
                              prev
                                .map((l) => (l.itemId === line.itemId ? { ...l, qty: l.qty - 1 } : l))
                                .filter((l) => l.qty > 0)
                            )
                          }
                          className="w-6 h-6 rounded border border-neutral-200 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="font-mono-num font-bold w-14 text-center">
                          {line.qty} {line.uom}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setWalkinLines((prev) => prev.filter((l) => l.itemId !== line.itemId))
                          }
                          className="p-1 text-neutral-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold mb-1">{tr('Keperluan', 'Purpose')}</label>
              <input
                type="text"
                value={walkinNote}
                onChange={(e) => setWalkinNote(e.target.value)}
                placeholder={tr('Contoh: Kebutuhan operasional HR', 'Example: HR operational needs')}
                className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
              />
            </div>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={walkinAutoApprove}
                onChange={(e) => setWalkinAutoApprove(e.target.checked)}
                className="rounded accent-current text-theme-primary"
              />
              <span className="font-medium">
                {tr(
                  'Langsung setujui & potong stok (catat transaksi Pakai sekarang)',
                  'Approve immediately & deduct stock (record Usage transaction now)'
                )}
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowWalkinModal(false)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold cursor-pointer"
              >
                {tr('Simpan Pengambilan', 'Save Pickup')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Tambah / Edit Karyawan HR */}
      {empModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form
            onSubmit={handleSaveEmployee}
            className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {empModal.id
                  ? tr('Edit Data Karyawan HR', 'Edit HR Employee Record')
                  : tr('Tambah Karyawan Dept. HR', 'Add HR Dept. Employee')}
              </h3>
              <button
                type="button"
                onClick={() => setEmpModal(null)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">{tr('Nama Lengkap *', 'Full Name *')}</label>
                <input
                  type="text"
                  required
                  value={empModal.name}
                  onChange={(e) => setEmpModal({ ...empModal, name: e.target.value })}
                  placeholder={tr('Contoh: Rina Kusuma Dewi', 'Example: Rina Kusuma Dewi')}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  {tr('NIK Karyawan', 'Employee NIK')}{' '}
                  <span className="font-normal text-neutral-400">
                    {tr('(untuk verifikasi form depan)', '(for public form verification)')}
                  </span>
                </label>
                <input
                  type="text"
                  value={empModal.nik}
                  onChange={(e) => setEmpModal({ ...empModal, nik: e.target.value })}
                  placeholder={tr('Contoh: HR-007 atau 20240123', 'Example: HR-007 or 20240123')}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num uppercase"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold">
                    {tr('Seksi Departemen HR *', 'HR Department Section *')}
                  </label>
                  <button
                    type="button"
                    onClick={() => openOrgOptionsModal('SECTIONS')}
                    className="text-[11px] font-semibold text-theme-primary hover:underline cursor-pointer"
                  >
                    {tr('Kelola pilihan seksi', 'Manage sections')}
                  </button>
                </div>
                <select
                  value={empModal.section}
                  onChange={(e) => setEmpModal({ ...empModal, section: e.target.value as HrSection })}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                >
                  {empModal.section && !hrSections.includes(empModal.section) && (
                    <option value={empModal.section}>{empModal.section}</option>
                  )}
                  {hrSections.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold">{tr('Jabatan / Posisi', 'Job Title / Position')}</label>
                  <button
                    type="button"
                    onClick={() => openOrgOptionsModal('TITLES')}
                    className="text-[11px] font-semibold text-theme-primary hover:underline cursor-pointer"
                  >
                    {tr('Kelola pilihan jabatan', 'Manage titles')}
                  </button>
                </div>
                <select
                  value={empModal.jabatan}
                  onChange={(e) => setEmpModal({ ...empModal, jabatan: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                >
                  <option value="">{tr('-- Pilih Jabatan / Posisi --', '-- Select Job Title / Position --')}</option>
                  {empModal.jabatan && !hrJobTitles.includes(empModal.jabatan) && (
                    <option value={empModal.jabatan}>{empModal.jabatan}</option>
                  )}
                  {hrJobTitles.map((title) => (
                    <option key={title} value={title}>
                      {title}
                    </option>
                  ))}
                </select>
                {isSuperAdminJobTitle(empModal.jabatan) && (
                  <p className="mt-1.5 flex items-start gap-1.5 text-[11px] text-theme-primary font-medium leading-relaxed">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      {tr(
                        'Posisi Super Admin (ADM) otomatis memberikan kewenangan penuh setara Super Admin sistem dan menyinkronkan akun pengguna terkait.',
                        'Super Admin (ADM) position automatically grants full system Super Admin authority and syncs the associated user account.'
                      )}
                    </span>
                  </p>
                )}
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={empModal.active}
                  onChange={(e) => setEmpModal({ ...empModal, active: e.target.checked })}
                  className="rounded accent-current text-theme-primary"
                />
                <span className="font-medium">
                  {tr(
                    'Aktif (tampil di pilihan Form Pengambilan Karyawan)',
                    'Active (shown in Employee Supply Request Form options)'
                  )}
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEmpModal(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold cursor-pointer"
              >
                {tr('Simpan Data', 'Save Record')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Edit Antrean Approval */}
      {editReqModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form
            onSubmit={handleSaveEditRequest}
            className="w-full max-w-xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  {tr('Edit Data Antrean Approval', 'Edit Approval Queue Entry')}
                </h3>
                <p className="text-[11px] text-neutral-500">
                  {tr(
                    'Perbarui data pemohon, tanggal, keperluan, atau rincian barang permintaan.',
                    'Update requester details, date, purpose, or requested item lines.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditReqModal(null)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">
                  {tr('Tautkan ke Karyawan HR (Opsional)', 'Link to HR Employee (Optional)')}
                </label>
                <select
                  value={editReqModal.employeeId}
                  onChange={(e) => {
                    const empId = e.target.value;
                    const matched = activeEmployees.find((em) => em.id === empId);
                    if (matched) {
                      setEditReqModal({
                        ...editReqModal,
                        employeeId: matched.id,
                        requesterName: matched.name,
                        requesterNik: matched.nik,
                        requesterSection: matched.section,
                      });
                    } else {
                      setEditReqModal({ ...editReqModal, employeeId: '' });
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                >
                  <option value="">
                    {tr('-- Isi / Edit Manual Nama Pemohon --', '-- Enter / Edit Requester Manually --')}
                  </option>
                  {activeEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} {emp.nik ? `(${emp.nik})` : ''} — {emp.section}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Nama Pemohon *', 'Requester Name *')}</label>
                  <input
                    type="text"
                    required
                    value={editReqModal.requesterName}
                    onChange={(e) => setEditReqModal({ ...editReqModal, requesterName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('NIK Karyawan', 'Employee NIK')}</label>
                  <input
                    type="text"
                    value={editReqModal.requesterNik}
                    onChange={(e) => setEditReqModal({ ...editReqModal, requesterNik: e.target.value })}
                    placeholder={tr('Opsional', 'Optional')}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num uppercase"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">
                    {tr('Seksi Departemen HR *', 'HR Department Section *')}
                  </label>
                  <select
                    value={editReqModal.requesterSection}
                    onChange={(e) => setEditReqModal({ ...editReqModal, requesterSection: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                  >
                    {editReqModal.requesterSection && !hrSections.includes(editReqModal.requesterSection) && (
                      <option value={editReqModal.requesterSection}>{editReqModal.requesterSection}</option>
                    )}
                    {hrSections.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Tanggal Permintaan *', 'Request Date *')}</label>
                  <input
                    type="date"
                    required
                    value={editReqModal.requestDate}
                    onChange={(e) => setEditReqModal({ ...editReqModal, requestDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num"
                  />
                </div>
              </div>

              {/* Rincian Barang */}
              <div className="space-y-2 pt-1">
                <label className="block font-semibold">
                  {tr('Daftar Barang Diminta', 'Requested Items')}
                </label>

                {editReqModal.status === 'DISETUJUI' ? (
                  <div className="space-y-2">
                    <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl overflow-hidden">
                      {editReqModal.items.map((line, idx) => (
                        <div
                          key={`${line.itemId}-${idx}`}
                          className="px-3 py-2 flex items-center justify-between gap-2 bg-neutral-50/70 dark:bg-[#0F1114]/70"
                        >
                          <span className="font-medium truncate">{line.itemName}</span>
                          <span className="font-mono-num font-bold shrink-0">
                            {line.qty} {line.uom}
                          </span>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        {tr(
                          'Permintaan sudah disetujui & tercatat di Transaksi Stok. Rincian jumlah barang dikunci agar saldo stok tetap akurat; Anda tetap dapat mengubah data pemohon, tanggal, dan catatan.',
                          'This request is already approved and posted to Stock Transactions. Item quantities are locked to keep stock balances accurate; you can still update requester info, date, and notes.'
                        )}
                      </span>
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex gap-2">
                      <select
                        value={editReqAddItemId}
                        onChange={(e) => setEditReqAddItemId(e.target.value)}
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                      >
                        <optgroup label="Office Supplies & Overhead Goods">
                          {store.items
                            .filter((i) => !i.archived)
                            .map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.itemName} ({tr('Stok', 'Stock')}: {it.currentStock} {it.uom})
                              </option>
                            ))}
                        </optgroup>
                        <optgroup label={tr('Obat PKK (Klinik)', 'PKK Medicines')}>
                          {(store.pkkMedicines || [])
                            .filter((m) => !m.archived)
                            .map((med) => (
                              <option key={med.id} value={med.id}>
                                [PKK] {med.namaObat} ({tr('Stok', 'Stock')}: {med.currentStock} {med.uom})
                              </option>
                            ))}
                        </optgroup>
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={editReqAddQty}
                        onChange={(e) => setEditReqAddQty(Math.max(1, Number(e.target.value) || 1))}
                        className="w-20 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-mono-num"
                      />
                      <button
                        type="button"
                        onClick={handleEditReqAddLine}
                        className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary font-semibold shrink-0 cursor-pointer"
                      >
                        + {tr('Tambah', 'Add')}
                      </button>
                    </div>

                    <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl">
                      {editReqModal.items.length === 0 ? (
                        <div className="px-3 py-4 text-center text-neutral-500">
                          {tr('Belum ada barang. Tambahkan minimal 1 barang.', 'No items yet. Add at least 1 item.')}
                        </div>
                      ) : (
                        editReqModal.items.map((line) => (
                          <div key={line.itemId} className="px-3 py-2 flex items-center justify-between gap-2">
                            <span className="font-medium truncate">{line.itemName}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditReqModal((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items
                                            .map((l) => (l.itemId === line.itemId ? { ...l, qty: l.qty - 1 } : l))
                                            .filter((l) => l.qty > 0),
                                        }
                                      : prev
                                  )
                                }
                                className="w-6 h-6 rounded border border-neutral-200 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <input
                                type="number"
                                min={1}
                                value={line.qty}
                                onChange={(e) => {
                                  const nextQty = Math.max(1, Number(e.target.value) || 1);
                                  setEditReqModal((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.map((l) =>
                                            l.itemId === line.itemId ? { ...l, qty: nextQty } : l
                                          ),
                                        }
                                      : prev
                                  );
                                }}
                                className="w-14 py-1 text-center rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] font-mono-num font-bold"
                              />
                              <span className="text-[11px] text-neutral-500 w-9">{line.uom}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditReqModal((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          items: prev.items.filter((l) => l.itemId !== line.itemId),
                                        }
                                      : prev
                                  )
                                }
                                className="p-1 text-neutral-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold mb-1">{tr('Keperluan / Catatan', 'Purpose / Notes')}</label>
                <textarea
                  rows={2}
                  value={editReqModal.note}
                  onChange={(e) => setEditReqModal({ ...editReqModal, note: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114]"
                />
              </div>

              {editReqModal.status === 'DITOLAK' && (
                <>
                  <div>
                    <label className="block font-semibold mb-1">
                      {tr('Alasan Penolakan', 'Rejection Reason')}
                    </label>
                    <input
                      type="text"
                      disabled={editReqModal.reopenToPending}
                      value={editReqModal.rejectionNote}
                      onChange={(e) => setEditReqModal({ ...editReqModal, rejectionNote: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#0F1114] disabled:opacity-50"
                    />
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none pt-0.5">
                    <input
                      type="checkbox"
                      checked={editReqModal.reopenToPending}
                      onChange={(e) => setEditReqModal({ ...editReqModal, reopenToPending: e.target.checked })}
                      className="rounded accent-current text-theme-primary"
                    />
                    <span className="font-medium">
                      {tr(
                        'Kembalikan status ke Menunggu Approval untuk ditinjau ulang',
                        'Revert status to Pending Approval for re-review'
                      )}
                    </span>
                  </label>
                </>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditReqModal(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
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
      )}

      {/* Modal Konfirmasi Hapus Antrean Approval */}
      {deleteReqTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-red-600">
                {tr('Hapus Data Antrean Approval?', 'Delete Approval Queue Entry?')}
              </h3>
              <button
                type="button"
                onClick={() => setDeleteReqTarget(null)}
                className="p-1 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0F1114] border border-neutral-200/80 dark:border-neutral-800 space-y-1">
              <div className="font-bold text-neutral-900 dark:text-white">
                {deleteReqTarget.requesterName} · {deleteReqTarget.requesterSection}
              </div>
              <div className="text-[11px] text-neutral-500 font-mono-num">
                {formatDateIndo(deleteReqTarget.requestDate, language)} ·{' '}
                {deleteReqTarget.items.map((it) => `${it.itemName} (${it.qty} ${it.uom})`).join(', ')}
              </div>
            </div>

            {deleteReqTarget.status === 'DISETUJUI' && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-start gap-1.5 leading-relaxed">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  {tr(
                    'Permintaan ini sudah disetujui sebelumnya. Menghapus entri ini hanya membersihkan riwayat antrean approval dan tidak mengubah saldo atau catatan di Transaksi Stok.',
                    'This request was previously approved. Deleting it only removes the approval queue entry and does not alter stock balances or Stock Transaction logs.'
                  )}
                </span>
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteReqTarget(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                {tr('Batal', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteRequest}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer"
              >
                {tr('Ya, Hapus', 'Yes, Delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Kelola Master Seksi & Jabatan HR (Terintegrasi Dropdown) */}
      {orgOptionsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form
            onSubmit={handleSaveOrgOptions}
            className="w-full max-w-xl rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-6 space-y-4 text-xs max-h-[90vh] flex flex-col shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-bold">
                  {tr('Kelola Pilihan Seksi & Jabatan HR', 'Manage HR Section & Job Title Options')}
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {tr(
                    'Tambah, ubah nama, atur urutan, atau hapus pilihan dropdown Seksi dan Jabatan. Perubahan nama otomatis menyelaraskan data karyawan terkait.',
                    'Add, rename, reorder, or remove Section and Job Title dropdown options. Renamed values automatically sync existing employee records.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOrgOptionsModal(null)}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Segmented Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800">
                <button
                  type="button"
                  onClick={() =>
                    setOrgOptionsModal({
                      ...orgOptionsModal,
                      tab: 'SECTIONS',
                      newInput: '',
                      editingKey: null,
                      editingDraft: '',
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    orgOptionsModal.tab === 'SECTIONS'
                      ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500'
                  }`}
                >
                  {tr('Seksi Departemen HR', 'HR Sections')} ({orgOptionsModal.sections.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setOrgOptionsModal({
                      ...orgOptionsModal,
                      tab: 'TITLES',
                      newInput: '',
                      editingKey: null,
                      editingDraft: '',
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer ${
                    orgOptionsModal.tab === 'TITLES'
                      ? 'bg-white dark:bg-[#171A1F] text-neutral-900 dark:text-white shadow-sm'
                      : 'text-neutral-500'
                  }`}
                >
                  {tr('Jabatan / Posisi', 'Job Titles')} ({orgOptionsModal.titles.length})
                </button>
              </div>

              <button
                type="button"
                onClick={handleResetOrgOptionsTab}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary text-neutral-600 dark:text-neutral-300 font-semibold transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {tr('Reset Default', 'Reset Default')}
              </button>
            </div>

            {/* Add New Option Input */}
            <div className="flex gap-2 shrink-0">
              <input
                type="text"
                value={orgOptionsModal.newInput}
                onChange={(e) => setOrgOptionsModal({ ...orgOptionsModal, newInput: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddOrgOption();
                  }
                }}
                placeholder={
                  orgOptionsModal.tab === 'SECTIONS'
                    ? tr('Ketik nama seksi HR baru, lalu klik Tambah...', 'Type new HR section name, then click Add...')
                    : tr('Contoh: Assistant Manager (AM) atau Intern (IN)...', 'Example: Assistant Manager (AM) or Intern (IN)...')
                }
                className="flex-1 px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]"
              />
              <button
                type="button"
                onClick={handleAddOrgOption}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {tr('Tambah', 'Add')}
              </button>
            </div>

            {/* Options List */}
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl">
              {(orgOptionsModal.tab === 'SECTIONS' ? orgOptionsModal.sections : orgOptionsModal.titles).map(
                (item, idx, arr) => {
                  const isEditing = orgOptionsModal.editingKey === item.key;
                  const usageCount =
                    orgOptionsModal.tab === 'SECTIONS'
                      ? employees.filter((em) => em.section === (item.original || item.value)).length
                      : employees.filter((em) => em.jabatan === (item.original || item.value)).length;
                  const isSuperAdminOption =
                    orgOptionsModal.tab === 'TITLES' && isSuperAdminJobTitle(item.value);

                  return (
                    <div
                      key={item.key}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <input
                            type="text"
                            autoFocus
                            value={orgOptionsModal.editingDraft}
                            onChange={(e) =>
                              setOrgOptionsModal({ ...orgOptionsModal, editingDraft: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveInlineOrgOption(item.key);
                              } else if (e.key === 'Escape') {
                                setOrgOptionsModal({ ...orgOptionsModal, editingKey: null, editingDraft: '' });
                              }
                            }}
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-theme-primary bg-white dark:bg-[#0F1114]"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveInlineOrgOption(item.key)}
                            className="p-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                            title={tr('Simpan', 'Save')}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setOrgOptionsModal({ ...orgOptionsModal, editingKey: null, editingDraft: '' })
                            }
                            className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                            title={tr('Batal', 'Cancel')}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="min-w-0 flex-1 flex items-center gap-2">
                            <span className="font-mono-num text-[11px] text-neutral-400 w-5 shrink-0">
                              {idx + 1}.
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-neutral-900 dark:text-white truncate flex items-center gap-1.5">
                                {isSuperAdminOption && (
                                  <ShieldCheck className="w-3.5 h-3.5 text-theme-primary shrink-0" />
                                )}
                                <span className="truncate">{item.value}</span>
                              </div>
                              {usageCount > 0 && (
                                <div className="text-[10px] text-neutral-400 font-mono-num">
                                  {usageCount} {tr('karyawan menggunakan opsi ini', 'employee(s) using this option')}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="inline-flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveOrgOption(idx, -1)}
                              className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:border-theme-primary disabled:opacity-30 cursor-pointer"
                              title={tr('Naikkan urutan', 'Move up')}
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === arr.length - 1}
                              onClick={() => handleMoveOrgOption(idx, 1)}
                              className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:border-theme-primary disabled:opacity-30 cursor-pointer"
                              title={tr('Turunkan urutan', 'Move down')}
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setOrgOptionsModal({
                                  ...orgOptionsModal,
                                  editingKey: item.key,
                                  editingDraft: item.value,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary font-semibold transition cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={arr.length <= 1}
                              onClick={() => handleDeleteOrgOption(item.key)}
                              className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-400 hover:border-red-400 hover:text-red-600 disabled:opacity-30 transition cursor-pointer"
                              title={tr('Hapus opsi', 'Remove option')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                }
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1 shrink-0">
              <button
                type="button"
                onClick={() => setOrgOptionsModal(null)}
                className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 font-semibold cursor-pointer"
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
      )}
    </div>
  );
};
