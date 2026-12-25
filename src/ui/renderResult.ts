import type { InspectionResult, PlatformAssessment } from '../types';
import { formatBytes } from '../lib/fileValidation';
import type { StripResult } from '../lib/metadataStripper';
import { createIcon } from './icons';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatTimestamp(raw: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
  const parsed = Date.parse(normalized);
  if (Number.isNaN(parsed)) return raw;
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(parsed));
  } catch {
    return raw;
  }
}

function getVerdictTone(result: InspectionResult): 'ai-gen' | 'ai-edit' | 'c2pa-non-ai' | 'no-marker' {
  if (result.aiMarkersFound) {
    return result.primaryClassification === 'ai-generated' ? 'ai-gen' : 'ai-edit';
  }
  if (result.c2pa.present && result.c2pa.trustState !== 'invalid') {
    return 'c2pa-non-ai';
  }
  return 'no-marker';
}

function getPrimaryToolsText(result: InspectionResult): { main: string; secondary: string | null } {
  if (result.tools.length === 0) {
    return { main: 'Not recorded', secondary: null };
  }
  const uniqueNames: string[] = [];
  for (const t of result.tools) {
    if (!uniqueNames.some((n) => n.toLowerCase() === t.name.toLowerCase())) {
      uniqueNames.push(t.name);
    }
  }
  const [first, ...rest] = uniqueNames;
  return {
    main: first,
    secondary: rest.length > 0 ? `+ ${rest.slice(0, 2).join(', ')}` : null,
  };
}

function getPrimaryDstSummary(result: InspectionResult): { main: string; secondary: string | null } {
  if (result.digitalSourceTypes.length === 0) {
    return { main: 'Not declared', secondary: null };
  }
  const primary =
    result.digitalSourceTypes.find((d) => d.category === result.primaryClassification) ??
    result.digitalSourceTypes[0];
  return { main: primary.label, secondary: primary.source };
}

function renderPlatformItem(platform: PlatformAssessment): HTMLElement {
  const item = el('li', 'platform-row');

  const top = el('div', 'platform-row-head');
  top.appendChild(el('span', 'platform-name', platform.name));

  const badge = el('span', `status-badge badge-${platform.likelihood}`);
  const iconName =
    platform.likelihood === 'likely'
      ? 'alert'
      : platform.likelihood === 'possible'
        ? 'info'
        : 'minus';
  badge.appendChild(createIcon(iconName, 13));
  badge.appendChild(el('span', undefined, platform.badgeText));

  top.appendChild(badge);
  item.appendChild(top);
  item.appendChild(el('p', 'platform-reason', platform.reason));
  return item;
}

export interface CleanActionOutcome {
  stripResult: StripResult;
  recheck: InspectionResult;
}

export interface RenderResultCallbacks {
  onCheckAnother: () => void;
  onClear: () => void;
  onRemoveMetadata: (keepColorProfile: boolean) => Promise<CleanActionOutcome>;
  onDownloadCleaned: (stripResult: StripResult) => void;
}

export function renderInspectionResult(
  result: InspectionResult,
  previewUrl: string,
  callbacks: RenderResultCallbacks
): HTMLElement {
  const tone = getVerdictTone(result);
  const article = el('article', 'result-card');
  article.dataset.tone = tone;
  article.setAttribute('aria-labelledby', 'result-verdict-heading');

  // 1. Verdict Hero
  const hero = el('div', 'result-hero');

  const figure = el('figure', 'preview-figure');
  const img = document.createElement('img');
  img.src = previewUrl;
  img.alt = result.file.name;
  img.className = 'preview-image';
  if (result.file.width && result.file.height) {
    img.width = result.file.width;
    img.height = result.file.height;
  }
  figure.appendChild(img);
  const dimText =
    result.file.width && result.file.height ? `${result.file.width} × ${result.file.height} · ` : '';
  figure.appendChild(
    el('figcaption', 'preview-caption', `${result.file.formatLabel} · ${dimText}${formatBytes(result.file.size)}`)
  );

  const verdictBody = el('div', 'verdict-body');

  const pill = el('span', `verdict-pill pill-${tone}`);
  pill.appendChild(
    createIcon(result.aiMarkersFound ? 'alert' : tone === 'c2pa-non-ai' ? 'shield' : 'info', 16)
  );
  pill.appendChild(
    el('span', undefined, result.aiMarkersFound ? 'AI markers found: Yes' : 'AI markers found: No')
  );
  verdictBody.appendChild(pill);

  const heading = el('h2', 'verdict-heading', result.verdictHeadline);
  heading.id = 'result-verdict-heading';
  heading.tabIndex = -1;
  verdictBody.appendChild(heading);

  const metaLine = el('p', 'file-line', result.file.name);
  verdictBody.appendChild(metaLine);

  const actionRow = el('div', 'result-actions');
  const checkBtn = el('button', 'btn btn-secondary', 'Choose another');
  checkBtn.type = 'button';
  checkBtn.addEventListener('click', callbacks.onCheckAnother);
  const clearBtn = el('button', 'btn btn-ghost', 'Clear');
  clearBtn.type = 'button';
  clearBtn.addEventListener('click', callbacks.onClear);
  actionRow.appendChild(checkBtn);
  actionRow.appendChild(clearBtn);
  verdictBody.appendChild(actionRow);

  hero.appendChild(figure);
  hero.appendChild(verdictBody);
  article.appendChild(hero);

  // 2. Concise caveat when no marker is found
  if (!result.aiMarkersFound) {
    const caveat = el('p', 'result-caveat');
    caveat.appendChild(createIcon('info', 16));
    caveat.appendChild(
      el('span', undefined, 'No marker does not prove an image is real — metadata is often stripped.')
    );
    article.appendChild(caveat);
  }

  // Validation alert (only if C2PA invalid or remote manifest referenced)
  if (result.c2pa.trustState === 'invalid' || result.c2pa.trustState === 'remote') {
    const warnBox = el('div', 'validation-alert');
    warnBox.setAttribute('role', 'note');
    warnBox.appendChild(createIcon('shield-alert', 18));
    const text =
      result.c2pa.trustState === 'invalid'
        ? `C2PA validation issue: ${result.c2pa.validationFailures[0]?.code || 'integrity check failed'}`
        : 'Remote C2PA link found (not fetched offline).';
    warnBox.appendChild(el('span', undefined, text));
    article.appendChild(warnBox);
  }

  // 3. Remove metadata & download (placed prominently when metadata is present)
  const hasRemovableMetadata =
    result.aiMarkersFound ||
    result.c2pa.present ||
    result.c2pa.trustState === 'remote' ||
    result.metadataEntries.length > 0 ||
    result.history.length > 0;

  if (hasRemovableMetadata) {
    const cleanSec = el('section', 'card-section clean-section');
    cleanSec.setAttribute('aria-label', 'Clean download');

    const controlRow = el('div', 'clean-controls');
    const keepWrap = el('label', 'checkbox-row');
    const keepCheckbox = document.createElement('input');
    keepCheckbox.type = 'checkbox';
    keepCheckbox.checked = true;
    keepCheckbox.id = 'keep-icc-checkbox';
    keepWrap.htmlFor = 'keep-icc-checkbox';
    keepWrap.appendChild(keepCheckbox);
    keepWrap.appendChild(el('span', undefined, 'Keep ICC color profile'));

    const removeBtn = el('button', 'btn btn-primary');
    removeBtn.type = 'button';
    removeBtn.id = 'remove-metadata-btn';
    removeBtn.appendChild(createIcon('download', 16));
    const removeBtnLabel = el('span', undefined, 'Remove metadata & download');
    removeBtn.appendChild(removeBtnLabel);

    controlRow.appendChild(removeBtn);
    controlRow.appendChild(keepWrap);
    cleanSec.appendChild(controlRow);

    const cleanStatus = el('div', 'clean-status');
    cleanStatus.hidden = true;
    cleanStatus.setAttribute('role', 'status');
    cleanStatus.setAttribute('aria-live', 'polite');
    cleanSec.appendChild(cleanStatus);

    const cleanError = el('p', 'clean-error');
    cleanError.hidden = true;
    cleanError.setAttribute('role', 'alert');
    cleanSec.appendChild(cleanError);

    let lastStrip: StripResult | null = null;

    removeBtn.addEventListener('click', async () => {
      cleanError.hidden = true;
      cleanError.textContent = '';
      removeBtn.disabled = true;
      keepCheckbox.disabled = true;
      removeBtnLabel.textContent = 'Cleaning…';

      try {
        const { stripResult, recheck } = await callbacks.onRemoveMetadata(keepCheckbox.checked);
        lastStrip = stripResult;
        callbacks.onDownloadCleaned(stripResult);

        cleanStatus.replaceChildren();
        const verifiedClean =
          !recheck.aiMarkersFound && !recheck.c2pa.present && recheck.c2pa.trustState !== 'remote';
        cleanStatus.className = `clean-status ${verifiedClean ? 'clean-ok' : 'clean-warn'}`;

        const topRow = el('div', 'clean-status-top');
        const badge = el('span', `status-badge ${verifiedClean ? 'badge-verified' : 'badge-possible'}`);
        badge.appendChild(createIcon(verifiedClean ? 'check' : 'alert', 14));
        badge.appendChild(
          el(
            'span',
            undefined,
            verifiedClean
              ? `Clean: −${formatBytes(stripResult.bytesRemoved)} (${stripResult.fileName})`
              : `Cleaned: −${formatBytes(stripResult.bytesRemoved)}`
          )
        );
        topRow.appendChild(badge);

        const dlAgainBtn = el('button', 'btn btn-secondary btn-sm');
        dlAgainBtn.type = 'button';
        dlAgainBtn.appendChild(createIcon('download', 14));
        dlAgainBtn.appendChild(el('span', undefined, 'Download again'));
        dlAgainBtn.addEventListener('click', () => {
          if (lastStrip) callbacks.onDownloadCleaned(lastStrip);
        });
        topRow.appendChild(dlAgainBtn);
        cleanStatus.appendChild(topRow);

        cleanStatus.appendChild(
          el('p', 'clean-disclaimer', 'Pixels unchanged. Invisible pixel watermarks are not removed.')
        );

        cleanStatus.hidden = false;
        removeBtnLabel.textContent = 'Remove metadata & download';
      } catch (err) {
        cleanError.textContent = `Could not clean file: ${err instanceof Error ? err.message : String(err)}`;
        cleanError.hidden = false;
        removeBtnLabel.textContent = 'Remove metadata & download';
      } finally {
        removeBtn.disabled = false;
        keepCheckbox.disabled = false;
      }
    });

    article.appendChild(cleanSec);
  }

  // 4. Compact 2x2 Summary Grid
  const summarySection = el('section', 'card-section');
  summarySection.setAttribute('aria-label', 'Summary');
  const grid = el('div', 'summary-grid');

  const addTile = (title: string, value: string, detail: string | null) => {
    const tile = el('div', 'summary-tile');
    tile.appendChild(el('span', 'tile-label', title));
    tile.appendChild(el('p', 'tile-value', value));
    if (detail) tile.appendChild(el('p', 'tile-detail', detail));
    grid.appendChild(tile);
  };

  addTile(
    'AI markers',
    result.aiMarkersFound ? 'Yes' : 'No',
    result.aiMarkersFound ? [...new Set(result.markers.map((m) => m.source))].join(', ') : null
  );

  const toolsInfo = getPrimaryToolsText(result);
  addTile('Tool', toolsInfo.main, toolsInfo.secondary);

  const c2paShort = result.c2pa.present
    ? result.c2pa.trustState === 'invalid'
      ? 'Invalid'
      : result.c2pa.trustState === 'trusted'
        ? 'Trusted'
        : 'Valid (offline)'
    : result.c2pa.trustState === 'remote'
      ? 'Remote link'
      : 'None';
  addTile('C2PA', c2paShort, result.c2pa.issuer || null);

  const dstSummary = getPrimaryDstSummary(result);
  addTile('Source type', dstSummary.main, dstSummary.secondary);

  summarySection.appendChild(grid);
  article.appendChild(summarySection);

  // 5. Edit history
  const histSec = el('section', 'card-section');
  histSec.setAttribute('aria-labelledby', 'history-heading');
  const hh = el('h2', 'section-heading', 'Edit history');
  hh.id = 'history-heading';
  histSec.appendChild(hh);

  if (result.history.length === 0) {
    histSec.appendChild(el('p', 'muted-note', 'None recorded.'));
  } else {
    const timeline = el('ol', 'history-timeline');
    for (const ev of result.history) {
      const li = el('li', `timeline-item ${ev.isAiRelated ? 'is-ai' : ''}`);
      const meta = el('div', 'timeline-meta');
      meta.appendChild(el('span', 'source-tag', ev.source));
      if (ev.isAiRelated) meta.appendChild(el('span', 'ai-chip', 'AI'));
      const formattedDate = formatTimestamp(ev.when);
      if (formattedDate) meta.appendChild(el('time', 'timeline-time', formattedDate));
      li.appendChild(meta);

      const line = [ev.actionLabel, ev.softwareAgent, ev.digitalSourceTypeLabel].filter(Boolean).join(' · ');
      li.appendChild(el('p', 'timeline-title', line));
      timeline.appendChild(li);
    }
    histSec.appendChild(timeline);
  }
  article.appendChild(histSec);

  // 6. Social platform labels (compact list)
  const platSec = el('section', 'card-section');
  platSec.setAttribute('aria-labelledby', 'platforms-heading');
  const ph = el('h2', 'section-heading', 'Social platform labels');
  ph.id = 'platforms-heading';
  platSec.appendChild(ph);

  const platList = el('ul', 'platform-list');
  for (const p of result.platforms) {
    platList.appendChild(renderPlatformItem(p));
  }
  platSec.appendChild(platList);
  article.appendChild(platSec);

  // 7. Collapsible raw details (single clean disclosure group)
  const techDetails = document.createElement('details');
  techDetails.className = 'disclosure card-disclosure';
  const techSummary = document.createElement('summary');
  techSummary.textContent = `Technical details (${result.metadataEntries.length} fields)`;
  techDetails.appendChild(techSummary);

  const techBody = el('div', 'disclosure-body');

  const shaLine = el('p', 'sha-line');
  shaLine.appendChild(el('strong', undefined, 'SHA-256: '));
  shaLine.appendChild(el('code', undefined, result.file.sha256));
  techBody.appendChild(shaLine);

  if (result.metadataEntries.length > 0) {
    const scrollWrap = el('div', 'table-scroll');
    scrollWrap.setAttribute('role', 'region');
    scrollWrap.setAttribute('aria-label', 'Metadata fields');
    scrollWrap.tabIndex = 0;

    const table = el('table', 'meta-table');
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    for (const label of ['Type', 'Field', 'Value']) {
      const thCell = el('th', undefined, label);
      thCell.scope = 'col';
      hRow.appendChild(thCell);
    }
    thead.appendChild(hRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const entry of result.metadataEntries) {
      const tr = document.createElement('tr');
      const tdGroup = document.createElement('td');
      tdGroup.appendChild(el('span', 'source-tag', entry.group));
      const tdKey = el('th', 'meta-key', entry.key);
      tdKey.scope = 'row';
      const tdVal = el('td', 'meta-val', entry.value);
      tr.appendChild(tdGroup);
      tr.appendChild(tdKey);
      tr.appendChild(tdVal);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    scrollWrap.appendChild(table);
    techBody.appendChild(scrollWrap);
  }

  if (result.c2pa.rawStore) {
    const jsonToolbar = el('div', 'json-toolbar');
    jsonToolbar.appendChild(el('span', 'muted-note', 'Raw C2PA JSON'));
    const copyBtn = el('button', 'btn btn-ghost btn-sm');
    copyBtn.type = 'button';
    copyBtn.appendChild(createIcon('copy', 14));
    const copyText = el('span', undefined, 'Copy');
    copyBtn.appendChild(copyText);

    const prettyJson = JSON.stringify(result.c2pa.rawStore, null, 2);
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(prettyJson);
        copyText.textContent = 'Copied';
        setTimeout(() => {
          copyText.textContent = 'Copy';
        }, 1600);
      } catch {
        copyText.textContent = 'Failed';
      }
    });
    jsonToolbar.appendChild(copyBtn);
    techBody.appendChild(jsonToolbar);

    const pre = el('pre', 'json-pre');
    pre.setAttribute('role', 'region');
    pre.setAttribute('aria-label', 'Raw C2PA JSON');
    pre.tabIndex = 0;
    pre.appendChild(el('code', undefined, prettyJson));
    techBody.appendChild(pre);
  }

  techDetails.appendChild(techBody);
  article.appendChild(techDetails);

  return article;
}
