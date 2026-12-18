import React, { useRef, useState } from 'react';
import {
  Language,
  RegulatoryReferenceDocument,
  RegulatoryRuleVersion,
  User,
} from '../types';
import { storeJustifyingDocument } from '../services/documentVaultService';
import { tr } from '../utils/i18n';
import {
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Plus,
  ShieldCheck,
  Upload,
} from 'lucide-react';

interface Props {
  rules: RegulatoryRuleVersion[];
  docs: RegulatoryReferenceDocument[];
  user: User;
  onSaveRule: (rule: RegulatoryRuleVersion) => void;
  onSaveDoc: (doc: RegulatoryReferenceDocument) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  lang?: Language;
}

function isSafeHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const RegulatoryKnowledgePanel: React.FC<Props> = ({
  rules,
  docs,
  user,
  onSaveRule,
  onSaveDoc,
  onNotify,
  lang = 'fr' as Language,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedRuleYear, setSelectedRuleYear] = useState<string>(rules[0]?.fiscalYear || '2025');
  const activeRule =
    rules.find((r) => r.fiscalYear === selectedRuleYear) || rules[0];

  const [ruleDraft, setRuleDraft] = useState<RegulatoryRuleVersion>(activeRule);

  // New regulatory document form
  const [docTitle, setDocTitle] = useState('');
  const [docAuth, setDocAuth] = useState<RegulatoryReferenceDocument['authority']>('DGI');
  const [docUrl, setDocUrl] = useState('https://www.mfdgi.gov.dz/fr/espace-telechargements/formulaires-declaration');
  const [docForms, setDocForms] = useState('GN°50, GN°4');
  const docYear = '2025';
  const docVersion = '2025.1';
  const [uploadingDocId, setUploadingDocId] = useState<string | null>(null);

  React.useEffect(() => {
    if (activeRule) setRuleDraft(activeRule);
  }, [activeRule?.versionId]);

  const handleSaveRuleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveRule({
      ...ruleDraft,
      updatedAt: new Date().toISOString(),
    });
    onNotify(
      'success',
      tr(
        lang,
        `Jeu de règles fiscales ${ruleDraft.versionId} (${ruleDraft.fiscalYear}) mis à jour.`,
        `تم تحديث حزمة القواعد الجبائية ${ruleDraft.versionId} (${ruleDraft.fiscalYear}).`,
        `Tax rule set ${ruleDraft.versionId} (${ruleDraft.fiscalYear}) updated.`
      )
    );
  };

  const handleCreateNewYearRule = () => {
    const nextYear = String((Number(ruleDraft.fiscalYear) || 2025) + 1);
    const created: RegulatoryRuleVersion = {
      ...ruleDraft,
      versionId: `DGI-LF-${nextYear}.1`,
      fiscalYear: nextYear,
      effectiveDate: `${nextYear}-01-01`,
      legalReference: `CIDTA + Loi de Finances ${nextYear}`,
      updatedAt: new Date().toISOString(),
    };
    onSaveRule(created);
    setSelectedRuleYear(nextYear);
    onNotify(
      'success',
      tr(
        lang,
        `Nouvelle version réglementaire ${created.versionId} créée.`,
        `تم إنشاء نسخة تنظيمية جديدة ${created.versionId}.`,
        `New regulatory rule version ${created.versionId} created.`
      )
    );
  };

  const handleAddDoc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !isSafeHttpsUrl(docUrl.trim())) {
      onNotify(
        'error',
        tr(
          lang,
          'Titre et URL officielle valide (http/https) obligatoires.',
          'العنوان والرابط الرسمي الصحيح (http/https) إلزاميان.',
          'Title and a valid official URL (http/https) are required.'
        )
      );
      return;
    }
    const newDoc: RegulatoryReferenceDocument = {
      id: `reg_${Date.now()}`,
      title: docTitle.trim(),
      authority: docAuth,
      linkedFormCodes: docForms
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      sourceUrl: docUrl.trim(),
      documentDate: new Date().toISOString().slice(0, 10),
      fiscalYear: docYear.trim(),
      effectiveDate: `${docYear.trim()}-01-01`,
      verificationStatus: 'pending_verification',
      version: docVersion.trim(),
      isActive: true,
      updatedAt: new Date().toISOString(),
    };
    onSaveDoc(newDoc);
    setDocTitle('');
    onNotify(
      'success',
      tr(
        lang,
        'Référence officielle ajoutée au Référentiel fiscal et réglementaire.',
        'تمت إضافة المرجع الرسمي إلى الدليل الجبائي والتنظيمي.',
        'Official reference added to the Fiscal & Regulatory Knowledge Base.'
      )
    );
  };

  const handleAttachPdfToRegDoc = async (doc: RegulatoryReferenceDocument, file: File) => {
    setUploadingDocId(doc.id);
    try {
      const stored = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || 'application/pdf',
        sourceType: 'pdf',
        documentMetadata: {
          documentType: `${tr(lang, 'Référence réglementaire', 'مرجع تنظيمي', 'Regulatory Reference')} ${doc.authority}`,
        },
      });
      onSaveDoc({
        ...doc,
        uploadedFileName: stored.fileName,
        storedDocumentId: stored.id,
        verificationStatus: 'verified',
        updatedAt: new Date().toISOString(),
      });
      onNotify(
        'success',
        tr(
          lang,
          `PDF "${file.name}" archivé et lié à ${doc.title}.`,
          `تم أرشفة ملف PDF "${file.name}" وربطه بـ ${doc.title}.`,
          `PDF "${file.name}" archived and linked to ${doc.title}.`
        )
      );
    } catch (err: any) {
      onNotify(
        'error',
        err.message ||
          tr(
            lang,
            'Échec archivage PDF réglementaire.',
            'فشل أرشفة ملف PDF التنظيمي.',
            'Failed to archive regulatory PDF.'
          )
      );
    } finally {
      setUploadingDocId(null);
    }
  };

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Versioned Tax Rules Engine Parameters */}
      <form
        onSubmit={handleSaveRuleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-indigo-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  'Règles Fiscales Versionnées par Loi de Finances (Sans règle inventée)',
                  'القواعد الجبائية المؤرخة حسب قانون المالية (دون اجتهاد أو قواعد مفتعلة)',
                  'Finance Act Versioned Tax Rules (Zero Hallucinated Rules)'
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Paramètres déterministes appliqués par les moteurs DGI, IFU, IBS, TVA et G29.',
                  'معاملات دقيقة تطبقها محركات الضرائب DGI و IFU و IBS و TVA و G29.',
                  'Deterministic statutory parameters enforced across DGI, IFU, IBS, VAT, and G29 engines.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={selectedRuleYear}
              onChange={(e) => setSelectedRuleYear(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono font-semibold"
            >
              {rules.map((r) => (
                <option key={r.versionId} value={r.fiscalYear}>
                  {tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')} {r.fiscalYear} · {r.versionId}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleCreateNewYearRule}
              className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              {tr(lang, 'Dupliquer exercice N+1', 'نسخ للسنة المقبلة N+1', 'Clone for Year N+1')}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'Seuil IFU Standard (DZD)', 'سقف الضريبة الجزافية العادي (دج)', 'Standard IFU Threshold (DZD)')}
            </label>
            <input
              type="number"
              value={ruleDraft.ifuThresholdStandard}
              onChange={(e) =>
                setRuleDraft({ ...ruleDraft, ifuThresholdStandard: Number(e.target.value) || 0 })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'Seuil Auto-entrepreneur', 'سقف المقاول الذاتي (دج)', 'Auto-Entrepreneur Threshold')}
            </label>
            <input
              type="number"
              value={ruleDraft.ifuThresholdAutoEntrepreneur}
              onChange={(e) =>
                setRuleDraft({
                  ...ruleDraft,
                  ifuThresholdAutoEntrepreneur: Number(e.target.value) || 0,
                })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'Taux IFU Biens / Services (%)', 'معدل IFU سلع / خدمات (%)', 'IFU Goods / Services Rates (%)')}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                value={ruleDraft.ifuRateGoods}
                onChange={(e) =>
                  setRuleDraft({ ...ruleDraft, ifuRateGoods: Number(e.target.value) || 0 })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
              <input
                type="number"
                value={ruleDraft.ifuRateServices}
                onChange={(e) =>
                  setRuleDraft({ ...ruleDraft, ifuRateServices: Number(e.target.value) || 0 })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'Minimum IFU (DZD)', 'الحد الأدنى لـ IFU (دج)', 'IFU Minimum Tax (DZD)')}
            </label>
            <input
              type="number"
              value={ruleDraft.ifuMinimumTax}
              onChange={(e) =>
                setRuleDraft({ ...ruleDraft, ifuMinimumTax: Number(e.target.value) || 0 })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'IBS Production / Interm. / Serv. (%)', 'ضريبة IBS إنتاج / متوسط / خدمات (%)', 'IBS Mfg / Interm. / Services (%)')}
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="number"
                value={ruleDraft.ibsRates.production}
                onChange={(e) =>
                  setRuleDraft({
                    ...ruleDraft,
                    ibsRates: { ...ruleDraft.ibsRates, production: Number(e.target.value) || 0 },
                  })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
              <input
                type="number"
                value={ruleDraft.ibsRates.intermediate}
                onChange={(e) =>
                  setRuleDraft({
                    ...ruleDraft,
                    ibsRates: { ...ruleDraft.ibsRates, intermediate: Number(e.target.value) || 0 },
                  })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
              <input
                type="number"
                value={ruleDraft.ibsRates.commerceAndServices}
                onChange={(e) =>
                  setRuleDraft({
                    ...ruleDraft,
                    ibsRates: {
                      ...ruleDraft.ibsRates,
                      commerceAndServices: Number(e.target.value) || 0,
                    },
                  })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'TVA Normale / Réduite (%)', 'الرسم TVA العادي / المخفض (%)', 'VAT Standard / Reduced (%)')}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                value={ruleDraft.tvaRates.normal}
                onChange={(e) =>
                  setRuleDraft({
                    ...ruleDraft,
                    tvaRates: { ...ruleDraft.tvaRates, normal: Number(e.target.value) || 0 },
                  })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
              <input
                type="number"
                value={ruleDraft.tvaRates.reduced}
                onChange={(e) =>
                  setRuleDraft({
                    ...ruleDraft,
                    tvaRates: { ...ruleDraft.tvaRates, reduced: Number(e.target.value) || 0 },
                  })
                }
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-xs font-mono"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'Plafond espèces déductible (DZD)', 'سقف الدفع نقداً القابل للخصم (دج)', 'Deductible Cash Ceiling (DZD)')}
            </label>
            <input
              type="number"
              value={ruleDraft.cashCeilingDzd}
              onChange={(e) =>
                setRuleDraft({ ...ruleDraft, cashCeilingDzd: Number(e.target.value) || 0 })
              }
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={ruleDraft.tapAbolished}
                onChange={(e) => setRuleDraft({ ...ruleDraft, tapAbolished: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600"
              />
              {tr(lang, 'TAP supprimée (LF 2024+)', 'الرسم TAP ملغى (قانون المالية 2024+)', 'TAP Abolished (Finance Act 2024+)')}
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] font-medium text-slate-600">
              {tr(lang, 'Référence légale & notes', 'المرجع القانوني والملاحظات', 'Legal Reference & Notes')}
            </label>
            <input
              type="text"
              value={ruleDraft.legalReference}
              onChange={(e) => setRuleDraft({ ...ruleDraft, legalReference: e.target.value })}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold"
          >
            {tr(lang, 'Enregistrer la version', 'حفظ النسخة', 'Save Version')} {ruleDraft.versionId}
          </button>
        </div>
      </form>

      {/* Official Sources & Uploaded Regulatory PDFs (Part 7) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-indigo-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {tr(
                  lang,
                  'Référentiel Fiscal et Réglementaire (DGI · Ministère du Commerce · CNRC · JORADP)',
                  'الدليل الجبائي والتنظيمي (المديرية العامة للضرائب · وزارة التجارة · CNRC · الجريدة الرسمية)',
                  'Fiscal & Regulatory Knowledge Base (DGI · Ministry of Trade · CNRC · JORADP)'
                )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Sources officielles versionnées avec suivi d’état de vérification et archivage PDF dans le coffre.',
                  'مصادر رسمية مؤرخة مع متابعة حالة التحقق وأرشفة ملفات PDF في الخزينة.',
                  'Versioned official sources with verification tracking and PDF vault archiving.'
                )}
              </p>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleAddDoc}
          className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-6 gap-2.5 items-end"
        >
          <input
            type="text"
            placeholder={tr(
              lang,
              'Titre du texte / circulaire / formulaire',
              'عنوان النص / المنشور / الاستمارة',
              'Title of law / circular / form'
            )}
            value={docTitle}
            onChange={(e) => setDocTitle(e.target.value)}
            className="md:col-span-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs"
            required
          />
          <select
            value={docAuth}
            onChange={(e) => setDocAuth(e.target.value as any)}
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs"
          >
            <option value="DGI">DGI</option>
            <option value="CNRC">CNRC</option>
            <option value="MIN_COMMERCE">{tr(lang, 'Min. Commerce', 'وزارة التجارة', 'Ministry of Trade')}</option>
            <option value="JORADP">JORADP</option>
            <option value="AUTRE">{tr(lang, 'Autre', 'أخرى', 'Other')}</option>
          </select>
          <input
            type="text"
            placeholder={tr(lang, 'Formulaires (ex: GN°4, G29)', 'الاستمارات (مثال: GN°4, G29)', 'Forms (e.g. GN°4, G29)')}
            value={docForms}
            onChange={(e) => setDocForms(e.target.value)}
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs font-mono"
          />
          <input
            type="url"
            placeholder="https://www.mfdgi.gov.dz/..."
            value={docUrl}
            onChange={(e) => setDocUrl(e.target.value)}
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-2 text-xs"
            required
          />
          <button
            type="submit"
            className="px-3 py-2 bg-slate-900 hover:bg-black text-white rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            {tr(lang, '+ Ajouter référence', '+ إضافة مرجع', '+ Add Reference')}
          </button>
        </form>

        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            const target = docs.find((d) => d.id === uploadingDocId);
            if (f && target) {
              handleAttachPdfToRegDoc(target, f);
            }
            e.target.value = '';
          }}
        />

        <div className="divide-y divide-slate-100">
          {docs.map((doc) => (
            <div key={doc.id} className="p-4 flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-bold text-indigo-700">
                    {doc.authority}
                  </span>
                  <span className="text-xs font-bold text-slate-900">{doc.title}</span>
                  <span className="text-[11px] font-mono text-slate-400">
                    v{doc.version} · {doc.fiscalYear}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {tr(lang, 'Formulaires liés :', 'الاستمارات المرتبطة:', 'Linked forms:')}{' '}
                  <span className="font-mono">{doc.linkedFormCodes.join(', ')}</span>
                </p>
                {doc.notes && <p className="text-[11px] text-slate-500">{doc.notes}</p>}
                {doc.uploadedFileName && (
                  <p className="text-[11px] text-emerald-700 font-medium flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {tr(lang, 'PDF officiel archivé :', 'ملف PDF الرسمي المؤرشف:', 'Archived official PDF:')} {doc.uploadedFileName}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  value={doc.verificationStatus}
                  onChange={(e) =>
                    onSaveDoc({
                      ...doc,
                      verificationStatus: e.target.value as any,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  className={`border rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                    doc.verificationStatus === 'verified'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : doc.verificationStatus === 'outdated'
                      ? 'bg-rose-50 border-rose-200 text-rose-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <option value="verified">{tr(lang, 'Vérifié', 'تم التحقق', 'Verified')}</option>
                  <option value="pending_verification">{tr(lang, 'À vérifier', 'للتحقق', 'Pending Verification')}</option>
                  <option value="outdated">{tr(lang, 'Obsolète', 'قديم / منتهي الصلاحية', 'Outdated')}</option>
                </select>

                <button
                  type="button"
                  onClick={() => {
                    setUploadingDocId(doc.id);
                    fileRef.current?.click();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {tr(lang, 'Importer PDF', 'استيراد PDF', 'Upload PDF')}
                </button>

                {isSafeHttpsUrl(doc.sourceUrl) && (
                  <a
                    href={doc.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg text-xs font-semibold text-indigo-700"
                  >
                    {tr(lang, 'Source officielle', 'المصدر الرسمي', 'Official Source')}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}

                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 ml-1">
                  <input
                    type="checkbox"
                    checked={doc.isActive}
                    onChange={(e) =>
                      onSaveDoc({ ...doc, isActive: e.target.checked, updatedAt: new Date().toISOString() })
                    }
                    className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  {tr(lang, 'Actif', 'نشط', 'Active')} ({user.role})
                </label>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
