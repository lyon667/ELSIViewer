const elements = {
  toolbar: document.querySelector('.app-toolbar'),
  toolbarGroupSelect: document.getElementById('toolbar-group-select'),
  sourceStatus: document.getElementById('source-status'),
  locale: document.getElementById('locale-select'),
  make: document.getElementById('make-select'),
  model: document.getElementById('model-select'),
  salesModelCode: document.getElementById('sales-model-code-input'),
  year: document.getElementById('year-select'),
  engine: document.getElementById('engine-select'),
  gearbox: document.getElementById('gearbox-select'),
  gearboxType: document.getElementById('gearbox-type-select'),
  drive: document.getElementById('drive-select'),
  find: document.getElementById('find-documents'),
  recentVehicles: document.getElementById('recent-vehicle-select'),
  forgetRecentVehicles: document.getElementById('forget-recent-vehicles'),
  notes: document.getElementById('data-notes'),
  vehicleContextStatus: document.getElementById('vehicle-context-status'),
  languageContextStatus: document.getElementById('language-context-status'),
  groupContextStatus: document.getElementById('group-context-status'),
  datasetContextStatus: document.getElementById('dataset-context-status'),
  appVersion: document.getElementById('app-version'),
  navigateBack: document.getElementById('navigate-back'),
  navigateForward: document.getElementById('navigate-forward'),
  printDocument: document.getElementById('print-document'),
  zoomOut: document.getElementById('zoom-out'),
  zoomIn: document.getElementById('zoom-in'),
  openVehicleSelection: document.getElementById('open-vehicle-selection'),
  vehicleDialog: document.getElementById('vehicle-dialog'),
  closeVehicleSelection: document.getElementById('close-vehicle-selection'),
  openSettings: document.getElementById('open-settings'),
  settingsDialog: document.getElementById('settings-dialog'),
  closeSettings: document.getElementById('close-settings'),
  addDatasetFolder: document.getElementById('add-data-folder'),
  settingsDatasetList: document.getElementById('settings-dataset-list'),
  settingsDatasetEmpty: document.getElementById('settings-dataset-empty'),
  loadedDatasetsSummary: document.getElementById('loaded-datasets-summary'),
  cacheLimitGiB: document.getElementById('cache-limit-gib'),
  saveCacheLimit: document.getElementById('save-cache-limit'),
  cacheLimitStatus: document.getElementById('cache-limit-status'),
  cacheFolderPath: document.getElementById('cache-folder-path'),
  enabledLanguageList: document.getElementById('enabled-language-list'),
  enabledLanguageStatus: document.getElementById('enabled-language-status'),
  saveEnabledLanguages: document.getElementById('save-enabled-languages'),
  uiLanguage: document.getElementById('ui-language-select'),
  saveUiLanguage: document.getElementById('save-ui-language'),
  busyDialog: document.getElementById('busy-dialog'),
  busyMessage: document.getElementById('busy-message'),
  imageViewerDialog: document.getElementById('image-viewer-dialog'),
  imageViewerViewport: document.getElementById('image-viewer-viewport'),
  imageViewerImage: document.getElementById('image-viewer-image'),
  imageViewerCaption: document.getElementById('image-viewer-caption'),
  imageViewerClose: document.getElementById('image-viewer-close'),
  imageViewerReset: document.getElementById('image-viewer-reset'),
  count: document.getElementById('document-count'),
  listTitle: document.getElementById('data-list-title'),
  hint: document.getElementById('document-hint'),
  treeFilterRow: document.getElementById('tree-filter-row'),
  treeFilterInput: document.getElementById('tree-filter-input'),
  treeExpandAll: document.getElementById('tree-expand-all'),
  treeCollapseAll: document.getElementById('tree-collapse-all'),
  treeFilterEmpty: document.getElementById('tree-filter-empty'),
  list: document.getElementById('document-list'),
  viewer: document.querySelector('.viewer'),
  documentPanel: document.getElementById('document-panel'),
  heading: document.getElementById('document-heading'),
  text: document.getElementById('document-text'),
};

let optionNotes = [];
let datasetWarnings = [];
let activeDatasetFolders = [];
let activeDataPackages = [];
let availableLocales = [];
let enabledLanguages = ['en-GB'];
let documentRequest = 0;
let optionsRequest = 0;
let documentOpenRequest = 0;
let activeVehicleTypes = [];
let activeSalesModelCode = '';
let activeDocument = null;
let availableDocuments = [];
let activeDiagram = null;
let availableDiagrams = [];
let activeTechnicalInformation = null;
let activeMaintenance = null;
let activeAu = null;
let activeApos = null;
let activeSnk = null;
let activeLlfGuide = null;
let activeSaz = null;
let availableLlfPages = [];
let activeDataGroup = 'repair';
let navigationHistory = [];
let navigationForwardHistory = [];
let restoringNavigation = false;
let preferredDataLanguage = 'en-GB';
let uiLanguagePreference = 'auto';
let systemLanguages = [];
let nextBusyOperationId = 0;
let pendingEmbeddedDocument = null;
let activeVehicleOptionsBusy = null;
let activeLanguageSettingsBusy = null;
let activeDatasetFolderBusy = null;
let activeConfiguredFoldersBusy = null;
const busyOperations = new Map();
let toolbarResizeObserver = null;
let treeFilterExpansion = null;
let copyReferenceMenu = null;
const imageView = { fitWidth: 0, fitHeight: 0, scale: 1, panX: 0, panY: 0, pointer: null };
let pendingPrintHeight = null;
let printPreparationActive = false;
const GIB = 1024 ** 3;
const MAX_NAVIGATION_HISTORY = 30;
const RECENT_VEHICLES_KEY = 'elsiviewer.recentVehicles';
const MAX_RECENT_VEHICLES = 10;
const selectFilters = new Map();
const i18n = window.elsiviewerI18n;

function t(key, values = {}) {
  return i18n.t(key, values);
}

function setUiText(element, key, values = {}) {
  delete element.dataset.i18nPlural;
  delete element.dataset.i18nCount;
  element.dataset.i18n = key;
  if (Object.keys(values).length) element.dataset.i18nParams = JSON.stringify(values);
  else delete element.dataset.i18nParams;
  element.textContent = t(key, values);
}

function setUiPluralText(element, key, count, values = {}) {
  delete element.dataset.i18n;
  delete element.dataset.i18nParams;
  element.dataset.i18nPlural = key;
  element.dataset.i18nCount = String(count);
  if (Object.keys(values).length) element.dataset.i18nParams = JSON.stringify(values);
  else delete element.dataset.i18nParams;
  element.textContent = i18n.tp(key, count, values);
}

function setUiPluralAttribute(element, attribute, key, count, values = {}) {
  const dataName = `i18n${attribute.replace(/(^|-)([a-z])/g, (_match, _dash, letter) => letter.toUpperCase())}`;
  delete element.dataset[dataName];
  delete element.dataset[`${dataName}Plural`];
  element.dataset[`${dataName}Plural`] = key;
  element.dataset[`${dataName}Count`] = String(count);
  if (Object.keys(values).length) element.dataset[`${dataName}Params`] = JSON.stringify(values);
  else delete element.dataset[`${dataName}Params`];
  element.setAttribute(attribute, i18n.tp(key, count, values));
}

function setPlainText(element, text) {
  delete element.dataset.i18n;
  delete element.dataset.i18nParams;
  delete element.dataset.i18nPlural;
  delete element.dataset.i18nCount;
  element.textContent = text;
}

function replaceElementContents(element, ...children) {
  if (element === elements.text && children.length) showDocumentPanelContent();
  setPlainText(element, '');
  element.replaceChildren(...children);
}

function showDocumentPanelContent() {
  elements.viewer.classList.remove('is-startup-state');
  elements.documentPanel.classList.remove('is-startup-state');
  elements.text.classList.remove('is-startup-state');
  elements.heading.hidden = false;
}

function showCenteredPanelState(titleKey, descriptionKey, actionKey = '', action = null) {
  const state = document.createElement('section');
  state.className = 'startup-state';
  const title = document.createElement('h1');
  setUiText(title, titleKey);
  const description = document.createElement('p');
  setUiText(description, descriptionKey);
  state.append(title, description);
  if (actionKey && action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'primary-button startup-state-action';
    setUiText(button, actionKey);
    button.addEventListener('click', action);
    state.append(button);
  }
  elements.documentPanel.classList.add('is-startup-state');
  elements.text.classList.add('is-startup-state');
  elements.text.classList.remove('has-slp-frame');
  elements.heading.hidden = true;
  elements.text.replaceChildren(state);
}

function renderBrowseResultState(resultCount) {
  elements.viewer.classList.remove('is-startup-state');
  showCenteredPanelState(
    resultCount ? 'Select an item' : 'No matching information found',
    resultCount
      ? 'Choose an item from the list to view its content.'
      : 'Try another data group or adjust the vehicle selection.',
  );
}

function renderBrowseErrorState(message) {
  elements.viewer.classList.remove('is-startup-state');
  showCenteredPanelState('Could not read data', String(message || ''));
}

function renderStartupState() {
  elements.viewer.classList.add('is-startup-state');
  if (!activeDataPackages.length) {
    showCenteredPanelState(
      activeDatasetFolders.length ? 'No usable data is available.' : 'Add data to get started',
      activeDatasetFolders.length
        ? 'Review existing data folders or add another in Settings.'
        : 'Configure a local data folder in Settings. The data stays on this computer.',
      'Open Settings',
      () => elements.openSettings.click(),
    );
    return;
  }
  if (!elements.locale.value) {
    showCenteredPanelState(
      'Choose a data language',
      'Enable at least one data language in Settings before selecting a vehicle.',
      'Open Settings',
      () => elements.openSettings.click(),
    );
    return;
  }
  if (!hasVehicleSelection()) {
    showCenteredPanelState(
      'Select vehicle',
      'Choose the data language and vehicle whose information you want to browse.',
      'Select vehicle',
      () => elements.openVehicleSelection.click(),
    );
    return;
  }
  showCenteredPanelState(
    'Choose a data group',
    'Select a group in the toolbar to browse data for this vehicle.',
  );
}

function setUiSegments(element, segments, separator = '') {
  const children = [];
  for (const segment of segments.filter((item) => item !== null && item !== undefined && item !== '')) {
    if (children.length) children.push(document.createTextNode(separator));
    if (typeof segment === 'string') {
      children.push(document.createTextNode(segment));
      continue;
    }
    const span = document.createElement('span');
    setUiText(span, segment.key, segment.values || {});
    children.push(span);
  }
  replaceElementContents(element, ...children);
}

function setPluralStatus(key, count, values = {}) {
  setUiPluralText(elements.sourceStatus, key, count, values);
  setUiPluralAttribute(elements.sourceStatus, 'title', key, count, values);
  elements.sourceStatus.classList.remove('error');
}

function setUiAttribute(element, attribute, key, values = {}) {
  const dataName = `i18n${attribute.replace(/(^|-)([a-z])/g, (_match, _dash, letter) => letter.toUpperCase())}`;
  delete element.dataset[`${dataName}Plural`];
  delete element.dataset[`${dataName}Count`];
  element.dataset[dataName] = key;
  if (Object.keys(values).length) element.dataset[`${dataName}Params`] = JSON.stringify(values);
  else delete element.dataset[`${dataName}Params`];
  element.setAttribute(attribute, t(key, values));
}

function setStatus(message, isError = false, values = {}) {
  setUiText(elements.sourceStatus, message, values);
  setUiAttribute(elements.sourceStatus, 'title', message, values);
  elements.sourceStatus.classList.toggle('error', isError);
}

function updateBusyDialog() {
  const message = [...busyOperations.values()].at(-1);
  if (message) {
    setUiText(elements.busyMessage, message.key, message.values);
    if (!elements.busyDialog.open) elements.busyDialog.showModal();
  } else if (elements.busyDialog.open) {
    elements.busyDialog.close();
  }
}

function beginBusy(message, values = {}) {
  const id = ++nextBusyOperationId;
  busyOperations.set(id, { key: message, values });
  updateBusyDialog();
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    busyOperations.delete(id);
    updateBusyDialog();
  };
  finish.update = (nextMessage, nextValues = {}) => {
    if (finished) return;
    busyOperations.set(id, { key: nextMessage, values: nextValues });
    updateBusyDialog();
  };
  return finish;
}

function finishEmbeddedDocumentLoad() {
  if (!pendingEmbeddedDocument) return;
  const { finishBusy, timeout } = pendingEmbeddedDocument;
  pendingEmbeddedDocument = null;
  clearTimeout(timeout);
  finishBusy();
}

function showEmbeddedDocument(frame, packageId, memberPath, { opening, ready, error, fragment = '' }) {
  const requestId = crypto.randomUUID();
  const encodedPath = memberPath.split('/').map(encodeURIComponent).join('/');
  const url = new URL(`elsiviewer-data://${packageId}/${encodedPath}${fragment}`);
  url.searchParams.set('elsiviewer-document-request', requestId);
  frame.referrerPolicy = 'no-referrer';

  const pending = {
    requestId,
    finishBusy: beginBusy(opening),
    timeout: null,
    accepted: false,
    loaded: false,
    complete(ok) {
      if (pendingEmbeddedDocument !== pending) return;
      finishEmbeddedDocumentLoad();
      if (!ok) {
        const note = document.createElement('p');
        note.className = 'manual-render-warning';
        setUiText(note, error);
        replaceElementContents(elements.text, note);
        elements.text.classList.remove('has-slp-frame');
        elements.printDocument.disabled = true;
      }
      setStatus(ok ? ready : error, !ok);
    },
  };
  pendingEmbeddedDocument = pending;
  frame.addEventListener('load', () => {
    if (pendingEmbeddedDocument !== pending) return;
    pending.loaded = true;
    if (pending.accepted) {
      pending.complete(true);
    } else {
      // Chromium can fire load for a failed navigation that never reached the protocol handler.
      pending.timeout = setTimeout(() => pending.complete(false), 5000);
    }
  }, { once: true });
  frame.addEventListener('error', () => pending.complete(false), { once: true });
  frame.src = url.href;
  replaceElementContents(elements.text, frame);
  elements.text.classList.add('has-slp-frame');
  setStatus(opening);
}

function applyImageView() {
  const viewport = elements.imageViewerViewport;
  const image = elements.imageViewerImage;
  const maxX = Math.max(0, (imageView.fitWidth * imageView.scale - viewport.clientWidth) / 2);
  const maxY = Math.max(0, (imageView.fitHeight * imageView.scale - viewport.clientHeight) / 2);
  imageView.panX = Math.max(-maxX, Math.min(maxX, imageView.panX));
  imageView.panY = Math.max(-maxY, Math.min(maxY, imageView.panY));
  image.style.width = `${imageView.fitWidth}px`;
  image.style.height = `${imageView.fitHeight}px`;
  image.style.left = `calc(50% + ${imageView.panX}px)`;
  image.style.top = `calc(50% + ${imageView.panY}px)`;
  image.style.transform = `translate(-50%, -50%) scale(${imageView.scale})`;
}

function fitImageViewer() {
  const image = elements.imageViewerImage;
  const viewport = elements.imageViewerViewport;
  if (!image.naturalWidth || !image.naturalHeight || !viewport.clientWidth || !viewport.clientHeight) return;
  const fit = Math.min(viewport.clientWidth / image.naturalWidth, viewport.clientHeight / image.naturalHeight);
  imageView.fitWidth = image.naturalWidth * fit;
  imageView.fitHeight = image.naturalHeight * fit;
  imageView.scale = 1;
  imageView.panX = 0;
  imageView.panY = 0;
  applyImageView();
}

function openImageViewer(source, caption) {
  if (!/^data:image\/(?:svg\+xml|png|jpe?g|gif|webp);base64,/i.test(String(source || ''))) return;
  if (caption) setPlainText(elements.imageViewerCaption, caption);
  else setUiText(elements.imageViewerCaption, 'Image viewer');
  elements.imageViewerImage.alt = caption || '';
  elements.imageViewerImage.onload = () => requestAnimationFrame(fitImageViewer);
  elements.imageViewerImage.onerror = () => setStatus('Could not load this image in the viewer.', true);
  if (!elements.imageViewerDialog.open) elements.imageViewerDialog.showModal();
  elements.imageViewerImage.src = source;
  elements.imageViewerClose.focus();
}

function closeImageViewer() {
  if (elements.imageViewerDialog.open) elements.imageViewerDialog.close();
}

function resetImageViewer() {
  imageView.scale = 1;
  imageView.panX = 0;
  imageView.panY = 0;
  applyImageView();
}

function updateNavigationControls() {
  elements.navigateBack.disabled = !navigationHistory.length;
  elements.navigateForward.disabled = !navigationForwardHistory.length;
  elements.printDocument.disabled = !(
    activeDocument?.current || activeDiagram?.current || activeTechnicalInformation?.current ||
    activeMaintenance?.current || activeAu?.current || activeApos?.current || activeSnk?.current || activeLlfGuide?.current
    || activeSaz?.current
  );
}

function updateToolbarDensity() {
  const toolbar = elements.toolbar;
  if (!toolbar?.clientWidth) return;
  for (const density of ['full', 'active-label', 'compact', 'group-picker']) {
    toolbar.dataset.density = density;
    if (toolbar.scrollWidth <= toolbar.clientWidth + 1) return;
  }
}

function snapshotContext(context) {
  if (!context) return null;
  return {
    ...context,
    current: context.current && typeof context.current === 'object'
      ? { ...context.current }
      : context.current,
  };
}

function navigationStateKey(snapshot) {
  const group = snapshot.group;
  const context = ['repair', 'igg', 'ki2'].includes(group) ? snapshot.activeDocument
    : group === 'slp' ? snapshot.activeDiagram
      : group === 'hs2' ? snapshot.activeTechnicalInformation
        : group === 'wt' ? snapshot.activeMaintenance
          : group === 'au' ? snapshot.activeAu
            : group === 'apos' ? snapshot.activeApos
              : group === 'snk' ? snapshot.activeSnk
                : group === 'saz' ? snapshot.activeSaz : snapshot.activeLlfGuide;
  if (!context?.current) return `${group}:list`;
  if (['repair', 'igg', 'ki2'].includes(group)) {
    const current = context.current;
    return JSON.stringify([group, current.packageId, current.documentId, current.memberPath, current.streamName]);
  }
  if (group === 'slp') {
    return JSON.stringify([group, context.current.diagram?.diagramId, context.current.page?.pageId || '']);
  }
  if (group === 'llf') {
    return JSON.stringify([group, context.current.item?.packageId, context.current.item?.memberPath,
      context.current.fragment || '']);
  }
  const current = context.current;
  return JSON.stringify([group, current.packageId, current.memberPath || current.documentId]);
}

function navigationTargetKey(group, item, page = null, streamName = '') {
  if (!item) return `${group}:list`;
  if (['repair', 'igg', 'ki2'].includes(group)) {
    return JSON.stringify([group, item.packageId, item.documentId, item.memberPath, streamName || item.xmlStream || '']);
  }
  if (group === 'slp') return JSON.stringify([group, item.diagramId, page?.pageId || '']);
  if (group === 'llf') return JSON.stringify([group, item.packageId, item.memberPath, page?.fragment || '']);
  return JSON.stringify([group, item.packageId, item.memberPath || item.documentId]);
}

function captureNavigationState() {
  if (!hasVehicleSelection()) return null;
  return {
    group: activeDataGroup,
    locale: elements.locale.value,
    selectionKey: JSON.stringify([elements.locale.value, currentSelection()]),
    availableDocuments,
    availableDiagrams,
    activeDocument: snapshotContext(activeDocument),
    activeDiagram: snapshotContext(activeDiagram),
    activeTechnicalInformation: snapshotContext(activeTechnicalInformation),
    activeMaintenance: snapshotContext(activeMaintenance),
    activeAu: snapshotContext(activeAu),
    activeApos: snapshotContext(activeApos),
    activeSnk: snapshotContext(activeSnk),
    activeLlfGuide: snapshotContext(activeLlfGuide),
    activeSaz: snapshotContext(activeSaz),
    availableLlfPages,
    count: elements.count.textContent,
    hint: elements.hint.textContent,
    hintHidden: elements.hint.hidden,
    notes: elements.notes.textContent,
    textScrollTop: elements.text.scrollTop,
  };
}

function pushNavigationSnapshot(snapshot, targetKey) {
  if (!snapshot || navigationStateKey(snapshot) === targetKey) return;
  navigationHistory.push(snapshot);
  if (navigationHistory.length > MAX_NAVIGATION_HISTORY) navigationHistory.shift();
  navigationForwardHistory = [];
  updateNavigationControls();
}

function recordNavigationTransition(group, item = null, page = null, streamName = '') {
  if (restoringNavigation) return;
  const snapshot = captureNavigationState();
  pushNavigationSnapshot(snapshot, navigationTargetKey(group, item, page, streamName));
}

function buildSnapshotTree(snapshot, requestId) {
  switch (snapshot.group) {
    case 'slp':
      return buildDiagramTree(snapshot.availableDiagrams, requestId);
    case 'hs2':
      return buildDocumentTree(snapshot.availableDocuments, requestId, openTechnicalInformation);
    case 'wt':
      return buildDocumentTree(snapshot.availableDocuments, requestId, openMaintenanceTask, 'maintenance items');
    case 'au':
      return buildDocumentTree(snapshot.availableDocuments, requestId, openAuDocument, 'AU sheets');
    case 'apos':
      return buildDocumentTree(snapshot.availableDocuments, requestId, openAposGroup, 'repair groups');
    case 'snk':
      return buildDocumentTree(snapshot.availableDocuments, requestId, openSnkItem, 'damage and repair entries');
    case 'llf':
      return buildDocumentTree(snapshot.availableLlfPages, requestId, openLlfGuidePage, 'paint and lacquer pages');
    case 'saz':
      return buildDocumentTree(snapshot.availableDocuments, requestId, openSazPackage, 'service packages');
    default:
      return buildDocumentTree(snapshot.availableDocuments, requestId);
  }
}

function restoreNavigationState(snapshot) {
  if (!snapshot || snapshot.selectionKey !== JSON.stringify([elements.locale.value, currentSelection()])) {
    clearNavigationHistory();
    return;
  }
  finishEmbeddedDocumentLoad();
  documentRequest += 1;
  documentOpenRequest += 1;
  const requestId = documentRequest;
  activeDataGroup = snapshot.group;
  availableDocuments = [...snapshot.availableDocuments];
  availableDiagrams = [...snapshot.availableDiagrams];
  activeDocument = snapshot.activeDocument;
  activeDiagram = snapshot.activeDiagram;
  activeTechnicalInformation = snapshot.activeTechnicalInformation;
  activeMaintenance = snapshot.activeMaintenance;
  activeAu = snapshot.activeAu;
  activeApos = snapshot.activeApos;
  activeSnk = snapshot.activeSnk;
  activeLlfGuide = snapshot.activeLlfGuide;
  activeSaz = snapshot.activeSaz;
  availableLlfPages = [...snapshot.availableLlfPages];
  updateDataGroupControls();
  elements.count.textContent = snapshot.count;
  elements.hint.hidden = snapshot.hintHidden;
  setPlainText(elements.hint, snapshot.hint);
  setPlainText(elements.notes, snapshot.notes);
  setTreeContent(buildSnapshotTree(snapshot, requestId));

  const context = ['repair', 'igg', 'ki2'].includes(snapshot.group) ? activeDocument
    : snapshot.group === 'slp' ? activeDiagram
      : snapshot.group === 'hs2' ? activeTechnicalInformation
          : snapshot.group === 'wt' ? activeMaintenance
            : snapshot.group === 'au' ? activeAu
              : snapshot.group === 'apos' ? activeApos
                : snapshot.group === 'snk' ? activeSnk
                  : snapshot.group === 'saz' ? activeSaz : activeLlfGuide;
  if (context?.current) {
    restoringNavigation = true;
    try {
      if (['repair', 'igg', 'ki2'].includes(snapshot.group)) {
        renderActiveStream();
        selectTreeDocument(context.currentItem || context.item || context.current);
        requestAnimationFrame(() => { elements.text.scrollTop = snapshot.textScrollTop; });
        setStatus('Document ready');
      } else if (snapshot.group === 'slp') {
        openCurrentFlowDiagram(context.current.diagram, context.current.page, null, requestId);
      } else if (snapshot.group === 'hs2') {
        openTechnicalInformation(context.current, null, requestId);
      } else if (snapshot.group === 'wt') {
        openMaintenanceTask(context.current, null, requestId);
      } else if (snapshot.group === 'au') {
        openAuDocument(context.current, null, requestId);
      } else if (snapshot.group === 'apos') {
        openAposGroup(context.current, null, requestId);
      } else if (snapshot.group === 'snk') {
        openSnkItem(context.current, null, requestId);
      } else if (snapshot.group === 'llf') {
        openLlfGuidePage(context.current.item, null, requestId, context.current.fragment || '');
      } else if (snapshot.group === 'saz') {
        openSazPackage(context.current, null, requestId);
      }
    } finally {
      restoringNavigation = false;
    }
  } else {
    renderBrowseResultState(Number(snapshot.count) || 0);
  }
  updateNavigationControls();
}

function clearNavigationHistory() {
  navigationHistory = [];
  navigationForwardHistory = [];
  updateNavigationControls();
}

function requestPrintContentHeight(frame) {
  return new Promise((resolve) => {
    const finish = (height) => {
      clearTimeout(timeout);
      if (pendingPrintHeight?.finish === finish) pendingPrintHeight = null;
      resolve(height);
    };
    const timeout = setTimeout(() => {
      finish(Number(frame.dataset.printContentHeight) || 0);
    }, 1000);
    pendingPrintHeight = { frame, finish };
    requestAnimationFrame(() => {
      frame.contentWindow?.postMessage({ type: 'elsiviewer-measure-print-content' }, '*');
    });
  });
}

async function printCurrentDocument() {
  if (elements.printDocument.disabled || printPreparationActive) return;
  const frame = elements.text.querySelector('iframe.slp-document-frame');
  if (frame?.contentWindow) {
    if (/\.pdf$/i.test(activeTechnicalInformation?.current?.memberPath || '')) {
      try {
        const current = activeTechnicalInformation.current;
        const result = await window.elsiviewer.printPdf(current.packageId, current.memberPath);
        if (!result?.printed) {
          setStatus('Could not start the embedded PDF print dialog. Use the PDF viewer toolbar.', true);
        }
      } catch (error) {
        setStatus(error.message || 'Could not start the embedded PDF print dialog. Use the PDF viewer toolbar.', true);
      }
      return;
    }
    let frameLocation = null;
    try {
      frameLocation = new URL(frame.src);
    } catch {
      frameLocation = null;
    }
    const framePath = frameLocation ? decodeURIComponent(frameLocation.pathname).replace(/^\/+/, '') : '';
    if (frameLocation?.protocol === 'elsiviewer-data:' && /^docs\/slp\//i.test(framePath)) {
      try {
        await window.elsiviewer.printSlpDocument(frameLocation.hostname, framePath);
      } catch (error) {
        setStatus(error.message || 'Could not print the current-flow diagram.', true);
      }
      return;
    }
    printPreparationActive = true;
    document.body.classList.add('preparing-embedded-document-print');
    frame.style.setProperty('--print-frame-width', '182mm');
    const measuredHeight = await requestPrintContentHeight(frame);
    if (elements.text.querySelector('iframe.slp-document-frame') !== frame) {
      document.body.classList.remove('preparing-embedded-document-print');
      frame.style.removeProperty('--print-frame-width');
      printPreparationActive = false;
      return;
    }
    const printHeight = measuredHeight || Number(frame.dataset.printContentHeight);
    if (Number.isFinite(printHeight) && printHeight > 0) {
      frame.style.setProperty('--print-frame-height', `${Math.ceil(printHeight)}px`);
    }
    document.body.classList.remove('preparing-embedded-document-print');
    document.body.classList.add('printing-embedded-document');
    const finishPrinting = () => {
      document.body.classList.remove('printing-embedded-document');
      document.body.classList.remove('preparing-embedded-document-print');
      frame.style.removeProperty('--print-frame-width');
      frame.style.removeProperty('--print-frame-height');
      printPreparationActive = false;
    };
    window.addEventListener('afterprint', finishPrinting, { once: true });
    try {
      window.print();
    } catch {
      window.removeEventListener('afterprint', finishPrinting);
      finishPrinting();
    }
    return;
  }
  window.print();
}

function updateDataGroupControls() {
  const labels = {
    repair: ['Workshop Repair Guide', 'Find repair documents'],
    igg: ['Information booklets', 'Find information booklets'],
    ki2: ['Body repair manuals', 'Find body repair manuals'],
    slp: ['Current flow diagrams', 'Find current-flow diagrams'],
    hs2: ['Technical information', 'Find technical information'],
    wt: ['Maintenance', 'Find maintenance information'],
    au: ['Emissions test', 'Find emissions test data'],
    apos: ['Repair operations', 'Find repair operations'],
    snk: ['Damage and repair catalogue', 'Find damage and repair entries'],
    llf: ['Paint and lacquer guide', 'Find paint and lacquer pages'],
    saz: ['Service packages', 'Find service packages'],
  };
  const [title, findLabel] = labels[activeDataGroup] || labels.repair;
  setUiText(elements.listTitle, title);
  setUiText(elements.find, findLabel);
  for (const button of document.querySelectorAll('[data-data-group]')) {
    const active = button.dataset.dataGroup === activeDataGroup;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  elements.toolbarGroupSelect.value = activeDataGroup;
  updateToolbarDensity();
  updateContextStatus();
}

function updateContextStatus() {
  const selectedLabel = (select) => select.value
    ? select.selectedOptions[0]?.textContent?.trim() || ''
    : '';
  const vehicleParts = [
    selectedLabel(elements.make),
    selectedLabel(elements.model),
    activeSalesModelCode && t('Sales type {code}', { code: activeSalesModelCode }),
    elements.year.value ? t('Model year {year}', { year: elements.year.value }) : '',
    selectedLabel(elements.engine),
    selectedLabel(elements.gearbox),
    selectedLabel(elements.gearboxType),
    selectedLabel(elements.drive),
  ].filter(Boolean);
  const vehicleKey = vehicleParts.length ? 'Vehicle: {details}' : 'Vehicle: not selected';
  const vehicleValues = vehicleParts.length ? { details: vehicleParts.join(' · ') } : {};
  setUiText(elements.vehicleContextStatus, vehicleKey, vehicleValues);
  setUiAttribute(elements.vehicleContextStatus, 'title', vehicleKey, vehicleValues);
  setUiText(elements.languageContextStatus, 'Data language: {language}', { language: elements.locale.value || '—' });
  setUiText(elements.groupContextStatus, ({
    repair: 'Repair manuals',
    igg: 'Information booklets',
    ki2: 'Body repair manuals',
    slp: 'Current-flow diagrams',
    hs2: 'Technical information',
    wt: 'Maintenance',
    au: 'Emissions test',
    apos: 'Repair operations',
    snk: 'Damage and repair catalogue',
    llf: 'Paint and lacquer guide',
    saz: 'Service packages',
  })[activeDataGroup] || 'Repair manuals');
  const packageCount = activeDataPackages.length;
  setUiPluralText(elements.datasetContextStatus, 'package count', packageCount);
  setUiPluralAttribute(elements.datasetContextStatus, 'title', 'data package count', packageCount);
}

function resolveUiLanguage() {
  return i18n.resolve(uiLanguagePreference, systemLanguages);
}

function applyUiLanguagePreference(settings = null) {
  if (typeof settings?.uiLanguage === 'string') {
    uiLanguagePreference = settings.uiLanguage;
  }
  if (Array.isArray(settings?.systemLanguages)) systemLanguages = settings.systemLanguages;
  const resolved = resolveUiLanguage();
  i18n.setLanguage(resolved);
  updateToolbarDensity();
  const uiOptions = [new Option(t('Automatic (system locale)'), 'auto')];
  for (const language of i18n.availableLanguages()) {
    const option = new Option(language.nativeName, language.code);
    option.dataset.i18n = language.nativeName;
    uiOptions.push(option);
  }
  elements.uiLanguage.replaceChildren(...uiOptions);
  elements.uiLanguage.value = uiLanguagePreference === 'auto' ||
    i18n.availableLanguages().some((language) => language.code === uiLanguagePreference)
    ? uiLanguagePreference
    : 'auto';
}

function clearVehicleSelections() {
  activeVehicleTypes = [];
  activeSalesModelCode = '';
  elements.salesModelCode.value = '';
  elements.salesModelCode.disabled = true;
  fillSelect(elements.make, 'Choose a make', [], (item) => item, (item) => item);
  fillSelect(elements.model, 'Choose a sales model', [], (item) => item, (item) => item);
  fillSelect(elements.year, 'Any model year', [], (item) => item, (item) => item);
  fillSelect(elements.engine, 'Any engine', [], (item) => item, (item) => item);
  fillSelect(elements.gearbox, 'Any gearbox', [], (item) => item, (item) => item);
  fillSelect(elements.gearboxType, 'Any gearbox type / number', [], (item) => item, (item) => item);
  fillSelect(elements.drive, 'Any final drive', [], (item) => item, (item) => item);
  elements.find.disabled = true;
  updateContextStatus();
  renderStartupState();
}

function packageIdsForLocale(locale) {
  const localeKey = String(locale || '').toLowerCase();
  return activeDataPackages.filter((dataPackage) =>
    dataPackage.locales.some((item) => item.toLowerCase() === localeKey),
  ).map((dataPackage) => dataPackage.id);
}

function selectedVehicleState() {
  return { selection: currentSelection(), locale: elements.locale.value };
}

function renderSettingsDatasetFolders(folders) {
  elements.settingsDatasetList.replaceChildren();
  elements.settingsDatasetEmpty.hidden = folders.length > 0;
  for (const folder of folders) {
    const row = document.createElement('li');
    row.className = 'settings-dataset-row';
    const info = document.createElement('div');
    info.className = 'settings-dataset-info';
    const folderPath = document.createElement('div');
    folderPath.className = 'settings-dataset-path';
    folderPath.textContent = folder.path;
    const detail = document.createElement('div');
    detail.className = `settings-dataset-detail${folder.error ? ' error' : ''}`;
    if (folder.error) {
      setUiText(detail, 'Unavailable: {error}', { error: folder.error });
    } else if (!folder.packages.length) {
      setUiText(detail, 'No ElsaWin packages found in this folder.');
    } else {
      setUiPluralText(
        detail,
        'folder package count',
        folder.packages.length,
        { labels: folder.packages.map((item) => item.label).join(', ') },
      );
    }
    info.append(folderPath, detail);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'settings-remove-button';
    setUiText(remove, 'Remove');
    setUiAttribute(remove, 'aria-label', 'Remove data folder {path}', { path: folder.path });
    remove.addEventListener('click', () => removeDatasetFolder(folder.path));
    row.append(info, remove);
    elements.settingsDatasetList.append(row);
  }
}

function renderEnabledLanguages(selectedLanguages = enabledLanguages) {
  elements.enabledLanguageList.replaceChildren();
  if (!availableLocales.length) {
    setUiText(elements.enabledLanguageList, 'Add a dataset to discover its languages.');
    setUiText(elements.enabledLanguageStatus, 'No data languages are currently available.');
    elements.saveEnabledLanguages.disabled = true;
    return;
  }
  for (const locale of availableLocales) {
    const label = document.createElement('label');
    label.className = 'enabled-language-option';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = locale;
    checkbox.checked = selectedLanguages.some((item) => item.toLowerCase() === locale.toLowerCase());
    checkbox.addEventListener('change', updateEnabledLanguageSaveButton);
    const name = document.createElement('span');
    setPlainText(name, locale);
    label.append(checkbox, name);
    elements.enabledLanguageList.append(label);
  }
  updateEnabledLanguageSaveButton();
}

function updateEnabledLanguageSaveButton() {
  const checked = elements.enabledLanguageList.querySelectorAll('input[type="checkbox"]:checked');
  elements.saveEnabledLanguages.disabled = checked.length === 0 || availableLocales.length === 0;
}

function fillDataLanguageSelect(selectableDataLanguages, previousLocale) {
  const locales = [...selectableDataLanguages].sort((left, right) => left.localeCompare(right));
  const preferred = preferredDataLanguage.toLowerCase();
  const previous = previousLocale.toLowerCase();
  const locale = locales.find((item) => item.toLowerCase() === preferred) ||
    locales.find((item) => item.toLowerCase() === previous) ||
    locales.find((item) => item.toLowerCase() === 'en-gb') || locales[0] || '';
  fillSelect(elements.locale, 'No enabled data languages available', locales, (item) => item, (item) => item, locale);
  return locale;
}

async function applyConfiguredDatasets(result, previous = selectedVehicleState()) {
  clearNavigationHistory();
  if (result.cachePath) setPlainText(elements.cacheFolderPath, result.cachePath);
  activeDatasetFolders = result.folders || [];
  activeDataPackages = result.packages || [];
  if (result.settings?.preferredDataLanguage) preferredDataLanguage = result.settings.preferredDataLanguage;
  enabledLanguages = result.settings.enabledLanguages;
  applyUiLanguagePreference({ ...result.settings, systemLanguages: result.systemLanguages });
  if (Number.isSafeInteger(result.settings?.cacheLimitBytes)) {
    elements.cacheLimitGiB.value = String(result.settings.cacheLimitBytes / GIB);
  }
  datasetWarnings = [
    ...activeDatasetFolders.filter((folder) => folder.error).map((folder) => `${folder.path}: ${folder.error}`),
    ...(result.vehicleIndexWarnings || []),
  ];
  renderSettingsDatasetFolders(activeDatasetFolders);
  availableLocales = [...new Set(activeDataPackages.flatMap((item) => item.locales || []))]
    .sort((left, right) => left.localeCompare(right));
  renderEnabledLanguages();
  const locale = fillDataLanguageSelect(result.selectableDataLanguages, previous.locale);
  updateContextStatus();
  clearVehicleSelections();
  setUiText(elements.loadedDatasetsSummary, activeDataPackages.length
    ? 'Configured data packages from all folders will be searched together.'
    : 'No data folders are configured. Add one in Settings.');
  setNotes(datasetWarnings);
  if (locale) {
    await refreshVehicleOptions(null, previous.selection);
  } else {
    setStatus(datasetWarnings.length
      ? 'No available datasets. Check Settings for folders that could not be opened.'
      : 'Add a data folder in Settings to begin', datasetWarnings.length > 0);
  }
}

function setNotes(notes) {
  setPlainText(elements.notes, notes.map((note) => t(note)).join('\n'));
}

function documentGroups(item) {
  if (Array.isArray(item.treeGroups)) return item.treeGroups.filter(Boolean);
  const parts = String(item.treePath || item.title || '').split(' / ').filter(Boolean);
  return parts.at(-1) === item.title ? parts.slice(0, -1) : parts;
}

function foldReferenceText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const copyReferenceGroupLabels = {
  repair: 'Repair manuals',
  igg: 'Information booklets',
  ki2: 'Body repair manuals',
  slp: 'Current flow diagrams',
  hs2: 'Technical information',
  wt: 'Maintenance',
  au: 'Emissions test',
  apos: 'Repair operations',
  snk: 'Damage and repair catalogue',
  saz: 'Service packages',
  llf: 'Paint and lacquer guide',
};

function formatCopyReference(type, fields) {
  const lines = ['Electronic Service Information Viewer reference', `Type: ${type}`];
  const selection = currentSelection();
  const vehicle = [
    elements.make.value ? elements.make.selectedOptions[0]?.textContent : '',
    elements.model.value ? elements.model.selectedOptions[0]?.textContent : '',
    selection.salesModelCode && `Sales type ${selection.salesModelCode}`,
    selection.modelYear && `MY ${selection.modelYear}`,
    selection.vehicleType && `Type ${selection.vehicleType}`,
    selection.engineCode && `Engine ${selection.engineCode}`,
    selection.gearboxCode && `Gearbox ${selection.gearboxCode}`,
    selection.finalDriveCode && `Final drive ${selection.finalDriveCode}`,
  ].filter(Boolean).join(' · ');
  if (vehicle) lines.push(`Vehicle: ${vehicle}`);
  if (elements.locale.value) lines.push(`Data language: ${elements.locale.value}`);
  for (const [label, value] of fields) {
    const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (normalized) lines.push(`${label}: ${normalized}`);
  }
  return lines.join('\n');
}

function treeItemCopyReference(item, title = item.title) {
  const group = item.dataGroup || activeDataGroup;
  const groupLabel = copyReferenceGroupLabels[group];
  const fields = [
    ['Data group', groupLabel ? t(groupLabel) : group],
    ['Item', item.displayTitle || title],
    ['Tree path', item.treePath],
    ['Dataset', item.sourceLabel],
    ['Member path', item.memberPath],
    ['Document ID', item.documentId],
    ['XML stream', item.xmlStream],
    ['Diagram ID', item.diagramId],
    ['Page ID', item.pageId],
    ['Page number', item.pageNumber],
    ['Package ID', item.packageId],
  ];
  return formatCopyReference('Tree item', fields);
}

function closeCopyReferenceMenu() {
  if (copyReferenceMenu) copyReferenceMenu.hidden = true;
}

function showCopyReferenceMenu(reference, x, y) {
  if (!copyReferenceMenu) {
    copyReferenceMenu = document.createElement('div');
    copyReferenceMenu.className = 'copy-reference-context-menu';
    copyReferenceMenu.setAttribute('role', 'menu');
    copyReferenceMenu.hidden = true;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    setUiText(button, 'Copy reference');
    setUiAttribute(button, 'aria-label', 'Copy reference');
    button.addEventListener('click', async () => {
      const text = copyReferenceMenu.dataset.reference || '';
      closeCopyReferenceMenu();
      try {
        await window.elsiviewer.copyReference(text);
        setStatus('Reference copied to clipboard.');
      } catch {
        setStatus('Could not copy the reference.', true);
      }
    });
    copyReferenceMenu.append(button);
    document.body.append(copyReferenceMenu);
  }

  setUiText(copyReferenceMenu.firstElementChild, 'Copy reference');
  setUiAttribute(copyReferenceMenu.firstElementChild, 'aria-label', 'Copy reference');
  copyReferenceMenu.dataset.reference = reference;
  copyReferenceMenu.hidden = false;
  copyReferenceMenu.style.left = '0px';
  copyReferenceMenu.style.top = '0px';
  const bounds = copyReferenceMenu.getBoundingClientRect();
  const margin = 6;
  const pointX = Number.isFinite(Number(x)) ? Number(x) : margin;
  const pointY = Number.isFinite(Number(y)) ? Number(y) : margin;
  copyReferenceMenu.style.left = `${Math.max(margin, Math.min(pointX, innerWidth - bounds.width - margin))}px`;
  copyReferenceMenu.style.top = `${Math.max(margin, Math.min(pointY, innerHeight - bounds.height - margin))}px`;
  copyReferenceMenu.firstElementChild.focus({ preventScroll: true });
}

function documentLinkCopyReference(link, frameDetails = null) {
  const title = elements.heading.querySelector('h1')?.textContent || '';
  const context = elements.heading.querySelector('p')?.textContent || '';
  const rawTarget = frameDetails?.linkTarget || link?.getAttribute('href') || '';
  const href = link?.href;
  const resolvedTarget = frameDetails?.resolvedTarget || (typeof href === 'string' ? href : href?.baseVal || '');
  const fields = [
    ['Current document', title],
    ['Document context', context],
    ['Document path', frameDetails?.documentPath],
    ['Link text', frameDetails?.linkText || link?.textContent || link?.getAttribute('alt') || link?.getAttribute('title')],
    ['Link target', rawTarget],
  ];
  if (resolvedTarget && !rawTarget.startsWith('#') && resolvedTarget !== rawTarget) {
    fields.push(['Resolved target', resolvedTarget]);
  }
  for (const [key, value] of Object.entries(link?.dataset || {})) {
    if (!value || key === 'copyReference') continue;
    const label = key.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
    fields.push([`Link ${label}`, value]);
  }
  return formatCopyReference('Document link', fields);
}

function showDocumentLinkCopyMenu(link, event) {
  event.preventDefault();
  showCopyReferenceMenu(documentLinkCopyReference(link), event.clientX, event.clientY);
}

function setTreeContent(tree = null) {
  treeFilterExpansion = null;
  elements.treeFilterInput.value = '';
  elements.list.replaceChildren(...(tree ? [tree] : []));
  const hasEntries = Boolean(elements.list.querySelector('li'));
  const hasGroups = Boolean(elements.list.querySelector('details'));
  elements.treeFilterRow.hidden = !hasEntries;
  elements.treeExpandAll.disabled = !hasGroups;
  elements.treeCollapseAll.disabled = !hasGroups;
  elements.treeFilterEmpty.hidden = true;
}

function setAllTreeGroupsExpanded(expanded) {
  if (elements.treeFilterInput.value) {
    elements.treeFilterInput.value = '';
    applyTreeFilter();
  }
  treeFilterExpansion = null;
  for (const disclosure of elements.list.querySelectorAll('details')) {
    disclosure.open = expanded;
  }
}

function applyTreeFilter() {
  const terms = foldReferenceText(elements.treeFilterInput.value).split(' ').filter(Boolean);
  if (!terms.length) {
    for (const row of elements.list.querySelectorAll('li[hidden]')) row.hidden = false;
    if (treeFilterExpansion) {
      for (const [disclosure, wasOpen] of treeFilterExpansion) {
        if (disclosure.isConnected) disclosure.open = wasOpen;
      }
    }
    treeFilterExpansion = null;
    elements.treeFilterEmpty.hidden = true;
    return;
  }

  if (!treeFilterExpansion) {
    treeFilterExpansion = new Map([...elements.list.querySelectorAll('details')]
      .map((disclosure) => [disclosure, disclosure.open]));
  }

  const matches = (value) => {
    const folded = foldReferenceText(value);
    return terms.every((term) => folded.includes(term));
  };
  const revealSubtree = (row) => {
    row.hidden = false;
    if (!row.classList.contains('tree-group')) return;
    const disclosure = row.querySelector(':scope > details');
    if (!disclosure) return;
    disclosure.open = true;
    for (const child of disclosure.querySelectorAll(':scope > .tree-items > li')) revealSubtree(child);
  };
  const filterList = (list) => {
    let anyVisible = false;
    for (const row of list.children) {
      if (row.classList.contains('tree-document')) {
        const button = row.querySelector('.tree-document-button');
        row.hidden = !matches(`${button?.textContent || ''} ${button?.title || ''}`);
        anyVisible ||= !row.hidden;
        continue;
      }

      if (!row.classList.contains('tree-group')) continue;
      const label = row.querySelector(':scope > details > summary .tree-group-label')?.textContent || '';
      if (matches(label)) {
        revealSubtree(row);
        anyVisible = true;
        continue;
      }

      const disclosure = row.querySelector(':scope > details');
      const children = disclosure?.querySelector(':scope > .tree-items');
      const hasMatch = children ? filterList(children) : false;
      row.hidden = !hasMatch;
      if (hasMatch && disclosure) disclosure.open = true;
      anyVisible ||= hasMatch;
    }
    return anyVisible;
  };

  const hasMatches = [...elements.list.children].some((root) =>
    root.matches('ul.tree-items') ? filterList(root) : false);
  elements.treeFilterEmpty.hidden = hasMatches;
}

function buildDocumentTree(documents, requestId, openItem = openDocument, itemNoun = 'documents') {
  const root = { label: '', groups: new Map(), documents: [] };
  for (const manual of documents) {
    let node = root;
    for (const label of documentGroups(manual)) {
      const key = label.toLowerCase();
      if (!node.groups.has(key)) node.groups.set(key, { label, groups: new Map(), documents: [] });
      node = node.groups.get(key);
    }
    node.documents.push(manual);
  }

  const documentCount = (node) => node.documents.length +
    [...node.groups.values()].reduce((sum, child) => sum + documentCount(child), 0);

  const renderLevel = (node, depth = 0, parentPath = []) => {
    const list = document.createElement('ul');
    list.className = 'tree-items';
    const groups = [...node.groups.values()].sort((a, b) => a.label.localeCompare(b.label));
    for (const group of groups) {
      const row = document.createElement('li');
      row.className = 'tree-group';
      const groupPath = [...parentPath, group.label];
      row.dataset.groupPath = groupPath.join(' / ');
      row.dataset.copyReference = formatCopyReference('Tree section', [
        ['Data group', t(copyReferenceGroupLabels[activeDataGroup] || activeDataGroup)],
        ['Tree path', row.dataset.groupPath],
      ]);
      const repairGroupNumber = group.label.match(/^(\d{1,3})\b/)?.[1];
      if (repairGroupNumber) row.dataset.repairGroupNumber = repairGroupNumber;
      const disclosure = document.createElement('details');
      disclosure.open = depth <= 1;
      const summary = document.createElement('summary');
      const label = document.createElement('span');
      const count = document.createElement('span');
      label.className = 'tree-group-label';
      setPlainText(label, group.label);
      count.className = 'tree-group-count';
      count.textContent = String(documentCount(group));
      const countLabel = ({
        documents: '{count} documents',
        'maintenance items': '{count} maintenance items',
        'AU sheets': '{count} emissions-test sheets',
        'repair groups': '{count} repair groups',
        'service packages': '{count} service packages',
      })[itemNoun] || '{count} items';
      setUiAttribute(count, 'aria-label', countLabel, { count: count.textContent });
      summary.dataset.copyReference = row.dataset.copyReference;
      summary.append(label, count);
      disclosure.append(summary, renderLevel(group, depth + 1, groupPath));
      row.append(disclosure);
      list.append(row);
    }

    for (const manual of node.documents) {
      const row = document.createElement('li');
      row.className = 'tree-document';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tree-document-button';
      button.dataset.documentId = manual.documentId || '';
      button.dataset.memberPath = manual.memberPath || '';
      button.dataset.streamName = manual.xmlStream || '';
      button.dataset.packageId = manual.packageId || '';
      if (manual.dataGroup === 'snk' && manual.kind === 'overview') setUiText(button, 'Overview');
      else setPlainText(button, manual.displayTitle || manual.title);
      button.dataset.copyReference = treeItemCopyReference(manual, manual.displayTitle || manual.title);
      button.title = manual.treePath || manual.title;
      button.addEventListener('click', () => openItem(manual, button, requestId));
      row.append(button);
      list.append(row);
    }
    return list;
  };

  return renderLevel(root);
}

function buildDiagramTree(diagrams, requestId) {
  const list = document.createElement('ul');
  list.className = 'tree-items';
  for (const diagram of diagrams) {
    const row = document.createElement('li');
    row.className = 'tree-group';
    row.dataset.groupPath = diagram.title;
    row.dataset.copyReference = treeItemCopyReference({
      ...diagram,
      dataGroup: 'slp',
      treePath: diagram.title,
    }, diagram.title);
    const disclosure = document.createElement('details');
    const summary = document.createElement('summary');
    const label = document.createElement('span');
    const count = document.createElement('span');
    label.className = 'tree-group-label';
    setPlainText(label, diagram.displayTitle || diagram.title);
    summary.dataset.copyReference = row.dataset.copyReference;
    count.className = 'tree-group-count';
    count.textContent = String((diagram.pages?.length || 0) + 1);
    setUiAttribute(count, 'aria-label', '{count} pages', { count: count.textContent });
    summary.append(label, count);
    const pages = document.createElement('ul');
    pages.className = 'tree-items';
    const addLink = (page, title) => {
      const pageRow = document.createElement('li');
      pageRow.className = 'tree-document';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tree-document-button';
      button.dataset.diagramId = diagram.diagramId;
      button.dataset.pageId = page?.pageId || '';
      button.dataset.copyReference = treeItemCopyReference({
        ...diagram,
        dataGroup: 'slp',
        title: page ? `${diagram.title} — ${title}` : diagram.title,
        displayTitle: page ? `${diagram.title} — ${title}` : diagram.title,
        treePath: diagram.title,
        pageId: page?.pageId || '',
        pageNumber: page?.pageNumber || '',
      }, page ? `${diagram.title} — ${title}` : diagram.title);
      if (page) {
        setPlainText(button, title);
        button.title = title;
      } else {
        setUiText(button, title);
        setUiAttribute(button, 'title', title);
      }
      button.addEventListener('click', () => openCurrentFlowDiagram(diagram, page, button, requestId));
      pageRow.append(button);
      pages.append(pageRow);
    };
    addLink(null, 'Open full diagram');
    for (const page of diagram.pages || []) addLink(page, page.title);
    disclosure.append(summary, pages);
    row.append(disclosure);
    list.append(row);
  }
  return list;
}

function clearDocuments(message = 'Select a data language and vehicle to find documents.', values = {}) {
  finishEmbeddedDocumentLoad();
  documentRequest += 1;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeAu = null;
  activeApos = null;
  activeSnk = null;
  activeLlfGuide = null;
  activeSaz = null;
  availableDocuments = [];
  availableDiagrams = [];
  availableLlfPages = [];
  updateNavigationControls();
  setTreeContent();
  elements.count.textContent = '0';
  elements.hint.hidden = false;
  setUiText(elements.hint, message, values);
  elements.heading.innerHTML = '';
  const title = document.createElement('h1');
  setUiText(title, 'Ready to read local data');
  const description = document.createElement('p');
  setUiText(description, 'The source archives are opened locally. No cloud connection is used.');
  elements.heading.append(title, description);
  setPlainText(elements.text, '');
  elements.text.classList.remove('has-slp-frame');
  updateDataGroupControls();
  renderStartupState();
}

function hasVehicleSelection() {
  return Boolean(packageIdsForLocale(elements.locale.value).length && elements.make.value && elements.model.value);
}

function findActiveDataGroup() {
  rememberCurrentVehicle();
  recordNavigationTransition(activeDataGroup);
  if (activeDataGroup === 'igg' || activeDataGroup === 'ki2') return findIndexedManuals(activeDataGroup);
  if (activeDataGroup === 'slp') return findCurrentFlowDiagrams();
  if (activeDataGroup === 'hs2') return findTechnicalInformation();
  if (activeDataGroup === 'wt') return findMaintenanceTasks();
  if (activeDataGroup === 'au') return findAuDocuments();
  if (activeDataGroup === 'apos') return findAposGroups();
  if (activeDataGroup === 'snk') return findSnkCatalog();
  if (activeDataGroup === 'llf') return findLlfGuide();
  if (activeDataGroup === 'saz') return findSazPackages();
  return findDocuments();
}

function setActiveDataGroup(group) {
  if (!['repair', 'igg', 'ki2', 'slp', 'hs2', 'wt', 'au', 'apos', 'snk', 'llf', 'saz'].includes(group)) return;
  if (group === activeDataGroup) {
    if (hasVehicleSelection() && !elements.find.disabled) findActiveDataGroup();
    return;
  }
  recordNavigationTransition(group);
  activeDataGroup = group;
  updateDataGroupControls();
  clearDocuments(hasVehicleSelection()
    ? 'Choose Find to list data for the selected vehicle.'
    : 'Select a data language and vehicle to find data.');
  if (hasVehicleSelection()) findActiveDataGroup();
}

function fillSelect(select, placeholder, items, valueOf, labelOf, selectedValue = '') {
  const expected = [{ label: t(placeholder), value: '', key: placeholder }, ...items.map((item) => ({
    label: String(labelOf(item)),
    value: String(valueOf(item)),
  }))];
  const unchanged = select.options.length === expected.length && expected.every((item, index) =>
    select.options[index].textContent === item.label && select.options[index].value === item.value,
  );
  if (!unchanged) {
    select.replaceChildren(...expected.map((item) => {
      const option = new Option(item.label, item.value);
      if (item.key) option.dataset.i18n = item.key;
      return option;
    }));
  }
  select.disabled = items.length === 0;
  if (expected.some((item) => item.value === String(selectedValue))) {
    select.value = String(selectedValue);
  } else {
    select.value = '';
  }
  applySelectFilter(select);
}

// Narrows a vehicle field's options to those containing every typed word.
function applySelectFilter(select) {
  const input = selectFilters.get(select);
  if (!input) return;
  const terms = foldReferenceText(input.value).split(' ').filter(Boolean);
  let visible = 0;
  for (const option of select.options) {
    const matches = !option.value || terms.every((term) => foldReferenceText(option.textContent).includes(term));
    option.hidden = !matches;
    if (matches && option.value) visible += 1;
  }
  input.classList.toggle('no-matches', terms.length > 0 && visible === 0);
  // Short lists are quicker to scan than to search.
  input.hidden = !input.value && select.options.length <= 11;
}

function addSelectFilter(select) {
  const label = select.parentElement?.querySelector(`label[for="${select.id}"]`);
  if (!label) return;
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'select-filter';
  input.autocomplete = 'off';
  input.spellcheck = false;
  setUiAttribute(input, 'placeholder', 'Filter…');
  setUiAttribute(input, 'title', 'Type to filter the list, Enter to choose the first match');
  const row = document.createElement('div');
  row.className = 'select-label-row';
  label.replaceWith(row);
  row.append(label, input);
  selectFilters.set(select, input);
  input.addEventListener('input', () => applySelectFilter(select));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      event.stopPropagation();
      input.value = '';
      applySelectFilter(select);
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const match = [...select.options].find((option) => option.value && !option.hidden);
    if (!match || select.disabled) return;
    if (select.value !== match.value) {
      select.value = match.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    select.focus();
  });
}

function loadRecentVehicles() {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENT_VEHICLES_KEY) || '[]');
    return Array.isArray(stored)
      ? stored.filter((item) => item && typeof item.label === 'string' && item.selection?.makeCode && item.selection?.model)
      : [];
  } catch {
    return [];
  }
}

function saveRecentVehicles(vehicles) {
  try {
    localStorage.setItem(RECENT_VEHICLES_KEY, JSON.stringify(vehicles));
  } catch {
    // Recent vehicles are a convenience; ignore unavailable storage.
  }
}

function renderRecentVehicles() {
  const vehicles = loadRecentVehicles();
  fillSelect(elements.recentVehicles, 'Choose a recent vehicle', vehicles,
    (item) => String(vehicles.indexOf(item)), (item) => item.label);
  elements.forgetRecentVehicles.disabled = vehicles.length === 0;
}

function currentVehicleLabel() {
  const optionText = (select) => (select.value ? select.selectedOptions[0]?.textContent.trim() : '') || '';
  const selection = currentSelection();
  return [
    optionText(elements.make).replace(/\s*\([^)]*\)$/, ''),
    optionText(elements.model),
    selection.salesModelCode,
    selection.modelYear,
    selection.engineCode,
    selection.gearboxCode,
    selection.gearboxType,
    selection.finalDriveCode,
  ].filter(Boolean).join(' · ');
}

function rememberCurrentVehicle() {
  if (!hasVehicleSelection()) return;
  const selection = currentSelection();
  const key = JSON.stringify(selection);
  const vehicles = [
    { label: currentVehicleLabel(), locale: elements.locale.value, selection },
    ...loadRecentVehicles().filter((item) => JSON.stringify(item.selection) !== key),
  ].slice(0, MAX_RECENT_VEHICLES);
  saveRecentVehicles(vehicles);
  renderRecentVehicles();
}

async function openRecentVehicle(index) {
  const vehicle = loadRecentVehicles()[index];
  if (!vehicle) return;
  if (vehicle.locale && [...elements.locale.options].some((option) => option.value === vehicle.locale)) {
    elements.locale.value = vehicle.locale;
  }
  for (const input of selectFilters.values()) input.value = '';
  await refreshVehicleOptions(null, vehicle.selection);
  if (!hasVehicleSelection()) {
    setStatus('That vehicle is not available in the configured data.', true);
    return;
  }
  if (elements.vehicleDialog.open) elements.vehicleDialog.close();
  findActiveDataGroup();
}

function currentSelection() {
  let model = null;
  if (elements.model.value) {
    try {
      const [key, designation] = JSON.parse(elements.model.value);
      model = { key, designation };
    } catch {
      model = null;
    }
  }
  return {
    makeCode: elements.make.value,
    model: model?.designation || '',
    modelKey: model?.key || '',
    salesModelCode: activeSalesModelCode,
    vehicleType: activeVehicleTypes.length === 1 ? activeVehicleTypes[0] : '',
    vehicleTypes: activeVehicleTypes,
    modelYear: elements.year.value,
    engineCode: elements.engine.value,
    gearboxCode: elements.gearbox.value,
    gearboxType: elements.gearboxType.value,
    finalDriveCode: elements.drive.value,
  };
}

function applyVehicleOptions(result) {
  const selected = result.selection;
  activeVehicleTypes = selected.vehicleTypes || [];
  activeSalesModelCode = selected.salesModelCode || '';
  fillSelect(elements.make, 'Choose a make', result.makes, (item) => item.code, (item) => `${item.label} (${item.code})`, selected.makeCode);
  fillSelect(
    elements.model,
    'Choose a sales model',
    result.models,
    (item) => JSON.stringify([item.key, item.designation]),
    (item) => item.label,
    selected.modelKey ? JSON.stringify([selected.modelKey, selected.model]) : '',
  );
  elements.salesModelCode.disabled = !selected.makeCode || !result.salesModelCodeAvailable;
  elements.salesModelCode.value = result.salesModelCodeAvailable
    ? result.salesModelCodeInput || activeSalesModelCode
    : '';
  elements.salesModelCode.setCustomValidity('');
  fillSelect(elements.year, 'Any model year', result.years, (item) => item, (item) => item, selected.modelYear);
  fillSelect(elements.engine, 'Any engine', result.engines, (item) => item.code, (item) => `${item.label} (${item.code})`, selected.engineCode);
  fillSelect(elements.gearbox, 'Any gearbox', result.gearboxes, (item) => item.code, (item) => `${item.label} (${item.code})`, selected.gearboxCode);
  fillSelect(elements.gearboxType, 'Any gearbox type / number', result.gearboxTypes, (item) => item, (item) => item, selected.gearboxType);
  fillSelect(elements.drive, 'Any final drive', result.finalDrives, (item) => item.code, (item) => `${item.label} (${item.code})`, selected.finalDriveCode);
  elements.find.disabled = !selected.makeCode || !selected.model;
  optionNotes = [...result.notes];
  if (result.salesModelCodeNotFound) {
    optionNotes.push(t('No matching sales type code was found for this make.'));
  }
  setNotes([...datasetWarnings, ...optionNotes]);
  updateContextStatus();
  renderStartupState();
}

async function refreshVehicleOptions(changedSelect = null, selectionOverride = null) {
  clearNavigationHistory();
  const locale = elements.locale.value;
  updateContextStatus();
  const packageIds = packageIdsForLocale(locale);
  if (!packageIds.length || !locale) {
    clearVehicleSelections();
    return;
  }
  const finishBusy = beginBusy('Updating vehicle choices…');
  activeVehicleOptionsBusy = finishBusy;
  const requestId = ++optionsRequest;
  elements.find.disabled = true;
  activeVehicleTypes = [];
  const orderedSelects = [elements.make, elements.salesModelCode, elements.model, elements.year, elements.engine, elements.gearbox, elements.gearboxType, elements.drive];
  const changedIndex = orderedSelects.indexOf(changedSelect);
  const firstDisabledIndex = changedIndex < 0 ? 0 : changedIndex + 1;
  for (let index = firstDisabledIndex; index < orderedSelects.length; index += 1) {
    orderedSelects[index].disabled = true;
  }
  const groupHintKeys = {
    repair: 'Vehicle selection changed. Find repair documents to refresh the list.',
    igg: 'Vehicle selection changed. Find information booklets to refresh the list.',
    ki2: 'Vehicle selection changed. Find body repair manuals to refresh the list.',
    slp: 'Vehicle selection changed. Find current-flow diagrams to refresh the list.',
    hs2: 'Vehicle selection changed. Find technical information to refresh the list.',
    wt: 'Vehicle selection changed. Find maintenance information to refresh the list.',
    au: 'Vehicle selection changed. Find emissions test data to refresh the list.',
    apos: 'Vehicle selection changed. Find repair operations to refresh the list.',
    snk: 'Vehicle selection changed. Find damage and repair entries to refresh the list.',
  };
  clearDocuments(groupHintKeys[activeDataGroup] || 'Vehicle selection changed. Find data to refresh the list.');
  setStatus('Reading vehicle data…');
  try {
    const result = await window.elsiviewer.getVehicleOptions(packageIds, locale, selectionOverride || currentSelection());
    if (requestId !== optionsRequest) return;
    applyVehicleOptions(result);
    const searchedPackageCount = result.searchedPackageCount ?? packageIds.length;
    setPluralStatus('matching dataset package', searchedPackageCount, { locale });
  } catch (error) {
    if (requestId !== optionsRequest) return;
    setStatus(error.message || 'Could not read vehicle data.', true);
    setNotes([...datasetWarnings, error.message || 'Could not read vehicle data.']);
    elements.find.disabled = true;
  } finally {
    if (activeVehicleOptionsBusy === finishBusy) activeVehicleOptionsBusy = null;
    finishBusy();
  }
}

async function loadConfiguredDataFolders() {
  const finishBusy = beginBusy('Loading configured data folders…');
  activeConfiguredFoldersBusy = finishBusy;
  try {
    const result = await window.elsiviewer.loadConfiguredDataFolders();
    optionNotes = [];
    const [lastVehicle] = loadRecentVehicles();
    await applyConfiguredDatasets(result, lastVehicle
      ? { selection: lastVehicle.selection, locale: lastVehicle.locale || '' }
      : { selection: {}, locale: '' });
    if (result.folders?.some((folder) => folder.error)) {
      setStatus('Some configured data folders could not be opened. Review them in Settings.', true);
    }
  } catch (error) {
    setStatus(error.message || 'Could not load configured data folders.', true);
  } finally {
    if (activeConfiguredFoldersBusy === finishBusy) activeConfiguredFoldersBusy = null;
    finishBusy();
  }
}

async function addDatasetFolder() {
  const previous = selectedVehicleState();
  const finishBusy = beginBusy('Adding a data folder…');
  activeDatasetFolderBusy = finishBusy;
  try {
    const result = await window.elsiviewer.addDataFolder();
    if (!result) return;
    optionNotes = [];
    await applyConfiguredDatasets(result, previous);
  } catch (error) {
    setStatus(error.message || 'Could not add the data folder.', true);
  } finally {
    if (activeDatasetFolderBusy === finishBusy) activeDatasetFolderBusy = null;
    finishBusy();
  }
}

async function removeDatasetFolder(folderPath) {
  const previous = selectedVehicleState();
  const finishBusy = beginBusy('Removing a data folder…');
  activeDatasetFolderBusy = finishBusy;
  try {
    const result = await window.elsiviewer.removeDataFolder(folderPath);
    optionNotes = [];
    await applyConfiguredDatasets(result, previous);
  } catch (error) {
    setStatus(error.message || 'Could not remove the data folder.', true);
  } finally {
    if (activeDatasetFolderBusy === finishBusy) activeDatasetFolderBusy = null;
    finishBusy();
  }
}

async function changePreferredDataLanguage() {
  const language = elements.locale.value;
  if (!language) return;
  clearNavigationHistory();
  const finishBusy = beginBusy('Changing the data language…');
  preferredDataLanguage = language;
  let saveError = '';
  try {
    try {
      await window.elsiviewer.setPreferredDataLanguage(language);
    } catch (error) {
      saveError = error.message || 'Could not save the data language preference.';
    }
    await refreshVehicleOptions();
    if (saveError) setStatus('Data language changed, but the preference could not be saved: {error}', true, { error: saveError });
  } finally {
    finishBusy();
  }
}

async function saveEnabledLanguages() {
  const selectedLanguages = [...elements.enabledLanguageList.querySelectorAll('input[type="checkbox"]:checked')]
    .map((checkbox) => checkbox.value);
  if (!selectedLanguages.length) {
    setUiText(elements.enabledLanguageStatus, 'Enable at least one data language.');
    return;
  }

  const previous = selectedVehicleState();
  const finishBusy = beginBusy('Preparing vehicle indexes for enabled data languages…');
  activeLanguageSettingsBusy = finishBusy;
  elements.saveEnabledLanguages.disabled = true;
  setUiText(elements.enabledLanguageStatus, 'Preparing vehicle search indexes…');
  try {
    const result = await window.elsiviewer.setEnabledLanguages(selectedLanguages);
    enabledLanguages = result.settings.enabledLanguages;
    preferredDataLanguage = result.settings.preferredDataLanguage;
    datasetWarnings = [
      ...activeDatasetFolders.filter((folder) => folder.error).map((folder) => `${folder.path}: ${folder.error}`),
      ...(result.vehicleIndexWarnings || []),
    ];
    setNotes([...datasetWarnings, ...optionNotes]);
    renderEnabledLanguages();

    const locale = fillDataLanguageSelect(result.selectableDataLanguages, previous.locale);
    updateContextStatus();
    setUiPluralText(elements.enabledLanguageStatus, 'enabled data language applied', result.selectableDataLanguages.length);
    if (locale && locale.toLowerCase() !== previous.locale.toLowerCase()) {
      clearVehicleSelections();
      await refreshVehicleOptions(null, previous.selection);
    }
    setStatus('Enabled data languages updated');
  } catch (error) {
    setUiText(elements.enabledLanguageStatus, error.message || 'Could not apply the enabled data languages.');
    setStatus(error.message || 'Could not apply the enabled data languages.', true);
    updateEnabledLanguageSaveButton();
  } finally {
    if (activeLanguageSettingsBusy === finishBusy) activeLanguageSettingsBusy = null;
    finishBusy();
  }
}

async function saveUiLanguagePreference() {
  const preference = elements.uiLanguage.value;
  const selectedDataLanguages = [...elements.enabledLanguageList.querySelectorAll('input[type="checkbox"]:checked')]
    .map((checkbox) => checkbox.value);
  const finishBusy = beginBusy('Saving the interface language preference…');
  elements.saveUiLanguage.disabled = true;
  try {
    const settings = await window.elsiviewer.setUiLanguage(preference);
    applyUiLanguagePreference(settings);
    renderEnabledLanguages(selectedDataLanguages);
    setStatus('Interface language preference saved');
  } catch (error) {
    setStatus(error.message || 'Could not save the interface language preference.', true);
  } finally {
    elements.saveUiLanguage.disabled = false;
    finishBusy();
  }
}

async function saveCacheLimit() {
  const limitGiB = Number(elements.cacheLimitGiB.value);
  if (!Number.isFinite(limitGiB) || limitGiB < 0.25 || limitGiB > 4096) {
    setUiText(elements.cacheLimitStatus, 'Choose a cache limit between 0.25 and 4096 GiB.');
    return;
  }

  const finishBusy = beginBusy('Applying the on-disk cache limit…');
  elements.saveCacheLimit.disabled = true;
  try {
    const result = await window.elsiviewer.setCacheLimitBytes(Math.round(limitGiB * GIB));
    elements.cacheLimitGiB.value = String(result.settings.cacheLimitBytes / GIB);
    const usedGiB = result.cache.usedBytes / GIB;
    setUiText(elements.cacheLimitStatus, result.cache.overLimit
      ? 'Limit saved. The cache is {usedGiB} GiB; recently used files will be removed as they become safe to evict.'
      : 'Limit saved. The cache currently uses {usedGiB} GiB.', { usedGiB: usedGiB.toFixed(2) });
    setStatus('On-disk cache limit updated');
  } catch (error) {
    setUiText(elements.cacheLimitStatus, error.message || 'Could not apply the cache limit.');
    setStatus(error.message || 'Could not apply the cache limit.', true);
  } finally {
    elements.saveCacheLimit.disabled = false;
    finishBusy();
  }
}

async function findDocuments() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding repair documents…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Workshop Repair Guide');
  setStatus('Matching repair documents…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the selected repair index…');
  setTreeContent();
  setPlainText(elements.text, '');
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findRepairDocuments(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.documents;
    elements.count.textContent = String(result.documents.length);
    elements.hint.hidden = result.documents.length > 0;
    if (result.documents.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No matching repair documents were found.');
    setNotes([...datasetWarnings, ...optionNotes, ...result.warnings]);
    setTreeContent(buildDocumentTree(result.documents, requestId));
    setPluralStatus('repair document found', result.documents.length);
    renderBrowseResultState(result.documents.length);
    return result;
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read repair documents.');
    setStatus(error.message || 'Could not read repair documents.', true);
    renderBrowseErrorState(error.message || 'Could not read repair documents.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findIndexedManuals(family, knownResult = null) {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return null;
  finishEmbeddedDocumentLoad();
  const familyLabel = family === 'igg' ? 'IGG' : 'KI2';
  const busyMessage = family === 'igg' ? 'Finding information booklets…' : 'Finding body repair manuals…';
  const finishBusy = beginBusy(busyMessage);
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, family === 'igg' ? 'Information booklets' : 'Body repair manuals');
  setStatus(family === 'igg' ? 'Matching information booklets…' : 'Matching body repair manuals…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the indexed manual references…');
  setTreeContent();
  setPlainText(elements.text, '');
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = knownResult || await window.elsiviewer.findIndexedManuals(family, packageIds, locale, selection);
    if (requestId !== documentRequest) return null;
    availableDocuments = result.documents;
    elements.count.textContent = String(result.documents.length);
    elements.hint.hidden = result.documents.length > 0;
    if (result.documents.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, family === 'igg'
      ? 'No matching information booklets were found.'
      : 'No matching body repair manuals were found.');
    setNotes([...datasetWarnings, ...optionNotes, ...result.warnings]);
    setTreeContent(buildDocumentTree(result.documents, requestId));
    setPluralStatus('indexed manual found', result.documents.length);
    renderBrowseResultState(result.documents.length);
    return result;
  } catch (error) {
    if (requestId !== documentRequest) return null;
    setUiText(elements.hint, error.message || `Could not read ${familyLabel} manuals.`);
    setStatus(error.message || `Could not read ${familyLabel} manuals.`, true);
    renderBrowseErrorState(error.message || `Could not read ${familyLabel} manuals.`);
    return null;
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findCurrentFlowDiagrams() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding current-flow diagrams…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Current flow diagrams');
  setStatus('Matching current flow diagrams…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the selected wiring-diagram index…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findCurrentFlowDiagrams(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDiagrams = result.diagrams || [];
    elements.count.textContent = String(availableDiagrams.length);
    elements.hint.hidden = availableDiagrams.length > 0;
    if (availableDiagrams.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No matching current-flow diagrams were found.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDiagramTree(availableDiagrams, requestId));
    setPluralStatus('current-flow diagram found', availableDiagrams.length);
    renderBrowseResultState(availableDiagrams.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read current-flow diagrams.');
    setStatus(error.message || 'Could not read current-flow diagrams.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read current-flow diagrams.']);
    renderBrowseErrorState(error.message || 'Could not read current-flow diagrams.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findTechnicalInformation() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding technical information…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Technical information');
  setStatus('Matching technical information…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the selected technical-information indexes…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findTechnicalInformation(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.documents || [];
    elements.count.textContent = String(availableDocuments.length);
    elements.hint.hidden = availableDocuments.length > 0;
    if (availableDocuments.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No matching technical-information documents were found.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(availableDocuments, requestId, openTechnicalInformation));
    setPluralStatus('technical-information document found', availableDocuments.length);
    renderBrowseResultState(availableDocuments.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read technical information.');
    setStatus(error.message || 'Could not read technical information.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read technical information.']);
    renderBrowseErrorState(error.message || 'Could not read technical information.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findMaintenanceTasks() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding maintenance information…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Maintenance');
  setStatus('Matching maintenance information…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the selected maintenance index…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findMaintenanceTasks(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.tasks || [];
    elements.count.textContent = String(availableDocuments.length);
    elements.hint.hidden = availableDocuments.length > 0;
    if (availableDocuments.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No matching maintenance information was found.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(
      availableDocuments, requestId, openMaintenanceTask, 'maintenance items',
    ));
    setPluralStatus('maintenance item found', availableDocuments.length);
    renderBrowseResultState(availableDocuments.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read maintenance information.');
    setStatus(error.message || 'Could not read maintenance information.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read maintenance information.']);
    renderBrowseErrorState(error.message || 'Could not read maintenance information.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findAuDocuments() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding emissions test data…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeAu = null;
  activeApos = null;
  activeSnk = null;
  activeLlfGuide = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Exhaust emissions test');
  setStatus('Matching emissions-test data…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the selected emissions-test indexes…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findAuDocuments(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.documents || [];
    elements.count.textContent = String(availableDocuments.length);
    elements.hint.hidden = availableDocuments.length > 0;
    if (availableDocuments.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No emissions-test data was found for this vehicle.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(availableDocuments, requestId, openAuDocument, 'AU sheets'));
    setPluralStatus('emissions-test sheet found', availableDocuments.length);
    renderBrowseResultState(availableDocuments.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read emissions-test data.');
    setStatus(error.message || 'Could not read emissions-test data.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read emissions-test data.']);
    renderBrowseErrorState(error.message || 'Could not read emissions-test data.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findAposGroups() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding repair operations…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Repair operations');
  setStatus('Matching APOS repair operations…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading repair groups, work positions, and illustrations…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findAposGroups(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.groups || [];
    elements.count.textContent = String(availableDocuments.length);
    elements.hint.hidden = availableDocuments.length > 0;
    if (availableDocuments.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No repair operations were found for this vehicle.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(
      availableDocuments, requestId, openAposGroup, 'repair groups',
    ));
    setPluralStatus('repair group found', availableDocuments.length);
    renderBrowseResultState(availableDocuments.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read APOS repair data.');
    setStatus(error.message || 'Could not read APOS repair data.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read APOS repair data.']);
    renderBrowseErrorState(error.message || 'Could not read APOS repair data.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findSnkCatalog() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding damage and repair entries…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Damage and repair catalogue');
  setStatus('Matching damage and repair entries…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading damage, repair, and illustration data…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findSnkCatalog(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.entries || [];
    elements.count.textContent = String(availableDocuments.length);
    elements.hint.hidden = availableDocuments.length > 0;
    if (availableDocuments.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No damage or repair entries were found for this vehicle.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(
      availableDocuments, requestId, openSnkItem, 'damage and repair entries',
    ));
    setPluralStatus('damage and repair entry found', availableDocuments.length);
    renderBrowseResultState(availableDocuments.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read the damage and repair catalogue.');
    setStatus(error.message || 'Could not read the damage and repair catalogue.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read the damage and repair catalogue.']);
    renderBrowseErrorState(error.message || 'Could not read the damage and repair catalogue.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

async function findSazPackages() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding service packages…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeAu = null;
  activeApos = null;
  activeSnk = null;
  activeLlfGuide = null;
  activeSaz = null;
  availableDocuments = [];
  availableDiagrams = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Service packages');
  setStatus('Matching service packages…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading service package data…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findSazPackages(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableDocuments = result.packages || [];
    elements.count.textContent = String(availableDocuments.length);
    elements.hint.hidden = availableDocuments.length > 0;
    if (availableDocuments.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No service packages were found for this vehicle.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(
      availableDocuments, requestId, openSazPackage, 'service packages',
    ));
    setPluralStatus('service package found', availableDocuments.length);
    renderBrowseResultState(availableDocuments.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read SAZ service packages.');
    setStatus(error.message || 'Could not read SAZ service packages.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read SAZ service packages.']);
    renderBrowseErrorState(error.message || 'Could not read SAZ service packages.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

function sazPackageContent(item) {
  const content = document.createElement('div');
  content.className = 'manual-document-content maintenance-task-content saz-package-content';
  const summary = document.createElement('p');
  summary.className = 'maintenance-task-summary';
  setUiText(summary, 'Service package number {number}', { number: item.packageNumber });
  content.append(summary);

  const detailRows = [
    ['Main group', item.mainGroup],
    ['Subgroup', item.subGroup],
    ['Sales types', item.applicableVehicleTypes.join(', ')],
    ['Model years', item.applicableYears.join(', ')],
    ['Engine codes', item.applicableEngines.join(', ')],
    ['Gearbox codes', item.applicableGearboxes.join(', ')],
    ['Final-drive codes', item.applicableFinalDrives.join(', ')],
    ['Equipment codes', item.equipment.map((entry) => entry.code).join(', ')],
    ['Equipment references', item.equipmentNames.join(', ')],
    ['PR codes', item.prCodes.map((entry) => [entry.group, entry.code].filter(Boolean).join(': ')).join(', ')],
    ['Chassis ranges', item.chassis.map((entry) => [entry.from, entry.to].filter(Boolean).join(' – ')).join(', ')],
    ['Discount', item.discount],
    ['Action price', item.actionPrice],
    ['Dataset', item.sourceLabel],
  ].filter(([, value]) => value);
  const details = document.createElement('dl');
  details.className = 'maintenance-task-details';
  for (const [labelText, valueText] of detailRows) {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    setUiText(label, labelText);
    const value = document.createElement('dd');
    setPlainText(value, valueText);
    row.append(label, value);
    details.append(row);
  }
  content.append(details);

  const appendTable = (title, columns, rows) => {
    const section = document.createElement('section');
    section.className = 'saz-data-section';
    const heading = document.createElement('h2');
    heading.className = 'manual-subheading';
    setUiText(heading, title);
    section.append(heading);
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'maintenance-task-summary';
      setUiText(empty, 'No linked entries are available for this package.');
      section.append(empty);
      content.append(section);
      return;
    }
    const table = document.createElement('table');
    table.className = 'saz-data-table';
    const head = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const column of columns) {
      const cell = document.createElement('th');
      setUiText(cell, column.label);
      headerRow.append(cell);
    }
    head.append(headerRow);
    table.append(head);
    const body = document.createElement('tbody');
    for (const row of rows) {
      const tableRow = document.createElement('tr');
      for (const column of columns) {
        const cell = document.createElement('td');
        const value = column.value(row);
        if (column.translateValue && value) setUiText(cell, value);
        else setPlainText(cell, value === null || value === undefined || value === '' ? '—' : value);
        tableRow.append(cell);
      }
      body.append(tableRow);
    }
    table.append(body);
    section.append(table);
    content.append(section);
  };

  appendTable('Parts', [
    { label: 'Part number', value: (part) => part.number },
    { label: 'Description', value: (part) => part.description },
    { label: 'Quantity', value: (part) => part.quantity },
    { label: 'Replacement', translateValue: true, value: (part) => part.replace ? 'Yes' : 'No' },
    { label: 'Sub-operation', value: (part) => part.subWorkId },
  ], item.parts);
  appendTable('Workshop work positions', [
    { label: 'Work-position ID', value: (work) => work.id },
    { label: 'Description', value: (work) => work.description },
    { label: 'Resolved ID', value: (work) => work.currentId },
    { label: 'Order', value: (work) => work.order },
  ], item.workPositions);
  appendTable('Operation codes', [
    { label: 'Type', value: (work) => work.type },
    { label: 'Base number', value: (work) => work.baseNumber },
    { label: 'Activity', value: (work) => work.activity },
    { label: 'Time', value: (work) => work.time },
    { label: 'Rating', value: (work) => work.rating },
  ], item.workCodes);
  if (item.workPositions.some((work) => !work.description)) {
    const note = document.createElement('p');
    note.className = 'manual-render-warning';
    setUiText(note, 'Some work-position descriptions were not found in the matching model-specific SAZ archive.');
    content.append(note);
  }
  return content;
}

function openSazPackage(item, selectedButton, requestId) {
  if (!item || requestId !== documentRequest) return;
  recordNavigationTransition('saz', item);
  finishEmbeddedDocumentLoad();
  activeSaz = { current: item };
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeAu = null;
  activeApos = null;
  activeSnk = null;
  activeLlfGuide = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDocument(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.title);
  setPlainText(elements.heading.querySelector('p'), [
    `Package ${item.packageNumber}`, item.treeGroups.join(' · '), item.sourceLabel,
  ].filter(Boolean).join(' · '));
  showDocumentPanelContent();
  replaceElementContents(elements.text, sazPackageContent(item));
  elements.text.classList.remove('has-slp-frame');
  setStatus('Service package ready');
}

async function findLlfGuide() {
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) return;
  finishEmbeddedDocumentLoad();
  const finishBusy = beginBusy('Finding paint and lacquer pages…');
  elements.find.disabled = true;
  documentOpenRequest += 1;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  activeLlfGuide = null;
  availableDocuments = [];
  availableDiagrams = [];
  availableLlfPages = [];
  updateNavigationControls();
  setUiText(elements.listTitle, 'Paint and lacquer guide');
  setStatus('Reading the paint and lacquer guide index…');
  elements.hint.hidden = false;
  setUiText(elements.hint, 'Reading the paint and lacquer guide index…');
  setTreeContent();
  replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');
  const requestId = ++documentRequest;
  try {
    const result = await window.elsiviewer.findLlfPages(packageIds, locale, selection);
    if (requestId !== documentRequest) return;
    availableLlfPages = result.pages || [];
    elements.count.textContent = String(availableLlfPages.length);
    elements.hint.hidden = availableLlfPages.length > 0;
    if (availableLlfPages.length) setPlainText(elements.hint, '');
    else setUiText(elements.hint, 'No paint and lacquer guide pages are available for this language.');
    setNotes([...datasetWarnings, ...optionNotes, ...(result.warnings || [])]);
    setTreeContent(buildDocumentTree(
      availableLlfPages, requestId, openLlfGuidePage, 'paint and lacquer pages',
    ));
    setPluralStatus('paint and lacquer page found', availableLlfPages.length);
    renderBrowseResultState(availableLlfPages.length);
  } catch (error) {
    if (requestId !== documentRequest) return;
    setUiText(elements.hint, error.message || 'Could not read the paint and lacquer guide.');
    setStatus(error.message || 'Could not read the paint and lacquer guide.', true);
    setNotes([...datasetWarnings, ...optionNotes, error.message || 'Could not read the paint and lacquer guide.']);
    renderBrowseErrorState(error.message || 'Could not read the paint and lacquer guide.');
  } finally {
    if (requestId === documentRequest) elements.find.disabled = false;
    finishBusy();
  }
}

function openLlfGuidePage(item, selectedButton = null, requestId = documentRequest, fragment = '') {
  if (!item || requestId !== documentRequest) return;
  const normalizedFragment = String(fragment || '').replace(/^#/, '');
  recordNavigationTransition('llf', item, { fragment: normalizedFragment });
  finishEmbeddedDocumentLoad();
  documentOpenRequest += 1;
  activeLlfGuide = { current: { item, fragment: normalizedFragment, title: item.title } };
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDocument(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.title);
  setPlainText(elements.heading.querySelector('p'), [item.treePath, item.sourceLabel].filter(Boolean).join(' · '));
  showDocumentPanelContent();

  const frame = document.createElement('iframe');
  frame.className = 'slp-document-frame llf-document-frame';
  frame.title = item.title;
  frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  const hash = normalizedFragment ? `#${encodeURIComponent(normalizedFragment)}` : '';
  showEmbeddedDocument(frame, item.packageId, item.memberPath, {
    opening: 'Opening paint and lacquer page…',
    ready: 'Paint and lacquer guide ready',
    error: 'Could not open the paint and lacquer guide page.',
    fragment: hash,
  });
}

function selectMaintenanceTask(item) {
  return selectTreeDocument(item);
}

function maintenanceTaskContent(item) {
  const content = document.createElement('div');
  content.className = 'manual-document-content maintenance-task-content';
  const summary = document.createElement('p');
  summary.className = 'maintenance-task-summary';
  setUiText(summary, 'Maintenance task');
  content.append(summary);

  const details = document.createElement('dl');
  details.className = 'maintenance-task-details';
  for (const [labelText, valueText] of [
    ['Service event', item.eventTitle],
    ['Section', item.heading],
    ...(item.sourceLabel ? [['Dataset', item.sourceLabel]] : []),
  ]) {
    const row = document.createElement('div');
    const label = document.createElement('dt');
    setUiText(label, labelText);
    const value = document.createElement('dd');
    setPlainText(value, valueText);
    row.append(label, value);
    details.append(row);
  }
  content.append(details);

  const tags = [];
  if (item.isVisualCheck) tags.push('Visual check');
  if (item.isAdditionalWork) tags.push('Additional work');
  if (item.eventFlags?.inspection) tags.push('Inspection service');
  if (item.eventFlags?.oilChange) tags.push('Oil change service');
  if (item.eventFlags?.fixedInterval) tags.push('Fixed interval');
  if (item.eventFlags?.flexibleInterval) tags.push('Flexible interval');
  if (tags.length) {
    const list = document.createElement('ul');
    list.className = 'maintenance-task-tags';
    for (const tag of tags) {
      const entry = document.createElement('li');
      setUiText(entry, tag);
      list.append(entry);
    }
    content.append(list);
  }
  return content;
}

function openMaintenanceTask(item, selectedButton, requestId) {
  if (requestId !== documentRequest) return;
  recordNavigationTransition('wt', item);
  finishEmbeddedDocumentLoad();
  if (!activeMaintenance) activeMaintenance = { current: null };
  activeMaintenance.current = item;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeApos = null;
  activeSnk = null;
  documentOpenRequest += 1;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectMaintenanceTask(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.displayTitle || item.title);
  setPlainText(elements.heading.querySelector('p'), [item.eventTitle, item.heading, item.sourceLabel].filter(Boolean).join(' · '));
  replaceElementContents(elements.text, maintenanceTaskContent(item));
  elements.text.classList.remove('has-slp-frame');
  setStatus('Maintenance item ready');
}

function openAuDocument(item, selectedButton, requestId = documentRequest) {
  if (!item || requestId !== documentRequest) return;
  recordNavigationTransition('au', item);
  finishEmbeddedDocumentLoad();
  documentOpenRequest += 1;
  activeAu = { current: item };
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  activeLlfGuide = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDocument(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.displayTitle || item.title);
  setPlainText(elements.heading.querySelector('p'), [
    item.engineCode ? `MKB ${item.engineCode}` : '',
    item.applicabilityNote,
    item.sourceLabel,
  ].filter(Boolean).join(' · '));
  showDocumentPanelContent();

  const frame = document.createElement('iframe');
  frame.className = 'slp-document-frame au-document-frame';
  frame.title = item.displayTitle || item.title;
  frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  showEmbeddedDocument(frame, item.packageId, item.memberPath, {
    opening: 'Opening emissions-test data…',
    ready: 'Emissions-test data ready',
    error: 'Could not open the emissions-test data sheet.',
  });
}

function appendPassCondition(target, condition) {
  const line = document.createElement('li');
  if (condition.kind === 'text') {
    setPlainText(line, condition.values.map((item) => item.value).filter(Boolean).join(' · '));
    target.append(line);
    return;
  }
  const values = condition.values.map((item) => {
    const range = formatApplicabilityRange(item.from, item.to);
    if (condition.kind === 'engine' || condition.kind === 'gearbox') {
      return `${item.code || '—'}${item.from || item.to ? ` (${range})` : ''}`;
    }
    if (condition.kind === 'modelYear' || condition.kind === 'chassis') return range;
    return item.code;
  }).filter(Boolean).join(', ');
  if (condition.kind === 'modelYear') {
    setUiText(line, 'Model-year applicability: {values}', { values });
  } else if (condition.kind === 'chassis') {
    setUiText(line, 'Chassis applicability: {values}', { values });
  } else if (condition.kind === 'engine') {
    setUiText(line, 'Engine applicability: {values}', { values });
  } else if (condition.kind === 'gearbox') {
    setUiText(line, 'Gearbox applicability: {values}', { values });
  } else if (condition.kind === 'finalDrive') {
    setUiText(line, 'Final-drive code(s): {values}', { values });
  } else if (condition.kind === 'salesType') {
    setUiText(line, 'Sales type(s): {values}', { values });
  } else if (condition.kind === 'prCode') {
    setUiText(line, 'PR code(s): {values}', { values });
  }
  target.append(line);
}

function formatApplicabilityRange(from, to) {
  const start = String(from || '').trim() || '…';
  const end = String(to || '').trim() || '…';
  return start === end ? start : `${start}–${end}`;
}

function passDetailsDisclosure(operation) {
  const variants = operation.passVariants || [];
  if (!variants.length) return null;
  const partCount = variants.reduce((sum, variant) => sum + variant.parts.length, 0);
  const details = document.createElement('details');
  details.className = 'apos-pass-details';
  const summary = document.createElement('summary');
  setUiText(summary, 'PASS details ({variants} variants, {parts} parts)', {
    variants: variants.length,
    parts: partCount,
  });
  details.append(summary);
  details.addEventListener('toggle', () => {
    if (!details.open || details.dataset.loaded) return;
    const list = document.createElement('div');
    list.className = 'apos-pass-variants';
    for (const variant of variants) {
      const section = document.createElement('section');
      section.className = 'apos-pass-variant';
      const heading = document.createElement('h3');
      if (variant.packageTitle) setPlainText(heading, variant.packageTitle);
      else setUiText(heading, 'PASS variant');
      section.append(heading);
      const selector = document.createElement('p');
      setUiText(selector, 'Variant: {first} / {second}', {
        first: variant.selector1 || '—',
        second: variant.selector2 || '—',
      });
      section.append(selector);
      if (variant.alternativeGroupId || variant.alternativeId) {
        const alternative = document.createElement('p');
        setUiText(alternative, 'Alternative {group}: {alternative}', {
          group: variant.alternativeGroupId || '—',
          alternative: variant.alternativeId || '—',
        });
        section.append(alternative);
      }
      if (variant.season) {
        const season = document.createElement('p');
        setUiText(season, 'Season: {season}', { season: variant.season });
        section.append(season);
      }
      for (const description of variant.workDescriptions) {
        const work = document.createElement('p');
        setUiText(work, 'Work description: {description}', { description });
        section.append(work);
      }
      if (variant.parts.length) {
        const partsHeading = document.createElement('h4');
        setUiText(partsHeading, 'Parts');
        section.append(partsHeading);
        const partsList = document.createElement('ul');
        for (const part of variant.parts) {
          const item = document.createElement('li');
          const line = document.createElement('span');
          setPlainText(line, [part.number, part.description].filter(Boolean).join(' — '));
          item.append(line);
          if (part.quantity || part.unit) {
            const quantity = document.createElement('span');
            quantity.className = 'apos-pass-quantity';
            setUiText(quantity, 'Quantity: {quantity} · unit {unit}', {
              quantity: part.quantity || '—', unit: part.unit || '—',
            });
            item.append(quantity);
          }
          if (part.replacements.length) {
            const replacements = document.createElement('span');
            replacements.className = 'apos-pass-replacements';
            setUiText(replacements, 'Replacement numbers: {numbers}', {
              numbers: part.replacements.map((replacement) => replacement.description
                ? `${replacement.number} — ${replacement.description}` : replacement.number).join(', '),
            });
            item.append(replacements);
          }
          partsList.append(item);
        }
        section.append(partsList);
      }
      if (variant.applicability.length) {
        const applicabilityHeading = document.createElement('h4');
        setUiText(applicabilityHeading, 'Applicability conditions');
        section.append(applicabilityHeading);
        const applicabilityNote = document.createElement('p');
        applicabilityNote.className = 'apos-pass-applicability-note';
        setUiText(applicabilityNote, 'PASS applicability conditions are shown as stored and are not used to filter these results.');
        section.append(applicabilityNote);
        const scopeList = document.createElement('ul');
        scopeList.className = 'apos-pass-applicability';
        for (const scope of variant.applicability) {
          const scopeItem = document.createElement('li');
          const scopeTitle = document.createElement('strong');
          const scopeTitleKeys = {
            package: 'Package record {id}',
            packageVariant: 'Package variant record {id}',
            alternative: 'Alternative record {id}',
          };
          setUiText(scopeTitle, scopeTitleKeys[scope.scope] || 'Package record {id}', { id: scope.id });
          scopeItem.append(scopeTitle);
          const chains = document.createElement('ul');
          for (const chain of scope.chains) {
            if (!chain.conditions.length) continue;
            const chainItem = document.createElement('li');
            const label = document.createElement('strong');
            setUiText(label, chain.excluded ? 'Excluded when (chain {chain})' : 'Applies when (chain {chain})', {
              chain: chain.chainId,
            });
            chainItem.append(label);
            const conditionList = document.createElement('ul');
            for (const condition of chain.conditions) appendPassCondition(conditionList, condition);
            chainItem.append(conditionList);
            chains.append(chainItem);
          }
          if (chains.childElementCount) {
            scopeItem.append(chains);
            scopeList.append(scopeItem);
          }
        }
        if (scopeList.childElementCount) section.append(scopeList);
      }
      list.append(section);
    }
    details.append(list);
    details.dataset.loaded = 'true';
  });
  return details;
}

function snkCatalogueContent(item, loadedImages) {
  const content = document.createElement('div');
  content.className = 'manual-document-content snk-catalogue-content';
  const summary = document.createElement('p');
  summary.className = 'maintenance-task-summary';
  setUiSegments(summary, [
    item.repairGroupTitle,
    item.figureNumber ? { key: 'Figure {number}', values: { number: item.figureNumber } } : { key: 'Overview' },
  ], ' · ');
  content.append(summary);

  if (item.kind === 'figure') {
    const section = document.createElement('section');
    section.className = 'snk-damage-section';
    const heading = document.createElement('h2');
    setUiText(heading, 'Damage types');
    section.append(heading);
    if (item.damageTypes?.length) {
      const list = document.createElement('ul');
      list.className = 'snk-damage-types';
      for (const damage of item.damageTypes) {
        const row = document.createElement('li');
        const code = document.createElement('strong');
        setPlainText(code, damage.code);
        const title = document.createElement('span');
        setPlainText(title, damage.title);
        row.append(code, title);
        list.append(row);
      }
      section.append(list);
    } else {
      const note = document.createElement('p');
      setUiText(note, 'No damage types are assigned to this component.');
      section.append(note);
    }
    content.append(section);
  }

  if (loadedImages.length) {
    const section = document.createElement('section');
    section.className = 'snk-illustrations';
    const heading = document.createElement('h2');
    setUiText(heading, 'Illustrations');
    section.append(heading);
    for (const loaded of loadedImages) {
      const figure = document.createElement('figure');
      figure.className = 'snk-illustration';
      if (loaded.image?.data) {
        const canvas = document.createElement('div');
        canvas.className = 'snk-image-canvas';
        const image = document.createElement('img');
        image.src = loaded.image.data;
        image.alt = [item.figureTitle, item.repairGroupTitle].filter(Boolean).join(' · ');
        setUiAttribute(image, 'title', 'Click to zoom and pan');
        image.addEventListener('click', () => openImageViewer(image.src, image.alt));
        canvas.append(image);
        if (loaded.image.width > 0 && loaded.image.height > 0) {
          for (const hotspot of loaded.hotspots || []) {
            const target = availableDocuments.find((entry) => entry.documentId === hotspot.documentId &&
              entry.packageId === item.packageId);
            if (!target) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `snk-hotspot${target.documentId === item.documentId ? ' is-selected' : ''}`;
            button.textContent = hotspot.figureNumber;
            button.style.left = `${hotspot.x / loaded.image.width * 100}%`;
            button.style.top = `${hotspot.y / loaded.image.height * 100}%`;
            button.style.width = `${hotspot.width / loaded.image.width * 100}%`;
            button.style.height = `${hotspot.height / loaded.image.height * 100}%`;
            button.setAttribute('aria-pressed', String(target.documentId === item.documentId));
            setUiAttribute(button, 'aria-label', 'Open figure {number}', { number: hotspot.figureNumber });
            setUiAttribute(button, 'title', 'Open figure {number}', { number: hotspot.figureNumber });
            button.addEventListener('click', () => openSnkItem(target, null, documentRequest));
            canvas.append(button);
          }
        }
        figure.append(canvas);
      } else {
        const unavailable = document.createElement('p');
        unavailable.className = 'snk-illustration-unavailable';
        if (loaded.error) setPlainText(unavailable, loaded.error);
        else setUiText(unavailable, 'Illustration unavailable: {name}', { name: loaded.filename });
        figure.append(unavailable);
      }
      const caption = document.createElement('figcaption');
      setUiSegments(caption, [
        item.figureNumber ? { key: 'Figure {number}', values: { number: item.figureNumber } } : null,
        item.figureTitle,
        loaded.filename,
      ], ' · ');
      figure.append(caption);
      section.append(figure);
    }
    content.append(section);
  } else {
    const note = document.createElement('p');
    setUiText(note, 'No illustration is linked to this entry.');
    content.append(note);
  }

  return content;
}

async function openSnkItem(item, selectedButton, requestId) {
  if (!item || requestId !== documentRequest) return;
  recordNavigationTransition('snk', item);
  finishEmbeddedDocumentLoad();
  const openRequest = ++documentOpenRequest;
  activeSnk = { current: item };
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDocument(item);
  treeButton?.classList.add('selected');
  if (item.kind === 'overview') setUiText(elements.heading.querySelector('h1'), 'Overview');
  else setPlainText(elements.heading.querySelector('h1'), item.displayTitle || item.title);
  setPlainText(elements.heading.querySelector('p'), [item.treePath, item.sourceLabel].filter(Boolean).join(' · '));
  showDocumentPanelContent();
  if (item.images?.length) setUiText(elements.text, 'Loading illustrations…');
  else replaceElementContents(elements.text);
  elements.text.classList.remove('has-slp-frame');

  const finishBusy = item.images?.length ? beginBusy('Loading SNK illustrations…') : () => {};
  try {
    const loadedImages = await Promise.all((item.images || []).map(async (image) => {
      try {
        const result = await window.elsiviewer.readSnkImage(item.packageId, image.filename);
        return { ...image, image: result };
      } catch (error) {
        return { ...image, error: error.message || `Could not load illustration ${image.filename}.` };
      }
    }));
    if (openRequest !== documentOpenRequest || activeSnk?.current !== item) return;
    replaceElementContents(elements.text, snkCatalogueContent(item, loadedImages));
    if (loadedImages.some((image) => !image.image?.data)) {
      setStatus('Damage and repair entry ready; some illustrations could not be loaded.', true);
    } else {
      setStatus('Damage and repair entry ready');
    }
  } finally {
    finishBusy();
  }
}

function aposGroupContent(item, loadedImages) {
  const content = document.createElement('div');
  content.className = 'manual-document-content apos-group-content';
  const summary = document.createElement('p');
  summary.className = 'maintenance-task-summary';
  const imageCount = item.images?.length || 0;
  setUiText(summary, 'Work positions: {positions} · Illustrations: {illustrations}', {
    positions: item.operations.length,
    illustrations: imageCount,
  });
  content.append(summary);

  if (loadedImages.length) {
    const section = document.createElement('section');
    section.className = 'apos-illustrations';
    const heading = document.createElement('h2');
    setUiText(heading, 'Illustrations');
    section.append(heading);
    for (const image of loadedImages) {
      const figure = document.createElement('figure');
      figure.className = 'apos-illustration';
      if (image.data) {
        const element = document.createElement('img');
        element.src = image.data;
        element.alt = [image.figureTitle, item.title].find(Boolean) || '';
        setUiAttribute(element, 'title', 'Click to zoom and pan');
        element.addEventListener('click', () => openImageViewer(element.src, element.alt));
        figure.append(element);
      } else {
        const unavailable = document.createElement('p');
        unavailable.className = 'apos-illustration-unavailable';
        if (image.errorKey) setUiText(unavailable, image.errorKey, image.errorValues);
        else if (image.error) setPlainText(unavailable, image.error);
        else setUiText(unavailable, 'Illustration unavailable: {name}', { name: image.filename });
        figure.append(unavailable);
      }
      const caption = document.createElement('figcaption');
      setUiSegments(caption, [
        image.figureNumber ? { key: 'Figure {number}', values: { number: image.figureNumber } } : null,
        image.figureTitle,
        image.filename,
      ], ' · ');
      figure.append(caption);
      section.append(figure);
    }
    content.append(section);
  }

  const section = document.createElement('section');
  section.className = 'apos-work-position-section';
  const heading = document.createElement('h2');
  setUiText(heading, 'Work positions ({count})', { count: item.operations.length });
  section.append(heading);
  if (item.operations.length) {
    const table = document.createElement('table');
    table.className = 'apos-work-position-table';
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const label of ['Code', 'Figure', 'Operation', 'Quantity', 'Time units', 'PASS']) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      setUiText(cell, label);
      headerRow.append(cell);
    }
    thead.append(headerRow);
    table.append(thead);
    const tbody = document.createElement('tbody');
    for (const operation of item.operations) {
      const row = document.createElement('tr');
      const values = [
        operation.code,
        [operation.figureNumber, operation.figureTitle].filter(Boolean).join(' — '),
        operation.activityTitle || t('Activity {code}', { code: operation.activityCode }),
        operation.quantities.join(', '),
        operation.timeUnits.join(', '),
      ];
      for (const value of values) {
        const cell = document.createElement('td');
        setPlainText(cell, value || '—');
        row.append(cell);
      }
      const passCell = document.createElement('td');
      const passDetails = passDetailsDisclosure(operation);
      if (passDetails) passCell.append(passDetails);
      else setPlainText(passCell, '—');
      row.append(passCell);
      tbody.append(row);
    }
    table.append(tbody);
    section.append(table);
  } else {
    const note = document.createElement('p');
    setUiText(note, 'No family-specific work-position times are available for this repair group.');
    section.append(note);
  }
  content.append(section);
  return content;
}

async function openAposGroup(item, selectedButton, requestId) {
  if (requestId !== documentRequest) return;
  recordNavigationTransition('apos', item);
  finishEmbeddedDocumentLoad();
  const openRequest = ++documentOpenRequest;
  if (!activeApos) activeApos = { current: null };
  activeApos.current = item;
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeSnk = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDocument(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.displayTitle || item.title);
  setPlainText(elements.heading.querySelector('p'), [item.assembly, item.sourceLabel].filter(Boolean).join(' · '));
  showDocumentPanelContent();
  if (item.images?.length) setUiText(elements.text, 'Loading illustrations…');
  else setPlainText(elements.text, '');
  elements.text.classList.remove('has-slp-frame');

  const loadedImages = [];
  const finishBusy = item.images?.length ? beginBusy('Loading APOS illustrations…') : () => {};
  try {
    for (const image of item.images || []) {
      try {
        const data = await window.elsiviewer.readAposImage(item.packageId, image.filename);
        loadedImages.push({ ...image, data });
      } catch (error) {
        loadedImages.push(error.message
          ? { ...image, error: error.message }
          : { ...image, errorKey: 'Illustration unavailable: {name}', errorValues: { name: image.filename } });
      }
      if (openRequest !== documentOpenRequest || activeApos?.current !== item) return;
    }
    replaceElementContents(elements.text, aposGroupContent(item, loadedImages));
    if (loadedImages.some((image) => !image.data)) {
      setStatus('Repair group ready; some illustrations could not be loaded', true);
    } else {
      setStatus('Repair group ready');
    }
  } finally {
    finishBusy();
  }
}

function selectTechnicalInformation(item) {
  return selectTreeDocument(item);
}

function openTechnicalInformation(item, selectedButton, requestId) {
  if (requestId !== documentRequest) return;
  recordNavigationTransition('hs2', item);
  finishEmbeddedDocumentLoad();
  const openRequest = ++documentOpenRequest;
  if (!activeTechnicalInformation) {
    activeTechnicalInformation = { current: null };
  }
  activeTechnicalInformation.current = item;
  activeDocument = null;
  activeDiagram = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTechnicalInformation(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.displayTitle || item.title);
  setPlainText(elements.heading.querySelector('p'), [item.category, item.sourceLabel].filter(Boolean).join(' · '));
  if (/\.doc$/i.test(item.memberPath)) {
    const note = document.createElement('p');
    note.className = 'manual-render-warning';
    setUiText(note, 'This Microsoft Word attachment opens with an application installed on your system.');
    const downloadButton = document.createElement('button');
    downloadButton.type = 'button';
    downloadButton.className = 'primary-button';
    setUiText(downloadButton, 'Download and open with system app…');
    downloadButton.addEventListener('click', () => saveAndOpenTechnicalAttachment(
      item, downloadButton, note, openRequest,
    ));
    replaceElementContents(elements.text, note, downloadButton);
    elements.text.classList.remove('has-slp-frame');
    setStatus('Word attachment ready to download');
    return;
  }
  const frame = document.createElement('iframe');
  frame.className = 'slp-document-frame';
  frame.title = item.displayTitle || item.title;
  if (!/\.pdf$/i.test(item.memberPath)) {
    frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  }
  showEmbeddedDocument(frame, item.packageId, item.memberPath, {
    opening: 'Opening technical information…',
    ready: 'Technical information ready',
    error: 'Could not read technical information.',
  });
}

async function saveAndOpenTechnicalAttachment(item, button, note, openRequest) {
  const finishBusy = beginBusy('Saving Word attachment…');
  button.disabled = true;
  try {
    const result = await window.elsiviewer.saveAndOpenTechnicalAttachment(item.packageId, item.memberPath);
    if (openRequest !== documentOpenRequest || activeTechnicalInformation?.current !== item) return;
    if (result.canceled) {
      setUiText(note, 'Download canceled. You can try again when ready.');
      setStatus('Download canceled');
    } else if (result.openError) {
      setUiText(note, 'Saved to {path}, but it could not be opened: {error}', {
        path: result.filePath,
        error: result.openError,
      });
      setStatus('File saved, but no system application could open it', true);
    } else {
      setUiText(note, 'Saved to {path} and opened with the system application.', { path: result.filePath });
      setStatus('Word attachment downloaded and opened');
    }
  } catch (error) {
    if (openRequest !== documentOpenRequest || activeTechnicalInformation?.current !== item) return;
    setUiText(note, error.message || 'Could not save or open the Word attachment.');
    setStatus('Could not save or open the Word attachment.', true);
  } finally {
    button.disabled = false;
    finishBusy();
  }
}

function selectTreeDiagram(diagram, page) {
  const buttons = [...elements.list.querySelectorAll('[data-diagram-id]')];
  const target = buttons.find((button) => button.dataset.diagramId === diagram.diagramId &&
    button.dataset.pageId === (page?.pageId || ''));
  if (!target) return null;
  for (const button of buttons) button.classList.toggle('selected', button === target);
  let group = target.closest('li.tree-group');
  while (group) {
    group.querySelector(':scope > details')?.setAttribute('open', '');
    group = group.parentElement?.closest('li.tree-group') || null;
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return target;
}

function openCurrentFlowDiagram(diagram, page = null, selectedButton = null, requestId = documentRequest) {
  if (requestId !== documentRequest) return;
  recordNavigationTransition('slp', diagram, page);
  finishEmbeddedDocumentLoad();
  documentOpenRequest += 1;
  if (!activeDiagram) {
    activeDiagram = {
      locale: elements.locale.value,
      selection: currentSelection(),
      current: null,
    };
  }
  activeDiagram.current = { diagram, page };
  activeDocument = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDiagram(diagram, page);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), diagram.title);
  const yearRange = diagram.modelYearFrom || diagram.modelYearTo
    ? { key: 'Model years {from}–{to}', values: { from: diagram.modelYearFrom || '…', to: diagram.modelYearTo || '…' } }
    : { key: 'Vehicle current-flow diagram' };
  setUiSegments(elements.heading.querySelector('p'), [yearRange, page?.title], ' · ');
  const frame = document.createElement('iframe');
  frame.className = 'slp-document-frame';
  frame.title = `${diagram.title}${page ? ` — ${page.title}` : ''}`;
  frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  const fragment = page?.pageId ? `#id${encodeURIComponent(page.pageId)}` : '';
  showEmbeddedDocument(frame, diagram.packageId, diagram.memberPath, {
    opening: 'Opening current-flow diagram…',
    ready: 'Current-flow diagram ready',
    error: 'Could not read current-flow diagrams.',
    fragment,
  });
}

function xmlName(node) {
  return String(node.localName || node.nodeName || '').toLowerCase();
}

function appendXmlChildren(target, parent, images) {
  let bulletList = null;
  const parentTag = xmlName(parent);
  for (const child of parent.childNodes) {
    if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      let text = child.nodeValue || '';
      if (target.lastElementChild?.matches('a[data-repair-group-target]')) {
        text = text.replace(/^\s+(?=[.,;:!?])/, '');
      }
      if (text) target.append(document.createTextNode(text));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;

    const tag = xmlName(child);
    if (['punkt', 'u-punkt'].includes(tag) && parentTag !== 'aufzaehlg') {
      if (!bulletList) {
        bulletList = document.createElement('ul');
        bulletList.className = 'manual-bullet-list';
        target.append(bulletList);
      }
      const item = document.createElement('li');
      appendXmlChildren(item, child, images);
      bulletList.append(item);
      continue;
    }
    bulletList = null;
    target.append(renderXmlElement(child, images));
  }
}

function renderXmlTable(node, images) {
  const wrapper = document.createElement('div');
  wrapper.className = 'manual-table-scroll';
  const table = document.createElement('table');
  table.className = 'manual-table';
  if ((node.getAttribute('frame') || '').toLowerCase() !== 'none') table.classList.add('with-frame');
  const tgroup = [...node.children].find((child) => xmlName(child) === 'tgroup');
  if (!tgroup) {
    appendXmlChildren(table, node, images);
    wrapper.append(table);
    return wrapper;
  }

  const specs = [...tgroup.children]
    .filter((child) => xmlName(child) === 'colspec')
    .map((child, index) => ({
      name: child.getAttribute('colname') || '',
      number: Number(child.getAttribute('colnum')) || index + 1,
    }));
  const columnCount = Math.max(
    Number(tgroup.getAttribute('cols')) || 0,
    specs.length,
    ...specs.map((spec) => spec.number),
  );
  if (columnCount) {
    const colgroup = document.createElement('colgroup');
    for (let index = 0; index < columnCount; index += 1) colgroup.append(document.createElement('col'));
    table.append(colgroup);
  }

  const columnNumber = (name) => specs.find((spec) => spec.name === name)?.number || null;
  const occupiedUntil = new Map();
  let rowNumber = 0;
  const renderRow = (rowNode, section, header) => {
    const row = document.createElement('tr');
    const entries = [...rowNode.children].filter((child) => xmlName(child) === 'entry');
    let nextColumn = 1;
    for (const entry of entries) {
      while ((occupiedUntil.get(nextColumn) || 0) > rowNumber) nextColumn += 1;
      let start = columnNumber(entry.getAttribute('namest')) ||
        columnNumber(entry.getAttribute('colname')) || nextColumn;
      while ((occupiedUntil.get(start) || 0) > rowNumber) start += 1;
      const end = Math.max(start, columnNumber(entry.getAttribute('nameend')) || start);
      while (nextColumn < start) {
        if ((occupiedUntil.get(nextColumn) || 0) <= rowNumber) {
          row.append(document.createElement(header ? 'th' : 'td'));
        }
        nextColumn += 1;
      }
      const cell = document.createElement(header ? 'th' : 'td');
      const colspan = Math.max(1, end - start + 1);
      const rowspan = Math.max(1, (Number(entry.getAttribute('morerows')) || 0) + 1);
      if (colspan > 1) cell.colSpan = colspan;
      if (rowspan > 1) cell.rowSpan = rowspan;
      const alignment = (entry.getAttribute('align') || '').toLowerCase();
      if (['left', 'center', 'right', 'justify'].includes(alignment)) cell.classList.add(`align-${alignment}`);
      appendXmlChildren(cell, entry, images);
      row.append(cell);
      nextColumn = start + colspan;
      for (let column = start; column < start + colspan; column += 1) {
        if (rowspan > 1) occupiedUntil.set(column, rowNumber + rowspan);
      }
    }
    section.append(row);
    rowNumber += 1;
  };

  for (const sectionNode of tgroup.children) {
    const sectionName = xmlName(sectionNode);
    if (!['thead', 'tbody', 'tfoot'].includes(sectionName)) continue;
    const section = document.createElement(sectionName);
    for (const row of [...sectionNode.children].filter((child) => xmlName(child) === 'row')) {
      renderRow(row, section, sectionName === 'thead');
    }
    table.append(section);
  }
  wrapper.append(table);
  return wrapper;
}

function assignXmlId(element, node) {
  const id = node.getAttribute('id') || node.getAttribute('ext-id') || '';
  if (/^[a-z0-9_.:-]+$/i.test(id)) element.id = id;
  return element;
}

function repairGroupReference(node, groupNumber, displayText, groupLabel = displayText, targetId = '') {
  const link = document.createElement('a');
  link.href = targetId ? `#repair-document-${encodeURIComponent(targetId)}` : `#repair-group-${groupNumber}`;
  if (groupNumber) link.dataset.repairGroupTarget = groupNumber;
  if (/^[a-z0-9_.-]+$/i.test(targetId)) link.dataset.repairDocumentTarget = targetId;
  link.dataset.referenceKind = xmlName(node);
  link.dataset.referenceLabel = displayText;
  link.dataset.repairGroupLabel = groupLabel;
  link.className = 'manual-reference';
  setUiAttribute(link, 'title', targetId
    ? 'Open referenced repair document'
    : 'Show repair group {groupNumber} in the document tree', { groupNumber });
  link.textContent = displayText;
  return assignXmlId(link, node);
}

function indexedManualReference(node, family, referenceNumber, referenceTitle) {
  const link = document.createElement('a');
  const title = String(referenceTitle || '').replace(/\s+/g, ' ').trim();
  const number = String(referenceNumber || '').replace(/\s+/g, ' ').trim();
  const visibleText = title && number && !foldReferenceText(title).includes(foldReferenceText(number))
    ? `${title} (${number})`
    : title || number || node.textContent.replace(/\s+/g, ' ').trim() ||
      (family === 'igg' ? 'Information booklet' : 'Body repair manual');
  link.href = `#data-group-${family}`;
  link.dataset.indexedManualGroup = family;
  link.dataset.indexedManualTarget = node.getAttribute('ext-ziel') || '';
  link.dataset.indexedManualNumber = number;
  link.dataset.indexedManualTitle = title;
  link.dataset.indexedManualGroupNumber = family === 'ki2'
    ? (number.match(/\d{1,3}/)?.[0] || '')
    : '';
  link.dataset.referenceKind = xmlName(node);
  link.dataset.referenceLabel = visibleText;
  link.className = 'manual-reference';
  setUiAttribute(link, 'title', family === 'igg'
    ? 'Open the referenced information booklet'
    : 'Open the referenced body repair manual');
  link.textContent = visibleText;
  return assignXmlId(link, node);
}

function renderXmlElement(node, images) {
  const tag = xmlName(node);
  if (tag === 'tabelle') return assignXmlId(renderXmlTable(node, images), node);
  if (tag === 'bild') {
    const name = node.getAttribute('name') || '';
    const figure = document.createElement('figure');
    figure.className = 'manual-figure';
    const image = images?.[name.toLowerCase()];
    if (image?.data && ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'].includes(image.mimeType)) {
      const element = document.createElement('img');
      element.src = `data:${image.mimeType};base64,${image.data}`;
      if (node.getAttribute('alt')) element.alt = node.getAttribute('alt');
      else setUiAttribute(element, 'alt', 'Workshop illustration {name}', { name });
      element.loading = 'lazy';
      element.tabIndex = 0;
      element.setAttribute('role', 'button');
      setUiAttribute(element, 'aria-label', 'Open {alt} in the image viewer', { alt: element.alt });
      figure.append(element);
    } else {
      const missing = document.createElement('span');
      missing.className = 'missing-illustration';
      if (name) setUiText(missing, 'Illustration unavailable: {name}', { name });
      else setUiText(missing, 'Illustration unavailable: unnamed');
      figure.append(missing);
    }
    appendXmlChildren(figure, node, images);
    return assignXmlId(figure, node);
  }

  let element;
  let className = '';
  switch (tag) {
    case 'titel':
      element = document.createElement('h2');
      className = 'manual-section-title';
      break;
    case 'absatz':
      if ((node.getAttribute('typ') || '').toLowerCase() === 'hervor') {
        element = document.createElement('h3');
        className = 'manual-subheading';
      } else {
        element = document.createElement('p');
        className = 'manual-paragraph';
      }
      break;
    case 'handlung':
      element = document.createElement('p');
      className = 'manual-step';
      if ((node.getAttribute('num') || '').toLowerCase() !== 'nein') element.dataset.numbered = 'true';
      break;
    case 'hinweis':
      element = document.createElement('aside');
      className = 'manual-callout manual-note';
      break;
    case 'achtung': {
      element = document.createElement('aside');
      const level = (node.getAttribute('stufe') || '').toLowerCase();
      className = `manual-callout ${level.includes('warn') || level.includes('gefahr') ? 'manual-warning' : 'manual-caution'}`;
      break;
    }
    case 'aufzaehlg':
      element = document.createElement('ul');
      className = 'manual-bullet-list';
      break;
    case 'punkt':
    case 'u-punkt':
      element = document.createElement('li');
      break;
    case 'wz-liste':
      element = document.createElement('section');
      className = 'manual-tool-list';
      break;
    case 'tab-block':
      element = document.createElement('section');
      className = 'manual-table-block';
      break;
    case 'explo-block':
      element = document.createElement('section');
      className = 'manual-exploded-block';
      break;
    case 'leg-explo':
    case 'leg-explo-m':
    case 'leg':
      element = document.createElement('section');
      className = 'manual-illustration-legend';
      break;
    case 'leg-m':
      element = document.createElement('section');
      className = 'manual-legend-grid';
      break;
    case 'pos':
    case 'pos-m':
      element = document.createElement('div');
      className = 'manual-legend-row';
      break;
    case 'pos-num':
      element = document.createElement('span');
      className = 'manual-legend-position';
      break;
    case 'erlaeutrg':
      element = document.createElement('span');
      className = 'manual-legend-description';
      break;
    case 'kap':
    case 'h-kap':
    case 'u-kap':
      element = document.createElement('section');
      className = 'manual-chapter';
      break;
    case 'h-num':
      element = document.createElement('div');
      className = 'manual-chapter-number';
      break;
    case 'vorspann':
      element = document.createElement('header');
      className = 'manual-document-frontmatter';
      break;
    case 'bedingung':
      element = document.createElement('aside');
      className = 'manual-callout manual-condition';
      break;
    case 'ausga-datum':
      element = document.createElement('span');
      className = 'manual-edition';
      break;
    case 'einfuehr-jahr':
      element = document.createElement('span');
      className = 'manual-model-year';
      break;
    case 'marke':
      element = document.createElement('span');
      className = 'manual-brand';
      break;
    case 'typ':
      element = document.createElement('span');
      className = 'manual-model-entry';
      break;
    case 'modell':
      element = document.createElement('span');
      className = 'manual-model-name';
      break;
    case 'obergrup':
      element = document.createElement('span');
      className = 'manual-frontmatter-group';
      break;
    case 'baugrup':
      element = document.createElement('span');
      className = 'manual-frontmatter-subgroup';
      break;
    case 'hoch':
      element = document.createElement('sup');
      break;
    case 'tief':
      element = document.createElement('sub');
      break;
    case 'zitat':
      element = document.createElement('q');
      className = 'manual-quotation';
      break;
    case 'im-bild': {
      element = document.createElement('span');
      className = 'manual-image-marker';
      const marker = node.textContent.trim();
      element.textContent = /^arrow\b/i.test(marker) ? `→${marker.slice(5)}` : marker;
      element.title = marker;
      element.className = className;
      return assignXmlId(element, node);
    }
    case 'umbruch':
      return assignXmlId(document.createElement('br'), node);
    case 'ext-rl': {
      const groupName = [...node.children].find((child) => xmlName(child) === 'baugrup')
        ?.textContent.replace(/\s+/g, ' ').trim() || '';
      const repairGroup = [...node.children].find((child) => xmlName(child) === 'rep-num')
        ?.textContent.replace(/\s+/g, ' ').trim() || '';
      const groupNumber = repairGroup.match(/(\d{1,3})\s*$/)?.[1];
      const targetId = node.getAttribute('ext-ziel') || '';
      if ((groupName && groupNumber) || targetId) {
        const label = [groupName, repairGroup].filter(Boolean).join('; ') ||
          [...node.children].find((child) => xmlName(child) === 'ext-titel')?.textContent.trim() ||
          node.textContent.replace(/\s+/g, ' ').trim() || 'Repair document';
        return repairGroupReference(node, groupNumber || '', label, groupName || label, targetId);
      }
      element = document.createElement('span');
      className = 'manual-external-reference';
      setUiAttribute(element, 'title', 'Referenced repair data is not currently loaded or indexed.');
      element.dataset.referenceKind = tag;
      element.dataset.referenceLabel = node.textContent.replace(/\s+/g, ' ').trim();
      break;
    }
    case 'ext-ki': {
      const groupNumber = [...node.children].find((child) => xmlName(child) === 'rep-num')
        ?.textContent.replace(/\s+/g, ' ').trim() || '';
      const title = [...node.children].find((child) => xmlName(child) === 'ext-titel')
        ?.textContent.replace(/\s+/g, ' ').trim() ||
        [...node.children].find((child) => xmlName(child) === 'g')?.textContent.replace(/\s+/g, ' ').trim() ||
        node.textContent.replace(/\s+/g, ' ').trim();
      return indexedManualReference(node, 'ki2', groupNumber, title);
    }
    case 'ext-ssp': {
      const programNumber = [...node.children].find((child) => xmlName(child) === 'ext-num')
        ?.textContent.replace(/\s+/g, ' ').trim() || '';
      const programTitle = [...node.children].find((child) => xmlName(child) === 'ext-titel')
        ?.textContent.replace(/\s+/g, ' ').trim() || '';
      const programLabel = [programNumber, programTitle].filter(Boolean).join(' — ');
      element = document.createElement('span');
      element.className = 'manual-external-reference manual-study-program-reference';
      element.dataset.referenceKind = tag;
      element.dataset.referenceLabel = [programNumber, programTitle].filter(Boolean).join(' ');
      setUiAttribute(element, 'title', programLabel
        ? '{reference} reference is not currently loaded or indexed.'
        : 'Self-study program reference is not currently loaded or indexed.',
      programLabel ? { reference: programLabel } : {});
      if (programNumber || programTitle) setPlainText(element, programNumber || programTitle);
      else setUiText(element, 'Self-study program');
      return assignXmlId(element, node);
    }
    case 'ext-dok': {
      const referenceText = [...node.children].find((child) => xmlName(child) === 'ext-titel')
        ?.textContent.replace(/\s+/g, ' ').trim() || '';
      const groupNumber = referenceText.match(/\b(?:opr\.?\s*sk\.?|rep(?:air)?\.?\s*-?\s*gr\.?|group)\s*(\d{1,3})\b/i)?.[1];
      if (groupNumber) return repairGroupReference(node, groupNumber, referenceText);
      element = document.createElement('span');
      className = 'manual-external-reference';
      setUiAttribute(element, 'title', 'Referenced document data is not currently loaded or indexed.');
      element.dataset.referenceKind = tag;
      element.dataset.referenceLabel = referenceText;
      break;
    }
    case 'ext-slp':
      element = document.createElement('a');
      element.href = '#data-group-slp';
      element.dataset.crossGroupTarget = 'slp';
      className = 'manual-reference';
      setUiAttribute(element, 'title', 'Show current-flow diagrams for the selected vehicle');
      element.dataset.referenceKind = tag;
      element.dataset.referenceLabel = node.textContent.replace(/\s+/g, ' ').trim();
      break;
    case 'ext-igg':
      return indexedManualReference(
        node,
        'igg',
        [...node.children].find((child) => xmlName(child) === 'ext-num')?.textContent || '',
        [...node.children].find((child) => xmlName(child) === 'ext-titel')?.textContent ||
          [...node.children].find((child) => xmlName(child) === 'g')?.textContent || '',
      );
    case 'qv-kap':
    case 'qv-anker':
    case 'qv-pos':
    case 'qv-bild-titel':
    case 'qv-anm': {
      const target = node.getAttribute('ziel') || '';
      if (/^[a-z0-9_-]+$/i.test(target)) {
        element = document.createElement('a');
        element.href = `#${target}`;
        element.dataset.referenceTarget = target;
        element.dataset.referenceKind = tag;
        element.dataset.referenceId = target;
        setUiAttribute(element, 'title', 'Open referenced chapter and move to it in the manual tree');
        className = 'manual-reference';
      } else {
        element = document.createElement('span');
        className = 'manual-external-reference';
      }
      break;
    }
    case 'g':
      element = document.createElement('strong');
      className = 'manual-emphasis';
      break;
    case 'num':
      element = document.createElement('span');
      className = 'manual-technical-number';
      break;
    case 'bild-titel':
      element = document.createElement('p');
      className = 'manual-image-caption';
      break;
    case 'formel':
      element = document.createElement('div');
      className = 'manual-formula';
      break;
    default: {
      const inlineTags = new Set([
        'anker', 'baugrup', 'bez', 'bt', 'et', 'ext-des', 'ext-num', 'ext-titel', 'marke',
        'modell', 'obergrup', 'pos', 'pos-m', 'pos-num', 'rep-num', 'typ', 'wz',
      ]);
      element = document.createElement(inlineTags.has(tag) ? 'span' : 'div');
      className = `manual-xml-${tag.replace(/[^a-z0-9_-]/g, '')}`;
      if (tag === 'anker') {
        const anchorId = node.getAttribute('id') || '';
        if (/^[a-z0-9_-]+$/i.test(anchorId)) element.id = anchorId;
      }
      break;
    }
  }
  if (className) element.className = className;
  assignXmlId(element, node);
  appendXmlChildren(element, node, images);
  return element;
}

// Legacy ElsaWin 3.x repair documents (<WRKSHOPM>) use an uppercase schema
// unrelated to the <h-kap>/<handlung> one rendered above.
const legacyHeaderTags = new Set([
  'marke', 'lg', 'cartyp', 'ag', 'booktit', 'rg', 'chapter', 'section', 'enginid', 'gearid', 'gearno',
]);

function legacyFigure(name, images) {
  const figure = document.createElement('figure');
  figure.className = 'manual-figure legacy-figure';
  const image = images?.[name.toLowerCase()];
  if (image?.data && ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml'].includes(image.mimeType)) {
    const element = document.createElement('img');
    element.src = `data:${image.mimeType};base64,${image.data}`;
    setUiAttribute(element, 'alt', 'Workshop illustration {name}', { name });
    element.loading = 'lazy';
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    setUiAttribute(element, 'aria-label', 'Open {alt} in the image viewer', { alt: element.alt });
    figure.append(element);
  } else {
    const missing = document.createElement('span');
    missing.className = 'missing-illustration';
    setUiText(missing, 'Illustration unavailable: {name}', { name: name || 'unnamed' });
    figure.append(missing);
  }
  return figure;
}

function applyLegacyStyle(element, node) {
  const [slant, weight] = String(node.getAttribute('STYLE') || '').toUpperCase().split(/\s+/);
  if (slant === 'ITAL') element.classList.add('legacy-italic');
  if (weight === 'BOLD') element.classList.add('legacy-bold');
  if (weight === 'INV') element.classList.add('legacy-crossref');
}

function appendLegacyChildren(target, parent, images) {
  for (const child of parent.childNodes) {
    if (child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) {
      if (child.nodeValue) target.append(document.createTextNode(child.nodeValue));
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const rendered = renderLegacyElement(child, images);
      if (rendered) target.append(rendered);
    }
  }
}

function renderLegacyList(node, images) {
  const symbol = String(node.getAttribute('SYMBOL') || 'L').toUpperCase();
  const list = document.createElement('ul');
  list.className = `legacy-list legacy-list-${symbol.toLowerCase()}`;
  let lastItem = null;
  for (const child of node.childNodes) {
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = xmlName(child);
    if (tag === 'it') {
      lastItem = document.createElement('li');
      applyLegacyStyle(lastItem, child);
      const number = child.getAttribute('NR');
      if (number) {
        const position = document.createElement('span');
        position.className = 'legacy-position';
        position.textContent = `${number} -`;
        lastItem.append(position);
      }
      appendLegacyChildren(lastItem, child, images);
      list.append(lastItem);
    } else if (tag === 'li') {
      const nested = renderLegacyList(child, images);
      if (lastItem) lastItem.append(nested);
      else {
        const item = document.createElement('li');
        item.className = 'legacy-list-container';
        item.append(nested);
        list.append(item);
      }
    } else if (tag !== 'id') {
      const rendered = renderLegacyElement(child, images);
      if (rendered) list.append(rendered);
    }
  }
  return list;
}

function renderLegacyTable(node, images) {
  const wrapper = document.createElement('div');
  wrapper.className = 'manual-table-scroll';
  const table = document.createElement('table');
  table.className = 'manual-table legacy-table';
  const widths = String(node.getAttribute('COLW') || '').trim().split(/\s+/).map(Number).filter((value) => value > 0);
  if (widths.length) {
    const total = widths.reduce((sum, value) => sum + value, 0);
    const colgroup = document.createElement('colgroup');
    for (const width of widths) {
      const col = document.createElement('col');
      col.style.width = `${((width / total) * 100).toFixed(2)}%`;
      colgroup.append(col);
    }
    table.append(colgroup);
  }
  for (const section of node.children) {
    const sectionTag = xmlName(section);
    if (!['th', 'tb'].includes(sectionTag)) continue;
    const group = document.createElement(sectionTag === 'th' ? 'thead' : 'tbody');
    for (const rowNode of section.children) {
      if (xmlName(rowNode) !== 'tr') continue;
      const row = document.createElement('tr');
      for (const cellNode of rowNode.children) {
        if (xmlName(cellNode) !== 'td') continue;
        const cell = document.createElement(sectionTag === 'th' ? 'th' : 'td');
        const span = Number(cellNode.getAttribute('COLSPAN'));
        if (span > 1) cell.colSpan = span;
        const align = String(cellNode.getAttribute('JUST') || '').toLowerCase();
        if (['left', 'center', 'right'].includes(align)) cell.style.textAlign = align;
        appendLegacyChildren(cell, cellNode, images);
        row.append(cell);
      }
      group.append(row);
    }
    table.append(group);
  }
  wrapper.append(table);
  return wrapper;
}

function renderLegacyElement(node, images) {
  const tag = xmlName(node);
  let element;
  switch (tag) {
    case 'li':
      return renderLegacyList(node, images);
    case 'table':
      return renderLegacyTable(node, images);
    case 'image':
      return legacyFigure(node.getAttribute('NAME') || '', images);
    case 'para':
      if (!node.textContent.trim() && !node.children.length) return null;
      element = document.createElement('p');
      element.className = 'manual-paragraph legacy-paragraph';
      applyLegacyStyle(element, node);
      break;
    case 'it':
      element = document.createElement('span');
      applyLegacyStyle(element, node);
      break;
    case 'pfeil': {
      element = document.createElement('span');
      element.className = 'legacy-arrow';
      element.textContent = '→';
      setUiAttribute(element, 'title', 'See illustration');
      return element;
    }
    case 'tab':
      element = document.createElement('span');
      element.className = 'legacy-tab';
      return element;
    case 'line':
      return document.createElement('br');
    case 'frame': {
      const level = node.getAttribute('TYPE');
      element = document.createElement('aside');
      element.className = `manual-callout ${level === '2' ? 'manual-warning' : level === '3' ? 'manual-caution' : 'manual-note'}`;
      // The first line of a frame is its heading ("Warning", "Caution", ...).
      const firstBreak = [...node.childNodes].findIndex((child) => xmlName(child) === 'line');
      const heading = firstBreak > 0 ? [...node.childNodes].slice(0, firstBreak) : [];
      if (heading.length && heading.every((child) => child.nodeType === Node.TEXT_NODE)) {
        const strong = document.createElement('strong');
        strong.className = 'manual-emphasis';
        strong.textContent = heading.map((child) => child.nodeValue).join('').trim();
        element.append(strong);
        const rest = document.createElement('div');
        for (const child of [...node.childNodes].slice(firstBreak + 1)) {
          if (child.nodeType === Node.TEXT_NODE) rest.append(document.createTextNode(child.nodeValue || ''));
          else if (child.nodeType === Node.ELEMENT_NODE) {
            const rendered = renderLegacyElement(child, images);
            if (rendered) rest.append(rendered);
          }
        }
        element.append(rest);
        return element;
      }
      break;
    }
    case 'displ':
      element = document.createElement('div');
      element.className = 'legacy-display';
      break;
    case 'idref': {
      const target = node.getAttribute('DOKUMENT') || '';
      const label = node.textContent.replace(/\s+/g, ' ').trim();
      if (!/^[a-z0-9_-]+$/i.test(target)) {
        element = document.createElement('span');
        element.textContent = label;
        return element;
      }
      element = document.createElement('a');
      element.href = `#${target}`;
      element.className = 'manual-reference';
      element.dataset.referenceTarget = target;
      element.dataset.referenceKind = 'idref';
      element.dataset.referenceId = target;
      setUiAttribute(element, 'title', 'Open referenced chapter and move to it in the manual tree');
      element.textContent = label || target;
      return element;
    }
    case 'xref': {
      // Cross-manual reference; its visible text already precedes it in the paragraph.
      const group = node.getElementsByTagName('RG')[0]?.getAttribute('RG') || '';
      const chapter = node.getElementsByTagName('CHAPTER')[0]?.textContent.trim() || '';
      const book = node.getElementsByTagName('BOOKTIT')[0]?.textContent.trim() || '';
      if (!/^\d{1,3}$/.test(group)) return null;
      const link = repairGroupReference(node, group, '↗', chapter || book);
      link.classList.add('legacy-xref');
      return link;
    }
    case 'id':
    case 'forward':
      return null;
    default:
      if (legacyHeaderTags.has(tag)) return null;
      element = document.createElement('div');
      element.className = `manual-xml-${tag.replace(/[^a-z0-9_-]/g, '')}`;
  }
  appendLegacyChildren(element, node, images);
  return element;
}

function renderLegacyDocument(root, images, title) {
  const content = document.createElement('div');
  content.className = 'manual-document-content legacy-document';
  const childText = (name) => [...root.children].find((child) => xmlName(child) === name)?.textContent.trim() || '';

  const applicability = [
    childText('cartyp'),
    childText('enginid') && `Engine codes: ${childText('enginid')}`,
    childText('gearno') && `Gearbox: ${childText('gearno')}${childText('gearid') ? ` (${childText('gearid')})` : ''}`,
    !childText('gearno') && childText('gearid') && `Gearbox codes: ${childText('gearid')}`,
  ].filter(Boolean);
  if (applicability.length) {
    const header = document.createElement('header');
    header.className = 'manual-document-frontmatter legacy-applicability';
    header.textContent = applicability.join(' · ');
    content.append(header);
  }
  const section = childText('section');
  if (section && section.replace(/\s+/g, ' ').toLowerCase() !== String(title || '').replace(/\s+/g, ' ').trim().toLowerCase()) {
    const heading = document.createElement('h2');
    heading.className = 'manual-section-title';
    heading.textContent = section;
    content.append(heading);
  }

  // A step illustration (TYPE="L") sits beside the content that follows it,
  // up to the next illustration. Exploded views (TYPE="E") are full width and
  // repeated on page breaks in the source, so later copies are dropped.
  const shownExploded = new Set();
  let flow = content;
  for (const child of root.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.nodeValue.trim()) flow.append(document.createTextNode(child.nodeValue));
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    if (xmlName(child) === 'image') {
      const name = child.getAttribute('NAME') || '';
      if (String(child.getAttribute('TYPE')).toUpperCase() === 'E') {
        flow = content;
        if (shownExploded.has(name.toLowerCase())) continue;
        shownExploded.add(name.toLowerCase());
        const figure = legacyFigure(name, images);
        figure.classList.add('legacy-figure-full');
        content.append(figure);
        continue;
      }
      const block = document.createElement('section');
      block.className = 'legacy-step-block';
      block.append(legacyFigure(name, images));
      flow = document.createElement('div');
      flow.className = 'legacy-step-text';
      block.prepend(flow);
      content.append(block);
      continue;
    }
    const rendered = renderLegacyElement(child, images);
    if (rendered) flow.append(rendered);
  }
  return content;
}

function renderDocumentXml(xml, images, title) {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.querySelector('parsererror')) {
    const fallback = document.createElement('pre');
    fallback.className = 'manual-xml-fallback';
    fallback.textContent = xml;
    return fallback;
  }
  if (xmlName(parsed.documentElement) === 'wrkshopm') return renderLegacyDocument(parsed.documentElement, images, title);
  const content = document.createElement('div');
  content.className = 'manual-document-content';
  assignXmlId(content, parsed.documentElement);
  const normalizedTitle = String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const child of parsed.documentElement.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE && xmlName(child) === 'titel' &&
        child.textContent.replace(/\s+/g, ' ').trim().toLowerCase() === normalizedTitle) continue;
    if (child.nodeType === Node.TEXT_NODE && !child.nodeValue.trim()) continue;
    content.append(child.nodeType === Node.ELEMENT_NODE
      ? renderXmlElement(child, images)
      : document.createTextNode(child.nodeValue || ''));
  }
  return content;
}

function xmlSectionTitle(xml, fallback) {
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.querySelector('parsererror')) return fallback;
  const title = [...parsed.getElementsByTagName('*')].find((node) => xmlName(node) === 'titel');
  return title?.textContent.replace(/\s+/g, ' ').trim() || fallback;
}

function selectTreeDocument(item) {
  const buttons = [...elements.list.querySelectorAll('.tree-document-button')];
  const streamName = item?.xmlStream || item?.streamName || '';
  const target = buttons.find((button) => item?.documentId &&
      button.dataset.documentId === String(item.documentId) &&
      button.dataset.packageId === (item.packageId || '')) ||
    buttons.find((button) => item?.memberPath &&
      button.dataset.memberPath === item.memberPath && button.dataset.streamName === streamName &&
      button.dataset.packageId === (item.packageId || '')) ||
    (!item?.memberPath && buttons.find((button) => button.dataset.streamName === streamName));
  if (!target) return null;

  if (target.closest('li[hidden]')) {
    elements.treeFilterInput.value = '';
    applyTreeFilter();
  }

  for (const button of buttons) button.classList.toggle('selected', button === target);
  let group = target.closest('li.tree-group');
  while (group) {
    group.querySelector(':scope > details')?.setAttribute('open', '');
    group = group.parentElement?.closest('li.tree-group') || null;
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return target;
}

function renderActiveStream(targetId = '') {
  if (!activeDocument) return;
  const result = activeDocument.current;
  const isLinkedSection = result.streamName !== activeDocument.originalStreamName ||
    result.memberPath !== activeDocument.originalMemberPath;
  const currentItem = activeDocument.currentItem || activeDocument.item;
  const currentItemMatches = currentItem?.xmlStream === result.streamName &&
    (!result.memberPath || currentItem.memberPath === result.memberPath);
  const title = currentItemMatches
    ? currentItem.title
    : isLinkedSection ? xmlSectionTitle(result.xml, result.title) : result.title;
  setPlainText(elements.heading.querySelector('h1'), title);
  setUiSegments(elements.heading.querySelector('p'), currentItemMatches || !isLinkedSection
    ? [currentItemMatches ? currentItem.treePath : result.treePath]
    : [result.treePath, { key: 'Linked ElsaWin section' }], ' · ');

  const content = renderDocumentXml(result.xml || '', result.images || {}, title);
  if (result.missingImages?.length) {
    const warning = document.createElement('p');
    warning.className = 'manual-render-warning';
    setUiPluralText(warning, 'illustration could not be loaded', result.missingImages.length);
    content.prepend(warning);
  }
  replaceElementContents(elements.text, content);
  if (targetId) {
    requestAnimationFrame(() => {
      elements.text.querySelector(`#${CSS.escape(targetId)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

function navigateDocumentHistory(direction) {
  const isBack = direction === 'back';
  const destinationStack = isBack ? navigationHistory : navigationForwardHistory;
  const oppositeStack = isBack ? navigationForwardHistory : navigationHistory;
  if (!destinationStack.length) return;
  const current = captureNavigationState();
  if (current) {
    oppositeStack.push(current);
    if (oppositeStack.length > MAX_NAVIGATION_HISTORY) oppositeStack.shift();
  }
  const destination = destinationStack.pop();
  updateNavigationControls();
  setStatus(isBack ? 'Returned to previous item' : 'Moved forward to next item');
  restoreNavigationState(destination);
}

async function openDocumentReference(targetId) {
  if (!activeDocument) return;
  const source = activeDocument.current;
  const targetStream = source.referenceTargets?.[targetId];
  const localTarget = elements.text.querySelector(`#${CSS.escape(targetId)}`);
  if (targetStream === source.streamName || localTarget) {
    localTarget?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  const context = activeDocument;
  const previousNavigation = captureNavigationState();
  const openRequest = ++documentOpenRequest;
  const finishBusy = beginBusy('Opening linked manual section…');
  setStatus('Opening linked manual section…');
  try {
    const dataGroup = context.dataGroup || 'repair';
    const result = await window.elsiviewer.readIndexedManualStream(
      dataGroup,
      context.packageId,
      context.locale,
      context.selection,
      (context.currentItem || context.item).documentId,
      source.streamName,
      targetId,
    );
    if (openRequest !== documentOpenRequest || activeDocument !== context) return;
    pushNavigationSnapshot(previousNavigation, navigationTargetKey(dataGroup, {
      packageId: result.packageId,
      documentId: result.documentId,
      memberPath: result.memberPath,
      xmlStream: result.streamName,
    }));
    context.current = result;
    context.currentItem = availableDocuments.find((item) =>
      item.packageId === context.packageId && item.documentId === String(result.documentId) &&
      item.memberPath === result.memberPath) ||
      availableDocuments.find((item) => item.packageId === context.packageId && item.memberPath === result.memberPath &&
        item.xmlStream === result.streamName) || context.currentItem;
    renderActiveStream(targetId);
    selectTreeDocument(context.currentItem || result);
    updateNavigationControls();
    setStatus('Linked manual section ready');
  } catch (error) {
    if (openRequest !== documentOpenRequest || activeDocument !== context) return;
    setStatus(error.message || 'Could not open the linked manual section.', true);
  } finally {
    finishBusy();
  }
}

function openRepairGroupReference(groupNumber, groupLabel) {
  const candidates = [...elements.list.querySelectorAll('li.tree-group')]
    .filter((row) => Number(row.dataset.repairGroupNumber) === Number(groupNumber));
  if (!candidates.length) {
    setStatus('Repair group {groupNumber} is not present in the documents available for this vehicle.', true, { groupNumber });
    return;
  }

  const labelWords = new Set(foldReferenceText(groupLabel).split(' ').filter((word) => word.length > 3));
  const score = (row) => {
    const pathWords = new Set(foldReferenceText(row.dataset.groupPath).split(' '));
    return [...labelWords].reduce((total, word) => total + Number(pathWords.has(word)), 0);
  };
  const target = candidates.reduce((best, row) => score(row) > score(best) ? row : best);
  let current = target;
  while (current) {
    current.querySelector(':scope > details')?.setAttribute('open', '');
    current = current.parentElement?.closest('li.tree-group') || null;
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.add('tree-reference-target');
  window.setTimeout(() => target.classList.remove('tree-reference-target'), 1800);
  setStatus('Showing repair group {groupNumber} in the manual tree', false, { groupNumber });
}

async function openRepairReference(link) {
  const preferredPackageId = activeDocument?.current?.packageId || activeDocument?.packageId || '';
  if (activeDataGroup !== 'repair') {
    recordNavigationTransition('repair');
    activeDataGroup = 'repair';
    updateDataGroupControls();
    const result = await findDocuments();
    if (!result) return;
  }
  const targetId = link.dataset.repairDocumentTarget || '';
  const groupNumber = link.dataset.repairGroupTarget || '';
  const groupLabel = link.dataset.repairGroupLabel || link.dataset.referenceLabel || '';
  let candidates = targetId
    ? availableDocuments.filter((item) => String(item.extId || '').toLowerCase() === targetId.toLowerCase())
    : [];

  const sourcePackageId = preferredPackageId || activeDocument?.current?.packageId || activeDocument?.packageId;
  const samePackage = candidates.filter((item) => item.packageId === sourcePackageId);
  if (samePackage.length) candidates = samePackage;

  if (groupNumber && candidates.length > 1) {
    const groupMatches = candidates.filter((item) => documentGroups(item).some((label) =>
      new RegExp(`^0*${groupNumber}(?:\\D|$)`).test(label.trim()),
    ));
    if (groupMatches.length) candidates = groupMatches;
  }

  if (candidates.length > 1 && groupLabel) {
    const labelWords = [...new Set(foldReferenceText(groupLabel).split(' ').filter((word) => word.length > 3))];
    const score = (item) => {
      const itemWords = new Set(foldReferenceText(`${item.title} ${item.treePath}`).split(' '));
      return labelWords.reduce((total, word) => total + Number(itemWords.has(word)), 0);
    };
    const bestScore = Math.max(...candidates.map(score));
    if (bestScore > 0) candidates = candidates.filter((item) => score(item) === bestScore);
  }

  const uniqueCandidates = [...new Map(candidates.map((item) =>
    [`${item.packageId}\u0000${item.documentId}\u0000${item.memberPath}\u0000${item.xmlStream}`, item],
  )).values()];
  if (uniqueCandidates.length === 1) {
    openDocument(uniqueCandidates[0], null, documentRequest);
    return;
  }
  if (uniqueCandidates.length > 1) {
    if (groupNumber) openRepairGroupReference(groupNumber, groupLabel);
    setStatus('Multiple repair documents match this reference. Choose the intended entry from the tree.', true);
    return;
  }
  if (groupNumber) {
    openRepairGroupReference(groupNumber, groupLabel);
    return;
  }
  setStatus('The referenced repair document is not available for the selected vehicle.', true);
}

async function openIndexedManualReference(link) {
  const family = link.dataset.indexedManualGroup;
  if (!['igg', 'ki2'].includes(family)) return;
  const locale = elements.locale.value;
  const packageIds = packageIdsForLocale(locale);
  const selection = currentSelection();
  const selectionKey = JSON.stringify([locale, selection]);
  const sourceDocument = activeDocument;
  const sourceRequest = documentRequest;
  if (!packageIds.length || !locale || !selection.makeCode || !selection.model) {
    setStatus('Select a data language and vehicle to find data.', true);
    return;
  }

  const finishBusy = beginBusy('Resolving the indexed manual reference…');
  setStatus('Resolving the indexed manual reference…');
  try {
    const resolution = await window.elsiviewer.resolveIndexedManualReference(
      family,
      packageIds,
      locale,
      selection,
      {
        targetId: link.dataset.indexedManualTarget || '',
        referenceNumber: link.dataset.indexedManualNumber || '',
        title: link.dataset.indexedManualTitle || '',
        groupNumber: link.dataset.indexedManualGroupNumber || '',
        preferredPackageId: activeDocument?.current?.packageId || activeDocument?.packageId || '',
      },
    );
    if (selectionKey !== JSON.stringify([elements.locale.value, currentSelection()]) ||
        sourceDocument !== activeDocument || sourceRequest !== documentRequest) return;
    if (!resolution.matches.length) {
      setStatus(family === 'igg'
        ? 'The referenced information booklet is not available for the selected vehicle.'
        : 'The referenced body repair manual is not available for the selected vehicle.', true);
      return;
    }

    recordNavigationTransition(family);
    activeDataGroup = family;
    updateDataGroupControls();
    const result = await findIndexedManuals(family, {
      documents: resolution.documents,
      warnings: resolution.warnings,
    });
    if (!result) return;
    const matches = resolution.matches.map((match) => availableDocuments.find((item) =>
      item.packageId === match.packageId && item.documentId === match.documentId &&
      item.memberPath === match.memberPath && item.xmlStream === match.xmlStream)).filter(Boolean);
    if (matches.length === 1) {
      openDocument(matches[0], null, documentRequest, resolution.targetXmlId || '');
    } else if (matches.length > 1) {
      setStatus('Multiple indexed manuals match this reference. Choose the intended entry from the list.', true);
    } else {
      setStatus('The referenced manual section is not present in the indexed vehicle results.', true);
    }
  } catch (error) {
    setStatus(error.message || 'Could not resolve the indexed manual reference.', true);
  } finally {
    finishBusy();
  }
}

async function openDocument(item, selectedButton, requestId, initialTargetId = '') {
  if (requestId !== documentRequest) return;
  const previousNavigation = captureNavigationState();
  finishEmbeddedDocumentLoad();
  const openRequest = ++documentOpenRequest;
  const finishBusy = beginBusy('Opening repair document…');
  activeDocument = null;
  activeDiagram = null;
  activeTechnicalInformation = null;
  activeMaintenance = null;
  activeApos = null;
  activeSnk = null;
  updateNavigationControls();
  for (const button of elements.list.querySelectorAll('button')) button.classList.remove('selected');
  const treeButton = selectedButton || selectTreeDocument(item);
  treeButton?.classList.add('selected');
  setPlainText(elements.heading.querySelector('h1'), item.title);
  setPlainText(elements.heading.querySelector('p'), item.treePath);
  showDocumentPanelContent();
  setUiText(elements.text, 'Extracting and reading the document…');
  elements.text.classList.remove('has-slp-frame');
  try {
    const packageId = item.packageId;
    const locale = elements.locale.value;
    const dataGroup = ['repair', 'igg', 'ki2'].includes(item.dataGroup) ? item.dataGroup : activeDataGroup;
    if (!packageId) throw new Error(t('This document is not associated with a loaded data package. Find the documents again.'));
    const selection = currentSelection();
    const result = await window.elsiviewer.readIndexedManualDocument(
      dataGroup,
      packageId,
      locale,
      selection,
      item.documentId,
    );
    if (requestId !== documentRequest || openRequest !== documentOpenRequest) return;
    pushNavigationSnapshot(previousNavigation, navigationTargetKey(dataGroup, item));
    activeDocument = {
      dataGroup,
      item,
      currentItem: item,
      packageId,
      locale,
      selection,
      current: result,
      originalStreamName: result.streamName,
      originalMemberPath: result.memberPath,
    };
    updateNavigationControls();
    renderActiveStream(initialTargetId);
    setStatus('Document ready');
  } catch (error) {
    if (requestId !== documentRequest || openRequest !== documentOpenRequest) return;
    setUiText(elements.text, error.message || 'Could not open the selected document.');
    setStatus(error.message || 'Could not open the selected document.', true);
  } finally {
    finishBusy();
  }
}

elements.text.addEventListener('click', (event) => {
  const manualImage = event.target.closest?.('.manual-figure img');
  if (manualImage) {
    openImageViewer(manualImage.currentSrc || manualImage.src, manualImage.alt);
    return;
  }
  const groupReferenceLink = event.target.closest?.('a[data-cross-group-target]');
  if (groupReferenceLink) {
    event.preventDefault();
    setActiveDataGroup(groupReferenceLink.dataset.crossGroupTarget);
    return;
  }
  const indexedManualLink = event.target.closest?.('a[data-indexed-manual-group]');
  if (indexedManualLink) {
    event.preventDefault();
    openIndexedManualReference(indexedManualLink);
    return;
  }
  const repairGroupLink = event.target.closest?.('a[data-repair-group-target], a[data-repair-document-target]');
  if (repairGroupLink) {
    event.preventDefault();
    openRepairReference(repairGroupLink);
    return;
  }
  const link = event.target.closest?.('a[data-reference-target]');
  if (!link) return;
  event.preventDefault();
  openDocumentReference(link.dataset.referenceTarget);
});

elements.list.addEventListener('contextmenu', (event) => {
  const item = event.target.closest?.('.tree-document-button, .tree-group > details > summary');
  if (!item || !elements.list.contains(item)) return;
  const reference = item.dataset.copyReference || item.closest('li.tree-group')?.dataset.copyReference;
  if (!reference) return;
  event.preventDefault();
  showCopyReferenceMenu(reference, event.clientX, event.clientY);
});

elements.text.addEventListener('contextmenu', (event) => {
  const link = event.target.closest?.('a[href], area[href]');
  if (link) showDocumentLinkCopyMenu(link, event);
});

elements.text.addEventListener('keydown', (event) => {
  const manualImage = event.target.closest?.('.manual-figure img');
  if (!manualImage || !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  openImageViewer(manualImage.currentSrc || manualImage.src, manualImage.alt);
});

window.addEventListener('message', (event) => {
  if (event.data?.type === 'elsiviewer-copy-link-reference') {
    const frame = elements.text.querySelector('iframe.slp-document-frame');
    if (!frame || event.source !== frame.contentWindow) return;
    const rect = frame.getBoundingClientRect();
    const reference = documentLinkCopyReference(null, {
      documentPath: event.data.documentPath,
      linkText: event.data.linkText,
      linkTarget: event.data.linkTarget,
      resolvedTarget: event.data.resolvedTarget,
    });
    showCopyReferenceMenu(
      reference,
      rect.left + Number(event.data.x || 0),
      rect.top + Number(event.data.y || 0),
    );
    return;
  }
  if (event.data?.type === 'elsiviewer-llf-location') {
    const frame = elements.text.querySelector('iframe.llf-document-frame');
    if (!frame || event.source !== frame.contentWindow || activeDataGroup !== 'llf' || !activeLlfGuide?.current) return;
    const memberPath = String(event.data.memberPath || '').replaceAll('\\', '/').replace(/^\/+/, '');
    if (!/^docs\/www\/LLF_general\/[a-z]{2}-[a-z]{2}\/.+\.html?$/i.test(memberPath) ||
        memberPath.split('/').some((segment) => segment === '..')) return;
    const currentItem = activeLlfGuide.current.item;
    const item = availableLlfPages.find((candidate) => candidate.packageId === currentItem.packageId &&
      candidate.memberPath.toLowerCase() === memberPath.toLowerCase());
    if (!item) return;
    const fragment = String(event.data.fragment || '').replace(/^#/, '');
    const previous = captureNavigationState();
    const targetKey = navigationTargetKey('llf', item, { fragment });
    const unchanged = currentItem.packageId === item.packageId &&
      currentItem.memberPath.toLowerCase() === item.memberPath.toLowerCase() &&
      (activeLlfGuide.current.fragment || '') === fragment;
    if (!unchanged) pushNavigationSnapshot(previous, targetKey);
    const reportedTitle = String(event.data.title || '').replace(/\s+/g, ' ').trim();
    const title = reportedTitle || item.title;
    const oldDisplayTitle = item.displayTitle || item.title;
    const sourceSuffix = oldDisplayTitle.startsWith(item.title) ? oldDisplayTitle.slice(item.title.length) : '';
    item.title = title;
    item.displayTitle = `${title}${sourceSuffix}`;
    activeLlfGuide = { current: { item, fragment, title } };
    frame.title = title;
    setPlainText(elements.heading.querySelector('h1'), title);
    setPlainText(elements.heading.querySelector('p'), [item.treePath, item.sourceLabel].filter(Boolean).join(' · '));
    selectTreeDocument(item);
    const selectedTreeButton = [...elements.list.querySelectorAll('.tree-document-button')]
      .find((button) => button.dataset.packageId === item.packageId && button.dataset.memberPath === item.memberPath);
    if (selectedTreeButton) {
      setPlainText(selectedTreeButton, item.displayTitle);
      selectedTreeButton.title = item.treePath || title;
    }
    updateNavigationControls();
    return;
  }
  const frame = elements.text.querySelector('iframe.slp-document-frame');
  if (!frame || event.source !== frame.contentWindow) return;
  if (event.data?.type === 'elsiviewer-print-content-height') {
    const height = Number(event.data.height);
    if (Number.isFinite(height) && height > 0) {
      frame.dataset.printContentHeight = String(Math.ceil(height));
      if (pendingPrintHeight?.frame === frame) pendingPrintHeight.finish(Math.ceil(height));
    }
    return;
  }
  if (event.data?.type !== 'elsiviewer-image-viewer-open') return;
  const diagramTitle = activeDiagram?.current?.diagram?.title;
  openImageViewer(event.data.src, diagramTitle || event.data.alt || 'Current-flow diagram');
});

elements.imageViewerClose.addEventListener('click', closeImageViewer);
elements.imageViewerReset.addEventListener('click', resetImageViewer);
elements.imageViewerDialog.addEventListener('close', () => {
  elements.imageViewerImage.removeAttribute('src');
  elements.imageViewerImage.onload = null;
  elements.imageViewerImage.onerror = null;
  imageView.fitWidth = 0;
  imageView.fitHeight = 0;
  imageView.scale = 1;
  imageView.panX = 0;
  imageView.panY = 0;
  imageView.pointer = null;
  elements.imageViewerViewport.classList.remove('is-dragging');
});
elements.imageViewerDialog.addEventListener('click', (event) => {
  if (event.target === elements.imageViewerDialog) closeImageViewer();
});
elements.imageViewerViewport.addEventListener('wheel', (event) => {
  if (!imageView.fitWidth) return;
  event.preventDefault();
  const rect = elements.imageViewerViewport.getBoundingClientRect();
  const pointX = event.clientX - rect.left - rect.width / 2;
  const pointY = event.clientY - rect.top - rect.height / 2;
  const oldScale = imageView.scale;
  const newScale = Math.max(0.35, Math.min(16, oldScale * Math.exp(-event.deltaY * 0.0015)));
  const ratio = newScale / oldScale;
  imageView.panX = pointX - (pointX - imageView.panX) * ratio;
  imageView.panY = pointY - (pointY - imageView.panY) * ratio;
  imageView.scale = newScale;
  applyImageView();
}, { passive: false });
elements.imageViewerViewport.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !imageView.fitWidth) return;
  imageView.pointer = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    panX: imageView.panX,
    panY: imageView.panY,
  };
  elements.imageViewerViewport.setPointerCapture(event.pointerId);
  elements.imageViewerViewport.classList.add('is-dragging');
});
elements.imageViewerViewport.addEventListener('pointermove', (event) => {
  if (!imageView.pointer || imageView.pointer.id !== event.pointerId) return;
  imageView.panX = imageView.pointer.panX + event.clientX - imageView.pointer.x;
  imageView.panY = imageView.pointer.panY + event.clientY - imageView.pointer.y;
  applyImageView();
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  elements.imageViewerViewport.addEventListener(type, (event) => {
    if (imageView.pointer?.id !== event.pointerId) return;
    imageView.pointer = null;
    elements.imageViewerViewport.classList.remove('is-dragging');
  });
}
elements.imageViewerViewport.addEventListener('dblclick', (event) => {
  event.preventDefault();
  imageView.scale = imageView.scale > 1.1 ? 1 : 2.5;
  imageView.panX = 0;
  imageView.panY = 0;
  applyImageView();
});
window.addEventListener('resize', () => {
  if (elements.imageViewerDialog.open) fitImageViewer();
});

elements.openSettings.addEventListener('click', () => {
  if (!elements.settingsDialog.open) elements.settingsDialog.showModal();
});
elements.closeSettings.addEventListener('click', () => elements.settingsDialog.close());
elements.settingsDialog.addEventListener('click', (event) => {
  if (event.target === elements.settingsDialog) elements.settingsDialog.close();
});
window.elsiviewer.onDocumentLoadResult(({ requestId, ok }) => {
  const pending = pendingEmbeddedDocument;
  if (pending?.requestId !== requestId) return;
  if (!ok || pending.loaded) pending.complete(ok);
  else pending.accepted = true;
});
window.elsiviewer.onVehicleIndexBuilding(({ locale }) => {
  const language = String(locale || '');
  if (activeLanguageSettingsBusy) {
    activeLanguageSettingsBusy.update('Indexing vehicle data for {language}…', { language });
    return;
  }
  if (activeDatasetFolderBusy) {
    activeDatasetFolderBusy.update('Indexing vehicle data for {language}…', { language });
    return;
  }
  if (activeConfiguredFoldersBusy) {
    activeConfiguredFoldersBusy.update('Indexing vehicle data for {language}…', { language });
    return;
  }
  if (language.toLowerCase() !== elements.locale.value.toLowerCase()) return;
  activeVehicleOptionsBusy?.update('Indexing vehicle data for {language}…', { language: elements.locale.value });
});
elements.addDatasetFolder.addEventListener('click', addDatasetFolder);
elements.saveCacheLimit.addEventListener('click', saveCacheLimit);
elements.saveEnabledLanguages.addEventListener('click', saveEnabledLanguages);
elements.saveUiLanguage.addEventListener('click', saveUiLanguagePreference);
elements.openVehicleSelection.addEventListener('click', () => {
  if (elements.vehicleDialog.open) return;
  elements.vehicleDialog.showModal();
  const firstEnabled = [elements.locale, elements.make, elements.model]
    .find((control) => !control.disabled);
  (firstEnabled || elements.closeVehicleSelection).focus();
});
elements.closeVehicleSelection.addEventListener('click', () => elements.vehicleDialog.close());
elements.busyDialog.addEventListener('cancel', (event) => event.preventDefault());
elements.vehicleDialog.addEventListener('pointerdown', (event) => {
  if (event.target === elements.vehicleDialog) elements.vehicleDialog.close();
});
elements.navigateBack.addEventListener('click', () => navigateDocumentHistory('back'));
elements.navigateForward.addEventListener('click', () => navigateDocumentHistory('forward'));
elements.treeFilterInput.addEventListener('input', applyTreeFilter);
elements.treeExpandAll.addEventListener('click', () => setAllTreeGroupsExpanded(true));
elements.treeCollapseAll.addEventListener('click', () => setAllTreeGroupsExpanded(false));
document.addEventListener('pointerdown', (event) => {
  if (copyReferenceMenu && !copyReferenceMenu.hidden && !copyReferenceMenu.contains(event.target)) {
    closeCopyReferenceMenu();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeCopyReferenceMenu();
});
elements.printDocument.addEventListener('click', printCurrentDocument);
elements.zoomOut.addEventListener('click', () => window.elsiviewer.changeZoom('out'));
elements.zoomIn.addEventListener('click', () => window.elsiviewer.changeZoom('in'));
window.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'p') return;
  if (elements.vehicleDialog.open || elements.settingsDialog.open || elements.imageViewerDialog.open || elements.busyDialog.open) return;
  event.preventDefault();
  printCurrentDocument();
});
for (const button of document.querySelectorAll('[data-data-group]')) {
  button.addEventListener('click', () => setActiveDataGroup(button.dataset.dataGroup));
}
elements.toolbarGroupSelect.addEventListener('change', () => {
  setActiveDataGroup(elements.toolbarGroupSelect.value);
});
if (typeof ResizeObserver === 'function') {
  toolbarResizeObserver = new ResizeObserver(updateToolbarDensity);
  toolbarResizeObserver.observe(elements.toolbar);
} else {
  window.addEventListener('resize', updateToolbarDensity);
}
elements.locale.addEventListener('change', changePreferredDataLanguage);
elements.salesModelCode.addEventListener('input', () => elements.salesModelCode.setCustomValidity(''));
elements.salesModelCode.addEventListener('change', () => {
  const salesModelCode = elements.salesModelCode.value.trim().toUpperCase();
  elements.salesModelCode.value = salesModelCode;
  if (salesModelCode && !/^[A-Z0-9]{5,6}$/.test(salesModelCode)) {
    elements.salesModelCode.setCustomValidity(t('Enter a 5- or 6-character alphanumeric sales type code.'));
    elements.salesModelCode.reportValidity();
    elements.find.disabled = true;
    return;
  }
  elements.salesModelCode.setCustomValidity('');
  const selection = currentSelection();
  selection.salesModelCode = salesModelCode;
  refreshVehicleOptions(elements.salesModelCode, selection);
});
elements.salesModelCode.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  elements.salesModelCode.blur();
});
for (const select of [elements.make, elements.model, elements.year, elements.engine, elements.gearbox, elements.gearboxType, elements.drive]) {
  select.addEventListener('change', (event) => {
    if (select === elements.make || select === elements.model) {
      activeSalesModelCode = '';
      elements.salesModelCode.value = '';
    }
    refreshVehicleOptions(event.currentTarget);
  });
}
elements.find.addEventListener('click', () => {
  if (elements.vehicleDialog.open) elements.vehicleDialog.close();
  findActiveDataGroup();
});
for (const select of [elements.make, elements.model, elements.year, elements.engine, elements.gearbox, elements.gearboxType, elements.drive]) {
  addSelectFilter(select);
}
elements.recentVehicles.addEventListener('change', () => {
  const value = elements.recentVehicles.value;
  elements.recentVehicles.value = '';
  if (/^\d+$/.test(value)) openRecentVehicle(Number(value));
});
elements.forgetRecentVehicles.addEventListener('click', () => {
  saveRecentVehicles([]);
  renderRecentVehicles();
  setStatus('Recent vehicles cleared');
});
renderRecentVehicles();

window.elsiviewer.getAppVersion().then((version) => {
  const normalizedVersion = String(version || '').trim();
  if (!normalizedVersion) return;
  elements.appVersion.textContent = `v${normalizedVersion}`;
  setUiAttribute(elements.appVersion, 'title', 'Electronic Service Information Viewer version {version}', { version: normalizedVersion });
  setUiAttribute(elements.appVersion, 'aria-label', 'Electronic Service Information Viewer version {version}', { version: normalizedVersion });
}).catch(() => {});

updateDataGroupControls();
renderStartupState();
loadConfiguredDataFolders();
