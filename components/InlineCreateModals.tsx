import React, { useEffect, useState } from 'react';
import {
  AccountSCF,
  AssetCategoryCode,
  Contact,
  DepreciationMethod,
  FixedAssetItem,
  Language,
} from '../types';
import { getScfAccountLabel } from '../data/scfChartOfAccounts';
import {
  ASSET_CATEGORY_META,
  round2,
} from '../utils/assetsInventoryFxEngine';
import {
  DetectedAssetFromEntry,
  formatAuxiliaryCode,
  normalizeContactsWithCodes,
} from '../utils/accountingBooks';
import { getAssetCategoryLabel, tr } from '../utils/i18n';
import { Building, FolderPlus, UserPlus, X } from 'lucide-react';

interface QuickCreateAccountModalProps {
  lang: Language;
  accounts: AccountSCF[];
  initialCode?: string;
  onClose: () => void;
  onCreated: (account: AccountSCF) => void;
}

export const QuickCreateAccountModal: React.FC<QuickCreateAccountModalProps> = ({
  lang,
  accounts,
  initialCode = '',
  onClose,
  onCreated,
}) => {
  const [parentCode, setParentCode] = useState(() => {
    const clean = initialCode.trim();
    if (clean.length >= 2) {
      const p3 = clean.slice(0, 3);
      if (accounts.some((a) => a.code === p3)) return p3;
      const p2 = clean.slice(0, 2);
      if (accounts.some((a) => a.code === p2)) return p2;
    }
    return '60';
  });
  const [code, setCode] = useState(() => initialCode.trim() || '');
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [supportsAuxiliary, setSupportsAuxiliary] = useState(() =>
    parentCode.startsWith('40') || parentCode.startsWith('41')
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code.trim() && parentCode) {
      // Suggest next available sub-account code under parentCode
      let idx = 1;
      while (accounts.some((a) => a.code === `${parentCode}${idx}`)) {
        idx += 1;
      }
      setCode(`${parentCode}${idx}`);
    }
  }, [parentCode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = code.trim();
    if (!/^[1-7]\d{1,5}$/.test(cleanCode)) {
      setError(
        tr(
          lang,
          'Code SCF invalide (classe 1 à 7, 2 à 6 chiffres).',
          'رمز SCF غير صالح (الصنف 1 إلى 7، من 2 إلى 6 أرقام).',
          'Invalid SCF code (class 1–7, 2 to 6 digits).'
        )
      );
      return;
    }
    if (!name.trim()) {
      setError(
        tr(lang, 'Intitulé du compte requis.', 'تسمية الحساب مطلوبة.', 'Account title is required.')
      );
      return;
    }
    if (accounts.some((a) => a.code === cleanCode)) {
      setError(
        tr(
          lang,
          `Le compte ${cleanCode} existe déjà.`,
          `الحساب ${cleanCode} موجود مسبقاً.`,
          `Account ${cleanCode} already exists.`
        )
      );
      return;
    }

    const created: AccountSCF = {
      code: cleanCode,
      name: name.trim(),
      nameAr: nameAr.trim() || undefined,
      level: Math.min(4, Math.max(1, cleanCode.length)) as 1 | 2 | 3 | 4,
      isSubAccount: true,
      supportsAuxiliary,
      parentId:
        cleanCode.startsWith(parentCode) && cleanCode !== parentCode
          ? parentCode
          : cleanCode.slice(0, Math.max(1, cleanCode.length - 1)),
      isSystem: false,
    };

    onCreated(created);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FolderPlus className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Créer un compte SCF sans quitter la saisie',
                'إنشاء حساب SCF دون مغادرة شاشة الإدخال',
                'Create SCF Account Inline'
              )}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-medium">
              {error}
            </div>
          )}

          <div className="space-y-1">
            <label className="font-medium text-slate-600 block">
              {tr(lang, 'Compte parent SCF', 'الحساب الرئيسي SCF', 'Parent SCF Account')}
            </label>
            <select
              value={parentCode}
              onChange={(e) => {
                const p = e.target.value;
                setParentCode(p);
                let idx = 1;
                while (accounts.some((a) => a.code === `${p}${idx}`)) idx += 1;
                setCode(`${p}${idx}`);
                setSupportsAuxiliary(p.startsWith('40') || p.startsWith('41'));
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
            >
              {accounts
                .filter((a) => a.code.length >= 2 && a.code.length <= 3)
                .map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code} — {getScfAccountLabel(p, lang)}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Code compte *', 'رقم الحساب *', 'Account Code *')}
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="ex: 5121"
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold text-indigo-700 outline-none focus:border-indigo-600"
                required
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Intitulé (FR / EN) *', 'التسمية (فرنسي / إنجليزي) *', 'Label (FR / EN) *')}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr(
                  lang,
                  'ex: Banque CPA Agence Oran',
                  'مثال: Banque CPA Agence Oran',
                  'e.g. CPA Bank Oran Branch'
                )}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-600 block">
              {tr(lang, 'Libellé arabe (optionnel)', 'التسمية بالعربية (اختياري)', 'Arabic Label (optional)')}
            </label>
            <input
              type="text"
              dir="rtl"
              value={nameAr}
              onChange={(e) => setNameAr(e.target.value)}
              placeholder="مثال: القرض الشعبي الجزائري - وكالة وهران"
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={supportsAuxiliary}
              onChange={(e) => setSupportsAuxiliary(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            {tr(
              lang,
              'Activer la gestion des auxiliaires (S/AUX) sur ce compte',
              'تفعيل ربط الرمز المساعد (S/AUX) لهذا الحساب',
              'Enable auxiliary (S/AUX) tracking on this account'
            )}
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
            >
              {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700"
            >
              {tr(lang, 'Créer & Sélectionner', 'إنشاء وتحديد', 'Create & Select')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface QuickCreateAuxiliaryModalProps {
  lang: Language;
  contacts: Contact[];
  defaultType?: 'client' | 'supplier';
  onClose: () => void;
  onCreated: (contact: Contact) => void;
}

export const QuickCreateAuxiliaryModal: React.FC<QuickCreateAuxiliaryModalProps> = ({
  lang,
  contacts,
  defaultType = 'supplier' as 'client' | 'supplier',
  onClose,
  onCreated,
}) => {
  const normalized = normalizeContactsWithCodes(contacts);

  const suggestCode = (kind: 'client' | 'supplier') => {
    const prefix = kind === 'supplier' ? 'F' : 'C';
    let max = 0;
    for (const c of normalized) {
      const m = new RegExp(`^${prefix}(\\d+)$`, 'i').exec(c.code || '');
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return formatAuxiliaryCode(kind, max + 1);
  };

  const [type, setType] = useState<'client' | 'supplier'>(defaultType);
  const [code, setCode] = useState(() => suggestCode(defaultType));
  const [name, setName] = useState('');
  const [collectiveAccount, setCollectiveAccount] = useState(
    defaultType === 'supplier' ? '401' : '411'
  );
  const [nif, setNif] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleTypeChange = (nextType: 'client' | 'supplier') => {
    setType(nextType);
    setCode(suggestCode(nextType));
    setCollectiveAccount(nextType === 'supplier' ? '401' : '411');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = (code.trim() || suggestCode(type)).toUpperCase();
    if (!name.trim()) {
      setError(
        tr(lang, 'Raison sociale / nom requis.', 'الاسم أو التسمية مطلوب.', 'Name is required.')
      );
      return;
    }
    if (normalized.some((c) => c.code?.toUpperCase() === cleanCode)) {
      setError(
        tr(
          lang,
          `Le code auxiliaire ${cleanCode} existe déjà.`,
          `الرمز المساعد ${cleanCode} موجود مسبقاً.`,
          `Auxiliary code ${cleanCode} already exists.`
        )
      );
      return;
    }

    const created: Contact = {
      id: `aux_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      code: cleanCode,
      name: name.trim().toUpperCase(),
      type,
      collectiveAccount: collectiveAccount.trim() || (type === 'supplier' ? '401' : '411'),
      nif: nif.trim() || undefined,
      phone: phone.trim() || undefined,
      balance: 0,
    };

    onCreated(created);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Créer un code auxiliaire (S/AUX) en saisie',
                'إنشاء رمز مساعد (S/AUX) دون مغادرة الإدخال',
                'Create Auxiliary Code (S/AUX) Inline'
              )}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-medium">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Type de tiers', 'نوع الطرف', 'Counterparty Type')}
              </label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as 'client' | 'supplier')}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
              >
                <option value="supplier">{tr(lang, 'Fournisseur (F)', 'مورد (F)', 'Supplier (F)')}</option>
                <option value="client">{tr(lang, 'Client (C)', 'زبون (C)', 'Client (C)')}</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Code auxiliaire *', 'الرمز المساعد *', 'Auxiliary Code *')}
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold text-indigo-700 outline-none focus:border-indigo-600"
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-600 block">
              {tr(lang, 'Raison sociale / Nom *', 'الاسم / التسمية التجارية *', 'Legal / Trade Name *')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr(lang, 'ex: SARL MAGHREB SERVICES', 'مثال: شركة خدمات المغرب', 'e.g. MAGHREB SERVICES LLC')}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
              required
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Collectif SCF', 'الحساب الجماعي', 'Collective')}
              </label>
              <input
                type="text"
                value={collectiveAccount}
                onChange={(e) => setCollectiveAccount(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono outline-none focus:border-indigo-600"
              />
            </div>
            <div className="space-y-1 col-span-2">
              <label className="font-medium text-slate-600 block">NIF</label>
              <input
                type="text"
                value={nif}
                onChange={(e) => setNif(e.target.value)}
                placeholder="0024160..."
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono outline-none focus:border-indigo-600"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-600 block">
              {tr(lang, 'Téléphone (optionnel)', 'الهاتف (اختياري)', 'Phone (optional)')}
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
            >
              {tr(lang, 'Annuler', 'إلغاء', 'Cancel')}
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700"
            >
              {tr(lang, 'Créer & Associer', 'إنشاء وربط', 'Create & Link')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface AutoAssetCardModalProps {
  lang: Language;
  dossierId: string;
  detected: DetectedAssetFromEntry;
  existingAssetCount: number;
  onClose: () => void;
  onSaveAsset: (asset: FixedAssetItem) => void;
}

export const AutoAssetCardModal: React.FC<AutoAssetCardModalProps> = ({
  lang,
  dossierId,
  detected,
  existingAssetCount,
  onClose,
  onSaveAsset,
}) => {
  const [categoryCode, setCategoryCode] = useState<AssetCategoryCode>(detected.categoryCode);
  const [assetCode, setAssetCode] = useState(
    `IMM-${String(existingAssetCount + 1).padStart(3, '0')}`
  );
  const [name, setName] = useState(detected.suggestedName);
  const [acquisitionDate, setAcquisitionDate] = useState(detected.acquisitionDate);
  const [serviceStartDate, setServiceStartDate] = useState(detected.acquisitionDate);
  const [acquisitionCost, setAcquisitionCost] = useState(detected.acquisitionCost);
  const [residualValue, setResidualValue] = useState(0);
  const [usefulLifeYears, setUsefulLifeYears] = useState(
    ASSET_CATEGORY_META[detected.categoryCode].defaultLifeYears || 5
  );
  const [method, setMethod] = useState<DepreciationMethod>('linear');
  const [isActivated, setIsActivated] = useState(true);

  const handleCategoryChange = (nextCat: AssetCategoryCode) => {
    setCategoryCode(nextCat);
    const meta = ASSET_CATEGORY_META[nextCat];
    setUsefulLifeYears(meta.defaultLifeYears || 5);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || acquisitionCost <= 0) return;
    const meta = ASSET_CATEGORY_META[categoryCode];
    const now = new Date().toISOString();
    const asset: FixedAssetItem = {
      id: `ast_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      dossierId,
      assetCode: assetCode.trim() || `IMM-${existingAssetCount + 1}`,
      name: name.trim(),
      categoryCode,
      assetAccountCode: detected.assetAccountCode || meta.assetAccountCode,
      depreciationAccountCode: meta.depreciationAccountCode,
      acquisitionDate,
      serviceStartDate: isActivated ? (serviceStartDate || acquisitionDate) : '',
      activatedAt: isActivated ? now : undefined,
      acquisitionCost: round2(acquisitionCost),
      residualValue: round2(Math.max(0, residualValue)),
      usefulLifeYears: meta.depreciable ? Math.max(1, usefulLifeYears) : 0,
      method,
      status: isActivated ? 'active' : 'not_activated',
      postedPeriods: [],
      acquisitionEntryId: detected.entryId,
      createdAt: now,
      updatedAt: now,
    };
    onSaveAsset(asset);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        dir={lang === 'ar' ? 'rtl' : 'ltr'}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-indigo-50/70 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Building className="w-4 h-4 text-indigo-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  "Ouverture automatique : Fiche d'Immobilisation (Classe 2)",
                  'فتح بطاقة الأصل الثابت تلقائياً (الصنف 2)',
                  'Auto-Opened: Fixed Asset Card (Class 2)'
                )}
              </h3>
              <p className="text-[11px] text-indigo-700 font-medium">
                {tr(
                  lang,
                  `Compte ${detected.assetAccountCode} détecté au débit — enregistrez l'actif pour générer son plan d'amortissement SCF.`,
                  `تم رصد قيد مدين في الحساب ${detected.assetAccountCode} — سجّل بطاقة الأصل لتوليد جدول الاهتلاك وفق SCF.`,
                  `Debit on account ${detected.assetAccountCode} detected — register the asset to generate its SCF depreciation schedule.`
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Code Immobilisation *', 'رمز الأصل *', 'Asset Code *')}
              </label>
              <input
                type="text"
                value={assetCode}
                onChange={(e) => setAssetCode(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono font-bold text-indigo-700 outline-none focus:border-indigo-600"
                required
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="font-medium text-slate-600 block">
                {tr(lang, "Désignation de l'actif *", 'تسمية الأصل الثابت *', 'Asset Description *')}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Catégorie SCF', 'فئة الأصل SCF', 'SCF Asset Category')}
              </label>
              <select
                value={categoryCode}
                onChange={(e) => handleCategoryChange(e.target.value as AssetCategoryCode)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
              >
                {(['204', '211', '213', '215', '218'] as AssetCategoryCode[]).map((c) => (
                  <option key={c} value={c}>
                    {getAssetCategoryLabel(c, lang)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, "Méthode d'amortissement", 'طريقة الاهتلاك', 'Depreciation Method')}
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as DepreciationMethod)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-indigo-600"
              >
                <option value="linear">{tr(lang, 'Linéaire (constant)', 'خطي (ثابت)', 'Straight-line (Linear)')}</option>
                <option value="degressive">{tr(lang, 'Dégressif (coefficients fiscaux)', 'متناقص (المعاملات الجبائية)', 'Declining Balance')}</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isActivated}
              onChange={(e) => setIsActivated(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            <span className="font-medium">
              {tr(
                lang,
                "Activer immédiatement (Mise en service) — si décoché, l'amortissement ne démarre pas",
                'تفعيل الاستخدام فوراً — إذا لم يُفعل فلن يبدأ الاهتلاك',
                'Activate immediately (In service) — if unchecked, depreciation will not start'
              )}
            </span>
          </label>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Date acquisition', 'تاريخ الاقتناء', 'Acquisition Date')}
              </label>
              <input
                type="date"
                value={acquisitionDate}
                onChange={(e) => setAcquisitionDate(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Mise en service', 'تاريخ الاستغلال', 'Service Start')}
              </label>
              <input
                type="date"
                disabled={!isActivated}
                value={isActivated ? serviceStartDate : ''}
                onChange={(e) => setServiceStartDate(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Valeur HT (DZD)', 'تكلفة الاقتناء (دج)', 'Cost (DZD)')}
              </label>
              <input
                type="number"
                step="0.01"
                value={acquisitionCost}
                onChange={(e) => setAcquisitionCost(parseFloat(e.target.value) || 0)}
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono font-semibold outline-none focus:border-indigo-600"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Durée (ans)', 'المدة (سنوات)', 'Life (years)')}
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={usefulLifeYears}
                onChange={(e) => setUsefulLifeYears(parseInt(e.target.value, 10) || 0)}
                disabled={!ASSET_CATEGORY_META[categoryCode].depreciable}
                className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-2 font-mono outline-none focus:border-indigo-600 disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="font-medium text-slate-600 block">
                {tr(lang, 'Valeur résiduelle (DZD)', 'القيمة المتبقية (دج)', 'Residual Value (DZD)')}
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={residualValue}
                onChange={(e) => setResidualValue(parseFloat(e.target.value) || 0)}
                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 font-mono outline-none focus:border-indigo-600"
              />
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-col justify-center">
              <span className="text-[11px] text-slate-500">
                {tr(lang, 'Compte actif / amortissement', 'حساب الأصل / الاهتلاك', 'Asset / Depr. Account')}
              </span>
              <span className="font-mono font-bold text-slate-800">
                {detected.assetAccountCode} → {ASSET_CATEGORY_META[categoryCode].depreciationAccountCode}
              </span>
            </div>
          </div>

          <div className="flex justify-between items-center gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
            >
              {tr(lang, 'Ignorer pour le moment', 'تجاهل حالياً', 'Skip for Now')}
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700"
            >
              {tr(
                lang,
                "Enregistrer la Fiche d'Immobilisation",
                'حفظ بطاقة الأصل الثابت',
                'Save Fixed Asset Card'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
