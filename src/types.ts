import type { ManifestStore, ValidationState, ValidationStatus } from '@contentauth/c2pa-types';

export type SupportedFormat = 'jpeg' | 'png' | 'webp';

export type MarkerStrength =
  | 'ai-generated'
  | 'ai-edited'
  | 'algorithmic'
  | 'ai-tool-tag'
  | 'none';

export type C2paTrustState =
  | 'none'
  | 'remote'
  | 'valid-offline'
  | 'trusted'
  | 'untrusted'
  | 'invalid'
  | 'error';

export interface FileMeta {
  name: string;
  size: number;
  mimeType: string;
  format: SupportedFormat;
  formatLabel: string;
  sha256: string;
  width: number | null;
  height: number | null;
}

export interface MarkerFinding {
  id: string;
  source: 'C2PA' | 'IPTC / XMP' | 'PNG metadata' | 'EXIF';
  category: MarkerStrength;
  label: string;
  detail: string;
  rawValue?: string;
}

export interface ToolRecord {
  name: string;
  source: 'C2PA' | 'XMP' | 'IPTC' | 'EXIF' | 'PNG metadata';
  role: 'generator' | 'editor' | 'signer' | 'unspecified';
}

export interface HistoryEvent {
  source: 'C2PA' | 'XMP';
  action: string;
  actionLabel: string;
  when: string | null;
  softwareAgent: string | null;
  digitalSourceType: string | null;
  digitalSourceTypeLabel: string | null;
  description: string | null;
  manifestTitle?: string | null;
  isAiRelated: boolean;
}

export interface C2paSummary {
  present: boolean;
  validationState: ValidationState | null;
  trustState: C2paTrustState;
  statusHeadline: string;
  statusDetail: string;
  activeManifestLabel: string | null;
  claimGenerator: string | null;
  issuer: string | null;
  signerCommonName: string | null;
  signedAt: string | null;
  manifestCount: number;
  ingredientCount: number;
  validationFailures: ValidationStatus[];
  validationInformational: ValidationStatus[];
  rawStore: ManifestStore | null;
  remoteManifestUrl: string | null;
  errorMessage: string | null;
}

export type PlatformLikelihood = 'likely' | 'possible' | 'unlikely';

export interface PlatformAssessment {
  id: 'meta' | 'tiktok' | 'youtube' | 'linkedin' | 'x';
  name: string;
  sublabel: string;
  labelShown: string;
  likelihood: PlatformLikelihood;
  badgeText: string;
  reason: string;
}

export interface MetadataEntry {
  group: 'C2PA' | 'IPTC' | 'XMP' | 'EXIF' | 'PNG Text';
  key: string;
  value: string;
}

export interface DigitalSourceRecord {
  raw: string;
  label: string;
  category: MarkerStrength | 'non-ai';
  source: 'C2PA' | 'IPTC / XMP';
  explanation: string;
}

export interface InspectionResult {
  file: FileMeta;
  aiMarkersFound: boolean;
  primaryClassification: MarkerStrength;
  verdictHeadline: string;
  verdictSummary: string;
  markers: MarkerFinding[];
  tools: ToolRecord[];
  digitalSourceTypes: DigitalSourceRecord[];
  history: HistoryEvent[];
  c2pa: C2paSummary;
  platforms: PlatformAssessment[];
  metadataEntries: MetadataEntry[];
  warnings: string[];
  inspectedAt: string;
  durationMs: number;
}

export interface RawMetadataResult {
  xmpPackets: string[];
  digitalSourceTypes: string[];
  creatorTools: string[];
  credits: string[];
  softwareTags: Array<{ key: string; value: string; source: 'XMP' | 'IPTC' | 'PNG Text' }>;
  aiTextHints: Array<{ key: string; value: string; source: 'XMP' | 'IPTC' | 'PNG Text' }>;
  xmpHistory: HistoryEvent[];
  entries: MetadataEntry[];
  parseNotes: string[];
}
