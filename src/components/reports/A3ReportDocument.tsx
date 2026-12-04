import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Pencil, PenTool, RotateCcw, X } from 'lucide-react';
import type {
  MonthlyReport,
  ReportCheckRow,
  ReportInventoryRow,
  ReportPkkRow,
  SignatureSlot,
} from '../../types';
import { formatDateTimeIndo } from '../../utils/format';
import {
  evaluatePkkExpiry,
  formatPkkExpiredLabel,
  getDaysInPeriod,
  isPkkNearOrExpired,
} from '../../utils/pkkExpiry';
import { resolveCheckRowRemark } from '../../utils/reportRemarks';

interface A3ReportDocumentProps {
  report: MonthlyReport;
  instructions: string[];
  logoUrl?: string;
  editable?: boolean;
  canQuickEditNotes?: boolean;
  currentUserId?: string;
  isSuperAdmin?: boolean;
  locations?: string[];
  onEditCheckRow?: (
    itemId: string,
    patch: Partial<Pick<ReportCheckRow, 'stokAwal' | 'terima' | 'pakai' | 'minStock' | 'notes' | 'notesManual'>>
  ) => void;
  onEditInventoryRow?: (
    inventoryId: string,
    patch: Partial<Pick<ReportInventoryRow, 'qty' | 'location' | 'condition' | 'notes'>>
  ) => void;
  onEditPkkRow?: (
    medicineId: string,
    patch: Partial<
      Pick<
        ReportPkkRow,
        | 'stockAwal'
        | 'received'
        | 'dailyUsage'
        | 'totalPemakaianDept'
        | 'totalPemakaianP3k'
        | 'expiredDate'
        | 'notes'
      >
    >
  ) => void;
  onEditPlaceDate?: (val: string) => void;
  onClickSignSlot?: (groupId: string, slot: SignatureSlot) => void;
}

export const A3ReportDocument: React.FC<A3ReportDocumentProps> = ({
  report,
  instructions,
  logoUrl = '/logo-ajinomoto.png',
  editable = false,
  canQuickEditNotes = false,
  currentUserId,
  isSuperAdmin = false,
  locations = [],
  onEditCheckRow,
  onEditInventoryRow,
  onEditPkkRow,
  onEditPlaceDate,
  onClickSignSlot,
}) => {
  const [quickEditItemId, setQuickEditItemId] = useState<string | null>(null);
  const [quickEditDraft, setQuickEditDraft] = useState<string>('');
  const [quickEditInvId, setQuickEditInvId] = useState<string | null>(null);
  const [quickEditInvDraft, setQuickEditInvDraft] = useState<string>('');

  const isPkkReport = report.jenis === 'OBAT_PKK';

  const pkkDayNumbers = useMemo(() => {
    const count = getDaysInPeriod(report.period);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [report.period]);

  const pkkRows = useMemo(() => report.pkkRows || [], [report.pkkRows]);

  const pkkNearExpiredRows = useMemo(
    () =>
      pkkRows.filter(
        (row) => isPkkNearOrExpired(row.expiredDate, report.period) || row.isNearExpiredSection
      ),
    [pkkRows, report.period]
  );

  const pkkSummary = useMemo(() => {
    let totalStockAwal = 0;
    let totalReceived = 0;
    let totalPemakaianPkk = 0;
    let totalStockAkhir = 0;
    let totalPemakaianDept = 0;
    let totalCombined = 0;
    let expiredCount = 0;
    let critical3mCount = 0;
    let warning6mCount = 0;

    for (const row of pkkRows) {
      totalStockAwal += row.stockAwal;
      totalReceived += row.received;
      totalPemakaianPkk += row.totalPemakaianPkk;
      totalStockAkhir += row.stockAkhir;
      totalPemakaianDept += row.totalPemakaianDept;
      totalCombined += row.total;
      const ev = evaluatePkkExpiry(row.expiredDate, report.period);
      if (ev.level === 'EXPIRED') expiredCount += 1;
      else if (ev.level === 'CRITICAL_3M') critical3mCount += 1;
      else if (ev.level === 'WARNING_6M') warning6mCount += 1;
    }

    return {
      totalItems: pkkRows.length,
      totalStockAwal,
      totalReceived,
      totalPemakaianPkk,
      totalStockAkhir,
      totalPemakaianDept,
      totalCombined,
      expiredCount,
      critical3mCount,
      warning6mCount,
      nearExpiredTotal: pkkNearExpiredRows.length,
    };
  }, [pkkRows, pkkNearExpiredRows.length, report.period]);

  // Group checkRows by kategori preserving order for exact rowspan merge like PDF
  const groupedCheckRows = useMemo(() => {
    const rows = report.checkRows || [];
    const groups: Array<{ kategori: string; groupNo: number; rows: Array<ReportCheckRow & { itemNo: number }> }> = [];
    let currentCat = '';
    let groupCounter = 0;
    let itemCounter = 0;

    for (const row of rows) {
      itemCounter += 1;
      if (row.kategori !== currentCat) {
        groupCounter += 1;
        currentCat = row.kategori;
        groups.push({
          kategori: row.kategori,
          groupNo: groupCounter,
          rows: [{ ...row, itemNo: itemCounter }],
        });
      } else {
        groups[groups.length - 1].rows.push({ ...row, itemNo: itemCounter });
      }
    }
    return groups;
  }, [report.checkRows]);

  const sortedSigGroups = useMemo(
    () => [...report.signatureGroups].sort((a, b) => a.order - b.order),
    [report.signatureGroups]
  );

  const verifyUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/verifikasi/${report.documentId}`
      : `/verifikasi/${report.documentId}`;

  return (
    <div
      className={`a3-report-sheet bg-white text-[#111827] border border-neutral-300 shadow-sm rounded-xl p-6 sm:p-8 mx-auto ${
        isPkkReport ? 'min-w-[1480px]' : 'min-w-[1060px]'
      }`}
    >
      {/* Kop Laporan persis PDF */}
      <div className="relative flex items-start justify-between mb-3">
        <div className="flex items-center gap-3">
          <img
            src={logoUrl}
            alt="Logo PT Ajinomoto Indonesia"
            referrerPolicy="no-referrer"
            className="h-10 w-auto object-contain"
          />
          {isPkkReport && (
            <div className="text-[10px] leading-tight text-neutral-700 font-semibold border-l border-neutral-300 pl-3">
              <div>PT AJINOMOTO INDONESIA</div>
              <div>PT AJINEX INTERNATIONAL — MOJOKERTO FACTORY</div>
            </div>
          )}
        </div>
        <div className="flex-1 text-center px-4">
          <h2 className="text-[17px] font-extrabold tracking-wide uppercase text-black font-display">
            {report.title}
          </h2>
          {isPkkReport && (
            <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-700 mt-0.5">
              BULAN {report.periodLabel.toUpperCase()}
            </div>
          )}
        </div>
        <div className="text-right text-[10px] text-neutral-600 font-mono-num">
          <div>{report.documentId}</div>
          <div>Rev. {report.version}</div>
        </div>
      </div>

      {/* Metadata Kop */}
      <div className="grid grid-cols-[130px_12px_1fr] gap-y-0.5 text-[11px] font-medium text-black mb-3">
        <div>Departemen</div>
        <div>:</div>
        <div>{report.department}</div>
        <div>Seksi</div>
        <div>:</div>
        <div>{report.section}</div>
        <div>Periode Bulan</div>
        <div>:</div>
        <div className="font-semibold">{report.periodLabel}</div>
      </div>

      {/* Tabel Utama */}
      {isPkkReport ? (
        <div className="space-y-5">
          {/* Executive KPI Summary Strip */}
          <div className="grid grid-cols-6 gap-2.5 text-[10.5px]">
            <div className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2">
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-neutral-500">
                Total Item Obat PKK
              </div>
              <div className="text-[15px] font-extrabold font-mono-num text-black mt-0.5">
                {pkkSummary.totalItems} <span className="text-[10px] font-medium text-neutral-500">jenis</span>
              </div>
            </div>
            <div className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2">
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-neutral-500">
                Stock Awal / Received
              </div>
              <div className="text-[15px] font-extrabold font-mono-num text-black mt-0.5">
                {pkkSummary.totalStockAwal.toLocaleString('id-ID')}{' '}
                <span className="text-[10px] font-semibold text-emerald-700">
                  +{pkkSummary.totalReceived.toLocaleString('id-ID')}
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2">
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-neutral-500">
                Total Pemakaian PKK
              </div>
              <div className="text-[15px] font-extrabold font-mono-num text-[#B91C1C] mt-0.5">
                {pkkSummary.totalPemakaianPkk.toLocaleString('id-ID')}
              </div>
            </div>
            <div className="rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2">
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-neutral-500">
                Pemakaian Dept / Stock Akhir
              </div>
              <div className="text-[15px] font-extrabold font-mono-num text-black mt-0.5">
                {pkkSummary.totalPemakaianDept.toLocaleString('id-ID')}{' '}
                <span className="text-[10px] font-medium text-neutral-500">
                  / {pkkSummary.totalStockAkhir.toLocaleString('id-ID')}
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-red-300 bg-red-50/80 px-3 py-2">
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-red-700">
                Obat Sudah Expired
              </div>
              <div className="text-[15px] font-extrabold font-mono-num text-[#B91C1C] mt-0.5">
                {pkkSummary.expiredCount}{' '}
                <span className="text-[10px] font-medium text-red-700">item</span>
              </div>
            </div>
            <div className="rounded-lg border border-amber-300 bg-amber-50/80 px-3 py-2">
              <div className="text-[9.5px] font-semibold uppercase tracking-wide text-amber-800">
                Akan Expired &lt; 6 Bulan
              </div>
              <div className="text-[15px] font-extrabold font-mono-num text-[#92400E] mt-0.5">
                {pkkSummary.critical3mCount + pkkSummary.warning6mCount}{' '}
                <span className="text-[10px] font-medium text-amber-800">
                  (Total Pantauan: {pkkSummary.nearExpiredTotal})
                </span>
              </div>
            </div>
          </div>

          {/* Tabel 1: Daftar Pemakaian Harian & Stock Obat PKK */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-black text-[9px] leading-tight">
              <thead>
                <tr className="bg-[#F3F4F6] text-black font-bold text-center">
                  <th rowSpan={2} className="border border-black px-1 py-1 w-7">NO</th>
                  <th rowSpan={2} className="border border-black px-1.5 py-1 w-16">NO ID<br />OBAT</th>
                  <th rowSpan={2} className="border border-black px-1.5 py-1 min-w-[165px] text-left">JENIS OBAT</th>
                  <th rowSpan={2} className="border border-black px-1.5 py-1 w-24">EXPIRED<br />DATE</th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-12">SATUAN<br />(Order)</th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-11">STOCK<br />AWAL</th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-11">RECEIVED</th>
                  <th colSpan={pkkDayNumbers.length} className="border border-black px-1 py-0.5 bg-[#E5E7EB]">
                    PEMAKAIAN HARIAN PKK — TANGGAL (1 s/d {pkkDayNumbers.length})
                  </th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-12 bg-[#FEF2F2]">
                    TOTAL<br />Pemakaian<br />PKK
                  </th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-12 bg-[#EFF6FF]">
                    STOCK<br />AKHIR
                  </th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-12">
                    Total<br />Pemakaian<br />Dept
                  </th>
                  <th rowSpan={2} className="border border-black px-1 py-1 w-12 bg-[#F3F4F6]">
                    Total
                  </th>
                </tr>
                <tr className="bg-[#F3F4F6] text-black font-bold text-center">
                  {pkkDayNumbers.map((d) => (
                    <th key={d} className="border border-black px-0.5 py-0.5 w-[22px] font-mono-num">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pkkRows.map((row, idx) => {
                  const ev = evaluatePkkExpiry(row.expiredDate, report.period);
                  const isEditablePkk = editable && !report.locked && Boolean(onEditPkkRow);
                  const expCellClass =
                    ev.level === 'EXPIRED'
                      ? 'bg-red-100 text-[#B91C1C] font-bold'
                      : ev.level === 'CRITICAL_3M'
                      ? 'bg-amber-100 text-[#92400E] font-bold'
                      : ev.level === 'WARNING_6M'
                      ? 'bg-yellow-50 text-[#92400E] font-semibold'
                      : 'text-neutral-800';
                  const rowBg =
                    ev.level === 'EXPIRED'
                      ? 'bg-red-50/40'
                      : row.stockAkhir === 0
                      ? 'bg-neutral-50/80'
                      : 'bg-white';

                  return (
                    <tr key={row.medicineId} className={rowBg}>
                      <td className="border border-black px-1 py-0.5 text-center tabular-nums font-medium">
                        {idx + 1}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-center font-mono-num whitespace-nowrap">
                        {row.codeObat}
                      </td>
                      <td className="border border-black px-1.5 py-0.5 text-left font-medium">
                        {row.namaObat}
                      </td>
                      <td
                        className={`border border-black px-1 py-0.5 text-center whitespace-nowrap ${expCellClass}`}
                        title={ev.labelId}
                      >
                        {row.expiredLabel || formatPkkExpiredLabel(row.expiredDate, 'id')}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-center whitespace-nowrap">
                        {row.uom}
                      </td>
                      <td className="border border-black px-0.5 py-0.5 text-center tabular-nums">
                        {isEditablePkk && onEditPkkRow ? (
                          <input
                            type="number"
                            min={0}
                            value={row.stockAwal}
                            onChange={(e) =>
                              onEditPkkRow(row.medicineId, {
                                stockAwal: Math.max(0, Number(e.target.value)),
                              })
                            }
                            className="w-10 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0 text-[9px]"
                          />
                        ) : (
                          row.stockAwal
                        )}
                      </td>
                      <td className="border border-black px-0.5 py-0.5 text-center tabular-nums">
                        {isEditablePkk && onEditPkkRow ? (
                          <input
                            type="number"
                            min={0}
                            value={row.received}
                            onChange={(e) =>
                              onEditPkkRow(row.medicineId, {
                                received: Math.max(0, Number(e.target.value)),
                              })
                            }
                            className="w-10 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0 text-[9px]"
                          />
                        ) : row.received > 0 ? (
                          <span className="font-semibold text-emerald-700">{row.received}</span>
                        ) : (
                          ''
                        )}
                      </td>
                      {pkkDayNumbers.map((day) => {
                        const val = row.dailyUsage?.[day] || 0;
                        return (
                          <td
                            key={day}
                            className={`border border-black px-0.5 py-0.5 text-center tabular-nums ${
                              val > 0 ? 'bg-red-50/70 font-semibold text-black' : ''
                            }`}
                          >
                            {isEditablePkk && onEditPkkRow ? (
                              <input
                                type="number"
                                min={0}
                                value={val || ''}
                                onChange={(e) => {
                                  const nextVal = Math.max(0, Number(e.target.value) || 0);
                                  const nextDaily = { ...(row.dailyUsage || {}) };
                                  if (nextVal > 0) nextDaily[day] = nextVal;
                                  else delete nextDaily[day];
                                  onEditPkkRow(row.medicineId, { dailyUsage: nextDaily });
                                }}
                                className="w-5 text-center bg-amber-50/70 border border-amber-200 rounded px-0 py-0 text-[8.5px]"
                              />
                            ) : val > 0 ? (
                              val
                            ) : (
                              ''
                            )}
                          </td>
                        );
                      })}
                      <td className="border border-black px-1 py-0.5 text-center font-bold tabular-nums bg-[#FEF2F2]/60 text-[#B91C1C]">
                        {row.totalPemakaianPkk}
                      </td>
                      <td
                        className={`border border-black px-1 py-0.5 text-center font-bold tabular-nums bg-[#EFF6FF]/60 ${
                          row.stockAkhir === 0 ? 'text-[#B91C1C]' : 'text-black'
                        }`}
                      >
                        {row.stockAkhir}
                      </td>
                      <td className="border border-black px-0.5 py-0.5 text-center tabular-nums">
                        {isEditablePkk && onEditPkkRow ? (
                          <input
                            type="number"
                            min={0}
                            value={row.totalPemakaianDept}
                            onChange={(e) =>
                              onEditPkkRow(row.medicineId, {
                                totalPemakaianDept: Math.max(0, Number(e.target.value)),
                              })
                            }
                            className="w-10 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0 text-[9px]"
                          />
                        ) : (
                          row.totalPemakaianDept
                        )}
                      </td>
                      <td className="border border-black px-1 py-0.5 text-center font-bold tabular-nums bg-[#F3F4F6]/60">
                        {row.total}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-[#F3F4F6] font-bold text-black">
                  <td colSpan={5} className="border border-black px-2 py-1 text-right uppercase">
                    TOTAL KESELURUHAN ({pkkSummary.totalItems} ITEM OBAT)
                  </td>
                  <td className="border border-black px-1 py-1 text-center tabular-nums">
                    {pkkSummary.totalStockAwal}
                  </td>
                  <td className="border border-black px-1 py-1 text-center tabular-nums text-emerald-700">
                    {pkkSummary.totalReceived}
                  </td>
                  <td
                    colSpan={pkkDayNumbers.length}
                    className="border border-black px-1 py-1 text-center text-[8.5px] text-neutral-600"
                  >
                    Rekap Pemakaian Harian Periode {report.periodLabel}
                  </td>
                  <td className="border border-black px-1 py-1 text-center tabular-nums text-[#B91C1C]">
                    {pkkSummary.totalPemakaianPkk}
                  </td>
                  <td className="border border-black px-1 py-1 text-center tabular-nums">
                    {pkkSummary.totalStockAkhir}
                  </td>
                  <td className="border border-black px-1 py-1 text-center tabular-nums">
                    {pkkSummary.totalPemakaianDept}
                  </td>
                  <td className="border border-black px-1 py-1 text-center tabular-nums">
                    {pkkSummary.totalCombined}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Tabel 2: Obat Yang Akan Expired Date < 6 Bulan (Sesuai PDF Halaman Akhir) */}
          <div className="space-y-1.5 pt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#B91C1C]" />
                <h3 className="text-[12px] font-extrabold uppercase tracking-wide text-black">
                  Obat Yang Akan Expired Date &lt; 6 Bulan (Termasuk Expired)
                </h3>
              </div>
              <span className="text-[10px] font-semibold text-[#92400E]">
                Total Terdeteksi: {pkkNearExpiredRows.length} item obat
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse border border-black text-[9px] leading-tight">
                <thead>
                  <tr className="bg-[#FEF2F2] text-black font-bold text-center">
                    <th rowSpan={2} className="border border-black px-1 py-1 w-7">NO</th>
                    <th rowSpan={2} className="border border-black px-1.5 py-1 w-16">NO ID<br />OBAT</th>
                    <th rowSpan={2} className="border border-black px-1.5 py-1 min-w-[165px] text-left">JENIS OBAT</th>
                    <th rowSpan={2} className="border border-black px-1.5 py-1 w-24">EXPIRED<br />DATE</th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-12">SATUAN</th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-11">STOCK<br />AWAL</th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-11">RECEIVED</th>
                    <th colSpan={pkkDayNumbers.length} className="border border-black px-1 py-0.5 bg-[#FEE2E2]">
                      TANGGAL (1 s/d {pkkDayNumbers.length})
                    </th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-12">
                      TOTAL<br />Pemakaian
                    </th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-12">
                      STOCK<br />AKHIR
                    </th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-14">
                      Total<br />Pemakaian<br />Departemen
                    </th>
                    <th rowSpan={2} className="border border-black px-1 py-1 w-14">
                      Total<br />Pemakaian<br />P3K DEPT.
                    </th>
                  </tr>
                  <tr className="bg-[#FEF2F2] text-black font-bold text-center">
                    {pkkDayNumbers.map((d) => (
                      <th key={d} className="border border-black px-0.5 py-0.5 w-[22px] font-mono-num">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pkkNearExpiredRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={11 + pkkDayNumbers.length}
                        className="border border-black px-3 py-3 text-center text-emerald-700 font-semibold bg-emerald-50/40"
                      >
                        Tidak ada obat yang sudah expired atau mendekati expired &lt; 6 bulan pada periode {report.periodLabel}.
                      </td>
                    </tr>
                  ) : (
                    pkkNearExpiredRows.map((row, idx) => {
                      const ev = evaluatePkkExpiry(row.expiredDate, report.period);
                      const isEditablePkk = editable && !report.locked && Boolean(onEditPkkRow);
                      return (
                        <tr
                          key={`near-${row.medicineId}`}
                          className={ev.level === 'EXPIRED' ? 'bg-red-50/70' : 'bg-amber-50/50'}
                        >
                          <td className="border border-black px-1 py-0.5 text-center tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="border border-black px-1 py-0.5 text-center font-mono-num whitespace-nowrap">
                            {row.codeObat}
                          </td>
                          <td className="border border-black px-1.5 py-0.5 text-left font-medium">
                            {row.namaObat}
                          </td>
                          <td
                            className={`border border-black px-1 py-0.5 text-center whitespace-nowrap font-bold ${
                              ev.level === 'EXPIRED'
                                ? 'bg-red-100 text-[#B91C1C]'
                                : 'bg-amber-100 text-[#92400E]'
                            }`}
                          >
                            <div>{row.expiredLabel || formatPkkExpiredLabel(row.expiredDate, 'id')}</div>
                            <div className="text-[7.5px] font-normal">{ev.labelId}</div>
                          </td>
                          <td className="border border-black px-1 py-0.5 text-center whitespace-nowrap">
                            {row.uom}
                          </td>
                          <td className="border border-black px-1 py-0.5 text-center tabular-nums">
                            {row.stockAwal}
                          </td>
                          <td className="border border-black px-1 py-0.5 text-center tabular-nums">
                            {row.received || ''}
                          </td>
                          {pkkDayNumbers.map((day) => {
                            const val = row.dailyUsage?.[day] || 0;
                            return (
                              <td
                                key={day}
                                className="border border-black px-0.5 py-0.5 text-center tabular-nums"
                              >
                                {val > 0 ? val : ''}
                              </td>
                            );
                          })}
                          <td className="border border-black px-1 py-0.5 text-center font-bold tabular-nums">
                            {row.totalPemakaianPkk}
                          </td>
                          <td className="border border-black px-1 py-0.5 text-center font-bold tabular-nums">
                            {row.stockAkhir}
                          </td>
                          <td className="border border-black px-1 py-0.5 text-center tabular-nums">
                            {row.totalPemakaianDept}
                          </td>
                          <td className="border border-black px-0.5 py-0.5 text-center tabular-nums">
                            {isEditablePkk && onEditPkkRow ? (
                              <input
                                type="number"
                                min={0}
                                value={row.totalPemakaianP3k || 0}
                                onChange={(e) =>
                                  onEditPkkRow(row.medicineId, {
                                    totalPemakaianP3k: Math.max(0, Number(e.target.value)),
                                  })
                                }
                                className="w-10 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0 text-[9px]"
                              />
                            ) : (
                              row.totalPemakaianP3k || 0
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : report.jenis !== 'INVENTARIS_OVERHEAD' ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse border border-black text-[10.5px] leading-tight">
            <thead>
              <tr className="bg-[#F3F4F6] text-black font-bold text-center">
                <th className="border border-black px-1.5 py-1.5 w-8">No.</th>
                <th className="border border-black px-2 py-1.5 w-36">Kategori</th>
                <th className="border border-black px-1.5 py-1.5 w-8">No.</th>
                <th className="border border-black px-1.5 py-1.5 w-16">Code Item</th>
                <th className="border border-black px-2 py-1.5 min-w-[200px] text-left">Item_Name</th>
                <th className="border border-black px-1.5 py-1.5 w-12">UOM</th>
                <th className="border border-black px-1.5 py-1.5 w-14">
                  Stok
                  <br />
                  Awal
                </th>
                <th className="border border-black px-1.5 py-1.5 w-14">Terima</th>
                <th className="border border-black px-1.5 py-1.5 w-14">Pakai</th>
                <th className="border border-black px-1.5 py-1.5 w-14">
                  Stock
                  <br />
                  Akhir
                </th>
                <th className="border border-black px-1.5 py-1.5 w-14">
                  Minimum
                  <br />
                  Stok
                </th>
                <th className="border border-black px-2 py-1.5 w-32">Lokasi Simpan</th>
                <th className="border border-black px-2 py-1.5 min-w-[165px]">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {groupedCheckRows.map((grp) =>
                grp.rows.map((row, rIdx) => {
                  const isCritical = row.stockAkhir <= row.minStock;
                  const resolved = resolveCheckRowRemark(row);
                  const remarkColorClass = resolved.isManual
                    ? 'text-[#111827]'
                    : resolved.auto.level === 'CRITICAL'
                    ? 'text-[#B91C1C] font-medium'
                    : resolved.auto.level === 'WARNING' || resolved.auto.level === 'WATCH'
                    ? 'text-[#92400E] font-medium'
                    : 'text-[#15803D]';
                  const isQuickEditing =
                    !editable && canQuickEditNotes && !report.locked && quickEditItemId === row.itemId;
                  return (
                    <tr
                      key={row.itemId}
                      className={isCritical ? 'bg-red-50/70' : 'bg-white'}
                    >
                      {rIdx === 0 && (
                        <>
                          <td
                            rowSpan={grp.rows.length}
                            className="border border-black px-1.5 py-1 text-center align-middle font-semibold tabular-nums"
                          >
                            {grp.groupNo}
                          </td>
                          <td
                            rowSpan={grp.rows.length}
                            className="border border-black px-2 py-1 text-left align-middle font-medium"
                          >
                            {grp.kategori}
                          </td>
                        </>
                      )}
                      <td className="border border-black px-1.5 py-1 text-center tabular-nums">
                        {row.itemNo}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-center font-mono-num">
                        {row.codeItem || ''}
                      </td>
                      <td className="border border-black px-2 py-1 text-left">
                        {row.itemName}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-center">
                        {row.uom}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-center tabular-nums">
                        {editable && !report.locked && onEditCheckRow ? (
                          <input
                            type="number"
                            min={0}
                            value={row.stokAwal}
                            onChange={(e) =>
                              onEditCheckRow(row.itemId, { stokAwal: Math.max(0, Number(e.target.value)) })
                            }
                            className="w-11 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0.5 text-[10px]"
                          />
                        ) : (
                          row.stokAwal
                        )}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-center tabular-nums">
                        {editable && !report.locked && onEditCheckRow ? (
                          <input
                            type="number"
                            min={0}
                            value={row.terima}
                            onChange={(e) =>
                              onEditCheckRow(row.itemId, { terima: Math.max(0, Number(e.target.value)) })
                            }
                            className="w-11 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0.5 text-[10px]"
                          />
                        ) : (
                          row.terima
                        )}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-center tabular-nums">
                        {editable && !report.locked && onEditCheckRow ? (
                          <input
                            type="number"
                            min={0}
                            value={row.pakai}
                            onChange={(e) =>
                              onEditCheckRow(row.itemId, { pakai: Math.max(0, Number(e.target.value)) })
                            }
                            className="w-11 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0.5 text-[10px]"
                          />
                        ) : (
                          row.pakai
                        )}
                      </td>
                      <td
                        className={`border border-black px-1.5 py-1 text-center font-semibold tabular-nums ${
                          isCritical ? 'text-[#B91C1C]' : 'text-black'
                        }`}
                      >
                        {row.stockAkhir}
                      </td>
                      <td className="border border-black px-1.5 py-1 text-center tabular-nums">
                        {row.minStock}
                      </td>
                      <td className="border border-black px-2 py-1 text-left">
                        {row.location}
                      </td>
                      <td
                        className="border border-black px-2 py-1 text-left group/note"
                        title={
                          resolved.isManual
                            ? `Keterangan diedit manual oleh Admin · Rekomendasi otomatis: ${resolved.auto.text}`
                            : `Otomatis (Target ideal: ${resolved.auto.targetIdealStock} ${row.uom}) · Klik untuk edit jika perlu`
                        }
                      >
                        {editable && !report.locked && onEditCheckRow ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={resolved.text}
                              placeholder={resolved.auto.text}
                              onChange={(e) =>
                                onEditCheckRow(row.itemId, {
                                  notes: e.target.value,
                                  notesManual: true,
                                })
                              }
                              className={`flex-1 min-w-0 border rounded px-1 py-0.5 text-[10px] ${
                                resolved.isManual
                                  ? 'bg-amber-50 border-amber-400 text-black'
                                  : 'bg-white border-neutral-300 text-neutral-800'
                              }`}
                            />
                            {resolved.isManual && (
                              <button
                                type="button"
                                onClick={() =>
                                  onEditCheckRow(row.itemId, {
                                    notes: resolved.auto.text,
                                    notesManual: false,
                                  })
                                }
                                title={`Kembalikan ke otomatis: ${resolved.auto.text}`}
                                className="no-print shrink-0 p-0.5 rounded text-neutral-500 hover:text-black hover:bg-neutral-200 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ) : isQuickEditing && onEditCheckRow ? (
                          <div className="no-print flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              value={quickEditDraft}
                              onChange={(e) => setQuickEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  onEditCheckRow(row.itemId, {
                                    notes: quickEditDraft.trim(),
                                    notesManual: true,
                                  });
                                  setQuickEditItemId(null);
                                } else if (e.key === 'Escape') {
                                  setQuickEditItemId(null);
                                }
                              }}
                              placeholder={resolved.auto.text}
                              className="flex-1 min-w-0 bg-amber-50 border border-amber-400 rounded px-1 py-0.5 text-[10px] text-black focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onEditCheckRow(row.itemId, {
                                  notes: quickEditDraft.trim(),
                                  notesManual: true,
                                });
                                setQuickEditItemId(null);
                              }}
                              title="Simpan Keterangan"
                              className="p-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                            {resolved.isManual && (
                              <button
                                type="button"
                                onClick={() => {
                                  onEditCheckRow(row.itemId, {
                                    notes: resolved.auto.text,
                                    notesManual: false,
                                  });
                                  setQuickEditItemId(null);
                                }}
                                title={`Kembalikan ke otomatis: ${resolved.auto.text}`}
                                className="p-0.5 rounded border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setQuickEditItemId(null)}
                              title="Batal"
                              className="p-0.5 rounded border border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-100 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-1">
                            <span
                              onClick={() => {
                                if (canQuickEditNotes && !report.locked && onEditCheckRow) {
                                  setQuickEditItemId(row.itemId);
                                  setQuickEditDraft(resolved.text);
                                }
                              }}
                              className={`${remarkColorClass} ${
                                canQuickEditNotes && !report.locked && onEditCheckRow
                                  ? 'cursor-pointer hover:underline decoration-dotted underline-offset-2'
                                  : ''
                              }`}
                            >
                              {resolved.text}
                            </span>
                            {canQuickEditNotes && !report.locked && onEditCheckRow && (
                              <span className="no-print inline-flex items-center gap-0.5 opacity-0 group-hover/note:opacity-100 transition shrink-0">
                                {resolved.isManual && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onEditCheckRow(row.itemId, {
                                        notes: resolved.auto.text,
                                        notesManual: false,
                                      })
                                    }
                                    title={`Kembalikan ke otomatis (${resolved.auto.text})`}
                                    className="p-0.5 rounded text-neutral-500 hover:text-black hover:bg-neutral-200 cursor-pointer"
                                  >
                                    <RotateCcw className="w-2.5 h-2.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setQuickEditItemId(row.itemId);
                                    setQuickEditDraft(resolved.text);
                                  }}
                                  title="Edit Keterangan"
                                  className="p-0.5 rounded text-neutral-500 hover:text-black hover:bg-neutral-200 cursor-pointer"
                                >
                                  <Pencil className="w-2.5 h-2.5" />
                                </button>
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* Tabel Inventaris Overhead */
        <div>
          {editable && !report.locked && locations.length > 0 && (
            <datalist id="a3-inventory-locations">
              {locations.map((loc) => (
                <option key={loc} value={loc} />
              ))}
            </datalist>
          )}
          <table className="w-full border-collapse border border-black text-[11px] leading-tight">
            <thead>
              <tr className="bg-[#F3F4F6] text-black font-bold text-center">
                <th rowSpan={2} className="border border-black px-2 py-1.5 w-10">No.</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 w-28">Kategori</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 w-24">Part_Id</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 text-left">Item name</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 w-14">QTY</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 w-14">UOM</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 w-40">Lokasi Simpan</th>
                <th colSpan={2} className="border border-black px-2 py-1">Kondisi</th>
                <th rowSpan={2} className="border border-black px-2 py-1.5 min-w-[165px]">Keterangan</th>
              </tr>
              <tr className="bg-[#F3F4F6] text-black font-bold text-center">
                <th className="border border-black px-2 py-1 w-16">Bagus</th>
                <th className="border border-black px-2 py-1 w-16">Rusak</th>
              </tr>
            </thead>
            <tbody>
              {(report.inventoryRows || []).map((row, idx) => {
                const isEditableInv = editable && !report.locked && Boolean(onEditInventoryRow);
                const isQuickEditingInv =
                  !editable &&
                  canQuickEditNotes &&
                  !report.locked &&
                  quickEditInvId === row.inventoryId &&
                  Boolean(onEditInventoryRow);
                return (
                  <tr
                    key={row.inventoryId}
                    className={row.condition === 'RUSAK' ? 'bg-red-50/70' : 'bg-white'}
                  >
                    <td className="border border-black px-2 py-1 text-center tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="border border-black px-2 py-1 text-center">{row.kategori}</td>
                    <td className="border border-black px-2 py-1 text-center font-mono-num font-semibold">
                      {row.partId}
                    </td>
                    <td className="border border-black px-2 py-1 text-left">{row.itemName}</td>
                    <td className="border border-black px-2 py-1 text-center tabular-nums">
                      {isEditableInv && onEditInventoryRow ? (
                        <input
                          type="number"
                          min={0}
                          value={row.qty}
                          onChange={(e) =>
                            onEditInventoryRow(row.inventoryId, {
                              qty: Math.max(0, Number(e.target.value)),
                            })
                          }
                          className="w-12 text-center bg-amber-50 border border-amber-300 rounded px-0.5 py-0.5 text-[10.5px]"
                        />
                      ) : (
                        row.qty
                      )}
                    </td>
                    <td className="border border-black px-2 py-1 text-center">{row.uom}</td>
                    <td className="border border-black px-2 py-1 text-left">
                      {isEditableInv && onEditInventoryRow ? (
                        <input
                          type="text"
                          list={locations.length > 0 ? 'a3-inventory-locations' : undefined}
                          value={row.location}
                          onChange={(e) =>
                            onEditInventoryRow(row.inventoryId, { location: e.target.value })
                          }
                          className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5 text-[10.5px]"
                        />
                      ) : (
                        row.location
                      )}
                    </td>
                    <td className="border border-black px-2 py-1 text-center">
                      {isEditableInv && onEditInventoryRow ? (
                        <button
                          type="button"
                          onClick={() =>
                            onEditInventoryRow(row.inventoryId, { condition: 'BAGUS' })
                          }
                          title="Tandai kondisi Bagus"
                          className={`inline-flex items-center justify-center w-4 h-4 border border-black cursor-pointer transition ${
                            row.condition === 'BAGUS'
                              ? 'bg-black text-white'
                              : 'bg-amber-50 hover:bg-neutral-200'
                          }`}
                        >
                          {row.condition === 'BAGUS' ? <Check className="w-3 h-3" /> : null}
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center justify-center w-4 h-4 border border-black text-[10px] ${
                            row.condition === 'BAGUS' ? 'bg-black text-white' : 'bg-white'
                          }`}
                        >
                          {row.condition === 'BAGUS' ? <Check className="w-3 h-3" /> : null}
                        </span>
                      )}
                    </td>
                    <td className="border border-black px-2 py-1 text-center">
                      {isEditableInv && onEditInventoryRow ? (
                        <button
                          type="button"
                          onClick={() =>
                            onEditInventoryRow(row.inventoryId, { condition: 'RUSAK' })
                          }
                          title="Tandai kondisi Rusak"
                          className={`inline-flex items-center justify-center w-4 h-4 border border-black cursor-pointer transition ${
                            row.condition === 'RUSAK'
                              ? 'bg-red-700 text-white'
                              : 'bg-amber-50 hover:bg-red-100'
                          }`}
                        >
                          {row.condition === 'RUSAK' ? <Check className="w-3 h-3" /> : null}
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center justify-center w-4 h-4 border border-black ${
                            row.condition === 'RUSAK' ? 'bg-red-700 text-white' : 'bg-white'
                          }`}
                        >
                          {row.condition === 'RUSAK' ? <Check className="w-3 h-3" /> : null}
                        </span>
                      )}
                    </td>
                    <td className="border border-black px-2 py-1 text-left group/invnote">
                      {isEditableInv && onEditInventoryRow ? (
                        <input
                          type="text"
                          value={row.notes}
                          placeholder="Tambahkan keterangan bulanan..."
                          onChange={(e) =>
                            onEditInventoryRow(row.inventoryId, { notes: e.target.value })
                          }
                          className="w-full bg-amber-50 border border-amber-300 rounded px-1 py-0.5 text-[10.5px]"
                        />
                      ) : isQuickEditingInv && onEditInventoryRow ? (
                        <div className="no-print flex items-center gap-1">
                          <input
                            type="text"
                            autoFocus
                            value={quickEditInvDraft}
                            onChange={(e) => setQuickEditInvDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                onEditInventoryRow(row.inventoryId, {
                                  notes: quickEditInvDraft.trim(),
                                });
                                setQuickEditInvId(null);
                              } else if (e.key === 'Escape') {
                                setQuickEditInvId(null);
                              }
                            }}
                            className="flex-1 min-w-0 bg-amber-50 border border-amber-400 rounded px-1 py-0.5 text-[10.5px] text-black focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              onEditInventoryRow(row.inventoryId, {
                                notes: quickEditInvDraft.trim(),
                              });
                              setQuickEditInvId(null);
                            }}
                            title="Simpan Keterangan"
                            className="p-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setQuickEditInvId(null)}
                            title="Batal"
                            className="p-0.5 rounded border border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-100 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1">
                          <span
                            onClick={() => {
                              if (canQuickEditNotes && !report.locked && onEditInventoryRow) {
                                setQuickEditInvId(row.inventoryId);
                                setQuickEditInvDraft(row.notes || '');
                              }
                            }}
                            className={`${
                              row.condition === 'RUSAK' ? 'text-[#B91C1C] font-medium' : ''
                            } ${
                              canQuickEditNotes && !report.locked && onEditInventoryRow
                                ? 'cursor-pointer hover:underline decoration-dotted underline-offset-2'
                                : ''
                            }`}
                          >
                            {row.notes || (
                              <span className="no-print text-neutral-400 italic text-[10px]">
                                {canQuickEditNotes && !report.locked ? 'Klik untuk catat...' : ''}
                              </span>
                            )}
                          </span>
                          {canQuickEditNotes && !report.locked && onEditInventoryRow && (
                            <button
                              type="button"
                              onClick={() => {
                                setQuickEditInvId(row.inventoryId);
                                setQuickEditInvDraft(row.notes || '');
                              }}
                              title="Edit Keterangan"
                              className="no-print opacity-0 group-hover/invnote:opacity-100 transition p-0.5 rounded text-neutral-500 hover:text-black hover:bg-neutral-200 cursor-pointer shrink-0"
                            >
                              <Pencil className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[10px] text-neutral-700 mt-1.5">
            Ketentuan kode Part_Id: <strong>ELC</strong> = Electronic · <strong>ATK</strong> = Alat Tulis Kantor · <strong>MCH</strong> = Merchandise
          </p>
        </div>
      )}

      {/* Blok Tanda Tangan Digital 3 Grup */}
      <div className="signature-print-block mt-7 grid grid-cols-3 gap-8 items-end text-[11px] text-black">
        {sortedSigGroups.map((group, gIdx) => {
          const isLastGroup = gIdx === sortedSigGroups.length - 1;
          return (
            <div key={group.id} className="flex flex-col">
              {isLastGroup ? (
                <div className="mb-0.5 text-center">
                  {editable && !report.locked && onEditPlaceDate ? (
                    <input
                      type="text"
                      value={report.placeDateText}
                      onChange={(e) => onEditPlaceDate(e.target.value)}
                      className="text-[11px] font-medium text-center border-b border-dashed border-neutral-400 bg-amber-50/70 px-2 py-0.5 focus:outline-none"
                    />
                  ) : (
                    <span className="font-medium">{report.placeDateText}</span>
                  )}
                </div>
              ) : (
                <div className="h-4" />
              )}
              <div className="text-center font-medium mb-2">{group.label}</div>

              <div className="flex items-end justify-center gap-6 flex-wrap">
                {[...group.slots]
                  .sort((a, b) => a.order - b.order)
                  .map((slot) => {
                    const canUserSign =
                      !report.locked &&
                      slot.status === 'PENDING' &&
                      onClickSignSlot &&
                      (isSuperAdmin || slot.allowedUserId === currentUserId);

                    return (
                      <div key={slot.id} className="flex flex-col items-center min-w-[140px]">
                        <div className="h-16 flex items-center justify-center w-full">
                          {slot.status === 'SIGNED' && slot.signatureImageUrl ? (
                            <img
                              src={slot.signatureImageUrl}
                              alt={`Tanda tangan ${slot.name}`}
                              className="max-h-14 max-w-[140px] object-contain"
                            />
                          ) : canUserSign ? (
                            <button
                              type="button"
                              onClick={() => onClickSignSlot(group.id, slot)}
                              className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E60012] text-[#E60012] hover:bg-[#E60012] hover:text-white text-[11px] font-semibold transition-colors"
                            >
                              <PenTool className="w-3.5 h-3.5" />
                              Tanda Tangani
                            </button>
                          ) : (
                            <span className="text-[10px] italic text-neutral-400">
                              (Menunggu TTD)
                            </span>
                          )}
                        </div>
                        <div className="text-center">
                          <div className="font-bold underline decoration-black underline-offset-2">
                            {slot.name}
                          </div>
                          <div className="font-semibold text-[10.5px]">{slot.jabatan}</div>
                          {slot.signedAt && (
                            <div className="text-[9px] text-neutral-500 mt-0.5 font-mono-num">
                              {formatDateTimeIndo(slot.signedAt)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Petunjuk */}
      <div className="a3-footer-block mt-7 pt-3 border-t border-neutral-200 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
        <div className="text-[10.5px] text-black leading-relaxed">
          <div className="font-semibold mb-1">Petunjuk :</div>
          <ol className="list-decimal pl-5 space-y-0.5">
            {instructions.map((text, idx) => (
              <li key={idx}>{text}</li>
            ))}
          </ol>
        </div>

        {/* Kode QR Verifikasi Keaslian Dokumen */}
        <div className="flex items-center gap-3 border border-neutral-300 rounded-lg p-2.5 bg-neutral-50 shrink-0">
          <QRCodeSVG value={verifyUrl} size={62} level="M" />
          <div className="text-[9.5px] leading-snug text-neutral-700 font-mono-num">
            <div className="font-bold text-black">VERIFIKASI DOKUMEN</div>
            <div>ID: {report.documentId}</div>
            <div>Hash: {report.docHash}</div>
            <div>Status: {report.status}</div>
          </div>
        </div>
      </div>
    </div>
  );
};
