const SVG_NS = 'http://www.w3.org/2000/svg';

type IconName =
  | 'alert'
  | 'info'
  | 'check'
  | 'shield'
  | 'shield-off'
  | 'shield-alert'
  | 'minus'
  | 'clock'
  | 'tool'
  | 'tag'
  | 'lock'
  | 'chevron'
  | 'upload'
  | 'copy'
  | 'download'
  | 'sparkles';

export function createIcon(name: IconName, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');

  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  };

  switch (name) {
    case 'alert':
      add('path', { d: 'm10.3 3.9-8 13.8A2 2 0 0 0 4 20.7h16a2 2 0 0 0 1.7-3l-8-13.8a2 2 0 0 0-3.4 0Z' });
      add('path', { d: 'M12 9v4' });
      add('path', { d: 'M12 17h.01' });
      break;
    case 'info':
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('path', { d: 'M12 11v5' });
      add('path', { d: 'M12 8h.01' });
      break;
    case 'check':
      add('path', { d: 'm5 12 4.5 4.5L19 7' });
      break;
    case 'minus':
      add('path', { d: 'M5 12h14' });
      break;
    case 'shield':
      add('path', { d: 'M12 3 5 6v6c0 4.8 3 8.1 7 9 4-.9 7-4.2 7-9V6l-7-3Z' });
      add('path', { d: 'm9 12 2 2 4-4' });
      break;
    case 'shield-alert':
      add('path', { d: 'M12 3 5 6v6c0 4.8 3 8.1 7 9 4-.9 7-4.2 7-9V6l-7-3Z' });
      add('path', { d: 'M12 8v4' });
      add('path', { d: 'M12 16h.01' });
      break;
    case 'shield-off':
      add('path', { d: 'M12 3 5 6v6c0 4.8 3 8.1 7 9 4-.9 7-4.2 7-9V6l-7-3Z' });
      add('path', { d: 'M9 12h6' });
      break;
    case 'clock':
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('path', { d: 'M12 7v5l3 2' });
      break;
    case 'tool':
      add('path', { d: 'M14.7 6.3a4 4 0 0 0-5.4 5.4l-5.6 5.6a2 2 0 1 0 2.8 2.8l5.6-5.6a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.8-2.8 2.6-2.6Z' });
      break;
    case 'tag':
      add('path', { d: 'M20 12.6 12.6 20a2 2 0 0 1-2.8 0L4 14.2V4h10.2l5.8 5.8a2 2 0 0 1 0 2.8Z' });
      add('circle', { cx: '8.5', cy: '8.5', r: '1.2' });
      break;
    case 'lock':
      add('rect', { x: '4', y: '11', width: '16', height: '10', rx: '2' });
      add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
      break;
    case 'chevron':
      add('path', { d: 'm6 9 6 6 6-6' });
      break;
    case 'upload':
      add('path', { d: 'M12 16V4' });
      add('path', { d: 'm7 9 5-5 5 5' });
      add('path', { d: 'M4 20h16' });
      break;
    case 'copy':
      add('rect', { x: '9', y: '9', width: '11', height: '11', rx: '2' });
      add('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' });
      break;
    case 'download':
      add('path', { d: 'M12 4v12' });
      add('path', { d: 'm7 11 5 5 5-5' });
      add('path', { d: 'M4 20h16' });
      break;
    case 'sparkles':
      add('path', { d: 'm12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7Z' });
      break;
  }

  return svg;
}
