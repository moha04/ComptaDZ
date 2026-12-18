import React, { useMemo, useState } from 'react';
import {
  CnrcFilingPackage,
  CnrcFinancialRow,
  CompanyProfile,
  DeclarationWorkflowStatus,
  JournalEntry,
  Language,
  LiasseData,
  RegulatoryRuleVersion,
  User,
} from '../types';
import {
  buildCnrcFilingPackage,
  exportCnrcToExcel,
  transitionCnrcStatus,
} from '../utils/cnrcSocialAccountsEngine';
import { getLegalFormLabel, getWorkflowStatusLabel, tr } from '../utils/i18n';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Landmark,
  Printer,
  ShieldCheck,
} from 'lucide-react';

interface Props {
  entity: CompanyProfile;
  entries: JournalEntry[];
  liasseData: LiasseData | null;
  rules: RegulatoryRuleVersion[];
  cnrcFilings: CnrcFilingPackage[];
  user: User;
  onSaveCnrcFiling: (pkg: CnrcFilingPackage) => void;
  onOpenPrintPreview: (pkg: CnrcFilingPackage) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  lang?: Language;
}

type CnrcSubmenu = 'actif' | 'passif' | 'tcr' | 'pv' | 'complementary' | 'filing';

export const CnrcAccountsPanel: React.FC<Props> = ({
  entity,
  entries,
  liasseData,
  rules,
  cnrcFilings,
  user,
  onSaveCnrcFiling,
  onOpenPrintPreview,
  onNotify,
  lang = 'fr' as Language,
}) => {
  const [submenu, setSubmenu] = useState<CnrcSubmenu>('actif');
  const [docLang, setDocLang] = useState<'bilingual' | 'fr' | 'ar'>('bilingual');
  const [agDate, setAgDate] = useState(`${Number(entity.fiscalYear) + 1}-06-15`);
  const [agLocation, setAgLocation] = useState(
    entity.address || tr(lang, 'Siège social', 'المقر الاجتماعي', 'Registered Office')
  );
  const [dividendsInput, setDividendsInput] = useState<string>('0');
  const [filingDateInput, setFilingDateInput] = useState('');
  const [receiptNumberInput, setReceiptNumberInput] = useState('');
  const [boalRefInput, setBoalRefInput] = useState('');

  const storedPkg = useMemo(
    () =>
      cnrcFilings.find(
        (c) => c.entityId === entity.id && String(c.fiscalYear) === String(entity.fiscalYear)
      ) || null,
    [cnrcFilings, entity.id, entity.fiscalYear]
  );

  const livePkg = useMemo(() => {
    const mergedExisting: CnrcFilingPackage | null = storedPkg
      ? {
          ...storedPkg,
          agDate: agDate || storedPkg.agDate,
          agLocation: agLocation || storedPkg.agLocation,
          profitAllocation: {
            ...storedPkg.profitAllocation,
            dividendsDistributed: Number(dividendsInput) || 0,
          },
        }
      : null;
    return buildCnrcFilingPackage({
      entity,
      fiscalYear: entity.fiscalYear,
      entries,
      liasseData,
      rules,
      existing: mergedExisting,
      actor: user.username,
    });
  }, [entity, entries, liasseData, rules, storedPkg, agDate, agLocation, dividendsInput, user.username]);

  React.useEffect(() => {
    if (storedPkg) {
      setAgDate(storedPkg.agDate);
      setAgLocation(storedPkg.agLocation);
      setDividendsInput(String(storedPkg.profitAllocation.dividendsDistributed || 0));
      setFilingDateInput(storedPkg.filingDate || '');
      setReceiptNumberInput(storedPkg.cnrcReceiptNumber || '');
      setBoalRefInput(storedPkg.boalReference || '');
    }
  }, [storedPkg?.id]);

  const handleStatusChange = (nextStatus: DeclarationWorkflowStatus) => {
    const res = transitionCnrcStatus(livePkg, nextStatus, user.username, {
      filingDate: filingDateInput || undefined,
      cnrcReceiptNumber: receiptNumberInput || undefined,
      boalReference: boalRefInput || undefined,
    });
    if (res.ok === false && 'error' in res) {
      onNotify('error', res.error);
      return;
    }
    if ('updated' in res) {
      onSaveCnrcFiling(res.updated);
      onNotify(
        'success',
        `${tr(lang, 'Dossier CNRC passé au statut :', 'تم تغيير حالة ملف CNRC إلى:', 'CNRC dossier status updated:')} ${getWorkflowStatusLabel(nextStatus, lang)}`
      );
    }
  };

  const renderFinancialTable = (rows: CnrcFinancialRow[], showBrutAmort: boolean) => (
    <div className="overflow-x-auto">
      <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs border-collapse border border-slate-300`}>
        <thead className="bg-slate-50 text-slate-700 font-semibold">
          <tr>
            <th className="px-3 py-2.5 border border-slate-300 w-16 text-center">
              {tr(lang, 'Réf', 'المرجع', 'Ref')}
            </th>
            <th className="px-3 py-2.5 border border-slate-300 w-28">SCF</th>
            {(docLang === 'bilingual' || docLang === 'fr') && (
              <th className="px-3 py-2.5 border border-slate-300">
                {tr(lang, 'Rubrique (Français)', 'البند (بالفرنسية)', 'Line Item (French)')}
              </th>
            )}
            {(docLang === 'bilingual' || docLang === 'ar') && (
              <th className="px-3 py-2.5 border border-slate-300 text-right" dir="rtl">
                البيان (بالعربية)
              </th>
            )}
            {showBrutAmort && (
              <>
                <th className="px-3 py-2.5 border border-slate-300 text-right w-32">
                  {tr(lang, 'Brut N', 'الإجمالي N', 'Gross N')}
                </th>
                <th className="px-3 py-2.5 border border-slate-300 text-right w-32">
                  {tr(lang, 'Amort/Prov', 'الاهتلاكات/المؤونات', 'Depr/Prov')}
                </th>
              </>
            )}
            <th className="px-3 py-2.5 border border-slate-300 text-right w-36">
              {tr(lang, 'Net N (DZD)', 'الصافي N (دج)', 'Net N (DZD)')}
            </th>
            <th className="px-3 py-2.5 border border-slate-300 text-right w-32">
              {tr(lang, 'Net N-1', 'الصافي N-1', 'Net N-1')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.ref}
              className={
                r.isTotal ? 'bg-slate-900 text-white font-semibold' : 'text-slate-800 hover:bg-slate-50'
              }
            >
              <td className="px-3 py-2.5 border border-slate-300 text-center font-mono">{r.ref}</td>
              <td className="px-3 py-2.5 border border-slate-300 font-mono text-[11px]">{r.codeScf}</td>
              {(docLang === 'bilingual' || docLang === 'fr') && (
                <td className="px-3 py-2.5 border border-slate-300">{r.labelFr}</td>
              )}
              {(docLang === 'bilingual' || docLang === 'ar') && (
                <td className="px-3 py-2.5 border border-slate-300 text-right font-arabic" dir="rtl">
                  {r.labelAr}
                </td>
              )}
              {showBrutAmort && (
                <>
                  <td className="px-3 py-2.5 border border-slate-300 text-right font-mono tabular-nums">
                    {Number(r.brutN ?? r.netN).toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-3 py-2.5 border border-slate-300 text-right font-mono tabular-nums">
                    {Number(r.amortProvN ?? 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
                  </td>
                </>
              )}
              <td className="px-3 py-2.5 border border-slate-300 text-right font-mono tabular-nums">
                {r.netN.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </td>
              <td className="px-3 py-2.5 border border-slate-300 text-right font-mono tabular-nums opacity-70">
                {r.netN1.toLocaleString('fr-FR', { minimumFractionDigits: 2 })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-5" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Submenu Strip (Part 1.C) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'actif', fr: 'Bilan Actif', ar: 'الميزانية - الأصول', en: 'Balance Sheet (Assets)' },
              { id: 'passif', fr: 'Bilan Passif', ar: 'الميزانية - الخصوم', en: 'Balance Sheet (Liabilities)' },
              { id: 'tcr', fr: 'TCR', ar: 'جدول حسابات النتائج (TCR)', en: 'Income Statement (TCR)' },
              { id: 'pv', fr: "Procès-verbal d'AG", ar: 'محضر الجمعية العامة', en: 'AGM Minutes' },
              { id: 'complementary', fr: 'Documents complémentaires', ar: 'الوثائق التكميلية', en: 'Complementary Docs' },
              { id: 'filing', fr: 'Suivi du dépôt légal', ar: 'متابعة الإيداع القانوني', en: 'Statutory Filing' },
            ] as Array<{ id: CnrcSubmenu; fr: string; ar: string; en: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubmenu(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                submenu === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {tr(lang, tab.fr, tab.ar, tab.en)}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={docLang}
            onChange={(e) => setDocLang(e.target.value as any)}
            className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold"
          >
            <option value="bilingual">{tr(lang, 'Bilingue (FR + AR)', 'ثنائي اللغة (FR + AR)', 'Bilingual (FR + AR)')}</option>
            <option value="fr">{tr(lang, 'Français (FR)', 'الفرنسية (FR)', 'French (FR)')}</option>
            <option value="ar">العربية (AR)</option>
          </select>
          <button
            type="button"
            onClick={() => {
              onSaveCnrcFiling(livePkg);
              onNotify(
                'success',
                tr(
                  lang,
                  `Dossier comptes sociaux CNRC ${entity.fiscalYear} enregistré.`,
                  `تم حفظ ملف الحسابات الاجتماعية CNRC لسنة ${entity.fiscalYear}.`,
                  `CNRC statutory financial statements dossier for ${entity.fiscalYear} saved.`
                )
              );
            }}
            className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            {tr(lang, 'Sauvegarder dossier', 'حفظ الملف', 'Save Dossier')}
          </button>
          <button
            type="button"
            onClick={() => exportCnrcToExcel(livePkg, entity)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={() => onOpenPrintPreview(livePkg)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-black text-white rounded-lg text-xs font-semibold whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            {tr(lang, 'PDF / Imprimer', 'PDF / طباعة', 'PDF / Print')}
          </button>
        </div>
      </div>

      {/* Applicability Banner */}
      <div
        className={`rounded-xl border p-4 flex items-start justify-between gap-4 ${
          livePkg.isSubjectToCnrc
            ? 'bg-white border-slate-200'
            : 'bg-amber-50 border-amber-200'
        }`}
      >
        <div className="flex items-start gap-3">
          <Landmark className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="text-xs font-bold text-slate-900">
              {tr(lang, 'Dépôt légal CNRC / Sidjilcom', 'الإيداع القانوني CNRC / سجل كوم', 'CNRC / Sidjilcom Statutory Filing')} · {entity.name} ({getLegalFormLabel(entity.legalForm, lang)}) ·{' '}
              {tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')} {entity.fiscalYear}
            </p>
            <p className="text-xs text-slate-600">{livePkg.applicabilityReason}</p>
          </div>
        </div>
        <span className="text-xs font-semibold text-indigo-700 shrink-0">
          {tr(lang, 'Statut :', 'الحالة:', 'Status:')} {getWorkflowStatusLabel(livePkg.status, lang)}
        </span>
      </div>

      {/* Reconciliation Checks */}
      {livePkg.reconciliationChecks.length > 0 && (
        <div className="space-y-2">
          {livePkg.reconciliationChecks.map((chk, idx) => (
            <div
              key={idx}
              className={`flex items-start gap-2 text-xs p-3 rounded-lg border ${
                chk.code.includes('UNBALANCED') || chk.code.includes('MISMATCH')
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{chk.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Tables */}
      {submenu === 'actif' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold text-slate-900">
              {tr(lang, 'Bilan Actif (SCF · FR / AR)', 'الميزانية - الأصول (SCF · FR / AR)', 'Balance Sheet - Assets (SCF · FR / AR)')}
            </h3>
            <span className="text-xs text-slate-500 font-mono">
              {tr(lang, 'Arrêté au', 'موقوف بتاريخ', 'As of')} 31/12/{entity.fiscalYear}
            </span>
          </div>
          {renderFinancialTable(livePkg.bilanActif, true)}
        </div>
      )}

      {submenu === 'passif' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold text-slate-900">
              {tr(lang, 'Bilan Passif (SCF · FR / AR)', 'الميزانية - الخصوم (SCF · FR / AR)', 'Balance Sheet - Liabilities & Equity (SCF · FR / AR)')}
            </h3>
            <span className="text-xs text-slate-500 font-mono">
              {tr(lang, 'Arrêté au', 'موقوف بتاريخ', 'As of')} 31/12/{entity.fiscalYear}
            </span>
          </div>
          {renderFinancialTable(livePkg.bilanPassif, false)}
        </div>
      )}

      {submenu === 'tcr' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Tableau des Comptes de Résultats – TCR (SCF · FR / AR)',
                'جدول حسابات النتائج (TCR · FR / AR)',
                'Income Statement – TCR (SCF · FR / AR)'
              )}
            </h3>
            <span className="text-xs text-slate-500 font-mono">
              {tr(lang, 'Exercice', 'السنة المالية', 'Fiscal Year')} {entity.fiscalYear}
            </span>
          </div>
          {renderFinancialTable(livePkg.tcr, false)}
        </div>
      )}

      {/* PV d'Assemblée Générale */}
      {submenu === 'pv' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {livePkg.agType === 'DECISION_ASSOCIE_UNIQUE'
                  ? tr(
                      lang,
                      "Procès-verbal des Décisions de l'Associé Unique (EURL)",
                      'محضر قرارات الشريك الوحيد (EURL)',
                      'Minutes of Sole Shareholder Decisions (EURL)'
                    )
                  : tr(
                      lang,
                      "Procès-verbal de l'Assemblée Générale Ordinaire (AGO)",
                      'محضر الجمعية العامة العادية (AGO)',
                      'Minutes of Ordinary General Meeting (AGM)'
                    )}
              </h3>
              <p className="text-xs text-slate-500">
                {tr(
                  lang,
                  'Réserve légale 5% (Art. 721 Code de Commerce) :',
                  'الاحتياطي القانوني 5% (المادة 721 القانون التجاري):',
                  '5% Legal Reserve (Art. 721 Commercial Code):'
                )}{' '}
                <span className="font-mono font-bold text-slate-800">
                  {livePkg.profitAllocation.legalReserve5Pct.toLocaleString('fr-FR', {
                    minimumFractionDigits: 2,
                  })}{' '}
                  DZD
                </span>{' '}
                · {tr(lang, 'Report à nouveau :', 'الترحيل من جديد:', 'Retained Earnings:')}{' '}
                <span className="font-mono font-bold text-slate-800">
                  {livePkg.profitAllocation.carriedForward.toLocaleString('fr-FR', {
                    minimumFractionDigits: 2,
                  })}{' '}
                  DZD
                </span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Date de tenue AG', 'تاريخ انعقاد الجمعية العامة', 'AGM Date')}
              </label>
              <input
                type="date"
                value={agDate}
                onChange={(e) => setAgDate(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Lieu de réunion', 'مكان الاجتماع', 'Meeting Location')}
              </label>
              <input
                type="text"
                value={agLocation}
                onChange={(e) => setAgLocation(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Dividendes distribués (DZD)', 'الأرباح الموزعة (دج)', 'Distributed Dividends (DZD)')}
              </label>
              <input
                type="number"
                value={dividendsInput}
                onChange={(e) => setDividendsInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(docLang === 'bilingual' || docLang === 'fr') && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700">
                  {tr(lang, 'Version Française (FR)', 'النسخة الفرنسية (FR)', 'French Version (FR)')}
                </p>
                <pre className="whitespace-pre-wrap text-xs bg-slate-50 border border-slate-200 rounded-lg p-4 font-sans text-slate-800 leading-relaxed" dir="ltr">
                  {livePkg.pvMinutesFr}
                </pre>
              </div>
            )}
            {(docLang === 'bilingual' || docLang === 'ar') && (
              <div className="space-y-1.5" dir="rtl">
                <p className="text-xs font-bold text-slate-700 font-arabic">النسخة العربية (AR)</p>
                <pre className="whitespace-pre-wrap text-xs bg-slate-50 border border-slate-200 rounded-lg p-4 font-arabic text-slate-800 leading-relaxed">
                  {livePkg.pvMinutesAr}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Documents Complémentaires (Banking vs Standard) */}
      {submenu === 'complementary' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          {livePkg.bankSpecificStatements?.enabled ? (
            <div className="space-y-5">
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-xs text-indigo-900">
                <p className="font-semibold">{livePkg.bankSpecificStatements.annexesNoteFr}</p>
                <p className="font-arabic mt-1" dir="rtl">
                  {livePkg.bankSpecificStatements.annexesNoteAr}
                </p>
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-900 mb-2">
                  {tr(
                    lang,
                    'Tableau des Flux de Trésorerie (TFT Bancaire)',
                    'جدول تدفقات الخزينة (خاص بالبنوك)',
                    'Cash Flow Statement (Banking TFT)'
                  )}
                </h4>
                {renderFinancialTable(livePkg.bankSpecificStatements.tft, false)}
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-900 mb-2">
                  {tr(
                    lang,
                    'Tableau de Variation des Capitaux Propres (TVCP)',
                    'جدول تغير رؤوس الأموال الخاصة (TVCP)',
                    'Statement of Changes in Equity (TVCP)'
                  )}
                </h4>
                {renderFinancialTable(livePkg.bankSpecificStatements.tvcp, false)}
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-900 mb-2">
                  {tr(
                    lang,
                    'Engagements Hors-Bilan (Banque d’Algérie)',
                    'الالتزامات خارج الميزانية (بنك الجزائر)',
                    'Off-Balance Sheet Commitments (Bank of Algeria)'
                  )}
                </h4>
                {renderFinancialTable(livePkg.bankSpecificStatements.horsBilan, false)}
              </div>
            </div>
          ) : (
            <div className="p-6 text-center space-y-2 border border-dashed border-slate-200 rounded-lg">
              <ShieldCheck className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                {tr(lang, 'Pièces complémentaires standards', 'الوثائق التكميلية القياسية', 'Standard Complementary Schedules')} ({getLegalFormLabel(entity.legalForm, lang)})
              </p>
              <p className="text-xs text-slate-500 max-w-xl mx-auto">
                {tr(
                  lang,
                  `Les états spécifiques bancaires (TFT, TVCP, Hors-Bilan Banque d’Algérie) sont réservés aux banques et établissements financiers. Pour ${entity.name}, le dossier légal CNRC comprend le Bilan Actif, le Bilan Passif, le TCR et le PV d’AGO (FR & AR).`,
                  `الكشوف البنكية الخاصة (TFT، TVCP، خارج الميزانية لبنك الجزائر) مخصصة للبنوك والمؤسسات المالية فقط. بالنسبة لـ ${entity.name}، يتضمن ملف السجل التجاري القانوني: الميزانية (أصول وخصوم)، جدول حسابات النتائج (TCR)، ومحضر الجمعية العامة (بالفرنسية والعربية).`,
                  `Banking-specific statements (TFT, TVCP, Bank of Algeria Off-Balance Sheet) apply only to banks and financial institutions. For ${entity.name}, the CNRC statutory package comprises Balance Sheet Assets & Liabilities, Income Statement (TCR), and AGM Minutes (FR & AR).`
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Suivi du dépôt légal */}
      {submenu === 'filing' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="border-b border-slate-200 pb-3">
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Suivi des Approbations & Dépôt Légal CNRC / Sidjilcom / BOAL',
                'متابعة المصادقات والإيداع القانوني CNRC / سجل كوم / BOAL',
                'Approvals & CNRC / Sidjilcom / BOAL Statutory Filing Tracking'
              )}
            </h3>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Le statut « Déposée » requiert la date effective de dépôt et le numéro de récépissé Sidjilcom / CNRC.',
                'يتطلب الانتقال إلى حالة «مودع» إدخال تاريخ الإيداع الفعلي ورقم وصل سجل كوم / CNRC.',
                'Transitioning to "Filed" requires the actual filing date and Sidjilcom / CNRC receipt number.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  {tr(lang, 'Validation Comptable / Commissaire', 'مصادقة المحاسب / محافظ الحسابات', 'Accountant / Statutory Auditor Approval')}
                </p>
                <p className="text-[11px] text-slate-500">
                  {livePkg.accountantApprovedBy
                    ? `${tr(lang, 'Validé par', 'صادق عليه', 'Approved by')} ${livePkg.accountantApprovedBy} ${tr(lang, 'le', 'بتاريخ', 'on')} ${new Date(livePkg.accountantApprovedAt || '').toLocaleDateString()}`
                    : tr(lang, 'En attente de signature comptable', 'في انتظار توقيع المحاسب', 'Pending accountant sign-off')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSaveCnrcFiling({
                    ...livePkg,
                    accountantApprovedBy: user.username,
                    accountantApprovedAt: new Date().toISOString(),
                  });
                  onNotify(
                    'success',
                    tr(
                      lang,
                      'Approbation comptable enregistrée sur le dossier CNRC.',
                      'تم تسجيل مصادقة المحاسب على ملف السجل التجاري.',
                      'Accountant sign-off recorded on the CNRC dossier.'
                    )
                  );
                }}
                className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-semibold"
              >
                {tr(lang, 'Approuver (Comptable)', 'مصادقة (المحاسب)', 'Approve (Accountant)')}
              </button>
            </div>

            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  {tr(lang, 'Approbation Gérant / Représentant Légal', 'مصادقة المسيّر / الممثل القانوني', 'Managing Director / Legal Rep Approval')}
                </p>
                <p className="text-[11px] text-slate-500">
                  {livePkg.representativeApprovedBy
                    ? `${tr(lang, 'Signé par', 'وقّع من طرف', 'Signed by')} ${livePkg.representativeApprovedBy} ${tr(lang, 'le', 'بتاريخ', 'on')} ${new Date(livePkg.representativeApprovedAt || '').toLocaleDateString()}`
                    : tr(lang, 'En attente de validation direction', 'في انتظار مصادقة الإدارة', 'Pending executive sign-off')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSaveCnrcFiling({
                    ...livePkg,
                    representativeApprovedBy: user.username,
                    representativeApprovedAt: new Date().toISOString(),
                  });
                  onNotify(
                    'success',
                    tr(
                      lang,
                      'Approbation représentant légal enregistrée.',
                      'تم تسجيل مصادقة الممثل القانوني.',
                      'Legal representative sign-off recorded.'
                    )
                  );
                }}
                className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-semibold"
              >
                {tr(lang, 'Approuver (Gérant)', 'مصادقة (المسيّر)', 'Approve (Manager)')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Date dépôt CNRC / Sidjilcom', 'تاريخ إيداع CNRC / سجل كوم', 'CNRC / Sidjilcom Filing Date')}
              </label>
              <input
                type="date"
                value={filingDateInput}
                onChange={(e) => setFilingDateInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'N° Récépissé CNRC / Sidjilcom', 'رقم وصل CNRC / سجل كوم', 'CNRC / Sidjilcom Receipt No.')}
              </label>
              <input
                type="text"
                placeholder={tr(lang, 'ex: CNRC-16-2025-00981', 'مثال: CNRC-16-2025-00981', 'e.g. CNRC-16-2025-00981')}
                value={receiptNumberInput}
                onChange={(e) => setReceiptNumberInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-slate-600">
                {tr(lang, 'Référence BOAL (si applicable)', 'مرجع النشرة الرسمية BOAL (إن وجد)', 'BOAL Reference (if applicable)')}
              </label>
              <input
                type="text"
                placeholder={tr(lang, 'ex: BOAL-2025-N°44', 'مثال: BOAL-2025-N°44', 'e.g. BOAL-2025-No.44')}
                value={boalRefInput}
                onChange={(e) => setBoalRefInput(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                'En préparation',
                'À corriger',
                'En attente de validation',
                'Validée',
                'Prête au dépôt',
                'Déposée',
                'Archivée',
              ] as DeclarationWorkflowStatus[]
            ).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => handleStatusChange(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap ${
                  livePkg.status === st
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {getWorkflowStatusLabel(st, lang)}
              </button>
            ))}
          </div>

          {livePkg.statusHistory.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-1">
              {livePkg.statusHistory.slice(-4).map((evt) => (
                <div key={evt.id} className="text-[11px] text-slate-600 flex items-center gap-2">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span className="font-mono text-slate-400">
                    {new Date(evt.changedAt).toLocaleString()}
                  </span>
                  <span className="font-semibold text-slate-800">
                    {getWorkflowStatusLabel(evt.toStatus, lang)}
                  </span>
                  <span>{tr(lang, 'par', 'بواسطة', 'by')} {evt.changedBy}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
