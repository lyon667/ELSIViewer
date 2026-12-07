(() => {
  const catalogs = new Map();
  let activeLanguage = 'en';

  function normalizeLanguage(language) {
    return String(language || '').trim().replaceAll('_', '-').toLowerCase();
  }

  function register(language, nativeName, messages) {
    const code = normalizeLanguage(language);
    if (!code || !messages || typeof messages !== 'object') return;
    catalogs.set(code, { code, nativeName: String(nativeName || code), messages });
  }

  function availableLanguages() {
    return [...catalogs.values()]
      .map(({ code, nativeName }) => ({ code, nativeName }))
      .sort((left, right) => left.nativeName.localeCompare(right.nativeName));
  }

  function getCatalog(language) {
    return catalogs.get(normalizeLanguage(language))?.messages || {};
  }

  function matchLanguage(language) {
    const locale = normalizeLanguage(language);
    if (catalogs.has(locale)) return locale;
    const base = locale.split('-', 1)[0];
    if (catalogs.has(base)) return base;
    const prefix = base === 'no' ? 'nb' : base;
    return [...catalogs.keys()].find((code) => code.startsWith(`${prefix}-`));
  }

  function resolve(preference, systemLanguages = []) {
    const requested = normalizeLanguage(preference);
    if (requested && requested !== 'auto') {
      const match = matchLanguage(requested);
      if (match) return match;
    }

    for (const systemLanguage of systemLanguages) {
      const match = matchLanguage(systemLanguage);
      if (match) return match;
    }
    return catalogs.has('en') ? 'en' : catalogs.keys().next().value || 'en';
  }

  function interpolate(message, values) {
    return String(message).replace(/\{([A-Za-z0-9_]+)\}/g, (match, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
  }

  function translate(key, values = {}) {
    const source = String(key);
    const active = catalogs.get(activeLanguage)?.messages;
    const fallback = catalogs.get('en')?.messages;
    const message = active?.[source] ?? fallback?.[source] ?? source;
    return interpolate(message, values);
  }

  function translatePlural(key, count, values = {}) {
    const rules = new Intl.PluralRules(activeLanguage);
    const category = rules.select(Number(count));
    const selectedKey = `${key}.${category}`;
    const fallbackKey = `${key}.other`;
    const messages = catalogs.get(activeLanguage)?.messages || {};
    const fallback = catalogs.get('en')?.messages || {};
    const message = messages[selectedKey] ?? messages[fallbackKey] ??
      fallback[selectedKey] ?? fallback[fallbackKey] ?? selectedKey;
    const formattedCount = new Intl.NumberFormat(activeLanguage).format(Number(count));
    return interpolate(message, { ...values, count: formattedCount });
  }

  function applyToDocument(root = document) {
    for (const element of root.querySelectorAll('[data-i18n]')) {
      const values = element.dataset.i18nParams
        ? JSON.parse(element.dataset.i18nParams)
        : {};
      element.textContent = translate(element.dataset.i18n, values);
    }
    for (const element of root.querySelectorAll('[data-i18n-plural]')) {
      const values = element.dataset.i18nParams
        ? JSON.parse(element.dataset.i18nParams)
        : {};
      element.textContent = translatePlural(
        element.dataset.i18nPlural,
        Number(element.dataset.i18nCount),
        values,
      );
    }
    const translatedAttributes = {
      title: 'i18nTitle',
      'aria-label': 'i18nAriaLabel',
      placeholder: 'i18nPlaceholder',
      alt: 'i18nAlt',
    };
    for (const [attribute, dataName] of Object.entries(translatedAttributes)) {
      const selectorName = dataName.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      for (const element of root.querySelectorAll(`[data-${selectorName}]`)) {
        const paramsName = `${dataName}Params`;
        const values = element.dataset[paramsName] ? JSON.parse(element.dataset[paramsName]) : {};
        element.setAttribute(attribute, translate(element.dataset[dataName], values));
      }
      for (const element of root.querySelectorAll(`[data-${selectorName}-plural]`)) {
        const paramsName = `${dataName}Params`;
        const values = element.dataset[paramsName] ? JSON.parse(element.dataset[paramsName]) : {};
        element.setAttribute(attribute, translatePlural(
          element.dataset[`${dataName}Plural`],
          Number(element.dataset[`${dataName}Count`]),
          values,
        ));
      }
    }
  }

  function setLanguage(language) {
    const normalized = normalizeLanguage(language);
    activeLanguage = catalogs.has(normalized) ? normalized : resolve('auto');
    document.documentElement.lang = activeLanguage;
    applyToDocument();
    return activeLanguage;
  }

  window.elsiviewerI18n = Object.freeze({
    availableLanguages,
    getCatalog,
    register,
    resolve,
    setLanguage,
    t: translate,
    tp: translatePlural,
    applyToDocument,
  });
})();
