import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  BookOpenCheck,
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Coffee,
  HelpCircle,
  Info,
  Layers,
  MousePointerClick,
  PackageCheck,
  Scale,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';

interface RequestSopModalProps {
  open: boolean;
  onClose: () => void;
  onStartRequest?: () => void;
}

type SopTab = 'FLOW' | 'RULES' | 'FAQ';

export const RequestSopModal: React.FC<RequestSopModalProps> = ({
  open,
  onClose,
  onStartRequest,
}) => {
  const { tr } = useLanguage();
  const { activePreset } = useTheme();
  const [activeTab, setActiveTab] = useState<SopTab>('FLOW');

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setActiveTab('FLOW');
    }
  }, [open]);

  if (!open) return null;

  const steps = [
    {
      num: '01',
      icon: MousePointerClick,
      title: tr('Buka Form Pengambilan Karyawan', 'Open Employee Supply Request Form'),
      summary: tr(
        'Klik tombol "Form Pengambilan Karyawan" pada halaman utama — tidak perlu login akun admin.',
        'Click the "Employee Supply Request" button on the landing page — no admin login required.'
      ),
      detail: tr(
        'Pastikan Anda sudah mengetahui jenis barang dan jumlah yang benar-benar diperlukan untuk mendukung pekerjaan.',
        'Make sure you already know the exact items and quantities needed for your work.'
      ),
    },
    {
      num: '02',
      icon: UserCheck,
      title: tr('Pilih Nama & Verifikasi NIK', 'Select Your Name & Verify NIK'),
      summary: tr(
        'Cari nama Anda pada daftar Karyawan Departemen HR (dapat difilter per seksi), lalu masukkan NIK Anda.',
        'Find your name in the HR Department employee list (filterable by section), then enter your Employee ID (NIK).'
      ),
      detail: tr(
        'Verifikasi NIK memastikan setiap pengambilan tercatat resmi atas nama Anda. Jika nama/NIK belum terdaftar, hubungi Admin HR.',
        'NIK verification ensures every request is officially recorded under your name. Contact HR Admin if your record is missing.'
      ),
    },
    {
      num: '03',
      icon: ShoppingBag,
      title: tr('Pilih Barang, Jumlah & Keperluan', 'Pick Items, Quantity & Purpose'),
      summary: tr(
        'Pilih barang dari katalog Office Supplies atau Overhead Goods, atur jumlah sesuai stok tersedia, lalu isi catatan keperluan.',
        'Choose items from Office Supplies or Overhead Goods, set quantities within live stock, and write a brief purpose note.'
      ),
      detail: tr(
        'Stok ditampilkan secara real-time sehingga permintaan tidak melebihi stok fisik. Tulis keperluan singkat (misal: "Kebutuhan rapat mingguan").',
        'Live stock is shown automatically so requests never exceed physical availability. Keep notes clear (e.g., "Weekly meeting supplies").'
      ),
    },
    {
      num: '04',
      icon: Send,
      title: tr('Kirim Permintaan & Pantau Status', 'Submit Request & Track Status'),
      summary: tr(
        'Klik "Kirim Permintaan Pengambilan" agar pengajuan masuk ke Antrean Approval Admin HR.',
        'Click "Submit Supply Request" to send your request to the HR Admin approval queue.'
      ),
      detail: tr(
        'Anda dapat memantau status (Menunggu / Disetujui / Ditolak) kapan saja melalui tombol "Cek Status Pengajuan" di halaman form.',
        'Track your status (Pending / Approved / Rejected) anytime via the "Check Request Status" button on the form page.'
      ),
    },
    {
      num: '05',
      icon: PackageCheck,
      title: tr('Persetujuan & Pengambilan Fisik Barang', 'Approval & Physical Pick-Up'),
      summary: tr(
        'Setelah status berubah menjadi "Disetujui", ambil barang sesuai jumlah yang disahkan di area penyimpanan HR.',
        'Once approved, collect your items according to the approved quantity at the HR storage cabinet.'
      ),
      detail: tr(
        'Stok sistem otomatis terpotong saat disetujui. Jika ditolak, baca alasan penolakan pada pelacak status lalu ajukan ulang bila diperlukan.',
        'System stock deducts automatically upon approval. If rejected, review the rejection reason in the status tracker before resubmitting.'
      ),
    },
  ];

  const rules = [
    {
      icon: ClipboardCheck,
      title: tr('Wajib Input Sebelum / Saat Mengambil', 'Always Submit Before Taking Items'),
      desc: tr(
        'Setiap pengambilan Office Supplies maupun Overhead Goods wajib tercatat di sistem agar stok fisik dan laporan bulanan selalu sinkron.',
        'Every Office Supplies or Overhead Goods withdrawal must be logged in the system so physical stock and monthly reports stay accurate.'
      ),
    },
    {
      icon: Scale,
      title: tr('Ambil Sesuai Kebutuhan Wajar', 'Take Only What You Need'),
      desc: tr(
        'Ajukan jumlah sesuai pemakaian harian/mingguan dan hindari menyimpan stok berlebih di meja pribadi agar seluruh anggota tim tetap kebagian.',
        'Request quantities proportional to daily/weekly usage and avoid personal hoarding so stock remains available for all team members.'
      ),
    },
    {
      icon: ShieldCheck,
      title: tr('Gunakan Identitas & NIK Sendiri', 'Use Your Own Name & NIK'),
      desc: tr(
        'Demi ketertiban administrasi, pengajuan wajib menggunakan nama dan NIK masing-masing. Dilarang mengatasnamakan rekan lain tanpa izin.',
        'For clean accountability, always submit using your own name and NIK. Never submit under a colleague’s identity without consent.'
      ),
    },
    {
      icon: BellRing,
      title: tr('Laporkan Jika Stok Menipis / Habis', 'Report Low or Out-of-Stock Items'),
      desc: tr(
        'Jika barang yang dibutuhkan berstatus Habis (0) di katalog, segera informasikan ke Admin HR agar masuk dalam daftar pembelian (Rolling Forecast GA).',
        'If a needed item shows Out of Stock (0), notify HR Admin promptly so it can be added to the upcoming procurement cycle (GA Rolling Forecast).'
      ),
    },
    {
      icon: Sparkles,
      title: tr('Jaga Kerapian Area Penyimpanan (5R)', 'Maintain Storage Tidiness (5S)'),
      desc: tr(
        'Ambil barang dengan rapi, kembalikan posisi rak/kotak seperti semula, dan tutup kembali lemari penyimpanan setelah selesai.',
        'Collect items neatly, keep shelves and boxes organized, and close the storage cabinet properly when finished.'
      ),
    },
  ];

  const faqs = [
    {
      q: tr(
        'Apakah saya perlu login terlebih dahulu untuk mengajukan pengambilan barang?',
        'Do I need to sign in before submitting a supply request?'
      ),
      a: tr(
        'Tidak perlu. Seluruh anggota Departemen HR dapat langsung membuka "Form Pengambilan Karyawan" dari halaman utama, memilih nama sendiri, dan memasukkan NIK untuk verifikasi.',
        'No login is needed. Any HR Department member can open the "Employee Supply Request" form directly from the landing page, select their name, and verify with their NIK.'
      ),
    },
    {
      q: tr(
        'Bagaimana cara mengetahui apakah permintaan saya sudah disetujui atau ditolak?',
        'How do I check whether my request has been approved or rejected?'
      ),
      a: tr(
        'Buka halaman Form Pengambilan Karyawan lalu klik tombol "Cek Status Pengajuan" di bagian atas. Cari nama Anda untuk melihat status terbaru beserta catatan dari Admin HR.',
        'Open the Employee Supply Request page and click "Check Request Status" at the top. Search your name to view the latest status and any notes from HR Admin.'
      ),
    },
    {
      q: tr(
        'Berapa lama proses persetujuan (approval) oleh Admin HR?',
        'How long does HR Admin approval take?'
      ),
      a: tr(
        'Permintaan akan diproses oleh Admin HR pada jam kerja operasional. Apabila kebutuhan bersifat mendesak (urgent), silakan kirim form terlebih dahulu lalu konfirmasi langsung ke Admin HR.',
        'Requests are processed by HR Admin during regular working hours. For urgent needs, submit the form first and inform HR Admin directly for faster review.'
      ),
    },
    {
      q: tr(
        'Bagaimana jika nama saya tidak muncul di daftar atau NIK tidak cocok?',
        'What if my name is missing from the list or my NIK does not match?'
      ),
      a: tr(
        'Silakan hubungi Admin HR untuk menambahkan atau memperbarui data nama, NIK, seksi, dan jabatan Anda pada Database Karyawan HR.',
        'Please contact HR Admin to add or update your name, NIK, section, and job title in the HR Employee Database.'
      ),
    },
    {
      q: tr(
        'Bisakah saya mengubah jumlah atau membatalkan permintaan yang sudah dikirim?',
        'Can I edit quantities or cancel a request after submitting?'
      ),
      a: tr(
        'Bisa. Selama statusnya masih "Menunggu", silakan hubungi Admin HR untuk mengubah jumlah barang atau membatalkan pengajuan tersebut pada Antrean Approval.',
        'Yes. While the status is still "Pending", ask HR Admin to adjust the item quantities or cancel the entry in the Approval Queue.'
      ),
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sop-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14171D] shadow-[0_32px_90px_-18px_rgba(0,0,0,0.45)] overflow-hidden"
      >
        {/* Top Accent Bar */}
        <div
          className="h-1 w-full shrink-0"
          style={{
            background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.accent})`,
          }}
        />

        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-neutral-200/80 dark:border-neutral-800 flex items-start justify-between gap-4 shrink-0 bg-neutral-50/70 dark:bg-[#101318]">
          <div className="flex items-start gap-3.5 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm mt-0.5"
              style={{
                background: `linear-gradient(135deg, ${activePreset.primary}, ${activePreset.primaryHover})`,
              }}
            >
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-theme-accent">
                <span className="font-mono-num">WI-HR-SUP-01</span>
                <span className="text-neutral-300 dark:text-neutral-700">·</span>
                <span>{tr('SOP / Instruksi Kerja', 'SOP / Work Instruction')}</span>
              </div>
              <h2
                id="sop-modal-title"
                className="text-base sm:text-lg font-extrabold font-display text-[#181B20] dark:text-white leading-snug mt-0.5"
              >
                {tr(
                  'Panduan Request Office Supplies & Overhead Goods',
                  'Office Supplies & Overhead Goods Request Guide'
                )}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {tr(
                  'Tata cara pengambilan barang persediaan Departemen HR yang cepat, tertib, dan transparan.',
                  'Simple, orderly, and transparent supply withdrawal procedure for HR Department members.'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Tutup panduan SOP', 'Close SOP guide')}
            className="p-2 rounded-xl text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 sm:px-6 pt-3 pb-2 border-b border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#14171D] shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('FLOW')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'FLOW'
                  ? 'bg-theme-primary text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              {tr('Alur Pengajuan (5 Langkah)', 'Request Flow (5 Steps)')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('RULES')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'RULES'
                  ? 'bg-theme-primary text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              {tr('Kategori & Ketentuan', 'Categories & Rules')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('FAQ')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                activeTab === 'FAQ'
                  ? 'bg-theme-primary text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              {tr('Pertanyaan Umum (FAQ)', 'Common Questions (FAQ)')}
            </button>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {activeTab === 'FLOW' && (
            <>
              {/* Quick Overview Banner */}
              <div
                className="p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-3"
                style={{
                  borderColor: `rgba(var(--brand-primary-rgb), 0.25)`,
                  backgroundColor: `rgba(var(--brand-primary-rgb), 0.06)`,
                }}
              >
                <div className="w-9 h-9 rounded-lg bg-theme-primary text-white flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-200">
                  <strong className="text-[#181B20] dark:text-white">
                    {tr('Ringkas & Tanpa Login:', 'Quick & No Login Required:')}
                  </strong>{' '}
                  {tr(
                    'Proses pengajuan hanya membutuhkan waktu ±1 menit menggunakan nama & NIK Anda. Ikuti 5 langkah mudah di bawah ini agar permintaan segera diproses Admin HR.',
                    'Submitting a request takes about 1 minute using your name and NIK. Follow the 5 simple steps below so HR Admin can approve your request promptly.'
                  )}
                </div>
              </div>

              {/* 5-Step Vertical Timeline */}
              <div className="space-y-3">
                {steps.map((step, index) => {
                  const Icon = step.icon;
                  const isLast = index === steps.length - 1;
                  return (
                    <div key={step.num} className="relative flex gap-3.5 sm:gap-4">
                      {/* Left Step Indicator & Connector */}
                      <div className="flex flex-col items-center shrink-0">
                        <div
                          className="w-10 h-10 rounded-xl flex items-center justify-center border shadow-xs"
                          style={{
                            borderColor: `rgba(var(--brand-primary-rgb), 0.3)`,
                            backgroundColor: `rgba(var(--brand-primary-rgb), 0.1)`,
                          }}
                        >
                          <Icon className="w-4.5 h-4.5 text-theme-primary" />
                        </div>
                        {!isLast && (
                          <div className="w-px flex-1 min-h-[16px] my-1.5 bg-neutral-200 dark:bg-neutral-800" />
                        )}
                      </div>

                      {/* Step Card */}
                      <div className="flex-1 min-w-0 p-4 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#191D24]">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-num text-[11px] font-bold text-theme-accent">
                            {tr(`LANGKAH ${step.num}`, `STEP ${step.num}`)}
                          </span>
                          <span className="text-neutral-300 dark:text-neutral-700">·</span>
                          <h3 className="text-sm font-bold text-[#181B20] dark:text-white">
                            {step.title}
                          </h3>
                        </div>
                        <p className="text-xs font-medium text-neutral-700 dark:text-neutral-200 mt-1.5 leading-relaxed">
                          {step.summary}
                        </p>
                        <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 leading-relaxed">
                          {step.detail}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Status Legend */}
              <div className="p-4 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318] space-y-2.5">
                <div className="text-xs font-bold text-[#181B20] dark:text-white">
                  {tr('Arti Status Pengajuan Anda', 'Understanding Your Request Status')}
                </div>
                <div className="grid sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-3 rounded-lg bg-white dark:bg-[#191D24] border border-neutral-200/70 dark:border-neutral-800 flex items-start gap-2.5">
                    <Clock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-amber-700 dark:text-amber-400">
                        {tr('Menunggu', 'Pending')}
                      </div>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {tr(
                          'Permintaan sudah masuk dan menunggu pengecekan Admin HR.',
                          'Submitted and waiting for HR Admin review.'
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-white dark:bg-[#191D24] border border-neutral-200/70 dark:border-neutral-800 flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-emerald-700 dark:text-emerald-400">
                        {tr('Disetujui', 'Approved')}
                      </div>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {tr(
                          'Stok terverifikasi — barang sudah dapat diambil sesuai jumlah.',
                          'Stock verified — items are ready to be collected.'
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-white dark:bg-[#191D24] border border-neutral-200/70 dark:border-neutral-800 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold text-red-600 dark:text-red-400">
                        {tr('Ditolak', 'Rejected')}
                      </div>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {tr(
                          'Periksa alasan penolakan dari Admin HR, lalu ajukan ulang bila perlu.',
                          'Review HR Admin’s note and resubmit if needed.'
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'RULES' && (
            <>
              {/* Category Comparison */}
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#191D24] space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `rgba(var(--brand-primary-rgb), 0.12)` }}
                    >
                      <Briefcase className="w-4.5 h-4.5 text-theme-primary" />
                    </div>
                    <div>
                      <div className="font-mono-num text-[10px] font-bold uppercase tracking-wider text-theme-primary">
                        {tr('Kategori 01', 'Category 01')}
                      </div>
                      <h3 className="text-sm font-bold text-[#181B20] dark:text-white">
                        Office Supplies (ATK)
                      </h3>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    {tr(
                      'Alat tulis dan perlengkapan kerja administrasi harian untuk menunjang aktivitas karyawan Departemen HR.',
                      'Daily stationery and office supplies supporting HR Department administrative work.'
                    )}
                  </p>
                  <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <strong className="text-neutral-700 dark:text-neutral-200">
                      {tr('Contoh:', 'Examples:')}
                    </strong>{' '}
                    {tr(
                      'Kertas A4/F4, pulpen, spidol whiteboard, binder clip, isi staples, amplop, map, sticky notes, baterai, lakban, dan tinta/toner.',
                      'A4/F4 paper, pens, whiteboard markers, binder clips, staples, envelopes, folders, sticky notes, batteries, tape, and ink/toner.'
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#191D24] space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `rgba(var(--brand-accent-rgb), 0.14)` }}
                    >
                      <Coffee className="w-4.5 h-4.5 text-theme-accent" />
                    </div>
                    <div>
                      <div className="font-mono-num text-[10px] font-bold uppercase tracking-wider text-theme-accent">
                        {tr('Kategori 02', 'Category 02')}
                      </div>
                      <h3 className="text-sm font-bold text-[#181B20] dark:text-white">
                        Overhead Goods
                      </h3>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    {tr(
                      'Barang habis pakai pendukung operasional kantor, kebersihan area kerja, serta kebutuhan rapat dan pantry departemen.',
                      'Consumable operational goods supporting office upkeep, cleanliness, meetings, and pantry needs.'
                    )}
                  </p>
                  <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 text-[11px] text-neutral-500 dark:text-neutral-400">
                    <strong className="text-neutral-700 dark:text-neutral-200">
                      {tr('Contoh:', 'Examples:')}
                    </strong>{' '}
                    {tr(
                      'Tissue kotak/roll, sabun cuci tangan, cairan pembersih, pengharum ruangan, perlengkapan pantry/rapat, dan consumable umum lainnya.',
                      'Facial/roll tissue, hand soap, cleaning liquids, air fresheners, meeting/pantry supplies, and general consumables.'
                    )}
                  </div>
                </div>
              </div>

              {/* 5 Golden Rules */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  {tr('Ketentuan & Etika Pengambilan Barang', 'Supply Request Rules & Etiquette')}
                </h3>
                <div className="grid sm:grid-cols-2 gap-3">
                  {rules.map((rule) => {
                    const Icon = rule.icon;
                    return (
                      <div
                        key={rule.title}
                        className="p-3.5 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318] flex items-start gap-3"
                      >
                        <div
                          className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                          style={{ backgroundColor: `rgba(var(--brand-primary-rgb), 0.12)` }}
                        >
                          <Icon className="w-4 h-4 text-theme-primary" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#181B20] dark:text-white">
                            {rule.title}
                          </div>
                          <p className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-1 leading-relaxed">
                            {rule.desc}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {activeTab === 'FAQ' && (
            <div className="space-y-3">
              {faqs.map((item, idx) => (
                <div
                  key={idx}
                  className="p-4 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#191D24] space-y-1.5"
                >
                  <div className="flex items-start gap-2.5">
                    <span className="font-mono-num text-xs font-bold text-theme-primary shrink-0 mt-0.5">
                      Q{idx + 1}.
                    </span>
                    <h4 className="text-xs sm:text-[13px] font-bold text-[#181B20] dark:text-white leading-snug">
                      {item.q}
                    </h4>
                  </div>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed pl-6">
                    {item.a}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#101318] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
            <Info className="w-3.5 h-3.5 text-theme-accent shrink-0" />
            <span>
              {tr(
                'Berlaku untuk seluruh anggota Departemen Human Resources · Mojokerto Factory',
                'Applies to all Human Resources Department members · Mojokerto Factory'
              )}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              {tr('Tutup', 'Close')}
            </button>
            {onStartRequest && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartRequest();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-white text-xs font-semibold shadow-sm hover:-translate-y-0.5 transition-all cursor-pointer"
                style={{
                  background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.primaryHover})`,
                }}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>{tr('Ajukan Pengambilan Sekarang', 'Submit Request Now')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
