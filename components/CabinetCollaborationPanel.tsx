import React, { useMemo, useState } from 'react';
import {
  CabinetWorkspaceState,
  CollaborationComment,
  JournalEntry,
  Language,
  StoredDocument,
  User,
  UserRole,
} from '../types';
import {
  ALL_CAPABILITIES,
  ROLE_DEFINITIONS,
  hasPermission,
  verifyAuditChain,
} from '../utils/governanceEngine';
import { getCapabilityLabel, getRoleLabel, tr } from '../utils/i18n';
import {
  Building2,
  CheckCircle2,
  Download,
  FolderGit2,
  History,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';

interface Props {
  user: User;
  lang?: Language;
  cabinetState: CabinetWorkspaceState;
  entries: JournalEntry[];
  documents: StoredDocument[];
  onSwitchDossier: (dossierId: string) => void;
  onCreateDossier: (input: {
    name: string;
    nif?: string;
    sector?: string;
    fiscalYear: string;
    assignedAccountant: string;
    memberUsernames?: string[];
    clientContactName?: string;
    clientContactEmail?: string;
  }) => void;
  onUpdateDossierStatus: (dossierId: string, status: 'active' | 'review' | 'archived') => void;
  onAddComment: (input: {
    targetType: CollaborationComment['targetType'];
    targetId: string;
    targetLabel: string;
    message: string;
  }) => void;
  onToggleResolveComment: (commentId: string) => void;
  onVerifyAuditChain: () => Promise<{
    intact: boolean;
    total: number;
    brokenAtSequence?: number;
    hmacSignedCount?: number;
    legacyUnsignedCount?: number;
    migratedToHmac?: boolean;
    signatureAlgorithm?: string;
    reason?: string;
  }>;
  onExportAuditCsv: () => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type CabinetSubTab = 'dossiers' | 'collaboration' | 'rbac' | 'audit';

export const CabinetCollaborationPanel: React.FC<Props> = ({
  user,
  lang = 'fr' as Language,
  cabinetState,
  entries,
  documents,
  onSwitchDossier,
  onCreateDossier,
  onUpdateDossierStatus,
  onAddComment,
  onToggleResolveComment,
  onVerifyAuditChain,
  onExportAuditCsv,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<CabinetSubTab>('dossiers');

  // New dossier form
  const [showNewDossier, setShowNewDossier] = useState(false);
  const [dossierName, setDossierName] = useState('');
  const [dossierNif, setDossierNif] = useState('');
  const [dossierSector, setDossierSector] = useState('Services & Conseil');
  const [dossierYear, setDossierYear] = useState('2024');
  const [dossierAccountant, setDossierAccountant] = useState('comptable');
  const [dossierMembers, setDossierMembers] = useState('');
  const [dossierContact, setDossierContact] = useState('');

  // Comment filter & composer
  const [commentFilter, setCommentFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [targetType, setTargetType] = useState<CollaborationComment['targetType']>('dossier');
  const [targetId, setTargetId] = useState<string>(cabinetState.activeDossierId);
  const [commentMsg, setCommentMsg] = useState('');

  // Audit filter & verification
  const [auditSearch, setAuditSearch] = useState('');
  const [auditVerifyStatus, setAuditVerifyStatus] = useState<{
    intact: boolean;
    total: number;
    brokenAtSequence?: number;
    hmacSignedCount?: number;
    legacyUnsignedCount?: number;
    migratedToHmac?: boolean;
    signatureAlgorithm?: string;
    reason?: string;
    source?: string;
  } | null>(() => verifyAuditChain(cabinetState.auditTrail));
  const [isVerifyingServer, setIsVerifyingServer] = useState(false);

  const canManageDossiers = hasPermission(user.role, 'dossiers:manage');
  const canComment = hasPermission(user.role, 'comments:write');
  const canReadAudit = hasPermission(user.role, 'audit:read');

  const activeDossier = useMemo(
    () =>
      cabinetState.dossiers.find((d) => d.id === cabinetState.activeDossierId) ||
      cabinetState.dossiers[0],
    [cabinetState.dossiers, cabinetState.activeDossierId]
  );

  const dossierComments = useMemo(() => {
    return cabinetState.comments.filter((c) => {
      if (commentFilter === 'open' && c.resolved) return false;
      if (commentFilter === 'resolved' && !c.resolved) return false;
      return true;
    });
  }, [cabinetState.comments, commentFilter]);

  const filteredAudit = useMemo(() => {
    const list = [...cabinetState.auditTrail].reverse();
    if (!auditSearch.trim()) return list;
    const q = auditSearch.toLowerCase();
    return list.filter(
      (ev) =>
        ev.actorUsername.toLowerCase().includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        ev.entityType.toLowerCase().includes(q) ||
        (ev.entityLabel || '').toLowerCase().includes(q) ||
        (ev.note || '').toLowerCase().includes(q) ||
        ev.eventHash.toLowerCase().includes(q)
    );
  }, [cabinetState.auditTrail, auditSearch]);

  const targetOptions = useMemo(() => {
    if (targetType === 'entry') {
      return entries.map((e) => ({
        id: e.id,
        label: `${e.date} · ${e.description}`,
      }));
    }
    if (targetType === 'document') {
      return documents.map((d) => ({
        id: d.id,
        label: d.fileName,
      }));
    }
    if (targetType === 'expense') {
      return cabinetState.expenseClaims
        .filter((c) => c.dossierId === cabinetState.activeDossierId)
        .map((c) => ({
          id: c.id,
          label: `${c.employeeName} · ${c.title}`,
        }));
    }
    return cabinetState.dossiers.map((d) => ({
      id: d.id,
      label: `${d.code} · ${d.name}`,
    }));
  }, [targetType, entries, documents, cabinetState.expenseClaims, cabinetState.dossiers, cabinetState.activeDossierId]);

  const handleRunVerify = async () => {
    setIsVerifyingServer(true);
    try {
      const serverRes = await onVerifyAuditChain();
      const algoLabel =
        serverRes.signatureAlgorithm ||
        (serverRes.hmacSignedCount && serverRes.hmacSignedCount > 0 ? 'HMAC-SHA256' : 'SHA-256');
      setAuditVerifyStatus({
        ...serverRes,
        signatureAlgorithm: algoLabel,
        source: tr(
          lang,
          `Serveur ${algoLabel}`,
          `الخادم ${algoLabel}`,
          `Server ${algoLabel}`
        ),
      });
      onNotify(
        serverRes.intact ? 'success' : 'error',
        serverRes.intact
          ? tr(
              lang,
              `Chaîne ${algoLabel} vérifiée : ${serverRes.total} événement(s) intègre(s)${serverRes.hmacSignedCount ? ` (${serverRes.hmacSignedCount} scellé(s) HMAC)` : ''}.`,
              `تم التحقق من سلسلة ${algoLabel}: ${serverRes.total} حدث سليم.`,
              `${algoLabel} chain verified: ${serverRes.total} intact event(s)${serverRes.hmacSignedCount ? ` (${serverRes.hmacSignedCount} HMAC-signed)` : ''}.`
            )
          : serverRes.reason || tr(lang, 'Rupture de chaîne détectée.', 'تم رصد انقطاع في السلسلة.', 'Hash chain break detected.')
      );
    } catch {
      const localRes = verifyAuditChain(cabinetState.auditTrail);
      setAuditVerifyStatus({
        ...localRes,
        source: tr(lang, 'Vérification locale SHA-256', 'تحقق محلي SHA-256', 'Local SHA-256 verification'),
      });
      onNotify(
        localRes.intact ? 'success' : 'error',
        localRes.intact
          ? tr(
              lang,
              `Chaîne SHA-256 locale vérifiée (${localRes.total} événements).`,
              `تم التحقق محلياً من سلسلة SHA-256 (${localRes.total} حدثاً).`,
              `Local SHA-256 chain verified (${localRes.total} events).`
            )
          : localRes.reason || tr(lang, 'Anomalie détectée.', 'تم رصد خلل.', 'Anomaly detected.')
      );
    } finally {
      setIsVerifyingServer(false);
    }
  };

  const roleLabel = getRoleLabel(user.role, lang);

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {tr(lang, 'Cabinet, Dossiers Clients & Gouvernance', 'مكتب المحاسبة، ملفات الزبائن والحوكمة', 'Firm Workspace, Client Dossiers & Governance')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(lang, 'Dossier actif :', 'الملف النشط:', 'Active dossier:')}{' '}
            <span className="font-semibold text-slate-800">{activeDossier?.code} · {activeDossier?.name}</span> ·{' '}
            {tr(lang, 'Profil connecté :', 'الدور المتصل:', 'Signed-in role:')} {roleLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              {
                id: 'dossiers',
                label: tr(lang, `Dossiers (${cabinetState.dossiers.length})`, `الملفات (${cabinetState.dossiers.length})`, `Dossiers (${cabinetState.dossiers.length})`),
                icon: FolderGit2,
              },
              {
                id: 'collaboration',
                label: tr(
                  lang,
                  `Collaboration (${cabinetState.comments.filter((c) => !c.resolved).length})`,
                  `التعاون (${cabinetState.comments.filter((c) => !c.resolved).length})`,
                  `Collaboration (${cabinetState.comments.filter((c) => !c.resolved).length})`
                ),
                icon: MessageSquare,
              },
              { id: 'rbac', label: tr(lang, 'Rôles & RBAC', 'الأدوار والصلاحيات', 'Roles & RBAC'), icon: UserCheck },
              {
                id: 'audit',
                label: tr(lang, `Audit Immuable (${cabinetState.auditTrail.length})`, `سجل التدقيق (${cabinetState.auditTrail.length})`, `Immutable Audit (${cabinetState.auditTrail.length})`),
                icon: History,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SUBTAB 1: ISOLATED CLIENT DOSSIERS */}
      {subTab === 'dossiers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Chaque dossier dispose de son propre Grand Livre, auxiliaires tiers, journaux et plan de comptes SCF isolé.',
                'كل ملف يمتلك دفتر أستاذ خاص به، حسابات مساعدة، يوميات ومدونة حسابات SCF معزولة تماماً.',
                'Each client dossier maintains its own isolated General Ledger, auxiliaries, journals, and SCF chart of accounts.'
              )}
            </p>
            {canManageDossiers && (
              <button
                type="button"
                onClick={() => setShowNewDossier((p) => !p)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                {tr(lang, 'Nouveau dossier client', 'ملف زبون جديد', 'New Client Dossier')}
              </button>
            )}
          </div>

          {showNewDossier && canManageDossiers && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!dossierName.trim()) {
                  onNotify(
                    'error',
                    tr(
                      lang,
                      'La raison sociale du dossier client est obligatoire.',
                      'الاسم التجاري لملف الزبون إلزامي.',
                      'Client legal name is required.'
                    )
                  );
                  return;
                }
                onCreateDossier({
                  name: dossierName,
                  nif: dossierNif,
                  sector: dossierSector,
                  fiscalYear: dossierYear,
                  assignedAccountant: dossierAccountant,
                  memberUsernames: dossierMembers
                    .split(',')
                    .map((u) => u.trim().toLowerCase())
                    .filter(Boolean),
                  clientContactName: dossierContact,
                });
                setDossierName('');
                setDossierNif('');
                setDossierMembers('');
                setDossierContact('');
                setShowNewDossier(false);
              }}
              className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4"
            >
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Raison sociale client *', 'الاسم التجاري للزبون *', 'Client Legal Name *')}</label>
                <input
                  type="text"
                  required
                  value={dossierName}
                  onChange={(e) => setDossierName(e.target.value)}
                  placeholder={tr(lang, 'ex: EURL MEDITERRANEE IMPORT', 'مثال: ش.ذ.ش.و المتوسط للاستيراد', 'e.g. EURL MEDITERRANEE IMPORT')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'NIF Client', 'رقم التعريف الجبائي (NIF)', 'Client Tax ID (NIF)')}</label>
                <input
                  type="text"
                  value={dossierNif}
                  onChange={(e) => setDossierNif(e.target.value)}
                  placeholder="002416..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, "Secteur d'activité", 'قطاع النشاط', 'Business Sector')}</label>
                <input
                  type="text"
                  value={dossierSector}
                  onChange={(e) => setDossierSector(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Exercice fiscal', 'السنة المالية', 'Fiscal Year')}</label>
                <input
                  type="text"
                  value={dossierYear}
                  onChange={(e) => setDossierYear(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Collaborateur assigné', 'المحاسب المكلف', 'Assigned Accountant')}</label>
                <input
                  type="text"
                  value={dossierAccountant}
                  onChange={(e) => setDossierAccountant(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Dirigeant / Contact client', 'المسير / جهة الاتصال', 'Executive / Client Contact')}</label>
                <input
                  type="text"
                  value={dossierContact}
                  onChange={(e) => setDossierContact(e.target.value)}
                  placeholder={tr(lang, 'Nom du gérant', 'اسم المسير', 'Manager name')}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>
              <div className="md:col-span-3 space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Utilisateurs autorisés (identifiants séparés par virgule)', 'المستخدمون المصرح لهم (مفصولة بفاصلة)', 'Authorized Users (comma-separated usernames)')}</label>
                <input
                  type="text"
                  value={dossierMembers}
                  onChange={(e) => setDossierMembers(e.target.value)}
                  placeholder="comptable, reviseur, client"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="md:col-span-3 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewDossier(false)}
                  className="px-4 py-2 text-xs text-slate-600 hover:text-slate-900"
                >
                  {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg"
                >
                  {tr(lang, 'Créer et isoler le dossier', 'إنشاء وعزل الملف', 'Create & Isolate Dossier')}
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {cabinetState.dossiers.map((dossier) => {
              const isActive = dossier.id === cabinetState.activeDossierId;
              const ledger = cabinetState.dossierLedgers[dossier.id];
              const entryCount = isActive ? entries.length : ledger?.entries?.length || 0;
              const claimCount = cabinetState.expenseClaims.filter(
                (c) => c.dossierId === dossier.id
              ).length;

              return (
                <div
                  key={dossier.id}
                  className={`bg-white rounded-xl p-5 space-y-4 border ${
                    isActive ? 'border-indigo-600 ring-1 ring-indigo-600/20' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                        <span className="font-bold text-indigo-700">{dossier.code}</span>
                        <span>·</span>
                        <span>{tr(lang, 'Ex.', 'سنة', 'FY')} {dossier.fiscalYear}</span>
                        <span>·</span>
                        <span className="uppercase">
                          {dossier.status === 'active'
                            ? tr(lang, 'Actif', 'نشط', 'Active')
                            : dossier.status === 'review'
                            ? tr(lang, 'En révision', 'قيد المراجعة', 'Review')
                            : tr(lang, 'Archivé', 'مؤرشف', 'Archived')}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 truncate mt-1">
                        {dossier.name}
                      </h3>
                      <p className="text-xs text-slate-500 truncate">
                        {dossier.sector || tr(lang, 'Comptabilité générale SCF', 'المحاسبة العامة SCF', 'SCF General Accounting')}
                        {dossier.nif ? ` · NIF ${dossier.nif}` : ''}
                      </p>
                    </div>
                    <Building2
                      className={`w-5 h-5 shrink-0 ${
                        isActive ? 'text-indigo-600' : 'text-slate-300'
                      }`}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 text-xs">
                    <div>
                      <p className="text-[11px] text-slate-400">{tr(lang, 'Écritures', 'القيود', 'Entries')}</p>
                      <p className="font-mono font-bold text-slate-900 tabular-nums">{entryCount}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-400">{tr(lang, 'Frais', 'المصاريف', 'Expenses')}</p>
                      <p className="font-mono font-bold text-slate-900 tabular-nums">{claimCount}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-400">{tr(lang, 'Assigné', 'المكلف', 'Assigned')}</p>
                      <p className="font-medium text-slate-800 truncate">
                        {dossier.assignedAccountant}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2">
                    {isActive ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="w-4 h-4" />
                        {tr(lang, 'Dossier actif', 'الملف النشط', 'Active Dossier')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSwitchDossier(dossier.id)}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg"
                      >
                        {tr(lang, 'Ouvrir ce dossier', 'فتح هذا الملف', 'Open Dossier')}
                      </button>
                    )}

                    {canManageDossiers && (
                      <select
                        value={dossier.status}
                        onChange={(e) =>
                          onUpdateDossierStatus(
                            dossier.id,
                            e.target.value as 'active' | 'review' | 'archived'
                          )
                        }
                        className="bg-slate-50 border border-slate-200 rounded px-2 py-1 text-[11px] text-slate-700 outline-none"
                      >
                        <option value="active">{tr(lang, 'Actif', 'نشط', 'Active')}</option>
                        <option value="review">{tr(lang, 'En révision', 'قيد المراجعة', 'In Review')}</option>
                        <option value="archived">{tr(lang, 'Archivé', 'مؤرشف', 'Archived')}</option>
                      </select>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBTAB 2: IN-CONTEXT COLLABORATION THREADS */}
      {subTab === 'collaboration' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <h3 className="text-sm font-semibold text-slate-900">
              {tr(lang, 'Nouveau commentaire / Demande de pièce', 'تعليق جديد / طلب وثيقة ثبوتية', 'New Comment / Document Request')}
            </h3>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Élément ciblé', 'العنصر المستهدف', 'Target Item')}</label>
                <select
                  value={targetType}
                  onChange={(e) => {
                    const nextType = e.target.value as CollaborationComment['targetType'];
                    setTargetType(nextType);
                    setTargetId('');
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                >
                  <option value="dossier">{tr(lang, 'Dossier client', 'ملف الزبون', 'Client Dossier')}</option>
                  <option value="entry">{tr(lang, 'Écriture comptable', 'قيد محاسبي', 'Journal Entry')}</option>
                  <option value="document">{tr(lang, 'Pièce justificative', 'وثيقة ثبوتية', 'Supporting Document')}</option>
                  <option value="expense">{tr(lang, 'Note de frais', 'مذكرة مصاريف', 'Expense Claim')}</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Référence exacte', 'المرجع الدقيق', 'Exact Reference')}</label>
                <select
                  value={targetId || targetOptions[0]?.id || ''}
                  onChange={(e) => setTargetId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                >
                  {targetOptions.length === 0 ? (
                    <option value="">{tr(lang, 'Aucun élément disponible', 'لا يوجد عنصر متاح', 'No items available')}</option>
                  ) : (
                    targetOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{tr(lang, 'Message', 'الرسالة', 'Message')}</label>
                <textarea
                  rows={3}
                  value={commentMsg}
                  onChange={(e) => setCommentMsg(e.target.value)}
                  placeholder={tr(
                    lang,
                    'Ex: Merci de confirmer le NIF du fournisseur ou joindre le relevé BNA...',
                    'مثال: يرجى تأكيد NIF المورد أو إرفاق كشف البنك...',
                    'e.g. Please confirm supplier NIF or attach the bank statement...'
                  )}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-indigo-600"
                />
              </div>

              <button
                type="button"
                disabled={!canComment || !commentMsg.trim()}
                onClick={() => {
                  const chosenId = targetId || targetOptions[0]?.id || cabinetState.activeDossierId;
                  const chosenLabel =
                    targetOptions.find((o) => o.id === chosenId)?.label || activeDossier?.name || chosenId;
                  onAddComment({
                    targetType,
                    targetId: chosenId,
                    targetLabel: chosenLabel,
                    message: commentMsg,
                  });
                  setCommentMsg('');
                }}
                className="w-full py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
              >
                {tr(lang, 'Publier dans le fil', 'نشر في سجل المحادثة', 'Post to Thread')}
              </button>
            </div>
          </div>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {tr(
                  lang,
                  `Fils de révision & échanges (${dossierComments.length})`,
                  `ملاحظات المراجعة والمحادثات (${dossierComments.length})`,
                  `Review Threads & Notes (${dossierComments.length})`
                )}
              </h3>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: tr(lang, 'Tous', 'الكل', 'All') },
                    { id: 'open', label: tr(lang, 'Ouverts', 'مفتوحة', 'Open') },
                    { id: 'resolved', label: tr(lang, 'Résolus', 'محلولة', 'Resolved') },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setCommentFilter(st.id)}
                    className={`px-2.5 py-1 rounded text-xs font-medium ${
                      commentFilter === st.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            {dossierComments.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                {tr(
                  lang,
                  'Aucun commentaire sur ce filtre. Annotez un dossier, une écriture ou une note de frais pour collaborer avec le client et les réviseurs.',
                  'لا توجد تعليقات مطابقة لهذه التصفية. أضف ملاحظة على ملف أو قيد أو مذكرة مصاريف للتعاون مع الزبون والمراجعين.',
                  'No comments match this filter. Annotate a dossier, entry, or expense claim to collaborate with clients and reviewers.'
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {dossierComments.map((cmt) => (
                  <div key={cmt.id} className="p-4 flex items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-900">{cmt.authorUsername}</span>
                        <span>·</span>
                        <span className="font-mono text-indigo-700">
                          {getRoleLabel(cmt.authorRole, lang)}
                        </span>
                        <span>·</span>
                        <span className="uppercase font-mono">{cmt.targetType}</span>
                        <span>·</span>
                        <span className="truncate max-w-xs font-medium text-slate-700">
                          {cmt.targetLabel || cmt.targetId}
                        </span>
                        <span>·</span>
                        <span>{new Date(cmt.createdAt).toLocaleString()}</span>
                      </div>
                      <p
                        className={`text-xs ${
                          cmt.resolved ? 'line-through text-slate-400' : 'text-slate-800'
                        }`}
                      >
                        {cmt.message}
                      </p>
                      {cmt.resolved && cmt.resolvedBy && (
                        <p className="text-[11px] text-emerald-700">
                          {tr(lang, `Résolu par ${cmt.resolvedBy}`, `تم الحل بواسطة ${cmt.resolvedBy}`, `Resolved by ${cmt.resolvedBy}`)}
                        </p>
                      )}
                    </div>

                    {canComment && (
                      <button
                        type="button"
                        onClick={() => onToggleResolveComment(cmt.id)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded border shrink-0 ${
                          cmt.resolved
                            ? 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        {cmt.resolved
                          ? tr(lang, 'Réouvrir', 'إعادة فتح', 'Reopen')
                          : tr(lang, 'Résoudre', 'إغلاق / حل', 'Resolve')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: GRANULAR RBAC MATRIX */}
      {subTab === 'rbac' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {tr(lang, "Matrice de Gouvernance & Contrôle d'Accès (RBAC · 7 Rôles)", 'مصفوفة الحوكمة والتحكم في الوصول (RBAC · 7 أدوار)', 'Governance & Access Control Matrix (RBAC · 7 Roles)')}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(lang, "Permissions appliquées côté serveur Express et sur l'interface utilisateur. Votre session :", 'صلاحيات مطبقة على الخادم وواجهة المستخدم. جلستك الحالية:', 'Permissions enforced on both Express API and UI. Current session:')}{' '}
                <span className="font-semibold text-indigo-700">{user.username} ({roleLabel})</span>
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Lock className="w-3.5 h-3.5" />
              {tr(lang, 'Application stricte API + UI', 'تطبيق صارم على API وواجهة المستخدم', 'Strict API + UI Enforcement')}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3">{tr(lang, 'Capacité / Permission', 'القدرة / الصلاحية', 'Capability / Permission')}</th>
                  {(Object.keys(ROLE_DEFINITIONS) as UserRole[]).map((r) => (
                    <th key={r} className="px-3 py-3 text-center whitespace-nowrap">
                      <div className={r === user.role ? 'text-indigo-700 font-bold' : ''}>
                        {getRoleLabel(r, lang).split(' / ')[0]}
                      </div>
                      <div className="text-[10px] font-mono font-normal text-slate-400">{r}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ALL_CAPABILITIES.map((cap) => (
                  <tr key={cap.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{getCapabilityLabel(cap.id, lang)}</div>
                      <div className="text-[10px] font-mono text-slate-400">{cap.id}</div>
                    </td>
                    {(Object.keys(ROLE_DEFINITIONS) as UserRole[]).map((r) => {
                      const allowed = hasPermission(r, cap.id);
                      return (
                        <td key={r} className="px-3 py-2.5 text-center">
                          {allowed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 mx-auto" />
                          ) : (
                            <span className="text-slate-300 font-mono">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 4: IMMUTABLE AUDIT TRAIL */}
      {subTab === 'audit' && (
        <div className="space-y-4">
          {!canReadAudit ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">
                {tr(lang, "Accès restreint à la piste d'audit", 'دخول مقيد إلى مسار التدقيق', 'Restricted Access to Audit Trail')}
              </p>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Réservé aux rôles Associé/Admin, Comptable, Réviseur et Commissaire aux comptes / Auditeur.',
                  'مخصص لأدوار الشريك/المدير، المحاسب، المراجع ومحافظ الحسابات / المدقق.',
                  'Restricted to Partner/Admin, Senior Accountant, Reviewer, and Statutory Auditor roles.'
                )}
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder={tr(lang, 'Filtrer acteur, action, entité, empreinte...', 'تصفية حسب الفاعل، الإجراء، الكيان، البصمة...', 'Filter actor, action, entity, hash...')}
                    className="w-64 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs outline-none focus:border-indigo-600"
                  />
                  {auditVerifyStatus && (
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                        auditVerifyStatus.intact ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {auditVerifyStatus.intact ? (
                        <ShieldCheck className="w-4 h-4" />
                      ) : (
                        <ShieldAlert className="w-4 h-4" />
                      )}
                      {auditVerifyStatus.intact
                        ? tr(
                            lang,
                            `Chaîne ${auditVerifyStatus.signatureAlgorithm || 'SHA-256 / HMAC'} intacte (${auditVerifyStatus.total} événements)`,
                            `سلسلة ${auditVerifyStatus.signatureAlgorithm || 'SHA-256 / HMAC'} سليمة (${auditVerifyStatus.total} حدث)`,
                            `${auditVerifyStatus.signatureAlgorithm || 'SHA-256 / HMAC'} chain intact (${auditVerifyStatus.total} events)`
                          )
                        : auditVerifyStatus.reason}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunVerify}
                    disabled={isVerifyingServer}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isVerifyingServer ? 'animate-spin' : ''}`} />
                    {tr(lang, 'Vérifier intégrité HMAC', 'التحقق من سلامة HMAC', 'Verify HMAC Integrity')}
                  </button>
                  <button
                    type="button"
                    onClick={onExportAuditCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {tr(lang, 'Export CSV', 'تصدير CSV', 'Export CSV')}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-3 py-3 w-14">{tr(lang, 'Seq', 'التسلسل', 'Seq')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Horodatage & Acteur', 'التوقيت والفاعل', 'Timestamp & Actor')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Action & Entité', 'الإجراء والكيان', 'Action & Entity')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Modifications champ par champ (Avant → Après)', 'التعديلات حقل بحقل (قبل ← بعد)', 'Field-by-Field Changes (Before → After)')}</th>
                      <th className="px-4 py-3">{tr(lang, 'Empreinte SHA-256', 'بصمة SHA-256', 'SHA-256 Digest')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAudit.map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3 font-mono tabular-nums font-bold text-slate-500">
                          #{ev.sequence}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">
                            {ev.actorUsername}{' '}
                            <span className="font-mono font-normal text-slate-500">
                              · {ev.actorRole}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {new Date(ev.timestamp).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-800 uppercase text-[11px] font-mono">
                            {ev.action} · {ev.entityType}
                          </div>
                          <div className="text-slate-700 truncate max-w-xs">
                            {ev.entityLabel || ev.entityId}
                          </div>
                          {ev.note && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{ev.note}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 max-w-sm">
                          {ev.fieldChanges && ev.fieldChanges.length > 0 ? (
                            <div className="space-y-1">
                              {ev.fieldChanges.map((fc, i) => (
                                <div key={i} className="text-[11px] font-mono">
                                  <span className="font-semibold text-slate-700">{fc.field}:</span>{' '}
                                  <span className="text-rose-700 line-through">{fc.before}</span> →{' '}
                                  <span className="text-emerald-700">{fc.after}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">{tr(lang, 'Événement horodaté', 'حدث مؤرخ ومختوم', 'Timestamped event')}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          <div>{ev.eventHash.slice(0, 16)}...</div>
                          <div className="text-[10px] text-slate-400">
                            {tr(lang, 'préc:', 'السابق:', 'prev:')} {ev.previousHash.slice(0, 10)}...
                            {ev.hmacSignature ? (
                              <span className="ml-1.5 font-semibold text-emerald-700">
                                · HMAC
                              </span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
