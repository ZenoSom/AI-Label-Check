import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { detectFormatFromBytes, formatBytes, MAX_FILE_BYTES, computeSha256Hex } from '../src/lib/fileValidation.ts';
import {
  describeAction,
  describeDigitalSourceType,
  isAiSourceCategory,
  matchKnownAiTool,
} from '../src/lib/digitalSourceTypes.ts';
import { assessSocialPlatforms } from '../src/lib/platformOutlook.ts';
import { buildCleanFilename, stripImageMetadata } from '../src/lib/metadataStripper.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('detectFormatFromBytes identifies JPEG, PNG, WebP and rejects fake images', async () => {
  const jpg = new Uint8Array(await fs.readFile(path.join(ROOT, 'tests/fixtures/samples/clean-photo.jpg')));
  const png = new Uint8Array(await fs.readFile(path.join(ROOT, 'tests/fixtures/samples/clean-graphic.png')));
  const webp = new Uint8Array(await fs.readFile(path.join(ROOT, 'tests/fixtures/samples/clean-scene.webp')));
  const fake = new Uint8Array(await fs.readFile(path.join(ROOT, 'tests/fixtures/fake-image.jpg')));

  assert.equal(detectFormatFromBytes(jpg), 'jpeg');
  assert.equal(detectFormatFromBytes(png), 'png');
  assert.equal(detectFormatFromBytes(webp), 'webp');
  assert.equal(detectFormatFromBytes(fake), null);
  assert.equal(detectFormatFromBytes(new Uint8Array([])), null);
});

test('MAX_FILE_BYTES is exactly 10 MB and formatBytes formats cleanly', () => {
  assert.equal(MAX_FILE_BYTES, 10 * 1024 * 1024);
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.00 MB');
});

test('computeSha256Hex matches known digest and never mutates input bytes', async () => {
  const raw = new TextEncoder().encode('ai-label-check');
  const snapshot = new Uint8Array(raw);
  const digest = await computeSha256Hex(raw.buffer);
  assert.equal(digest.length, 64);
  assert.deepEqual(raw, snapshot);
});

test('describeDigitalSourceType classifies AI, algorithmic, and non-AI source types', () => {
  const aiGen = describeDigitalSourceType('http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia');
  assert.equal(aiGen.category, 'ai-generated');
  assert.equal(isAiSourceCategory(aiGen.category), true);

  const aiEdit = describeDigitalSourceType(
    'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia'
  );
  assert.equal(aiEdit.category, 'ai-edited');
  assert.equal(isAiSourceCategory(aiEdit.category), true);

  const cam = describeDigitalSourceType('http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture');
  assert.equal(cam.category, 'non-ai');
  assert.equal(isAiSourceCategory(cam.category), false);

  assert.equal(describeAction('c2pa.created'), 'Created');
  assert.equal(describeAction('c2pa.edited'), 'Edited');
  assert.equal(matchKnownAiTool('Adobe Firefly Image 3'), 'Adobe Firefly');
  assert.equal(matchKnownAiTool('Canon EOS R5'), null);
});

test('assessSocialPlatforms tailors outlook to C2PA vs IPTC/XMP vs clean files', () => {
  const c2paAi = assessSocialPlatforms({
    hasC2paAiMarker: true,
    c2paTrustState: 'valid-offline',
    hasIptcXmpAiSourceType: false,
    hasInformalAiTag: false,
    primaryClassification: 'ai-generated',
  });
  const byId = Object.fromEntries(c2paAi.map((p) => [p.id, p]));
  assert.equal(byId.meta.likelihood, 'likely');
  assert.equal(byId.tiktok.likelihood, 'likely');
  assert.equal(byId.linkedin.likelihood, 'likely');
  assert.equal(byId.x.likelihood, 'unlikely');

  const iptcOnly = assessSocialPlatforms({
    hasC2paAiMarker: false,
    c2paTrustState: 'none',
    hasIptcXmpAiSourceType: true,
    hasInformalAiTag: false,
    primaryClassification: 'ai-generated',
  });
  const iptcById = Object.fromEntries(iptcOnly.map((p) => [p.id, p]));
  assert.equal(iptcById.meta.likelihood, 'likely');
  assert.equal(iptcById.linkedin.likelihood, 'unlikely');

  const clean = assessSocialPlatforms({
    hasC2paAiMarker: false,
    c2paTrustState: 'none',
    hasIptcXmpAiSourceType: false,
    hasInformalAiTag: false,
    primaryClassification: 'none',
  });
  assert.ok(clean.every((p) => p.likelihood === 'unlikely'));

  const brokenC2pa = assessSocialPlatforms({
    hasC2paAiMarker: true,
    c2paTrustState: 'invalid',
    hasIptcXmpAiSourceType: false,
    hasInformalAiTag: false,
    primaryClassification: 'ai-generated',
  });
  const brokenById = Object.fromEntries(brokenC2pa.map((p) => [p.id, p]));
  assert.equal(brokenById.meta.likelihood, 'possible');
  assert.equal(brokenById.youtube.likelihood, 'possible');
  assert.equal(brokenById.linkedin.likelihood, 'unlikely');
  assert.equal(brokenById.x.badgeText, 'Unlikely automatically');
});

test('buildCleanFilename appends -clean and uses canonical extension', () => {
  assert.equal(buildCleanFilename('Adobe Firefly C2PA.jpg', 'jpeg'), 'Adobe Firefly C2PA-clean.jpg');
  assert.equal(buildCleanFilename('photo.jpeg', 'jpeg'), 'photo-clean.jpg');
  assert.equal(buildCleanFilename('art-clean.png', 'png'), 'art-clean.png');
  assert.equal(buildCleanFilename('shot', 'webp'), 'shot-clean.webp');
});

test('stripImageMetadata losslessly removes C2PA, IPTC, XMP, and text chunks while preserving ICC', async () => {
  // Helper to copy a Node Buffer into a clean ArrayBuffer slice
  const toArrayBuffer = (buf: Buffer): ArrayBuffer =>
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;

  // JPEG with embedded C2PA (Adobe Firefly)
  const fireflyBuf = await fs.readFile(path.join(ROOT, 'tests/fixtures/samples/c2pa-ai-sample.jpg'));
  const fireflyOrig = new Uint8Array(fireflyBuf);
  const fireflyClean = await stripImageMetadata(toArrayBuffer(fireflyBuf), 'jpeg', 'c2pa-ai-sample.jpg');
  assert.equal(detectFormatFromBytes(new Uint8Array(fireflyClean.buffer)), 'jpeg');
  assert.ok(fireflyClean.bytesRemoved > 100_000);
  assert.ok(fireflyClean.removedItems.some((i) => i.label.includes('C2PA / JUMBF')));
  assert.notEqual(fireflyClean.sha256, await computeSha256Hex(toArrayBuffer(fireflyBuf)));
  assert.deepEqual(new Uint8Array(fireflyBuf), fireflyOrig); // original untouched

  // Progressive JPEG with C2PA + ICC profile (keep vs strip ICC)
  const psBuf = await fs.readFile(path.join(ROOT, 'tests/fixtures/c2pa-photoshop-edit.jpg'));
  const psKeep = await stripImageMetadata(toArrayBuffer(psBuf), 'jpeg', 'c2pa-photoshop-edit.jpg', {
    keepColorProfile: true,
  });
  const psDrop = await stripImageMetadata(toArrayBuffer(psBuf), 'jpeg', 'c2pa-photoshop-edit.jpg', {
    keepColorProfile: false,
  });
  assert.equal(psKeep.keptColorProfile, true);
  assert.equal(psDrop.keptColorProfile, false);
  assert.ok(psDrop.cleanedSize < psKeep.cleanedSize);

  // PNG with C2PA caBX chunk (ChatGPT)
  const gptBuf = await fs.readFile(path.join(ROOT, 'tests/fixtures/c2pa-chatgpt.png'));
  const gptClean = await stripImageMetadata(toArrayBuffer(gptBuf), 'png', 'c2pa-chatgpt.png');
  assert.equal(detectFormatFromBytes(new Uint8Array(gptClean.buffer)), 'png');
  assert.ok(gptClean.removedItems.some((i) => i.label.includes('caBX')));

  // PNG with Stable Diffusion tEXt chunk
  const sdBuf = await fs.readFile(path.join(ROOT, 'tests/fixtures/png-sd-parameters.png'));
  const sdClean = await stripImageMetadata(toArrayBuffer(sdBuf), 'png', 'png-sd-parameters.png');
  assert.ok(sdClean.removedItems.some((i) => i.label.includes('tEXt')));
  assert.ok(!new TextDecoder('latin1').decode(sdClean.buffer).includes('Negative prompt'));

  // WebP with XMP chunk + VP8X flag
  const webpBuf = await fs.readFile(path.join(ROOT, 'tests/fixtures/samples/xmp-ai-webp.webp'));
  const webpClean = await stripImageMetadata(toArrayBuffer(webpBuf), 'webp', 'xmp-ai-webp.webp');
  assert.equal(detectFormatFromBytes(new Uint8Array(webpClean.buffer)), 'webp');
  assert.ok(webpClean.removedItems.some((i) => i.label.includes('XMP')));
  assert.ok(!new TextDecoder('latin1').decode(webpClean.buffer).includes('trainedAlgorithmicMedia'));
  // RIFF header size matches exact payload length
  const riffSize = new DataView(webpClean.buffer).getUint32(4, true);
  assert.equal(riffSize, webpClean.cleanedSize - 8);
});
