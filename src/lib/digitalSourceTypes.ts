import type { MarkerStrength } from '../types';

export interface DigitalSourceInfo {
  code: string;
  label: string;
  category: MarkerStrength | 'non-ai';
  explanation: string;
}

const SOURCE_TYPES: Record<string, DigitalSourceInfo> = {
  trainedalgorithmicmedia: {
    code: 'trainedAlgorithmicMedia',
    label: 'Generated with AI',
    category: 'ai-generated',
    explanation:
      'Created using a generative AI model trained on sampled data (for example text-to-image generation).',
  },
  compositewithtrainedalgorithmicmedia: {
    code: 'compositeWithTrainedAlgorithmicMedia',
    label: 'Edited with generative AI',
    category: 'ai-edited',
    explanation:
      'A real or existing image edited or expanded using generative AI (such as inpainting, outpainting, or object removal).',
  },
  compositesynthetic: {
    code: 'compositeSynthetic',
    label: 'Composite with synthetic elements',
    category: 'ai-edited',
    explanation:
      'Combines captured or existing media with synthetically generated elements.',
  },
  algorithmicallyenhanced: {
    code: 'algorithmicallyEnhanced',
    label: 'Algorithmically enhanced',
    category: 'algorithmic',
    explanation:
      'Modified by an algorithm (such as AI upscaling, denoising, or enhancement) without generative replacement.',
  },
  algorithmicmedia: {
    code: 'algorithmicMedia',
    label: 'Algorithmic media',
    category: 'algorithmic',
    explanation:
      'Created by an algorithm or procedural software without relying on a trained generative dataset.',
  },
  trainedalgorithmicdata: {
    code: 'trainedAlgorithmicData',
    label: 'Trained algorithmic data',
    category: 'ai-generated',
    explanation:
      'C2PA-specific marker indicating content derived from a trained machine-learning model.',
  },
  digitalcapture: {
    code: 'digitalCapture',
    label: 'Digital camera capture',
    category: 'non-ai',
    explanation: 'Recorded directly by a digital camera or sensor.',
  },
  computationalcapture: {
    code: 'computationalCapture',
    label: 'Computational camera capture',
    category: 'non-ai',
    explanation: 'Captured by a camera using multi-frame or computational photography.',
  },
  negativefilm: {
    code: 'negativeFilm',
    label: 'Digitized negative film',
    category: 'non-ai',
    explanation: 'Scanned or digitized from photographic negative film.',
  },
  positivefilm: {
    code: 'positiveFilm',
    label: 'Digitized positive film',
    category: 'non-ai',
    explanation: 'Scanned or digitized from positive slide film.',
  },
  print: {
    code: 'print',
    label: 'Digitized print',
    category: 'non-ai',
    explanation: 'Scanned or photographed from a physical print.',
  },
  humanedits: {
    code: 'humanEdits',
    label: 'Human edits',
    category: 'non-ai',
    explanation: 'Edited manually by a human without declaring generative AI.',
  },
  digitalcreation: {
    code: 'digitalCreation',
    label: 'Digital creation',
    category: 'non-ai',
    explanation: 'Created digitally (for example illustration or graphic design).',
  },
  datadrivenmedia: {
    code: 'dataDrivenMedia',
    label: 'Data-driven media',
    category: 'non-ai',
    explanation: 'Generated directly from structured data (such as charts or visualizations).',
  },
  screencapture: {
    code: 'screenCapture',
    label: 'Screen capture',
    category: 'non-ai',
    explanation: 'Captured from a display screen.',
  },
  virtualrecording: {
    code: 'virtualRecording',
    label: 'Virtual recording',
    category: 'non-ai',
    explanation: 'Recorded inside a virtual environment or 3D scene.',
  },
  composite: {
    code: 'composite',
    label: 'Composite image',
    category: 'non-ai',
    explanation: 'Combined from multiple source assets.',
  },
  compositecapture: {
    code: 'compositeCapture',
    label: 'Composite capture',
    category: 'non-ai',
    explanation: 'Combined from multiple real-world captures.',
  },
};

const ACTION_LABELS: Record<string, string> = {
  'c2pa.created': 'Created',
  'c2pa.opened': 'Opened source file',
  'c2pa.edited': 'Edited',
  'c2pa.edited.metadata': 'Edited metadata',
  'c2pa.placed': 'Placed ingredient',
  'c2pa.removed': 'Removed element',
  'c2pa.cropped': 'Cropped',
  'c2pa.resized': 'Resized',
  'c2pa.filtered': 'Applied filter',
  'c2pa.color_adjustments': 'Adjusted color',
  'c2pa.orientation': 'Changed orientation',
  'c2pa.drawing': 'Drew or painted',
  'c2pa.converted': 'Converted format',
  'c2pa.repackaged': 'Repackaged',
  'c2pa.transcoded': 'Transcoded',
  'c2pa.published': 'Published',
  'c2pa.redacted': 'Redacted provenance data',
  'c2pa.watermarked': 'Applied watermark',
  'c2pa.unknown': 'Unknown action',
  created: 'Created',
  saved: 'Saved',
  edited: 'Edited',
  converted: 'Converted',
  derived: 'Derived from source',
  modified: 'Modified',
  produced: 'Produced',
  resized: 'Resized',
  cropped: 'Cropped',
};

export function extractDigitalSourceSlug(raw: string): string {
  const trimmed = raw.trim();
  const slashIdx = trimmed.lastIndexOf('/');
  const colonIdx = trimmed.lastIndexOf(':');
  const idx = Math.max(slashIdx, colonIdx);
  return (idx >= 0 ? trimmed.slice(idx + 1) : trimmed).replace(/[\s_-]+/g, '');
}

export function describeDigitalSourceType(raw: string): DigitalSourceInfo {
  const slug = extractDigitalSourceSlug(raw).toLowerCase();
  const match = SOURCE_TYPES[slug];
  if (match) return match;

  if (slug.includes('trainedalgorithmic') || slug.includes('generativeai')) {
    return {
      code: extractDigitalSourceSlug(raw),
      label: 'AI-related digital source type',
      category: 'ai-generated',
      explanation: `Unrecognized source URI referencing trained algorithmic media (${raw}).`,
    };
  }

  return {
    code: extractDigitalSourceSlug(raw) || raw,
    label: raw,
    category: 'non-ai',
    explanation: 'Custom or unrecognized IPTC/C2PA Digital Source Type value.',
  };
}

export function isAiSourceCategory(category: MarkerStrength | 'non-ai'): boolean {
  return category !== 'non-ai' && category !== 'none';
}

export function describeAction(rawAction: string): string {
  const normalized = rawAction.trim().toLowerCase();
  if (ACTION_LABELS[normalized]) return ACTION_LABELS[normalized];
  const stripped = normalized.replace(/^c2pa\./, '').replace(/[._-]+/g, ' ');
  return stripped.length > 0 ? stripped[0].toUpperCase() + stripped.slice(1) : 'Action';
}

export const KNOWN_AI_TOOL_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\badobe\s+firefly\b/i, label: 'Adobe Firefly' },
  { pattern: /\bgenerative\s+fill\b/i, label: 'Generative Fill' },
  { pattern: /\bgenerative\s+expand\b/i, label: 'Generative Expand' },
  { pattern: /\bmidjourney\b/i, label: 'Midjourney' },
  { pattern: /\bdall[·\s-]?e\b/i, label: 'DALL·E' },
  { pattern: /\bopenai\b/i, label: 'OpenAI' },
  { pattern: /\bchatgpt\b/i, label: 'ChatGPT' },
  { pattern: /\bimagen\b/i, label: 'Google Imagen' },
  { pattern: /\bstable\s+diffusion\b/i, label: 'Stable Diffusion' },
  { pattern: /\bcomfyui\b/i, label: 'ComfyUI' },
  { pattern: /\bautomatic1111\b/i, label: 'AUTOMATIC1111' },
  { pattern: /\binvoke\s?ai\b/i, label: 'InvokeAI' },
  { pattern: /\bnovelai\b/i, label: 'NovelAI' },
  { pattern: /\bleonardo\.?ai\b/i, label: 'Leonardo AI' },
  { pattern: /\bideogram\b/i, label: 'Ideogram' },
  { pattern: /\brecraft\b/i, label: 'Recraft' },
  { pattern: /\bflux(\.\d+|\s+dev|\s+pro|\s+schnell)\b/i, label: 'FLUX' },
  { pattern: /\bsdx?l\b/i, label: 'Stable Diffusion' },
  { pattern: /\bmeta\s+ai\b/i, label: 'Meta AI' },
  { pattern: /\bmicrosoft\s+designer\b/i, label: 'Microsoft Designer' },
  { pattern: /\bgrok\b/i, label: 'Grok' },
  { pattern: /\bnano\s+banana\b/i, label: 'Nano Banana' },
];

export function matchKnownAiTool(value: string): string | null {
  for (const entry of KNOWN_AI_TOOL_PATTERNS) {
    if (entry.pattern.test(value)) {
      return entry.label;
    }
  }
  return null;
}
