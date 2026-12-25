import type { C2paTrustState, MarkerStrength, PlatformAssessment } from '../types';

export interface PlatformInput {
  hasC2paAiMarker: boolean;
  c2paTrustState: C2paTrustState;
  hasIptcXmpAiSourceType: boolean;
  hasInformalAiTag: boolean;
  primaryClassification: MarkerStrength;
}

export function assessSocialPlatforms(input: PlatformInput): PlatformAssessment[] {
  const { hasC2paAiMarker, c2paTrustState, hasIptcXmpAiSourceType, hasInformalAiTag, primaryClassification } = input;
  const c2paIsBroken = c2paTrustState === 'invalid' || c2paTrustState === 'error';
  const hasStrongC2paAi = hasC2paAiMarker && !c2paIsBroken;
  const hasAnyIptcOrC2paAi = hasStrongC2paAi || hasIptcXmpAiSourceType;

  const isEditedOnly = primaryClassification === 'ai-edited';
  const isAlgorithmicOnly = primaryClassification === 'algorithmic';

  const meta: PlatformAssessment = (() => {
    if (hasStrongC2paAi && hasIptcXmpAiSourceType) {
      return {
        id: 'meta',
        name: 'Instagram, Facebook & Threads',
        sublabel: 'Meta',
        labelShown: '“AI info”',
        likelihood: isAlgorithmicOnly ? 'possible' : 'likely',
        badgeText: isAlgorithmicOnly ? 'May label' : 'Likely to label',
        reason: isEditedOnly
          ? 'Meta reads both C2PA Content Credentials and IPTC DigitalSourceType at upload. Because both signal AI-assisted editing, Meta is likely to attach an “AI info” label even though it strips file metadata afterward.'
          : 'Meta reads both C2PA Content Credentials and IPTC DigitalSourceType at upload. Both AI markers are present, so Meta is likely to display “AI info” (and re-encode away the raw metadata).',
      };
    }
    if (hasStrongC2paAi) {
      return {
        id: 'meta',
        name: 'Instagram, Facebook & Threads',
        sublabel: 'Meta',
        labelShown: '“AI info”',
        likelihood: isAlgorithmicOnly ? 'possible' : 'likely',
        badgeText: isAlgorithmicOnly ? 'May label' : 'Likely to label',
        reason:
          'Meta inspects C2PA Content Credentials on upload to apply its “AI info” label, even when standalone IPTC/XMP tags are absent.',
      };
    }
    if (hasIptcXmpAiSourceType) {
      return {
        id: 'meta',
        name: 'Instagram, Facebook & Threads',
        sublabel: 'Meta',
        labelShown: '“AI info”',
        likelihood: isAlgorithmicOnly ? 'possible' : 'likely',
        badgeText: isAlgorithmicOnly ? 'May label' : 'Likely to label',
        reason:
          'Meta reads IPTC/XMP DigitalSourceType fields during upload even without C2PA Content Credentials, so this tag alone can trigger an “AI info” label.',
      };
    }
    if (hasC2paAiMarker && c2paIsBroken) {
      return {
        id: 'meta',
        name: 'Instagram, Facebook & Threads',
        sublabel: 'Meta',
        labelShown: '“AI info”',
        likelihood: 'possible',
        badgeText: 'Uncertain',
        reason:
          'A C2PA AI marker is present, but its cryptographic validation failed. Platforms may reject, ignore, or still act on damaged credentials.',
      };
    }
    if (hasInformalAiTag) {
      return {
        id: 'meta',
        name: 'Instagram, Facebook & Threads',
        sublabel: 'Meta',
        labelShown: '“AI info”',
        likelihood: 'possible',
        badgeText: 'May label',
        reason:
          'Only informal AI tool/prompt metadata was found (no C2PA or IPTC DigitalSourceType). Automated labeling is less predictable and depends on platform heuristics or watermarks.',
      };
    }
    return {
      id: 'meta',
      name: 'Instagram, Facebook & Threads',
      sublabel: 'Meta',
      labelShown: '“AI info”',
      likelihood: 'unlikely',
      badgeText: 'Unlikely from metadata',
      reason:
        'No C2PA or IPTC/XMP AI markers were found for Meta to read at upload. Meta can still apply labels based on invisible watermarks, internal detection, or creator disclosure.',
    };
  })();

  const tiktok: PlatformAssessment = (() => {
    if (hasStrongC2paAi && !isAlgorithmicOnly) {
      return {
        id: 'tiktok',
        name: 'TikTok',
        sublabel: 'Photo & video uploads',
        labelShown: '“AI-generated”',
        likelihood: 'likely',
        badgeText: 'Likely to label',
        reason:
          'TikTok reads C2PA Content Credentials on ingest and automatically applies an “AI-generated” label when AI generation or AI editing is declared.',
      };
    }
    if (hasC2paAiMarker && c2paIsBroken) {
      return {
        id: 'tiktok',
        name: 'TikTok',
        sublabel: 'Photo & video uploads',
        labelShown: '“AI-generated”',
        likelihood: 'possible',
        badgeText: 'Uncertain',
        reason:
          'C2PA AI data is present but fails local integrity checks. TikTok may disregard invalid manifests or rely on separate detection instead.',
      };
    }
    if (hasIptcXmpAiSourceType || hasInformalAiTag || isAlgorithmicOnly) {
      return {
        id: 'tiktok',
        name: 'TikTok',
        sublabel: 'Photo & video uploads',
        labelShown: '“AI-generated”',
        likelihood: 'possible',
        badgeText: 'May label',
        reason:
          'TikTok relies primarily on C2PA Content Credentials (plus self-disclosure and internal detection) rather than standalone IPTC/XMP or PNG text tags.',
      };
    }
    return {
      id: 'tiktok',
      name: 'TikTok',
      sublabel: 'Photo & video uploads',
      labelShown: '“AI-generated”',
      likelihood: 'unlikely',
      badgeText: 'Unlikely from metadata',
      reason:
        'No C2PA AI markers were found. TikTok still requires self-disclosure for realistic AI content and may apply labels via invisible watermarks or classifiers.',
    };
  })();

  const youtube: PlatformAssessment = (() => {
    if (hasStrongC2paAi && !isAlgorithmicOnly) {
      return {
        id: 'youtube',
        name: 'YouTube',
        sublabel: 'Synthetic & altered content',
        labelShown: '“Altered or synthetic content”',
        likelihood: 'possible',
        badgeText: 'May label',
        reason:
          'YouTube reads C2PA metadata for synthetic/altered content alongside creator disclosures. Labels are primarily surfaced on video/Shorts uploads, and YouTube also checks provenance signals on assets.',
      };
    }
    if (hasC2paAiMarker && c2paIsBroken) {
      return {
        id: 'youtube',
        name: 'YouTube',
        sublabel: 'Synthetic & altered content',
        labelShown: '“Altered or synthetic content”',
        likelihood: 'possible',
        badgeText: 'Uncertain',
        reason:
          'A C2PA AI marker is present, but failed local integrity checks. YouTube may ignore damaged manifests and rely on creator disclosure or separate detection.',
      };
    }
    if (hasAnyIptcOrC2paAi || hasInformalAiTag) {
      return {
        id: 'youtube',
        name: 'YouTube',
        sublabel: 'Synthetic & altered content',
        labelShown: '“Altered or synthetic content”',
        likelihood: 'possible',
        badgeText: 'Uncertain',
        reason:
          'YouTube prioritizes C2PA credentials and creator self-disclosure rather than standalone IPTC/XMP or PNG text metadata on still images.',
      };
    }
    return {
      id: 'youtube',
      name: 'YouTube',
      sublabel: 'Synthetic & altered content',
      labelShown: '“Altered or synthetic content”',
      likelihood: 'unlikely',
      badgeText: 'Unlikely from metadata',
      reason:
        'No C2PA AI provenance markers were detected. Creators are still expected to disclose realistic altered or synthetic media when uploading.',
    };
  })();

  const linkedin: PlatformAssessment = (() => {
    if (hasStrongC2paAi) {
      return {
        id: 'linkedin',
        name: 'LinkedIn',
        sublabel: 'Content Credentials',
        labelShown: '“CR” icon',
        likelihood: 'likely',
        badgeText: 'Likely to show CR',
        reason:
          'LinkedIn checks C2PA Content Credentials on upload and displays a clickable “CR” icon showing the tool and edit history — provided LinkedIn trusts the signing certificate.',
      };
    }
    if (hasC2paAiMarker && c2paIsBroken) {
      return {
        id: 'linkedin',
        name: 'LinkedIn',
        sublabel: 'Content Credentials',
        labelShown: '“CR” icon',
        likelihood: 'unlikely',
        badgeText: 'Unlikely (invalid C2PA)',
        reason:
          'LinkedIn requires valid, trusted C2PA signatures to display the “CR” Content Credentials icon. Failed validation typically suppresses the badge.',
      };
    }
    if (hasIptcXmpAiSourceType || hasInformalAiTag) {
      return {
        id: 'linkedin',
        name: 'LinkedIn',
        sublabel: 'Content Credentials',
        labelShown: '“CR” icon',
        likelihood: 'unlikely',
        badgeText: 'Unlikely from IPTC/XMP',
        reason:
          'LinkedIn’s “CR” badge is driven by C2PA Content Credentials, not standalone IPTC/XMP or PNG text tags.',
      };
    }
    return {
      id: 'linkedin',
      name: 'LinkedIn',
      sublabel: 'Content Credentials',
      labelShown: '“CR” icon',
      likelihood: 'unlikely',
      badgeText: 'Unlikely from metadata',
      reason:
        'No C2PA Content Credentials were found, so LinkedIn would not display a “CR” provenance icon based on this file.',
    };
  })();

  const hasAnyAiSignal = hasC2paAiMarker || hasIptcXmpAiSourceType || hasInformalAiTag;

  const x: PlatformAssessment = {
    id: 'x',
    name: 'X',
    sublabel: 'Formerly Twitter',
    labelShown: 'No standard AI badge',
    likelihood: 'unlikely',
    badgeText: hasAnyAiSignal ? 'Unlikely automatically' : 'Unlikely from metadata',
    reason: hasAnyAiSignal
      ? 'X does not consistently apply automatic AI labels from C2PA or IPTC/XMP metadata on regular posts. Context typically relies on Community Notes, policies, or paid-ad disclosures.'
      : 'No AI metadata markers were found, and X does not routinely auto-label regular posts from embedded metadata anyway (relying instead on Community Notes and policies).',
  };

  return [meta, tiktok, youtube, linkedin, x];
}
