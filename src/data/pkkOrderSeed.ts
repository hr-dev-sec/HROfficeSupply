import type { PkkPurchaseOrderRow, PkkPurchaseRequest } from '../types';
import { normalizePkkPurchaseOrder } from '../utils/pkkAccess';
import { resolvePkkFunctionDescription } from '../utils/pkkOrderRecommendation';

// Seed Daftar Pembelian Obat / Alat Medis PKK sesuai dokumen Copy of REQUEST OBAT.pdf (Desember 2026)
const SEED_DECEMBER_2026_ROWS: Array<{
  namaBarang: string;
  satuan: string;
  stokAkhir: number;
  requestQty: number;
  keterangan: string;
  lampiranFungsi?: string;
  medicineId?: string;
  codeObat?: string;
}> = [
  {
    namaBarang: 'ABOCATH INFLO 22 G',
    satuan: 'PCS',
    stokAkhir: 1,
    requestQty: 3,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-001',
    codeObat: 'A-001',
  },
  {
    namaBarang: 'ALKOHOL PADS 70%',
    satuan: 'BOX',
    stokAkhir: 1,
    requestQty: 2,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-006',
    codeObat: 'A-006',
  },
  {
    namaBarang: 'ASEPTIC GEL',
    satuan: 'BOTOL',
    stokAkhir: 0,
    requestQty: 2,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-019',
    codeObat: 'A-019',
  },
  {
    namaBarang: 'BETADINE 60 ML',
    satuan: 'BOTOL',
    stokAkhir: 3,
    requestQty: 10,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-025',
    codeObat: 'B-006',
  },
  {
    namaBarang: 'BIOPLACENTON 15 gr',
    satuan: 'TUBE',
    stokAkhir: 0,
    requestQty: 3,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-120',
    codeObat: 'B-009',
  },
  {
    namaBarang: 'GENTAMICIN 5 gr',
    satuan: 'TUBE',
    stokAkhir: 1,
    requestQty: 2,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-043',
    codeObat: 'G-003',
  },
  {
    namaBarang: 'HYDROCORTISON SALEP',
    satuan: 'TUBE',
    stokAkhir: 1,
    requestQty: 2,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-049',
    codeObat: 'H-006',
  },
  {
    namaBarang: 'HANSAPLAST FUN',
    satuan: 'PCS',
    stokAkhir: 10,
    requestQty: 100,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-046',
    codeObat: 'H-003',
  },
  {
    namaBarang: 'KASA GULUNG 10 CM',
    satuan: 'PCS',
    stokAkhir: 0,
    requestQty: 20,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-058',
    codeObat: 'K-004',
  },
  {
    namaBarang: 'KASA GULUNG 5 CM',
    satuan: 'PCS',
    stokAkhir: 11,
    requestQty: 10,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-059',
    codeObat: 'K-005',
  },
  {
    namaBarang: 'O2 NASAL',
    satuan: 'PCS',
    stokAkhir: 2,
    requestQty: 5,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-077',
    codeObat: 'O-001',
  },
  {
    namaBarang: 'TROMBOPHOB GEL',
    satuan: 'TUBE',
    stokAkhir: 0,
    requestQty: 3,
    keterangan: 'Untuk stok bulanan obat PKK',
    medicineId: 'pkk-med-108',
    codeObat: 'T-003',
  },
  {
    namaBarang: 'CATAFLAM 50 mg',
    satuan: 'TABLET',
    stokAkhir: 0,
    requestQty: 100,
    keterangan: 'Untuk stok bulanan obat PKK',
    lampiranFungsi: 'Obat oral untuk nyeri sendi',
  },
  {
    namaBarang: 'UNDERPAD 60 x 90 CM',
    satuan: 'PCS',
    stokAkhir: 0,
    requestQty: 20,
    keterangan: 'Untuk stok bulanan obat PKK',
  },
  {
    namaBarang: 'DOBLE SPIKE INFUSION',
    satuan: 'PCS',
    stokAkhir: 0,
    requestQty: 2,
    keterangan: 'Untuk stok bulanan obat PKK',
    lampiranFungsi: 'irigasi/penyiraman luka',
  },
  {
    namaBarang: 'DETECTAPLAST',
    satuan: 'PCS',
    stokAkhir: 0,
    requestQty: 200,
    keterangan: 'Untuk stok P3K PKK dan Departemen',
  },
];

export function buildPkkOrderSeedData(): PkkPurchaseRequest[] {
  const rows: PkkPurchaseOrderRow[] = SEED_DECEMBER_2026_ROWS.map((item, idx) => ({
    id: `pkk-po-row-202612-${String(idx + 1).padStart(2, '0')}`,
    no: idx + 1,
    medicineId: item.medicineId,
    codeObat: item.codeObat,
    namaBarang: item.namaBarang,
    satuan: item.satuan,
    stokAkhir: item.stokAkhir,
    requestQty: item.requestQty,
    totalEstimasiStok: item.stokAkhir + item.requestQty,
    keterangan: item.keterangan,
    lampiranFungsi: item.lampiranFungsi || resolvePkkFunctionDescription(item.namaBarang),
    recommendationReason: item.stokAkhir === 0 ? 'ZERO_STOCK' : 'LOW_STOCK',
  }));

  return [
    normalizePkkPurchaseOrder({
      id: 'pkk-po-2026-12',
      documentNo: 'REQ-PKK-202612-01',
      period: '2026-12',
      periodLabel: 'DESEMBER 2026',
      placeDateText: 'Mojokerto, 04 Desember 2026',
      status: 'DRAFT',
      approverName: 'Mujibur Rokhman',
      approverTitle: 'Dept. Manager',
      doctorName: 'dr. Farah Shania',
      doctorTitle: 'dr. Perusahaan',
      paramedicName: 'Niswatul K.',
      paramedicTitle: 'Paramedis / GL Administration/Opr. & Paramedis',
      rows,
      note: 'Daftar pembelian & restock rutin obat / alat medis Klinik PKK periode Desember 2026 (mengacu pada sisa stok akhir November 2026).',
      createdAt: '2026-12-04T08:00:00.000Z',
      updatedAt: '2026-12-04T08:00:00.000Z',
    }),
  ];
}
