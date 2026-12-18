import {
  AccountSCF,
  AuditActionType,
  AuditEntityType,
  AuditFieldChange,
  AuditTrailEvent,
  CabinetWorkspaceState,
  ClientDossierMeta,
  CollaborationComment,
  CompanyInfo,
  IsolatedDossierLedger,
  JournalDefinition,
  PermissionCapability,
  UserRole,
} from '../types';
import { DEFAULT_EXPENSE_POLICY } from './expensePolicyConfig';

interface RoleDefinition {
  role: UserRole;
  labelFr: string;
  labelEn: string;
  descriptionFr: string;
  capabilities: PermissionCapability[];
}

export const ROLE_DEFINITIONS: Record<UserRole, RoleDefinition> = {
  admin: {
    role: 'admin',
    labelFr: 'Associé / Administrateur Cabinet',
    labelEn: 'Firm Admin / Partner',
    descriptionFr: 'Accès complet : dossiers clients, validation SCF, notes de frais, audit et configuration IA.',
    capabilities: [
      'entries:read',
      'entries:write',
      'entries:approve',
      'expenses:submit',
      'expenses:approve',
      'expenses:post',
      'dossiers:manage',
      'comments:write',
      'audit:read',
      'settings:ai',
    ],
  },
  accountant: {
    role: 'accountant',
    labelFr: 'Expert / Comptable Senior',
    labelEn: 'Senior Accountant',
    descriptionFr: 'Tenue complète des écritures, validation, gestion des dossiers, approbation & comptabilisation des notes de frais.',
    capabilities: [
      'entries:read',
      'entries:write',
      'entries:approve',
      'expenses:submit',
      'expenses:approve',
      'expenses:post',
      'dossiers:manage',
      'comments:write',
      'audit:read',
    ],
  },
  reviewer: {
    role: 'reviewer',
    labelFr: 'Chef de mission / Réviseur',
    labelEn: 'Reviewer / Manager',
    descriptionFr: 'Supervision, approbation des écritures et notes de frais, commentaires et piste d’audit.',
    capabilities: [
      'entries:read',
      'entries:approve',
      'expenses:submit',
      'expenses:approve',
      'expenses:post',
      'comments:write',
      'audit:read',
    ],
  },
  bookkeeper: {
    role: 'bookkeeper',
    labelFr: 'Collaborateur / Opérateur Saisie',
    labelEn: 'Bookkeeper',
    descriptionFr: 'Saisie des pièces, écritures brouillon, soumission et comptabilisation des frais validés.',
    capabilities: [
      'entries:read',
      'entries:write',
      'expenses:submit',
      'expenses:post',
      'comments:write',
    ],
  },
  client: {
    role: 'client',
    labelFr: 'Dirigeant / Client Dossier',
    labelEn: 'Client Owner',
    descriptionFr: 'Consultation du dossier, dépôt de notes de frais et échanges directs avec le cabinet.',
    capabilities: [
      'entries:read',
      'expenses:submit',
      'comments:write',
    ],
  },
  auditor: {
    role: 'auditor',
    labelFr: 'Commissaire aux comptes / Auditeur',
    labelEn: 'External Auditor',
    descriptionFr: 'Lecture seule intégrale avec accès complet aux journaux, pièces et piste d’audit immuable.',
    capabilities: [
      'entries:read',
      'comments:write',
      'audit:read',
    ],
  },
  employee: {
    role: 'employee',
    labelFr: 'Salarié (Notes de frais)',
    labelEn: 'Employee',
    descriptionFr: 'Soumission de notes de frais avec justificatifs et commentaires.',
    capabilities: [
      'expenses:submit',
      'comments:write',
    ],
  },
};

export const ALL_CAPABILITIES: Array<{ id: PermissionCapability; label: string }> = [
  { id: 'entries:read', label: 'Consulter livres & états' },
  { id: 'entries:write', label: 'Saisir / modifier écritures' },
  { id: 'entries:approve', label: 'Valider / clôturer écritures' },
  { id: 'expenses:submit', label: 'Soumettre notes de frais' },
  { id: 'expenses:approve', label: 'Approuver / rembourser frais' },
  { id: 'expenses:post', label: 'Comptabiliser frais en SCF' },
  { id: 'dossiers:manage', label: 'Créer / gérer dossiers clients' },
  { id: 'comments:write', label: 'Commenter & annoter' },
  { id: 'audit:read', label: 'Consulter piste d’audit' },
  { id: 'settings:ai', label: 'Configurer IA & système' },
];

export function hasPermission(
  role: UserRole | string | undefined,
  capability: PermissionCapability
): boolean {
  if (!role) return false;
  const def = ROLE_DEFINITIONS[role as UserRole];
  if (!def) return false;
  return def.capabilities.includes(capability);
}

/**
 * Pure TypeScript SHA-256 implementation (identical output in browser & Node.js)
 * used for deterministic tamper-evident audit trail chaining.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function canonicalAuditPayload(event: Omit<AuditTrailEvent, 'eventHash'>): string {
  return JSON.stringify({
    id: event.id,
    sequence: event.sequence,
    dossierId: event.dossierId,
    entityType: event.entityType,
    entityId: event.entityId,
    entityLabel: event.entityLabel || '',
    action: event.action,
    actorUsername: event.actorUsername,
    actorRole: event.actorRole,
    timestamp: event.timestamp,
    fieldChanges: event.fieldChanges || [],
    note: event.note || '',
    previousHash: event.previousHash,
  });
}

export function appendAuditEvent(
  trail: AuditTrailEvent[],
  params: {
    dossierId: string;
    entityType: AuditEntityType;
    entityId: string;
    entityLabel?: string;
    action: AuditActionType;
    actorUsername: string;
    actorRole: UserRole;
    fieldChanges?: AuditFieldChange[];
    note?: string;
    timestamp?: string;
  }
): AuditTrailEvent[] {
  const prev = trail.length > 0 ? trail[trail.length - 1] : null;
  const sequence = prev ? prev.sequence + 1 : 1;
  const previousHash = prev ? prev.eventHash : 'GENESIS_COMPTADZ_AUDIT_V1';
  const timestamp = params.timestamp || new Date().toISOString();
  const id = `aud_${sequence}_${Date.now().toString(36)}`;

  const baseEvent: Omit<AuditTrailEvent, 'eventHash'> = {
    id,
    sequence,
    dossierId: params.dossierId,
    entityType: params.entityType,
    entityId: params.entityId,
    entityLabel: params.entityLabel,
    action: params.action,
    actorUsername: params.actorUsername || 'system',
    actorRole: params.actorRole || 'accountant',
    timestamp,
    fieldChanges: params.fieldChanges || [],
    note: params.note,
    previousHash,
  };

  const eventHash = sha256Hex(canonicalAuditPayload(baseEvent));
  return [...trail, { ...baseEvent, eventHash }];
}

export function verifyAuditChain(trail: AuditTrailEvent[]): {
  intact: boolean;
  total: number;
  brokenAtSequence?: number;
  reason?: string;
} {
  if (!Array.isArray(trail) || trail.length === 0) {
    return { intact: true, total: 0 };
  }

  let expectedPrevHash = 'GENESIS_COMPTADZ_AUDIT_V1';
  for (let i = 0; i < trail.length; i++) {
    const ev = trail[i];
    const expectedSeq = i + 1;
    if (ev.sequence !== expectedSeq) {
      return {
        intact: false,
        total: trail.length,
        brokenAtSequence: ev.sequence,
        reason: `Rupture de séquence attendue #${expectedSeq}, reçue #${ev.sequence}.`,
      };
    }
    if (ev.previousHash !== expectedPrevHash) {
      return {
        intact: false,
        total: trail.length,
        brokenAtSequence: ev.sequence,
        reason: `Chaînage cryptographique rompu à l'événement #${ev.sequence}.`,
      };
    }
    const { eventHash, ...rest } = ev;
    const recomputed = sha256Hex(canonicalAuditPayload(rest));
    if (recomputed !== eventHash) {
      return {
        intact: false,
        total: trail.length,
        brokenAtSequence: ev.sequence,
        reason: `Altération détectée sur l'empreinte de l'événement #${ev.sequence}.`,
      };
    }
    expectedPrevHash = eventHash;
  }

  return { intact: true, total: trail.length };
}

export function computeFieldChanges(
  before: Record<string, any> | null | undefined,
  after: Record<string, any>,
  keys: string[]
): AuditFieldChange[] {
  const changes: AuditFieldChange[] = [];
  for (const key of keys) {
    const prevVal = before ? before[key] : undefined;
    const nextVal = after[key];
    const prevStr = prevVal === undefined || prevVal === null ? '' : typeof prevVal === 'object' ? JSON.stringify(prevVal) : String(prevVal);
    const nextStr = nextVal === undefined || nextVal === null ? '' : typeof nextVal === 'object' ? JSON.stringify(nextVal) : String(nextVal);
    if (prevStr !== nextStr) {
      changes.push({ field: key, before: prevStr || '—', after: nextStr || '—' });
    }
  }
  return changes;
}

export function createDefaultCabinetWorkspace(
  primaryCompany: CompanyInfo,
  primaryLedger: IsolatedDossierLedger
): CabinetWorkspaceState {
  const now = new Date().toISOString();
  const primaryDossier: ClientDossierMeta = {
    id: 'dossier_primary',
    code: 'DOS-001',
    name: primaryCompany.name || 'Dossier Principal',
    nif: primaryCompany.nif,
    sector: 'Principal · SCF',
    fiscalYear: primaryCompany.fiscalYear || '2024',
    assignedAccountant: 'comptable',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  return {
    activeDossierId: 'dossier_primary',
    dossiers: [primaryDossier],
    dossierLedgers: {
      dossier_primary: primaryLedger,
    },
    expensePolicy: DEFAULT_EXPENSE_POLICY,
    expenseClaims: [],
    comments: [],
    auditTrail: appendAuditEvent([], {
      dossierId: 'dossier_primary',
      entityType: 'dossier',
      entityId: 'dossier_primary',
      entityLabel: primaryDossier.name,
      action: 'created',
      actorUsername: 'system',
      actorRole: 'admin',
      note: 'Initialisation du dossier principal et de la piste d’audit chiffrée.',
      timestamp: now,
    }),
  };
}

export function createIsolatedClientDossier(params: {
  state: CabinetWorkspaceState;
  name: string;
  nif?: string;
  sector?: string;
  fiscalYear: string;
  assignedAccountant: string;
  memberUsernames?: string[];
  clientContactName?: string;
  clientContactEmail?: string;
  baseAccounts: AccountSCF[];
  baseJournals: JournalDefinition[];
  actorUsername: string;
  actorRole: UserRole;
}): {
  updatedState: CabinetWorkspaceState;
  newDossier: ClientDossierMeta;
} {
  const now = new Date().toISOString();
  const nextNum = params.state.dossiers.length + 1;
  const id = `dossier_${Date.now().toString(36)}_${nextNum}`;
  const code = `DOS-${String(nextNum).padStart(3, '0')}`;
  const assignedAcc = params.assignedAccountant.trim() || params.actorUsername;
  const normalizedMembers = Array.from(
    new Set(
      [...(params.memberUsernames || []), assignedAcc, params.actorUsername]
        .map((u) => (u || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );

  const newDossier: ClientDossierMeta = {
    id,
    code,
    name: params.name.trim(),
    nif: params.nif?.trim() || '',
    sector: params.sector?.trim() || 'Services / Commerce',
    fiscalYear: params.fiscalYear || '2024',
    assignedAccountant: assignedAcc,
    memberUsernames: normalizedMembers,
    clientContactName: params.clientContactName?.trim() || '',
    clientContactEmail: params.clientContactEmail?.trim() || '',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  const isolatedLedger: IsolatedDossierLedger = {
    entries: [],
    contacts: [],
    accounts: params.baseAccounts.map((a) => ({ ...a })),
    journals: params.baseJournals.map((j) => ({ ...j })),
    company: {
      name: newDossier.name,
      address: 'Alger, Algérie',
      rc: '',
      nif: newDossier.nif || '',
      ai: '',
      nis: '',
      fiscalYear: newDossier.fiscalYear,
    },
  };

  const nextTrail = appendAuditEvent(params.state.auditTrail, {
    dossierId: id,
    entityType: 'dossier',
    entityId: id,
    entityLabel: `${code} · ${newDossier.name}`,
    action: 'created',
    actorUsername: params.actorUsername,
    actorRole: params.actorRole,
    note: `Création du dossier client isolé ${code} (${newDossier.name}).`,
  });

  return {
    newDossier,
    updatedState: {
      ...params.state,
      dossiers: [...params.state.dossiers, newDossier],
      dossierLedgers: {
        ...params.state.dossierLedgers,
        [id]: isolatedLedger,
      },
      auditTrail: nextTrail,
    },
  };
}

export function switchCabinetDossier(
  state: CabinetWorkspaceState,
  targetDossierId: string,
  outgoingLedger: IsolatedDossierLedger,
  actorUsername: string,
  actorRole: UserRole
): {
  updatedState: CabinetWorkspaceState;
  loadedLedger: IsolatedDossierLedger;
} | null {
  const targetMeta = state.dossiers.find((d) => d.id === targetDossierId);
  if (!targetMeta) return null;

  const savedLedgers: Record<string, IsolatedDossierLedger> = {
    ...state.dossierLedgers,
    [state.activeDossierId]: outgoingLedger,
  };

  const loadedLedger: IsolatedDossierLedger = savedLedgers[targetDossierId] || {
    entries: [],
    contacts: [],
    accounts: outgoingLedger.accounts.filter((a) => a.isSystem !== false),
    journals: outgoingLedger.journals,
    company: {
      name: targetMeta.name,
      address: 'Alger, Algérie',
      rc: '',
      nif: targetMeta.nif || '',
      ai: '',
      nis: '',
      fiscalYear: targetMeta.fiscalYear,
    },
  };

  const nextTrail = appendAuditEvent(state.auditTrail, {
    dossierId: targetDossierId,
    entityType: 'dossier',
    entityId: targetDossierId,
    entityLabel: `${targetMeta.code} · ${targetMeta.name}`,
    action: 'switched_dossier',
    actorUsername,
    actorRole,
    fieldChanges: [
      { field: 'activeDossierId', before: state.activeDossierId, after: targetDossierId },
    ],
    note: `Bascule vers le dossier isolé ${targetMeta.code} (${targetMeta.name}).`,
  });

  return {
    loadedLedger,
    updatedState: {
      ...state,
      activeDossierId: targetDossierId,
      dossierLedgers: {
        ...savedLedgers,
        [targetDossierId]: loadedLedger,
      },
      auditTrail: nextTrail,
    },
  };
}

export function addCollaborationComment(
  comments: CollaborationComment[],
  auditTrail: AuditTrailEvent[],
  params: {
    dossierId: string;
    targetType: CollaborationComment['targetType'];
    targetId: string;
    targetLabel?: string;
    authorUsername: string;
    authorRole: UserRole;
    message: string;
  }
): { comments: CollaborationComment[]; auditTrail: AuditTrailEvent[] } {
  const now = new Date().toISOString();
  const comment: CollaborationComment = {
    id: `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    dossierId: params.dossierId,
    targetType: params.targetType,
    targetId: params.targetId,
    targetLabel: params.targetLabel,
    authorUsername: params.authorUsername,
    authorRole: params.authorRole,
    message: params.message.trim(),
    resolved: false,
    createdAt: now,
  };

  const nextTrail = appendAuditEvent(auditTrail, {
    dossierId: params.dossierId,
    entityType: 'comment',
    entityId: comment.id,
    entityLabel: params.targetLabel || params.targetId,
    action: 'commented',
    actorUsername: params.authorUsername,
    actorRole: params.authorRole,
    note: `Commentaire sur ${params.targetType} (${params.targetLabel || params.targetId}) : "${comment.message.slice(0, 80)}"`,
  });

  return {
    comments: [comment, ...comments],
    auditTrail: nextTrail,
  };
}

export function resolveCollaborationComment(
  comments: CollaborationComment[],
  auditTrail: AuditTrailEvent[],
  commentId: string,
  actorUsername: string,
  actorRole: UserRole
): { comments: CollaborationComment[]; auditTrail: AuditTrailEvent[] } {
  const target = comments.find((c) => c.id === commentId);
  if (!target) return { comments, auditTrail };
  const now = new Date().toISOString();
  const nextResolved = !target.resolved;

  const updatedComments = comments.map((c) =>
    c.id === commentId
      ? {
          ...c,
          resolved: nextResolved,
          resolvedBy: nextResolved ? actorUsername : undefined,
          resolvedAt: nextResolved ? now : undefined,
        }
      : c
  );

  const nextTrail = appendAuditEvent(auditTrail, {
    dossierId: target.dossierId,
    entityType: 'comment',
    entityId: commentId,
    entityLabel: target.targetLabel || target.targetId,
    action: 'resolved_comment',
    actorUsername,
    actorRole,
    fieldChanges: [
      { field: 'resolved', before: String(target.resolved), after: String(nextResolved) },
    ],
    note: nextResolved ? 'Fil de discussion marqué comme résolu.' : 'Fil de discussion réouvert.',
  });

  return {
    comments: updatedComments,
    auditTrail: nextTrail,
  };
}

export function exportAuditTrailToCsv(trail: AuditTrailEvent[]): string {
  const esc = (val: string) => `"${(val || '').replace(/"/g, '""')}"`;
  const headers = [
    'Seq',
    'Timestamp',
    'Dossier',
    'Actor',
    'Role',
    'Action',
    'EntityType',
    'EntityId',
    'EntityLabel',
    'Changes',
    'Note',
    'EventHash',
  ];
  const lines = [headers.join(',')];
  for (const ev of trail) {
    const changesStr = (ev.fieldChanges || [])
      .map((c) => `${c.field}: ${c.before} -> ${c.after}`)
      .join(' | ');
    lines.push(
      [
        String(ev.sequence),
        esc(ev.timestamp),
        esc(ev.dossierId),
        esc(ev.actorUsername),
        esc(ev.actorRole),
        esc(ev.action),
        esc(ev.entityType),
        esc(ev.entityId),
        esc(ev.entityLabel || ''),
        esc(changesStr),
        esc(ev.note || ''),
        esc(ev.eventHash),
      ].join(',')
    );
  }
  return lines.join('\n');
}
