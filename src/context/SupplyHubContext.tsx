import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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
  PartPrefix,
  PkkMedicineItem,
  PkkMedicineTransaction,
  PkkPurchaseOrderRow,
  PkkPurchaseRequest,
  PkkPurchaseStatus,
  PkkRecommendationReason,
  PkkTransactionType,
  ReportCheckRow,
  ReportInventoryRow,
  ReportPkkRow,
  ReportType,
  RollingForecastRow,
  RollingForecastSubmission,
  SignatureGroup,
  SignatureSlot,
  SignatureTemplate,
  StockTransaction,
  SupplyHubStore,
  SupplyItem,
  SupplyType,
  SystemDocument,
  User,
  UserRole,
  WorkflowStage,
} from '../types';
import { SUPABASE_PROJECT_HOST } from '../lib/supabaseClient';
import { supplyHubRepository } from '../repositories';
import type { DatabaseHealthReport, SyncResult } from '../repositories/types';
import {
  deleteDocumentFromStorage,
  uploadDataUrlToStorage,
  uploadDocumentFile,
} from '../services/mediaStorageService';
import {
  canOperatePkkWorkflow,
  computePkkPurchaseHash,
  computePkkPurchaseSignatureStage,
  ensurePkkPurchaseSignatureGroups,
  isPkkOnlyUser,
  isPkkOrderSlotReadyToSign,
  normalizePkkPurchaseOrder,
} from '../utils/pkkAccess';
import {
  buildFinalReportArchiveMeta,
  buildPkkPurchaseArchiveMeta,
  buildRollingForecastArchiveMeta,
  forecastMonthKeyToPeriod,
  generateFinalReportPdfFile,
  generatePkkPurchasePdfFile,
  generateRollingForecastPdfFile,
} from '../utils/autoArchivePdf';
import {
  computeDocHash,
  createDemoSignatureSvg,
  formatDateIndo,
  formatPeriodLong,
  formatPeriodShort,
  getNextPeriod,
  getPrevPeriod,
} from '../utils/format';
import {
  buildInventoryReportRow,
  computeAutoCheckRowRemark,
  isLegacyOrEmptyRemark,
} from '../utils/reportRemarks';
import {
  buildPkkReportRow,
  evaluatePkkExpiry,
  formatPkkExpiredLabel,
  isPkkNearOrExpired,
  normalizePkkExpiredDate,
  recalculatePkkReportRow,
} from '../utils/pkkExpiry';
import {
  buildPkkOrderRecommendations,
  normalizeMedicineKey,
  resolvePkkFunctionDescription,
} from '../utils/pkkOrderRecommendation';
import { getStoredLanguage, useLanguage } from './LanguageContext';
import { useToast } from './ToastContext';

export function isSuperAdminJobTitle(jabatan?: string | null): boolean {
  const clean = (jabatan || '').trim().toLowerCase();
  if (!clean) return false;
  return clean === 'super admin (adm)' || /\bsuper\s*admin\b/.test(clean);
}

function normalizePersonName(name?: string | null): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildAvatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'SA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function buildUniqueUsername(name: string, nik: string, existingUsers: User[]): string {
  const taken = new Set(existingUsers.map((u) => u.username.trim().toLowerCase()));
  const words = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const candidates: string[] = [];
  if (words[0]) candidates.push(words[0]);
  if (words.length >= 2) candidates.push(`${words[0]}.${words[1]}`);
  const nikSlug = nik.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (nikSlug) candidates.push(nikSlug);
  candidates.push('superadmin');

  for (const cand of candidates) {
    if (!taken.has(cand)) return cand;
  }
  const base = candidates[0] || 'superadmin';
  let idx = 2;
  while (taken.has(`${base}${idx}`)) idx += 1;
  return `${base}${idx}`;
}

function inferNonSuperAdminRole(jabatan?: string | null): UserRole {
  const clean = (jabatan || '').trim().toLowerCase();
  if (/department\s*manager|\(dm\)/.test(clean)) return 'DEPT_MANAGER';
  if (/section\s*manager|associate\s*manager|\(sm\)/.test(clean)) return 'SECTION_MANAGER';
  return 'STAFF';
}

interface SuperAdminSyncResult {
  users: User[];
  changed: boolean;
  sync?: {
    userId: string;
    username: string;
    action: 'PROMOTED' | 'CREATED' | 'DEMOTED';
    defaultPassword?: string;
  };
}

function findMatchingUserForEmployee(users: User[], emp: HrEmployee, prevEmp?: HrEmployee): number {
  const targetNames = new Set<string>();
  const currentNorm = normalizePersonName(emp.name);
  if (currentNorm) targetNames.add(currentNorm);
  const prevNorm = normalizePersonName(prevEmp?.name);
  if (prevNorm) targetNames.add(prevNorm);

  const byEmpId = users.findIndex((u) => u.id === `usr-emp-${emp.id}`);
  if (byEmpId >= 0) return byEmpId;

  const byName = users.findIndex((u) => targetNames.has(normalizePersonName(u.name)));
  if (byName >= 0) return byName;

  const cleanNik = emp.nik.trim().toLowerCase();
  if (cleanNik) {
    const byNik = users.findIndex((u) => u.username.trim().toLowerCase() === cleanNik);
    if (byNik >= 0) return byNik;
  }
  return -1;
}

function syncSuperAdminUserForEmployee(
  users: User[],
  saved: HrEmployee,
  prevEmp?: HrEmployee
): SuperAdminSyncResult {
  const isTargetSuperAdmin = saved.active && isSuperAdminJobTitle(saved.jabatan);
  const wasSuperAdmin = Boolean(prevEmp && isSuperAdminJobTitle(prevEmp.jabatan));
  const matchIdx = findMatchingUserForEmployee(users, saved, prevEmp);

  if (isTargetSuperAdmin) {
    if (matchIdx >= 0) {
      const matched = users[matchIdx];
      const needsPromotion = matched.role !== 'SUPER_ADMIN' || !matched.active;
      const needsMetaUpdate =
        matched.jabatan !== saved.jabatan ||
        matched.seksi !== saved.section ||
        matched.name !== saved.name;
      if (!needsPromotion && !needsMetaUpdate) {
        return { users, changed: false };
      }
      const nextUsers = users.map((u, idx) =>
        idx === matchIdx
          ? {
              ...u,
              name: saved.name,
              role: 'SUPER_ADMIN' as UserRole,
              jabatan: saved.jabatan,
              seksi: saved.section,
              active: true,
            }
          : u
      );
      return {
        users: nextUsers,
        changed: true,
        sync: needsPromotion
          ? { userId: matched.id, username: matched.username, action: 'PROMOTED' }
          : undefined,
      };
    }

    const username = buildUniqueUsername(saved.name, saved.nik, users);
    const defaultPassword = 'demo123';
    const createdUser: User = {
      id: `usr-emp-${saved.id}`,
      username,
      email: `${username}@ajinomoto.co.id`,
      password: defaultPassword,
      name: saved.name,
      role: 'SUPER_ADMIN',
      jabatan: saved.jabatan,
      seksi: saved.section,
      avatarInitials: buildAvatarInitials(saved.name),
      savedSignatureDataUrl: createDemoSignatureSvg(saved.name, '#111827'),
      active: true,
    };
    return {
      users: [...users, createdUser],
      changed: true,
      sync: {
        userId: createdUser.id,
        username: createdUser.username,
        action: 'CREATED',
        defaultPassword,
      },
    };
  }

  // Jika sebelumnya Super Admin (ADM) lalu diturunkan jabatannya atau dinonaktifkan
  if (wasSuperAdmin && matchIdx >= 0) {
    const matched = users[matchIdx];
    if (matched.id !== 'usr-admin' && matched.role === 'SUPER_ADMIN') {
      const otherActiveSuperAdmins = users.filter(
        (u) => u.id !== matched.id && u.role === 'SUPER_ADMIN' && u.active
      );
      if (otherActiveSuperAdmins.length > 0) {
        const nextRole = inferNonSuperAdminRole(saved.jabatan);
        const nextActive =
          matched.id.startsWith('usr-emp-') && !saved.active ? false : matched.active;
        const nextUsers = users.map((u, idx) =>
          idx === matchIdx
            ? {
                ...u,
                role: nextRole,
                jabatan: saved.jabatan || u.jabatan,
                seksi: saved.section,
                active: nextActive,
              }
            : u
        );
        return {
          users: nextUsers,
          changed: true,
          sync: { userId: matched.id, username: matched.username, action: 'DEMOTED' },
        };
      }
    }
  }

  return { users, changed: false };
}

export interface SupabaseSyncStatus {
  state: 'idle' | 'syncing' | 'synced' | 'error';
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface SupplyHubContextValue {
  store: SupplyHubStore;
  isSupabaseConnected: boolean;
  supabaseHost: string;
  syncStatus: SupabaseSyncStatus;
  lastHealthReport: DatabaseHealthReport | null;
  testSupabaseConnection: () => Promise<DatabaseHealthReport>;
  syncAllToSupabase: () => Promise<SyncResult>;
  replaceSupabaseFromLocal: () => Promise<SyncResult>;
  refreshFromSupabase: () => Promise<boolean>;
  // Reset & Backup
  resetDemoData: (actor?: User) => void;
  exportBackupJson: () => string;
  importBackupJson: (raw: string, actor: User) => void;
  // Users & Re-organisasi
  upsertUser: (
    user: User,
    actor: User,
    options?: { syncReorg?: boolean }
  ) => { ok: boolean; error?: string };
  reassignUserSlots: (
    fromUserId: string,
    toUserId: string,
    deactivateOutgoing: boolean,
    actor: User
  ) => { ok: boolean; updatedTemplates: number; updatedReports: number; error?: string };
  deleteUser: (userId: string, actor: User) => { ok: boolean; error?: string };
  updateUserSavedSignature: (userId: string, dataUrl: string, actor: User) => void;
  // Master Data & Settings
  updateMasterData: (next: MasterData, actor: User) => void;
  updateSettings: (next: CompanySettings, actor: User) => void;
  // Supply Items
  upsertItem: (item: Omit<SupplyItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }, actor: User) => SupplyItem;
  bulkUpdateItems: (ids: string[], patch: Partial<Pick<SupplyItem, 'location' | 'minStock'>>, actor: User) => void;
  toggleArchiveItem: (id: string, archived: boolean, actor: User) => void;
  duplicateItem: (id: string, actor: User) => SupplyItem | null;
  importItemsBatch: (
    rows: Array<Omit<SupplyItem, 'id' | 'createdAt' | 'updatedAt' | 'archived'>>,
    actor: User
  ) => number;
  getRecommendedMinStock: (itemId: string) => number;
  // Transactions
  recordTransactions: (
    entries: Array<{ itemId: string; type: 'TERIMA' | 'PAKAI'; qty: number; date: string; note: string }>,
    actor: User
  ) => { ok: boolean; error?: string };
  updateStockTransaction: (
    txId: string,
    updates: { type: 'TERIMA' | 'PAKAI' | 'OPNAME_ADJ'; qty: number; date: string; note: string },
    actor: User
  ) => { ok: boolean; error?: string };
  deleteStockTransaction: (txId: string, actor: User) => { ok: boolean; error?: string };
  // Obat PKK (Pelayanan Kesehatan Kerja)
  upsertPkkMedicine: (
    med: Omit<PkkMedicineItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: User
  ) => PkkMedicineItem;
  toggleArchivePkkMedicine: (id: string, archived: boolean, actor: User) => void;
  deletePkkMedicine: (id: string, actor: User) => { ok: boolean; error?: string };
  recordPkkTransactions: (
    entries: Array<{
      medicineId: string;
      type: PkkTransactionType;
      qty: number;
      date: string;
      note: string;
      referenceNo?: string;
    }>,
    actor: User
  ) => { ok: boolean; error?: string };
  updatePkkTransaction: (
    txId: string,
    updates: {
      type: PkkTransactionType;
      qty: number;
      date: string;
      note: string;
      referenceNo?: string;
    },
    actor: User
  ) => { ok: boolean; error?: string };
  deletePkkTransaction: (txId: string, actor: User) => { ok: boolean; error?: string };
  // Stock Opname
  createOpnameSession: (
    period: string,
    jenis: SupplyType,
    lines: OpnameLine[],
    submitToSM: boolean,
    actor: User
  ) => OpnameSession;
  reviewOpnameSession: (sessionId: string, approve: boolean, actor: User, rejectionNote?: string) => void;
  // Reports & Signatures
  createMonthlyReport: (
    jenis: ReportType,
    period: string,
    placeDateText: string,
    templateId: string | undefined,
    actor: User
  ) => MonthlyReport;
  updateReportPlaceDate: (reportId: string, placeDateText: string, actor: User) => void;
  updateReportCheckRow: (
    reportId: string,
    itemId: string,
    patch: Partial<Pick<ReportCheckRow, 'stokAwal' | 'terima' | 'pakai' | 'minStock' | 'notes' | 'notesManual'>>,
    actor: User,
    confirmResetSignatures?: boolean
  ) => { requiresSignatureResetConfirm?: boolean };
  updateReportInventoryRow: (
    reportId: string,
    inventoryId: string,
    patch: Partial<Pick<ReportInventoryRow, 'qty' | 'location' | 'condition' | 'notes'>>,
    actor: User,
    options?: { syncToMaster?: boolean; confirmResetSignatures?: boolean }
  ) => { requiresSignatureResetConfirm?: boolean };
  updateReportPkkRow: (
    reportId: string,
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
    >,
    actor: User,
    confirmResetSignatures?: boolean
  ) => { requiresSignatureResetConfirm?: boolean };
  recalculateReportRemarks: (
    reportId: string,
    resetManualOverrides: boolean,
    actor: User
  ) => { ok: boolean; updatedCount: number; error?: string };
  duplicateReportToNextMonth: (reportId: string, actor: User) => MonthlyReport | null;
  duplicateReportCustom: (
    reportId: string,
    targetPeriod: string,
    placeDateText: string,
    copyMode: 'ROLLOVER_NEXT' | 'EXACT_COPY',
    actor: User
  ) => MonthlyReport | null;
  deleteMonthlyReport: (reportId: string, actor: User) => { ok: boolean; error?: string };
  syncReportWithMaster: (
    reportId: string,
    actor: User
  ) => { ok: boolean; updatedCount: number; addedCount: number; error?: string };
  importReportDataFromExcel: (
    options: {
      mode: 'REPLACE_ACTIVE' | 'CREATE_NEW';
      targetReportId?: string;
      jenis: ReportType;
      period: string;
      placeDateText: string;
      checkRows?: ReportCheckRow[];
      inventoryRows?: ReportInventoryRow[];
      syncToMaster: boolean;
      confirmResetSignatures?: boolean;
    },
    actor: User
  ) => {
    ok: boolean;
    report?: MonthlyReport;
    requiresSignatureResetConfirm?: boolean;
    error?: string;
  };
  signReportSlot: (
    reportId: string,
    groupId: string,
    slotId: string,
    signatureDataUrl: string,
    actor: User
  ) => { ok: boolean; error?: string; becameFinal?: boolean };
  rejectReport: (reportId: string, note: string, actor: User) => void;
  applyTemplateToReport: (reportId: string, templateId: string, actor: User) => void;
  upsertSignatureTemplate: (
    tpl: SignatureTemplate,
    actor: User,
    options?: { silentAudit?: boolean }
  ) => { updatedReportCount: number };
  deleteSignatureTemplate: (tplId: string, actor: User) => void;
  sendReminderNotification: (reportId: string, actor: User) => void;
  // Inventaris Overhead
  getNextPartId: (prefix: PartPrefix) => string;
  upsertInventoryItem: (
    item: Omit<OverheadInventoryItem, 'id' | 'partId' | 'mutations' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      partId?: string;
    },
    actor: User
  ) => OverheadInventoryItem;
  recordInventoryMutation: (
    inventoryId: string,
    type: 'IN' | 'OUT' | 'KONDISI',
    qty: number,
    condition: 'BAGUS' | 'RUSAK',
    note: string,
    actor: User,
    mutationDate?: string
  ) => void;
  updateInventoryMutation: (
    inventoryId: string,
    mutationId: string,
    updates: {
      date: string;
      type: 'IN' | 'OUT' | 'KONDISI';
      qty: number;
      condition?: 'BAGUS' | 'RUSAK';
      note: string;
    },
    actor: User
  ) => { ok: boolean; error?: string };
  deleteInventoryMutation: (
    inventoryId: string,
    mutationId: string,
    actor: User
  ) => { ok: boolean; error?: string };
  deleteInventoryItem: (inventoryId: string, actor: User) => { ok: boolean; error?: string };
  // Database Karyawan HR & Pengambilan Barang
  upsertEmployee: (
    emp: Omit<HrEmployee, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: User
  ) => {
    ok: boolean;
    employee?: HrEmployee;
    error?: string;
    superAdminSync?: {
      username: string;
      action: 'PROMOTED' | 'CREATED' | 'DEMOTED';
      defaultPassword?: string;
    };
  };
  deleteEmployee: (id: string, actor: User) => void;
  importEmployeesBatch: (
    rows: Array<{ nik: string; name: string; section: HrSection; jabatan: string }>,
    actor: User
  ) => { added: number; updated: number; superAdminSynced: number };
  createItemRequest: (req: Omit<ItemRequest, 'id' | 'status'>, actor?: User) => ItemRequest;
  updateItemRequest: (
    reqId: string,
    patch: {
      employeeId?: string;
      requesterNik?: string;
      requesterName: string;
      requesterSection: string;
      requestDate: string;
      note: string;
      rejectionNote?: string;
      items?: ItemRequest['items'];
      reopenToPending?: boolean;
    },
    actor: User
  ) => { ok: boolean; error?: string };
  deleteItemRequest: (reqId: string, actor: User) => { ok: boolean; error?: string };
  updateHrOrgOptions: (
    payload: {
      hrSections: string[];
      hrJobTitles: string[];
      renamedSections?: Record<string, string>;
      renamedJobTitles?: Record<string, string>;
    },
    actor: User
  ) => { ok: boolean; updatedEmployees: number; updatedRequests: number; error?: string };
  processItemRequest: (
    reqId: string,
    approve: boolean,
    actor: User,
    rejectionNote?: string
  ) => { ok: boolean; error?: string };
  setActiveForecastMonth: (month: ForecastMonthKey, actor: User) => void;
  updateForecastRow: (
    rowId: string,
    patch: {
      rmStock?: number | null;
      monthQty?: { month: ForecastMonthKey; qty: number | undefined };
      estPemakaian?: string;
      keterangan?: string;
    },
    actor?: User
  ) => void;
  addForecastRow: (
    input: {
      jenis: string;
      codeItem: string;
      itemName: string;
      itemDescription: string;
      uom: string;
      rmStock: number | null;
      estPemakaian?: string;
      keterangan?: string;
    },
    actor: User
  ) => RollingForecastRow;
  syncForecastStockFromMaster: (actor: User) => number;
  copyForecastMonth: (fromMonth: ForecastMonthKey, toMonth: ForecastMonthKey, actor: User) => number;
  prefillCriticalForecast: (month: ForecastMonthKey, actor: User) => number;
  submitMonthlyForecast: (
    month: ForecastMonthKey,
    note: string,
    actor: User
  ) => RollingForecastSubmission;
  // Request / Daftar Pembelian Obat PKK
  createPkkPurchasePeriod: (
    period: string,
    actor: User,
    options?: { copyFromOrderId?: string; prefillRecommendations?: boolean }
  ) => PkkPurchaseRequest;
  deletePkkPurchasePeriod: (orderId: string, actor: User) => { ok: boolean; error?: string };
  updatePkkPurchaseMeta: (
    orderId: string,
    patch: Partial<
      Pick<
        PkkPurchaseRequest,
        | 'documentNo'
        | 'placeDateText'
        | 'approverName'
        | 'approverTitle'
        | 'doctorName'
        | 'doctorTitle'
        | 'paramedicName'
        | 'paramedicTitle'
        | 'note'
      >
    >,
    actor: User
  ) => void;
  upsertPkkPurchaseRow: (
    orderId: string,
    rowInput: {
      id?: string;
      medicineId?: string;
      codeObat?: string;
      namaBarang: string;
      satuan: string;
      stokAkhir: number;
      requestQty: number;
      keterangan: string;
      lampiranFungsi: string;
      recommendationReason?: PkkRecommendationReason;
    },
    actor: User
  ) => { ok: boolean; error?: string };
  deletePkkPurchaseRow: (orderId: string, rowId: string, actor: User) => void;
  syncPkkPurchaseStockFromMaster: (orderId: string, actor: User) => number;
  applyPkkOrderRecommendations: (
    orderId: string,
    picks: Array<{
      medicineId: string;
      codeObat: string;
      namaBarang: string;
      satuan: string;
      stokAkhir: number;
      requestQty: number;
      keterangan: string;
      lampiranFungsi: string;
      reason: PkkRecommendationReason;
    }>,
    actor: User
  ) => number;
  validatePkkPurchaseOrder: (
    orderId: string,
    status: PkkPurchaseStatus,
    note: string,
    actor: User
  ) => { ok: boolean; error?: string };
  signPkkPurchaseSlot: (
    orderId: string,
    groupId: string,
    slotId: string,
    signatureDataUrl: string,
    actor: User
  ) => { ok: boolean; error?: string; becameFinal?: boolean };
  resetPkkPurchaseSignatures: (
    orderId: string,
    note: string,
    actor: User
  ) => { ok: boolean; error?: string };
  archivePkkPurchaseToDocuments: (
    orderId: string,
    actor: User
  ) => Promise<{ ok: boolean; doc?: SystemDocument; error?: string }>;
  // Arsip & Upload Dokumen Terintegrasi Database
  addDocument: (
    doc: Omit<SystemDocument, 'uploadedByUserId' | 'uploadedByName' | 'uploadedAt' | 'updatedAt'>,
    actor: User
  ) => SystemDocument;
  updateDocument: (
    docId: string,
    patch: Partial<Pick<SystemDocument, 'title' | 'category' | 'period' | 'linkedModule' | 'linkedReportId' | 'notes'>>,
    actor: User
  ) => void;
  deleteDocument: (docId: string, actor: User) => void;
  archiveReportToDocuments: (
    reportId: string,
    actor: User
  ) => Promise<{ ok: boolean; doc?: SystemDocument; error?: string }>;
  archiveRollingForecastToDocuments: (
    month: ForecastMonthKey,
    actor: User,
    note?: string
  ) => Promise<{ ok: boolean; doc?: SystemDocument; error?: string }>;
  syncAllPendingAutoArchives: (
    actor: User,
    options?: { includeDismissed?: boolean }
  ) => Promise<{ reportsArchived: number; forecastsArchived: number }>;
  // Notifications & Audit
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  logAction: (entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) => void;
}

const SupplyHubContext = createContext<SupplyHubContextValue | undefined>(undefined);

function computeStageFromGroups(groups: SignatureGroup[]): WorkflowStage {
  const dilaporkan = groups.find((g) => g.stage === 'DILAPORKAN');
  const dicheck = groups.find((g) => g.stage === 'DICHECK');
  const mengetahui = groups.find((g) => g.stage === 'MENGETAHUI');

  const isGroupDone = (g?: SignatureGroup) =>
    !g || g.slots.length === 0 || g.slots.every((s) => s.status === 'SIGNED');

  if (!isGroupDone(dilaporkan)) return 'DRAFT';
  if (!isGroupDone(dicheck)) return 'DICHECK';
  if (!isGroupDone(mengetahui)) return 'MENGETAHUI';
  return 'FINAL';
}

function buildSignatureGroupsFromTemplate(
  tpl: SignatureTemplate,
  existingGroups?: SignatureGroup[]
): SignatureGroup[] {
  const existingSignedById = new Map<string, SignatureSlot>();
  const existingSignedByStageAndUser = new Map<string, SignatureSlot>();

  if (existingGroups) {
    for (const g of existingGroups) {
      for (const s of g.slots) {
        if (s.status === 'SIGNED') {
          existingSignedById.set(s.id, s);
          existingSignedByStageAndUser.set(`${g.stage}::${s.allowedUserId}`, s);
        }
      }
    }
  }

  return tpl.groups.map((g, gIdx) => ({
    id: g.id,
    label: g.label,
    stage: g.stage,
    order: g.order ?? gIdx + 1,
    slots: g.slots.map((s, sIdx) => {
      const prevById = existingSignedById.get(s.id);
      const prevSigned =
        prevById && prevById.allowedUserId === s.allowedUserId
          ? prevById
          : existingSignedByStageAndUser.get(`${g.stage}::${s.allowedUserId}`);

      if (
        prevSigned &&
        prevSigned.status === 'SIGNED' &&
        prevSigned.allowedUserId === s.allowedUserId
      ) {
        return {
          ...prevSigned,
          id: s.id,
          name: s.name,
          jabatan: s.jabatan,
          allowedUserId: s.allowedUserId,
          order: s.order ?? sIdx + 1,
        };
      }

      return {
        id: s.id,
        name: s.name,
        jabatan: s.jabatan,
        allowedUserId: s.allowedUserId,
        order: s.order ?? sIdx + 1,
        status: 'PENDING' as const,
      };
    }),
  }));
}

function resolveMutationDateForPeriod(period: string, nowIso: string): string {
  if (period && nowIso.startsWith(period)) {
    return nowIso.slice(0, 10);
  }
  const match = /^(\d{4})-(\d{2})$/.exec(period || '');
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const lastDay = new Date(year, month, 0).getDate();
    return `${match[1]}-${match[2]}-${String(lastDay).padStart(2, '0')}`;
  }
  return nowIso.slice(0, 10);
}

function syncInventoriesToDraftReports(
  reports: MonthlyReport[],
  inventories: OverheadInventoryItem[],
  nowIso: string,
  excludeReportId?: string
): MonthlyReport[] {
  return reports.map((rep) => {
    if (rep.id === excludeReportId) return rep;
    if (rep.jenis !== 'INVENTARIS_OVERHEAD' || rep.locked || rep.status !== 'DRAFT') return rep;
    const hasAnySignature = rep.signatureGroups.some((g) =>
      g.slots.some((s) => s.status === 'SIGNED')
    );
    if (hasAnySignature) return rep;

    const prevById = new Map((rep.inventoryRows || []).map((row) => [row.inventoryId, row]));
    const nextRows = inventories.map((inv) =>
      buildInventoryReportRow(inv, rep.period, prevById.get(inv.id), getStoredLanguage())
    );
    const unchanged =
      (rep.inventoryRows || []).length === nextRows.length &&
      nextRows.every((nr, idx) => {
        const pr = rep.inventoryRows?.[idx];
        return (
          pr &&
          pr.inventoryId === nr.inventoryId &&
          pr.kategori === nr.kategori &&
          pr.partId === nr.partId &&
          pr.itemName === nr.itemName &&
          pr.qty === nr.qty &&
          pr.uom === nr.uom &&
          pr.location === nr.location &&
          pr.condition === nr.condition &&
          pr.notes === nr.notes
        );
      });
    if (unchanged) return rep;

    return {
      ...rep,
      inventoryRows: nextRows,
      docHash: computeDocHash(JSON.stringify({ id: rep.documentId, nextRows })),
      updatedAt: nowIso,
    };
  });
}

export const SupplyHubProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { tr } = useLanguage();
  const { toast } = useToast();
  const [store, setStore] = useState<SupplyHubStore>(() => supplyHubRepository.loadStore());
  const storeRef = useRef<SupplyHubStore>(store);
  storeRef.current = store;

  const isSupabaseConnected = Boolean(supplyHubRepository.isRemoteEnabled?.());
  const supabaseHost = SUPABASE_PROJECT_HOST;

  const [syncStatus, setSyncStatus] = useState<SupabaseSyncStatus>({
    state: isSupabaseConnected ? 'synced' : 'idle',
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
  });
  const [lastHealthReport, setLastHealthReport] = useState<DatabaseHealthReport | null>(null);

  const syncChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSyncCountRef = useRef(0);
  const lastLocalWriteAtRef = useRef(0);
  const trRef = useRef(tr);
  trRef.current = tr;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const enqueueRemoteTask = useCallback(
    (task: () => Promise<SyncResult>) => {
      if (!isSupabaseConnected) return;
      pendingSyncCountRef.current += 1;
      setSyncStatus((prev) => ({
        ...prev,
        state: 'syncing',
        pendingCount: pendingSyncCountRef.current,
      }));

      syncChainRef.current = syncChainRef.current
        .then(async () => {
          let result = await task();
          if (!result.ok) {
            // Retry otomatis 1x setelah 1,5 detik jika gangguan jaringan sesaat
            await new Promise((resolve) => setTimeout(resolve, 1500));
            result = await task();
          }

          pendingSyncCountRef.current = Math.max(0, pendingSyncCountRef.current - 1);
          const nowIso = new Date().toISOString();

          if (result.ok) {
            lastLocalWriteAtRef.current = Date.now();
            setSyncStatus({
              state: pendingSyncCountRef.current > 0 ? 'syncing' : 'synced',
              pendingCount: pendingSyncCountRef.current,
              lastSyncedAt: nowIso,
              lastError: null,
            });
          } else {
            const errMsg = result.error || 'Unknown database sync error';
            setSyncStatus((prev) => ({
              state: 'error',
              pendingCount: pendingSyncCountRef.current,
              lastSyncedAt: prev.lastSyncedAt,
              lastError: errMsg,
            }));
            toastRef.current(
              trRef.current(
                'Sinkronisasi otomatis ke database gagal',
                'Automatic database sync failed'
              ),
              'error',
              errMsg
            );
          }
        })
        .catch((err) => {
          pendingSyncCountRef.current = Math.max(0, pendingSyncCountRef.current - 1);
          const errMsg = err instanceof Error ? err.message : 'Unexpected sync error';
          setSyncStatus((prev) => ({
            state: 'error',
            pendingCount: pendingSyncCountRef.current,
            lastSyncedAt: prev.lastSyncedAt,
            lastError: errMsg,
          }));
        });
    },
    [isSupabaseConnected]
  );

  const refreshFromSupabase = useCallback(async (): Promise<boolean> => {
    if (!supplyHubRepository.hydrateFromRemote || !isSupabaseConnected) return false;
    const remoteStore = await supplyHubRepository.hydrateFromRemote();
    if (remoteStore) {
      storeRef.current = remoteStore;
      setStore(remoteStore);
      setSyncStatus((prev) => ({
        ...prev,
        state: pendingSyncCountRef.current > 0 ? 'syncing' : 'synced',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      }));
      return true;
    }
    return false;
  }, [isSupabaseConnected]);

  // Initial hydrate from Supabase
  useEffect(() => {
    if (!supplyHubRepository.hydrateFromRemote || !isSupabaseConnected) return;
    let active = true;
    supplyHubRepository.hydrateFromRemote().then((remoteStore) => {
      if (active && remoteStore && pendingSyncCountRef.current === 0) {
        storeRef.current = remoteStore;
        setStore(remoteStore);
        setSyncStatus((prev) => ({
          ...prev,
          state: 'synced',
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
        }));
      }
    });
    return () => {
      active = false;
    };
  }, [isSupabaseConnected]);

  // Realtime multi-tab / multi-device subscription (debounced, skips self-echoes)
  useEffect(() => {
    if (!supplyHubRepository.subscribeToRemoteChanges || !isSupabaseConnected) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = supplyHubRepository.subscribeToRemoteChanges(() => {
      // Abaikan pantulan perubahan dari sesi lokal sendiri atau saat penulisan sedang berjalan
      if (pendingSyncCountRef.current > 0) return;
      if (Date.now() - lastLocalWriteAtRef.current < 2000) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (pendingSyncCountRef.current === 0 && Date.now() - lastLocalWriteAtRef.current >= 2000) {
          void refreshFromSupabase();
        }
      }, 650);
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [isSupabaseConnected, refreshFromSupabase]);

  // Sinkronisasi instan lintas tab browser (misal: update di Admin langsung terbaca di /pengambilan)
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== 'hr_supplyhub_ajinomoto_v1' || !e.newValue) return;
      if (pendingSyncCountRef.current > 0) return;
      const reloaded = supplyHubRepository.loadStore();
      storeRef.current = reloaded;
      setStore(reloaded);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Segarkan data dari Supabase saat pengguna kembali ke tab aktif (dibatasi minimal 5 detik)
  useEffect(() => {
    if (!isSupabaseConnected) return;
    let lastVisibleRefresh = 0;
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (pendingSyncCountRef.current > 0) return;
      const now = Date.now();
      if (now - lastLocalWriteAtRef.current < 3000) return;
      if (now - lastVisibleRefresh < 5000) return;
      lastVisibleRefresh = now;
      void refreshFromSupabase();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isSupabaseConnected, refreshFromSupabase]);

  // Cegah penutupan tab mendadak tepat saat transaksi penulisan database masih berlangsung
  useEffect(() => {
    if (!isSupabaseConnected) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (pendingSyncCountRef.current > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isSupabaseConnected]);

  const commit = useCallback(
    (updater: (prev: SupplyHubStore) => SupplyHubStore) => {
      const prev = storeRef.current;
      const next = updater(prev);
      if (next === prev) return;
      storeRef.current = next;
      supplyHubRepository.saveStore(next);
      setStore(next);
      if (supplyHubRepository.syncStoreDelta && isSupabaseConnected) {
        enqueueRemoteTask(() => supplyHubRepository.syncStoreDelta!(prev, next));
      }
    },
    [enqueueRemoteTask, isSupabaseConnected]
  );

  const syncAllToSupabase = useCallback(async (): Promise<SyncResult> => {
    if (!supplyHubRepository.pushFullStoreToRemote || !isSupabaseConnected) {
      return {
        ok: false,
        error: trRef.current(
          'Koneksi Supabase belum aktif. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY pada environment.',
          'Supabase connection is not active. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment.'
        ),
      };
    }
    // Tunggu antrean penulisan delta yang sedang berjalan selesai lebih dulu
    await syncChainRef.current;
    const result = await supplyHubRepository.pushFullStoreToRemote(storeRef.current);
    if (result.ok) {
      lastLocalWriteAtRef.current = Date.now();
      const refreshed = supplyHubRepository.loadStore();
      storeRef.current = refreshed;
      setStore(refreshed);
      setSyncStatus({
        state: 'synced',
        pendingCount: pendingSyncCountRef.current,
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
    } else {
      setSyncStatus((prev) => ({
        ...prev,
        state: 'error',
        lastError: result.error || trRef.current('Sinkronisasi gagal', 'Sync failed'),
      }));
    }
    return result;
  }, [isSupabaseConnected]);

  const replaceSupabaseFromLocal = useCallback(async (): Promise<SyncResult> => {
    const fn = supplyHubRepository.replaceFullStoreOnRemote || supplyHubRepository.pushFullStoreToRemote;
    if (!fn || !isSupabaseConnected) {
      return {
        ok: false,
        error: trRef.current(
          'Koneksi Supabase belum aktif. Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY pada environment.',
          'Supabase connection is not active. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment.'
        ),
      };
    }
    await syncChainRef.current;
    const result = await fn.call(supplyHubRepository, storeRef.current);
    if (result.ok) {
      lastLocalWriteAtRef.current = Date.now();
      const refreshed = supplyHubRepository.loadStore();
      storeRef.current = refreshed;
      setStore(refreshed);
      setSyncStatus({
        state: 'synced',
        pendingCount: pendingSyncCountRef.current,
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
    } else {
      setSyncStatus((prev) => ({
        ...prev,
        state: 'error',
        lastError: result.error || trRef.current('Mirror sync gagal', 'Mirror sync failed'),
      }));
    }
    return result;
  }, [isSupabaseConnected]);

  const testSupabaseConnection = useCallback(async (): Promise<DatabaseHealthReport> => {
    if (!supplyHubRepository.testConnection) {
      const offlineReport: DatabaseHealthReport = {
        checkedAt: new Date().toISOString(),
        connected: false,
        projectHost: '',
        latencyMs: 0,
        canWrite: false,
        writeError: trRef.current(
          'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum dikonfigurasi.',
          'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY is not configured.'
        ),
        tables: [],
        buckets: [],
        summary: { tablesOk: 0, tablesTotal: 22, bucketsOk: 0, bucketsTotal: 2 },
      };
      setLastHealthReport(offlineReport);
      return offlineReport;
    }
    const report = await supplyHubRepository.testConnection(storeRef.current);
    setLastHealthReport(report);
    if (report.connected && report.canWrite && report.summary.tablesOk === report.summary.tablesTotal) {
      setSyncStatus((prev) => ({
        ...prev,
        state: pendingSyncCountRef.current > 0 ? 'syncing' : 'synced',
        lastSyncedAt: report.checkedAt,
        lastError: null,
      }));
    } else if (!report.connected || !report.canWrite) {
      setSyncStatus((prev) => ({
        ...prev,
        state: 'error',
        lastError: report.writeError || 'Database health check failed',
      }));
    }
    return report;
  }, []);

  const makeAudit = (entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry => ({
    ...entry,
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
  });

  const logAction = useCallback(
    (entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) => {
      commit((prev) => ({
        ...prev,
        auditLogs: [makeAudit(entry), ...prev.auditLogs].slice(0, 500),
      }));
    },
    [commit]
  );

  const resetDemoData = useCallback(
    (actor?: User) => {
      const fresh = supplyHubRepository.resetDemoData();
      if (actor) {
        fresh.auditLogs = [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'RESET',
            objectType: 'Sistem',
            objectLabel: 'Reset Data Demo',
          }),
          ...fresh.auditLogs,
        ];
        supplyHubRepository.saveStore(fresh);
      }
      storeRef.current = fresh;
      setStore(fresh);
      if (isSupabaseConnected) {
        const remotePush =
          supplyHubRepository.replaceFullStoreOnRemote || supplyHubRepository.pushFullStoreToRemote;
        if (remotePush) {
          enqueueRemoteTask(() => remotePush.call(supplyHubRepository, fresh));
        }
      }
    },
    [enqueueRemoteTask, isSupabaseConnected]
  );

  const exportBackupJson = useCallback(() => {
    return JSON.stringify(storeRef.current, null, 2);
  }, []);

  const importBackupJson = useCallback(
    (raw: string, actor: User) => {
      const imported = supplyHubRepository.importJson(raw);
      imported.auditLogs = [
        makeAudit({
          userId: actor.id,
          userName: actor.name,
          userRole: actor.role,
          action: 'IMPORT',
          objectType: 'Backup JSON',
          objectLabel: 'Restore Data Sistem',
        }),
        ...imported.auditLogs,
      ];
      supplyHubRepository.saveStore(imported);
      storeRef.current = imported;
      setStore(imported);
      if (isSupabaseConnected) {
        const remotePush =
          supplyHubRepository.replaceFullStoreOnRemote || supplyHubRepository.pushFullStoreToRemote;
        if (remotePush) {
          enqueueRemoteTask(() => remotePush.call(supplyHubRepository, imported));
        }
      }
    },
    [enqueueRemoteTask, isSupabaseConnected]
  );

  const upsertUser = useCallback(
    (
      user: User,
      actor: User,
      options?: { syncReorg?: boolean }
    ): { ok: boolean; error?: string } => {
      const normUsername = user.username.trim().toLowerCase();
      const normEmail = user.email.trim().toLowerCase();
      if (!normUsername || !user.name.trim()) {
        return {
          ok: false,
          error: trRef.current(
            'Nama lengkap dan username wajib diisi.',
            'Full name and username are required.'
          ),
        };
      }

      const duplicateUsername = store.users.find(
        (u) => u.id !== user.id && u.username.toLowerCase() === normUsername
      );
      if (duplicateUsername) {
        return {
          ok: false,
          error: trRef.current(
            `Username "${user.username}" sudah digunakan oleh ${duplicateUsername.name}.`,
            `Username "${user.username}" is already used by ${duplicateUsername.name}.`
          ),
        };
      }

      const duplicateEmail = store.users.find(
        (u) => u.id !== user.id && u.email.toLowerCase() === normEmail
      );
      if (duplicateEmail) {
        return {
          ok: false,
          error: trRef.current(
            `Email "${user.email}" sudah digunakan oleh ${duplicateEmail.name}.`,
            `Email "${user.email}" is already used by ${duplicateEmail.name}.`
          ),
        };
      }

      const existing = store.users.find((u) => u.id === user.id);
      if (existing && existing.role === 'SUPER_ADMIN' && (!user.active || user.role !== 'SUPER_ADMIN')) {
        const otherActiveSuperAdmins = store.users.filter(
          (u) => u.id !== existing.id && u.role === 'SUPER_ADMIN' && u.active
        );
        if (otherActiveSuperAdmins.length === 0) {
          return {
            ok: false,
            error: trRef.current(
              'Minimal harus ada 1 akun Super Admin yang aktif di sistem.',
              'At least 1 active Super Admin account must remain in the system.'
            ),
          };
        }
      }

      const shouldSyncReorg = Boolean(existing && (options?.syncReorg ?? true));
      const cleanUser: User = {
        ...user,
        username: user.username.trim(),
        email: user.email.trim(),
        name: user.name.trim(),
        jabatan: user.jabatan.trim(),
        seksi: user.seksi.trim(),
        avatarInitials: (user.avatarInitials || user.name.slice(0, 2)).trim().toUpperCase().slice(0, 2),
      };

      commit((prev) => {
        const exists = prev.users.some((u) => u.id === cleanUser.id);
        const users = exists
          ? prev.users.map((u) => (u.id === cleanUser.id ? cleanUser : u))
          : [...prev.users, cleanUser];

        let templates = prev.templates;
        let reports = prev.reports;

        if (shouldSyncReorg) {
          templates = prev.templates.map((tpl) => ({
            ...tpl,
            groups: tpl.groups.map((grp) => ({
              ...grp,
              slots: grp.slots.map((slot) =>
                slot.allowedUserId === cleanUser.id
                  ? { ...slot, name: cleanUser.name, jabatan: cleanUser.jabatan }
                  : slot
              ),
            })),
          }));

          reports = prev.reports.map((rep) => {
            if (rep.locked) return rep;
            let touched = false;
            const nextGroups = rep.signatureGroups.map((grp) => ({
              ...grp,
              slots: grp.slots.map((slot) => {
                if (slot.allowedUserId === cleanUser.id && slot.status === 'PENDING') {
                  touched = true;
                  return { ...slot, name: cleanUser.name, jabatan: cleanUser.jabatan };
                }
                return slot;
              }),
            }));
            return touched
              ? { ...rep, signatureGroups: nextGroups, updatedAt: new Date().toISOString() }
              : rep;
          });
        }

        return {
          ...prev,
          users,
          templates,
          reports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: exists ? 'UPDATE' : 'CREATE',
              objectType: shouldSyncReorg ? 'Pengguna & Re-organisasi' : 'Pengguna',
              objectLabel: `${cleanUser.name} (${cleanUser.username})`,
              oldValue: existing ? `${existing.name} · ${existing.jabatan} · ${existing.seksi} (${existing.role})` : undefined,
              newValue: `${cleanUser.name} · ${cleanUser.jabatan} · ${cleanUser.seksi} (${cleanUser.role})`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { ok: true };
    },
    [commit, store.users]
  );

  const reassignUserSlots = useCallback(
    (
      fromUserId: string,
      toUserId: string,
      deactivateOutgoing: boolean,
      actor: User
    ): { ok: boolean; updatedTemplates: number; updatedReports: number; error?: string } => {
      if (fromUserId === toUserId) {
        return {
          ok: false,
          updatedTemplates: 0,
          updatedReports: 0,
          error: trRef.current(
            'Akun asal dan akun pengganti harus berbeda.',
            'Source and replacement accounts must be different.'
          ),
        };
      }
      const fromUser = store.users.find((u) => u.id === fromUserId);
      const toUser = store.users.find((u) => u.id === toUserId);
      if (!fromUser || !toUser) {
        return {
          ok: false,
          updatedTemplates: 0,
          updatedReports: 0,
          error: trRef.current('Akun tidak ditemukan.', 'Account not found.'),
        };
      }
      if (!toUser.active) {
        return {
          ok: false,
          updatedTemplates: 0,
          updatedReports: 0,
          error: trRef.current(
            'Akun pengganti harus berstatus Aktif.',
            'Replacement account must be Active.'
          ),
        };
      }
      if (deactivateOutgoing && fromUser.id === actor.id) {
        return {
          ok: false,
          updatedTemplates: 0,
          updatedReports: 0,
          error: trRef.current(
            'Tidak dapat menonaktifkan akun yang sedang Anda gunakan.',
            'Cannot deactivate your currently signed-in account.'
          ),
        };
      }

      let updatedTemplates = 0;
      let updatedReports = 0;

      store.templates.forEach((tpl) => {
        if (tpl.groups.some((g) => g.slots.some((s) => s.allowedUserId === fromUserId))) {
          updatedTemplates += 1;
        }
      });
      store.reports.forEach((rep) => {
        if (
          !rep.locked &&
          rep.signatureGroups.some((g) =>
            g.slots.some((s) => s.allowedUserId === fromUserId && s.status === 'PENDING')
          )
        ) {
          updatedReports += 1;
        }
      });

      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        users: deactivateOutgoing
          ? prev.users.map((u) => (u.id === fromUserId ? { ...u, active: false } : u))
          : prev.users,
        templates: prev.templates.map((tpl) => ({
          ...tpl,
          groups: tpl.groups.map((grp) => ({
            ...grp,
            slots: grp.slots.map((slot) =>
              slot.allowedUserId === fromUserId
                ? {
                    ...slot,
                    allowedUserId: toUser.id,
                    name: toUser.name,
                    jabatan: toUser.jabatan,
                  }
                : slot
            ),
          })),
        })),
        reports: prev.reports.map((rep) => {
          if (rep.locked) return rep;
          let touched = false;
          const nextGroups = rep.signatureGroups.map((grp) => ({
            ...grp,
            slots: grp.slots.map((slot) => {
              if (slot.allowedUserId === fromUserId && slot.status === 'PENDING') {
                touched = true;
                return {
                  ...slot,
                  allowedUserId: toUser.id,
                  name: toUser.name,
                  jabatan: toUser.jabatan,
                };
              }
              return slot;
            }),
          }));
          return touched ? { ...rep, signatureGroups: nextGroups, updatedAt: now } : rep;
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Serah Terima Jabatan (Re-organisasi)',
            objectLabel: `${fromUser.name} → ${toUser.name}`,
            oldValue: `${fromUser.name} (${fromUser.jabatan})`,
            newValue: `${toUser.name} (${toUser.jabatan}) · ${updatedTemplates} template, ${updatedReports} draft`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true, updatedTemplates, updatedReports };
    },
    [commit, store.reports, store.templates, store.users]
  );

  const deleteUser = useCallback(
    (userId: string, actor: User): { ok: boolean; error?: string } => {
      if (userId === actor.id) {
        return {
          ok: false,
          error: trRef.current(
            'Anda tidak dapat menghapus akun yang sedang digunakan untuk login.',
            'You cannot delete the account currently signed in.'
          ),
        };
      }
      const target = store.users.find((u) => u.id === userId);
      if (!target) {
        return { ok: false, error: trRef.current('Akun tidak ditemukan.', 'Account not found.') };
      }
      if (target.role === 'SUPER_ADMIN') {
        const remainingSuper = store.users.filter(
          (u) => u.id !== userId && u.role === 'SUPER_ADMIN' && u.active
        );
        if (remainingSuper.length === 0) {
          return {
            ok: false,
            error: trRef.current(
              'Tidak dapat menghapus satu-satunya akun Super Admin aktif.',
              'Cannot delete the only active Super Admin account.'
            ),
          };
        }
      }
      const usedInTemplate = store.templates.some((t) =>
        t.groups.some((g) => g.slots.some((s) => s.allowedUserId === userId))
      );
      if (usedInTemplate) {
        return {
          ok: false,
          error: trRef.current(
            'Akun masih terdaftar pada Template Tanda Tangan. Gunakan fitur "Serah Terima Jabatan" terlebih dahulu atau nonaktifkan akun.',
            'Account is still assigned to Signature Templates. Use "Handover Position" first or deactivate the account.'
          ),
        };
      }

      commit((prev) => ({
        ...prev,
        users: prev.users.filter((u) => u.id !== userId),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Pengguna',
            objectLabel: `${target.name} (${target.username})`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true };
    },
    [commit, store.templates, store.users]
  );

  const updateUserSavedSignature = useCallback(
    (userId: string, dataUrl: string, actor: User) => {
      const normalized = dataUrl || undefined;
      const targetUser = storeRef.current.users.find((u) => u.id === userId);
      const targetLabel = targetUser ? targetUser.name : actor.name;

      // Apply immediately so subsequent signature modals for this person see the updated signature right away
      commit((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === userId ? { ...u, savedSignatureDataUrl: normalized } : u
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Tanda Tangan Profil',
            objectLabel: targetLabel,
            newValue:
              actor.id !== userId
                ? `Diperbarui oleh ${actor.name} untuk ${targetLabel}`
                : undefined,
          }),
          ...prev.auditLogs,
        ],
      }));

      // If connected to Supabase Storage, upload in background and replace base64 with public URL without duplicate audit entry
      if (normalized && normalized.startsWith('data:') && isSupabaseConnected) {
        void uploadDataUrlToStorage(normalized, 'signatures', userId).then((uploadedUrl) => {
          if (!uploadedUrl || uploadedUrl === normalized) return;
          commit((prev) => ({
            ...prev,
            users: prev.users.map((u) =>
              u.id === userId && u.savedSignatureDataUrl === normalized
                ? { ...u, savedSignatureDataUrl: uploadedUrl }
                : u
            ),
          }));
        });
      }
    },
    [commit, isSupabaseConnected]
  );

  const updateMasterData = useCallback(
    (next: MasterData, actor: User) => {
      commit((prev) => ({
        ...prev,
        masterData: next,
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Master Data',
            objectLabel: 'Kategori / UOM / Lokasi',
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const updateSettings = useCallback(
    (next: CompanySettings, actor: User) => {
      commit((prev) => ({
        ...prev,
        settings: next,
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Pengaturan',
            objectLabel: 'Kop Dokumen & Petunjuk',
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const upsertItem = useCallback(
    (
      itemInput: Omit<SupplyItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      actor: User
    ): SupplyItem => {
      const now = new Date().toISOString();
      const existing = itemInput.id ? store.items.find((i) => i.id === itemInput.id) : undefined;
      const saved: SupplyItem = existing
        ? { ...existing, ...itemInput, id: existing.id, updatedAt: now }
        : {
            ...itemInput,
            id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            createdAt: now,
            updatedAt: now,
          };

      commit((prev) => {
        const nextItems = existing
          ? prev.items.map((i) => (i.id === saved.id ? saved : i))
          : [saved, ...prev.items];

        // Automatically propagate Master Item changes (minStock, location, kategori, codeItem, itemName, uom)
        // into all DRAFT reports of the same supply type (FINAL / signed reports stay immutable snapshots)
        const nextReports = prev.reports.map((r) => {
          if (r.locked || r.status !== 'DRAFT' || !r.checkRows || r.jenis !== saved.jenis) {
            return r;
          }
          let changed = false;
          let foundInReport = false;
          const nextRows = r.checkRows.map((row) => {
            const isMatch =
              row.itemId === saved.id ||
              (saved.codeItem &&
                row.codeItem &&
                row.codeItem.trim().toLowerCase() === saved.codeItem.trim().toLowerCase());
            if (!isMatch) return row;
            foundInReport = true;
            if (
              row.minStock !== saved.minStock ||
              row.location !== saved.location ||
              row.kategori !== saved.kategori ||
              row.codeItem !== saved.codeItem ||
              row.itemName !== saved.itemName ||
              row.uom !== saved.uom
            ) {
              changed = true;
              const updatedRow: ReportCheckRow = {
                ...row,
                itemId: saved.id,
                kategori: saved.kategori,
                codeItem: saved.codeItem,
                itemName: saved.itemName,
                uom: saved.uom,
                minStock: saved.minStock,
                location: saved.location,
              };
              if (!row.notesManual && isLegacyOrEmptyRemark(row.notes)) {
                updatedRow.notes = computeAutoCheckRowRemark(updatedRow).text;
                updatedRow.notesManual = false;
              }
              return updatedRow;
            }
            return row;
          });

          // If this is a newly created active item not yet in the DRAFT report, include it automatically
          if (!existing && !saved.archived && !foundInReport) {
            changed = true;
            const draftRow: ReportCheckRow = {
              itemId: saved.id,
              kategori: saved.kategori,
              codeItem: saved.codeItem,
              itemName: saved.itemName,
              uom: saved.uom,
              stokAwal: saved.currentStock,
              terima: 0,
              pakai: 0,
              stockAkhir: saved.currentStock,
              minStock: saved.minStock,
              location: saved.location,
              notes: saved.notes,
            };
            const hasCustomMasterNote = !isLegacyOrEmptyRemark(saved.notes);
            draftRow.notes = hasCustomMasterNote ? saved.notes : computeAutoCheckRowRemark(draftRow).text;
            draftRow.notesManual = hasCustomMasterNote;
            nextRows.push(draftRow);
          }

          if (!changed) return r;
          return {
            ...r,
            checkRows: nextRows,
            docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
            updatedAt: now,
          };
        });

        return {
          ...prev,
          items: nextItems,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: existing ? 'UPDATE' : 'CREATE',
              objectType: 'Master Item',
              objectLabel: `${saved.codeItem || '-'} ${saved.itemName}`,
              oldValue: existing ? `Stok: ${existing.currentStock}, Min: ${existing.minStock}` : undefined,
              newValue: `Stok: ${saved.currentStock}, Min: ${saved.minStock}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });
      return saved;
    },
    [commit, store.items]
  );

  const bulkUpdateItems = useCallback(
    (ids: string[], patch: Partial<Pick<SupplyItem, 'location' | 'minStock'>>, actor: User) => {
      const now = new Date().toISOString();
      const idSet = new Set(ids);
      commit((prev) => ({
        ...prev,
        items: prev.items.map((i) => (idSet.has(i.id) ? { ...i, ...patch, updatedAt: now } : i)),
        // Propagate bulk minStock / location updates to DRAFT reports
        reports: prev.reports.map((r) => {
          if (r.locked || r.status !== 'DRAFT' || !r.checkRows) return r;
          let changed = false;
          const nextRows = r.checkRows.map((row) => {
            if (!idSet.has(row.itemId)) return row;
            changed = true;
            const updatedRow: ReportCheckRow = {
              ...row,
              ...(patch.minStock !== undefined ? { minStock: patch.minStock } : {}),
              ...(patch.location !== undefined ? { location: patch.location } : {}),
            };
            if (!row.notesManual && isLegacyOrEmptyRemark(row.notes)) {
              updatedRow.notes = computeAutoCheckRowRemark(updatedRow, getStoredLanguage()).text;
              updatedRow.notesManual = false;
            }
            return updatedRow;
          });
          if (!changed) return r;
          return {
            ...r,
            checkRows: nextRows,
            docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
            updatedAt: now,
          };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Edit Massal Item',
            objectLabel: `${ids.length} item`,
            newValue: JSON.stringify(patch),
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const toggleArchiveItem = useCallback(
    (id: string, archived: boolean, actor: User) => {
      const target = store.items.find((i) => i.id === id);
      commit((prev) => ({
        ...prev,
        items: prev.items.map((i) =>
          i.id === id ? { ...i, archived, updatedAt: new Date().toISOString() } : i
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: archived ? 'ARCHIVE' : 'RESTORE',
            objectType: 'Master Item',
            objectLabel: target ? target.itemName : id,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit, store.items]
  );

  const duplicateItem = useCallback(
    (id: string, actor: User): SupplyItem | null => {
      const src = store.items.find((i) => i.id === id);
      if (!src) return null;
      return upsertItem(
        {
          ...src,
          id: undefined,
          itemName: `${src.itemName} (Salinan)`,
          codeItem: src.codeItem ? `${src.codeItem}-COPY` : '',
        },
        actor
      );
    },
    [store.items, upsertItem]
  );

  const importItemsBatch = useCallback(
    (rows: Array<Omit<SupplyItem, 'id' | 'createdAt' | 'updatedAt' | 'archived'>>, actor: User) => {
      const now = new Date().toISOString();
      const created: SupplyItem[] = rows.map((r, i) => ({
        ...r,
        id: `item-imp-${Date.now()}-${i}`,
        archived: false,
        createdAt: now,
        updatedAt: now,
      }));
      commit((prev) => ({
        ...prev,
        items: [...created, ...prev.items],
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'IMPORT',
            objectType: 'Master Item (Excel)',
            objectLabel: `${created.length} item diimpor`,
          }),
          ...prev.auditLogs,
        ],
      }));
      return created.length;
    },
    [commit]
  );

  const getRecommendedMinStock = useCallback(
    (itemId: string): number => {
      const pakaiTxs = store.transactions.filter(
        (t) => t.itemId === itemId && t.type === 'PAKAI'
      );
      if (pakaiTxs.length === 0) {
        const item = store.items.find((i) => i.id === itemId);
        return item ? Math.max(1, item.minStock) : 1;
      }
      const periods = new Set(pakaiTxs.map((t) => t.period));
      const totalPakai = pakaiTxs.reduce((sum, t) => sum + t.qty, 0);
      const avgMonthly = totalPakai / Math.max(1, periods.size);
      return Math.max(1, Math.ceil(avgMonthly * 1.2));
    },
    [store.items, store.transactions]
  );

  const recordTransactions = useCallback(
    (
      entries: Array<{ itemId: string; type: 'TERIMA' | 'PAKAI'; qty: number; date: string; note: string }>,
      actor: User
    ): { ok: boolean; error?: string } => {
      if (entries.length === 0) {
        return { ok: false, error: trRef.current('Belum ada item yang dipilih.', 'No items selected.') };
      }

      // Simulate net stock per item to validate PAKAI doesn't exceed stock
      const stockMap = new Map<string, number>();
      store.items.forEach((i) => stockMap.set(i.id, i.currentStock));

      for (const e of entries) {
        if (e.qty <= 0) {
          return {
            ok: false,
            error: trRef.current(
              'Jumlah transaksi harus lebih dari 0.',
              'Transaction quantity must be greater than 0.'
            ),
          };
        }
        const curr = stockMap.get(e.itemId) ?? 0;
        const item = store.items.find((i) => i.id === e.itemId);
        if (!item) {
          return { ok: false, error: trRef.current('Item tidak ditemukan.', 'Item not found.') };
        }
        if (e.type === 'PAKAI') {
          if (curr < e.qty) {
            return {
              ok: false,
              error: trRef.current(
                `Stok "${item.itemName}" tidak mencukupi (tersedia ${curr} ${item.uom}, diminta ${e.qty} ${item.uom}).`,
                `Insufficient stock for "${item.itemName}" (available ${curr} ${item.uom}, requested ${e.qty} ${item.uom}).`
              ),
            };
          }
          stockMap.set(e.itemId, curr - e.qty);
        } else {
          stockMap.set(e.itemId, curr + e.qty);
        }
      }

      const now = new Date().toISOString();
      const newTxs: StockTransaction[] = entries.map((e, idx) => {
        const item = store.items.find((i) => i.id === e.itemId)!;
        return {
          id: `tx-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          itemId: item.id,
          jenis: item.jenis,
          codeItem: item.codeItem,
          itemName: item.itemName,
          uom: item.uom,
          type: e.type,
          qty: e.qty,
          date: e.date,
          period: e.date.slice(0, 7),
          recordedByUserId: actor.id,
          recordedByName: actor.name,
          note: e.note || (e.type === 'TERIMA' ? 'Penerimaan barang' : 'Pemakaian operasional'),
          createdAt: now,
        };
      });

      commit((prev) => {
        const updatedItems = prev.items.map((item) => {
          const nextQty = stockMap.get(item.id);
          return nextQty !== undefined && nextQty !== item.currentStock
            ? { ...item, currentStock: nextQty, updatedAt: now }
            : item;
        });

        const criticalNotifs: AppNotification[] = [];
        for (const item of updatedItems) {
          const oldItem = prev.items.find((x) => x.id === item.id);
          if (
            oldItem &&
            oldItem.currentStock > item.minStock &&
            item.currentStock <= item.minStock
          ) {
            criticalNotifs.push({
              id: `notif-crit-${Date.now()}-${item.id}`,
              title: trRef.current('Stok Mencapai Batas Minimum', 'Stock Reached Minimum Level'),
              message: trRef.current(
                `${item.itemName} tersisa ${item.currentStock} ${item.uom} (Min: ${item.minStock}).`,
                `${item.itemName} has ${item.currentStock} ${item.uom} remaining (Min: ${item.minStock}).`
              ),
              type: 'STOK_KRITIS',
              targetRoles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER'],
              linkTo: '/app/requests',
              read: false,
              createdAt: now,
            });
          }
        }

        return {
          ...prev,
          items: updatedItems,
          transactions: [...newTxs, ...prev.transactions],
          notifications: [...criticalNotifs, ...prev.notifications],
          auditLogs: [
            ...newTxs.map((t) =>
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'CREATE',
                objectType: `Transaksi ${t.type}`,
                objectLabel: `${t.itemName} (${t.qty} ${t.uom})`,
                newValue: t.note,
              })
            ),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit, store.items]
  );

  const getStockTxSignedDelta = (type: StockTransaction['type'], qty: number): number => {
    if (type === 'TERIMA') return Math.abs(qty);
    if (type === 'PAKAI') return -Math.abs(qty);
    return qty;
  };

  const syncDraftSupplyReportsForPeriods = (
    reports: MonthlyReport[],
    allTransactions: StockTransaction[],
    affectedPeriods: Set<string>,
    affectedItemId: string,
    nowIso: string
  ): MonthlyReport[] => {
    return reports.map((rep) => {
      if (
        rep.locked ||
        rep.status !== 'DRAFT' ||
        (rep.jenis !== 'OFFICE_SUPPLIES' && rep.jenis !== 'OVERHEAD_GOODS') ||
        !rep.checkRows ||
        !affectedPeriods.has(rep.period)
      ) {
        return rep;
      }
      let touched = false;
      const nextRows = rep.checkRows.map((row) => {
        if (row.itemId !== affectedItemId) return row;
        touched = true;
        const itemPeriodTxs = allTransactions.filter(
          (t) => t.itemId === row.itemId && t.period === rep.period
        );
        const terima = itemPeriodTxs
          .filter((t) => t.type === 'TERIMA')
          .reduce((s, t) => s + Math.abs(t.qty), 0);
        const pakai = itemPeriodTxs
          .filter((t) => t.type === 'PAKAI')
          .reduce((s, t) => s + Math.abs(t.qty), 0);
        const adj = itemPeriodTxs
          .filter((t) => t.type === 'OPNAME_ADJ')
          .reduce((s, t) => s + t.qty, 0);
        const stockAkhir = Math.max(0, row.stokAwal + terima - pakai + adj);
        const updatedRow: ReportCheckRow = {
          ...row,
          terima,
          pakai,
          stockAkhir,
        };
        if (!row.notesManual) {
          updatedRow.notes = computeAutoCheckRowRemark(updatedRow, getStoredLanguage()).text;
        }
        return updatedRow;
      });
      if (!touched) return rep;
      return {
        ...rep,
        checkRows: nextRows,
        docHash: computeDocHash(JSON.stringify({ id: rep.documentId, nextRows })),
        updatedAt: nowIso,
      };
    });
  };

  const updateStockTransaction = useCallback(
    (
      txId: string,
      updates: { type: 'TERIMA' | 'PAKAI' | 'OPNAME_ADJ'; qty: number; date: string; note: string },
      actor: User
    ): { ok: boolean; error?: string } => {
      const existing = storeRef.current.transactions.find((t) => t.id === txId);
      if (!existing) {
        return {
          ok: false,
          error: trRef.current('Catatan transaksi tidak ditemukan.', 'Transaction record not found.'),
        };
      }

      const cleanQty = Math.round(Number(updates.qty) || 0);
      if (updates.type !== 'OPNAME_ADJ' && cleanQty <= 0) {
        return {
          ok: false,
          error: trRef.current(
            'Jumlah transaksi harus lebih dari 0.',
            'Transaction quantity must be greater than 0.'
          ),
        };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(updates.date)) {
        return {
          ok: false,
          error: trRef.current('Format tanggal tidak valid.', 'Invalid date format.'),
        };
      }

      const item = storeRef.current.items.find((i) => i.id === existing.itemId);
      const oldDelta = getStockTxSignedDelta(existing.type, existing.qty);
      const newDelta = getStockTxSignedDelta(updates.type, cleanQty);
      const stockDiff = newDelta - oldDelta;

      if (item && item.currentStock + stockDiff < 0) {
        return {
          ok: false,
          error: trRef.current(
            `Perubahan membuat stok "${item.itemName}" menjadi negatif (stok saat ini ${item.currentStock} ${item.uom}).`,
            `Change would make "${item.itemName}" stock negative (current stock ${item.currentStock} ${item.uom}).`
          ),
        };
      }

      const now = new Date().toISOString();
      const newPeriod = updates.date.slice(0, 7);

      commit((prev) => {
        const nextTxs = prev.transactions.map((t) =>
          t.id === txId
            ? {
                ...t,
                type: updates.type,
                qty: updates.type === 'OPNAME_ADJ' ? cleanQty : Math.abs(cleanQty),
                date: updates.date,
                period: newPeriod,
                note: updates.note.trim(),
              }
            : t
        );
        const nextItems = prev.items.map((i) =>
          i.id === existing.itemId
            ? { ...i, currentStock: Math.max(0, i.currentStock + stockDiff), updatedAt: now }
            : i
        );
        const affectedPeriods = new Set([existing.period, newPeriod]);
        const nextReports = syncDraftSupplyReportsForPeriods(
          prev.reports,
          nextTxs,
          affectedPeriods,
          existing.itemId,
          now
        );
        return {
          ...prev,
          items: nextItems,
          transactions: nextTxs,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Buku Log Transaksi',
              objectLabel: `${existing.itemName} (${existing.type} ${existing.qty} -> ${updates.type} ${cleanQty})`,
              oldValue: `${existing.date} · ${existing.note}`,
              newValue: `${updates.date} · ${updates.note.trim()}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const deleteStockTransaction = useCallback(
    (txId: string, actor: User): { ok: boolean; error?: string } => {
      const existing = storeRef.current.transactions.find((t) => t.id === txId);
      if (!existing) {
        return {
          ok: false,
          error: trRef.current('Catatan transaksi tidak ditemukan.', 'Transaction record not found.'),
        };
      }

      const oldDelta = getStockTxSignedDelta(existing.type, existing.qty);
      const item = storeRef.current.items.find((i) => i.id === existing.itemId);
      if (item && item.currentStock - oldDelta < 0) {
        return {
          ok: false,
          error: trRef.current(
            `Tidak dapat menghapus transaksi masuk ini karena stok "${item.itemName}" saat ini (${item.currentStock} ${item.uom}) lebih kecil dari jumlah yang akan dibatalkan (${existing.qty} ${item.uom}).`,
            `Cannot delete this incoming transaction because current stock for "${item.itemName}" (${item.currentStock} ${item.uom}) is less than the reversal amount (${existing.qty} ${item.uom}).`
          ),
        };
      }

      const now = new Date().toISOString();
      commit((prev) => {
        const nextTxs = prev.transactions.filter((t) => t.id !== txId);
        const nextItems = prev.items.map((i) =>
          i.id === existing.itemId
            ? { ...i, currentStock: Math.max(0, i.currentStock - oldDelta), updatedAt: now }
            : i
        );
        const nextReports = syncDraftSupplyReportsForPeriods(
          prev.reports,
          nextTxs,
          new Set([existing.period]),
          existing.itemId,
          now
        );
        return {
          ...prev,
          items: nextItems,
          transactions: nextTxs,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'DELETE',
              objectType: 'Buku Log Transaksi',
              objectLabel: `${existing.itemName} (${existing.type} ${existing.qty} ${existing.uom})`,
              oldValue: `${existing.date} · ${existing.note}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  // ============================================================================
  // OBAT PKK (Pelayanan Kesehatan Kerja) — Master Obat & Transaksi Harian
  // ============================================================================
  const upsertPkkMedicine = useCallback(
    (
      medInput: Omit<PkkMedicineItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      actor: User
    ): PkkMedicineItem => {
      const now = new Date().toISOString();
      const existing = medInput.id
        ? (storeRef.current.pkkMedicines || []).find((m) => m.id === medInput.id)
        : undefined;
      const normEd = normalizePkkExpiredDate(medInput.expiredDate);
      const saved: PkkMedicineItem = existing
        ? {
            ...existing,
            ...medInput,
            id: existing.id,
            codeObat: medInput.codeObat.trim().toUpperCase(),
            namaObat: medInput.namaObat.trim(),
            expiredDate: normEd,
            expiredLabel: formatPkkExpiredLabel(normEd, 'id'),
            uom: medInput.uom.trim().toUpperCase() || 'PCS',
            minStock: Math.max(0, Math.round(Number(medInput.minStock) || 0)),
            currentStock: Math.max(0, Math.round(Number(medInput.currentStock) || 0)),
            location: medInput.location.trim() || 'Klinik PKK',
            updatedAt: now,
          }
        : {
            ...medInput,
            id: `pkk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            codeObat: medInput.codeObat.trim().toUpperCase(),
            namaObat: medInput.namaObat.trim(),
            expiredDate: normEd,
            expiredLabel: formatPkkExpiredLabel(normEd, 'id'),
            uom: medInput.uom.trim().toUpperCase() || 'PCS',
            minStock: Math.max(0, Math.round(Number(medInput.minStock) || 0)),
            currentStock: Math.max(0, Math.round(Number(medInput.currentStock) || 0)),
            location: medInput.location.trim() || 'Klinik PKK',
            sortOrder: (storeRef.current.pkkMedicines || []).length + 1,
            createdAt: now,
            updatedAt: now,
          };

      commit((prev) => {
        const list = prev.pkkMedicines || [];
        const nextMedicines = existing
          ? list.map((m) => (m.id === saved.id ? saved : m))
          : [saved, ...list];

        // Propagate metadata changes to unlocked DRAFT OBAT_PKK reports
        const nextReports = prev.reports.map((r) => {
          if (r.locked || r.status !== 'DRAFT' || r.jenis !== 'OBAT_PKK' || !r.pkkRows) {
            return r;
          }
          let touched = false;
          const nextRows = r.pkkRows.map((row) => {
            if (row.medicineId !== saved.id) return row;
            touched = true;
            return recalculatePkkReportRow({
              ...row,
              codeObat: saved.codeObat,
              namaObat: saved.namaObat,
              expiredDate: saved.expiredDate,
              expiredLabel: saved.expiredLabel || formatPkkExpiredLabel(saved.expiredDate, 'id'),
              uom: saved.uom,
              isNearExpiredSection: isPkkNearOrExpired(saved.expiredDate, r.period),
            });
          });
          return touched
            ? {
                ...r,
                pkkRows: nextRows,
                docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
                updatedAt: now,
              }
            : r;
        });

        return {
          ...prev,
          pkkMedicines: nextMedicines,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: existing ? 'UPDATE' : 'CREATE',
              objectType: 'Master Obat PKK',
              objectLabel: `${saved.codeObat} — ${saved.namaObat}`,
              newValue: `Stok: ${saved.currentStock} ${saved.uom} · ED: ${saved.expiredLabel || '-'}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return saved;
    },
    [commit]
  );

  const toggleArchivePkkMedicine = useCallback(
    (id: string, archived: boolean, actor: User) => {
      const target = (storeRef.current.pkkMedicines || []).find((m) => m.id === id);
      if (!target) return;
      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        pkkMedicines: (prev.pkkMedicines || []).map((m) =>
          m.id === id ? { ...m, archived, updatedAt: now } : m
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: archived ? 'ARCHIVE' : 'RESTORE',
            objectType: 'Master Obat PKK',
            objectLabel: `${target.codeObat} — ${target.namaObat}`,
          }),
          ...prev.auditLogs,
        ].slice(0, 500),
      }));
    },
    [commit]
  );

  const deletePkkMedicine = useCallback(
    (id: string, actor: User): { ok: boolean; error?: string } => {
      const target = (storeRef.current.pkkMedicines || []).find((m) => m.id === id);
      if (!target) {
        return {
          ok: false,
          error: trRef.current('Data obat PKK tidak ditemukan.', 'PKK medicine record not found.'),
        };
      }
      commit((prev) => ({
        ...prev,
        pkkMedicines: (prev.pkkMedicines || []).filter((m) => m.id !== id),
        pkkTransactions: (prev.pkkTransactions || []).filter((t) => t.medicineId !== id),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Master Obat PKK',
            objectLabel: `${target.codeObat} — ${target.namaObat}`,
          }),
          ...prev.auditLogs,
        ].slice(0, 500),
      }));
      return { ok: true };
    },
    [commit]
  );

  const recordPkkTransactions = useCallback(
    (
      entries: Array<{
        medicineId: string;
        type: PkkTransactionType;
        qty: number;
        date: string;
        note: string;
        referenceNo?: string;
      }>,
      actor: User
    ): { ok: boolean; error?: string } => {
      if (entries.length === 0) return { ok: true };
      const meds = storeRef.current.pkkMedicines || [];
      const stockMap = new Map<string, number>();
      meds.forEach((m) => stockMap.set(m.id, m.currentStock));

      for (const e of entries) {
        if (e.qty <= 0) {
          return {
            ok: false,
            error: trRef.current(
              'Jumlah transaksi obat harus lebih dari 0.',
              'Medicine transaction quantity must be greater than 0.'
            ),
          };
        }
        const med = meds.find((m) => m.id === e.medicineId);
        if (!med) {
          return {
            ok: false,
            error: trRef.current('Data obat PKK tidak ditemukan.', 'PKK medicine record not found.'),
          };
        }
        const curr = stockMap.get(e.medicineId) ?? 0;
        const isOutgoing =
          e.type === 'PAKAI_PKK' ||
          e.type === 'PAKAI_DEPT' ||
          e.type === 'PAKAI_P3K' ||
          e.type === 'EXPIRED_DISPOSAL';
        if (isOutgoing) {
          if (curr < e.qty) {
            return {
              ok: false,
              error: trRef.current(
                `Stok obat "${med.namaObat}" tidak mencukupi (tersedia ${curr} ${med.uom}, diminta ${e.qty} ${med.uom}).`,
                `Insufficient stock for medicine "${med.namaObat}" (available ${curr} ${med.uom}, requested ${e.qty} ${med.uom}).`
              ),
            };
          }
          stockMap.set(e.medicineId, curr - e.qty);
        } else if (e.type === 'TERIMA') {
          stockMap.set(e.medicineId, curr + e.qty);
        } else {
          // OPNAME_ADJ treats qty as direct stock set or positive addition
          stockMap.set(e.medicineId, Math.max(0, curr + e.qty));
        }
      }

      const now = new Date().toISOString();
      const newTxs: PkkMedicineTransaction[] = entries.map((e, idx) => {
        const med = meds.find((m) => m.id === e.medicineId)!;
        const txDate = e.date || now.slice(0, 10);
        return {
          id: `pkktx-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          medicineId: med.id,
          codeObat: med.codeObat,
          namaObat: med.namaObat,
          uom: med.uom,
          type: e.type,
          qty: Math.round(e.qty),
          date: txDate,
          period: txDate.slice(0, 7),
          recordedByUserId: actor.id,
          recordedByName: actor.name,
          note:
            e.note ||
            (e.type === 'TERIMA'
              ? 'Penerimaan obat PKK'
              : e.type === 'PAKAI_PKK'
              ? 'Pemakaian harian Klinik PKK'
              : e.type === 'PAKAI_DEPT'
              ? 'Pengambilan obat departemen'
              : e.type === 'PAKAI_P3K'
              ? 'Pengisian kotak P3K departemen'
              : 'Penarikan / pemusnahan obat kadaluarsa'),
          referenceNo: e.referenceNo,
          createdAt: now,
        };
      });

      commit((prev) => {
        const updatedMeds = (prev.pkkMedicines || []).map((m) => {
          const nextQty = stockMap.get(m.id);
          return nextQty !== undefined && nextQty !== m.currentStock
            ? { ...m, currentStock: nextQty, updatedAt: now }
            : m;
        });

        const nextAllTxs = [...newTxs, ...(prev.pkkTransactions || [])];

        // Auto-update matching unlocked DRAFT OBAT_PKK reports for affected periods
        const affectedPeriods = new Set(newTxs.map((t) => t.period));
        const nextReports = prev.reports.map((rep) => {
          if (
            rep.locked ||
            rep.status !== 'DRAFT' ||
            rep.jenis !== 'OBAT_PKK' ||
            !rep.pkkRows ||
            !affectedPeriods.has(rep.period)
          ) {
            return rep;
          }
          const periodNewTxs = newTxs.filter((t) => t.period === rep.period);
          if (periodNewTxs.length === 0) return rep;

          const rowMap = new Map(rep.pkkRows.map((r) => [r.medicineId, { ...r, dailyUsage: { ...(r.dailyUsage || {}) } }]));
          for (const tx of periodNewTxs) {
            let row = rowMap.get(tx.medicineId);
            if (!row) {
              const med = updatedMeds.find((m) => m.id === tx.medicineId);
              if (!med) continue;
              row = buildPkkReportRow(med, rep.period, nextAllTxs);
              rowMap.set(tx.medicineId, row);
              continue;
            }
            if (tx.type === 'TERIMA') {
              row.received += tx.qty;
            } else if (tx.type === 'PAKAI_PKK') {
              const dayNum = Number(tx.date.slice(8, 10));
              if (dayNum >= 1 && dayNum <= 31) {
                row.dailyUsage[dayNum] = (row.dailyUsage[dayNum] || 0) + tx.qty;
              }
            } else if (tx.type === 'PAKAI_DEPT') {
              row.totalPemakaianDept += tx.qty;
            } else if (tx.type === 'PAKAI_P3K') {
              row.totalPemakaianP3k = (row.totalPemakaianP3k || 0) + tx.qty;
            } else if (tx.type === 'EXPIRED_DISPOSAL') {
              row.notes = [row.notes, `Penarikan ED -${tx.qty} (${tx.date})`].filter(Boolean).join(' · ');
              row.totalPemakaianDept += tx.qty;
            }
            rowMap.set(tx.medicineId, recalculatePkkReportRow(row));
          }

          const nextRows = rep.pkkRows.map((orig) => rowMap.get(orig.medicineId) || orig);
          // Append any newly referenced medicine rows not originally in rep.pkkRows
          for (const [medId, row] of rowMap.entries()) {
            if (!rep.pkkRows.some((o) => o.medicineId === medId)) {
              nextRows.push(row);
            }
          }

          return {
            ...rep,
            pkkRows: nextRows,
            docHash: computeDocHash(JSON.stringify({ id: rep.documentId, nextRows })),
            updatedAt: now,
          };
        });

        const criticalNotifs: AppNotification[] = [];
        for (const med of updatedMeds) {
          const oldMed = (prev.pkkMedicines || []).find((x) => x.id === med.id);
          if (oldMed && oldMed.currentStock > med.minStock && med.currentStock <= med.minStock) {
            criticalNotifs.push({
              id: `notif-pkk-crit-${Date.now()}-${med.id}`,
              title: trRef.current('Stok Obat PKK Mencapai Minimum', 'PKK Medicine Stock Reached Minimum'),
              message: trRef.current(
                `${med.codeObat} ${med.namaObat} tersisa ${med.currentStock} ${med.uom} (Min: ${med.minStock}).`,
                `${med.codeObat} ${med.namaObat} has ${med.currentStock} ${med.uom} remaining (Min: ${med.minStock}).`
              ),
              type: 'STOK_KRITIS',
              targetRoles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER'],
              linkTo: '/app/pkk-medicines',
              read: false,
              createdAt: now,
            });
          }
        }

        return {
          ...prev,
          pkkMedicines: updatedMeds,
          pkkTransactions: nextAllTxs,
          reports: nextReports,
          notifications: [...criticalNotifs, ...prev.notifications],
          auditLogs: [
            ...newTxs.map((t) =>
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'CREATE',
                objectType: `Transaksi Obat PKK (${t.type})`,
                objectLabel: `${t.codeObat} ${t.namaObat} (${t.qty} ${t.uom})`,
                newValue: t.note,
              })
            ),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const getPkkTxSignedDelta = (type: PkkTransactionType, qty: number): number => {
    if (type === 'TERIMA') return Math.abs(qty);
    if (type === 'OPNAME_ADJ') return qty;
    return -Math.abs(qty);
  };

  const syncDraftPkkReportsForPeriods = (
    reports: MonthlyReport[],
    meds: PkkMedicineItem[],
    allPkkTxs: PkkMedicineTransaction[],
    affectedPeriods: Set<string>,
    medicineId: string,
    nowIso: string
  ): MonthlyReport[] => {
    const med = meds.find((m) => m.id === medicineId);
    if (!med) return reports;
    return reports.map((rep) => {
      if (
        rep.locked ||
        rep.status !== 'DRAFT' ||
        rep.jenis !== 'OBAT_PKK' ||
        !rep.pkkRows ||
        !affectedPeriods.has(rep.period)
      ) {
        return rep;
      }
      const existingRow = rep.pkkRows.find((r) => r.medicineId === medicineId);
      const rebuilt = buildPkkReportRow(
        med,
        rep.period,
        allPkkTxs,
        existingRow ? { ...existingRow, stockAkhir: existingRow.stockAwal } : undefined
      );
      const nextRows = existingRow
        ? rep.pkkRows.map((r) => (r.medicineId === medicineId ? rebuilt : r))
        : [...rep.pkkRows, rebuilt];
      return {
        ...rep,
        pkkRows: nextRows,
        docHash: computeDocHash(JSON.stringify({ id: rep.documentId, nextRows })),
        updatedAt: nowIso,
      };
    });
  };

  const updatePkkTransaction = useCallback(
    (
      txId: string,
      updates: {
        type: PkkTransactionType;
        qty: number;
        date: string;
        note: string;
        referenceNo?: string;
      },
      actor: User
    ): { ok: boolean; error?: string } => {
      const existing = (storeRef.current.pkkTransactions || []).find((t) => t.id === txId);
      if (!existing) {
        return {
          ok: false,
          error: trRef.current(
            'Catatan transaksi obat PKK tidak ditemukan.',
            'PKK medicine transaction record not found.'
          ),
        };
      }

      const cleanQty = Math.round(Number(updates.qty) || 0);
      if (updates.type !== 'OPNAME_ADJ' && cleanQty <= 0) {
        return {
          ok: false,
          error: trRef.current(
            'Jumlah transaksi obat harus lebih dari 0.',
            'Medicine transaction quantity must be greater than 0.'
          ),
        };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(updates.date)) {
        return {
          ok: false,
          error: trRef.current('Format tanggal tidak valid.', 'Invalid date format.'),
        };
      }

      const med = (storeRef.current.pkkMedicines || []).find((m) => m.id === existing.medicineId);
      const oldDelta = getPkkTxSignedDelta(existing.type, existing.qty);
      const newDelta = getPkkTxSignedDelta(updates.type, cleanQty);
      const stockDiff = newDelta - oldDelta;

      if (med && med.currentStock + stockDiff < 0) {
        return {
          ok: false,
          error: trRef.current(
            `Perubahan membuat stok obat "${med.namaObat}" menjadi negatif (tersedia ${med.currentStock} ${med.uom}).`,
            `Change would make medicine "${med.namaObat}" stock negative (available ${med.currentStock} ${med.uom}).`
          ),
        };
      }

      const now = new Date().toISOString();
      const newPeriod = updates.date.slice(0, 7);

      commit((prev) => {
        const nextPkkTxs = (prev.pkkTransactions || []).map((t) =>
          t.id === txId
            ? {
                ...t,
                type: updates.type,
                qty: updates.type === 'OPNAME_ADJ' ? cleanQty : Math.abs(cleanQty),
                date: updates.date,
                period: newPeriod,
                note: updates.note.trim(),
                referenceNo: updates.referenceNo?.trim() || undefined,
              }
            : t
        );
        const nextMeds = (prev.pkkMedicines || []).map((m) =>
          m.id === existing.medicineId
            ? { ...m, currentStock: Math.max(0, m.currentStock + stockDiff), updatedAt: now }
            : m
        );
        const nextReports = syncDraftPkkReportsForPeriods(
          prev.reports,
          nextMeds,
          nextPkkTxs,
          new Set([existing.period, newPeriod]),
          existing.medicineId,
          now
        );
        return {
          ...prev,
          pkkMedicines: nextMeds,
          pkkTransactions: nextPkkTxs,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Logbook Obat PKK',
              objectLabel: `${existing.codeObat} ${existing.namaObat} (${existing.type} ${existing.qty} -> ${updates.type} ${cleanQty})`,
              oldValue: `${existing.date} · ${existing.note}`,
              newValue: `${updates.date} · ${updates.note.trim()}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const deletePkkTransaction = useCallback(
    (txId: string, actor: User): { ok: boolean; error?: string } => {
      const existing = (storeRef.current.pkkTransactions || []).find((t) => t.id === txId);
      if (!existing) {
        return {
          ok: false,
          error: trRef.current(
            'Catatan transaksi obat PKK tidak ditemukan.',
            'PKK medicine transaction record not found.'
          ),
        };
      }

      const oldDelta = getPkkTxSignedDelta(existing.type, existing.qty);
      const med = (storeRef.current.pkkMedicines || []).find((m) => m.id === existing.medicineId);
      if (med && med.currentStock - oldDelta < 0) {
        return {
          ok: false,
          error: trRef.current(
            `Tidak dapat menghapus transaksi masuk ini karena stok "${med.namaObat}" saat ini (${med.currentStock} ${med.uom}) lebih kecil dari jumlah yang akan dibatalkan (${existing.qty} ${med.uom}).`,
            `Cannot delete this incoming transaction because current stock for "${med.namaObat}" (${med.currentStock} ${med.uom}) is smaller than the quantity to reverse (${existing.qty} ${med.uom}).`
          ),
        };
      }

      const now = new Date().toISOString();
      commit((prev) => {
        const nextPkkTxs = (prev.pkkTransactions || []).filter((t) => t.id !== txId);
        const nextMeds = (prev.pkkMedicines || []).map((m) =>
          m.id === existing.medicineId
            ? { ...m, currentStock: Math.max(0, m.currentStock - oldDelta), updatedAt: now }
            : m
        );
        const nextReports = syncDraftPkkReportsForPeriods(
          prev.reports,
          nextMeds,
          nextPkkTxs,
          new Set([existing.period]),
          existing.medicineId,
          now
        );
        return {
          ...prev,
          pkkMedicines: nextMeds,
          pkkTransactions: nextPkkTxs,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'DELETE',
              objectType: 'Logbook Obat PKK',
              objectLabel: `${existing.codeObat} ${existing.namaObat} (${existing.type} ${existing.qty} ${existing.uom})`,
              oldValue: `${existing.date} · ${existing.note}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const createOpnameSession = useCallback(
    (
      period: string,
      jenis: SupplyType,
      lines: OpnameLine[],
      submitToSM: boolean,
      actor: User
    ): OpnameSession => {
      const now = new Date().toISOString();
      const session: OpnameSession = {
        id: `opn-${Date.now()}`,
        period,
        jenis,
        createdAt: now,
        createdByUserId: actor.id,
        createdByName: actor.name,
        status: submitToSM ? 'MENUNGGU_SM' : 'DRAFT',
        lines,
      };

      commit((prev) => ({
        ...prev,
        opnames: [session, ...prev.opnames],
        notifications: submitToSM
          ? [
              {
                id: `notif-opn-${Date.now()}`,
                title: trRef.current(
                  'Stock Opname Menunggu Persetujuan SM',
                  'Stock Opname Awaiting SM Approval'
                ),
                message: trRef.current(
                  `Stock Opname ${jenis === 'OFFICE_SUPPLIES' ? 'Office Supplies' : 'Overhead Goods'} periode ${formatPeriodLong(period, 'id')} diajukan oleh ${actor.name}.`,
                  `Stock Opname for ${jenis === 'OFFICE_SUPPLIES' ? 'Office Supplies' : 'Overhead Goods'} (${formatPeriodLong(period, 'en')}) was submitted by ${actor.name}.`
                ),
                type: 'OPNAME',
                targetRoles: ['SECTION_MANAGER', 'SUPER_ADMIN'],
                linkTo: '/app/opname',
                read: false,
                createdAt: now,
              },
              ...prev.notifications,
            ]
          : prev.notifications,
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Stock Opname',
            objectLabel: `${jenis} ${period}`,
            newValue: submitToSM ? 'Diajukan ke Section Manager' : 'Disimpan sebagai Draft',
          }),
          ...prev.auditLogs,
        ],
      }));
      return session;
    },
    [commit]
  );

  const reviewOpnameSession = useCallback(
    (sessionId: string, approve: boolean, actor: User, rejectionNote?: string) => {
      const now = new Date().toISOString();
      commit((prev) => {
        const target = prev.opnames.find((o) => o.id === sessionId);
        if (!target) return prev;

        let nextItems = prev.items;
        const adjTxs: StockTransaction[] = [];

        if (approve) {
          const mapPhys = new Map<string, number>();
          target.lines.forEach((l) => {
            mapPhys.set(l.itemId, l.physicalStock);
            if (l.diff !== 0) {
              adjTxs.push({
                id: `tx-adj-${Date.now()}-${l.itemId}`,
                itemId: l.itemId,
                jenis: target.jenis,
                codeItem: l.codeItem,
                itemName: l.itemName,
                uom: l.uom,
                type: 'OPNAME_ADJ',
                qty: l.diff,
                date: now.slice(0, 10),
                period: target.period,
                recordedByUserId: actor.id,
                recordedByName: actor.name,
                note: `Penyesuaian Opname: ${l.reason || 'Selisih hitung fisik'}`,
                createdAt: now,
              });
            }
          });
          nextItems = prev.items.map((item) => {
            const p = mapPhys.get(item.id);
            return p !== undefined ? { ...item, currentStock: p, updatedAt: now } : item;
          });
        }

        return {
          ...prev,
          items: nextItems,
          transactions: [...adjTxs, ...prev.transactions],
          opnames: prev.opnames.map((o) =>
            o.id === sessionId
              ? {
                  ...o,
                  status: approve ? 'DISETUJUI' : 'DITOLAK',
                  approvedByUserId: actor.id,
                  approvedByName: actor.name,
                  approvedAt: now,
                  rejectionNote: approve ? undefined : rejectionNote || 'Perlu hitung ulang fisik',
                }
              : o
          ),
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: approve ? 'APPROVE' : 'REJECT',
              objectType: 'Stock Opname',
              objectLabel: `${target.jenis} ${target.period}`,
              newValue: approve ? 'Disetujui & stok disesuaikan' : rejectionNote,
            }),
            ...prev.auditLogs,
          ],
        };
      });
    },
    [commit]
  );

  const createMonthlyReport = useCallback(
    (
      jenis: ReportType,
      period: string,
      placeDateText: string,
      templateId: string | undefined,
      actor: User
    ): MonthlyReport => {
      const now = new Date().toISOString();
      const tpl =
        store.templates.find((t) => t.id === templateId) ||
        store.templates.find((t) => t.jenis === jenis && t.isDefault) ||
        store.templates[0];

      const signatureGroups: SignatureGroup[] = tpl.groups.map((g) => ({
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

      const prevPeriod = getPrevPeriod(period);
      const prevFinalReport = store.reports.find(
        (r) => r.jenis === jenis && r.period === prevPeriod && r.status === 'FINAL'
      );

      let checkRows: ReportCheckRow[] | undefined;
      let inventoryRows: ReportInventoryRow[] | undefined;
      let pkkRows: ReportPkkRow[] | undefined;

      if (jenis === 'INVENTARIS_OVERHEAD') {
        inventoryRows = store.inventories.map((inv) =>
          buildInventoryReportRow(inv, period, undefined, getStoredLanguage())
        );
      } else if (jenis === 'OBAT_PKK') {
        const activeMeds = (store.pkkMedicines || []).filter((m) => !m.archived);
        const prevPkkReport =
          prevFinalReport ||
          store.reports.find((r) => r.jenis === 'OBAT_PKK' && r.period === prevPeriod);
        pkkRows = activeMeds.map((med) => {
          const prevRow = prevPkkReport?.pkkRows?.find((pr) => pr.medicineId === med.id);
          return buildPkkReportRow(med, period, store.pkkTransactions || [], prevRow);
        });
      } else {
        const itemsOfType = store.items.filter((i) => !i.archived && i.jenis === jenis);
        checkRows = itemsOfType.map((item) => {
          const prevRow = prevFinalReport?.checkRows?.find((pr) => pr.itemId === item.id);
          const periodTxs = store.transactions.filter(
            (t) => t.itemId === item.id && t.period === period
          );
          const terima = periodTxs
            .filter((t) => t.type === 'TERIMA')
            .reduce((s, t) => s + t.qty, 0);
          const pakai = periodTxs
            .filter((t) => t.type === 'PAKAI')
            .reduce((s, t) => s + t.qty, 0);
          const stokAwal = prevRow ? prevRow.stockAkhir : Math.max(0, item.currentStock - terima + pakai);
          const draftRow: ReportCheckRow = {
            itemId: item.id,
            kategori: item.kategori,
            codeItem: item.codeItem,
            itemName: item.itemName,
            uom: item.uom,
            stokAwal,
            terima,
            pakai,
            stockAkhir: stokAwal + terima - pakai,
            minStock: item.minStock,
            location: item.location,
            notes: item.notes,
          };
          const hasCustomMasterNote = !isLegacyOrEmptyRemark(item.notes);
          draftRow.notes = hasCustomMasterNote
            ? item.notes
            : computeAutoCheckRowRemark(draftRow, getStoredLanguage()).text;
          draftRow.notesManual = hasCustomMasterNote;
          return draftRow;
        });
      }

      const prefixCode =
        jenis === 'OFFICE_SUPPLIES'
          ? 'OS'
          : jenis === 'OVERHEAD_GOODS'
          ? 'OG'
          : jenis === 'OBAT_PKK'
          ? 'PKK'
          : 'INV';
      const existingDocIds = new Set(store.reports.map((r) => r.documentId));
      let seq = store.reports.length + 1;
      let documentId = `DOC-HR-${prefixCode}-${period.replace('-', '')}-${String(seq).padStart(2, '0')}`;
      while (existingDocIds.has(documentId)) {
        seq += 1;
        documentId = `DOC-HR-${prefixCode}-${period.replace('-', '')}-${String(seq).padStart(2, '0')}`;
      }
      const title =
        jenis === 'OFFICE_SUPPLIES'
          ? 'LIST PENGECHEKAN BARANG OFFICE SUPPLIES'
          : jenis === 'OVERHEAD_GOODS'
          ? 'LIST PENGECHEKAN BARANG OVERHEAD GOODS'
          : jenis === 'OBAT_PKK'
          ? 'LAPORAN OBAT PELAYANAN KESEHATAN KERJA (PKK)'
          : 'LIST INVENTARIS OVERHEAD';

      const newReport: MonthlyReport = {
        id: `rep-${jenis.toLowerCase()}-${period}-${Date.now()}`,
        documentId,
        docHash: computeDocHash(JSON.stringify({ documentId, period, checkRows, inventoryRows, pkkRows })),
        jenis,
        title,
        period,
        periodLabel:
          jenis === 'INVENTARIS_OVERHEAD' || jenis === 'OBAT_PKK'
            ? formatPeriodLong(period)
            : formatPeriodShort(period),
        department:
          jenis === 'INVENTARIS_OVERHEAD' ? 'Human Resource' : store.settings.department,
        section:
          jenis === 'OBAT_PKK'
            ? 'Administration & Operation · Klinik PKK'
            : store.settings.section,
        placeDateText,
        status: 'DRAFT',
        checkRows,
        inventoryRows,
        pkkRows,
        signatureGroups,
        templateId: tpl.id,
        locked: false,
        version: 1,
        versions: [
          {
            version: 1,
            savedAt: now,
            savedBy: actor.name,
            note: 'Draf laporan dibuat',
          },
        ],
        rejectionHistory: [],
        createdAt: now,
        updatedAt: now,
      };

      commit((prev) => ({
        ...prev,
        reports: [newReport, ...prev.reports],
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Laporan Bulanan',
            objectLabel: `${newReport.documentId} (${newReport.periodLabel})`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return newReport;
    },
    [
      commit,
      store.inventories,
      store.items,
      store.pkkMedicines,
      store.pkkTransactions,
      store.reports,
      store.settings,
      store.templates,
      store.transactions,
    ]
  );

  const updateReportPlaceDate = useCallback(
    (reportId: string, placeDateText: string, actor: User) => {
      commit((prev) => ({
        ...prev,
        reports: prev.reports.map((r) =>
          r.id === reportId && !r.locked
            ? { ...r, placeDateText, updatedAt: new Date().toISOString() }
            : r
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Laporan Bulanan',
            objectLabel: reportId,
            newValue: `Tempat/Tanggal: ${placeDateText}`,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const updateReportCheckRow = useCallback(
    (
      reportId: string,
      itemId: string,
      patch: Partial<Pick<ReportCheckRow, 'stokAwal' | 'terima' | 'pakai' | 'minStock' | 'notes' | 'notesManual'>>,
      actor: User,
      confirmResetSignatures = false
    ): { requiresSignatureResetConfirm?: boolean } => {
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep || rep.locked || !rep.checkRows) return {};

      const hasAnySignature = rep.signatureGroups.some((g) =>
        g.slots.some((s) => s.status === 'SIGNED')
      );
      if (hasAnySignature && !confirmResetSignatures) {
        return { requiresSignatureResetConfirm: true };
      }

      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        reports: prev.reports.map((r) => {
          if (r.id !== reportId || !r.checkRows) return r;
          const nextRows = r.checkRows.map((row) => {
            if (row.itemId !== itemId) return row;
            const merged: ReportCheckRow = { ...row, ...patch };
            merged.stockAkhir = merged.stokAwal + merged.terima - merged.pakai;
            if (patch.notesManual === false) {
              merged.notesManual = false;
              merged.notes = computeAutoCheckRowRemark(merged, getStoredLanguage()).text;
            } else if (patch.notes !== undefined) {
              merged.notes = patch.notes;
              merged.notesManual = true;
            } else if (!merged.notesManual && isLegacyOrEmptyRemark(merged.notes)) {
              merged.notes = computeAutoCheckRowRemark(merged, getStoredLanguage()).text;
              merged.notesManual = false;
            }
            return merged;
          });
          const nextGroups: SignatureGroup[] = hasAnySignature
            ? r.signatureGroups.map((g) => ({
                ...g,
                slots: g.slots.map((s) => ({
                  ...s,
                  status: 'PENDING',
                  signedByUserId: undefined,
                  signedByName: undefined,
                  signedAt: undefined,
                  signatureImageUrl: undefined,
                })),
              }))
            : r.signatureGroups;
          return {
            ...r,
            checkRows: nextRows,
            signatureGroups: nextGroups,
            status: hasAnySignature ? 'DRAFT' : r.status,
            version: r.version + 1,
            versions: [
              {
                version: r.version + 1,
                savedAt: now,
                savedBy: actor.name,
                note: hasAnySignature
                  ? 'Perubahan data pasca tanda tangan (tanda tangan direset)'
                  : 'Pembaruan baris laporan',
              },
              ...r.versions,
            ],
            docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
            updatedAt: now,
          };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Baris Laporan',
            objectLabel: `${rep.documentId}`,
            newValue: hasAnySignature ? 'Data diubah & tanda tangan direset' : 'Data baris diperbarui',
          }),
          ...prev.auditLogs,
        ],
      }));
      return {};
    },
    [commit, store.reports]
  );

  const updateReportInventoryRow = useCallback(
    (
      reportId: string,
      inventoryId: string,
      patch: Partial<Pick<ReportInventoryRow, 'qty' | 'location' | 'condition' | 'notes'>>,
      actor: User,
      options?: { syncToMaster?: boolean; confirmResetSignatures?: boolean }
    ): { requiresSignatureResetConfirm?: boolean } => {
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep || rep.locked || rep.jenis !== 'INVENTARIS_OVERHEAD' || !rep.inventoryRows) {
        return {};
      }

      const hasAnySignature = rep.signatureGroups.some((g) =>
        g.slots.some((s) => s.status === 'SIGNED')
      );
      if (hasAnySignature && !options?.confirmResetSignatures) {
        return { requiresSignatureResetConfirm: true };
      }

      const syncToMaster = options?.syncToMaster !== false;
      const now = new Date().toISOString();
      const mutDate = resolveMutationDateForPeriod(rep.period, now);

      commit((prev) => {
        let targetPartLabel = inventoryId;
        const nextInventories = syncToMaster
          ? prev.inventories.map((inv) => {
              if (inv.id !== inventoryId) return inv;
              targetPartLabel = `${inv.partId} — ${inv.itemName}`;
              const nextQty =
                patch.qty !== undefined ? Math.max(0, Number(patch.qty) || 0) : inv.qty;
              const nextCondition = patch.condition ?? inv.condition;
              const nextLocation = patch.location !== undefined ? patch.location : inv.location;
              const nextNotes = patch.notes !== undefined ? patch.notes : inv.notes;

              const qtyDiff = nextQty - inv.qty;
              const condChanged = nextCondition !== inv.condition;
              const nextMutations = [...inv.mutations];

              if (qtyDiff !== 0 || condChanged) {
                const mutType: 'IN' | 'OUT' | 'KONDISI' =
                  qtyDiff > 0 ? 'IN' : qtyDiff < 0 ? 'OUT' : 'KONDISI';
                nextMutations.unshift({
                  id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  date: mutDate,
                  type: mutType,
                  qty: Math.abs(qtyDiff),
                  note:
                    mutType === 'KONDISI'
                      ? `Update kondisi ke ${nextCondition} via Laporan ${rep.periodLabel}`
                      : `Penyesuaian QTY (${qtyDiff > 0 ? `+${qtyDiff}` : qtyDiff}) via Laporan ${rep.periodLabel}`,
                  byName: actor.name,
                });
              }

              return {
                ...inv,
                qty: nextQty,
                condition: nextCondition,
                location: nextLocation,
                notes: nextNotes,
                mutations: nextMutations,
                updatedAt: now,
              };
            })
          : prev.inventories;

        const patchedReports = prev.reports.map((r) => {
          if (r.id !== reportId || !r.inventoryRows) return r;
          const nextRows = r.inventoryRows.map((row) => {
            if (row.inventoryId !== inventoryId) return row;
            targetPartLabel = `${row.partId} — ${row.itemName}`;
            return {
              ...row,
              qty: patch.qty !== undefined ? Math.max(0, Number(patch.qty) || 0) : row.qty,
              location: patch.location !== undefined ? patch.location : row.location,
              condition: patch.condition ?? row.condition,
              notes: patch.notes !== undefined ? patch.notes : row.notes,
            };
          });
          const nextGroups: SignatureGroup[] = hasAnySignature
            ? r.signatureGroups.map((g) => ({
                ...g,
                slots: g.slots.map((s) => ({
                  ...s,
                  status: 'PENDING',
                  signedByUserId: undefined,
                  signedByName: undefined,
                  signedAt: undefined,
                  signatureImageUrl: undefined,
                })),
              }))
            : r.signatureGroups;
          return {
            ...r,
            inventoryRows: nextRows,
            signatureGroups: nextGroups,
            status: hasAnySignature ? 'DRAFT' : r.status,
            version: r.version + 1,
            versions: [
              {
                version: r.version + 1,
                savedAt: now,
                savedBy: actor.name,
                note: hasAnySignature
                  ? `Perubahan aset ${targetPartLabel} pasca TTD (tanda tangan direset)`
                  : `Pembaruan baris inventaris (${targetPartLabel})${syncToMaster ? ' · sinkron Master' : ''}`,
              },
              ...r.versions,
            ],
            docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
            updatedAt: now,
          };
        });

        const finalReports = syncToMaster
          ? syncInventoriesToDraftReports(patchedReports, nextInventories, now, reportId)
          : patchedReports;

        return {
          ...prev,
          inventories: nextInventories,
          reports: finalReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Baris Laporan Inventaris',
              objectLabel: `${rep.documentId} · ${targetPartLabel}`,
              newValue: hasAnySignature
                ? 'Data inventaris diubah & tanda tangan direset'
                : syncToMaster
                ? 'Data inventaris diperbarui & disinkronkan ke Master'
                : 'Data baris inventaris diperbarui',
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return {};
    },
    [commit, store.reports]
  );

  const updateReportPkkRow = useCallback(
    (
      reportId: string,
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
      >,
      actor: User,
      confirmResetSignatures = false
    ): { requiresSignatureResetConfirm?: boolean } => {
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep || rep.locked || rep.jenis !== 'OBAT_PKK' || !rep.pkkRows) return {};

      const hasAnySignature = rep.signatureGroups.some((g) =>
        g.slots.some((s) => s.status === 'SIGNED')
      );
      if (hasAnySignature && !confirmResetSignatures) {
        return { requiresSignatureResetConfirm: true };
      }

      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        reports: prev.reports.map((r) => {
          if (r.id !== reportId || !r.pkkRows) return r;
          const nextRows = r.pkkRows.map((row) => {
            if (row.medicineId !== medicineId) return row;
            const normEd =
              patch.expiredDate !== undefined
                ? normalizePkkExpiredDate(patch.expiredDate)
                : row.expiredDate;
            const merged: ReportPkkRow = {
              ...row,
              ...patch,
              expiredDate: normEd,
              expiredLabel: formatPkkExpiredLabel(normEd, 'id'),
              isNearExpiredSection: isPkkNearOrExpired(normEd, r.period),
            };
            return recalculatePkkReportRow(merged);
          });
          const nextGroups: SignatureGroup[] = hasAnySignature
            ? r.signatureGroups.map((g) => ({
                ...g,
                slots: g.slots.map((s) => ({
                  ...s,
                  status: 'PENDING',
                  signedByUserId: undefined,
                  signedByName: undefined,
                  signedAt: undefined,
                  signatureImageUrl: undefined,
                })),
              }))
            : r.signatureGroups;
          return {
            ...r,
            pkkRows: nextRows,
            signatureGroups: nextGroups,
            status: hasAnySignature ? 'DRAFT' : r.status,
            version: r.version + 1,
            versions: [
              {
                version: r.version + 1,
                savedAt: now,
                savedBy: actor.name,
                note: hasAnySignature
                  ? 'Perubahan baris Obat PKK pasca TTD (tanda tangan direset)'
                  : 'Pembaruan baris laporan Obat PKK',
              },
              ...r.versions,
            ],
            docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
            updatedAt: now,
          };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Baris Laporan Obat PKK',
            objectLabel: rep.documentId,
            newValue: hasAnySignature ? 'Data diubah & tanda tangan direset' : 'Baris Obat PKK diperbarui',
          }),
          ...prev.auditLogs,
        ].slice(0, 500),
      }));

      return {};
    },
    [commit, store.reports]
  );

  const duplicateReportToNextMonth = useCallback(
    (reportId: string, actor: User): MonthlyReport | null => {
      const src = store.reports.find((r) => r.id === reportId);
      if (!src) return null;
      const nextPeriod = getNextPeriod(src.period);
      return createMonthlyReport(
        src.jenis,
        nextPeriod,
        `${store.settings.locationCity}, 05 ${formatPeriodLong(getNextPeriod(nextPeriod))}`,
        src.templateId,
        actor
      );
    },
    [createMonthlyReport, store.reports, store.settings.locationCity]
  );

  const duplicateReportCustom = useCallback(
    (
      reportId: string,
      targetPeriod: string,
      placeDateText: string,
      copyMode: 'ROLLOVER_NEXT' | 'EXACT_COPY',
      actor: User
    ): MonthlyReport | null => {
      const src = store.reports.find((r) => r.id === reportId);
      if (!src) return null;

      const now = new Date().toISOString();
      const tpl =
        store.templates.find((t) => t.id === src.templateId) ||
        store.templates.find((t) => t.jenis === src.jenis && t.isDefault) ||
        store.templates[0];

      const signatureGroups: SignatureGroup[] = tpl.groups.map((g) => ({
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

      const itemById = new Map(store.items.map((i) => [i.id, i]));
      const pkkById = new Map((store.pkkMedicines || []).map((m) => [m.id, m]));
      let checkRows: ReportCheckRow[] | undefined;
      let inventoryRows: ReportInventoryRow[] | undefined;
      let pkkRows: ReportPkkRow[] | undefined;

      if (src.jenis === 'INVENTARIS_OVERHEAD') {
        if (copyMode === 'EXACT_COPY') {
          inventoryRows = (src.inventoryRows || []).map((row) => ({ ...row }));
        } else {
          // ROLLOVER_NEXT: pull latest Master Overhead Inventory + mutations recorded in targetPeriod
          inventoryRows = store.inventories.map((inv) =>
            buildInventoryReportRow(inv, targetPeriod, undefined, getStoredLanguage())
          );
        }
      } else if (src.jenis === 'OBAT_PKK') {
        if (copyMode === 'EXACT_COPY') {
          pkkRows = (src.pkkRows || []).map((row) => {
            const master = pkkById.get(row.medicineId);
            const ed = master ? master.expiredDate : row.expiredDate;
            return recalculatePkkReportRow({
              ...row,
              codeObat: master ? master.codeObat : row.codeObat,
              namaObat: master ? master.namaObat : row.namaObat,
              uom: master ? master.uom : row.uom,
              expiredDate: ed,
              expiredLabel: formatPkkExpiredLabel(ed, getStoredLanguage()),
              dailyUsage: { ...(row.dailyUsage || {}) },
              isNearExpiredSection: isPkkNearOrExpired(ed, targetPeriod),
            });
          });
        } else {
          // ROLLOVER_NEXT: source stockAkhir becomes target stockAwal + pull targetPeriod PKK transactions
          pkkRows = (src.pkkRows || []).map((row) => {
            const master = pkkById.get(row.medicineId);
            if (master) {
              return buildPkkReportRow(master, targetPeriod, store.pkkTransactions || [], row);
            }
            return recalculatePkkReportRow({
              ...row,
              stockAwal: row.stockAkhir,
              received: 0,
              dailyUsage: {},
              totalPemakaianPkk: 0,
              totalPemakaianDept: 0,
              totalPemakaianP3k: undefined,
              isNearExpiredSection: isPkkNearOrExpired(row.expiredDate, targetPeriod),
            });
          });
        }
      } else if (copyMode === 'EXACT_COPY') {
        checkRows = (src.checkRows || []).map((row) => {
          const master = itemById.get(row.itemId);
          const nextRow: ReportCheckRow = {
            ...row,
            minStock: master ? master.minStock : row.minStock,
            location: master ? master.location : row.location,
          };
          if (!row.notesManual && isLegacyOrEmptyRemark(row.notes)) {
            nextRow.notes = computeAutoCheckRowRemark(nextRow, getStoredLanguage()).text;
            nextRow.notesManual = false;
          }
          return nextRow;
        });
      } else {
        // ROLLOVER_NEXT: source stockAkhir becomes target stokAwal + pull transactions for targetPeriod + latest Master minStock
        checkRows = (src.checkRows || []).map((row) => {
          const master = itemById.get(row.itemId);
          const periodTxs = store.transactions.filter(
            (t) => t.itemId === row.itemId && t.period === targetPeriod
          );
          const terima = periodTxs
            .filter((t) => t.type === 'TERIMA')
            .reduce((s, t) => s + t.qty, 0);
          const pakai = periodTxs
            .filter((t) => t.type === 'PAKAI')
            .reduce((s, t) => s + t.qty, 0);
          const stokAwal = row.stockAkhir;
          const nextRow: ReportCheckRow = {
            ...row,
            kategori: master ? master.kategori : row.kategori,
            codeItem: master ? master.codeItem : row.codeItem,
            itemName: master ? master.itemName : row.itemName,
            uom: master ? master.uom : row.uom,
            minStock: master ? master.minStock : row.minStock,
            location: master ? master.location : row.location,
            stokAwal,
            terima,
            pakai,
            stockAkhir: stokAwal + terima - pakai,
          };
          nextRow.notes = computeAutoCheckRowRemark(nextRow, getStoredLanguage()).text;
          nextRow.notesManual = false;
          return nextRow;
        });
      }

      const prefixCode =
        src.jenis === 'OFFICE_SUPPLIES'
          ? 'OS'
          : src.jenis === 'OVERHEAD_GOODS'
          ? 'OG'
          : src.jenis === 'OBAT_PKK'
          ? 'PKK'
          : 'INV';
      const existingDocIds = new Set(store.reports.map((r) => r.documentId));
      let seq = store.reports.length + 1;
      let documentId = `DOC-HR-${prefixCode}-${targetPeriod.replace('-', '')}-${String(seq).padStart(2, '0')}`;
      while (existingDocIds.has(documentId)) {
        seq += 1;
        documentId = `DOC-HR-${prefixCode}-${targetPeriod.replace('-', '')}-${String(seq).padStart(2, '0')}`;
      }

      const duplicated: MonthlyReport = {
        id: `rep-${src.jenis.toLowerCase()}-${targetPeriod}-${Date.now()}`,
        documentId,
        docHash: computeDocHash(JSON.stringify({ documentId, targetPeriod, checkRows, inventoryRows, pkkRows })),
        jenis: src.jenis,
        title: src.title,
        period: targetPeriod,
        periodLabel:
          src.jenis === 'INVENTARIS_OVERHEAD' || src.jenis === 'OBAT_PKK'
            ? formatPeriodLong(targetPeriod)
            : formatPeriodShort(targetPeriod),
        department: src.department,
        section: src.section,
        placeDateText,
        status: 'DRAFT',
        checkRows,
        inventoryRows,
        pkkRows,
        signatureGroups,
        templateId: tpl.id,
        locked: false,
        version: 1,
        versions: [
          {
            version: 1,
            savedAt: now,
            savedBy: actor.name,
            note:
              copyMode === 'EXACT_COPY'
                ? `Duplikasi persis dari ${src.documentId} (${src.periodLabel})`
                : `Duplikasi rollover saldo dari ${src.documentId} (${src.periodLabel})`,
          },
        ],
        rejectionHistory: [],
        createdAt: now,
        updatedAt: now,
      };

      commit((prev) => ({
        ...prev,
        reports: [duplicated, ...prev.reports],
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Duplikasi Laporan Bulanan',
            objectLabel: `${duplicated.documentId} (${duplicated.periodLabel})`,
            oldValue: src.documentId,
            newValue: copyMode,
          }),
          ...prev.auditLogs,
        ],
      }));

      return duplicated;
    },
    [
      commit,
      store.inventories,
      store.items,
      store.pkkMedicines,
      store.pkkTransactions,
      store.reports,
      store.templates,
      store.transactions,
    ]
  );

  const deleteMonthlyReport = useCallback(
    (reportId: string, actor: User): { ok: boolean; error?: string } => {
      const target = store.reports.find((r) => r.id === reportId);
      if (!target) {
        return { ok: false, error: trRef.current('Laporan tidak ditemukan.', 'Report not found.') };
      }
      if (target.locked && actor.role !== 'SUPER_ADMIN') {
        return {
          ok: false,
          error: trRef.current(
            'Laporan Final terkunci hanya dapat dihapus oleh Super Admin.',
            'Locked Final reports can only be deleted by Super Admin.'
          ),
        };
      }

      commit((prev) => ({
        ...prev,
        reports: prev.reports.filter((r) => r.id !== reportId),
        // Preserve attached archived files by cleanly unlinking linkedReportId
        documents: (prev.documents || []).map((d) =>
          d.linkedReportId === reportId ? { ...d, linkedReportId: undefined } : d
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Laporan Bulanan',
            objectLabel: `${target.documentId} · ${target.periodLabel} (${target.status})`,
          }),
          ...prev.auditLogs,
        ],
      }));
      return { ok: true };
    },
    [commit, store.reports]
  );

  const syncReportWithMaster = useCallback(
    (
      reportId: string,
      actor: User
    ): { ok: boolean; updatedCount: number; addedCount: number; error?: string } => {
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep) {
        return {
          ok: false,
          updatedCount: 0,
          addedCount: 0,
          error: trRef.current('Laporan tidak ditemukan.', 'Report not found.'),
        };
      }
      if (rep.locked) {
        return {
          ok: false,
          updatedCount: 0,
          addedCount: 0,
          error: trRef.current(
            'Laporan sudah Final & terkunci, tidak dapat diubah.',
            'Report is already Final & locked and cannot be modified.'
          ),
        };
      }

      const now = new Date().toISOString();
      let updatedCount = 0;
      let addedCount = 0;

      if (rep.jenis === 'INVENTARIS_OVERHEAD') {
        const prevById = new Map((rep.inventoryRows || []).map((row) => [row.inventoryId, row]));
        const nextInvRows: ReportInventoryRow[] = store.inventories.map((inv) => {
          const prevRow = prevById.get(inv.id);
          const built = buildInventoryReportRow(inv, rep.period, prevRow, getStoredLanguage());
          if (!prevRow) {
            addedCount += 1;
          } else if (
            prevRow.kategori !== built.kategori ||
            prevRow.partId !== built.partId ||
            prevRow.itemName !== built.itemName ||
            prevRow.qty !== built.qty ||
            prevRow.uom !== built.uom ||
            prevRow.location !== built.location ||
            prevRow.condition !== built.condition ||
            prevRow.notes !== built.notes
          ) {
            updatedCount += 1;
          }
          return built;
        });

        const nextIdSet = new Set(nextInvRows.map((r) => r.inventoryId));
        const removedCount = (rep.inventoryRows || []).filter(
          (r) => !nextIdSet.has(r.inventoryId)
        ).length;

        if (updatedCount > 0 || addedCount > 0 || removedCount > 0) {
          commit((prev) => ({
            ...prev,
            reports: prev.reports.map((r) =>
              r.id === reportId
                ? {
                    ...r,
                    inventoryRows: nextInvRows,
                    version: r.version + 1,
                    versions: [
                      {
                        version: r.version + 1,
                        savedAt: now,
                        savedBy: actor.name,
                        note: `Sinkron Master Inventaris Overhead (${updatedCount} diperbarui, ${addedCount} baru${
                          removedCount > 0 ? `, ${removedCount} dihapus` : ''
                        })`,
                      },
                      ...r.versions,
                    ],
                    docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextInvRows })),
                    updatedAt: now,
                  }
                : r
            ),
            auditLogs: [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'UPDATE',
                objectType: 'Sinkron Master Laporan',
                objectLabel: rep.documentId,
                newValue: `${updatedCount} aset diperbarui, ${addedCount} aset baru${
                  removedCount > 0 ? `, ${removedCount} dihapus` : ''
                }`,
              }),
              ...prev.auditLogs,
            ],
          }));
        }

        return { ok: true, updatedCount: updatedCount + removedCount, addedCount };
      }

      if (rep.jenis === 'OBAT_PKK') {
        const activeMeds = (store.pkkMedicines || []).filter((m) => !m.archived);
        const byId = new Map(activeMeds.map((m) => [m.id, m]));
        const matchedIds = new Set<string>();

        const nextPkkRows: ReportPkkRow[] = (rep.pkkRows || []).map((row) => {
          const master = byId.get(row.medicineId);
          if (!master) return row;
          matchedIds.add(master.id);
          const nearExp = isPkkNearOrExpired(master.expiredDate, rep.period);
          const changed =
            row.codeObat !== master.codeObat ||
            row.namaObat !== master.namaObat ||
            row.expiredDate !== master.expiredDate ||
            row.uom !== master.uom ||
            Boolean(row.isNearExpiredSection) !== nearExp;
          if (changed) updatedCount += 1;
          return recalculatePkkReportRow({
            ...row,
            codeObat: master.codeObat,
            namaObat: master.namaObat,
            expiredDate: master.expiredDate,
            expiredLabel: master.expiredLabel || formatPkkExpiredLabel(master.expiredDate, 'id'),
            uom: master.uom,
            isNearExpiredSection: nearExp,
          });
        });

        for (const med of activeMeds) {
          if (!matchedIds.has(med.id)) {
            addedCount += 1;
            nextPkkRows.push(buildPkkReportRow(med, rep.period, store.pkkTransactions || []));
          }
        }

        if (updatedCount > 0 || addedCount > 0) {
          commit((prev) => ({
            ...prev,
            reports: prev.reports.map((r) =>
              r.id === reportId
                ? {
                    ...r,
                    pkkRows: nextPkkRows,
                    version: r.version + 1,
                    versions: [
                      {
                        version: r.version + 1,
                        savedAt: now,
                        savedBy: actor.name,
                        note: `Sinkron Master Obat PKK (${updatedCount} diperbarui, ${addedCount} baru)`,
                      },
                      ...r.versions,
                    ],
                    docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextPkkRows })),
                    updatedAt: now,
                  }
                : r
            ),
            auditLogs: [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'UPDATE',
                objectType: 'Sinkron Master Laporan Obat PKK',
                objectLabel: rep.documentId,
                newValue: `${updatedCount} obat diperbarui, ${addedCount} obat baru`,
              }),
              ...prev.auditLogs,
            ].slice(0, 500),
          }));
        }

        return { ok: true, updatedCount, addedCount };
      }

      const activeMasterOfType = store.items.filter(
        (i) => !i.archived && i.jenis === rep.jenis
      );
      const byId = new Map(activeMasterOfType.map((i) => [i.id, i]));
      const byCode = new Map(
        activeMasterOfType
          .filter((i) => i.codeItem)
          .map((i) => [i.codeItem.trim().toLowerCase(), i])
      );
      const byName = new Map(
        activeMasterOfType.map((i) => [i.itemName.trim().toLowerCase(), i])
      );

      const matchedMasterIds = new Set<string>();
      const nextRows: ReportCheckRow[] = (rep.checkRows || []).map((row) => {
        const master =
          byId.get(row.itemId) ||
          (row.codeItem ? byCode.get(row.codeItem.trim().toLowerCase()) : undefined) ||
          byName.get(row.itemName.trim().toLowerCase());
        if (!master) return row;
        matchedMasterIds.add(master.id);
        const changed =
          row.itemId !== master.id ||
          row.minStock !== master.minStock ||
          row.location !== master.location ||
          row.kategori !== master.kategori ||
          row.codeItem !== master.codeItem ||
          row.itemName !== master.itemName ||
          row.uom !== master.uom;
        if (changed) updatedCount += 1;
        const updatedRow: ReportCheckRow = {
          ...row,
          itemId: master.id,
          kategori: master.kategori,
          codeItem: master.codeItem,
          itemName: master.itemName,
          uom: master.uom,
          minStock: master.minStock,
          location: master.location,
        };
        if (!row.notesManual && isLegacyOrEmptyRemark(row.notes)) {
          const autoText = computeAutoCheckRowRemark(updatedRow, getStoredLanguage()).text;
          if (updatedRow.notes !== autoText) {
            updatedRow.notes = autoText;
            updatedRow.notesManual = false;
          }
        }
        return updatedRow;
      });

      // Append active master items of this type not yet in the draft report
      for (const master of activeMasterOfType) {
        if (!matchedMasterIds.has(master.id)) {
          addedCount += 1;
          const draftRow: ReportCheckRow = {
            itemId: master.id,
            kategori: master.kategori,
            codeItem: master.codeItem,
            itemName: master.itemName,
            uom: master.uom,
            stokAwal: master.currentStock,
            terima: 0,
            pakai: 0,
            stockAkhir: master.currentStock,
            minStock: master.minStock,
            location: master.location,
            notes: master.notes,
          };
          const hasCustomMasterNote = !isLegacyOrEmptyRemark(master.notes);
          draftRow.notes = hasCustomMasterNote
            ? master.notes
            : computeAutoCheckRowRemark(draftRow, getStoredLanguage()).text;
          draftRow.notesManual = hasCustomMasterNote;
          nextRows.push(draftRow);
        }
      }

      commit((prev) => ({
        ...prev,
        reports: prev.reports.map((r) =>
          r.id === reportId
            ? {
                ...r,
                checkRows: nextRows,
                version: r.version + 1,
                versions: [
                  {
                    version: r.version + 1,
                    savedAt: now,
                    savedBy: actor.name,
                    note: `Sinkronisasi Master Item (${updatedCount} diperbarui, ${addedCount} ditambahkan)`,
                  },
                  ...r.versions,
                ],
                docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
                updatedAt: now,
              }
            : r
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Sinkron Master Laporan',
            objectLabel: rep.documentId,
            newValue: `${updatedCount} item diperbarui, ${addedCount} baru ditambahkan`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true, updatedCount, addedCount };
    },
    [commit, store.inventories, store.items, store.reports]
  );

  const recalculateReportRemarks = useCallback(
    (
      reportId: string,
      resetManualOverrides: boolean,
      actor: User
    ): { ok: boolean; updatedCount: number; error?: string } => {
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep || !rep.checkRows) {
        return {
          ok: false,
          updatedCount: 0,
          error: trRef.current('Laporan stok tidak ditemukan.', 'Stock report not found.'),
        };
      }
      if (rep.locked) {
        return {
          ok: false,
          updatedCount: 0,
          error: trRef.current(
            'Laporan Final terkunci tidak dapat diubah.',
            'Locked Final reports cannot be modified.'
          ),
        };
      }

      const now = new Date().toISOString();
      const lang = getStoredLanguage();
      let updatedCount = 0;
      const nextRows: ReportCheckRow[] = rep.checkRows.map((row) => {
        const isManual = row.notesManual === true || (!isLegacyOrEmptyRemark(row.notes) && row.notesManual !== false);
        if (isManual && !resetManualOverrides) return row;
        const nextText = computeAutoCheckRowRemark(row, lang).text;
        if (row.notes !== nextText || row.notesManual !== false) {
          updatedCount += 1;
        }
        return {
          ...row,
          notes: nextText,
          notesManual: false,
        };
      });

      commit((prev) => ({
        ...prev,
        reports: prev.reports.map((r) =>
          r.id === reportId
            ? {
                ...r,
                checkRows: nextRows,
                version: r.version + 1,
                versions: [
                  {
                    version: r.version + 1,
                    savedAt: now,
                    savedBy: actor.name,
                    note: resetManualOverrides
                      ? `Reset seluruh kolom Keterangan ke hasil otomatis (${updatedCount} baris)`
                      : `Hitung ulang Keterangan otomatis (${updatedCount} baris diperbarui)`,
                  },
                  ...r.versions,
                ],
                docHash: computeDocHash(JSON.stringify({ id: r.documentId, nextRows })),
                updatedAt: now,
              }
            : r
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Keterangan Otomatis Laporan',
            objectLabel: rep.documentId,
            newValue: `${updatedCount} baris diperbarui`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true, updatedCount };
    },
    [commit, store.reports]
  );

  const importReportDataFromExcel = useCallback(
    (
      options: {
        mode: 'REPLACE_ACTIVE' | 'CREATE_NEW';
        targetReportId?: string;
        jenis: ReportType;
        period: string;
        placeDateText: string;
        checkRows?: ReportCheckRow[];
        inventoryRows?: ReportInventoryRow[];
        syncToMaster: boolean;
        confirmResetSignatures?: boolean;
      },
      actor: User
    ): {
      ok: boolean;
      report?: MonthlyReport;
      requiresSignatureResetConfirm?: boolean;
      error?: string;
    } => {
      const now = new Date().toISOString();
      const {
        mode,
        targetReportId,
        jenis,
        period,
        placeDateText,
        checkRows,
        inventoryRows,
        syncToMaster,
        confirmResetSignatures = false,
      } = options;

      if (mode === 'REPLACE_ACTIVE') {
        const rep = store.reports.find((r) => r.id === targetReportId);
        if (!rep) {
          return { ok: false, error: trRef.current('Laporan target tidak ditemukan.', 'Target report not found.') };
        }
        if (rep.locked) {
          return {
            ok: false,
            error: trRef.current(
              'Laporan Final yang terkunci tidak dapat ditimpa. Pilih opsi "Buat sebagai Laporan Draft Baru".',
              'Locked Final reports cannot be overwritten. Choose "Create as New Draft Report".'
            ),
          };
        }
        const hasAnySignature = rep.signatureGroups.some((g) =>
          g.slots.some((s) => s.status === 'SIGNED')
        );
        if (hasAnySignature && !confirmResetSignatures) {
          return { ok: false, requiresSignatureResetConfirm: true };
        }

        const nextGroups: SignatureGroup[] = hasAnySignature
          ? rep.signatureGroups.map((g) => ({
              ...g,
              slots: g.slots.map((s) => ({
                ...s,
                status: 'PENDING',
                signedByUserId: undefined,
                signedByName: undefined,
                signedAt: undefined,
                signatureImageUrl: undefined,
              })),
            }))
          : rep.signatureGroups;

        const updatedRep: MonthlyReport = {
          ...rep,
          checkRows: jenis === 'INVENTARIS_OVERHEAD' ? undefined : checkRows || [],
          inventoryRows: jenis === 'INVENTARIS_OVERHEAD' ? inventoryRows || [] : undefined,
          signatureGroups: nextGroups,
          status: hasAnySignature ? 'DRAFT' : rep.status,
          version: rep.version + 1,
          versions: [
            {
              version: rep.version + 1,
              savedAt: now,
              savedBy: actor.name,
              note: `Impor & penyesuaian otomatis dari Excel (${
                jenis === 'INVENTARIS_OVERHEAD'
                  ? `${(inventoryRows || []).length} aset`
                  : `${(checkRows || []).length} baris item`
              })`,
            },
            ...rep.versions,
          ],
          docHash: computeDocHash(
            JSON.stringify({ id: rep.documentId, checkRows, inventoryRows })
          ),
          updatedAt: now,
        };

        commit((prev) => {
          let nextItems = prev.items;
          let nextInventories = prev.inventories;

          if (syncToMaster && jenis !== 'INVENTARIS_OVERHEAD' && checkRows) {
            const byId = new Map(checkRows.map((row) => [row.itemId, row]));
            nextItems = prev.items.map((item) => {
              const imported = byId.get(item.id);
              if (!imported) return item;
              return {
                ...item,
                kategori: imported.kategori || item.kategori,
                codeItem: imported.codeItem || item.codeItem,
                itemName: imported.itemName || item.itemName,
                uom: imported.uom || item.uom,
                minStock: imported.minStock,
                currentStock: Math.max(0, imported.stockAkhir),
                location: imported.location || item.location,
                notes: imported.notes || item.notes,
                updatedAt: now,
              };
            });
          } else if (syncToMaster && jenis === 'INVENTARIS_OVERHEAD' && inventoryRows) {
            const byId = new Map(inventoryRows.map((row) => [row.inventoryId, row]));
            nextInventories = prev.inventories.map((inv) => {
              const imported = byId.get(inv.id);
              if (!imported) return inv;
              return {
                ...inv,
                kategori: imported.kategori || inv.kategori,
                itemName: imported.itemName || inv.itemName,
                qty: imported.qty,
                uom: imported.uom || inv.uom,
                location: imported.location || inv.location,
                condition: imported.condition,
                notes: imported.notes || inv.notes,
                updatedAt: now,
              };
            });
          }

          return {
            ...prev,
            items: nextItems,
            inventories: nextInventories,
            reports: prev.reports.map((r) => (r.id === rep.id ? updatedRep : r)),
            auditLogs: [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'IMPORT',
                objectType: 'Impor Excel Laporan',
                objectLabel: `${rep.documentId} (${rep.periodLabel})`,
                newValue: `${
                  jenis === 'INVENTARIS_OVERHEAD'
                    ? (inventoryRows || []).length
                    : (checkRows || []).length
                } baris${syncToMaster ? ' + Sinkron Master' : ''}`,
              }),
              ...prev.auditLogs,
            ],
          };
        });

        return { ok: true, report: updatedRep };
      }

      // CREATE_NEW
      const tpl =
        store.templates.find((t) => t.jenis === jenis && t.isDefault) || store.templates[0];
      const signatureGroups: SignatureGroup[] = tpl.groups.map((g) => ({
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

      const prefixCode =
        jenis === 'OFFICE_SUPPLIES' ? 'OS' : jenis === 'OVERHEAD_GOODS' ? 'OG' : 'INV';
      const existingDocIds = new Set(store.reports.map((r) => r.documentId));
      let seq = store.reports.length + 1;
      let documentId = `DOC-HR-${prefixCode}-${period.replace('-', '')}-${String(seq).padStart(2, '0')}`;
      while (existingDocIds.has(documentId)) {
        seq += 1;
        documentId = `DOC-HR-${prefixCode}-${period.replace('-', '')}-${String(seq).padStart(2, '0')}`;
      }

      const title =
        jenis === 'OFFICE_SUPPLIES'
          ? 'LIST PENGECHEKAN BARANG OFFICE SUPPLIES'
          : jenis === 'OVERHEAD_GOODS'
          ? 'LIST PENGECHEKAN BARANG OVERHEAD GOODS'
          : 'LIST INVENTARIS OVERHEAD';

      const createdRep: MonthlyReport = {
        id: `rep-${jenis.toLowerCase()}-${period}-${Date.now()}`,
        documentId,
        docHash: computeDocHash(JSON.stringify({ documentId, period, checkRows, inventoryRows })),
        jenis,
        title,
        period,
        periodLabel:
          jenis === 'INVENTARIS_OVERHEAD' ? formatPeriodLong(period) : formatPeriodShort(period),
        department:
          jenis === 'INVENTARIS_OVERHEAD' ? 'Human Resource' : store.settings.department,
        section: store.settings.section,
        placeDateText,
        status: 'DRAFT',
        checkRows: jenis === 'INVENTARIS_OVERHEAD' ? undefined : checkRows || [],
        inventoryRows: jenis === 'INVENTARIS_OVERHEAD' ? inventoryRows || [] : undefined,
        signatureGroups,
        templateId: tpl.id,
        locked: false,
        version: 1,
        versions: [
          {
            version: 1,
            savedAt: now,
            savedBy: actor.name,
            note: `Dibuat otomatis dari impor Excel (${
              jenis === 'INVENTARIS_OVERHEAD'
                ? `${(inventoryRows || []).length} aset`
                : `${(checkRows || []).length} baris item`
            })`,
          },
        ],
        rejectionHistory: [],
        createdAt: now,
        updatedAt: now,
      };

      commit((prev) => {
        let nextItems = prev.items;
        let nextInventories = prev.inventories;

        if (syncToMaster && jenis !== 'INVENTARIS_OVERHEAD' && checkRows) {
          const byId = new Map(checkRows.map((row) => [row.itemId, row]));
          nextItems = prev.items.map((item) => {
            const imported = byId.get(item.id);
            if (!imported) return item;
            return {
              ...item,
              kategori: imported.kategori || item.kategori,
              codeItem: imported.codeItem || item.codeItem,
              itemName: imported.itemName || item.itemName,
              uom: imported.uom || item.uom,
              minStock: imported.minStock,
              currentStock: Math.max(0, imported.stockAkhir),
              location: imported.location || item.location,
              notes: imported.notes || item.notes,
              updatedAt: now,
            };
          });
        } else if (syncToMaster && jenis === 'INVENTARIS_OVERHEAD' && inventoryRows) {
          const byId = new Map(inventoryRows.map((row) => [row.inventoryId, row]));
          nextInventories = prev.inventories.map((inv) => {
            const imported = byId.get(inv.id);
            if (!imported) return inv;
            return {
              ...inv,
              kategori: imported.kategori || inv.kategori,
              itemName: imported.itemName || inv.itemName,
              qty: imported.qty,
              uom: imported.uom || inv.uom,
              location: imported.location || inv.location,
              condition: imported.condition,
              notes: imported.notes || inv.notes,
              updatedAt: now,
            };
          });
        }

        return {
          ...prev,
          items: nextItems,
          inventories: nextInventories,
          reports: [createdRep, ...prev.reports],
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'IMPORT',
              objectType: 'Impor Excel Laporan Baru',
              objectLabel: `${createdRep.documentId} (${createdRep.periodLabel})`,
              newValue: `${
                jenis === 'INVENTARIS_OVERHEAD'
                  ? (inventoryRows || []).length
                  : (checkRows || []).length
              } baris${syncToMaster ? ' + Sinkron Master' : ''}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { ok: true, report: createdRep };
    },
    [commit, store.reports, store.settings, store.templates]
  );

  const signReportSlot = useCallback(
    (
      reportId: string,
      groupId: string,
      slotId: string,
      signatureDataUrl: string,
      actor: User
    ): { ok: boolean; error?: string; becameFinal?: boolean } => {
      const report = store.reports.find((r) => r.id === reportId);
      if (!report) {
        return { ok: false, error: trRef.current('Laporan tidak ditemukan.', 'Report not found.') };
      }
      if (report.locked) {
        return {
          ok: false,
          error: trRef.current('Laporan sudah Final dan terkunci.', 'Report is already Final and locked.'),
        };
      }

      const group = report.signatureGroups.find((g) => g.id === groupId);
      const slot = group?.slots.find((s) => s.id === slotId);
      if (!group || !slot) {
        return {
          ok: false,
          error: trRef.current('Slot tanda tangan tidak ditemukan.', 'Signature slot not found.'),
        };
      }

      if (actor.role !== 'SUPER_ADMIN' && slot.allowedUserId !== actor.id) {
        return {
          ok: false,
          error: trRef.current(
            `Slot ini dikhususkan untuk ${slot.name} (${slot.jabatan}).`,
            `This slot is designated for ${slot.name} (${slot.jabatan}).`
          ),
        };
      }

      // Enforce stage order: DILAPORKAN -> DICHECK -> MENGETAHUI
      const dilGroup = report.signatureGroups.find((g) => g.stage === 'DILAPORKAN');
      const dicGroup = report.signatureGroups.find((g) => g.stage === 'DICHECK');
      const dilDone = !dilGroup || dilGroup.slots.every((s) => s.status === 'SIGNED');
      const dicDone = !dicGroup || dicGroup.slots.every((s) => s.status === 'SIGNED');

      if (group.stage === 'DICHECK' && !dilDone) {
        return {
          ok: false,
          error: trRef.current(
            'Tahap "Dilaporkan oleh" harus ditandatangani terlebih dahulu.',
            'The "Reported by" stage must be signed first.'
          ),
        };
      }
      if (group.stage === 'MENGETAHUI' && (!dilDone || !dicDone)) {
        return {
          ok: false,
          error: trRef.current(
            'Seluruh slot pada tahap "Dicheck oleh" harus selesai terlebih dahulu.',
            'All slots in the "Checked by" stage must be completed first.'
          ),
        };
      }

      const now = new Date().toISOString();
      const finalizedBox: { report: MonthlyReport | null } = { report: null };

      commit((prev) => {
        const nextReports = prev.reports.map((r) => {
          if (r.id !== reportId) return r;
          const nextGroups = r.signatureGroups.map((g) =>
            g.id !== groupId
              ? g
              : {
                  ...g,
                  slots: g.slots.map((s) =>
                    s.id !== slotId
                      ? s
                      : {
                          ...s,
                          status: 'SIGNED' as const,
                          signedByUserId: actor.id,
                          signedByName: actor.name,
                          signedAt: now,
                          signatureImageUrl: signatureDataUrl,
                        }
                  ),
                }
          );
          const nextStage = computeStageFromGroups(nextGroups);
          const isFinal = nextStage === 'FINAL';
          const hashSource = JSON.stringify({
            documentId: r.documentId,
            period: r.period,
            rows: r.checkRows || r.inventoryRows || r.pkkRows,
            signatures: nextGroups.map((g) =>
              g.slots.map((s) => ({ id: s.id, at: s.signedAt, by: s.signedByName }))
            ),
          });
          const nextRep: MonthlyReport = {
            ...r,
            signatureGroups: nextGroups,
            status: nextStage,
            locked: isFinal,
            docHash: computeDocHash(hashSource),
            updatedAt: now,
          };
          if (isFinal) {
            finalizedBox.report = nextRep;
          }
          return nextRep;
        });

        const updatedReport = nextReports.find((r) => r.id === reportId)!;
        const newNotifs: AppNotification[] = [];
        if (updatedReport.status === 'FINAL') {
          newNotifs.push({
            id: `notif-fin-${Date.now()}`,
            title: trRef.current('Laporan Resmi Final & Siap Diarsipkan', 'Official Report Finalized & Ready to Archive'),
            message: trRef.current(
              `${updatedReport.documentId} (${updatedReport.periodLabel}) telah lengkap ditandatangani hingga kewenangan akhir. Admin / Super Admin kini dapat memindahkannya ke Arsip Dokumen.`,
              `${updatedReport.documentId} (${updatedReport.periodLabel}) is fully signed through the final authority. Admin / Super Admin can now move it to Document Archive.`
            ),
            type: 'LAPORAN',
            targetRoles: ['STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER', 'SUPER_ADMIN'],
            linkTo: '/app/reports',
            read: false,
            createdAt: now,
          });
        } else {
          // Notify next pending signers
          const nextPendingStage = updatedReport.status;
          const nextGroup = updatedReport.signatureGroups.find((g) => g.stage === nextPendingStage);
          nextGroup?.slots
            .filter((s) => s.status === 'PENDING')
            .forEach((s) => {
              newNotifs.push({
                id: `notif-next-${Date.now()}-${s.id}`,
                title: trRef.current(
                  `Menunggu Tanda Tangan (${nextGroup.label.replace(',', '')})`,
                  `Awaiting Signature (${nextGroup.label.replace(',', '')})`
                ),
                message: trRef.current(
                  `${updatedReport.title} periode ${updatedReport.periodLabel} siap ditandatangani.`,
                  `${updatedReport.title} (${updatedReport.periodLabel}) is ready for your signature.`
                ),
                type: 'TANDA_TANGAN',
                targetUserId: s.allowedUserId,
                linkTo: '/app/signatures',
                read: false,
                createdAt: now,
              });
            });
        }

        return {
          ...prev,
          reports: nextReports,
          notifications: [...newNotifs, ...prev.notifications],
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'SIGN',
              objectType: 'Tanda Tangan Digital',
              objectLabel: `${updatedReport.documentId} — ${group.label} ${slot.name}`,
              oldValue: report.status,
              newValue: updatedReport.status,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { ok: true, becameFinal: Boolean(finalizedBox.report) };
    },
    [commit, store.reports]
  );

  const rejectReport = useCallback(
    (reportId: string, note: string, actor: User) => {
      const now = new Date().toISOString();
      commit((prev) => {
        const rep = prev.reports.find((r) => r.id === reportId);
        if (!rep || rep.locked) return prev;

        return {
          ...prev,
          reports: prev.reports.map((r) => {
            if (r.id !== reportId) return r;
            const resetGroups = r.signatureGroups.map((g) => ({
              ...g,
              slots: g.slots.map((s) => ({
                ...s,
                status: 'PENDING' as const,
                signedByUserId: undefined,
                signedByName: undefined,
                signedAt: undefined,
                signatureImageUrl: undefined,
              })),
            }));
            return {
              ...r,
              status: 'DRAFT' as const,
              signatureGroups: resetGroups,
              rejectionHistory: [
                {
                  at: now,
                  byName: actor.name,
                  stage: r.status,
                  note: note || 'Dikembalikan untuk revisi data',
                },
                ...r.rejectionHistory,
              ],
              updatedAt: now,
            };
          }),
          notifications: [
            {
              id: `notif-rej-${Date.now()}`,
              title: trRef.current('Laporan Dikembalikan ke Draft', 'Report Returned to Draft'),
              message: trRef.current(
                `${rep.documentId} ditolak oleh ${actor.name}: "${note || 'Perlu revisi'}"`,
                `${rep.documentId} was rejected by ${actor.name}: "${note || 'Needs revision'}"`
              ),
              type: 'LAPORAN',
              targetRoles: ['STAFF', 'SUPER_ADMIN'],
              linkTo: '/app/reports',
              read: false,
              createdAt: now,
            },
            ...prev.notifications,
          ],
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'REJECT',
              objectType: 'Laporan Bulanan',
              objectLabel: rep.documentId,
              oldValue: rep.status,
              newValue: `DRAFT (${note})`,
            }),
            ...prev.auditLogs,
          ],
        };
      });
    },
    [commit]
  );

  const applyTemplateToReport = useCallback(
    (reportId: string, templateId: string, actor: User) => {
      const now = new Date().toISOString();
      commit((prev) => {
        const tpl = prev.templates.find((t) => t.id === templateId);
        if (!tpl) return prev;
        return {
          ...prev,
          reports: prev.reports.map((r) => {
            if (r.id !== reportId || r.locked) return r;
            const nextGroups = buildSignatureGroupsFromTemplate(tpl);
            return {
              ...r,
              templateId: tpl.id,
              signatureGroups: nextGroups,
              status: 'DRAFT',
              updatedAt: now,
            };
          }),
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Template Tanda Tangan Laporan',
              objectLabel: `${reportId} -> ${tpl.name}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });
    },
    [commit]
  );

  const upsertSignatureTemplate = useCallback(
    (
      tpl: SignatureTemplate,
      actor: User,
      options?: { silentAudit?: boolean }
    ): { updatedReportCount: number } => {
      const cleanTpl: SignatureTemplate = {
        ...tpl,
        groups: tpl.groups.map((g, gIdx) => ({
          ...g,
          order: g.order ?? gIdx + 1,
          slots: g.slots.map((s, sIdx) => ({
            ...s,
            order: sIdx + 1,
          })),
        })),
      };
      const now = new Date().toISOString();

      const syncEligibleReports = (reports: MonthlyReport[]) => {
        let count = 0;
        const nextReports = reports.map((r) => {
          if (r.locked || r.status === 'FINAL') return r;
          if (r.jenis !== cleanTpl.jenis) return r;
          const matchesTemplate =
            r.templateId === cleanTpl.id || (cleanTpl.isDefault && r.status === 'DRAFT');
          if (!matchesTemplate) return r;

          const nextGroups = buildSignatureGroupsFromTemplate(cleanTpl, r.signatureGroups);
          const computedStage = computeStageFromGroups(nextGroups);
          const safeStage: WorkflowStage =
            computedStage === 'FINAL' ? 'MENGETAHUI' : computedStage;

          const changed =
            r.templateId !== cleanTpl.id ||
            r.status !== safeStage ||
            JSON.stringify(r.signatureGroups) !== JSON.stringify(nextGroups);

          if (!changed) return r;
          count += 1;
          return {
            ...r,
            templateId: cleanTpl.id,
            signatureGroups: nextGroups,
            status: safeStage,
            updatedAt: now,
          };
        });
        return { nextReports, count };
      };

      const previewSync = syncEligibleReports(storeRef.current.reports);

      commit((prev) => {
        const exists = prev.templates.some((t) => t.id === cleanTpl.id);
        let templates = exists
          ? prev.templates.map((t) => (t.id === cleanTpl.id ? cleanTpl : t))
          : [...prev.templates, cleanTpl];
        if (cleanTpl.isDefault) {
          templates = templates.map((t) =>
            t.jenis === cleanTpl.jenis && t.id !== cleanTpl.id ? { ...t, isDefault: false } : t
          );
        }

        const { nextReports, count } = syncEligibleReports(prev.reports);
        const nextAuditLogs = options?.silentAudit
          ? prev.auditLogs
          : [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: exists ? 'UPDATE' : 'CREATE',
                objectType: 'Template Tanda Tangan',
                objectLabel: cleanTpl.name,
                newValue:
                  count > 0
                    ? `Disimpan & disinkronkan ke ${count} laporan draft/aktif`
                    : 'Disimpan ke master template',
              }),
              ...prev.auditLogs,
            ];

        return {
          ...prev,
          templates,
          reports: count > 0 ? nextReports : prev.reports,
          auditLogs: nextAuditLogs,
        };
      });

      return { updatedReportCount: previewSync.count };
    },
    [commit]
  );

  const deleteSignatureTemplate = useCallback(
    (tplId: string, actor: User) => {
      commit((prev) => ({
        ...prev,
        templates: prev.templates.filter((t) => t.id !== tplId),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Template Tanda Tangan',
            objectLabel: tplId,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const sendReminderNotification = useCallback(
    (reportId: string, actor: User) => {
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep) return;
      const now = new Date().toISOString();
      const pendingSlots = rep.signatureGroups.flatMap((g) =>
        g.slots.filter((s) => s.status === 'PENDING').map((s) => ({ group: g.label, slot: s }))
      );
      if (pendingSlots.length === 0) return;

      const newNotifs: AppNotification[] = pendingSlots.map((p, i) => ({
        id: `notif-rem-${Date.now()}-${i}`,
        title: trRef.current('Pengingat Tanda Tangan Laporan', 'Report Signature Reminder'),
        message: trRef.current(
          `${actor.name} mengingatkan Anda untuk menandatangani ${rep.title} (${rep.periodLabel}).`,
          `${actor.name} reminds you to sign ${rep.title} (${rep.periodLabel}).`
        ),
        type: 'PENGINGAT',
        targetUserId: p.slot.allowedUserId,
        linkTo: '/app/signatures',
        read: false,
        createdAt: now,
      }));

      commit((prev) => ({
        ...prev,
        notifications: [...newNotifs, ...prev.notifications],
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Pengingat Tanda Tangan',
            objectLabel: `${rep.documentId} (${pendingSlots.length} penanda tangan)`,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit, store.reports]
  );

  const getNextPartId = useCallback(
    (prefix: PartPrefix): string => {
      const matching = store.inventories.filter((inv) => inv.prefix === prefix);
      let maxNum = 0;
      matching.forEach((m) => {
        const numPart = Number(m.partId.split('-')[1]);
        if (Number.isFinite(numPart) && numPart > maxNum) maxNum = numPart;
      });
      return `${prefix}-${String(maxNum + 1).padStart(2, '0')}`;
    },
    [store.inventories]
  );

  const upsertInventoryItem = useCallback(
    (
      input: Omit<OverheadInventoryItem, 'id' | 'partId' | 'mutations' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        partId?: string;
      },
      actor: User
    ): OverheadInventoryItem => {
      const now = new Date().toISOString();
      const existing = input.id ? store.inventories.find((x) => x.id === input.id) : undefined;
      const partId = existing ? existing.partId : input.partId || getNextPartId(input.prefix);
      const saved: OverheadInventoryItem = existing
        ? (() => {
            const nextQty = Math.max(0, Number(input.qty) || 0);
            const qtyDiff = nextQty - existing.qty;
            const condChanged = input.condition !== existing.condition;
            const nextMutations = [...existing.mutations];
            if (qtyDiff !== 0 || condChanged) {
              const mutType: 'IN' | 'OUT' | 'KONDISI' =
                qtyDiff > 0 ? 'IN' : qtyDiff < 0 ? 'OUT' : 'KONDISI';
              nextMutations.unshift({
                id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                date: now.slice(0, 10),
                type: mutType,
                qty: Math.abs(qtyDiff),
                note:
                  mutType === 'KONDISI'
                    ? `Update kondisi ke ${input.condition}`
                    : `Pembaruan QTY Master (${existing.qty} → ${nextQty})`,
                byName: actor.name,
              });
            }
            return {
              ...existing,
              ...input,
              qty: nextQty,
              id: existing.id,
              partId,
              mutations: nextMutations,
              updatedAt: now,
            };
          })()
        : {
            ...input,
            id: `inv-${Date.now()}`,
            partId,
            mutations: [
              {
                id: `mut-${Date.now()}`,
                date: now.slice(0, 10),
                type: 'IN',
                qty: input.qty,
                note: 'Pendaftaran aset inventaris baru',
                byName: actor.name,
              },
            ],
            createdAt: now,
            updatedAt: now,
          };

      commit((prev) => {
        const nextInventories = existing
          ? prev.inventories.map((i) => (i.id === saved.id ? saved : i))
          : [...prev.inventories, saved];
        const nextReports = syncInventoriesToDraftReports(prev.reports, nextInventories, now);
        return {
          ...prev,
          inventories: nextInventories,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: existing ? 'UPDATE' : 'CREATE',
              objectType: 'Inventaris Overhead',
              objectLabel: `${saved.partId} — ${saved.itemName}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });
      return saved;
    },
    [commit, getNextPartId, store.inventories]
  );

  const recordInventoryMutation = useCallback(
    (
      inventoryId: string,
      type: 'IN' | 'OUT' | 'KONDISI',
      qty: number,
      condition: 'BAGUS' | 'RUSAK',
      note: string,
      actor: User,
      mutationDate?: string
    ) => {
      const now = new Date().toISOString();
      const effectiveDate =
        mutationDate && /^\d{4}-\d{2}-\d{2}$/.test(mutationDate)
          ? mutationDate
          : now.slice(0, 10);

      commit((prev) => {
        const nextInventories = prev.inventories.map((inv) => {
          if (inv.id !== inventoryId) return inv;
          const nextQty =
            type === 'IN' ? inv.qty + qty : type === 'OUT' ? Math.max(0, inv.qty - qty) : inv.qty;
          return {
            ...inv,
            qty: nextQty,
            condition,
            mutations: [
              {
                id: `mut-${Date.now()}`,
                date: effectiveDate,
                type,
                qty,
                note: note || (type === 'KONDISI' ? `Update kondisi: ${condition}` : `Mutasi ${type}`),
                byName: actor.name,
              },
              ...inv.mutations,
            ],
            updatedAt: now,
          };
        });
        const nextReports = syncInventoriesToDraftReports(prev.reports, nextInventories, now);
        const target = prev.inventories.find((i) => i.id === inventoryId);
        return {
          ...prev,
          inventories: nextInventories,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Mutasi Inventaris',
              objectLabel: target
                ? `${target.partId} — ${target.itemName} (${type} ${qty})`
                : `${inventoryId} (${type} ${qty})`,
              newValue: `${effectiveDate} · ${note || condition}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });
    },
    [commit]
  );

  const getInvMutationDelta = (type: 'IN' | 'OUT' | 'KONDISI', qty: number): number => {
    if (type === 'IN') return Math.abs(qty);
    if (type === 'OUT') return -Math.abs(qty);
    return 0;
  };

  const updateInventoryMutation = useCallback(
    (
      inventoryId: string,
      mutationId: string,
      updates: {
        date: string;
        type: 'IN' | 'OUT' | 'KONDISI';
        qty: number;
        condition?: 'BAGUS' | 'RUSAK';
        note: string;
      },
      actor: User
    ): { ok: boolean; error?: string } => {
      const targetInv = storeRef.current.inventories.find((i) => i.id === inventoryId);
      if (!targetInv) {
        return {
          ok: false,
          error: trRef.current('Aset inventaris tidak ditemukan.', 'Inventory asset not found.'),
        };
      }
      const existingMut = targetInv.mutations.find((m) => m.id === mutationId);
      if (!existingMut) {
        return {
          ok: false,
          error: trRef.current('Riwayat mutasi tidak ditemukan.', 'Mutation history record not found.'),
        };
      }

      const cleanQty = updates.type === 'KONDISI' ? 0 : Math.max(1, Math.round(Number(updates.qty) || 0));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(updates.date)) {
        return {
          ok: false,
          error: trRef.current('Format tanggal tidak valid.', 'Invalid date format.'),
        };
      }

      const oldDelta = getInvMutationDelta(existingMut.type, existingMut.qty);
      const newDelta = getInvMutationDelta(updates.type, cleanQty);
      const qtyDiff = newDelta - oldDelta;
      if (targetInv.qty + qtyDiff < 0) {
        return {
          ok: false,
          error: trRef.current(
            `Perubahan membuat QTY aset "${targetInv.itemName}" menjadi negatif (QTY saat ini ${targetInv.qty}).`,
            `Change would make "${targetInv.itemName}" asset QTY negative (current QTY ${targetInv.qty}).`
          ),
        };
      }

      const now = new Date().toISOString();
      commit((prev) => {
        const nextInventories = prev.inventories.map((inv) => {
          if (inv.id !== inventoryId) return inv;
          return {
            ...inv,
            qty: Math.max(0, inv.qty + qtyDiff),
            condition: updates.condition ?? inv.condition,
            mutations: inv.mutations.map((m) =>
              m.id === mutationId
                ? {
                    ...m,
                    date: updates.date,
                    type: updates.type,
                    qty: cleanQty,
                    note: updates.note.trim() || m.note,
                  }
                : m
            ),
            updatedAt: now,
          };
        });
        const nextReports = syncInventoriesToDraftReports(prev.reports, nextInventories, now);
        return {
          ...prev,
          inventories: nextInventories,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Logbook Mutasi Inventaris',
              objectLabel: `${targetInv.partId} — ${targetInv.itemName}`,
              oldValue: `${existingMut.date} · ${existingMut.type} (${existingMut.qty}) · ${existingMut.note}`,
              newValue: `${updates.date} · ${updates.type} (${cleanQty}) · ${updates.note.trim()}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const deleteInventoryMutation = useCallback(
    (inventoryId: string, mutationId: string, actor: User): { ok: boolean; error?: string } => {
      const targetInv = storeRef.current.inventories.find((i) => i.id === inventoryId);
      if (!targetInv) {
        return {
          ok: false,
          error: trRef.current('Aset inventaris tidak ditemukan.', 'Inventory asset not found.'),
        };
      }
      const existingMut = targetInv.mutations.find((m) => m.id === mutationId);
      if (!existingMut) {
        return {
          ok: false,
          error: trRef.current('Riwayat mutasi tidak ditemukan.', 'Mutation history record not found.'),
        };
      }

      const oldDelta = getInvMutationDelta(existingMut.type, existingMut.qty);
      if (targetInv.qty - oldDelta < 0) {
        return {
          ok: false,
          error: trRef.current(
            `Tidak dapat menghapus mutasi masuk ini karena QTY aset "${targetInv.itemName}" saat ini (${targetInv.qty}) lebih kecil dari mutasi yang akan dibatalkan (${existingMut.qty}).`,
            `Cannot delete this incoming mutation because "${targetInv.itemName}" current QTY (${targetInv.qty}) is smaller than the mutation to reverse (${existingMut.qty}).`
          ),
        };
      }

      const now = new Date().toISOString();
      commit((prev) => {
        const nextInventories = prev.inventories.map((inv) => {
          if (inv.id !== inventoryId) return inv;
          return {
            ...inv,
            qty: Math.max(0, inv.qty - oldDelta),
            mutations: inv.mutations.filter((m) => m.id !== mutationId),
            updatedAt: now,
          };
        });
        const nextReports = syncInventoriesToDraftReports(prev.reports, nextInventories, now);
        return {
          ...prev,
          inventories: nextInventories,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'DELETE',
              objectType: 'Logbook Mutasi Inventaris',
              objectLabel: `${targetInv.partId} — ${targetInv.itemName} (${existingMut.type} ${existingMut.qty})`,
              oldValue: `${existingMut.date} · ${existingMut.note}`,
            }),
            ...prev.auditLogs,
          ].slice(0, 500),
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const deleteInventoryItem = useCallback(
    (inventoryId: string, actor: User): { ok: boolean; error?: string } => {
      const target = store.inventories.find((i) => i.id === inventoryId);
      if (!target) {
        return {
          ok: false,
          error: trRef.current('Aset inventaris tidak ditemukan.', 'Inventory asset not found.'),
        };
      }
      const now = new Date().toISOString();
      commit((prev) => {
        const nextInventories = prev.inventories.filter((i) => i.id !== inventoryId);
        const nextReports = syncInventoriesToDraftReports(prev.reports, nextInventories, now);
        return {
          ...prev,
          inventories: nextInventories,
          reports: nextReports,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'DELETE',
              objectType: 'Inventaris Overhead',
              objectLabel: `${target.partId} — ${target.itemName}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });
      return { ok: true };
    },
    [commit, store.inventories]
  );

  const upsertEmployee = useCallback(
    (
      emp: Omit<HrEmployee, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      actor: User
    ): {
      ok: boolean;
      employee?: HrEmployee;
      error?: string;
      superAdminSync?: {
        username: string;
        action: 'PROMOTED' | 'CREATED' | 'DEMOTED';
        defaultPassword?: string;
      };
    } => {
      const cleanName = emp.name.trim();
      const cleanNik = emp.nik.trim().toUpperCase();
      if (!cleanName) {
        return {
          ok: false,
          error: trRef.current('Nama karyawan wajib diisi.', 'Employee name is required.'),
        };
      }

      const currentEmployees = storeRef.current.employees || [];
      if (cleanNik) {
        const dupNik = currentEmployees.find(
          (e) => e.id !== emp.id && e.nik.trim().toUpperCase() === cleanNik
        );
        if (dupNik) {
          return {
            ok: false,
            error: trRef.current(
              `NIK "${cleanNik}" sudah terdaftar atas nama ${dupNik.name}.`,
              `Employee ID "${cleanNik}" is already registered to ${dupNik.name}.`
            ),
          };
        }
      }

      const now = new Date().toISOString();
      const existing = emp.id ? currentEmployees.find((e) => e.id === emp.id) : undefined;
      const saved: HrEmployee = existing
        ? {
            ...existing,
            nik: cleanNik,
            name: cleanName,
            section: emp.section,
            jabatan: emp.jabatan.trim(),
            active: emp.active,
            updatedAt: now,
          }
        : {
            id: `emp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            nik: cleanNik,
            name: cleanName,
            section: emp.section,
            jabatan: emp.jabatan.trim(),
            active: emp.active,
            createdAt: now,
            updatedAt: now,
          };

      let superAdminSyncResult: SuperAdminSyncResult['sync'];

      commit((prev) => {
        const list = prev.employees || [];
        const nextList = existing
          ? list.map((e) => (e.id === saved.id ? saved : e))
          : [saved, ...list];
        const userSync = syncSuperAdminUserForEmployee(prev.users, saved, existing);
        superAdminSyncResult = userSync.sync;

        const nextAudits: AuditLogEntry[] = [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: existing ? 'UPDATE' : 'CREATE',
            objectType: 'Karyawan Dept. HR',
            objectLabel: `${saved.name}${saved.nik ? ` (${saved.nik})` : ''} · ${saved.section}`,
          }),
        ];
        if (userSync.sync) {
          nextAudits.unshift(
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Hak Akses Super Admin',
              objectLabel:
                userSync.sync.action === 'CREATED'
                  ? `Akun Super Admin baru dibuat untuk ${saved.name} (@${userSync.sync.username})`
                  : userSync.sync.action === 'PROMOTED'
                  ? `Kewenangan penuh Super Admin diaktifkan untuk ${saved.name} (@${userSync.sync.username})`
                  : `Kewenangan Super Admin disesuaikan untuk ${saved.name} (@${userSync.sync.username})`,
            })
          );
        }

        return {
          ...prev,
          employees: nextList,
          users: userSync.users,
          auditLogs: [...nextAudits, ...prev.auditLogs],
        };
      });

      return {
        ok: true,
        employee: saved,
        superAdminSync: superAdminSyncResult
          ? {
              username: superAdminSyncResult.username,
              action: superAdminSyncResult.action,
              defaultPassword: superAdminSyncResult.defaultPassword,
            }
          : undefined,
      };
    },
    [commit, store.employees]
  );

  const deleteEmployee = useCallback(
    (id: string, actor: User) => {
      const target = (storeRef.current.employees || []).find((e) => e.id === id);
      if (!target) return;
      commit((prev) => ({
        ...prev,
        employees: (prev.employees || []).filter((e) => e.id !== id),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Karyawan Dept. HR',
            objectLabel: `${target.name}${target.nik ? ` (${target.nik})` : ''}`,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const importEmployeesBatch = useCallback(
    (
      rows: Array<{ nik: string; name: string; section: HrSection; jabatan: string }>,
      actor: User
    ): { added: number; updated: number; superAdminSynced: number } => {
      const now = new Date().toISOString();
      let added = 0;
      let updated = 0;
      let superAdminSynced = 0;

      commit((prev) => {
        const list = [...(prev.employees || [])];
        let nextUsers = prev.users;
        for (const r of rows) {
          const cleanName = r.name.trim();
          if (!cleanName) continue;
          const cleanNik = r.nik.trim().toUpperCase();

          const matchIdx = list.findIndex((e) =>
            cleanNik
              ? e.nik.trim().toUpperCase() === cleanNik
              : e.name.trim().toLowerCase() === cleanName.toLowerCase()
          );

          let savedEmp: HrEmployee;
          let prevEmp: HrEmployee | undefined;
          if (matchIdx >= 0) {
            prevEmp = list[matchIdx];
            savedEmp = {
              ...list[matchIdx],
              nik: cleanNik || list[matchIdx].nik,
              name: cleanName,
              section: r.section,
              jabatan: r.jabatan.trim() || list[matchIdx].jabatan,
              active: true,
              updatedAt: now,
            };
            list[matchIdx] = savedEmp;
            updated++;
          } else {
            savedEmp = {
              id: `emp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              nik: cleanNik,
              name: cleanName,
              section: r.section,
              jabatan: r.jabatan.trim(),
              active: true,
              createdAt: now,
              updatedAt: now,
            };
            list.push(savedEmp);
            added++;
          }

          const syncRes = syncSuperAdminUserForEmployee(nextUsers, savedEmp, prevEmp);
          nextUsers = syncRes.users;
          if (syncRes.sync && (syncRes.sync.action === 'CREATED' || syncRes.sync.action === 'PROMOTED')) {
            superAdminSynced += 1;
          }
        }

        return {
          ...prev,
          employees: list,
          users: nextUsers,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'IMPORT',
              objectType: 'Karyawan Dept. HR',
              objectLabel: `Import ${added} baru, ${updated} diperbarui${
                superAdminSynced > 0 ? ` · ${superAdminSynced} Super Admin disinkronkan` : ''
              }`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { added, updated, superAdminSynced };
    },
    [commit]
  );

  // Sinkronisasi otomatis satu-arah untuk karyawan aktif yang SUDAH berjabatan Super Admin (ADM)
  // agar akun sistemnya langsung mendapat hak akses penuh SUPER_ADMIN tanpa perlu edit ulang.
  useEffect(() => {
    const activeSuperAdminEmployees = (store.employees || []).filter(
      (e) => e.active && isSuperAdminJobTitle(e.jabatan)
    );
    if (activeSuperAdminEmployees.length === 0) return;

    const needsSync = activeSuperAdminEmployees.some((emp) => {
      const idx = findMatchingUserForEmployee(store.users, emp);
      if (idx < 0) return true;
      const u = store.users[idx];
      return u.role !== 'SUPER_ADMIN' || !u.active;
    });
    if (!needsSync) return;

    commit((prev) => {
      let nextUsers = prev.users;
      let anyChanged = false;
      for (const emp of prev.employees || []) {
        if (!emp.active || !isSuperAdminJobTitle(emp.jabatan)) continue;
        const res = syncSuperAdminUserForEmployee(nextUsers, emp);
        if (res.changed) {
          nextUsers = res.users;
          anyChanged = true;
        }
      }
      if (!anyChanged) return prev;
      return {
        ...prev,
        users: nextUsers,
      };
    });
  }, [commit, store.employees, store.users]);

  const createItemRequest = useCallback(
    (req: Omit<ItemRequest, 'id' | 'status'>, actor?: User): ItemRequest => {
      const uidSuffix = Math.random().toString(36).slice(2, 6);
      const created: ItemRequest = {
        ...req,
        id: `req-${Date.now()}-${uidSuffix}`,
        status: 'MENUNGGU',
        source: req.source || (actor ? 'ADMIN' : 'PORTAL_DEPAN'),
      };
      const now = new Date().toISOString();
      const totalUnits = created.items.reduce((s, it) => s + it.qty, 0);
      const pkkMedIds = new Set((storeRef.current.pkkMedicines || []).map((m) => m.id));
      const hasPkkItems = created.items.some(
        (it) => it.jenis === 'OBAT_PKK' || pkkMedIds.has(it.itemId)
      );
      const onlyPkkItems =
        created.items.length > 0 &&
        created.items.every((it) => it.jenis === 'OBAT_PKK' || pkkMedIds.has(it.itemId));
      const targetRoles: UserRole[] = hasPkkItems
        ? ['STAFF', 'SECTION_MANAGER', 'SUPER_ADMIN', 'PKK_STAFF']
        : ['STAFF', 'SECTION_MANAGER', 'SUPER_ADMIN'];

      commit((prev) => ({
        ...prev,
        itemRequests: [created, ...prev.itemRequests],
        notifications: [
          {
            id: `notif-req-${Date.now()}-${uidSuffix}`,
            title: onlyPkkItems
              ? trRef.current(
                  'Pengambilan Obat PKK Menunggu Approval',
                  'PKK Medicine Request Awaiting Approval'
                )
              : trRef.current(
                  'Pengambilan Barang Menunggu Approval',
                  'Supply Request Awaiting Approval'
                ),
            message: onlyPkkItems
              ? trRef.current(
                  `${created.requesterName} (${created.requesterSection}) mengajukan ${created.items.length} jenis obat PKK (${totalUnits} unit).`,
                  `${created.requesterName} (${created.requesterSection}) requested ${created.items.length} PKK medicine type(s) (${totalUnits} units).`
                )
              : trRef.current(
                  `${created.requesterName} (${created.requesterSection}) mengajukan ${created.items.length} jenis barang (${totalUnits} unit).`,
                  `${created.requesterName} (${created.requesterSection}) requested ${created.items.length} item type(s) (${totalUnits} units).`
                ),
            type: 'LAPORAN',
            targetRoles,
            linkTo: '/app/requests',
            read: false,
            createdAt: now,
          },
          ...prev.notifications,
        ],
        auditLogs: actor
          ? [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'CREATE',
                objectType: onlyPkkItems ? 'Pengambilan Obat PKK' : 'Pengambilan Barang',
                objectLabel: `${created.requesterName} (${created.requesterSection}) · ${created.items.length} item`,
              }),
              ...prev.auditLogs,
            ]
          : prev.auditLogs,
      }));
      return created;
    },
    [commit]
  );

  const processItemRequest = useCallback(
    (
      reqId: string,
      approve: boolean,
      actor: User,
      rejectionNote?: string
    ): { ok: boolean; error?: string } => {
      const req = store.itemRequests.find((r) => r.id === reqId);
      if (!req) {
        return { ok: false, error: trRef.current('Permintaan tidak ditemukan.', 'Request not found.') };
      }
      if (req.status !== 'MENUNGGU') {
        return {
          ok: false,
          error: trRef.current('Permintaan sudah diproses.', 'Request has already been processed.'),
        };
      }

      const pkkMedIds = new Set((store.pkkMedicines || []).map((m) => m.id));
      const supplyLines = req.items.filter(
        (it) => it.jenis !== 'OBAT_PKK' && !pkkMedIds.has(it.itemId)
      );
      const pkkLines = req.items.filter(
        (it) => it.jenis === 'OBAT_PKK' || pkkMedIds.has(it.itemId)
      );
      const actorIsPkkOnly = isPkkOnlyUser(actor);

      if (actorIsPkkOnly && pkkLines.length === 0) {
        return {
          ok: false,
          error: trRef.current(
            'Akun Klinik PKK hanya berwenang memproses permintaan Obat PKK.',
            'PKK Clinic accounts are only authorized to process PKK medicine requests.'
          ),
        };
      }

      // If a PKK-only user processes a legacy mixed request, only process the OBAT_PKK lines and keep supply items pending
      if (actorIsPkkOnly && supplyLines.length > 0) {
        if (approve) {
          const checkPkkMap = new Map((store.pkkMedicines || []).map((m) => [m.id, m.currentStock]));
          for (const it of pkkLines) {
            const med = (store.pkkMedicines || []).find((m) => m.id === it.itemId);
            if (!med) {
              return {
                ok: false,
                error: trRef.current(
                  `Obat PKK "${it.itemName}" tidak ditemukan di Master Obat PKK.`,
                  `PKK medicine "${it.itemName}" not found in PKK Medicine Master.`
                ),
              };
            }
            const avail = checkPkkMap.get(it.itemId) ?? 0;
            if (avail < it.qty) {
              return {
                ok: false,
                error: trRef.current(
                  `Stok obat "${med.namaObat}" tidak mencukupi (tersedia ${avail} ${med.uom}, diminta ${it.qty} ${med.uom}).`,
                  `Insufficient stock for medicine "${med.namaObat}" (available ${avail} ${med.uom}, requested ${it.qty} ${med.uom}).`
                ),
              };
            }
            checkPkkMap.set(it.itemId, avail - it.qty);
          }

          const txDate = new Date().toISOString().slice(0, 10);
          const noteText = `Pengambilan Karyawan ${req.requesterName}${req.requesterNik ? ` (${req.requesterNik})` : ''} · ${req.requesterSection}${req.note ? ` — ${req.note}` : ''}`;
          const pkkRes = recordPkkTransactions(
            pkkLines.map((it) => ({
              medicineId: it.itemId,
              type: 'PAKAI_DEPT',
              qty: it.qty,
              date: txDate,
              note: noteText,
            })),
            actor
          );
          if (!pkkRes.ok) return pkkRes;
        }

        const now = new Date().toISOString();
        const cleanRejectNote = !approve && rejectionNote?.trim() ? rejectionNote.trim() : undefined;
        const processedPkkRequest: ItemRequest = {
          ...req,
          id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          items: pkkLines,
          status: approve ? 'DISETUJUI' : 'DITOLAK',
          rejectionNote: cleanRejectNote,
          processedByName: actor.name,
          processedAt: now,
        };

        commit((prev) => ({
          ...prev,
          itemRequests: [
            processedPkkRequest,
            ...prev.itemRequests.map((r) =>
              r.id === reqId ? { ...r, items: supplyLines } : r
            ),
          ],
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: approve ? 'APPROVE' : 'REJECT',
              objectType: 'Pengambilan Obat PKK',
              objectLabel: `${req.requesterName} (${req.requesterSection})`,
              newValue: cleanRejectNote || (approve ? 'Disetujui & dicatat Pakai (PKK)' : 'Ditolak (PKK)'),
            }),
            ...prev.auditLogs,
          ],
        }));

        return { ok: true };
      }

      if (approve) {
        // Pre-validate both stocks before committing either so no partial stock deduction occurs
        if (supplyLines.length > 0) {
          const checkMap = new Map(store.items.map((i) => [i.id, i.currentStock]));
          for (const it of supplyLines) {
            const item = store.items.find((i) => i.id === it.itemId);
            if (!item) {
              return {
                ok: false,
                error: trRef.current(
                  `Barang "${it.itemName}" tidak ditemukan di Master Item.`,
                  `Item "${it.itemName}" not found in Master Items.`
                ),
              };
            }
            const avail = checkMap.get(it.itemId) ?? 0;
            if (avail < it.qty) {
              return {
                ok: false,
                error: trRef.current(
                  `Stok "${item.itemName}" tidak mencukupi (tersedia ${avail} ${item.uom}, diminta ${it.qty} ${item.uom}).`,
                  `Insufficient stock for "${item.itemName}" (available ${avail} ${item.uom}, requested ${it.qty} ${item.uom}).`
                ),
              };
            }
            checkMap.set(it.itemId, avail - it.qty);
          }
        }

        if (pkkLines.length > 0) {
          const checkPkkMap = new Map((store.pkkMedicines || []).map((m) => [m.id, m.currentStock]));
          for (const it of pkkLines) {
            const med = (store.pkkMedicines || []).find((m) => m.id === it.itemId);
            if (!med) {
              return {
                ok: false,
                error: trRef.current(
                  `Obat PKK "${it.itemName}" tidak ditemukan di Master Obat PKK.`,
                  `PKK medicine "${it.itemName}" not found in PKK Medicine Master.`
                ),
              };
            }
            const avail = checkPkkMap.get(it.itemId) ?? 0;
            if (avail < it.qty) {
              return {
                ok: false,
                error: trRef.current(
                  `Stok obat "${med.namaObat}" tidak mencukupi (tersedia ${avail} ${med.uom}, diminta ${it.qty} ${med.uom}).`,
                  `Insufficient stock for medicine "${med.namaObat}" (available ${avail} ${med.uom}, requested ${it.qty} ${med.uom}).`
                ),
              };
            }
            checkPkkMap.set(it.itemId, avail - it.qty);
          }
        }

        const txDate = new Date().toISOString().slice(0, 10);
        const noteText = `Pengambilan Karyawan ${req.requesterName}${req.requesterNik ? ` (${req.requesterNik})` : ''} · ${req.requesterSection}${req.note ? ` — ${req.note}` : ''}`;

        if (supplyLines.length > 0) {
          const res = recordTransactions(
            supplyLines.map((it) => ({
              itemId: it.itemId,
              type: 'PAKAI',
              qty: it.qty,
              date: txDate,
              note: noteText,
            })),
            actor
          );
          if (!res.ok) return res;
        }

        if (pkkLines.length > 0) {
          const pkkRes = recordPkkTransactions(
            pkkLines.map((it) => ({
              medicineId: it.itemId,
              type: 'PAKAI_DEPT',
              qty: it.qty,
              date: txDate,
              note: noteText,
            })),
            actor
          );
          if (!pkkRes.ok) return pkkRes;
        }
      }

      const now = new Date().toISOString();
      const cleanRejectNote = !approve && rejectionNote?.trim() ? rejectionNote.trim() : undefined;
      commit((prev) => ({
        ...prev,
        itemRequests: prev.itemRequests.map((r) =>
          r.id === reqId
            ? {
                ...r,
                status: approve ? 'DISETUJUI' : 'DITOLAK',
                rejectionNote: cleanRejectNote,
                processedByName: actor.name,
                processedAt: now,
              }
            : r
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: approve ? 'APPROVE' : 'REJECT',
            objectType: pkkLines.length > 0 && supplyLines.length === 0 ? 'Pengambilan Obat PKK' : 'Pengambilan Barang',
            objectLabel: `${req.requesterName} (${req.requesterSection})`,
            newValue: cleanRejectNote || (approve ? 'Disetujui & dicatat Pakai' : 'Ditolak'),
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true };
    },
    [commit, recordPkkTransactions, recordTransactions, store.itemRequests, store.items, store.pkkMedicines]
  );

  const updateItemRequest = useCallback(
    (
      reqId: string,
      patch: {
        employeeId?: string;
        requesterNik?: string;
        requesterName: string;
        requesterSection: string;
        requestDate: string;
        note: string;
        rejectionNote?: string;
        items?: ItemRequest['items'];
        reopenToPending?: boolean;
      },
      actor: User
    ): { ok: boolean; error?: string } => {
      if (isPkkOnlyUser(actor)) {
        return {
          ok: false,
          error: trRef.current(
            'Akun Klinik PKK hanya berwenang melakukan persetujuan (Approve / Reject) permintaan Obat PKK.',
            'PKK Clinic accounts are only authorized to approve or reject PKK medicine requests.'
          ),
        };
      }
      const target = storeRef.current.itemRequests.find((r) => r.id === reqId);
      if (!target) {
        return { ok: false, error: trRef.current('Data permintaan tidak ditemukan.', 'Request record not found.') };
      }

      const cleanName = patch.requesterName.trim();
      const cleanSection = patch.requesterSection.trim();
      const cleanDate = patch.requestDate.trim() || target.requestDate;
      if (!cleanName) {
        return { ok: false, error: trRef.current('Nama pemohon wajib diisi.', 'Requester name is required.') };
      }
      if (!cleanSection) {
        return { ok: false, error: trRef.current('Seksi HR wajib dipilih.', 'HR section is required.') };
      }

      const isApproved = target.status === 'DISETUJUI';
      let nextItems = target.items;
      if (!isApproved && patch.items) {
        const sanitized = patch.items
          .map((it) => ({ ...it, qty: Math.max(1, Math.round(Number(it.qty) || 1)) }))
          .filter((it) => it.itemId && it.itemName);
        if (sanitized.length === 0) {
          return {
            ok: false,
            error: trRef.current('Minimal harus ada 1 barang pada permintaan.', 'Request must include at least 1 item.'),
          };
        }
        nextItems = sanitized;
      }

      const shouldReopen = target.status === 'DITOLAK' && Boolean(patch.reopenToPending);
      const nextStatus: ItemRequest['status'] = shouldReopen ? 'MENUNGGU' : target.status;

      commit((prev) => ({
        ...prev,
        itemRequests: prev.itemRequests.map((r) =>
          r.id === reqId
            ? {
                ...r,
                employeeId: patch.employeeId?.trim() || undefined,
                requesterNik: patch.requesterNik?.trim().toUpperCase() || undefined,
                requesterName: cleanName,
                requesterSection: cleanSection,
                requestDate: cleanDate,
                note: patch.note.trim(),
                items: nextItems,
                status: nextStatus,
                rejectionNote:
                  nextStatus === 'DITOLAK'
                    ? patch.rejectionNote?.trim() || undefined
                    : undefined,
                processedByName: shouldReopen ? undefined : r.processedByName,
                processedAt: shouldReopen ? undefined : r.processedAt,
              }
            : r
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Antrean Approval Pengambilan',
            objectLabel: `${cleanName} (${cleanSection})`,
            oldValue: `${target.requesterName} · ${target.status} · ${target.items.length} item`,
            newValue: `${cleanName} · ${nextStatus} · ${nextItems.length} item`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true };
    },
    [commit]
  );

  const deleteItemRequest = useCallback(
    (reqId: string, actor: User): { ok: boolean; error?: string } => {
      if (isPkkOnlyUser(actor)) {
        return {
          ok: false,
          error: trRef.current(
            'Akun Klinik PKK tidak memiliki kewenangan menghapus antrean permintaan.',
            'PKK Clinic accounts do not have permission to delete requests from the queue.'
          ),
        };
      }
      const target = storeRef.current.itemRequests.find((r) => r.id === reqId);
      if (!target) {
        return { ok: false, error: trRef.current('Data permintaan tidak ditemukan.', 'Request record not found.') };
      }

      commit((prev) => ({
        ...prev,
        itemRequests: prev.itemRequests.filter((r) => r.id !== reqId),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Antrean Approval Pengambilan',
            objectLabel: `${target.requesterName} (${target.requesterSection})`,
            oldValue: `${target.status} · ${target.requestDate} · ${target.items.length} item`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true };
    },
    [commit]
  );

  const updateHrOrgOptions = useCallback(
    (
      payload: {
        hrSections: string[];
        hrJobTitles: string[];
        renamedSections?: Record<string, string>;
        renamedJobTitles?: Record<string, string>;
      },
      actor: User
    ): { ok: boolean; updatedEmployees: number; updatedRequests: number; error?: string } => {
      const dedupeList = (arr: string[]) => {
        const seen = new Set<string>();
        const out: string[] = [];
        for (const raw of arr) {
          const clean = raw.trim();
          if (!clean) continue;
          const key = clean.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(clean);
        }
        return out;
      };

      const cleanSections = dedupeList(payload.hrSections);
      const cleanJobTitles = dedupeList(payload.hrJobTitles);
      if (cleanSections.length === 0) {
        return {
          ok: false,
          updatedEmployees: 0,
          updatedRequests: 0,
          error: trRef.current(
            'Minimal harus ada 1 Seksi Departemen HR.',
            'At least 1 HR Department Section is required.'
          ),
        };
      }
      if (cleanJobTitles.length === 0) {
        return {
          ok: false,
          updatedEmployees: 0,
          updatedRequests: 0,
          error: trRef.current(
            'Minimal harus ada 1 Jabatan / Posisi.',
            'At least 1 Job Title / Position is required.'
          ),
        };
      }

      const secRenameMap = new Map<string, string>();
      for (const [oldVal, newVal] of Object.entries(payload.renamedSections || {})) {
        const o = oldVal.trim();
        const n = newVal.trim();
        if (o && n && o !== n) secRenameMap.set(o, n);
      }

      const titleRenameMap = new Map<string, string>();
      for (const [oldVal, newVal] of Object.entries(payload.renamedJobTitles || {})) {
        const o = oldVal.trim();
        const n = newVal.trim();
        if (o && n && o !== n) titleRenameMap.set(o, n);
      }

      let updatedEmployees = 0;
      let updatedRequests = 0;
      const now = new Date().toISOString();

      commit((prev) => {
        let nextUsers = prev.users;
        const nextEmployees = (prev.employees || []).map((emp) => {
          const nextSec = secRenameMap.get(emp.section) ?? emp.section;
          const nextTitle = titleRenameMap.get(emp.jabatan) ?? emp.jabatan;
          if (nextSec === emp.section && nextTitle === emp.jabatan) return emp;
          updatedEmployees += 1;
          const updatedEmp: HrEmployee = {
            ...emp,
            section: nextSec,
            jabatan: nextTitle,
            updatedAt: now,
          };
          const syncRes = syncSuperAdminUserForEmployee(nextUsers, updatedEmp, emp);
          if (syncRes.changed) {
            nextUsers = syncRes.users;
          }
          return updatedEmp;
        });

        const nextRequests = prev.itemRequests.map((req) => {
          const nextSec = secRenameMap.get(req.requesterSection);
          if (!nextSec || nextSec === req.requesterSection) return req;
          updatedRequests += 1;
          return { ...req, requesterSection: nextSec };
        });

        if (secRenameMap.size > 0 || titleRenameMap.size > 0) {
          nextUsers = nextUsers.map((u) => {
            const nextSeksi = secRenameMap.get(u.seksi) ?? u.seksi;
            const nextJabatan = titleRenameMap.get(u.jabatan) ?? u.jabatan;
            if (nextSeksi === u.seksi && nextJabatan === u.jabatan) return u;
            return { ...u, seksi: nextSeksi, jabatan: nextJabatan };
          });
        }

        return {
          ...prev,
          masterData: {
            ...prev.masterData,
            hrSections: cleanSections,
            hrJobTitles: cleanJobTitles,
          },
          employees: nextEmployees,
          itemRequests: nextRequests,
          users: nextUsers,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Master Seksi & Jabatan HR',
              objectLabel: `${cleanSections.length} Seksi · ${cleanJobTitles.length} Jabatan`,
              newValue:
                updatedEmployees > 0 || updatedRequests > 0
                  ? `${updatedEmployees} karyawan & ${updatedRequests} permintaan diselaraskan`
                  : undefined,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { ok: true, updatedEmployees, updatedRequests };
    },
    [commit]
  );

  const setActiveForecastMonth = useCallback(
    (month: ForecastMonthKey, actor: User) => {
      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        rollingForecast: {
          ...prev.rollingForecast,
          activeMonth: month,
          lastUpdatedAt: now,
          lastUpdatedBy: actor.name,
        },
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Rolling Forecast GA',
            objectLabel: `Bulan aktif diubah ke ${month}`,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const updateForecastRow = useCallback(
    (
      rowId: string,
      patch: {
        rmStock?: number | null;
        monthQty?: { month: ForecastMonthKey; qty: number | undefined };
        estPemakaian?: string;
        keterangan?: string;
      },
      actor?: User
    ) => {
      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        rollingForecast: {
          ...prev.rollingForecast,
          lastUpdatedAt: now,
          lastUpdatedBy: actor?.name || prev.rollingForecast.lastUpdatedBy,
          rows: prev.rollingForecast.rows.map((r) => {
            if (r.id !== rowId) return r;
            const nextMonths = { ...r.months };
            if (patch.monthQty) {
              if (
                patch.monthQty.qty === undefined ||
                Number.isNaN(patch.monthQty.qty) ||
                patch.monthQty.qty <= 0
              ) {
                delete nextMonths[patch.monthQty.month];
              } else {
                nextMonths[patch.monthQty.month] = Math.round(patch.monthQty.qty);
              }
            }
            return {
              ...r,
              rmStock: patch.rmStock !== undefined ? patch.rmStock : r.rmStock,
              months: nextMonths,
              estPemakaian: patch.estPemakaian !== undefined ? patch.estPemakaian : r.estPemakaian,
              keterangan: patch.keterangan !== undefined ? patch.keterangan : r.keterangan,
              updatedAt: now,
            };
          }),
        },
      }));
    },
    [commit]
  );

  const addForecastRow = useCallback(
    (
      input: {
        jenis: string;
        codeItem: string;
        itemName: string;
        itemDescription: string;
        uom: string;
        rmStock: number | null;
        estPemakaian?: string;
        keterangan?: string;
      },
      actor: User
    ): RollingForecastRow => {
      const now = new Date().toISOString();
      const existingRows = store.rollingForecast.rows;
      const matchJenis = existingRows.find(
        (r) => r.jenis.toLowerCase() === input.jenis.trim().toLowerCase()
      );
      const maxJenisNo = existingRows.reduce((m, r) => Math.max(m, r.jenisNo), 0);
      const maxItemNo = existingRows.reduce((m, r) => Math.max(m, r.itemNo), 0);

      const newRow: RollingForecastRow = {
        id: `rf-${Date.now()}`,
        jenisNo: matchJenis ? matchJenis.jenisNo : maxJenisNo + 1,
        jenis: matchJenis ? matchJenis.jenis : input.jenis.trim(),
        itemNo: maxItemNo + 1,
        codeItem: input.codeItem.trim(),
        itemName: input.itemName.trim(),
        itemDescription: (input.itemDescription || input.itemName).trim(),
        uom: input.uom.trim().toUpperCase() || 'PC',
        rmStock: input.rmStock,
        months: {},
        estPemakaian: input.estPemakaian || '',
        keterangan: input.keterangan || '',
        updatedAt: now,
      };

      commit((prev) => ({
        ...prev,
        rollingForecast: {
          ...prev.rollingForecast,
          rows: [...prev.rollingForecast.rows, newRow],
          lastUpdatedAt: now,
          lastUpdatedBy: actor.name,
        },
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Item Rolling Forecast GA',
            objectLabel: `${newRow.codeItem || '-'} ${newRow.itemDescription}`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return newRow;
    },
    [commit, store.rollingForecast.rows]
  );

  const syncForecastStockFromMaster = useCallback(
    (actor: User): number => {
      const now = new Date().toISOString();
      let syncedCount = 0;
      const activeOfficeItems = store.items.filter(
        (i) => !i.archived && i.jenis === 'OFFICE_SUPPLIES'
      );

      commit((prev) => {
        const nextRows = prev.rollingForecast.rows.map((row) => {
          const byCode = row.codeItem
            ? activeOfficeItems.find((it) => it.codeItem && it.codeItem === row.codeItem)
            : undefined;
          const byName = !byCode
            ? activeOfficeItems.find(
                (it) =>
                  it.itemName.toLowerCase() === row.itemDescription.toLowerCase() ||
                  it.itemName.toLowerCase() === row.itemName.toLowerCase()
              )
            : undefined;
          const matched = byCode || byName;
          if (!matched) return row;
          if (row.rmStock === matched.currentStock) return row;
          syncedCount += 1;
          return {
            ...row,
            rmStock: matched.currentStock,
            updatedAt: now,
          };
        });

        return {
          ...prev,
          rollingForecast: {
            ...prev.rollingForecast,
            rows: nextRows,
            lastUpdatedAt: now,
            lastUpdatedBy: actor.name,
          },
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Sinkronisasi R/M Stock RF',
              objectLabel: `${syncedCount} baris diperbarui dari Master Item`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return syncedCount;
    },
    [commit, store.items]
  );

  const copyForecastMonth = useCallback(
    (fromMonth: ForecastMonthKey, toMonth: ForecastMonthKey, actor: User): number => {
      if (fromMonth === toMonth) return 0;
      const now = new Date().toISOString();
      let copiedCount = 0;

      commit((prev) => {
        const nextRows = prev.rollingForecast.rows.map((row) => {
          const val = row.months[fromMonth];
          if (!val || val <= 0) return row;
          copiedCount += 1;
          return {
            ...row,
            months: { ...row.months, [toMonth]: val },
            updatedAt: now,
          };
        });

        return {
          ...prev,
          rollingForecast: {
            ...prev.rollingForecast,
            activeMonth: toMonth,
            rows: nextRows,
            lastUpdatedAt: now,
            lastUpdatedBy: actor.name,
          },
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Salin Rolling Forecast GA',
              objectLabel: `${fromMonth} → ${toMonth} (${copiedCount} item)`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return copiedCount;
    },
    [commit]
  );

  const prefillCriticalForecast = useCallback(
    (month: ForecastMonthKey, actor: User): number => {
      const now = new Date().toISOString();
      const criticalOffice = store.items.filter(
        (i) => !i.archived && i.jenis === 'OFFICE_SUPPLIES' && i.currentStock <= i.minStock
      );
      let updatedCount = 0;

      commit((prev) => {
        const nextRows = prev.rollingForecast.rows.map((row) => {
          const matched = criticalOffice.find(
            (it) =>
              (row.codeItem && it.codeItem && it.codeItem === row.codeItem) ||
              it.itemName.toLowerCase() === row.itemDescription.toLowerCase()
          );
          if (!matched) return row;
          const suggestedQty = Math.max(1, matched.minStock * 2 - matched.currentStock);
          updatedCount += 1;
          return {
            ...row,
            rmStock: matched.currentStock,
            months: { ...row.months, [month]: suggestedQty },
            updatedAt: now,
          };
        });

        return {
          ...prev,
          rollingForecast: {
            ...prev.rollingForecast,
            activeMonth: month,
            rows: nextRows,
            lastUpdatedAt: now,
            lastUpdatedBy: actor.name,
          },
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'UPDATE',
              objectType: 'Isi Otomatis Forecast Stok Kritis',
              objectLabel: `Periode ${month} (${updatedCount} item)`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return updatedCount;
    },
    [commit, store.items]
  );

  const submitMonthlyForecast = useCallback(
    (month: ForecastMonthKey, note: string, actor: User): RollingForecastSubmission => {
      const now = new Date().toISOString();
      const filled = store.rollingForecast.rows.filter((r) => (r.months[month] || 0) > 0);
      const totalUnits = filled.reduce((s, r) => s + (r.months[month] || 0), 0);

      const submission: RollingForecastSubmission = {
        id: `rf-sub-${Date.now()}`,
        month,
        submittedAt: now,
        submittedByName: actor.name,
        totalItemsRequested: filled.length,
        totalUnitsRequested: totalUnits,
        note: note.trim() || `Update Rolling Forecast pemesanan Office Supplies bulan ${month} ke GA Dept.`,
      };

      commit((prev) => ({
        ...prev,
        rollingForecast: {
          ...prev.rollingForecast,
          activeMonth: month,
          submissions: [submission, ...prev.rollingForecast.submissions],
          lastUpdatedAt: now,
          lastUpdatedBy: actor.name,
        },
        notifications: [
          {
            id: `notif-rf-${Date.now()}`,
            title: trRef.current(
              `Rolling Forecast GA (${month}) Tervalidasi`,
              `GA Rolling Forecast (${month}) Validated`
            ),
            message: trRef.current(
              `${actor.name} memvalidasi ${filled.length} item (${totalUnits} unit) untuk GA Dept. Siap dipindahkan ke Arsip Dokumen oleh Admin / Super Admin.`,
              `${actor.name} validated ${filled.length} item(s) (${totalUnits} units) for GA Dept. Ready for Admin / Super Admin to move to Document Archive.`
            ),
            type: 'LAPORAN',
            targetRoles: ['SUPER_ADMIN', 'STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
            linkTo: '/app/forecast',
            read: false,
            createdAt: now,
          },
          ...prev.notifications,
        ],
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'EXPORT',
            objectType: 'Rolling Forecast GA',
            objectLabel: `Simpan & Validasi Forecast ${month} ke GA Dept.`,
            newValue: `${filled.length} item · ${totalUnits} unit`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return submission;
    },
    [commit, store.rollingForecast.rows]
  );

  const addDocument = useCallback(
    (
      docInput: Omit<SystemDocument, 'uploadedByUserId' | 'uploadedByName' | 'uploadedAt' | 'updatedAt'>,
      actor: User
    ): SystemDocument => {
      const now = new Date().toISOString();
      const saved: SystemDocument = {
        ...docInput,
        uploadedByUserId: actor.id,
        uploadedByName: actor.name,
        uploadedAt: now,
        updatedAt: now,
      };
      commit((prev) => ({
        ...prev,
        documents: [saved, ...(prev.documents || [])],
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Upload Dokumen',
            objectLabel: `${saved.title} (${saved.fileName})`,
            newValue: `${saved.category} · Periode ${saved.period}`,
          }),
          ...prev.auditLogs,
        ],
      }));
      return saved;
    },
    [commit]
  );

  const updateDocument = useCallback(
    (
      docId: string,
      patch: Partial<Pick<SystemDocument, 'title' | 'category' | 'period' | 'linkedModule' | 'linkedReportId' | 'notes'>>,
      actor: User
    ) => {
      const target = (store.documents || []).find((d) => d.id === docId);
      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        documents: (prev.documents || []).map((d) =>
          d.id === docId ? { ...d, ...patch, updatedAt: now } : d
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Metadata Dokumen',
            objectLabel: patch.title || target?.title || docId,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit, store.documents]
  );

  const deleteDocument = useCallback(
    (docId: string, actor: User) => {
      const target = (store.documents || []).find((d) => d.id === docId);
      if (target?.storagePath) {
        void deleteDocumentFromStorage(target.storagePath);
      }
      if (docId.startsWith('doc-auto-')) {
        try {
          const raw = window.localStorage.getItem('hr_supplyhub_dismissed_auto_docs');
          const parsed = raw ? (JSON.parse(raw) as string[]) : [];
          if (!parsed.includes(docId)) {
            parsed.push(docId);
            window.localStorage.setItem('hr_supplyhub_dismissed_auto_docs', JSON.stringify(parsed));
          }
        } catch {
          // Ignore storage errors
        }
      }
      commit((prev) => ({
        ...prev,
        documents: (prev.documents || []).filter((d) => d.id !== docId),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Arsip Dokumen',
            objectLabel: target ? `${target.title} (${target.fileName})` : docId,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit, store.documents]
  );

  const archiveReportToDocuments = useCallback(
    async (
      reportId: string,
      actor: User
    ): Promise<{ ok: boolean; doc?: SystemDocument; error?: string }> => {
      if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'STAFF') {
        return {
          ok: false,
          error: trRef.current(
            'Hanya Admin dan Super Admin yang berwenang memindahkan laporan ke Arsip Dokumen.',
            'Only Admin and Super Admin are authorized to move reports to Document Archive.'
          ),
        };
      }
      const rep = store.reports.find((r) => r.id === reportId);
      if (!rep) {
        return { ok: false, error: trRef.current('Laporan tidak ditemukan.', 'Report not found.') };
      }
      if (rep.status !== 'FINAL' && !rep.locked) {
        return {
          ok: false,
          error: trRef.current(
            'Laporan harus selesai ditandatangani hingga tahap akhir (FINAL) sebelum dipindahkan ke Arsip Dokumen.',
            'Report must be fully signed through the final authority (FINAL) before moving to Document Archive.'
          ),
        };
      }

      try {
        const { file, meta } = await generateFinalReportPdfFile(rep, store.settings);
        const uploaded = await uploadDocumentFile(file, meta.category, meta.docId);
        const now = new Date().toISOString();
        const signerSummary = rep.signatureGroups
          .flatMap((g) => g.slots.map((s) => s.name))
          .join(', ');

        const docRecord: SystemDocument = {
          id: meta.docId,
          title: meta.title,
          category: meta.category,
          period: meta.period,
          linkedModule: meta.linkedModule,
          linkedReportId: meta.linkedReportId,
          fileName: meta.fileName,
          fileType: uploaded.fileType,
          fileSize: uploaded.fileSize,
          fileUrl: uploaded.fileUrl,
          storagePath: uploaded.storagePath,
          notes: `Arsip resmi laporan Final (${rep.documentId}) · Lengkap ditandatangani (${signerSummary}).`,
          uploadedByUserId: actor.id,
          uploadedByName: actor.name,
          uploadedAt: now,
          updatedAt: now,
        };

        commit((prev) => {
          const prevExisting = (prev.documents || []).find((d) => d.id === meta.docId);
          if (prevExisting?.storagePath && prevExisting.storagePath !== uploaded.storagePath) {
            void deleteDocumentFromStorage(prevExisting.storagePath);
          }
          const others = (prev.documents || []).filter((d) => d.id !== meta.docId);
          return {
            ...prev,
            documents: [docRecord, ...others],
            auditLogs: [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'ARCHIVE',
                objectType: 'Pindah ke Arsip Dokumen',
                objectLabel: `${docRecord.title} (${docRecord.fileName})`,
                newValue: `${rep.documentId} · FINAL`,
              }),
              ...prev.auditLogs,
            ],
          };
        });

        return { ok: true, doc: docRecord };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : trRef.current(
                  'Gagal memindahkan laporan ke Arsip Dokumen.',
                  'Failed to move report to Document Archive.'
                ),
        };
      }
    },
    [commit, store.reports, store.settings]
  );

  const archiveRollingForecastToDocuments = useCallback(
    async (
      month: ForecastMonthKey,
      actor: User,
      note?: string
    ): Promise<{ ok: boolean; doc?: SystemDocument; error?: string }> => {
      if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'STAFF') {
        return {
          ok: false,
          error: trRef.current(
            'Hanya Admin dan Super Admin yang berwenang memindahkan Rolling Forecast ke Arsip Dokumen.',
            'Only Admin and Super Admin are authorized to move Rolling Forecast to Document Archive.'
          ),
        };
      }

      const latestSub = (store.rollingForecast.submissions || []).find((s) => s.month === month);
      if (!latestSub) {
        return {
          ok: false,
          error: trRef.current(
            `Rolling Forecast bulan ${month} belum disimpan/divalidasi. Lakukan "Simpan & Validasi GA" terlebih dahulu.`,
            `Rolling Forecast for ${month} has not been saved/validated yet. Please run "Save & Validate GA" first.`
          ),
        };
      }

      try {
        const filled = store.rollingForecast.rows.filter((r) => (r.months[month] || 0) > 0);
        const totalUnits = filled.reduce((s, r) => s + (r.months[month] || 0), 0);
        const now = new Date().toISOString();
        const resolvedNote = note?.trim() || latestSub.note;

        const { file, meta } = await generateRollingForecastPdfFile(
          store.rollingForecast,
          month,
          store.settings,
          {
            validatedBy: latestSub.submittedByName || actor.name,
            validatedAt: latestSub.submittedAt || now,
            note: resolvedNote,
          }
        );
        const uploaded = await uploadDocumentFile(file, meta.category, meta.docId);

        const docRecord: SystemDocument = {
          id: meta.docId,
          title: meta.title,
          category: meta.category,
          period: meta.period,
          linkedModule: meta.linkedModule,
          fileName: meta.fileName,
          fileType: uploaded.fileType,
          fileSize: uploaded.fileSize,
          fileUrl: uploaded.fileUrl,
          storagePath: uploaded.storagePath,
          notes: `Arsip resmi Rolling Forecast GA (${month}) · ${filled.length} item (${totalUnits} unit) · ${resolvedNote}`,
          uploadedByUserId: actor.id,
          uploadedByName: actor.name,
          uploadedAt: now,
          updatedAt: now,
        };

        commit((prev) => {
          const prevExisting = (prev.documents || []).find((d) => d.id === meta.docId);
          if (prevExisting?.storagePath && prevExisting.storagePath !== uploaded.storagePath) {
            void deleteDocumentFromStorage(prevExisting.storagePath);
          }
          const others = (prev.documents || []).filter((d) => d.id !== meta.docId);
          return {
            ...prev,
            documents: [docRecord, ...others],
            auditLogs: [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'ARCHIVE',
                objectType: 'Pindah ke Arsip Dokumen',
                objectLabel: `${docRecord.title} (${docRecord.fileName})`,
                newValue: `${filled.length} item · ${totalUnits} unit`,
              }),
              ...prev.auditLogs,
            ],
          };
        });

        return { ok: true, doc: docRecord };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : trRef.current(
                  'Gagal memindahkan Rolling Forecast ke Arsip Dokumen.',
                  'Failed to move Rolling Forecast to Document Archive.'
                ),
        };
      }
    },
    [commit, store.rollingForecast, store.settings]
  );

  const syncAllPendingAutoArchives = useCallback(
    async (
      actor: User,
      options?: { includeDismissed?: boolean }
    ): Promise<{ reportsArchived: number; forecastsArchived: number }> => {
      if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'STAFF') {
        return { reportsArchived: 0, forecastsArchived: 0 };
      }
      const includeDismissed = Boolean(options?.includeDismissed);
      let dismissedSet = new Set<string>();
      if (!includeDismissed) {
        try {
          const raw = window.localStorage.getItem('hr_supplyhub_dismissed_auto_docs');
          if (raw) dismissedSet = new Set(JSON.parse(raw) as string[]);
        } catch {
          // Ignore storage errors
        }
      }

      const existingDocs = store.documents || [];
      const existingIds = new Set(existingDocs.map((d) => d.id));
      const existingLinkedReportIds = new Set(
        existingDocs.map((d) => d.linkedReportId).filter((id): id is string => Boolean(id))
      );

      const newDocs: SystemDocument[] = [];
      let reportsArchived = 0;
      let forecastsArchived = 0;

      // 1. Archive all FINAL reports not yet present in Document Archive
      const finalReports = store.reports.filter((r) => r.status === 'FINAL' || r.locked);
      for (const rep of finalReports) {
        const meta = buildFinalReportArchiveMeta(rep);
        if (existingIds.has(meta.docId) || existingLinkedReportIds.has(rep.id)) continue;
        if (!includeDismissed && dismissedSet.has(meta.docId)) continue;

        try {
          const { file } = await generateFinalReportPdfFile(rep, store.settings);
          const uploaded = await uploadDocumentFile(file, meta.category, meta.docId);
          const now = new Date().toISOString();
          const signerSummary = rep.signatureGroups
            .flatMap((g) => g.slots.map((s) => s.name))
            .join(', ');
          newDocs.push({
            id: meta.docId,
            title: meta.title,
            category: meta.category,
            period: meta.period,
            linkedModule: meta.linkedModule,
            linkedReportId: meta.linkedReportId,
            fileName: meta.fileName,
            fileType: uploaded.fileType,
            fileSize: uploaded.fileSize,
            fileUrl: uploaded.fileUrl,
            storagePath: uploaded.storagePath,
            notes: `Arsip otomatis laporan Final (${rep.documentId}) · Lengkap ditandatangani (${signerSummary}).`,
            uploadedByUserId: actor.id,
            uploadedByName: actor.name,
            uploadedAt: rep.updatedAt || now,
            updatedAt: now,
          });
          reportsArchived += 1;
        } catch (err) {
          console.warn('[HR SupplyHub] Backfill archive failed for report', rep.documentId, err);
        }
      }

      // 2. Archive all validated GA Rolling Forecast months not yet present in Document Archive
      const existingRfPeriods = new Set(
        existingDocs.filter((d) => d.category === 'ROLLING_FORECAST_GA').map((d) => d.period)
      );
      const seenMonths = new Set<ForecastMonthKey>();
      for (const sub of store.rollingForecast.submissions || []) {
        if (seenMonths.has(sub.month)) continue;
        seenMonths.add(sub.month);

        const meta = buildRollingForecastArchiveMeta(store.rollingForecast, sub.month);
        const subPeriod = forecastMonthKeyToPeriod(sub.month);
        if (existingIds.has(meta.docId) || existingRfPeriods.has(subPeriod)) continue;
        if (!includeDismissed && dismissedSet.has(meta.docId)) continue;

        try {
          const { file } = await generateRollingForecastPdfFile(
            store.rollingForecast,
            sub.month,
            store.settings,
            {
              validatedBy: sub.submittedByName,
              validatedAt: sub.submittedAt,
              note: sub.note,
            }
          );
          const uploaded = await uploadDocumentFile(file, meta.category, meta.docId);
          const now = new Date().toISOString();
          newDocs.push({
            id: meta.docId,
            title: meta.title,
            category: meta.category,
            period: meta.period,
            linkedModule: meta.linkedModule,
            fileName: meta.fileName,
            fileType: uploaded.fileType,
            fileSize: uploaded.fileSize,
            fileUrl: uploaded.fileUrl,
            storagePath: uploaded.storagePath,
            notes: `Arsip otomatis Rolling Forecast GA (${sub.month}) · ${sub.totalItemsRequested} item (${sub.totalUnitsRequested} unit) · ${sub.note}`,
            uploadedByUserId: actor.id,
            uploadedByName: sub.submittedByName || actor.name,
            uploadedAt: sub.submittedAt || now,
            updatedAt: now,
          });
          forecastsArchived += 1;
        } catch (err) {
          console.warn('[HR SupplyHub] Backfill archive failed for forecast', sub.month, err);
        }
      }

      if (newDocs.length > 0) {
        if (includeDismissed) {
          try {
            window.localStorage.removeItem('hr_supplyhub_dismissed_auto_docs');
          } catch {
            // Ignore storage errors
          }
        }
        const addedIds = new Set(newDocs.map((d) => d.id));
        commit((prev) => ({
          ...prev,
          documents: [...newDocs, ...(prev.documents || []).filter((d) => !addedIds.has(d.id))],
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'ARCHIVE',
              objectType: 'Sinkronisasi Arsip Otomatis',
              objectLabel: `${reportsArchived} Laporan Final · ${forecastsArchived} Rolling Forecast GA`,
              newValue: `${newDocs.length} berkas PDF tersimpan`,
            }),
            ...prev.auditLogs,
          ],
        }));
      }

      return { reportsArchived, forecastsArchived };
    },
    [commit, store.documents, store.reports, store.rollingForecast, store.settings]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      commit((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
      }));
    },
    [commit]
  );

  const markAllNotificationsRead = useCallback(() => {
    commit((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  }, [commit]);

  // ============================================================================
  // Request / Daftar Pembelian Obat PKK
  // ============================================================================

  const createPkkPurchasePeriod = useCallback(
    (
      period: string,
      actor: User,
      options?: { copyFromOrderId?: string; prefillRecommendations?: boolean }
    ): PkkPurchaseRequest => {
      const now = new Date().toISOString();
      const existingSamePeriod = (store.pkkPurchaseRequests || []).find((o) => o.period === period);
      if (existingSamePeriod) return existingSamePeriod;

      const latestOrder = (store.pkkPurchaseRequests || [])[0];
      const periodYMCompact = period.replace('-', '');
      const docNo = `REQ-PKK-${periodYMCompact}-01`;
      const periodLabel = formatPeriodLong(period, 'id').toUpperCase();
      const city = store.settings.locationCity || 'Mojokerto';
      const placeDateText = `${city}, ${formatDateIndo(now, 'id')}`;

      const copySource = options?.copyFromOrderId
        ? (store.pkkPurchaseRequests || []).find((o) => o.id === options.copyFromOrderId)
        : undefined;

      // Helper: live safe stock from master obat PKK
      const computeLiveStockByKey = () => {
        const stockMap = new Map<string, { stock: number; medicineId: string; codeObat: string }>();
        for (const med of store.pkkMedicines || []) {
          if (med.archived) continue;
          const k = normalizeMedicineKey(med.namaObat, med.uom);
          const isExpired = evaluatePkkExpiry(med.expiredDate, period).level === 'EXPIRED';
          const usable = isExpired ? 0 : med.currentStock;
          const prev = stockMap.get(k);
          if (!prev) {
            stockMap.set(k, { stock: usable, medicineId: med.id, codeObat: med.codeObat });
          } else {
            stockMap.set(k, {
              stock: prev.stock + usable,
              medicineId: prev.stock === 0 && usable > 0 ? med.id : prev.medicineId,
              codeObat: prev.codeObat,
            });
          }
        }
        return stockMap;
      };

      const liveStockMap = computeLiveStockByKey();
      let initialRows: PkkPurchaseOrderRow[] = [];

      if (copySource) {
        initialRows = copySource.rows.map((r, idx) => {
          const live = liveStockMap.get(normalizeMedicineKey(r.namaBarang, r.satuan));
          const stokAkhir = live ? live.stock : r.stokAkhir;
          const reqQty = Math.max(0, r.requestQty);
          return {
            ...r,
            id: `pkk-po-row-${periodYMCompact}-${String(idx + 1).padStart(2, '0')}-${Date.now()}`,
            no: idx + 1,
            medicineId: live?.medicineId || r.medicineId,
            codeObat: live?.codeObat || r.codeObat,
            stokAkhir,
            requestQty: reqQty,
            totalEstimasiStok: stokAkhir + reqQty,
          };
        });
      } else if (options?.prefillRecommendations !== false) {
        const recs = buildPkkOrderRecommendations(
          store.pkkMedicines || [],
          store.pkkTransactions || [],
          [],
          period,
          getStoredLanguage()
        );
        initialRows = recs.slice(0, 20).map((rec, idx) => ({
          id: `pkk-po-row-${periodYMCompact}-${String(idx + 1).padStart(2, '0')}-${Date.now()}`,
          no: idx + 1,
          medicineId: rec.medicineId,
          codeObat: rec.codeObat,
          namaBarang: rec.namaBarang,
          satuan: rec.satuan,
          stokAkhir: rec.stokAkhir,
          requestQty: rec.suggestedQty,
          totalEstimasiStok: rec.stokAkhir + rec.suggestedQty,
          keterangan: rec.defaultKeterangan,
          lampiranFungsi: rec.lampiranFungsi,
          recommendationReason: rec.reason,
        }));
      }

      const created: PkkPurchaseRequest = normalizePkkPurchaseOrder(
        {
          id: `pkk-po-${period}-${Date.now()}`,
          documentNo: docNo,
          period,
          periodLabel,
          placeDateText,
          status: 'DRAFT',
          approverName: copySource?.approverName || latestOrder?.approverName || 'Mujibur Rokhman',
          approverTitle: copySource?.approverTitle || latestOrder?.approverTitle || 'Dept. Manager',
          doctorName: copySource?.doctorName || latestOrder?.doctorName || 'dr. Farah Shania',
          doctorTitle: copySource?.doctorTitle || latestOrder?.doctorTitle || 'dr. Perusahaan',
          paramedicName: copySource?.paramedicName || latestOrder?.paramedicName || 'Niswatul K.',
          paramedicTitle:
            copySource?.paramedicTitle ||
            latestOrder?.paramedicTitle ||
            'Paramedis / GL Administration/Opr. & Paramedis',
          rows: initialRows,
          note: `Daftar pembelian & restock obat / alat medis Klinik PKK periode ${formatPeriodLong(period, 'id')}.`,
          createdAt: now,
          updatedAt: now,
        },
        store.users
      );

      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: [created, ...(prev.pkkPurchaseRequests || [])].sort((a, b) =>
          b.period.localeCompare(a.period)
        ),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'CREATE',
            objectType: 'Request Pembelian Obat PKK',
            objectLabel: `${created.documentNo} (${created.periodLabel})`,
            newValue: `${created.rows.length} item awal`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return created;
    },
    [commit, store.pkkMedicines, store.pkkPurchaseRequests, store.pkkTransactions, store.settings.locationCity, store.users]
  );

  const deletePkkPurchasePeriod = useCallback(
    (orderId: string, actor: User): { ok: boolean; error?: string } => {
      if (!canOperatePkkWorkflow(actor)) {
        return {
          ok: false,
          error: trRef.current(
            'Hanya Petugas Klinik PKK, Admin, atau Super Admin yang dapat menghapus periode request.',
            'Only PKK Clinic Staff, Admin, or Super Admin can delete a request period.'
          ),
        };
      }
      const target = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      if (!target) {
        return {
          ok: false,
          error: trRef.current('Dokumen request tidak ditemukan.', 'Purchase request document not found.'),
        };
      }
      if ((store.pkkPurchaseRequests || []).length <= 1) {
        return {
          ok: false,
          error: trRef.current(
            'Minimal harus ada satu dokumen periode Request Obat PKK.',
            'At least one PKK Medicine Request period document must remain.'
          ),
        };
      }

      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).filter((o) => o.id !== orderId),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Request Pembelian Obat PKK',
            objectLabel: `${target.documentNo} (${target.periodLabel})`,
          }),
          ...prev.auditLogs,
        ],
      }));
      return { ok: true };
    },
    [commit, store.pkkPurchaseRequests]
  );

  const updatePkkPurchaseMeta = useCallback(
    (
      orderId: string,
      patch: Partial<
        Pick<
          PkkPurchaseRequest,
          | 'documentNo'
          | 'placeDateText'
          | 'approverName'
          | 'approverTitle'
          | 'doctorName'
          | 'doctorTitle'
          | 'paramedicName'
          | 'paramedicTitle'
          | 'note'
        >
      >,
      actor: User
    ) => {
      if (!canOperatePkkWorkflow(actor)) return;
      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const merged = { ...o, ...patch, updatedAt: now };
          const nextGroups = ensurePkkPurchaseSignatureGroups(merged, prev.users);
          return {
            ...merged,
            signatureGroups: nextGroups,
            docHash: computePkkPurchaseHash(merged, nextGroups),
          };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Metadata Request Obat PKK',
            objectLabel: patch.documentNo || patch.placeDateText || orderId,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit]
  );

  const upsertPkkPurchaseRow = useCallback(
    (
      orderId: string,
      rowInput: {
        id?: string;
        medicineId?: string;
        codeObat?: string;
        namaBarang: string;
        satuan: string;
        stokAkhir: number;
        requestQty: number;
        keterangan: string;
        lampiranFungsi: string;
        recommendationReason?: PkkRecommendationReason;
      },
      actor: User
    ): { ok: boolean; error?: string } => {
      if (!canOperatePkkWorkflow(actor)) {
        return {
          ok: false,
          error: trRef.current(
            'Hanya Petugas Klinik PKK, Admin, atau Super Admin yang dapat mengubah item request.',
            'Only PKK Clinic Staff, Admin, or Super Admin can modify request items.'
          ),
        };
      }
      const cleanName = rowInput.namaBarang.trim();
      if (!cleanName) {
        return { ok: false, error: trRef.current('Nama barang wajib diisi.', 'Item name is required.') };
      }

      const stokAkhir = Math.max(0, Math.round(Number(rowInput.stokAkhir) || 0));
      const requestQty = Math.max(0, Math.round(Number(rowInput.requestQty) || 0));
      const cleanUom = rowInput.satuan.trim().toUpperCase() || 'PCS';
      const now = new Date().toISOString();

      commit((prev) => {
        const nextOrders = (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const existsIdx = rowInput.id
            ? o.rows.findIndex((r) => r.id === rowInput.id)
            : -1;
          let updatedRows: PkkPurchaseOrderRow[];
          if (existsIdx >= 0) {
            updatedRows = o.rows.map((r, i) =>
              i === existsIdx
                ? {
                    ...r,
                    medicineId: rowInput.medicineId ?? r.medicineId,
                    codeObat: rowInput.codeObat ?? r.codeObat,
                    namaBarang: cleanName,
                    satuan: cleanUom,
                    stokAkhir,
                    requestQty,
                    totalEstimasiStok: stokAkhir + requestQty,
                    keterangan:
                      rowInput.keterangan.trim() ||
                      trRef.current('Untuk stok bulanan obat PKK', 'For monthly PKK medicine stock'),
                    lampiranFungsi:
                      rowInput.lampiranFungsi.trim() ||
                      resolvePkkFunctionDescription(cleanName, getStoredLanguage()),
                    recommendationReason: rowInput.recommendationReason ?? r.recommendationReason,
                  }
                : r
            );
          } else {
            const newRow: PkkPurchaseOrderRow = {
              id: `pkk-po-row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              no: o.rows.length + 1,
              medicineId: rowInput.medicineId,
              codeObat: rowInput.codeObat,
              namaBarang: cleanName,
              satuan: cleanUom,
              stokAkhir,
              requestQty,
              totalEstimasiStok: stokAkhir + requestQty,
              keterangan:
                rowInput.keterangan.trim() ||
                trRef.current('Untuk stok bulanan obat PKK', 'For monthly PKK medicine stock'),
              lampiranFungsi:
                rowInput.lampiranFungsi.trim() ||
                resolvePkkFunctionDescription(cleanName, getStoredLanguage()),
              recommendationReason: rowInput.recommendationReason || 'MANUAL',
            };
            updatedRows = [...o.rows, newRow];
          }
          const renumbered = updatedRows.map((r, idx) => ({ ...r, no: idx + 1 }));
          return { ...o, rows: renumbered, updatedAt: now };
        });

        return {
          ...prev,
          pkkPurchaseRequests: nextOrders,
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: rowInput.id ? 'UPDATE' : 'CREATE',
              objectType: 'Item Request Obat PKK',
              objectLabel: `${cleanName} (Req ${requestQty} ${cleanUom})`,
              newValue: `Stok ${stokAkhir} -> Est. ${stokAkhir + requestQty}`,
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { ok: true };
    },
    [commit]
  );

  const deletePkkPurchaseRow = useCallback(
    (orderId: string, rowId: string, actor: User) => {
      if (!canOperatePkkWorkflow(actor)) return;
      const targetOrder = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      const targetRow = targetOrder?.rows.find((r) => r.id === rowId);
      const now = new Date().toISOString();

      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const remaining = o.rows
            .filter((r) => r.id !== rowId)
            .map((r, idx) => ({ ...r, no: idx + 1 }));
          return { ...o, rows: remaining, updatedAt: now };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'DELETE',
            objectType: 'Item Request Obat PKK',
            objectLabel: targetRow ? `${targetRow.namaBarang} (${targetOrder?.documentNo})` : rowId,
          }),
          ...prev.auditLogs,
        ],
      }));
    },
    [commit, store.pkkPurchaseRequests]
  );

  const syncPkkPurchaseStockFromMaster = useCallback(
    (orderId: string, actor: User): number => {
      if (!canOperatePkkWorkflow(actor)) return 0;
      const targetOrder = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      if (!targetOrder) return 0;

      const stockMap = new Map<string, { stock: number; medicineId: string; codeObat: string }>();
      for (const med of store.pkkMedicines || []) {
        if (med.archived) continue;
        const k = normalizeMedicineKey(med.namaObat, med.uom);
        const isExpired = evaluatePkkExpiry(med.expiredDate, targetOrder.period).level === 'EXPIRED';
        const usable = isExpired ? 0 : med.currentStock;
        const prev = stockMap.get(k);
        if (!prev) {
          stockMap.set(k, { stock: usable, medicineId: med.id, codeObat: med.codeObat });
        } else {
          stockMap.set(k, {
            stock: prev.stock + usable,
            medicineId: prev.stock === 0 && usable > 0 ? med.id : prev.medicineId,
            codeObat: prev.codeObat,
          });
        }
      }

      let updatedCount = 0;
      const now = new Date().toISOString();

      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const syncedRows = o.rows.map((r) => {
            const live = stockMap.get(normalizeMedicineKey(r.namaBarang, r.satuan));
            if (!live) return r;
            if (live.stock !== r.stokAkhir || live.medicineId !== r.medicineId) {
              updatedCount += 1;
            }
            return {
              ...r,
              medicineId: live.medicineId,
              codeObat: live.codeObat || r.codeObat,
              stokAkhir: live.stock,
              totalEstimasiStok: live.stock + r.requestQty,
            };
          });
          return { ...o, rows: syncedRows, updatedAt: now };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Sinkron Stok Request Obat PKK',
            objectLabel: `${targetOrder.documentNo} (${updatedCount} item disesuaikan)`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return updatedCount;
    },
    [commit, store.pkkMedicines, store.pkkPurchaseRequests]
  );

  const applyPkkOrderRecommendations = useCallback(
    (
      orderId: string,
      picks: Array<{
        medicineId: string;
        codeObat: string;
        namaBarang: string;
        satuan: string;
        stokAkhir: number;
        requestQty: number;
        keterangan: string;
        lampiranFungsi: string;
        reason: PkkRecommendationReason;
      }>,
      actor: User
    ): number => {
      if (!canOperatePkkWorkflow(actor)) return 0;
      if (picks.length === 0) return 0;

      let touchedCount = 0;
      const now = new Date().toISOString();

      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const nextRows = [...o.rows];
          for (const p of picks) {
            const reqQty = Math.max(1, Math.round(Number(p.requestQty) || 0));
            const stokAkhir = Math.max(0, Math.round(Number(p.stokAkhir) || 0));
            const key = normalizeMedicineKey(p.namaBarang, p.satuan);
            const existingIdx = nextRows.findIndex(
              (r) =>
                (p.medicineId && r.medicineId === p.medicineId) ||
                normalizeMedicineKey(r.namaBarang, r.satuan) === key
            );
            if (existingIdx >= 0) {
              const cur = nextRows[existingIdx];
              nextRows[existingIdx] = {
                ...cur,
                medicineId: p.medicineId || cur.medicineId,
                codeObat: p.codeObat || cur.codeObat,
                stokAkhir,
                requestQty: reqQty,
                totalEstimasiStok: stokAkhir + reqQty,
                keterangan: cur.keterangan || p.keterangan,
                lampiranFungsi: cur.lampiranFungsi || p.lampiranFungsi,
                recommendationReason: p.reason,
              };
            } else {
              nextRows.push({
                id: `pkk-po-row-${Date.now()}-${nextRows.length + 1}-${Math.random().toString(36).slice(2, 5)}`,
                no: nextRows.length + 1,
                medicineId: p.medicineId,
                codeObat: p.codeObat,
                namaBarang: p.namaBarang,
                satuan: p.satuan,
                stokAkhir,
                requestQty: reqQty,
                totalEstimasiStok: stokAkhir + reqQty,
                keterangan:
                  p.keterangan ||
                  trRef.current('Untuk stok bulanan obat PKK', 'For monthly PKK medicine stock'),
                lampiranFungsi:
                  p.lampiranFungsi || resolvePkkFunctionDescription(p.namaBarang, getStoredLanguage()),
                recommendationReason: p.reason,
              });
            }
            touchedCount += 1;
          }
          return {
            ...o,
            rows: nextRows.map((r, idx) => ({ ...r, no: idx + 1 })),
            updatedAt: now,
          };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'UPDATE',
            objectType: 'Terapkan Rekomendasi Obat PKK',
            objectLabel: `${picks.length} item rekomendasi ditambahkan`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return touchedCount;
    },
    [commit]
  );

  const validatePkkPurchaseOrder = useCallback(
    (
      orderId: string,
      status: PkkPurchaseStatus,
      note: string,
      actor: User
    ): { ok: boolean; error?: string } => {
      if (!canOperatePkkWorkflow(actor)) {
        return {
          ok: false,
          error: trRef.current(
            'Hanya Petugas Klinik PKK, Admin, atau Super Admin yang berwenang memvalidasi Request Pembelian Obat PKK.',
            'Only PKK Clinic Staff, Admin, or Super Admin are authorized to validate PKK Medicine Purchase Requests.'
          ),
        };
      }
      const target = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      if (!target) {
        return {
          ok: false,
          error: trRef.current(
            'Dokumen Request Obat PKK tidak ditemukan.',
            'PKK Medicine Request document not found.'
          ),
        };
      }
      const now = new Date().toISOString();
      const totalUnits = target.rows.reduce((s, r) => s + (r.requestQty || 0), 0);

      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).map((o) =>
          o.id === orderId
            ? {
                ...o,
                status,
                note: note.trim() || o.note,
                validatedAt: status === 'DRAFT' ? o.validatedAt : now,
                validatedByName: status === 'DRAFT' ? o.validatedByName : actor.name,
                updatedAt: now,
              }
            : o
        ),
        notifications:
          status !== 'DRAFT'
            ? [
                {
                  id: `notif-pkk-po-${Date.now()}`,
                  title: trRef.current(
                    `Request Obat PKK (${target.periodLabel}) ${status}`,
                    `PKK Medicine Request (${target.periodLabel}) ${status}`
                  ),
                  message: trRef.current(
                    `${actor.name} memvalidasi ${target.documentNo} (${target.rows.length} item · ${totalUnits} total unit request). Siap dipindahkan ke Arsip Dokumen oleh Admin / Super Admin.`,
                    `${actor.name} validated ${target.documentNo} (${target.rows.length} items · ${totalUnits} requested units). Ready for Admin / Super Admin to move to Document Archive.`
                  ),
                  type: 'LAPORAN',
                  targetRoles: ['SUPER_ADMIN', 'STAFF', 'PKK_STAFF', 'SECTION_MANAGER', 'DEPT_MANAGER'],
                  linkTo: '/app/pkk-orders',
                  read: false,
                  createdAt: now,
                },
                ...prev.notifications,
              ]
            : prev.notifications,
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'APPROVE',
            objectType: 'Validasi Request Obat PKK',
            objectLabel: `${target.documentNo} (${target.periodLabel})`,
            oldValue: target.status,
            newValue: `${status} · ${target.rows.length} item (${totalUnits} unit)`,
          }),
          ...prev.auditLogs,
        ],
      }));

      return { ok: true };
    },
    [commit, store.pkkPurchaseRequests]
  );

  const signPkkPurchaseSlot = useCallback(
    (
      orderId: string,
      groupId: string,
      slotId: string,
      signatureDataUrl: string,
      actor: User
    ): { ok: boolean; error?: string; becameFinal?: boolean } => {
      const order = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      if (!order) {
        return {
          ok: false,
          error: trRef.current('Dokumen Request Obat PKK tidak ditemukan.', 'PKK Purchase Request not found.'),
        };
      }
      if (order.locked) {
        return {
          ok: false,
          error: trRef.current(
            'Seluruh tanda tangan pada Request Obat PKK ini sudah lengkap dan terkunci.',
            'All digital signatures on this PKK Purchase Request are already complete and locked.'
          ),
        };
      }

      const normalizedOrder = normalizePkkPurchaseOrder(order, store.users);
      const groups = normalizedOrder.signatureGroups || [];
      const group = groups.find((g) => g.id === groupId);
      const slot = group?.slots.find((s) => s.id === slotId);
      if (!group || !slot) {
        return {
          ok: false,
          error: trRef.current('Slot tanda tangan tidak ditemukan.', 'Signature slot not found.'),
        };
      }

      if (actor.role !== 'SUPER_ADMIN' && slot.allowedUserId !== actor.id) {
        return {
          ok: false,
          error: trRef.current(
            `Slot ini dikhususkan untuk ${slot.name} (${slot.jabatan}).`,
            `This slot is designated for ${slot.name} (${slot.jabatan}).`
          ),
        };
      }

      if (!isPkkOrderSlotReadyToSign(groups, group.stage)) {
        const msg =
          group.stage === 'DICHECK'
            ? trRef.current(
                'Tahap Paramedis / GL Administration & Opr. harus ditandatangani terlebih dahulu.',
                'The Paramedic / GL stage must be signed first.'
              )
            : trRef.current(
                'Tahap Paramedis dan Dokter Klinik harus selesai ditandatangani sebelum persetujuan Dept. Manager.',
                'Paramedic and Clinic Doctor stages must be completed before Dept. Manager approval.'
              );
        return { ok: false, error: msg };
      }

      const now = new Date().toISOString();
      let becameFinal = false;

      commit((prev) => {
        const nextOrders = (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const base = normalizePkkPurchaseOrder(o, prev.users);
          const nextGroups = (base.signatureGroups || []).map((g) =>
            g.id !== groupId
              ? g
              : {
                  ...g,
                  slots: g.slots.map((s) =>
                    s.id !== slotId
                      ? s
                      : {
                          ...s,
                          status: 'SIGNED' as const,
                          signedByUserId: actor.id,
                          signedByName: actor.name,
                          signedAt: now,
                          signatureImageUrl: signatureDataUrl,
                        }
                  ),
                }
          );
          const stage = computePkkPurchaseSignatureStage(nextGroups);
          const isAllSigned = stage === 'FINAL';
          if (isAllSigned) becameFinal = true;
          const nextStatus: PkkPurchaseStatus =
            isAllSigned && o.status === 'DRAFT' ? 'TERVALIDASI' : o.status;
          return {
            ...base,
            signatureGroups: nextGroups,
            status: nextStatus,
            locked: isAllSigned,
            validatedAt: isAllSigned ? o.validatedAt || now : o.validatedAt,
            validatedByName: isAllSigned ? o.validatedByName || actor.name : o.validatedByName,
            docHash: computePkkPurchaseHash(base, nextGroups),
            updatedAt: now,
          };
        });

        const updatedOrder = nextOrders.find((o) => o.id === orderId)!;
        const nextGroups = updatedOrder.signatureGroups || [];
        const stage = computePkkPurchaseSignatureStage(nextGroups);
        const newNotifs: AppNotification[] = [];

        if (stage === 'FINAL') {
          newNotifs.push({
            id: `notif-pkk-po-fin-${Date.now()}`,
            title: trRef.current(
              'Request Obat PKK Lengkap Ditandatangani',
              'PKK Purchase Request Fully Signed'
            ),
            message: trRef.current(
              `${updatedOrder.documentNo} (${updatedOrder.periodLabel}) telah ditandatangani hingga kewenangan akhir (${updatedOrder.approverName}). Admin / Super Admin dapat memindahkannya ke Arsip Dokumen.`,
              `${updatedOrder.documentNo} (${updatedOrder.periodLabel}) is fully signed through final authority (${updatedOrder.approverName}). Admin / Super Admin can move it to Document Archive.`
            ),
            type: 'LAPORAN',
            targetRoles: ['SUPER_ADMIN', 'STAFF', 'PKK_STAFF', 'DEPT_MANAGER'],
            linkTo: '/app/pkk-orders',
            read: false,
            createdAt: now,
          });
        } else {
          const nextTargetStage = stage === 'DRAFT' ? 'DILAPORKAN' : stage;
          const nextGroup = nextGroups.find((g) => g.stage === nextTargetStage);
          nextGroup?.slots
            .filter((s) => s.status === 'PENDING')
            .forEach((s) => {
              newNotifs.push({
                id: `notif-pkk-po-next-${Date.now()}-${s.id}`,
                title: trRef.current(
                  `Menunggu Tanda Tangan Request Obat PKK`,
                  `Awaiting Signature: PKK Purchase Request`
                ),
                message: trRef.current(
                  `${updatedOrder.documentNo} periode ${updatedOrder.periodLabel} siap ditandatangani oleh ${s.name}.`,
                  `${updatedOrder.documentNo} (${updatedOrder.periodLabel}) is ready for ${s.name}'s signature.`
                ),
                type: 'TANDA_TANGAN',
                targetUserId: s.allowedUserId,
                linkTo: '/app/pkk-orders',
                read: false,
                createdAt: now,
              });
            });
        }

        return {
          ...prev,
          pkkPurchaseRequests: nextOrders,
          notifications: [...newNotifs, ...prev.notifications],
          auditLogs: [
            makeAudit({
              userId: actor.id,
              userName: actor.name,
              userRole: actor.role,
              action: 'SIGN',
              objectType: 'Tanda Tangan Request Obat PKK',
              objectLabel: `${updatedOrder.documentNo} — ${group.label.replace(',', '')} (${slot.name})`,
              oldValue: order.status,
              newValue: becameFinal ? `${updatedOrder.status} (3/3 TTD Lengkap)` : 'Tertandatangani sebagian',
            }),
            ...prev.auditLogs,
          ],
        };
      });

      return { ok: true, becameFinal };
    },
    [commit, store.pkkPurchaseRequests, store.users]
  );

  const resetPkkPurchaseSignatures = useCallback(
    (orderId: string, note: string, actor: User): { ok: boolean; error?: string } => {
      if (!canOperatePkkWorkflow(actor) && actor.role !== 'DEPT_MANAGER') {
        return {
          ok: false,
          error: trRef.current(
            'Anda tidak memiliki kewenangan untuk mereset tanda tangan dokumen ini.',
            'You do not have permission to reset digital signatures on this document.'
          ),
        };
      }
      const order = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      if (!order) {
        return {
          ok: false,
          error: trRef.current('Dokumen Request Obat PKK tidak ditemukan.', 'PKK Purchase Request not found.'),
        };
      }
      const now = new Date().toISOString();
      commit((prev) => ({
        ...prev,
        pkkPurchaseRequests: (prev.pkkPurchaseRequests || []).map((o) => {
          if (o.id !== orderId) return o;
          const resetBase = { ...o, signatureGroups: undefined, locked: false, status: 'DRAFT' as const };
          const freshGroups = ensurePkkPurchaseSignatureGroups(resetBase, prev.users);
          return {
            ...resetBase,
            signatureGroups: freshGroups,
            docHash: computePkkPurchaseHash(resetBase, freshGroups),
            note: note.trim() ? `${o.note ? `${o.note} · ` : ''}Revisi TTD: ${note.trim()}` : o.note,
            updatedAt: now,
          };
        }),
        auditLogs: [
          makeAudit({
            userId: actor.id,
            userName: actor.name,
            userRole: actor.role,
            action: 'REJECT',
            objectType: 'Reset TTD Request Obat PKK',
            objectLabel: `${order.documentNo} (${order.periodLabel})`,
            oldValue: order.status,
            newValue: 'DRAFT (TTD direset)',
          }),
          ...prev.auditLogs,
        ],
      }));
      return { ok: true };
    },
    [commit, store.pkkPurchaseRequests]
  );

  const archivePkkPurchaseToDocuments = useCallback(
    async (
      orderId: string,
      actor: User
    ): Promise<{ ok: boolean; doc?: SystemDocument; error?: string }> => {
      if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'STAFF') {
        return {
          ok: false,
          error: trRef.current(
            'Hanya Admin dan Super Admin yang berwenang memindahkan Request Obat PKK ke Arsip Dokumen.',
            'Only Admin and Super Admin are authorized to move PKK Medicine Requests to Document Archive.'
          ),
        };
      }
      const order = (store.pkkPurchaseRequests || []).find((o) => o.id === orderId);
      if (!order) {
        return {
          ok: false,
          error: trRef.current(
            'Dokumen Request Obat PKK tidak ditemukan.',
            'PKK Medicine Request document not found.'
          ),
        };
      }

      try {
        const meta = buildPkkPurchaseArchiveMeta(order);
        const { file } = await generatePkkPurchasePdfFile(order, store.settings);
        const uploaded = await uploadDocumentFile(file, meta.category, meta.docId);
        const now = new Date().toISOString();
        const totalUnits = order.rows.reduce((s, r) => s + (r.requestQty || 0), 0);

        const docRecord: SystemDocument = {
          id: meta.docId,
          title: meta.title,
          category: meta.category,
          period: meta.period,
          linkedModule: meta.linkedModule,
          linkedReportId: order.id,
          fileName: meta.fileName,
          fileType: uploaded.fileType,
          fileSize: uploaded.fileSize,
          fileUrl: uploaded.fileUrl,
          storagePath: uploaded.storagePath,
          notes: `Arsip resmi Daftar Pembelian Obat / Alat Medis PKK (${order.documentNo} · Status: ${order.status}) · ${order.rows.length} item (${totalUnits} unit request) · Pejabat TTD: ${order.approverName}, ${order.doctorName}, ${order.paramedicName}.`,
          uploadedByUserId: actor.id,
          uploadedByName: actor.name,
          uploadedAt: now,
          updatedAt: now,
        };

        commit((prev) => {
          const prevExisting = (prev.documents || []).find((d) => d.id === meta.docId);
          if (prevExisting?.storagePath && prevExisting.storagePath !== uploaded.storagePath) {
            void deleteDocumentFromStorage(prevExisting.storagePath);
          }
          const others = (prev.documents || []).filter((d) => d.id !== meta.docId);
          return {
            ...prev,
            documents: [docRecord, ...others],
            auditLogs: [
              makeAudit({
                userId: actor.id,
                userName: actor.name,
                userRole: actor.role,
                action: 'ARCHIVE',
                objectType: 'Pindah ke Arsip Dokumen',
                objectLabel: `${docRecord.title} (${docRecord.fileName})`,
                newValue: `${order.documentNo} · ${order.status}`,
              }),
              ...prev.auditLogs,
            ],
          };
        });

        return { ok: true, doc: docRecord };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : trRef.current(
                  'Gagal memindahkan Request Obat PKK ke Arsip Dokumen.',
                  'Failed to move PKK Medicine Request to Document Archive.'
                ),
        };
      }
    },
    [commit, store.pkkPurchaseRequests, store.settings]
  );

  return (
    <SupplyHubContext.Provider
      value={{
        store,
        isSupabaseConnected,
        supabaseHost,
        syncStatus,
        lastHealthReport,
        testSupabaseConnection,
        syncAllToSupabase,
        replaceSupabaseFromLocal,
        refreshFromSupabase,
        resetDemoData,
        exportBackupJson,
        importBackupJson,
        upsertUser,
        reassignUserSlots,
        deleteUser,
        updateUserSavedSignature,
        updateMasterData,
        updateSettings,
        upsertItem,
        bulkUpdateItems,
        toggleArchiveItem,
        duplicateItem,
        importItemsBatch,
        getRecommendedMinStock,
        recordTransactions,
        updateStockTransaction,
        deleteStockTransaction,
        upsertPkkMedicine,
        toggleArchivePkkMedicine,
        deletePkkMedicine,
        recordPkkTransactions,
        updatePkkTransaction,
        deletePkkTransaction,
        createOpnameSession,
        reviewOpnameSession,
        createMonthlyReport,
        updateReportPlaceDate,
        updateReportCheckRow,
        updateReportInventoryRow,
        updateReportPkkRow,
        recalculateReportRemarks,
        duplicateReportToNextMonth,
        duplicateReportCustom,
        deleteMonthlyReport,
        syncReportWithMaster,
        importReportDataFromExcel,
        signReportSlot,
        rejectReport,
        applyTemplateToReport,
        upsertSignatureTemplate,
        deleteSignatureTemplate,
        sendReminderNotification,
        getNextPartId,
        upsertInventoryItem,
        recordInventoryMutation,
        updateInventoryMutation,
        deleteInventoryMutation,
        deleteInventoryItem,
        upsertEmployee,
        deleteEmployee,
        importEmployeesBatch,
        createItemRequest,
        updateItemRequest,
        deleteItemRequest,
        updateHrOrgOptions,
        processItemRequest,
        setActiveForecastMonth,
        updateForecastRow,
        addForecastRow,
        syncForecastStockFromMaster,
        copyForecastMonth,
        prefillCriticalForecast,
        submitMonthlyForecast,
        createPkkPurchasePeriod,
        deletePkkPurchasePeriod,
        updatePkkPurchaseMeta,
        upsertPkkPurchaseRow,
        deletePkkPurchaseRow,
        syncPkkPurchaseStockFromMaster,
        applyPkkOrderRecommendations,
        validatePkkPurchaseOrder,
        signPkkPurchaseSlot,
        resetPkkPurchaseSignatures,
        archivePkkPurchaseToDocuments,
        addDocument,
        updateDocument,
        deleteDocument,
        archiveReportToDocuments,
        archiveRollingForecastToDocuments,
        syncAllPendingAutoArchives,
        markNotificationRead,
        markAllNotificationsRead,
        logAction,
      }}
    >
      {children}
    </SupplyHubContext.Provider>
  );
};

export function useSupplyHub(): SupplyHubContextValue {
  const ctx = useContext(SupplyHubContext);
  if (!ctx) throw new Error('useSupplyHub harus digunakan di dalam SupplyHubProvider');
  return ctx;
}
