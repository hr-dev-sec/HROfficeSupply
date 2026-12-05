import React from 'react';
import type { CompanySettings, PkkPurchaseRequest } from '../../types';
import { formatDateTimeIndo, formatPeriodLong } from '../../utils/format';

interface PkkPurchaseDocumentProps {
  order: PkkPurchaseRequest;
  settings: CompanySettings;
}

export const PkkPurchaseDocument: React.FC<PkkPurchaseDocumentProps> = ({ order, settings }) => {
  const sortedRows = [...order.rows].sort((a, b) => a.no - b.no);
  const periodTitle = (order.periodLabel || formatPeriodLong(order.period, 'id')).toUpperCase();
  const totalStokAkhir = sortedRows.reduce((s, r) => s + (r.stokAkhir || 0), 0);
  const totalRequest = sortedRows.reduce((s, r) => s + (r.requestQty || 0), 0);
  const totalEstimasi = sortedRows.reduce(
    (s, r) => s + (r.stokAkhir || 0) + (r.requestQty || 0),
    0
  );
  const lampiranItems = sortedRows.filter((r) => Boolean(r.lampiranFungsi?.trim()));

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
              DAFTAR PEMBELIAN OBAT / ALAT MEDIS PKK (PELAYANAN KESEHATAN KERJA)
            </h2>
            <p className="mt-0.5 text-[14px] font-bold tracking-wide text-neutral-900 uppercase">
              PERIODE BULAN {periodTitle}
            </p>
            <p className="mt-0.5 font-sans text-[10.5px] text-neutral-500">
              {settings.companyName} · {settings.department} ({settings.section})
            </p>
          </div>

          <div className="w-36 shrink-0 text-right font-sans text-[10px] text-neutral-600">
            <div className="font-semibold text-neutral-800">{order.documentNo}</div>
            <div className="mt-0.5 inline-block rounded border border-neutral-300 bg-neutral-50 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-neutral-700">
              {order.status}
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
                NAMA BARANG
              </th>
              <th className="w-22 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                SATUAN
              </th>
              <th className="w-24 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                STOK AKHIR
              </th>
              <th className="w-24 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                REQUEST
              </th>
              <th className="w-32 border border-neutral-900 px-2 py-1.5 text-center font-bold">
                TOTAL ESTIMASI STOK
              </th>
              <th className="w-64 border border-neutral-900 px-2.5 py-1.5 text-left font-bold">
                KETERANGAN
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
                  Belum ada item obat / alat medis pada periode ini.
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
                  TOTAL ({sortedRows.length} ITEM OBAT / ALKES PKK)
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
                    ? `Divalidasi: ${order.validatedByName} (${formatDateTimeIndo(
                        order.validatedAt || order.updatedAt,
                        'id'
                      )})`
                    : 'Draft / Siap Validasi'}
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Blok Tanda Tangan Resmi */}
        <div className="mt-7 grid grid-cols-12 items-start gap-4 text-[12px]">
          <div className="col-span-4 text-center">
            <div className="h-5" />
            <p className="font-normal text-neutral-900">Menyetujui</p>
            <div className="h-16" />
            <p className="font-bold underline decoration-neutral-800 underline-offset-2">
              {order.approverName}
            </p>
            <p className="mt-0.5 text-neutral-800">{order.approverTitle}</p>
          </div>

          <div className="col-span-2" />

          <div className="col-span-6 text-center">
            <p className="text-neutral-900">{order.placeDateText}</p>
            <p className="font-normal text-neutral-900">Mengetahui</p>
            <div className="mt-2 grid grid-cols-2 gap-4">
              <div>
                <div className="h-14" />
                <p className="font-bold underline decoration-neutral-800 underline-offset-2">
                  {order.doctorName}
                </p>
                <p className="mt-0.5 text-neutral-800">{order.doctorTitle}</p>
              </div>
              <div>
                <div className="h-14" />
                <p className="font-bold underline decoration-neutral-800 underline-offset-2">
                  {order.paramedicName}
                </p>
                <p className="mt-0.5 text-neutral-800">{order.paramedicTitle}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Lampiran Fungsi Klinis Obat / Alkes */}
        <div className="mt-8 border-t border-neutral-300 pt-4 text-[12px]">
          <p className="font-bold text-neutral-900">Lampiran :</p>
          {lampiranItems.length === 0 ? (
            <p className="mt-1 font-sans text-xs italic text-neutral-500">
              Belum ada keterangan lampiran fungsi klinis pada item request.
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
