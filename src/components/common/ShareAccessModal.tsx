import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Globe,
  MonitorSmartphone,
  QrCode,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useSupplyHub } from '../../context/SupplyHubContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { formatDateTimeIndo, formatPeriodLong } from '../../utils/format';
import { evaluatePkkExpiry } from '../../utils/pkkExpiry';

type ShareTab = 'QR_LINK' | 'SUMMARY';
export type ShareLinkTarget = 'PORTAL' | 'REQUEST' | 'LOGIN';

interface ShareAccessModalProps {
  open: boolean;
  onClose: () => void;
  defaultTarget?: ShareLinkTarget;
  activePeriod?: string;
}

export const ShareAccessModal: React.FC<ShareAccessModalProps> = ({
  open,
  onClose,
  defaultTarget = 'PORTAL',
  activePeriod,
}) => {
  const { tr, language } = useLanguage();
  const { activePreset } = useTheme();
  const { store } = useSupplyHub();
  const { toast } = useToast();

  const [tab, setTab] = useState<ShareTab>('QR_LINK');
  const [linkTarget, setLinkTarget] = useState<ShareLinkTarget>(defaultTarget);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const qrWrapperRef = useRef<HTMLDivElement | null>(null);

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
      setTab('QR_LINK');
      setLinkTarget(defaultTarget);
      setCopiedUrl(false);
      setCopiedSummary(false);
    }
  }, [open, defaultTarget]);

  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://hr-supplyhub.local';

  const targetMeta: Record<
    ShareLinkTarget,
    { path: string; label: string; title: string; desc: string; fileName: string }
  > = {
    PORTAL: {
      path: '/',
      label: tr('Portal Utama', 'Main Portal'),
      title: tr(
        'Buka Langsung di Smartphone atau Perangkat Lain',
        'Open Directly on Smartphone or Another Device'
      ),
      desc: tr(
        'Arahkan kamera smartphone Anda ke Kode QR untuk membuka portal HR SupplyHub secara instan tanpa perlu menginstal aplikasi tambahan.',
        'Point your smartphone camera at the QR Code to open the full HR SupplyHub portal instantly without installing any extra app.'
      ),
      fileName: 'QR-HR-SupplyHub-Portal.png',
    },
    REQUEST: {
      path: '/pengambilan',
      label: tr('Form Pengambilan', 'Request Form'),
      title: tr(
        'Scan untuk Pengambilan Office Supplies & Overhead Goods',
        'Scan to Request Office Supplies & Overhead Goods'
      ),
      desc: tr(
        'Anggota Departemen HR cukup scan Kode QR ini dari kamera HP untuk langsung mengisi Form Pengambilan Karyawan tanpa perlu login.',
        'HR Department members simply scan this QR Code from a phone camera to open the Employee Supply Request form directly without signing in.'
      ),
      fileName: 'QR-HR-SupplyHub-Form-Pengambilan.png',
    },
    LOGIN: {
      path: '/login',
      label: tr('Halaman Login', 'Sign-In Page'),
      title: tr(
        'Akses Cepat Login Admin & Approver HR',
        'Quick Sign-In for HR Admins & Approvers'
      ),
      desc: tr(
        'Scan Kode QR untuk membuka halaman masuk HR SupplyHub dan memproses persetujuan, stok opname, atau tanda tangan digital di perangkat lain.',
        'Scan the QR Code to open the HR SupplyHub sign-in page for approvals, stock opname, or digital signatures on another device.'
      ),
      fileName: 'QR-HR-SupplyHub-Login.png',
    },
  };

  const activeTarget = targetMeta[linkTarget];
  const shareUrl = `${origin}${activeTarget.path === '/' ? '' : activeTarget.path}`;

  // Live SupplyHub Summary Metrics
  const summaryStats = useMemo(() => {
    const activeItems = store.items.filter((i) => !i.archived);
    const officeItems = activeItems.filter((i) => i.jenis === 'OFFICE_SUPPLIES');
    const overheadItems = activeItems.filter((i) => i.jenis === 'OVERHEAD_GOODS');
    const outOfStock = activeItems.filter((i) => i.currentStock <= 0).length;
    const lowStock = activeItems.filter(
      (i) => i.currentStock > 0 && i.currentStock <= i.minStock
    ).length;
    const safeStock = activeItems.length - outOfStock - lowStock;

    const activeAssets = store.inventories || [];
    const activePkkMeds = (store.pkkMedicines || []).filter((m) => !m.archived);
    const pkkExpiredCount = activePkkMeds.filter(
      (m) => evaluatePkkExpiry(m.expiredDate).level === 'EXPIRED'
    ).length;
    const pkkNearExpCount = activePkkMeds.filter((m) => {
      const lv = evaluatePkkExpiry(m.expiredDate).level;
      return lv === 'CRITICAL_3M' || lv === 'WARNING_6M';
    }).length;
    const pendingRequests = store.itemRequests.filter((r) => r.status === 'MENUNGGU').length;

    const latestPeriod =
      activePeriod ||
      [...store.reports]
        .map((r) => r.period)
        .sort((a, b) => b.localeCompare(a))[0] ||
      new Date().toISOString().slice(0, 7);

    const periodReports = store.reports.filter((r) => r.period === latestPeriod);
    const finalReports = periodReports.filter((r) => r.status === 'FINAL').length;
    const pendingSignReports = periodReports.filter((r) => r.status !== 'FINAL').length;

    return {
      totalItems: activeItems.length,
      officeCount: officeItems.length,
      overheadCount: overheadItems.length,
      safeStock,
      lowStock,
      outOfStock,
      totalAssets: activeAssets.length,
      pkkTotal: activePkkMeds.length,
      pkkExpiredCount,
      pkkNearExpCount,
      pendingRequests,
      latestPeriod,
      periodReportsCount: periodReports.length,
      finalReports,
      pendingSignReports,
    };
  }, [activePeriod, store.inventories, store.itemRequests, store.items, store.pkkMedicines, store.reports]);

  const summaryText = useMemo(() => {
    const nowLabel = formatDateTimeIndo(new Date().toISOString(), language);
    const periodName = formatPeriodLong(summaryStats.latestPeriod, language);
    const portalLink = origin;
    const requestLink = `${origin}/pengambilan`;

    if (language === 'en') {
      return [
        'HR SUPPLYHUB — INVENTORY & APPROVAL SUMMARY',
        'Human Resources Dept. · PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory',
        `Period: ${periodName} | Updated: ${nowLabel}`,
        '----------------------------------------',
        `• Active Supply Master: ${summaryStats.totalItems} items (Office Supplies: ${summaryStats.officeCount}, Overhead Goods: ${summaryStats.overheadCount})`,
        `• Stock Health: ${summaryStats.safeStock} Safe | ${summaryStats.lowStock} Low Stock | ${summaryStats.outOfStock} Out of Stock`,
        `• Overhead Inventory Assets: ${summaryStats.totalAssets} active units`,
        `• PKK Clinic Medicines: ${summaryStats.pkkTotal} active items (${summaryStats.pkkExpiredCount} Expired, ${summaryStats.pkkNearExpCount} Expiring < 6 mo)`,
        `• Employee Request Queue: ${summaryStats.pendingRequests} awaiting approval`,
        `• Monthly Reports (${periodName}): ${summaryStats.periodReportsCount} reports (${summaryStats.finalReports} Final, ${summaryStats.pendingSignReports} In Progress/Draft)`,
        '----------------------------------------',
        `Portal Link: ${portalLink}`,
        `Employee Request Form: ${requestLink}`,
      ].join('\n');
    }

    return [
      'HR SUPPLYHUB — RINGKASAN PERSEDIAAN & PERSETUJUAN HR',
      'Departemen Human Resources · PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory',
      `Periode: ${periodName} | Diperbarui: ${nowLabel}`,
      '----------------------------------------',
      `• Master Barang Aktif: ${summaryStats.totalItems} item (Office Supplies: ${summaryStats.officeCount}, Overhead Goods: ${summaryStats.overheadCount})`,
      `• Kondisi Stok: ${summaryStats.safeStock} Aman | ${summaryStats.lowStock} Menipis | ${summaryStats.outOfStock} Habis`,
      `• Aset Inventaris Overhead: ${summaryStats.totalAssets} item aktif`,
      `• Monitoring Obat PKK: ${summaryStats.pkkTotal} item aktif (${summaryStats.pkkExpiredCount} Expired, ${summaryStats.pkkNearExpCount} Akan Expired < 6 Bln)`,
      `• Antrean Pengambilan Karyawan: ${summaryStats.pendingRequests} menunggu persetujuan`,
      `• Laporan Bulanan (${periodName}): ${summaryStats.periodReportsCount} dokumen (${summaryStats.finalReports} Final, ${summaryStats.pendingSignReports} Draft/Berjalan)`,
      '----------------------------------------',
      `Tautan Portal Utama: ${portalLink}`,
      `Form Pengambilan Karyawan: ${requestLink}`,
    ].join('\n');
  }, [language, origin, summaryStats]);

  if (!open) return null;

  const copyToClipboard = async (text: string, kind: 'URL' | 'SUMMARY') => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (kind === 'URL') {
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2000);
        toast(tr('Tautan berhasil disalin', 'URL copied to clipboard'), 'success');
      } else {
        setCopiedSummary(true);
        setTimeout(() => setCopiedSummary(false), 2000);
        toast(tr('Ringkasan data berhasil disalin', 'Data summary copied to clipboard'), 'success');
      }
    } catch {
      toast(
        tr('Gagal menyalin otomatis, silakan salin secara manual.', 'Could not copy automatically, please copy manually.'),
        'warning'
      );
    }
  };

  const handleNativeShare = async (payload: { title: string; text?: string; url?: string }) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share(payload);
      } catch {
        // User cancelled native share sheet
      }
    }
  };

  const handleDownloadQr = () => {
    const canvas = qrWrapperRef.current?.querySelector('canvas');
    if (!canvas) return;
    const pngUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = pngUrl;
    link.download = activeTarget.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast(tr('Kode QR berhasil diunduh', 'QR Code downloaded'), 'success');
  };

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-access-modal-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#14171D] shadow-[0_32px_90px_-18px_rgba(0,0,0,0.45)] overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: `rgba(var(--brand-primary-rgb), 0.12)` }}
            >
              <Share2 className="w-5 h-5 text-theme-primary" />
            </div>
            <div className="min-w-0">
              <h2
                id="share-access-modal-title"
                className="text-base sm:text-[17px] font-extrabold font-display text-[#181B20] dark:text-white leading-snug truncate"
              >
                {tr('Akses & Berbagi ke Perangkat Lain', 'Access & Share to Another Device')}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                {tr(
                  'Tautan Online, Kode QR, dan Ringkasan Persediaan HR',
                  'Online Link, QR Code, and HR Supply Summary'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr('Tutup modal berbagi', 'Close share modal')}
            className="p-2 rounded-xl text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-5 sm:px-6 py-3 border-b border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318] shrink-0">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-neutral-200/65 dark:bg-neutral-800/80">
            <button
              type="button"
              onClick={() => setTab('QR_LINK')}
              className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-[13px] font-bold transition-all cursor-pointer ${
                tab === 'QR_LINK'
                  ? 'bg-white dark:bg-[#1A1E26] text-theme-primary shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <QrCode className="w-4 h-4 shrink-0" />
              <span>{tr('Tautan Web & Kode QR', 'Web Link & QR Code')}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('SUMMARY')}
              className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs sm:text-[13px] font-bold transition-all cursor-pointer ${
                tab === 'SUMMARY'
                  ? 'bg-white dark:bg-[#1A1E26] text-theme-primary shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>{tr('Teks Ringkasan Data', 'Data Summary Text')}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {tab === 'QR_LINK' ? (
            <>
              {/* Quick Target Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">
                  {tr('Pilih Halaman Tujuan:', 'Target Page:')}
                </span>
                <div className="inline-flex flex-wrap items-center gap-1.5">
                  {(['PORTAL', 'REQUEST', 'LOGIN'] as ShareLinkTarget[]).map((tKey) => (
                    <button
                      key={tKey}
                      type="button"
                      onClick={() => {
                        setLinkTarget(tKey);
                        setCopiedUrl(false);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        linkTarget === tKey
                          ? 'border-theme-primary text-theme-primary'
                          : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                      }`}
                      style={
                        linkTarget === tKey
                          ? { backgroundColor: `rgba(var(--brand-primary-rgb), 0.1)` }
                          : undefined
                      }
                    >
                      {targetMeta[tKey].label}
                    </button>
                  ))}
                </div>
              </div>

              {/* QR Code Card */}
              <div className="p-5 rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318] flex flex-col sm:flex-row items-center gap-5">
                <div
                  ref={qrWrapperRef}
                  className="p-3 rounded-2xl bg-white border border-neutral-200 shadow-xs shrink-0"
                >
                  <QRCodeCanvas
                    value={shareUrl}
                    size={152}
                    level="M"
                    includeMargin={true}
                    bgColor="#FFFFFF"
                    fgColor="#111827"
                  />
                </div>

                <div className="min-w-0 flex-1 text-center sm:text-left space-y-2.5">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                    <Smartphone className="w-3.5 h-3.5 shrink-0" />
                    <span>{tr('Scan via Kamera HP / Tablet', 'Scan via Mobile / Tablet Camera')}</span>
                  </div>

                  <h3 className="text-sm sm:text-base font-bold text-[#181B20] dark:text-white leading-snug">
                    {activeTarget.title}
                  </h3>

                  <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                    {activeTarget.desc}
                  </p>

                  <div className="pt-1 flex flex-wrap items-center justify-center sm:justify-start gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadQr}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1E26] hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-theme-primary" />
                      <span>{tr('Unduh QR (PNG)', 'Download QR (PNG)')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Public Web Link */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-[#181B20] dark:text-white">
                    <Globe className="w-4 h-4 text-theme-primary shrink-0" />
                    {tr('Tautan Web Publik Aktif', 'Live Public Web Link')}
                  </span>
                  <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                    {tr('Dapat Diakses Kapan Saja', 'Accessible Anytime')}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114]">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label={tr('Tautan web publik', 'Live public web link')}
                    className="flex-1 min-w-0 px-2.5 py-1.5 bg-transparent text-xs sm:text-[13px] font-mono-num text-neutral-800 dark:text-neutral-200 focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canNativeShare && (
                      <button
                        type="button"
                        onClick={() =>
                          handleNativeShare({
                            title: `HR SupplyHub · ${activeTarget.label}`,
                            text: activeTarget.title,
                            url: shareUrl,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1E26] text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>{tr('Bagikan', 'Share')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => copyToClipboard(shareUrl, 'URL')}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-white text-xs font-semibold shadow-xs transition-all cursor-pointer"
                      style={{
                        background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.primaryHover})`,
                      }}
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>{tr('Tersalin!', 'Copied!')}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{tr('Salin URL', 'Copy URL')}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Multi-Device Access Tips */}
              <div className="p-4 rounded-xl border border-amber-200/90 dark:border-amber-900/70 bg-amber-50/75 dark:bg-amber-950/25 space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                  <MonitorSmartphone className="w-4 h-4 shrink-0" />
                  <span>{tr('Tips Akses Multi-Perangkat:', 'Multi-Device Access Tips:')}</span>
                </div>
                <ul className="space-y-1.5 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed pl-1">
                  <li>
                    <strong className="text-[#181B20] dark:text-white">
                      • {tr('Akses Perangkat Lain:', 'Other Device Access:')}
                    </strong>{' '}
                    {tr(
                      'Bagikan tautan di atas melalui WhatsApp atau Email ke rekan Departemen HR. Tampilan responsif untuk PC, laptop, iPad, dan smartphone.',
                      'Share the link above via WhatsApp or Email with HR colleagues. Fully responsive across PC, laptop, iPad, and smartphone.'
                    )}
                  </li>
                  <li>
                    <strong className="text-[#181B20] dark:text-white">
                      • {tr('QR Area Penyimpanan:', 'Storage Cabinet QR:')}
                    </strong>{' '}
                    {tr(
                      'Pilih target "Form Pengambilan" lalu unduh Kode QR (PNG) untuk ditempel di lemari Office Supplies & Overhead Goods agar anggota bisa langsung scan dan ajukan pengambilan.',
                      'Switch to "Request Form" and download the QR Code (PNG) to place on your Office Supplies & Overhead Goods cabinet for instant mobile requests.'
                    )}
                  </li>
                </ul>
              </div>
            </>
          ) : (
            /* Data Summary Text Tab */
            <div className="space-y-4">
              {/* Quick Live Snapshot Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318]">
                  <div className="text-[11px] text-neutral-500">{tr('Master Barang', 'Supply Items')}</div>
                  <div className="text-lg font-extrabold font-mono-num text-[#181B20] dark:text-white mt-0.5">
                    {summaryStats.totalItems}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318]">
                  <div className="text-[11px] text-neutral-500">{tr('Menipis / Habis', 'Low / Empty')}</div>
                  <div className="text-lg font-extrabold font-mono-num text-amber-600 dark:text-amber-400 mt-0.5">
                    {summaryStats.lowStock + summaryStats.outOfStock}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318]">
                  <div className="text-[11px] text-neutral-500">{tr('Antrean Request', 'Pending Requests')}</div>
                  <div className="text-lg font-extrabold font-mono-num text-theme-primary mt-0.5">
                    {summaryStats.pendingRequests}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318]">
                  <div className="text-[11px] text-neutral-500">{tr('Laporan Final', 'Final Reports')}</div>
                  <div className="text-lg font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {summaryStats.finalReports}/{summaryStats.periodReportsCount}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#181B20] dark:text-white">
                    {tr('Teks Siap Kirim (WhatsApp / Email)', 'Ready-to-Send Summary (WhatsApp / Email)')}
                  </span>
                  <div className="flex items-center gap-2">
                    {canNativeShare && (
                      <button
                        type="button"
                        onClick={() =>
                          handleNativeShare({
                            title: 'HR SupplyHub Summary',
                            text: summaryText,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>{tr('Bagikan', 'Share')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => copyToClipboard(summaryText, 'SUMMARY')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-white text-xs font-semibold shadow-xs cursor-pointer"
                      style={{
                        background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.primaryHover})`,
                      }}
                    >
                      {copiedSummary ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>{tr('Tersalin!', 'Copied!')}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{tr('Salin Ringkasan', 'Copy Summary')}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <textarea
                  readOnly
                  rows={12}
                  value={summaryText}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label={tr('Teks ringkasan data HR SupplyHub', 'HR SupplyHub data summary text')}
                  className="w-full p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-[#0F1114] text-xs font-mono leading-relaxed text-neutral-800 dark:text-neutral-200 focus:outline-none resize-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101318] flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#1A1E26] text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            {tr('Tutup', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
};
