import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Minus,
  Pill,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useSupplyHub } from '../../context/SupplyHubContext';
import { useToast } from '../../context/ToastContext';
import type { PkkMedicineItem, PkkTransactionType } from '../../types';
import { evaluatePkkExpiry, formatPkkExpiredLabel } from '../../utils/pkkExpiry';

export type PkkQuickModalTab = 'AMBIL' | 'TAMBAH_STOK' | 'OBAT_BARU';

const PKK_UOM_OPTIONS = [
  'PCS',
  'TAB',
  'KAP',
  'CAP',
  'STRIP',
  'BOX',
  'BOTOL',
  'TUBE',
  'SACHET',
  'AMP',
  'VIAL',
  'FLS',
  'ROLL',
  'PAC',
  'SET',
  'POT',
];

interface PkkQuickOperationsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: PkkQuickModalTab;
  initialMedicineId?: string;
  initialTxType?: PkkTransactionType;
}

export const PkkQuickOperationsModal: React.FC<PkkQuickOperationsModalProps> = ({
  open,
  onClose,
  initialTab = 'AMBIL',
  initialMedicineId,
  initialTxType,
}) => {
  const { user, canOperatePkk } = useAuth();
  const { store, recordPkkTransactions, upsertPkkMedicine } = useSupplyHub();
  const { tr, language } = useLanguage();
  const { toast } = useToast();

  const activeMedicines = useMemo(
    () =>
      (store.pkkMedicines || [])
        .filter((m) => !m.archived)
        .sort((a, b) => a.codeObat.localeCompare(b.codeObat, 'id')),
    [store.pkkMedicines]
  );

  const [tab, setTab] = useState<PkkQuickModalTab>(initialTab);
  const [medSearch, setMedSearch] = useState('');
  const [selectedMedId, setSelectedMedId] = useState('');
  const [takeType, setTakeType] = useState<
    'PAKAI_PKK' | 'PAKAI_DEPT' | 'PAKAI_P3K' | 'EXPIRED_DISPOSAL'
  >('PAKAI_PKK');
  const [qty, setQty] = useState<number>(1);
  const [txDate, setTxDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [refNo, setRefNo] = useState('');
  const [note, setNote] = useState('');

  // New medicine fields
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newUom, setNewUom] = useState('TAB');
  const [newNoExpiry, setNewNoExpiry] = useState(false);
  const [newExpiredDate, setNewExpiredDate] = useState('2028-12');
  const [newStock, setNewStock] = useState('0');
  const [newMinStock, setNewMinStock] = useState('2');
  const [newLocation, setNewLocation] = useState('Klinik PKK');
  const [newNotes, setNewNotes] = useState('');

  const suggestedNextCode = useMemo(() => {
    let maxNum = 0;
    for (const m of store.pkkMedicines || []) {
      const match = m.codeObat.match(/(\d+)$/);
      if (match) {
        const n = Number(match[1]);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return `A-${String(maxNum + 1).padStart(3, '0')}`;
  }, [store.pkkMedicines]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setMedSearch('');
    const fallbackMed =
      (initialMedicineId && activeMedicines.find((m) => m.id === initialMedicineId)) ||
      (initialTab === 'AMBIL'
        ? activeMedicines.find((m) => m.currentStock > 0) || activeMedicines[0]
        : activeMedicines[0]);
    setSelectedMedId(fallbackMed?.id || '');

    if (
      initialTxType === 'PAKAI_PKK' ||
      initialTxType === 'PAKAI_DEPT' ||
      initialTxType === 'PAKAI_P3K' ||
      initialTxType === 'EXPIRED_DISPOSAL'
    ) {
      setTakeType(initialTxType);
    } else if (fallbackMed && evaluatePkkExpiry(fallbackMed.expiredDate).level === 'EXPIRED') {
      setTakeType('EXPIRED_DISPOSAL');
    } else {
      setTakeType('PAKAI_PKK');
    }

    setQty(1);
    setTxDate(new Date().toISOString().slice(0, 10));
    setRefNo('');
    setNote('');

    setNewCode(suggestedNextCode);
    setNewName('');
    setNewUom('TAB');
    setNewNoExpiry(false);
    setNewExpiredDate('2028-12');
    setNewStock('0');
    setNewMinStock('2');
    setNewLocation('Klinik PKK');
    setNewNotes('');
  }, [open, initialTab, initialMedicineId, initialTxType, activeMedicines, suggestedNextCode]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, onClose]);

  const filteredMedicines = useMemo(() => {
    const q = medSearch.trim().toLowerCase();
    if (!q) return activeMedicines;
    return activeMedicines.filter(
      (m) =>
        m.namaObat.toLowerCase().includes(q) ||
        m.codeObat.toLowerCase().includes(q) ||
        (m.location || '').toLowerCase().includes(q)
    );
  }, [activeMedicines, medSearch]);

  const selectedMed: PkkMedicineItem | undefined = useMemo(
    () =>
      activeMedicines.find((m) => m.id === selectedMedId) ||
      filteredMedicines[0] ||
      activeMedicines[0],
    [activeMedicines, filteredMedicines, selectedMedId]
  );

  const selectedExpiry = useMemo(
    () => (selectedMed ? evaluatePkkExpiry(selectedMed.expiredDate) : null),
    [selectedMed]
  );

  const isSelectedExpired = selectedExpiry?.level === 'EXPIRED';
  const isBlockedExpiredUsage =
    tab === 'AMBIL' && isSelectedExpired && takeType !== 'EXPIRED_DISPOSAL';
  const isOutOfStock = tab === 'AMBIL' && (!selectedMed || selectedMed.currentStock <= 0);

  if (!open || !canOperatePkk) return null;

  const maxTakeQty = Math.max(1, selectedMed?.currentStock || 1);
  const clampedQty =
    tab === 'AMBIL' ? Math.max(1, Math.min(maxTakeQty, Math.round(qty || 1))) : Math.max(1, Math.round(qty || 1));

  const projectedStock = selectedMed
    ? tab === 'AMBIL'
      ? Math.max(0, selectedMed.currentStock - clampedQty)
      : selectedMed.currentStock + clampedQty
    : 0;

  const handleSubmitTx = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedMed) return;
    if (tab === 'AMBIL') {
      if (selectedMed.currentStock <= 0) {
        toast(
          tr('Stok obat kosong', 'Medicine is out of stock'),
          'error',
          tr(
            'Tambah stok obat terlebih dahulu sebelum melakukan pengambilan.',
            'Add medicine stock before dispensing.'
          )
        );
        return;
      }
      if (isBlockedExpiredUsage) {
        toast(
          tr('Obat sudah kedaluwarsa (Expired)', 'Medicine is already expired'),
          'error',
          tr(
            'Obat Expired tidak boleh digunakan. Pilih jenis Penarikan / Disposal Expired.',
            'Expired medicine cannot be dispensed. Switch to Expired Disposal.'
          )
        );
        return;
      }
    }

    const txType: PkkTransactionType = tab === 'TAMBAH_STOK' ? 'TERIMA' : takeType;
    const res = recordPkkTransactions(
      [
        {
          medicineId: selectedMed.id,
          type: txType,
          qty: clampedQty,
          date: txDate,
          note: note.trim(),
          referenceNo: refNo.trim() || undefined,
        },
      ],
      user
    );
    if (!res.ok) {
      toast(tr('Transaksi Obat PKK gagal', 'PKK transaction failed'), 'error', res.error);
      return;
    }
    toast(
      tab === 'TAMBAH_STOK'
        ? tr('Penambahan stok Obat PKK tercatat', 'PKK medicine stock added')
        : tr('Pengambilan Obat PKK tercatat', 'PKK medicine usage recorded'),
      'success',
      `${selectedMed.namaObat} (${tab === 'TAMBAH_STOK' ? '+' : '-'}${clampedQty} ${selectedMed.uom})`
    );
    onClose();
  };

  const handleCreateMedicine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!newCode.trim() || !newName.trim()) {
      toast(
        tr('No ID Obat dan Nama Obat wajib diisi', 'Medicine ID and Name are required'),
        'error'
      );
      return;
    }
    const cleanStock = Math.max(0, Math.round(Number(newStock) || 0));
    const cleanEd = newNoExpiry ? '' : newExpiredDate;
    const saved = upsertPkkMedicine(
      {
        codeObat: newCode.trim().toUpperCase(),
        namaObat: newName.trim(),
        expiredDate: cleanEd,
        expiredLabel: formatPkkExpiredLabel(cleanEd, 'id'),
        uom: newUom.trim().toUpperCase() || 'PCS',
        stockAwal: cleanStock,
        currentStock: cleanStock,
        minStock: Math.max(0, Math.round(Number(newMinStock) || 0)),
        location: newLocation.trim() || 'Klinik PKK',
        notes: newNotes.trim(),
        archived: false,
      },
      user
    );
    toast(
      tr('Jenis Obat PKK baru berhasil ditambahkan', 'New PKK Medicine added'),
      'success',
      `${saved.codeObat} — ${saved.namaObat} (${saved.currentStock} ${saved.uom})`
    );
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5 bg-black/55 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[92vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#171A1F] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900 flex items-center justify-center text-emerald-600 shrink-0">
              <Pill className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold font-display truncate">
                {tr('Operasional Cepat Obat PKK', 'Quick PKK Medicine Operations')}
              </h3>
              <p className="text-[11px] text-neutral-500 truncate">
                {tr(
                  'Tambah stok, ambil pemakaian klinik/dept, atau daftarkan item obat baru langsung dari Dashboard.',
                  'Add stock, record clinic/dept usage, or register new medicine directly from the Dashboard.'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Tutup modal', 'Close modal')}
            className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-3.5 pb-2 border-b border-neutral-100 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#101318] shrink-0">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-neutral-200/70 dark:bg-neutral-800/90 text-xs">
            <button
              type="button"
              onClick={() => {
                setTab('AMBIL');
                setQty(1);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg font-semibold transition cursor-pointer ${
                tab === 'AMBIL'
                  ? 'bg-white dark:bg-[#171A1F] text-rose-700 dark:text-rose-400 shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tr('Ambil Obat', 'Take / Use')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('TAMBAH_STOK');
                setQty(1);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg font-semibold transition cursor-pointer ${
                tab === 'TAMBAH_STOK'
                  ? 'bg-white dark:bg-[#171A1F] text-emerald-700 dark:text-emerald-400 shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <ArrowDownCircle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tr('Tambah Stok', 'Add Stock')}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('OBAT_BARU')}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg font-semibold transition cursor-pointer ${
                tab === 'OBAT_BARU'
                  ? 'bg-white dark:bg-[#171A1F] text-theme-primary shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tr('Obat Baru', 'New Item')}</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'OBAT_BARU' ? (
            <form onSubmit={handleCreateMedicine} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">
                    {tr('No ID Obat', 'Medicine ID')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder={suggestedNextCode}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num uppercase"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">
                    {tr('Nama Obat / Alkes', 'Medicine / Supply Name')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="PARACETAMOL 500 MG"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">
                      {tr('Expired Date (Bulan/Tahun)', 'Expiry (Month/Year)')}
                    </label>
                    <label className="inline-flex items-center gap-1 text-[11px] text-neutral-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newNoExpiry}
                        onChange={(e) => setNewNoExpiry(e.target.checked)}
                        className="accent-theme-primary"
                      />
                      {tr('Tanpa ED', 'No Expiry')}
                    </label>
                  </div>
                  <input
                    type="month"
                    disabled={newNoExpiry}
                    value={newNoExpiry ? '' : newExpiredDate}
                    onChange={(e) => setNewExpiredDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-40 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Satuan (UOM)', 'Unit (UOM)')}</label>
                  <select
                    value={newUom}
                    onChange={(e) => setNewUom(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  >
                    {PKK_UOM_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">{tr('Stok Awal', 'Initial Stock')}</label>
                  <input
                    type="number"
                    min={0}
                    value={newStock}
                    onChange={(e) => setNewStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Stok Minimum', 'Min Stock')}</label>
                  <input
                    type="number"
                    min={0}
                    value={newMinStock}
                    onChange={(e) => setNewMinStock(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">{tr('Lokasi Simpan', 'Location')}</label>
                  <input
                    type="text"
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">{tr('Catatan (Opsional)', 'Notes (Optional)')}</label>
                <input
                  type="text"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder={tr('Nomor batch, kegunaan, dll.', 'Batch number, usage note, etc.')}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold cursor-pointer"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-theme-primary bg-theme-primary-hover text-white font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {tr('Simpan Obat Baru', 'Save New Medicine')}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmitTx} className="space-y-4 text-xs">
              {/* Search & Select Medicine */}
              <div className="space-y-2">
                <label className="block font-semibold">
                  {tr('Pilih Obat PKK *', 'Select PKK Medicine *')}
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={medSearch}
                    onChange={(e) => {
                      const next = e.target.value;
                      setMedSearch(next);
                      const q = next.trim().toLowerCase();
                      if (q) {
                        const first = activeMedicines.find(
                          (m) =>
                            m.namaObat.toLowerCase().includes(q) ||
                            m.codeObat.toLowerCase().includes(q)
                        );
                        if (first) setSelectedMedId(first.id);
                      }
                    }}
                    placeholder={tr('Filter cepat nama atau kode obat...', 'Quick filter medicine name or code...')}
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
                <select
                  required
                  value={selectedMed?.id || ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedMedId(nextId);
                    const nextMed = activeMedicines.find((m) => m.id === nextId);
                    if (
                      nextMed &&
                      evaluatePkkExpiry(nextMed.expiredDate).level === 'EXPIRED' &&
                      tab === 'AMBIL'
                    ) {
                      setTakeType('EXPIRED_DISPOSAL');
                    }
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0F1114] font-medium"
                >
                  {filteredMedicines.length === 0 ? (
                    <option value="">{tr('Tidak ada obat cocok', 'No matching medicines')}</option>
                  ) : (
                    filteredMedicines.map((m) => {
                      const ev = evaluatePkkExpiry(m.expiredDate);
                      return (
                        <option key={m.id} value={m.id}>
                          {m.codeObat} — {m.namaObat} ({tr('Stok', 'Stock')}: {m.currentStock} {m.uom}
                          {m.expiredDate ? ` · ED ${formatPkkExpiredLabel(m.expiredDate, language)}` : ''}
                          {ev.level === 'EXPIRED' ? ' [EXPIRED]' : ''})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              {/* Selected Medicine Status Card */}
              {selectedMed && (
                <div className="p-3.5 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0F1114] flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono-num text-[11px] font-bold text-theme-primary">
                      {selectedMed.codeObat} · {selectedMed.location || 'Klinik PKK'}
                    </div>
                    <div className="font-bold text-neutral-900 dark:text-white truncate">
                      {selectedMed.namaObat}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-0.5">
                      {selectedMed.expiredDate
                        ? `ED: ${selectedMed.expiredLabel || formatPkkExpiredLabel(selectedMed.expiredDate, language)}`
                        : tr('Tanpa Expired Date', 'No Expiry Date')}
                      {selectedExpiry && selectedExpiry.level !== 'NO_EXPIRY' && (
                        <span
                          className={`ml-1.5 font-bold ${
                            selectedExpiry.level === 'EXPIRED'
                              ? 'text-red-600'
                              : selectedExpiry.level === 'CRITICAL_3M' || selectedExpiry.level === 'WARNING_6M'
                              ? 'text-amber-600'
                              : 'text-emerald-600'
                          }`}
                        >
                          · {language === 'en' ? selectedExpiry.labelEn : selectedExpiry.labelId}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[10px] text-neutral-500">{tr('Stok Saat Ini', 'Current Stock')}</div>
                    <div
                      className={`text-lg font-extrabold font-mono-num ${
                        selectedMed.currentStock <= 0
                          ? 'text-red-600'
                          : selectedMed.currentStock <= selectedMed.minStock
                          ? 'text-amber-600'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {selectedMed.currentStock} {selectedMed.uom}
                    </div>
                  </div>
                </div>
              )}

              {/* Purpose for AMBIL */}
              {tab === 'AMBIL' && (
                <div className="space-y-1.5">
                  <label className="block font-semibold">
                    {tr('Jenis Pengambilan / Pemakaian', 'Usage / Withdrawal Type')}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        {
                          id: 'PAKAI_PKK',
                          label: tr('Klinik PKK (Harian)', 'PKK Clinic (Daily)'),
                        },
                        {
                          id: 'PAKAI_DEPT',
                          label: tr('Ambil Departemen / Staf', 'Dept. / Employee Pickup'),
                        },
                        {
                          id: 'PAKAI_P3K',
                          label: tr('Pengisian Kotak P3K', 'First-Aid Kit Refill'),
                        },
                        {
                          id: 'EXPIRED_DISPOSAL',
                          label: tr('Disposal / Tarik Expired', 'Expired Disposal'),
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTakeType(opt.id)}
                        className={`px-3 py-2 rounded-xl border text-left font-semibold transition cursor-pointer ${
                          takeType === opt.id
                            ? opt.id === 'EXPIRED_DISPOSAL'
                              ? 'border-red-500 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                              : 'border-theme-primary bg-emerald-50/60 dark:bg-emerald-950/30 text-theme-primary'
                            : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Expired / Out of stock guards */}
              {isBlockedExpiredUsage && (
                <div className="p-3 rounded-xl border border-red-300 dark:border-red-900 bg-red-50/80 dark:bg-red-950/40 text-red-700 dark:text-red-300 flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      {tr(
                        'Obat ini sudah melewati Expired Date dan tidak boleh dipakai pasien/karyawan. Gunakan penarikan Disposal Expired.',
                        'This medicine is expired and cannot be dispensed. Use Expired Disposal instead.'
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTakeType('EXPIRED_DISPOSAL')}
                    className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold shrink-0 cursor-pointer"
                  >
                    {tr('Pilih Disposal', 'Use Disposal')}
                  </button>
                </div>
              )}

              {isOutOfStock && (
                <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {tr('Stok obat saat ini 0. Tambah stok terlebih dahulu.', 'Current stock is 0. Add stock first.')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTab('TAMBAH_STOK')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold shrink-0 cursor-pointer"
                  >
                    + {tr('Tambah Stok', 'Add Stock')}
                  </button>
                </div>
              )}

              {/* Qty + Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold">
                      {tr('Jumlah', 'Quantity')} ({selectedMed?.uom || 'UNIT'}) *
                    </label>
                    {selectedMed && (
                      <span className="text-[11px] font-mono-num text-neutral-500">
                        {tr('Akhir:', 'After:')}{' '}
                        <strong className="text-neutral-900 dark:text-white">{projectedStock}</strong>
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                      className="w-9 h-9 rounded-xl border border-neutral-200 dark:border-neutral-700 flex items-center justify-center hover:border-theme-primary cursor-pointer shrink-0"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      max={tab === 'AMBIL' ? maxTakeQty : undefined}
                      required
                      value={clampedQty}
                      onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
                      className="flex-1 min-w-0 px-3 py-2 text-center rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num font-bold"
                    />
                    <button
                      type="button"
                      disabled={tab === 'AMBIL' && Boolean(selectedMed && clampedQty >= selectedMed.currentStock)}
                      onClick={() => setQty((prev) => prev + 1)}
                      className="w-9 h-9 rounded-xl border border-neutral-200 dark:border-neutral-700 disabled:opacity-40 flex items-center justify-center hover:border-theme-primary cursor-pointer shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {(tab === 'TAMBAH_STOK' ? [5, 10, 25, 50] : [1, 2, 5, 10]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={tab === 'AMBIL' && Boolean(selectedMed && preset > selectedMed.currentStock)}
                        onClick={() => setQty(preset)}
                        className="px-2 py-0.5 rounded-md border border-neutral-200 dark:border-neutral-700 text-[11px] font-mono-num font-semibold hover:border-theme-primary disabled:opacity-35 cursor-pointer"
                      >
                        {tab === 'TAMBAH_STOK' ? `+${preset}` : preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block font-semibold mb-1">
                    {tr('Tanggal Transaksi', 'Transaction Date')}
                  </label>
                  <input
                    type="date"
                    required
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 font-mono-num"
                  />
                  <label className="block font-semibold mt-2.5 mb-1">
                    {tr('No Referensi (Opsional)', 'Ref No (Optional)')}
                  </label>
                  <input
                    type="text"
                    value={refNo}
                    onChange={(e) => setRefNo(e.target.value)}
                    placeholder={tab === 'TAMBAH_STOK' ? 'SJ / No PO' : 'No Resep / Form'}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  {tab === 'TAMBAH_STOK'
                    ? tr('Keterangan Penerimaan', 'Receipt Note')
                    : tr('Keterangan / Nama Pemohon / Departemen', 'Note / Recipient / Department')}
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    tab === 'TAMBAH_STOK'
                      ? tr('Contoh: Penerimaan pengadaan bulan ini / Supplier...', 'e.g., Monthly restock delivery...')
                      : takeType === 'PAKAI_P3K'
                      ? tr('Contoh: Isi ulang Kotak P3K Area Produksi', 'e.g., First-Aid Kit Refill Production')
                      : tr('Contoh: Pasien Klinik / Karyawan Seksi...', 'e.g., Clinic patient / Employee section...')
                  }
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                />
              </div>

              <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {tr(
                  'Stok Master Obat PKK, Logbook Harian, dan draf Laporan Bulanan Obat PKK otomatis tersinkron.',
                  'PKK Master Stock, Daily Logbook, and matching monthly draft report auto-sync immediately.'
                )}
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold cursor-pointer"
                >
                  {tr('Batal', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={!selectedMed || isOutOfStock || isBlockedExpiredUsage}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white font-semibold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                    tab === 'TAMBAH_STOK'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : takeType === 'EXPIRED_DISPOSAL'
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-theme-primary bg-theme-primary-hover'
                  }`}
                >
                  {tab === 'TAMBAH_STOK' ? (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      {tr('Tambah Stok Obat', 'Add Medicine Stock')}
                    </>
                  ) : (
                    <>
                      <Minus className="w-3.5 h-3.5" />
                      {tr('Catat Ambil Obat', 'Record Dispense')}
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
