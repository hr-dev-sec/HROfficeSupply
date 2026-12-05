import type {
  PkkMedicineItem,
  PkkMedicineTransaction,
  PkkPurchaseOrderRow,
  PkkRecommendationReason,
} from '../types';
import { evaluatePkkExpiry, getCurrentYM } from './pkkExpiry';

/**
 * Kamus fungsi klinis & indikasi standar Obat / Alat Medis PKK
 * untuk mengisi bagian "Lampiran" secara otomatis pada formulir Request Obat PKK.
 */
const PKK_FUNCTION_GLOSSARY: Array<{
  keywords: string[];
  description: string;
  descriptionEn: string;
}> = [
  {
    keywords: ['ABOCATH', 'INFLO'],
    description:
      'Kateter intravena untuk pemasangan jalur infus pada pasien yang memerlukan terapi cairan atau obat intravena.',
    descriptionEn:
      'Intravenous catheter for establishing an IV line in patients requiring fluid therapy or IV medication.',
  },
  {
    keywords: ['ALKOHOL PADS'],
    description:
      'Membersihkan dan mendisinfeksi kulit sebelum tindakan medis seperti injeksi atau pemasangan infus.',
    descriptionEn:
      'Cleans and disinfects skin prior to medical procedures such as injections or IV cannulation.',
  },
  {
    keywords: ['ALKOHOL 100'],
    description:
      'Antiseptik cair untuk membersihkan permukaan luka ringan, alat medis, maupun area kulit sebelum tindakan.',
    descriptionEn:
      'Liquid antiseptic for cleaning minor wounds, medical instruments, or skin surfaces before procedures.',
  },
  {
    keywords: ['ASEPTIC GEL'],
    description:
      'Antiseptik tangan untuk membunuh atau mengurangi jumlah mikroorganisme pada tangan petugas maupun pasien.',
    descriptionEn:
      'Hand antiseptic gel to reduce or eliminate microorganisms on staff and patient hands.',
  },
  {
    keywords: ['BETADINE'],
    description:
      'Antiseptik yang digunakan untuk membersihkan luka dan mencegah infeksi pada luka terbuka ringan.',
    descriptionEn:
      'Antiseptic solution used to clean wounds and prevent infection in minor open wounds.',
  },
  {
    keywords: ['BIOPLACENTON'],
    description:
      'Salep untuk membantu penyembuhan luka bakar ringan, luka lecet, dan luka yang berisiko terinfeksi.',
    descriptionEn:
      'Topical ointment to support healing of minor burns, abrasions, and wounds at risk of infection.',
  },
  {
    keywords: ['GENTAMICIN'],
    description:
      'Salep antibiotik topikal untuk mengatasi infeksi bakteri pada kulit sesuai indikasi medis.',
    descriptionEn:
      'Topical antibiotic ointment to treat bacterial skin infections as medically indicated.',
  },
  {
    keywords: ['HYDROCORTISON', 'HYDROCORTISONE'],
    description:
      'Salep kortikosteroid ringan untuk mengurangi peradangan, kemerahan, gatal, atau reaksi alergi pada kulit.',
    descriptionEn:
      'Mild corticosteroid ointment to relieve skin inflammation, redness, itching, or allergic reactions.',
  },
  {
    keywords: ['HANSAPLAST'],
    description:
      'Plester luka untuk melindungi luka kecil atau lecet dari kotoran dan kontaminasi.',
    descriptionEn:
      'Adhesive bandage strip to protect minor cuts and abrasions from dirt and contamination.',
  },
  {
    keywords: ['DETECTAPLAST'],
    description:
      'Plester luka berwarna biru yang dapat terdeteksi oleh metal detector, khusus digunakan di industri makanan untuk mencegah kontaminasi produk apabila plester terlepas.',
    descriptionEn:
      'Blue metal-detectable adhesive bandage designed for food manufacturing to prevent product contamination if detached.',
  },
  {
    keywords: ['KASA GULUNG 10'],
    description:
      'Digunakan untuk menutup luka, menyerap cairan luka, dan membantu fiksasi balutan pada area tubuh yang lebih luas.',
    descriptionEn:
      'Roller gauze (10 cm) used to cover wounds, absorb exudate, and secure dressings over broader body areas.',
  },
  {
    keywords: ['KASA GULUNG 5'],
    description:
      'Digunakan untuk menutup luka dan membalut area tubuh berukuran kecil hingga sedang.',
    descriptionEn:
      'Roller gauze (5 cm) used to cover wounds and wrap small to medium body areas.',
  },
  {
    keywords: ['KASA STERIL'],
    description:
      'Kasa steril untuk menutup, mengompres, dan melindungi luka pasca-pembersihan agar tetap higienis.',
    descriptionEn:
      'Sterile gauze pads to cover, compress, and protect cleaned wounds hygienically.',
  },
  {
    keywords: ['O2 NASAL'],
    description:
      'Selang kanul oksigen yang digunakan untuk memberikan terapi oksigen melalui hidung pada pasien dengan gangguan pernapasan atau kebutuhan oksigen tambahan.',
    descriptionEn:
      'Nasal oxygen cannula for delivering supplemental oxygen to patients with respiratory distress.',
  },
  {
    keywords: ['O2 SIMPLE FACE MASK', 'OXYCAN'],
    description:
      'Alat bantu suplai oksigen darurat bagi pasien dengan keluhan sesak napas atau kondisi medis darurat di pabrik.',
    descriptionEn:
      'Emergency oxygen delivery mask/canister for patients experiencing shortness of breath or workplace emergencies.',
  },
  {
    keywords: ['CATAFLAM'],
    description: 'Obat oral untuk nyeri sendi dan peradangan muskuloskeletal akut.',
    descriptionEn: 'Oral anti-inflammatory medication for acute joint pain and musculoskeletal inflammation.',
  },
  {
    keywords: ['TROMBOPHOB'],
    description:
      'Gel yang digunakan untuk membantu mengurangi memar, bengkak, nyeri akibat benturan, serta peradangan pada jaringan lunak.',
    descriptionEn:
      'Topical gel to reduce bruising, swelling, impact pain, and soft tissue inflammation.',
  },
  {
    keywords: ['UNDERPAD'],
    description:
      'Alas penyerap sekali pakai untuk menjaga kebersihan tempat tidur atau meja pemeriksaan saat tindakan medis.',
    descriptionEn:
      'Disposable absorbent pad to keep clinic beds and examination tables clean during procedures.',
  },
  {
    keywords: ['DOBLE SPIKE', 'DOUBLE SPIKE'],
    description: 'Alat bantu irigasi/penyiraman luka dan transfer cairan infus steril.',
    descriptionEn: 'Sterile spike connector for wound irrigation and IV fluid transfer.',
  },
  {
    keywords: ['ALPARA', 'PARATUSIN', 'DEMACOLIN'],
    description:
      'Obat oral untuk meredakan gejala flu, demam, sakit kepala, dan hidung tersumbat.',
    descriptionEn:
      'Oral combination medicine to relieve flu symptoms, fever, headache, and nasal congestion.',
  },
  {
    keywords: ['AMBROXOL', 'GUAFENESIN'],
    description:
      'Obat mukolitik/ekspektoran untuk mengencerkan dahak pada gangguan batuk berdahak.',
    descriptionEn:
      'Mucolytic/expectorant medicine to thin phlegm in productive cough cases.',
  },
  {
    keywords: ['AMLODIPINE'],
    description:
      'Obat antihipertensi untuk mengontrol tekanan darah tinggi sesuai pemeriksaan dokter klinik.',
    descriptionEn:
      'Antihypertensive medication to manage high blood pressure per clinic doctor examination.',
  },
  {
    keywords: ['ANALSIK', 'MEFINAL', 'IBUPROFEN', 'PARACETAMOL', 'PARAMEX', 'KETOROLAC', 'ANTRAIN'],
    description:
      'Obat analgesik/antipiretik untuk meredakan demam dan nyeri ringan hingga sedang akibat keluhan klinis.',
    descriptionEn:
      'Analgesic/antipyretic medication to relieve fever and mild to moderate clinical pain.',
  },
  {
    keywords: ['AQUADES'],
    description:
      'Cairan pelarut steril untuk pencucian luka maupun pelarutan obat injeksi sesuai prosedur medis.',
    descriptionEn:
      'Sterile water for wound rinsing or reconstituting injectable medications per medical protocol.',
  },
  {
    keywords: ['COUNTERPAIN', 'SALONPASS', 'BALSAM', 'MINYAK KAYU PUTIH'],
    description:
      'Sediaan topikal eksternal untuk meredakan pegal, nyeri otot, memar ringan, atau rasa tidak nyaman.',
    descriptionEn:
      'External topical preparation to soothe muscle aches, stiffness, minor sprains, or discomfort.',
  },
  {
    keywords: ['HANDSCOON', 'LATEX GLOVE'],
    description:
      'Sarung tangan medis pelindung bagi tenaga kesehatan saat melakukan pemeriksaan dan tindakan luka.',
    descriptionEn:
      'Protective medical examination gloves for clinical staff during checkups and wound care.',
  },
  {
    keywords: ['MASKER MEDIS'],
    description:
      'Alat pelindung pernapasan standar untuk petugas klinik dan pasien dengan gejala infeksi saluran napas.',
    descriptionEn:
      'Standard medical respiratory protection for clinic staff and patients with respiratory symptoms.',
  },
  {
    keywords: ['CETIRIZINE', 'HISTIGO'],
    description:
      'Obat antihistamin/antivertigo untuk mengatasi reaksi alergi, gatal, maupun keluhan pusing berputar.',
    descriptionEn:
      'Antihistamine/antivertigo medicine for allergic reactions, itching, or dizziness.',
  },
  {
    keywords: ['BESANMAG', 'PROMAG', 'RANITIDINE', 'OMEPRAZOLE'],
    description:
      'Obat gangguan lambung untuk meredakan nyeri ulu hati, maag, dan produksi asam lambung berlebih.',
    descriptionEn:
      'Gastric medication to relieve heartburn, gastritis, and excess stomach acid.',
  },
  {
    keywords: ['LODIA', 'LOPERAMIDE', 'ORALIT'],
    description:
      'Obat dan cairan rehidrasi untuk menangani keluhan diare akut serta mencegah dehidrasi pada karyawan.',
    descriptionEn:
      'Anti-diarrheal and oral rehydration therapy to manage acute diarrhea and prevent dehydration.',
  },
  {
    keywords: ['ONDANSENTRON', 'DOMPERIDONE', 'OMEDRINAT'],
    description:
      'Obat antiemetik untuk meredakan keluhan mual, muntah, maupun pusing akibat mabuk/gangguan lambung.',
    descriptionEn:
      'Antiemetic medication to relieve nausea, vomiting, or motion sickness.',
  },
  {
    keywords: ['CENDO XITROL'],
    description:
      'Tetes/salep mata steril untuk mengatasi iritasi, kemerahan, atau infeksi ringan pada mata akibat paparan debu/partikel.',
    descriptionEn:
      'Sterile ophthalmic drops/ointment for eye irritation, redness, or minor infection from dust exposure.',
  },
  {
    keywords: ['CAIRAN INFUSE', 'NACL', 'RINGER LAKTAT', 'CAIRAN D5'],
    description:
      'Cairan infus/irigasi steril untuk resusitasi cairan, penanganan dehidrasi, dan pencucian luka terbuka.',
    descriptionEn:
      'Sterile infusion/irrigation solution for fluid resuscitation, dehydration care, and wound cleansing.',
  },
  {
    keywords: ['SPUIT', 'WINGS NEEDLE'],
    description:
      'Alat suntik/akses vena steril sekali pakai untuk tindakan injeksi maupun pengambilan sampel medis.',
    descriptionEn:
      'Sterile single-use syringe/venous access needle for injections or medical sampling.',
  },
  {
    keywords: ['STICK AUTOCHECK', 'STICK EASY TOUCH'],
    description:
      'Strip uji diagnostik untuk pemeriksaan cepat kadar gula darah, kolesterol, dan asam urat karyawan.',
    descriptionEn:
      'Diagnostic test strips for rapid blood glucose, cholesterol, and uric acid screening.',
  },
  {
    keywords: ['TENSOCRAPE', 'HYPAFIX', 'PLESTER', 'KAPAS', 'CUTICELL', 'MEDIFLEX'],
    description:
      'Bahan habis pakai balutan/fiksasi untuk perawatan luka, cedera keseleo, dan perlengkapan kotak P3K.',
    descriptionEn:
      'Dressing and fixation consumables for wound care, sprain support, and first-aid kits.',
  },
  {
    keywords: ['HYDROGEN PEROXIDE'],
    description:
      'Larutan antiseptik untuk membersihkan luka kotor dan membantu pengangkatan kotoran pada jaringan luka.',
    descriptionEn:
      'Antiseptic solution for cleaning contaminated wounds and removing debris.',
  },
  {
    keywords: ['EPINEPHERINE', 'EPINEPHRINE'],
    description:
      'Obat emergensi untuk penanganan reaksi alergi berat (anafilaksis) dan kondisi kegawatdaruratan medis.',
    descriptionEn:
      'Emergency medication for severe allergic reactions (anaphylaxis) and medical emergencies.',
  },
  {
    keywords: ['BECEFORT', 'BECOMZET', 'NEUROPHYRON'],
    description:
      'Suplemen multivitamin & neurotropik untuk menunjang pemulihan kondisi tubuh dan daya tahan karyawan.',
    descriptionEn:
      'Multivitamin & neurotropic supplement to support employee recovery and immunity.',
  },
  {
    keywords: ['KALMETHASONE', 'METHYLPREDNISOLONE'],
    description:
      'Obat antiinflamasi kortikosteroid sistemik untuk mengatasi peradangan dan reaksi alergi sesuai resep dokter.',
    descriptionEn:
      'Systemic corticosteroid anti-inflammatory medication for inflammation and allergies per doctor prescription.',
  },
];

export function resolvePkkFunctionDescription(
  namaBarang: string,
  lang: 'id' | 'en' = 'id'
): string {
  const upper = (namaBarang || '').trim().toUpperCase();
  if (!upper) {
    return lang === 'en'
      ? 'Operational medicine/medical supply stock for PKK Clinic and Department First-Aid kits.'
      : 'Stok obat/alat medis operasional Klinik PKK dan kotak P3K Departemen.';
  }
  for (const entry of PKK_FUNCTION_GLOSSARY) {
    if (entry.keywords.some((kw) => upper.includes(kw))) {
      return lang === 'en' ? entry.descriptionEn : entry.description;
    }
  }
  return lang === 'en'
    ? 'Supporting medicine / medical consumable for PKK Clinic operations and Department First-Aid kits.'
    : 'Obat / alat kesehatan pendukung operasional pelayanan medis Klinik PKK dan kotak P3K Departemen.';
}

export function normalizeMedicineKey(name: string, uom?: string): string {
  const cleanName = (name || '')
    .toUpperCase()
    .replace(/\(ED\s+[^)]+\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanUom = (uom || 'PCS').toUpperCase().trim();
  return `${cleanName}::${cleanUom}`;
}

export interface PkkOrderRecommendation {
  key: string;
  medicineId: string;
  codeObat: string;
  namaBarang: string;
  satuan: string;
  stokAkhir: number; // usable stock (excluding expired batches)
  totalRawStock: number; // including near-expired/expired batches
  nearExpiredStock: number;
  expiredStock: number;
  minStock: number;
  recentUsage: number;
  suggestedQty: number;
  priorityScore: number; // higher = more urgent
  reason: Exclude<PkkRecommendationReason, 'MANUAL'>;
  reasonLabelId: string;
  reasonLabelEn: string;
  detailTextId: string;
  detailTextEn: string;
  defaultKeterangan: string;
  lampiranFungsi: string;
  alreadyInOrder: boolean;
  existingOrderQty: number;
}

/**
 * Menghitung rekomendasi pengadaan Obat / Alat Medis PKK berdasarkan:
 * 1. Sisa stok aktif yang dapat dipakai (non-expired) vs Min Stock
 * 2. Stok yang sudah Expired / mendekati Expired (< 6 bulan) yang perlu diganti batch baru
 * 3. Laju pemakaian historis (PKK + Dept + P3K) pada periode terbaru
 */
export function buildPkkOrderRecommendations(
  medicines: PkkMedicineItem[],
  transactions: PkkMedicineTransaction[],
  existingOrderRows: PkkPurchaseOrderRow[],
  refPeriod?: string,
  lang: 'id' | 'en' = 'id'
): PkkOrderRecommendation[] {
  const period = refPeriod && /^\d{4}-\d{2}$/.test(refPeriod) ? refPeriod : getCurrentYM();

  // Determine latest transaction period as usage benchmark if current period has no tx yet
  let usageBenchmarkPeriod = period;
  if (!transactions.some((t) => t.period === period) && transactions.length > 0) {
    usageBenchmarkPeriod = transactions.reduce(
      (maxP, t) => (t.period > maxP ? t.period : maxP),
      transactions[0].period
    );
  }

  // Group active medicines by normalized medicine name + uom so multiple batches are evaluated holistically
  interface Bucket {
    representative: PkkMedicineItem;
    codes: string[];
    totalRawStock: number;
    usableSafeStock: number;
    expiredStock: number;
    nearExpiredStock: number;
    minStock: number;
    medicineIds: string[];
    hasNearOrExpiredBatch: boolean;
  }

  const buckets = new Map<string, Bucket>();

  for (const med of medicines) {
    if (med.archived) continue;
    const key = normalizeMedicineKey(med.namaObat, med.uom);
    const ev = evaluatePkkExpiry(med.expiredDate, period);
    const isExpired = ev.level === 'EXPIRED';
    const isNearExp = ev.level === 'CRITICAL_3M' || ev.level === 'WARNING_6M';

    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        representative: med,
        codes: [med.codeObat],
        totalRawStock: med.currentStock,
        usableSafeStock: isExpired ? 0 : med.currentStock,
        expiredStock: isExpired ? med.currentStock : 0,
        nearExpiredStock: isNearExp ? med.currentStock : 0,
        minStock: med.minStock,
        medicineIds: [med.id],
        hasNearOrExpiredBatch: isExpired || isNearExp,
      });
    } else {
      existing.codes.push(med.codeObat);
      existing.totalRawStock += med.currentStock;
      if (!isExpired) existing.usableSafeStock += med.currentStock;
      if (isExpired) existing.expiredStock += med.currentStock;
      if (isNearExp) existing.nearExpiredStock += med.currentStock;
      existing.minStock = Math.max(existing.minStock, med.minStock);
      existing.medicineIds.push(med.id);
      if (isExpired || isNearExp) existing.hasNearOrExpiredBatch = true;
      // Prefer code that isn't marked ED or has highest stock as representative ID
      if (existing.representative.currentStock === 0 && med.currentStock > 0) {
        existing.representative = med;
      }
    }
  }

  // Track usage per medicine bucket
  const usageByBucketKey = new Map<string, number>();
  for (const tx of transactions) {
    if (
      tx.period === usageBenchmarkPeriod &&
      (tx.type === 'PAKAI_PKK' || tx.type === 'PAKAI_DEPT' || tx.type === 'PAKAI_P3K')
    ) {
      const k = normalizeMedicineKey(tx.namaObat, tx.uom);
      usageByBucketKey.set(k, (usageByBucketKey.get(k) || 0) + tx.qty);
    }
  }

  // Index existing order rows for conflict/already-added indicator
  const existingOrderMap = new Map<string, PkkPurchaseOrderRow>();
  for (const row of existingOrderRows) {
    const cleanName = row.namaBarang.toUpperCase().replace(/\s+/g, ' ').trim();
    existingOrderMap.set(cleanName, row);
    existingOrderMap.set(normalizeMedicineKey(row.namaBarang, row.satuan), row);
    if (row.medicineId) existingOrderMap.set(row.medicineId, row);
  }

  const recommendations: PkkOrderRecommendation[] = [];

  for (const [key, b] of buckets.entries()) {
    const recentUsage = usageByBucketKey.get(key) || 0;
    const cleanDisplayName = b.representative.namaObat
      .replace(/\(ED\s+[^)]+\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const matchedOrder =
      existingOrderMap.get(b.representative.id) ||
      existingOrderMap.get(key) ||
      existingOrderMap.get(cleanDisplayName.toUpperCase());

    const safeNonNearStock = Math.max(0, b.usableSafeStock - b.nearExpiredStock);
    const effectiveBuffer = Math.max(b.minStock * 2, Math.ceil(recentUsage * 1.5), 2);

    let reason: Exclude<PkkRecommendationReason, 'MANUAL'> | null = null;
    let priorityScore = 0;
    let suggestedQty = 0;
    let reasonLabelId = '';
    let reasonLabelEn = '';
    let detailTextId = '';
    let detailTextEn = '';

    if (b.usableSafeStock === 0) {
      reason = 'ZERO_STOCK';
      priorityScore = 100 + Math.min(30, recentUsage);
      const basePack =
        b.representative.uom === 'PCS' && recentUsage >= 15
          ? Math.max(20, Math.ceil(recentUsage * 1.5))
          : b.representative.uom === 'BOX' || b.representative.uom === 'TUBE' || b.representative.uom === 'BOTOL'
          ? Math.max(2, b.minStock * 2)
          : Math.max(3, b.minStock * 2, recentUsage);
      suggestedQty = basePack;
      reasonLabelId = b.expiredStock > 0 ? 'Stok Habis / Expired' : 'Stok Habis (0)';
      reasonLabelEn = b.expiredStock > 0 ? 'Out / Expired' : 'Zero Stock (0)';
      detailTextId =
        b.expiredStock > 0
          ? `Stok layak pakai 0 (${b.expiredStock} ${b.representative.uom} sudah kadaluarsa). Perlu pengadaan batch baru.`
          : `Stok tersisa 0 ${b.representative.uom} (Min. ${b.minStock}). Segera lakukan request pembelian.`;
      detailTextEn =
        b.expiredStock > 0
          ? `0 usable units (${b.expiredStock} expired). Needs fresh batch order.`
          : `Remaining stock is 0 ${b.representative.uom} (Min ${b.minStock}). Immediate reorder needed.`;
    } else if (safeNonNearStock === 0 && b.nearExpiredStock > 0) {
      reason = 'EXPIRY_REPLACEMENT';
      priorityScore = 88 + Math.min(20, recentUsage);
      suggestedQty = Math.max(2, b.minStock * 2, recentUsage);
      reasonLabelId = 'Penggantian ED < 6 Bln';
      reasonLabelEn = 'Near-Expiry < 6 Mo';
      detailTextId = `Seluruh stok aktif (${b.nearExpiredStock} ${b.representative.uom}) mendekati expired (< 6 bln). Siapkan stok pengganti.`;
      detailTextEn = `All active stock (${b.nearExpiredStock} ${b.representative.uom}) expires in < 6 months. Order replacement.`;
    } else if (b.usableSafeStock <= b.minStock || b.usableSafeStock <= 2) {
      reason = 'LOW_STOCK';
      priorityScore = 72 + (b.minStock - b.usableSafeStock) + Math.min(15, recentUsage);
      suggestedQty = Math.max(
        2,
        effectiveBuffer - b.usableSafeStock,
        b.representative.uom === 'TUBE' || b.representative.uom === 'BOTOL' || b.representative.uom === 'BOX'
          ? 2
          : 3
      );
      reasonLabelId = 'Stok Menipis (≤ Min)';
      reasonLabelEn = 'Low Stock (≤ Min)';
      detailTextId = `Sisa stok ${b.usableSafeStock} ${b.representative.uom} (batas aman min. ${b.minStock}${
        recentUsage > 0 ? `, pemakaian terakhir ${recentUsage}` : ''
      }).`;
      detailTextEn = `Remaining ${b.usableSafeStock} ${b.representative.uom} (min ${b.minStock}${
        recentUsage > 0 ? `, last usage ${recentUsage}` : ''
      }).`;
    } else if (recentUsage > 0 && b.usableSafeStock < Math.ceil(recentUsage * 1.5)) {
      reason = 'HIGH_USAGE';
      priorityScore = 50 + Math.min(25, recentUsage);
      suggestedQty = Math.max(5, Math.ceil(recentUsage * 1.5) - b.usableSafeStock);
      reasonLabelId = 'Fast-Moving / Pemakaian Tinggi';
      reasonLabelEn = 'Fast-Moving Usage';
      detailTextId = `Pemakaian periode ${usageBenchmarkPeriod} mencapai ${recentUsage} ${b.representative.uom}, sisa ${b.usableSafeStock} belum aman untuk 1,5 bulan.`;
      detailTextEn = `Usage in ${usageBenchmarkPeriod} reached ${recentUsage} ${b.representative.uom}; ${b.usableSafeStock} left is tight for 1.5 months.`;
    }

    if (!reason) continue;

    const isFirstAidBandage =
      cleanDisplayName.toUpperCase().includes('DETECTAPLAST') ||
      cleanDisplayName.toUpperCase().includes('HANSAPLAST');

    recommendations.push({
      key,
      medicineId: b.representative.id,
      codeObat: b.codes.join(', '),
      namaBarang: cleanDisplayName,
      satuan: b.representative.uom,
      stokAkhir: b.usableSafeStock,
      totalRawStock: b.totalRawStock,
      nearExpiredStock: b.nearExpiredStock,
      expiredStock: b.expiredStock,
      minStock: b.minStock,
      recentUsage,
      suggestedQty,
      priorityScore,
      reason,
      reasonLabelId,
      reasonLabelEn,
      detailTextId,
      detailTextEn,
      defaultKeterangan: isFirstAidBandage
        ? lang === 'en'
          ? 'For PKK clinic & department first-aid stock'
          : 'Untuk stok P3K PKK dan Departemen'
        : lang === 'en'
        ? 'For monthly PKK medicine stock'
        : 'Untuk stok bulanan obat PKK',
      lampiranFungsi: resolvePkkFunctionDescription(cleanDisplayName, lang),
      alreadyInOrder: Boolean(matchedOrder),
      existingOrderQty: matchedOrder?.requestQty || 0,
    });
  }

  return recommendations.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    return a.namaBarang.localeCompare(b.namaBarang, 'id');
  });
}
