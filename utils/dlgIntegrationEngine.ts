import * as XLSX from 'xlsx';
import {
  Contact,
  EntryStatus,
  FixedAssetItem,
  FxInvoiceItem,
  FxRateEntry,
  InventoryCategory,
  InventoryMovement,
  InventorySku,
  JournalEntry,
  JournalLine,
  Language,
} from '../types';
import { formatAuxiliaryCode, normalizeContactsWithCodes } from './accountingBooks';
import {
  INVENTORY_CATEGORY_META,
  buildDefaultBarcode,
  buildDepreciationJournalEntriesForPeriod,
  buildFxRevaluationJournalEntry,
  computePeriodEndFxRevaluation,
  round2,
} from './assetsInventoryFxEngine';

// ============================================================================
// 1. PC PAIE IMPORT PARSER & SCF PAYROLL JOURNAL ENTRY BUILDER
// ============================================================================

export interface PcPaieEmployeeRow {
  matricule: string;
  fullName: string;
  grossSalary: number; // Salaire brut / imposable base (631)
  cnasEmployee9Pct: number; // 431 (9%)
  irgSalaryTax: number; // 442
  netPayable: number; // 421
  cnasEmployer26Pct: number; // 635 / 431 (26%)
}

export function getSamplePcPaieCsv(): string {
  return [
    'MATRICULE;NOM_PRENOM;SALAIRE_BRUT;CNAS_9_PCT;IRG_SALAIRE;NET_A_PAYER;CNAS_PATRONALE_26',
    'EMP-001;BENALI KARIM;85000;7650;10240;67110;22100',
    'EMP-002;MANSOURI AMINA;120000;10800;19850;89350;31200',
    'EMP-003;KADRI YACINE;65000;5850;5120;54030;16900',
  ].join('\n');
}

function splitRowLine(line: string): string[] {
  const sep = line.includes(';') ? ';' : line.includes('\t') ? '\t' : ',';
  return line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
}

function parseNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const clean = String(v ?? '')
    .replace(/\s+/g, '')
    .replace(',', '.');
  const n = parseFloat(clean);
  return Number.isFinite(n) ? round2(n) : 0;
}

export function parsePcPaieText(rawText: string): PcPaieEmployeeRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstCells = splitRowLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader = firstCells.some(
    (c) => c.includes('brut') || c.includes('nom') || c.includes('irg') || c.includes('cnas')
  );
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const rows: PcPaieEmployeeRow[] = [];
  for (const line of dataLines) {
    const cells = splitRowLine(line);
    if (cells.length < 3) continue;
    const matricule = cells[0] || `EMP-${rows.length + 1}`;
    const fullName = cells[1] || `Salarié ${rows.length + 1}`;
    const gross = parseNum(cells[2]);
    const cnas9 = cells[3] !== undefined && cells[3] !== '' ? parseNum(cells[3]) : round2(gross * 0.09);
    const irg = parseNum(cells[4]);
    const net =
      cells[5] !== undefined && cells[5] !== ''
        ? parseNum(cells[5])
        : round2(gross - cnas9 - irg);
    const cnas26 =
      cells[6] !== undefined && cells[6] !== '' ? parseNum(cells[6]) : round2(gross * 0.26);

    if (gross <= 0 && net <= 0) continue;
    rows.push({
      matricule,
      fullName,
      grossSalary: round2(gross),
      cnasEmployee9Pct: round2(cnas9),
      irgSalaryTax: round2(irg),
      netPayable: round2(net),
      cnasEmployer26Pct: round2(cnas26),
    });
  }
  return rows;
}

export async function parsePcPaieExcelFile(file: File): Promise<PcPaieEmployeeRow[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parsePcPaieText(await file.text());
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
  return json
    .map((r, idx) => {
      const keys = Object.keys(r);
      const findVal = (patterns: string[]) => {
        const k = keys.find((key) =>
          patterns.some((p) => key.toLowerCase().includes(p))
        );
        return k ? r[k] : undefined;
      };
      const gross = parseNum(findVal(['brut', 'gross', 'salaire']));
      const cnas9 = parseNum(findVal(['cnas_9', 'cnas sal', 'retenue'])) || round2(gross * 0.09);
      const irg = parseNum(findVal(['irg']));
      const net = parseNum(findVal(['net'])) || round2(gross - cnas9 - irg);
      const cnas26 = parseNum(findVal(['patron', '26', 'employeur'])) || round2(gross * 0.26);
      return {
        matricule: String(findVal(['mat', 'id', 'code']) || `EMP-${idx + 1}`),
        fullName: String(findVal(['nom', 'name', 'salarie', 'employe']) || `Salarié ${idx + 1}`),
        grossSalary: round2(gross),
        cnasEmployee9Pct: round2(cnas9),
        irgSalaryTax: round2(irg),
        netPayable: round2(net),
        cnasEmployer26Pct: round2(cnas26),
      };
    })
    .filter((r) => r.grossSalary > 0 || r.netPayable > 0);
}

export function buildPcPaieJournalEntries(params: {
  rows: PcPaieEmployeeRow[];
  periodKey: string; // 'YYYY-MM'
  date: string;
  journalCode?: string;
  lang?: Language;
}): JournalEntry[] {
  const { rows, periodKey, date, journalCode = 'O', lang = 'fr' } = params;
  if (rows.length === 0) return [];

  const totalGross = round2(rows.reduce((s, r) => s + r.grossSalary, 0));
  const totalCnas9 = round2(rows.reduce((s, r) => s + r.cnasEmployee9Pct, 0));
  const totalIrg = round2(rows.reduce((s, r) => s + r.irgSalaryTax, 0));
  // Ensure strict double-entry precision on net payable
  const totalNet = round2(totalGross - totalCnas9 - totalIrg);
  const totalCnas26 = round2(rows.reduce((s, r) => s + r.cnasEmployer26Pct, 0));

  const payrollEntry: JournalEntry = {
    id: `pcpaie_sal_${Date.now().toString(36)}`,
    date,
    journalCode,
    folioNumber: 1,
    lineReference: `PAIE-${periodKey}`,
    description:
      lang === 'ar'
        ? `استيراد أجور PC Paie لفترة ${periodKey} (${rows.length} موظف)`
        : lang === 'en'
        ? `PC Paie Payroll Import for ${periodKey} (${rows.length} employees)`
        : `Import Paie PC Paie — Période ${periodKey} (${rows.length} salariés)`,
    status: EntryStatus.CONFIRMED,
    sourceType: 'excel',
    lines: [
      {
        id: 'pp_631',
        accountCode: '631',
        accountName:
          lang === 'ar' ? 'أجور المستخدمين (الأجر الإجمالي)' : 'Rémunérations du personnel (Brut)',
        debit: totalGross,
        credit: 0,
      },
      {
        id: 'pp_431',
        accountCode: '431',
        accountName:
          lang === 'ar' ? 'الضمان الاجتماعي CNAS (9% أجراء)' : 'Sécurité sociale CNAS (Part salariale 9%)',
        debit: 0,
        credit: totalCnas9,
      },
      {
        id: 'pp_442',
        accountCode: '442',
        accountName:
          lang === 'ar' ? 'الضريبة على الدخل الإجمالي للأجور IRG' : 'État, IRG retenu sur salaires',
        debit: 0,
        credit: totalIrg,
      },
      {
        id: 'pp_421',
        accountCode: '421',
        accountName:
          lang === 'ar' ? 'المستخدمون — الأجور المستحقة (الصافي)' : 'Personnel — Rémunérations dues (Net à payer)',
        debit: 0,
        credit: totalNet,
      },
    ],
  };

  const employerEntry: JournalEntry = {
    id: `pcpaie_pat_${Date.now().toString(36)}`,
    date,
    journalCode,
    folioNumber: 1,
    lineReference: `CNAS-PAT-${periodKey}`,
    description:
      lang === 'ar'
        ? `اشتراكات الضمان الاجتماعي (حصة رب العمل 26%) — ${periodKey}`
        : lang === 'en'
        ? `Employer CNAS Social Charges (26%) — ${periodKey}`
        : `Charges sociales patronales CNAS (26%) PC Paie — ${periodKey}`,
    status: EntryStatus.CONFIRMED,
    sourceType: 'excel',
    lines: [
      {
        id: 'pp_635',
        accountCode: '635',
        accountName:
          lang === 'ar' ? 'الاشتراكات في الهيئات الاجتماعية (26%)' : 'Cotisations aux organismes sociaux (26%)',
        debit: totalCnas26,
        credit: 0,
      },
      {
        id: 'pp_431_pat',
        accountCode: '431',
        accountName:
          lang === 'ar' ? 'الضمان الاجتماعي CNAS (26%)' : 'Sécurité sociale CNAS (Part patronale 26%)',
        debit: 0,
        credit: totalCnas26,
      },
    ],
  };

  return totalCnas26 > 0 ? [payrollEntry, employerEntry] : [payrollEntry];
}

// ============================================================================
// 2. DLGCOM IMPORT & AUTOMATIC SALES / STOCK INTEGRATION ENGINE
// ============================================================================

export interface DlgComTransactionRow {
  docNumber: string;
  date: string;
  docType: 'sale' | 'purchase' | 'stock_in' | 'stock_out';
  partyName: string;
  skuCode: string;
  skuName: string;
  quantity: number;
  amountHt: number;
  vatAmount: number;
  timbreAmount: number;
  amountTtc: number;
  cogsCost: number;
}

export function getSampleDlgComCsv(): string {
  return [
    'TYPE;NUM_DOC;DATE;TIERS;CODE_SKU;DESIGNATION;QTE;HT;TVA;TIMBRE;TTC;COUT_REVIENT',
    'VENTE;BL-2025-101;2025-03-05;SARL DISTRI DZ;ART-001;Climatiseur Split 12000 BTU;5;250000;47500;0;297500;175000',
    'VENTE;FC-2025-102;2025-03-08;EURL TECHNO ALGER;ART-002;Imprimante Laser Réseau;3;90000;17100;0;107100;60000',
    'ACHAT;FA-2025-044;2025-03-02;SONELGAZ SPA;ART-001;Climatiseur Split 12000 BTU;10;350000;66500;0;416500;350000',
  ].join('\n');
}

export function parseDlgComText(rawText: string): DlgComTransactionRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const firstCells = splitRowLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader = firstCells.some(
    (c) => c.includes('type') || c.includes('num') || c.includes('tiers') || c.includes('ttc')
  );
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const rows: DlgComTransactionRow[] = [];
  for (const line of dataLines) {
    const cells = splitRowLine(line);
    if (cells.length < 7) continue;
    const rawType = (cells[0] || '').toLowerCase();
    const docType: DlgComTransactionRow['docType'] = rawType.includes('achat') || rawType.includes('buy')
      ? 'purchase'
      : rawType.includes('entree') || rawType.includes('stock_in')
      ? 'stock_in'
      : rawType.includes('sortie') || rawType.includes('stock_out')
      ? 'stock_out'
      : 'sale';

    const ht = parseNum(cells[7]);
    const vat = parseNum(cells[8]);
    const timbre = parseNum(cells[9]);
    const ttc = parseNum(cells[10]) || round2(ht + vat + timbre);
    const cogs = parseNum(cells[11]);

    rows.push({
      docType,
      docNumber: cells[1] || `DLG-${rows.length + 1}`,
      date: cells[2] || new Date().toISOString().slice(0, 10),
      partyName: cells[3] || 'Client Divers',
      skuCode: cells[4] || `SKU-${rows.length + 1}`,
      skuName: cells[5] || cells[4] || 'Article DlgCom',
      quantity: Math.max(0, parseNum(cells[6])),
      amountHt: round2(ht),
      vatAmount: round2(vat),
      timbreAmount: round2(timbre),
      amountTtc: round2(ttc),
      cogsCost: round2(cogs),
    });
  }
  return rows;
}

export async function parseDlgComExcelFile(file: File): Promise<DlgComTransactionRow[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseDlgComText(await file.text());
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
  return json
    .map((r, idx) => {
      const keys = Object.keys(r);
      const findVal = (patterns: string[]) => {
        const k = keys.find((key) =>
          patterns.some((p) => key.toLowerCase().includes(p))
        );
        return k ? r[k] : undefined;
      };
      const rawType = String(findVal(['type', 'op']) || 'vente').toLowerCase();
      const docType: DlgComTransactionRow['docType'] = rawType.includes('achat')
        ? 'purchase'
        : 'sale';
      const ht = parseNum(findVal(['ht']));
      const vat = parseNum(findVal(['tva', 'vat']));
      const timbre = parseNum(findVal(['timbre']));
      const ttc = parseNum(findVal(['ttc'])) || round2(ht + vat + timbre);
      return {
        docType,
        docNumber: String(findVal(['num', 'doc', 'fac']) || `DLG-${idx + 1}`),
        date: String(findVal(['date']) || new Date().toISOString().slice(0, 10)).slice(0, 10),
        partyName: String(findVal(['tiers', 'client', 'fourn', 'party']) || 'Tiers DlgCom'),
        skuCode: String(findVal(['sku', 'code_art', 'art']) || `SKU-${idx + 1}`),
        skuName: String(findVal(['desig', 'lib', 'name']) || 'Article DlgCom'),
        quantity: Math.max(0, parseNum(findVal(['qte', 'qty']))),
        amountHt: round2(ht),
        vatAmount: round2(vat),
        timbreAmount: round2(timbre),
        amountTtc: round2(ttc),
        cogsCost: round2(parseNum(findVal(['cout', 'cogs', 'cmv']))),
      };
    })
    .filter((r) => r.amountHt > 0 || r.amountTtc > 0 || r.quantity > 0);
}

export function buildDlgComSyncBundle(params: {
  rows: DlgComTransactionRow[];
  dossierId: string;
  existingContacts: Contact[];
  existingSkus: InventorySku[];
  autoSyncStockMovements: boolean;
  lang?: Language;
}): {
  entries: JournalEntry[];
  newContacts: Contact[];
  newSkus: InventorySku[];
  newMovements: InventoryMovement[];
} {
  const {
    rows,
    dossierId,
    existingContacts,
    existingSkus,
    autoSyncStockMovements,
    lang = 'fr',
  } = params;

  const workingContacts = normalizeContactsWithCodes(existingContacts) as Array<
    Contact & { code: string; collectiveAccount: string }
  >;
  const newContacts: Contact[] = [];
  const newSkus: InventorySku[] = [];
  const newMovements: InventoryMovement[] = [];
  const entries: JournalEntry[] = [];
  const now = new Date().toISOString();

  const ensureContact = (partyName: string, kind: 'client' | 'supplier'): Contact => {
    const existing =
      workingContacts.find((c) => c.name.toLowerCase() === partyName.toLowerCase() && c.type === kind) ||
      newContacts.find((c) => c.name.toLowerCase() === partyName.toLowerCase() && c.type === kind);
    if (existing) return existing;

    const nextIdx =
      workingContacts.filter((c) => c.type === kind).length +
      newContacts.filter((c) => c.type === kind).length +
      1;
    const created: Contact = {
      id: `cnt_dlg_${Date.now().toString(36)}_${nextIdx}`,
      code: formatAuxiliaryCode(kind, nextIdx),
      name: partyName,
      type: kind,
      collectiveAccount: kind === 'client' ? '411' : '401',
      balance: 0,
    };
    newContacts.push(created);
    return created;
  };

  const ensureSku = (skuCode: string, skuName: string, category: InventoryCategory = 'merchandise'): InventorySku => {
    const existing =
      existingSkus.find((s) => s.skuCode.toLowerCase() === skuCode.toLowerCase()) ||
      newSkus.find((s) => s.skuCode.toLowerCase() === skuCode.toLowerCase());
    if (existing) return existing;
    const created: InventorySku = {
      id: `sku_dlg_${Date.now().toString(36)}_${newSkus.length + 1}`,
      dossierId,
      skuCode,
      barcode: buildDefaultBarcode('DLG', skuCode),
      name: skuName,
      category,
      unit: 'u',
      valuationMethod: 'cmp',
      minStockAlert: 5,
      createdAt: now,
      updatedAt: now,
    };
    newSkus.push(created);
    return created;
  };

  for (const row of rows) {
    const sku = ensureSku(row.skuCode, row.skuName);
    const meta = INVENTORY_CATEGORY_META[sku.category];

    if (row.docType === 'sale') {
      const client = ensureContact(row.partyName, 'client');
      const lines: JournalLine[] = [
        {
          id: `dlg_c_${row.docNumber}`,
          accountCode: '411',
          accountName: lang === 'ar' ? 'الزبائن' : 'Clients',
          auxiliaryCode: client.code,
          auxiliaryName: client.name,
          invoiceRef: row.docNumber,
          debit: row.amountTtc,
          credit: 0,
        },
        {
          id: `dlg_v_${row.docNumber}`,
          accountCode: '700',
          accountName: lang === 'ar' ? 'مبيعات البضائع' : 'Ventes de marchandises',
          debit: 0,
          credit: row.amountHt,
        },
      ];
      if (row.vatAmount > 0) {
        lines.push({
          id: `dlg_tva_${row.docNumber}`,
          accountCode: '4457',
          accountName: lang === 'ar' ? 'TVA محصّل' : 'TVA collectée',
          debit: 0,
          credit: row.vatAmount,
        });
      }
      if (row.timbreAmount > 0) {
        lines.push({
          id: `dlg_timb_${row.docNumber}`,
          accountCode: '4458',
          accountName: lang === 'ar' ? 'حقوق الطابع' : 'Timbre fiscal perçu',
          debit: 0,
          credit: row.timbreAmount,
        });
      }
      const entryId = `dlg_sale_${row.docNumber}_${Date.now().toString(36)}`;
      entries.push({
        id: entryId,
        date: row.date,
        journalCode: 'V',
        folioNumber: 1,
        lineReference: row.docNumber,
        description: `DlgCom Vente ${row.docNumber} — ${client.name} (${row.skuName})`,
        status: EntryStatus.CONFIRMED,
        sourceType: 'excel',
        lines,
      });

      if (autoSyncStockMovements && row.cogsCost > 0) {
        const cogsEntryId = `dlg_cogs_${row.docNumber}_${Date.now().toString(36)}`;
        entries.push({
          id: cogsEntryId,
          date: row.date,
          journalCode: 'O',
          folioNumber: 1,
          lineReference: `CMV-${row.docNumber}`,
          description: `DlgCom Sortie Stock CMV ${row.docNumber} — ${sku.skuCode}`,
          status: EntryStatus.CONFIRMED,
          sourceType: 'excel',
          lines: [
            {
              id: `dlg_cmv_d_${row.docNumber}`,
              accountCode: meta.cogsAccountCode,
              accountName: meta.cogsAccountName,
              debit: row.cogsCost,
              credit: 0,
            },
            {
              id: `dlg_cmv_c_${row.docNumber}`,
              accountCode: meta.stockAccountCode,
              accountName: meta.stockAccountName,
              debit: 0,
              credit: row.cogsCost,
            },
          ],
        });
        if (row.quantity > 0) {
          newMovements.push({
            id: `mv_dlg_out_${Date.now().toString(36)}_${newMovements.length}`,
            dossierId,
            skuId: sku.id,
            date: row.date,
            type: 'out',
            quantity: row.quantity,
            unitCostDzd: round2(row.cogsCost / row.quantity),
            totalCostDzd: row.cogsCost,
            reference: row.docNumber,
            counterparty: client.name,
            postedEntryId: cogsEntryId,
            createdAt: now,
          });
        }
      }
    } else if (row.docType === 'purchase') {
      const supplier = ensureContact(row.partyName, 'supplier');
      const lines: JournalLine[] = [
        {
          id: `dlg_a_${row.docNumber}`,
          accountCode: meta.purchaseClearingCode,
          accountName: meta.purchaseClearingName,
          debit: row.amountHt,
          credit: 0,
        },
      ];
      if (row.vatAmount > 0) {
        lines.push({
          id: `dlg_tvad_${row.docNumber}`,
          accountCode: '4456',
          accountName: lang === 'ar' ? 'TVA قابل للاسترجاع' : 'TVA déductible',
          debit: row.vatAmount,
          credit: 0,
        });
      }
      lines.push({
        id: `dlg_f_${row.docNumber}`,
        accountCode: '401',
        accountName: lang === 'ar' ? 'الموردون' : 'Fournisseurs',
        auxiliaryCode: supplier.code,
        auxiliaryName: supplier.name,
        invoiceRef: row.docNumber,
        debit: 0,
        credit: row.amountTtc,
      });

      const entryId = `dlg_buy_${row.docNumber}_${Date.now().toString(36)}`;
      entries.push({
        id: entryId,
        date: row.date,
        journalCode: 'A',
        folioNumber: 1,
        lineReference: row.docNumber,
        description: `DlgCom Achat ${row.docNumber} — ${supplier.name} (${row.skuName})`,
        status: EntryStatus.CONFIRMED,
        sourceType: 'excel',
        lines,
      });

      if (autoSyncStockMovements && row.quantity > 0) {
        newMovements.push({
          id: `mv_dlg_in_${Date.now().toString(36)}_${newMovements.length}`,
          dossierId,
          skuId: sku.id,
          date: row.date,
          type: 'in',
          quantity: row.quantity,
          unitCostDzd: round2(row.amountHt / row.quantity),
          totalCostDzd: row.amountHt,
          reference: row.docNumber,
          counterparty: supplier.name,
          postedEntryId: entryId,
          createdAt: now,
        });
      }
    }
  }

  return { entries, newContacts, newSkus, newMovements };
}

// ============================================================================
// 3. AUTOMATIC ENTRIES HUB (DEPRECIATION, VAT LIQUIDATION, FX, PAYROLL CLEARING)
// ============================================================================

export function buildVatLiquidationEntry(
  entries: JournalEntry[],
  periodKey: string, // 'YYYY-MM'
  lang: Language = 'fr'
): { entry: JournalEntry | null; vatCollected: number; vatDeductible: number; vatPayable: number } {
  const scoped = entries.filter((e) => e.date && e.date.startsWith(periodKey));
  let vatCollected = 0;
  let vatDeductible = 0;

  for (const e of scoped) {
    for (const l of e.lines || []) {
      const code = (l.accountCode || '').trim();
      if (code.startsWith('4457')) {
        vatCollected += (Number(l.credit) || 0) - (Number(l.debit) || 0);
      } else if (code.startsWith('4456')) {
        vatDeductible += (Number(l.debit) || 0) - (Number(l.credit) || 0);
      }
    }
  }

  vatCollected = round2(Math.max(0, vatCollected));
  vatDeductible = round2(Math.max(0, vatDeductible));
  const diff = round2(vatCollected - vatDeductible);

  if (vatCollected === 0 && vatDeductible === 0) {
    return { entry: null, vatCollected: 0, vatDeductible: 0, vatPayable: 0 };
  }

  const lines: JournalLine[] = [];
  if (vatCollected > 0) {
    lines.push({
      id: `vat_4457_${Date.now().toString(36)}`,
      accountCode: '4457',
      accountName: lang === 'ar' ? 'TVA محصّل (تصفية G50)' : 'TVA collectée (Centralisation G50)',
      debit: vatCollected,
      credit: 0,
    });
  }
  if (vatDeductible > 0) {
    lines.push({
      id: `vat_4456_${Date.now().toString(36)}`,
      accountCode: '4456',
      accountName: lang === 'ar' ? 'TVA قابل للاسترجاع' : 'TVA déductible',
      debit: 0,
      credit: vatDeductible,
    });
  }
  if (diff > 0.01) {
    lines.push({
      id: `vat_4455_${Date.now().toString(36)}`,
      accountCode: '4455',
      accountName: lang === 'ar' ? 'TVA مستحق الدفع (G50)' : 'TVA à décaisser (G50)',
      debit: 0,
      credit: diff,
    });
  } else if (diff < -0.01) {
    lines.push({
      id: `vat_44567_${Date.now().toString(36)}`,
      accountCode: '44567',
      accountName: lang === 'ar' ? 'فائض TVA مرحّل (Précompte)' : 'Crédit de TVA à reporter (Précompte)',
      debit: round2(Math.abs(diff)),
      credit: 0,
    });
  }

  const [y, m] = periodKey.split('-');
  const lastDay = new Date(Number(y), Number(m), 0).getDate();
  const dateStr = `${periodKey}-${String(lastDay).padStart(2, '0')}`;

  return {
    vatCollected,
    vatDeductible,
    vatPayable: Math.max(0, diff),
    entry: {
      id: `entry_vatliq_${periodKey}_${Date.now().toString(36)}`,
      date: dateStr,
      journalCode: 'O',
      folioNumber: 1,
      lineReference: `TVA-${periodKey}`,
      description:
        lang === 'ar'
          ? `تصفية شهرية للرسم على القيمة المضافة G50 لفترة ${periodKey}`
          : `Centralisation & Liquidation TVA G50 — Période ${periodKey}`,
      status: EntryStatus.CONFIRMED,
      sourceType: 'manual',
      lines,
    },
  };
}

export function buildAutoEnginePreview(params: {
  assets: FixedAssetItem[];
  fxInvoices: FxInvoiceItem[];
  fxRates: FxRateEntry[];
  entries: JournalEntry[];
  dossierId: string;
  periodKey: string;
  lang: Language;
}) {
  const dep = buildDepreciationJournalEntriesForPeriod(
    params.assets,
    params.periodKey,
    params.periodKey.slice(0, 4)
  );
  const vat = buildVatLiquidationEntry(params.entries, params.periodKey, params.lang);
  const fxRows = computePeriodEndFxRevaluation(params.fxInvoices, params.fxRates, params.dossierId);
  const fxEntry = buildFxRevaluationJournalEntry(fxRows, `${params.periodKey}-28`);
  return { dep, vat, fxEntry };
}
