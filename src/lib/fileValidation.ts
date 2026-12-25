import type { SupportedFormat } from '../types';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const FORMAT_INFO: Record<SupportedFormat, { mime: string; label: string }> = {
  jpeg: { mime: 'image/jpeg', label: 'JPEG' },
  png: { mime: 'image/png', label: 'PNG' },
  webp: { mime: 'image/webp', label: 'WebP' },
};

export interface ValidatedFile {
  format: SupportedFormat;
  mimeType: string;
  formatLabel: string;
  buffer: ArrayBuffer;
  sha256: string;
}

export class FileValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileValidationError';
  }
}

export function detectFormatFromBytes(bytes: Uint8Array): SupportedFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return 'webp';
  }
  return null;
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function validateImageFile(file: File): Promise<ValidatedFile> {
  if (file.size === 0) {
    throw new FileValidationError('This file is empty. Please choose a valid JPG, PNG, or WebP image.');
  }

  if (file.size > MAX_FILE_BYTES) {
    throw new FileValidationError(
      `This file is ${formatBytes(file.size)}, which exceeds the 10 MB limit. Please choose a smaller JPG, PNG, or WebP image.`
    );
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const format = detectFormatFromBytes(bytes);

  if (!format) {
    const extHint = file.name ? ` (“${file.name}”)` : '';
    throw new FileValidationError(
      `Unsupported or unrecognized image format${extHint}. Only valid JPG, PNG, and WebP files are accepted.`
    );
  }

  const sha256 = await computeSha256Hex(buffer);
  const info = FORMAT_INFO[format];

  return {
    format,
    mimeType: info.mime,
    formatLabel: info.label,
    buffer,
    sha256,
  };
}

export function readImageDimensions(objectUrl: string): Promise<{ width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    const img = new Image();
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
    };
    img.onload = () => {
      const dims = {
        width: img.naturalWidth > 0 ? img.naturalWidth : null,
        height: img.naturalHeight > 0 ? img.naturalHeight : null,
      };
      cleanup();
      resolve(dims);
    };
    img.onerror = () => {
      cleanup();
      resolve({ width: null, height: null });
    };
    img.src = objectUrl;
  });
}
