import type { SupportedFormat } from '../types';
import { computeSha256Hex } from './fileValidation.ts';

export interface StripOptions {
  /** Preserve embedded ICC color profiles (APP2 ICC_PROFILE, PNG iCCP, WebP ICCP). Defaults to true. */
  keepColorProfile?: boolean;
}

export interface RemovedChunkSummary {
  label: string;
  count: number;
  bytes: number;
}

export interface StripResult {
  blob: Blob;
  buffer: ArrayBuffer;
  fileName: string;
  mimeType: string;
  format: SupportedFormat;
  originalSize: number;
  cleanedSize: number;
  bytesRemoved: number;
  removedItems: RemovedChunkSummary[];
  sha256: string;
  keptColorProfile: boolean;
}

const latin1Decoder = new TextDecoder('iso-8859-1');

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const output = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    output.set(p, offset);
    offset += p.byteLength;
  }
  return output;
}

function recordRemoval(map: Map<string, RemovedChunkSummary>, label: string, bytes: number): void {
  const existing = map.get(label);
  if (existing) {
    existing.count += 1;
    existing.bytes += bytes;
  } else {
    map.set(label, { label, count: 1, bytes });
  }
}

function formatInfoFor(format: SupportedFormat): { mime: string; ext: string } {
  switch (format) {
    case 'jpeg':
      return { mime: 'image/jpeg', ext: 'jpg' };
    case 'png':
      return { mime: 'image/png', ext: 'png' };
    case 'webp':
      return { mime: 'image/webp', ext: 'webp' };
  }
}

export function buildCleanFilename(originalName: string, format: SupportedFormat): string {
  const { ext } = formatInfoFor(format);
  const trimmed = originalName.trim() || `image.${ext}`;
  const lastDot = trimmed.lastIndexOf('.');
  const base = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  const safeBase = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'image';
  return safeBase.endsWith('-clean') ? `${safeBase}.${ext}` : `${safeBase}-clean.${ext}`;
}

function classifyJpegApp1(payload: Uint8Array): string {
  if (payload.length >= 6 && latin1Decoder.decode(payload.subarray(0, 6)) === 'Exif\0\0') {
    return 'EXIF metadata (APP1)';
  }
  if (payload.length >= 29 && latin1Decoder.decode(payload.subarray(0, 29)) === 'http://ns.adobe.com/xap/1.0/\0') {
    return 'XMP metadata (APP1)';
  }
  if (
    payload.length >= 35 &&
    latin1Decoder.decode(payload.subarray(0, 35)) === 'http://ns.adobe.com/xmp/extension/\0'
  ) {
    return 'Extended XMP metadata (APP1)';
  }
  return 'Application metadata (APP1)';
}

function isIccProfileSegment(payload: Uint8Array): boolean {
  const prefix = 'ICC_PROFILE\0';
  return payload.length >= prefix.length && latin1Decoder.decode(payload.subarray(0, prefix.length)) === prefix;
}

/**
 * Losslessly strips metadata segments (APP1 EXIF/XMP, APP11 C2PA/JUMBF, APP13 Photoshop/IPTC,
 * misc APPn, COM, and trailing bytes after EOI) from baseline and progressive JPEGs.
 * Keeps JFIF (APP0), Adobe color transform (APP14), optional ICC_PROFILE (APP2),
 * quantization/Huffman tables, and entropy-coded pixel scans intact.
 */
function stripJpeg(
  bytes: Uint8Array,
  keepColorProfile: boolean,
  removed: Map<string, RemovedChunkSummary>
): { cleaned: Uint8Array<ArrayBuffer>; keptColorProfile: boolean } {
  const parts: Uint8Array[] = [];
  let keptIcc = false;

  // Copy SOI (FF D8)
  parts.push(bytes.subarray(0, 2));
  let pos = 2;
  let sawEoi = false;

  while (pos < bytes.length) {
    const markerStart = pos;
    if (bytes[pos] !== 0xff) {
      // Unexpected non-marker byte; copy remainder safely and stop.
      parts.push(bytes.subarray(pos));
      sawEoi = true;
      break;
    }

    while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
    if (pos >= bytes.length) break;

    const marker = bytes[pos];
    pos += 1;

    // EOI (End of Image)
    if (marker === 0xd9) {
      parts.push(bytes.subarray(markerStart, pos));
      sawEoi = true;
      break;
    }

    // Standalone markers without length (TEM, RST0..RST7)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(markerStart, pos));
      continue;
    }

    if (pos + 2 > bytes.length) break;
    const segLen = readUint16BE(bytes, pos);
    const segEnd = pos + segLen;
    if (segLen < 2 || segEnd > bytes.length) {
      parts.push(bytes.subarray(markerStart));
      sawEoi = true;
      break;
    }

    const payload = bytes.subarray(pos + 2, segEnd);
    const totalSegBytes = segEnd - markerStart;

    // SOS (Start of Scan): copy scan header + entropy-coded image data verbatim.
    // Looping afterward handles progressive JPEGs with multiple SOS scans.
    if (marker === 0xda) {
      let scanPos = segEnd;
      while (scanPos < bytes.length) {
        if (bytes[scanPos] !== 0xff) {
          scanPos += 1;
          continue;
        }
        // Skip fill 0xFF bytes.
        let mPos = scanPos;
        while (mPos < bytes.length && bytes[mPos] === 0xff) mPos += 1;
        if (mPos >= bytes.length) {
          scanPos = bytes.length;
          break;
        }
        const nextMarker = bytes[mPos];
        // Stuffed byte (FF 00) or restart marker (RST0..RST7) stays inside scan data.
        if (nextMarker === 0x00 || (nextMarker >= 0xd0 && nextMarker <= 0xd7)) {
          scanPos = mPos + 1;
          continue;
        }
        // Real marker ends the current scan; leave scanPos pointing at it.
        break;
      }
      parts.push(bytes.subarray(markerStart, scanPos));
      pos = scanPos;
      continue;
    }

    // Metadata segments to strip
    if (marker === 0xe1) {
      recordRemoval(removed, classifyJpegApp1(payload), totalSegBytes);
    } else if (marker === 0xeb) {
      recordRemoval(removed, 'C2PA / JUMBF credentials (APP11)', totalSegBytes);
    } else if (marker === 0xed) {
      recordRemoval(removed, 'IPTC / Photoshop metadata (APP13)', totalSegBytes);
    } else if (marker === 0xfe) {
      recordRemoval(removed, 'JPEG comment (COM)', totalSegBytes);
    } else if (marker === 0xe2) {
      if (keepColorProfile && isIccProfileSegment(payload)) {
        keptIcc = true;
        parts.push(bytes.subarray(markerStart, segEnd));
      } else {
        recordRemoval(
          removed,
          isIccProfileSegment(payload) ? 'ICC color profile (APP2)' : 'Application metadata (APP2)',
          totalSegBytes
        );
      }
    } else if ((marker >= 0xe3 && marker <= 0xea) || marker === 0xec || marker === 0xef) {
      recordRemoval(removed, `Application metadata (APP${marker - 0xe0})`, totalSegBytes);
    } else {
      // Keep APP0 (JFIF), APP14 (Adobe color transform), DQT, DHT, SOF*, DRI, etc.
      parts.push(bytes.subarray(markerStart, segEnd));
    }

    pos = segEnd;
  }

  // Drop any trailing metadata/garbage appended after EOI.
  if (sawEoi && pos < bytes.length) {
    recordRemoval(removed, 'Trailing data after EOI', bytes.length - pos);
  }

  return { cleaned: concatUint8Arrays(parts), keptColorProfile: keptIcc };
}

const PNG_ALWAYS_STRIP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'caBX', 'jUMB', 'jumd', 'tIME']);

function classifyPngChunk(type: string): string {
  switch (type) {
    case 'caBX':
    case 'jUMB':
    case 'jumd':
      return `C2PA / JUMBF chunk (${type})`;
    case 'iTXt':
      return 'International text / XMP (iTXt)';
    case 'tEXt':
      return 'Text metadata (tEXt)';
    case 'zTXt':
      return 'Compressed text metadata (zTXt)';
    case 'eXIf':
      return 'EXIF metadata (eXIf)';
    case 'tIME':
      return 'Timestamp chunk (tIME)';
    case 'iCCP':
      return 'ICC color profile (iCCP)';
    default:
      return `Metadata chunk (${type})`;
  }
}

/**
 * Losslessly strips metadata chunks from PNG files (caBX C2PA, iTXt/tEXt/zTXt XMP & AI prompts,
 * eXIf, tIME, optional iCCP, and trailing bytes after IEND).
 */
function stripPng(
  bytes: Uint8Array,
  keepColorProfile: boolean,
  removed: Map<string, RemovedChunkSummary>
): { cleaned: Uint8Array<ArrayBuffer>; keptColorProfile: boolean } {
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let pos = 8;
  let keptIcc = false;

  while (pos + 12 <= bytes.length) {
    const length = readUint32BE(bytes, pos);
    const type = latin1Decoder.decode(bytes.subarray(pos + 4, pos + 8));
    const end = pos + 12 + length;
    if (end > bytes.length) {
      parts.push(bytes.subarray(pos));
      pos = bytes.length;
      break;
    }

    if (PNG_ALWAYS_STRIP.has(type)) {
      recordRemoval(removed, classifyPngChunk(type), end - pos);
    } else if (type === 'iCCP') {
      if (keepColorProfile) {
        keptIcc = true;
        parts.push(bytes.subarray(pos, end));
      } else {
        recordRemoval(removed, classifyPngChunk(type), end - pos);
      }
    } else {
      parts.push(bytes.subarray(pos, end));
    }

    pos = end;
    if (type === 'IEND') break;
  }

  if (pos < bytes.length) {
    recordRemoval(removed, 'Trailing data after IEND', bytes.length - pos);
  }

  return { cleaned: concatUint8Arrays(parts), keptColorProfile: keptIcc };
}

const WEBP_ALWAYS_STRIP = new Set(['EXIF', 'XMP ', 'C2PA', 'JUMB']);

function classifyWebpChunk(fourCC: string): string {
  switch (fourCC) {
    case 'XMP ':
      return 'XMP metadata (XMP)';
    case 'EXIF':
      return 'EXIF metadata (EXIF)';
    case 'C2PA':
    case 'JUMB':
      return `C2PA / JUMBF chunk (${fourCC})`;
    case 'ICCP':
      return 'ICC color profile (ICCP)';
    default:
      return `Metadata chunk (${fourCC.trim()})`;
  }
}

/**
 * Losslessly strips metadata chunks from WebP RIFF containers (EXIF, XMP , C2PA, JUMB, optional ICCP),
 * clears stale VP8X feature flags, drops VP8X when no extended flags remain, and updates the RIFF size header.
 */
function stripWebp(
  bytes: Uint8Array,
  keepColorProfile: boolean,
  removed: Map<string, RemovedChunkSummary>
): { cleaned: Uint8Array<ArrayBuffer>; keptColorProfile: boolean } {
  let pos = 12;
  let keptIcc = false;
  let strippedExif = false;
  let strippedXmp = false;
  let strippedIcc = false;

  const keptChunks: Array<{ fourCC: string; bytes: Uint8Array }> = [];

  while (pos + 8 <= bytes.length) {
    const fourCC = latin1Decoder.decode(bytes.subarray(pos, pos + 4));
    const size = readUint32LE(bytes, pos + 4);
    const pad = size % 2;
    const end = pos + 8 + size + pad;
    if (pos + 8 + size > bytes.length) {
      break;
    }
    const safeEnd = Math.min(end, bytes.length);
    const rawChunk = bytes.subarray(pos, safeEnd);

    if (WEBP_ALWAYS_STRIP.has(fourCC)) {
      if (fourCC === 'EXIF') strippedExif = true;
      if (fourCC === 'XMP ') strippedXmp = true;
      recordRemoval(removed, classifyWebpChunk(fourCC), safeEnd - pos);
    } else if (fourCC === 'ICCP') {
      if (keepColorProfile) {
        keptIcc = true;
        keptChunks.push({ fourCC, bytes: rawChunk });
      } else {
        strippedIcc = true;
        recordRemoval(removed, classifyWebpChunk(fourCC), safeEnd - pos);
      }
    } else {
      keptChunks.push({ fourCC, bytes: rawChunk });
    }

    pos = safeEnd;
  }

  // Update VP8X flags to match stripped chunks; drop redundant VP8X when no feature bits remain.
  const finalChunks: Uint8Array[] = [];
  for (const chunk of keptChunks) {
    if (chunk.fourCC === 'VP8X' && chunk.bytes.length >= 18) {
      const copy = new Uint8Array(chunk.bytes);
      let flags = copy[8];
      if (strippedExif) flags &= ~0x08; // EXIF bit
      if (strippedXmp) flags &= ~0x04; // XMP bit
      if (strippedIcc) flags &= ~0x20; // ICCP bit
      copy[8] = flags;
      if (flags === 0) {
        continue;
      }
      finalChunks.push(copy);
    } else {
      finalChunks.push(chunk.bytes);
    }
  }

  const header = new Uint8Array(12);
  header.set(bytes.subarray(0, 12));
  const cleaned = concatUint8Arrays([header, ...finalChunks]);
  writeUint32LE(cleaned, 4, cleaned.byteLength - 8);

  return { cleaned, keptColorProfile: keptIcc };
}

export async function stripImageMetadata(
  buffer: ArrayBuffer,
  format: SupportedFormat,
  originalName: string,
  options: StripOptions = {}
): Promise<StripResult> {
  const keepColorProfile = options.keepColorProfile ?? true;
  const bytes = new Uint8Array(buffer);
  const removed = new Map<string, RemovedChunkSummary>();

  const { cleaned, keptColorProfile } =
    format === 'jpeg'
      ? stripJpeg(bytes, keepColorProfile, removed)
      : format === 'png'
        ? stripPng(bytes, keepColorProfile, removed)
        : stripWebp(bytes, keepColorProfile, removed);

  const { mime } = formatInfoFor(format);
  const cleanedBuffer = cleaned.buffer;
  const blob = new Blob([cleanedBuffer], { type: mime });
  const sha256 = await computeSha256Hex(cleanedBuffer);

  return {
    blob,
    buffer: cleanedBuffer,
    fileName: buildCleanFilename(originalName, format),
    mimeType: mime,
    format,
    originalSize: buffer.byteLength,
    cleanedSize: cleanedBuffer.byteLength,
    bytesRemoved: Math.max(0, buffer.byteLength - cleanedBuffer.byteLength),
    removedItems: [...removed.values()],
    sha256,
    keptColorProfile,
  };
}
