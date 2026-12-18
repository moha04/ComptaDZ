import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Language } from '../types';
import { FinancialAnalysisReport, RatioDiagnosticItem } from '../utils/financialAnalysis';
import { tr } from '../utils/i18n';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  Info,
  Scale,
  TrendingUp,
} from 'lucide-react';

interface Props {
  analysis: FinancialAnalysisReport;
  lang: Language;
  fiscalYear: string;
  companyName: string;
  entriesCount: number;
  onExportSuccess?: (message: string) => void;
}

type RatioCategoryFilter = 'all' | RatioDiagnosticItem['category'];

const CATEGORY_LABELS: Record<RatioCategoryFilter, { fr: string; ar: string; en: string }> = {
  all: { fr: 'Tous les ratios', ar: 'جميع النسب', en: 'All Ratios' },
  structure: { fr: 'Structure (FRNG/BFR)', ar: 'الهيكل المالي', en: 'Structure (WCR)' },
  liquidity: { fr: 'Liquidité', ar: 'السيولة', en: 'Liquidity' },
  solvency: { fr: 'Solvabilité & Dette', ar: 'الملاءة والمديونية', en: 'Solvency & Debt' },
  profitability: { fr: 'Rentabilité', ar: 'المردودية', en: 'Profitability' },
  activity: { fr: 'Rotation & Délais', ar: 'الدوران والآجال', en: 'Activity & Turnover' },
};

function formatRatioValue(item: RatioDiagnosticItem, lang: Language): string {
  if (item.unit === 'currency') {
    return `${item.value.toLocaleString(undefined, { maximumFractionDigits: 2 })} DZD`;
  }
  if (item.unit === 'percent') {
    return `${item.value.toFixed(1)}%`;
  }
  if (item.unit === 'days') {
    return `${Math.round(item.value)} ${tr(lang, 'j', 'يوم', 'd')}`;
  }
  return `${item.value.toFixed(2)}x`;
}

function getStatusBadge(status: RatioDiagnosticItem['status'], lang: Language) {
  if (status === 'healthy') {
    return {
      text: lang === 'ar' ? 'سليم' : lang === 'en' ? 'Healthy' : 'Sain',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (status === 'warning') {
    return {
      text: lang === 'ar' ? 'للمراقبة' : lang === 'en' ? 'Watch' : 'À surveiller',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  if (status === 'critical') {
    return {
      text: lang === 'ar' ? 'حرج' : lang === 'en' ? 'Critical' : 'Critique',
      cls: 'bg-rose-50 text-rose-700 border-rose-200',
    };
  }
  return {
    text: lang === 'ar' ? 'محايد' : lang === 'en' ? 'N/A' : 'Neutre',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  };
}

export const FinancialAnalysisPanel: React.FC<Props> = ({
  analysis,
  lang,
  fiscalYear,
  companyName,
  entriesCount,
  onExportSuccess,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<RatioCategoryFilter>('all');

  const filteredRatios = useMemo(() => {
    if (categoryFilter === 'all') return analysis.ratioCards;
    return analysis.ratioCards.filter((r) => r.category === categoryFilter);
  }, [analysis.ratioCards, categoryFilter]);

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();

    const ratioSheet = XLSX.utils.json_to_sheet(
      analysis.ratioCards.map((r) => ({
        CATÉGORIE: CATEGORY_LABELS[r.category][lang] || CATEGORY_LABELS[r.category].fr,
        RATIO: lang === 'ar' ? r.labelAr : lang === 'en' ? r.labelEn : r.labelFr,
        FORMULE: r.formula,
        VALEUR: formatRatioValue(r, lang),
        RÉFÉRENTIEL: r.benchmark,
        STATUT: getStatusBadge(r.status, lang).text,
      }))
    );
    XLSX.utils.book_append_sheet(wb, ratioSheet, 'Ratios Financiers');

    const sigSheet = XLSX.utils.json_to_sheet(
      analysis.sigRows.map((s) => ({
        CODE: s.code,
        SOLDE: lang === 'ar' ? s.labelAr : lang === 'en' ? s.labelEn : s.labelFr,
        'MONTANT (DZD)': s.amount,
        '% CA': `${s.percentOfCa.toFixed(1)}%`,
      }))
    );
    XLSX.utils.book_append_sheet(wb, sigSheet, 'SIG SCF');

    XLSX.writeFile(wb, `Analyse_Financiere_${fiscalYear}.xlsx`);
    onExportSuccess?.(
      tr(
        lang,
        `Export Excel de l'Analyse Financière (${fiscalYear}) généré.`,
        `تم إنشاء ملف Excel للتحليل المالي (${fiscalYear}).`,
        `Financial Analysis Excel export (${fiscalYear}) generated.`
      )
    );
  };

  const agg = analysis.aggregates;

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600">
            <TrendingUp className="w-4 h-4" />
            <span>
              {tr(
                lang,
                'Analyse Financière Automatique · Référentiel SCF',
                'التحليل المالي التلقائي · المرجع المحاسبي SCF',
                'Automatic Financial Analysis · SCF Framework'
              )}
            </span>
          </div>
          <h2 className="text-xl font-bold text-slate-900">
            {companyName} — {tr(lang, `Exercice ${fiscalYear}`, `السنة المالية ${fiscalYear}`, `Fiscal Year ${fiscalYear}`)}
          </h2>
          <p className="text-xs text-slate-500">
            {tr(
              lang,
              `Calculé automatiquement en temps réel sur la base de ${entriesCount} écriture(s) comptable(s) du Livre Journal.`,
              `تم الحساب تلقائياً في الوقت الفعلي انطلاقاً من ${entriesCount} قيد محاسبي في دفتر اليومية.`,
              `Computed automatically in real time from ${entriesCount} journal entry(ies) in the General Journal.`
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={handleExportExcel}
          className="inline-flex items-center gap-2 bg-slate-900 text-white px-4 py-2.5 rounded-lg text-xs font-semibold hover:bg-black transition-colors whitespace-nowrap"
        >
          <Download className="w-4 h-4" />
          {tr(lang, 'Exporter Analyse Excel', 'تصدير التحليل (Excel)', 'Export Analysis Excel')}
        </button>
      </div>

      {/* Structural Equilibrium: FRNG / BFR / Trésorerie Nette / CAF */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: tr(
              lang,
              'Fonds de Roulement Net Global (FRNG)',
              'رأس المال العامل الصافي الإجمالي (FRNG)',
              'Net Working Capital (FRNG)'
            ),
            value: agg.frng,
            sub: tr(
              lang,
              `Cap. permanents (${agg.capitauxPermanents.toLocaleString()}) - Actifs NC (${agg.actifsNonCourants.toLocaleString()})`,
              `الأموال الدائمة (${agg.capitauxPermanents.toLocaleString()}) - الأصول غير الجارية (${agg.actifsNonCourants.toLocaleString()})`,
              `Permanent Capital (${agg.capitauxPermanents.toLocaleString()}) - Non-Current Assets (${agg.actifsNonCourants.toLocaleString()})`
            ),
            positiveGood: true,
          },
          {
            label: tr(
              lang,
              'Besoin en Fonds de Roulement (BFR)',
              'احتياج رأس المال العامل (BFR)',
              'Working Capital Requirement (BFR)'
            ),
            value: agg.bfr,
            sub: tr(
              lang,
              `Stocks + Créances (${(agg.stocks + agg.creancesTotales).toLocaleString()}) - Passif circulant`,
              `المخزونات + الذمم (${(agg.stocks + agg.creancesTotales).toLocaleString()}) - الخصوم الجارية`,
              `Inventories + Receivables (${(agg.stocks + agg.creancesTotales).toLocaleString()}) - Current Liabilities`
            ),
            positiveGood: false,
          },
          {
            label: tr(
              lang,
              'Trésorerie Nette (FRNG - BFR)',
              'الخزينة الصافية (FRNG - BFR)',
              'Net Cash Position (FRNG - BFR)'
            ),
            value: agg.tresorerieNette,
            sub: tr(
              lang,
              `Disponibilités Cl. 5 (${agg.disponibilites.toLocaleString()} DZD)`,
              `المتاحات النقدية الصنف 5 (${agg.disponibilites.toLocaleString()} دج)`,
              `Cash & Equivalents Cl. 5 (${agg.disponibilites.toLocaleString()} DZD)`
            ),
            positiveGood: true,
          },
          {
            label: tr(
              lang,
              "Capacité d'Autofinancement (CAF)",
              'القدرة على التمويل الذاتي (CAF)',
              'Cash Flow Capacity (CAF)'
            ),
            value: agg.capaciteAutofinancement,
            sub: tr(
              lang,
              `Résultat Net + Dotations amort. (${agg.dotationsAmortissements.toLocaleString()} DZD)`,
              `النتيجة الصافية + مخصصات الاهتلاك (${agg.dotationsAmortissements.toLocaleString()} دج)`,
              `Net Income + Depreciation (${agg.dotationsAmortissements.toLocaleString()} DZD)`
            ),
            positiveGood: true,
          },
        ].map((card) => {
          const isAlert = card.positiveGood ? card.value < 0 : card.value > agg.frng && agg.frng > 0;
          return (
            <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">{card.label}</span>
                <Scale className="w-4 h-4 text-indigo-600 shrink-0" />
              </div>
              <div
                className={`text-xl font-bold font-mono tabular-nums ${
                  isAlert ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {card.value.toLocaleString(undefined, { minimumFractionDigits: 2 })} DZD
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">{card.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Automatic Insights */}
      {analysis.insights.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {analysis.insights.map((ins, i) => {
            const style =
              ins.severity === 'critical'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : ins.severity === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : ins.severity === 'healthy'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-slate-50 border-slate-200 text-slate-800';
            const Icon =
              ins.severity === 'critical'
                ? AlertCircle
                : ins.severity === 'warning'
                  ? AlertTriangle
                  : ins.severity === 'healthy'
                    ? CheckCircle2
                    : Info;
            return (
              <div key={i} className={`border rounded-xl p-4 flex items-start gap-3 ${style}`}>
                <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-semibold">
                    {lang === 'ar' ? ins.titleAr : lang === 'en' ? ins.titleEn : ins.titleFr}
                  </div>
                  <div className="opacity-90 leading-relaxed">
                    {lang === 'ar' ? ins.detailAr : lang === 'en' ? ins.detailEn : ins.detailFr}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ratios Grid with Category Filter */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Tableau des Ratios Financiers Calculés',
                'مؤشرات ونسب التحليل المالي المحسوبة',
                'Computed Financial Ratios'
              )}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(CATEGORY_LABELS) as RatioCategoryFilter[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  categoryFilter === cat
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {CATEGORY_LABELS[cat][lang]}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredRatios.map((item) => {
            const badge = getStatusBadge(item.status, lang);
            return (
              <div
                key={item.id}
                className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3 hover:border-indigo-300 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800 leading-snug">
                    {lang === 'ar' ? item.labelAr : lang === 'en' ? item.labelEn : item.labelFr}
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[10px] font-semibold border rounded shrink-0 ${badge.cls}`}
                  >
                    {badge.text}
                  </span>
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                  {formatRatioValue(item, lang)}
                </div>
                <div className="space-y-0.5 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                  <div className="truncate" title={item.formula}>
                    {item.formula}
                  </div>
                  <div className="font-mono text-indigo-700">
                    {tr(lang, 'Norme :', 'المعيار:', 'Benchmark:')} {item.benchmark}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* SIG (Soldes Intermédiaires de Gestion) + Expense Structure */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">
              {tr(
                lang,
                'Soldes Intermédiaires de Gestion (SIG SCF)',
                'الأرصدة الوسيطة للتسيير (SIG SCF)',
                'Intermediate Management Balances (SIG SCF)'
              )}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className={`w-full ${lang === 'ar' ? 'text-right' : 'text-left'} text-xs`}>
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-3 w-20">{tr(lang, 'Code', 'الرمز', 'Code')}</th>
                  <th className="px-4 py-3">{tr(lang, 'Indicateur de Gestion', 'مؤشر التسيير', 'Management Indicator')}</th>
                  <th className="px-4 py-3 text-right">{tr(lang, 'Montant (DZD)', 'المبلغ (دج)', 'Amount (DZD)')}</th>
                  <th className="px-4 py-3 text-right w-24">{tr(lang, '% CA', '% رقم الأعمال', '% Rev.')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {analysis.sigRows.map((row) => (
                  <tr
                    key={row.code}
                    className={row.highlight ? 'bg-slate-50 font-semibold text-slate-900' : 'text-slate-700'}
                  >
                    <td className="px-4 py-3 font-mono text-indigo-700">{row.code}</td>
                    <td className="px-4 py-3">
                      {lang === 'ar' ? row.labelAr : lang === 'en' ? row.labelEn : row.labelFr}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {row.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                      {row.percentOfCa.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">
            {tr(
              lang,
              'Structure des Charges (Classe 6)',
              'هيكل الأعباء (الصنف 6)',
              'Expense Structure (Class 6)'
            )}
          </h3>
          <div className="space-y-3">
            {analysis.expenseBreakdown.map((exp) => (
              <div key={exp.code} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-700 font-medium truncate">
                    <span className="font-mono text-indigo-700 mr-1.5">{exp.code}</span>
                    {exp.label}
                  </span>
                  <span className="font-mono tabular-nums text-slate-900 font-semibold shrink-0">
                    {exp.sharePercent.toFixed(1)}%
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 rounded-full transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, exp.sharePercent))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
