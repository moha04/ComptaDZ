import React, { useMemo, useRef, useState } from 'react';
import {
  AssetsInventoryFxWorkspaceState,
  CompanyInfo,
  Contact,
  DlgIntegrationBatch,
  JournalEntry,
  Language,
} from '../types';
import {
  DlgComTransactionRow,
  PcPaieEmployeeRow,
  buildAutoEnginePreview,
  buildDlgComSyncBundle,
  buildPcPaieJournalEntries,
  getSampleDlgComCsv,
  getSamplePcPaieCsv,
  parseDlgComExcelFile,
  parseDlgComText,
  parsePcPaieExcelFile,
  parsePcPaieText,
} from '../utils/dlgIntegrationEngine';
import { round2 } from '../utils/assetsInventoryFxEngine';
import { tr } from '../utils/i18n';
import {
  ArrowDownToLine,
  Boxes,
  CheckCircle2,
  Coins,
  Cpu,
  FileSpreadsheet,
  History,
  Layers,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';

interface Props {
  lang: Language;
  activeDossierId: string;
  company: CompanyInfo;
  entries: JournalEntry[];
  opsState: AssetsInventoryFxWorkspaceState;
  contacts: Contact[];
  onPostEntries: (entries: JournalEntry[], auditNote: string) => void;
  onUpdateOpsState: (
    updater: (prev: AssetsInventoryFxWorkspaceState) => AssetsInventoryFxWorkspaceState
  ) => void;
  onAddContacts: (newContacts: Contact[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type SubTab = 'pc_paie' | 'dlg_com' | 'auto_engine';

export const DlgIntegrationsPanel: React.FC<Props> = ({
  lang,
  activeDossierId,
  company,
  entries,
  opsState,
  contacts,
  onPostEntries,
  onUpdateOpsState,
  onAddContacts,
  onNotify,
}) => {
  const isRTL = lang === 'ar';
  const [subTab, setSubTab] = useState<SubTab>('pc_paie');

  // --- PC PAIE STATE ---
  const [paieRawText, setPaieRawText] = useState('');
  const [paiePeriod, setPaiePeriod] = useState(`${company.fiscalYear}-03`);
  const [paieDate, setPaieDate] = useState(`${company.fiscalYear}-03-31`);
  const [paieJournalCode, setPaieJournalCode] = useState('O');
  const [paieParsedRows, setPaieParsedRows] = useState<PcPaieEmployeeRow[]>([]);
  const paieFileRef = useRef<HTMLInputElement>(null);

  // --- DLGCOM STATE ---
  const [dlgComRawText, setDlgComRawText] = useState('');
  const [autoSyncStock, setAutoSyncStock] = useState(true);
  const [dlgComParsedRows, setDlgComParsedRows] = useState<DlgComTransactionRow[]>([]);
  const dlgComFileRef = useRef<HTMLInputElement>(null);

  // --- AUTO ENGINE STATE ---
  const [autoPeriodKey, setAutoPeriodKey] = useState(`${company.fiscalYear}-03`);
  const [includeAutoDep, setIncludeAutoDep] = useState(true);
  const [includeAutoVat, setIncludeAutoVat] = useState(true);
  const [includeAutoFx, setIncludeAutoFx] = useState(true);

  const dossierAssets = useMemo(
    () => (opsState.assets || []).filter((a) => a.dossierId === activeDossierId),
    [opsState.assets, activeDossierId]
  );

  const dossierSkus = useMemo(
    () => (opsState.skus || []).filter((s) => s.dossierId === activeDossierId),
    [opsState.skus, activeDossierId]
  );

  const dossierFxInvoices = useMemo(
    () => (opsState.fxInvoices || []).filter((f) => f.dossierId === activeDossierId),
    [opsState.fxInvoices, activeDossierId]
  );

  const dossierBatches = useMemo(
    () => (opsState.dlgBatches || []).filter((b) => b.dossierId === activeDossierId),
    [opsState.dlgBatches, activeDossierId]
  );

  // Live PC Paie summary & generated entries
  const paieTotals = useMemo(() => {
    const gross = round2(paieParsedRows.reduce((s, r) => s + r.grossSalary, 0));
    const cnas9 = round2(paieParsedRows.reduce((s, r) => s + r.cnasEmployee9Pct, 0));
    const irg = round2(paieParsedRows.reduce((s, r) => s + r.irgSalaryTax, 0));
    const net = round2(gross - cnas9 - irg);
    const cnas26 = round2(paieParsedRows.reduce((s, r) => s + r.cnasEmployer26Pct, 0));
    return { gross, cnas9, irg, net, cnas26 };
  }, [paieParsedRows]);

  // Live DlgCom preview bundle
  const dlgComPreviewBundle = useMemo(() => {
    if (dlgComParsedRows.length === 0) return null;
    return buildDlgComSyncBundle({
      rows: dlgComParsedRows,
      dossierId: activeDossierId,
      existingContacts: contacts,
      existingSkus: dossierSkus,
      autoSyncStockMovements: autoSyncStock,
      lang,
    });
  }, [dlgComParsedRows, activeDossierId, contacts, dossierSkus, autoSyncStock, lang]);

  // Live Auto Engine preview
  const autoPreview = useMemo(() => {
    return buildAutoEnginePreview({
      assets: dossierAssets,
      fxInvoices: dossierFxInvoices,
      fxRates: opsState.fxRates || [],
      entries,
      dossierId: activeDossierId,
      periodKey: autoPeriodKey,
      lang,
    });
  }, [dossierAssets, dossierFxInvoices, opsState.fxRates, entries, activeDossierId, autoPeriodKey, lang]);

  // Handlers: PC Paie
  const handleParsePaieText = (text: string) => {
    setPaieRawText(text);
    const parsed = parsePcPaieText(text);
    setPaieParsedRows(parsed);
  };

  const handleUploadPaieFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parsePcPaieExcelFile(file);
      setPaieParsedRows(parsed);
      onNotify(
        parsed.length > 0 ? 'success' : 'info',
        tr(
          lang,
          `${parsed.length} bulletin(s) PC Paie analysé(s) depuis "${file.name}".`,
          `تم تحليل ${parsed.length} كشف راتب من ملف "${file.name}".`,
          `Parsed ${parsed.length} PC Paie payroll row(s) from "${file.name}".`
        )
      );
    } catch (err: any) {
      onNotify('error', err?.message || tr(lang, 'Erreur lecture fichier PC Paie.', 'خطأ في قراءة ملف PC Paie.', 'Failed to read PC Paie file.'));
    } finally {
      e.target.value = '';
    }
  };

  const handlePostPaieBatch = () => {
    if (paieParsedRows.length === 0) return;
    const generated = buildPcPaieJournalEntries({
      rows: paieParsedRows,
      periodKey: paiePeriod,
      date: paieDate,
      journalCode: paieJournalCode,
      lang,
    });
    if (generated.length === 0) return;

    const totalAmount = round2(
      generated.reduce((s, e) => s + e.lines.reduce((ld, l) => ld + (Number(l.debit) || 0), 0), 0)
    );
    onPostEntries(
      generated,
      `Import PC Paie ${paiePeriod} (${paieParsedRows.length} salariés · Brut ${paieTotals.gross.toLocaleString()} DZD)`
    );

    const batch: DlgIntegrationBatch = {
      id: `dlgb_paie_${Date.now().toString(36)}`,
      dossierId: activeDossierId,
      source: 'pc_paie',
      importedAt: new Date().toISOString(),
      period: paiePeriod,
      fileName: `PC_Paie_${paiePeriod}`,
      entryCount: generated.length,
      totalDebit: totalAmount,
      entryIds: generated.map((g) => g.id),
      notes: `${paieParsedRows.length} sal. · Brut ${paieTotals.gross.toLocaleString()} · CNAS 9% ${paieTotals.cnas9.toLocaleString()} · IRG ${paieTotals.irg.toLocaleString()} · Net ${paieTotals.net.toLocaleString()} · Pat 26% ${paieTotals.cnas26.toLocaleString()}`,
    };
    onUpdateOpsState((prev) => ({
      ...prev,
      dlgBatches: [batch, ...(prev.dlgBatches || [])],
    }));

    setPaieParsedRows([]);
    setPaieRawText('');
    onNotify(
      'success',
      tr(
        lang,
        `${generated.length} écriture(s) de paie PC Paie (${paiePeriod}) comptabilisées en 631/431/442/421 & 635.`,
        `تم ترحيل ${generated.length} قيد أجور من PC Paie لفترة ${paiePeriod} في الحسابات 631/431/442/421 و 635.`,
        `${generated.length} PC Paie payroll entry(ies) for ${paiePeriod} posted to 631/431/442/421 & 635.`
      )
    );
  };

  // Handlers: DlgCom
  const handleParseDlgComText = (text: string) => {
    setDlgComRawText(text);
    const parsed = parseDlgComText(text);
    setDlgComParsedRows(parsed);
  };

  const handleUploadDlgComFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseDlgComExcelFile(file);
      setDlgComParsedRows(parsed);
      onNotify(
        parsed.length > 0 ? 'success' : 'info',
        tr(
          lang,
          `${parsed.length} opération(s) DlgCom analysée(s) depuis "${file.name}".`,
          `تم تحليل ${parsed.length} عملية DlgCom من ملف "${file.name}".`,
          `Parsed ${parsed.length} DlgCom transaction(s) from "${file.name}".`
        )
      );
    } catch (err: any) {
      onNotify('error', err?.message || tr(lang, 'Erreur lecture fichier DlgCom.', 'خطأ في قراءة ملف DlgCom.', 'Failed to read DlgCom file.'));
    } finally {
      e.target.value = '';
    }
  };

  const handleCommitDlgComSync = () => {
    if (!dlgComPreviewBundle || dlgComPreviewBundle.entries.length === 0) return;

    if (dlgComPreviewBundle.newContacts.length > 0) {
      onAddContacts(dlgComPreviewBundle.newContacts);
    }

    onPostEntries(
      dlgComPreviewBundle.entries,
      `Synchronisation DlgCom (${dlgComParsedRows.length} doc(s) · ${dlgComPreviewBundle.entries.length} écriture(s))`
    );

    const totalDebit = round2(
      dlgComPreviewBundle.entries.reduce(
        (s, e) => s + e.lines.reduce((ld, l) => ld + (Number(l.debit) || 0), 0),
        0
      )
    );
    const batch: DlgIntegrationBatch = {
      id: `dlgb_com_${Date.now().toString(36)}`,
      dossierId: activeDossierId,
      source: 'dlg_com',
      importedAt: new Date().toISOString(),
      period: dlgComParsedRows[0]?.date?.slice(0, 7) || `${company.fiscalYear}-03`,
      fileName: `DlgCom_Sync_${new Date().toISOString().slice(0, 10)}`,
      entryCount: dlgComPreviewBundle.entries.length,
      totalDebit,
      entryIds: dlgComPreviewBundle.entries.map((e) => e.id),
      notes: `${dlgComParsedRows.length} doc(s) · ${dlgComPreviewBundle.newContacts.length} tiers · ${dlgComPreviewBundle.newSkus.length} SKU · ${dlgComPreviewBundle.newMovements.length} mvt(s) stock`,
    };

    onUpdateOpsState((prev) => ({
      ...prev,
      skus: [...dlgComPreviewBundle.newSkus, ...(prev.skus || [])],
      movements: [...dlgComPreviewBundle.newMovements, ...(prev.movements || [])],
      dlgBatches: [batch, ...(prev.dlgBatches || [])],
    }));

    setDlgComParsedRows([]);
    setDlgComRawText('');
    onNotify(
      'success',
      tr(
        lang,
        `Synchronisation DlgCom réussie : ${dlgComPreviewBundle.entries.length} écriture(s), ${dlgComPreviewBundle.newContacts.length} tiers, ${dlgComPreviewBundle.newMovements.length} mvt(s) stock.`,
        `تمت مزامنة DlgCom بنجاح: ${dlgComPreviewBundle.entries.length} قيد، ${dlgComPreviewBundle.newContacts.length} متعامل، ${dlgComPreviewBundle.newMovements.length} حركة مخزون.`,
        `DlgCom sync complete: ${dlgComPreviewBundle.entries.length} entry(ies), ${dlgComPreviewBundle.newContacts.length} contact(s), ${dlgComPreviewBundle.newMovements.length} stock movement(s).`
      )
    );
  };

  // Handlers: Auto Entries Engine
  const handlePostSelectedAutoEntries = () => {
    const selected: JournalEntry[] = [];
    let postedDepIds: string[] = [];

    if (includeAutoDep && autoPreview.dep.entry) {
      selected.push(autoPreview.dep.entry);
      postedDepIds = autoPreview.dep.postedAssetIds;
    }
    if (includeAutoVat && autoPreview.vat.entry) {
      selected.push(autoPreview.vat.entry);
    }
    if (includeAutoFx && autoPreview.fxEntry) {
      selected.push(autoPreview.fxEntry);
    }

    if (selected.length === 0) {
      onNotify(
        'info',
        tr(
          lang,
          'Aucune écriture automatique éligible sélectionnée pour cette période.',
          'لا توجد أي قيود تلقائية مؤهلة ومحددة لهذه الفترة.',
          'No eligible automatic entries selected for this period.'
        )
      );
      return;
    }

    onPostEntries(
      selected,
      `Génération automatique DLG (${autoPeriodKey}) : ${selected.length} écriture(s)`
    );

    const totalAmt = round2(
      selected.reduce(
        (s, e) => s + e.lines.reduce((ld, l) => ld + (Number(l.debit) || 0), 0),
        0
      )
    );

    const batch: DlgIntegrationBatch = {
      id: `dlgb_auto_${Date.now().toString(36)}`,
      dossierId: activeDossierId,
      source: 'auto_engine',
      importedAt: new Date().toISOString(),
      period: autoPeriodKey,
      fileName: `Auto_Batch_${autoPeriodKey}`,
      entryCount: selected.length,
      totalDebit: totalAmt,
      entryIds: selected.map((s) => s.id),
      notes: [
        includeAutoDep && autoPreview.dep.entry ? `Amort. ${autoPreview.dep.totalCharge.toLocaleString()} DZD` : null,
        includeAutoVat && autoPreview.vat.entry ? `TVA G50 ${autoPreview.vat.vatPayable.toLocaleString()} DZD` : null,
        includeAutoFx && autoPreview.fxEntry ? 'Rééval. Devises 666/766' : null,
      ]
        .filter(Boolean)
        .join(' · '),
    };

    const depSet = new Set(postedDepIds);
    const nowIso = new Date().toISOString();
    onUpdateOpsState((prev) => ({
      ...prev,
      assets:
        depSet.size > 0
          ? (prev.assets || []).map((a) =>
              depSet.has(a.id)
                ? {
                    ...a,
                    postedPeriods: Array.from(new Set([...(a.postedPeriods || []), autoPeriodKey])),
                    updatedAt: nowIso,
                  }
                : a
            )
          : prev.assets,
      dlgBatches: [batch, ...(prev.dlgBatches || [])],
    }));

    onNotify(
      'success',
      tr(
        lang,
        `${selected.length} écriture(s) automatique(s) générée(s) et comptabilisée(s) pour ${autoPeriodKey}.`,
        `تم توليد وترحيل ${selected.length} قيد تلقائي لفترة ${autoPeriodKey}.`,
        `${selected.length} automatic journal entry(ies) generated and posted for ${autoPeriodKey}.`
      )
    );
  };

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Header & Sub-tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {tr(
              lang,
              'Intégration Logiciels DLG (PC Paie · DlgCom · Moteur Auto)',
              'التكامل مع برامج DLG (PC Paie للأجور · DlgCom للمبيعات والمخزون · التوليد التلقائي)',
              'DLG Software Integrations (PC Paie · DlgCom · Auto Engine)'
            )}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              lang,
              'Importez les journaux de paie PC Paie, synchronisez les ventes/achats/stocks DlgCom et générez les écritures périodiques automatiques SCF.',
              'استورد قيود الأجور من PC Paie، زامن المبيعات والمشتريات والمخزون مع DlgCom، وولّد القيود الدورية التلقائية وفق SCF.',
              'Import PC Paie payroll batches, synchronize DlgCom sales/purchases/inventory, and auto-generate periodic SCF entries.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              {
                id: 'pc_paie',
                label: tr(lang, 'PC Paie (Salaires)', 'PC Paie (الأجور)', 'PC Paie (Payroll)'),
                icon: Users,
              },
              {
                id: 'dlg_com',
                label: tr(lang, 'DlgCom (Ventes & Stock)', 'DlgCom (المبيعات والمخزون)', 'DlgCom (Sales & Stock)'),
                icon: Boxes,
              },
              {
                id: 'auto_engine',
                label: tr(lang, 'Générateur Auto SCF', 'توليد القيود التلقائية', 'Auto Entries Hub'),
                icon: Cpu,
              },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  subTab === t.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: PC PAIE IMPORT                                                 */}
      {/* ===================================================================== */}
      {subTab === 'pc_paie' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tr(
                    lang,
                    'Import des Écritures de Paie PC Paie (631 · 431 · 442 · 421 & 635)',
                    'استيراد قيود الأجور من PC Paie (631 · 431 · 442 · 421 و 635)',
                    'PC Paie Payroll Import (631 · 431 · 442 · 421 & 635)'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Importez un export Excel (.xlsx) ou CSV/TXT depuis PC Paie ou collez le tableau des salaires.',
                    'استورد ملف Excel أو CSV/TXT من برنامج PC Paie أو الصق جدول الأجور للمعاينة والترحيل التلقائي.',
                    'Upload an Excel (.xlsx) or CSV/TXT export from PC Paie, or paste the payroll table below.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={paieFileRef}
                  type="file"
                  accept=".csv,.txt,.xlsx,.xls"
                  onChange={handleUploadPaieFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => handleParsePaieText(getSamplePcPaieCsv())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {tr(lang, 'Charger exemple PC Paie', 'تحميل نموذج PC Paie', 'Load PC Paie Sample')}
                </button>
                <button
                  type="button"
                  onClick={() => paieFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {tr(lang, 'Importer Excel / CSV', 'استيراد Excel / CSV', 'Import Excel / CSV')}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Mois de paie', 'شهر الأجور', 'Payroll Period')}
                </label>
                <input
                  type="month"
                  value={paiePeriod}
                  onChange={(e) => {
                    setPaiePeriod(e.target.value);
                    const [y, m] = e.target.value.split('-');
                    if (y && m) {
                      const ld = new Date(Number(y), Number(m), 0).getDate();
                      setPaieDate(`${e.target.value}-${String(ld).padStart(2, '0')}`);
                    }
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Date comptable', 'تاريخ القيد', 'Posting Date')}
                </label>
                <input
                  type="date"
                  value={paieDate}
                  onChange={(e) => setPaieDate(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Code Journal cible', 'رمز اليومية المستهدفة', 'Target Journal')}
                </label>
                <input
                  type="text"
                  value={paieJournalCode}
                  onChange={(e) => setPaieJournalCode(e.target.value.toUpperCase())}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono font-bold outline-none focus:border-indigo-600"
                />
              </div>
            </div>

            <textarea
              rows={4}
              value={paieRawText}
              onChange={(e) => handleParsePaieText(e.target.value)}
              placeholder="MATRICULE;NOM_PRENOM;SALAIRE_BRUT;CNAS_9_PCT;IRG_SALAIRE;NET_A_PAYER;CNAS_PATRONALE_26"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono text-slate-800 outline-none focus:border-indigo-600"
            />

            {paieParsedRows.length > 0 && (
              <div className="space-y-4 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {[
                    { label: tr(lang, 'Brut (631)', 'الإجمالي (631)', 'Gross (631)'), val: paieTotals.gross, cls: 'text-slate-900' },
                    { label: tr(lang, 'CNAS Sal. 9% (431)', 'الضمان 9% (431)', 'CNAS Emp 9%'), val: paieTotals.cnas9, cls: 'text-indigo-700' },
                    { label: tr(lang, 'IRG Salaires (442)', 'ضريبة IRG (442)', 'IRG Tax (442)'), val: paieTotals.irg, cls: 'text-amber-700' },
                    { label: tr(lang, 'Net à payer (421)', 'الصافي للدفع (421)', 'Net Payable (421)'), val: paieTotals.net, cls: 'text-emerald-700' },
                    { label: tr(lang, 'CNAS Pat. 26% (635)', 'أعباء 26% (635)', 'Employer 26% (635)'), val: paieTotals.cnas26, cls: 'text-slate-700' },
                  ].map((k, idx) => (
                    <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <p className="text-[11px] text-slate-500">{k.label}</p>
                      <p className={`text-sm font-bold font-mono tabular-nums ${k.cls}`}>
                        {k.val.toLocaleString()} DZD
                      </p>
                    </div>
                  ))}
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">{tr(lang, 'Matricule', 'الرقم', 'ID')}</th>
                        <th className="px-3 py-2">{tr(lang, 'Salarié', 'الموظف', 'Employee')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Brut', 'الإجمالي', 'Gross')}</th>
                        <th className="px-3 py-2 text-right">CNAS 9%</th>
                        <th className="px-3 py-2 text-right">IRG</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Net', 'الصافي', 'Net')}</th>
                        <th className="px-3 py-2 text-right">CNAS 26%</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paieParsedRows.map((r, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono text-indigo-700">{r.matricule}</td>
                          <td className="px-3 py-2 font-medium text-slate-900">{r.fullName}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.grossSalary.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.cnasEmployee9Pct.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.irgSalaryTax.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700">{r.netPayable.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">{r.cnasEmployer26Pct.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handlePostPaieBatch}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap"
                  >
                    <ArrowDownToLine className="w-4 h-4" />
                    {tr(lang, 'Importer & Comptabiliser la Paie', 'استيراد وترحيل قيود الأجور', 'Import & Post Payroll Entries')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: DLGCOM IMPORT & AUTO STOCK SYNC                                */}
      {/* ===================================================================== */}
      {subTab === 'dlg_com' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tr(
                    lang,
                    'Synchronisation DlgCom (Factures Ventes/Achats, Tiers & Stocks)',
                    'التكامل التلقائي مع DlgCom (فواتير البيع والشراء، المتعاملين والمخزون)',
                    'DlgCom Integration (Sales/Purchase Invoices, Contacts & Stock)'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Crée automatiquement les nouveaux clients (411), fournisseurs (401), articles SKU et comptabilise les factures et sorties CMV (600/30).',
                    'ينشئ تلقائياً الزبائن (411) والموردين (401) والمواد (SKU) ويرحل الفواتير وحركات تكلفة المبيعات (600/30).',
                    'Auto-creates missing clients (411), suppliers (401), SKUs, and posts invoices plus perpetual COGS movements (600/30).'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={dlgComFileRef}
                  type="file"
                  accept=".csv,.txt,.xlsx,.xls"
                  onChange={handleUploadDlgComFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => handleParseDlgComText(getSampleDlgComCsv())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {tr(lang, 'Charger exemple DlgCom', 'تحميل نموذج DlgCom', 'Load DlgCom Sample')}
                </button>
                <button
                  type="button"
                  onClick={() => dlgComFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-black rounded-lg whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {tr(lang, 'Importer fichier DlgCom', 'استيراد ملف DlgCom', 'Import DlgCom File')}
                </button>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={autoSyncStock}
                onChange={(e) => setAutoSyncStock(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600"
              />
              {tr(
                lang,
                'Synchroniser automatiquement les mouvements de stock et écritures CMV (600/30)',
                'مزامنة حركات المخزون وتكلفة المبيعات (600/30) تلقائياً',
                'Automatically sync stock movements and COGS (600/30) entries'
              )}
            </label>

            <textarea
              rows={4}
              value={dlgComRawText}
              onChange={(e) => handleParseDlgComText(e.target.value)}
              placeholder="TYPE;NUM_DOC;DATE;TIERS;CODE_SKU;DESIGNATION;QTE;HT;TVA;TIMBRE;TTC;COUT_REVIENT"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono text-slate-800 outline-none focus:border-indigo-600"
            />

            {dlgComPreviewBundle && dlgComParsedRows.length > 0 && (
              <div className="space-y-4 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="text-[11px] text-slate-500">
                      {tr(lang, 'Documents DlgCom', 'وثائق DlgCom', 'DlgCom Docs')}
                    </p>
                    <p className="text-base font-bold font-mono text-slate-900">{dlgComParsedRows.length}</p>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="text-[11px] text-slate-500">
                      {tr(lang, 'Écritures générées', 'القيود المولّدة', 'Generated Entries')}
                    </p>
                    <p className="text-base font-bold font-mono text-indigo-700">{dlgComPreviewBundle.entries.length}</p>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="text-[11px] text-slate-500">
                      {tr(lang, 'Nouveaux Tiers / SKUs', 'متعاملون / مواد جديدة', 'New Contacts / SKUs')}
                    </p>
                    <p className="text-base font-bold font-mono text-amber-700">
                      {dlgComPreviewBundle.newContacts.length} / {dlgComPreviewBundle.newSkus.length}
                    </p>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="text-[11px] text-slate-500">
                      {tr(lang, 'Mouvements Stock', 'حركات المخزون', 'Stock Movements')}
                    </p>
                    <p className="text-base font-bold font-mono text-emerald-700">
                      {dlgComPreviewBundle.newMovements.length}
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">{tr(lang, 'Type', 'النوع', 'Type')}</th>
                        <th className="px-3 py-2">{tr(lang, 'N° Doc', 'رقم الوثيقة', 'Doc #')}</th>
                        <th className="px-3 py-2">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                        <th className="px-3 py-2">{tr(lang, 'Tiers', 'المتعامل', 'Party')}</th>
                        <th className="px-3 py-2">{tr(lang, 'Article SKU', 'المادة', 'SKU')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Qté', 'الكمية', 'Qty')}</th>
                        <th className="px-3 py-2 text-right">HT</th>
                        <th className="px-3 py-2 text-right">TVA</th>
                        <th className="px-3 py-2 text-right">TTC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dlgComParsedRows.map((r, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono font-bold uppercase text-indigo-700">{r.docType}</td>
                          <td className="px-3 py-2 font-mono">{r.docNumber}</td>
                          <td className="px-3 py-2 font-mono">{r.date}</td>
                          <td className="px-3 py-2 font-medium text-slate-900">{r.partyName}</td>
                          <td className="px-3 py-2">{r.skuCode} · {r.skuName}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.quantity}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.amountHt.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{r.vatAmount.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">{r.amountTtc.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleCommitDlgComSync}
                    className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap"
                  >
                    <Layers className="w-4 h-4" />
                    {tr(lang, 'Synchroniser DlgCom & Comptabiliser', 'مزامنة DlgCom وترحيل القيود', 'Sync DlgCom & Post Entries')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: AUTOMATIC ENTRIES GENERATOR HUB                                */}
      {/* ===================================================================== */}
      {subTab === 'auto_engine' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tr(
                    lang,
                    'Générateur Automatique d’Écritures Périodiques SCF',
                    'مولد القيود التلقائية الدورية (الاهتلاكات، تصفية TVA، فروقات الصرف)',
                    'Automatic Periodic SCF Journal Generator'
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  {tr(
                    lang,
                    'Calcule et génère en un lot les dotations aux amortissements (681/28x), la centralisation TVA G50 (4457/4456/4455) et la réévaluation devises (666/766).',
                    'يحسب ويولّد دفعة واحدة مخصصات الاهتلاك (681/28x)، تصفية TVA الشهرية G50 (4457/4456/4455) وإعادة تقييم العملات (666/766).',
                    'Computes and batch-posts depreciation (681/28x), monthly VAT G50 liquidation (4457/4456/4455), and FX revaluation (666/766).'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600">
                  {tr(lang, 'Période :', 'الفترة:', 'Period:')}
                </label>
                <input
                  type="month"
                  value={autoPeriodKey}
                  onChange={(e) => setAutoPeriodKey(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono outline-none focus:border-indigo-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Card 1: Depreciation */}
              <label className="border border-slate-200 rounded-xl p-4 space-y-2 cursor-pointer hover:border-indigo-300 bg-slate-50/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                    {tr(lang, 'Dotations Amortissements (681/28x)', 'مخصصات الاهتلاك (681/28x)', 'Depreciation (681/28x)')}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeAutoDep}
                    onChange={(e) => setIncludeAutoDep(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                </div>
                <p className="text-lg font-bold font-mono tabular-nums text-indigo-700">
                  {autoPreview.dep.totalCharge.toLocaleString()} DZD
                </p>
                <p className="text-[11px] text-slate-500">
                  {autoPreview.dep.entry
                    ? `${autoPreview.dep.postedAssetIds.length} ${tr(lang, 'actif(s) éligible(s)', 'أصل مؤهل', 'eligible asset(s)')}`
                    : tr(lang, 'Aucune dotation restante sur ce mois', 'لا توجد مخصصات متبقية لهذا الشهر', 'No remaining depreciation for this month')}
                </p>
              </label>

              {/* Card 2: Monthly VAT Liquidation */}
              <label className="border border-slate-200 rounded-xl p-4 space-y-2 cursor-pointer hover:border-indigo-300 bg-slate-50/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    {tr(lang, 'Liquidation TVA G50 (4455)', 'تصفية TVA G50 (4455)', 'VAT Liquidation G50 (4455)')}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeAutoVat}
                    onChange={(e) => setIncludeAutoVat(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                </div>
                <p className="text-lg font-bold font-mono tabular-nums text-emerald-700">
                  {autoPreview.vat.vatPayable.toLocaleString()} DZD
                </p>
                <p className="text-[11px] text-slate-500">
                  4457: {autoPreview.vat.vatCollected.toLocaleString()} · 4456: {autoPreview.vat.vatDeductible.toLocaleString()}
                </p>
              </label>

              {/* Card 3: FX Revaluation */}
              <label className="border border-slate-200 rounded-xl p-4 space-y-2 cursor-pointer hover:border-indigo-300 bg-slate-50/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <Coins className="w-4 h-4 text-amber-600" />
                    {tr(lang, 'Réévaluation Devises (666/766)', 'إعادة تقييم العملات (666/766)', 'FX Revaluation (666/766)')}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeAutoFx}
                    onChange={(e) => setIncludeAutoFx(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                </div>
                <p className="text-lg font-bold font-mono tabular-nums text-amber-700">
                  {autoPreview.fxEntry
                    ? `${autoPreview.fxEntry.lines.reduce((s, l) => s + l.debit, 0).toLocaleString()} DZD`
                    : '0 DZD'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {autoPreview.fxEntry
                    ? tr(lang, 'Écriture latente prête à passer', 'قيد إعادة التقييم جاهز للترحيل', 'Unrealized FX entry ready')
                    : tr(lang, 'Aucun écart de change latent', 'لا توجد فروقات صرف كامنة', 'No open FX revaluation variance')}
                </p>
              </label>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handlePostSelectedAutoEntries}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap"
              >
                <Cpu className="w-4 h-4" />
                {tr(
                  lang,
                  'Générer & Comptabiliser la sélection',
                  'توليد وترحيل القيود المحددة',
                  'Generate & Post Selected Entries'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* IMPORTED BATCH HISTORY                                                */}
      {/* ===================================================================== */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">
            {tr(lang, 'Historique des Imports & Générations DLG', 'سجل عمليات الاستيراد والتوليد DLG', 'DLG Import & Auto-Generation History')} ({dossierBatches.length})
          </h3>
        </div>
        {dossierBatches.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {tr(
              lang,
              'Aucun lot importé ou généré pour le moment.',
              'لم يتم استيراد أو توليد أي دفعة حتى الآن.',
              'No batches imported or generated yet.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full text-xs ${isRTL ? 'text-right' : 'text-left'}`}>
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">{tr(lang, 'Source', 'المصدر', 'Source')}</th>
                  <th className="px-4 py-2.5">{tr(lang, 'Période', 'الفترة', 'Period')}</th>
                  <th className="px-4 py-2.5">{tr(lang, 'Lignes / Écritures', 'الأسطر / القيود', 'Rows / Entries')}</th>
                  <th className="px-4 py-2.5 text-right">{tr(lang, 'Montant Total', 'المبلغ الإجمالي', 'Total Amount')}</th>
                  <th className="px-4 py-2.5">{tr(lang, 'Détails', 'التفاصيل', 'Summary')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dossierBatches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-bold text-indigo-700 uppercase">{b.source}</td>
                    <td className="px-4 py-2.5 font-mono">{b.period}</td>
                    <td className="px-4 py-2.5 font-mono">
                      {b.entryCount} {tr(lang, 'écr.', 'قيد', 'ent.')}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      {b.totalDebit.toLocaleString()} DZD
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{b.notes || b.fileName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
