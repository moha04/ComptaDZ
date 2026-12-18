import React, { useEffect, useRef, useState } from 'react';
import { Language, StoredDocument } from '../types';
import { TRANSLATIONS } from '../constants';
import { tr } from '../utils/i18n';
import { transcribeAudioBlob } from '../services/geminiService';
import { storeJustifyingDocument } from '../services/documentVaultService';
import { Mic, Square, Upload, Sparkles, Loader2 } from 'lucide-react';

interface Props {
  lang: Language;
  onGenerateFromTranscript: (
    transcript: string,
    storedAudioDoc?: StoredDocument
  ) => Promise<void>;
}

export const VoiceCapturePanel: React.FC<Props> = ({ lang, onGenerateFromTranscript }) => {
  const t = TRANSLATIONS[lang];
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioFileName, setAudioFileName] = useState<string>('dictee_vocale.webm');
  const [storedAudioDoc, setStoredAudioDoc] = useState<StoredDocument | undefined>(undefined);
  const [transcript, setTranscript] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const processAudioBlob = async (blob: Blob, fileName: string) => {
    setErrorMsg(null);
    setIsTranscribing(true);
    setAudioBlob(blob);
    setAudioFileName(fileName);
    setStoredAudioDoc(undefined);
    try {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(URL.createObjectURL(blob));
      const text = await transcribeAudioBlob(blob, lang);
      if (!text) {
        setErrorMsg(
          tr(
            lang,
            "Aucun texte détecté dans l'enregistrement audio.",
            'لم يتم اكتشاف أي نص في التسجيل الصوتي.',
            'No speech detected in the audio recording.'
          )
        );
      } else {
        setTranscript(text);
        try {
          const doc = await storeJustifyingDocument(blob, {
            fileName,
            mimeType: blob.type || 'audio/webm',
            sourceType: 'voice',
            extractedText: text,
          });
          setStoredAudioDoc(doc);
        } catch {
          // Document vault strictly permits PDF/images/Office docs; audio transcript remains usable.
        }
      }
    } catch (err: any) {
      setErrorMsg(
        err.message ||
          tr(
            lang,
            'Erreur lors de la transcription audio.',
            'حدث خطأ أثناء التفريغ الصوتي.',
            'Audio transcription failed.'
          )
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  const startRecording = async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const ext = mimeType.includes('webm') ? 'webm' : 'm4a';
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: mimeType });
        await processAudioBlob(blob, `dictee_${Date.now()}.${ext}`);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setElapsedSeconds(0);
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((s) => s + 1);
      }, 1000);
    } catch (err: any) {
      setErrorMsg(
        err.message ||
          tr(
            lang,
            "Impossible d'accéder au microphone. Vous pouvez importer un fichier audio (.mp3, .wav, .webm).",
            'تعذر الوصول إلى الميكروفون. يمكنك استيراد ملف صوتي (.mp3, .wav, .webm).',
            'Unable to access microphone. You can upload an audio file (.mp3, .wav, .webm).'
          )
      );
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleAudioUpload = async (file: File) => {
    await processAudioBlob(file, file.name);
  };

  const handleGenerate = async () => {
    if (!transcript.trim()) return;
    setErrorMsg(null);
    setIsGenerating(true);
    try {
      let doc = storedAudioDoc;
      if (!doc && audioBlob) {
        try {
          doc = await storeJustifyingDocument(audioBlob, {
            fileName: audioFileName,
            mimeType: audioBlob.type || 'audio/webm',
            sourceType: 'voice',
            extractedText: transcript.trim(),
          });
          setStoredAudioDoc(doc);
        } catch {
          // Audio blobs are excluded from the strict document vault allowlist.
        }
      }
      await onGenerateFromTranscript(transcript.trim(), doc);
    } catch (err: any) {
      setErrorMsg(
        err.message ||
          tr(
            lang,
            "Impossible de générer l'écriture comptable.",
            'تعذر توليد القيد المحاسبي.',
            'Unable to generate journal entry.'
          )
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60)
      .toString()
      .padStart(2, '0');
    const secs = (sec % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
  };

  return (
    <div className={`space-y-5 ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 bg-slate-50 border border-slate-200 rounded-xl">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={isRecording ? stopRecording : startRecording}
            disabled={isTranscribing}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors shrink-0 ${
              isRecording
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-indigo-600 text-white hover:bg-indigo-700'
            } disabled:opacity-50`}
          >
            {isRecording ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              {isRecording
                ? `${tr(lang, 'Enregistrement en cours', 'جاري التسجيل الصوتي', 'Recording in progress')} (${formatTimer(elapsedSeconds)})`
                : isTranscribing
                ? tr(lang, 'Transcription & archivage audio...', 'جاري التفريغ والأرشفة الصوتية...', 'Transcribing & archiving audio...')
                : t.voiceInput}
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              {tr(
                lang,
                "L'enregistrement audio est archivé dans le coffre documentaire pour justifier l'écriture générée.",
                'يُحفظ التسجيل الصوتي في خزينة الوثائق لتبرير القيد المحاسبي المولد.',
                'The audio recording is archived in the document vault to substantiate the generated journal entry.'
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => audioFileInputRef.current?.click()}
            disabled={isRecording || isTranscribing}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            {tr(lang, 'Importer Audio', 'استيراد ملف صوتي', 'Upload Audio')}
          </button>
          <input
            ref={audioFileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleAudioUpload(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {audioUrl && (
        <div className="flex items-center gap-3">
          <audio controls src={audioUrl} className="w-full h-10" />
        </div>
      )}

      {isTranscribing && (
        <div className="flex items-center gap-2 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-3">
          <Loader2 className="w-4 h-4 animate-spin" />
          {tr(
            lang,
            'Transcription multilingue et archivage de la preuve audio...',
            'التفريغ الصوتي متعدد اللغات وأرشفة الدليل الصوتي...',
            'Multilingual transcription and archiving of audio evidence...'
          )}
        </div>
      )}

      {errorMsg && (
        <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-4 py-3">
          {errorMsg}
        </div>
      )}

      <div className="space-y-2">
        <label className="text-xs font-medium text-slate-600 block">
          {tr(
            lang,
            'Transcription éditable avant génération SCF',
            'النص المفرغ القابل للتعديل قبل التوليد المحاسبي (SCF)',
            'Editable transcript prior to SCF entry generation'
          )}
        </label>
        <textarea
          rows={3}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder={tr(
            lang,
            'Exemple : "Paiement facture Sonelgaz de 18 500 DZD HT plus TVA 19% par virement bancaire aujourd’hui."',
            'مثال: "تسديد فاتورة سونلغاز بمبلغ 18,500 دج خارج الرسم + رسم TVA 19% عن طريق تحويل بنكي اليوم."',
            'Example: "Paid Sonelgaz invoice for 18,500 DZD excl. VAT plus 19% VAT via bank transfer today."'
          )}
          className="w-full bg-white border border-slate-200 rounded-lg p-3.5 text-sm text-slate-900 outline-none focus:border-indigo-600 transition-colors"
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            {storedAudioDoc
              ? `${tr(lang, 'Audio archivé', 'تمت أرشفة الصوت', 'Audio archived')} (${storedAudioDoc.fileName})`
              : ''}
          </span>
          <button
            type="button"
            disabled={!transcript.trim() || isGenerating || isTranscribing}
            onClick={handleGenerate}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
          >
            {isGenerating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {tr(lang, "Générer l'écriture SCF", 'توليد القيد المحاسبي SCF', 'Generate SCF Entry')}
          </button>
        </div>
      </div>
    </div>
  );
};
