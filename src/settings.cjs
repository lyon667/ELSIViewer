const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const DEFAULT_DATA_LANGUAGE = 'en-GB';
const MAX_DATA_FOLDERS = 10;
const DEFAULT_CACHE_LIMIT_BYTES = 1024 ** 3;
const MIN_CACHE_LIMIT_BYTES = 256 * 1024 ** 2;
const MAX_CACHE_LIMIT_BYTES = 4 * 1024 ** 4;

function defaults() {
  return {
    dataFolderPaths: [],
    preferredDataLanguage: DEFAULT_DATA_LANGUAGE,
    enabledLanguages: [DEFAULT_DATA_LANGUAGE],
    uiLanguage: 'auto',
    cacheLimitBytes: DEFAULT_CACHE_LIMIT_BYTES,
  };
}

function normalizeSettings(value) {
  const dataFolderPaths = [];
  if (Array.isArray(value?.dataFolderPaths)) {
    for (const item of value.dataFolderPaths) {
      if (typeof item !== 'string' || !path.isAbsolute(item)) continue;
      const folder = path.resolve(item);
      if (!dataFolderPaths.includes(folder)) dataFolderPaths.push(folder);
      if (dataFolderPaths.length === MAX_DATA_FOLDERS) break;
    }
  }

  const language = typeof value?.preferredDataLanguage === 'string'
    ? value.preferredDataLanguage.trim()
    : '';
  let preferredDataLanguage = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language)
    ? language
    : DEFAULT_DATA_LANGUAGE;
  const enabledLanguages = [];
  const rawEnabledLanguages = Array.isArray(value?.enabledLanguages)
    ? value.enabledLanguages
    : [preferredDataLanguage];
  for (const item of rawEnabledLanguages) {
    if (typeof item !== 'string') continue;
    const candidate = item.trim();
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(candidate)) continue;
    if (!enabledLanguages.some((existing) => existing.toLowerCase() === candidate.toLowerCase())) {
      enabledLanguages.push(candidate);
    }
  }
  if (!enabledLanguages.length) enabledLanguages.push(preferredDataLanguage);
  if (!enabledLanguages.some((item) => item.toLowerCase() === preferredDataLanguage.toLowerCase())) {
    preferredDataLanguage = enabledLanguages[0];
  }
  const rawUiLanguage = typeof value?.uiLanguage === 'string' ? value.uiLanguage.trim() : 'auto';
  const uiLanguage = rawUiLanguage.toLowerCase() === 'auto' ||
    /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(rawUiLanguage)
    ? rawUiLanguage.toLowerCase()
    : 'auto';
  const rawCacheLimit = Number(value?.cacheLimitBytes);
  const cacheLimitBytes = Number.isSafeInteger(rawCacheLimit) &&
    rawCacheLimit >= MIN_CACHE_LIMIT_BYTES && rawCacheLimit <= MAX_CACHE_LIMIT_BYTES
    ? rawCacheLimit
    : DEFAULT_CACHE_LIMIT_BYTES;

  return {
    dataFolderPaths,
    preferredDataLanguage,
    enabledLanguages,
    uiLanguage,
    cacheLimitBytes,
  };
}

class SettingsStore {
  constructor(settingsPath) {
    this.settingsPath = settingsPath;
    this.writeQueue = Promise.resolve();
  }

  async load() {
    try {
      const contents = await fs.readFile(this.settingsPath, 'utf8');
      return normalizeSettings(JSON.parse(contents));
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return defaults();
    }
  }

  async persist(settings) {
    const directory = path.dirname(this.settingsPath);
    await fs.mkdir(directory, { recursive: true });
    const temporaryPath = `${this.settingsPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await fs.rename(temporaryPath, this.settingsPath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true });
      throw error;
    }
  }

  update(transform) {
    const pending = this.writeQueue.then(async () => {
      const current = await this.load();
      const next = normalizeSettings(transform(current));
      await this.persist(next);
      return next;
    });
    this.writeQueue = pending.catch(() => undefined);
    return pending;
  }

  addDataFolder(folderPath) {
    if (typeof folderPath !== 'string' || !folderPath.trim()) {
      throw new Error('A valid data folder path is required.');
    }
    const folder = path.resolve(folderPath);
    return this.update((current) => {
      if (current.dataFolderPaths.includes(folder)) return current;
      if (current.dataFolderPaths.length >= MAX_DATA_FOLDERS) {
        throw new Error(`You can add up to ${MAX_DATA_FOLDERS} data folders.`);
      }
      return { ...current, dataFolderPaths: [...current.dataFolderPaths, folder] };
    });
  }

  removeDataFolder(folderPath) {
    const folder = path.resolve(String(folderPath || ''));
    return this.update((current) => ({
      ...current,
      dataFolderPaths: current.dataFolderPaths.filter((item) => item !== folder),
    }));
  }

  setPreferredDataLanguage(language) {
    const preferredDataLanguage = String(language || '').trim();
    if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(preferredDataLanguage)) {
      throw new Error('The selected language code is invalid.');
    }
    return this.update((current) => ({
      ...current,
      preferredDataLanguage,
      enabledLanguages: current.enabledLanguages.some((item) => item.toLowerCase() === preferredDataLanguage.toLowerCase())
        ? current.enabledLanguages
        : [...current.enabledLanguages, preferredDataLanguage],
    }));
  }

  setEnabledLanguages(languages, availableLanguages) {
    if (!Array.isArray(languages)) throw new Error('Choose at least one enabled language.');
    const enabledLanguages = [];
    for (const item of languages) {
      const language = typeof item === 'string' ? item.trim() : '';
      if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language)) continue;
      if (!enabledLanguages.some((existing) => existing.toLowerCase() === language.toLowerCase())) {
        enabledLanguages.push(language);
      }
    }
    if (!enabledLanguages.length) throw new Error('Choose at least one enabled language.');
    const available = new Set(availableLanguages.map((language) => language.toLowerCase()));
    return this.update((current) => {
      // Settings only lists languages from datasets that are currently reachable.
      const unavailable = current.enabledLanguages.filter((language) => !available.has(language.toLowerCase()));
      return { ...current, enabledLanguages: [...enabledLanguages, ...unavailable] };
    });
  }

  setUiLanguage(language) {
    const uiLanguage = String(language || '').trim().toLowerCase();
    if (uiLanguage !== 'auto' && !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(uiLanguage)) {
      throw new Error('The selected interface language is not supported yet.');
    }
    return this.update((current) => ({ ...current, uiLanguage }));
  }

  setCacheLimitBytes(cacheLimitBytes) {
    const limit = Number(cacheLimitBytes);
    if (!Number.isSafeInteger(limit) || limit < MIN_CACHE_LIMIT_BYTES || limit > MAX_CACHE_LIMIT_BYTES) {
      throw new Error('The cache limit must be between 0.25 and 4096 GiB.');
    }
    return this.update((current) => ({ ...current, cacheLimitBytes: limit }));
  }
}

module.exports = {
  SettingsStore,
  DEFAULT_CACHE_LIMIT_BYTES,
  MIN_CACHE_LIMIT_BYTES,
  MAX_CACHE_LIMIT_BYTES,
};
