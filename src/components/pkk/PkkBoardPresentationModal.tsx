import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Pill,
  Play,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { formatPeriodLong } from '../../utils/format';

export interface PkkExecutiveStats {
  totalMedicines: number;
  totalUnits: number;
  expiredCount: number;
  critical3mCount: number;
  warning6mCount: number;
  safeExpiryCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  healthyStockPct: number;
  expirySafePct: number;
  totalPakai: number;
  totalTerima: number;
  pakaiPkk: number;
  pakaiDept: number;
  pakaiP3k: number;
  ordersTotal: number;
  ordersSignedFull: number;
  latestOrderDocNo: string;
  latestOrderPeriod: string;
  latestOrderRows: number;
  latestOrderReqUnits: number;
  recNeededCount: number;
  pkkReportsTotal: number;
  pkkReportsFinal: number;
  monthlyPacing: Array<{ period: string; label: string; terima: number; pakai: number }>;
  topConsumed: Array<{ name: string; code: string; uom: string; qty: number }>;
  urgentMeds: Array<{
    codeObat: string;
    namaObat: string;
    currentStock: number;
    minStock: number;
    uom: string;
    expiredLabel: string;
    statusLabel: string;
    level: string;
  }>;
}

interface PkkBoardPresentationModalProps {
  open: boolean;
  initialSlide?: number;
  stats: PkkExecutiveStats;
  period: string;
  ratifiedDecisions: Record<string, boolean>;
  onToggleRatify: (id: string) => void;
  onClose: () => void;
}

export const PkkBoardPresentationModal: React.FC<PkkBoardPresentationModalProps> = ({
  open,
  initialSlide = 0,
  stats,
  period,
  ratifiedDecisions,
  onToggleRatify,
  onClose,
}) => {
  const { theme, toggleTheme, activePreset } = useTheme();
  const { language, setLanguage, tr } = useLanguage();
  const [slideIndex, setSlideIndex] = useState(initialSlide);
  const [autoPlay, setAutoPlay] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (open) {
      setSlideIndex(initialSlide);
      setAutoPlay(false);
    }
  }, [initialSlide, open]);

  useEffect(() => {
    if (!open || !autoPlay) return;
    const id = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % 5);
    }, 8000);
    return () => window.clearInterval(id);
  }, [autoPlay, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') setSlideIndex((s) => Math.min(4, s + 1));
      else if (e.key === 'ArrowLeft') setSlideIndex((s) => Math.max(0, s - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore fullscreen denial in iframe
    }
  };

  if (!open) return null;

  const slides = [
    tr('Kesehatan Stok Klinik PKK', 'PKK Stock Health'),
    tr('Pengawasan Expiry Date (< 6 Bln)', 'Expiry Surveillance (< 6 Mo)'),
    tr('Distribusi Pemakaian & P3K', 'Usage & First-Aid Mix'),
    tr('Request Pengadaan & Rekomendasi', 'Procurement & Restock'),
    tr('Audit Laporan & TTD Digital PKK', 'PKK Report & Digital Sign-Off'),
  ];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-neutral-950/95 text-white backdrop-blur-md">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-b border-white/10 px-4 sm:px-6 py-3 sm:py-3.5">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0">
            <Pill className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-emerald-400 truncate">
              {tr('Presentasi Manajemen Klinik PKK', 'PKK Clinic Management Presentation')}
            </div>
            <div className="text-xs sm:text-sm font-bold truncate">
              {formatPeriodLong(period, language)} · PT Ajinomoto Indonesia
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => setAutoPlay((p) => !p)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold hover:bg-white/10"
          >
            {autoPlay ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {autoPlay ? tr('Jeda', 'Pause') : tr('Putar', 'Auto')}
          </button>
          <button
            type="button"
            onClick={() => setLanguage(language === 'id' ? 'en' : 'id')}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/10"
          >
            <Globe className="h-3.5 w-3.5" />
            {language.toUpperCase()}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg border border-white/15 bg-white/5 p-1.5 hover:bg-white/10"
            title={theme === 'dark' ? 'Light' : 'Dark'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded-lg border border-white/15 bg-white/5 p-1.5 hover:bg-white/10"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
          >
            <X className="h-3.5 w-3.5" />
            {tr('Tutup', 'Close')}
          </button>
        </div>
      </div>

      {/* Main Slide Canvas */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-10">
        <div className="mx-auto max-w-6xl space-y-5 sm:space-y-6">
          <div className="text-xs font-bold uppercase tracking-widest text-emerald-400">
            SLIDE {slideIndex + 1} / 5 · {slides[slideIndex]}
          </div>

          {slideIndex === 0 && (
            <div className="space-y-5 sm:space-y-6">
              <h2 className="text-xl sm:text-3xl font-extrabold">
                {tr(
                  'Ketersediaan Obat & Kesiapan Operasional Klinik PKK',
                  'PKK Clinic Medicine Availability & Operational Readiness'
                )}
              </h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 sm:p-5">
                  <div className="text-xs text-neutral-400">{tr('Item Obat Aktif', 'Active Medicines')}</div>
                  <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold tabular-nums">{stats.totalMedicines}</div>
                  <div className="mt-1 text-xs text-emerald-400 tabular-nums">
                    {stats.totalUnits.toLocaleString('id-ID')} {tr('unit fisik', 'physical units')}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 sm:p-5">
                  <div className="text-xs text-neutral-400">{tr('Kesehatan Stok', 'Stock Health')}</div>
                  <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold text-emerald-400 tabular-nums">{stats.healthyStockPct}%</div>
                  <div className="mt-1 text-xs text-neutral-300">
                    {stats.lowStockCount} {tr('item ≤ min', 'items ≤ min')} · {stats.outOfStockCount} {tr('habis', 'empty')}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 sm:p-5">
                  <div className="text-xs text-neutral-400">{tr('Keamanan Expiry Date', 'Expiry Compliance')}</div>
                  <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold text-amber-400 tabular-nums">{stats.expirySafePct}%</div>
                  <div className="mt-1 text-xs text-neutral-300">
                    {stats.expiredCount} {tr('expired', 'expired')} · {stats.critical3mCount} &lt; 3 {tr('bln', 'mo')}
                  </div>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 sm:p-5">
                  <div className="text-xs text-neutral-400">{tr('Request Pengadaan', 'Purchase Orders')}</div>
                  <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold text-teal-400 tabular-nums">
                    {stats.ordersSignedFull}/{stats.ordersTotal}
                  </div>
                  <div className="mt-1 text-xs text-neutral-300">
                    {tr('Dokumen lengkap 3/3 TTD', 'Fully signed (3/3)')}
                  </div>
                </div>
              </div>
            </div>
          )}

          {slideIndex === 1 && (
            <div className="space-y-5">
              <h2 className="text-2xl font-extrabold flex items-center gap-2">
                <ShieldAlert className="w-6 h-6 text-rose-400" />
                {tr('Prioritas Pengendalian Expiry Date & Stok Kritis', 'Expiry Date & Critical Stock Priorities')}
              </h2>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-neutral-400 uppercase">
                      <th className="py-2 pr-3">{tr('Kode', 'Code')}</th>
                      <th className="py-2 pr-3">{tr('Nama Obat / Alkes', 'Medicine / Supply')}</th>
                      <th className="py-2 pr-3 text-center">{tr('Sisa Stok', 'Stock')}</th>
                      <th className="py-2 pr-3">{tr('Tanggal ED', 'Expiry')}</th>
                      <th className="py-2 text-right">{tr('Status Prioritas', 'Priority')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {stats.urgentMeds.slice(0, 8).map((m) => (
                      <tr key={m.codeObat}>
                        <td className="py-2.5 pr-3 font-mono-num text-neutral-300">{m.codeObat}</td>
                        <td className="py-2.5 pr-3 font-bold">{m.namaObat}</td>
                        <td className="py-2.5 pr-3 text-center font-mono-num">
                          {m.currentStock} / {m.minStock} {m.uom}
                        </td>
                        <td className="py-2.5 pr-3">{m.expiredLabel}</td>
                        <td className="py-2.5 text-right font-semibold text-amber-300">{m.statusLabel}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {slideIndex === 2 && (
            <div className="space-y-5">
              <h2 className="text-2xl font-extrabold">
                {tr('Tren Pemakaian Klinik PKK, Departemen & Kotak P3K', 'PKK Clinic, Dept & First-Aid Consumption Trend')}
              </h2>
              <div className="h-72 rounded-2xl border border-white/10 bg-white/5 p-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.monthlyPacing}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#ffffff1a" />
                    <XAxis dataKey="label" stroke="#cbd5e1" tick={{ fontSize: 11 }} />
                    <YAxis stroke="#cbd5e1" tick={{ fontSize: 11 }} />
                    <Tooltip contentStyle={{ backgroundColor: '#111827', borderColor: '#374151' }} />
                    <Legend />
                    <Bar dataKey="terima" name={tr('Terima', 'Received')} fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="pakai" name={tr('Pakai', 'Consumed')} fill={activePreset.primary} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 text-xs">
                <div className="rounded-xl border border-white/10 bg-white/5 p-3.5 sm:p-4">
                  <div className="text-neutral-400">{tr('Klinik PKK', 'PKK Clinic')}</div>
                  <div className="text-lg sm:text-xl font-bold mt-1 tabular-nums">{stats.pakaiPkk} {tr('unit', 'units')}</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-3.5 sm:p-4">
                  <div className="text-neutral-400">{tr('Permintaan Departemen', 'Dept Distribution')}</div>
                  <div className="text-lg sm:text-xl font-bold mt-1 tabular-nums">{stats.pakaiDept} {tr('unit', 'units')}</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/5 p-3.5 sm:p-4">
                  <div className="text-neutral-400">{tr('Pengisian Kotak P3K', 'First-Aid Refill')}</div>
                  <div className="text-lg sm:text-xl font-bold mt-1 tabular-nums">{stats.pakaiP3k} {tr('unit', 'units')}</div>
                </div>
              </div>
            </div>
          )}

          {slideIndex === 3 && (
            <div className="space-y-5">
              <h2 className="text-2xl font-extrabold">
                {tr('Rencana Pengadaan Request Obat PKK & Top Pemakaian', 'PKK Medicine Procurement & Top Consumed Items')}
              </h2>
              <div className="grid md:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-white/10 bg-white/5 p-5 space-y-2.5 text-xs">
                  <div className="font-bold text-sm text-emerald-300">
                    {tr('Dokumen Request Aktif', 'Active Request Document')}: {stats.latestOrderDocNo}
                  </div>
                  <p className="text-neutral-300">
                    {tr('Periode:', 'Period:')} {formatPeriodLong(stats.latestOrderPeriod, language)}
                  </p>
                  <p className="text-neutral-300">
                    {tr('Jumlah item masuk formulir:', 'Items in form:')} <strong>{stats.latestOrderRows}</strong> ({stats.latestOrderReqUnits} {tr('unit request', 'units requested')})
                  </p>
                  <p className="text-amber-300">
                    {stats.recNeededCount > 0
                      ? tr(
                          `${stats.recNeededCount} item rekomendasi stok tersisa / ED belum masuk formulir.`,
                          `${stats.recNeededCount} restock/expiry recommendations not yet added.`
                        )
                      : tr('Seluruh item rekomendasi sudah masuk dalam formulir pengajuan.', 'All restock recommendations included in form.')}
                  </p>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/5 p-5 space-y-2 text-xs">
                  <div className="font-bold text-sm">{tr('Top 5 Obat Paling Sering Dipakai', 'Top 5 Most Consumed Medicines')}</div>
                  {stats.topConsumed.slice(0, 5).map((t, i) => (
                    <div key={t.code} className="flex items-center justify-between border-b border-white/10 py-1.5 last:border-0">
                      <span>{i + 1}. {t.name}</span>
                      <strong className="font-mono-num text-emerald-300">{t.qty} {t.uom}</strong>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {slideIndex === 4 && (
            <div className="space-y-5">
              <h2 className="text-2xl font-extrabold">
                {tr('Audit Kepatuhan Laporan & Ratifikasi Pimpinan PKK', 'PKK Report Governance & Management Ratification')}
              </h2>
              <div className="space-y-3">
                {[
                  {
                    id: 'pkk-rat-1',
                    title: tr('Pengesahan Request Pembelian Obat PKK', 'PKK Medicine Purchase Request Approval'),
                    desc: `${stats.latestOrderDocNo} (${stats.latestOrderRows} item · ${stats.latestOrderReqUnits} unit) — ${stats.ordersSignedFull}/${stats.ordersTotal} dokumen tuntas 3/3 TTD.`,
                  },
                  {
                    id: 'pkk-rat-2',
                    title: tr('Karantina & Penggantian Obat Mendekati Expired', 'Quarantine & Replacement of Expiring Medicines'),
                    desc: `${stats.expiredCount} item EXPIRED & ${stats.critical3mCount} item < 3 bulan diprioritaskan penggantiannya.`,
                  },
                  {
                    id: 'pkk-rat-3',
                    title: tr('Ketuntasan Laporan Monitoring Obat PKK A3', 'Monthly PKK Monitoring Report A3 Sign-Off'),
                    desc: `${stats.pkkReportsFinal} dari ${stats.pkkReportsTotal} laporan bulanan Klinik PKK telah FINAL.`,
                  },
                ].map((dec) => {
                  const ratified = Boolean(ratifiedDecisions[dec.id]);
                  return (
                    <div
                      key={dec.id}
                      onClick={() => onToggleRatify(dec.id)}
                      className={`cursor-pointer rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 transition ${
                        ratified ? 'border-emerald-500 bg-emerald-950/40' : 'border-white/10 bg-white/5 hover:bg-white/10'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-sm flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          {dec.title}
                        </div>
                        <p className="text-xs text-neutral-300 mt-1">{dec.desc}</p>
                      </div>
                      <span
                        className={`inline-flex items-center self-start sm:self-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold shrink-0 ${
                          ratified ? 'bg-emerald-600 text-white' : 'bg-white/10 text-neutral-200'
                        }`}
                      >
                        {ratified ? <CheckCircle2 className="w-4 h-4" /> : <Check className="w-4 h-4" />}
                        {ratified ? tr('Disahkan', 'Ratified') : tr('Sahkan', 'Ratify')}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Slide Navigation */}
      <div className="flex items-center justify-between gap-2 border-t border-white/10 px-4 sm:px-6 py-3 sm:py-3.5 text-xs">
        <button
          type="button"
          disabled={slideIndex <= 0}
          onClick={() => setSlideIndex((s) => Math.max(0, s - 1))}
          className="inline-flex items-center gap-1 rounded-xl border border-white/15 px-3 sm:px-3.5 py-2 font-semibold disabled:opacity-30 hover:bg-white/10"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="hidden xs:inline sm:inline">{tr('Sebelumnya', 'Previous')}</span>
        </button>
        <div className="flex items-center gap-1.5 sm:gap-2">
          {slides.map((lbl, idx) => (
            <button
              key={lbl}
              type="button"
              onClick={() => setSlideIndex(idx)}
              className={`h-2.5 rounded-full transition-all ${
                idx === slideIndex ? 'w-7 sm:w-8 bg-emerald-400' : 'w-2.5 bg-white/25 hover:bg-white/40'
              }`}
              title={lbl}
            />
          ))}
        </div>
        <button
          type="button"
          disabled={slideIndex >= 4}
          onClick={() => setSlideIndex((s) => Math.min(4, s + 1))}
          className="inline-flex items-center gap-1 rounded-xl border border-white/15 px-3 sm:px-3.5 py-2 font-semibold disabled:opacity-30 hover:bg-white/10"
        >
          <span className="hidden xs:inline sm:inline">{tr('Berikutnya', 'Next')}</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
