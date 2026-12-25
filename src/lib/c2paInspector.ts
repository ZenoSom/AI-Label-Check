import { Context, Reader, createC2pa, type C2pa } from '@contentauth/c2pa-web';
import type { ManifestStore } from '@contentauth/c2pa-types';
import wasmUrl from '@contentauth/c2pa-web/resources/c2pa.wasm?url';

let c2paPromise: Promise<C2pa> | null = null;

async function getC2paInstance(): Promise<C2pa> {
  if (!c2paPromise) {
    const resolvedWasmUrl = new URL(wasmUrl, window.location.href).href;
    // Omit workerSrc so HTTP localhost and HTTPS both work with the same-origin
    // inline Blob worker under `worker-src 'self' blob:`.
    c2paPromise = createC2pa({ wasmSrc: resolvedWasmUrl }).catch((err) => {
      c2paPromise = null;
      throw err;
    });
  }
  return c2paPromise;
}

export interface C2paReadOutcome {
  store: ManifestStore | null;
  remoteManifestUrl: string | null;
  errorMessage: string | null;
}

/**
 * Reads and cryptographically verifies any embedded C2PA Content Credentials
 * completely offline inside the browser's WebAssembly worker.
 *
 * Remote manifest fetching and OCSP requests are disabled so no metadata or
 * certificate details ever leave the device.
 */
export async function readC2paFromBlob(mimeType: string, buffer: ArrayBuffer): Promise<C2paReadOutcome> {
  let reader: Reader | null = null;
  try {
    const c2pa = await getC2paInstance();
    const context = new Context({
      verify: {
        verifyAfterReading: true,
        verifyTrust: false,
        verifyTimestampTrust: false,
        ocspFetch: false,
        remoteManifestFetch: false,
      },
    });
    // Pass a read-only view copy as a Blob without mutating the original buffer.
    const blob = new Blob([buffer], { type: mimeType });
    reader = await Reader.fromBlob(c2pa, mimeType, blob, context);

    if (!reader) {
      return { store: null, remoteManifestUrl: null, errorMessage: null };
    }

    const store = await reader.manifestStore();
    return { store, remoteManifestUrl: null, errorMessage: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    // When remoteManifestFetch is disabled, c2pa-rs surfaces RemoteManifestUrl("...").
    const remoteMatch = /RemoteManifestUrl\(["']([^"']+)["']\)/i.exec(message);
    if (remoteMatch) {
      return { store: null, remoteManifestUrl: remoteMatch[1], errorMessage: null };
    }

    // Treat "no manifest / jumbf not found" style messages as absence rather than failure.
    if (/no\s+jumb|no\s+c2pa|no\s+claim|manifest\s+not\s+found|no\s+manifest/i.test(message)) {
      return { store: null, remoteManifestUrl: null, errorMessage: null };
    }
    return { store: null, remoteManifestUrl: null, errorMessage: message };
  } finally {
    if (reader) {
      try {
        await reader.free();
      } catch {
        // Ignore WASM teardown errors on already-freed readers.
      }
    }
  }
}
