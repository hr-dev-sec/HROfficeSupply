import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Minus,
  Package,
  Pill,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { AppearanceControls } from '../components/common/AppearanceControls';
import { AjiuLogoBadge, AjinomotoLogoTile, HseLogoBadge } from '../components/common/BrandEmblems';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useSupplyHub } from '../context/SupplyHubContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import {
  getHrSections,
  type HrEmployee,
  type HrSection,
  type ItemRequest,
  type RequestItemType,
} from '../types';
import { formatDateIndo } from '../utils/format';
import { evaluatePkkExpiry, formatPkkExpiredLabel } from '../utils/pkkExpiry';

interface CartLine {
  itemId: string;
  itemName: string;
  jenis: RequestItemType;
  uom: string;
  qty: number;
  maxStock: number;
}

export const PublicRequestPage: React.FC = () => {
  const { user } = useAuth();
  const { store, createItemRequest } = useSupplyHub();
  const { activePreset, isDuoMode } = useTheme();
  const { tr, language } = useLanguage();
  const { toast } = useToast();
  const navigate = useNavigate();

  // Step 1: Identitas Karyawan Dept. HR
  const [sectionFilter, setSectionFilter] = useState<'ALL' | HrSection>('ALL');
  const [empSearch, setEmpSearch] = useState('');
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [nikInput, setNikInput] = useState('');

  // Step 2: Katalog Barang (Office Supplies, Overhead Goods & Obat PKK)
  const [supplyFilter, setSupplyFilter] = useState<'ALL' | RequestItemType>('ALL');
  const [itemSearch, setItemSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [note, setNote] = useState('');

  // Receipt after submit
  const [submittedRequest, setSubmittedRequest] = useState<{
    requesterName: string;
    requesterNik?: string;
    requesterSection: string;
    itemTypes: number;
    totalUnits: number;
    hasSupply: boolean;
    hasPkk: boolean;
  } | null>(null);

  // Status tracker popup & filter
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusSearch, setStatusSearch] = useState('');
  const [statusSection, setStatusSection] = useState<'ALL' | HrSection>('ALL');

  useEffect(() => {
    if (!statusModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setStatusModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [statusModalOpen]);

  const hrSections = useMemo(() => getHrSections(store.masterData), [store.masterData]);

  const activeEmployees = useMemo(
    () =>
      (store.employees || [])
        .filter((e) => e.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    [store.employees]
  );

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return activeEmployees.filter((e) => {
      if (sectionFilter !== 'ALL' && e.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        e.nik.toLowerCase().includes(q) ||
        e.jabatan.toLowerCase().includes(q) ||
        e.section.toLowerCase().includes(q)
      );
    });
  }, [activeEmployees, empSearch, sectionFilter]);

  const selectedEmployee: HrEmployee | undefined = useMemo(
    () => activeEmployees.find((e) => e.id === selectedEmpId),
    [activeEmployees, selectedEmpId]
  );

  const requiresNikVerification = Boolean(selectedEmployee && selectedEmployee.nik.trim().length > 0);
  const isNikVerified = useMemo(() => {
    if (!selectedEmployee) return false;
    if (!requiresNikVerification) return true;
    return nikInput.trim().toUpperCase() === selectedEmployee.nik.trim().toUpperCase();
  }, [nikInput, requiresNikVerification, selectedEmployee]);

  const catalogItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    const supplyEntries = store.items
      .filter((it) => !it.archived)
      .map((it) => ({
        id: it.id,
        itemName: it.itemName,
        jenis: it.jenis as RequestItemType,
        kategori: it.kategori,
        codeItem: it.codeItem,
        uom: it.uom,
        currentStock: it.currentStock,
        minStock: it.minStock,
        photoUrl: it.photoUrl,
        isPkk: false,
        isExpired: false,
        expiryBadge: '',
        expiryLevel: 'NO_EXPIRY' as const,
      }));

    const pkkEntries = (store.pkkMedicines || [])
      .filter((med) => !med.archived)
      .map((med) => {
        const ev = evaluatePkkExpiry(med.expiredDate);
        return {
          id: med.id,
          itemName: med.namaObat,
          jenis: 'OBAT_PKK' as RequestItemType,
          kategori: med.location || 'Klinik PKK',
          codeItem: med.codeObat,
          uom: med.uom,
          currentStock: med.currentStock,
          minStock: med.minStock,
          photoUrl: undefined as string | undefined,
          isPkk: true,
          isExpired: ev.level === 'EXPIRED',
          expiryBadge: med.expiredDate
            ? `ED: ${med.expiredLabel || formatPkkExpiredLabel(med.expiredDate, language)}`
            : '',
          expiryLevel: ev.level,
        };
      });

    return [...supplyEntries, ...pkkEntries]
      .filter((it) => (supplyFilter === 'ALL' ? true : it.jenis === supplyFilter))
      .filter((it) => {
        if (!q) return true;
        return (
          it.itemName.toLowerCase().includes(q) ||
          it.kategori.toLowerCase().includes(q) ||
          it.codeItem.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aAvail = a.currentStock > 0 && !a.isExpired;
        const bAvail = b.currentStock > 0 && !b.isExpired;
        if (aAvail && !bAvail) return -1;
        if (!aAvail && bAvail) return 1;
        return a.itemName.localeCompare(b.itemName, 'id');
      });
  }, [itemSearch, language, store.items, store.pkkMedicines, supplyFilter]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cart) map.set(c.itemId, c.qty);
    return map;
  }, [cart]);

  const totalUnits = useMemo(() => cart.reduce((sum, c) => sum + c.qty, 0), [cart]);

  const addToCart = (itemId: string) => {
    const supplyItem = store.items.find((i) => i.id === itemId);
    if (supplyItem) {
      if (supplyItem.currentStock <= 0) return;
      setCart((prev) => {
        const existing = prev.find((c) => c.itemId === itemId);
        if (existing) {
          const nextQty = Math.min(supplyItem.currentStock, existing.qty + 1);
          return prev.map((c) =>
            c.itemId === itemId ? { ...c, qty: nextQty, maxStock: supplyItem.currentStock } : c
          );
        }
        return [
          ...prev,
          {
            itemId: supplyItem.id,
            itemName: supplyItem.itemName,
            jenis: supplyItem.jenis,
            uom: supplyItem.uom,
            qty: 1,
            maxStock: supplyItem.currentStock,
          },
        ];
      });
      return;
    }

    const med = (store.pkkMedicines || []).find((m) => m.id === itemId);
    if (!med || med.currentStock <= 0) return;
    if (evaluatePkkExpiry(med.expiredDate).level === 'EXPIRED') {
      toast(
        tr('Obat sudah kedaluwarsa (Expired)', 'Medicine is already expired'),
        'error',
        tr('Obat yang sudah melewati tanggal Expired tidak dapat diajukan.', 'Expired medicines cannot be requested.')
      );
      return;
    }

    setCart((prev) => {
      const existing = prev.find((c) => c.itemId === itemId);
      if (existing) {
        const nextQty = Math.min(med.currentStock, existing.qty + 1);
        return prev.map((c) =>
          c.itemId === itemId ? { ...c, qty: nextQty, maxStock: med.currentStock } : c
        );
      }
      return [
        ...prev,
        {
          itemId: med.id,
          itemName: med.namaObat,
          jenis: 'OBAT_PKK',
          uom: med.uom,
          qty: 1,
          maxStock: med.currentStock,
        },
      ];
    });
  };

  const updateCartQty = (itemId: string, nextQty: number) => {
    setCart((prev) => {
      if (nextQty <= 0) return prev.filter((c) => c.itemId !== itemId);
      return prev.map((c) =>
        c.itemId === itemId ? { ...c, qty: Math.min(c.maxStock, Math.max(1, nextQty)) } : c
      );
    });
  };

  const removeFromCart = (itemId: string) => {
    setCart((prev) => prev.filter((c) => c.itemId !== itemId));
  };

  const handleSelectEmployee = (emp: HrEmployee) => {
    setSelectedEmpId(emp.id);
    setNikInput('');
    setSubmittedRequest(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee) {
      toast(tr('Pilih nama karyawan terlebih dahulu', 'Please select an employee first'), 'warning');
      return;
    }
    if (requiresNikVerification && !isNikVerified) {
      toast(
        tr('Verifikasi NIK tidak sesuai', 'NIK verification mismatch'),
        'error',
        tr(
          'Pastikan NIK sesuai dengan data karyawan yang dipilih.',
          'Make sure the NIK matches the selected employee record.'
        )
      );
      return;
    }
    if (cart.length === 0) {
      toast(tr('Pilih minimal 1 barang', 'Select at least 1 item'), 'warning');
      return;
    }

    const liveItemsById = new Map(store.items.map((it) => [it.id, it]));
    const livePkkById = new Map((store.pkkMedicines || []).map((m) => [m.id, m]));
    const stockConflict = cart.find((c) => {
      if (c.jenis === 'OBAT_PKK') {
        const med = livePkkById.get(c.itemId);
        return (
          !med ||
          med.archived ||
          med.currentStock < c.qty ||
          evaluatePkkExpiry(med.expiredDate).level === 'EXPIRED'
        );
      }
      const live = liveItemsById.get(c.itemId);
      return !live || live.archived || live.currentStock < c.qty;
    });
    if (stockConflict) {
      const availQty =
        stockConflict.jenis === 'OBAT_PKK'
          ? (() => {
              const m = livePkkById.get(stockConflict.itemId);
              return m && !m.archived && evaluatePkkExpiry(m.expiredDate).level !== 'EXPIRED'
                ? m.currentStock
                : 0;
            })()
          : (() => {
              const live = liveItemsById.get(stockConflict.itemId);
              return live && !live.archived ? live.currentStock : 0;
            })();
      if (stockConflict.jenis === 'OBAT_PKK') {
        toast(
          tr('Ketersediaan Obat PKK berubah', 'PKK medicine availability changed'),
          'warning',
          availQty <= 0
            ? tr(
                `"${stockConflict.itemName}" saat ini kosong atau sudah kedaluwarsa (Expired). Hapus dari keranjang terlebih dahulu.`,
                `"${stockConflict.itemName}" is currently out of stock or expired. Please remove it from your cart first.`
              )
            : tr(
                `Jumlah permintaan "${stockConflict.itemName}" melebihi ketersediaan di Klinik PKK. Kurangi jumlah terlebih dahulu.`,
                `Requested quantity for "${stockConflict.itemName}" exceeds Clinic PKK availability. Please reduce the quantity first.`
              )
        );
      } else {
        toast(
          tr('Stok barang berubah', 'Item stock changed'),
          'warning',
          tr(
            `Stok "${stockConflict.itemName}" saat ini tersedia ${availQty} ${stockConflict.uom}. Sesuaikan jumlah terlebih dahulu.`,
            `Current stock for "${stockConflict.itemName}" is ${availQty} ${stockConflict.uom}. Please adjust quantity first.`
          )
        );
      }
      return;
    }

    const requestDate = new Date().toISOString().slice(0, 10);
    const cleanNote =
      note.trim() ||
      tr(
        `Pengambilan kebutuhan ${selectedEmployee.section}`,
        `Supply request for ${selectedEmployee.section}`
      );
    const supplyCart = cart.filter((c) => c.jenis !== 'OBAT_PKK');
    const pkkCart = cart.filter((c) => c.jenis === 'OBAT_PKK');

    if (supplyCart.length > 0) {
      createItemRequest({
        employeeId: selectedEmployee.id,
        requesterNik: selectedEmployee.nik || undefined,
        requesterName: selectedEmployee.name,
        requesterSection: selectedEmployee.section,
        requestDate,
        source: 'PORTAL_DEPAN',
        items: supplyCart.map((c) => ({
          itemId: c.itemId,
          itemName: c.itemName,
          jenis: c.jenis,
          uom: c.uom,
          qty: c.qty,
        })),
        note: cleanNote,
      });
    }

    if (pkkCart.length > 0) {
      createItemRequest({
        employeeId: selectedEmployee.id,
        requesterNik: selectedEmployee.nik || undefined,
        requesterName: selectedEmployee.name,
        requesterSection: selectedEmployee.section,
        requestDate,
        source: 'PORTAL_DEPAN',
        items: pkkCart.map((c) => ({
          itemId: c.itemId,
          itemName: c.itemName,
          jenis: c.jenis,
          uom: c.uom,
          qty: c.qty,
        })),
        note: cleanNote,
      });
    }

    setSubmittedRequest({
      requesterName: selectedEmployee.name,
      requesterNik: selectedEmployee.nik || undefined,
      requesterSection: selectedEmployee.section,
      itemTypes: cart.length,
      totalUnits: cart.reduce((s, it) => s + it.qty, 0),
      hasSupply: supplyCart.length > 0,
      hasPkk: pkkCart.length > 0,
    });
    setCart([]);
    setNote('');
    setNikInput('');
    toast(
      tr('Permintaan pengambilan berhasil dikirim', 'Supply request submitted'),
      'success',
      pkkCart.length > 0 && supplyCart.length === 0
        ? tr('Menunggu persetujuan Tim Klinik PKK.', 'Awaiting PKK Clinic Team approval.')
        : pkkCart.length > 0 && supplyCart.length > 0
        ? tr(
            'Permintaan perlengkapan & obat PKK diteruskan ke PIC terkait.',
            'Supply and PKK medicine requests routed to respective PICs.'
          )
        : tr('Menunggu persetujuan PIC / Admin HR.', 'Awaiting HR PIC / Admin approval.')
    );
  };

  const recentRequests = useMemo(() => {
    const q = statusSearch.trim().toLowerCase();
    return store.itemRequests
      .filter((r) => (statusSection === 'ALL' ? true : r.requesterSection === statusSection))
      .filter((r) => {
        if (!q) return true;
        return (
          r.requesterName.toLowerCase().includes(q) ||
          (r.requesterNik || '').toLowerCase().includes(q) ||
          r.requesterSection.toLowerCase().includes(q) ||
          r.items.some((it) => it.itemName.toLowerCase().includes(q))
        );
      })
      .slice(0, 20);
  }, [statusSearch, statusSection, store.itemRequests]);

  const statusSummary = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of recentRequests) {
      if (r.status === 'MENUNGGU') pending += 1;
      else if (r.status === 'DISETUJUI') approved += 1;
      else if (r.status === 'DITOLAK') rejected += 1;
    }
    return { pending, approved, rejected };
  }, [recentRequests]);

  const totalPendingRequests = useMemo(
    () => store.itemRequests.filter((r) => r.status === 'MENUNGGU').length,
    [store.itemRequests]
  );

  const canSubmit = Boolean(selectedEmployee && isNikVerified && cart.length > 0);

  return (
    <div className="min-h-screen flex flex-col bg-theme-canvas text-[#1A1D21] dark:text-[#F4F5F7] transition-colors duration-300">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 px-3 sm:px-6 lg:px-10 pt-3">
        <div
          className={`w-full max-w-[1440px] mx-auto rounded-2xl border backdrop-blur-2xl transition-colors duration-300 ${
            isDuoMode
              ? 'bg-[#111318]/95 text-neutral-100 shadow-[0_14px_36px_-14px_rgba(0,0,0,0.45)]'
              : 'bg-white/88 dark:bg-[#12151B]/90 shadow-[0_10px_32px_-14px_rgba(24,26,32,0.14)]'
          }`}
          style={{
            borderColor: isDuoMode
              ? 'rgba(255, 255, 255, 0.14)'
              : `rgba(var(--brand-accent-rgb), 0.28)`,
          }}
        >
          <div
            className="h-[2px] w-full rounded-t-2xl opacity-85"
            style={{
              background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.accent}, transparent)`,
            }}
          />
          <div className="px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
            <Link to="/" className="flex items-center gap-3 whitespace-nowrap shrink-0">
              <AjinomotoLogoTile size="sm" />
              <span className="font-display font-extrabold text-[16px] tracking-tight">
                HR SupplyHub
              </span>
            </Link>

            <nav
              className={`hidden lg:flex items-center gap-6 text-xs font-semibold ${
                isDuoMode ? 'text-neutral-300' : 'text-neutral-600 dark:text-neutral-300'
              }`}
            >
              <Link to="/" className="hover:text-theme-primary transition-colors whitespace-nowrap shrink-0">
                {tr('Beranda', 'Home')}
              </Link>
              <a href="#form-pengambilan" className="text-theme-primary whitespace-nowrap shrink-0">
                {tr('Form Pengambilan', 'Request Form')}
              </a>
              <button
                type="button"
                onClick={() => setStatusModalOpen(true)}
                className="hover:text-theme-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {tr('Pantau Status', 'Track Status')}
              </button>
            </nav>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <div className="hidden md:flex items-center gap-2 pr-1">
                <AjiuLogoBadge size="sm" />
                <HseLogoBadge size="sm" />
              </div>
              <AppearanceControls compact onDarkSurface={isDuoMode} />
              <button
                type="button"
                onClick={() => navigate(user ? '/app/requests' : '/login')}
                className="px-4 py-2 rounded-xl bg-theme-primary text-white text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                {user ? tr('Buka Dashboard', 'Open Dashboard') : tr('Masuk Admin', 'Admin Sign In')}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="form-pengambilan" className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 py-6 sm:py-8 space-y-8">
        {/* Page Heading */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-neutral-200/80 dark:border-neutral-800 pb-5">
          <div className="space-y-1.5">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-theme-primary transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {tr('Kembali ke Beranda', 'Back to Home')}
            </Link>
            <h1 className="text-2xl sm:text-3xl font-extrabold font-display tracking-tight">
              {tr(
                'Form Pengambilan Office Supplies, Overhead Goods & Obat PKK',
                'Office Supplies, Overhead Goods & PKK Medicines Request Form'
              )}
            </h1>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400">
              {tr(
                `Departemen Human Resources · Seksi ${hrSections.join(', ')} · PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory`,
                `Human Resources Department · Sections: ${hrSections.join(', ')} · PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory`
              )}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row md:flex-col items-start sm:items-center md:items-end justify-between gap-3 shrink-0">
            <div className="text-xs text-neutral-500 dark:text-neutral-400 md:text-right">
              <div className="font-semibold text-neutral-800 dark:text-neutral-200">
                {tr('Alur Pengambilan Barang', 'Supply Request Flow')}
              </div>
              <div>
                {tr(
                  '1. Pilih Nama & Verifikasi NIK · 2. Pilih Barang · 3. Approval PIC HR',
                  '1. Select Name & Verify NIK · 2. Pick Items · 3. HR PIC Approval'
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#14171D] hover:border-theme-primary hover:text-theme-primary text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ClipboardList className="w-4 h-4 text-theme-primary" />
              <span>{tr('Pantau Status Pengambilan', 'Track Request Status')}</span>
              {totalPendingRequests > 0 && (
                <span className="font-mono-num text-[11px] font-bold text-amber-600 dark:text-amber-400">
                  ({totalPendingRequests})
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Receipt Banner after successful submit */}
        {submittedRequest && (
          <div className="p-5 sm:p-6 rounded-2xl border border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-bold text-sm">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {tr('Permintaan Pengambilan Berhasil Dikirim', 'Supply Request Submitted Successfully')}
              </div>
              <p className="text-xs text-neutral-700 dark:text-neutral-300">
                {tr('Pemohon:', 'Requester:')} <strong>{submittedRequest.requesterName}</strong>
                {submittedRequest.requesterNik ? ` (${submittedRequest.requesterNik})` : ''} ·{' '}
                {submittedRequest.requesterSection} ·{' '}
                <span className="font-mono-num">
                  {submittedRequest.itemTypes} {tr('jenis barang', 'item types')} (
                  {submittedRequest.totalUnits} {tr('unit', 'units')})
                </span>
              </p>
              <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
                {tr('Status saat ini:', 'Current status:')}{' '}
                <strong>
                  {submittedRequest.hasPkk && !submittedRequest.hasSupply
                    ? tr('Menunggu Approval Tim Klinik PKK', 'Awaiting PKK Clinic Team Approval')
                    : submittedRequest.hasPkk && submittedRequest.hasSupply
                    ? tr(
                        'Menunggu Approval PIC HR & Tim Klinik PKK (otomatis dipisah per kategori)',
                        'Awaiting HR PIC & PKK Clinic Approval (split by category)'
                      )
                    : tr('Menunggu Approval PIC / Admin HR', 'Awaiting HR PIC / Admin Approval')}
                </strong>
                .{' '}
                {tr(
                  'Stok akan otomatis tercatat setelah disetujui oleh PIC.',
                  'Stock will be deducted automatically once approved by the PIC.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setStatusModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-emerald-600/40 bg-white dark:bg-[#14171D] text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                {tr('Pantau Status', 'Track Status')}
              </button>
              <button
                type="button"
                onClick={() => setSubmittedRequest(null)}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                {tr('Buat Pengambilan Baru', 'Create New Request')}
              </button>
            </div>
          </div>
        )}

        {/* 2-Column Interactive Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Step 1 (Employee) + Step 2 (Item Catalog) */}
          <div className="lg:col-span-7 space-y-6">
            {/* Step 1: Identitas Karyawan */}
            <section className="p-5 sm:p-6 rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#14171D] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-theme-primary" />
                    {tr('01. Identitas Karyawan Departemen HR', '01. HR Department Employee Identity')}
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {tr(
                      'Pilih nama Anda dari database karyawan Departemen HR lalu konfirmasi NIK.',
                      'Select your name from the HR employee directory and confirm your NIK.'
                    )}
                  </p>
                </div>
                {selectedEmployee && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEmpId('');
                      setNikInput('');
                    }}
                    className="text-xs font-semibold text-theme-primary hover:underline cursor-pointer"
                  >
                    {tr('Ganti Karyawan', 'Change Employee')}
                  </button>
                )}
              </div>

              {!selectedEmployee ? (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={empSearch}
                        onChange={(e) => setEmpSearch(e.target.value)}
                        placeholder={tr('Ketik nama karyawan atau jabatan...', 'Type employee name or role...')}
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0F1114] text-xs focus:outline-none focus:border-theme-primary"
                      />
                    </div>
                    <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800/80 text-xs shrink-0 overflow-x-auto">
                      {(['ALL', ...hrSections] as const).map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setSectionFilter(sec)}
                          className={`px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap transition cursor-pointer ${
                            sectionFilter === sec
                              ? 'bg-white dark:bg-[#1A1E26] text-neutral-900 dark:text-white shadow-sm'
                              : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                          }`}
                        >
                          {sec === 'ALL' ? tr('Semua Seksi', 'All Sections') : sec}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredEmployees.length === 0 ? (
                    <div className="py-8 text-center text-xs text-neutral-500 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-xl">
                      {tr(
                        'Nama karyawan tidak ditemukan. Hubungi Admin HR untuk mendaftarkan nama Anda di Database Karyawan HR.',
                        'Employee not found. Contact HR Admin to register your name in the HR Employee Directory.'
                      )}
                    </div>
                  ) : (
                    <div className="max-h-60 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/80 border border-neutral-200/80 dark:border-neutral-800 rounded-xl">
                      {filteredEmployees.map((emp) => (
                        <button
                          key={emp.id}
                          type="button"
                          onClick={() => handleSelectEmployee(emp)}
                          className="w-full px-4 py-3 text-left hover:bg-neutral-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-3 transition cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                              {emp.name}
                            </div>
                            <div className="text-[11px] text-neutral-500 truncate">
                              {emp.section}
                              {emp.jabatan ? ` · ${emp.jabatan}` : ''}
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-theme-primary shrink-0">
                            {tr('Pilih', 'Select')}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-100 dark:border-neutral-800 text-xs">
                    <div>
                      <div className="text-sm font-bold text-neutral-900 dark:text-white">
                        {selectedEmployee.name}
                      </div>
                      <div className="text-neutral-500 mt-0.5">
                        {tr('Seksi:', 'Section:')}{' '}
                        <strong className="text-neutral-800 dark:text-neutral-200">
                          {selectedEmployee.section}
                        </strong>
                        {selectedEmployee.jabatan ? ` · ${selectedEmployee.jabatan}` : ''}
                      </div>
                    </div>
                    {isNikVerified && (
                      <div className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                        <ShieldCheck className="w-4 h-4" />
                        {tr('Identitas Terverifikasi', 'Identity Verified')}
                      </div>
                    )}
                  </div>

                  {requiresNikVerification && (
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold">
                        {tr('Verifikasi NIK Karyawan *', 'Employee NIK Verification *')}
                      </label>
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                        <input
                          type="text"
                          value={nikInput}
                          onChange={(e) => setNikInput(e.target.value)}
                          placeholder={tr(
                            'Masukkan NIK Anda sesuai data HR...',
                            'Enter your NIK as recorded in HR...'
                          )}
                          autoComplete="off"
                          className={`flex-1 px-3.5 py-2.5 rounded-xl border text-xs font-mono-num uppercase focus:outline-none ${
                            nikInput.trim().length === 0
                              ? 'border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] focus:border-theme-primary'
                              : isNikVerified
                              ? 'border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20'
                              : 'border-red-400 bg-red-50/40 dark:bg-red-950/20'
                          }`}
                        />
                        <span className="text-[11px] text-neutral-500 shrink-0">
                          {nikInput.trim().length === 0
                            ? tr(
                                'Diperlukan untuk mencegah salah pilih nama',
                                'Required to prevent selecting the wrong employee'
                              )
                            : isNikVerified
                            ? tr('NIK cocok', 'NIK matched')
                            : tr('NIK tidak sesuai dengan nama terpilih', 'NIK does not match selected name')}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Step 2: Katalog Barang */}
            <section className="p-5 sm:p-6 rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#14171D] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold flex items-center gap-2">
                    <Package className="w-4 h-4 text-theme-primary" />
                    {tr('02. Pilih Barang yang Akan Diambil', '02. Select Supplies to Request')}
                  </h2>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    {tr(
                      'Tersedia Office Supplies, Overhead Goods & Obat PKK. Anda dapat menambahkan lebih dari satu item.',
                      'Includes Office Supplies, Overhead Goods & PKK Medicines. You can add multiple items.'
                    )}
                  </p>
                </div>
                <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800/80 text-xs shrink-0 overflow-x-auto">
                  {(
                    [
                      { id: 'ALL', label: tr('Semua', 'All') },
                      { id: 'OFFICE_SUPPLIES', label: 'Office Supplies' },
                      { id: 'OVERHEAD_GOODS', label: 'Overhead Goods' },
                      { id: 'OBAT_PKK', label: tr('Obat PKK', 'PKK Medicines') },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSupplyFilter(opt.id)}
                      className={`px-2.5 py-1.5 rounded-lg font-semibold whitespace-nowrap transition cursor-pointer ${
                        supplyFilter === opt.id
                          ? 'bg-white dark:bg-[#1A1E26] text-neutral-900 dark:text-white shadow-sm'
                          : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  placeholder={tr(
                    'Cari nama barang, kategori, atau kode item...',
                    'Search item name, category, or item code...'
                  )}
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0F1114] text-xs focus:outline-none focus:border-theme-primary"
                />
              </div>

              <div className="max-h-[440px] overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/80 border border-neutral-200/80 dark:border-neutral-800 rounded-xl">
                {catalogItems.length === 0 ? (
                  <div className="py-10 text-center text-xs text-neutral-500">
                    {tr(
                      'Tidak ada barang yang cocok dengan pencarian Anda.',
                      'No items match your search.'
                    )}
                  </div>
                ) : (
                  catalogItems.map((it) => {
                    const inCartQty = cartQtyMap.get(it.id) || 0;
                    const outOfStock = it.currentStock <= 0;
                    const unavailable = outOfStock || it.isExpired;
                    return (
                      <div
                        key={it.id}
                        className={`px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                          unavailable ? 'opacity-60 bg-neutral-50/60 dark:bg-neutral-900/40' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {it.photoUrl ? (
                            <img
                              src={it.photoUrl}
                              alt={it.itemName}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-lg object-cover border border-neutral-200 dark:border-neutral-700 shrink-0"
                            />
                          ) : it.isPkk ? (
                            <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-center justify-center text-emerald-700 dark:text-emerald-400 shrink-0">
                              <Pill className="w-4 h-4" />
                            </div>
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-400 shrink-0">
                              <Package className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-neutral-900 dark:text-white truncate">
                              {it.itemName}
                            </div>
                            <div className="text-[11px] text-neutral-500 flex flex-wrap items-center gap-x-1.5">
                              <span>
                                {it.jenis === 'OFFICE_SUPPLIES'
                                  ? 'Office Supplies'
                                  : it.jenis === 'OVERHEAD_GOODS'
                                  ? 'Overhead Goods'
                                  : tr('Obat PKK', 'PKK Medicines')}
                              </span>
                              <span>·</span>
                              <span>{it.kategori}</span>
                              {it.codeItem && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono-num">{it.codeItem}</span>
                                </>
                              )}
                              {it.expiryBadge && (
                                <>
                                  <span>·</span>
                                  <span
                                    className={`font-semibold ${
                                      it.expiryLevel === 'EXPIRED'
                                        ? 'text-red-600'
                                        : it.expiryLevel === 'CRITICAL_3M' || it.expiryLevel === 'WARNING_6M'
                                        ? 'text-amber-600'
                                        : 'text-neutral-500'
                                    }`}
                                  >
                                    {it.expiryBadge}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          {it.isPkk ? (
                            <div className="text-right">
                              <div
                                className={`font-bold ${
                                  it.isExpired || outOfStock
                                    ? 'text-red-600'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {it.isExpired
                                  ? tr('Expired', 'Expired')
                                  : outOfStock
                                  ? tr('Stok Habis', 'Out of Stock')
                                  : tr('Tersedia', 'Available')}
                              </div>
                            </div>
                          ) : (
                            <div className="text-right">
                              <div
                                className={`font-mono-num font-bold ${
                                  it.isExpired || outOfStock
                                    ? 'text-red-600'
                                    : it.currentStock <= it.minStock
                                    ? 'text-amber-600'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {it.isExpired
                                  ? tr('Expired', 'Expired')
                                  : outOfStock
                                  ? tr('Stok Habis', 'Out of Stock')
                                  : `${it.currentStock} ${it.uom}`}
                              </div>
                              {!unavailable && (
                                <div className="text-[10px] text-neutral-400">
                                  {tr('Tersedia', 'Available')}
                                </div>
                              )}
                            </div>
                          )}

                          {inCartQty > 0 ? (
                            <div
                              className="inline-flex items-center gap-1 rounded-xl border p-0.5"
                              style={{
                                borderColor: 'rgba(var(--brand-primary-rgb), 0.4)',
                                backgroundColor: 'rgba(var(--brand-primary-rgb), 0.06)',
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => updateCartQty(it.id, inCartQty - 1)}
                                className="w-7 h-7 rounded-lg hover:bg-white dark:hover:bg-neutral-800 flex items-center justify-center cursor-pointer"
                                aria-label={tr('Kurangi jumlah', 'Decrease quantity')}
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="w-7 text-center font-mono-num font-bold">
                                {inCartQty}
                              </span>
                              <button
                                type="button"
                                disabled={inCartQty >= it.currentStock}
                                onClick={() => updateCartQty(it.id, inCartQty + 1)}
                                className="w-7 h-7 rounded-lg hover:bg-white dark:hover:bg-neutral-800 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                                aria-label={tr('Tambah jumlah', 'Increase quantity')}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={unavailable}
                              onClick={() => addToCart(it.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 hover:border-theme-primary hover:text-theme-primary disabled:opacity-40 disabled:cursor-not-allowed font-semibold transition cursor-pointer whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {tr('Tambah', 'Add')}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* Right: Keranjang & Kirim Pengajuan */}
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 lg:sticky lg:top-24 p-5 sm:p-6 rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#14171D] space-y-5"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-theme-primary" />
                  {tr('03. Ringkasan Pengambilan', '03. Request Summary')}
                </h2>
                <p className="text-[11px] text-neutral-500 mt-0.5 font-mono-num">
                  {cart.length} {tr('jenis barang', 'item types')} · {totalUnits}{' '}
                  {tr('total unit', 'total units')}
                </p>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs font-semibold text-neutral-500 hover:text-red-600 cursor-pointer"
                >
                  {tr('Kosongkan', 'Clear')}
                </button>
              )}
            </div>

            {/* Selected employee summary */}
            <div className="text-xs space-y-1 pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div className="text-[11px] font-semibold text-neutral-500">
                {tr('Pemohon', 'Requester')}
              </div>
              {selectedEmployee ? (
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-neutral-900 dark:text-white">
                      {selectedEmployee.name}
                    </span>
                    <span className="text-neutral-500"> · {selectedEmployee.section}</span>
                  </div>
                  <span
                    className={`text-[11px] font-semibold ${
                      isNikVerified ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  >
                    {isNikVerified
                      ? tr('NIK Terverifikasi', 'NIK Verified')
                      : tr('Belum Verifikasi NIK', 'NIK Pending')}
                  </span>
                </div>
              ) : (
                <div className="text-neutral-400">
                  {tr('Belum memilih nama karyawan di Langkah 01', 'No employee selected in Step 01')}
                </div>
              )}
            </div>

            {/* Cart items */}
            {cart.length === 0 ? (
              <div className="py-8 text-center text-xs text-neutral-500 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-xl">
                {tr('Keranjang masih kosong. Klik', 'Cart is empty. Click')}{' '}
                <strong>+ {tr('Tambah', 'Add')}</strong>{' '}
                {tr('pada daftar barang di samping.', 'on the item list beside.')}
              </div>
            ) : (
              <div className="max-h-64 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {cart.map((line) => (
                  <div key={line.itemId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold truncate">{line.itemName}</div>
                      <div className="text-[11px] text-neutral-500 font-mono-num">
                        {line.jenis === 'OFFICE_SUPPLIES'
                          ? 'Office Supplies'
                          : line.jenis === 'OVERHEAD_GOODS'
                          ? 'Overhead Goods'
                          : tr('Obat PKK', 'PKK Medicines')}
                        {line.jenis === 'OBAT_PKK'
                          ? ` · ${line.uom}`
                          : ` · ${tr('Maks', 'Max')} ${line.maxStock} ${line.uom}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(line.itemId, line.qty - 1)}
                        className="w-7 h-7 rounded-lg border border-neutral-200 dark:border-neutral-700 flex items-center justify-center hover:border-theme-primary cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={line.maxStock}
                        value={line.qty}
                        onChange={(e) => updateCartQty(line.itemId, Number(e.target.value) || 1)}
                        className="w-12 py-1 text-center rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] font-mono-num font-bold"
                      />
                      <button
                        type="button"
                        disabled={line.qty >= line.maxStock}
                        onClick={() => updateCartQty(line.itemId, line.qty + 1)}
                        className="w-7 h-7 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 flex items-center justify-center hover:border-theme-primary cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFromCart(line.itemId)}
                        className="p-1.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                        aria-label={tr('Hapus item', 'Remove item')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Keperluan */}
            <div className="space-y-1.5 text-xs">
              <label className="block font-semibold">
                {tr('Keperluan / Catatan', 'Purpose / Notes')}
              </label>
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={tr(
                  'Contoh: Keperluan training karyawan baru / operasional meja HR...',
                  'e.g., New hire training / HR desk operations...'
                )}
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0F1114] focus:outline-none focus:border-theme-primary"
              />
            </div>

            <div className="space-y-2">
              <button
                type="submit"
                disabled={!canSubmit}
                className="w-full py-3 rounded-xl text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed transition cursor-pointer"
                style={{
                  background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.primaryHover})`,
                  boxShadow: `0 12px 28px -10px rgba(var(--brand-primary-rgb), 0.52)`,
                }}
              >
                <ClipboardCheck className="w-4 h-4" />
                {tr('Kirim Permintaan Pengambilan', 'Submit Supply Request')}
              </button>
              <p className="text-[11px] text-neutral-500 text-center leading-relaxed">
                {tr(
                  'Permintaan akan masuk ke antrean PIC / Admin HR. Stok baru terpotong setelah PIC mengklik Setujui.',
                  'Your request enters the HR PIC / Admin queue. Stock is only deducted after PIC approval.'
                )}
              </p>
            </div>
          </form>
        </div>

      </main>

      {/* Popup Pemantauan Progress Request Karyawan Dept. HR */}
      {statusModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-tracker-modal-title"
          onClick={() => setStatusModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/50 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#14171D] shadow-2xl overflow-hidden"
          >
            {/* Top accent hairline matching app theme */}
            <div
              className="h-[3px] w-full shrink-0"
              style={{
                background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.accent}, transparent)`,
              }}
            />

            {/* Popup Header */}
            <div className="px-5 sm:px-7 pt-5 sm:pt-6 pb-4 flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-bold text-theme-primary">
                  {tr('Pemantauan Mandiri Karyawan Dept. HR', 'HR Employee Self-Service Tracking')}
                </div>
                <h2
                  id="status-tracker-modal-title"
                  className="text-xl sm:text-2xl font-extrabold font-display tracking-tight text-neutral-900 dark:text-white"
                >
                  {tr(
                    'Pantau Status Pengambilan Karyawan Dept. HR',
                    'Track HR Employee Request Status'
                  )}
                </h2>
                <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
                  {tr(
                    'Cek apakah permintaan Anda masih menunggu persetujuan PIC, sudah disetujui, atau ditolak.',
                    'Check whether your request is pending PIC review, approved, or rejected.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStatusModalOpen(false)}
                aria-label={tr('Tutup jendela pemantauan', 'Close tracking modal')}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter & Search Bar */}
            <div className="px-5 sm:px-7 pb-4 space-y-3 border-b border-neutral-100 dark:border-neutral-800/90">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={statusSearch}
                    onChange={(e) => setStatusSearch(e.target.value)}
                    placeholder={tr('Cari nama karyawan / barang...', 'Search employee / item...')}
                    className="w-full pl-10 pr-8 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-neutral-50/70 dark:bg-[#0F1114] text-xs focus:outline-none focus:border-theme-primary"
                  />
                  {statusSearch && (
                    <button
                      type="button"
                      onClick={() => setStatusSearch('')}
                      aria-label={tr('Hapus pencarian', 'Clear search')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="inline-flex items-center p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800/80 overflow-x-auto shrink-0">
                  {(['ALL', ...hrSections] as const).map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setStatusSection(sec)}
                      className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        statusSection === sec
                          ? 'bg-white dark:bg-[#1A1E26] text-neutral-900 dark:text-white shadow-sm'
                          : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                      }`}
                    >
                      {sec === 'ALL' ? tr('Semua', 'All') : sec}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quiet unboxed summary metadata */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 font-mono-num">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    {tr('Menampilkan', 'Showing')}{' '}
                    <strong className="text-neutral-800 dark:text-neutral-200">
                      {recentRequests.length}
                    </strong>{' '}
                    {tr('permintaan', 'requests')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-600 dark:text-amber-400 font-semibold">
                    {statusSummary.pending} {tr('Menunggu', 'Pending')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    {statusSummary.approved} {tr('Disetujui', 'Approved')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-red-600 dark:text-red-400 font-semibold">
                    {statusSummary.rejected} {tr('Ditolak', 'Rejected')}
                  </span>
                </div>
                <span className="text-neutral-400">
                  {tr('Maks. 20 riwayat terbaru', 'Latest 20 records')}
                </span>
              </div>
            </div>

            {/* Scrollable Progress Cards List */}
            <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-5 space-y-4">
              {recentRequests.length === 0 ? (
                <div className="py-12 text-center space-y-2 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
                  <ClipboardList className="w-8 h-8 text-neutral-300 dark:text-neutral-600 mx-auto" />
                  <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    {tr(
                      'Belum ada riwayat permintaan untuk filter ini.',
                      'No request history for this filter.'
                    )}
                  </p>
                </div>
              ) : (
                recentRequests.map((req) => {
                  const isPending = req.status === 'MENUNGGU';
                  const isApproved = req.status === 'DISETUJUI';
                  const isRejected = req.status === 'DITOLAK';

                  return (
                    <article
                      key={req.id}
                      className="rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/40 dark:bg-[#0F1114]/70 p-4 sm:p-5 space-y-3.5 transition-colors hover:border-neutral-300 dark:hover:border-neutral-700"
                    >
                      {/* Card Header: Date, Employee & Section + Status Approval */}
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono-num text-neutral-500 dark:text-neutral-400">
                            <span>{formatDateIndo(req.requestDate, language)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{req.requesterSection}</span>
                            {req.requesterNik && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{req.requesterNik}</span>
                              </>
                            )}
                          </div>
                          <h3 className="text-sm sm:text-base font-bold text-neutral-900 dark:text-white leading-snug">
                            {req.requesterName}
                          </h3>
                        </div>

                        <div className="sm:text-right shrink-0">
                          {isPending && (
                            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                              <Clock className="w-4 h-4 shrink-0" />
                              {tr('Menunggu Approval', 'Pending Approval')}
                            </span>
                          )}
                          {isApproved && (
                            <div className="inline-flex flex-col sm:items-end">
                              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                                {tr('Disetujui', 'Approved')}
                              </span>
                              {req.processedByName && (
                                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                  {tr('oleh', 'by')} {req.processedByName}
                                </span>
                              )}
                            </div>
                          )}
                          {isRejected && (
                            <div className="inline-flex flex-col sm:items-end">
                              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-red-600 dark:text-red-400 whitespace-nowrap">
                                <XCircle className="w-4 h-4 shrink-0" />
                                {tr('Ditolak', 'Rejected')}
                              </span>
                              {req.processedByName && (
                                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                  {tr('oleh', 'by')} {req.processedByName}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Requested Items & Purpose Details (All existing details preserved) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                        <div className="space-y-0.5">
                          <div className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                            {tr('Barang Diminta', 'Requested Items')}
                          </div>
                          <div className="text-neutral-800 dark:text-neutral-200 leading-relaxed font-medium">
                            {req.items
                              .map((it) => `${it.itemName} (${it.qty} ${it.uom})`)
                              .join(', ')}
                          </div>
                        </div>

                        <div className="space-y-0.5">
                          <div className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                            {tr('Keperluan', 'Purpose')}
                          </div>
                          <div className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                            {req.note || '-'}
                          </div>
                          {isRejected && req.rejectionNote && (
                            <div className="text-[11px] font-medium text-red-600 dark:text-red-400 pt-0.5">
                              {tr('Alasan:', 'Reason:')} {req.rejectionNote}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* 3-Stage Progress Timeline (Modeled after reference self-service tracker) */}
                      <div className="pt-3 border-t border-neutral-200/70 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        {/* Stage 1: Diajukan */}
                        <div className="space-y-0.5">
                          <div className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{tr('1. Diajukan', '1. Submitted')}</span>
                          </div>
                          <div className="text-[11px] font-mono-num text-neutral-500 dark:text-neutral-400 pl-5">
                            {formatDateIndo(req.requestDate, language)}
                          </div>
                        </div>

                        {/* Stage 2: Review PIC HR */}
                        <div className="space-y-0.5">
                          <div
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              isPending
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {isPending ? (
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{tr('2. Review PIC HR', '2. HR PIC Review')}</span>
                          </div>
                          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 pl-5">
                            {isPending
                              ? tr('Sedang ditinjau PIC HR', 'Under HR PIC review')
                              : req.processedByName
                              ? `${tr('Ditinjau oleh', 'Reviewed by')} ${req.processedByName}`
                              : tr('Selesai ditinjau', 'Review completed')}
                          </div>
                        </div>

                        {/* Stage 3: Keputusan */}
                        <div className="space-y-0.5">
                          <div
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              isPending
                                ? 'text-neutral-400 dark:text-neutral-500'
                                : isApproved
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {isPending ? (
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            ) : isApproved ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>{tr('3. Keputusan', '3. Decision')}</span>
                          </div>
                          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 pl-5">
                            {isPending
                              ? tr('Menunggu Approval', 'Pending Approval')
                              : isApproved
                              ? tr('Disetujui · Siap diambil', 'Approved · Ready for pickup')
                              : tr('Ditolak', 'Rejected')}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            {/* Popup Footer */}
            <div className="px-5 sm:px-7 py-3.5 border-t border-neutral-100 dark:border-neutral-800/90 bg-neutral-50/70 dark:bg-[#101318] flex items-center justify-between gap-3 text-xs">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                {tr(
                  'Status diperbarui otomatis setelah PIC / Admin HR memproses permintaan.',
                  'Status updates automatically once HR PIC / Admin processes the request.'
                )}
              </span>
              <button
                type="button"
                onClick={() => setStatusModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {tr('Tutup', 'Close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
