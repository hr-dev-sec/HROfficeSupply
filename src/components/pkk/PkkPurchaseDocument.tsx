import React from 'react';
import { CheckCircle2, Lock, PenTool, ShieldCheck } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type {
  CompanySettings,
  PkkPurchaseRequest,
  SignatureGroup,
  SignatureSlot,
} from '../../types';
import { formatDateTimeIndo, formatPeriodLong } from '../../utils/format';
import {
  ensurePkkPurchaseSignatureGroups,
  isPkkOrderSlotReadyToSign,
} from '../../utils/pkkAccess';

interface PkkPurchaseDocumentProps {
  order: PkkPurchaseRequest;
  settings: CompanySettings;
  onSignSlotClick?: (group: SignatureGroup, slot: SignatureSlot) => void;
  canSignSlot?: (group: SignatureGroup, slot: SignatureSlot) => boolean;
}

export const PkkPurchaseDocument: React.FC<PkkPurchaseDocumentProps> = ({
  order,
  settings,
  onSignSlotClick,
  canSignSlot,
}) => {
  const { language, tr } = useLanguage();
  const sortedRows = [...order.rows].sort((a, b) => a.no - b.no);
  const periodTitle = formatPeriodLong(order.period, language).toUpperCase();
  const statusLabel =
    order.status === 'DRAFT'
      ? tr('DRAFT', 'DRAFT')
      : order.status === 'TERVALIDASI'
      ? tr('TERVALIDASI', 'VALIDATED')
      : tr('SELESAI', 'COMPLETED');
  const totalStokAkhir = sortedRows.reduce((s, r) => s + (r.stokAkhir || 0), 0);
  const totalRequest = sortedRows.reduce((s, r) => s + (r.requestQty || 0), 0);
  const totalEstimasi = sortedRows.reduce(
    (s, r) => s + (r.stokAkhir || 0) + (r.requestQty || 0),
    0
  );
  const lampiranItems = sortedRows.filter((r) => Boolean(r.lampiranFungsi?.trim()));

  const sigGroups = ensurePkkPurchaseSignatureGroups(order);
  const approverGroup = sigGroups.find((g) => g.stage === 'MENGETAHUI');
  const doctorGroup = sigGroups.find((g) => g.stage === 'DICHECK');
  const paramedicGroup = sigGroups.find((g) => g.stage === 'DILAPORKAN');

  const renderSignatureCell = (
    group: SignatureGroup | undefined,
    fallbackName: string,
    fallbackTitle: string
  ) => {
    const slot = group?.slots[0];
    const displayName = slot?.name || fallbackName;
    const displayTitle = slot?.jabatan || fallbackTitle;
    const isSigned = slot?.status === 'SIGNED';
    const readyByOrder = group ? isPkkOrderSlotReadyToSign(sigGroups, group.stage) : false;
    const userCanSign =
      !order.locked &&
      Boolean(group && slot && onSignSlotClick) &&
      readyByOrder &&
      (canSignSlot ? canSignSlot(group!, slot!) : true);

    return (
      <div className="flex flex-col items-center">
        <div className="flex h-16 w-full items-center justify-center">
          {isSigned && slot?.signatureImageUrl ? (
            <img
              src={slot.signatureImageUrl}
              alt={displayName}
              className="max-h-14 max-w-[140px] object-contain"
            />
          ) : isSigned ? (
            <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-sans text-[10px] font-semibold text-emerald-700">
              <CheckCircle2 className="h-3 w-3" />
              {tr('Tertandatangani', 'Signed')}
            </span>
          ) : userCanSign && group && slot && onSignSlotClick ? (
            <button
              type="button"
              onClick={() => onSignSlotClick(group, slot)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1.5 font-sans text-[11px] font-semibold text-teal-800 shadow-2xs transition hover:bg-teal-100 print:hidden"
            >
              <PenTool className="h-3 w-3" />
              {tr('Tanda Tangani', 'Sign Now')}
            </button>
          ) : (
            <span className="font-sans text-[10px] italic text-neutral-400">
              {readyByOrder
                ? tr('Menunggu tanda tangan...', 'Awaiting signature...')
                : tr('Menunggu tahap sebelumnya', 'Waiting prior stage')}
            </span>
          )}
        </div>
        <p className="font-bold underline decoration-neutral-800 underline-offset-2">
          {displayName}
        </p>
        <p className="mt-0.5 text-neutral-800">{displayTitle}</p>
        {isSigned && slot?.signedAt && (
          <p className="mt-0.5 font-sans text-[9.5px] font-medium text-emerald-700">
            ✓ {formatDateTimeIndo(slot.signedAt, language)}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Halaman 1: Formulir Resmi Daftar Pembelian Obat / Alat Medis PKK */}
      <div
        className="mx-auto w-full max-w-[1060px] rounded-lg border border-neutral-300 bg-white p-8 text-neutral-900 shadow-sm print:border-0 print:shadow-none"
        style={{ fontFamily: '"Times New Roman", Georgia, serif' }}
      >
        {/* Kop & Metadata */}
        <div className="relative mb-4 flex items-start justify-between gap-4">
          <div className="w-28 shrink-0">
            {settings.logoUrl ? (
              <img
                src={settings.logoUrl}
                alt={settings.companyName}
                className="h-9 w-auto object-contain"
              />
            ) : null}
          </div>

          <div className="flex-1 text-center">
            <h2 className="text-[15px] font-bold tracking-wide text-neutral-900 uppercase">
              {tr(
                'DAFTAR PEMBELIAN OBAT / ALAT MEDIS PKK (PELAYANAN KESEHATAN KERJA)',
                'PKK MEDICINE / MEDICAL SUPPLIES PURCHASE LIST (OCCUPATIONAL HEALTH CLINIC)'
              )}
            </h2>
            <p className="mt-0.5 text-[14px] font-bold tracking-wide text-neutral-900 uppercase">
              {tr(`PERIODE BULAN ${periodTitle}`, `PERIOD ${periodTitle}`)}
            </p>
            <p className="mt-0.5 font-sans text-[10.5px] text-neutral-500">
              {settings.companyName} · {settings.department} ({settings.section})
            </p>
          </div>

          <div className="w-40 shrink-0 text-right font-sans text-[10px] text-neutral-600">
            <div className="font-semibold text-neutral-800">{order.documentNo}</div>
            <div className="mt-0.5 flex flex-wrap justify-end gap-1">
              <span className="inline-block rounded border border-neutral-300 bg-neutral-50 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-neutral-700">
                {statusLabel}
              </span>
              {order.locked && (
                <span className="inline-flex items-center gap-0.5 rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-700">
                  <Lock className="h-2.5 w-2.5" />
                  3/3 TTD
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Tabel 7 Kolom Sesuai Dokumen Asli */}
        <table className="w-full border-collapse text-[12px] text-neutral-900">
          <thead>
            <tr className="bg-neutral-50">
              <th className="w-10 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                NO
              </th>
              <th className="border border-neutral-900 px-2.5 py-1.5 text-left font-bold">
                {tr('NAMA BARANG', 'ITEM NAME')}
              </th>
              <th className="w-22 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                {tr('SATUAN', 'UOM')}
              </th>
              <th className="w-24 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                {tr('STOK AKHIR', 'CLOSING STOCK')}
              </th>
              <th className="w-24 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                REQUEST
              </th>
              <th className="w-32 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                {tr('TOTAL ESTIMASI STOK', 'TOTAL EST. STOCK')}
              </th>
              <th className="w-64 border border-neutral-900 px-2.5 py-1.5 text-left font-bold">
                {tr('KETERANGAN', 'REMARKS')}
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="border border-neutral-900 px-4 py-8 text-center font-sans text-xs text-neutral-500"
                >
                  {tr(
                    'Belum ada item obat / alat medis pada periode ini.',
                    'No medicine or medical supply items in this period yet.'
                  )}
                </td>
              </tr>
            ) : (
              sortedRows.map((row, idx) => {
                const totalEst = (row.stokAkhir || 0) + (row.requestQty || 0);
                return (
                  <tr key={row.id} className="hover:bg-neutral-50/60">
                    <td className="border border-neutral-900 px-2 py-1 text-center">{idx + 1}</td>
                    <td className="border border-neutral-900 px-2.5 py-1 text-left">
                      {row.namaBarang}
                    </td>
                    <td className="border border-neutral-900 px-2 py-1 text-center">
                      {row.satuan}
                    </td>
                    <td className="border border-neutral-900 px-2 py-1 text-center">
                      {row.stokAkhir}
                    </td>
                    <td className="border border-neutral-900 px-2 py-1 text-center font-bold">
                      {row.requestQty}
                    </td>
                    <td className="border border-neutral-900 px-2 py-1 text-center font-bold">
                      {totalEst}
                    </td>
                    <td className="border border-neutral-900 px-2.5 py-1 text-left">
                      {row.keterangan || '-'}
                    </td>
                  </tr>
                );
              })
            )}
            {sortedRows.length > 0 && (
              <tr className="bg-neutral-100 font-bold">
                <td colSpan={3} className="border border-neutral-900 px-2.5 py-1.5 text-right">
                  {tr(
                    `TOTAL (${sortedRows.length} ITEM OBAT / ALKES PKK)`,
                    `TOTAL (${sortedRows.length} PKK MEDICINE / SUPPLY ITEMS)`
                  )}
                </td>
                <td className="border border-neutral-900 px-2 py-1.5 text-center">
                  {totalStokAkhir}
                </td>
                <td className="border border-neutral-900 px-2 py-1.5 text-center">
                  {totalRequest}
                </td>
                <td className="border border-neutral-900 px-2 py-1.5 text-center">
                  {totalEstimasi}
                </td>
                <td className="border border-neutral-900 px-2.5 py-1.5 text-left font-sans text-[10.5px] font-normal text-neutral-600">
                  {order.validatedByName
                    ? `${tr('Divalidasi', 'Validated')}: ${order.validatedByName} (${formatDateTimeIndo(
                        order.validatedAt || order.updatedAt,
                        language
                      )})`
                    : tr('Draft / Menunggu TTD Digital', 'Draft / Awaiting Digital Signatures')}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Blok Tanda Tangan Resmi + Digital Signature Preview */}
        <div className="mt-7 grid grid-cols-12 items-start gap-4 text-[12px]">
          <div className="col-span-4 text-center">
            <div className="h-5" />
            <p className="font-normal text-neutral-900">{tr('Menyetujui', 'Approved By')}</p>
            <div className="mt-1">
              {renderSignatureCell(approverGroup, order.approverName, order.approverTitle)}
            </div>
          </div>

          <div className="col-span-2" />

          <div className="col-span-6 text-center">
            <p className="text-neutral-900">{order.placeDateText}</p>
            <p className="font-normal text-neutral-900">{tr('Mengetahui', 'Acknowledged By')}</p>
            <div className="mt-1 grid grid-cols-2 gap-4">
              <div>
                {renderSignatureCell(doctorGroup, order.doctorName, order.doctorTitle)}
              </div>
              <div>
                {renderSignatureCell(paramedicGroup, order.paramedicName, order.paramedicTitle)}
              </div>
            </div>
          </div>
        </div>

        {order.docHash && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-1.5 font-sans text-[10px] text-neutral-600">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              {tr('Verifikasi Dokumen Digital:', 'Digital Document Verification:')} {order.docHash}
            </span>
            <span>
              {sigGroups.filter((g) => g.slots.every((s) => s.status === 'SIGNED')).length}/
              {sigGroups.length} {tr('Tanda Tangan Selesai', 'Signatures Completed')}
            </span>
          </div>
        )}

        {/* Lampiran Fungsi Klinis Obat / Alkes */}
        <div className="mt-6 border-t border-neutral-300 pt-4 text-[12px]">
          <p className="font-bold text-neutral-900">{tr('Lampiran :', 'Attachment :')}</p>
          {lampiranItems.length === 0 ? (
            <p className="mt-1 font-sans text-xs italic text-neutral-500">
              {tr(
                'Belum ada keterangan lampiran fungsi klinis pada item request.',
                'No clinical function attachment notes on request items yet.'
              )}
            </p>
          ) : (
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {lampiranItems.map((item) => (
                <div key={item.id} className="leading-snug">
                  <div className="font-bold text-neutral-900">{item.namaBarang} :</div>
                  <p className="text-neutral-800">{item.lampiranFungsi}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
