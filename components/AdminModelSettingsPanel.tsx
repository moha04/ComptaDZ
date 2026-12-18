import React, { useEffect, useState } from 'react';
import {
  AIProviderId,
  AIProvidersResponse,
  EvaluationRunReport,
  Language,
  OcrProviderId,
  SpeechProviderId,
  User,
} from '../types';
import {
  fetchAiConfig,
  fetchEvaluationRuns,
  getTrainingDatasetExportUrl,
  triggerModelEvaluation,
  updateAiConfig,
} from '../services/geminiService';
import { downloadAuthenticatedFile } from '../services/apiClient';
import { tr } from '../utils/i18n';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Server,
} from 'lucide-react';

interface Props {
  user: User;
  fiscalYear: string;
  lang?: Language;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const AdminModelSettingsPanel: React.FC<Props> = ({ user, fiscalYear, lang = 'fr' as Language, onNotify }) => {
  const [data, setData] = useState<AIProvidersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [evaluations, setEvaluations] = useState<EvaluationRunReport[]>([]);

  // Form states
  const [aiProvider, setAiProvider] = useState<AIProviderId>('gemini');
  const [aiModel, setAiModel] = useState('gemini-4-hydrogen');
  const [aiEndpoint, setAiEndpoint] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [temperature, setTemperature] = useState(0.1);
  const [maxTokens, setMaxTokens] = useState(4096);
  const [ocrProvider, setOcrProvider] = useState<OcrProviderId>('gemini-vision');
  const [paddleOcrUrl, setPaddleOcrUrl] = useState('http://localhost:8866/predict/ocr_system');
  const [speechProvider, setSpeechProvider] = useState<SpeechProviderId>('gemini-transcribe');
  const [whisperUrl, setWhisperUrl] = useState('http://localhost:8001/v1/audio/transcriptions');
  const [exportSplit, setExportSplit] = useState<'all' | 'train' | 'validation' | 'test'>('all');

  const loadAll = async () => {
    setLoading(true);
    try {
      const [cfgRes, evalRes] = await Promise.all([fetchAiConfig(), fetchEvaluationRuns()]);
      setData(cfgRes);
      setEvaluations(evalRes);
      setAiProvider(cfgRes.config.aiProvider);
      setAiModel(cfgRes.config.aiModel);
      setAiEndpoint(cfgRes.config.aiEndpoint || '');
      setTemperature(cfgRes.config.aiParameters.temperature);
      setMaxTokens(cfgRes.config.aiParameters.maxTokens);
      setOcrProvider(cfgRes.config.ocrProvider);
      setPaddleOcrUrl(cfgRes.config.paddleOcrUrl);
      setSpeechProvider(cfgRes.config.speechProvider);
      setWhisperUrl(cfgRes.config.whisperUrl);
    } catch (err: any) {
      onNotify(
        'error',
        err.message ||
          tr(
            lang,
            'Impossible de charger la configuration des moteurs IA.',
            'تعذر تحميل إعدادات محركات الذكاء الاصطناعي.',
            'Unable to load AI provider configuration.'
          )
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const isAdmin = user.role === 'admin';

  const handleProviderSelect = (nextProvider: AIProviderId) => {
    setAiProvider(nextProvider);
    const meta = data?.availableProviders.find((p) => p.id === nextProvider);
    if (meta) {
      setAiModel(meta.defaultModel);
      setAiEndpoint(meta.defaultEndpoint || '');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      onNotify(
        'error',
        tr(
          lang,
          'Seul un administrateur peut modifier la configuration IA.',
          'فقط المدير يمكنه تعديل إعدادات الذكاء الاصطناعي.',
          'Only an administrator may modify AI configuration.'
        )
      );
      return;
    }
    setSaving(true);
    try {
      const res = await updateAiConfig({
        aiProvider,
        aiModel,
        aiEndpoint,
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        aiParameters: { temperature, maxTokens },
        ocrProvider,
        paddleOcrUrl,
        speechProvider,
        whisperUrl,
      });
      setApiKeyInput('');
      setData((prev) => (prev ? { ...prev, ...res } : res));
      onNotify(
        'success',
        `${tr(lang, 'Configuration IA mise à jour :', 'تم تحديث إعدادات الذكاء الاصطناعي:', 'AI configuration updated:')} ${res.config.aiProvider} (${res.config.aiModel}).`
      );
      await loadAll();
    } catch (err: any) {
      onNotify(
        'error',
        err.message || tr(lang, 'Erreur lors de la sauvegarde IA.', 'خطأ أثناء حفظ إعدادات الذكاء الاصطناعي.', 'Error saving AI configuration.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRunEvaluation = async () => {
    if (!isAdmin) return;
    setEvaluating(true);
    try {
      const run = await triggerModelEvaluation({
        split: exportSplit,
        datasetVersion: 'v1.0.0',
        fiscalYear,
        maxSamples: 10,
      });
      setEvaluations((prev) => [run, ...prev]);
      onNotify(
        'success',
        `${tr(lang, 'Évaluation terminée sur', 'اكتمل التقييم على', 'Evaluation completed on')} ${run.sampleCount} ${tr(lang, 'écriture(s) : conformité DGI', 'قيود: مطابقة DGI', 'entry(ies): DGI compliance')} ${run.metrics.pythonDgiComplianceRate}%.`
      );
    } catch (err: any) {
      onNotify(
        'error',
        err.message || tr(lang, "Erreur lors de l'évaluation du modèle.", 'خطأ أثناء تقييم النموذج.', 'Error running model evaluation.')
      );
    } finally {
      setEvaluating(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-2 text-xs text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin" />
        {tr(
          lang,
          'Chargement des fournisseurs IA, OCR et stockage...',
          'جاري تحميل مزودي الذكاء الاصطناعي و OCR والتخزين...',
          'Loading AI, OCR, and storage providers...'
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pt-4 border-t border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Cpu className="w-4 h-4 text-indigo-600" />
            {tr(
              lang,
              'Architecture Portable : Fournisseurs IA, OCR & Stockage',
              'البنية المحمولة: مزودو الذكاء الاصطناعي و OCR والتخزين',
              'Portable Architecture: AI, OCR & Storage Providers'
            )}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              lang,
              'Basculez entre Gemini (Cloud), Ollama, vLLM/OpenAI-compatible ou Mock sans modifier les règles comptables SCF Python.',
              'بدّل بين Gemini السحابي أو Ollama أو vLLM أو Mock دون تغيير القواعد المحاسبية SCF.',
              'Switch between Gemini (Cloud), Ollama, vLLM/OpenAI-compatible, or Mock without altering Python SCF rules.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {tr(lang, 'Actualiser statut', 'تحديث الحالة', 'Refresh Status')}
        </button>
      </div>

      {/* Subsystem & Capability Strip */}
      {data && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-indigo-600" /> {tr(lang, 'Modèle LLM / VLM', 'نموذج LLM / VLM', 'LLM / VLM Model')}
              </span>
              <span
                className={`font-semibold ${
                  data.health.ai.available ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {data.health.ai.available
                  ? tr(lang, 'Prêt', 'جاهز', 'Ready')
                  : tr(lang, 'Indisponible', 'غير متاح', 'Unavailable')}
              </span>
            </div>
            <p className="font-mono text-[11px] text-slate-600 truncate">
              {data.config.aiProvider} · {data.config.aiModel}
            </p>
            {data.health.ai.reason && (
              <p className="text-[11px] text-amber-700">{data.health.ai.reason}</p>
            )}
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-indigo-600" /> {tr(lang, 'OCR & Parole', 'التعرف الضوئي والصوت', 'OCR & Speech')}
              </span>
              <span className="font-mono text-[11px] text-slate-600">
                {data.config.ocrProvider} / {data.config.speechProvider}
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              {tr(lang, 'Capacités :', 'القدرات:', 'Capabilities:')} {tr(lang, 'Texte', 'نص', 'Text')} {data.capabilities.text ? '✓' : '✗'} · {tr(lang, 'Image', 'صورة', 'Image')}{' '}
              {data.capabilities.image ? '✓' : '✗'} · PDF {data.capabilities.pdf ? '✓' : '✗'} ·
              JSON {data.capabilities.structuredJson ? '✓' : '✗'}
            </p>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-indigo-600" /> {tr(lang, 'Données & Coffre', 'البيانات والخزينة', 'Database & Vault')}
              </span>
              <span className="font-semibold text-emerald-700">
                {tr(lang, 'Actif', 'نشط', 'Active')}
              </span>
            </div>
            <p className="font-mono text-[11px] text-slate-600">
              {tr(lang, 'BD', 'ق.ب', 'DB')}: {data.config.dbProvider} · {tr(lang, 'Fichiers', 'ملفات', 'Files')}: {data.config.storageProvider}
            </p>
          </div>
        </div>
      )}

      {/* Admin Configuration Form */}
      <form
        onSubmit={handleSaveConfig}
        className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4 text-xs"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label className="font-medium text-slate-700 block">
              {tr(lang, 'Fournisseur IA Principal', 'مزود الذكاء الاصطناعي الرئيسي', 'Primary AI Provider')}
            </label>
            <select
              value={aiProvider}
              disabled={!isAdmin}
              onChange={(e) => handleProviderSelect(e.target.value as AIProviderId)}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-indigo-600"
            >
              {(data?.availableProviders || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-700 block">
              {tr(lang, 'Nom du Modèle', 'اسم النموذج', 'Model Name')}
            </label>
            <input
              type="text"
              value={aiModel}
              disabled={!isAdmin}
              onChange={(e) => setAiModel(e.target.value)}
              placeholder={tr(lang, 'ex: qwen3-vl:8b ou gemini-4-hydrogen', 'مثال: qwen3-vl:8b أو gemini-4-hydrogen', 'e.g. qwen3-vl:8b or gemini-4-hydrogen')}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 outline-none focus:border-indigo-600"
            />
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-700 block">
              {tr(lang, 'Endpoint Local / Serveur (Ollama / vLLM)', 'نقطة النهاية المحلية / الخادم (Ollama / vLLM)', 'Local / Server Endpoint (Ollama / vLLM)')}
            </label>
            <input
              type="url"
              value={aiEndpoint}
              disabled={!isAdmin || aiProvider === 'gemini' || aiProvider === 'mock'}
              onChange={(e) => setAiEndpoint(e.target.value)}
              placeholder="http://localhost:11434"
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 outline-none focus:border-indigo-600 disabled:bg-slate-100"
            />
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-700 block">
              {tr(lang, 'Moteur OCR Spécialisé', 'محرك التعرف الضوئي المتخصص (OCR)', 'Dedicated OCR Engine')}
            </label>
            <select
              value={ocrProvider}
              disabled={!isAdmin}
              onChange={(e) => setOcrProvider(e.target.value as OcrProviderId)}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-indigo-600"
            >
              <option value="gemini-vision">Gemini Vision (Multimodal)</option>
              <option value="paddleocr">PaddleOCR (HTTP Local)</option>
              <option value="tesseract">Tesseract 5 (Local / WASM)</option>
              <option value="mock">Mock OCR (Test)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-700 block">
              {tr(lang, 'Moteur Reconnaissance Vocale', 'محرك التعرف الصوتي', 'Speech Recognition Engine')}
            </label>
            <select
              value={speechProvider}
              disabled={!isAdmin}
              onChange={(e) => setSpeechProvider(e.target.value as SpeechProviderId)}
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-medium text-slate-900 outline-none focus:border-indigo-600"
            >
              <option value="gemini-transcribe">Gemini 3.5 Transcribe</option>
              <option value="whisper">Whisper / faster-whisper (HTTP Local)</option>
              <option value="mock">Mock Speech (Test)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-medium text-slate-700 block">
              {tr(lang, 'Clé API (optionnel, serveur uniquement)', 'مفتاح API (اختياري، للخادم فقط)', 'API Key (optional, server-only)')}
            </label>
            <input
              type="password"
              value={apiKeyInput}
              disabled={!isAdmin || aiProvider === 'mock'}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={tr(lang, 'Laisser vide pour conserver .env', 'اتركه فارغاً للاحتفاظ بإعدادات .env', 'Leave empty to keep .env')}
              autoComplete="new-password"
              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-900 outline-none focus:border-indigo-600 disabled:bg-slate-100"
            />
          </div>
        </div>

        {(ocrProvider === 'paddleocr' || speechProvider === 'whisper') && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {ocrProvider === 'paddleocr' && (
              <div className="space-y-1">
                <label className="font-medium text-slate-700 block">
                  {tr(lang, 'URL Service PaddleOCR', 'رابط خدمة PaddleOCR', 'PaddleOCR Service URL')}
                </label>
                <input
                  type="url"
                  value={paddleOcrUrl}
                  disabled={!isAdmin}
                  onChange={(e) => setPaddleOcrUrl(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
            {speechProvider === 'whisper' && (
              <div className="space-y-1">
                <label className="font-medium text-slate-700 block">
                  {tr(lang, 'URL Service Whisper / faster-whisper', 'رابط خدمة Whisper / faster-whisper', 'Whisper / faster-whisper Service URL')}
                </label>
                <input
                  type="url"
                  value={whisperUrl}
                  disabled={!isAdmin}
                  onChange={(e) => setWhisperUrl(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono"
                />
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <span className="text-[11px] text-slate-500">
            {isAdmin
              ? tr(
                  lang,
                  'Les clés API ne sont jamais renvoyées au navigateur.',
                  'لا يتم إرسال مفاتيح API إلى المتصفح أبداً.',
                  'API keys are never exposed to the browser.'
                )
              : tr(
                  lang,
                  'Mode lecture seule (compte comptable). Connectez-vous en admin pour modifier.',
                  'وضع القراءة فقط. سجّل الدخول بحساب مدير للتعديل.',
                  'Read-only mode. Sign in as administrator to edit.'
                )}
          </span>
          <button
            type="submit"
            disabled={!isAdmin || saving}
            className="inline-flex items-center gap-2 bg-slate-900 text-white px-4 py-2 rounded-lg text-xs font-semibold hover:bg-black transition-colors disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            {tr(lang, 'Appliquer configuration IA', 'تطبيق إعدادات الذكاء الاصطناعي', 'Apply AI Configuration')}
          </button>
        </div>
      </form>

      {/* AI Training Dataset Export & Model Evaluation */}
      <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="font-semibold text-slate-900 text-sm">
              {tr(
                lang,
                'Export Dataset Fine-Tuning (JSONL) & Évaluation Modèles',
                'تصدير مجموعة بيانات التدريب (JSONL) وتقييم النماذج',
                'Fine-Tuning Dataset Export (JSONL) & Model Evaluation'
              )}
            </h4>
            <p className="text-xs text-slate-500">
              {tr(
                lang,
                'Exporte les écritures validées liées aux documents archivés (train / validation / test) et mesure la précision par rapport aux choix comptables.',
                'تصدير القيود المصادق عليها المرتبطة بالوثائق المؤرشفة وقياس الدقة المحاسبية.',
                'Export confirmed entries linked to archived documents (train / validation / test) and benchmark accounting accuracy.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={exportSplit}
              onChange={(e) => setExportSplit(e.target.value as any)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="all">{tr(lang, 'Tous les splits', 'كل الأقسام', 'All splits')}</option>
              <option value="train">{tr(lang, 'Split Train (70%)', 'تدريب Train (70%)', 'Train split (70%)')}</option>
              <option value="validation">{tr(lang, 'Split Validation (15%)', 'تحقق Validation (15%)', 'Validation split (15%)')}</option>
              <option value="test">{tr(lang, 'Split Test (15%)', 'اختبار Test (15%)', 'Test split (15%)')}</option>
            </select>
            <button
              type="button"
              onClick={() =>
                downloadAuthenticatedFile(
                  getTrainingDatasetExportUrl(exportSplit, 'v1.0.0', 'jsonl'),
                  `comptadz_v1.0.0_${exportSplit}.jsonl`
                ).catch((err) => onNotify('error', err?.message || 'Erreur export JSONL.'))
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {tr(lang, 'Exporter JSONL', 'تصدير JSONL', 'Export JSONL')}
            </button>
            <button
              type="button"
              disabled={!isAdmin || evaluating}
              onClick={handleRunEvaluation}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors disabled:opacity-50"
            >
              {evaluating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {tr(lang, 'Évaluer modèle actif', 'تقييم النموذج النشط', 'Evaluate Active Model')}
            </button>
          </div>
        </div>

        {evaluations.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className={`w-full text-[11px] ${lang === 'ar' ? 'text-right' : 'text-left'}`}>
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2">{tr(lang, 'Date', 'التاريخ', 'Date')}</th>
                  <th className="px-3 py-2">{tr(lang, 'Modèle', 'النموذج', 'Model')}</th>
                  <th className="px-3 py-2">{tr(lang, 'Échantillons', 'العينات', 'Samples')}</th>
                  <th className="px-3 py-2">{tr(lang, 'Comptes Exact', 'تطابق الحسابات', 'Exact Accounts')}</th>
                  <th className="px-3 py-2">{tr(lang, 'Équilibre D/C', 'توازن مدين/دائن', 'D/C Balance')}</th>
                  <th className="px-3 py-2">{tr(lang, 'Conformité DGI', 'مطابقة DGI', 'DGI Compliance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {evaluations.slice(0, 5).map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-3 py-2 text-slate-500">
                      {new Date(ev.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-800">
                      {ev.provider}/{ev.model}
                    </td>
                    <td className="px-3 py-2">{ev.sampleCount}</td>
                    <td className="px-3 py-2">{ev.metrics.accountCodeExactMatchRate}%</td>
                    <td className="px-3 py-2">{ev.metrics.debitCreditBalanceAccuracy}%</td>
                    <td className="px-3 py-2 text-emerald-700 font-semibold">
                      {ev.metrics.pythonDgiComplianceRate}%
                    </td>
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
