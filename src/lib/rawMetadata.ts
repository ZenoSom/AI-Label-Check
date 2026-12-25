import type { RawMetadataResult, SupportedFormat } from '../types';
import { describeAction, describeDigitalSourceType, isAiSourceCategory, matchKnownAiTool } from './digitalSourceTypes';

const MAX_TEXT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB cap per text/XMP chunk
const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024;
const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';

const AI_TEXT_KEYS = new Set([
  'parameters',
  'prompt',
  'workflow',
  'negative prompt',
  'comfyui',
  'sd-metadata',
  'generation_data',
  'ai_metadata',
  'model',
]);

const SOFTWARE_TEXT_KEYS = new Set(['software', 'creator tool', 'creatortool', 'source', 'generator', 'author']);

const latin1Decoder = new TextDecoder('iso-8859-1');
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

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

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function findZeroByte(bytes: Uint8Array, start: number, end: number): number {
  for (let i = start; i < end; i += 1) {
    if (bytes[i] === 0) return i;
  }
  return -1;
}

function truncatePreview(value: string, maxLen = 400): string {
  const clean = value.replace(/\0/g, '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}… (${clean.length.toLocaleString()} chars)`;
}

async function inflateZlib(compressed: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const stream = new DecompressionStream('deflate');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const writePromise = writer.write(copy).then(() => writer.close());

    const reader = stream.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_DECOMPRESSED_BYTES) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
    }

    await writePromise;
    const output = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return output;
  } catch {
    return null;
  }
}

function pushUnique(list: string[], value: string | null | undefined): void {
  const clean = value?.replace(/\0/g, '').trim();
  if (!clean) return;
  if (!list.includes(clean)) {
    list.push(clean);
  }
}

function parseIptcIimDataset(data: Uint8Array, result: RawMetadataResult): void {
  let offset = 0;
  while (offset + 5 <= data.length) {
    if (data[offset] !== 0x1c) {
      offset += 1;
      continue;
    }
    const record = data[offset + 1];
    const dataset = data[offset + 2];
    const sizeRaw = readUint16BE(data, offset + 3);
    offset += 5;

    let length = sizeRaw;
    if (sizeRaw & 0x8000) {
      const extLen = sizeRaw & 0x7fff;
      if (extLen === 0 || extLen > 4 || offset + extLen > data.length) break;
      length = 0;
      for (let i = 0; i < extLen; i += 1) {
        length = length * 256 + data[offset + i];
      }
      offset += extLen;
    }

    if (offset + length > data.length) break;
    const valueBytes = data.subarray(offset, offset + length);
    offset += length;

    if (record !== 2) continue;
    const text = utf8Decoder.decode(valueBytes).trim();
    if (!text) continue;

    switch (dataset) {
      case 65: // OriginatingProgram
        result.entries.push({ group: 'IPTC', key: 'OriginatingProgram', value: truncatePreview(text) });
        result.softwareTags.push({ key: 'IPTC:OriginatingProgram', value: text, source: 'IPTC' });
        pushUnique(result.creatorTools, text);
        break;
      case 70: // ProgramVersion
        result.entries.push({ group: 'IPTC', key: 'ProgramVersion', value: truncatePreview(text) });
        break;
      case 80: // By-line
        result.entries.push({ group: 'IPTC', key: 'Byline', value: truncatePreview(text) });
        break;
      case 110: // Credit
        result.entries.push({ group: 'IPTC', key: 'Credit', value: truncatePreview(text) });
        pushUnique(result.credits, text);
        break;
      case 115: // Source
        result.entries.push({ group: 'IPTC', key: 'Source', value: truncatePreview(text) });
        break;
      case 40: // SpecialInstructions
        result.entries.push({ group: 'IPTC', key: 'SpecialInstructions', value: truncatePreview(text) });
        break;
      case 120: // Caption-Abstract
        result.entries.push({ group: 'IPTC', key: 'Caption', value: truncatePreview(text) });
        break;
      default:
        break;
    }
  }
}

function parsePhotoshopApp13(segment: Uint8Array, result: RawMetadataResult): void {
  const sig = 'Photoshop 3.0\0';
  if (segment.length <= sig.length) return;
  const header = latin1Decoder.decode(segment.subarray(0, sig.length));
  if (header !== sig) return;

  let offset = sig.length;
  while (offset + 12 <= segment.length) {
    const marker = latin1Decoder.decode(segment.subarray(offset, offset + 4));
    if (marker !== '8BIM') break;
    const resourceId = readUint16BE(segment, offset + 4);
    offset += 6;

    const nameLen = segment[offset];
    offset += 1 + nameLen;
    if ((1 + nameLen) % 2 !== 0) offset += 1; // pad to even byte
    if (offset + 4 > segment.length) break;

    const dataLen = readUint32BE(segment, offset);
    offset += 4;
    if (offset + dataLen > segment.length) break;

    if (resourceId === 0x0404) {
      parseIptcIimDataset(segment.subarray(offset, offset + dataLen), result);
    }

    offset += dataLen;
    if (dataLen % 2 !== 0) offset += 1;
  }
}

function extractJpegSegments(bytes: Uint8Array, result: RawMetadataResult): void {
  let offset = 2; // Skip FF D8
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset += 1;

    // SOS (Start of Scan) or EOI (End of Image) ends header metadata.
    if (marker === 0xda || marker === 0xd9) break;
    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (offset + 2 > bytes.length) break;
    const segLen = readUint16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.length) break;

    const payload = bytes.subarray(offset + 2, offset + segLen);
    offset += segLen;

    if (marker === 0xe1 && payload.length > XMP_HEADER.length && payload.length <= MAX_TEXT_CHUNK_BYTES) {
      const header = latin1Decoder.decode(payload.subarray(0, XMP_HEADER.length));
      if (header === XMP_HEADER) {
        const xml = utf8Decoder.decode(payload.subarray(XMP_HEADER.length));
        if (xml.trim()) result.xmpPackets.push(xml);
      }
    } else if (marker === 0xed) {
      parsePhotoshopApp13(payload, result);
    }
  }
}

function recordPngTextPair(key: string, value: string, result: RawMetadataResult): void {
  const cleanKey = key.trim();
  const cleanValue = value.replace(/\0/g, '').trim();
  if (!cleanKey || !cleanValue) return;

  const lowerKey = cleanKey.toLowerCase();
  if (lowerKey === 'xml:com.adobe.xmp' || (cleanValue.includes('<x:xmpmeta') && cleanValue.includes('rdf:RDF'))) {
    result.xmpPackets.push(cleanValue);
    return;
  }

  result.entries.push({
    group: 'PNG Text',
    key: cleanKey,
    value: truncatePreview(cleanValue),
  });

  if (SOFTWARE_TEXT_KEYS.has(lowerKey)) {
    result.softwareTags.push({ key: `PNG:${cleanKey}`, value: cleanValue, source: 'PNG Text' });
    pushUnique(result.creatorTools, cleanValue);
  }

  if (AI_TEXT_KEYS.has(lowerKey)) {
    result.aiTextHints.push({ key: `PNG:${cleanKey}`, value: truncatePreview(cleanValue, 320), source: 'PNG Text' });
  } else if (
    (lowerKey === 'comment' || lowerKey === 'description' || lowerKey === 'usercomment') &&
    (/\bnegative prompt:/i.test(cleanValue) ||
      (/\bsteps:\s*\d+/i.test(cleanValue) && /\bsampler:/i.test(cleanValue)) ||
      /\bcfg scale:/i.test(cleanValue) ||
      (cleanValue.includes('"class_type"') && cleanValue.includes('"inputs"')))
  ) {
    result.aiTextHints.push({ key: `PNG:${cleanKey}`, value: truncatePreview(cleanValue, 320), source: 'PNG Text' });
  }
}

async function extractPngChunks(bytes: Uint8Array, result: RawMetadataResult): Promise<void> {
  let offset = 8; // Skip PNG signature
  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);
    const type = latin1Decoder.decode(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    const data = bytes.subarray(dataStart, dataEnd);
    offset = dataEnd + 4; // Skip CRC

    if (type === 'IEND') break;
    if (data.length > MAX_TEXT_CHUNK_BYTES) continue;

    if (type === 'tEXt') {
      const sep = findZeroByte(data, 0, data.length);
      if (sep > 0) {
        const key = latin1Decoder.decode(data.subarray(0, sep));
        const val = latin1Decoder.decode(data.subarray(sep + 1));
        recordPngTextPair(key, val, result);
      }
    } else if (type === 'zTXt') {
      const sep = findZeroByte(data, 0, data.length);
      if (sep > 0 && sep + 2 <= data.length) {
        const key = latin1Decoder.decode(data.subarray(0, sep));
        const compressionMethod = data[sep + 1];
        if (compressionMethod === 0) {
          const inflated = await inflateZlib(data.subarray(sep + 2));
          if (inflated) {
            recordPngTextPair(key, utf8Decoder.decode(inflated), result);
          } else {
            result.parseNotes.push(`Skipped compressed PNG zTXt chunk “${key}” (could not decompress).`);
          }
        }
      }
    } else if (type === 'iTXt') {
      const keyEnd = findZeroByte(data, 0, data.length);
      if (keyEnd <= 0 || keyEnd + 3 > data.length) continue;
      const key = latin1Decoder.decode(data.subarray(0, keyEnd));
      const compressionFlag = data[keyEnd + 1];
      const compressionMethod = data[keyEnd + 2];

      const langEnd = findZeroByte(data, keyEnd + 3, data.length);
      if (langEnd < 0) continue;
      const transEnd = findZeroByte(data, langEnd + 1, data.length);
      if (transEnd < 0) continue;

      const textBytes = data.subarray(transEnd + 1);
      if (compressionFlag === 0) {
        recordPngTextPair(key, utf8Decoder.decode(textBytes), result);
      } else if (compressionFlag === 1 && compressionMethod === 0) {
        const inflated = await inflateZlib(textBytes);
        if (inflated) {
          recordPngTextPair(key, utf8Decoder.decode(inflated), result);
        } else {
          result.parseNotes.push(`Skipped compressed PNG iTXt chunk “${key}” (could not decompress).`);
        }
      }
    }
  }
}

function extractWebpChunks(bytes: Uint8Array, result: RawMetadataResult): void {
  if (bytes.length < 12) return;
  let offset = 12; // Skip RIFF <size> WEBP
  while (offset + 8 <= bytes.length) {
    const fourCC = latin1Decoder.decode(bytes.subarray(offset, offset + 4));
    const chunkSize = readUint32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > bytes.length) break;

    if (fourCC === 'XMP ' && chunkSize <= MAX_TEXT_CHUNK_BYTES) {
      const xml = utf8Decoder.decode(bytes.subarray(dataStart, dataEnd));
      if (xml.trim()) result.xmpPackets.push(xml);
    }

    offset = dataEnd + (chunkSize % 2); // RIFF chunks are padded to even sizes
  }
}

function getLocalName(nodeName: string): string {
  const idx = nodeName.indexOf(':');
  return idx >= 0 ? nodeName.slice(idx + 1) : nodeName;
}

function extractLiValues(el: Element): string[] {
  const items: string[] = [];
  const children = el.getElementsByTagName('*');
  for (let i = 0; i < children.length; i += 1) {
    if (getLocalName(children[i].tagName) === 'li') {
      const resource = children[i].getAttribute('rdf:resource');
      const text = (resource || children[i].textContent || '').trim();
      if (text) items.push(text);
    }
  }
  if (items.length === 0) {
    const resource = el.getAttribute('rdf:resource');
    const text = (resource || el.textContent || '').trim();
    if (text) items.push(text);
  }
  return items;
}

function parseXmpPacket(xml: string, result: RawMetadataResult): void {
  if (typeof DOMParser === 'undefined') return;
  // Strip trailing NUL bytes / XMP packet wrapper padding if present
  const trimmed = xml.replace(/\0/g, '').trim();
  const parser = new DOMParser();
  const doc = parser.parseFromString(trimmed, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    result.parseNotes.push('One XMP metadata packet could not be parsed as well-formed XML.');
    return;
  }

  const allElements = doc.getElementsByTagName('*');
  for (let i = 0; i < allElements.length; i += 1) {
    const el = allElements[i];

    // Check attributes on rdf:Description and nested elements.
    for (let a = 0; a < el.attributes.length; a += 1) {
      const attr = el.attributes[a];
      const attrLocal = getLocalName(attr.name).toLowerCase();
      const attrValue = attr.value.trim();
      if (!attrValue) continue;

      if (attrLocal === 'digitalsourcetype') {
        pushUnique(result.digitalSourceTypes, attrValue);
        result.entries.push({ group: 'XMP', key: attr.name, value: attrValue });
      } else if (attrLocal === 'creatortool') {
        pushUnique(result.creatorTools, attrValue);
        result.softwareTags.push({ key: attr.name, value: attrValue, source: 'XMP' });
        result.entries.push({ group: 'XMP', key: attr.name, value: attrValue });
      } else if (attrLocal === 'credit') {
        pushUnique(result.credits, attrValue);
        result.entries.push({ group: 'XMP', key: attr.name, value: attrValue });
      } else if (attrLocal === 'software') {
        result.softwareTags.push({ key: attr.name, value: attrValue, source: 'XMP' });
        result.entries.push({ group: 'XMP', key: attr.name, value: attrValue });
      } else if (attrLocal === 'datamining') {
        result.entries.push({ group: 'XMP', key: attr.name, value: attrValue });
      }
    }

    const local = getLocalName(el.tagName).toLowerCase();

    if (local === 'digitalsourcetype') {
      for (const val of extractLiValues(el)) {
        pushUnique(result.digitalSourceTypes, val);
        result.entries.push({ group: 'XMP', key: el.tagName, value: val });
      }
    } else if (local === 'creatortool') {
      const val = (el.textContent || '').trim();
      if (val) {
        pushUnique(result.creatorTools, val);
        result.softwareTags.push({ key: el.tagName, value: val, source: 'XMP' });
        result.entries.push({ group: 'XMP', key: el.tagName, value: truncatePreview(val) });
      }
    } else if (local === 'credit') {
      const val = (el.textContent || '').trim();
      if (val) {
        pushUnique(result.credits, val);
        result.entries.push({ group: 'XMP', key: el.tagName, value: truncatePreview(val) });
      }
    } else if (local === 'creator' && el.children.length > 0) {
      for (const val of extractLiValues(el)) {
        result.entries.push({ group: 'XMP', key: el.tagName, value: truncatePreview(val) });
      }
    } else if (local === 'description' && getLocalName(el.parentElement?.tagName || '').toLowerCase() !== 'rdf') {
      const vals = extractLiValues(el);
      if (vals.length > 0 && el.tagName.toLowerCase().startsWith('dc:')) {
        for (const val of vals) {
          result.entries.push({ group: 'XMP', key: el.tagName, value: truncatePreview(val) });
        }
      }
    } else if (local === 'history') {
      extractXmpHistory(el, result);
    }
  }
}

function extractXmpHistory(historyEl: Element, result: RawMetadataResult): void {
  const children = historyEl.getElementsByTagName('*');
  for (let i = 0; i < children.length; i += 1) {
    const li = children[i];
    if (getLocalName(li.tagName) !== 'li') continue;

    let action: string | null = null;
    let when: string | null = null;
    let softwareAgent: string | null = null;
    let changed: string | null = null;
    let parameters: string | null = null;
    let digitalSourceType: string | null = null;

    // Attributes form (compact XMP)
    for (let a = 0; a < li.attributes.length; a += 1) {
      const attr = li.attributes[a];
      const name = getLocalName(attr.name).toLowerCase();
      const val = attr.value.trim();
      if (!val) continue;
      if (name === 'action') action = val;
      else if (name === 'when') when = val;
      else if (name === 'softwareagent') softwareAgent = val;
      else if (name === 'changed') changed = val;
      else if (name === 'parameters') parameters = val;
      else if (name === 'digitalsourcetype') digitalSourceType = val;
    }

    // Child element form (expanded XMP)
    const nested = li.children;
    for (let c = 0; c < nested.length; c += 1) {
      const child = nested[c];
      const name = getLocalName(child.tagName).toLowerCase();
      const val = (child.getAttribute('rdf:resource') || child.textContent || '').trim();
      if (!val) continue;
      if (name === 'action') action = val;
      else if (name === 'when') when = val;
      else if (name === 'softwareagent') softwareAgent = val;
      else if (name === 'changed') changed = val;
      else if (name === 'parameters') parameters = val;
      else if (name === 'digitalsourcetype') digitalSourceType = val;
    }

    if (softwareAgent) {
      softwareAgent = softwareAgent.replace(/^["']+|["']+$/g, '').trim() || null;
    }
    if (changed) {
      changed = changed.replace(/^["']+|["']+$/g, '').trim() || null;
    }
    if (parameters) {
      parameters = parameters.replace(/^["']+|["']+$/g, '').trim() || null;
    }
    if (!action && !softwareAgent && !when && !parameters) continue;

    const dstInfo = digitalSourceType ? describeDigitalSourceType(digitalSourceType) : null;
    const matchedTool = softwareAgent ? matchKnownAiTool(softwareAgent) : null;
    const isAiRelated =
      (dstInfo ? isAiSourceCategory(dstInfo.category) : false) ||
      Boolean(matchedTool) ||
      (parameters ? /\b(generative|prompt-to-image|ai\b|firefly|midjourney|diffusion)/i.test(parameters) : false);

    const descParts: string[] = [];
    if (changed) descParts.push(`Changed: ${changed}`);
    if (parameters) descParts.push(`Parameters: ${parameters}`);

    result.xmpHistory.push({
      source: 'XMP',
      action: action || 'modified',
      actionLabel: describeAction(action || 'modified'),
      when,
      softwareAgent,
      digitalSourceType,
      digitalSourceTypeLabel: dstInfo ? dstInfo.label : null,
      description: descParts.length > 0 ? descParts.join(' · ') : null,
      isAiRelated,
    });

    if (softwareAgent) {
      pushUnique(result.creatorTools, softwareAgent);
    }
    if (digitalSourceType) {
      pushUnique(result.digitalSourceTypes, digitalSourceType);
    }
  }
}

export async function extractRawMetadata(buffer: ArrayBuffer, format: SupportedFormat): Promise<RawMetadataResult> {
  const bytes = new Uint8Array(buffer);
  const result: RawMetadataResult = {
    xmpPackets: [],
    digitalSourceTypes: [],
    creatorTools: [],
    credits: [],
    softwareTags: [],
    aiTextHints: [],
    xmpHistory: [],
    entries: [],
    parseNotes: [],
  };

  if (format === 'jpeg') {
    extractJpegSegments(bytes, result);
  } else if (format === 'png') {
    await extractPngChunks(bytes, result);
  } else if (format === 'webp') {
    extractWebpChunks(bytes, result);
  }

  for (const xml of result.xmpPackets) {
    parseXmpPacket(xml, result);
  }

  return result;
}
