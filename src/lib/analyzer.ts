import exifr from 'exifr';
import type { Action, ClaimGeneratorInfo, Manifest, ManifestStore, ValidationStatus } from '@contentauth/c2pa-types';
import type {
  C2paSummary,
  C2paTrustState,
  DigitalSourceRecord,
  FileMeta,
  HistoryEvent,
  InspectionResult,
  MarkerFinding,
  MarkerStrength,
  MetadataEntry,
  ToolRecord,
} from '../types';
import { readC2paFromBlob } from './c2paInspector';
import {
  describeAction,
  describeDigitalSourceType,
  isAiSourceCategory,
  matchKnownAiTool,
} from './digitalSourceTypes';
import { readImageDimensions, validateImageFile } from './fileValidation';
import { assessSocialPlatforms } from './platformOutlook';
import { extractRawMetadata } from './rawMetadata';

const STRENGTH_RANK: Record<MarkerStrength, number> = {
  none: 0,
  'ai-tool-tag': 1,
  algorithmic: 2,
  'ai-edited': 3,
  'ai-generated': 4,
};

function pickStronger(current: MarkerStrength, candidate: MarkerStrength): MarkerStrength {
  return STRENGTH_RANK[candidate] > STRENGTH_RANK[current] ? candidate : current;
}

function formatClaimGenerator(manifest: Manifest): string | null {
  if (Array.isArray(manifest.claim_generator_info) && manifest.claim_generator_info.length > 0) {
    const first = manifest.claim_generator_info[0];
    return formatGeneratorInfo(first);
  }
  if (typeof manifest.claim_generator === 'string' && manifest.claim_generator.trim()) {
    return cleanUserAgentString(manifest.claim_generator);
  }
  return null;
}

function formatGeneratorInfo(info: ClaimGeneratorInfo): string {
  const name = info.name?.trim() || 'Unknown tool';
  const version = info.version?.trim();
  if (version && !name.toLowerCase().includes(version.toLowerCase())) {
    return `${name} ${version}`;
  }
  return name;
}

function cleanUserAgentString(raw: string): string {
  const parts = raw
    .trim()
    .split(/\s+/)
    .filter((token) => !/^c2pa/i.test(token));
  const picked = (parts.length > 0 ? parts[0] : raw.trim()).replace(/[_/]+/g, ' ').trim();
  return picked || raw.trim();
}

function formatSoftwareAgent(agent: Action['softwareAgent']): string | null {
  if (!agent) return null;
  if (typeof agent === 'string') return agent.trim() || null;
  if (typeof agent === 'object' && typeof agent.name === 'string') {
    return formatGeneratorInfo(agent);
  }
  return null;
}

function extractActionsFromManifest(manifest: Manifest): Action[] {
  const actions: Action[] = [];
  for (const assertion of manifest.assertions ?? []) {
    if (!assertion || typeof assertion !== 'object') continue;
    if (assertion.label === 'c2pa.actions' || assertion.label.startsWith('c2pa.actions.')) {
      const data = assertion.data as { actions?: unknown } | undefined;
      if (data && Array.isArray(data.actions)) {
        for (const item of data.actions) {
          if (item && typeof item === 'object' && typeof (item as Action).action === 'string') {
            actions.push(item as Action);
          }
        }
      }
    }
  }
  return actions;
}

function collectValidationStatuses(store: ManifestStore): {
  failures: ValidationStatus[];
  informational: ValidationStatus[];
} {
  const failures: ValidationStatus[] = [];
  const informational: ValidationStatus[] = [];
  const seenFailures = new Set<string>();
  const seenInfo = new Set<string>();

  const pushStatus = (status: ValidationStatus, forceFailure = false) => {
    const key = `${status.code}|${status.url ?? ''}|${status.explanation ?? ''}`;
    const isTrustOnlyCode =
      /signingcredential\.untrusted|timestamp\.untrusted|certificate\.untrusted/i.test(status.code);
    if (forceFailure || status.success === false) {
      if (!isTrustOnlyCode && !seenFailures.has(key)) {
        seenFailures.add(key);
        failures.push(status);
      } else if (isTrustOnlyCode && !seenInfo.has(key)) {
        seenInfo.add(key);
        informational.push(status);
      }
    } else if (!seenInfo.has(key)) {
      seenInfo.add(key);
      informational.push(status);
    }
  };

  if (store.validation_results?.activeManifest) {
    for (const s of store.validation_results.activeManifest.failure ?? []) {
      pushStatus(s, true);
    }
    for (const s of store.validation_results.activeManifest.informational ?? []) {
      pushStatus(s, false);
    }
  }

  if (Array.isArray(store.validation_status)) {
    for (const s of store.validation_status) {
      const looksLikeError =
        s.success === false ||
        /(mismatch|invalid|corrupt|expired|missing|malformed|error|rejected|untrusted)/i.test(s.code);
      pushStatus(s, looksLikeError);
    }
  }

  return { failures, informational };
}

function summarizeC2pa(
  store: ManifestStore | null,
  remoteManifestUrl: string | null,
  errorMessage: string | null
): C2paSummary {
  if (!store) {
    if (remoteManifestUrl) {
      return {
        present: false,
        validationState: null,
        trustState: 'remote',
        statusHeadline: 'Remote Content Credentials referenced',
        statusDetail:
          'This image links to an external C2PA manifest hosted online. To protect your privacy and stay strictly offline, remote URLs are not fetched.',
        activeManifestLabel: null,
        claimGenerator: null,
        issuer: null,
        signerCommonName: null,
        signedAt: null,
        manifestCount: 0,
        ingredientCount: 0,
        validationFailures: [],
        validationInformational: [],
        rawStore: null,
        remoteManifestUrl,
        errorMessage: null,
      };
    }
    if (errorMessage) {
      return {
        present: false,
        validationState: null,
        trustState: 'error',
        statusHeadline: 'Could not read C2PA data',
        statusDetail: errorMessage,
        activeManifestLabel: null,
        claimGenerator: null,
        issuer: null,
        signerCommonName: null,
        signedAt: null,
        manifestCount: 0,
        ingredientCount: 0,
        validationFailures: [],
        validationInformational: [],
        rawStore: null,
        remoteManifestUrl: null,
        errorMessage,
      };
    }
    return {
      present: false,
      validationState: null,
      trustState: 'none',
      statusHeadline: 'No Content Credentials found',
      statusDetail: 'This image does not contain embedded C2PA Content Credentials.',
      activeManifestLabel: null,
      claimGenerator: null,
      issuer: null,
      signerCommonName: null,
      signedAt: null,
      manifestCount: 0,
      ingredientCount: 0,
      validationFailures: [],
      validationInformational: [],
      rawStore: null,
      remoteManifestUrl: null,
      errorMessage: null,
    };
  }

  const manifests = store.manifests ?? {};
  const manifestKeys = Object.keys(manifests);
  const activeLabel = store.active_manifest ?? manifestKeys[0] ?? null;
  const activeManifest: Manifest | null = activeLabel ? manifests[activeLabel] ?? null : null;
  const { failures, informational } = collectValidationStatuses(store);

  const ingredientCount = manifestKeys.reduce((acc, k) => {
    const ing = manifests[k]?.ingredients;
    return acc + (Array.isArray(ing) ? ing.length : 0);
  }, 0);

  const rawState = store.validation_state ?? null;
  let trustState: C2paTrustState = 'valid-offline';
  let statusHeadline = 'C2PA present · Signature verified offline';
  let statusDetail =
    'Cryptographic hashes and signature structure passed local validation. Certificate trust lists are not fetched online.';

  if (failures.length > 0 || rawState === 'Invalid') {
    trustState = 'invalid';
    statusHeadline = 'C2PA present · Validation issues detected';
    statusDetail =
      failures[0]?.explanation ||
      failures[0]?.code ||
      'One or more integrity or signature checks failed. Treat these credentials with caution.';
  } else if (rawState === 'Trusted') {
    trustState = 'trusted';
    statusHeadline = 'C2PA present · Trusted';
    statusDetail = 'Manifest integrity and certificate trust both passed validation.';
  } else if (rawState === 'Valid') {
    trustState = 'valid-offline';
    statusHeadline = 'C2PA present · Valid signature (offline check)';
    statusDetail =
      'Manifest hashes and signature passed local verification. Because no online trust list is contacted, certificate authority reputation is not checked.';
  } else if (informational.some((s) => /untrusted/i.test(s.code))) {
    trustState = 'untrusted';
    statusHeadline = 'C2PA present · Signer not verified against a trust list';
    statusDetail =
      'Embedded Content Credentials were parsed, but the signing certificate was not validated against an online trust list.';
  }

  return {
    present: true,
    validationState: rawState,
    trustState,
    statusHeadline,
    statusDetail,
    activeManifestLabel: activeLabel,
    claimGenerator: activeManifest ? formatClaimGenerator(activeManifest) : null,
    issuer: activeManifest?.signature_info?.issuer ?? null,
    signerCommonName: activeManifest?.signature_info?.common_name ?? null,
    signedAt: activeManifest?.signature_info?.time ?? null,
    manifestCount: manifestKeys.length,
    ingredientCount,
    validationFailures: failures,
    validationInformational: informational,
    rawStore: store,
    remoteManifestUrl: null,
    errorMessage: null,
  };
}

function normalizeToolKey(name: string): string {
  return name
    .replace(/^["']+|["']+$/g, '')
    .toLowerCase()
    .replace(/[_\s-]+/g, ' ')
    .trim();
}

function cleanDisplayToolName(name: string): string {
  return name.replace(/^["']+|["']+$/g, '').trim();
}

function addToolUnique(list: ToolRecord[], tool: ToolRecord): void {
  const cleanName = cleanDisplayToolName(tool.name);
  if (!cleanName) return;
  const key = normalizeToolKey(cleanName);
  const existingIdx = list.findIndex((item) => normalizeToolKey(item.name) === key);
  if (existingIdx === -1) {
    list.push({ ...tool, name: cleanName });
    return;
  }
  const existing = list[existingIdx];
  // Prefer cleaner human-readable spaced names (e.g. "Adobe Firefly" over "Adobe_Firefly").
  const existingHasUnderscore = existing.name.includes('_');
  const nextHasUnderscore = cleanName.includes('_');
  if (existingHasUnderscore && !nextHasUnderscore) {
    list[existingIdx] = {
      ...existing,
      name: cleanName,
      role: existing.role === 'unspecified' ? tool.role : existing.role,
    };
  }
}

function addDigitalSourceUnique(list: DigitalSourceRecord[], record: DigitalSourceRecord): void {
  const exists = list.some(
    (item) =>
      item.source === record.source &&
      item.raw.trim().toLowerCase() === record.raw.trim().toLowerCase()
  );
  if (!exists) list.push(record);
}

function addMetadataUnique(list: MetadataEntry[], entry: MetadataEntry): void {
  const key = `${entry.group}|${entry.key}|${entry.value}`;
  if (!list.some((e) => `${e.group}|${e.key}|${e.value}` === key)) {
    list.push(entry);
  }
}

function stringifyMetaValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const clean = value.replace(/\0/g, '').trim();
    return clean.length > 0 ? clean : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    const parts = value.map(stringifyMetaValue).filter((v): v is string => Boolean(v));
    return parts.length > 0 ? parts.join(', ') : null;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.value === 'string') return obj.value.trim() || null;
    try {
      const json = JSON.stringify(value);
      return json.length <= 240 ? json : `${json.slice(0, 240)}…`;
    } catch {
      return null;
    }
  }
  return null;
}

function collectExifEntries(
  parsed: Record<string, unknown> | null,
  metadataEntries: MetadataEntry[],
  tools: ToolRecord[],
  extraDigitalSourceTypes: string[]
): void {
  if (!parsed) return;

  const interestingKeys = [
    'Make',
    'Model',
    'Software',
    'Artist',
    'Copyright',
    'CreatorTool',
    'Credit',
    'DigitalSourceType',
    'DateTimeOriginal',
    'CreateDate',
    'ModifyDate',
    'ImageDescription',
    'UserComment',
    'SpecialInstructions',
    'Source',
  ];

  for (const key of interestingKeys) {
    if (!(key in parsed)) continue;
    const str = stringifyMetaValue(parsed[key]);
    if (!str) continue;

    if (key === 'DigitalSourceType') {
      if (!extraDigitalSourceTypes.includes(str)) extraDigitalSourceTypes.push(str);
      addMetadataUnique(metadataEntries, { group: 'XMP', key, value: str });
      continue;
    }
    if (key === 'Software') {
      addToolUnique(tools, { name: str, source: 'EXIF', role: 'unspecified' });
      addMetadataUnique(metadataEntries, { group: 'EXIF', key, value: str });
      continue;
    }
    if (key === 'CreatorTool') {
      addToolUnique(tools, { name: str, source: 'XMP', role: 'unspecified' });
      addMetadataUnique(metadataEntries, { group: 'XMP', key, value: str });
      continue;
    }
    if (key === 'Make' || key === 'Model') {
      addMetadataUnique(metadataEntries, { group: 'EXIF', key, value: str });
      continue;
    }
    addMetadataUnique(metadataEntries, { group: 'EXIF', key, value: str });
  }
}

export async function analyzeImageFile(file: File, previewObjectUrl: string): Promise<InspectionResult> {
  const startedAt = performance.now();
  const validated = await validateImageFile(file);

  // Run read-only parsers and dimension check concurrently on the same ArrayBuffer.
  const [dimensions, c2paOutcome, rawMeta, exifrResult] = await Promise.all([
    readImageDimensions(previewObjectUrl),
    readC2paFromBlob(validated.mimeType, validated.buffer),
    extractRawMetadata(validated.buffer, validated.format),
    exifr
      .parse(new Uint8Array(validated.buffer), {
        exif: true,
        tiff: true,
        iptc: true,
        xmp: false, // XMP is parsed explicitly with DOMParser in rawMetadata.ts to preserve history & prefixes.
      })
      .then((res) => (res && typeof res === 'object' ? (res as Record<string, unknown>) : null))
      .catch(() => null),
  ]);

  const warnings: string[] = [...rawMeta.parseNotes];
  const markers: MarkerFinding[] = [];
  const tools: ToolRecord[] = [];
  const digitalSourceTypes: DigitalSourceRecord[] = [];
  const history: HistoryEvent[] = [];
  const metadataEntries: MetadataEntry[] = [];

  // 1. Summarize C2PA Content Credentials
  const c2pa = summarizeC2pa(c2paOutcome.store, c2paOutcome.remoteManifestUrl, c2paOutcome.errorMessage);
  if (c2paOutcome.remoteManifestUrl) {
    addMetadataUnique(metadataEntries, {
      group: 'C2PA',
      key: 'Remote Manifest URL (not fetched)',
      value: c2paOutcome.remoteManifestUrl,
    });
    warnings.push(
      `This file references a remote C2PA manifest (${c2paOutcome.remoteManifestUrl}). It was not fetched because AI Label Check runs strictly offline.`
    );
  }
  if (c2paOutcome.errorMessage) {
    warnings.push(`C2PA parser warning: ${c2paOutcome.errorMessage}`);
  }

  let hasC2paAiMarker = false;
  let hasIptcXmpAiSourceType = false;
  let hasInformalAiTag = false;
  let primaryClassification: MarkerStrength = 'none';

  // Walk C2PA manifests (oldest -> newest by walking manifest map keys and active last).
  if (c2pa.rawStore?.manifests) {
    const manifestEntries = Object.entries(c2pa.rawStore.manifests);
    const ordered = [...manifestEntries].sort(([labelA], [labelB]) => {
      if (labelA === c2pa.activeManifestLabel) return 1;
      if (labelB === c2pa.activeManifestLabel) return -1;
      return 0;
    });

    for (const [label, manifest] of ordered) {
      const isActive = label === c2pa.activeManifestLabel;
      const genName = formatClaimGenerator(manifest);
      const manifestTitle = manifest.title ?? null;

      if (genName) {
        addToolUnique(tools, {
          name: genName,
          source: 'C2PA',
          role: isActive ? 'generator' : 'editor',
        });
        addMetadataUnique(metadataEntries, {
          group: 'C2PA',
          key: isActive ? 'Claim Generator (active)' : `Claim Generator (${manifestTitle || label.slice(-12)})`,
          value: genName,
        });
      }

      if (manifest.signature_info?.issuer) {
        addMetadataUnique(metadataEntries, {
          group: 'C2PA',
          key: isActive ? 'Signer Issuer' : `Signer Issuer (${manifestTitle || label.slice(-12)})`,
          value: manifest.signature_info.issuer,
        });
      }

      if (manifest.signature_info?.common_name) {
        addMetadataUnique(metadataEntries, {
          group: 'C2PA',
          key: 'Signer Name',
          value: manifest.signature_info.common_name,
        });
      }

      if (manifest.signature_info?.time) {
        addMetadataUnique(metadataEntries, {
          group: 'C2PA',
          key: 'Signed Time',
          value: manifest.signature_info.time,
        });
      }

      const actions = extractActionsFromManifest(manifest);
      for (const action of actions) {
        const agent = formatSoftwareAgent(action.softwareAgent) || genName;
        const rawDst = typeof action.digitalSourceType === 'string' ? action.digitalSourceType : null;
        const dstInfo = rawDst ? describeDigitalSourceType(rawDst) : null;
        const isAiAction =
          (dstInfo ? isAiSourceCategory(dstInfo.category) : false) ||
          (agent ? Boolean(matchKnownAiTool(agent)) : false);

        if (dstInfo && rawDst) {
          addDigitalSourceUnique(digitalSourceTypes, {
            raw: rawDst,
            label: dstInfo.label,
            category: dstInfo.category,
            source: 'C2PA',
            explanation: dstInfo.explanation,
          });
          addMetadataUnique(metadataEntries, {
            group: 'C2PA',
            key: `digitalSourceType (${describeAction(action.action)})`,
            value: rawDst,
          });

          if (isAiSourceCategory(dstInfo.category)) {
            hasC2paAiMarker = true;
            primaryClassification = pickStronger(primaryClassification, dstInfo.category as MarkerStrength);
            markers.push({
              id: `c2pa-dst-${label}-${action.action}-${dstInfo.code}`,
              source: 'C2PA',
              category: dstInfo.category as MarkerStrength,
              label: `C2PA: ${dstInfo.label}`,
              detail: agent
                ? `${dstInfo.explanation} Recorded tool: ${agent}.`
                : dstInfo.explanation,
              rawValue: rawDst,
            });
          }
        }

        if (agent) {
          const role = action.action === 'c2pa.created' ? 'generator' : 'editor';
          addToolUnique(tools, { name: agent, source: 'C2PA', role });

          if (!dstInfo && matchKnownAiTool(agent)) {
            hasC2paAiMarker = true;
            primaryClassification = pickStronger(primaryClassification, 'ai-tool-tag');
            markers.push({
              id: `c2pa-agent-${label}-${agent}`,
              source: 'C2PA',
              category: 'ai-tool-tag',
              label: `C2PA records AI tool: ${matchKnownAiTool(agent)}`,
              detail: `Action “${describeAction(action.action)}” names “${agent}”.`,
              rawValue: agent,
            });
          }
        }

        history.push({
          source: 'C2PA',
          action: action.action,
          actionLabel: describeAction(action.action),
          when: action.when ?? (isActive ? manifest.signature_info?.time ?? null : null),
          softwareAgent: agent,
          digitalSourceType: rawDst,
          digitalSourceTypeLabel: dstInfo ? dstInfo.label : null,
          description: action.description || action.parameters?.description || null,
          manifestTitle,
          isAiRelated: isAiAction,
        });
      }

      // Some manifests declare digital_source_type on ingredients.
      for (const ing of manifest.ingredients ?? []) {
        if (typeof ing.digital_source_type === 'string' && ing.digital_source_type.trim()) {
          const dstInfo = describeDigitalSourceType(ing.digital_source_type);
          addDigitalSourceUnique(digitalSourceTypes, {
            raw: ing.digital_source_type,
            label: dstInfo.label,
            category: dstInfo.category,
            source: 'C2PA',
            explanation: dstInfo.explanation,
          });
          if (isAiSourceCategory(dstInfo.category)) {
            hasC2paAiMarker = true;
            primaryClassification = pickStronger(primaryClassification, dstInfo.category as MarkerStrength);
            markers.push({
              id: `c2pa-ing-${label}-${ing.title ?? 'ingredient'}`,
              source: 'C2PA',
              category: dstInfo.category as MarkerStrength,
              label: `C2PA ingredient: ${dstInfo.label}`,
              detail: `Ingredient “${ing.title || 'Unnamed'}” declares ${dstInfo.code}.`,
              rawValue: ing.digital_source_type,
            });
          }
        }
      }

      // If claim_generator itself names a known AI tool (e.g. Adobe Firefly) even without digitalSourceType
      if (genName && matchKnownAiTool(genName)) {
        hasC2paAiMarker = true;
        primaryClassification = pickStronger(primaryClassification, 'ai-tool-tag');
        const alreadyHasC2paMarker = markers.some((m) => m.source === 'C2PA');
        if (!alreadyHasC2paMarker) {
          markers.push({
            id: `c2pa-gen-${label}`,
            source: 'C2PA',
            category: 'ai-tool-tag',
            label: `C2PA generator: ${matchKnownAiTool(genName)}`,
            detail: `The C2PA claim generator identifies “${genName}”.`,
            rawValue: genName,
          });
        }
      }
    }

    // If a manifest exists with no actions list at all, record signing as a provenance entry.
    if (history.length === 0 && c2pa.activeManifestLabel && c2pa.rawStore.manifests[c2pa.activeManifestLabel]) {
      const active = c2pa.rawStore.manifests[c2pa.activeManifestLabel];
      history.push({
        source: 'C2PA',
        action: 'c2pa.signed',
        actionLabel: 'Content Credentials signed',
        when: active.signature_info?.time ?? null,
        softwareAgent: formatClaimGenerator(active) || active.signature_info?.issuer || null,
        digitalSourceType: null,
        digitalSourceTypeLabel: null,
        description: active.title ? `Asset title: ${active.title}` : null,
        manifestTitle: active.title ?? null,
        isAiRelated: hasC2paAiMarker,
      });
    }
  }

  // 2. Collect raw IPTC / XMP / PNG text metadata
  for (const entry of rawMeta.entries) {
    addMetadataUnique(metadataEntries, entry);
  }

  const exifrDigitalSourceTypes: string[] = [];
  collectExifEntries(exifrResult, metadataEntries, tools, exifrDigitalSourceTypes);

  // Merge IPTC/XMP DigitalSourceType values
  const combinedDst = [...new Set([...rawMeta.digitalSourceTypes, ...exifrDigitalSourceTypes])];
  for (const rawDst of combinedDst) {
    const dstInfo = describeDigitalSourceType(rawDst);
    addDigitalSourceUnique(digitalSourceTypes, {
      raw: rawDst,
      label: dstInfo.label,
      category: dstInfo.category,
      source: 'IPTC / XMP',
      explanation: dstInfo.explanation,
    });
    if (isAiSourceCategory(dstInfo.category)) {
      hasIptcXmpAiSourceType = true;
      primaryClassification = pickStronger(primaryClassification, dstInfo.category as MarkerStrength);
      markers.push({
        id: `iptc-dst-${dstInfo.code}`,
        source: 'IPTC / XMP',
        category: dstInfo.category as MarkerStrength,
        label: `IPTC/XMP: ${dstInfo.label}`,
        detail: dstInfo.explanation,
        rawValue: rawDst,
      });
    }
  }

  // Merge creator tools / software tags
  for (const toolName of rawMeta.creatorTools) {
    const cleanTool = cleanDisplayToolName(toolName);
    addToolUnique(tools, { name: cleanTool, source: 'XMP', role: 'unspecified' });
    const aiMatch = matchKnownAiTool(cleanTool);
    if (aiMatch) {
      hasInformalAiTag = true;
      primaryClassification = pickStronger(primaryClassification, 'ai-tool-tag');
      markers.push({
        id: `tool-hint-${normalizeToolKey(cleanTool)}`,
        source: 'IPTC / XMP',
        category: 'ai-tool-tag',
        label: `Tool metadata mentions ${aiMatch}`,
        detail: `Recorded creator/software tag: “${cleanTool}”.`,
        rawValue: cleanTool,
      });
    }
  }

  for (const credit of rawMeta.credits) {
    const aiMatch = matchKnownAiTool(credit);
    if (aiMatch || /\b(made with ai|generated (with|by) ai|ai-generated|generative ai)\b/i.test(credit)) {
      hasInformalAiTag = true;
      primaryClassification = pickStronger(primaryClassification, 'ai-tool-tag');
      markers.push({
        id: `credit-hint-${credit}`,
        source: 'IPTC / XMP',
        category: 'ai-tool-tag',
        label: 'Credit field mentions AI',
        detail: `Credit metadata states: “${credit}”.`,
        rawValue: credit,
      });
    }
  }

  // Informal PNG generation metadata (e.g., Stable Diffusion / ComfyUI chunks)
  for (const hint of rawMeta.aiTextHints) {
    hasInformalAiTag = true;
    primaryClassification = pickStronger(primaryClassification, 'ai-tool-tag');
    markers.push({
      id: `png-hint-${hint.key}`,
      source: 'PNG metadata',
      category: 'ai-tool-tag',
      label: `PNG chunk “${hint.key.replace(/^PNG:/, '')}” contains AI generation data`,
      detail: 'Unstandardized embedded generation parameters commonly written by diffusion tools.',
      rawValue: hint.value,
    });
  }

  // Check EXIF Software for known AI tools
  for (const tool of tools) {
    if (tool.source === 'EXIF') {
      const aiMatch = matchKnownAiTool(tool.name);
      if (aiMatch) {
        hasInformalAiTag = true;
        primaryClassification = pickStronger(primaryClassification, 'ai-tool-tag');
        markers.push({
          id: `exif-ai-${tool.name}`,
          source: 'EXIF',
          category: 'ai-tool-tag',
          label: `EXIF Software mentions ${aiMatch}`,
          detail: `Recorded Software tag: “${tool.name}”.`,
          rawValue: tool.name,
        });
      }
    }
  }

  // Merge XMP Media Management history
  for (const ev of rawMeta.xmpHistory) {
    history.push(ev);
  }

  // Deduplicate markers by id
  const uniqueMarkers: MarkerFinding[] = [];
  const seenMarkerIds = new Set<string>();
  for (const m of markers) {
    if (!seenMarkerIds.has(m.id)) {
      seenMarkerIds.add(m.id);
      uniqueMarkers.push(m);
    }
  }

  // Sort history chronologically where timestamps exist (preserving original order for undated entries).
  history.sort((a, b) => {
    const ta = a.when ? Date.parse(a.when.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')) : NaN;
    const tb = b.when ? Date.parse(b.when.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')) : NaN;
    if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
    if (!Number.isNaN(ta)) return -1;
    if (!Number.isNaN(tb)) return 1;
    return 0;
  });

  const aiMarkersFound = uniqueMarkers.length > 0;

  let verdictHeadline = 'No AI markers found';
  let verdictSummary =
    'No C2PA AI assertions, IPTC/XMP DigitalSourceType AI tags, or known AI tool metadata were found in this file.';

  if (c2pa.present && !aiMarkersFound) {
    verdictHeadline = 'No AI markers found';
    verdictSummary =
      c2pa.trustState === 'invalid'
        ? 'This file contains C2PA Content Credentials with validation issues, but no AI-specific markers were declared.'
        : 'This file contains C2PA Content Credentials that do not declare AI generation or AI editing.';
  } else if (aiMarkersFound) {
    if (primaryClassification === 'ai-generated') {
      verdictHeadline = 'AI markers found — Generated with AI';
      verdictSummary =
        'Standardized provenance metadata indicates this image was generated using an AI model.';
    } else if (primaryClassification === 'ai-edited') {
      verdictHeadline = 'AI markers found — Edited with AI';
      verdictSummary =
        'Standardized provenance metadata indicates generative AI was used to edit or composite this image.';
    } else if (primaryClassification === 'algorithmic') {
      verdictHeadline = 'AI / algorithmic markers found';
      verdictSummary =
        'Metadata declares algorithmic creation or enhancement rather than full generative AI synthesis.';
    } else {
      verdictHeadline = 'AI markers found — Tool metadata only';
      verdictSummary =
        'Informal AI tool or generation metadata was detected without a standardized C2PA or IPTC DigitalSourceType declaration.';
    }
  }

  if (c2pa.trustState === 'invalid' && aiMarkersFound) {
    verdictSummary += ' Note: C2PA integrity checks reported validation issues on this file.';
  }

  const platforms = assessSocialPlatforms({
    hasC2paAiMarker,
    c2paTrustState: c2pa.trustState,
    hasIptcXmpAiSourceType,
    hasInformalAiTag,
    primaryClassification,
  });

  const fileMeta: FileMeta = {
    name: file.name || `image.${validated.format === 'jpeg' ? 'jpg' : validated.format}`,
    size: file.size,
    mimeType: validated.mimeType,
    format: validated.format,
    formatLabel: validated.formatLabel,
    sha256: validated.sha256,
    width: dimensions.width,
    height: dimensions.height,
  };

  return {
    file: fileMeta,
    aiMarkersFound,
    primaryClassification,
    verdictHeadline,
    verdictSummary,
    markers: uniqueMarkers,
    tools,
    digitalSourceTypes,
    history,
    c2pa,
    platforms,
    metadataEntries,
    warnings,
    inspectedAt: new Date().toISOString(),
    durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
  };
}
