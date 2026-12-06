import React, { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarRange,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  Pill,
  Presentation,
  Printer,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useSupplyHub } from '../../context/SupplyHubContext';
import { useToast } from '../../context/ToastContext';
import { exportElementToA3Pdf } from '../../utils/exportUtils';
import { formatPeriodLong, formatPeriodShort } from '../../utils/format';
import { normalizePkkPurchaseOrder } from '../../utils/pkkAccess';
import { evaluatePkkExpiry, formatPkkExpiredLabel } from '../../utils/pkkExpiry';
import { buildPkkOrderRecommendations } from '../../utils/pkkOrderRecommendation';
import {
  PkkBoardPresentationModal,
  type PkkExecutiveStats,
} from './PkkBoardPresentationModal';

export const PkkExecutiveBriefing: React.FC = () => {
  const { store } = useSupplyHub();
  const { language, tr } = useLanguage();
  const { toast } = useToast();
  const navigate = useNavigate();

  const pkkOrders = useMemo(
    () =>
      (store.pkkPurchaseRequests || [])
        .map((o) => normalizePkkPurchaseOrder(o, store.users))
        .sort((a, b) => b.period.localeCompare(a.period)),
    [store.pkkPurchaseRequests, store.users]
  );

  const pkkReports = useMemo(
    () =>
      store.reports
        .filter((r) => r.jenis === 'OBAT_PKK')
        .sort((a, b) => b.period.localeCompare(a.period)),
    [store.reports]
  );

  const availablePeriods = useMemo(() => {
    const set = new Set<string>();
    pkkReports.forEach((r) => set.add(r.period));
    pkkOrders.forEach((o) => set.add(o.period));
    (store.pkkTransactions || []).forEach((t) => set.add(t.period));
    if (set.size === 0) set.add(new Date().toISOString().slice(0, 7));
    return Array.from(set).sort().reverse();
  }, [pkkOrders, pkkReports, store.pkkTransactions]);

  const [selectedPeriod, setSelectedPeriod] = useState<string>(() => availablePeriods[0] || '2026-12');
  const [presentationOpen, setPresentationOpen] = useState(false);
  const [initialSlide, setInitialSlide] = useState(0);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [ratifiedDecisions, setRatifiedDecisions] = useState<Record<string, boolean>>({});
  const dossierRef = useRef<HTMLDivElement | null>(null);

  const stats = useMemo<PkkExecutiveStats>(() => {
    const activeMeds = (store.pkkMedicines || []).filter((m) => !m.archived);
    let totalUnits = 0;
    let expiredCount = 0;
    let critical3mCount = 0;
    let warning6mCount = 0;
    let safeExpiryCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    const urgentMeds: PkkExecutiveStats['urgentMeds'] = [];

    activeMeds.forEach((m) => {
      totalUnits += m.currentStock || 0;
      const isLow = m.currentStock <= m.minStock;
      if (m.currentStock <= 0) outOfStockCount += 1;
      if (isLow) lowStockCount += 1;

      const ev = evaluatePkkExpiry(m.expiredDate, selectedPeriod);
      if (ev.level === 'EXPIRED') expiredCount += 1;
      else if (ev.level === 'CRITICAL_3M') critical3mCount += 1;
      else if (ev.level === 'WARNING_6M') warning6mCount += 1;
      else safeExpiryCount += 1;

      if ((ev.level !== 'SAFE' && ev.level !== 'NO_EXPIRY') || isLow) {
        urgentMeds.push({
          codeObat: m.codeObat,
          namaObat: m.namaObat,
          currentStock: m.currentStock,
          minStock: m.minStock,
          uom: m.uom,
          expiredLabel: m.expiredLabel || formatPkkExpiredLabel(m.expiredDate, language),
          statusLabel: language === 'en' ? ev.labelEn : ev.labelId,
          level: ev.level,
        });
      }
    });

    const periodTxs = (store.pkkTransactions || []).filter((t) => t.period === selectedPeriod);
    let totalPakai = 0;
    let totalTerima = 0;
    let pakaiPkk = 0;
    let pakaiDept = 0;
    let pakaiP3k = 0;
    periodTxs.forEach((tx) => {
      if (tx.type === 'TERIMA') totalTerima += tx.qty;
      else if (tx.type === 'PAKAI_PKK') {
        pakaiPkk += tx.qty;
        totalPakai += tx.qty;
      } else if (tx.type === 'PAKAI_DEPT') {
        pakaiDept += tx.qty;
        totalPakai += tx.qty;
      } else if (tx.type === 'PAKAI_P3K') {
        pakaiP3k += tx.qty;
        totalPakai += tx.qty;
      }
    });

    const usageMap = new Map<string, { name: string; code: string; uom: string; qty: number }>();
    (store.pkkTransactions || [])
      .filter((t) => t.type === 'PAKAI_PKK' || t.type === 'PAKAI_DEPT' || t.type === 'PAKAI_P3K')
      .forEach((t) => {
        const cur = usageMap.get(t.codeObat) || {
          name: t.namaObat,
          code: t.codeObat,
          uom: t.uom,
          qty: 0,
        };
        cur.qty += t.qty;
        usageMap.set(t.codeObat, cur);
      });
    const topConsumed = Array.from(usageMap.values()).sort((a, b) => b.qty - a.qty);

    const periodMap = new Map<string, { terima: number; pakai: number }>();
    (store.pkkTransactions || []).forEach((t) => {
      const cur = periodMap.get(t.period) || { terima: 0, pakai: 0 };
      if (t.type === 'TERIMA') cur.terima += t.qty;
      else if (t.type === 'PAKAI_PKK' || t.type === 'PAKAI_DEPT' || t.type === 'PAKAI_P3K') {
        cur.pakai += t.qty;
      }
      periodMap.set(t.period, cur);
    });
    const monthlyPacing = Array.from(periodMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8)
      .map(([p, v]) => ({
        period: p,
        label: formatPeriodShort(p, language),
        terima: v.terima,
        pakai: v.pakai,
      }));

    const latestOrder = pkkOrders.find((o) => o.period === selectedPeriod) || pkkOrders[0];
    const recNeededCount = latestOrder
      ? buildPkkOrderRecommendations(
          store.pkkMedicines || [],
          store.pkkTransactions || [],
          latestOrder.rows,
          latestOrder.period,
          language
        ).filter((r) => !r.alreadyInOrder).length
      : 0;

    const healthyStockPct =
      activeMeds.length > 0
        ? Math.round(((activeMeds.length - lowStockCount) / activeMeds.length) * 100)
        : 100;
    const expirySafePct =
      activeMeds.length > 0
        ? Math.round((safeExpiryCount / activeMeds.length) * 100)
        : 100;

    return {
      totalMedicines: activeMeds.length,
      totalUnits,
      expiredCount,
      critical3mCount,
      warning6mCount,
      safeExpiryCount,
      lowStockCount,
      outOfStockCount,
      healthyStockPct,
      expirySafePct,
      totalPakai,
      totalTerima,
      pakaiPkk,
      pakaiDept,
      pakaiP3k,
      ordersTotal: pkkOrders.length,
      ordersSignedFull: pkkOrders.filter((o) => o.locked).length,
      latestOrderDocNo: latestOrder?.documentNo || '-',
      latestOrderPeriod: latestOrder?.period || selectedPeriod,
      latestOrderRows: latestOrder?.rows.length || 0,
      latestOrderReqUnits: latestOrder
        ? latestOrder.rows.reduce((s, r) => s + (r.requestQty || 0), 0)
        : 0,
      recNeededCount,
      pkkReportsTotal: pkkReports.length,
      pkkReportsFinal: pkkReports.filter((r) => r.locked).length,
      monthlyPacing,
      topConsumed,
      urgentMeds,
    };
  }, [language, pkkOrders, pkkReports, selectedPeriod, store.pkkMedicines, store.pkkTransactions]);

  const handleCopySummary = async () => {
    const lines = [
      `REPORT TO MANAGEMENT - KLINIK PKK (${formatPeriodLong(selectedPeriod, language)})`,
      `PT Ajinomoto Indonesia`,
      `- Katalog Obat Aktif: ${stats.totalMedicines} item (${stats.totalUnits} unit)`,
      `- Kesehatan Stok: ${stats.healthyStockPct}% (${stats.lowStockCount} kritis, ${stats.outOfStockCount} habis)`,
      `- Status Expiry Date: ${stats.expiredCount} EXPIRED, ${stats.critical3mCount} < 3 bln, ${stats.warning6mCount} < 6 bln`,
      `- Pemakaian Periode Ini: ${stats.totalPakai} unit (Klinik ${stats.pakaiPkk} · Dept ${stats.pakaiDept} · P3K ${stats.pakaiP3k})`,
      `- Request Pengadaan (${stats.latestOrderDocNo}): ${stats.latestOrderRows} item (${stats.latestOrderReqUnits} unit) | TTD Lengkap: ${stats.ordersSignedFull}/${stats.ordersTotal}`,
      `- Laporan Bulanan Obat PKK FINAL: ${stats.pkkReportsFinal}/${stats.pkkReportsTotal}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      toast(tr('Ringkasan Klinik PKK disalin', 'PKK Clinic summary copied'), 'success');
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      toast(tr('Gagal menyalin ringkasan', 'Failed to copy summary'), 'error');
    }
  };

  const handleExportCsv = () => {
    const headers = ['Code', 'Medicine Name', 'Current Stock', 'Min Stock', 'UOM', 'Expiry', 'Status'];
    const rows = stats.urgentMeds.map((m) => [
      m.codeObat,
      `"${m.namaObat.replace(/"/g, '""')}"`,
      m.currentStock,
      m.minStock,
      m.uom,
      `"${m.expiredLabel}"`,
      `"${m.statusLabel}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PKK_Management_Briefing_${selectedPeriod}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(tr('CSV Klinik PKK berhasil diunduh', 'PKK CSV downloaded'), 'success');
  };

  const handlePrintPdf = async () => {
    if (!dossierRef.current || exportingPdf) return;
    setExportingPdf(true);
    try {
      await exportElementToA3Pdf(
        dossierRef.current,
        `PKK_Clinic_Management_Dossier_${selectedPeriod}.pdf`
      );
      toast(tr('PDF Report to Management PKK diunduh', 'PKK Management PDF downloaded'), 'success');
    } catch {
      toast(tr('Gagal mengekspor PDF', 'Failed to export PDF'), 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const quickSlides = [
    { idx: 0, num: '01', title: tr('Kesehatan Stok PKK', 'PKK Stock Health') },
    { idx: 1, num: '02', title: tr('Monitoring Expiry (<6 Bln)', 'Expiry Check (<6 Mo)') },
    { idx: 2, num: '03', title: tr('Pemakaian Klinik & P3K', 'Clinic & First-Aid Usage') },
    { idx: 3, num: '04', title: tr('Request Pengadaan Obat', 'Medicine Procurement') },
    { idx: 4, num: '05', title: tr('Ratifikasi & TTD Digital', 'Ratification & Sign-Off') },
  ];

  return (
    <div className="space-y-6">
      {/* Executive Header */}
      <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/50 bg-white dark:bg-[#171A1F] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              <Pill className="w-3.5 h-3.5" />
              {tr('Report to Management · Khusus Klinik PKK', 'Report to Management · PKK Clinic Only')}
            </div>
            <h2 className="mt-1.5 text-xl font-extrabold font-display">
              {tr('Briefing Manajemen Kesehatan Kerja & Obat PKK', 'PKK Occupational Health & Medicine Management Brief')}
            </h2>
            <p className="text-xs text-neutral-500">
              {tr(
                'Ringkasan eksekutif khusus Klinik PKK mencakup ketersediaan obat, kontrol kedaluwarsa, distribusi P3K, serta kepatuhan pengesahan pengadaan.',
                'Executive brief strictly for PKK Clinic covering medicine availability, expiry control, first-aid distribution, and procurement sign-offs.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 px-3 py-2 text-xs">
              <CalendarRange className="w-4 h-4 text-emerald-600" />
              <select
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="bg-transparent font-semibold outline-none cursor-pointer"
              >
                {availablePeriods.map((p) => (
                  <option key={p} value={p} className="dark:bg-neutral-900">
                    {formatPeriodLong(p, language)} ({p})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setInitialSlide(0);
                setPresentationOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-semibold text-white shadow-xs cursor-pointer"
            >
              <Presentation className="w-4 h-4" />
              {tr('Presentasi Slide (5 Slide)', 'Slide Presentation')}
            </button>

            <button
              type="button"
              onClick={handleCopySummary}
              className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 px-3 py-2 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              {copiedSummary ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {tr('Salin Ringkasan', 'Copy Brief')}
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 px-3 py-2 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              disabled={exportingPdf}
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 px-3 py-2 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {exportingPdf ? tr('Menyiapkan...', 'Printing...') : 'PDF A3'}
            </button>
          </div>
        </div>

        {/* Quick 5 Slide Jump Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {quickSlides.map((s, idx) => (
            <button
              key={s.num}
              type="button"
              onClick={() => {
                setInitialSlide(s.idx);
                setPresentationOpen(true);
              }}
              className={`text-left rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3 hover:border-emerald-500 transition cursor-pointer ${
                idx === quickSlides.length - 1 ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <div className="text-[10px] font-mono-num font-bold text-emerald-600">{s.num}</div>
              <div className="text-xs font-bold mt-0.5">{s.title}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Printable Management Dossier */}
      <div ref={dossierRef} className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5">
            <div className="text-[11px] sm:text-xs text-neutral-500 flex items-center justify-between gap-1">
              <span className="truncate">{tr('Ketersediaan Obat PKK', 'PKK Stock Health')}</span>
              <Pill className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num tabular-nums">{stats.healthyStockPct}%</div>
            <div className="text-[11px] sm:text-xs text-neutral-500 mt-1">
              {stats.totalMedicines} {tr('item', 'items')} · {stats.totalUnits} {tr('unit', 'units')}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5">
            <div className="text-[11px] sm:text-xs text-neutral-500 flex items-center justify-between gap-1">
              <span className="truncate">{tr('Risiko Expiry (< 6 Bln)', 'Expiry Risk (< 6 Mo)')}</span>
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
            </div>
            <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num tabular-nums text-rose-600">
              {stats.expiredCount + stats.critical3mCount + stats.warning6mCount}
            </div>
            <div className="text-[11px] sm:text-xs text-neutral-500 mt-1">
              {stats.expiredCount} EXPIRED · {stats.critical3mCount} &lt; 3 {tr('bln', 'mo')}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5">
            <div className="text-[11px] sm:text-xs text-neutral-500 flex items-center justify-between gap-1">
              <span className="truncate">{tr('Pemakaian Periode', 'Period Consumption')}</span>
              <TrendingUp className="w-4 h-4 text-sky-600 shrink-0" />
            </div>
            <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num tabular-nums">{stats.totalPakai}</div>
            <div className="text-[11px] sm:text-xs text-neutral-500 mt-1 truncate">
              PKK {stats.pakaiPkk} · Dept {stats.pakaiDept} · P3K {stats.pakaiP3k}
            </div>
          </div>

          <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-3.5 sm:p-5">
            <div className="text-[11px] sm:text-xs text-neutral-500 flex items-center justify-between gap-1">
              <span className="truncate">{tr('Kepatuhan Pengesahan', 'Governance Sign-Off')}</span>
              <ClipboardCheck className="w-4 h-4 text-teal-600 shrink-0" />
            </div>
            <div className="mt-1.5 sm:mt-2 text-xl sm:text-2xl font-extrabold font-mono-num tabular-nums">
              {stats.pkkReportsFinal}/{stats.pkkReportsTotal}
            </div>
            <div className="text-[11px] sm:text-xs text-neutral-500 mt-1 truncate">
              Request PKK: {stats.ordersSignedFull}/{stats.ordersTotal} (3/3 TTD)
            </div>
          </div>
        </div>

        {/* Recommendations & Urgent Watchlist */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-600" />
              {tr('Tindakan Prioritas Manajemen Klinik PKK', 'PKK Clinic Management Action Items')}
            </h3>
            <div className="space-y-2.5 text-xs">
              {[
                {
                  id: 'pkk-rat-1',
                  title: tr('Pengesahan Request Pembelian Obat PKK', 'Approve PKK Medicine Purchase Request'),
                  desc: `${stats.latestOrderDocNo} — ${stats.latestOrderRows} ${tr('item', 'items')} (${stats.latestOrderReqUnits} ${tr('unit', 'units')})`,
                  to: '/app/pkk-orders',
                  cta: tr('Buka Request Obat', 'Open PKK Orders'),
                },
                {
                  id: 'pkk-rat-2',
                  title: tr('Penanganan Obat Expired & Stok Kritis', 'Handle Expired & Critical Stock'),
                  desc: `${stats.expiredCount} EXPIRED · ${stats.critical3mCount} < 3 ${tr('bln', 'mo')} · ${stats.lowStockCount} ${tr('stok ≤ min', 'low stock')}`,
                  to: '/app/pkk-medicines',
                  cta: tr('Monitoring Obat', 'Monitor Stock'),
                },
                {
                  id: 'pkk-rat-3',
                  title: tr('Penyelesaian TTD Digital Laporan & Order PKK', 'Complete PKK Reports & Orders Digital Sign-Off'),
                  desc: `${stats.pkkReportsFinal}/${stats.pkkReportsTotal} ${tr('laporan A3 FINAL', 'A3 reports FINAL')} · ${stats.ordersSignedFull}/${stats.ordersTotal} Request 3/3 TTD`,
                  to: '/app/signatures',
                  cta: tr('Antrean TTD', 'Signature Queue'),
                },
              ].map((item) => {
                const done = Boolean(ratifiedDecisions[item.id]);
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                        {item.title}
                      </div>
                      <div className="text-neutral-500">{item.desc}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(item.to)}
                        className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 px-2.5 py-1 font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                      >
                        {item.cta} <ArrowUpRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRatifiedDecisions((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold cursor-pointer ${
                          done
                            ? 'bg-emerald-600 text-white'
                            : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200'
                        }`}
                      >
                        {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                        {done ? tr('Disahkan', 'Ratified') : tr('Sahkan', 'Ratify')}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-[#171A1F] p-5 space-y-3">
            <h3 className="text-sm font-bold">
              {tr('Top Obat Paling Banyak Digunakan', 'Top Consumed PKK Medicines')}
            </h3>
            {stats.topConsumed.length === 0 ? (
              <p className="text-xs text-neutral-500 py-6 text-center">
                {tr('Belum ada data pemakaian obat.', 'No medicine consumption recorded yet.')}
              </p>
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
                {stats.topConsumed.slice(0, 6).map((item, idx) => (
                  <div key={item.code} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">
                        {idx + 1}. {item.name}
                      </div>
                      <div className="text-[10px] text-neutral-500 font-mono-num">{item.code}</div>
                    </div>
                    <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                      {item.qty} {item.uom}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <PkkBoardPresentationModal
        open={presentationOpen}
        initialSlide={initialSlide}
        stats={stats}
        period={selectedPeriod}
        ratifiedDecisions={ratifiedDecisions}
        onToggleRatify={(id) => setRatifiedDecisions((p) => ({ ...p, [id]: !p[id] }))}
        onClose={() => setPresentationOpen(false)}
      />
    </div>
  );
};
