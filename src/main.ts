import { analyzeImageFile } from './lib/analyzer';
import { FileValidationError } from './lib/fileValidation';
import { stripImageMetadata, type StripResult } from './lib/metadataStripper';
import { renderInspectionResult } from './ui/renderResult';

const dropZone = document.getElementById('drop-zone') as HTMLDivElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const chooseBtn = document.getElementById('choose-btn') as HTMLButtonElement;
const loadingPanel = document.getElementById('loading-panel') as HTMLDivElement;
const loadingText = document.getElementById('loading-text') as HTMLLabelElement;
const errorBanner = document.getElementById('error-banner') as HTMLDivElement;
const errorMessage = document.getElementById('error-message') as HTMLParagraphElement;
const resultRoot = document.getElementById('result-root') as HTMLElement;
const liveAnnouncer = document.getElementById('live-announcer') as HTMLDivElement;

let activePreviewUrl: string | null = null;
let activeCleanDownloadUrl: string | null = null;
let dragDepth = 0;
let activeJobId = 0;
let isBusy = false;

function revokePreview(): void {
  if (activePreviewUrl) {
    URL.revokeObjectURL(activePreviewUrl);
    activePreviewUrl = null;
  }
}

function revokeCleanDownload(): void {
  if (activeCleanDownloadUrl) {
    URL.revokeObjectURL(activeCleanDownloadUrl);
    activeCleanDownloadUrl = null;
  }
}

function openFilePicker(): void {
  if (isBusy) return;
  fileInput.value = '';
  fileInput.click();
}

function triggerDownload(stripResult: StripResult): void {
  revokeCleanDownload();
  const url = URL.createObjectURL(stripResult.blob);
  activeCleanDownloadUrl = url;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = stripResult.fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function setBusy(busy: boolean, message = 'Checking image…'): void {
  isBusy = busy;
  loadingPanel.hidden = !busy;
  loadingText.textContent = message;
  fileInput.disabled = busy;
  chooseBtn.disabled = busy;
}

function showError(message: string): void {
  errorMessage.textContent = message;
  errorBanner.hidden = false;
  liveAnnouncer.textContent = message;
}

function hideError(): void {
  errorBanner.hidden = true;
  errorMessage.textContent = '';
}

function clearResult(returnFocus = false): void {
  activeJobId += 1;
  revokePreview();
  revokeCleanDownload();
  resultRoot.replaceChildren();
  resultRoot.hidden = true;
  fileInput.value = '';
  hideError();
  setBusy(false);
  if (returnFocus) {
    chooseBtn.focus();
  }
}

async function handleFile(file: File): Promise<void> {
  const jobId = ++activeJobId;
  hideError();
  setBusy(true, `Checking “${file.name || 'image'}”…`);

  const previewUrl = URL.createObjectURL(file);

  try {
    const result = await analyzeImageFile(file, previewUrl);
    if (jobId !== activeJobId) {
      URL.revokeObjectURL(previewUrl);
      return;
    }

    revokePreview();
    revokeCleanDownload();
    activePreviewUrl = previewUrl;

    const card = renderInspectionResult(result, previewUrl, {
      onCheckAnother: openFilePicker,
      onClear: () => clearResult(true),
      onRemoveMetadata: async (keepColorProfile) => {
        const rawBuffer = await file.arrayBuffer();
        const stripResult = await stripImageMetadata(
          rawBuffer,
          result.file.format,
          result.file.name,
          { keepColorProfile }
        );
        const cleanFile = new File([stripResult.buffer], stripResult.fileName, {
          type: stripResult.mimeType,
        });
        const cleanPreviewUrl = URL.createObjectURL(cleanFile);
        try {
          const recheck = await analyzeImageFile(cleanFile, cleanPreviewUrl);
          return { stripResult, recheck };
        } finally {
          URL.revokeObjectURL(cleanPreviewUrl);
        }
      },
      onDownloadCleaned: (stripResult) => {
        triggerDownload(stripResult);
        liveAnnouncer.textContent = `Downloaded ${stripResult.fileName}.`;
      },
    });

    resultRoot.replaceChildren(card);
    resultRoot.hidden = false;

    liveAnnouncer.textContent = result.aiMarkersFound
      ? `Done. AI markers found: Yes. ${result.verdictHeadline}.`
      : `Done. AI markers found: No. No marker does not prove an image is real.`;

    card.querySelector<HTMLHeadingElement>('#result-verdict-heading')?.focus();
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    if (jobId !== activeJobId) return;

    const message =
      err instanceof FileValidationError
        ? err.message
        : `Could not inspect this image: ${err instanceof Error ? err.message : String(err)}`;
    showError(message);
  } finally {
    if (jobId === activeJobId) {
      setBusy(false);
      fileInput.value = '';
    }
  }
}

// Explicit button click opens native file picker reliably across all browsers.
chooseBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openFilePicker();
});

// Clicking anywhere on the drop zone box also opens the picker.
dropZone.addEventListener('click', (e) => {
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, input')) return;
  openFilePicker();
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) {
    void handleFile(file);
  }
});

// Prevent browser from navigating away when dropping files.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

dropZone.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth += 1;
  dropZone.dataset.dragging = 'true';
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'copy';
  }
});

dropZone.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropZone.dataset.dragging = 'false';
  }
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropZone.dataset.dragging = 'false';

  const files = e.dataTransfer?.files;
  if (!files || files.length === 0) return;
  if (files.length > 1) {
    showError('Please drop one image at a time.');
    return;
  }
  void handleFile(files[0]);
});

window.addEventListener('pagehide', () => {
  revokePreview();
  revokeCleanDownload();
});
