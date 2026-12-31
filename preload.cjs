const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('elsiviewer', Object.freeze({
  loadConfiguredDataFolders: () => ipcRenderer.invoke('data:load-configured-folders'),
  addDataFolder: () => ipcRenderer.invoke('data:add-folder'),
  removeDataFolder: (folderPath) => ipcRenderer.invoke('data:remove-folder', folderPath),
  setPreferredDataLanguage: (language) => ipcRenderer.invoke('settings:set-preferred-data-language', language),
  setUiLanguage: (language) => ipcRenderer.invoke('settings:set-ui-language', language),
  setEnabledLanguages: (languages) => ipcRenderer.invoke('settings:set-enabled-languages', languages),
  setCacheLimitBytes: (cacheLimitBytes) => ipcRenderer.invoke('settings:set-cache-limit', cacheLimitBytes),
  onVehicleIndexBuilding: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, details) => callback(details);
    ipcRenderer.on('data:vehicle-index-building', listener);
    return () => ipcRenderer.removeListener('data:vehicle-index-building', listener);
  },
  onDocumentLoadResult: (callback) => {
    ipcRenderer.on('data:document-load-result', (_event, result) => callback(result));
  },
  getVehicleOptions: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:vehicle-options', packageIds, locale, selection),
  findRepairDocuments: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:repair-documents', packageIds, locale, selection),
  findIndexedManuals: (family, packageIds, locale, selection) =>
    ipcRenderer.invoke('data:indexed-manuals', family, packageIds, locale, selection),
  resolveIndexedManualReference: (family, packageIds, locale, selection, reference) =>
    ipcRenderer.invoke('data:resolve-indexed-manual-reference', family, packageIds, locale, selection, reference),
  findCurrentFlowDiagrams: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:current-flow-diagrams', packageIds, locale, selection),
  findTechnicalInformation: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:technical-information', packageIds, locale, selection),
  findMaintenanceTasks: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:maintenance-tasks', packageIds, locale, selection),
  findAuDocuments: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:au-documents', packageIds, locale, selection),
  findAposGroups: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:apos-groups', packageIds, locale, selection),
  readAposImage: (packageId, filename) =>
    ipcRenderer.invoke('data:apos-image', packageId, filename),
  findSnkCatalog: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:snk-catalog', packageIds, locale, selection),
  findSazPackages: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:saz-packages', packageIds, locale, selection),
  findLlfPages: (packageIds, locale, selection) =>
    ipcRenderer.invoke('data:llf-pages', packageIds, locale, selection),
  readSnkImage: (packageId, filename) =>
    ipcRenderer.invoke('data:snk-image', packageId, filename),
  saveAndOpenTechnicalAttachment: (packageId, memberPath) =>
    ipcRenderer.invoke('data:save-open-technical-attachment', packageId, memberPath),
  printPdf: (packageId, memberPath) =>
    ipcRenderer.invoke('data:print-pdf', packageId, memberPath),
  printSlpDocument: (packageId, memberPath) =>
    ipcRenderer.invoke('data:print-slp-document', packageId, memberPath),
  changeZoom: (direction) =>
    ipcRenderer.invoke('window:change-zoom', direction),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
  copyReference: (reference) =>
    ipcRenderer.invoke('clipboard:copy-reference', reference),
  readIndexedManualDocument: (dataGroup, packageId, locale, selection, documentId) =>
    ipcRenderer.invoke('data:read-repair-document', packageId, locale, selection, documentId, dataGroup),
  readIndexedManualStream: (dataGroup, packageId, locale, selection, documentId, sourceStreamName, targetId) =>
    ipcRenderer.invoke(
      'data:read-repair-stream',
      packageId,
      locale,
      selection,
      documentId,
      sourceStreamName,
      targetId,
      dataGroup,
    ),
}));
