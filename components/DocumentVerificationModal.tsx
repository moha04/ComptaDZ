import React, { useEffect, useRef, useState } from 'react';
import {
  DocumentIntegrityResult,
  DocumentVerificationStatus,
  JournalEntry,
  Language,
  StoredDocument,
} from '../types';
import {
  storeJustifyingDocument,
  updateDocumentVerification,
  verifyDocumentIntegrity,
} from '../services/documentVaultService';
import { verifyEntriesWithPython } from '../services/geminiService';
import { downloadAuthenticatedFile, fetchAuthenticatedBlobUrl } from '../services/apiClient';
import { getDocStatusLabel, tr } from '../utils/i18n';
import {
  getPaymentMethodLabel,
  isAccount47Code,
  isDocumentBankStatement,
} from '../utils/paymentJustificationEngine';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';

interface Props {
  document?: StoredDocument;
  entry?: JournalEntry;
  linkedEntries?: JournalEntry[];
  fiscalYear: string;
  username: string;
  lang?: Language;
  onClose: () => void;
  onDocumentUpdated: (doc: StoredDocument) => void;
  onEntryUpdated: (entry: JournalEntry) => void;
  onConfirmRegularize47?: (entry: JournalEntry, doc: StoredDocument) => void;
}

export const DocumentVerificationModal: React.FC<Props> = ({
  document,
  entry,
  linkedEntries,
  fiscalYear,
  username,
  lang = 'fr' as Language,
  onClose,
  onDocumentUpdated,
  onEntryUpdated,
  onConfirmRegularize47,
}) => {
  const allLinkedEntries = linkedEntries && linkedEntries.length > 0 ? linkedEntries : entry ? [entry] : [];
  const [selectedEntryId, setSelectedEntryId] = useState<string | undefined>(
    entry?.id || allLinkedEntries[0]?.id
  );
  const activeEntry =
    allLinkedEntries.find((e) => e.id === selectedEntryId) || entry || allLinkedEntries[0];

  const [integrity, setIntegrity] = useState<DocumentIntegrityResult | null>(null);
  const [isCheckingIntegrity, setIsCheckingIntegrity] = useState(false);
  const [isCheckingRules, setIsCheckingRules] = useState(false);
  const [isSavingStatus, setIsSavingStatus] = useState(false);
  const [isAttaching, setIsAttaching] = useState(false);
  const [note, setNote] = useState(document?.verificationNote || '');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const attachInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNote(document?.verificationNote || '');
    setIntegrity(null);
    setErrorMsg(null);
    setSelectedEntryId(entry?.id || allLinkedEntries[0]?.id);
  }, [document?.id, entry?.id]);

  const isImage = document?.mimeType?.startsWith('image/');
  const isPdf = document?.mimeType === 'application/pdf' || document?.fileName?.toLowerCase().endsWith('.pdf');
  const isAudio = document?.mimeType?.startsWith('audio/');

  useEffect(() => {
    let active = true;
    let revokeCurrent: (() => void) | null = null;
    setPreviewBlobUrl(null);

    if (!document?.fileUrl || (!isImage && !isPdf && !isAudio)) {
      setIsLoadingPreview(false);
      return;
    }

    setIsLoadingPreview(true);
    fetchAuthenticatedBlobUrl(document.fileUrl)
      .then(({ blobUrl, revoke }) => {
        if (!active) {
          revoke();
          return;
        }
        revokeCurrent = revoke;
        setPreviewBlobUrl(blobUrl);
      })
      .catch(() => {
        if (active) setPreviewBlobUrl(null);
      })
      .finally(() => {
        if (active) setIsLoadingPreview(false);
      });

    return () => {
      active = false;
      if (revokeCurrent) revokeCurrent();
    };
  }, [document?.id, document?.fileUrl, isImage, isPdf, isAudio]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCheckIntegrity = async () => {
    if (!document) return;
    setIsCheckingIntegrity(true);
    setErrorMsg(null);
    try {
      const res = await verifyDocumentIntegrity(document.id);
      setIntegrity(res);
    } catch (err: any) {
      setErrorMsg(
        err.message || tr(lang, 'Erreur lors du contrôle SHA-256.', 'حدث خطأ أثناء التحقق من بصمة SHA-256.', 'Error during SHA-256 integrity check.')
      );
    } finally {
      setIsCheckingIntegrity(false);
    }
  };

  const handleVerifyDecision = async (status: DocumentVerificationStatus) => {
    if (!document) return;
    setIsSavingStatus(true);
    setErrorMsg(null);
    try {
      const updated = await updateDocumentVerification(document.id, {
        verificationStatus: status,
        verifiedBy: username,
        verificationNote: note,
      });
      onDocumentUpdated(updated);
    } catch (err: any) {
      setErrorMsg(
        err.message || tr(lang, 'Erreur lors de la mise à jour du statut.', 'خطأ أثناء تحديث الحالة.', 'Error updating document status.')
      );
    } finally {
      setIsSavingStatus(false);
    }
  };

  const handleReverifyEntryRules = async () => {
    if (!activeEntry) return;
    setIsCheckingRules(true);
    setErrorMsg(null);
    try {
      const [report] = await verifyEntriesWithPython([activeEntry], fiscalYear);
      if (report) {
        onEntryUpdated({ ...activeEntry, validation: report });
      }
    } catch (err: any) {
      setErrorMsg(
        err.message || tr(lang, 'Erreur moteur Python SCF/DGI.', 'خطأ في محرك القواعد المحاسبية SCF/DGI.', 'Python SCF/DGI rules engine error.')
      );
    } finally {
      setIsCheckingRules(false);
    }
  };

  const handleAttachFileToEntry = async (file: File) => {
    if (!activeEntry) return;
    setIsAttaching(true);
    setErrorMsg(null);
    try {
      const stored = await storeJustifyingDocument(file, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sourceType: activeEntry.sourceType,
        extractedText: activeEntry.ocrComparison?.primaryText || '',
        parsedMarkdown: activeEntry.parsedMarkdown || '',
        documentMetadata: activeEntry.documentMetadata || null,
      });
      onDocumentUpdated(stored);
      onEntryUpdated({
        ...activeEntry,
        documentId: stored.id,
        documentUrl: stored.fileUrl,
      });
    } catch (err: any) {
      setErrorMsg(
        err.message || tr(lang, "Impossible d'attacher la pièce justificative.", 'تعذر إرفاق الوثيقة الثبوتية.', 'Unable to attach supporting document.')
      );
    } finally {
      setIsAttaching(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 lg:p-8"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              {tr(
                lang,
                'Vérification de Pièce Justificative & Écriture Comptable',
                'التحقق من الوثيقة الثبوتية والقيد المحاسبي',
                'Supporting Document & Journal Entry Verification'
              )}
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {document
                ? document.fileName
                : tr(lang, 'Aucune pièce attachée', 'لا توجد وثيقة مرفقة', 'No document attached')}
              {activeEntry ? ` · ${activeEntry.date} · ${activeEntry.description}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {document && (
              <button
                type="button"
                onClick={() =>
                  downloadAuthenticatedFile(document.fileUrl, document.fileName).catch((err) =>
                    setErrorMsg(err?.message || 'Erreur de téléchargement.')
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {tr(lang, 'Télécharger', 'تحميل', 'Download')}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors"
              aria-label={tr(lang, 'Fermer', 'إغلاق', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Split-Pane Content */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Pane: Stored Document Viewer */}
          <div className="flex flex-col min-h-0 bg-slate-100/70 p-4 overflow-auto">
            {!document ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 border-2 border-dashed border-slate-300 rounded-xl bg-white">
                <FileText className="w-10 h-10 text-slate-300 mb-3" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {tr(lang, 'Aucune pièce justificative liée', 'لا توجد وثيقة ثبوتية مرتبطة', 'No supporting document linked')}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm">
                  {tr(
                    lang,
                    'Conformément au SCF algérien, chaque écriture doit être appuyée par une pièce justificative conservée. Importez une facture, PDF, Excel, Word ou audio pour justifier cette écriture.',
                    'طبقاً للنظام المحاسبي المالي الجزائري، يجب تبرير كل قيد محاسبي بوثيقة ثبوتية محفوظة. استورد فاتورة أو PDF أو Excel أو Word أو تسجيلاً صوتياً.',
                    'Under Algerian SCF rules, every journal entry must be supported by an archived source document. Upload an invoice, PDF, Excel, Word, or audio file.'
                  )}
                </p>
                {activeEntry && (
                  <>
                    <button
                      type="button"
                      disabled={isAttaching}
                      onClick={() => attachInputRef.current?.click()}
                      className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {isAttaching ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {tr(lang, 'Joindre et archiver un justificatif', 'إرفاق وأرشفة وثيقة ثبوتية', 'Attach & Archive Document')}
                    </button>
                    <input
                      ref={attachInputRef}
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleAttachFileToEntry(f);
                        e.target.value = '';
                      }}
                    />
                  </>
                )}
              </div>
            ) : isImage ? (
              <div className="flex-1 flex items-center justify-center bg-white border border-slate-200 rounded-xl p-4 overflow-auto">
                {isLoadingPreview || !previewBlobUrl ? (
                  <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
                ) : (
                  <img
                    src={previewBlobUrl}
                    alt={document.fileName}
                    className="max-w-full max-h-full object-contain rounded"
                  />
                )}
              </div>
            ) : isPdf ? (
              isLoadingPreview || !previewBlobUrl ? (
                <div className="flex-1 flex items-center justify-center bg-white border border-slate-200 rounded-xl min-h-[400px]">
                  <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
                </div>
              ) : (
                <iframe
                  src={previewBlobUrl}
                  title={document.fileName}
                  className="w-full flex-1 min-h-[400px] bg-white border border-slate-200 rounded-xl"
                />
              )
            ) : isAudio ? (
              <div className="flex-1 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-center space-y-4">
                <p className="text-xs font-semibold text-slate-700">
                  {tr(lang, 'Enregistrement audio archivé', 'تسجيل صوتي مؤرشف', 'Archived Audio Recording')}
                </p>
                {previewBlobUrl ? (
                  <audio controls src={previewBlobUrl} className="w-full" />
                ) : (
                  <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
                )}
                {document.extractedText && (
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-slate-500">
                      {tr(lang, 'Transcription :', 'النص المفرغ:', 'Transcript:')}
                    </span>
                    <pre className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 whitespace-pre-wrap">
                      {document.extractedText}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex-1 bg-white border border-slate-200 rounded-xl p-5 overflow-auto space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <span className="text-xs font-semibold text-slate-800">{document.fileName}</span>
                  <span className="text-xs text-slate-500 font-mono">
                    {(document.sizeBytes / 1024).toFixed(1)} {tr(lang, 'Ko', 'ك.ب', 'KB')}
                  </span>
                </div>
                <pre className="text-xs font-mono text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {document.parsedMarkdown ||
                    document.extractedText ||
                    tr(
                      lang,
                      'Aperçu texte indisponible. Utilisez le bouton Télécharger pour ouvrir le fichier original.',
                      'المعاينة النصية غير متوفرة. استخدم زر التحميل لفتح الملف الأصلي.',
                      'Text preview unavailable. Use the Download button to open the original file.'
                    )}
                </pre>
              </div>
            )}
          </div>

          {/* Right Pane: Cryptographic Integrity, Entry Lines & Verification Controls */}
          <div className="flex flex-col min-h-0 overflow-y-auto p-6 space-y-6 bg-white">
            {errorMsg && (
              <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3">
                {errorMsg}
              </div>
            )}

            {/* Document Metadata & SHA-256 Integrity */}
            {document && (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                    {tr(lang, 'Intégrité & Traçabilité Archive', 'سلامة الأرشيف وقابلية التتبع', 'Archive Integrity & Traceability')}
                  </h3>
                  <button
                    type="button"
                    onClick={handleCheckIntegrity}
                    disabled={isCheckingIntegrity}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    {isCheckingIntegrity ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                    )}
                    {tr(lang, 'Contrôler SHA-256', 'التحقق من SHA-256', 'Verify SHA-256')}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                  <div>
                    <span className="text-slate-500 block">
                      {tr(lang, 'Statut vérification', 'حالة التحقق', 'Verification Status')}
                    </span>
                    <span
                      className={`font-semibold ${
                        document.verificationStatus === 'verified'
                          ? 'text-emerald-700'
                          : document.verificationStatus === 'flagged'
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {getDocStatusLabel(document.verificationStatus, lang)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">
                      {tr(lang, 'Archivé le', 'تاريخ الأرشفة', 'Archived on')}
                    </span>
                    <span className="font-mono text-slate-900">
                      {new Date(document.uploadedAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500 block">
                      {tr(lang, 'Empreinte SHA-256', 'بصمة SHA-256', 'SHA-256 Digest')}
                    </span>
                    <span className="font-mono text-[11px] text-slate-700 break-all">
                      {document.sha256}
                    </span>
                  </div>
                </div>

                {integrity && (
                  <div
                    className={`flex items-center gap-2 text-xs font-medium px-3.5 py-2.5 rounded-lg border ${
                      integrity.intact
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {integrity.intact ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {integrity.intact
                        ? `${tr(lang, 'Fichier intact sur disque (SHA-256 vérifié à', 'الملف سليم على القرص (تم التحقق في', 'File intact on disk (SHA-256 verified at')} ${new Date(
                            integrity.checkedAt
                          ).toLocaleTimeString()}).`
                        : tr(
                            lang,
                            'Alerte : le fichier sur disque est manquant ou son empreinte SHA-256 diffère !',
                            'تنبيه: الملف مفقود على القرص أو بصمته SHA-256 متغيرة!',
                            'Alert: file is missing on disk or its SHA-256 digest does not match!'
                          )}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Linked Journal Entry (supports 1 or multiple entries justified by this document) */}
            {activeEntry ? (
              <div className="space-y-3 pb-5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                    {allLinkedEntries.length > 1
                      ? `${tr(lang, 'Écritures Justifiées', 'القيود المبررة', 'Substantiated Entries')} (${allLinkedEntries.length})`
                      : tr(lang, 'Écriture Comptable Justifiée', 'القيد المحاسبي المبرر', 'Substantiated Journal Entry')}
                  </h3>
                  <button
                    type="button"
                    onClick={handleReverifyEntryRules}
                    disabled={isCheckingRules}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isCheckingRules ? 'animate-spin' : ''}`} />
                    {tr(lang, 'Re-vérifier SCF (Python)', 'إعادة التدقيق SCF (Python)', 'Re-verify SCF (Python)')}
                  </button>
                </div>

                {allLinkedEntries.length > 1 && (
                  <div className="flex flex-wrap gap-1.5">
                    {allLinkedEntries.map((item, idx) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedEntryId(item.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                          activeEntry.id === item.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        #{idx + 1} · {item.date} · {item.description.slice(0, 24)}
                      </button>
                    ))}
                  </div>
                )}

                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className={`w-full text-xs ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2">{tr(lang, 'Compte', 'الحساب', 'Account')}</th>
                        <th className="px-3 py-2">{tr(lang, 'Intitulé', 'التسمية', 'Label')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Débit', 'مدين', 'Debit')}</th>
                        <th className="px-3 py-2 text-right">{tr(lang, 'Crédit', 'دائن', 'Credit')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeEntry.lines.map((line) => (
                        <tr key={line.id}>
                          <td className="px-3 py-2 font-mono font-semibold text-indigo-700">
                            {line.accountCode}
                          </td>
                          <td className="px-3 py-2 text-slate-800">{line.accountName}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {Number(line.debit || 0).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {Number(line.credit || 0).toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                            })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(activeEntry.paymentMethod || activeEntry.paymentReference) && (
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <span className="font-semibold">
                      {tr(lang, 'Paiement :', 'الدفع:', 'Payment:')} {getPaymentMethodLabel(activeEntry.paymentMethod, lang)}
                    </span>
                    {activeEntry.paymentReference && (
                      <span className="font-mono tabular-nums text-indigo-700 font-semibold">
                        {tr(lang, 'Réf.', 'المرجع', 'Ref.')}: {activeEntry.paymentReference}
                      </span>
                    )}
                  </div>
                )}

                {activeEntry.lines.some((l) => isAccount47Code(l.accountCode)) &&
                  activeEntry.suspenseStatus !== 'regularized_47' &&
                  document &&
                  !isDocumentBankStatement(document, activeEntry) &&
                  onConfirmRegularize47 && (
                    <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-indigo-900 font-medium">
                        {tr(
                          lang,
                          'Écriture en Compte 47 prête à être régularisée avec cette pièce.',
                          'القيد في حساب 47 جاهز للتسوية باستخدام هذه الوثيقة.',
                          'Account 47 entry ready for regularization with this document.'
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={isSavingStatus}
                        onClick={async () => {
                          let verifiedDoc = document;
                          if (document.verificationStatus !== 'verified') {
                            setIsSavingStatus(true);
                            try {
                              verifiedDoc = await updateDocumentVerification(document.id, {
                                verificationStatus: 'verified',
                                verifiedBy: username,
                                verificationNote: note || 'Vérifié lors de la régularisation Compte 47',
                              });
                              onDocumentUpdated(verifiedDoc);
                            } finally {
                              setIsSavingStatus(false);
                            }
                          }
                          onConfirmRegularize47(activeEntry, verifiedDoc);
                        }}
                        className="px-3 py-1.5 font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md transition-colors whitespace-nowrap"
                      >
                        {tr(lang, 'Valider & Solder Compte 47', 'اعتماد وتسوية حساب 47', 'Verify & Clear Account 47')}
                      </button>
                    </div>
                  )}

                {(activeEntry.paymentMethod || activeEntry.paymentReference) && (
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <span className="font-semibold">
                      {tr(lang, 'Paiement :', 'الدفع:', 'Payment:')} {getPaymentMethodLabel(activeEntry.paymentMethod, lang)}
                    </span>
                    {activeEntry.paymentReference && (
                      <span className="font-mono tabular-nums text-indigo-700 font-semibold">
                        {tr(lang, 'Réf.', 'المرجع', 'Ref.')}: {activeEntry.paymentReference}
                      </span>
                    )}
                  </div>
                )}

                {activeEntry.lines.some((l) => isAccount47Code(l.accountCode)) &&
                  activeEntry.suspenseStatus !== 'regularized_47' &&
                  document &&
                  !isDocumentBankStatement(document, activeEntry) &&
                  onConfirmRegularize47 && (
                    <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-indigo-900 font-medium">
                        {tr(
                          lang,
                          'Écriture en Compte 47 prête à être régularisée avec cette pièce.',
                          'القيد في حساب 47 جاهز للتسوية باستخدام هذه الوثيقة.',
                          'Account 47 entry ready for regularization with this document.'
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={isSavingStatus}
                        onClick={async () => {
                          let verifiedDoc = document;
                          if (document.verificationStatus !== 'verified') {
                            setIsSavingStatus(true);
                            try {
                              verifiedDoc = await updateDocumentVerification(document.id, {
                                verificationStatus: 'verified',
                                verifiedBy: username,
                                verificationNote: note || 'Vérifié lors de la régularisation Compte 47',
                              });
                              onDocumentUpdated(verifiedDoc);
                            } finally {
                              setIsSavingStatus(false);
                            }
                          }
                          onConfirmRegularize47(activeEntry, verifiedDoc);
                        }}
                        className="px-3 py-1.5 font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md transition-colors whitespace-nowrap"
                      >
                        {tr(lang, 'Valider & Solder Compte 47', 'اعتماد وتسوية حساب 47', 'Verify & Clear Account 47')}
                      </button>
                    </div>
                  )}

                {activeEntry.validation && (
                  <div className="text-xs space-y-1.5">
                    {activeEntry.validation.errors.map((e, i) => (
                      <div key={i} className="text-rose-700 bg-rose-50 px-3 py-2 rounded border border-rose-200">
                        {tr(lang, 'Erreur :', 'خطأ:', 'Error:')} {e.message}
                      </div>
                    ))}
                    {activeEntry.validation.warnings.map((w, i) => (
                      <div key={i} className="text-amber-800 bg-amber-50 px-3 py-2 rounded border border-amber-200">
                        {tr(lang, 'Alerte :', 'تنبيه:', 'Warning:')} {w.message}
                      </div>
                    ))}
                    {activeEntry.validation.valid && (
                      <div className="text-emerald-700 flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {tr(lang, 'Contrôle Python SCF/DGI validé', 'تمت المصادقة على القواعد SCF/DGI', 'Python SCF/DGI validation passed')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500 pb-4 border-b border-slate-200">
                {tr(
                  lang,
                  "Ce document archivé n'est pas encore lié à une écriture confirmée du Livre Journal.",
                  'هذه الوثيقة المؤرشفة غير مرتبطة بعد بأي قيد مؤكد في دفتر اليومية.',
                  'This archived document is not yet linked to a confirmed journal entry.'
                )}
              </div>
            )}

            {/* Auditor Verification Decision */}
            {document && (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
                  {tr(lang, 'Décision de Contrôle & Audit', 'قرار المراقبة والتدقيق', 'Audit & Verification Decision')}
                </h3>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={tr(
                    lang,
                    "Observation de l'auditeur / référence interne (optionnel)...",
                    'ملاحظة المدقق / المرجع الداخلي (اختياري)...',
                    'Auditor note / internal reference (optional)...'
                  )}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-900 outline-none focus:border-indigo-600"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSavingStatus}
                    onClick={() => handleVerifyDecision('verified')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <FileCheck className="w-3.5 h-3.5" />
                    {tr(lang, 'Valider la Pièce', 'المصادقة على الوثيقة', 'Approve Document')}
                  </button>
                  <button
                    type="button"
                    disabled={isSavingStatus}
                    onClick={() => handleVerifyDecision('flagged')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {tr(lang, 'Signaler Anomalie', 'التبليغ عن خلل', 'Flag Anomaly')}
                  </button>
                  <button
                    type="button"
                    disabled={isSavingStatus}
                    onClick={() => handleVerifyDecision('pending')}
                    className="px-3 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {tr(lang, 'En attente', 'قيد الانتظار', 'Pending')}
                  </button>
                </div>
                {document.verifiedAt && (
                  <p className="text-[11px] text-slate-500">
                    {tr(lang, 'Dernier contrôle par', 'آخر مراقبة بواسطة', 'Last reviewed by')}{' '}
                    <span className="font-medium">{document.verifiedBy}</span>{' '}
                    {tr(lang, 'le', 'بتاريخ', 'on')} {new Date(document.verifiedAt).toLocaleString()}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
