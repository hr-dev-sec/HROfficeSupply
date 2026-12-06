import type {
  MonthlyReport,
  PkkMedicineItem,
  PkkMedicineTransaction,
  ReportPkkRow,
  SignatureGroup,
  SignatureTemplate,
  User,
} from '../types';
import { computeDocHash, createDemoSignatureSvg } from '../utils/format';
import { formatPkkExpiredLabel, isPkkNearOrExpired, normalizePkkExpiredDate } from '../utils/pkkExpiry';

/**
 * Akun khusus operasional & pengesahan Klinik PKK:
 * - Niswatul Khusnah (GL Administration/Opr. & Paramedis) — PKK_STAFF
 * - dr. Farah Shania (dr. Perusahaan / Klinik PKK) — PKK_STAFF
 * - Siti Wulan Refsi Pertiwi (Supporting Nakes PKK / Outsourcing) — PKK_STAFF
 */
export const SEED_PKK_USERS: User[] = [
  {
    id: 'usr-niswatul',
    username: 'niswatul',
    email: 'niswatul.khusnah@ajinomoto.co.id',
    password: 'demo123',
    name: 'Niswatul Khusnah',
    role: 'PKK_STAFF',
    jabatan: 'GL Administration/Opr. & Paramedis',
    seksi: 'Administration & Operation · Klinik PKK',
    avatarInitials: 'NK',
    savedSignatureDataUrl: createDemoSignatureSvg('Niswatul Khusnah', '#0f172a'),
    active: true,
  },
  {
    id: 'usr-farah',
    username: 'farah',
    email: 'farah.shania@ajinomoto.co.id',
    password: 'demo123',
    name: 'dr. Farah Shania',
    role: 'PKK_STAFF',
    jabatan: 'dr. Perusahaan (Klinik PKK)',
    seksi: 'Administration & Operation · Klinik PKK',
    avatarInitials: 'FS',
    savedSignatureDataUrl: createDemoSignatureSvg('dr. Farah Shania', '#0369a1'),
    active: true,
  },
  {
    id: 'usr-siti-wulan',
    username: 'wulan',
    email: 'siti.wulan@ajinomoto.co.id',
    password: 'demo123',
    name: 'Siti Wulan Refsi Pertiwi',
    role: 'PKK_STAFF',
    jabatan: 'Supporting Nakes PKK / Outsourcing',
    seksi: 'Administration & Operation · Klinik PKK',
    avatarInitials: 'SW',
    savedSignatureDataUrl: createDemoSignatureSvg('Siti Wulan Refsi Pertiwi', '#1e293b'),
    active: true,
  },
];

export const SEED_PKK_SIGNATURE_TEMPLATE: SignatureTemplate = {
  id: 'tpl-obat-pkk-default',
  name: 'Standar Laporan Obat PKK (Klinik HR)',
  jenis: 'OBAT_PKK',
  isDefault: true,
  groups: [
    {
      id: 'grp-pkk-mengetahui',
      label: 'Mengetahui,',
      stage: 'MENGETAHUI',
      order: 1,
      slots: [
        {
          id: 'slot-pkk-era',
          name: 'Era Setyawati',
          jabatan: 'SM Administration & Opr.',
          allowedUserId: 'usr-era',
          order: 1,
        },
      ],
    },
    {
      id: 'grp-pkk-dilaporkan',
      label: 'Dilaporkan Oleh,',
      stage: 'DICHECK',
      order: 2,
      slots: [
        {
          id: 'slot-pkk-niswatul',
          name: 'Niswatul Khusnah',
          jabatan: 'GL Administration/Opr. & Paramedis',
          allowedUserId: 'usr-niswatul',
          order: 1,
        },
      ],
    },
    {
      id: 'grp-pkk-keeper',
      label: 'Stock Keeper,',
      stage: 'DILAPORKAN',
      order: 3,
      slots: [
        {
          id: 'slot-pkk-wulan',
          name: 'Siti Wulan Refsi Pertiwi',
          jabatan: 'Supporting Nakes PKK / Outsourcing',
          allowedUserId: 'usr-siti-wulan',
          order: 1,
        },
      ],
    },
  ],
};

// Tuple: [codeObat, namaObat, expiredText, uom, stockAwal, received, dailyUsage, pemakaianDept, pemakaianP3k, isPage3NearExp]
type RawPkkSeed = [
  string,
  string,
  string,
  string,
  number,
  number,
  Record<number, number>,
  number,
  number?,
  boolean?
];

const RAW_PKK_NOVEMBER_2026: RawPkkSeed[] = [
  // Page 1 (No. 1 - 65)
  ['A-001', 'ABOCATH INFLO 22 G', 'Agustus 2030', 'PCS', 1, 0, {}, 0],
  ['A-002', 'ACYCLOVIR SALEP', 'Februari 2031', 'TUBE', 2, 0, {}, 0],
  ['A-003', 'ALKOHOL 100 ML', 'Agustus 2028', 'BOTOL', 0, 0, {}, 0],
  ['A-004', 'ALKOHOL 100 ML', 'Juni 2030', 'BOTOL', 15, 0, {}, 0],
  ['A-005', 'ALKOHOL PADS 70%', 'Juli 2028', 'BOX', 1, 0, {}, 1],
  ['A-006', 'ALKOHOL PADS 70%', 'Oktober 2028', 'BOX', 1, 0, {}, 0],
  ['A-007', 'ALPARA', 'Maret 2028', 'BOX', 67, 0, { 10: 10, 18: 4 }, 0],
  ['A-008', 'ALPARA', 'Maret 2029', 'PCS', 134, 0, {}, 0],
  ['A-009', 'AMBROXOL 30 MG', 'Desember 2027', 'PCS', 14, 0, { 2: 10, 5: 4 }, 0],
  ['A-010', 'AMBROXOL 30 MG', 'Januari 2029', 'PCS', 200, 0, { 9: 20 }, 0],
  ['A-011', 'AMLODIPINE 5 MG', 'Juni 2027', 'PCS', 16, 0, {}, 10],
  ['A-012', 'AMLODIPINE 10 MG', 'Februari 2028', 'PCS', 80, 0, { 17: 10 }, 0],
  ['A-013', 'ANALSIK', 'Desember 2027', 'PCS', 39, 0, { 11: 6, 16: 10, 30: 4 }, 0],
  ['A-014', 'ANALSIK', 'April 2028', 'PCS', 100, 0, {}, 0],
  ['A-015', 'AQUADES 25 ML', 'Agustus 2027', 'PCS', 5, 0, {}, 2],
  ['A-016', 'AQUADES 25 ML', 'Mei 2029', 'PCS', 0, 50, {}, 0],
  ['A-017', 'AQUADES 25 ML', 'Desember 2028', 'PCS', 5, 0, {}, 5],
  ['A-018', 'Autocheck (Alat GCU)', '-', 'PCS', 0, 0, {}, 0],
  ['A-019', 'Aseptic Gel', 'Juni 2028', 'BOTOL', 0, 0, {}, 0],
  ['B-001', 'BALSAM', 'April 2028', 'BOTOL', 1, 0, {}, 0],
  ['B-002', 'BECEFORT', 'Maret 2027', 'PCS', 100, 0, { 5: 4, 9: 4, 24: 4 }, 0],
  ['B-003', 'BECOMZET', 'April 2028', 'PCS', 50, 0, {}, 0],
  ['B-004', 'BETADINE 60 ML', 'April 2028', 'BOTOL', 1, 0, {}, 1],
  ['B-005', 'BETADINE 30 ML', 'Desember 2028', 'BOTOL', 6, 0, {}, 0],
  ['B-006', 'BETADINE 60 ML', 'Oktober 2028', 'BOTOL', 8, 0, {}, 5],
  ['B-007', 'BESANMAG', 'Desember 2027', 'PCS', 50, 0, {}, 0],
  ['B-008', 'BLOOD LANSET', 'Juni 2029', 'BOX', 6, 0, {}, 1],
  ['C-001', 'CAIRAN INFUSE RINGER LAKTAT (RL)', 'November 2027', 'BOTOL', 1, 0, {}, 1],
  ['C-002', 'CAIRAN INFUSE RINGER LAKTAT (RL)', 'April 2028', 'BOTOL', 0, 4, {}, 1],
  ['C-003', 'CAIRAN NACL 0,9 %', 'April 2028', 'BOTOL', 2, 0, {}, 1],
  ['C-004', 'CAIRAN NACL 0,9 %', 'Juli 2028', 'BOTOL', 0, 5, {}, 1],
  ['C-005', 'CAIRAN D5', 'Desember 2027', 'BOTOL', 0, 5, {}, 1],
  ['C-006', 'CENDO XITROL SALEP', 'Mei 2029', 'TUBE', 1, 0, {}, 0],
  ['C-007', 'CENDO XITROL SALEP', 'Juni 2029', 'TUBE', 1, 0, {}, 0],
  ['C-008', 'CETIRIZINE', 'Februari 2028', 'BOX', 110, 0, { 10: 10, 20: 10, 26: 10 }, 0],
  ['C-009', 'COUNTERPAIN', 'Mei 2028', 'TUBE', 0, 0, {}, 0],
  ['C-010', 'COUNTERPAIN', 'Agustus 2028', 'TUBE', 1, 0, {}, 1],
  ['C-011', 'COUNTERPAIN', 'November 2028', 'TUBE', 1, 0, {}, 0],
  ['C-012', 'CUTICELL CLASSIC 10 X 10 CM', 'Oktober 2027', 'PCS', 1, 0, {}, 0],
  ['D-001', 'DEMACOLIN', 'Februari 2030', 'PCS', 110, 0, { 5: 10, 11: 10, 14: 10 }, 0],
  ['D-002', 'DOMPERIDONE', 'April 2027', 'PCS', 70, 0, { 9: 10 }, 0],
  ['G-001', 'GELAS CUCI MATA', '-', 'PCS', 24, 0, {}, 0],
  ['G-002', 'GENTAMICIN 5 gr', 'Mei 2027', 'TUBE', 1, 0, { 2: 1 }, 0],
  ['G-003', 'GENTAMICIN 5 gr', 'Maret 2028', 'TUBE', 1, 0, {}, 0],
  ['G-004', 'GUAFENESIN', 'Januari 2028', 'PCS', 100, 0, {}, 0],
  ['H-001', 'HANDSCOON MEDIS', 'Juli 2029', 'BOX', 0, 0, {}, 0],
  ['H-002', 'HANDSCOON MEDIS', 'September 2029', 'BOX', 1, 0, {}, 0],
  ['H-003', 'HANSAPLAST FUN', 'Juni 2028', 'PCS', 10, 0, {}, 0],
  ['H-004', 'HANSAPLAST FUN', 'Mei 2029', 'PCS', 10, 0, {}, 0],
  ['H-005', 'HISTIGO', 'Oktober 2027', 'PCS', 133, 0, { 4: 14, 5: 10, 11: 10 }, 0],
  ['H-006', 'HYDROCORTISON SALEP', 'Desember 2027', 'TUBE', 1, 0, {}, 0],
  ['H-007', 'HYPAFIX 10 cm x 5 m', 'November 2028', 'ROLL', 1, 0, {}, 0],
  ['H-008', 'HYPAFIX 10 cm x 5 m', 'Mei 2029', 'ROLL', 2, 0, {}, 0],
  ['I-001', 'IBUPROFEN 400 mg', 'April 2027', 'BOX', 116, 0, {}, 0],
  ['I-002', 'INFUSE SET MACRO', 'April 2029', 'PCS', 1, 0, {}, 0],
  ['I-003', 'INFUSE SET MACRO', 'Oktober 2029', 'PCS', 1, 0, {}, 0],
  ['K-001', 'KALMETHASONE', 'Februari 2027', 'BOX', 140, 0, { 5: 20, 9: 20, 13: 10, 24: 1, 28: 10 }, 0],
  ['K-002', 'KAPAS STERIL 25 GR', 'November 2029', 'PCS', 18, 0, {}, 1],
  ['K-003', 'KAPAS STERIL 25 GR', 'April 2029', 'PCS', 25, 0, {}, 0],
  ['K-004', 'KASA GULUNG 10 CM', '-', 'PCS', 0, 0, {}, 0],
  ['K-005', 'KASA GULUNG 5 CM', '-', 'PCS', 11, 0, {}, 0],
  ['K-006', 'KASA STERIL', 'Juni 2029', 'PAC', 9, 0, {}, 0],
  ['K-007', 'KASA STERIL', 'Maret 2030', 'PAC', 6, 0, {}, 6],
  ['K-008', 'KASA STERIL', 'April 2031', 'PAC', 0, 6, {}, 0],
  ['K-009', 'KASA STERIL', 'Juli 2031', 'PAC', 0, 24, {}, 0],
  // Page 2 (No. 66 - 117)
  ['L-001', 'LODIA 2 MG', 'Desember 2027', 'PCS', 100, 0, {}, 0],
  ['M-001', 'MASKER MEDIS', 'Juni 2030', 'BOX', 1, 0, {}, 0],
  ['M-002', 'MASKER MEDIS', '-', 'BOX', 2, 0, {}, 0],
  ['M-003', 'MEFINAL', 'Desember 2027', 'PCS', 100, 0, { 5: 4, 13: 6, 20: 6 }, 0],
  ['M-004', 'METHYLPREDNISOLONE', 'Juni 2028', 'PCS', 10, 0, {}, 0],
  ['M-005', 'METHYLPREDNISOLONE', 'Mei 2030', 'PCS', 76, 0, {}, 0],
  ['M-006', 'METRONIDAZOLE / TRICHODAZOLE 500 MG', 'Juli 2027', 'PCS', 130, 0, { 9: 10, 12: 10 }, 0],
  ['M-007', 'MEDIFLEX 5 CM X 4,5 CM', 'Juli 2030', 'PCS', 20, 0, {}, 0],
  ['M-008', 'MINYAK KAYU PUTIH 15 ML', 'Desember 2030', 'PCS', 3, 0, {}, 3],
  ['M-009', 'MINYAK KAYU PUTIH 15 ML', 'Desember 2033', 'PCS', 24, 0, {}, 2],
  ['M-010', 'MITTELA', '-', 'PCS', 9, 0, {}, 0],
  ['N-001', 'NEUROPHYRON', 'Agustus 2027', 'PCS', 80, 0, {}, 0],
  ['O-001', 'O2 NASAL', 'September 2030', 'PCS', 3, 0, {}, 1],
  ['O-002', 'O2 SIMPLE FACE MASK', 'Agustus 2029', 'PCS', 5, 0, {}, 1],
  ['O-003', 'OMEDRINAT', 'Juni 2030', 'PCS', 160, 0, { 4: 10, 5: 6, 10: 14 }, 0],
  ['O-004', 'ONDANSENTRON TAB', 'Juli 2027', 'PCS', 86, 0, { 5: 6 }, 0],
  ['O-005', 'ORALIT', 'Februari 2028', 'PCS', 31, 0, {}, 0],
  ['O-006', 'OXYCAN 500 CC', 'September 2027', 'BOTOL', 1, 0, {}, 0],
  ['O-007', 'OXYCAN 500 CC', 'Mei 2028', 'BOTOL', 1, 0, {}, 0],
  ['O-008', 'OXYCAN 500 CC', 'November 2028', 'BOTOL', 3, 0, {}, 0],
  ['P-001', 'PARACETAMOL 500 mg', 'Oktober 2029', 'PCS', 165, 0, { 5: 5, 24: 1, 25: 3 }, 0],
  ['P-002', 'PARAMEX', 'Maret 2028', 'PCS', 100, 0, { 23: 4 }, 0],
  ['P-003', 'PARATUSIN', 'April 2028', 'PCS', 100, 0, { 9: 10, 24: 10, 30: 10 }, 0],
  ['P-004', 'PROMAG', 'April 2028', 'PCS', 500, 0, { 4: 10, 12: 10 }, 0],
  ['P-005', 'PEN LIGHT', '-', 'PCS', 3, 0, {}, 0],
  ['P-006', 'PLESTER 1,25 CM X 4,5 M (03/27)', 'Maret 2027', 'ROLL', 30, 0, {}, 8],
  ['P-007', 'PLESTER 1,25 CM X 4,5 M (04/27)', 'April 2027', 'ROLL', 20, 0, {}, 0],
  ['R-001', 'RANITIDINE', 'Juni 2027', 'PCS', 138, 0, { 10: 11 }, 0],
  ['R-002', 'REGULATOR O2', '-', 'PCS', 2, 0, {}, 0],
  ['S-001', 'SALONPASS JETSRAY 118 ML', 'Desember 2028', 'BOTOL', 4, 0, {}, 2],
  ['S-002', 'SALYCIL TALK', 'Juli 2029', 'BOTOL', 2, 0, {}, 1],
  ['S-003', 'SPUIT 5 CC', 'April 2027', 'PCS', 4, 0, {}, 4],
  ['S-004', 'SPUIT 5 CC', 'Maret 2027', 'PCS', 0, 50, {}, 2],
  ['S-005', 'SPUIT 50 CC', 'Mei 2029', 'PCS', 1, 0, {}, 0],
  ['S-006', 'STERILE LATEX GLOVE', 'Oktober 2028', 'PCS', 5, 0, {}, 0],
  ['S-007', 'STICK AUTOCHECK GULA (07/26)', 'Maret 2028', 'PCS/BOX', 5, 0, {}, 2],
  ['S-008', 'STICK AUTOCHECK KOLESTROL', 'Agustus 2027', 'PCS/BOX', 6, 0, {}, 5],
  ['S-009', 'STICK EASY TOUCH ASAM URAT', 'Desember 2027', 'PCS/BOX', 10, 0, {}, 1],
  ['S-010', 'STICK EASY TOUCH ASAM URAT FROM HSE', 'Desember 2028', 'PCS/BOX', 0, 3, {}, 0],
  ['S-011', 'STICK EASY TOUCH GULA FROM HSE', 'Januari 2028', 'PCS/BOX', 0, 3, {}, 0],
  ['S-012', 'STICK EASY TOUCH CHOLE FROM HSE', 'Maret 2028', 'PCS/BOX', 0, 14, {}, 0],
  ['T-001', 'TABUNG OKSIGEN', '-', 'TABUNG', 3, 0, {}, 0],
  ['T-002', 'TENSOCRAPE 10CM X 4,5M', 'September 2027', 'PCS', 1, 0, {}, 0],
  ['T-003', 'TROMBOPHOB GEL', 'Juli 2029', 'PCS', 1, 0, {}, 1],
  ['L-002', 'LIDOCAIN HCL', 'Maret 2031', 'AMPUL', 2, 0, {}, 0],
  ['O-009', 'ONDANSENTRON AMPUL', 'April 2028', 'AMPUL', 2, 0, {}, 0],
  ['O-010', 'ONDANSENTRON AMPUL', 'Agustus 2028', 'AMPUL', 3, 0, {}, 0],
  ['K-010', 'KETOROLAC', 'Juli 2028', 'AMPUL', 2, 0, {}, 0],
  ['O-011', 'OMEPRAZOLE', 'April 2028', 'AMPUL', 5, 0, {}, 0],
  ['R-003', 'RANITIDINE AMPUL', 'Juni 2028', 'AMPUL', 4, 0, {}, 0],
  ['A-020', 'ANTRAIN', 'Februari 2030', 'AMPUL', 4, 0, {}, 0],
  ['W-001', 'Wings Needle', 'Februari 2031', 'PCS', 91, 0, {}, 0],
  // Page 3: Obat Yang Akan Expired Date < 6 bulan
  ['E-001', 'EPINEPHERINE', 'Oktober 2026', 'AMPUL', 2, 0, {}, 0, 0, true],
  ['D-003', 'DOMPERIDONE (ED Nov 2026)', 'November 2026', 'PCS', 16, 0, { 7: 10, 23: 6 }, 0, 0, true],
  ['B-009', 'BIOPLACENTON 15 gr', 'Januari 2027', 'TUBE', 2, 0, {}, 2, 0, true],
  ['C-013', 'CENDO XITROL TETES', 'Maret 2027', 'BOTOL', 2, 0, { 21: 1 }, 0, 0, true],
  ['H-009', 'HYDROGEN PEROXIDE 3 %', 'Februari 2027', 'BOTOL', 1, 0, {}, 0, 0, true],
  ['L-003', 'LOPERAMIDE', 'Desember 2026', 'PCS', 114, 0, {}, 0, 0, true],
  ['T-004', 'TENSOCRAPE 15CM X 4,5M', 'November 2026', 'PCS', 2, 0, {}, 0, 2, true],
];

export interface PkkSeedBundle {
  pkkMedicines: PkkMedicineItem[];
  pkkTransactions: PkkMedicineTransaction[];
  pkkReportNov2026: MonthlyReport;
}

export function buildPkkSeedData(): PkkSeedBundle {
  const now = '2026-11-30T16:00:00.000Z';
  const period = '2026-11';

  const pkkMedicines: PkkMedicineItem[] = [];
  const pkkTransactions: PkkMedicineTransaction[] = [];
  const pkkRows: ReportPkkRow[] = [];

  RAW_PKK_NOVEMBER_2026.forEach((raw, idx) => {
    const [
      codeObat,
      namaObat,
      expiredRaw,
      uom,
      stockAwal,
      received,
      dailyUsage,
      pemakaianDept,
      pemakaianP3k = 0,
      isPage3 = false,
    ] = raw;

    const id = `pkk-med-${String(idx + 1).padStart(3, '0')}`;
    const expiredDate = normalizePkkExpiredDate(expiredRaw);
    const expiredLabel = expiredDate ? formatPkkExpiredLabel(expiredDate, 'id') : '-';
    const totalPemakaianPkk = Object.values(dailyUsage).reduce((s, v) => s + v, 0);
    const stockAkhir = Math.max(
      0,
      stockAwal + received - totalPemakaianPkk - pemakaianDept - pemakaianP3k
    );
    const total = stockAkhir + pemakaianDept;
    const defaultMinStock = stockAwal >= 50 ? 15 : stockAwal >= 10 ? 3 : 1;

    pkkMedicines.push({
      id,
      codeObat,
      namaObat,
      expiredDate,
      expiredLabel,
      uom: uom.toUpperCase(),
      stockAwal,
      currentStock: stockAkhir,
      minStock: defaultMinStock,
      location: 'Klinik PKK',
      notes: isPage3 ? 'Batch pemantauan ED < 6 bulan' : '',
      archived: false,
      sortOrder: idx + 1,
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: now,
    });

    if (received > 0) {
      pkkTransactions.push({
        id: `pkk-tx-in-${idx + 1}`,
        medicineId: id,
        codeObat,
        namaObat,
        uom: uom.toUpperCase(),
        type: 'TERIMA',
        qty: received,
        date: '2026-11-03',
        period,
        recordedByUserId: 'usr-siti-wulan',
        recordedByName: 'Siti Wulan Resipertiwi',
        note: 'Penerimaan stok obat PKK bulan November 2026',
        createdAt: '2026-11-03T09:00:00.000Z',
      });
    }

    Object.entries(dailyUsage).forEach(([dayStr, qty]) => {
      if (qty <= 0) return;
      const dayNum = Number(dayStr);
      const dateStr = `2026-11-${String(dayNum).padStart(2, '0')}`;
      pkkTransactions.push({
        id: `pkk-tx-use-${idx + 1}-d${dayNum}`,
        medicineId: id,
        codeObat,
        namaObat,
        uom: uom.toUpperCase(),
        type: 'PAKAI_PKK',
        qty,
        date: dateStr,
        period,
        recordedByUserId: 'usr-siti-wulan',
        recordedByName: 'Siti Wulan Resipertiwi',
        note: `Pemakaian harian Klinik PKK tgl ${dayNum} Nov 2026`,
        createdAt: `${dateStr}T15:30:00.000Z`,
      });
    });

    if (pemakaianDept > 0) {
      pkkTransactions.push({
        id: `pkk-tx-dept-${idx + 1}`,
        medicineId: id,
        codeObat,
        namaObat,
        uom: uom.toUpperCase(),
        type: 'PAKAI_DEPT',
        qty: pemakaianDept,
        date: '2026-11-20',
        period,
        departmentName: 'Departemen / Area Pabrik',
        recordedByUserId: 'usr-niswatul',
        recordedByName: 'Niswatul Khusnah',
        note: 'Distribusi pemakaian obat Departemen periode November 2026',
        createdAt: '2026-11-20T14:00:00.000Z',
      });
    }

    if (pemakaianP3k > 0) {
      pkkTransactions.push({
        id: `pkk-tx-p3k-${idx + 1}`,
        medicineId: id,
        codeObat,
        namaObat,
        uom: uom.toUpperCase(),
        type: 'PAKAI_P3K',
        qty: pemakaianP3k,
        date: '2026-11-22',
        period,
        departmentName: 'Kotak P3K Dept.',
        recordedByUserId: 'usr-niswatul',
        recordedByName: 'Niswatul Khusnah',
        note: 'Pengisian ulang P3K Departemen periode November 2026',
        createdAt: '2026-11-22T11:00:00.000Z',
      });
    }

    pkkRows.push({
      medicineId: id,
      codeObat,
      namaObat,
      expiredDate,
      expiredLabel,
      uom: uom.toUpperCase(),
      stockAwal,
      received,
      dailyUsage,
      totalPemakaianPkk,
      stockAkhir,
      totalPemakaianDept: pemakaianDept,
      totalPemakaianP3k: pemakaianP3k > 0 ? pemakaianP3k : undefined,
      total,
      isNearExpiredSection: isPage3 || isPkkNearOrExpired(expiredDate, period),
      notes: isPage3 ? 'Pemantauan ED < 6 bulan' : undefined,
    });
  });

  const sigGroups: SignatureGroup[] = SEED_PKK_SIGNATURE_TEMPLATE.groups.map((g) => ({
    id: g.id,
    label: g.label,
    stage: g.stage,
    order: g.order,
    slots: g.slots.map((s) => ({
      id: s.id,
      name: s.name,
      jabatan: s.jabatan,
      allowedUserId: s.allowedUserId,
      order: s.order,
      status: 'PENDING',
    })),
  }));

  const documentId = 'DOC-HR-PKK-202611-01';
  const pkkReportNov2026: MonthlyReport = {
    id: 'rep-obat-pkk-2026-11',
    documentId,
    docHash: computeDocHash(JSON.stringify({ documentId, period, count: pkkRows.length })),
    jenis: 'OBAT_PKK',
    title: 'LAPORAN OBAT PELAYANAN KESEHATAN KERJA (PKK)',
    period,
    periodLabel: 'November 2026',
    department: 'Human Resources',
    section: 'Administration & Operation · Klinik PKK',
    placeDateText: 'Mojokerto, 01 Desember 2026',
    status: 'DRAFT',
    pkkRows,
    signatureGroups: sigGroups,
    templateId: SEED_PKK_SIGNATURE_TEMPLATE.id,
    locked: false,
    version: 1,
    versions: [
      {
        version: 1,
        savedAt: now,
        savedBy: 'Siti Wulan Refsi Pertiwi',
        note: 'Data dasar Laporan Obat Pelayanan Kesehatan Kerja (PKK) Bulan November 2026',
      },
    ],
    rejectionHistory: [],
    createdAt: '2026-11-30T15:00:00.000Z',
    updatedAt: now,
  };

  return {
    pkkMedicines,
    pkkTransactions,
    pkkReportNov2026,
  };
}
