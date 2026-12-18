import React, { useRef, useState } from 'react';
import {
  JournalEntry,
  Language,
  ParsedDocumentSummary,
  SourceType,
  StoredDocument,
} from '../types';
import {
  analyzeAccountingInput,
  parseDocumentFile,
  verifyEntriesWithPython,
} from '../services/geminiService';
import {
  computeTextSimilarity,
  parseMultiLineOcrTextFallback,
  prepareImageBase64ForOcr,
  runTesseractOCR,
} from '../services/ocrService';
import { storeJustifyingDocument } from '../services/documentVaultService';
import {
  getPaymentMethodLabel,
  isAccount47Code,
} from '../utils/paymentJustificationEngine';
import { tr } from '../utils/i18n';
import {
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  ScanText,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';

interface Props {
  lang: Language;
  fiscalYear: string;
  aiEnabled: boolean;
  onEntriesExtracted: (entries: JournalEntry[], storedDoc: StoredDocument) => void;
}

export const DocumentPipelinePanel: React.FC<Props> = ({
  lang,
  fiscalYear,
  aiEnabled,
  onEntriesExtracted,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [enableComparativeOcr, setEnableComparativeOcr] = useState(true);
  const [fallbackOnlyMode, setFallbackOnlyMode] = useState(false);
  const [ocrLangPack, setOcrLangPack] = useState<'fra+eng' | 'ara+fra+eng'>('fra+eng');

  const [stageMessage, setStageMessage] = useState<string | null>(null);
  const [tesseractProgress, setTesseractProgress] = useState<number | null>(null);
  const [lastParsedDoc, setLastParsedDoc] = useState<ParsedDocumentSummary | null>(null);
  const [lastPaymentSummary, setLastPaymentSummary] = useState<{
    methods: string[];
    references: string[];
    account47Count: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const summarizePayments = (entries: JournalEntry[], metadata?: any) => {
    const methods = Array.from(
      new Set(
        [
          metadata?.paymentMethod,
          ...entries.map((e) => e.paymentMethod || e.documentMetadata?.paymentMethod),
        ].filter((m): m is string => Boolean(m && String(m).trim()))
      )
    );
    const references = Array.from(
      new Set(
        [
          metadata?.paymentReference,
          ...entries.map((e) => e.paymentReference || e.documentMetadata?.paymentReference),
        ].filter((r): r is string => Boolean(r && String(r).trim()))
      )
    );
    const account47Count = entries.filter(
      (e) => e.suspenseStatus === 'pending_47' || (e.lines || []).some((l) => isAccount47Code(l.accountCode))
    ).length;
    setLastPaymentSummary(
      methods.length > 0 || references.length > 0 || account47Count > 0
        ? { methods, references, account47Count }
        : null
    );
  };

  const fileToBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(((reader.result as string) || '').split(',')[1] || '');
      reader.onerror = () => reject(new Error('Lecture du fichier échouée.'));
      reader.readAsDataURL(file);
    });

  const handleCancel = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    activeRunIdRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStageMessage(null);
    setTesseractProgress(null);
  };

  const handleFile = async (file: File) => {
    const runId = ++activeRunIdRef.current;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setErrorMsg(null);
    setLastParsedDoc(null);
    setLastPaymentSummary(null);
    setTesseractProgress(null);

    const lower = file.name.toLowerCase();
    const isImage =
      file.type.startsWith('image/') ||
      /\.(png|jpe?g|webp|bmp|tiff?)$/.test(lower);
    const isPdf = lower.endsWith('.pdf') || file.type === 'application/pdf';
    const isWord =
      lower.endsWith('.docx') ||
      file.type.includes('wordprocessingml') ||
      file.type.includes('msword');
    const isExcel =
      lower.endsWith('.xlsx') ||
      lower.endsWith('.xls') ||
      lower.endsWith('.csv') ||
      file.type.includes('spreadsheet') ||
      file.type.includes('excel');

    if (!isImage && !isPdf && !isWord && !isExcel) {
      setErrorMsg(
        tr(
          lang,
          'Format non pris en charge. Importez une image (JPG, PNG, WEBP), PDF, Excel (XLSX/XLS/CSV) ou Word (DOCX).',
          'صيغة الملف غير مدعومة. يرجى استيراد صورة (JPG, PNG, WEBP) أو PDF أو Excel أو Word.',
          'Unsupported format. Upload an image (JPG, PNG, WEBP), PDF, Excel (XLSX/XLS/CSV), or Word (DOCX) file.'
        )
      );
      return;
    }

    try {
      // Branch 1: Images -> Primary Vision OCR + non-blocking Comparative Tesseract 5 + Vault Archive
      if (isImage) {
        const useFallbackOnly = fallbackOnlyMode || !aiEnabled;

        if (useFallbackOnly) {
          setStageMessage(
            `${tr(lang, 'Exécution OCR local Tesseract 5', 'تشغيل التعرف الضوئي المحلي Tesseract 5', 'Running local Tesseract 5 OCR')} (${ocrLangPack})...`
          );
          const tessResult = await runTesseractOCR(
            file,
            ocrLangPack,
            (p) => {
              if (activeRunIdRef.current === runId) setTesseractProgress(p);
            },
            18000
          );
          if (activeRunIdRef.current !== runId) return;
          setTesseractProgress(null);

          setStageMessage(
            tr(
              lang,
              'Archivage pièce justificative & vérification Python SCF/DGI...',
              'أرشفة الوثيقة الثبوتية والتحقق من قواعد SCF/DGI...',
              'Archiving supporting document & running Python SCF/DGI checks...'
            )
          );
          const fallbackEntries = parseMultiLineOcrTextFallback(tessResult.text, file.name);
          const storedDoc = await storeJustifyingDocument(file, {
            fileName: file.name,
            mimeType: file.type || 'image/jpeg',
            sourceType: 'ocr',
            extractedText: tessResult.text,
            documentMetadata: fallbackEntries[0]?.documentMetadata || null,
          });
          if (activeRunIdRef.current !== runId) return;

          const linkedFallback = fallbackEntries.map((entry) => ({
            ...entry,
            documentId: storedDoc.id,
            documentUrl: storedDoc.fileUrl,
            ocrComparison: {
              primaryEngine: 'Tesseract 5 (Mode Secours)',
              primaryText: tessResult.text,
              fallbackEngine: 'Tesseract 5',
              fallbackText: tessResult.text,
              fallbackConfidence: tessResult.confidence,
              similarityPercent: 100,
            },
          }));
          const validations = await verifyEntriesWithPython(linkedFallback, fiscalYear);
          if (activeRunIdRef.current !== runId) return;

          const validatedFallback = linkedFallback.map((entry, idx) => ({
            ...entry,
            validation: validations[idx] || undefined,
          }));
          summarizePayments(validatedFallback, storedDoc.documentMetadata);
          onEntriesExtracted(validatedFallback, storedDoc);
          setStageMessage(null);
          return;
        }

        // Primary mode: run Vision OCR + comparative Tesseract in parallel without ever letting Tesseract block Vision OCR
        setStageMessage(
          tr(
            lang,
            'Analyse Vision OCR, archivage SHA-256 & validation Python...',
            'تحليل الرؤية OCR والأرشفة SHA-256 والتحقق المحاسبي...',
            'Vision OCR analysis, SHA-256 archiving & Python validation...'
          )
        );
        const imagePayload = await prepareImageBase64ForOcr(file);
        if (activeRunIdRef.current !== runId) return;

        const tessPromise = enableComparativeOcr
          ? runTesseractOCR(
              file,
              ocrLangPack,
              (p) => {
                if (activeRunIdRef.current === runId) setTesseractProgress(p);
              },
              12000
            ).catch(() => null)
          : Promise.resolve(null);

        const analysisPromise = analyzeAccountingInput(imagePayload, {
          isMedia: true,
          sourceType: 'ocr',
          fiscalYear,
          signal: controller.signal,
        });

        // Wait for Vision OCR first; give comparative Tesseract up to 1.5s extra if still running
        const analysis = await analysisPromise;
        if (activeRunIdRef.current !== runId) return;

        const tessResult = await Promise.race([
          tessPromise,
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
        ]);
        if (activeRunIdRef.current !== runId) return;
        setTesseractProgress(null);

        const storedDoc = await storeJustifyingDocument(file, {
          fileName: file.name,
          mimeType: file.type || 'image/jpeg',
          sourceType: 'ocr',
          extractedText: analysis.extractedText,
          documentMetadata: analysis.documentMetadata || null,
        });
        if (activeRunIdRef.current !== runId) return;

        const enriched = analysis.entries.map((entry) => ({
          ...entry,
          documentId: storedDoc.id,
          documentUrl: storedDoc.fileUrl,
          ocrComparison: tessResult
            ? {
                primaryEngine: 'Vision OCR Principal',
                primaryText: analysis.extractedText,
                fallbackEngine: `Tesseract 5 (${ocrLangPack})`,
                fallbackText: tessResult.text,
                fallbackConfidence: tessResult.confidence,
                similarityPercent: computeTextSimilarity(
                  analysis.extractedText,
                  tessResult.text
                ),
              }
            : undefined,
        }));

        summarizePayments(enriched, storedDoc.documentMetadata);
        summarizePayments(enriched, storedDoc.documentMetadata);
        onEntriesExtracted(enriched, storedDoc);
        if (enriched.length === 0) {
          setErrorMsg(
            tr(
              lang,
              "Document archivé dans le coffre, mais aucune écriture comptable n'a été détectée automatiquement.",
              'تمت أرشفة الوثيقة في الخزينة، لكن لم يتم استخراج أي قيد محاسبي تلقائياً.',
              'Document archived in the vault, but no journal entries were automatically detected.'
            )
          );
        }
        setStageMessage(null);
        return;
      }

      // Branch 2: PDF / Excel / Word -> Structural Parser -> Analysis -> Store in Vault -> Python Rules
      setStageMessage(
        `${tr(lang, 'Extraction structurée', 'الاستخراج المهيكل للبيانات', 'Structured extraction')} (${isPdf ? 'PDF' : isWord ? 'Word' : 'Excel'})...`
      );
      const parsedDoc = await parseDocumentFile(file, controller.signal);
      if (activeRunIdRef.current !== runId) return;
      setLastParsedDoc(parsedDoc);

      const sourceType: SourceType = isPdf ? 'pdf' : isWord ? 'word' : 'excel';
      const defaultMime = isPdf
        ? 'application/pdf'
        : isWord
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

      if (!aiEnabled) {
        setStageMessage(
          tr(
            lang,
            'Archivage pièce & génération secours multi-lignes depuis le document...',
            'أرشفة الوثيقة واستخراج القيود الاحتياطية متعددة الأسطر...',
            'Archiving document & generating multi-line fallback entries...'
          )
        );
        const fallbackEntries = parseMultiLineOcrTextFallback(parsedDoc.markdown, file.name).map(
          (entry) => ({
            ...entry,
            sourceType,
            parsedMarkdown: parsedDoc.markdown,
          })
        );
        const storedDoc = await storeJustifyingDocument(file, {
          fileName: file.name,
          mimeType: file.type || defaultMime,
          sourceType,
          parsedMarkdown: parsedDoc.markdown,
          documentMetadata: fallbackEntries[0]?.documentMetadata || null,
        });
        if (activeRunIdRef.current !== runId) return;

        const linkedFallback = fallbackEntries.map((entry) => ({
          ...entry,
          documentId: storedDoc.id,
          documentUrl: storedDoc.fileUrl,
        }));
        const validations = await verifyEntriesWithPython(linkedFallback, fiscalYear);
        if (activeRunIdRef.current !== runId) return;

        const validatedFallback = linkedFallback.map((entry, idx) => ({
          ...entry,
          validation: validations[idx] || undefined,
        }));
        summarizePayments(validatedFallback, storedDoc.documentMetadata);
        onEntriesExtracted(validatedFallback, storedDoc);
        setStageMessage(null);
        return;
      }

      setStageMessage(
        tr(
          lang,
          'Compréhension SCF, archivage SHA-256 & vérification Python DGI...',
          'التحليل المحاسبي SCF والأرشفة SHA-256 والتحقق الضريبي...',
          'SCF classification, SHA-256 archiving & Python DGI verification...'
        )
      );

      let analysis;
      if (isPdf && parsedDoc.needsVisionOCR) {
        const base64Data = await fileToBase64(file);
        if (activeRunIdRef.current !== runId) return;
        analysis = await analyzeAccountingInput(
          { data: base64Data, mimeType: 'application/pdf' },
          {
            isMedia: true,
            sourceType: 'pdf',
            structuredMarkdown: parsedDoc.markdown,
            fiscalYear,
            signal: controller.signal,
          }
        );
      } else {
        analysis = await analyzeAccountingInput(parsedDoc.markdown, {
          isMedia: false,
          sourceType,
          structuredMarkdown: parsedDoc.markdown,
          fiscalYear,
          signal: controller.signal,
        });
      }
      if (activeRunIdRef.current !== runId) return;

      const storedDoc = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || defaultMime,
        sourceType,
        extractedText: analysis.extractedText,
        parsedMarkdown: parsedDoc.markdown,
        documentMetadata: analysis.documentMetadata || null,
      });
      if (activeRunIdRef.current !== runId) return;

      const linkedEntries = analysis.entries.map((entry) => ({
        ...entry,
        documentId: storedDoc.id,
        documentUrl: storedDoc.fileUrl,
      }));

      summarizePayments(linkedEntries, storedDoc.documentMetadata);
      summarizePayments(linkedEntries, storedDoc.documentMetadata);
      onEntriesExtracted(linkedEntries, storedDoc);
      if (linkedEntries.length === 0) {
        setErrorMsg(
          tr(
            lang,
            'Document archivé dans le coffre, mais aucune écriture comptable détectée.',
            'تمت أرشفة الوثيقة في الخزينة، لكن لم يتم رصد أي قيد محاسبي.',
            'Document archived in the vault, but no journal entries were detected.'
          )
        );
      }
      setStageMessage(null);
    } catch (err: any) {
      if (activeRunIdRef.current !== runId) return;
      setErrorMsg(
        err.message ||
          tr(
            lang,
            'Erreur lors du traitement du document.',
            'حدث خطأ أثناء معالجة الوثيقة.',
            'Error while processing the document.'
          )
      );
      setStageMessage(null);
      setTesseractProgress(null);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  };

  return (
    <div className={`space-y-5 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
        <div className="flex flex-wrap items-center gap-5">
          <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700">
            <input
              type="checkbox"
              checked={enableComparativeOcr}
              onChange={(e) => setEnableComparativeOcr(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            {tr(
              lang,
              'OCR comparatif Tesseract 5 (images)',
              'التعرف الضوئي المقارن Tesseract 5 (للصور)',
              'Comparative Tesseract 5 OCR (images)'
            )}
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700">
            <input
              type="checkbox"
              checked={fallbackOnlyMode}
              onChange={(e) => setFallbackOnlyMode(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            {tr(
              lang,
              'Mode secours Tesseract seul',
              'وضع الطوارئ المحلي (Tesseract فقط)',
              'Tesseract-only fallback mode'
            )}
          </label>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-500 font-medium">
            {tr(lang, 'Langue Tesseract :', 'لغة Tesseract :', 'Tesseract language:')}
          </span>
          <select
            value={ocrLangPack}
            onChange={(e) => setOcrLangPack(e.target.value as any)}
            className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-600"
          >
            <option value="fra+eng">
              {tr(lang, 'Français + Anglais', 'الفرنسية + الإنجليزية', 'French + English')}
            </option>
            <option value="ara+fra+eng">
              {tr(lang, 'Arabe + Français + Anglais', 'العربية + الفرنسية + الإنجليزية', 'Arabic + French + English')}
            </option>
          </select>
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f && !stageMessage) handleFile(f);
        }}
        onClick={() => !stageMessage && fileInputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
          stageMessage ? 'cursor-default' : 'cursor-pointer'
        } ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/60'
            : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/50'
        }`}
      >
        <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4">
          {stageMessage ? (
            <Loader2 className="w-6 h-6 animate-spin" />
          ) : (
            <Upload className="w-6 h-6" />
          )}
        </div>

        <h3 className="text-base font-semibold text-slate-900">
          {stageMessage ||
            tr(
              lang,
              'Importer et archiver une pièce justificative',
              'استيراد وأرشفة وثيقة ثبوتية',
              'Upload and archive a supporting document'
            )}
        </h3>
        <p className="text-xs text-slate-500 mt-1.5 max-w-lg mx-auto">
          {tesseractProgress !== null
            ? `Tesseract 5 OCR : ${tesseractProgress}%`
            : tr(
                lang,
                'Chaque fichier importé est archivé automatiquement avec empreinte SHA-256 pour justifier et vérifier les écritures ultérieurement.',
                'يُحفظ كل ملف مستورد تلقائياً ببصمة SHA-256 لتبرير ومراجعة القيود المحاسبية لاحقاً.',
                'Every uploaded file is automatically archived with a SHA-256 digest to substantiate and audit entries.'
              )}
        </p>

        {stageMessage && (
          <div className="mt-4">
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              {tr(lang, 'Annuler le traitement', 'إلغاء المعالجة', 'Cancel processing')}
            </button>
          </div>
        )}

        <div className="flex flex-wrap justify-center gap-6 mt-5 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-slate-400" />
            {tr(lang, 'Images + Tesseract 5', 'صور + Tesseract 5', 'Images + Tesseract 5')}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-slate-400" /> PDF & Word (.docx)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <FileSpreadsheet className="w-3.5 h-3.5 text-slate-400" /> Excel (.xlsx / .csv)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-slate-400" />
            {tr(lang, 'Archivage SHA-256 & Python SCF', 'أرشفة SHA-256 ومحرك SCF', 'SHA-256 Vault & Python SCF')}
          </span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {lastParsedDoc && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-700 font-medium">
            <ScanText className="w-4 h-4 text-indigo-600" />
            <span>{lastParsedDoc.fileName}</span>
            <span aria-hidden="true">·</span>
            <span>
              {tr(lang, 'Format :', 'الصيغة:', 'Format:')} {lastParsedDoc.format.toUpperCase()}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {lastParsedDoc.pages} {tr(lang, 'page(s)', 'صفحة', 'page(s)')}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {lastParsedDoc.tablesDetected} {tr(lang, 'tableau(x)', 'جدول', 'table(s)')}
            </span>
          </div>
          <span className="text-slate-500 tabular-nums">
            {lastParsedDoc.charCount.toLocaleString()}{' '}
            {tr(lang, 'caractères extraits', 'حرف مستخرج', 'characters extracted')}
          </span>
        </div>
      )}

      {lastPaymentSummary && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-700">
            <span className="font-semibold text-slate-900">
              {tr(lang, 'Détection Paiement :', 'رصد الدفع:', 'Payment Detection:')}
            </span>
            {lastPaymentSummary.methods.length > 0 && (
              <span>
                {lastPaymentSummary.methods.map((m) => getPaymentMethodLabel(m, lang)).join(', ')}
              </span>
            )}
            {lastPaymentSummary.references.length > 0 && (
              <span className="font-mono font-semibold text-indigo-700 tabular-nums">
                {tr(lang, 'Réf.', 'المرجع', 'Ref.')}: {lastPaymentSummary.references.join(' · ')}
              </span>
            )}
          </div>
          {lastPaymentSummary.account47Count > 0 && (
            <span className="text-amber-800 font-semibold">
              {tr(
                lang,
                `${lastPaymentSummary.account47Count} mouvement(s) orienté(s) vers le Compte 47 (en attente de facture vérifiée).`,
                `تم توجيه ${lastPaymentSummary.account47Count} حركة(حركات) إلى حساب الانتظار 47 (في انتظار التحقق من الفاتورة).`,
                `${lastPaymentSummary.account47Count} movement(s) routed to Account 47 (awaiting verified invoice).`
              )}
            </span>
          )}
        </div>
      )}

      {lastPaymentSummary && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-700">
            <span className="font-semibold text-slate-900">
              {tr(lang, 'Détection Paiement :', 'رصد الدفع:', 'Payment Detection:')}
            </span>
            {lastPaymentSummary.methods.length > 0 && (
              <span>
                {lastPaymentSummary.methods.map((m) => getPaymentMethodLabel(m, lang)).join(', ')}
              </span>
            )}
            {lastPaymentSummary.references.length > 0 && (
              <span className="font-mono font-semibold text-indigo-700 tabular-nums">
                {tr(lang, 'Réf.', 'المرجع', 'Ref.')}: {lastPaymentSummary.references.join(' · ')}
              </span>
            )}
          </div>
          {lastPaymentSummary.account47Count > 0 && (
            <span className="text-amber-800 font-semibold">
              {tr(
                lang,
                `${lastPaymentSummary.account47Count} mouvement(s) orienté(s) vers le Compte 47 (en attente de facture vérifiée).`,
                `تم توجيه ${lastPaymentSummary.account47Count} حركة(حركات) إلى حساب الانتظار 47 (في انتظار التحقق من الفاتورة).`,
                `${lastPaymentSummary.account47Count} movement(s) routed to Account 47 (awaiting verified invoice).`
              )}
            </span>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3">
          {errorMsg}
        </div>
      )}
    </div>
  );
};
