import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

import zlib from "node:zlib";
import * as XLSX from "xlsx";

import { isPlaceholderSecret, runtimeConfig } from "../server/config/runtimeConfig";
import { resetLoginRateLimiter, sessionManager } from "../server/auth/sessionAuth";
import {
  migrateAuditTrailToHmac,
  verifyServerAuditChain,
} from "../server/auth/auditSigner";
import { detectAllowedVaultFileType } from "../server/processing/fileTypeDetector";
import { aiOrchestrator } from "../server/ai/aiOrchestrator";
import { assertCapability, resolveModelCapabilities } from "../server/ai/capabilities";
import { JsonFileRepository } from "../server/storage/jsonRepository";
import { LocalFilesystemBlobStorage } from "../server/storage/localBlobStorage";
import { createBlobStorage, createRepository, storageRegistry } from "../server/storage/storageFactory";
import { validateEntriesDeterministic, runPythonRulesEngine } from "../server/accounting/rulesService";
import { buildVersionedDataset, formatDatasetAsJsonl, runModelEvaluation } from "../server/training/datasetService";
import { extractOcrTextWithProvider } from "../server/processing/ocrAdapters";
import { createServerApp } from "../server";
import {
  OFFICIAL_SCF_ACCOUNTS,
  findScfAccount,
  getScfAccountLabel,
  mergeWithOfficialScfAccounts,
} from "../data/scfChartOfAccounts";
import { computeFinancialAnalysis } from "../utils/financialAnalysis";
import {
  DEFAULT_JOURNALS,
  buildAutoCounterpartLine,
  buildNegativeStornoEntry,
  buildOpeningInvoiceSettlementEntry,
  buildOpeningInvoicesEntry,
  buildReversalEntry,
  computeAccountBalanceSummaries,
  computeAuxiliarySummaries,
  computeJournalSummaries,
  detectFixedAssetAccountsInEntry,
  inferJournalCode,
} from "../utils/accountingBooks";
import { EntryStatus, JournalEntry, OpeningInvoiceItem } from "../types";
import {
  UNCERTAIN_OBLIGATION_LABEL,
  createTestEntityScenarios,
  evaluateEntityObligations,
} from "../utils/applicabilityEngine";
import {
  computeTaxDeclarationInstance,
  transitionDeclarationStatus,
} from "../utils/taxDeclarationsEngine";
import {
  buildG29G30Package,
  computeMonthlyPayrollDerived,
  transitionG29Status,
} from "../utils/salaryG29Engine";
import {
  buildCnrcFilingPackage,
  transitionCnrcStatus,
} from "../utils/cnrcSocialAccountsEngine";
import { createDefaultTaxWorkspace } from "../services/taxWorkspaceService";
import {
  DEFAULT_EXPENSE_POLICY,
  buildScfJournalEntryForExpense,
  computeClaimAmounts,
  evaluateExpensePolicy,
  transitionExpenseClaimStatus,
} from "../utils/expenseClaimsEngine";
import {
  addCollaborationComment,
  appendAuditEvent,
  createDefaultCabinetWorkspace,
  createIsolatedClientDossier,
  hasPermission,
  resolveCollaborationComment,
  switchCabinetDossier,
  verifyAuditChain,
} from "../utils/governanceEngine";
import {
  activateFixedAsset,
  buildAssetAcquisitionEntry,
  buildAssetDisposalEntry,
  buildAnnualDepreciationForYear,
  buildDepreciationJournalEntriesForPeriod,
  buildFxInvoiceBookingEntry,
  buildFxRevaluationJournalEntry,
  buildPhysicalInventoryAdjustmentBundle,
  computeAndBuildFxSettlement,
  computeAssetSchedule,
  computePeriodEndFxRevaluation,
  computeSkuValuation,
  createDefaultAssetsInventoryFxWorkspace,
  recordAndValueMovement,
} from "../utils/assetsInventoryFxEngine";
import {
  autoMatchBankStatementLines,
  buildCustomerDunningList,
  computeBankReconciliation,
  computeG50TaxReconciliation,
  generateDunningLetterText,
  runAutoLettrage,
  verifyTrialBalance,
} from "../utils/reconciliationEngine";
import {
  buildCarryForwardOpeningEntry,
  buildProfitAndLossClosingEntry,
  computeAnalyticalBalance,
  computeCessationBalanceSheet,
  computeIndirectCashFlow,
  ensureFiscalYearsList,
} from "../utils/reportsClosingEngine";
import {
  buildDlgComSyncBundle,
  buildPcPaieJournalEntries,
  buildVatLiquidationEntry,
  getSampleDlgComCsv,
  getSamplePcPaieCsv,
  parseDlgComText,
  parsePcPaieText,
} from "../utils/dlgIntegrationEngine";
import {
  buildAccount47EntryFromBankStatementLine,
  buildPaymentTrackingLedger,
  buildRegularizationEntryFrom47,
  detectPaymentMethodAndReference,
  evaluatePaymentJustification,
  findMatchingAccount47EntriesForDocument,
  routePaymentEntryToAccount47,
} from "../utils/paymentJustificationEngine";
import { parseMultiLineOcrTextFallback } from "../services/ocrService";

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const TEST_PASSWORDS = {
  ADMIN_PASSCODE: "TestAdmin!2025#Strong",
  ACCOUNTANT_PASSCODE: "TestAcct!2025#Strong",
  REVIEWER_PASSCODE: "TestRev!2025#Strong",
  BOOKKEEPER_PASSCODE: "TestBook!2025#Strong",
  CLIENT_PASSCODE: "TestClient!2025#Strong",
  AUDITOR_PASSCODE: "TestAudit!2025#Strong",
  EMPLOYEE_PASSCODE: "TestEmp!2025#Strong",
  AUTH_SECRET: "TestHmacSecret!2025#ComptaDZ_Strong_Key",
} as const;

async function withTestAuthEnv<T>(
  fn: () => Promise<T>,
  extraEnv: Record<string, string | undefined> = {}
): Promise<T> {
  const merged: Record<string, string | undefined> = { ...TEST_PASSWORDS, ...extraEnv };
  const prevEnv: Record<string, string | undefined> = {};
  for (const key of Object.keys(merged)) {
    prevEnv[key] = process.env[key];
    if (merged[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = merged[key];
    }
  }
  resetLoginRateLimiter();
  sessionManager.clearAllSessions();
  try {
    return await fn();
  } finally {
    resetLoginRateLimiter();
    sessionManager.clearAllSessions();
    for (const [key, val] of Object.entries(prevEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
}

async function loginForTest(
  baseUrl: string,
  username: string,
  password: string
): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

test("1. Mock AI Provider processes multi-line bank statements without API credits", async () => {
  const previous = runtimeConfig.getConfig();
  runtimeConfig.updateConfig({ aiProvider: "mock", aiModel: "mock-scf-v1" });

  try {
    const bankStatement = [
      "RELEVE BANCAIRE BNA - COMPTE 0010012345",
      "| Date | Libellé | Montant |",
      "| --- | --- | --- |",
      "| 2024-03-01 | Virement reçu Client Atlas | 150000 DZD |",
      "| 2024-03-05 | Frais bancaires tenue de compte | 1200 DZD |",
      "| 2024-03-10 | Virement fournisseur Sonelgaz | 24500 DZD |",
    ].join("\n");

    const res = await aiOrchestrator.analyzeAccountingDocument({
      input: bankStatement,
      isMedia: false,
      fiscalYear: 2024,
    });

    assert.equal(res.provenance.provider, "mock");
    assert.equal(res.provenance.model, "mock-scf-v1");
    assert.equal(res.entries.length, 3, "Must emit 3 separate entries for 3 statement lines");
    for (const entry of res.entries) {
      assert.equal(entry.validation?.valid, true, `Entry '${entry.description}' must pass Python SCF validation`);
      assert.equal(entry.modelProvenance?.provider, "mock");
    }
  } finally {
    runtimeConfig.updateConfig({
      aiProvider: previous.aiProvider,
      aiModel: previous.aiModel,
      aiEndpoint: previous.aiEndpoint,
    });
  }
});

test("2. Model switching & capability checks detect unsupported modalities cleanly", () => {
  const textOnlyCaps = resolveModelCapabilities("ollama", "llama3.1:8b");
  assert.equal(textOnlyCaps.text, true);
  assert.equal(textOnlyCaps.image, false);
  assert.equal(textOnlyCaps.pdf, false);
  assert.equal(textOnlyCaps.audio, false);

  assert.throws(
    () => assertCapability(textOnlyCaps, "image", "ollama", "llama3.1:8b"),
    /ne prend pas en charge la capacité 'vision \/ image'/i
  );

  const visionCaps = resolveModelCapabilities("ollama", "qwen3-vl:8b");
  assert.equal(visionCaps.image, true);
  assert.equal(visionCaps.structuredJson, true);
  assert.equal(visionCaps.audio, false);

  const geminiCaps = resolveModelCapabilities("gemini", "gemini-4-hydrogen");
  assert.equal(geminiCaps.pdf, true);
  assert.equal(geminiCaps.image, true);
  assert.equal(geminiCaps.audio, true);
});

test("3. Missing local AI services (Ollama / Whisper / PaddleOCR) fail gracefully without crashing", async () => {
  const prev = runtimeConfig.getConfig();
  runtimeConfig.updateConfig({
    aiProvider: "ollama",
    aiModel: "qwen3-vl:8b",
    aiEndpoint: "http://127.0.0.1:59991",
    ocrProvider: "paddleocr",
    paddleOcrUrl: "http://127.0.0.1:59992/predict/ocr_system",
    speechProvider: "whisper",
    whisperUrl: "http://127.0.0.1:59993/v1/audio/transcriptions",
  });

  try {
    await assert.rejects(
      () =>
        aiOrchestrator.analyzeAccountingDocument({
          input: "2024-05-01 Achat fournitures 5000 DZD",
          isMedia: false,
        }),
      /Impossible de joindre le serveur local Ollama/i
    );

    await assert.rejects(
      () =>
        extractOcrTextWithProvider({
          base64Data: Buffer.from("fake").toString("base64"),
          mimeType: "image/png",
        }),
      /Service local PaddleOCR injoignable/i
    );

    await assert.rejects(
      () =>
        aiOrchestrator.transcribeAudio({
          data: Buffer.from("fake-audio").toString("base64"),
          mimeType: "audio/webm",
        }),
      /Impossible de joindre le service local Whisper/i
    );
  } finally {
    runtimeConfig.updateConfig({
      aiProvider: prev.aiProvider,
      aiModel: prev.aiModel,
      aiEndpoint: prev.aiEndpoint,
      ocrProvider: prev.ocrProvider,
      paddleOcrUrl: prev.paddleOcrUrl,
      speechProvider: prev.speechProvider,
      whisperUrl: prev.whisperUrl,
    });
  }
});

test("4. Invalid or malformed model JSON responses produce clean error", async () => {
  const prev = runtimeConfig.getConfig();
  runtimeConfig.updateConfig({ aiProvider: "mock", aiModel: "mock-scf-v1" });
  try {
    await assert.rejects(
      () =>
        aiOrchestrator.analyzeAccountingDocument({
          input: "__SIMULATE_INVALID_JSON__",
          isMedia: false,
        }),
      /Réponse JSON invalide/i
    );
  } finally {
    runtimeConfig.updateConfig({
      aiProvider: prev.aiProvider,
      aiModel: prev.aiModel,
      aiEndpoint: prev.aiEndpoint,
    });
  }
});

test("5. Portable repository and blob storage enforce integrity and path confinement", async () => {
  const tmpDir = createTempDir("comptadz-storage-");
  try {
    const repo = new JsonFileRepository(tmpDir);
    const blobs = new LocalFilesystemBlobStorage(tmpDir);
    await repo.init();
    await blobs.init();

    const content = Buffer.from("FACTURE #2024-099 | 15000 DZD", "utf-8");
    const saved = await blobs.saveFile("doc_test_facture.txt", content);
    assert.equal(saved.sizeBytes, content.length);
    assert.equal(saved.sha256.length, 64);

    const readBack = await blobs.readFile("doc_test_facture.txt");
    assert.ok(readBack);
    assert.equal(readBack.toString("utf-8"), "FACTURE #2024-099 | 15000 DZD");

    // Path traversal guard check
    await assert.rejects(() => blobs.readFile("../../etc/passwd"), /Nom de fichier de stockage invalide/i);

    await repo.addDocument({
      id: "doc_1",
      fileName: "facture.txt",
      storedFileName: "doc_test_facture.txt",
      mimeType: "text/plain",
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      sourceType: "text",
      uploadedAt: new Date().toISOString(),
      verificationStatus: "verified",
      extractedText: "2024-04-12 | Achat marchandises SARL Atlas | 11900 DZD",
      fileUrl: "/api/documents/doc_1/file",
    });

    const docs = await repo.listDocuments();
    assert.equal(docs.length, 1);
    assert.equal(docs[0].sha256, saved.sha256);

    // Storage factory switches cleanly
    assert.equal(createRepository("json", tmpDir).provider, "json");
    assert.equal(createRepository("postgres").provider, "postgres");
    assert.equal(createBlobStorage("local", tmpDir).provider, "local");
    assert.equal(createBlobStorage("s3-compatible").provider, "s3-compatible");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("6. Deterministic Python SCF rules remain independent of AI provider", async () => {
  // LF 2024 abolished TAP (642) - Python engine must always reject it
  const [tapReport, balancedReport] = await validateEntriesDeterministic(
    [
      {
        date: "2024-06-01",
        description: "Constatation TAP 2024",
        lines: [
          { accountCode: "642", accountName: "TAP", debit: 5000, credit: 0 },
          { accountCode: "447", accountName: "Impôts à payer", debit: 0, credit: 5000 },
        ],
      },
      {
        date: "2024-06-01",
        description: "Achat marchandises",
        lines: [
          { accountCode: "600", accountName: "Achats", debit: 10000, credit: 0 },
          { accountCode: "4456", accountName: "TVA déductible", debit: 1900, credit: 0 },
          { accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 11900 },
        ],
      },
    ],
    2024
  );

  assert.equal(tapReport.valid, false);
  assert.ok(tapReport.errors.some((e: any) => e.code === "DGI_TAP_ABOLISHED"));
  assert.equal(balancedReport.valid, true);
});

test("7. Dataset JSONL export with splits & model evaluation run work end-to-end", async () => {
  const tmpDir = createTempDir("comptadz-eval-");
  const prev = runtimeConfig.getConfig();
  runtimeConfig.updateConfig({ aiProvider: "mock", aiModel: "mock-scf-v1" });

  try {
    const repo = new JsonFileRepository(tmpDir);
    await repo.init();

    await repo.addDocument({
      id: "doc_eval_1",
      fileName: "facture_eval.txt",
      storedFileName: "doc_eval_1.txt",
      mimeType: "text/plain",
      sizeBytes: 120,
      sha256: "a".repeat(64),
      sourceType: "ocr",
      uploadedAt: new Date().toISOString(),
      verificationStatus: "verified",
      extractedText: "2024-05-15 | Achat marchandises | 11900 DZD",
      fileUrl: "/api/documents/doc_eval_1/file",
    });

    await repo.syncState({
      entries: [
        {
          id: "entry_eval_1",
          date: "2024-05-15",
          description: "Achat marchandises SARL Atlas",
          status: "confirmed",
          documentId: "doc_eval_1",
          sourceType: "ocr",
          lines: [
            { id: "l1", accountCode: "600", accountName: "Achats marchandises", debit: 10000, credit: 0 },
            { id: "l2", accountCode: "4456", accountName: "TVA déductible", debit: 1900, credit: 0 },
            { id: "l3", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 11900 },
          ],
        },
      ],
    });

    const dataset = await buildVersionedDataset(repo, { version: "v1.0.0", split: "all" });
    assert.equal(dataset.counts.total, 1);
    const jsonl = formatDatasetAsJsonl(dataset.examples);
    const parsedLine = JSON.parse(jsonl);
    assert.equal(parsedLine.documentId, "doc_eval_1");
    assert.equal(parsedLine.targetOutput.lines.length, 3);

    const evalRun = await runModelEvaluation(repo, {
      datasetVersion: "v1.0.0",
      split: "all",
      providerOverride: "mock",
      modelOverride: "mock-scf-v1",
      fiscalYear: 2024,
    });
    assert.equal(evalRun.sampleCount, 1);
    assert.equal(evalRun.metrics.debitCreditBalanceAccuracy, 100);
    assert.equal(evalRun.metrics.accountCodeExactMatchRate, 100);
    assert.equal(evalRun.metrics.pythonDgiComplianceRate, 100);
  } finally {
    runtimeConfig.updateConfig({
      aiProvider: prev.aiProvider,
      aiModel: prev.aiModel,
      aiEndpoint: prev.aiEndpoint,
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("8. HTTP API enforces admin auth on AI config mutations and serves minimal health check", async () => {
  await withTestAuthEnv(async () => {
    const tmpDir = createTempDir("comptadz-http-");
    const prev = runtimeConfig.getConfig();
    storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
    await storageRegistry.init();

    const app = createServerApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as any;
      assert.equal(healthBody.status, "healthy");
      assert.ok(typeof healthBody.timestamp === "string");
      // Minimal health check must expose no runtime/config/python/db details
      assert.deepEqual(Object.keys(healthBody).sort(), ["status", "timestamp"]);

      // Unauthenticated PUT /api/config/ai must return 401
      const unauthRes = await fetch(`${baseUrl}/api/config/ai`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiProvider: "mock" }),
      });
      assert.equal(unauthRes.status, 401);

      // Login as admin -> get bearer token -> update AI config
      const { status: loginStatus, body: loginBody } = await loginForTest(
        baseUrl,
        "admin",
        TEST_PASSWORDS.ADMIN_PASSCODE
      );
      assert.equal(loginStatus, 200);
      const { token } = loginBody as { token: string };

      const updateRes = await fetch(`${baseUrl}/api/config/ai`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ aiProvider: "mock", aiModel: "mock-scf-v1" }),
      });
      assert.equal(updateRes.status, 200);
      const updatedBody = (await updateRes.json()) as any;
      assert.equal(updatedBody.config.aiProvider, "mock");
    } finally {
      server.close();
      runtimeConfig.updateConfig({
        aiProvider: prev.aiProvider,
        aiModel: prev.aiModel,
        aiEndpoint: prev.aiEndpoint,
      });
      storageRegistry.reconfigure({
        dbProvider: prev.dbProvider,
        storageProvider: prev.storageProvider,
        storageDir: prev.storageDir,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

test("9. Official SCF Chart of Accounts (JORADP n° 19 / 2009) covers Classes 1-7 and merges safely", () => {
  // All 7 SCF classes must exist
  for (const cls of ["1", "2", "3", "4", "5", "6", "7"]) {
    const classAcc = OFFICIAL_SCF_ACCOUNTS.find((a) => a.code === cls);
    assert.ok(classAcc, `Class ${cls} must exist`);
    assert.ok(classAcc.nameAr && classAcc.nameAr.length > 0, `Class ${cls} must have Arabic JORADP label`);
    assert.ok(classAcc.nameEn && classAcc.nameEn.length > 0, `Class ${cls} must have English label`);
  }

  // Key JORADP n° 19 accounts across all 7 classes must be present
  const requiredCodes = [
    "101", "106", "108", "11", "12", "131", "153", "164", "167", "171", "181",
    "204", "207", "211", "213", "215", "218", "221", "232", "261", "275", "280", "281", "291",
    "30", "31", "32", "355", "380", "390",
    "401", "404", "408", "409", "411", "416", "418", "419", "421", "431", "442", "444", "4456", "4457", "455", "486", "487", "491",
    "506", "511", "512", "517", "519", "53", "581",
    "600", "601", "607", "609", "613", "615", "616", "622", "624", "626", "627", "631", "635", "641", "645", "654", "661", "666", "681", "695",
    "700", "701", "706", "708", "709", "724", "732", "741", "752", "766", "781",
  ];
  for (const code of requiredCodes) {
    const found = OFFICIAL_SCF_ACCOUNTS.find((a) => a.code === code);
    assert.ok(found, `Official SCF account ${code} must exist`);
    assert.ok(getScfAccountLabel(found, "ar").length > 0);
  }

  // Merge legacy 25-account snapshot with custom user sub-account
  const legacyPlusCustom = [
    { code: "1", name: "COMPTES DE CAPITAUX", isSubAccount: false },
    { code: "512", name: "Banque", isSubAccount: true, parentId: "5" },
    { code: "512001", name: "Banque BNA Alger Centre", nameAr: "البنك الوطني الجزائري", isSubAccount: true, parentId: "512" },
  ];
  const merged = mergeWithOfficialScfAccounts(legacyPlusCustom);
  assert.ok(merged.length > OFFICIAL_SCF_ACCOUNTS.length, "Custom account must be preserved after upgrade");
  const custom = merged.find((a) => a.code === "512001");
  assert.ok(custom);
  assert.equal(custom.isSystem, false);
  assert.equal(custom.name, "Banque BNA Alger Centre");

  const bank = merged.find((a) => a.code === "512");
  assert.equal(bank?.name, "Banques comptes courants");
  assert.equal(findScfAccount("44561", merged)?.code, "4456");
});

test("10. Automatic 17-table Liasse Fiscale and Financial Ratios calculation work from entries", async () => {
  const sampleEntries: any[] = [
    {
      id: "e1",
      date: "2024-01-10",
      description: "Apport capital social",
      status: "confirmed",
      sourceType: "manual",
      lines: [
        { id: "1", accountCode: "512", accountName: "Banques", debit: 1000000, credit: 0 },
        { id: "2", accountCode: "101", accountName: "Capital social", debit: 0, credit: 1000000 },
      ],
    },
    {
      id: "e2",
      date: "2024-02-01",
      description: "Acquisition matériel informatique",
      status: "confirmed",
      sourceType: "ocr",
      lines: [
        { id: "3", accountCode: "218", accountName: "Autres immob. corporelles", debit: 200000, credit: 0 },
        { id: "4", accountCode: "4456", accountName: "TVA déductible", debit: 38000, credit: 0 },
        { id: "5", accountCode: "512", accountName: "Banques", debit: 0, credit: 238000 },
      ],
    },
    {
      id: "e3",
      date: "2024-03-15",
      description: "Vente prestations + honoraires",
      status: "confirmed",
      sourceType: "ocr",
      lines: [
        { id: "6", accountCode: "411", accountName: "Clients", debit: 595000, credit: 0 },
        { id: "7", accountCode: "706", accountName: "Prestations de services", debit: 0, credit: 500000 },
        { id: "8", accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: 95000 },
      ],
    },
    {
      id: "e4",
      date: "2024-04-20",
      description: "Honoraires expert-comptable",
      status: "confirmed",
      sourceType: "manual",
      lines: [
        { id: "9", accountCode: "622", accountName: "Honoraires", debit: 50000, credit: 0 },
        { id: "10", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 50000 },
      ],
    },
    {
      id: "e5",
      date: "2024-05-30",
      description: "Salaires et charges CNAS",
      status: "confirmed",
      sourceType: "manual",
      lines: [
        { id: "11", accountCode: "631", accountName: "Rémunérations personnel", debit: 100000, credit: 0 },
        { id: "12", accountCode: "635", accountName: "Cotisations CNAS", debit: 26000, credit: 0 },
        { id: "13", accountCode: "421", accountName: "Personnel dû", debit: 0, credit: 91000 },
        { id: "14", accountCode: "431", accountName: "CNAS", debit: 0, credit: 35000 },
      ],
    },
    {
      id: "e6",
      date: "2024-12-31",
      description: "Dotation amortissement annuel",
      status: "confirmed",
      sourceType: "manual",
      lines: [
        { id: "15", accountCode: "681", accountName: "Dotations amortissements", debit: 40000, credit: 0 },
        { id: "16", accountCode: "281", accountName: "Amortissements corp.", debit: 0, credit: 40000 },
      ],
    },
  ];

  const liasse: any = await runPythonRulesEngine({
    action: "compute_liasse",
    fiscalYear: 2024,
    entries: sampleEntries,
  });

  // All 17 tables (indices "0" .. "16") must be generated automatically
  assert.ok(liasse.tables, "Liasse tables map must exist");
  for (let i = 0; i < 17; i++) {
    const rows = liasse.tables[String(i)];
    assert.ok(Array.isArray(rows) && rows.length > 0, `Table ${i} must have rows`);
  }

  // Spot check accuracy across newly populated tables
  assert.equal(liasse.bilanActif.AB, 160000); // 200,000 gross - 40,000 amort
  assert.equal(liasse.tables["5"].find((r: any) => r.ref === "IT").amount, 200000); // Immobilisations gross
  assert.equal(liasse.tables["6"].find((r: any) => r.ref === "AMT").amount, 40000); // Amortissements
  assert.equal(liasse.tables["8"].find((r: any) => r.ref === "CR1").amount, 595000); // Clients
  assert.equal(liasse.tables["9"].find((r: any) => r.ref === "DT2").amount, 50000); // Fournisseurs
  assert.equal(liasse.tables["14"].find((r: any) => r.ref === "E104-1").amount, 50000); // Honoraires État 104
  assert.equal(liasse.tables["16"].find((r: any) => r.ref === "DAST").amount, 126000); // DAS 631+635

  // Automatic Financial Analysis & Ratios
  const analysis = computeFinancialAnalysis(sampleEntries, liasse);
  assert.equal(analysis.aggregates.chiffreAffaires, 500000);
  assert.equal(analysis.aggregates.ebe, 324000); // 500k - 50k - 126k
  assert.equal(analysis.aggregates.resultatNet, 284000); // 324k - 40k amort
  assert.equal(analysis.aggregates.capaciteAutofinancement, 324000); // 284k + 40k
  assert.ok(analysis.aggregates.frng > 0, "FRNG must be positive");
  assert.ok(analysis.ratios.liquidity > 1, "Current ratio must reflect healthy liquidity");
  assert.equal(analysis.ratioCards.length, 16);
});

test("11. PC Compta features: Journaux, Balance des Comptes (S/AUX & Grand Livre), Auxiliaires & Persistence", async () => {
  const sampleContacts: any[] = [
    { id: "c1", name: "UPROMEMIC SPA", type: "supplier", balance: 0, nif: "000116001111111" },
    { id: "c2", name: "SARL DISTRI DZ", type: "client", balance: 0, nif: "000516002222222" },
  ];

  const sampleEntries: any[] = [
    {
      id: "j1",
      date: "2024-01-02",
      journalCode: "O1",
      description: "Reouverture bilan initial",
      status: "confirmed",
      sourceType: "manual",
      lines: [
        { id: "l1", accountCode: "512", accountName: "Banques", debit: 500000, credit: 0 },
        { id: "l2", accountCode: "101", accountName: "Capital social", debit: 0, credit: 500000 },
      ],
    },
    {
      id: "j2",
      date: "2024-02-10",
      description: "Achat médicaments UPROMEMIC SPA",
      status: "confirmed",
      sourceType: "ocr",
      lines: [
        { id: "l3", accountCode: "380", accountName: "Achats stockés", debit: 100000, credit: 0 },
        { id: "l4", accountCode: "4456", accountName: "TVA déductible", debit: 19000, credit: 0 },
        {
          id: "l5",
          accountCode: "401",
          accountName: "Fournisseurs",
          auxiliaryCode: "F0000001",
          auxiliaryName: "UPROMEMIC SPA",
          debit: 0,
          credit: 119000,
        },
      ],
    },
    {
      id: "j3",
      date: "2024-02-15",
      journalCode: "B",
      description: "Règlement partiel UPROMEMIC SPA par chèque",
      status: "confirmed",
      sourceType: "manual",
      lines: [
        {
          id: "l6",
          accountCode: "401",
          accountName: "Fournisseurs",
          auxiliaryCode: "F0000001",
          auxiliaryName: "UPROMEMIC SPA",
          debit: 50000,
          credit: 0,
        },
        { id: "l7", accountCode: "512", accountName: "Banques", debit: 0, credit: 50000 },
      ],
    },
    {
      id: "j4",
      date: "2024-03-01",
      description: "Vente client SARL DISTRI DZ",
      status: "confirmed",
      sourceType: "ocr",
      lines: [
        { id: "l8", accountCode: "411", accountName: "Clients", debit: 238000, credit: 0 },
        { id: "l9", accountCode: "700", accountName: "Ventes marchandises", debit: 0, credit: 200000 },
        { id: "l10", accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: 38000 },
      ],
    },
  ];

  assert.equal(inferJournalCode(sampleEntries[1]), "A");
  assert.equal(inferJournalCode(sampleEntries[3]), "V");

  // 1. Journaux summary
  const jReport = computeJournalSummaries(sampleEntries, DEFAULT_JOURNALS);
  assert.equal(jReport.totalEntries, 4);
  assert.equal(jReport.totalDebit, jReport.totalCredit);
  assert.equal(jReport.rows.find((r) => r.journal.code === "O1")?.mvmDebit, 500000);
  assert.equal(jReport.rows.find((r) => r.journal.code === "A")?.mvmDebit, 119000);
  assert.equal(jReport.rows.find((r) => r.journal.code === "B")?.mvmDebit, 50000);
  assert.equal(jReport.rows.find((r) => r.journal.code === "V")?.mvmDebit, 238000);

  // 2. Balance des comptes & Grand Livre
  const balReport = computeAccountBalanceSummaries(sampleEntries, OFFICIAL_SCF_ACCOUNTS, "fr");
  assert.equal(balReport.isBalanced, true);
  assert.equal(balReport.totalMvmDebit, balReport.totalMvmCredit);
  assert.equal(balReport.totalSldDebit, balReport.totalSldCredit);

  const acc401 = balReport.rows.find((r) => r.code === "401");
  assert.ok(acc401);
  assert.equal(acc401.supportsAuxiliary, true);
  assert.equal(acc401.mvmDebit, 50000);
  assert.equal(acc401.mvmCredit, 119000);
  assert.equal(acc401.sldCredit, 69000);
  assert.equal(acc401.movements.length, 2);
  assert.equal(acc401.movements[0].runningSense, "C");
  assert.equal(acc401.movements[1].runningAbs, 69000);

  // 3. Auxiliaires (Tiers F0000001 / C0000001)
  const auxReport = computeAuxiliarySummaries(sampleEntries, sampleContacts);
  const f1 = auxReport.rows.find((r) => r.contact.code === "F0000001");
  const c1 = auxReport.rows.find((r) => r.contact.code === "C0000001");
  assert.ok(f1 && c1);
  assert.equal(f1.mvmDebit, 50000);
  assert.equal(f1.mvmCredit, 119000);
  assert.equal(f1.sldCredit, 69000);
  assert.equal(f1.movements.length, 2);
  assert.equal(c1.sldDebit, 238000);

  // 4. Journals persistence in JsonFileRepository
  const tmpDir = createTempDir("comptadz-journals-");
  try {
    const repo = new JsonFileRepository(tmpDir);
    await repo.init();
    const customJournals = [
      ...DEFAULT_JOURNALS,
      { code: "B2", label: "BANQUE BNA", nature: "banque", mainAccount: "512001", closingDate: "2024-01-31" },
    ];
    await repo.syncState({ journals: customJournals });
    const loaded = await repo.readAll();
    assert.ok(Array.isArray(loaded.journals));
    assert.equal(loaded.journals.find((j: any) => j.code === "B2")?.closingDate, "2024-01-31");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("12. Tax Applicability Engine handles all 10 Algerian entity profiles & uncertain states", () => {
  const scenarios = createTestEntityScenarios("2025");
  assert.equal(scenarios.length, 10);

  const byId = (id: string) => {
    const found = scenarios.find((s) => s.id === id);
    assert.ok(found, `Scenario ${id} must exist`);
    return found;
  };

  // 1. SARL Réel (non-Jibayatic CDI)
  const sarlEval = evaluateEntityObligations(byId("test_sarl_reel"));
  const stateOf = (evals: ReturnType<typeof evaluateEntityObligations>, code: string) =>
    evals.find((e) => e.declarationCode === code);

  assert.equal(stateOf(sarlEval, "GN°50")?.state, "applicable");
  assert.equal(stateOf(sarlEval, "GN°50_JIBAYATIC")?.state, "non_applicable");
  assert.equal(stateOf(sarlEval, "GN°4")?.state, "applicable");
  assert.equal(stateOf(sarlEval, "GN°2")?.state, "applicable");
  assert.equal(stateOf(sarlEval, "GN°9")?.state, "applicable");
  assert.equal(stateOf(sarlEval, "GN°3")?.state, "applicable");
  assert.equal(stateOf(sarlEval, "CNRC_COMPTES_SOCIAUX")?.state, "applicable");
  assert.equal(stateOf(sarlEval, "GN°12")?.state, "non_applicable");

  // 2. EURL Jibayatic
  const eurlEval = evaluateEntityObligations(byId("test_eurl"));
  assert.equal(stateOf(eurlEval, "GN°50_JIBAYATIC")?.state, "applicable");
  assert.equal(stateOf(eurlEval, "GN°50")?.state, "non_applicable");
  assert.equal(stateOf(eurlEval, "CNRC_COMPTES_SOCIAUX")?.state, "applicable");

  // 3. SPA DGE with imports & >= 20 employees
  const spaEval = evaluateEntityObligations(byId("test_spa"));
  assert.equal(stateOf(spaEval, "TAXE_DOMICILIATION")?.state, "applicable");
  assert.equal(stateOf(spaEval, "TAXE_FORMATION_APPRENTISSAGE")?.state, "applicable");

  // 4. SNC with undetermined IBS option must explicitly emit uncertain label
  const sncEval = evaluateEntityObligations(byId("test_snc"));
  for (const code of ["GN°4", "GN°1", "GN°11"]) {
    const item = stateOf(sncEval, code);
    assert.equal(item?.state, "to_verify", `SNC ${code} must be 'to_verify' when sncIbsOption is null`);
    assert.equal(item?.statusLabel, UNCERTAIN_OBLIGATION_LABEL);
  }

  // 5. Entreprise Individuelle IFU with 2 employees
  const ifuEval = evaluateEntityObligations(byId("test_ei_ifu"));
  assert.equal(stateOf(ifuEval, "GN°12")?.state, "applicable");
  assert.equal(stateOf(ifuEval, "GN°12_BIS")?.state, "applicable");
  assert.equal(stateOf(ifuEval, "GN°50_TER")?.state, "applicable");
  assert.equal(stateOf(ifuEval, "GN°4")?.state, "non_applicable");
  assert.equal(stateOf(ifuEval, "GN°2")?.state, "non_applicable");
  assert.equal(stateOf(ifuEval, "GN°50")?.state, "non_applicable");
  assert.equal(stateOf(ifuEval, "CNRC_COMPTES_SOCIAUX")?.state, "non_applicable");

  // 6. IFU threshold exceedance (> 8,000,000 DZD) shifts GN°12 to 'to_verify'
  const overIfu = { ...byId("test_ei_ifu"), previousYearTurnover: 9_500_000 };
  const overIfuEval = evaluateEntityObligations(overIfu);
  assert.equal(stateOf(overIfuEval, "GN°12")?.state, "to_verify");
  assert.equal(stateOf(overIfuEval, "GN°12")?.statusLabel, UNCERTAIN_OBLIGATION_LABEL);

  // 7. BNC & Agricultural
  const bncEval = evaluateEntityObligations(byId("test_bnc"));
  assert.equal(stateOf(bncEval, "GN°13")?.state, "applicable");
  assert.equal(stateOf(bncEval, "GN°4")?.state, "non_applicable");

  const agriEval = evaluateEntityObligations(byId("test_agricole"));
  assert.equal(stateOf(agriEval, "GN°15")?.state, "applicable");
  assert.equal(stateOf(agriEval, "GN°50")?.state, "non_applicable");
});

test("13. Deterministic Tax Calculations (G50, G4 IBS 19%/26%, G9, G3) & Workflow Guardrails", () => {
  const scenarios = createTestEntityScenarios("2025");
  const sarl = scenarios.find((s) => s.id === "test_sarl_reel")!;
  const industrie = scenarios.find((s) => s.id === "test_industrie")!;
  const services = scenarios.find((s) => s.id === "test_services")!;

  const contacts: any[] = [
    { id: "sup1", name: "FOURNISSEUR ALPHA", type: "supplier", balance: 0, nif: "001116000111222" },
    { id: "sup2", name: "FOURNISSEUR SANS NIF", type: "supplier", balance: 0, nif: "" },
    { id: "cli1", name: "CLIENT GROSSISTE", type: "client", balance: 0, nif: "002216000999888" },
  ];

  const entries: any[] = [
    {
      id: "tx1",
      date: "2025-03-05",
      description: "Vente marchandises CLIENT GROSSISTE",
      status: EntryStatus.CONFIRMED,
      sourceType: "ocr",
      documentMetadata: { supplierOrClient: "CLIENT GROSSISTE", nif: "002216000999888", invoiceNumber: "FV-01" },
      lines: [
        { id: "l1", accountCode: "411", accountName: "Clients", debit: 595000, credit: 0 },
        { id: "l2", accountCode: "700", accountName: "Ventes marchandises", debit: 0, credit: 500000 },
        { id: "l3", accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: 95000 },
      ],
    },
    {
      id: "tx2",
      date: "2025-03-10",
      description: "Achat matières FOURNISSEUR ALPHA",
      status: EntryStatus.CONFIRMED,
      sourceType: "ocr",
      documentMetadata: { supplierOrClient: "FOURNISSEUR ALPHA", nif: "001116000111222", invoiceNumber: "FA-88" },
      lines: [
        { id: "l4", accountCode: "600", accountName: "Achats", debit: 200000, credit: 0 },
        { id: "l5", accountCode: "4456", accountName: "TVA déductible", debit: 38000, credit: 0 },
        { id: "l6", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 238000 },
      ],
    },
    {
      id: "tx3",
      date: "2025-03-25",
      description: "Retenue IRG salaires & timbre",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "l7", accountCode: "421", accountName: "Rémunérations", debit: 12000, credit: 0 },
        { id: "l8", accountCode: "442", accountName: "IRG retenu", debit: 0, credit: 12000 },
        { id: "l9", accountCode: "645", accountName: "Droits de timbre", debit: 1500, credit: 0 },
        { id: "l10", accountCode: "53", accountName: "Caisse", debit: 0, credit: 1500 },
      ],
    },
  ];

  // 1. GN°50 calculation (TVA net 57,000 + IRG 12,000 + Timbre 1,500 = 70,500)
  const g50 = computeTaxDeclarationInstance({
    entity: sarl,
    declarationCode: "GN°50",
    fiscalYear: "2025",
    periodType: "mensuelle",
    periodKey: "2025-03",
    entries,
    contacts,
  });
  assert.equal(g50.totals.baseImposable, 500000);
  assert.equal(g50.totals.creditsOrAdvances, 38000);
  assert.equal(g50.totals.netPayable, 70500);
  assert.equal(g50.validationErrors.length, 0);

  // TAP 642 in 2025 must emit blocking G50_TAP_ABOLISHED validation error
  const entriesWithTap = [
    ...entries,
    {
      id: "tap1",
      date: "2025-03-28",
      description: "TAP erronée",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "lt1", accountCode: "642", accountName: "TAP", debit: 5000, credit: 0 },
        { id: "lt2", accountCode: "447", accountName: "Impôts", debit: 0, credit: 5000 },
      ],
    },
  ];
  const g50Tap = computeTaxDeclarationInstance({
    entity: sarl,
    declarationCode: "GN°50",
    fiscalYear: "2025",
    periodType: "mensuelle",
    periodKey: "2025-03",
    entries: entriesWithTap,
    contacts,
  });
  assert.ok(g50Tap.validationErrors.some((e) => e.code === "G50_TAP_ABOLISHED"));

  // 2. GN°4 IBS: 19% Industrie vs 26% Services + ERA auto-reintegrations without mutating entries
  const ibsEntries: any[] = [
    {
      id: "ibs1",
      date: "2025-06-01",
      description: "Ventes produits finis",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "a1", accountCode: "411", accountName: "Clients", debit: 2000000, credit: 0 },
        { id: "a2", accountCode: "701", accountName: "Ventes produits finis", debit: 0, credit: 2000000 },
      ],
    },
    {
      id: "ibs2",
      date: "2025-06-15",
      description: "Achats matières + amende 656 + provision IBS 695",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "a3", accountCode: "601", accountName: "Matières premières", debit: 1000000, credit: 0 },
        { id: "a4", accountCode: "656", accountName: "Amendes fiscales", debit: 50000, credit: 0 },
        { id: "a5", accountCode: "695", accountName: "IBS charge", debit: 20000, credit: 0 },
        { id: "a6", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 1070000 },
      ],
    },
  ];
  const snapshotBefore = JSON.stringify(ibsEntries);

  const g4Ind = computeTaxDeclarationInstance({
    entity: industrie,
    declarationCode: "GN°4",
    fiscalYear: "2025",
    periodType: "annuelle",
    periodKey: "2025",
    entries: ibsEntries,
  });
  assert.equal(JSON.stringify(ibsEntries), snapshotBefore, "Source entries must never be mutated");
  assert.equal(g4Ind.fields.find((f) => f.fieldCode === "G4-RATE")?.finalAmount, 19);
  assert.equal(g4Ind.totals.baseImposable, 1000000); // 930k + 50k (656) + 20k (695)
  assert.equal(g4Ind.totals.taxDue, 190000); // 19% of 1,000,000

  const g4Srv = computeTaxDeclarationInstance({
    entity: services,
    declarationCode: "GN°4",
    fiscalYear: "2025",
    periodType: "annuelle",
    periodKey: "2025",
    entries: ibsEntries,
  });
  assert.equal(g4Srv.fields.find((f) => f.fieldCode === "G4-RATE")?.finalAmount, 26);
  assert.equal(g4Srv.totals.taxDue, 260000);

  // 3. GN°9 & GN°3 detail schedules and missing NIF warning
  const entriesMissingNif = [
    ...entries,
    {
      id: "tx4",
      date: "2025-03-18",
      description: "Achat FOURNISSEUR SANS NIF",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      documentMetadata: { supplierOrClient: "FOURNISSEUR SANS NIF" },
      lines: [
        { id: "l11", accountCode: "600", accountName: "Achats", debit: 10000, credit: 0 },
        { id: "l12", accountCode: "4456", accountName: "TVA déd.", debit: 1900, credit: 0 },
        { id: "l13", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 11900 },
      ],
    },
  ];
  const g9 = computeTaxDeclarationInstance({
    entity: sarl,
    declarationCode: "GN°9",
    fiscalYear: "2025",
    periodType: "mensuelle",
    periodKey: "2025-03",
    entries: entriesMissingNif,
    contacts,
  });
  assert.equal(g9.detailRows?.length, 2);
  assert.ok(g9.validationWarnings.some((w) => w.code === "G9_MISSING_SUPPLIER_NIF"));

  const g3 = computeTaxDeclarationInstance({
    entity: sarl,
    declarationCode: "GN°3",
    fiscalYear: "2025",
    periodType: "annuelle",
    periodKey: "2025",
    entries,
    contacts,
  });
  assert.equal(g3.detailRows?.length, 1);
  assert.equal(g3.totals.baseImposable, 500000);

  // 4. Workflow guardrail: 'Déposée' blocked without filedAt + receiptReference
  const blocked = transitionDeclarationStatus(g50, "Déposée", "expert");
  assert.equal(blocked.ok, false);

  const validDepose = transitionDeclarationStatus(g50, "Déposée", "expert", {
    filedAt: "2025-04-18",
    receiptReference: "JIB-2025-00412",
  });
  assert.equal(validDepose.ok, true);
  if (validDepose.ok) {
    assert.equal(validDepose.updated.status, "Déposée");
    assert.equal(validDepose.updated.receiptReference, "JIB-2025-00412");
  }
});

test("14. G29/G30 Annual Salary Reconciliation & CNRC Social Accounts Packaging", () => {
  const scenarios = createTestEntityScenarios("2025");
  const sarl = scenarios.find((s) => s.id === "test_sarl_reel")!;
  const eurl = scenarios.find((s) => s.id === "test_eurl")!;
  const eiIfu = scenarios.find((s) => s.id === "test_ei_ifu")!;
  const banque = scenarios.find((s) => s.id === "test_banque")!;

  // 1. G29 / G30 Salary Engine
  const derived = computeMonthlyPayrollDerived({
    baseSalary: 80000,
    taxableBonuses: 20000,
    benefitsInKind: 0,
    exemptAllowances: 5000,
    irgWithheld: 15000,
  });
  assert.equal(derived.grossSalary, 100000);
  assert.equal(derived.cnasEmployee9, 9000);
  assert.equal(derived.taxableSalary, 91000);
  assert.equal(derived.netPaid, 81000); // 91,000 + 5,000 - 15,000

  const employees: any[] = [
    {
      id: "emp1",
      entityId: sarl.id,
      matricule: "M001",
      firstName: "Amine",
      lastName: "Boudjema",
      nin: "109901600012345678",
      address: "Alger",
      familyStatus: "marie",
      employmentCategory: "cadre",
      jobTitle: "Comptable",
      hireDate: "2022-01-01",
      active: true,
    },
    {
      id: "emp2",
      entityId: sarl.id,
      matricule: "M002",
      firstName: "Nabil",
      lastName: "Khelifi",
      nin: "109901600012345678", // intentional duplicate NIN to verify detection
      address: "Alger",
      familyStatus: "celibataire",
      employmentCategory: "maitrise",
      jobTitle: "Commercial",
      hireDate: "2023-03-01",
      active: true,
    },
  ];

  const payrollRecords: any[] = [];
  for (let m = 1; m <= 12; m++) {
    payrollRecords.push({
      id: `p_emp1_${m}`,
      entityId: sarl.id,
      employeeId: "emp1",
      fiscalYear: "2025",
      month: m,
      baseSalary: 80000,
      taxableBonuses: 20000,
      benefitsInKind: 0,
      exemptAllowances: 5000,
      irgWithheld: 15000,
      ...derived,
    });
  }

  const salaryLedgerEntries: any[] = [
    {
      id: "sal_yr",
      date: "2025-12-31",
      description: "Centralisation annuelle paie 2025",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "s1", accountCode: "631", accountName: "Rémunérations", debit: 1200000, credit: 0 },
        { id: "s2", accountCode: "431", accountName: "CNAS 9%", debit: 0, credit: 108000 },
        { id: "s3", accountCode: "4421", accountName: "IRG Salaires", debit: 0, credit: 180000 },
        { id: "s4", accountCode: "421", accountName: "Personnel dû", debit: 0, credit: 912000 },
      ],
    },
  ];

  const g50Jan = computeTaxDeclarationInstance({
    entity: sarl,
    declarationCode: "GN°50",
    fiscalYear: "2025",
    periodType: "mensuelle",
    periodKey: "2025-12",
    entries: salaryLedgerEntries,
  });

  const g29 = buildG29G30Package({
    entity: sarl,
    fiscalYear: "2025",
    employees,
    payrollRecords,
    entries: salaryLedgerEntries,
    declarations: [g50Jan],
  });

  assert.equal(g29.totals.employeeCount, 2);
  assert.equal(g29.totals.totalGrossSalary, 1200000);
  assert.equal(g29.totals.totalIrgWithheld, 180000);
  assert.equal(g29.reconciliation.gapVs631, 0);
  assert.equal(g29.reconciliation.gapVs442, 0);
  assert.equal(g29.reconciliation.gapVsG50, 0);
  assert.ok(g29.reconciliation.issues.some((i) => i.code === "G30_DUPLICATE_EMPLOYEE"));

  const g29Blocked = transitionG29Status(g29, "Déposée", "admin");
  assert.equal(g29Blocked.ok, false);
  const g29Allowed = transitionG29Status(g29, "Déposée", "admin", {
    filedAt: "2026-04-20",
    receiptReference: "G29-2025-991",
  });
  assert.equal(g29Allowed.ok, true);

  // 2. CNRC Social Accounts Packaging (EURL, SARL, EI Exempt, Banque)
  const cnrcEntries: any[] = [
    {
      id: "c1",
      date: "2025-01-05",
      description: "Capital social",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "c1a", accountCode: "512", accountName: "Banques", debit: 1000000, credit: 0 },
        { id: "c1b", accountCode: "101", accountName: "Capital social", debit: 0, credit: 1000000 },
      ],
    },
    {
      id: "c2",
      date: "2025-06-10",
      description: "Prestation conseil",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "c2a", accountCode: "411", accountName: "Clients", debit: 500000, credit: 0 },
        { id: "c2b", accountCode: "706", accountName: "Prestations", debit: 0, credit: 500000 },
      ],
    },
    {
      id: "c3",
      date: "2025-07-01",
      description: "Honoraires comptables",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "c3a", accountCode: "622", accountName: "Honoraires", debit: 100000, credit: 0 },
        { id: "c3b", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 100000 },
      ],
    },
  ];

  const cnrcEurl = buildCnrcFilingPackage({ entity: eurl, fiscalYear: "2025", entries: cnrcEntries });
  assert.equal(cnrcEurl.isSubjectToCnrc, true);
  assert.equal(cnrcEurl.agType, "DECISION_ASSOCIE_UNIQUE");
  assert.equal(cnrcEurl.bankSpecificStatements, undefined);
  assert.equal(cnrcEurl.profitAllocation.legalReserve5Pct, 20000); // 5% of 400,000
  assert.equal(
    cnrcEurl.reconciliationChecks.some((c) => c.code === "CNRC_BILAN_UNBALANCED"),
    false
  );
  assert.ok(cnrcEurl.pvMinutesFr.includes("ASSOCIÉ UNIQUE"));
  assert.ok(cnrcEurl.pvMinutesAr.includes("الشريك الوحيد"));

  const cnrcSarl = buildCnrcFilingPackage({ entity: sarl, fiscalYear: "2025", entries: cnrcEntries });
  assert.equal(cnrcSarl.agType, "AGO");
  assert.ok(cnrcSarl.pvMinutesFr.includes("ASSEMBLÉE GÉNÉRALE"));

  const cnrcIfu = buildCnrcFilingPackage({ entity: eiIfu, fiscalYear: "2025", entries: cnrcEntries });
  assert.equal(cnrcIfu.isSubjectToCnrc, false);
  assert.equal(cnrcIfu.status, "Non applicable");

  const cnrcBanque = buildCnrcFilingPackage({ entity: banque, fiscalYear: "2025", entries: cnrcEntries });
  assert.equal(cnrcBanque.bankSpecificStatements?.enabled, true);
  assert.ok((cnrcBanque.bankSpecificStatements?.tft.length || 0) > 0);
  assert.ok((cnrcBanque.bankSpecificStatements?.tvcp.length || 0) > 0);
  assert.ok((cnrcBanque.bankSpecificStatements?.horsBilan.length || 0) > 0);

  const cnrcBlocked = transitionCnrcStatus(cnrcSarl, "Déposée", "admin");
  assert.equal(cnrcBlocked.ok, false);
  const cnrcOk = transitionCnrcStatus(cnrcSarl, "Déposée", "admin", {
    filingDate: "2026-07-10",
    cnrcReceiptNumber: "SIDJIL-2026-7712",
  });
  assert.equal(cnrcOk.ok, true);
});

test("15. Tax Workspace API Persistence & Applicability Endpoint Round-Trip", async () => {
  await withTestAuthEnv(async () => {
    const tmpDir = createTempDir("comptadz-tax-api-");
    const prev = runtimeConfig.getConfig();
    storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
    await storageRegistry.init();

    const app = createServerApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // Unauthenticated request must return 401
      const unauthGet = await fetch(`${baseUrl}/api/tax/workspace`);
      assert.equal(unauthGet.status, 401);

      const { status: loginStatus, body: authBody } = await loginForTest(
        baseUrl,
        "comptable",
        TEST_PASSWORDS.ACCOUNTANT_PASSCODE
      );
      assert.equal(loginStatus, 200);
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authBody.token}`,
      };

      // 1. Invalid workspace sync returns 400
      const badSync = await fetch(`${baseUrl}/api/tax/workspace/sync`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ invalid: true }),
      });
      assert.equal(badSync.status, 400);

      // 2. Valid workspace sync + GET reload round-trip
      const workspace = createDefaultTaxWorkspace({
        name: "SARL TEST API DZ",
        address: "Alger Centre",
        rc: "24B0102030",
        nif: "002416010203040",
        ai: "160102030",
        nis: "002416001020304",
        fiscalYear: "2025",
      });

      const syncRes = await fetch(`${baseUrl}/api/tax/workspace/sync`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ taxWorkspace: workspace }),
      });
      assert.equal(syncRes.status, 200);

      const getRes = await fetch(`${baseUrl}/api/tax/workspace`, {
        headers: { Authorization: `Bearer ${authBody.token}` },
      });
      assert.equal(getRes.status, 200);
      const getBody = (await getRes.json()) as any;
      assert.equal(getBody.taxWorkspace.companies[0].name, "SARL TEST API DZ");
      assert.equal(getBody.taxWorkspace.companies[0].nif, "002416010203040");

      // 3. Evaluate applicability endpoint
      const snc = createTestEntityScenarios("2025").find((s) => s.id === "test_snc")!;
      const evalRes = await fetch(`${baseUrl}/api/tax/evaluate-applicability`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ company: snc }),
      });
      assert.equal(evalRes.status, 200);
      const evalBody = (await evalRes.json()) as any;
      const g4Item = evalBody.evaluations.find((e: any) => e.declarationCode === "GN°4");
      assert.equal(g4Item.state, "to_verify");
      assert.equal(g4Item.statusLabel, UNCERTAIN_OBLIGATION_LABEL);

      // 4. Invalid company evaluates to 400
      const badEval = await fetch(`${baseUrl}/api/tax/evaluate-applicability`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ company: {} }),
      });
      assert.equal(badEval.status, 400);
    } finally {
      server.close();
      storageRegistry.reconfigure({
        dbProvider: prev.dbProvider,
        storageProvider: prev.storageProvider,
        storageDir: prev.storageDir,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

test("16. Employee Expense Claims: Mileage, Per-Diem, Policy Enforcement, RBAC & SCF Posting", () => {
  // 1. Mileage & Per-Diem calculations
  const mileage = computeClaimAmounts(
    { expenseMode: "mileage", distanceKm: 250, category: "transport_mileage" },
    DEFAULT_EXPENSE_POLICY
  );
  assert.equal(mileage.amountTtc, 250 * DEFAULT_EXPENSE_POLICY.mileageRateDzdPerKm);
  assert.equal(mileage.tvaAmount, 0);

  const perDiem = computeClaimAmounts(
    { expenseMode: "per_diem", daysCount: 3, category: "meals_entertainment" },
    DEFAULT_EXPENSE_POLICY
  );
  assert.equal(perDiem.amountTtc, 3 * DEFAULT_EXPENSE_POLICY.dailyPerDiemMealDzd);

  // 2. Policy violations detection: missing receipt > threshold, cash ceiling, entertainment cap, non-recoverable VAT, Friday weekend
  const flaggedCheck = evaluateExpensePolicy(
    {
      employeeName: "Karim Benali",
      title: "Dîner clients Oran",
      date: "2025-05-09", // Friday (Algerian weekend)
      category: "meals_entertainment",
      expenseMode: "receipt",
      amountHt: 110000,
      tvaAmount: 9900,
      amountTtc: 119900,
      tvaRecoverable: true,
      paymentMethod: "cash",
    },
    DEFAULT_EXPENSE_POLICY
  );
  assert.equal(flaggedCheck.compliant, false);
  assert.equal(flaggedCheck.hasBlocking, false);
  const codes = flaggedCheck.violations.map((v) => v.code);
  assert.ok(codes.includes("MISSING_RECEIPT"));
  assert.ok(codes.includes("CASH_CEILING_EXCEEDED"));
  assert.ok(codes.includes("ENTERTAINMENT_CAP_EXCEEDED"));
  assert.ok(codes.includes("NON_RECOVERABLE_VAT_CATEGORY"));
  assert.ok(codes.includes("WEEKEND_EXPENSE"));

  // 3. RBAC enforcement & SCF Journal Entry generation
  const validClaim: any = {
    id: "exp_100",
    dossierId: "dossier_primary",
    employeeName: "Yasmine Haddad",
    title: "Fournitures bureau & imprimante",
    date: "2025-05-12", // Monday
    category: "supplies",
    expenseMode: "receipt",
    amountHt: 10000,
    tvaAmount: 1900,
    amountTtc: 11900,
    tvaRecoverable: true,
    paymentMethod: "personal_card",
    documentId: "doc_1",
    documentFileName: "recu.pdf",
    policyCheck: { compliant: true, hasBlocking: false, violations: [] },
    status: "submitted",
    createdBy: "salarie",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Employee cannot approve
  const empApprove = transitionExpenseClaimStatus(validClaim, "approved", "salarie", "employee");
  assert.equal(empApprove.ok, false);

  // Reviewer approves
  const revApprove = transitionExpenseClaimStatus(validClaim, "approved", "reviseur", "reviewer");
  assert.equal(revApprove.ok, true);
  if (revApprove.ok) {
    assert.equal(revApprove.updated.status, "approved");

    // Generate balanced SCF entry (606 Debit 10,000 + 4456 Debit 1,900 = 421 Credit 11,900)
    const entry = buildScfJournalEntryForExpense(revApprove.updated, "2025");
    const sumD = entry.lines.reduce((s, l) => s + l.debit, 0);
    const sumC = entry.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(sumD, 11900);
    assert.equal(sumC, 11900);
    assert.ok(entry.lines.some((l) => l.accountCode === "606" && l.debit === 10000));
    assert.ok(entry.lines.some((l) => l.accountCode === "4456" && l.debit === 1900));
    assert.ok(entry.lines.some((l) => l.accountCode === "421" && l.credit === 11900));

    // Non-recoverable VAT expense absorbs TTC directly into expense class 6
    const nonRecEntry = buildScfJournalEntryForExpense(
      { ...revApprove.updated, tvaRecoverable: false, paymentMethod: "company_card" },
      "2025"
    );
    assert.equal(nonRecEntry.lines.some((l) => l.accountCode === "4456"), false);
    assert.ok(nonRecEntry.lines.some((l) => l.accountCode === "606" && l.debit === 11900));
    assert.ok(nonRecEntry.lines.some((l) => l.accountCode === "512" && l.credit === 11900));
  }
});

test("17. Cabinet Governance: Granular RBAC, Isolated Dossiers, Comments & Tamper-Evident SHA-256 Audit Chain", () => {
  // 1. RBAC checks across all 7 roles
  assert.equal(hasPermission("admin", "settings:ai"), true);
  assert.equal(hasPermission("reviewer", "expenses:approve"), true);
  assert.equal(hasPermission("reviewer", "dossiers:manage"), false);
  assert.equal(hasPermission("bookkeeper", "entries:write"), true);
  assert.equal(hasPermission("bookkeeper", "expenses:approve"), false);
  assert.equal(hasPermission("client", "comments:write"), true);
  assert.equal(hasPermission("client", "entries:write"), false);
  assert.equal(hasPermission("auditor", "audit:read"), true);
  assert.equal(hasPermission("auditor", "entries:write"), false);
  assert.equal(hasPermission("employee", "expenses:submit"), true);
  assert.equal(hasPermission("employee", "audit:read"), false);

  // 2. Isolated client dossier creation & ledger isolation during dossier switching
  const primaryLedger = {
    entries: [
      {
        id: "p_e1",
        date: "2025-01-10",
        description: "Écriture dossier principal",
        status: EntryStatus.CONFIRMED,
        sourceType: "manual" as const,
        lines: [
          { id: "l1", accountCode: "512", accountName: "Banques", debit: 10000, credit: 0 },
          { id: "l2", accountCode: "101", accountName: "Capital", debit: 0, credit: 10000 },
        ],
      },
    ],
    contacts: [],
    accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 10),
    journals: DEFAULT_JOURNALS,
    company: {
      name: "SARL PRINCIPALE",
      address: "Alger",
      rc: "24B001",
      nif: "002416000111222",
      ai: "16001",
      nis: "0024160001",
      fiscalYear: "2025",
    },
  };

  let cab = createDefaultCabinetWorkspace(primaryLedger.company, primaryLedger);
  const created = createIsolatedClientDossier({
    state: cab,
    name: "EURL CLIENT B",
    nif: "002516000999111",
    fiscalYear: "2025",
    assignedAccountant: "comptable",
    baseAccounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 10),
    baseJournals: DEFAULT_JOURNALS,
    actorUsername: "admin",
    actorRole: "admin",
  });
  cab = created.updatedState;
  assert.equal(cab.dossiers.length, 2);

  const switchedToB = switchCabinetDossier(cab, created.newDossier.id, primaryLedger, "admin", "admin");
  assert.ok(switchedToB);
  assert.equal(switchedToB.updatedState.activeDossierId, created.newDossier.id);
  assert.equal(switchedToB.loadedLedger.entries.length, 0, "Client B ledger must start isolated and empty");

  // 3. Collaboration comments & resolve workflow
  const cmtRes = addCollaborationComment(
    switchedToB.updatedState.comments,
    switchedToB.updatedState.auditTrail,
    {
      dossierId: created.newDossier.id,
      targetType: "dossier",
      targetId: created.newDossier.id,
      targetLabel: "EURL CLIENT B",
      authorUsername: "reviseur",
      authorRole: "reviewer",
      message: "Vérifier bilan d'ouverture",
    }
  );
  assert.equal(cmtRes.comments.length, 1);
  assert.equal(cmtRes.comments[0].resolved, false);

  const resolvedRes = resolveCollaborationComment(
    cmtRes.comments,
    cmtRes.auditTrail,
    cmtRes.comments[0].id,
    "comptable",
    "accountant"
  );
  assert.equal(resolvedRes.comments[0].resolved, true);

  // 4. SHA-256 Audit Chain Verification & Tamper Detection
  const trail = appendAuditEvent(resolvedRes.auditTrail, {
    dossierId: created.newDossier.id,
    entityType: "entry",
    entityId: "entry_b1",
    action: "confirmed",
    actorUsername: "comptable",
    actorRole: "accountant",
    fieldChanges: [{ field: "amount", before: "0", after: "50000" }],
  });

  const validReport = verifyAuditChain(trail);
  assert.equal(validReport.intact, true);
  assert.equal(validReport.total, trail.length);

  // Tamper fieldChanges on last event -> verifyAuditChain must detect break
  const tampered = trail.map((ev, idx) =>
    idx === trail.length - 1
      ? { ...ev, fieldChanges: [{ field: "amount", before: "0", after: "999999" }] }
      : ev
  );
  const brokenReport = verifyAuditChain(tampered);
  assert.equal(brokenReport.intact, false);
  assert.equal(brokenReport.brokenAtSequence, trail[trail.length - 1].sequence);
});

test("18. Backend /api/cabinet/* Endpoints: Immutability Guard, SHA-256 Verify & Server RBAC Enforcement", async () => {
  await withTestAuthEnv(async () => {
    const tmpDir = createTempDir("comptadz-cabinet-api-");
    const prev = runtimeConfig.getConfig();
    storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
    await storageRegistry.init();

    const app = createServerApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const { status: adminStatus, body: adminAuth } = await loginForTest(
        baseUrl,
        "admin",
        TEST_PASSWORDS.ADMIN_PASSCODE
      );
      assert.equal(adminStatus, 200);
      const adminHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminAuth.token}`,
      };

      const companyInfo = {
        name: "SARL CABINET API",
        address: "Alger",
        rc: "24B002",
        nif: "002416000222333",
        ai: "16002",
        nis: "0024160002",
        fiscalYear: "2025",
      };
      const cab = createDefaultCabinetWorkspace(companyInfo, {
        entries: [],
        contacts: [],
        accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 5),
        journals: DEFAULT_JOURNALS,
        company: companyInfo,
      });
      const { auditTrail: _clientTrail, ...cabWithoutTrail } = cab;

      // 1. Sync valid workspace (omitting client auditTrail -> server creates HMAC audit event #1)
      const syncOk = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ cabinetWorkspace: cabWithoutTrail }),
      });
      assert.equal(syncOk.status, 200);
      const syncOkBody = (await syncOk.json()) as any;
      const serverCab1 = syncOkBody.cabinetWorkspace;
      assert.equal(serverCab1.auditTrail.length, 1);
      assert.ok(serverCab1.auditTrail[0].hmacSignature);

      // Sync a second domain change (comment) -> server creates HMAC audit event #2
      const withComment = {
        ...serverCab1,
        comments: [
          {
            id: "cmt_api_1",
            dossierId: "dossier_primary",
            targetType: "dossier",
            targetId: "dossier_primary",
            targetLabel: "SARL CABINET API",
            authorUsername: "admin",
            authorRole: "admin",
            message: "Vérification initiale",
            createdAt: new Date().toISOString(),
            resolved: false,
          },
        ],
      };
      const sync2Res = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ cabinetWorkspace: withComment }),
      });
      assert.equal(sync2Res.status, 200);
      const sync2Body = (await sync2Res.json()) as any;
      const serverCab2 = sync2Body.cabinetWorkspace;
      assert.equal(serverCab2.auditTrail.length, 2);

      // 2. Reject audit trail truncation (409 Conflict)
      const truncRes = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          cabinetWorkspace: { ...serverCab2, auditTrail: serverCab1.auditTrail },
        }),
      });
      assert.equal(truncRes.status, 409);

      // 3. Reject tampered audit chain (400 Bad Request)
      const tamperedTrail = serverCab2.auditTrail.map((ev: any, i: number) =>
        i === serverCab2.auditTrail.length - 1 ? { ...ev, note: "TAMPERED_NOTE" } : ev
      );
      const tamperRes = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ cabinetWorkspace: { ...serverCab2, auditTrail: tamperedTrail } }),
      });
      assert.equal(tamperRes.status, 400);

      // 4. Server audit chain verify endpoint returns intact: true + HMAC counts (with audit:read)
      const verifyRes = await fetch(`${baseUrl}/api/cabinet/audit/verify`, {
        headers: { Authorization: `Bearer ${adminAuth.token}` },
      });
      assert.equal(verifyRes.status, 200);
      const verifyJson = (await verifyRes.json()) as any;
      assert.equal(verifyJson.intact, true);
      assert.equal(verifyJson.total, 2);
      assert.equal(verifyJson.hmacSignedCount, 2);

      // 5. Server RBAC check on /api/cabinet/expenses/save & /api/cabinet/expenses/transition
      const sampleClaim = {
        id: "exp_api_1",
        dossierId: "dossier_primary",
        employeeName: "Salarie Test",
        title: "Mission Constantine",
        date: "2025-05-12",
        category: "transport_mileage",
        expenseMode: "mileage",
        distanceKm: 100,
        amountHt: 3600,
        tvaAmount: 0,
        amountTtc: 3600,
        tvaRecoverable: false,
        paymentMethod: "personal_card",
        status: "submitted",
      };

      const saveClaimRes = await fetch(`${baseUrl}/api/cabinet/expenses/save`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ claim: sampleClaim }),
      });
      assert.equal(saveClaimRes.status, 201);

      // Unauthenticated -> 401
      const unauthTrans = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimId: sampleClaim.id, nextStatus: "approved" }),
      });
      assert.equal(unauthTrans.status, 401);

      // Login as bookkeeper -> 403 Forbidden (bookkeeper lacks expenses:approve)
      const { status: bookStatus, body: bookData } = await loginForTest(
        baseUrl,
        "operateur",
        TEST_PASSWORDS.BOOKKEEPER_PASSCODE
      );
      assert.equal(bookStatus, 200);
      assert.equal(bookData.user.role, "bookkeeper");

      const bookTrans = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bookData.token}`,
        },
        body: JSON.stringify({ claimId: sampleClaim.id, nextStatus: "approved" }),
      });
      assert.equal(bookTrans.status, 403);

      // Login as reviewer -> 200 OK + HMAC-signed audit event returned
      const { status: revStatus, body: revData } = await loginForTest(
        baseUrl,
        "reviseur",
        TEST_PASSWORDS.REVIEWER_PASSCODE
      );
      assert.equal(revStatus, 200);
      assert.equal(revData.user.role, "reviewer");

      const revTrans = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${revData.token}`,
        },
        body: JSON.stringify({ claimId: sampleClaim.id, nextStatus: "approved" }),
      });
      assert.equal(revTrans.status, 200);
      const revBody = (await revTrans.json()) as any;
      assert.equal(revBody.claim.status, "approved");
      assert.equal(revBody.claim.reviewedBy, "reviseur");
      assert.equal(revBody.latestAuditEvent.actorRole, "reviewer");
      assert.ok(revBody.latestAuditEvent.eventHash.length === 64);
      assert.ok(revBody.latestAuditEvent.hmacSignature?.length === 64);
    } finally {
      server.close();
      storageRegistry.reconfigure({
        dbProvider: prev.dbProvider,
        storageProvider: prev.storageProvider,
        storageDir: prev.storageDir,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

test("19. Point 6 Engines: Fixed Assets (Linear/Degressive/Disposal), Perpetual Inventory (CMP/FIFO) & FX (666/766)", () => {
  // 1. Fixed Assets: Linear & Degressive schedule + non-duplicable period posting + Disposal 652/752
  const linearAsset: any = {
    id: "ast_lin_1",
    dossierId: "dossier_primary",
    assetCode: "IMM-001",
    name: "Véhicule utilitaire",
    categoryCode: "218",
    assetAccountCode: "218",
    depreciationAccountCode: "2818",
    acquisitionDate: "2025-01-01",
    serviceStartDate: "2025-01-01",
    acquisitionCost: 1200000,
    residualValue: 0,
    usefulLifeYears: 5,
    method: "linear",
    status: "active",
    postedPeriods: [],
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
  };

  const linSchedule = computeAssetSchedule(linearAsset);
  assert.equal(linSchedule.length, 60);
  assert.equal(linSchedule[0].monthlyCharge, 20000);
  assert.equal(linSchedule[59].closingNbv, 0);

  const acqEntry = buildAssetAcquisitionEntry(linearAsset, { supplierAccountCode: "404", vatAmount: 228000 });
  assert.equal(
    acqEntry.lines.reduce((s, l) => s + l.debit, 0),
    acqEntry.lines.reduce((s, l) => s + l.credit, 0)
  );
  assert.ok(acqEntry.lines.some((l) => l.accountCode === "44562" && l.debit === 228000));

  const depJan = buildDepreciationJournalEntriesForPeriod([linearAsset], "2025-01", "2025");
  assert.ok(depJan.entry);
  assert.equal(depJan.totalCharge, 20000);
  assert.deepEqual(depJan.postedAssetIds, ["ast_lin_1"]);
  assert.ok(depJan.entry.lines.some((l) => l.accountCode === "681" && l.debit === 20000));
  assert.ok(depJan.entry.lines.some((l) => l.accountCode === "2818" && l.credit === 20000));

  // Prevent double-posting once period is recorded on asset
  const alreadyPostedAsset = { ...linearAsset, postedPeriods: ["2025-01"] };
  const dupDepJan = buildDepreciationJournalEntriesForPeriod([alreadyPostedAsset], "2025-01", "2025");
  assert.equal(dupDepJan.entry, null);
  assert.equal(dupDepJan.totalCharge, 0);

  // Degressive (5 yrs -> coeff 2.0 -> 40% first year = 480,000 -> 40,000 / month)
  const degressiveAsset = { ...linearAsset, id: "ast_deg_1", method: "degressive" as const };
  const degSchedule = computeAssetSchedule(degressiveAsset);
  assert.equal(degSchedule[0].monthlyCharge, 40000);
  assert.equal(degSchedule[degSchedule.length - 1].closingNbv, 0);

  // Disposal after 6 months (accumulated = 120,000, NBV = 1,080,000); sold at 1,150,000 -> Gain 752 = 70,000
  const dispGain = buildAssetDisposalEntry(linearAsset, "2025-06-30", 1150000, "462");
  assert.equal(dispGain.accumulatedAmort, 120000);
  assert.equal(dispGain.netBookValue, 1080000);
  assert.equal(dispGain.gainOrLoss, 70000);
  assert.equal(
    dispGain.entry.lines.reduce((s, l) => s + l.debit, 0),
    dispGain.entry.lines.reduce((s, l) => s + l.credit, 0)
  );
  assert.ok(dispGain.entry.lines.some((l) => l.accountCode === "752" && l.credit === 70000));

  // 2. Perpetual Inventory: CMP vs FIFO & COGS 600/30
  const skuCmp: any = {
    id: "sku_cmp",
    dossierId: "dossier_primary",
    skuCode: "ART-CMP",
    name: "Câble Réseau",
    category: "merchandise",
    unit: "m",
    valuationMethod: "cmp",
    minStockAlert: 5,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
  };
  const skuFifo: any = { ...skuCmp, id: "sku_fifo", skuCode: "ART-FIFO", valuationMethod: "fifo" };

  // CMP: In 10 @ 100 + In 10 @ 140 => CUMP 120; Out 12 => COGS 1440, remaining 8 @ 120 = 960
  const cmpIn1 = recordAndValueMovement({
    sku: skuCmp,
    existingMovements: [],
    dossierId: "dossier_primary",
    date: "2025-02-01",
    type: "in",
    quantity: 10,
    unitCostDzd: 100,
  });
  assert.equal(cmpIn1.ok, true);
  if (!cmpIn1.ok) throw new Error("cmpIn1 failed");
  const cmpIn2 = recordAndValueMovement({
    sku: skuCmp,
    existingMovements: [cmpIn1.movement],
    dossierId: "dossier_primary",
    date: "2025-02-05",
    type: "in",
    quantity: 10,
    unitCostDzd: 140,
  });
  assert.equal(cmpIn2.ok, true);
  if (!cmpIn2.ok) throw new Error("cmpIn2 failed");
  const cmpOut = recordAndValueMovement({
    sku: skuCmp,
    existingMovements: [cmpIn1.movement, cmpIn2.movement],
    dossierId: "dossier_primary",
    date: "2025-02-10",
    type: "out",
    quantity: 12,
  });
  assert.equal(cmpOut.ok, true);
  if (!cmpOut.ok) throw new Error("cmpOut failed");
  assert.equal(cmpOut.movement.totalCostDzd, 1440);
  assert.ok(cmpOut.entry.lines.some((l) => l.accountCode === "600" && l.debit === 1440));
  assert.ok(cmpOut.entry.lines.some((l) => l.accountCode === "30" && l.credit === 1440));

  const cmpSummary = computeSkuValuation(skuCmp, [cmpIn1.movement, cmpIn2.movement, cmpOut.movement]);
  assert.equal(cmpSummary.quantityOnHand, 8);
  assert.equal(cmpSummary.totalStockValueDzd, 960);

  // FIFO: In 10 @ 100 + In 10 @ 140; Out 12 => 10*100 + 2*140 = 1280 COGS, remaining 8 @ 140 = 1120
  const fifoIn1 = recordAndValueMovement({
    sku: skuFifo,
    existingMovements: [],
    dossierId: "dossier_primary",
    date: "2025-02-01",
    type: "in",
    quantity: 10,
    unitCostDzd: 100,
  });
  assert.equal(fifoIn1.ok, true);
  if (!fifoIn1.ok) throw new Error("fifoIn1 failed");
  const fifoIn2 = recordAndValueMovement({
    sku: skuFifo,
    existingMovements: [fifoIn1.movement],
    dossierId: "dossier_primary",
    date: "2025-02-05",
    type: "in",
    quantity: 10,
    unitCostDzd: 140,
  });
  assert.equal(fifoIn2.ok, true);
  if (!fifoIn2.ok) throw new Error("fifoIn2 failed");
  const fifoOut = recordAndValueMovement({
    sku: skuFifo,
    existingMovements: [fifoIn1.movement, fifoIn2.movement],
    dossierId: "dossier_primary",
    date: "2025-02-10",
    type: "out",
    quantity: 12,
  });
  assert.equal(fifoOut.ok, true);
  if (!fifoOut.ok) throw new Error("fifoOut failed");
  assert.equal(fifoOut.movement.totalCostDzd, 1280);

  const fifoSummary = computeSkuValuation(skuFifo, [fifoIn1.movement, fifoIn2.movement, fifoOut.movement]);
  assert.equal(fifoSummary.quantityOnHand, 8);
  assert.equal(fifoSummary.totalStockValueDzd, 1120);

  // Insufficient stock guard
  const badOut = recordAndValueMovement({
    sku: skuFifo,
    existingMovements: [fifoIn1.movement, fifoIn2.movement, fifoOut.movement],
    dossierId: "dossier_primary",
    date: "2025-02-12",
    type: "out",
    quantity: 50,
  });
  assert.equal(badOut.ok, false);

  // 3. Multi-Currency FX: Booking, Realized Gain (766) / Loss (666), & Period-End Revaluation
  const invExp: any = {
    id: "fx_1",
    dossierId: "dossier_primary",
    invoiceNumber: "EXP-2025-01",
    direction: "receivable",
    counterpartyName: "EURO CLIENT SAS",
    counterpartyAccount: "411",
    offsetAccountCode: "700",
    currency: "EUR",
    issueDate: "2025-03-01",
    dueDate: "2025-04-01",
    foreignAmount: 1000,
    paidForeignAmount: 0,
    bookingRate: 145,
    bookedDzdAmount: 145000,
    status: "open",
    settlements: [],
    createdAt: "2025-03-01T00:00:00.000Z",
    updatedAt: "2025-03-01T00:00:00.000Z",
  };
  const fxBookEntry = buildFxInvoiceBookingEntry(invExp);
  assert.ok(fxBookEntry.lines.some((l) => l.accountCode === "411" && l.debit === 145000));
  assert.ok(fxBookEntry.lines.some((l) => l.accountCode === "700" && l.credit === 145000));

  // Partial settlement 400 EUR @ 150 -> Gain 2000 DZD (766)
  const stlGain = computeAndBuildFxSettlement({
    invoice: invExp,
    date: "2025-03-20",
    foreignAmount: 400,
    settlementRate: 150,
  });
  assert.equal(stlGain.ok, true);
  if (!stlGain.ok) throw new Error("stlGain failed");
  assert.equal(stlGain.fxGainOrLossDzd, 2000);
  assert.ok(stlGain.entry.lines.some((l) => l.accountCode === "766" && l.credit === 2000));
  assert.equal(stlGain.updatedInvoice.status, "partial");

  // Second partial settlement 200 EUR @ 140 -> Loss -1000 DZD (666)
  const stlLoss = computeAndBuildFxSettlement({
    invoice: stlGain.updatedInvoice,
    date: "2025-03-25",
    foreignAmount: 200,
    settlementRate: 140,
  });
  assert.equal(stlLoss.ok, true);
  if (!stlLoss.ok) throw new Error("stlLoss failed");
  assert.equal(stlLoss.fxGainOrLossDzd, -1000);
  assert.ok(stlLoss.entry.lines.some((l) => l.accountCode === "666" && l.debit === 1000));

  // Period-end revaluation on remaining 400 EUR at closing rate 148 (+1200 DZD unrealized gain)
  const revalRows = computePeriodEndFxRevaluation(
    [stlLoss.updatedInvoice],
    [{ currency: "EUR", rateToDzd: 148, effectiveDate: "2025-12-31", source: "Clôture" }],
    "dossier_primary"
  );
  assert.equal(revalRows.length, 1);
  assert.equal(revalRows[0].openForeignAmount, 400);
  assert.equal(revalRows[0].unrealizedFxDiffDzd, 1200);

  const revalEntry = buildFxRevaluationJournalEntry(revalRows, "2025-12-31");
  assert.ok(revalEntry);
  assert.equal(
    revalEntry.lines.reduce((s, l) => s + l.debit, 0),
    revalEntry.lines.reduce((s, l) => s + l.credit, 0)
  );
  assert.ok(revalEntry.lines.some((l) => l.accountCode === "766" && l.credit === 1200));
});

test("20. Backend /api/ops/* Persistence & FX Revaluation Preview Round-Trip", async () => {
  await withTestAuthEnv(async () => {
    const tmpDir = createTempDir("comptadz-ops-api-");
    const prev = runtimeConfig.getConfig();
    storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
    await storageRegistry.init();

    const app = createServerApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const { status: loginStatus, body: authBody } = await loginForTest(
        baseUrl,
        "comptable",
        TEST_PASSWORDS.ACCOUNTANT_PASSCODE
      );
      assert.equal(loginStatus, 200);
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authBody.token}`,
      };

      // 1. Invalid ops workspace sync returns 400
      const badSync = await fetch(`${baseUrl}/api/ops/workspace/sync`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ opsWorkspace: { assets: "bad" } }),
      });
      assert.equal(badSync.status, 400);

      // 2. Valid workspace sync + GET round-trip
      const ws = createDefaultAssetsInventoryFxWorkspace();
      ws.assets.push({
        id: "ast_api_1",
        dossierId: "dossier_primary",
        assetCode: "IMM-API-1",
        name: "Serveur Dell",
        categoryCode: "218",
        assetAccountCode: "218",
        depreciationAccountCode: "2818",
        acquisitionDate: "2025-01-10",
        serviceStartDate: "2025-01-10",
        acquisitionCost: 500000,
        residualValue: 0,
        usefulLifeYears: 5,
        method: "linear",
        status: "active",
        postedPeriods: [],
        createdAt: "2025-01-10T00:00:00.000Z",
        updatedAt: "2025-01-10T00:00:00.000Z",
      });
      ws.fxInvoices.push({
        id: "fx_api_1",
        dossierId: "dossier_primary",
        invoiceNumber: "IMP-2025-99",
        direction: "payable",
        counterpartyName: "SUPPLIER GMBH",
        counterpartyAccount: "401",
        offsetAccountCode: "600",
        currency: "EUR",
        issueDate: "2025-06-01",
        dueDate: "2025-07-01",
        foreignAmount: 2000,
        paidForeignAmount: 0,
        bookingRate: 145,
        bookedDzdAmount: 290000,
        status: "open",
        settlements: [],
        createdAt: "2025-06-01T00:00:00.000Z",
        updatedAt: "2025-06-01T00:00:00.000Z",
      });

      const syncRes = await fetch(`${baseUrl}/api/ops/workspace/sync`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ opsWorkspace: ws }),
      });
      assert.equal(syncRes.status, 200);

      const getRes = await fetch(`${baseUrl}/api/ops/workspace`, {
        headers: { Authorization: `Bearer ${authBody.token}` },
      });
      assert.equal(getRes.status, 200);
      const getBody = (await getRes.json()) as any;
      assert.equal(getBody.opsWorkspace.assets.length, 1);
      assert.equal(getBody.opsWorkspace.assets[0].assetCode, "IMM-API-1");

      // 3. FX revaluation preview endpoint
      const prevRes = await fetch(`${baseUrl}/api/ops/fx-revaluation/preview`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          fxInvoices: ws.fxInvoices,
          fxRates: [{ currency: "EUR", rateToDzd: 142, effectiveDate: "2025-12-31", source: "Banque" }],
          dossierId: "dossier_primary",
        }),
      });
      assert.equal(prevRes.status, 200);
      const prevBody = (await prevRes.json()) as any;
      assert.equal(prevBody.rows.length, 1);
      // Payable EUR 2000 booked @ 145 (290k) revalued @ 142 (284k) => +6,000 DZD unrealized FX gain
      assert.equal(prevBody.rows[0].unrealizedFxDiffDzd, 6000);
    } finally {
      server.close();
      storageRegistry.reconfigure({
        dbProvider: prev.dbProvider,
        storageProvider: prev.storageProvider,
        storageDir: prev.storageDir,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

test("21. Journals Auto-Counterpart, 3 Entry Corrections (incl. Python Negative Storno), Class 2 Asset Detection & Opening Unpaid Invoices", async () => {
  const bankJournal = DEFAULT_JOURNALS.find((j) => j.code === "B");
  const buyJournal = DEFAULT_JOURNALS.find((j) => j.code === "A");
  assert.ok(bankJournal && bankJournal.autoMode === "auto_both");
  assert.ok(buyJournal && buyJournal.autoMode === "auto_credit");

  // 1. Auto-counterpart balancing for Banque (512 auto_both)
  const autoBank = buildAutoCounterpartLine(
    [
      {
        id: "l1",
        accountCode: "411",
        accountName: "Clients",
        auxiliaryCode: "C0000001",
        debit: 0,
        credit: 119000,
      },
    ],
    bankJournal,
    OFFICIAL_SCF_ACCOUNTS,
    "fr"
  );
  assert.equal(autoBank.applied, true);
  assert.equal(autoBank.lines.length, 2);
  assert.equal(autoBank.lines[1].accountCode, "512");
  assert.equal(autoBank.lines[1].debit, 119000);

  // Direction guard: Achats (auto_credit on 401) blocks auto-debit
  const invalidBuyDirection = buildAutoCounterpartLine(
    [
      {
        id: "l2",
        accountCode: "700",
        accountName: "Ventes",
        debit: 10000,
        credit: 0,
      },
    ],
    buyJournal,
    OFFICIAL_SCF_ACCOUNTS,
    "fr"
  );
  // Wait: diff > 0 (debit 10000 > credit 0) => neededSide is 'credit', which IS allowed on auto_credit!
  assert.equal(invalidBuyDirection.applied, true);
  // Credit > Debit => neededSide is 'debit', which MUST be blocked on auto_credit:
  const blockedBuyDebit = buildAutoCounterpartLine(
    [
      {
        id: "l3",
        accountCode: "401",
        accountName: "Fournisseur",
        debit: 0,
        credit: 10000,
      },
    ],
    buyJournal,
    OFFICIAL_SCF_ACCOUNTS,
    "fr"
  );
  assert.equal(blockedBuyDebit.applied, false);
  assert.ok(blockedBuyDebit.error);

  // 2. Class 2 fixed asset detection (ignores 2818 depreciation, detects 218 debit)
  const assetEntry: JournalEntry = {
    id: "ent_asset_218",
    date: "2025-02-10",
    journalCode: "A",
    folioNumber: 2,
    description: "Acquisition PC Portable Dell",
    status: EntryStatus.CONFIRMED,
    sourceType: "manual",
    lines: [
      { id: "a1", accountCode: "218", accountName: "Matériel informatique", debit: 185000, credit: 0 },
      { id: "a2", accountCode: "4456", accountName: "TVA déductible", debit: 35150, credit: 0 },
      { id: "a3", accountCode: "404", accountName: "Fournisseurs d'immobilisations", debit: 0, credit: 220150 },
    ],
  };
  const detectedAsset = detectFixedAssetAccountsInEntry(assetEntry);
  assert.ok(detectedAsset);
  assert.equal(detectedAsset.assetAccountCode, "218");
  assert.equal(detectedAsset.categoryCode, "218");
  assert.equal(detectedAsset.acquisitionCost, 185000);

  const deprEntry: JournalEntry = {
    ...assetEntry,
    id: "ent_depr_2818",
    lines: [
      { id: "d1", accountCode: "681", accountName: "DAP", debit: 37000, credit: 0 },
      { id: "d2", accountCode: "2818", accountName: "Amortissement 218", debit: 0, credit: 37000 },
    ],
  };
  assert.equal(detectFixedAssetAccountsInEntry(deprEntry), null);

  // 3. Reversal & Negative Storno (+ Python rules engine validation)
  const reversal = buildReversalEntry(assetEntry, {
    date: "2025-02-11",
    reason: "Erreur imputation",
    lang: "fr",
  });
  assert.equal(reversal.correctionType, "reversal");
  assert.equal(reversal.lines[0].debit, 0);
  assert.equal(reversal.lines[0].credit, 185000);
  assert.equal(detectFixedAssetAccountsInEntry(reversal), null);

  const negativeStorno = buildNegativeStornoEntry(assetEntry, {
    date: "2025-02-11",
    reason: "Annulation négative PC Compta",
    lang: "fr",
  });
  assert.equal(negativeStorno.correctionType, "negative_storno");
  assert.equal(negativeStorno.lines[0].debit, -185000);
  assert.equal(negativeStorno.lines[2].credit, -220150);

  const [pyStornoReport] = await validateEntriesDeterministic([negativeStorno], 2025);
  assert.equal(pyStornoReport.valid, true, `Negative storno failed Python rules: ${pyStornoReport.errors.join("; ")}`);

  // Net turnover after negative storno cancels out to 0
  const balAfterStorno = computeAccountBalanceSummaries([assetEntry, negativeStorno], OFFICIAL_SCF_ACCOUNTS);
  assert.equal(balAfterStorno.totalMvmDebit, 0);
  assert.equal(balAfterStorno.totalMvmCredit, 0);

  // 4. Opening balance as unpaid invoices + partial settlement
  const openingInv: OpeningInvoiceItem = {
    id: "oinv_1",
    dossierId: "dossier_primary",
    direction: "receivable",
    invoiceNumber: "FAC-2024-88",
    invoiceDate: "2024-11-20",
    dueDate: "2024-12-20",
    auxiliaryCode: "C0000001",
    auxiliaryName: "SARL DISTRI DZ",
    accountCode: "411",
    originalAmount: 250000,
    paidAmount: 0,
    remainingAmount: 250000,
    status: "unpaid",
    settlementEntryIds: [],
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
  };
  const openEntry = buildOpeningInvoicesEntry([openingInv], [], "2025", "2025-01-01", "fr");
  assert.equal(openEntry.journalCode, "O1");
  assert.equal(openEntry.isOpeningBalance, true);
  assert.ok(openEntry.lines.some((l) => l.accountCode === "411" && l.debit === 250000 && l.invoiceRef === "FAC-2024-88"));
  assert.ok(openEntry.lines.some((l) => l.accountCode === "890" && l.credit === 250000));

  const stlEntry = buildOpeningInvoiceSettlementEntry(openingInv, bankJournal, 100000, "2025-01-20", "fr");
  assert.equal(stlEntry.journalCode, "B");
  assert.ok(stlEntry.lines.some((l) => l.accountCode === "512" && l.debit === 100000));
  assert.ok(stlEntry.lines.some((l) => l.accountCode === "411" && l.auxiliaryCode === "C0000001" && l.credit === 100000));
});

test("22. Lettrage, 3-Level Dunning, Bank Reconciliation, Indirect Cash Flow, Early Year Opening & DLG Integrations", async () => {
  const company = {
    name: "SARL ATLAS PRO",
    nif: "001916099988877",
    nis: "001916099988811",
    rc: "16/00-1234567B19",
    ai: "16012345678",
    address: "Hydra, Alger",
    fiscalYear: "2025",
    activity: "Distribution",
  };

  const contacts = [
    { id: "c1", code: "C0000001", name: "CLIENT MATCHED", type: "client" as const, collectiveAccount: "411", balance: 0 },
    { id: "c2", code: "C0000002", name: "CLIENT OVERDUE", type: "client" as const, collectiveAccount: "411", balance: 0 },
  ];

  // 1. Lettrage + 3-Level Dunning
  const entries: JournalEntry[] = [
    {
      id: "e_sale_1",
      date: "2025-01-10",
      journalCode: "V",
      lineReference: "FAC-101",
      description: "Vente CLIENT MATCHED",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "l1", accountCode: "411", accountName: "Clients", auxiliaryCode: "C0000001", auxiliaryName: "CLIENT MATCHED", debit: 119000, credit: 0 },
        { id: "l2", accountCode: "700", accountName: "Ventes marchandises", debit: 0, credit: 100000 },
        { id: "l3", accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: 19000 },
      ],
    },
    {
      id: "e_pay_1",
      date: "2025-01-20",
      journalCode: "B",
      lineReference: "VIR-101",
      description: "Règlement CLIENT MATCHED",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "l4", accountCode: "512", accountName: "Banque", debit: 119000, credit: 0 },
        { id: "l5", accountCode: "411", accountName: "Clients", auxiliaryCode: "C0000001", auxiliaryName: "CLIENT MATCHED", debit: 0, credit: 119000 },
      ],
    },
    {
      id: "e_sale_2",
      date: "2025-01-05",
      journalCode: "V",
      lineReference: "FAC-102",
      description: "Vente CLIENT OVERDUE",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "l6", accountCode: "411", accountName: "Clients", auxiliaryCode: "C0000002", auxiliaryName: "CLIENT OVERDUE", dueDate: "2025-01-15", debit: 238000, credit: 0 },
        { id: "l7", accountCode: "700", accountName: "Ventes marchandises", debit: 0, credit: 200000 },
        { id: "l8", accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: 38000 },
      ],
    },
  ];

  const autoLet = runAutoLettrage(entries, contacts, "2025-04-01");
  assert.equal(autoLet.matchedGroups, 1);
  assert.equal(autoLet.matchedLines, 2);
  const c1Debit = autoLet.updatedEntries[0].lines[0];
  assert.ok(c1Debit.lettrageCode, "Matched client lines must receive a lettrage code");

  const dunningList = buildCustomerDunningList(autoLet.updatedEntries, contacts, "2025-04-01");
  assert.equal(dunningList.length, 1);
  assert.equal(dunningList[0].auxiliaryCode, "C0000002");
  assert.equal(dunningList[0].suggestedLevel, 3, "76 days overdue must suggest Level 3 formal notice");
  const letter = generateDunningLetterText({
    item: dunningList[0],
    level: 3,
    company,
    lang: "fr",
    date: "2025-04-01",
  });
  assert.ok(letter.subject.includes("Niveau 3"));
  assert.ok(letter.body.includes("238"));

  // 2. Bank Reconciliation (512)
  const stLines = [
    {
      id: "st1",
      dossierId: "dossier_primary",
      bankAccountCode: "512",
      date: "2025-01-21",
      reference: "VIR-101",
      label: "Virement client matched",
      debit: 0,
      credit: 119000,
      reconciled: false,
    },
    {
      id: "st2",
      dossierId: "dossier_primary",
      bankAccountCode: "512",
      date: "2025-01-31",
      reference: "AGIOS-01",
      label: "Frais tenue de compte",
      debit: 1500,
      credit: 0,
      reconciled: false,
    },
  ];
  const matchedBank = autoMatchBankStatementLines(autoLet.updatedEntries, stLines, "512");
  assert.equal(matchedBank.matchedCount, 1);
  const bankReport = computeBankReconciliation({
    entries: autoLet.updatedEntries,
    bankAccountCode: "512",
    statementLines: matchedBank.updatedStatementLines,
    statementDate: "2025-01-31",
    statementClosingBalance: 117500, // 119000 - 1500 bank fees not yet booked
  });
  assert.equal(bankReport.isReconciled, true);
  assert.equal(bankReport.reconciliationGap, 0);
  assert.equal(bankReport.unmatchedBankDebits, 1500);

  // 3. Trial Balance Check & G50 Tax Reconciliation
  const tbAudit = verifyTrialBalance(autoLet.updatedEntries, OFFICIAL_SCF_ACCOUNTS, "fr");
  assert.equal(tbAudit.isMvmBalanced, true);
  assert.equal(tbAudit.isSldBalanced, true);
  const g50Recon = computeG50TaxReconciliation({
    entries: autoLet.updatedEntries,
    declarations: [],
    periodKey: "2025-01",
  });
  const tvaRow = g50Recon.rows.find((r) => r.accountPrefix === "4457");
  assert.equal(tvaRow?.ledgerNetDzd, 57000);

  // 4. Analytical Balance, Indirect Cash Flow, P&L Closing & Early Next-Year Carry-Forward
  const analytical = computeAnalyticalBalance(autoLet.updatedEntries, OFFICIAL_SCF_ACCOUNTS, "fr");
  assert.equal(analytical.chiffreAffaires, 300000);
  const tftIndirect = computeIndirectCashFlow(autoLet.updatedEntries, "2025", null);
  assert.equal(tftIndirect.closingCash, 119000);

  const years = ensureFiscalYearsList([{ year: "2025", status: "open", openedAt: "2025-01-01" }], "2026");
  assert.equal(years.filter((y) => y.status === "open").length, 2, "Both 2025 and 2026 can remain open concurrently");

  const closing = buildProfitAndLossClosingEntry(autoLet.updatedEntries, "2025", "fr");
  assert.ok(closing.entry);
  assert.equal(closing.netResult, 300000);
  assert.ok(closing.entry!.lines.some((l) => l.accountCode === "120" && l.credit === 300000));

  const carryForward = buildCarryForwardOpeningEntry(
    [...autoLet.updatedEntries, closing.entry!],
    "2025",
    "2026",
    OFFICIAL_SCF_ACCOUNTS,
    "fr"
  );
  assert.ok(carryForward);
  assert.equal(carryForward!.journalCode, "O1");
  assert.equal(carryForward!.isOpeningBalance, true);

  // 5. DLG Integrations: PC Paie, DlgCom & VAT Liquidation
  const paieRows = parsePcPaieText(getSamplePcPaieCsv());
  assert.equal(paieRows.length, 3);
  const paieEntries = buildPcPaieJournalEntries({
    rows: paieRows,
    periodKey: "2025-03",
    date: "2025-03-31",
    lang: "fr",
  });
  assert.equal(paieEntries.length, 2);
  const [paiePy] = await validateEntriesDeterministic(paieEntries, 2025);
  assert.equal(paiePy.valid, true);

  const dlgRows = parseDlgComText(getSampleDlgComCsv());
  assert.equal(dlgRows.length, 3);
  const dlgBundle = buildDlgComSyncBundle({
    rows: dlgRows,
    dossierId: "dossier_primary",
    existingContacts: contacts,
    existingSkus: [],
    autoSyncStockMovements: true,
    lang: "fr",
  });
  assert.ok(dlgBundle.newContacts.length >= 2);
  assert.equal(dlgBundle.newSkus.length, 2);
  assert.ok(dlgBundle.entries.length >= 4);
  assert.ok(dlgBundle.newMovements.length >= 3);

  const vatLiq = buildVatLiquidationEntry(autoLet.updatedEntries, "2025-01", "fr");
  assert.ok(vatLiq.entry);
  assert.equal(vatLiq.vatPayable, 57000);

  // 6. Physical Inventory Barcode Count + Annual Depreciation Batch
  const sampleSku = {
    id: "sku_test_bc_1",
    dossierId: "dossier_primary",
    skuCode: "ART-BC-01",
    barcode: "SKU-ARTBC01",
    name: "Serveur Rack",
    category: "merchandise" as const,
    unit: "u",
    valuationMethod: "cmp" as const,
    minStockAlert: 2,
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
  };
  const physBundle = buildPhysicalInventoryAdjustmentBundle({
    dossierId: "dossier_primary",
    date: "2025-03-31",
    reference: "INV-BC-2025",
    skus: [sampleSku],
    lines: [
      {
        targetId: sampleSku.id,
        code: sampleSku.skuCode,
        barcode: sampleSku.barcode,
        name: sampleSku.name,
        bookQty: 10,
        countedQty: 8,
        varianceQty: -2,
        unitCostDzd: 40000,
        varianceDzd: -80000,
      },
    ],
  });
  assert.equal(physBundle.movements.length, 1);
  assert.equal(physBundle.movements[0].type, "out");
  assert.ok(physBundle.entry);

  const sampleAsset = {
    id: "ast_test_1",
    dossierId: "dossier_primary",
    assetCode: "IMM-2025-01",
    barcode: "IMM-202501",
    name: "Véhicule utilitaire",
    categoryCode: "218" as const,
    assetAccountCode: "218",
    depreciationAccountCode: "2818",
    acquisitionDate: "2025-01-01",
    serviceStartDate: "2025-01-01",
    acquisitionCost: 1200000,
    residualValue: 0,
    usefulLifeYears: 5,
    method: "linear" as const,
    status: "active" as const,
    postedPeriods: [],
    createdAt: "2025-01-01T00:00:00.000Z",
    updatedAt: "2025-01-01T00:00:00.000Z",
  };
  const annualDep = buildAnnualDepreciationForYear([sampleAsset], "2025");
  assert.equal(annualDep.postedPeriodCount, 12);
  assert.equal(annualDep.totalAnnualAmount, 240000);
});

test("23. Asset depreciation starts strictly upon activation & Cessation Balance Sheet balances for DGI", () => {
  // 1. Unactivated / unused asset must produce 0 schedule rows and 0 depreciation entries
  const unactivatedAsset = {
    id: "ast_unactivated_1",
    dossierId: "dossier_primary",
    assetCode: "IMM-2025-WAIT",
    barcode: "IMM-WAIT01",
    name: "Machine industrielle en réserve",
    categoryCode: "215" as const,
    assetAccountCode: "215",
    depreciationAccountCode: "2815",
    acquisitionDate: "2025-01-15",
    serviceStartDate: "",
    acquisitionCost: 1200000,
    residualValue: 0,
    usefulLifeYears: 5,
    method: "linear" as const,
    status: "not_activated" as const,
    postedPeriods: [],
    createdAt: "2025-01-15T00:00:00.000Z",
    updatedAt: "2025-01-15T00:00:00.000Z",
  };

  assert.equal(computeAssetSchedule(unactivatedAsset).length, 0);
  const preActivationMonth = buildDepreciationJournalEntriesForPeriod([unactivatedAsset], "2025-06", "2025");
  assert.equal(preActivationMonth.entry, null);
  assert.equal(preActivationMonth.totalCharge, 0);

  const preActivationAnnual = buildAnnualDepreciationForYear([unactivatedAsset], "2025");
  assert.equal(preActivationAnnual.postedPeriodCount, 0);
  assert.equal(preActivationAnnual.totalAnnualAmount, 0);

  // 2. Activating the asset on 2025-07-01 unlocks depreciation strictly starting 2025-07 (6 months in 2025)
  const activatedAsset = activateFixedAsset(unactivatedAsset, "2025-07-01");
  assert.equal(activatedAsset.status, "active");
  assert.equal(activatedAsset.serviceStartDate, "2025-07-01");
  assert.ok(activatedAsset.activatedAt);

  const schedule = computeAssetSchedule(activatedAsset);
  assert.equal(schedule.length, 60);
  assert.equal(schedule[0].periodKey, "2025-07");

  const juneEntry = buildDepreciationJournalEntriesForPeriod([activatedAsset], "2025-06", "2025");
  assert.equal(juneEntry.entry, null);
  assert.equal(juneEntry.totalCharge, 0);

  const julyEntry = buildDepreciationJournalEntriesForPeriod([activatedAsset], "2025-07", "2025");
  assert.ok(julyEntry.entry);
  assert.equal(julyEntry.totalCharge, 20000);

  const postActivationAnnual = buildAnnualDepreciationForYear([activatedAsset], "2025");
  assert.equal(postActivationAnnual.postedPeriodCount, 6);
  assert.equal(postActivationAnnual.totalAnnualAmount, 120000);

  // 3. Cessation / Liquidation Balance Sheet for Tax Direction (DGI)
  const cessationEntries: JournalEntry[] = [
    {
      id: "c_1",
      date: "2025-01-01",
      journalCode: "O1",
      description: "Apport capital",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "cl_1", accountCode: "512", accountName: "Banques", debit: 1000000, credit: 0 },
        { id: "cl_2", accountCode: "101", accountName: "Capital social", debit: 0, credit: 1000000 },
      ],
    },
    {
      id: "c_2",
      date: "2025-05-10",
      journalCode: "V",
      description: "Vente clôture",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "cl_3", accountCode: "512", accountName: "Banques", debit: 357000, credit: 0 },
        { id: "cl_4", accountCode: "700", accountName: "Ventes", debit: 0, credit: 300000 },
        { id: "cl_5", accountCode: "4457", accountName: "TVA collectée", debit: 0, credit: 57000 },
      ],
    },
    {
      id: "c_3",
      date: "2025-08-20",
      journalCode: "OD",
      description: "Frais de liquidation",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "cl_6", accountCode: "622", accountName: "Honoraires liquidation", debit: 80000, credit: 0 },
        { id: "cl_7", accountCode: "512", accountName: "Banques", debit: 0, credit: 80000 },
      ],
    },
    {
      id: "c_4",
      date: "2025-11-15",
      journalCode: "OD",
      description: "Écriture postérieure ignorée",
      status: EntryStatus.CONFIRMED,
      sourceType: "manual",
      lines: [
        { id: "cl_8", accountCode: "600", accountName: "Achat post-cessation", debit: 999999, credit: 0 },
        { id: "cl_9", accountCode: "401", accountName: "Fournisseurs", debit: 0, credit: 999999 },
      ],
    },
  ];

  const cessationReport = computeCessationBalanceSheet({
    entries: cessationEntries,
    cessationDate: "2025-09-30",
  });

  assert.equal(cessationReport.isBalanced, true);
  assert.equal(cessationReport.totalActifNet, cessationReport.totalPassif);
  assert.equal(cessationReport.cessationResult, 220000);
  assert.equal(cessationReport.remainingTaxPayableDzd, 57000);
  assert.equal(cessationReport.remainingCashDzd, 1277000);
});

test("24. Payment method & reference detection, Account 47 suspense booking, and verified-document regularization", async () => {
  // 1. Payment method & reference detection (Cheque, Virement, CIB, Cash, Arabic)
  const chqDetected = detectPaymentMethodAndReference("Règlement fournisseur par Chèque N° 4451208 - SARL Atlas");
  assert.equal(chqDetected.paymentMethod, "cheque");
  assert.equal(chqDetected.paymentReference, "4451208");

  const virDetected = detectPaymentMethodAndReference("Virement bancaire Réf: VIR-2025-8891 Client Oran");
  assert.equal(virDetected.paymentMethod, "virement");
  assert.equal(virDetected.paymentReference, "VIR-2025-8891");

  const arCheque = detectPaymentMethodAndReference("تسديد شيك رقم 9988774 لشركة البناء");
  assert.equal(arCheque.paymentMethod, "cheque");
  assert.equal(arCheque.paymentReference, "9988774");

  // 2. Bank statement analyzed via Mock AI & Orchestrator without justifying invoices routes payments into Account 47 (fees stay 627)
  const previous = runtimeConfig.getConfig();
  runtimeConfig.updateConfig({ aiProvider: "mock", aiModel: "mock-scf-v1" });
  try {
    const bankStatement = [
      "RELEVE BANCAIRE CPA - COMPTE 0040099112",
      "| Date | Libellé | Montant |",
      "| --- | --- | --- |",
      "| 2025-04-10 | Paiement Chèque N° CHQ-778899 SARL Informatique | 119000 DZD |",
      "| 2025-04-12 | Virement reçu Client Sud VIR-2025-44 | 250000 DZD |",
      "| 2025-04-15 | Frais bancaires tenue de compte | 1500 DZD |",
    ].join("\n");

    const aiRes = await aiOrchestrator.analyzeAccountingDocument({
      input: bankStatement,
      isMedia: false,
      fiscalYear: 2025,
    });

    assert.equal(aiRes.entries.length, 3);
    const chqEntry = aiRes.entries[0];
    assert.equal(chqEntry.paymentMethod, "cheque");
    assert.equal(chqEntry.paymentReference, "CHQ-778899");
    assert.equal(chqEntry.suspenseStatus, "pending_47");
    assert.ok(chqEntry.lines.some((l: any) => l.accountCode === "47" && l.debit === 119000));
    assert.ok(chqEntry.lines.some((l: any) => l.accountCode === "512" && l.credit === 119000));

    const virEntry = aiRes.entries[1];
    assert.equal(virEntry.paymentMethod, "virement");
    assert.equal(virEntry.paymentReference, "VIR-2025-44");
    assert.equal(virEntry.suspenseStatus, "pending_47");
    assert.ok(virEntry.lines.some((l: any) => l.accountCode === "47" && l.credit === 250000));

    const feeEntry = aiRes.entries[2];
    assert.ok(feeEntry.lines.some((l: any) => l.accountCode === "627" && l.debit === 1500));
    assert.equal(feeEntry.suspenseStatus ?? "none", "none");

    // Offline Tesseract fallback also detects cheque reference & routes bank statement payments into Account 47
    const tessEntries = parseMultiLineOcrTextFallback(bankStatement, "releve_cpa.pdf");
    assert.equal(tessEntries.length, 3);
    assert.equal(tessEntries[0].paymentMethod, "cheque");
    assert.equal(tessEntries[0].paymentReference, "CHQ-778899");
    assert.ok(tessEntries[0].lines.some((l) => l.accountCode === "47" && l.debit === 119000));
  } finally {
    runtimeConfig.updateConfig({
      aiProvider: previous.aiProvider,
      aiModel: previous.aiModel,
      aiEndpoint: previous.aiEndpoint,
    });
  }

  // 3. Bank statement document alone must still flag payment as unjustified_47; scanning & verifying invoice clears Account 47
  const bankDoc: any = {
    id: "doc_releve_1",
    fileName: "releve_bancaire_avril.pdf",
    storedFileName: "releve_bancaire_avril.pdf",
    mimeType: "application/pdf",
    sizeBytes: 12000,
    sha256: "abc",
    sourceType: "pdf",
    uploadedAt: "2025-04-30T10:00:00.000Z",
    verificationStatus: "verified",
    documentMetadata: { documentType: "Relevé bancaire" },
    fileUrl: "/api/documents/doc_releve_1/file",
  };

  const stmtLineEntry = buildAccount47EntryFromBankStatementLine({
    line: {
      id: "bs_1",
      dossierId: "dossier_primary",
      bankAccountCode: "512",
      date: "2025-04-10",
      reference: "CHQ-778899",
      label: "Paiement Chèque N° CHQ-778899 SARL Informatique",
      debit: 119000,
      credit: 0,
      reconciled: false,
    },
    lang: "fr",
  });
  stmtLineEntry.documentId = bankDoc.id;

  const evalBefore = evaluatePaymentJustification(stmtLineEntry, [bankDoc]);
  assert.equal(evalBefore.status, "unjustified_47");
  assert.equal(evalBefore.isBankStatementOnly, true);

  // Also test converting an unverified direct bank entry into Account 47
  const directUnverified: JournalEntry = {
    id: "ent_unv_1",
    date: "2025-04-11",
    journalCode: "B",
    description: "Virement fournisseur sans facture VIR-5544",
    paymentMethod: "virement",
    paymentReference: "VIR-5544",
    status: EntryStatus.CONFIRMED,
    sourceType: "manual",
    lines: [
      { id: "l_a", accountCode: "401", accountName: "Fournisseurs", debit: 50000, credit: 0 },
      { id: "l_b", accountCode: "512", accountName: "Banques", debit: 0, credit: 50000 },
    ],
  };
  const routed47 = routePaymentEntryToAccount47(directUnverified, { lang: "fr" });
  assert.equal(routed47.suspenseStatus, "pending_47");
  assert.equal(routed47.targetRegularizationAccount, "401");
  assert.ok(routed47.lines.some((l) => l.accountCode === "47" && l.debit === 50000));

  // Scan the underlying supplier invoice (initially pending verification -> then verified)
  const scannedInvoicePending: any = {
    id: "doc_facture_1",
    fileName: "facture_sarl_informatique.pdf",
    storedFileName: "facture_sarl_informatique.pdf",
    mimeType: "application/pdf",
    sizeBytes: 24000,
    sha256: "def",
    sourceType: "pdf",
    uploadedAt: "2025-05-02T09:00:00.000Z",
    verificationStatus: "pending",
    documentMetadata: {
      documentType: "Facture",
      invoiceNumber: "FAC-2025-108",
      supplierOrClient: "SARL Informatique",
      htAmount: 100000,
      tvaAmount: 19000,
      ttcAmount: 119000,
      paymentMethod: "cheque",
      paymentReference: "CHQ-778899",
    },
    fileUrl: "/api/documents/doc_facture_1/file",
  };

  // Auto-matcher links invoice to open Account 47 entry by cheque number & TTC amount
  const matches = findMatchingAccount47EntriesForDocument(scannedInvoicePending, [stmtLineEntry, routed47]);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].entry.id, stmtLineEntry.id);
  assert.equal(matches[0].matchScore, 100);

  // Link before verification -> pending_verification
  const linkedPendingEntry: JournalEntry = {
    ...stmtLineEntry,
    justifyingDocumentId: scannedInvoicePending.id,
  };
  const evalPending = evaluatePaymentJustification(linkedPendingEntry, [bankDoc, scannedInvoicePending]);
  assert.equal(evalPending.status, "pending_verification");

  // Verify document and build Account 47 regularization entry (clearing 47 -> 600 + 4456)
  const verifiedInvoice = { ...scannedInvoicePending, verificationStatus: "verified" as const };
  const { regularizationEntry, updatedSuspenseEntry } = buildRegularizationEntryFrom47({
    suspenseEntry: linkedPendingEntry,
    targetAccountCode: "600",
    targetAccountName: "Achats de marchandises",
    justifyingDoc: verifiedInvoice,
    vatAmount: 19000,
    date: "2025-05-02",
    lang: "fr",
  });

  assert.equal(updatedSuspenseEntry.suspenseStatus, "regularized_47");
  assert.equal(updatedSuspenseEntry.regularizedByEntryId, regularizationEntry.id);
  assert.equal(regularizationEntry.journalCode, "OD");
  assert.ok(regularizationEntry.lines.some((l) => l.accountCode === "600" && l.debit === 100000));
  assert.ok(regularizationEntry.lines.some((l) => l.accountCode === "4456" && l.debit === 19000));
  assert.ok(regularizationEntry.lines.some((l) => l.accountCode === "47" && l.credit === 119000));

  const [pyReg] = await validateEntriesDeterministic([regularizationEntry], 2025);
  assert.equal(pyReg.valid, true);

  const tracked = buildPaymentTrackingLedger({
    entries: [updatedSuspenseEntry, regularizationEntry, routed47],
    documents: [bankDoc, verifiedInvoice],
  });
  assert.equal(tracked.length, 2);
  assert.equal(tracked.find((r) => r.entry?.id === updatedSuspenseEntry.id)?.justificationStatus, "regularized_47");
  assert.equal(tracked.find((r) => r.entry?.id === routed47.id)?.justificationStatus, "unjustified_47");
});

test("25. Phase 1 Security: Auth Required, RBAC 403, Placeholder Rejection, Rate Limit, Dossier Isolation & Session verifiedBy", async () => {
  // 1. Placeholder secrets from .env.example must be rejected
  assert.equal(isPlaceholderSecret("change_me_admin_passcode"), true);
  assert.equal(isPlaceholderSecret("change_me_accountant_passcode"), true);
  assert.equal(isPlaceholderSecret("change_me_long_random_session_secret"), true);
  assert.equal(isPlaceholderSecret("change_this_password"), true);
  assert.equal(isPlaceholderSecret("your_gemini_api_key_here"), true);
  assert.equal(isPlaceholderSecret(""), true);
  assert.equal(isPlaceholderSecret(TEST_PASSWORDS.ADMIN_PASSCODE), false);

  // Disabled account (no env passcode) & placeholder env passcode cannot log in
  await withTestAuthEnv(
    async () => {
      const tmpDir = createTempDir("comptadz-sec-");
      const prev = runtimeConfig.getConfig();
      storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
      await storageRegistry.init();

      const app = createServerApp();
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${address.port}`;

      try {
        // Placeholder ADMIN_PASSCODE must fail login with 401
        const placeholderLogin = await loginForTest(baseUrl, "admin", "change_me_admin_passcode");
        assert.equal(placeholderLogin.status, 401);

        // Disabled account (BOOKKEEPER_PASSCODE unset) must fail login with 401
        const disabledLogin = await loginForTest(baseUrl, "operateur", "saisie123");
        assert.equal(disabledLogin.status, 401);

        // X-Admin-Passcode header without Bearer session must be rejected (401)
        const legacyHeaderRes = await fetch(`${baseUrl}/api/config/ai`, {
          headers: { "X-Admin-Passcode": TEST_PASSWORDS.ACCOUNTANT_PASSCODE },
        });
        assert.equal(legacyHeaderRes.status, 401);
      } finally {
        server.close();
        storageRegistry.reconfigure({
          dbProvider: prev.dbProvider,
          storageProvider: prev.storageProvider,
          storageDir: prev.storageDir,
        });
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    {
      ADMIN_PASSCODE: "change_me_admin_passcode",
      BOOKKEEPER_PASSCODE: undefined,
    }
  );

  // 2. Full API RBAC, Session Actor, Logout, Rate Limiting & Dossier Membership Checks
  await withTestAuthEnv(
    async () => {
      const tmpDir = createTempDir("comptadz-sec-full-");
      const prev = runtimeConfig.getConfig();
      storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
      await storageRegistry.init();

      const app = createServerApp();
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${address.port}`;

      try {
        // A. Every protected /api route rejects unauthenticated callers with 401
        const protectedChecks: Array<{ method: string; path: string; body?: any }> = [
          { method: "GET", path: "/api/auth/session" },
          { method: "POST", path: "/api/auth/logout" },
          { method: "GET", path: "/api/cabinet/rbac/me" },
          { method: "GET", path: "/api/config/ai" },
          { method: "PUT", path: "/api/config/ai", body: { aiProvider: "mock" } },
          { method: "GET", path: "/api/state" },
          { method: "POST", path: "/api/state/sync", body: { entries: [] } },
          { method: "GET", path: "/api/tax/workspace" },
          { method: "POST", path: "/api/tax/workspace/sync", body: {} },
          { method: "POST", path: "/api/tax/evaluate-applicability", body: {} },
          { method: "GET", path: "/api/cabinet/workspace" },
          { method: "POST", path: "/api/cabinet/workspace/sync", body: {} },
          { method: "GET", path: "/api/cabinet/audit/verify" },
          { method: "GET", path: "/api/ops/workspace" },
          { method: "POST", path: "/api/ops/workspace/sync", body: {} },
          { method: "GET", path: "/api/documents" },
          { method: "POST", path: "/api/documents", body: {} },
          { method: "POST", path: "/api/parse-document", body: {} },
          { method: "POST", path: "/api/analyze", body: { input: "test" } },
          { method: "POST", path: "/api/transcribe", body: {} },
          { method: "POST", path: "/api/verify-rules", body: {} },
          { method: "GET", path: "/api/training/datasets/export" },
          { method: "GET", path: "/api/training/evaluations" },
          { method: "POST", path: "/api/training/evaluate", body: {} },
        ];
        for (const check of protectedChecks) {
          const r = await fetch(`${baseUrl}${check.path}`, {
            method: check.method,
            headers: check.body ? { "Content-Type": "application/json" } : undefined,
            body: check.body ? JSON.stringify(check.body) : undefined,
          });
          assert.equal(r.status, 401, `Expected 401 for unauthenticated ${check.method} ${check.path}, got ${r.status}`);
        }

        // B. Log in as admin, comptable, operateur, reviseur, auditeur, client
        const adminToken = (await loginForTest(baseUrl, "admin", TEST_PASSWORDS.ADMIN_PASSCODE)).body.token;
        const comptableToken = (await loginForTest(baseUrl, "comptable", TEST_PASSWORDS.ACCOUNTANT_PASSCODE)).body.token;
        const operateurToken = (await loginForTest(baseUrl, "operateur", TEST_PASSWORDS.BOOKKEEPER_PASSCODE)).body.token;
        const reviseurToken = (await loginForTest(baseUrl, "reviseur", TEST_PASSWORDS.REVIEWER_PASSCODE)).body.token;
        const auditeurToken = (await loginForTest(baseUrl, "auditeur", TEST_PASSWORDS.AUDITOR_PASSCODE)).body.token;
        const clientToken = (await loginForTest(baseUrl, "client", TEST_PASSWORDS.CLIENT_PASSCODE)).body.token;

        // C. Seed two dossiers: dossier_primary (all) & dossier_vip (comptable + admin only)
        const companyInfo = {
          name: "SARL PRINCIPALE",
          address: "Alger",
          rc: "24B001",
          nif: "002416000111222",
          ai: "16001",
          nis: "0024160001",
          fiscalYear: "2025",
        };
        const baseCab = createDefaultCabinetWorkspace(companyInfo, {
          entries: [],
          contacts: [],
          accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 5),
          journals: DEFAULT_JOURNALS,
          company: companyInfo,
        });
        const vipCreated = createIsolatedClientDossier({
          state: baseCab,
          name: "SARL VIP ISOLATED",
          nif: "002516000777888",
          fiscalYear: "2025",
          assignedAccountant: "comptable",
          memberUsernames: ["comptable"],
          baseAccounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 5),
          baseJournals: DEFAULT_JOURNALS,
          actorUsername: "admin",
          actorRole: "admin",
        });

        const { auditTrail: _omitSeedTrail, ...vipCabPayload } = vipCreated.updatedState;
        const cabSync = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ cabinetWorkspace: vipCabPayload }),
        });
        assert.equal(cabSync.status, 200);

        const vipDossierId = vipCreated.newDossier.id;

        // Upload doc in dossier_primary & doc in dossier_vip
        const uploadDoc = async (token: string, dossierId: string) =>
          fetch(`${baseUrl}/api/documents`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
              "X-Dossier-Id": dossierId,
            },
            body: JSON.stringify({
              fileName: `facture_${dossierId}.pdf`,
              mimeType: "application/pdf",
              data: Buffer.from("%PDF-1.4\n%test").toString("base64"),
              sourceType: "pdf",
              extractedText: "Facture test",
            }),
          });

        const primaryDocRes = await uploadDoc(comptableToken, "dossier_primary");
        assert.equal(primaryDocRes.status, 201);
        const primaryDoc = (await primaryDocRes.json()) as any;

        const vipDocRes = await uploadDoc(comptableToken, vipDossierId);
        assert.equal(vipDocRes.status, 201);
        const vipDoc = (await vipDocRes.json()) as any;

        // D. Read-only roles (auditeur & client) MUST get 403 on writes, deletes, exports, and verification
        for (const [roleName, roToken] of [
          ["auditeur", auditeurToken],
          ["client", clientToken],
        ] as const) {
          const writeState = await fetch(`${baseUrl}/api/state/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${roToken}` },
            body: JSON.stringify({ entries: [] }),
          });
          assert.equal(writeState.status, 403, `${roleName} must get 403 on /api/state/sync`);

          const writeTax = await fetch(`${baseUrl}/api/tax/workspace/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${roToken}` },
            body: JSON.stringify({ taxWorkspace: { companies: [] } }),
          });
          assert.equal(writeTax.status, 403, `${roleName} must get 403 on /api/tax/workspace/sync`);

          const writeOps = await fetch(`${baseUrl}/api/ops/workspace/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${roToken}` },
            body: JSON.stringify({
              opsWorkspace: { assets: [], skus: [], movements: [], fxRates: [], fxInvoices: [] },
            }),
          });
          assert.equal(writeOps.status, 403, `${roleName} must get 403 on /api/ops/workspace/sync`);

          const uploadVault = await uploadDoc(roToken, "dossier_primary");
          assert.equal(uploadVault.status, 403, `${roleName} must get 403 on normal vault upload`);

          const verifyDoc = await fetch(`${baseUrl}/api/documents/${primaryDoc.id}/verify`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${roToken}` },
            body: JSON.stringify({ verificationStatus: "verified" }),
          });
          assert.equal(verifyDoc.status, 403, `${roleName} must get 403 on /verify`);

          const verifyIntegrity = await fetch(`${baseUrl}/api/documents/${primaryDoc.id}/verify-integrity`, {
            headers: { Authorization: `Bearer ${roToken}` },
          });
          assert.equal(verifyIntegrity.status, 403, `${roleName} must get 403 on /verify-integrity`);

          const deleteDoc = await fetch(`${baseUrl}/api/documents/${primaryDoc.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${roToken}` },
          });
          assert.equal(deleteDoc.status, 403, `${roleName} must get 403 on DELETE document`);

          const exportDataset = await fetch(`${baseUrl}/api/training/datasets/export`, {
            headers: { Authorization: `Bearer ${roToken}` },
          });
          assert.equal(exportDataset.status, 403, `${roleName} must get 403 on training export`);
        }

        // Verify auditeur gets 200 on audit/verify, while client gets 403 (client lacks audit:read)
        const audVerify = await fetch(`${baseUrl}/api/cabinet/audit/verify`, {
          headers: { Authorization: `Bearer ${auditeurToken}` },
        });
        assert.equal(audVerify.status, 200);
        const cliAudit = await fetch(`${baseUrl}/api/cabinet/audit/verify`, {
          headers: { Authorization: `Bearer ${clientToken}` },
        });
        assert.equal(cliAudit.status, 403);

        // E. verifiedBy must come from session, never req.body
        const spoofVerify = await fetch(`${baseUrl}/api/documents/${primaryDoc.id}/verify`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${reviseurToken}` },
          body: JSON.stringify({
            verificationStatus: "verified",
            verifiedBy: "spoofed_superadmin",
          }),
        });
        assert.equal(spoofVerify.status, 200);
        const verifiedPayload = (await spoofVerify.json()) as any;
        assert.equal(verifiedPayload.verifiedBy, "reviseur");

        // F. Server user-to-dossier enforcement
        // Comptable (member of vipDossierId) and admin can access vipDossierId
        const comptableVipState = await fetch(`${baseUrl}/api/state`, {
          headers: { Authorization: `Bearer ${comptableToken}`, "X-Dossier-Id": vipDossierId },
        });
        assert.equal(comptableVipState.status, 200);

        const comptableVipDoc = await fetch(`${baseUrl}/api/documents/${vipDoc.id}/file`, {
          headers: { Authorization: `Bearer ${comptableToken}` },
        });
        assert.equal(comptableVipDoc.status, 200);

        // Operateur & auditeur (NOT members of vipDossierId) must receive 403 on vipDossierId state, docs, and file download
        for (const unauthorizedToken of [operateurToken, auditeurToken]) {
          const forbiddenState = await fetch(`${baseUrl}/api/state`, {
            headers: { Authorization: `Bearer ${unauthorizedToken}`, "X-Dossier-Id": vipDossierId },
          });
          assert.equal(forbiddenState.status, 403);

          const forbiddenDocs = await fetch(`${baseUrl}/api/documents?dossierId=${encodeURIComponent(vipDossierId)}`, {
            headers: { Authorization: `Bearer ${unauthorizedToken}` },
          });
          assert.equal(forbiddenDocs.status, 403);

          const forbiddenFile = await fetch(`${baseUrl}/api/documents/${vipDoc.id}/file`, {
            headers: { Authorization: `Bearer ${unauthorizedToken}` },
          });
          assert.equal(forbiddenFile.status, 403);

          // Listing /api/documents without dossier filter must still exclude vipDoc
          const listAll = await fetch(`${baseUrl}/api/documents`, {
            headers: { Authorization: `Bearer ${unauthorizedToken}` },
          });
          assert.equal(listAll.status, 200);
          const listed = (await listAll.json()) as any[];
          assert.equal(listed.some((d) => d.id === vipDoc.id), false);
        }

        // G. Logout revokes session token immediately
        const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${operateurToken}` },
        });
        assert.equal(logoutRes.status, 200);
        const postLogoutSession = await fetch(`${baseUrl}/api/auth/session`, {
          headers: { Authorization: `Bearer ${operateurToken}` },
        });
        assert.equal(postLogoutSession.status, 401);

        // H. Login rate limiting returns 429 + Retry-After after repeated failed attempts
        let saw429 = false;
        let retryAfterVal = "";
        for (let i = 0; i < 6; i++) {
          const badAttempt = await loginForTest(baseUrl, "admin", "WrongPasswordAttempt");
          if (badAttempt.status === 429) {
            saw429 = true;
            break;
          }
        }
        if (!saw429) {
          const rawLimitRes = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "admin", password: "WrongPasswordAttempt" }),
          });
          if (rawLimitRes.status === 429) {
            saw429 = true;
            retryAfterVal = rawLimitRes.headers.get("retry-after") || "";
          }
        } else {
          const rawLimitRes = await fetch(`${baseUrl}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: "admin", password: "WrongPasswordAttempt" }),
          });
          assert.equal(rawLimitRes.status, 429);
          retryAfterVal = rawLimitRes.headers.get("retry-after") || "";
        }
        assert.equal(saw429, true, "Login rate limiter must trigger 429");
        assert.ok(Number(retryAfterVal) >= 1, "429 response must include Retry-After header");
      } finally {
        server.close();
        storageRegistry.reconfigure({
          dbProvider: prev.dbProvider,
          storageProvider: prev.storageProvider,
          storageDir: prev.storageDir,
        });
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    { LOGIN_RATE_LIMIT_MAX: "4" }
  );
});

function buildStoredZipBuffer(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = zlib.crc32(entry.content) >>> 0;
    const size = entry.content.length;

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, entry.content);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + entry.content.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

test("26. Phase 2 Security: Content-Validated Vault Uploads, Security Headers, Required AUTH_SECRET, HMAC Audit Trail & Storage-Backed Expense Transitions", async () => {
  // A. Verify private screenshot folder has been removed
  assert.equal(
    fs.existsSync(path.join(process.cwd(), "public/assets/aistudio")),
    false,
    "public/assets/aistudio/ must be deleted"
  );

  // B. Verify required AUTH_SECRET (no default & rejects placeholders)
  await withTestAuthEnv(
    () => {
      assert.throws(() => runtimeConfig.getAuthSecret(), /AUTH_SECRET/i);
      return Promise.resolve();
    },
    { AUTH_SECRET: undefined }
  );
  await withTestAuthEnv(
    () => {
      assert.throws(() => runtimeConfig.getAuthSecret(), /AUTH_SECRET|placeholder/i);
      return Promise.resolve();
    },
    { AUTH_SECRET: "change_me_long_random_session_secret" }
  );

  await withTestAuthEnv(async () => {
    const tmpDir = createTempDir("comptadz-phase2-sec-");
    const prev = runtimeConfig.getConfig();
    storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
    await storageRegistry.init();

    const app = createServerApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const adminToken = (await loginForTest(baseUrl, "admin", TEST_PASSWORDS.ADMIN_PASSCODE)).body.token;
      const comptableToken = (await loginForTest(baseUrl, "comptable", TEST_PASSWORDS.ACCOUNTANT_PASSCODE)).body.token;
      const salarieToken = (await loginForTest(baseUrl, "salarie", TEST_PASSWORDS.EMPLOYEE_PASSCODE)).body.token;
      const reviseurToken = (await loginForTest(baseUrl, "reviseur", TEST_PASSWORDS.REVIEWER_PASSCODE)).body.token;

      // C. Global X-Content-Type-Options: nosniff + restrictive Content-Security-Policy
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
      const csp = healthRes.headers.get("content-security-policy") || "";
      assert.ok(csp.includes("default-src 'self'"), "CSP must define default-src 'self'");
      assert.ok(csp.includes("object-src 'none'"), "CSP must disallow <object>/<embed>");

      // D. Content-validated vault uploads: reject disallowed or spoofed payloads
      const arbitraryZip = buildStoredZipBuffer([
        { name: "evil.html", content: Buffer.from("<script>alert(1)</script>") },
      ]);
      const disallowedCases: Array<{ label: string; fileName: string; mimeType: string; buf: Buffer }> = [
        {
          label: "HTML spoofed as PDF",
          fileName: "fake.pdf",
          mimeType: "application/pdf",
          buf: Buffer.from("<html><body><script>alert(1)</script></body></html>"),
        },
        {
          label: "SVG spoofed as PNG",
          fileName: "vector.png",
          mimeType: "image/png",
          buf: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        },
        {
          label: "PE executable spoofed as PDF",
          fileName: "invoice.pdf",
          mimeType: "application/pdf",
          buf: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
        },
        {
          label: "CSV text spoofed as XLSX",
          fileName: "journal.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          buf: Buffer.from("date,account,debit,credit\n2025-01-01,512,1000,0\n"),
        },
        {
          label: "Generic ZIP without Office OOXML structure spoofed as DOCX",
          fileName: "archive.docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          buf: arbitraryZip,
        },
      ];

      for (const bad of disallowedCases) {
        const badUpload = await fetch(`${baseUrl}/api/documents`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${comptableToken}`,
          },
          body: JSON.stringify({
            fileName: bad.fileName,
            mimeType: bad.mimeType,
            data: bad.buf.toString("base64"),
            sourceType: "pdf",
          }),
        });
        assert.equal(badUpload.status, 400, `${bad.label} must be rejected with 400`);
      }

      // E. Allowed magic-byte formats accepted with canonical MIME & correct Content-Disposition + sandbox headers
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Compte", "Solde"], ["512", 100000]]), "Balance");
      const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

      const docxBuf = buildStoredZipBuffer([
        {
          name: "[Content_Types].xml",
          content: Buffer.from(
            '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>'
          ),
        },
        {
          name: "word/document.xml",
          content: Buffer.from("<w:document><w:body><w:p><w:r><w:t>ComptaDZ</w:t></w:r></w:p></w:body></w:document>"),
        },
      ]);

      const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
      const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
      const webpBuf = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00", "latin1");
      const pdfBuf = Buffer.from("%PDF-1.4\n%ComptaDZ\n");

      const allowedCases = [
        {
          fileName: "facture.pdf",
          declaredMime: "application/octet-stream",
          expectedMime: "application/pdf",
          expectedDisposition: "inline",
          buf: pdfBuf,
        },
        {
          fileName: "ticket.png",
          declaredMime: "application/octet-stream",
          expectedMime: "image/png",
          expectedDisposition: "inline",
          buf: pngBuf,
        },
        {
          fileName: "scan.jpg",
          declaredMime: "application/octet-stream",
          expectedMime: "image/jpeg",
          expectedDisposition: "inline",
          buf: jpegBuf,
        },
        {
          fileName: "recu.webp",
          declaredMime: "application/octet-stream",
          expectedMime: "image/webp",
          expectedDisposition: "inline",
          buf: webpBuf,
        },
        {
          fileName: "liasse.xlsx",
          declaredMime: "application/octet-stream",
          expectedMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          expectedDisposition: "attachment",
          buf: xlsxBuf,
        },
        {
          fileName: "rapport.docx",
          declaredMime: "application/octet-stream",
          expectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          expectedDisposition: "attachment",
          buf: docxBuf,
        },
      ];

      for (const good of allowedCases) {
        assert.ok(detectAllowedVaultFileType(good.buf), `${good.fileName} must pass magic-byte detector`);
        const uploadRes = await fetch(`${baseUrl}/api/documents`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${comptableToken}`,
          },
          body: JSON.stringify({
            fileName: good.fileName,
            mimeType: good.declaredMime,
            data: good.buf.toString("base64"),
            sourceType: "upload",
          }),
        });
        assert.equal(uploadRes.status, 201, `${good.fileName} upload must succeed`);
        const savedDoc = (await uploadRes.json()) as any;
        assert.equal(savedDoc.mimeType, good.expectedMime, "Stored mimeType must match detected content");

        const fileRes = await fetch(`${baseUrl}/api/documents/${savedDoc.id}/file`, {
          headers: { Authorization: `Bearer ${comptableToken}` },
        });
        assert.equal(fileRes.status, 200);
        assert.equal(fileRes.headers.get("x-content-type-options"), "nosniff");
        assert.equal(fileRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");
        const disp = fileRes.headers.get("content-disposition") || "";
        assert.ok(
          disp.toLowerCase().startsWith(`${good.expectedDisposition};`),
          `${good.fileName} expected Content-Disposition '${good.expectedDisposition}', got '${disp}'`
        );
        assert.equal(fileRes.headers.get("content-type")?.split(";")[0], good.expectedMime);
      }

      // F. Audit trail immutability, forged-client rejection & pre-HMAC migration plan
      const companyInfo = {
        name: "SARL AUDIT HMAC",
        address: "Alger",
        rc: "25B001",
        nif: "002516000888999",
        ai: "16001",
        nis: "0025160001",
        fiscalYear: "2025",
      };
      const defaultCab = createDefaultCabinetWorkspace(companyInfo, {
        entries: [],
        contacts: [],
        accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 5),
        journals: DEFAULT_JOURNALS,
        company: companyInfo,
      });

      // Seed a legacy unsigned SHA-256 trail directly in storage (simulating pre-Phase-2 deployment)
      const legacyTrail = appendAuditEvent(defaultCab.auditTrail, {
        dossierId: "dossier_primary",
        entityType: "entry",
        entityId: "ent_legacy_1",
        entityLabel: "Legacy entry before HMAC",
        action: "confirmed",
        actorUsername: "comptable",
        actorRole: "accountant",
      });
      assert.equal(legacyTrail.length, 2);
      assert.equal(legacyTrail[0].hmacSignature, undefined);
      await storageRegistry.repository.syncState({
        cabinetWorkspace: { ...defaultCab, auditTrail: legacyTrail },
      });

      // Migrate legacy trail via admin endpoint -> verifies legacy SHA-256 + anchors HMAC checkpoint
      const migrateRes = await fetch(`${baseUrl}/api/cabinet/audit/migrate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(migrateRes.status, 200);
      const migrateBody = (await migrateRes.json()) as any;
      assert.equal(migrateBody.ok, true);
      assert.equal(migrateBody.migrated, true);
      assert.equal(migrateBody.verification.intact, true);
      assert.equal(migrateBody.verification.legacyUnsignedCount, 2);
      assert.equal(migrateBody.verification.hmacSignedCount, 1);

      const postMigrateVerify = await fetch(`${baseUrl}/api/cabinet/audit/verify`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const postMigrateJson = (await postMigrateVerify.json()) as any;
      assert.equal(postMigrateJson.intact, true);
      assert.equal(postMigrateJson.migratedToHmac, true);

      // Recompute SHA-256 without HMAC secret on a modified event -> rejected by verifier & sync
      const secret = runtimeConfig.getAuthSecret();
      const loadedStore = await storageRegistry.repository.readAll();
      const currentTrail = loadedStore.cabinetWorkspace.auditTrail;
      assert.equal(verifyServerAuditChain(currentTrail, secret).intact, true);

      const clientInjectedTrail = appendAuditEvent(currentTrail, {
        dossierId: "dossier_primary",
        entityType: "entry",
        entityId: "ent_forged",
        action: "created",
        actorUsername: "comptable",
        actorRole: "accountant",
      });
      // Verifier must reject unsigned downgrade after HMAC cutover
      assert.equal(verifyServerAuditChain(clientInjectedTrail, secret).intact, false);

      // Sync with client-forged extra event -> rejected (400)
      const forgedSyncRes = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          cabinetWorkspace: { ...loadedStore.cabinetWorkspace, auditTrail: clientInjectedTrail },
        }),
      });
      assert.equal(forgedSyncRes.status, 400);

      // Missing AUTH_SECRET prevents audit verification endpoint from operating silently
      const savedSecret = process.env.AUTH_SECRET;
      delete process.env.AUTH_SECRET;
      const noSecretVerify = await fetch(`${baseUrl}/api/cabinet/audit/verify`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(noSecretVerify.status, 500);
      process.env.AUTH_SECRET = savedSecret;

      // Tampered legacy trail must fail migration
      const brokenLegacy = legacyTrail.map((ev, i) =>
        i === 0 ? { ...ev, note: "CORRUPTED_BEFORE_MIGRATION" } : ev
      );
      assert.throws(
        () => migrateAuditTrailToHmac(brokenLegacy, "admin", secret, "dossier_primary"),
        /altération|altérée|corrompue|impossible/i
      );

      // G. Storage-backed expense claim transitions (ignore client claim status/amounts)
      const missingRes = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${reviseurToken}` },
        body: JSON.stringify({ claimId: "exp_does_not_exist", nextStatus: "approved" }),
      });
      assert.equal(missingRes.status, 404);

      const draftSaveRes = await fetch(`${baseUrl}/api/cabinet/expenses/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${salarieToken}` },
        body: JSON.stringify({
          submitImmediately: false,
          claim: {
            id: "exp_p2_sec",
            dossierId: "dossier_primary",
            employeeName: "Salarié Test",
            title: "Déplacement Oran",
            date: "2025-06-10",
            category: "transport_mileage",
            expenseMode: "receipt",
            amountHt: 1500,
            tvaAmount: 0,
            paymentMethod: "personal_card",
            status: "draft",
            createdBy: "spoofed_admin",
          },
        }),
      });
      assert.equal(draftSaveRes.status, 201);
      const draftBody = (await draftSaveRes.json()) as any;
      assert.equal(draftBody.claim.amountTtc, 1500);
      assert.equal(draftBody.claim.status, "draft");
      assert.equal(draftBody.claim.createdBy, "salarie");

      // Attempt to jump directly draft -> reimbursed by sending spoofed status: "approved" in body -> rejected 400
      const spoofBypassRes = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${reviseurToken}` },
        body: JSON.stringify({
          claim: { id: "exp_p2_sec", status: "approved", amountTtc: 999999 },
          nextStatus: "reimbursed",
        }),
      });
      assert.equal(spoofBypassRes.status, 400);

      // Submit draft legitimately as salarie
      const submitRes = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${salarieToken}` },
        body: JSON.stringify({ claimId: "exp_p2_sec", nextStatus: "submitted" }),
      });
      assert.equal(submitRes.status, 200);
      assert.equal(((await submitRes.json()) as any).claim.status, "submitted");

      // Approve as reviseur while sending spoofed amountTtc -> stored 1500 preserved & HMAC audited
      const approveRes = await fetch(`${baseUrl}/api/cabinet/expenses/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${reviseurToken}` },
        body: JSON.stringify({
          claim: { id: "exp_p2_sec", amountTtc: 999999, policyCheck: { compliant: true, hasBlocking: false, violations: [] } },
          nextStatus: "approved",
        }),
      });
      assert.equal(approveRes.status, 200);
      const approveBody = (await approveRes.json()) as any;
      assert.equal(approveBody.claim.status, "approved");
      assert.equal(approveBody.claim.amountTtc, 1500);
      assert.ok(approveBody.latestAuditEvent.hmacSignature?.length === 64);
    } finally {
      server.close();
      storageRegistry.reconfigure({
        dbProvider: prev.dbProvider,
        storageProvider: prev.storageProvider,
        storageDir: prev.storageDir,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

test("27. Phase 3 Dependencies & Deployment: xlsx 0.20.3 CDN, React 19 Recharts, Clean Lockfile & Hardened Docker / Compose", async () => {
  // A. xlsx 0.20.3 upgrade check
  const pkgPath = path.join(process.cwd(), "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
  assert.equal(
    pkg.dependencies.xlsx,
    "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz",
    "xlsx dependency must point to the 0.20.3 CDN tarball"
  );
  assert.equal(XLSX.version, "0.20.3", "Runtime XLSX module version must be 0.20.3");

  // B. recharts React 19 support & clean package-lock
  assert.ok(
    pkg.dependencies.recharts.startsWith("^2.15") || pkg.dependencies.recharts.startsWith("2.15"),
    "recharts must be upgraded to a version supporting React 19 (^2.15.x)"
  );
  const rechartsMod = await import("recharts");
  assert.ok(rechartsMod && typeof rechartsMod === "object", "recharts must import cleanly");

  const lockPath = path.join(process.cwd(), "package-lock.json");
  assert.ok(fs.existsSync(lockPath), "package-lock.json must exist");
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf-8"));
  assert.ok(lock.packages[""]?.dependencies?.["recharts"], "package-lock must have recharts tracked");

  // C. Production start script
  assert.ok(
    pkg.scripts.start.includes("NODE_ENV=production") && pkg.scripts.start.includes("dist/server.cjs"),
    "npm start must explicitly run in production mode with dist/server.cjs"
  );

  // D. Multi-stage Dockerfile (Node 22 + Python 3)
  const dockerfilePath = path.join(process.cwd(), "Dockerfile");
  assert.ok(fs.existsSync(dockerfilePath), "Dockerfile must exist");
  const dockerfileContent = fs.readFileSync(dockerfilePath, "utf-8");
  assert.ok(dockerfileContent.includes("FROM node:22"), "Dockerfile must use Node 22 base");
  assert.ok(dockerfileContent.includes("python3"), "Dockerfile must install Python 3");
  assert.ok(dockerfileContent.includes("npm ci"), "Dockerfile must use npm ci");
  assert.ok(
    !dockerfileContent.includes("--legacy-peer-deps"),
    "Dockerfile should not need legacy-peer-deps workarounds once lockfile is clean"
  );
  assert.ok(
    dockerfileContent.includes("HEALTHCHECK") && dockerfileContent.includes("/api/health"),
    "Dockerfile must define an /api/health healthcheck"
  );

  // E. Hardened docker-compose.yml: no published Postgres or Ollama ports & required password
  const composePath = path.join(process.cwd(), "docker-compose.yml");
  assert.ok(fs.existsSync(composePath), "docker-compose.yml must exist");
  const composeContent = fs.readFileSync(composePath, "utf-8");

  // Extract postgres service section and verify no published ports
  const postIdx = composeContent.indexOf("\n  postgres:");
  const ollamaIdx = composeContent.indexOf("\n  ollama:");
  const volIdx = composeContent.indexOf("\nvolumes:");
  const postgresSection = composeContent.slice(postIdx, ollamaIdx);
  assert.equal(
    postgresSection.includes("5432:5432"),
    false,
    "Postgres port 5432 must NOT be published to the network"
  );
  assert.ok(
    postgresSection.includes("POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?"),
    "Postgres password must be required from the environment without default value"
  );

  // Extract ollama service section and verify no published ports
  const ollamaSection = composeContent.slice(ollamaIdx, volIdx);
  assert.equal(
    ollamaSection.includes("11434:11434"),
    false,
    "Ollama port 11434 must NOT be published to the network"
  );
});

test("28. Phase 4 Code Health: excelService deleted, no cycles, shared permission helpers & modular App components", async () => {
  // 1. services/excelService.ts deleted
  const excelServicePath = path.join(process.cwd(), "services", "excelService.ts");
  assert.strictEqual(fs.existsSync(excelServicePath), false, "services/excelService.ts must be deleted");

  // 2. Break cycle between expenseClaimsEngine and governanceEngine
  const govPath = path.join(process.cwd(), "utils", "governanceEngine.ts");
  const govContent = fs.readFileSync(govPath, "utf-8");
  assert.strictEqual(
    govContent.includes("from './expenseClaimsEngine'"),
    false,
    "governanceEngine must not import from expenseClaimsEngine (breaks cycle)"
  );
  assert.ok(
    govContent.includes("from './expensePolicyConfig'"),
    "governanceEngine must import policy config from standalone expensePolicyConfig"
  );

  // 3. expensePolicyConfig exports DEFAULT_EXPENSE_POLICY with identical Algerian SCF rules
  const { DEFAULT_EXPENSE_POLICY: extractedPolicy } = await import("../utils/expensePolicyConfig");
  assert.strictEqual(extractedPolicy.mileageRateDzdPerKm, 18);
  assert.strictEqual(extractedPolicy.dailyPerDiemMealDzd, 2500);
  assert.strictEqual(extractedPolicy.cashPaymentCeilingDzd, 100000);

  // 4. expenseClaimsEngine re-exports DEFAULT_EXPENSE_POLICY
  const { DEFAULT_EXPENSE_POLICY: reexportedPolicy } = await import("../utils/expenseClaimsEngine");
  assert.strictEqual(reexportedPolicy.mileageRateDzdPerKm, 18);

  // 5. Shared permission helpers
  const { canWriteEntries, ensureEntryWritePermission } = await import("../utils/permissionGuards");
  assert.strictEqual(canWriteEntries("admin"), true);
  assert.strictEqual(canWriteEntries("accountant"), true);
  assert.strictEqual(canWriteEntries("client"), false);
  assert.strictEqual(canWriteEntries("auditor"), false);

  let bannerType: string | null = null;
  let bannerMsg: string | null = null;
  const mockShowBanner = (type: "error" | "success" | "info", msg: string) => {
    bannerType = type;
    bannerMsg = msg;
  };

  const allowed = ensureEntryWritePermission(
    { username: "cpa", role: "admin" } as any,
    "fr",
    mockShowBanner
  );
  assert.strictEqual(allowed, true);
  assert.strictEqual(bannerType, null);

  const blocked = ensureEntryWritePermission(
    { username: "client_user", role: "client" } as any,
    "fr",
    mockShowBanner
  );
  assert.strictEqual(blocked, false);
  assert.strictEqual(bannerType, "error");
  assert.ok((bannerMsg as string).includes("lecture seule"));

  // 6. Modular App subcomponents exist and export cleanly
  const { AppHeader } = await import("../components/AppHeader");
  const { AppSidebar } = await import("../components/AppSidebar");
  const { AppBanner } = await import("../components/AppBanner");
  const { CollaborationCommentModal } = await import("../components/CollaborationCommentModal");
  assert.ok(typeof AppHeader === "function", "AppHeader must be a functional component");
  assert.ok(typeof AppSidebar === "function", "AppSidebar must be a functional component");
  assert.ok(typeof AppBanner === "function", "AppBanner must be a functional component");
  assert.ok(typeof CollaborationCommentModal === "function", "CollaborationCommentModal must be a functional component");

  // 7. App.tsx integrates modular components
  const appPath = path.join(process.cwd(), "App.tsx");
  const appContent = fs.readFileSync(appPath, "utf-8");
  assert.ok(appContent.includes("<AppSidebar"), "App.tsx must use AppSidebar component");
  assert.ok(appContent.includes("<AppHeader"), "App.tsx must use AppHeader component");
  assert.ok(appContent.includes("<AppBanner"), "App.tsx must use AppBanner component");
  assert.ok(appContent.includes("<CollaborationCommentModal"), "App.tsx must use CollaborationCommentModal component");
  assert.ok(appContent.includes("ensureEntryWritePermission"), "App.tsx must use ensureEntryWritePermission helper");
});

test("29. GET /api/state returns only authorized dossier ledger data and never leaks global store or cabinetWorkspace", async () => {
  await withTestAuthEnv(
    async () => {
      const tmpDir = createTempDir("comptadz-get-state-iso-");
      const prev = runtimeConfig.getConfig();
      storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
      await storageRegistry.init();

      const app = createServerApp();
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${address.port}`;

      try {
        const adminToken = (await loginForTest(baseUrl, "admin", TEST_PASSWORDS.ADMIN_PASSCODE)).body.token;
        const operateurToken = (await loginForTest(baseUrl, "operateur", TEST_PASSWORDS.BOOKKEEPER_PASSCODE)).body.token;

        const primaryCompany = {
          name: "SARL PRIMARY SECRET",
          address: "Alger",
          rc: "25B001",
          nif: "002516000111111",
          ai: "16001",
          nis: "0025160001",
          fiscalYear: "2025",
        };
        const primaryEntry: JournalEntry = {
          id: "prim_state_e1",
          date: "2025-01-10",
          description: "Écriture confidentielle primary",
          status: EntryStatus.CONFIRMED,
          sourceType: "manual",
          lines: [
            { id: "pl1", accountCode: "512", accountName: "Banques", debit: 10000, credit: 0 },
            { id: "pl2", accountCode: "101", accountName: "Capital", debit: 0, credit: 10000 },
          ],
        };

        await storageRegistry.repository.syncState({
          entries: [primaryEntry],
          contacts: [{ id: "pc1", name: "FOURNISSEUR PRIMARY", type: "supplier", balance: 0 }],
          accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 3),
          journals: DEFAULT_JOURNALS,
          company: primaryCompany,
          taxWorkspace: createDefaultTaxWorkspace(primaryCompany),
          opsWorkspace: createDefaultAssetsInventoryFxWorkspace(),
        });

        let cab = createDefaultCabinetWorkspace(primaryCompany, {
          entries: [primaryEntry],
          contacts: [],
          accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 3),
          journals: DEFAULT_JOURNALS,
          company: primaryCompany,
        });
        const vipDossierId = "dossier_vip_test";
        cab = {
          ...cab,
          dossiers: [
            ...cab.dossiers,
            {
              id: vipDossierId,
              code: "DOS-VIP",
              name: "EURL VIP DOSSIER",
              nif: "002516000222222",
              fiscalYear: "2025",
              assignedAccountant: "operateur",
              memberUsernames: ["admin", "operateur"],
              status: "active",
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        };
        // Intentionally omit dossierLedgers[vipDossierId] to verify GET /state when ledger hasn't been synced yet
        await storageRegistry.repository.syncState({
          cabinetWorkspace: cab,
        });

        // Upload documents to primary and vip
        const pdfBase64 = Buffer.from("%PDF-1.4\n%test").toString("base64");
        await fetch(`${baseUrl}/api/documents`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
            "X-Dossier-Id": "dossier_primary",
          },
          body: JSON.stringify({ fileName: "primary_doc.pdf", mimeType: "application/pdf", data: pdfBase64 }),
        });
        await fetch(`${baseUrl}/api/documents`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operateurToken}`,
            "X-Dossier-Id": vipDossierId,
          },
          body: JSON.stringify({ fileName: "vip_doc.pdf", mimeType: "application/pdf", data: pdfBase64 }),
        });

        // 1. Admin GET /api/state for dossier_primary must NOT leak cabinetWorkspace/taxWorkspace/opsWorkspace or VIP doc
        const adminStateRes = await fetch(`${baseUrl}/api/state`, {
          headers: { Authorization: `Bearer ${adminToken}`, "X-Dossier-Id": "dossier_primary" },
        });
        assert.equal(adminStateRes.status, 200);
        const adminState = (await adminStateRes.json()) as any;
        assert.equal(adminState.cabinetWorkspace, undefined, "GET /state must NEVER return cabinetWorkspace");
        assert.equal(adminState.taxWorkspace, undefined, "GET /state must NEVER return taxWorkspace");
        assert.equal(adminState.opsWorkspace, undefined, "GET /state must NEVER return opsWorkspace");
        assert.deepEqual(
          Object.keys(adminState).sort(),
          ["accounts", "company", "contacts", "documents", "entries", "journals"]
        );
        assert.equal(adminState.documents.some((d: any) => d.fileName === "vip_doc.pdf"), false);

        // 2. Operateur (restricted to VIP only) gets 403 on dossier_primary
        const opPrimaryRes = await fetch(`${baseUrl}/api/state`, {
          headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": "dossier_primary" },
        });
        assert.equal(opPrimaryRes.status, 403);

        // 3. Operateur GET /api/state on VIP (even before VIP ledger exists) must return empty VIP ledger, NOT primary store!
        const opVipRes = await fetch(`${baseUrl}/api/state`, {
          headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": vipDossierId },
        });
        assert.equal(opVipRes.status, 200);
        const opVipState = (await opVipRes.json()) as any;
        assert.equal(opVipState.cabinetWorkspace, undefined);
        assert.equal(opVipState.taxWorkspace, undefined);
        assert.equal(opVipState.opsWorkspace, undefined);
        assert.equal(opVipState.entries.length, 0, "Must not leak primary entries when VIP ledger is absent");
        assert.equal(opVipState.documents.length, 1);
        assert.equal(opVipState.documents[0].fileName, "vip_doc.pdf");
      } finally {
        server.close();
        storageRegistry.reconfigure({
          dbProvider: prev.dbProvider,
          storageProvider: prev.storageProvider,
          storageDir: prev.storageDir,
        });
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    { DOSSIER_ACCESS_MAP: JSON.stringify({ operateur: ["dossier_vip_test"] }) }
  );
});

test("30. POST /api/state/sync, /api/tax/workspace*, and /api/ops/workspace* isolate reads/writes strictly by X-Dossier-Id", async () => {
  await withTestAuthEnv(
    async () => {
      const tmpDir = createTempDir("comptadz-sync-iso-");
      const prev = runtimeConfig.getConfig();
      storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
      await storageRegistry.init();

      const app = createServerApp();
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${address.port}`;

      try {
        const adminToken = (await loginForTest(baseUrl, "admin", TEST_PASSWORDS.ADMIN_PASSCODE)).body.token;
        const operateurToken = (await loginForTest(baseUrl, "operateur", TEST_PASSWORDS.BOOKKEEPER_PASSCODE)).body.token;

        const primaryCompany = {
          name: "SARL PRIMARY UNTOUCHED",
          address: "Alger",
          rc: "25B001",
          nif: "002516000111111",
          ai: "16001",
          nis: "0025160001",
          fiscalYear: "2025",
        };
        const primaryEntry: JournalEntry = {
          id: "prim_e1",
          date: "2025-02-01",
          description: "Écriture primaire intacte",
          status: EntryStatus.CONFIRMED,
          sourceType: "manual",
          lines: [
            { id: "p1", accountCode: "512", accountName: "Banques", debit: 50000, credit: 0 },
            { id: "p2", accountCode: "101", accountName: "Capital", debit: 0, credit: 50000 },
          ],
        };

        await storageRegistry.repository.syncState({
          entries: [primaryEntry],
          contacts: [],
          accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 3),
          journals: DEFAULT_JOURNALS,
          company: primaryCompany,
          cabinetWorkspace: {
            activeDossierId: "dossier_primary",
            dossiers: [
              {
                id: "dossier_primary",
                code: "DOS-001",
                name: primaryCompany.name,
                fiscalYear: "2025",
                assignedAccountant: "admin",
                memberUsernames: ["admin"],
                status: "active",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
              {
                id: "dossier_vip",
                code: "DOS-002",
                name: "EURL VIP",
                fiscalYear: "2025",
                assignedAccountant: "operateur",
                memberUsernames: ["admin", "operateur"],
                status: "active",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
            dossierLedgers: {
              dossier_primary: {
                entries: [primaryEntry],
                contacts: [],
                accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 3),
                journals: DEFAULT_JOURNALS,
                company: primaryCompany,
              },
              dossier_vip: {
                entries: [],
                contacts: [],
                accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 3),
                journals: DEFAULT_JOURNALS,
                company: { ...primaryCompany, name: "EURL VIP" },
              },
            },
            expensePolicy: DEFAULT_EXPENSE_POLICY,
            expenseClaims: [],
            comments: [],
            auditTrail: [],
          },
        });

        // Seed primary tax & ops workspaces
        const primaryTax = createDefaultTaxWorkspace(primaryCompany);
        const primaryOps = createDefaultAssetsInventoryFxWorkspace();
        primaryOps.assets.push({
          id: "ast_primary_1",
          dossierId: "dossier_primary",
          assetCode: "PRIM-001",
          name: "Asset Primary",
          categoryCode: "218",
          assetAccountCode: "218",
          depreciationAccountCode: "2818",
          acquisitionDate: "2025-01-01",
          serviceStartDate: "2025-01-01",
          acquisitionCost: 100000,
          residualValue: 0,
          usefulLifeYears: 5,
          method: "linear",
          status: "active",
          postedPeriods: [],
          createdAt: "2025-01-01T00:00:00.000Z",
          updatedAt: "2025-01-01T00:00:00.000Z",
        });

        assert.equal(
          (
            await fetch(`${baseUrl}/api/tax/workspace/sync`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`,
                "X-Dossier-Id": "dossier_primary",
              },
              body: JSON.stringify({ taxWorkspace: primaryTax }),
            })
          ).status,
          200
        );
        assert.equal(
          (
            await fetch(`${baseUrl}/api/ops/workspace/sync`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${adminToken}`,
                "X-Dossier-Id": "dossier_primary",
              },
              body: JSON.stringify({ opsWorkspace: primaryOps }),
            })
          ).status,
          200
        );

        // 1. Operateur (VIP only) syncs /state/sync on dossier_vip -> must NOT overwrite dossier_primary!
        const vipEntry: JournalEntry = {
          id: "vip_e1",
          date: "2025-03-01",
          description: "Écriture VIP",
          status: EntryStatus.CONFIRMED,
          sourceType: "manual",
          lines: [
            { id: "v1", accountCode: "512", accountName: "Banques", debit: 20000, credit: 0 },
            { id: "v2", accountCode: "101", accountName: "Capital", debit: 0, credit: 20000 },
          ],
        };
        const vipStateSync = await fetch(`${baseUrl}/api/state/sync`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operateurToken}`,
            "X-Dossier-Id": "dossier_vip",
          },
          body: JSON.stringify({
            entries: [vipEntry],
            contacts: [],
            accounts: [],
            journals: [],
            company: { ...primaryCompany, name: "EURL VIP MODIFIED" },
          }),
        });
        assert.equal(vipStateSync.status, 200);

        const checkPrimState = (await (
          await fetch(`${baseUrl}/api/state`, {
            headers: { Authorization: `Bearer ${adminToken}`, "X-Dossier-Id": "dossier_primary" },
          })
        ).json()) as any;
        assert.equal(checkPrimState.entries[0].id, "prim_e1", "dossier_primary entries must remain intact");
        assert.equal(checkPrimState.company.name, "SARL PRIMARY UNTOUCHED", "dossier_primary company must remain intact");

        const checkVipState = (await (
          await fetch(`${baseUrl}/api/state`, {
            headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": "dossier_vip" },
          })
        ).json()) as any;
        assert.equal(checkVipState.entries[0].id, "vip_e1");
        assert.equal(checkVipState.company.name, "EURL VIP MODIFIED");

        // 2. Tax workspace must be isolated per dossier
        const opVipTaxGetBefore = (await (
          await fetch(`${baseUrl}/api/tax/workspace`, {
            headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": "dossier_vip" },
          })
        ).json()) as any;
        assert.equal(opVipTaxGetBefore.taxWorkspace, null, "VIP taxWorkspace must NOT expose dossier_primary taxWorkspace");

        const vipTax = createDefaultTaxWorkspace({ ...primaryCompany, name: "EURL VIP TAX" });
        const vipTaxSync = await fetch(`${baseUrl}/api/tax/workspace/sync`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operateurToken}`,
            "X-Dossier-Id": "dossier_vip",
          },
          body: JSON.stringify({ taxWorkspace: vipTax }),
        });
        assert.equal(vipTaxSync.status, 200);

        const primTaxAfter = (await (
          await fetch(`${baseUrl}/api/tax/workspace`, {
            headers: { Authorization: `Bearer ${adminToken}`, "X-Dossier-Id": "dossier_primary" },
          })
        ).json()) as any;
        assert.equal(primTaxAfter.taxWorkspace.companies[0].name, "SARL PRIMARY UNTOUCHED");

        const vipTaxAfter = (await (
          await fetch(`${baseUrl}/api/tax/workspace`, {
            headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": "dossier_vip" },
          })
        ).json()) as any;
        assert.equal(vipTaxAfter.taxWorkspace.companies[0].name, "EURL VIP TAX");

        // 3. Ops workspace must be isolated per dossier
        const opVipOpsGetBefore = (await (
          await fetch(`${baseUrl}/api/ops/workspace`, {
            headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": "dossier_vip" },
          })
        ).json()) as any;
        assert.equal(opVipOpsGetBefore.opsWorkspace, null, "VIP opsWorkspace must NOT expose dossier_primary opsWorkspace");

        const vipOps = createDefaultAssetsInventoryFxWorkspace();
        vipOps.assets.push({ ...primaryOps.assets[0], id: "ast_vip_1", dossierId: "dossier_vip", assetCode: "VIP-001" });
        const vipOpsSync = await fetch(`${baseUrl}/api/ops/workspace/sync`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${operateurToken}`,
            "X-Dossier-Id": "dossier_vip",
          },
          body: JSON.stringify({ opsWorkspace: vipOps }),
        });
        assert.equal(vipOpsSync.status, 200);

        const primOpsAfter = (await (
          await fetch(`${baseUrl}/api/ops/workspace`, {
            headers: { Authorization: `Bearer ${adminToken}`, "X-Dossier-Id": "dossier_primary" },
          })
        ).json()) as any;
        assert.equal(primOpsAfter.opsWorkspace.assets[0].assetCode, "PRIM-001");

        const vipOpsAfter = (await (
          await fetch(`${baseUrl}/api/ops/workspace`, {
            headers: { Authorization: `Bearer ${operateurToken}`, "X-Dossier-Id": "dossier_vip" },
          })
        ).json()) as any;
        assert.equal(vipOpsAfter.opsWorkspace.assets[0].assetCode, "VIP-001");
      } finally {
        server.close();
        storageRegistry.reconfigure({
          dbProvider: prev.dbProvider,
          storageProvider: prev.storageProvider,
          storageDir: prev.storageDir,
        });
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    { DOSSIER_ACCESS_MAP: JSON.stringify({ operateur: ["dossier_vip"] }) }
  );
});

test("31. POST /api/cabinet/workspace/sync merges partial updates and preserves hidden dossiers, ledgers, claims, and comments", async () => {
  await withTestAuthEnv(async () => {
    const tmpDir = createTempDir("comptadz-cab-merge-");
    const prev = runtimeConfig.getConfig();
    storageRegistry.reconfigure({ dbProvider: "json", storageProvider: "local", storageDir: tmpDir });
    await storageRegistry.init();

    const app = createServerApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      const adminToken = (await loginForTest(baseUrl, "admin", TEST_PASSWORDS.ADMIN_PASSCODE)).body.token;
      const comptableToken = (await loginForTest(baseUrl, "comptable", TEST_PASSWORDS.ACCOUNTANT_PASSCODE)).body.token;

      const companyInfo = {
        name: "SARL CABINET MERGE",
        address: "Alger",
        rc: "25B010",
        nif: "002516000555666",
        ai: "16010",
        nis: "0025160010",
        fiscalYear: "2025",
      };
      let cab = createDefaultCabinetWorkspace(companyInfo, {
        entries: [],
        contacts: [],
        accounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 5),
        journals: DEFAULT_JOURNALS,
        company: companyInfo,
      });
      // Restrict comptable to dossier_primary, create hidden dossier_secret for admin only
      cab.dossiers[0].memberUsernames = ["admin", "comptable"];
      const secretCreated = createIsolatedClientDossier({
        state: cab,
        name: "SECRET CLIENT HIDDEN",
        nif: "002516000777888",
        fiscalYear: "2025",
        assignedAccountant: "admin",
        memberUsernames: ["admin"],
        baseAccounts: OFFICIAL_SCF_ACCOUNTS.slice(0, 5),
        baseJournals: DEFAULT_JOURNALS,
        actorUsername: "admin",
        actorRole: "admin",
      });
      cab = secretCreated.updatedState;
      const secretDossierId = secretCreated.newDossier.id;
      cab.dossierLedgers[secretDossierId].entries = [
        {
          id: "secret_entry_1",
          date: "2025-04-01",
          description: "Écriture cachée dossier secret",
          status: EntryStatus.CONFIRMED,
          sourceType: "manual",
          lines: [
            { id: "sl1", accountCode: "512", accountName: "Banques", debit: 99000, credit: 0 },
            { id: "sl2", accountCode: "101", accountName: "Capital", debit: 0, credit: 99000 },
          ],
        },
      ];
      cab.comments = [
        {
          id: "cmt_secret_1",
          dossierId: secretDossierId,
          targetType: "dossier",
          targetId: secretDossierId,
          targetLabel: "SECRET CLIENT HIDDEN",
          authorUsername: "admin",
          authorRole: "admin",
          message: "Commentaire confidentiel secret",
          createdAt: new Date().toISOString(),
          resolved: false,
        },
      ];
      const { auditTrail: _drop, ...cabWithoutTrail } = cab;

      assert.equal(
        (
          await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
            body: JSON.stringify({ cabinetWorkspace: cabWithoutTrail }),
          })
        ).status,
        200
      );

      // Admin saves a hidden expense claim in dossier_secret
      assert.equal(
        (
          await fetch(`${baseUrl}/api/cabinet/expenses/save`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${adminToken}`,
              "X-Dossier-Id": secretDossierId,
            },
            body: JSON.stringify({
              claim: {
                id: "exp_secret_1",
                dossierId: secretDossierId,
                employeeName: "Admin Secret",
                title: "Frais confidentiels",
                date: "2025-05-01",
                category: "supplies",
                expenseMode: "receipt",
                amountHt: 4000,
                tvaAmount: 0,
                paymentMethod: "personal_card",
              },
            }),
          })
        ).status,
        201
      );

      // Comptable loads their filtered cabinetWorkspace (lacks secret dossier, ledger, claim, comment)
      const comptableGetRes = await fetch(`${baseUrl}/api/cabinet/workspace`, {
        headers: { Authorization: `Bearer ${comptableToken}` },
      });
      assert.equal(comptableGetRes.status, 200);
      const comptableView = ((await comptableGetRes.json()) as any).cabinetWorkspace;
      assert.equal(comptableView.dossiers.some((d: any) => d.id === secretDossierId), false);
      assert.equal(comptableView.expenseClaims.some((c: any) => c.id === "exp_secret_1"), false);
      assert.equal(comptableView.comments.some((c: any) => c.id === "cmt_secret_1"), false);

      // Comptable adds an entry + comment on dossier_primary and syncs their filtered view back
      const updatedForComptable = {
        ...comptableView,
        dossierLedgers: {
          ...comptableView.dossierLedgers,
          dossier_primary: {
            ...comptableView.dossierLedgers.dossier_primary,
            entries: [
              {
                id: "prim_added_by_comptable",
                date: "2025-05-10",
                description: "Écriture comptable dossier principal",
                status: EntryStatus.CONFIRMED,
                sourceType: "manual",
                lines: [
                  { id: "ca1", accountCode: "512", accountName: "Banques", debit: 12000, credit: 0 },
                  { id: "ca2", accountCode: "706", accountName: "Prestations", debit: 0, credit: 12000 },
                ],
              },
            ],
          },
        },
        comments: [
          ...comptableView.comments,
          {
            id: "cmt_prim_comptable",
            dossierId: "dossier_primary",
            targetType: "dossier",
            targetId: "dossier_primary",
            targetLabel: "SARL CABINET MERGE",
            authorUsername: "comptable",
            authorRole: "accountant",
            message: "Note dossier principal",
            createdAt: new Date().toISOString(),
            resolved: false,
          },
        ],
      };

      const mergeSyncRes = await fetch(`${baseUrl}/api/cabinet/workspace/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${comptableToken}` },
        body: JSON.stringify({ cabinetWorkspace: updatedForComptable }),
      });
      assert.equal(mergeSyncRes.status, 200, "Partial-view cabinet sync must succeed via merge");

      // Verify as admin that hidden dossier, ledger, claim, and comment were preserved, while primary updates landed
      const adminCheck = ((await (
        await fetch(`${baseUrl}/api/cabinet/workspace`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      ).json()) as any).cabinetWorkspace;

      assert.ok(adminCheck.dossiers.some((d: any) => d.id === secretDossierId), "Hidden dossier must be preserved");
      assert.equal(adminCheck.dossierLedgers[secretDossierId]?.entries?.[0]?.id, "secret_entry_1", "Hidden ledger must be preserved");
      assert.ok(adminCheck.expenseClaims.some((c: any) => c.id === "exp_secret_1"), "Hidden expense claim must be preserved");
      assert.ok(adminCheck.comments.some((c: any) => c.id === "cmt_secret_1"), "Hidden comment must be preserved");
      assert.ok(adminCheck.comments.some((c: any) => c.id === "cmt_prim_comptable"), "New visible comment must be merged");
      assert.equal(
        adminCheck.dossierLedgers.dossier_primary?.entries?.[0]?.id,
        "prim_added_by_comptable",
        "Visible ledger update must be merged"
      );

      // Verify HMAC audit chain integrity still holds
      const auditVerify = (await (
        await fetch(`${baseUrl}/api/cabinet/audit/verify`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      ).json()) as any;
      assert.equal(auditVerify.intact, true);
    } finally {
      server.close();
      storageRegistry.reconfigure({
        dbProvider: prev.dbProvider,
        storageProvider: prev.storageProvider,
        storageDir: prev.storageDir,
      });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

test("32. Multi-stage Dockerfile and .dockerignore enforce Node 22 + Python 3, npm ci, non-root runtime, and /api/health", () => {
  const dockerfile = fs.readFileSync(path.join(process.cwd(), "Dockerfile"), "utf-8");
  assert.match(dockerfile, /FROM\s+node:22[^\s]*\s+AS\s+builder/i);
  assert.match(dockerfile, /FROM\s+node:22[^\s]*\s+AS\s+runtime/i);
  assert.ok(dockerfile.includes("python3"));
  assert.ok(dockerfile.includes("npm ci"));
  assert.ok(dockerfile.includes("npm ci --omit=dev"));
  assert.ok(dockerfile.includes("HEALTHCHECK") && dockerfile.includes("/api/health"));
  assert.match(dockerfile, /^USER\s+node/m, "Runtime stage should run as non-root USER node");

  const dockerignorePath = path.join(process.cwd(), ".dockerignore");
  assert.ok(fs.existsSync(dockerignorePath), ".dockerignore must exist");
  const dockerignore = fs.readFileSync(dockerignorePath, "utf-8");
  for (const entry of ["node_modules", ".env", "dist", "storage"]) {
    assert.ok(dockerignore.includes(entry), `.dockerignore must exclude ${entry}`);
  }
});

test("33. apiRouter.ts is split into one modular router per domain area and dead unused exports are removed", () => {
  const routesDir = path.join(process.cwd(), "server", "routes");
  const expectedRouters = [
    "healthRouter.ts",
    "authRouter.ts",
    "configRouter.ts",
    "stateRouter.ts",
    "taxRouter.ts",
    "cabinetRouter.ts",
    "opsRouter.ts",
    "documentsRouter.ts",
    "aiRouter.ts",
    "trainingRouter.ts",
    "apiRouter.ts",
  ];
  for (const file of expectedRouters) {
    assert.ok(fs.existsSync(path.join(routesDir, file)), `Missing modular router file: ${file}`);
  }

  const apiRouterSource = fs.readFileSync(path.join(routesDir, "apiRouter.ts"), "utf-8");
  assert.ok(
    apiRouterSource.split("\n").length < 80,
    "apiRouter.ts should only compose domain routers and remain concise"
  );

  const apiClientSrc = fs.readFileSync(path.join(process.cwd(), "services", "apiClient.ts"), "utf-8");
  assert.equal(apiClientSrc.includes("getActiveDossierId"), false);
  assert.equal(apiClientSrc.includes("authHeaders"), false);

  const ocrServiceSrc = fs.readFileSync(path.join(process.cwd(), "services", "ocrService.ts"), "utf-8");
  assert.equal(ocrServiceSrc.includes("parseOcrTextFallback"), false);

  const i18nSrc = fs.readFileSync(path.join(process.cwd(), "utils", "i18n.ts"), "utf-8");
  assert.equal(i18nSrc.includes("getRoleDesc"), false);
  assert.equal(i18nSrc.includes("getSectorLabel"), false);
});








