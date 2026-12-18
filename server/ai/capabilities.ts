import { AIProviderId } from "../config/runtimeConfig";
import { AICapabilities } from "./types";

const VISION_MODEL_PATTERNS = [
  /vl/i,
  /vision/i,
  /llava/i,
  /minicpm-v/i,
  /moondream/i,
  /bakllava/i,
  /qwen2\.5-vl/i,
  /qwen3-vl/i,
  /pixtral/i,
  /gpt-4o/i,
  /gemini/i,
  /claude-3/i,
];

export function resolveModelCapabilities(
  provider: AIProviderId,
  model: string
): AICapabilities {
  const m = (model || "").toLowerCase();

  if (provider === "gemini") {
    const isTranscribe = m.includes("transcribe");
    return {
      text: !isTranscribe,
      image: !isTranscribe,
      pdf: !isTranscribe,
      audio: true,
      structuredJson: !isTranscribe,
      toolCalling: !isTranscribe,
    };
  }

  if (provider === "mock") {
    return {
      text: true,
      image: true,
      pdf: true,
      audio: true,
      structuredJson: true,
      toolCalling: true,
    };
  }

  if (provider === "ollama" || provider === "openai-compatible" || provider === "custom") {
    const supportsVision = VISION_MODEL_PATTERNS.some((re) => re.test(m));
    return {
      text: true,
      image: supportsVision,
      pdf: false, // Local LLMs do not ingest raw PDF binary; routed through pdfjs-dist / OCR
      audio: false, // Routed through specialized SpeechProvider (Whisper)
      structuredJson: true,
      toolCalling: /qwen|llama3\.1|llama3\.2|llama3\.3|mistral|gpt/i.test(m),
    };
  }

  return {
    text: true,
    image: false,
    pdf: false,
    audio: false,
    structuredJson: true,
    toolCalling: false,
  };
}

type RequiredCapability = keyof AICapabilities;

export function assertCapability(
  caps: AICapabilities,
  required: RequiredCapability,
  provider: AIProviderId,
  model: string
): void {
  if (caps[required]) return;
  const labelMap: Record<RequiredCapability, string> = {
    text: "entrée texte",
    image: "vision / image",
    pdf: "PDF natif binaire",
    audio: "transcription audio directe",
    structuredJson: "sortie JSON structurée",
    toolCalling: "appel d'outils (function calling)",
  };
  throw new Error(
    `Le modèle '${model}' (fournisseur '${provider}') ne prend pas en charge la capacité '${labelMap[required]}'. Activez un modèle multimodal compatible ou un service spécialisé (OCR / Whisper).`
  );
}
