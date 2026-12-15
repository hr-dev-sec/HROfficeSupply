import type {
  ItemRequest,
  PkkPurchaseRequest,
  RequestItemType,
  SignatureGroup,
  SignatureSlot,
  User,
  WorkflowStage,
} from '../types';
import { computeDocHash } from './format';

export const PKK_USER_IDS = new Set([
  'usr-niswatul',
  'usr-farah',
  'usr-siti-wulan',
]);

export const PKK_USERNAMES = new Set(['niswatul', 'farah', 'wulan']);

export const PKK_ALLOWED_PATHS = [
  '/app/dashboard',
  '/app/executive-briefing',
  '/app/pkk-medicines',
  '/app/requests',
  '/app/pkk-orders',
  '/app/reports',
  '/app/signatures',
  '/app/assistant',
  '/app/settings',
];

export function isPkkRequestItem(
  item: { itemId: string; jenis?: RequestItemType },
  pkkMedicineIds?: Set<string>
): boolean {
  return item.jenis === 'OBAT_PKK' || Boolean(pkkMedicineIds?.has(item.itemId));
}

export function hasPkkItemsInRequest(
  req: Pick<ItemRequest, 'items'>,
  pkkMedicineIds?: Set<string>
): boolean {
  return req.items.some((it) => isPkkRequestItem(it, pkkMedicineIds));
}

export function isPurePkkItemRequest(
  req: Pick<ItemRequest, 'items'>,
  pkkMedicineIds?: Set<string>
): boolean {
  return req.items.length > 0 && req.items.every((it) => isPkkRequestItem(it, pkkMedicineIds));
}

export function getPkkOnlyRequestLines(
  req: Pick<ItemRequest, 'items'>,
  pkkMedicineIds?: Set<string>
): ItemRequest['items'] {
  return req.items.filter((it) => isPkkRequestItem(it, pkkMedicineIds));
}

export function isPkkOnlyUser(user: User | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'PKK_STAFF') return true;
  if (PKK_USER_IDS.has(user.id)) return true;
  const uname = (user.username || '').trim().toLowerCase();
  return PKK_USERNAMES.has(uname);
}

export function canAccessPathForUser(
  user: User | null | undefined,
  pathname: string
): boolean {
  if (!user) return false;
  if (isPkkOnlyUser(user)) {
    return PKK_ALLOWED_PATHS.some(
      (allowed) => pathname === allowed || pathname.startsWith(`${allowed}/`)
    );
  }
  if (pathname === '/app/audit' || pathname.startsWith('/app/audit/')) {
    return ['SUPER_ADMIN', 'SECTION_MANAGER', 'DEPT_MANAGER'].includes(user.role);
  }
  return true;
}

export function canOperatePkkWorkflow(user: User | null | undefined): boolean {
  if (!user) return false;
  return user.role === 'SUPER_ADMIN' || user.role === 'STAFF' || isPkkOnlyUser(user);
}

export function resolvePkkOrderSignerId(
  name: string,
  fallbackUserId: string,
  users?: User[]
): string {
  const clean = (name || '').trim().toLowerCase();
  if (!clean) return fallbackUserId;
  if (clean.includes('niswatul')) return 'usr-niswatul';
  if (clean.includes('farah')) return 'usr-farah';
  if (clean.includes('mujibur')) return 'usr-mujibur';
  if (clean.includes('era')) return 'usr-era';
  if (clean.includes('wulan')) return 'usr-siti-wulan';

  if (users && users.length > 0) {
    const matched = users.find((u) => {
      const uname = u.name.trim().toLowerCase();
      return uname === clean || uname.includes(clean) || clean.includes(uname);
    });
    if (matched) return matched.id;
  }
  return fallbackUserId;
}

export function ensurePkkPurchaseSignatureGroups(
  order: Pick<
    PkkPurchaseRequest,
    | 'approverName'
    | 'approverTitle'
    | 'doctorName'
    | 'doctorTitle'
    | 'paramedicName'
    | 'paramedicTitle'
    | 'signatureGroups'
  >,
  users?: User[]
): SignatureGroup[] {
  const existingBySlotId = new Map<string, SignatureSlot>();
  if (Array.isArray(order.signatureGroups)) {
    for (const grp of order.signatureGroups) {
      for (const slot of grp.slots || []) {
        existingBySlotId.set(slot.id, slot);
      }
    }
  }

  const buildSlot = (
    slotId: string,
    name: string,
    jabatan: string,
    fallbackUserId: string
  ): SignatureSlot => {
    const existing = existingBySlotId.get(slotId);
    const allowedUserId = resolvePkkSignerUserIdWithFallback(
      name,
      existing?.allowedUserId,
      fallbackUserId,
      users
    );
    if (existing && existing.status === 'SIGNED') {
      return {
        ...existing,
        name: existing.name || name,
        jabatan: existing.jabatan || jabatan,
        allowedUserId: existing.allowedUserId || allowedUserId,
      };
    }
    return {
      id: slotId,
      name: name || '-',
      jabatan: jabatan || '-',
      allowedUserId,
      order: 1,
      status: 'PENDING',
    };
  };

  return [
    {
      id: 'grp-po-approver',
      label: 'Menyetujui,',
      stage: 'MENGETAHUI',
      order: 3,
      slots: [
        buildSlot(
          'slot-po-approver',
          order.approverName || 'Mujibur Rokhman',
          order.approverTitle || 'Dept. Manager',
          'usr-mujibur'
        ),
      ],
    },
    {
      id: 'grp-po-doctor',
      label: 'Mengetahui (Dokter Klinik),',
      stage: 'DICHECK',
      order: 2,
      slots: [
        buildSlot(
          'slot-po-doctor',
          order.doctorName || 'dr. Farah Shania',
          order.doctorTitle || 'dr. Perusahaan',
          'usr-farah'
        ),
      ],
    },
    {
      id: 'grp-po-paramedic',
      label: 'Mengetahui (Paramedis / GL),',
      stage: 'DILAPORKAN',
      order: 1,
      slots: [
        buildSlot(
          'slot-po-paramedic',
          order.paramedicName || 'Niswatul K.',
          order.paramedicTitle || 'Paramedis / GL Administration & Opr.',
          'usr-niswatul'
        ),
      ],
    },
  ];
}

function resolvePkkSignerUserIdWithFallback(
  name: string,
  existingAllowedUserId: string | undefined,
  defaultUserId: string,
  users?: User[]
): string {
  const byName = resolvePkkOrderSignerId(name, '', users);
  if (byName) return byName;
  if (existingAllowedUserId) return existingAllowedUserId;
  return defaultUserId;
}

export function computePkkPurchaseSignatureStage(groups: SignatureGroup[]): WorkflowStage {
  const dilGroup = groups.find((g) => g.stage === 'DILAPORKAN');
  const dicGroup = groups.find((g) => g.stage === 'DICHECK');
  const menGroup = groups.find((g) => g.stage === 'MENGETAHUI');

  const done = (g?: SignatureGroup) =>
    !g || g.slots.length === 0 || g.slots.every((s) => s.status === 'SIGNED');

  if (!done(dilGroup)) return 'DRAFT';
  if (!done(dicGroup)) return 'DICHECK';
  if (!done(menGroup)) return 'MENGETAHUI';
  return 'FINAL';
}

export function isPkkOrderSlotReadyToSign(
  groups: SignatureGroup[],
  stage: SignatureGroup['stage']
): boolean {
  const dilGroup = groups.find((g) => g.stage === 'DILAPORKAN');
  const dicGroup = groups.find((g) => g.stage === 'DICHECK');
  const dilDone = !dilGroup || dilGroup.slots.every((s) => s.status === 'SIGNED');
  const dicDone = !dicGroup || dicGroup.slots.every((s) => s.status === 'SIGNED');

  if (stage === 'DILAPORKAN') return true;
  if (stage === 'DICHECK') return dilDone;
  return dilDone && dicDone;
}

export function computePkkPurchaseHash(
  order: Pick<PkkPurchaseRequest, 'documentNo' | 'period' | 'rows'>,
  groups: SignatureGroup[]
): string {
  return computeDocHash(
    JSON.stringify({
      documentNo: order.documentNo,
      period: order.period,
      rows: order.rows,
      signatures: groups.map((g) =>
        g.slots.map((s) => ({ id: s.id, at: s.signedAt, by: s.signedByName }))
      ),
    })
  );
}

export function normalizePkkPurchaseOrder(
  order: PkkPurchaseRequest,
  users?: User[]
): PkkPurchaseRequest {
  const signatureGroups = ensurePkkPurchaseSignatureGroups(order, users);
  const allSigned = signatureGroups.every(
    (g) => g.slots.length > 0 && g.slots.every((s) => s.status === 'SIGNED')
  );
  return {
    ...order,
    signatureGroups,
    docHash: order.docHash || computePkkPurchaseHash(order, signatureGroups),
    locked: typeof order.locked === 'boolean' ? order.locked : allSigned,
  };
}
