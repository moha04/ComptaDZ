import crypto from "crypto";
import { SCF_SYSTEM_INSTRUCTION } from "../accounting/prompts";
import { validateEntriesDeterministic } from "../accounting/rulesService";
import { aiOrchestrator } from "../ai/aiOrchestrator";
import { AIProviderId, runtimeConfig } from "../config/runtimeConfig";
import {
  AccountingRepository,
  EvaluationRunRecord,
} from "../storage/interfaces";

export type DatasetSplit = "train" | "validation" | "test";

interface TrainingExampleRecord {
  datasetVersion: string;
  split: DatasetSplit;
  entryId: string;
  documentId: string | null;
  documentRef: {
    fileName?: string;
    fileUrl?: string;
    sha256?: string;
    mimeType?: string;
    sourceType: string;
  };
  input: {
    systemPrompt: string;
    extractedText: string;
    parsedMarkdown: string;
    description: string;
    documentMetadata: Record<string, any> | null;
  };
  targetOutput: {
    date: string;
    description: string;
    lineReference?: string;
    lines: Array<{
      accountCode: string;
      accountName: string;
      debit: number;
      credit: number;
    }>;
  };
  modelProvenance: Record<string, any> | null;
}

function assignDeterministicSplit(seedKey: string): DatasetSplit {
  const hashHex = crypto.createHash("sha256").update(seedKey).digest("hex").slice(0, 8);
  const bucket = parseInt(hashHex, 16) % 100;
  if (bucket < 70) return "train";
  if (bucket < 85) return "validation";
  return "test";
}

export async function buildVersionedDataset(
  repo: AccountingRepository,
  options: {
    version?: string;
    split?: DatasetSplit | "all";
  } = {}
): Promise<{
  version: string;
  counts: { total: number; train: number; validation: number; test: number };
  examples: TrainingExampleRecord[];
}> {
  const version = options.version || "v1.0.0";
  const requestedSplit = options.split || "all";
  const store = await repo.readAll();

  const docsById = new Map<string, any>();
  for (const d of store.documents || []) {
    docsById.set(d.id, d);
  }

  const confirmedEntries = (store.entries || []).filter(
    (e) => e.status === "confirmed" || !e.status
  );

  const allExamples: TrainingExampleRecord[] = confirmedEntries.map((entry) => {
    const doc = entry.documentId ? docsById.get(entry.documentId) : null;
    const splitSeed = `${entry.documentId || entry.id}`;
    const split = assignDeterministicSplit(splitSeed);

    return {
      datasetVersion: version,
      split,
      entryId: String(entry.id),
      documentId: entry.documentId || null,
      documentRef: {
        fileName: doc?.fileName,
        fileUrl: doc?.fileUrl || entry.documentUrl,
        sha256: doc?.sha256,
        mimeType: doc?.mimeType,
        sourceType: entry.sourceType || "manual",
      },
      input: {
        systemPrompt: SCF_SYSTEM_INSTRUCTION.trim(),
        extractedText: doc?.extractedText || entry.ocrComparison?.primaryText || "",
        parsedMarkdown: doc?.parsedMarkdown || entry.parsedMarkdown || "",
        description: entry.description || "",
        documentMetadata: entry.documentMetadata || doc?.documentMetadata || null,
      },
      targetOutput: {
        date: entry.date,
        description: entry.description,
        lineReference: entry.lineReference,
        lines: (entry.lines || []).map((l: any) => ({
          accountCode: String(l.accountCode || ""),
          accountName: String(l.accountName || ""),
          debit: Number(l.debit) || 0,
          credit: Number(l.credit) || 0,
        })),
      },
      modelProvenance: entry.modelProvenance || null,
    };
  });

  const counts = {
    total: allExamples.length,
    train: allExamples.filter((ex) => ex.split === "train").length,
    validation: allExamples.filter((ex) => ex.split === "validation").length,
    test: allExamples.filter((ex) => ex.split === "test").length,
  };

  const filtered =
    requestedSplit === "all"
      ? allExamples
      : allExamples.filter((ex) => ex.split === requestedSplit);

  return { version, counts, examples: filtered };
}

export function formatDatasetAsJsonl(examples: TrainingExampleRecord[]): string {
  return examples.map((ex) => JSON.stringify(ex)).join("\n");
}

function getAccountCodeSet(entry: any): string[] {
  return Array.from(
    new Set(
      ((entry?.lines as any[]) || [])
        .map((l) => String(l?.accountCode || "").trim())
        .filter(Boolean)
    )
  ).sort();
}

function getTotalAmount(entry: any): number {
  return (
    Math.round(
      ((entry?.lines as any[]) || []).reduce((sum, l) => sum + (Number(l?.debit) || 0), 0) * 100
    ) / 100
  );
}

export async function runModelEvaluation(
  repo: AccountingRepository,
  options: {
    datasetVersion?: string;
    split?: DatasetSplit | "all";
    providerOverride?: AIProviderId;
    modelOverride?: string;
    maxSamples?: number;
    fiscalYear?: number;
  } = {}
): Promise<EvaluationRunRecord> {
  const cfg = runtimeConfig.getConfig();
  const provider = options.providerOverride || cfg.aiProvider;
  const model = options.modelOverride || cfg.aiModel;
  const split = options.split || "all";
  const datasetVersion = options.datasetVersion || "v1.0.0";
  const maxSamples = Math.min(25, Math.max(1, options.maxSamples || 10));

  const dataset = await buildVersionedDataset(repo, {
    version: datasetVersion,
    split,
  });

  const targetExamples = dataset.examples.slice(0, maxSamples);
  const samples: EvaluationRunRecord["samples"] = [];

  for (const ex of targetExamples) {
    const inputText =
      ex.input.parsedMarkdown ||
      ex.input.extractedText ||
      `${ex.targetOutput.date} | ${ex.targetOutput.description} | ${getTotalAmount(
        ex.targetOutput
      )} DZD`;

    let predictedEntry: any = null;
    try {
      const analysis = await aiOrchestrator.analyzeAccountingDocument({
        input: inputText,
        isMedia: false,
        fiscalYear: options.fiscalYear || 2024,
        providerOverride: provider,
        modelOverride: model,
      });
      predictedEntry = analysis.entries?.[0] || null;
    } catch {
      predictedEntry = null;
    }

    const expectedAccounts = getAccountCodeSet(ex.targetOutput);
    const predictedAccounts = getAccountCodeSet(predictedEntry);
    const accountExactMatch =
      expectedAccounts.length > 0 &&
      expectedAccounts.length === predictedAccounts.length &&
      expectedAccounts.every((code, idx) => code === predictedAccounts[idx]);

    const predDebit = ((predictedEntry?.lines as any[]) || []).reduce(
      (s, l) => s + (Number(l?.debit) || 0),
      0
    );
    const predCredit = ((predictedEntry?.lines as any[]) || []).reduce(
      (s, l) => s + (Number(l?.credit) || 0),
      0
    );
    const balanced =
      predictedEntry !== null && predDebit > 0 && Math.abs(predDebit - predCredit) < 0.01;

    const expectedTotal = getTotalAmount(ex.targetOutput);
    const amountMatch =
      predictedEntry !== null && Math.abs(expectedTotal - predDebit) < 0.05;

    let dgiCompliant = false;
    if (predictedEntry) {
      try {
        const [report] = await validateEntriesDeterministic(
          [predictedEntry],
          options.fiscalYear || 2024
        );
        dgiCompliant = Boolean(report?.valid);
      } catch {
        dgiCompliant = false;
      }
    }

    samples.push({
      entryId: ex.entryId,
      documentId: ex.documentId || undefined,
      expectedAccounts,
      predictedAccounts,
      accountExactMatch,
      balanced,
      amountMatch,
      dgiCompliant,
    });
  }

  const total = samples.length;
  const pct = (count: number) => (total > 0 ? Math.round((count / total) * 1000) / 10 : 0);

  let prefixMatches = 0;
  for (const s of samples) {
    const expPrefixes = new Set(s.expectedAccounts.map((c) => c.slice(0, 2)));
    const predPrefixes = new Set(s.predictedAccounts.map((c) => c.slice(0, 2)));
    if (
      expPrefixes.size > 0 &&
      Array.from(expPrefixes).every((p) => predPrefixes.has(p))
    ) {
      prefixMatches += 1;
    }
  }

  const run: EvaluationRunRecord = {
    id: `eval_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    datasetVersion,
    split,
    provider,
    model,
    sampleCount: total,
    metrics: {
      accountCodeExactMatchRate: pct(samples.filter((s) => s.accountExactMatch).length),
      accountPrefixMatchRate: pct(prefixMatches),
      debitCreditBalanceAccuracy: pct(samples.filter((s) => s.balanced).length),
      amountExactMatchRate: pct(samples.filter((s) => s.amountMatch).length),
      pythonDgiComplianceRate: pct(samples.filter((s) => s.dgiCompliant).length),
    },
    samples,
    createdAt: new Date().toISOString(),
  };

  await repo.addEvaluationRun(run);
  return run;
}
