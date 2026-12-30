const path = require('node:path');
const fs = require('node:fs/promises');
const { constants, mkdirSync } = require('node:fs');
const { gunzip, inflateRawSync } = require('node:zlib');
const { promisify } = require('node:util');
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, shell } = require('electron');
const { productName: appName, desktopName: appId } = require('./package.json');
const { SettingsStore } = require('./src/settings.cjs');
const { DataSource } = require('./src/data/source.cjs');
const { ElsaDataService } = require('./src/data/workflow.cjs');
const { decodeHtml, normalizeHtmlCharset } = require('./src/data/html.cjs');

let mainWindow;
let source;
let dataService;
let settingsStore;
let vehicleIndexRoot;
const gunzipAsync = promisify(gunzip);

const appDirectoryName = 'ELSIViewer';
const profileRoot = path.join(app.getPath('appData'), appDirectoryName);
mkdirSync(profileRoot, { recursive: true });
app.setPath('userData', profileRoot);
if (process.platform === 'win32') app.setAppUserModelId(appId);

protocol.registerSchemesAsPrivileged([{
  scheme: 'elsiviewer-data',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

const slpNavigationScript = `
const states = new WeakMap();
function target(id) { return document.getElementById(id); }
function state(id) {
  const element = target(id);
  if (!element) return null;
  if (!states.has(element)) states.set(element, { scale: 1, x: 0, y: 0 });
  return { element, value: states.get(element) };
}
function apply(id) {
  const item = state(id);
  if (!item) return;
  item.element.style.transformOrigin = 'center center';
  item.element.style.transform = 'translate(' + item.value.x + 'px,' + item.value.y + 'px) scale(' + item.value.scale + ')';
}
function change(id, dx, dy) { const item = state(id); if (!item) return; item.value.x += dx; item.value.y += dy; apply(id); }
function moveUp(id) { change(id, 0, 35); }
function moveDown(id) { change(id, 0, -35); }
function moveLeft(id) { change(id, 35, 0); }
function moveRight(id) { change(id, -35, 0); }
function zoomIn(id) { const item = state(id); if (item) { item.value.scale = Math.min(8, item.value.scale * 1.2); apply(id); } }
function zoomOut(id) { const item = state(id); if (item) { item.value.scale = Math.max(.25, item.value.scale / 1.2); apply(id); } }
function zoomOrig(id) { const item = state(id); if (item) { item.value.scale = 1; item.value.x = 0; item.value.y = 0; apply(id); } }
function compactCode(value) { return String(value || '').toUpperCase().replace(/[^A-Z0-9*]/g, ''); }
function decodeSvgData(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder('utf-8').decode(bytes);
}
function encodeSvgData(markup) {
  const bytes = new TextEncoder().encode(markup);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return 'data:image/svg+xml;base64,' + btoa(binary);
}
function componentTextMatches(svg, componentCode) {
  const wanted = compactCode(componentCode);
  const texts = [...svg.querySelectorAll('text')];
  const matches = new Set(texts.filter((item) => compactCode(item.textContent) === wanted));
  const rows = new Map();
  for (const item of texts) {
    const y = item.getAttribute('y');
    if (y === null) continue;
    const row = rows.get(y) || [];
    row.push(item);
    rows.set(y, row);
  }
  for (const row of rows.values()) {
    row.sort((left, right) => Number.parseFloat(left.getAttribute('x')) - Number.parseFloat(right.getAttribute('x')));
    for (let start = 0; start < row.length; start += 1) {
      let combined = '';
      let previousX = null;
      for (let end = start; end < Math.min(row.length, start + 4); end += 1) {
        const item = row[end];
        const x = Number.parseFloat(item.getAttribute('x'));
        if (previousX !== null && Number.isFinite(x) && x - previousX > 14) break;
        combined += compactCode(item.textContent);
        if (combined === wanted && end > start) {
          for (let index = start; index <= end; index += 1) matches.add(row[index]);
          break;
        }
        if (combined && !wanted.startsWith(combined)) break;
        previousX = x;
      }
    }
  }
  return [...matches];
}
function addComponentSpotlights(svg, labels) {
  for (const oldCircle of svg.querySelectorAll('[data-slp-component-spotlight]')) oldCircle.remove();
  const ordered = [...labels].sort((left, right) => {
    const yDifference = Number.parseFloat(left.getAttribute('y')) - Number.parseFloat(right.getAttribute('y'));
    return yDifference || Number.parseFloat(left.getAttribute('x')) - Number.parseFloat(right.getAttribute('x'));
  });
  const clusters = [];
  for (const label of ordered) {
    const x = Number.parseFloat(label.getAttribute('x')) || 0;
    const y = Number.parseFloat(label.getAttribute('y')) || 0;
    const last = clusters.at(-1);
    if (last && last.parent === label.parentElement && Math.abs(last.y - y) < 0.05 && x - last.rightX <= 14) {
      last.labels.push(label);
      last.rightX = Math.max(last.rightX, x);
    } else {
      clusters.push({ parent: label.parentElement, labels: [label], x, y, rightX: x });
    }
  }
  for (const cluster of clusters) {
    const sizes = cluster.labels.map((label) => Number.parseFloat(label.getAttribute('font-size')) || 6);
    const fontSize = Math.max(...sizes);
    const leftX = Math.min(...cluster.labels.map((label) => Number.parseFloat(label.getAttribute('x')) || cluster.x));
    const rightX = Math.max(...cluster.labels.map((label) => {
      const x = Number.parseFloat(label.getAttribute('x')) || cluster.x;
      const length = [...label.textContent.trim()].length;
      return x + length * fontSize * 0.58;
    }));
    const baseline = cluster.labels.reduce((sum, label) => sum + (Number.parseFloat(label.getAttribute('y')) || cluster.y), 0) / cluster.labels.length;
    const circle = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('data-slp-component-spotlight', 'true');
    circle.setAttribute('cx', String((leftX + rightX) / 2));
    circle.setAttribute('cy', String(baseline - fontSize * 0.35));
    circle.setAttribute('r', String(Math.max(fontSize * 2.15, (rightX - leftX) / 2 + fontSize * 1.2)));
    circle.setAttribute('fill', '#8fb5f5');
    circle.setAttribute('fill-opacity', '0.58');
    circle.setAttribute('stroke', '#172331');
    circle.setAttribute('stroke-width', '0.8');
    circle.setAttribute('vector-effect', 'non-scaling-stroke');
    circle.setAttribute('pointer-events', 'none');
    cluster.parent.insertBefore(circle, cluster.labels[0]);
  }
}
function finde(svgId, componentCode) {
  const image = target(svgId);
  if (!image || !image.matches('img.slp-diagram-image') || !image.src.startsWith('data:image/svg+xml;base64,')) return;
  if (!image.dataset.originalSvg) image.dataset.originalSvg = image.src;
  const parsed = new DOMParser().parseFromString(decodeSvgData(image.dataset.originalSvg), 'image/svg+xml');
  if (parsed.querySelector('parsererror')) return;
  const svg = parsed.documentElement;
  const matches = componentTextMatches(svg, componentCode);
  addComponentSpotlights(svg, matches);
  image.src = encodeSvgData(new XMLSerializer().serializeToString(svg));
  document.querySelectorAll('.slp-active-label').forEach((item) => item.classList.remove('slp-active-label'));
  const row = target(componentCode + svgId);
  row?.classList.add('slp-active-label');
  row?.scrollIntoView?.({ block: 'nearest' });
}
function over(id) { target(id)?.classList.add('slp-hover-label'); }
function out(id) { target(id)?.classList.remove('slp-hover-label'); }
function Init() {
  for (const image of document.querySelectorAll('img.slp-diagram-image')) {
    const diagramCell = image.closest('td');
    const row = diagramCell?.parentElement;
    for (const sibling of row?.children || []) {
      if (sibling !== diagramCell && sibling.querySelector('input[type="image"]')) sibling.style.display = 'none';
    }
  }
}
document.addEventListener('click', (event) => {
  const image = event.target.closest?.('img.slp-diagram-image');
  if (!image) return;
  parent.postMessage({
    type: 'elsiviewer-image-viewer-open',
    src: image.currentSrc || image.src,
    alt: image.alt || 'Current-flow diagram',
  }, '*');
});
`;

const slpStylesheet = `
html { background:#fff; color:#202a33; }
body { margin:12px; padding:0; font:13px/1.4 Arial,sans-serif; background:#fff; }
table { border-collapse:collapse; max-width:100%; }
td, th { vertical-align:top; }
table.A4_WIDTH, table:has(> tbody > tr > td.A4_WIDTH) { width:100%; }
img.slp-diagram-image { display:block; width:100%; max-width:100%; height:auto; border:0; background:#fff; cursor:zoom-in; }
img.slp-diagram-image.slp-location-drawing { margin:4px 0 8px 1.5em; }
.head-left { font-size:22px; }
.head-center { font-size:16px; text-align:center; }
.head-right { font-size:22px; text-align:right; white-space:nowrap; }
.foot-right { font-size:14px; text-align:right; }
table.cc { margin:0; }
table.cc td { padding:0; }
.einzug-standard { margin-left:1.5em!important; }
.abstand-standard { margin-top:10px!important; }
.absatz-hervor td { padding-top:6px; font-weight:bold; }
.abstand-leg-block { margin-top:8px!important; }
.titel-leg-block { font-weight:normal; }
table.erlaeutrg-leg { margin-left:3em; }
.einzug-nummer { min-width:3.5em; padding-right:6px!important; white-space:nowrap; }
.bild-titel { margin:4px 0; font-weight:bold; }
.color-leg { padding:0 3px; }
.hinweis-kopf { font-weight:bold; }
.hinweis-icon { width:16px; height:16px; vertical-align:-3px; }
.einzug-liste { width:1.2em; }
.bullet-wingdings { font-size:0; }
.bullet-wingdings::before { content:"\\25C6"; font-size:9px; }
.slp-diagram-unavailable { display:block; min-height:60px; padding:16px; border:1px solid #d7dce2; color:#8a4545; }
.slp-bez { padding:2px 7px; }
.slp-bt-einzug-nummer,.slp-vp-einzug-nummer { min-width:34px; padding:2px 5px; color:#1769aa; cursor:pointer; font-weight:600; }
.slp-hover-label,.slp-active-label { background:#fff1b8!important; outline:1px solid #e0b94c; }
input[type="image"] { width:22px; height:22px; object-fit:contain; cursor:pointer; }
@media print { body { margin:0; } input[type="image"] { display:none; } }
@page { size:A4; margin:12mm 10mm; }
@media print {
  body { font-size:10.5px; line-height:1.25; }
  .head-left, .head-right { font-size:16px; }
  .head-center { font-size:12px; }
  .foot-right { font-size:10.5px; }
  font[size="+1"] { font-size:14px; }
  .abstand-standard { margin-top:6px!important; }
  img.slp-diagram-image.slp-location-drawing { max-width:42%; margin:2px 0 4px 1.5em; }
  img.slp-diagram-image.slp-sheet-image { width:100%!important; }
  table.erlaeutrg-leg, table.erlaeutrg-explo, .bild-titel { break-inside:avoid; page-break-inside:avoid; }
  .slp-hover-label, .slp-active-label { background:none!important; outline:none; }
}
`;

const embeddedPrintSupport = `
<style>
@media print {
  @page { background:#fff; }
  html, body { height:auto!important; min-height:0!important; overflow:visible!important; background:#fff!important; }
  body { margin:0!important; }
  .xmlpagebreak { display:none!important; break-before:auto!important; page-break-before:auto!important; }
  .titleoffline, .titlearea { break-inside:avoid!important; page-break-inside:avoid!important; break-after:avoid!important; page-break-after:avoid!important; }
  body > table:first-of-type { break-inside:avoid!important; page-break-inside:avoid!important; break-after:avoid!important; page-break-after:avoid!important; }
  input[type="image"] { display:none!important; }
}
</style>
<script>
(() => {
  let lastHeight = 0;
  let scheduled = false;
  let forceScheduled = false;
  const reportHeight = (force = false) => {
    forceScheduled ||= force;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const shouldForce = forceScheduled;
      forceScheduled = false;
      const root = document.documentElement;
      const body = document.body;
      const height = Math.ceil(Math.max(
        root?.scrollHeight || 0, root?.offsetHeight || 0,
        body?.scrollHeight || 0, body?.offsetHeight || 0,
      ));
      if (height > 0 && (shouldForce || height !== lastHeight)) {
        lastHeight = height;
        parent.postMessage({ type:'elsiviewer-print-content-height', height }, '*');
      }
    });
  };
  addEventListener('load', reportHeight);
  addEventListener('resize', reportHeight);
  document.addEventListener('load', reportHeight, true);
  document.addEventListener('contextmenu', (event) => {
    const link = event.target.closest?.('a[href], area[href]');
    if (!link) return;
    event.preventDefault();
    const url = new URL(location.href);
    parent.postMessage({
      type: 'elsiviewer-copy-link-reference',
      x: event.clientX,
      y: event.clientY,
      documentPath: decodeURIComponent(url.pathname).replace(/^\\/+/, ''),
      linkText: (link.textContent || link.getAttribute('alt') || link.title || '').replace(/\\s+/g, ' ').trim(),
      linkTarget: link.getAttribute('href') || '',
      resolvedTarget: link.href || '',
    }, '*');
  }, true);
  addEventListener('message', (event) => {
    if (event.data?.type === 'elsiviewer-measure-print-content') reportHeight(true);
  });
  setTimeout(reportHeight, 0);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(reportHeight);
    addEventListener('DOMContentLoaded', () => {
      if (document.documentElement) observer.observe(document.documentElement);
      if (document.body) observer.observe(document.body);
      reportHeight();
    }, { once:true });
  }
})();
</script>
`;

function injectEmbeddedPrintSupport(html) {
  return /<\/head\s*>/i.test(html)
    ? html.replace(/<\/head\s*>/i, `${embeddedPrintSupport}</head>`)
    : `${embeddedPrintSupport}${html}`;
}

function slpBuiltInAsset(memberPath) {
  if (/^html\/js\/navibar2\.0(?:_svg11)?\.js$/i.test(memberPath)) {
    return { bytes: Buffer.from(slpNavigationScript), mimeType: 'text/javascript; charset=utf-8' };
  }
  if (/^html\/wi-slp-e(?:_print)?\.css$/i.test(memberPath)) {
    return { bytes: Buffer.from(slpStylesheet), mimeType: 'text/css; charset=utf-8' };
  }
  const iconName = path.posix.basename(memberPath).toLowerCase();
  const arrows = {
    'up.gif': 'M5 14 12 7l7 7',
    'down.gif': 'm5 10 7 7 7-7',
    'left.gif': 'm14 5-7 7 7 7',
    'right.gif': 'm10 5 7 7-7 7',
    'zoom.gif': 'M9 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10m4 9 6 6M7 9h4',
    'zoomin.gif': 'M9 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10m4 9 6 6M7 9h4m-2-2v4',
    'zoomout.gif': 'M9 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10m4 9 6 6M7 9h4',
  };
  if (!/^html\/images\//i.test(memberPath) || !arrows[iconName]) return null;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${arrows[iconName]}" fill="none" stroke="#34495b" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  return { bytes: Buffer.from(svg), mimeType: 'image/svg+xml' };
}

function dataResponseHeaders(mimeType, memberPath) {
  const headers = new Headers({
    'Content-Type': mimeType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (/\.svgz$/i.test(memberPath)) {
    headers.set('Content-Security-Policy', "default-src 'none'; img-src elsiviewer-data: data:; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'; frame-src 'none'");
  } else if (/\.svg$/i.test(memberPath)) {
    headers.set('Content-Security-Policy', "default-src 'none'; img-src elsiviewer-data: data:; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'; frame-src 'none'");
  } else if (/\.html?$/i.test(memberPath)) {
    headers.set('Content-Security-Policy', "default-src elsiviewer-data: data:; script-src elsiviewer-data: 'unsafe-inline'; style-src elsiviewer-data: 'unsafe-inline'; img-src elsiviewer-data: data:; object-src elsiviewer-data:; connect-src 'none'; frame-src 'none'; font-src elsiviewer-data: data:; base-uri 'none'; form-action 'none'");
  }
  return headers;
}

function normalizeSvgTextSizes(bytes) {
  const svg = bytes.toString('utf8');
  const fontSizes = new Map([...svg.matchAll(/\.([a-z][\w-]*)\s*\{[^}]*?font-size\s*:\s*([0-9.]+)(?:px)?/gi)]
    .map((match) => [match[1], match[2]]));
  if (!fontSizes.size) return bytes;
  const normalized = svg.replace(/<text\b([^>]*)>/gi, (tag, attributes) => {
    if (/\bfont-size\s*=/.test(attributes) || /\bstyle\s*=/i.test(attributes)) return tag;
    const classValue = attributes.match(/\bclass\s*=\s*(["'])(.*?)\1/i)?.[2] || '';
    const fontClass = classValue.split(/\s+/).find((name) => fontSizes.has(name));
    const size = fontSizes.get(fontClass);
    return size ? `<text${attributes} font-size="${size}">` : tag;
  });
  return Buffer.from(normalized, 'utf8');
}

// SVGs authored for the Adobe SVG Viewer plug-in often omit the SVG and XLink
// namespaces, which Chromium requires to render them at all.
function addSvgNamespaces(bytes) {
  const svg = bytes.toString('utf8');
  const root = svg.match(/<svg\b[^>]*>/i);
  if (!root) return bytes;
  let tag = root[0];
  if (!/\sxmlns\s*=/.test(tag)) tag = tag.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/\sxmlns:xlink\s*=/.test(tag) && /\bxlink:/.test(svg)) {
    tag = tag.replace(/^<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  }
  if (tag === root[0]) return bytes;
  return Buffer.from(svg.slice(0, root.index) + tag + svg.slice(root.index + root[0].length), 'utf8');
}

// The same plug-in accepted unitless CSS lengths ("font-size:6") that browsers
// drop, and the fonts it names are often not installed.
function fixLegacySvgStyles(bytes) {
  const svg = bytes.toString('utf8');
  const fixed = svg.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (block, open, css, close) => open + css
    .replace(/(font-size|stroke-width)\s*:\s*(\d*\.?\d+)(?=\s*[;}])/gi, '$1:$2px')
    .replace(/(font-family\s*:\s*)([^;}]+)/gi, (declaration, prefix, families) =>
      /sans-serif/i.test(families) ? declaration : `${prefix}${families.trim()}, Arial, Helvetica, sans-serif`) + close);
  return fixed === svg ? bytes : Buffer.from(fixed, 'utf8');
}

function normalizeSvg(bytes) {
  return addSvgNamespaces(fixLegacySvgStyles(normalizeSvgTextSizes(bytes)));
}

async function decodeSvgz(bytes, memberPath) {
  try {
    return normalizeSvg(await gunzipAsync(bytes));
  } catch (gzipError) {
    try {
      if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 8) throw gzipError;
      const flags = bytes[3];
      if (flags & 0xe0) throw gzipError;
      let dataStart = 10;
      if (flags & 0x04) {
        if (dataStart + 2 > bytes.length - 8) throw gzipError;
        dataStart += 2 + bytes.readUInt16LE(dataStart);
      }
      for (const flag of [0x08, 0x10]) {
        if (!(flags & flag)) continue;
        const end = bytes.indexOf(0, dataStart);
        if (end < 0 || end >= bytes.length - 8) throw gzipError;
        dataStart = end + 1;
      }
      if (flags & 0x02) dataStart += 2;
      if (dataStart >= bytes.length - 8) throw gzipError;
      const decoded = inflateRawSync(bytes.subarray(dataStart, bytes.length - 8), { maxOutputLength: 128 * 1024 * 1024 });
      const svgText = decoded.toString('utf8');
      if (!/<svg(?:\s|>)/i.test(svgText) || !/<\/svg\s*>/i.test(svgText)) throw gzipError;
      console.warn(`SVGZ trailer is invalid in ${memberPath}; using its complete SVG deflate stream.`);
      return normalizeSvg(decoded);
    } catch (fallbackError) {
      if (fallbackError !== gzipError) {
        console.warn(`Could not recover the SVG deflate stream in ${memberPath}:`, fallbackError.message);
      }
      throw gzipError;
    }
  }
}

async function inlineSlpDiagrams(html, pageUrl, packageId) {
  const matches = [...html.matchAll(/<embed\b([^>]*)>(?:\s*<\/embed>)?/gi)];
  if (!matches.length) return html;
  const dataUris = new Map();
  const output = [];
  let offset = 0;
  for (const match of matches) {
    output.push(html.slice(offset, match.index));
    offset = match.index + match[0].length;
    const attributes = match[1];
    const sourceMatch = attributes.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const sourceValue = sourceMatch?.[1] ?? sourceMatch?.[2] ?? sourceMatch?.[3] ?? '';
    let imageUrl = '';
    try {
      const resolvedUrl = new URL(sourceValue, pageUrl);
      if (resolvedUrl.protocol !== 'elsiviewer-data:' || resolvedUrl.hostname !== packageId ||
          !/\.svgz?$/i.test(resolvedUrl.pathname)) throw new Error('Unsupported diagram image reference.');
      const memberPath = decodeURIComponent(resolvedUrl.pathname).replace(/^\/+/, '');
      const key = memberPath.toLowerCase();
      imageUrl = dataUris.get(key) || '';
      if (!imageUrl) {
        const located = await source.slpAsset(packageId, memberPath);
        if (!located) throw new Error(`Diagram image was not found: ${memberPath}`);
        let bytes = await fs.readFile(located.path);
        if (/\.svgz$/i.test(memberPath) && bytes[0] === 0x1f && bytes[1] === 0x8b) {
          bytes = await decodeSvgz(bytes, memberPath);
        } else {
          bytes = normalizeSvg(bytes);
        }
        imageUrl = `data:image/svg+xml;base64,${bytes.toString('base64')}`;
        dataUris.set(key, imageUrl);
      }
    } catch (error) {
      console.error(`Could not inline SLP diagram image ${sourceValue}:`, error);
    }
    const safeAttributes = attributes
      .replace(/\s+(?:src|href|type|class|alt|width|height|style)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    // Location drawings (fuse box, relay carrier, ~250px) carry a pixel size, as do
    // whole sheets drawn as one landscape page (842px); diagrams use width="100%".
    const widthMatch = attributes.match(/\bwidth\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+)(?=[\s>]|$))/i);
    const fixedWidth = Number(widthMatch?.[1] || widthMatch?.[2] || widthMatch?.[3]) || 0;
    const sizing = fixedWidth ? ` style="width:${fixedWidth}px"` : '';
    const className = !fixedWidth ? 'slp-diagram-image'
      : fixedWidth <= 400 ? 'slp-diagram-image slp-location-drawing' : 'slp-diagram-image slp-sheet-image';
    output.push(imageUrl
      ? `<img${safeAttributes}${sizing} src="${imageUrl}" class="${className}" alt="Current-flow diagram">`
      : '<span class="slp-diagram-unavailable">Diagram image unavailable</span>');
  }
  output.push(html.slice(offset));
  return output.join('');
}

const llfNavigationSupport = [
  '<script>',
  '(() => {',
  '  const reportLocation = () => {',
  '    try {',
  '      const url = new URL(location.href);',
  "      const memberPath = decodeURIComponent(url.pathname).replace(/^\\/+/, '').replaceAll('\\\\', '/');",
  "      if (url.protocol !== 'elsiviewer-data:' || !/^docs\\/www\\/LLF_general\\/[a-z]{2}-[a-z]{2}\\/.+\\.html?$/i.test(memberPath)) return;",
  "      const heading = document.querySelector('#inhalt h1, h1');",
  '      parent.postMessage({',
  "        type: 'elsiviewer-llf-location',",
  '        memberPath,',
  '        fragment: url.hash.slice(1),',
  "        title: (heading?.textContent || document.title || '').replace(/\\s+/g, ' ').trim(),",
  "      }, '*');",
  '    } catch {}',
  '  };',
  '  document.addEventListener("DOMContentLoaded", reportLocation, { once: true });',
  '  addEventListener("load", reportLocation);',
  '  addEventListener("hashchange", reportLocation);',
  '})();',
  '</script>',
].join('\n');

function injectLlfNavigationSupport(html) {
  return /<\/head\s*>/i.test(html)
    ? html.replace(/<\/head\s*>/i, llfNavigationSupport + '</head>')
    : llfNavigationSupport + html;
}

async function loadDataResource(request) {
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  let url;
  let memberPath;
  try {
    url = new URL(request.url);
    memberPath = decodeURIComponent(url.pathname).replace(/^\/+/, '').replaceAll('\\', '/');
  } catch {
    return new Response('Invalid resource path', { status: 400 });
  }
  if (!/^[a-f0-9]{64}$/i.test(url.hostname) || !memberPath || memberPath.includes('..') ||
      !/^(?:docs\/(?:slp|hs2|au)\/|docs\/www\/LLF_general\/|graphics\/(?:slp|au)\/|html\/)/i.test(memberPath) ||
      !/\.(?:htm|html|css|js|svgz?|png|gif|jpe?g|pdf|doc|wma|wmv|mp4|xls|ttf|ico|xml|xsl|ent|dtd)$/i.test(memberPath)) {
    return new Response('Resource not found', { status: 404 });
  }

  try {
    let asset = slpBuiltInAsset(memberPath);
    if (!asset) {
      const located = /^docs\/hs2\//i.test(memberPath)
        ? await source.hs2Asset(url.hostname, memberPath)
        : /^(?:docs\/au\/|graphics\/au\/)/i.test(memberPath)
          ? await source.auAsset(url.hostname, memberPath)
        : /^docs\/www\/LLF_general\//i.test(memberPath)
          ? await source.llfAsset(url.hostname, memberPath)
          : await source.slpAsset(url.hostname, memberPath);
      if (!located) return new Response('Resource not found', { status: 404 });
      if (/^docs\/www\/LLF_general\//i.test(memberPath) && located.memberPath &&
          located.memberPath.toLowerCase() !== memberPath.toLowerCase()) {
        const redirectedUrl = new URL(request.url);
        redirectedUrl.pathname = `/${located.memberPath.split('/').map(encodeURIComponent).join('/')}`;
        return Response.redirect(redirectedUrl.href, 302);
      }
      asset = {
        bytes: await fs.readFile(located.path),
        mimeType: mimeTypeFor(memberPath),
      };
    }
    if (/\.svgz$/i.test(memberPath) && asset.bytes[0] === 0x1f && asset.bytes[1] === 0x8b) {
      asset = { ...asset, bytes: await decodeSvgz(asset.bytes, memberPath), mimeType: 'image/svg+xml' };
    }
    if (/\.html?$/i.test(memberPath) && !/\.js\.htm$/i.test(memberPath)) {
      let html = normalizeHtmlCharset(decodeHtml(asset.bytes));
      if (/^docs\/slp\//i.test(memberPath)) {
        html = await inlineSlpDiagrams(html, request.url, url.hostname);
      }
      html = injectEmbeddedPrintSupport(html);
      if (/^docs\/www\/LLF_general\/[a-z]{2}-[a-z]{2}\//i.test(memberPath)) {
        html = injectLlfNavigationSupport(html);
      }
      asset = {
        bytes: Buffer.from(html, 'utf8'),
        mimeType: 'text/html; charset=utf-8',
      };
    }
    return new Response(asset.bytes, { status: 200, headers: dataResponseHeaders(asset.mimeType, memberPath) });
  } catch (error) {
    console.error(`Could not serve ElsaWin resource ${memberPath}:`, error);
    return new Response('Resource could not be read', { status: 500 });
  }
}

async function handleDataProtocol(request) {
  const response = await loadDataResource(request);
  const requestId = new URL(request.url).searchParams.get('elsiviewer-document-request');
  if (response.status !== 302 && /^[a-f0-9-]{36}$/i.test(requestId || '') &&
      mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('data:document-load-result', { requestId, ok: response.ok });
  }
  return response;
}

function mimeTypeFor(memberPath) {
  if (/\.js\.htm$/i.test(memberPath)) return 'text/javascript; charset=utf-8';
  const extension = path.extname(memberPath).toLowerCase();
  return ({
    '.htm': 'text/html; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svgz': 'image/svg+xml',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.wma': 'audio/x-ms-wma',
    '.wmv': 'video/x-ms-wmv',
    '.mp4': 'video/mp4',
    '.xls': 'application/vnd.ms-excel',
    '.ttf': 'font/ttf',
    '.ico': 'image/vnd.microsoft.icon',
    '.xml': 'application/xml; charset=utf-8',
    '.xsl': 'application/xml; charset=utf-8',
    '.ent': 'application/xml; charset=utf-8',
    '.dtd': 'application/xml; charset=utf-8',
  })[extension] || 'application/octet-stream';
}

function sevenZipPath() {
  const binaryName = process.platform === 'win32'
    ? '7z.exe'
    : process.platform === 'linux'
      ? '7zzs'
      : `7zz-${process.arch}`;
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'tools', binaryName);
  }
  const sevenZip = require('7zip-bin-full');
  if (process.platform === 'darwin') return sevenZip.path7zc;
  if (process.platform === 'linux') return sevenZip.path7zzs;
  return sevenZip.path7z;
}

async function cacheRoot() {
  let preferredCache;
  if (process.platform === 'linux') {
    const xdgCacheHome = process.env.XDG_CACHE_HOME;
    const cacheBase = xdgCacheHome && path.isAbsolute(xdgCacheHome)
      ? xdgCacheHome
      : path.join(app.getPath('home'), '.cache');
    preferredCache = path.join(cacheBase, appDirectoryName);
  } else if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    const cacheBase = localAppData && path.isAbsolute(localAppData)
      ? localAppData
      : path.join(app.getPath('home'), 'AppData', 'Local');
    preferredCache = path.join(cacheBase, appDirectoryName, 'data-cache');
  } else if (process.platform === 'darwin') {
    preferredCache = path.join(app.getPath('home'), 'Library', 'Caches', appDirectoryName);
  } else {
    preferredCache = path.join(app.getPath('userData'), 'data-cache');
  }

  for (const candidate of [preferredCache, path.join(app.getPath('userData'), 'data-cache')]) {
    try {
      await fs.mkdir(candidate, { recursive: true });
      await fs.access(candidate, constants.W_OK);
      return candidate;
    } catch {
      // Try Electron's per-user application data directory as a fallback.
    }
  }
  throw new Error('Could not create a writable data cache directory.');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 800,
    minHeight: 560,
    title: appName,
    icon: path.join(__dirname, 'assets', 'icons', 'elsiviewer.png'),
    backgroundColor: '#f4f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setZoomMode('isolated');
  mainWindow.webContents.setZoomFactor(1);
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    const primary = process.platform === 'darwin' ? input.meta : input.control;
    const key = String(input.key || '').toLowerCase();
    const code = String(input.code || '').toLowerCase();
    const noAlt = !input.alt;

    if (input.key === 'F12' ||
        (primary && input.shift && noAlt && ['i', 'j', 'c'].includes(key))) {
      event.preventDefault();
      mainWindow.webContents.toggleDevTools();
      return;
    }

    if (primary && noAlt && (key === '+' || key === '=' || code === 'numpadadd')) {
      event.preventDefault();
      changePageZoom(mainWindow.webContents, 'in');
      return;
    }
    if (primary && noAlt && (key === '-' || key === '_' || code === 'numpadsubtract')) {
      event.preventDefault();
      changePageZoom(mainWindow.webContents, 'out');
      return;
    }
    if (primary && noAlt && (key === '0' || code === 'numpad0')) {
      event.preventDefault();
      changePageZoom(mainWindow.webContents, 'reset');
      return;
    }
    if ((primary && noAlt && key === 'r') || input.key === 'F5') {
      event.preventDefault();
      if (input.shift || input.control && input.key === 'F5') {
        mainWindow.webContents.reloadIgnoringCache();
      } else {
        mainWindow.webContents.reload();
      }
      return;
    }
    if (input.key === 'F11' && !input.control && !input.meta && !input.alt && !input.shift) {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

function changePageZoom(webContents, direction) {
  const currentFactor = webContents.getZoomFactor();
  const nextFactor = direction === 'reset'
    ? 1
    : direction === 'in'
      ? Math.min(5, currentFactor * 1.2)
      : Math.max(0.25, currentFactor / 1.2);
  webContents.setZoomFactor(nextFactor);
  return nextFactor;
}

function createDataService() {
  return new ElsaDataService(source, {
    vehicleIndexRoot,
    onVehicleIndexBuilding: ({ locale, packageLabel }) => {
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
      mainWindow.webContents.send('data:vehicle-index-building', { locale, packageLabel });
    },
  });
}

function resolveSelectableDataLanguages(availableLanguages, enabledLanguages) {
  const available = new Map(availableLanguages.map((language) => [language.toLowerCase(), language]));
  const matching = enabledLanguages.map((language) => available.get(language.toLowerCase())).filter(Boolean);
  if (matching.length || !availableLanguages.length) return matching;
  return [availableLanguages[0]];
}

async function prepareIndexesForLanguages(packageIds, languages, notifyIndexing) {
  const vehicleIndexWarnings = [];
  for (const language of languages) {
    vehicleIndexWarnings.push(...await dataService.prepareVehicleIndexes(packageIds, language, { notifyIndexing }));
  }
  return vehicleIndexWarnings;
}

async function scanConfiguredDataFolders(folderPaths, enabledLanguages, { notifyIndexing = false } = {}) {
  const result = await source.scanFolders(folderPaths);
  dataService = createDataService();
  const availableLanguages = result.packages.flatMap((item) => item.locales || []);
  const selectableDataLanguages = resolveSelectableDataLanguages(availableLanguages, enabledLanguages);
  const packageIds = result.packages.map((item) => item.id);
  const vehicleIndexWarnings = await prepareIndexesForLanguages(packageIds, selectableDataLanguages, notifyIndexing);
  return { ...result, selectableDataLanguages, cachePath: source.cacheRoot, vehicleIndexWarnings };
}

ipcMain.handle('data:load-configured-folders', async () => {
  const settings = await settingsStore.load();
  const result = await scanConfiguredDataFolders(settings.dataFolderPaths, settings.enabledLanguages, {
    notifyIndexing: true,
  });
  return { ...result, settings, systemLanguages: app.getPreferredSystemLanguages() };
});

ipcMain.handle('data:add-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose an ElsaWin data folder',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const folderPath = await fs.realpath(result.filePaths[0]);
  const currentSettings = await settingsStore.load();
  if (currentSettings.dataFolderPaths.includes(folderPath)) {
    throw new Error('That data folder is already configured.');
  }
  const { packages } = await source.inspectFolder(folderPath);
  if (!packages.length) {
    throw new Error('No ElsaWin data package was found in that folder.');
  }
  for (const dataPackage of packages) {
    try {
      await dataService.validateDataset(dataPackage);
    } catch (error) {
      throw new Error(`${dataPackage.label}: ${error.message}`, { cause: error });
    }
  }
  try {
    const resultWithNewFolder = await scanConfiguredDataFolders([
      ...currentSettings.dataFolderPaths,
      folderPath,
    ], currentSettings.enabledLanguages, { notifyIndexing: true });
    const addedFolder = resultWithNewFolder.folders.find((item) => item.path === folderPath);
    if (!addedFolder?.packages.length) {
      throw new Error(addedFolder?.error || 'No ElsaWin data package was found in that folder.');
    }
    const settings = await settingsStore.addDataFolder(folderPath);
    return { ...resultWithNewFolder, settings };
  } catch (error) {
    await scanConfiguredDataFolders(currentSettings.dataFolderPaths, currentSettings.enabledLanguages, {
      notifyIndexing: true,
    });
    throw error;
  }
});

ipcMain.handle('data:remove-folder', async (_event, folderPath) => {
  if (typeof folderPath !== 'string' || !path.isAbsolute(folderPath)) {
    throw new Error('The selected data folder path is invalid.');
  }
  const removedPackageIds = [...source.packages.values()]
    .filter((dataPackage) => path.resolve(dataPackage.sourceFolderPath) === path.resolve(folderPath))
    .map((dataPackage) => dataPackage.id);
  const settings = await settingsStore.removeDataFolder(folderPath);
  await dataService.removeVehicleIndexesForPackages(removedPackageIds).catch((error) => {
    console.warn('Could not remove stale vehicle search indexes:', error);
  });
  const result = await scanConfiguredDataFolders(settings.dataFolderPaths, settings.enabledLanguages, {
    notifyIndexing: true,
  });
  return { ...result, settings };
});

ipcMain.handle('settings:set-preferred-data-language', (_event, language) =>
  settingsStore.setPreferredDataLanguage(language),
);

ipcMain.handle('settings:set-ui-language', (_event, language) =>
  settingsStore.setUiLanguage(language),
);

ipcMain.handle('settings:set-enabled-languages', async (_event, languages) => {
  const availableLanguages = [...new Set([...source.packages.values()].flatMap((item) => source.locales(item)))];
  if (!Array.isArray(languages) || !languages.length || languages.some((language) =>
    typeof language !== 'string' || !availableLanguages.some((available) => available.toLowerCase() === language.toLowerCase()),
  )) {
    throw new Error('One or more selected languages are not available in the configured datasets.');
  }
  const settings = await settingsStore.setEnabledLanguages(languages, availableLanguages);
  const selectableDataLanguages = resolveSelectableDataLanguages(availableLanguages, settings.enabledLanguages);
  const vehicleIndexWarnings = await prepareIndexesForLanguages(
    [...source.packages.keys()], selectableDataLanguages, true,
  );
  return { settings, selectableDataLanguages, vehicleIndexWarnings };
});

ipcMain.handle('settings:set-cache-limit', async (_event, cacheLimitBytes) => {
  const settings = await settingsStore.setCacheLimitBytes(cacheLimitBytes);
  const cache = await source.setCacheLimitBytes(settings.cacheLimitBytes);
  return { settings, cache };
});

ipcMain.handle('data:vehicle-options', (_event, packageIds, locale, selection) =>
  dataService.vehicleOptionsForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:repair-documents', (_event, packageIds, locale, selection) =>
  dataService.repairDocumentsForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:indexed-manuals', (_event, family, packageIds, locale, selection) =>
  dataService.indexedManualDocumentsForPackages(packageIds, family, locale, selection),
);

ipcMain.handle('data:resolve-indexed-manual-reference', (_event, family, packageIds, locale, selection, reference) =>
  dataService.resolveIndexedManualReference(family, packageIds, locale, selection, reference),
);

ipcMain.handle('data:current-flow-diagrams', (_event, packageIds, locale, selection) =>
  dataService.currentFlowDiagramsForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:technical-information', (_event, packageIds, locale, selection) =>
  dataService.technicalInformationForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:maintenance-tasks', (_event, packageIds, locale, selection) =>
  dataService.maintenanceTasksForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:au-documents', (_event, packageIds, locale, selection) =>
  dataService.auDocumentsForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:apos-groups', (_event, packageIds, locale, selection) =>
  dataService.aposGroupsForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:apos-image', (_event, packageId, filename) => {
  if (!/^[a-f0-9]{64}$/i.test(String(packageId || '')) ||
      !/^[a-z0-9_-]+\.tiff?$/i.test(String(filename || ''))) {
    throw new Error('The selected APOS illustration is invalid. Find repair operations again.');
  }
  return dataService.aposImage(packageId, filename);
});

ipcMain.handle('data:snk-catalog', (_event, packageIds, locale, selection) =>
  dataService.snkCatalogForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:saz-packages', (_event, packageIds, locale, selection) =>
  dataService.sazPackagesForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:llf-pages', (_event, packageIds, locale, selection) =>
  dataService.llfPagesForPackages(packageIds, locale, selection),
);

ipcMain.handle('data:snk-image', (_event, packageId, filename) => {
  if (!/^[a-f0-9]{64}$/i.test(String(packageId || '')) ||
      !/^[a-z0-9_-]+\.tiff?$/i.test(String(filename || ''))) {
    throw new Error('The selected SNK illustration is invalid. Find catalogue entries again.');
  }
  return dataService.snkImage(packageId, filename);
});

ipcMain.handle('data:save-open-technical-attachment', async (_event, packageId, memberPath) => {
  if (!/^[a-f0-9]{64}$/i.test(String(packageId || '')) ||
      !/^docs\/hs2\/.+\.doc$/i.test(String(memberPath || ''))) {
    throw new Error('The selected Word attachment is invalid. Find technical information again.');
  }
  const located = await source.hs2Asset(packageId, memberPath);
  if (!located) throw new Error('The Word attachment could not be found in the selected dataset.');
  const filename = path.basename(located.memberPath);
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save technical-information attachment',
    defaultPath: path.join(app.getPath('downloads'), filename),
    filters: [{ name: 'Microsoft Word document', extensions: ['doc'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  await fs.copyFile(located.path, result.filePath);
  const openError = await shell.openPath(result.filePath);
  return { canceled: false, filePath: result.filePath, openError };
});

ipcMain.handle('data:print-pdf', async (event, packageId, memberPath) => {
  const normalizedPath = String(memberPath || '').replaceAll('\\', '/');
  if (!mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !/^[a-f0-9]{64}$/i.test(String(packageId || '')) ||
      normalizedPath.split('/').some((segment) => segment === '..') || normalizedPath.startsWith('/') ||
      !/^docs\/hs2\/[a-z0-9_-]+\/[a-z]{2}-[a-z]{2}\/.+\.pdf$/i.test(normalizedPath)) {
    throw new Error('The selected PDF cannot be printed from this window.');
  }

  const frame = mainWindow.webContents.mainFrame.framesInSubtree.find((candidate) => {
    if (candidate.isDestroyed() || candidate.detached) return false;
    try {
      const actual = new URL(candidate.url);
      return actual.protocol === 'elsiviewer-data:' &&
        actual.hostname.toLowerCase() === String(packageId).toLowerCase() &&
        decodeURIComponent(actual.pathname).replace(/^\/+/, '').toLowerCase() === normalizedPath.toLowerCase();
    } catch {
      return false;
    }
  });
  if (!frame) throw new Error('The embedded PDF viewer is no longer available.');
  await frame.executeJavaScript('window.print()', true);
  return { printed: true };
});

// Current-flow diagram pages mark each sheet with page-break-before; those are
// only honoured when the frame prints its own document, not as part of the
// main window.
ipcMain.handle('data:print-slp-document', async (event, packageId, memberPath) => {
  const normalizedPath = String(memberPath || '').replaceAll('\\', '/');
  if (!mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !/^[a-f0-9]{64}$/i.test(String(packageId || '')) ||
      normalizedPath.split('/').some((segment) => segment === '..') || normalizedPath.startsWith('/') ||
      !/^docs\/slp\/[a-z0-9_-]+\/[a-z]{2}-[a-z]{2}\/[^/]+\.html?$/i.test(normalizedPath)) {
    throw new Error('The selected diagram cannot be printed from this window.');
  }

  const frame = mainWindow.webContents.mainFrame.framesInSubtree.find((candidate) => {
    if (candidate.isDestroyed() || candidate.detached) return false;
    try {
      const actual = new URL(candidate.url);
      return actual.protocol === 'elsiviewer-data:' &&
        actual.hostname.toLowerCase() === String(packageId).toLowerCase() &&
        decodeURIComponent(actual.pathname).replace(/^\/+/, '').toLowerCase() === normalizedPath.toLowerCase();
    } catch {
      return false;
    }
  });
  if (!frame) throw new Error('The current-flow diagram is no longer available.');
  await frame.executeJavaScript('window.print()', true);
  return { printed: true };
});

ipcMain.handle('window:change-zoom', (event, direction) => {
  if (!mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !['in', 'out', 'reset'].includes(direction)) {
    throw new Error('The page zoom request is invalid.');
  }

  return { factor: changePageZoom(event.sender, direction) };
});

ipcMain.handle('app:get-version', (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('The application version request is invalid.');
  }
  return app.getVersion();
});

ipcMain.handle('clipboard:copy-reference', (event, reference) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('The reference copy request is invalid.');
  }
  const text = String(reference || '').trim();
  if (!text || text.length > 50000) throw new Error('The reference is empty or too long to copy.');
  clipboard.writeText(text);
  return true;
});

ipcMain.handle('data:read-repair-document', (_event, packageId, locale, selection, documentId, dataGroup) =>
  dataService.readIndexedManualDocument(dataGroup, packageId, locale, selection, documentId),
);

ipcMain.handle('data:read-repair-stream', (_event, packageId, locale, selection, documentId, sourceStreamName, targetId, dataGroup) =>
  dataService.readIndexedManualStream(dataGroup, packageId, locale, selection, documentId, sourceStreamName, targetId),
);

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  settingsStore = new SettingsStore(path.join(profileRoot, 'settings.json'));
  vehicleIndexRoot = path.join(profileRoot, 'indexes');
  const settings = await settingsStore.load();
  source = new DataSource(await cacheRoot(), sevenZipPath(), settings.cacheLimitBytes);
  dataService = createDataService();
  await protocol.handle('elsiviewer-data', handleDataProtocol);
  createWindow();
  source.scheduleCachePrune();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  dialog.showErrorBox(appName, error.message);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
