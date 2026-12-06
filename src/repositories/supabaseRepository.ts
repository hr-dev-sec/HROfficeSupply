import { buildSeedStore } from '../data/seedData';
import { buildRollingForecastSeed } from '../data/forecastSeed';
import { buildPkkOrderSeedData } from '../data/pkkOrderSeed';
import { SEED_PKK_USERS } from '../data/pkkSeed';
import {
  isSupabaseConfigured,
  supabase,
  SUPABASE_DOCUMENTS_BUCKET,
  SUPABASE_PROJECT_HOST,
  SUPABASE_STORAGE_BUCKET,
} from '../lib/supabaseClient';
import {
  uploadDataUrlToStorage,
  uploadDocumentDataUrlToStorage,
} from '../services/mediaStorageService';
import { formatPkkExpiredLabel } from '../utils/pkkExpiry';
import { isPkkOnlyUser, normalizePkkPurchaseOrder } from '../utils/pkkAccess';
import type {
  AppNotification,
  AuditLogEntry,
  CompanySettings,
  ForecastMonthKey,
  HrEmployee,
  HrSection,
  ItemRequest,
  MasterData,
  MonthlyReport,
  OpnameLine,
  OpnameSession,
  OverheadInventoryItem,
  OverheadInventoryMutation,
  PkkMedicineItem,
  PkkMedicineTransaction,
  PkkPurchaseOrderRow,
  PkkPurchaseRequest,
  PkkPurchaseStatus,
  RollingForecastRow,
  RollingForecastSubmission,
  SignatureTemplate,
  StockTransaction,
  SupplyHubStore,
  SupplyItem,
  SystemDocument,
  User,
} from '../types';
import { LocalStorageSupplyHubRepository } from './localStorageRepository';
import type {
  BucketCheckResult,
  DatabaseHealthReport,
  ISupplyHubRepository,
  SyncResult,
  TableCheckResult,
} from './types';

function chunkArray<T>(arr: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

async function upsertInBatches(table: string, rows: Record<string, unknown>[], onConflict = 'id') {
  if (!supabase || rows.length === 0) return;
  for (const batch of chunkArray(rows, 150)) {
    const { error } = await supabase.from(table).upsert(batch, { onConflict });
    if (error) {
      throw new Error(`Supabase upsert [${table}] gagal: ${error.message}`);
    }
  }
}

async function deleteByIds(table: string, ids: string[]) {
  if (!supabase || ids.length === 0) return;
  for (const batch of chunkArray(ids, 150)) {
    const { error } = await supabase.from(table).delete().in('id', batch);
    if (error) {
      throw new Error(`Supabase delete [${table}] gagal: ${error.message}`);
    }
  }
}

async function deleteOrphanIds(table: string, keepIds: Set<string>, filterCol?: { col: string; val: string }) {
  if (!supabase) return;
  let query = supabase.from(table).select('id');
  if (filterCol) {
    query = query.eq(filterCol.col, filterCol.val);
  }
  const { data, error } = await query;
  if (error || !data) return;
  const orphanIds = (data as Array<{ id: string }>)
    .map((r) => String(r.id))
    .filter((id) => !keepIds.has(id));
  await deleteByIds(table, orphanIds);
}

async function uploadReportSignaturesIfNeeded(report: MonthlyReport): Promise<MonthlyReport> {
  if (!isSupabaseConfigured || !supabase) return report;
  let changed = false;
  const nextGroups = await Promise.all(
    report.signatureGroups.map(async (g) => ({
      ...g,
      slots: await Promise.all(
        g.slots.map(async (s) => {
          if (s.signatureImageUrl && s.signatureImageUrl.startsWith('data:')) {
            const uploaded = await uploadDataUrlToStorage(
              s.signatureImageUrl,
              'signatures',
              `${report.id}-${s.id}`
            );
            if (uploaded !== s.signatureImageUrl) {
              changed = true;
              return { ...s, signatureImageUrl: uploaded };
            }
          }
          return s;
        })
      ),
    }))
  );
  return changed ? { ...report, signatureGroups: nextGroups } : report;
}

async function uploadPkkPurchaseSignaturesIfNeeded(
  order: PkkPurchaseRequest
): Promise<PkkPurchaseRequest> {
  if (!isSupabaseConfigured || !supabase || !Array.isArray(order.signatureGroups)) return order;
  let changed = false;
  const nextGroups = await Promise.all(
    order.signatureGroups.map(async (g) => ({
      ...g,
      slots: await Promise.all(
        g.slots.map(async (s) => {
          if (s.signatureImageUrl && s.signatureImageUrl.startsWith('data:')) {
            const uploaded = await uploadDataUrlToStorage(
              s.signatureImageUrl,
              'signatures',
              `${order.id}-${s.id}`
            );
            if (uploaded !== s.signatureImageUrl) {
              changed = true;
              return { ...s, signatureImageUrl: uploaded };
            }
          }
          return s;
        })
      ),
    }))
  );
  return changed ? { ...order, signatureGroups: nextGroups } : order;
}

/**
 * Mengunggah otomatis foto/tanda tangan berbentuk DataURL (base64) ke Supabase Storage
 * sebelum disinkronkan ke tabel PostgreSQL agar database tetap ringan & terintegrasi penuh.
 */
async function prepareStoreMediaForCloud(store: SupplyHubStore): Promise<SupplyHubStore> {
  const users = await Promise.all(
    store.users.map(async (u) => {
      if (u.savedSignatureDataUrl && u.savedSignatureDataUrl.startsWith('data:')) {
        const uploaded = await uploadDataUrlToStorage(u.savedSignatureDataUrl, 'signatures', u.id);
        return { ...u, savedSignatureDataUrl: uploaded };
      }
      return u;
    })
  );

  const items = await Promise.all(
    store.items.map(async (it) => {
      if (it.photoUrl && it.photoUrl.startsWith('data:')) {
        const uploaded = await uploadDataUrlToStorage(it.photoUrl, 'items', it.id);
        return { ...it, photoUrl: uploaded };
      }
      return it;
    })
  );

  const inventories = await Promise.all(
    store.inventories.map(async (inv) => {
      if (inv.photoUrl && inv.photoUrl.startsWith('data:')) {
        const uploaded = await uploadDataUrlToStorage(inv.photoUrl, 'inventories', inv.id);
        return { ...inv, photoUrl: uploaded };
      }
      return inv;
    })
  );

  const documents = await Promise.all(
    (store.documents || []).map(async (doc) => {
      if (doc.fileUrl && doc.fileUrl.startsWith('data:')) {
        const uploaded = await uploadDocumentDataUrlToStorage(
          doc.fileUrl,
          doc.category,
          doc.id,
          doc.fileName
        );
        return {
          ...doc,
          fileUrl: uploaded.fileUrl,
          storagePath: uploaded.storagePath ?? doc.storagePath,
        };
      }
      return doc;
    })
  );

  const reports = await Promise.all(store.reports.map(uploadReportSignaturesIfNeeded));
  const pkkPurchaseRequests = await Promise.all(
    (store.pkkPurchaseRequests || []).map(uploadPkkPurchaseSignaturesIfNeeded)
  );

  return {
    ...store,
    users,
    items,
    inventories,
    documents,
    reports,
    pkkPurchaseRequests,
  };
}

interface RefIdSets {
  userIds: Set<string>;
  templateIds: Set<string>;
  reportIds: Set<string>;
}

function buildRefIdSets(store: SupplyHubStore): RefIdSets {
  return {
    userIds: new Set(store.users.map((u) => u.id)),
    templateIds: new Set(store.templates.map((t) => t.id)),
    reportIds: new Set(store.reports.map((r) => r.id)),
  };
}

function safeFk(id: string | undefined | null, validIds?: Set<string>): string | null {
  const clean = id?.trim();
  if (!clean) return null;
  if (validIds && !validIds.has(clean)) return null;
  return clean;
}

// ============================================================================
// MAPPERS: App Store <-> PostgreSQL Rows (17 Tabel Supabase)
// ============================================================================

const toUserRow = (u: User) => ({
  id: u.id,
  username: u.username,
  email: u.email,
  password_hash: u.password,
  name: u.name,
  role: u.role,
  jabatan: u.jabatan,
  seksi: u.seksi,
  avatar_initials: u.avatarInitials,
  saved_signature_url: u.savedSignatureDataUrl ?? null,
  active: u.active,
});

async function upsertUsersSafe(users: User[]) {
  if (!supabase || users.length === 0) return;
  try {
    await upsertInBatches('app_users', users.map(toUserRow));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('app_users_role_check') || msg.includes('check constraint')) {
      const legacyUsers = users.map((u) =>
        u.role === 'PKK_STAFF' ? { ...u, role: 'STAFF' as const } : u
      );
      await upsertInBatches('app_users', legacyUsers.map(toUserRow));
      console.warn(
        'Constraint app_users_role_check belum mendukung PKK_STAFF. Jalankan 06_migration_pkk_accounts_and_signatures.sql di Supabase.'
      );
    } else {
      throw err;
    }
  }
}

const fromUserRow = (r: Record<string, unknown>): User => {
  const base: User = {
    id: String(r.id),
    username: String(r.username),
    email: String(r.email),
    password: String(r.password_hash ?? ''),
    name: String(r.name),
    role: r.role as User['role'],
    jabatan: String(r.jabatan ?? ''),
    seksi: String(r.seksi ?? ''),
    avatarInitials: String(r.avatar_initials ?? 'HR'),
    savedSignatureDataUrl: r.saved_signature_url ? String(r.saved_signature_url) : undefined,
    active: Boolean(r.active),
  };
  if (base.id === 'usr-siti-wulan' && base.name === 'Siti Wulan Resipertiwi') {
    base.name = 'Siti Wulan Refsi Pertiwi';
  }
  if (isPkkOnlyUser(base) && base.role !== 'PKK_STAFF') {
    base.role = 'PKK_STAFF';
  }
  return base;
};

const toItemRow = (i: SupplyItem) => ({
  id: i.id,
  jenis: i.jenis,
  kategori: i.kategori,
  code_item: i.codeItem,
  item_name: i.itemName,
  uom: i.uom,
  min_stock: Math.max(0, Math.round(Number(i.minStock) || 0)),
  current_stock: Math.max(0, Math.round(Number(i.currentStock) || 0)),
  location: i.location,
  notes: i.notes,
  photo_url: i.photoUrl ?? null,
  archived: i.archived,
  sort_order: i.sortOrder ?? null,
  created_at: i.createdAt,
  updated_at: i.updatedAt,
});

const fromItemRow = (r: Record<string, unknown>): SupplyItem => ({
  id: String(r.id),
  jenis: r.jenis as SupplyItem['jenis'],
  kategori: String(r.kategori),
  codeItem: String(r.code_item ?? ''),
  itemName: String(r.item_name),
  uom: String(r.uom ?? 'PC'),
  minStock: Number(r.min_stock ?? 0),
  currentStock: Number(r.current_stock ?? 0),
  location: String(r.location ?? ''),
  notes: String(r.notes ?? ''),
  photoUrl: r.photo_url ? String(r.photo_url) : undefined,
  archived: Boolean(r.archived),
  sortOrder: r.sort_order != null ? Number(r.sort_order) : undefined,
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

const toTxRow = (t: StockTransaction, refs?: RefIdSets) => ({
  id: t.id,
  item_id: t.itemId,
  jenis: t.jenis,
  code_item: t.codeItem,
  item_name: t.itemName,
  uom: t.uom,
  type: t.type,
  qty: Math.round(Number(t.qty) || 0),
  tx_date: t.date,
  period: t.period,
  recorded_by_user_id: safeFk(t.recordedByUserId, refs?.userIds),
  recorded_by_name: t.recordedByName,
  note: t.note,
  reference_no: t.referenceNo ?? null,
  created_at: t.createdAt,
});

const fromTxRow = (r: Record<string, unknown>): StockTransaction => ({
  id: String(r.id),
  itemId: String(r.item_id),
  jenis: r.jenis as StockTransaction['jenis'],
  codeItem: String(r.code_item ?? ''),
  itemName: String(r.item_name),
  uom: String(r.uom ?? 'PC'),
  type: r.type as StockTransaction['type'],
  qty: Number(r.qty ?? 0),
  date: String(r.tx_date),
  period: String(r.period),
  recordedByUserId: String(r.recorded_by_user_id ?? ''),
  recordedByName: String(r.recorded_by_name ?? ''),
  note: String(r.note ?? ''),
  referenceNo: r.reference_no ? String(r.reference_no) : undefined,
  createdAt: String(r.created_at),
});

const toOpnameSessionRow = (o: OpnameSession, refs?: RefIdSets) => ({
  id: o.id,
  period: o.period,
  jenis: o.jenis,
  status: o.status,
  created_by_user_id: safeFk(o.createdByUserId, refs?.userIds),
  created_by_name: o.createdByName,
  approved_by_user_id: safeFk(o.approvedByUserId, refs?.userIds),
  approved_by_name: o.approvedByName ?? null,
  approved_at: o.approvedAt ?? null,
  rejection_note: o.rejectionNote ?? null,
  created_at: o.createdAt,
});

const toOpnameLineRows = (o: OpnameSession) =>
  o.lines.map((l, idx) => ({
    id: `${o.id}__${l.itemId}`,
    session_id: o.id,
    item_id: l.itemId,
    kategori: l.kategori,
    code_item: l.codeItem,
    item_name: l.itemName,
    uom: l.uom,
    stok_awal: l.stokAwal,
    terima: l.terima,
    pakai: l.pakai,
    system_stock: l.systemStock,
    physical_stock: l.physicalStock,
    diff: l.diff,
    reason: l.reason,
    balanced: l.balanced,
    sort_index: idx,
  }));

const toPkkMedicineRow = (m: PkkMedicineItem) => ({
  id: m.id,
  code_obat: m.codeObat,
  nama_obat: m.namaObat,
  expired_date: m.expiredDate ?? '',
  uom: m.uom,
  min_stock: Math.max(0, Math.round(Number(m.minStock) || 0)),
  current_stock: Math.max(0, Math.round(Number(m.currentStock) || 0)),
  location: m.location,
  notes: m.notes,
  archived: m.archived,
  sort_order: m.sortOrder ?? null,
  created_at: m.createdAt,
  updated_at: m.updatedAt,
});

const fromPkkMedicineRow = (r: Record<string, unknown>): PkkMedicineItem => {
  const expiredDate = String(r.expired_date ?? '');
  const currentStock = Number(r.current_stock ?? 0);
  return {
    id: String(r.id),
    codeObat: String(r.code_obat ?? ''),
    namaObat: String(r.nama_obat ?? ''),
    expiredDate,
    expiredLabel: formatPkkExpiredLabel(expiredDate, 'id'),
    uom: String(r.uom ?? 'PCS'),
    stockAwal: r.stock_awal != null ? Number(r.stock_awal) : currentStock,
    minStock: Number(r.min_stock ?? 0),
    currentStock,
    location: String(r.location ?? 'Klinik PKK'),
    notes: String(r.notes ?? ''),
    archived: Boolean(r.archived),
    sortOrder: r.sort_order != null ? Number(r.sort_order) : undefined,
    createdAt: String(r.created_at ?? new Date().toISOString()),
    updatedAt: String(r.updated_at ?? new Date().toISOString()),
  };
};

const toPkkTxRow = (t: PkkMedicineTransaction, refs?: RefIdSets) => ({
  id: t.id,
  medicine_id: t.medicineId,
  code_obat: t.codeObat,
  nama_obat: t.namaObat,
  uom: t.uom,
  type: t.type,
  qty: Math.round(Number(t.qty) || 0),
  tx_date: t.date,
  period: t.period,
  recorded_by_user_id: safeFk(t.recordedByUserId, refs?.userIds),
  recorded_by_name: t.recordedByName,
  note: t.note,
  reference_no: t.referenceNo ?? null,
  created_at: t.createdAt,
});

const fromPkkTxRow = (r: Record<string, unknown>): PkkMedicineTransaction => ({
  id: String(r.id),
  medicineId: String(r.medicine_id),
  codeObat: String(r.code_obat ?? ''),
  namaObat: String(r.nama_obat ?? ''),
  uom: String(r.uom ?? 'PCS'),
  type: r.type as PkkMedicineTransaction['type'],
  qty: Number(r.qty ?? 0),
  date: String(r.tx_date),
  period: String(r.period),
  recordedByUserId: String(r.recorded_by_user_id ?? ''),
  recordedByName: String(r.recorded_by_name ?? ''),
  note: String(r.note ?? ''),
  referenceNo: r.reference_no ? String(r.reference_no) : undefined,
  createdAt: String(r.created_at ?? new Date().toISOString()),
});

async function upsertPkkMedicinesSafe(medicines: PkkMedicineItem[]) {
  if (!supabase || medicines.length === 0) return;
  try {
    await upsertInBatches('pkk_medicines', medicines.map(toPkkMedicineRow));
  } catch (err) {
    console.warn('Tabel pkk_medicines belum dimigrasi di Supabase (jalankan 04_migration_obat_pkk.sql):', err);
  }
}

async function upsertPkkTransactionsSafe(txs: PkkMedicineTransaction[], refs?: RefIdSets) {
  if (!supabase || txs.length === 0) return;
  try {
    await upsertInBatches('pkk_medicine_transactions', txs.map((t) => toPkkTxRow(t, refs)));
  } catch (err) {
    console.warn('Tabel pkk_medicine_transactions belum dimigrasi di Supabase (jalankan 04_migration_obat_pkk.sql):', err);
  }
}

async function deletePkkIdsSafe(table: 'pkk_medicines' | 'pkk_medicine_transactions', ids: string[]) {
  if (!supabase || ids.length === 0) return;
  try {
    await deleteByIds(table, ids);
  } catch (err) {
    console.warn(`Hapus data di ${table} dilewati karena tabel belum dimigrasi:`, err);
  }
}

const toPkkPurchaseRow = (o: PkkPurchaseRequest) => ({
  id: o.id,
  document_no: o.documentNo,
  period: o.period,
  period_label: o.periodLabel,
  place_date_text: o.placeDateText,
  status: o.status,
  approver_name: o.approverName,
  approver_title: o.approverTitle,
  doctor_name: o.doctorName,
  doctor_title: o.doctorTitle,
  paramedic_name: o.paramedicName,
  paramedic_title: o.paramedicTitle,
  rows: o.rows,
  signature_groups: o.signatureGroups ?? [],
  doc_hash: o.docHash ?? null,
  locked: Boolean(o.locked),
  note: o.note,
  validated_at: o.validatedAt ?? null,
  validated_by_name: o.validatedByName ?? null,
  created_at: o.createdAt,
  updated_at: o.updatedAt,
});

const toPkkPurchaseRowLegacy = (o: PkkPurchaseRequest) => {
  const full = toPkkPurchaseRow(o);
  const { signature_groups: _sg, doc_hash: _dh, locked: _lk, ...rest } = full;
  return rest;
};

const fromPkkPurchaseRow = (r: Record<string, unknown>): PkkPurchaseRequest => ({
  id: String(r.id),
  documentNo: String(r.document_no ?? ''),
  period: String(r.period ?? ''),
  periodLabel: String(r.period_label ?? ''),
  placeDateText: String(r.place_date_text ?? ''),
  status: (r.status as PkkPurchaseStatus) || 'DRAFT',
  approverName: String(r.approver_name ?? 'Mujibur Rokhman'),
  approverTitle: String(r.approver_title ?? 'Dept. Manager'),
  doctorName: String(r.doctor_name ?? 'dr. Farah Shania'),
  doctorTitle: String(r.doctor_title ?? 'dr. Perusahaan'),
  paramedicName: String(r.paramedic_name ?? 'Niswatul K.'),
  paramedicTitle: String(r.paramedic_title ?? 'Paramedis / GL Administration/Opr. & Paramedis'),
  rows: Array.isArray(r.rows) ? (r.rows as PkkPurchaseOrderRow[]) : [],
  signatureGroups: Array.isArray(r.signature_groups)
    ? (r.signature_groups as PkkPurchaseRequest['signatureGroups'])
    : undefined,
  docHash: r.doc_hash ? String(r.doc_hash) : undefined,
  locked: typeof r.locked === 'boolean' ? r.locked : undefined,
  note: String(r.note ?? ''),
  validatedAt: r.validated_at ? String(r.validated_at) : undefined,
  validatedByName: r.validated_by_name ? String(r.validated_by_name) : undefined,
  createdAt: String(r.created_at ?? new Date().toISOString()),
  updatedAt: String(r.updated_at ?? new Date().toISOString()),
});

async function savePkkPurchaseMirrorConfig(allOrders: PkkPurchaseRequest[]) {
  if (!supabase) return;
  try {
    await upsertInBatches('master_data_config', [
      {
        id: 'pkk_purchase_requests',
        categories_office: allOrders,
        categories_overhead: [],
        uoms: [],
        locations: [],
      },
    ]);
  } catch (err) {
    console.warn('Gagal menyimpan cadangan pkk_purchase_requests di master_data_config:', err);
  }
}

async function upsertPkkPurchaseSafe(
  changedOrAll: PkkPurchaseRequest[],
  fullOrders?: PkkPurchaseRequest[]
): Promise<boolean> {
  if (!supabase) return false;
  try {
    if (changedOrAll.length > 0) {
      await upsertInBatches('pkk_purchase_requests', changedOrAll.map(toPkkPurchaseRow));
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isMissingSigCol =
      msg.includes('signature_groups') || msg.includes('doc_hash') || msg.includes('locked');
    if (isMissingSigCol && changedOrAll.length > 0) {
      console.warn(
        'Kolom TTD digital di pkk_purchase_requests belum dimigrasi. Jalankan 06_migration_pkk_accounts_and_signatures.sql.'
      );
      await upsertInBatches('pkk_purchase_requests', changedOrAll.map(toPkkPurchaseRowLegacy));
      return true;
    }
    const isMissingTable =
      msg.includes('does not exist') ||
      msg.includes('schema cache') ||
      msg.includes('42P01') ||
      msg.includes('PGRST205');
    if (isMissingTable) {
      console.warn(
        'Tabel pkk_purchase_requests belum dimigrasi di Supabase (menggunakan cadangan master_data_config; jalankan 05_migration_pkk_purchase_requests.sql):',
        err
      );
      await savePkkPurchaseMirrorConfig(fullOrders ?? changedOrAll);
      return false;
    }
    if (msg.includes('pkk_purchase_requests_document_no_key') && changedOrAll.length > 0) {
      for (const order of changedOrAll) {
        await supabase
          .from('pkk_purchase_requests')
          .delete()
          .eq('document_no', order.documentNo)
          .neq('id', order.id);
      }
      await upsertInBatches('pkk_purchase_requests', changedOrAll.map(toPkkPurchaseRow));
      return true;
    }
    throw err;
  }
}

async function deletePkkPurchaseIdsSafe(ids: string[], remainingOrders: PkkPurchaseRequest[]) {
  if (!supabase || ids.length === 0) return;
  try {
    await deleteByIds('pkk_purchase_requests', ids);
  } catch (err) {
    console.warn('Hapus pkk_purchase_requests dilewati karena tabel belum dimigrasi:', err);
    await savePkkPurchaseMirrorConfig(remainingOrders);
  }
}

const toTemplateRow = (t: SignatureTemplate) => ({
  id: t.id,
  name: t.name,
  jenis: t.jenis,
  is_default: t.isDefault,
  groups: t.groups,
});

async function upsertTemplatesSafe(templates: SignatureTemplate[]) {
  if (!supabase || templates.length === 0) return;
  try {
    await upsertInBatches('signature_templates', templates.map(toTemplateRow));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('signature_templates_jenis_check') || msg.includes('check constraint')) {
      const legacy = templates.filter((t) => t.jenis !== 'OBAT_PKK');
      if (legacy.length > 0) {
        await upsertInBatches('signature_templates', legacy.map(toTemplateRow));
      }
      console.warn('Constraint signature_templates.jenis belum mendukung OBAT_PKK. Jalankan 04_migration_obat_pkk.sql.');
    } else {
      throw err;
    }
  }
}

const fromTemplateRow = (r: Record<string, unknown>): SignatureTemplate => ({
  id: String(r.id),
  name: String(r.name),
  jenis: r.jenis as SignatureTemplate['jenis'],
  isDefault: Boolean(r.is_default),
  groups: (r.groups as SignatureTemplate['groups']) || [],
});

const toReportRow = (rep: MonthlyReport, refs?: RefIdSets) => ({
  id: rep.id,
  document_id: rep.documentId,
  doc_hash: rep.docHash,
  jenis: rep.jenis,
  title: rep.title,
  period: rep.period,
  period_label: rep.periodLabel,
  department: rep.department,
  section: rep.section,
  place_date_text: rep.placeDateText,
  status: rep.status,
  check_rows: rep.checkRows ?? null,
  inventory_rows: rep.inventoryRows ?? null,
  pkk_rows: rep.pkkRows ?? null,
  signature_groups: rep.signatureGroups,
  template_id: safeFk(rep.templateId, refs?.templateIds),
  locked: rep.locked,
  version: rep.version,
  versions: rep.versions,
  rejection_history: rep.rejectionHistory,
  created_at: rep.createdAt,
  updated_at: rep.updatedAt,
});

const toReportRowLegacy = (rep: MonthlyReport, refs?: RefIdSets) => {
  const full = toReportRow(rep, refs);
  const { pkk_rows: _omit, ...rest } = full;
  return rest;
};

async function upsertReportsSafe(reports: MonthlyReport[], refs?: RefIdSets) {
  if (!supabase || reports.length === 0) return;
  try {
    await upsertInBatches('monthly_reports', reports.map((r) => toReportRow(r, refs)));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('pkk_rows') ||
      msg.includes('monthly_reports_jenis_check') ||
      msg.includes('check constraint') ||
      msg.includes('schema cache')
    ) {
      const legacyReports = reports.filter((r) => r.jenis !== 'OBAT_PKK');
      if (legacyReports.length > 0) {
        await upsertInBatches('monthly_reports', legacyReports.map((r) => toReportRowLegacy(r, refs)));
      }
      console.warn('Kolom pkk_rows / constraint OBAT_PKK belum dimigrasi di monthly_reports. Jalankan 04_migration_obat_pkk.sql.');
    } else {
      throw err;
    }
  }
}

const fromReportRow = (r: Record<string, unknown>): MonthlyReport => ({
  id: String(r.id),
  documentId: String(r.document_id),
  docHash: String(r.doc_hash),
  jenis: r.jenis as MonthlyReport['jenis'],
  title: String(r.title),
  period: String(r.period),
  periodLabel: String(r.period_label),
  department: String(r.department),
  section: String(r.section),
  placeDateText: String(r.place_date_text),
  status: r.status as MonthlyReport['status'],
  checkRows: (r.check_rows as MonthlyReport['checkRows']) ?? undefined,
  inventoryRows: (r.inventory_rows as MonthlyReport['inventoryRows']) ?? undefined,
  pkkRows: (r.pkk_rows as MonthlyReport['pkkRows']) ?? undefined,
  signatureGroups: (r.signature_groups as MonthlyReport['signatureGroups']) || [],
  templateId: String(r.template_id ?? ''),
  locked: Boolean(r.locked),
  version: Number(r.version ?? 1),
  versions: (r.versions as MonthlyReport['versions']) || [],
  rejectionHistory: (r.rejection_history as MonthlyReport['rejectionHistory']) || [],
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

const toInventoryRow = (inv: OverheadInventoryItem) => ({
  id: inv.id,
  part_id: inv.partId,
  prefix: inv.prefix,
  kategori: inv.kategori,
  item_name: inv.itemName,
  qty: Math.max(0, Math.round(Number(inv.qty) || 0)),
  uom: inv.uom,
  location: inv.location,
  condition: inv.condition,
  notes: inv.notes,
  photo_url: inv.photoUrl ?? null,
  created_at: inv.createdAt,
  updated_at: inv.updatedAt,
});

const toInventoryMutationRows = (inv: OverheadInventoryItem) =>
  inv.mutations.map((m) => ({
    id: m.id,
    inventory_id: inv.id,
    mutation_date: m.date,
    type: m.type,
    qty: m.qty,
    note: m.note,
    by_name: m.byName,
  }));

const LEGACY_ALLOWED_HR_SECTIONS = new Set(['HR Development', 'Administration & Operation']);
const LEGACY_SECTION_TAG_RE = /^\[SEC:([^\]]+)\]\s*/i;

const toEmployeeRow = (emp: HrEmployee) => ({
  id: emp.id,
  nik: emp.nik,
  name: emp.name,
  section: emp.section,
  jabatan: emp.jabatan,
  active: emp.active,
  created_at: emp.createdAt,
  updated_at: emp.updatedAt,
});

const toEmployeeRowLegacySection = (emp: HrEmployee) => {
  const cleanSection = emp.section.trim() || 'HR Development';
  const isLegacyAllowed = LEGACY_ALLOWED_HR_SECTIONS.has(cleanSection);
  const cleanJabatan = emp.jabatan.replace(LEGACY_SECTION_TAG_RE, '').trim();
  const jabatanSelfDescribesDm =
    cleanSection === 'Department Manager' && /^department\s*manager/i.test(cleanJabatan);

  return {
    id: emp.id,
    nik: emp.nik,
    name: emp.name,
    section: isLegacyAllowed ? cleanSection : 'HR Development',
    jabatan:
      !isLegacyAllowed && !jabatanSelfDescribesDm
        ? `[SEC:${cleanSection}] ${cleanJabatan}`.trim()
        : cleanJabatan,
    active: emp.active,
    created_at: emp.createdAt,
    updated_at: emp.updatedAt,
  };
};

async function upsertHrEmployeesSafe(employees: HrEmployee[]) {
  if (!supabase || employees.length === 0) return;
  try {
    await upsertInBatches('hr_employees', employees.map(toEmployeeRow));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('hr_employees_section_check') ||
      (msg.includes('check constraint') && msg.includes('section'))
    ) {
      // Fallback kompatibel untuk database Supabase yang masih menggunakan CHECK constraint seksi lama
      await upsertInBatches('hr_employees', employees.map(toEmployeeRowLegacySection));
    } else {
      throw err;
    }
  }
}

const fromEmployeeRow = (r: Record<string, unknown>): HrEmployee => {
  const rawJabatan = String(r.jabatan ?? '');
  const tagMatch = LEGACY_SECTION_TAG_RE.exec(rawJabatan);
  const cleanJabatan = rawJabatan.replace(LEGACY_SECTION_TAG_RE, '').trim();
  const dbSection = String(r.section ?? '').trim();

  let section: HrSection;
  if (tagMatch && tagMatch[1]) {
    const tagVal = tagMatch[1].trim();
    section = tagVal.toUpperCase() === 'DM' ? 'Department Manager' : tagVal;
  } else if (
    (dbSection === 'HR Development' || !dbSection) &&
    /^department\s*manager/i.test(cleanJabatan)
  ) {
    section = 'Department Manager';
  } else {
    section = dbSection || 'HR Development';
  }

  return {
    id: String(r.id),
    nik: String(r.nik ?? ''),
    name: String(r.name),
    section,
    jabatan: cleanJabatan,
    active: Boolean(r.active ?? true),
    createdAt: String(r.created_at ?? new Date().toISOString()),
    updatedAt: String(r.updated_at ?? new Date().toISOString()),
  };
};

const toRequestRow = (req: ItemRequest) => ({
  id: req.id,
  employee_id: req.employeeId ?? null,
  requester_nik: req.requesterNik ?? null,
  requester_name: req.requesterName,
  requester_section: req.requesterSection,
  request_date: req.requestDate,
  status: req.status,
  items: req.items,
  note: req.note,
  source: req.source ?? 'PORTAL_DEPAN',
  rejection_note: req.rejectionNote ?? null,
  processed_by_name: req.processedByName ?? null,
  processed_at: req.processedAt ?? null,
});

const toRequestRowLegacy = (req: ItemRequest) => ({
  id: req.id,
  requester_name: req.requesterName,
  requester_section: req.requesterSection,
  request_date: req.requestDate,
  status: req.status,
  items: req.items,
  note: req.note,
  processed_by_name: req.processedByName ?? null,
  processed_at: req.processedAt ?? null,
});

async function upsertItemRequestsSafe(requests: ItemRequest[]) {
  if (!supabase || requests.length === 0) return;
  try {
    await upsertInBatches('item_requests', requests.map(toRequestRow));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('column') || msg.includes('schema cache') || msg.includes('employee_id')) {
      await upsertInBatches('item_requests', requests.map(toRequestRowLegacy));
    } else {
      throw err;
    }
  }
}

const fromRequestRow = (r: Record<string, unknown>): ItemRequest => ({
  id: String(r.id),
  employeeId: r.employee_id ? String(r.employee_id) : undefined,
  requesterNik: r.requester_nik ? String(r.requester_nik) : undefined,
  requesterName: String(r.requester_name),
  requesterSection:
    String(r.requester_section) === 'Production Dept.'
      ? 'HR Development'
      : String(r.requester_section) === 'QA & Laboratory'
      ? 'Administration & Operation'
      : String(r.requester_section),
  requestDate: String(r.request_date),
  status: r.status as ItemRequest['status'],
  items: (r.items as ItemRequest['items']) || [],
  note: String(r.note ?? ''),
  source: (r.source as ItemRequest['source']) || undefined,
  rejectionNote: r.rejection_note ? String(r.rejection_note) : undefined,
  processedByName: r.processed_by_name ? String(r.processed_by_name) : undefined,
  processedAt: r.processed_at ? String(r.processed_at) : undefined,
});

const toForecastRow = (row: RollingForecastRow) => ({
  id: row.id,
  fiscal_year_id: 'FY2026',
  jenis_no: row.jenisNo,
  jenis: row.jenis,
  item_no: row.itemNo,
  code_item: row.codeItem,
  item_name: row.itemName,
  item_description: row.itemDescription,
  uom: row.uom,
  rm_stock: row.rmStock,
  months: row.months,
  est_pemakaian: row.estPemakaian,
  keterangan: row.keterangan,
  updated_at: row.updatedAt || new Date().toISOString(),
});

const fromForecastRow = (r: Record<string, unknown>): RollingForecastRow => ({
  id: String(r.id),
  jenisNo: Number(r.jenis_no),
  jenis: String(r.jenis),
  itemNo: Number(r.item_no),
  codeItem: String(r.code_item ?? ''),
  itemName: String(r.item_name),
  itemDescription: String(r.item_description),
  uom: String(r.uom ?? 'PC'),
  rmStock: r.rm_stock != null ? Number(r.rm_stock) : null,
  months: (r.months as RollingForecastRow['months']) || {},
  estPemakaian: String(r.est_pemakaian ?? ''),
  keterangan: String(r.keterangan ?? ''),
  updatedAt: r.updated_at ? String(r.updated_at) : undefined,
});

const toForecastSubRow = (sub: RollingForecastSubmission) => ({
  id: sub.id,
  fiscal_year_id: 'FY2026',
  month: sub.month,
  submitted_at: sub.submittedAt,
  submitted_by_name: sub.submittedByName,
  total_items_requested: sub.totalItemsRequested,
  total_units_requested: sub.totalUnitsRequested,
  note: sub.note,
});

const fromForecastSubRow = (r: Record<string, unknown>): RollingForecastSubmission => ({
  id: String(r.id),
  month: r.month as ForecastMonthKey,
  submittedAt: String(r.submitted_at),
  submittedByName: String(r.submitted_by_name),
  totalItemsRequested: Number(r.total_items_requested ?? 0),
  totalUnitsRequested: Number(r.total_units_requested ?? 0),
  note: String(r.note ?? ''),
});

const toDocumentRow = (d: SystemDocument, refs?: RefIdSets) => ({
  id: d.id,
  title: d.title,
  category: d.category,
  period: d.period,
  linked_module: d.linkedModule,
  linked_report_id: safeFk(d.linkedReportId, refs?.reportIds),
  file_name: d.fileName,
  file_type: d.fileType,
  file_size: d.fileSize,
  file_url: d.fileUrl,
  storage_path: d.storagePath ?? null,
  notes: d.notes,
  uploaded_by_user_id: safeFk(d.uploadedByUserId, refs?.userIds),
  uploaded_by_name: d.uploadedByName,
  uploaded_at: d.uploadedAt,
  updated_at: d.updatedAt,
});

async function upsertDocumentsSafe(docs: SystemDocument[], refs?: RefIdSets) {
  if (!supabase || docs.length === 0) return;
  try {
    await upsertInBatches('system_documents', docs.map((d) => toDocumentRow(d, refs)));
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('system_documents_') || msg.includes('check constraint')) {
      const remappedDocs = docs.map((d) =>
        d.category === 'REQUEST_OBAT_PKK'
          ? { ...d, category: 'LAPORAN_OBAT_PKK' as SystemDocument['category'] }
          : d
      );
      try {
        await upsertInBatches('system_documents', remappedDocs.map((d) => toDocumentRow(d, refs)));
        console.warn('Constraint system_documents_category_check belum mendukung REQUEST_OBAT_PKK. Jalankan 05_migration_pkk_purchase_requests.sql.');
      } catch {
        const legacyDocs = docs.filter(
          (d) =>
            d.category !== 'LAPORAN_OBAT_PKK' &&
            d.category !== 'REQUEST_OBAT_PKK' &&
            d.linkedModule !== 'PKK'
        );
        if (legacyDocs.length > 0) {
          await upsertInBatches('system_documents', legacyDocs.map((d) => toDocumentRow(d, refs)));
        }
        console.warn('Constraint system_documents belum mendukung kategori PKK. Jalankan 04 & 05 migration SQL.');
      }
    } else {
      throw err;
    }
  }
}

const fromDocumentRow = (r: Record<string, unknown>): SystemDocument => ({
  id: String(r.id),
  title: String(r.title),
  category: r.category as SystemDocument['category'],
  period: String(r.period),
  linkedModule: (r.linked_module as SystemDocument['linkedModule']) || 'GENERAL',
  linkedReportId: r.linked_report_id ? String(r.linked_report_id) : undefined,
  fileName: String(r.file_name),
  fileType: String(r.file_type),
  fileSize: Number(r.file_size ?? 0),
  fileUrl: String(r.file_url),
  storagePath: r.storage_path ? String(r.storage_path) : undefined,
  notes: String(r.notes ?? ''),
  uploadedByUserId: String(r.uploaded_by_user_id ?? ''),
  uploadedByName: String(r.uploaded_by_name ?? ''),
  uploadedAt: String(r.uploaded_at),
  updatedAt: String(r.updated_at),
});

const toNotifRow = (n: AppNotification, refs?: RefIdSets) => ({
  id: n.id,
  title: n.title,
  message: n.message,
  type: n.type,
  target_user_id: safeFk(n.targetUserId, refs?.userIds),
  target_roles: n.targetRoles ?? null,
  link_to: n.linkTo,
  read: n.read,
  created_at: n.createdAt,
});

const fromNotifRow = (r: Record<string, unknown>): AppNotification => ({
  id: String(r.id),
  title: String(r.title),
  message: String(r.message),
  type: r.type as AppNotification['type'],
  targetUserId: r.target_user_id ? String(r.target_user_id) : undefined,
  targetRoles: Array.isArray(r.target_roles) ? (r.target_roles as AppNotification['targetRoles']) : undefined,
  linkTo: String(r.link_to ?? '/app'),
  read: Boolean(r.read),
  createdAt: String(r.created_at),
});

const toAuditRow = (a: AuditLogEntry) => ({
  id: a.id,
  timestamp: a.timestamp,
  user_id: a.userId || null,
  user_name: a.userName,
  user_role: a.userRole,
  action: a.action,
  object_type: a.objectType,
  object_label: a.objectLabel,
  old_value: a.oldValue ?? null,
  new_value: a.newValue ?? null,
});

const fromAuditRow = (r: Record<string, unknown>): AuditLogEntry => ({
  id: String(r.id),
  timestamp: String(r.timestamp),
  userId: String(r.user_id ?? ''),
  userName: String(r.user_name ?? ''),
  userRole: r.user_role as AuditLogEntry['userRole'],
  action: r.action as AuditLogEntry['action'],
  objectType: String(r.object_type ?? ''),
  objectLabel: String(r.object_label ?? ''),
  oldValue: r.old_value ? String(r.old_value) : undefined,
  newValue: r.new_value ? String(r.new_value) : undefined,
});

export class SupabaseSupplyHubRepository implements ISupplyHubRepository {
  private cache = new LocalStorageSupplyHubRepository();

  isRemoteEnabled(): boolean {
    return isSupabaseConfigured && Boolean(supabase);
  }

  loadStore(): SupplyHubStore {
    return this.cache.loadStore();
  }

  saveStore(store: SupplyHubStore): void {
    this.cache.saveStore(store);
  }

  resetDemoData(): SupplyHubStore {
    return this.cache.resetDemoData();
  }

  exportJson(): string {
    return this.cache.exportJson();
  }

  importJson(rawJson: string): SupplyHubStore {
    return this.cache.importJson(rawJson);
  }

  async hydrateFromRemote(): Promise<SupplyHubStore | null> {
    if (!supabase || !isSupabaseConfigured) return null;

    try {
      const [
        usersRes,
        employeesRes,
        settingsRes,
        masterDataRes,
        itemsRes,
        txRes,
        opnameRes,
        opnameLinesRes,
        templatesRes,
        reportsRes,
        invRes,
        invMutRes,
        reqRes,
        rfMetaRes,
        rfRowsRes,
        rfSubRes,
        docsRes,
        notifRes,
        auditRes,
        pkkMedRes,
        pkkTxRes,
        pkkPoRes,
      ] = await Promise.all([
        supabase.from('app_users').select('*').order('created_at', { ascending: true }),
        supabase.from('hr_employees').select('*').order('name', { ascending: true }),
        supabase.from('company_settings').select('*').eq('id', 'default').maybeSingle(),
        supabase.from('master_data_config').select('*').in('id', ['default', 'hr_org_options', 'pkk_purchase_requests']),
        supabase.from('supply_items').select('*').order('sort_order', { ascending: true }),
        supabase.from('stock_transactions').select('*').order('created_at', { ascending: false }).limit(1000),
        supabase.from('opname_sessions').select('*').order('created_at', { ascending: false }),
        supabase.from('opname_lines').select('*').order('sort_index', { ascending: true }),
        supabase.from('signature_templates').select('*'),
        supabase.from('monthly_reports').select('*').order('created_at', { ascending: false }),
        supabase.from('overhead_inventories').select('*').order('part_id', { ascending: true }),
        supabase.from('overhead_inventory_mutations').select('*').order('mutation_date', { ascending: false }),
        supabase.from('item_requests').select('*').order('created_at', { ascending: false }),
        supabase.from('rolling_forecast_meta').select('*').eq('id', 'FY2026').maybeSingle(),
        supabase.from('rolling_forecast_rows').select('*').eq('fiscal_year_id', 'FY2026').order('item_no', { ascending: true }),
        supabase.from('rolling_forecast_submissions').select('*').eq('fiscal_year_id', 'FY2026').order('submitted_at', { ascending: false }),
        supabase.from('system_documents').select('*').order('uploaded_at', { ascending: false }),
        supabase.from('app_notifications').select('*').order('created_at', { ascending: false }).limit(150),
        supabase.from('audit_logs').select('*').order('timestamp', { ascending: false }).limit(500),
        supabase.from('pkk_medicines').select('*').order('sort_order', { ascending: true }),
        supabase.from('pkk_medicine_transactions').select('*').order('created_at', { ascending: false }).limit(1500),
        supabase.from('pkk_purchase_requests').select('*').order('period', { ascending: false }),
      ]);

      if (usersRes.error) {
        console.warn('Supabase belum memiliki tabel / gagal query:', usersRes.error.message);
        return null;
      }

      // Jika database Supabase baru & masih kosong, otomatis unggah data lokal/seed awal
      if (!usersRes.data || usersRes.data.length === 0) {
        const localSeed = this.cache.loadStore();
        await this.pushFullStoreToRemote(localSeed);
        return localSeed;
      }

      const fallback = buildSeedStore();
      const fallbackRf = buildRollingForecastSeed();

      const linesBySession = new Map<string, OpnameLine[]>();
      for (const lr of (opnameLinesRes.data || []) as Record<string, unknown>[]) {
        const sid = String(lr.session_id);
        const list = linesBySession.get(sid) || [];
        list.push({
          itemId: String(lr.item_id),
          kategori: String(lr.kategori),
          codeItem: String(lr.code_item ?? ''),
          itemName: String(lr.item_name),
          uom: String(lr.uom ?? 'PC'),
          stokAwal: Number(lr.stok_awal ?? 0),
          terima: Number(lr.terima ?? 0),
          pakai: Number(lr.pakai ?? 0),
          systemStock: Number(lr.system_stock ?? 0),
          physicalStock: Number(lr.physical_stock ?? 0),
          diff: Number(lr.diff ?? 0),
          reason: String(lr.reason ?? ''),
          balanced: Boolean(lr.balanced),
        });
        linesBySession.set(sid, list);
      }

      const mutsByInv = new Map<string, OverheadInventoryMutation[]>();
      for (const mr of (invMutRes.data || []) as Record<string, unknown>[]) {
        const invId = String(mr.inventory_id);
        const list = mutsByInv.get(invId) || [];
        list.push({
          id: String(mr.id),
          date: String(mr.mutation_date),
          type: mr.type as OverheadInventoryMutation['type'],
          qty: Number(mr.qty ?? 0),
          note: String(mr.note ?? ''),
          byName: String(mr.by_name ?? ''),
        });
        mutsByInv.set(invId, list);
      }

      const settingsData = settingsRes.data as Record<string, unknown> | null;
      const settings: CompanySettings = settingsData
        ? {
            companyName: String(settingsData.company_name),
            factoryName: String(settingsData.factory_name),
            department: String(settingsData.department),
            section: String(settingsData.section),
            locationCity: String(settingsData.location_city),
            logoUrl: String(settingsData.logo_url),
            instructionsCheck: (settingsData.instructions_check as string[]) || fallback.settings.instructionsCheck,
            instructionsInventory:
              (settingsData.instructions_inventory as string[]) || fallback.settings.instructionsInventory,
            reminderEarlyMonthDay: Number(settingsData.reminder_early_month_day ?? 5),
            reminderOpnameDay: Number(settingsData.reminder_opname_day ?? 28),
            language: settingsData.language === 'en' ? 'en' : 'id',
          }
        : fallback.settings;

      const mdRows = (masterDataRes.data || []) as Record<string, unknown>[];
      const mdData = mdRows.find((r) => String(r.id) === 'default') || null;
      const hrOrgData = mdRows.find((r) => String(r.id) === 'hr_org_options') || null;
      const remoteHrSections = Array.isArray(hrOrgData?.categories_office)
        ? (hrOrgData?.categories_office as string[]).filter((s) => typeof s === 'string' && s.trim())
        : undefined;
      const remoteHrJobTitles = Array.isArray(hrOrgData?.categories_overhead)
        ? (hrOrgData?.categories_overhead as string[]).filter((s) => typeof s === 'string' && s.trim())
        : undefined;

      const masterData: MasterData = mdData
        ? {
            categoriesOffice: (mdData.categories_office as string[]) || fallback.masterData.categoriesOffice,
            categoriesOverhead: (mdData.categories_overhead as string[]) || fallback.masterData.categoriesOverhead,
            uoms: (mdData.uoms as string[]) || fallback.masterData.uoms,
            locations: (mdData.locations as string[]) || fallback.masterData.locations,
            ...(remoteHrSections && remoteHrSections.length > 0 ? { hrSections: remoteHrSections } : {}),
            ...(remoteHrJobTitles && remoteHrJobTitles.length > 0 ? { hrJobTitles: remoteHrJobTitles } : {}),
          }
        : {
            ...fallback.masterData,
            ...(remoteHrSections && remoteHrSections.length > 0 ? { hrSections: remoteHrSections } : {}),
            ...(remoteHrJobTitles && remoteHrJobTitles.length > 0 ? { hrJobTitles: remoteHrJobTitles } : {}),
          };

      const localCached = this.cache.loadStore();
      const rfMeta = rfMetaRes.data as Record<string, unknown> | null;
      const hydratedEmployees: HrEmployee[] =
        !employeesRes.error && Array.isArray(employeesRes.data)
          ? (employeesRes.data as Record<string, unknown>[]).map(fromEmployeeRow)
          : localCached.employees && localCached.employees.length > 0
          ? localCached.employees
          : fallback.employees;

      const hydratedPkkMedicines: PkkMedicineItem[] =
        !pkkMedRes.error && Array.isArray(pkkMedRes.data) && pkkMedRes.data.length > 0
          ? (pkkMedRes.data as Record<string, unknown>[]).map(fromPkkMedicineRow)
          : localCached.pkkMedicines && localCached.pkkMedicines.length > 0
          ? localCached.pkkMedicines
          : fallback.pkkMedicines;

      const hydratedPkkTransactions: PkkMedicineTransaction[] =
        !pkkTxRes.error && Array.isArray(pkkTxRes.data) && pkkTxRes.data.length > 0
          ? (pkkTxRes.data as Record<string, unknown>[]).map(fromPkkTxRow)
          : !pkkMedRes.error && Array.isArray(pkkMedRes.data) && pkkMedRes.data.length > 0
          ? []
          : localCached.pkkTransactions && localCached.pkkTransactions.length > 0
          ? localCached.pkkTransactions
          : fallback.pkkTransactions;

      const remoteTemplates = ((templatesRes.data || []) as Record<string, unknown>[]).map(fromTemplateRow);
      const mergedTemplates = remoteTemplates.some((t) => t.jenis === 'OBAT_PKK')
        ? remoteTemplates
        : [
            ...remoteTemplates,
            ...(localCached.templates.filter((t) => t.jenis === 'OBAT_PKK').length > 0
              ? localCached.templates.filter((t) => t.jenis === 'OBAT_PKK')
              : fallback.templates.filter((t) => t.jenis === 'OBAT_PKK')),
          ];

      const remoteReports = ((reportsRes.data || []) as Record<string, unknown>[]).map(fromReportRow);
      const mergedReports = remoteReports.some((r) => r.jenis === 'OBAT_PKK')
        ? remoteReports
        : [
            ...(localCached.reports.filter((r) => r.jenis === 'OBAT_PKK').length > 0
              ? localCached.reports.filter((r) => r.jenis === 'OBAT_PKK')
              : fallback.reports.filter((r) => r.jenis === 'OBAT_PKK')),
            ...remoteReports,
          ];

      const pkkPoMirrorRow = mdRows.find((r) => String(r.id) === 'pkk_purchase_requests') || null;
      const mirrorOrders = Array.isArray(pkkPoMirrorRow?.categories_office)
        ? (pkkPoMirrorRow?.categories_office as PkkPurchaseRequest[])
        : [];

      const remoteUsers = (usersRes.data as Record<string, unknown>[]).map(fromUserRow);
      const remoteUserIds = new Set(remoteUsers.map((u) => u.id));
      const mergedUsers = [
        ...remoteUsers,
        ...SEED_PKK_USERS.filter((u) => !remoteUserIds.has(u.id)),
      ];

      const hydratedPkkOrders: PkkPurchaseRequest[] = (
        !pkkPoRes.error && Array.isArray(pkkPoRes.data) && pkkPoRes.data.length > 0
          ? (pkkPoRes.data as Record<string, unknown>[]).map(fromPkkPurchaseRow)
          : mirrorOrders.length > 0
          ? mirrorOrders
          : localCached.pkkPurchaseRequests && localCached.pkkPurchaseRequests.length > 0
          ? localCached.pkkPurchaseRequests
          : buildPkkOrderSeedData()
      ).map((order) => normalizePkkPurchaseOrder(order, mergedUsers));

      // Jika tabel pkk_purchase_requests sudah dimigrasi namun masih kosong (0 baris),
      // otomatis backfill data request lokal / cadangan mirror ke tabel utama & bersihkan baris mirror sementara.
      if (!pkkPoRes.error && Array.isArray(pkkPoRes.data) && pkkPoRes.data.length === 0 && hydratedPkkOrders.length > 0) {
        try {
          await upsertPkkPurchaseSafe(hydratedPkkOrders, hydratedPkkOrders);
          if (pkkPoMirrorRow) {
            await supabase.from('master_data_config').delete().eq('id', 'pkk_purchase_requests');
          }
        } catch (backfillErr) {
          console.warn('Backfill awal pkk_purchase_requests tertunda:', backfillErr);
        }
      } else if (!pkkPoRes.error && Array.isArray(pkkPoRes.data) && pkkPoRes.data.length > 0 && pkkPoMirrorRow) {
        try {
          await supabase.from('master_data_config').delete().eq('id', 'pkk_purchase_requests');
        } catch {
          // Abaikan bila gagal membersihkan baris mirror lama
        }
      }

      const hydrated: SupplyHubStore = {
        users: mergedUsers,
        employees: hydratedEmployees,
        items: ((itemsRes.data || []) as Record<string, unknown>[]).map(fromItemRow),
        transactions: ((txRes.data || []) as Record<string, unknown>[]).map(fromTxRow),
        pkkMedicines: hydratedPkkMedicines,
        pkkTransactions: hydratedPkkTransactions,
        pkkPurchaseRequests: hydratedPkkOrders,
        opnames: ((opnameRes.data || []) as Record<string, unknown>[]).map((o) => ({
          id: String(o.id),
          period: String(o.period),
          jenis: o.jenis as OpnameSession['jenis'],
          createdAt: String(o.created_at),
          createdByUserId: String(o.created_by_user_id ?? ''),
          createdByName: String(o.created_by_name ?? ''),
          status: o.status as OpnameSession['status'],
          approvedByUserId: o.approved_by_user_id ? String(o.approved_by_user_id) : undefined,
          approvedByName: o.approved_by_name ? String(o.approved_by_name) : undefined,
          approvedAt: o.approved_at ? String(o.approved_at) : undefined,
          rejectionNote: o.rejection_note ? String(o.rejection_note) : undefined,
          lines: linesBySession.get(String(o.id)) || [],
        })),
        templates: mergedTemplates,
        reports: mergedReports,
        inventories: ((invRes.data || []) as Record<string, unknown>[]).map((inv) => ({
          id: String(inv.id),
          partId: String(inv.part_id),
          prefix: inv.prefix as OverheadInventoryItem['prefix'],
          kategori: String(inv.kategori ?? 'Overhead'),
          itemName: String(inv.item_name),
          qty: Number(inv.qty ?? 0),
          uom: String(inv.uom ?? 'PC'),
          location: String(inv.location ?? ''),
          condition: inv.condition as OverheadInventoryItem['condition'],
          notes: String(inv.notes ?? ''),
          photoUrl: inv.photo_url ? String(inv.photo_url) : undefined,
          mutations: mutsByInv.get(String(inv.id)) || [],
          createdAt: String(inv.created_at),
          updatedAt: String(inv.updated_at),
        })),
        itemRequests: ((reqRes.data || []) as Record<string, unknown>[]).map(fromRequestRow),
        rollingForecast: {
          fiscalYearLabel: rfMeta ? String(rfMeta.fiscal_year_label) : fallbackRf.fiscalYearLabel,
          periodRangeLabel: rfMeta ? String(rfMeta.period_range_label) : fallbackRf.periodRangeLabel,
          department: rfMeta ? String(rfMeta.department) : fallbackRf.department,
          section: rfMeta ? String(rfMeta.section) : fallbackRf.section,
          activeMonth: (rfMeta?.active_month as ForecastMonthKey) || fallbackRf.activeMonth,
          rows:
            rfRowsRes.data && rfRowsRes.data.length > 0
              ? (rfRowsRes.data as Record<string, unknown>[]).map(fromForecastRow)
              : fallbackRf.rows,
          submissions: ((rfSubRes.data || []) as Record<string, unknown>[]).map(fromForecastSubRow),
          lastUpdatedAt: rfMeta ? String(rfMeta.last_updated_at) : fallbackRf.lastUpdatedAt,
          lastUpdatedBy: rfMeta ? String(rfMeta.last_updated_by) : fallbackRf.lastUpdatedBy,
        },
        documents: ((docsRes.data || []) as Record<string, unknown>[]).map(fromDocumentRow),
        notifications: ((notifRes.data || []) as Record<string, unknown>[]).map(fromNotifRow),
        auditLogs: ((auditRes.data || []) as Record<string, unknown>[]).map(fromAuditRow),
        masterData,
        settings,
      };

      this.cache.saveStore(hydrated);
      return hydrated;
    } catch (err) {
      console.error('Gagal mengambil data dari Supabase:', err);
      return null;
    }
  }

  async pushFullStoreToRemote(rawStore: SupplyHubStore): Promise<SyncResult> {
    if (!supabase || !isSupabaseConfigured) {
      return { ok: false, error: 'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum dikonfigurasi.' };
    }

    try {
      const store = await prepareStoreMediaForCloud(rawStore);
      this.cache.saveStore(store);
      const refs = buildRefIdSets(store);

      // 1. Settings & Master Data
      await upsertInBatches('company_settings', [
        {
          id: 'default',
          company_name: store.settings.companyName,
          factory_name: store.settings.factoryName,
          department: store.settings.department,
          section: store.settings.section,
          location_city: store.settings.locationCity,
          logo_url: store.settings.logoUrl,
          instructions_check: store.settings.instructionsCheck,
          instructions_inventory: store.settings.instructionsInventory,
          reminder_early_month_day: store.settings.reminderEarlyMonthDay,
          reminder_opname_day: store.settings.reminderOpnameDay,
          language: store.settings.language,
        },
      ]);

      const masterDataRows: Record<string, unknown>[] = [
        {
          id: 'default',
          categories_office: store.masterData.categoriesOffice,
          categories_overhead: store.masterData.categoriesOverhead,
          uoms: store.masterData.uoms,
          locations: store.masterData.locations,
        },
      ];
      if (
        (store.masterData.hrSections && store.masterData.hrSections.length > 0) ||
        (store.masterData.hrJobTitles && store.masterData.hrJobTitles.length > 0)
      ) {
        masterDataRows.push({
          id: 'hr_org_options',
          categories_office: store.masterData.hrSections || [],
          categories_overhead: store.masterData.hrJobTitles || [],
          uoms: [],
          locations: [],
        });
      }
      await upsertInBatches('master_data_config', masterDataRows);

      // 2. Users & Templates (referenced by FK)
      await upsertUsersSafe(store.users);
      await upsertTemplatesSafe(store.templates);

      // 3. Master Items & Transactions
      await upsertInBatches('supply_items', store.items.map(toItemRow));
      await upsertInBatches('stock_transactions', store.transactions.map((t) => toTxRow(t, refs)));

      // 3B. Master Obat PKK, Transaksi Harian PKK & Request Pembelian Obat PKK
      await upsertPkkMedicinesSafe(store.pkkMedicines || []);
      await upsertPkkTransactionsSafe(store.pkkTransactions || [], refs);
      const pkkPoSynced = await upsertPkkPurchaseSafe(
        store.pkkPurchaseRequests || [],
        store.pkkPurchaseRequests || []
      );
      if (pkkPoSynced) {
        try {
          // Pastikan baris cadangan sementara tidak tertinggal di master_data_config setelah tabel utama aktif
          await supabase.from('master_data_config').delete().eq('id', 'pkk_purchase_requests');
        } catch {
          // Abaikan jika gagal menghapus baris cadangan lama
        }
      }

      // 4. Opnames & Opname Lines
      await upsertInBatches('opname_sessions', store.opnames.map((o) => toOpnameSessionRow(o, refs)));
      await upsertInBatches(
        'opname_lines',
        store.opnames.flatMap(toOpnameLineRows)
      );

      // 5. Monthly Reports
      await upsertReportsSafe(store.reports, refs);

      // 6. Overhead Inventories & Mutations
      await upsertInBatches('overhead_inventories', store.inventories.map(toInventoryRow));
      await upsertInBatches(
        'overhead_inventory_mutations',
        store.inventories.flatMap(toInventoryMutationRows)
      );

      // 7. Database Karyawan Dept. HR & Permintaan Pengambilan
      if (store.employees && store.employees.length > 0) {
        try {
          await upsertHrEmployeesSafe(store.employees);
        } catch (empErr) {
          console.warn('Tabel hr_employees belum dimigrasi di Supabase:', empErr);
        }
      }
      await upsertItemRequestsSafe(store.itemRequests);

      // 8. Rolling Forecast Meta, Rows & Submissions
      await upsertInBatches('rolling_forecast_meta', [
        {
          id: 'FY2026',
          fiscal_year_label: store.rollingForecast.fiscalYearLabel,
          period_range_label: store.rollingForecast.periodRangeLabel,
          department: store.rollingForecast.department,
          section: store.rollingForecast.section,
          active_month: store.rollingForecast.activeMonth,
          last_updated_at: store.rollingForecast.lastUpdatedAt,
          last_updated_by: store.rollingForecast.lastUpdatedBy,
        },
      ]);
      await upsertInBatches('rolling_forecast_rows', store.rollingForecast.rows.map(toForecastRow));
      await upsertInBatches(
        'rolling_forecast_submissions',
        store.rollingForecast.submissions.map(toForecastSubRow)
      );

      // 9. Arsip Dokumen, Notifikasi & Audit Logs
      await upsertDocumentsSafe(store.documents || [], refs);
      await upsertInBatches('app_notifications', store.notifications.map((n) => toNotifRow(n, refs)));
      await upsertInBatches('audit_logs', store.auditLogs.map(toAuditRow));

      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyinkronkan database ke Supabase.';
      console.error(msg, err);
      return { ok: false, error: msg };
    }
  }

  async replaceFullStoreOnRemote(rawStore: SupplyHubStore): Promise<SyncResult> {
    const pushRes = await this.pushFullStoreToRemote(rawStore);
    if (!pushRes.ok || !supabase || !isSupabaseConfigured) return pushRes;

    try {
      // Hapus baris yatim (child tables dulu, lalu parent tables agar FK aman)
      await deleteOrphanIds('system_documents', new Set((rawStore.documents || []).map((d) => d.id)));
      await deleteOrphanIds('app_notifications', new Set(rawStore.notifications.map((n) => n.id)));
      await deleteOrphanIds('audit_logs', new Set(rawStore.auditLogs.map((a) => a.id)));
      await deleteOrphanIds('rolling_forecast_submissions', new Set(rawStore.rollingForecast.submissions.map((s) => s.id)), { col: 'fiscal_year_id', val: 'FY2026' });
      await deleteOrphanIds('rolling_forecast_rows', new Set(rawStore.rollingForecast.rows.map((r) => r.id)), { col: 'fiscal_year_id', val: 'FY2026' });
      await deleteOrphanIds('item_requests', new Set(rawStore.itemRequests.map((r) => r.id)));
      await deleteOrphanIds('hr_employees', new Set((rawStore.employees || []).map((e) => e.id)));
      await deleteOrphanIds('overhead_inventories', new Set(rawStore.inventories.map((i) => i.id)));
      await deleteOrphanIds('monthly_reports', new Set(rawStore.reports.map((r) => r.id)));
      await deleteOrphanIds('opname_sessions', new Set(rawStore.opnames.map((o) => o.id)));
      await deleteOrphanIds('pkk_purchase_requests', new Set((rawStore.pkkPurchaseRequests || []).map((o) => o.id)));
      await deleteOrphanIds('pkk_medicine_transactions', new Set((rawStore.pkkTransactions || []).map((t) => t.id)));
      await deleteOrphanIds('pkk_medicines', new Set((rawStore.pkkMedicines || []).map((m) => m.id)));
      await deleteOrphanIds('stock_transactions', new Set(rawStore.transactions.map((t) => t.id)));
      await deleteOrphanIds('supply_items', new Set(rawStore.items.map((i) => i.id)));
      await deleteOrphanIds('signature_templates', new Set(rawStore.templates.map((t) => t.id)));
      await deleteOrphanIds('app_users', new Set(rawStore.users.map((u) => u.id)));
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyelaraskan penghapusan data lama di Supabase.';
      console.error(msg, err);
      return { ok: false, error: msg };
    }
  }

  async syncStoreDelta(prev: SupplyHubStore, next: SupplyHubStore): Promise<SyncResult> {
    if (!supabase || !isSupabaseConfigured) return { ok: true };

    try {
      const refs = buildRefIdSets(next);

      if (prev.settings !== next.settings) {
        await upsertInBatches('company_settings', [
          {
            id: 'default',
            company_name: next.settings.companyName,
            factory_name: next.settings.factoryName,
            department: next.settings.department,
            section: next.settings.section,
            location_city: next.settings.locationCity,
            logo_url: next.settings.logoUrl,
            instructions_check: next.settings.instructionsCheck,
            instructions_inventory: next.settings.instructionsInventory,
            reminder_early_month_day: next.settings.reminderEarlyMonthDay,
            reminder_opname_day: next.settings.reminderOpnameDay,
            language: next.settings.language,
          },
        ]);
      }

      if (prev.masterData !== next.masterData) {
        const masterDataRows: Record<string, unknown>[] = [
          {
            id: 'default',
            categories_office: next.masterData.categoriesOffice,
            categories_overhead: next.masterData.categoriesOverhead,
            uoms: next.masterData.uoms,
            locations: next.masterData.locations,
          },
        ];
        if (
          (next.masterData.hrSections && next.masterData.hrSections.length > 0) ||
          (next.masterData.hrJobTitles && next.masterData.hrJobTitles.length > 0)
        ) {
          masterDataRows.push({
            id: 'hr_org_options',
            categories_office: next.masterData.hrSections || [],
            categories_overhead: next.masterData.hrJobTitles || [],
            uoms: [],
            locations: [],
          });
        }
        await upsertInBatches('master_data_config', masterDataRows);
      }

      if (prev.users !== next.users) {
        const prevMap = new Map(prev.users.map((u) => [u.id, u]));
        const nextIds = new Set(next.users.map((u) => u.id));
        const deletedIds = prev.users.filter((u) => !nextIds.has(u.id)).map((u) => u.id);
        // Hapus user yang dihapus lebih dulu agar tidak bentrok UNIQUE username/email
        await deleteByIds('app_users', deletedIds);

        const changedUsers = await Promise.all(
          next.users
            .filter((u) => prevMap.get(u.id) !== u)
            .map(async (u) => {
              if (u.savedSignatureDataUrl && u.savedSignatureDataUrl.startsWith('data:')) {
                const uploaded = await uploadDataUrlToStorage(u.savedSignatureDataUrl, 'signatures', u.id);
                return { ...u, savedSignatureDataUrl: uploaded };
              }
              return u;
            })
        );
        await upsertUsersSafe(changedUsers);
      }

      if (prev.templates !== next.templates) {
        const prevMap = new Map(prev.templates.map((t) => [t.id, t]));
        const nextIds = new Set(next.templates.map((t) => t.id));
        const changed = next.templates.filter((t) => prevMap.get(t.id) !== t);
        const deletedIds = prev.templates.filter((t) => !nextIds.has(t.id)).map((t) => t.id);
        await upsertTemplatesSafe(changed);
        await deleteByIds('signature_templates', deletedIds);
      }

      if (prev.items !== next.items) {
        const prevMap = new Map(prev.items.map((i) => [i.id, i]));
        const nextIds = new Set(next.items.map((i) => i.id));
        const deletedIds = prev.items.filter((i) => !nextIds.has(i.id)).map((i) => i.id);
        const changed = await Promise.all(
          next.items
            .filter((i) => prevMap.get(i.id) !== i)
            .map(async (it) => {
              if (it.photoUrl && it.photoUrl.startsWith('data:')) {
                const uploaded = await uploadDataUrlToStorage(it.photoUrl, 'items', it.id);
                return { ...it, photoUrl: uploaded };
              }
              return it;
            })
        );
        await upsertInBatches('supply_items', changed.map(toItemRow));
        await deleteByIds('supply_items', deletedIds);
      }

      if (prev.transactions !== next.transactions) {
        const prevMap = new Map(prev.transactions.map((t) => [t.id, t]));
        const nextIds = new Set(next.transactions.map((t) => t.id));
        const changed = next.transactions.filter((t) => prevMap.get(t.id) !== t);
        const deletedIds = prev.transactions.filter((t) => !nextIds.has(t.id)).map((t) => t.id);
        await upsertInBatches('stock_transactions', changed.map((t) => toTxRow(t, refs)));
        await deleteByIds('stock_transactions', deletedIds);
      }

      if (prev.pkkMedicines !== next.pkkMedicines) {
        const prevList = prev.pkkMedicines || [];
        const nextList = next.pkkMedicines || [];
        const prevMap = new Map(prevList.map((m) => [m.id, m]));
        const nextIds = new Set(nextList.map((m) => m.id));
        const changed = nextList.filter((m) => prevMap.get(m.id) !== m);
        const deletedIds = prevList.filter((m) => !nextIds.has(m.id)).map((m) => m.id);
        await upsertPkkMedicinesSafe(changed);
        await deletePkkIdsSafe('pkk_medicines', deletedIds);
      }

      if (prev.pkkTransactions !== next.pkkTransactions) {
        const prevList = prev.pkkTransactions || [];
        const nextList = next.pkkTransactions || [];
        const prevMap = new Map(prevList.map((t) => [t.id, t]));
        const nextIds = new Set(nextList.map((t) => t.id));
        const changed = nextList.filter((t) => prevMap.get(t.id) !== t);
        const deletedIds = prevList.filter((t) => !nextIds.has(t.id)).map((t) => t.id);
        await upsertPkkTransactionsSafe(changed, refs);
        await deletePkkIdsSafe('pkk_medicine_transactions', deletedIds);
      }

      if (prev.pkkPurchaseRequests !== next.pkkPurchaseRequests) {
        const prevList = prev.pkkPurchaseRequests || [];
        const nextList = next.pkkPurchaseRequests || [];
        const prevMap = new Map(prevList.map((o) => [o.id, o]));
        const nextIds = new Set(nextList.map((o) => o.id));
        const changed = await Promise.all(
          nextList
            .filter((o) => prevMap.get(o.id) !== o)
            .map(uploadPkkPurchaseSignaturesIfNeeded)
        );
        const deletedIds = prevList.filter((o) => !nextIds.has(o.id)).map((o) => o.id);
        await upsertPkkPurchaseSafe(changed, nextList);
        await deletePkkPurchaseIdsSafe(deletedIds, nextList);
      }

      if (prev.opnames !== next.opnames) {
        const prevMap = new Map(prev.opnames.map((o) => [o.id, o]));
        const nextIds = new Set(next.opnames.map((o) => o.id));
        const changed = next.opnames.filter((o) => prevMap.get(o.id) !== o);
        const deletedIds = prev.opnames.filter((o) => !nextIds.has(o.id)).map((o) => o.id);
        await upsertInBatches('opname_sessions', changed.map((o) => toOpnameSessionRow(o, refs)));
        await upsertInBatches('opname_lines', changed.flatMap(toOpnameLineRows));
        await deleteByIds('opname_sessions', deletedIds);
      }

      if (prev.reports !== next.reports) {
        const prevMap = new Map(prev.reports.map((r) => [r.id, r]));
        const nextIds = new Set(next.reports.map((r) => r.id));
        const deletedIds = prev.reports.filter((r) => !nextIds.has(r.id)).map((r) => r.id);
        const changed = await Promise.all(
          next.reports
            .filter((r) => prevMap.get(r.id) !== r)
            .map(uploadReportSignaturesIfNeeded)
        );
        await upsertReportsSafe(changed, refs);
        await deleteByIds('monthly_reports', deletedIds);
      }

      if (prev.inventories !== next.inventories) {
        const prevMap = new Map(prev.inventories.map((i) => [i.id, i]));
        const nextIds = new Set(next.inventories.map((i) => i.id));
        const deletedIds = prev.inventories.filter((i) => !nextIds.has(i.id)).map((i) => i.id);
        const changed = await Promise.all(
          next.inventories
            .filter((i) => prevMap.get(i.id) !== i)
            .map(async (inv) => {
              if (inv.photoUrl && inv.photoUrl.startsWith('data:')) {
                const uploaded = await uploadDataUrlToStorage(inv.photoUrl, 'inventories', inv.id);
                return { ...inv, photoUrl: uploaded };
              }
              return inv;
            })
        );
        const deletedMutationIds: string[] = [];
        for (const inv of changed) {
          const prevInv = prevMap.get(inv.id);
          if (!prevInv) continue;
          const nextMutIds = new Set(inv.mutations.map((m) => m.id));
          for (const oldMut of prevInv.mutations) {
            if (!nextMutIds.has(oldMut.id)) {
              deletedMutationIds.push(oldMut.id);
            }
          }
        }
        await upsertInBatches('overhead_inventories', changed.map(toInventoryRow));
        await upsertInBatches('overhead_inventory_mutations', changed.flatMap(toInventoryMutationRows));
        await deleteByIds('overhead_inventory_mutations', deletedMutationIds);
        await deleteByIds('overhead_inventories', deletedIds);
      }

      if (prev.employees !== next.employees) {
        const prevList = prev.employees || [];
        const nextList = next.employees || [];
        const prevMap = new Map(prevList.map((e) => [e.id, e]));
        const nextIds = new Set(nextList.map((e) => e.id));
        const changed = nextList.filter((e) => prevMap.get(e.id) !== e);
        const deletedIds = prevList.filter((e) => !nextIds.has(e.id)).map((e) => e.id);
        await deleteByIds('hr_employees', deletedIds);
        await upsertHrEmployeesSafe(changed);
      }

      if (prev.itemRequests !== next.itemRequests) {
        const prevMap = new Map(prev.itemRequests.map((r) => [r.id, r]));
        const nextIds = new Set(next.itemRequests.map((r) => r.id));
        const changed = next.itemRequests.filter((r) => prevMap.get(r.id) !== r);
        const deletedIds = prev.itemRequests.filter((r) => !nextIds.has(r.id)).map((r) => r.id);
        await upsertItemRequestsSafe(changed);
        await deleteByIds('item_requests', deletedIds);
      }

      if (prev.rollingForecast !== next.rollingForecast) {
        await upsertInBatches('rolling_forecast_meta', [
          {
            id: 'FY2026',
            fiscal_year_label: next.rollingForecast.fiscalYearLabel,
            period_range_label: next.rollingForecast.periodRangeLabel,
            department: next.rollingForecast.department,
            section: next.rollingForecast.section,
            active_month: next.rollingForecast.activeMonth,
            last_updated_at: next.rollingForecast.lastUpdatedAt,
            last_updated_by: next.rollingForecast.lastUpdatedBy,
          },
        ]);

        const prevRowMap = new Map(prev.rollingForecast.rows.map((r) => [r.id, r]));
        const nextRowIds = new Set(next.rollingForecast.rows.map((r) => r.id));
        const changedRows = next.rollingForecast.rows.filter((r) => prevRowMap.get(r.id) !== r);
        const deletedRowIds = prev.rollingForecast.rows
          .filter((r) => !nextRowIds.has(r.id))
          .map((r) => r.id);
        await upsertInBatches('rolling_forecast_rows', changedRows.map(toForecastRow));
        await deleteByIds('rolling_forecast_rows', deletedRowIds);

        const prevSubIds = new Set(prev.rollingForecast.submissions.map((s) => s.id));
        const addedSubs = next.rollingForecast.submissions.filter((s) => !prevSubIds.has(s.id));
        await upsertInBatches('rolling_forecast_submissions', addedSubs.map(toForecastSubRow));
      }

      if (prev.documents !== next.documents) {
        const prevDocs = prev.documents || [];
        const nextDocs = next.documents || [];
        const prevDocMap = new Map(prevDocs.map((d) => [d.id, d]));
        const nextDocIds = new Set(nextDocs.map((d) => d.id));
        const deletedDocIds = prevDocs.filter((d) => !nextDocIds.has(d.id)).map((d) => d.id);
        const changedDocs = await Promise.all(
          nextDocs
            .filter((d) => prevDocMap.get(d.id) !== d)
            .map(async (doc) => {
              if (doc.fileUrl && doc.fileUrl.startsWith('data:')) {
                const uploaded = await uploadDocumentDataUrlToStorage(
                  doc.fileUrl,
                  doc.category,
                  doc.id,
                  doc.fileName
                );
                return {
                  ...doc,
                  fileUrl: uploaded.fileUrl,
                  storagePath: uploaded.storagePath ?? doc.storagePath,
                };
              }
              return doc;
            })
        );
        await upsertDocumentsSafe(changedDocs, refs);
        await deleteByIds('system_documents', deletedDocIds);
      }

      if (prev.notifications !== next.notifications) {
        const prevMap = new Map(prev.notifications.map((n) => [n.id, n]));
        const nextIds = new Set(next.notifications.map((n) => n.id));
        const changed = next.notifications.filter((n) => prevMap.get(n.id) !== n);
        const deletedIds = prev.notifications.filter((n) => !nextIds.has(n.id)).map((n) => n.id);
        await upsertInBatches('app_notifications', changed.map((n) => toNotifRow(n, refs)));
        await deleteByIds('app_notifications', deletedIds);
      }

      if (prev.auditLogs !== next.auditLogs) {
        const prevIds = new Set(prev.auditLogs.map((a) => a.id));
        const added = next.auditLogs.filter((a) => !prevIds.has(a.id));
        await upsertInBatches('audit_logs', added.map(toAuditRow));
      }

      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal sinkronisasi otomatis ke Supabase.';
      console.error('Gagal sinkronisasi delta ke Supabase:', err);
      return { ok: false, error: msg };
    }
  }

  async testConnection(localStore: SupplyHubStore): Promise<DatabaseHealthReport> {
    const checkedAt = new Date().toISOString();
    const tableLocalCounts: Array<{ table: string; localCount: number }> = [
      { table: 'app_users', localCount: localStore.users.length },
      { table: 'hr_employees', localCount: (localStore.employees || []).length },
      { table: 'company_settings', localCount: 1 },
      {
        table: 'master_data_config',
        localCount:
          (localStore.masterData.hrSections && localStore.masterData.hrSections.length > 0) ||
          (localStore.masterData.hrJobTitles && localStore.masterData.hrJobTitles.length > 0)
            ? 2
            : 1,
      },
      { table: 'supply_items', localCount: localStore.items.length },
      { table: 'stock_transactions', localCount: localStore.transactions.length },
      { table: 'pkk_medicines', localCount: (localStore.pkkMedicines || []).length },
      { table: 'pkk_medicine_transactions', localCount: (localStore.pkkTransactions || []).length },
      { table: 'pkk_purchase_requests', localCount: (localStore.pkkPurchaseRequests || []).length },
      { table: 'opname_sessions', localCount: localStore.opnames.length },
      {
        table: 'opname_lines',
        localCount: localStore.opnames.reduce((s, o) => s + o.lines.length, 0),
      },
      { table: 'signature_templates', localCount: localStore.templates.length },
      { table: 'monthly_reports', localCount: localStore.reports.length },
      { table: 'overhead_inventories', localCount: localStore.inventories.length },
      {
        table: 'overhead_inventory_mutations',
        localCount: localStore.inventories.reduce((s, i) => s + i.mutations.length, 0),
      },
      { table: 'item_requests', localCount: localStore.itemRequests.length },
      { table: 'rolling_forecast_meta', localCount: 1 },
      { table: 'rolling_forecast_rows', localCount: localStore.rollingForecast.rows.length },
      {
        table: 'rolling_forecast_submissions',
        localCount: localStore.rollingForecast.submissions.length,
      },
      { table: 'system_documents', localCount: (localStore.documents || []).length },
      { table: 'app_notifications', localCount: localStore.notifications.length },
      { table: 'audit_logs', localCount: localStore.auditLogs.length },
    ];

    const bucketNames = [SUPABASE_STORAGE_BUCKET, SUPABASE_DOCUMENTS_BUCKET];

    if (!supabase || !isSupabaseConfigured) {
      return {
        checkedAt,
        connected: false,
        projectHost: '',
        latencyMs: 0,
        canWrite: false,
        writeError: 'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum dikonfigurasi.',
        tables: tableLocalCounts.map((t) => ({
          table: t.table,
          ok: false,
          remoteCount: 0,
          localCount: t.localCount,
          error: 'Belum terhubung',
        })),
        buckets: bucketNames.map((b) => ({ bucket: b, ok: false, error: 'Belum terhubung' })),
        summary: {
          tablesOk: 0,
          tablesTotal: tableLocalCounts.length,
          bucketsOk: 0,
          bucketsTotal: bucketNames.length,
        },
      };
    }

    const client = supabase;
    const t0 = performance.now();

    const [tables, buckets] = await Promise.all([
      Promise.all(
        tableLocalCounts.map(async ({ table, localCount }): Promise<TableCheckResult> => {
          try {
            const { count, error } = await client
              .from(table)
              .select('id', { count: 'exact', head: true });
            if (error) {
              return {
                table,
                ok: false,
                remoteCount: 0,
                localCount,
                error: error.message,
              };
            }
            return {
              table,
              ok: true,
              remoteCount: count ?? 0,
              localCount,
            };
          } catch (err) {
            return {
              table,
              ok: false,
              remoteCount: 0,
              localCount,
              error: err instanceof Error ? err.message : 'Query error',
            };
          }
        })
      ),
      Promise.all(
        bucketNames.map(async (bucket): Promise<BucketCheckResult> => {
          try {
            const { error } = await client.storage.from(bucket).list('', { limit: 1 });
            if (error) {
              return { bucket, ok: false, error: error.message };
            }
            return { bucket, ok: true };
          } catch (err) {
            return {
              bucket,
              ok: false,
              error: err instanceof Error ? err.message : 'Storage error',
            };
          }
        })
      ),
    ]);

    const latencyMs = Math.max(1, Math.round(performance.now() - t0));

    // Uji izin tulis & hapus RLS langsung pada audit_logs (langsung dibersihkan)
    let canWrite = false;
    let writeError: string | undefined;
    const probeId = `aud-probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    try {
      const { error: insErr } = await client.from('audit_logs').insert({
        id: probeId,
        timestamp: checkedAt,
        user_id: null,
        user_name: 'Connection Test',
        user_role: 'SUPER_ADMIN',
        action: 'UPDATE',
        object_type: 'Database Probe',
        object_label: 'Live write verification',
      });
      if (insErr) {
        writeError = insErr.message;
      } else {
        canWrite = true;
        await client.from('audit_logs').delete().eq('id', probeId);
      }
    } catch (err) {
      writeError = err instanceof Error ? err.message : 'Write test failed';
    }

    const tablesOk = tables.filter((t) => t.ok).length;
    const bucketsOk = buckets.filter((b) => b.ok).length;
    const connected = tablesOk > 0;

    return {
      checkedAt,
      connected,
      projectHost: SUPABASE_PROJECT_HOST,
      latencyMs,
      canWrite,
      writeError,
      tables,
      buckets,
      summary: {
        tablesOk,
        tablesTotal: tables.length,
        bucketsOk,
        bucketsTotal: buckets.length,
      },
    };
  }

  subscribeToRemoteChanges(onChange: (table: string) => void): () => void {
    if (!supabase || !isSupabaseConfigured) return () => {};
    const client = supabase;
    const channel = client
      .channel(`hr-supplyhub-live-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public' },
        (payload) => {
          onChange(String(payload.table || 'public'));
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }
}
