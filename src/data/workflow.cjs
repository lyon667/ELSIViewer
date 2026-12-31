const CFB = require('@stackline/cfb');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { AccessDatabase, normalizeName } = require('./access.cjs');
const { decodeHtml } = require('./html.cjs');

const VEHICLE_INDEX_VERSION = 4;

const FIELD_ALIASES = {
  marke: ['make', 'makecode', 'brand', 'brandcode', 'manufacturer', 'manufacturercode'],
  modelljahrnumerisch: ['modelyear', 'modelyearnumeric', 'year'],
  fahrzeugklasse: ['vehicletype', 'vehicletypecode', 'vehicleclass', 'vtyp'],
  vtyp: ['fahrzeugklasse', 'vehicletype', 'vehicletypecode', 'vehicleclass'],
  karosserie: ['body', 'bodytype'],
  ausstattung: ['trim', 'equipment'],
  aggregat: ['powerunit', 'aggregate'],
  mkb: ['enginecode', 'engine'],
  gkb: ['gearboxcode', 'transmissioncode', 'gearbox'],
  gtyp: ['gearboxtype', 'transmissiontype'],
  akb: ['finaldrivecode', 'finaldrive'],
  bezeichnung: ['designation', 'description', 'modelname'],
  sprachkennzeichen: ['language', 'locale', 'languagecode', 'spk'],
  name: ['filename', 'documentname'],
  dokumentid: ['documentid', 'docid'],
  parentdokumentid: ['parentdocumentid', 'parentid'],
  mjvon: ['yearfrom', 'modelyearfrom'],
  mjbis: ['yearto', 'modelyearto'],
};

const bodyModelIndexes = new WeakMap();
const repairMakeIndexes = new WeakMap();
const aposDatabaseIndexes = new WeakMap();
const passPositionIndexes = new WeakMap();
const snkDatabaseIndexes = new WeakMap();
const auDatabaseIndexes = new WeakMap();
const sazDatabaseIndexes = new WeakMap();
const sazWorkPositionIndexes = new WeakMap();

function code(value) {
  if (value === null || value === undefined) return null;
  const result = String(value).trim();
  return result || null;
}

function field(row, ...names) {
  const values = new Map(Object.entries(row).map(([key, value]) => [normalizeName(key), value]));
  for (const name of names) {
    const normalized = normalizeName(name);
    const candidates = [normalized, ...(FIELD_ALIASES[normalized] || []).map(normalizeName)];
    for (const candidate of candidates) {
      if (values.has(candidate)) return values.get(candidate);
    }
  }
  return null;
}

function hasField(row, ...names) {
  const columns = new Set(Object.keys(row).map(normalizeName));
  return names.some((name) => {
    const normalized = normalizeName(name);
    return columns.has(normalized) || (FIELD_ALIASES[normalized] || []).some((alias) => columns.has(normalizeName(alias)));
  });
}

function repairMakeCodes(database) {
  if (repairMakeIndexes.has(database)) return repairMakeIndexes.get(database);
  const applications = database.rows('wi_dokument_fzg');
  let result = null;
  if (applications.length && hasField(applications[0], 'marke')) {
    const codes = new Set(applications
      .map((row) => code(field(row, 'marke')))
      .filter((makeCode) => makeCode && !wildcard(makeCode)));
    if (codes.size) result = codes;
  }
  repairMakeIndexes.set(database, result);
  return result;
}

function option(codeValue, labelValue = codeValue) {
  return { code: codeValue, label: labelValue };
}

function mergeOptionLists(lists, identity) {
  const merged = new Map();
  for (const item of lists.flat()) {
    const key = identity(item);
    if (!key) continue;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        ...item,
        ...(Array.isArray(item.vehicleTypes) ? { vehicleTypes: [...item.vehicleTypes] } : {}),
        ...(Array.isArray(item.salesTypeCodes) ? { salesTypeCodes: [...item.salesTypeCodes] } : {}),
      });
      continue;
    }
    if (existing.label === existing.code && item.label && item.label !== item.code) existing.label = item.label;
    if (Array.isArray(item.vehicleTypes)) {
      existing.vehicleTypes = [...new Set([...existing.vehicleTypes, ...item.vehicleTypes])].sort();
    }
    if (Array.isArray(item.salesTypeCodes)) {
      existing.salesTypeCodes = [...new Set([...(existing.salesTypeCodes || []), ...item.salesTypeCodes])].sort();
    }
  }
  return [...merged.values()].sort((left, right) =>
    String(left.label || left.code || left).localeCompare(String(right.label || right.code || right)),
  );
}

function mergeStringLists(lists) {
  return [...new Set(lists.flat().map((value) => String(value)).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right));
}

function disambiguateSources(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item).toLocaleLowerCase();
    const group = groups.get(key) || [];
    group.push(item);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const labelCounts = new Map();
    for (const item of group) {
      labelCounts.set(item.sourceLabel, (labelCounts.get(item.sourceLabel) || 0) + 1);
    }
    for (const item of group) {
      const label = labelCounts.get(item.sourceLabel) > 1 && item.sourceFolderPath
        ? `${item.sourceLabel} (${item.sourceFolderPath})`
        : item.sourceLabel;
      item.displayTitle = group.length > 1 ? `${item.title} — ${label}` : item.title;
    }
  }
  return items;
}

function bodyModelIndex(database) {
  if (bodyModelIndexes.has(database)) return bodyModelIndexes.get(database);
  const index = new Map();
  for (const row of database.rows('KAROSSERIEFORM')) {
    const keyParts = [
      field(row, 'Marke', 'make'),
      field(row, 'Modelljahr_numerisch', 'model year', 'year'),
      field(row, 'Fahrzeugklasse', 'vehicle type', 'vehicle class', 'vtyp'),
      field(row, 'Karosserie', 'body'),
    ].map(code);
    const label = code(field(row, 'Bezeichnung', 'designation', 'model'));
    if (keyParts.some((part) => !part) || !label) continue;
    index.set(keyParts.map((part) => part.toLowerCase()).join('\u0000'), label);
  }
  bodyModelIndexes.set(database, index);
  return index;
}

function vehicleSalesTypeCode(row) {
  const vehicleType = code(field(row, 'Fahrzeugklasse', 'vtyp', 'vehicle type'));
  if (!vehicleType) return null;
  const body = code(field(row, 'Karosserie', 'body'));
  if (body && /^\d+$/.test(body) && !vehicleType.toUpperCase().endsWith(body)) {
    return `${vehicleType}${body}`;
  }
  return vehicleType;
}

function vehicleSalesModelCode(row) {
  const salesType = vehicleSalesTypeCode(row);
  const equipment = code(field(row, 'Ausstattung', 'trim', 'equipment'));
  const aggregate = code(field(row, 'Aggregat', 'aggregate'));
  if (!salesType || !equipment || !aggregate) return null;
  const value = `${salesType}${equipment}${aggregate}`.toUpperCase();
  return /^[A-Z0-9]{5,6}$/.test(value) ? value : null;
}

function selectedVehicleTypeCodes(selection) {
  const vehicleTypes = Array.isArray(selection.vehicleTypes) && selection.vehicleTypes.length
    ? selection.vehicleTypes
    : selection.vehicleType ? [selection.vehicleType] : [];
  const values = [...vehicleTypes, selection.salesModelCode]
    .map((value) => code(value))
    .filter(Boolean);
  return [...new Map(values.map((value) => [value.toLowerCase(), value])).values()];
}

function modelOptionLabel(model) {
  const salesTypes = [...new Set((model.salesTypeCodes || []).filter(Boolean))].sort();
  return salesTypes.length
    ? `${model.designation} (${salesTypes.join(', ')})`
    : model.designation;
}

function salesModelIdentity(database, row) {
  const makeCode = code(field(row, 'Marke', 'make'));
  const modelYear = code(field(row, 'Modelljahr_numerisch', 'model year', 'year'));
  const vehicleType = code(field(row, 'Fahrzeugklasse', 'vtyp', 'vehicle type'));
  const body = code(field(row, 'Karosserie', 'body'));
  const salesTypeCode = vehicleSalesTypeCode(row);
  const keyParts = [makeCode, modelYear, vehicleType, body];
  const bodyLabel = keyParts.every(Boolean)
    ? bodyModelIndex(database).get(keyParts.map((part) => part.toLowerCase()).join('\u0000'))
    : null;

  if (bodyLabel) {
    return {
      key: `body:${bodyLabel.toLowerCase()}|${vehicleType?.toLowerCase() || ''}`,
      designation: bodyLabel,
      vehicleType,
      salesTypeCode,
    };
  }

  const designation = code(field(row, 'Bezeichnung', 'designation', 'model'));
  if (!designation) return null;
  return {
    key: `sales:${designation.toLowerCase()}|${vehicleType?.toLowerCase() || ''}`,
    designation,
    vehicleType,
    salesTypeCode,
  };
}

function databaseMakeCodes(database) {
  return new Set(database.rows('VERKAUFSMODELL')
    .map((row) => code(field(row, 'Marke', 'make')))
    .filter(Boolean));
}

function makeOptions(database, locale, supportedMakeCodes = null) {
  const supported = supportedMakeCodes
    ? new Set([...supportedMakeCodes].map((makeCode) => makeCode.toLowerCase()))
    : null;
  const availableCodes = new Set([...databaseMakeCodes(database)]
    .filter((makeCode) => !supported || supported.has(makeCode.toLowerCase())));
  const labelRows = database.rows('MARKE');
  const localeMatches = labelRows.filter(
    (row) => String(field(row, 'Sprachkennzeichen', 'language') || '').trim().toLowerCase() === locale.toLowerCase(),
  );
  const labels = new Map();
  for (const row of localeMatches.length ? localeMatches : labelRows) {
    const makeCode = code(field(row, 'Marke', 'make'));
    const makeName = code(field(row, 'Bezeichnung', 'designation', 'name'));
    if (makeCode && makeName && !labels.has(makeCode)) labels.set(makeCode, makeName);
  }
  return [...availableCodes]
    .map((value) => option(value, labels.get(value) || value))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function description(database, table, keyField, selectedCode) {
  if (!selectedCode) return null;
  for (const row of database.rows(table)) {
    if ((code(field(row, keyField)) || '').toLowerCase() !== selectedCode.toLowerCase()) continue;
    return code(field(row, 'Bezeichnung', 'designation', 'name'));
  }
  return null;
}

function tableDescriptionPairs(database, table, keyField) {
  const pairs = new Map();
  for (const row of database.rows(table)) {
    const value = code(field(row, keyField));
    if (!value || pairs.has(value.toLowerCase())) continue;
    pairs.set(value.toLowerCase(), code(field(row, 'Bezeichnung', 'designation', 'name')));
  }
  return [...pairs].map(([value, label]) => [value, label]);
}

function buildVehicleCatalog(database, locale, supportedMakeCodes) {
  const makes = makeOptions(database, locale, supportedMakeCodes);
  const aggregateRows = database.rows('AGGREGAT');
  const aggregateColumns = new Set(Object.keys(aggregateRows[0] || {}).map(normalizeName));
  const keyFields = ['Marke', 'Modelljahr_numerisch', 'Fahrzeugklasse', 'Karosserie', 'Ausstattung', 'Aggregat'];
  const aggregateIndexes = new Map();
  const variants = [];
  const variantIds = new Map();
  const sales = [];
  const models = new Map();

  const getAggregateIndex = (common) => {
    const indexKey = common.join('|');
    if (aggregateIndexes.has(indexKey)) return aggregateIndexes.get(indexKey);
    const index = new Map();
    for (const row of aggregateRows) {
      const key = common.map((name) => code(field(row, name)) || '').join('\u0000');
      const matches = index.get(key) || [];
      matches.push(row);
      index.set(key, matches);
    }
    aggregateIndexes.set(indexKey, index);
    return index;
  };

  for (const row of database.rows('VERKAUFSMODELL')) {
    const makeCode = code(field(row, 'Marke', 'make'));
    const model = salesModelIdentity(database, row);
    if (!makeCode || !model) continue;
    const modelId = `${makeCode}\u0000${model.key}`;
    let modelEntry = models.get(modelId);
    if (!modelEntry) {
      modelEntry = {
        makeCode,
        key: model.key,
        designation: model.designation,
        label: modelOptionLabel(model),
        vehicleTypes: new Set(),
        salesTypeCodes: new Set(),
      };
      models.set(modelId, modelEntry);
    }
    if (model.vehicleType) modelEntry.vehicleTypes.add(model.vehicleType);
    if (model.salesTypeCode) modelEntry.salesTypeCodes.add(model.salesTypeCode);

    const common = keyFields.filter((name) =>
      aggregateColumns.has(normalizeName(name)) && field(row, name) !== null);
    const aggregateIndex = common.length ? getAggregateIndex(common) : new Map();
    const joinKey = common.map((name) => code(field(row, name)) || '').join('\u0000');
    const matchingAggregates = aggregateIndex.get(joinKey) || [];
    const saleVariantIds = [];
    const saleVariantSet = new Set();
    for (const aggregate of matchingAggregates) {
      const values = ['MKB', 'GKB', 'AKB'].map((name) => code(field(aggregate, name)) || '');
      const signature = values.join('\u0000');
      let variantId = variantIds.get(signature);
      if (variantId === undefined) {
        variantId = variants.length;
        variantIds.set(signature, variantId);
        variants.push({ MKB: values[0], GKB: values[1], AKB: values[2] });
      }
      if (!saleVariantSet.has(variantId)) {
        saleVariantSet.add(variantId);
        saleVariantIds.push(variantId);
      }
    }
    sales.push({
      makeCode,
      modelKey: model.key,
      modelVehicleType: model.vehicleType,
      modelYear: code(field(row, 'Modelljahr_numerisch', 'model year', 'year')),
      vehicleType: code(field(row, 'Fahrzeugklasse', 'vtyp', 'vehicle type')),
      modelSalesTypeCode: model.salesTypeCode,
      salesModelCode: vehicleSalesModelCode(row),
      body: code(field(row, 'Karosserie', 'body')),
      variantIds: saleVariantIds,
    });
  }

  const gearboxTypeValues = new Map();
  for (const row of database.rows('VK_GTYP')) {
    const makeCode = code(field(row, 'Marke', 'make'));
    const gearboxCode = code(field(row, 'GKB'));
    const value = code(field(row, 'GETRIEBENUMMER', 'gtyp'));
    if (!makeCode || !gearboxCode || !value) continue;
    const key = `${makeCode.toLowerCase()}\u0000${gearboxCode.toLowerCase()}`;
    const values = gearboxTypeValues.get(key) || new Set();
    values.add(value);
    gearboxTypeValues.set(key, values);
  }

  const notes = [];
  for (const [table, label] of [
    ['AGGREGAT', 'vehicle variant'],
    ['MOTOR', 'engine descriptions'],
    ['GETRIEBE', 'gearbox descriptions'],
    ['ACHSANTRIEB', 'final-drive descriptions'],
    ['VK_GTYP', 'gearbox type/number'],
  ]) {
    if (!database.hasTable(table)) notes.push(`ELFI table ${table} is not present; ${label} choices may be limited.`);
  }

  return {
    makes,
    models: [...models.values()].map((item) => {
      const result = {
        ...item,
        vehicleTypes: [...item.vehicleTypes].sort(),
        salesTypeCodes: [...item.salesTypeCodes].sort(),
      };
      result.label = modelOptionLabel(result);
      return result;
    }),
    sales,
    variants,
    descriptions: {
      MKB: tableDescriptionPairs(database, 'MOTOR', 'MKB'),
      GKB: tableDescriptionPairs(database, 'GETRIEBE', 'GKB'),
      AKB: tableDescriptionPairs(database, 'ACHSANTRIEB', 'AKB'),
    },
    gearboxTypes: [...gearboxTypeValues].map(([key, values]) =>
      [key, [...values].sort((left, right) => left.localeCompare(right))]),
    supportedMakeCodes: supportedMakeCodes === null ? null : [...supportedMakeCodes],
    notes,
  };
}

function vehicleVariantOptions(records, fieldName) {
  const codesByCatalog = new Map();
  for (const { catalog, variants } of records) {
    if (!codesByCatalog.has(catalog)) codesByCatalog.set(catalog, new Set());
    const codes = codesByCatalog.get(catalog);
    for (const variant of variants) {
      if (variant[fieldName]) codes.add(variant[fieldName]);
    }
  }
  return mergeOptionLists([...codesByCatalog].map(([catalog, codes]) => {
    const labels = new Map(catalog.descriptions[fieldName]);
    return [...codes].map((value) => option(value, labels.get(value.toLowerCase()) || value));
  }), (item) => item.code.toLowerCase());
}

function filterVehicleVariants(records, fieldName, selectedCode) {
  if (!selectedCode) return records;
  const requested = selectedCode.toLowerCase();
  return records.flatMap((record) => {
    const variants = record.variants.filter((variant) => variant[fieldName].toLowerCase() === requested);
    return variants.length ? [{ ...record, variants }] : [];
  });
}

function vehicleOptionsFromCatalogs(catalogs, makeCode, selected) {
  const makeKey = makeCode.toLowerCase();
  const allModels = mergeOptionLists(catalogs.map((catalog) => catalog.models.filter((item) =>
    item.makeCode.toLowerCase() === makeKey)), (item) => item.key.toLowerCase())
    .map((item) => ({ ...item, label: modelOptionLabel(item) }))
    .sort((left, right) => left.label.localeCompare(right.label));
  const salesModelCodeAvailable = catalogs.some((catalog) => catalog.sales.some((sale) =>
    sale.makeCode.toLowerCase() === makeKey && Boolean(sale.salesModelCode)));
  const requestedSalesModelCode = String(selected.salesModelCode || '').trim().toUpperCase();
  const matchingSales = requestedSalesModelCode ? catalogs.flatMap((catalog) => catalog.sales
    .filter((sale) => sale.makeCode.toLowerCase() === makeKey &&
      sale.salesModelCode?.toUpperCase() === requestedSalesModelCode)
    .map((sale) => ({ catalog, sale }))) : [];
  const matchingModelKeys = new Set(matchingSales.map(({ sale }) => sale.modelKey.toLowerCase()));
  const models = requestedSalesModelCode
    ? allModels.filter((item) => matchingModelKeys.has(item.key.toLowerCase()))
    : allModels;
  const selectedModelKey = String(selected.modelKey || '').toLowerCase();
  const model = requestedSalesModelCode
    ? models.find((item) => item.key.toLowerCase() === selectedModelKey) || models[0] || null
    : models.find((item) => item.key.toLowerCase() === selectedModelKey) ||
      models.find((item) => item.designation.toLowerCase() === String(selected.model || '').toLowerCase() &&
        (!selected.vehicleType || item.vehicleTypes.includes(selected.vehicleType)));
  const modelKey = model?.key.toLowerCase();
  const sales = requestedSalesModelCode
    ? matchingSales
    : model ? catalogs.flatMap((catalog) => catalog.sales
      .filter((sale) => sale.makeCode.toLowerCase() === makeKey && sale.modelKey.toLowerCase() === modelKey)
      .map((sale) => ({ catalog, sale }))) : [];
  const salesModelCodeMatched = Boolean(requestedSalesModelCode && matchingSales.length);
  const years = mergeStringLists([sales.map(({ sale }) => sale.modelYear).filter(Boolean)]);
  const modelYear = years.includes(String(selected.modelYear || '')) ? String(selected.modelYear) : '';

  // Resolve each selection across all catalogs before narrowing the rows for the next field.
  const yearRecords = sales.filter(({ sale }) => !modelYear || sale.modelYear === modelYear)
    .map(({ catalog, sale }) => ({
      catalog,
      sale,
      variants: sale.variantIds.map((id) => catalog.variants[id]).filter(Boolean),
    }));
  const selectedOption = (options, value) => {
    const requested = String(value || '').toLowerCase();
    return options.find((item) => item.code.toLowerCase() === requested)?.code || '';
  };
  const engines = vehicleVariantOptions(yearRecords, 'MKB');
  const engineCode = selectedOption(engines, selected.engineCode);
  const engineRecords = filterVehicleVariants(yearRecords, 'MKB', engineCode);
  const gearboxes = vehicleVariantOptions(engineRecords, 'GKB');
  const gearboxCode = selectedOption(gearboxes, selected.gearboxCode);
  const gearboxRecords = filterVehicleVariants(engineRecords, 'GKB', gearboxCode);

  const typesByCatalog = new Map();
  if (gearboxCode) {
    const key = `${makeKey}\u0000${gearboxCode.toLowerCase()}`;
    for (const { catalog } of gearboxRecords) {
      if (!typesByCatalog.has(catalog)) {
        typesByCatalog.set(catalog, new Map(catalog.gearboxTypes).get(key) || []);
      }
    }
  }
  const gearboxTypes = mergeStringLists([...typesByCatalog.values()]);
  const requestedType = String(selected.gearboxType || '').toLowerCase();
  const gearboxType = gearboxTypes.find((item) => item.toLowerCase() === requestedType) || '';
  const driveRecords = gearboxType ? gearboxRecords.filter(({ catalog }) =>
    typesByCatalog.get(catalog).some((item) => item.toLowerCase() === requestedType)) : gearboxRecords;
  const finalDrives = vehicleVariantOptions(driveRecords, 'AKB');
  const finalDriveCode = selectedOption(finalDrives, selected.finalDriveCode);
  const matchingRecords = filterVehicleVariants(driveRecords, 'AKB', finalDriveCode);
  const types = new Set();
  for (const { sale } of matchingRecords) {
    if (!sale.vehicleType) continue;
    types.add(sale.vehicleType);
    if (sale.body && /^\d+$/.test(sale.body) && !sale.vehicleType.toUpperCase().endsWith(sale.body)) {
      types.add(`${sale.vehicleType}${sale.body}`);
    }
  }
  const vehicleTypes = [...types].sort();

  return {
    models,
    years,
    engines,
    gearboxes,
    gearboxTypes,
    finalDrives,
    salesModelCodeAvailable,
    salesModelCodeInput: requestedSalesModelCode,
    salesModelCodeNotFound: Boolean(requestedSalesModelCode && !salesModelCodeMatched),
    selection: {
      makeCode,
      model: model?.designation || '',
      modelKey: model?.key || '',
      salesModelCode: salesModelCodeMatched ? requestedSalesModelCode : '',
      vehicleType: vehicleTypes.length === 1 ? vehicleTypes[0] : '',
      vehicleTypes,
      modelYear,
      engineCode,
      gearboxCode,
      gearboxType,
      finalDriveCode,
    },
  };
}

function wildcard(value) {
  return ['', '%', '*', '***', '-', '---', 'all'].includes((code(value) || '').toLowerCase());
}

function matchesCode(candidate, selected) {
  if (!selected || wildcard(candidate)) return true;
  const value = (code(candidate) || '').toLowerCase();
  const requested = String(selected).toLowerCase();
  if (!/[%*_]/.test(value)) return value === requested;
  const escaped = value.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(requested);
}

function matchesYear(row, selectedYear) {
  if (!selectedYear || !/^\d+$/.test(selectedYear)) return true;
  const year = Number(selectedYear);
  const start = code(field(row, 'modjahr_von', 'mj_von', 'year from', 'modelljahr von'));
  const end = code(field(row, 'modjahr_bis', 'mj_bis', 'year to', 'modelljahr bis'));
  if (start && /^\d+$/.test(start) && year < Number(start)) return false;
  if (end && /^\d+$/.test(end) && year > Number(end)) return false;
  return true;
}

function matchesVehicleTypeMask(candidateValue, selectedTypes) {
  if (!selectedTypes.length) return true;
  const candidate = code(candidateValue) || '';
  if (wildcard(candidate)) return true;
  const escaped = candidate.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '.*').replace(/_/g, '.');
  if (/[%*_]/.test(candidate)) {
    const pattern = new RegExp(`^${escaped}$`, 'i');
    return selectedTypes.some((value) => pattern.test(value));
  }
  const normalized = candidate.toLowerCase();
  return selectedTypes.some((value) => {
    const selected = value.toLowerCase();
    return normalized === selected || normalized.startsWith(selected) || selected.startsWith(normalized);
  });
}

function auDatabaseIndex(database) {
  if (auDatabaseIndexes.has(database)) return auDatabaseIndexes.get(database);
  const applications = new Map();
  for (const row of database.rows('au_fzg')) {
    const documentId = code(field(row, 'dokument_id'));
    if (!documentId) continue;
    const rows = applications.get(documentId) || [];
    rows.push(row);
    applications.set(documentId, rows);
  }
  const index = {
    documents: database.rows('au_dokument'),
    applications,
    hasApplicability: database.hasTable('au_fzg'),
    hasPrExclusions: database.rows('au_prnr_ausschluss').length > 0,
  };
  auDatabaseIndexes.set(database, index);
  return index;
}

function auCodeMatches(candidate, selected) {
  const normalized = code(candidate);
  if (normalized === '"' || normalized === "'") return true;
  return matchesWildcardCode(normalized, selected);
}

function auApplicabilityMatches(row, selection, selectedTypes) {
  if (!matchesVehicleTypeMask(field(row, 'fzgklasse', 'fahrzeugklasse', 'vtyp'), selectedTypes)) return false;
  const body = code(field(row, 'karosserie', 'body'));
  if (body && !wildcard(body) && selectedTypes.length &&
      !selectedTypes.some((vehicleType) => vehicleType.toLowerCase().endsWith(body.toLowerCase()))) return false;
  if (!matchesYear(row, String(selection.modelYear || ''))) return false;
  if (!auCodeMatches(field(row, 'gkb', 'gearboxcode'), selection.gearboxCode)) return false;
  if (!auCodeMatches(field(row, 'gtyp', 'gearboxtype'), selection.gearboxType)) return false;
  return true;
}

function applicableAuDocuments(database, locale, selection, archive) {
  const warnings = [];
  if (!database.hasTable('au_dokument')) {
    return { documents: [], warnings: ['AU database is missing table(s): au_dokument.'] };
  }
  const index = auDatabaseIndex(database);
  if (!index.hasApplicability) {
    warnings.push('The AU database has no vehicle-applicability table; results may include other vehicle types.');
  }

  const selectedTypes = selectedVehicleTypeCodes(selection).map((value) => String(value).trim()).filter(Boolean);
  if (!selectedTypes.length) warnings.push('The selected vehicle has no type code for AU matching; results may be broader.');

  const makeCode = String(selection.makeCode || archive.brandCode || '').toLowerCase();
  const localeKey = String(locale || '').toLowerCase();
  const engineCode = String(selection.engineCode || '').trim();
  const documents = [];
  const seen = new Set();
  let unresolvedPrApplicability = false;
  let unresolvedChassisApplicability = false;

  for (const row of index.documents) {
    const rowMake = code(field(row, 'marke', 'make'));
    const mkb = code(field(row, 'mkb', 'enginecode'));
    const rowLocale = code(field(row, 'spk', 'language'));
    const filename = code(field(row, 'filename', 'name'));
    if (!filename || !/^[^/\\]+\.html?$/i.test(filename)) continue;
    if (rowMake && rowMake.toLowerCase() !== makeCode) continue;
    if (rowLocale && rowLocale.toLowerCase() !== localeKey) continue;
    if (engineCode && !auCodeMatches(mkb, engineCode)) continue;

    const documentId = code(field(row, 'dokument_id'));
    const applicabilityRows = index.applications.get(documentId) || [];
    if (index.hasApplicability && !applicabilityRows.length) continue;
    const matchingRows = index.hasApplicability
      ? applicabilityRows.filter((candidate) => auApplicabilityMatches(candidate, selection, selectedTypes))
      : [{}];
    if (!matchingRows.length) continue;

    const prCodes = new Set();
    let chassisConstrained = false;
    for (const applicability of matchingRows) {
      const prCode = code(field(applicability, 'prnr'));
      if (prCode && !wildcard(prCode) && !/^%+$/.test(prCode)) {
        prCodes.add(prCode);
        unresolvedPrApplicability = true;
      }
      const chassisBasis = code(field(applicability, 'fgnr_basis'));
      const chassisFrom = Number(field(applicability, 'fgnr_nr_von'));
      const chassisTo = Number(field(applicability, 'fgnr_nr_bis'));
      if ((chassisBasis && !wildcard(chassisBasis)) ||
          (Number.isFinite(chassisFrom) && chassisFrom > 0) ||
          (Number.isFinite(chassisTo) && chassisTo < 999999)) {
        chassisConstrained = true;
        unresolvedChassisApplicability = true;
      }
    }

    const identity = `${documentId || filename.toLowerCase()}\u0000${filename.toLowerCase()}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    documents.push({
      documentId: documentId || filename,
      filename,
      engineCode: mkb || '',
      redSystemType: code(field(row, 'redsystyp')) || '',
      prCodes: [...prCodes].sort(),
      chassisConstrained,
      sourceArchive: archive.filename,
    });
  }

  if (unresolvedPrApplicability || (index.hasPrExclusions && documents.length > 0)) {
    warnings.push('Some AU records depend on PR-code applicability, which the current vehicle form cannot resolve.');
  }
  if (unresolvedChassisApplicability) {
    warnings.push('Some AU records depend on chassis-number ranges; VIN filtering is not available yet.');
  }
  return { documents, warnings: [...new Set(warnings)] };
}

function sazDatabaseIndex(database) {
  if (sazDatabaseIndexes.has(database)) return sazDatabaseIndexes.get(database);
  const groupByPackage = (table, valueField) => {
    const result = new Map();
    for (const row of database.rows(table)) {
      const id = code(field(row, 'PaketID', 'package id'));
      if (!id) continue;
      const value = valueField ? code(field(row, valueField)) : row;
      if (valueField && !value) continue;
      const rows = result.get(id) || [];
      rows.push(value);
      result.set(id, rows);
    }
    return result;
  };
  const localizedById = (table, idField, valueField) => {
    const result = new Map();
    for (const row of database.rows(table)) {
      const id = code(field(row, idField));
      const language = code(field(row, 'Sprachkennzeichen', 'language'))?.toLowerCase();
      const value = code(field(row, valueField, 'Bezeichnung', 'description'));
      if (!id || !value) continue;
      const translations = result.get(id) || new Map();
      if (language) translations.set(language, value);
      result.set(id, translations);
    }
    return result;
  };
  const index = {
    packages: database.rows('PAKET'),
    makes: groupByPackage('PAKET_MARKE', 'Marke'),
    names: localizedById('PAKET_BEZEICHNUNG', 'PaketID', 'Bezeichnung'),
    types: groupByPackage('PAKET_VERKAUFSTYP', 'Verkaufstyp'),
    years: groupByPackage('PAKET_MODELLJAHR', 'Modelljahr'),
    engines: groupByPackage('PAKET_MKB', 'MKB'),
    gearboxes: groupByPackage('PAKET_GKB', 'GKB'),
    finalDrives: groupByPackage('PAKET_AKB', 'AKB'),
    prCodes: groupByPackage('PAKET_PRNR'),
    equipment: groupByPackage('PAKET_AUSSTATTUNG', 'Ausstattung'),
    equipmentNames: groupByPackage('PAKET_AUSSTATTUNG_BEZEICHNUNG'),
    chassis: groupByPackage('PAKET_FAHRGESTELLNUMMER'),
    work: groupByPackage('PAKET_ARBEITSPOSITION'),
    workCodes: groupByPackage('PAKET_AZPOSITION'),
    parts: groupByPackage('PAKET_MERSATZTEIL'),
    partNames: localizedById('MERSATZTEIL_BEZEICHNUNG', 'MErsatzteilID', 'Bezeichnung'),
  };
  sazDatabaseIndexes.set(database, index);
  return index;
}

function sazLocalized(index, id, locale, fallback = '') {
  const translations = index.get(String(id));
  if (!translations?.size) return fallback;
  return translations.get(String(locale || '').toLowerCase()) ||
    translations.get('en-gb') || translations.get('de-de') || translations.values().next().value || fallback;
}

function sazConditionMatches(values, selected, matcher = matchesCode) {
  return !selected || !values?.length || values.some((value) => matcher(value, selected));
}

function sazWorkPositionIndex(database) {
  if (sazWorkPositionIndexes.has(database)) return sazWorkPositionIndexes.get(database);
  const descriptions = new Map();
  if (database.hasTable('ARBEITSPOSITION_BEZEICHNUNG')) {
    for (const row of database.rows('ARBEITSPOSITION_BEZEICHNUNG')) {
      const id = code(field(row, 'HauptarbeitID', 'HauptarbeitId'));
      const language = code(field(row, 'Sprachkennzeichen', 'language'))?.toLowerCase();
      const description = code(field(row, 'Bezeichnung', 'description'));
      if (!id || !language || !description) continue;
      const translations = descriptions.get(id) || new Map();
      translations.set(language, description.trim());
      descriptions.set(id, translations);
    }
  }
  const previousIds = new Map();
  if (database.hasTable('ARBEITSPOSITION_HISTORY')) {
    for (const row of database.rows('ARBEITSPOSITION_HISTORY')) {
      const oldId = code(field(row, 'HauptarbeitId_alt'));
      const currentId = code(field(row, 'Hauptarbeitid_aktuell'));
      if (oldId && currentId && oldId !== currentId) previousIds.set(oldId, currentId);
    }
  }
  const index = { descriptions, previousIds };
  sazWorkPositionIndexes.set(database, index);
  return index;
}

function localizedSazWorkDescription(index, id, locale) {
  const translations = index.descriptions.get(String(id));
  if (!translations?.size) return '';
  return translations.get(String(locale || '').toLowerCase()) ||
    translations.get('en-gb') || translations.get('de-de') || translations.values().next().value || '';
}

function resolveSazWorkPosition(index, sourceId, locale) {
  let currentId = String(sourceId || '');
  const seen = new Set();
  while (currentId && index.previousIds.has(currentId) && !seen.has(currentId)) {
    seen.add(currentId);
    currentId = index.previousIds.get(currentId);
  }
  return {
    currentId: currentId === String(sourceId) ? '' : currentId,
    description: localizedSazWorkDescription(index, String(sourceId), locale) ||
      localizedSazWorkDescription(index, currentId, locale),
  };
}

function applicableSazPackages(database, locale, selection, dataPackage) {
  const required = ['PAKET', 'PAKET_MARKE', 'PAKET_BEZEICHNUNG'];
  const missing = required.filter((table) => !database.hasTable(table));
  if (missing.length) {
    return { packages: [], warnings: ['SAZ database is missing required tables.'] };
  }
  const index = sazDatabaseIndex(database);
  const warnings = [];
  const makeCode = String(selection.makeCode || '').toLowerCase();
  const selectedTypes = selectedVehicleTypeCodes(selection).map((value) => String(value).trim()).filter(Boolean);
  if (!selectedTypes.length) warnings.push('The selected vehicle has no type code for SAZ matching; results may be broader.');
  const packages = [];
  let prConstrained = false;
  let chassisConstrained = false;

  for (const row of index.packages) {
    const packageNumber = code(field(row, 'PaketID'));
    if (!packageNumber) continue;
    const packageMakes = index.makes.get(packageNumber) || [];
    if (!packageMakes.some((candidate) => String(candidate || '').toLowerCase() === makeCode)) continue;
    const types = index.types.get(packageNumber) || [];
    const years = index.years.get(packageNumber) || [];
    const engines = index.engines.get(packageNumber) || [];
    const gearboxes = index.gearboxes.get(packageNumber) || [];
    const finalDrives = index.finalDrives.get(packageNumber) || [];
    if (types.length && selectedTypes.length && !types.some((candidate) =>
      matchesVehicleTypeMask(candidate, selectedTypes))) continue;
    const selectedYear = String(selection.modelYear || '');
    if (selectedYear && years.length && !years.some((candidate) => matchesCode(candidate, selectedYear))) continue;
    if (!sazConditionMatches(engines, selection.engineCode) ||
        !sazConditionMatches(gearboxes, selection.gearboxCode) ||
        !sazConditionMatches(finalDrives, selection.finalDriveCode)) continue;

    const name = sazLocalized(index.names, packageNumber, locale, `Package ${packageNumber}`);
    const mainGroup = code(field(row, 'HG'));
    const subGroup = code(field(row, 'UG'));
    const parts = (index.parts.get(packageNumber) || []).map((part) => {
      const partId = code(field(part, 'MErsatzteilID'));
      const number = code(field(part, 'ETNummer'));
      if (!number) return null;
      return {
        number,
        quantity: code(field(part, 'Anzahl')) || '',
        replace: [true, 1, '1', 'true', 'yes'].includes(field(part, 'Replace')),
        subWorkId: code(field(part, 'TeilarbeitID')) || '',
        baseNumber: code(field(part, 'Rumpfnummer')) || '',
        description: sazLocalized(index.partNames, partId, locale, ''),
      };
    }).filter(Boolean);
    const workPositions = (index.work.get(packageNumber) || []).map((work) => ({
      id: code(field(work, 'ArbeitID')) || '',
      order: code(field(work, 'Sortierung')) || '',
    })).filter((work) => work.id);
    const workCodes = (index.workCodes.get(packageNumber) || []).map((work) => ({
      type: code(field(work, 'Nummerntyp')) || '',
      baseNumber: code(field(work, 'Rumpfnummer')) || '',
      activity: code(field(work, 'Taetigkeit')) || '',
      time: code(field(work, 'Zeit')) || '',
      rating: code(field(work, 'Wertigkeit')) || '',
      order: code(field(work, 'Sortierung')) || '',
    }));
    const prCodes = (index.prCodes.get(packageNumber) || []).map((item) => ({
      group: code(field(item, 'PRGruppe')) || '',
      code: code(field(item, 'PRNummer')) || '',
    })).filter((item) => item.code);
    const chassis = (index.chassis.get(packageNumber) || []).map((item) => ({
      from: code(field(item, 'FahrgestellnummerVon')) || '',
      to: code(field(item, 'FahrgestellnummerBis')) || '',
    })).filter((item) => item.from || item.to);
    const equipment = (index.equipment.get(packageNumber) || []).filter(Boolean);
    const equipmentNameRows = index.equipmentNames.get(packageNumber) || [];
    const localizedEquipment = equipmentNameRows.filter((item) =>
      String(field(item, 'Sprachkennzeichen', 'language') || '').toLowerCase() === String(locale || '').toLowerCase());
    const englishEquipment = equipmentNameRows.filter((item) =>
      String(field(item, 'Sprachkennzeichen', 'language') || '').toLowerCase() === 'en-gb');
    const germanEquipment = equipmentNameRows.filter((item) =>
      String(field(item, 'Sprachkennzeichen', 'language') || '').toLowerCase() === 'de-de');
    const fallbackEquipment = localizedEquipment.length ? localizedEquipment
      : englishEquipment.length ? englishEquipment : germanEquipment;
    const equipmentDescriptions = [...new Set(fallbackEquipment.map((item) =>
      code(field(item, 'Bezeichnung', 'description'))).filter(Boolean))];
    if (prCodes.length) prConstrained = true;
    if (chassis.length) chassisConstrained = true;
    const treeGroups = [
      mainGroup ? `HG ${mainGroup}` : '',
      subGroup ? `UG ${subGroup}` : '',
    ].filter(Boolean);
    const treePath = [...treeGroups, name].join(' / ');
    packages.push({
      kind: 'sazPackage',
      dataGroup: 'saz',
      documentId: `saz:${packageNumber}`,
      packageNumber,
      packageId: dataPackage.id,
      sourceLabel: dataPackage.label,
      sourceFolderPath: dataPackage.sourceFolderPath,
      title: name,
      displayTitle: name,
      treeGroups,
      treePath,
      mainGroup,
      subGroup,
      actionPrice: code(field(row, 'Aktionspreis')) || '',
      discount: code(field(row, 'Nachlass')) || '',
      settlementRate: code(field(row, 'Verrechnungssatz')) || '',
      workshopCode: code(field(row, 'Werkstattkennzeichen')) || '',
      applicableVehicleTypes: types.filter(Boolean),
      applicableYears: years.filter(Boolean),
      applicableEngines: engines.filter(Boolean),
      applicableGearboxes: gearboxes.filter(Boolean),
      applicableFinalDrives: finalDrives.filter(Boolean),
      equipment: equipment.map((value) => ({ code: value })),
      equipmentNames: equipmentDescriptions,
      prCodes,
      chassis,
      parts,
      workPositions,
      workCodes,
    });
  }
  if (prConstrained) warnings.push('Some SAZ packages require PR codes; those conditions are shown in package details but cannot be checked for this vehicle yet.');
  if (chassisConstrained) warnings.push('Some SAZ packages have chassis-number restrictions; those ranges are shown but cannot be checked without a VIN.');
  packages.sort((left, right) => left.treePath.localeCompare(right.treePath) ||
    left.packageNumber.localeCompare(right.packageNumber));
  return { packages, warnings };
}

function auDocumentHeading(html) {
  const match = String(html).match(/<p\b(?=[^>]*\bclass\s*=\s*(["'])[^"']*\beinleitung_titel\b[^"']*\1)[^>]*>([\s\S]*?)<\/p\s*>/i);
  if (!match) return '';
  const text = match[2]
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#0*160;|&#x0*a0;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_entity, value) => String.fromCodePoint(Number(value)))
    .replace(/&#x([\da-f]+);/gi, (_entity, value) => String.fromCodePoint(Number.parseInt(value, 16)))
    .replace(/\s+/g, ' ')
    .trim();
  return text;
}

function hs2DocumentPath(value, archive) {
  const sourcePath = code(value)?.replaceAll('\\', '/');
  if (!sourcePath || sourcePath.startsWith('/') || sourcePath.split('/').includes('..')) return null;
  const prefix = `${archive.brandCode}/${archive.locale}/`;
  if (!sourcePath.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  return `docs/hs2/${sourcePath}`;
}

function hs2DocumentsForOperations(database, archive, operationIds, linkTable, infoTable, category, titleField, categoriesByType) {
  const rows = database.rows(linkTable);
  const infos = new Map(database.rows(infoTable)
    .filter((row) => !hasField(row, 'SprachenID') ||
      (code(field(row, 'SprachenID')) || '').toLowerCase() === archive.locale.toLowerCase())
    .map((row) => [code(field(row, 'VorgangID')), row]));
  const documents = new Map(database.rows('DOKUMENTE')
    .filter((row) => !hasField(row, 'SprachenID') ||
      (code(field(row, 'SprachenID')) || '').toLowerCase() === archive.locale.toLowerCase())
    .map((row) => [code(field(row, 'DokumentID')), row]));
  const result = [];
  for (const link of rows) {
    const operationId = code(field(link, 'VorgangID'));
    if (!operationId || !operationIds.has(operationId)) continue;
    if (hasField(link, 'SprachenID') &&
        (code(field(link, 'SprachenID')) || '').toLowerCase() !== archive.locale.toLowerCase()) continue;
    const documentId = code(field(link, 'DokumentID'));
    const row = documentId ? documents.get(documentId) : null;
    if (!row) continue;
    const memberPath = hs2DocumentPath(field(row, 'DokumentPfad'), archive);
    if (!memberPath) continue;
    const info = infos.get(operationId);
    const title = code(field(info || {}, titleField, 'Bezeichnung', 'Thema')) || `Technical document ${documentId}`;
    const extension = path.posix.extname(memberPath).toLowerCase();
    const documentType = code(field(row, 'DokumentTyp')) || extension.slice(1).toUpperCase();
    const typeCode = (code(field(row, 'VorgangsTyp')) || '').trim().toUpperCase();
    const documentCategory = categoriesByType.get(typeCode) || category;
    const displayTitle = extension === '.pdf' || extension === '.doc'
      ? `${title} (${extension.slice(1).toUpperCase()} attachment)`
      : title;
    result.push({
      documentId,
      operationId,
      title,
      displayTitle,
      documentType,
      category: documentCategory,
      treeGroups: [documentCategory],
      treePath: `${documentCategory} / ${title}`,
      memberPath,
    });
  }
  return result;
}

function applicableTechnicalInformation(database, selection, archive) {
  const warnings = [];
  const selectedTypes = selectedVehicleTypeCodes(selection).map((value) => String(value).toLowerCase());
  const matchesVehicle = (row) => {
    if (hasField(row, 'MarkenID') && !matchesCode(field(row, 'MarkenID'), selection.makeCode)) return false;
    if (hasField(row, 'VTyp6Steller') && !matchesVehicleTypeMask(field(row, 'VTyp6Steller'), selectedTypes)) return false;
    if (hasField(row, 'MKB') && !matchesCode(field(row, 'MKB'), selection.engineCode)) return false;
    if (hasField(row, 'GKB') && !matchesCode(field(row, 'GKB'), selection.gearboxCode)) return false;
    if (hasField(row, 'Modjahr') && !matchesCode(field(row, 'Modjahr'), selection.modelYear)) return false;
    return true;
  };
  const operationIds = (table) => new Set(database.rows(table).filter(matchesVehicle)
    .map((row) => code(field(row, 'VorgangID'))).filter(Boolean));
  const chapterTitle = (id, fallback) => code(field(database.rows('KAPITEL_BEZ')
    .find((row) => code(field(row, 'UeberschriftenID')) === id) || {}, 'Ueberschriften_Bez')) || fallback;
  const typeTitle = (type, fallback) => code(field(database.rows('VORGANGS_TYPEN_BEZ')
    .find((row) => (code(field(row, 'VorgangsTyp')) || '').trim().toUpperCase() === type) || {}, 'Vorgang_Bez')) || fallback;
  const categoriesByType = new Map([
    ['TP', chapterTitle('100', 'Technical product information')],
    ['FAK', chapterTitle('102', typeTitle('FAK', 'Campaigns'))],
    ['FISH', typeTitle('FISH', 'Vehicle-specific service information')],
    ['INOB', typeTitle('INOB', 'Reporting obligations')],
  ]);
  const result = [];

  for (const spec of [
    { apply: 'TPI_BETR_FZ', links: 'TPI_DOKUMENTE', info: 'TPI_INFOS', category: chapterTitle('100', 'Technical product information'), titleField: 'PIT_TPI_Thema' },
    { apply: 'FAK_BETR_FZ', links: 'FAK_DOKUMENTE', info: 'FELDAKTIONEN_INFOS', category: chapterTitle('102', typeTitle('FAK', 'Campaigns')), titleField: 'FakText' },
  ]) {
    const missing = [spec.apply, spec.links, 'DOKUMENTE'].filter((table) => !database.hasTable(table));
    if (missing.length) {
      warnings.push(`Technical-information index is missing table(s): ${missing.join(', ')}.`);
      continue;
    }
    const applicable = operationIds(spec.apply);
    result.push(...hs2DocumentsForOperations(
      database, archive, applicable, spec.links, spec.info, spec.category, spec.titleField, categoriesByType,
    ));
  }

  const unique = new Map();
  for (const document of result) {
    const key = `${document.documentId}\u0000${document.memberPath.toLowerCase()}`;
    if (!unique.has(key)) unique.set(key, document);
  }
  const documents = [...unique.values()].sort((left, right) =>
    left.category.localeCompare(right.category) || left.title.localeCompare(right.title) ||
    left.memberPath.localeCompare(right.memberPath));
  if (!documents.length) warnings.push('No matching technical-information documents were found for this vehicle.');
  return { documents, warnings };
}

function matchesWildcardCode(candidateValue, selectedValue) {
  if (!selectedValue || wildcard(candidateValue)) return true;
  const candidate = code(candidateValue) || '';
  const escaped = candidate.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(String(selectedValue));
}

function matchesWtYear(row, selectedYear) {
  if (!/^\d{4}$/.test(String(selectedYear || ''))) return true;
  const year = Number(selectedYear);
  const start = code(field(row, 'modjahr_von', 'mj_von', 'modelyearfrom'));
  const end = code(field(row, 'modjahr_bis', 'mj_bis', 'modelyearto'));
  if (start && /^\d+$/.test(start) && Number(start) > 0 && year < Number(start)) return false;
  if (end && /^\d+$/.test(end) && Number(end) < 9999 && year > Number(end)) return false;
  return true;
}

function applicableMaintenanceTasks(database, selection, archive) {
  const warnings = [];
  const required = [
    'wt_wartungspunkt_fahrzeug',
    'wt_wartungsereignis_fahrzeug',
    'wt_wartungspunkt_bez',
    'wt_wartungsereignis_bez',
  ];
  const missing = required.filter((table) => !database.hasTable(table));
  if (missing.length) {
    return { tasks: [], warnings: [`Maintenance index is missing table(s): ${missing.join(', ')}.`] };
  }

  const selectedTypes = selectedVehicleTypeCodes(selection).map((value) => String(value).toLowerCase());
  const pointApplicabilityRows = database.rows('wt_wartungspunkt_fahrzeug');
  const eventApplicabilityRows = database.rows('wt_wartungsereignis_fahrzeug');
  const applicabilityRows = [
    [pointApplicabilityRows, 'maintenance-point'],
    [eventApplicabilityRows, 'service-event'],
  ];
  if (selectedTypes.length && applicabilityRows.some(([rows]) => rows.length &&
      !hasField(rows[0], 'vtyp6maske', 'vtyp6steller', 'fahrzeugklasse', 'vtyp'))) {
    warnings.push('The maintenance index has no vehicle-type mask in one applicability table; some results may be broader.');
  }
  if (selection.engineCode && applicabilityRows.some(([rows]) => rows.length && !hasField(rows[0], 'mkb'))) {
    warnings.push('The maintenance index has no engine-code field in one applicability table; that selection may not narrow results.');
  }
  if (selection.modelYear && applicabilityRows.some(([rows]) => rows.length &&
      !hasField(rows[0], 'modjahr_von', 'mj_von', 'modelyearfrom') &&
      !hasField(rows[0], 'modjahr_bis', 'mj_bis', 'modelyearto'))) {
    warnings.push('The maintenance index has no model-year bounds in one applicability table; that selection may not narrow results.');
  }
  const matchesVehicle = (row) => {
    const maskFields = ['vtyp6maske', 'vtyp6steller', 'fahrzeugklasse', 'vtyp'];
    if (maskFields.some((name) => hasField(row, name)) &&
        !matchesVehicleTypeMask(field(row, ...maskFields), selectedTypes)) return false;
    if (!matchesWtYear(row, selection.modelYear)) return false;
    if (hasField(row, 'mkb') && !matchesWildcardCode(field(row, 'mkb'), selection.engineCode)) return false;
    return true;
  };
  const applicableEvents = eventApplicabilityRows.filter(matchesVehicle);
  const eventRows = new Map(database.rows('wt_wartungsereignis')
    .map((row) => [code(field(row, 'wartungsereignis_id')), row]));
  const eventNames = new Map(database.rows('wt_wartungsereignis_bez')
    .map((row) => [code(field(row, 'wartungsereignis_id')), code(field(row, 'bez'))]));
  const pointRows = new Map(database.rows('wt_wartungspunkt')
    .map((row) => [code(field(row, 'wartungspunkt_id')), row]));
  const pointNames = new Map(database.rows('wt_wartungspunkt_bez')
    .map((row) => [code(field(row, 'wartungspunkt_id')), code(field(row, 'bez'))]));
  const headingNames = new Map(database.rows('wt_ueberschrift_bez')
    .map((row) => [code(field(row, 'ueberschrift_id')), code(field(row, 'bez'))]));
  const eventIds = new Set(applicableEvents.map((row) => code(field(row, 'wartungsereignis_id'))).filter(Boolean));
  const applicablePointRows = pointApplicabilityRows.filter(matchesVehicle);
  const rowsByVehicleId = new Map();
  for (const row of applicablePointRows) {
    const key = code(field(row, 'wp_fzg_id'));
    if (key) rowsByVehicleId.set(key, row);
  }

  const entries = [];
  const seen = new Set();
  const addTask = (eventId, pointId, wpFzgId, headingId = '', sortOrder = 0) => {
    const eventKey = code(eventId);
    const pointKey = code(pointId);
    if (!eventKey || !eventIds.has(eventKey) || !pointKey) return;
    const vehicleRow = wpFzgId ? rowsByVehicleId.get(code(wpFzgId)) :
      applicablePointRows.find((row) => code(field(row, 'wartungspunkt_id')) === pointKey);
    if (!vehicleRow) return;
    const name = pointNames.get(pointKey) || `Maintenance point ${pointKey}`;
    const heading = headingNames.get(code(headingId)) || 'General maintenance';
    const identity = `${eventKey}\u0000${pointKey}\u0000${heading.toLowerCase()}\u0000${name.toLowerCase()}`;
    if (seen.has(identity)) return;
    seen.add(identity);
    const point = pointRows.get(pointKey) || {};
    const event = eventRows.get(eventKey) || {};
    const eventTitle = eventNames.get(eventKey) || `Maintenance event ${eventKey}`;
    const order = Number(sortOrder);
    entries.push({
      documentId: `${eventKey}:${pointKey}:${code(headingId) || 'general'}`,
      maintenanceEventId: eventKey,
      maintenancePointId: pointKey,
      eventTitle,
      heading,
      title: name,
      displayTitle: name,
      treeGroups: [eventTitle, heading],
      treePath: `${eventTitle} / ${heading} / ${String(Number.isFinite(order) ? order : 0).padStart(4, '0')} ${name}`,
      sortOrder: Number.isFinite(order) ? order : 0,
      isVisualCheck: Boolean(field(point, 'sichtcheck')),
      isAdditionalWork: Boolean(field(point, 'zusatzarbeit')),
      eventFlags: {
        inspection: Boolean(field(event, 'inspektionsservice')),
        oilChange: Boolean(field(event, 'oelwechselservice')),
        fixedInterval: Boolean(field(event, 'fix')),
        flexibleInterval: Boolean(field(event, 'flexible')),
      },
      applicability: {
        vehicleTypeMask: code(field(vehicleRow, 'vtyp6maske')) || '',
        engineCode: code(field(vehicleRow, 'mkb')) || '',
        modelYearFrom: code(field(vehicleRow, 'modjahr_von')) || '',
        modelYearTo: code(field(vehicleRow, 'modjahr_bis')) || '',
      },
      sourceArchive: archive.filename,
    });
  };

  const eventVehicleIds = new Set(applicableEvents.map((row) => code(field(row, 'we_fzg_id'))).filter(Boolean));
  const eventMarketRows = database.rows('wt_wartungsereignis_fzg_marktbereich');
  const eventPrRows = database.rows('wt_wartungsereignis_fzg_prnr');
  const pointPrRows = database.rows('wt_wartungspunkt_fzg_prnr');
  const pointHeaderTable = 'wt_wartungspunkt_fzg_ueberschrift';
  if (database.hasTable(pointHeaderTable)) {
    for (const row of database.rows(pointHeaderTable)) {
      if (!eventIds.has(code(field(row, 'wartungsereignis_id')))) continue;
      if (!rowsByVehicleId.has(code(field(row, 'wp_fzg_id')))) continue;
      addTask(
        field(row, 'wartungsereignis_id'), field(row, 'wartungspunkt_id'),
        field(row, 'wp_fzg_id'), field(row, 'ueberschrift_id'), field(row, 'wp_reihenfolge'),
      );
    }
  }
  if (!entries.length && database.hasTable('wt_wartungspunkt_wartungsereignis')) {
    for (const relation of database.rows('wt_wartungspunkt_wartungsereignis')) {
      const eventId = code(field(relation, 'wartungsereignis_id'));
      const pointId = code(field(relation, 'wartungspunkt_id'));
      if (!eventIds.has(eventId)) continue;
      for (const row of applicablePointRows) {
        if (code(field(row, 'wartungspunkt_id')) === pointId) addTask(eventId, pointId, field(row, 'wp_fzg_id'));
      }
    }
  }

  const applicableWpIds = new Set(applicablePointRows.map((row) => code(field(row, 'wp_fzg_id'))));
  const hasPrConditions = applicableEvents.some((row) => code(field(row, 'prnr'))) ||
    eventPrRows.some((row) => eventVehicleIds.has(code(field(row, 'we_fzg_id')))) ||
    pointPrRows.some((row) => applicableWpIds.has(code(field(row, 'wp_fzg_id'))));
  const hasMarketConditions = eventMarketRows.some((row) => eventVehicleIds.has(code(field(row, 'we_fzg_id'))) &&
    code(field(row, 'marktbereich'))?.toUpperCase() !== 'WW') ||
    database.rows('wt_wartungspunkt_marktbereich').some((row) =>
      entries.some((entry) => entry.maintenancePointId === code(field(row, 'wartungspunkt_id'))) &&
      code(field(row, 'marktbereich'))?.toUpperCase() !== 'WW');
  if (hasPrConditions || hasMarketConditions) {
    warnings.push('Some maintenance records have PR-code or market-specific conditions. The current vehicle selection cannot resolve those variants, so the list may include additional items.');
  }
  if (selection.gearboxCode && applicablePointRows.some((row) => code(field(row, 'getr_fam')))) {
    warnings.push('Maintenance data includes gearbox-family applicability, but the selected gearbox code is not mapped to that family.');
  }
  entries.sort((left, right) => left.eventTitle.localeCompare(right.eventTitle) ||
    left.heading.localeCompare(right.heading) || left.sortOrder - right.sortOrder || left.title.localeCompare(right.title));
  if (!entries.length) warnings.push('No matching maintenance items were found for this vehicle.');
  return { tasks: entries, warnings };
}

function aposIdentifier(value) {
  return String(value ?? '').trim();
}

function aposKey(...parts) {
  return parts.map(aposIdentifier).join('\u0000');
}

function aposLabelIndex(rows, keyFields) {
  const index = new Map();
  for (const row of rows) {
    const key = aposKey(...keyFields.map((name) => field(row, name)));
    const language = aposIdentifier(field(row, 'Sprachkennzeichen')).toLowerCase();
    if (!key || !language) continue;
    const translations = index.get(key) || new Map();
    translations.set(language, row);
    index.set(key, translations);
  }
  return index;
}

function aposLocalizedValue(index, key, locale, ...fields) {
  const translations = index.get(key);
  if (!translations?.size) return '';
  const requested = String(locale || '').toLowerCase();
  const base = requested.split('-', 1)[0];
  const ordered = [
    translations.get(requested),
    ...[...translations.entries()].filter(([language]) => language.split('-', 1)[0] === base).map(([, row]) => row),
    translations.get('en-gb'),
    ...translations.values(),
  ];
  const seen = new Set();
  for (const row of ordered) {
    if (!row || seen.has(row)) continue;
    seen.add(row);
    for (const name of fields) {
      const value = aposIdentifier(field(row, name));
      if (value) return value;
    }
  }
  return '';
}

function matchesAposSalesType(maskValue, vehicleTypes) {
  if (!vehicleTypes.length) return true;
  const mask = aposIdentifier(maskValue);
  if (!mask || wildcard(mask)) return true;
  const patternSource = [...mask].map((character) => {
    if ('+%*'.includes(character)) return '.*';
    if (character === '_') return '.';
    return character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  const pattern = new RegExp(`^${patternSource}$`, 'i');
  return vehicleTypes.some((value) => pattern.test(value));
}

function snkDatabaseIndex(database) {
  if (snkDatabaseIndexes.has(database)) return snkDatabaseIndexes.get(database);
  const index = {
    groupMasks: new Map(),
    figureMasks: new Map(),
    damageCodes: new Map(),
    groupImages: new Map(),
    figureImages: new Map(),
    hotspots: new Map(),
    assemblyLabels: aposLabelIndex(database.rows('elsa_baugruppe_bez'), ['baugruppe']),
    groupLabels: aposLabelIndex(database.rows('elsa_reparaturgruppe_bez'), ['reparaturgruppe']),
    figureLabels: aposLabelIndex(database.rows('elsa_kdbauteil_bez'), ['reparaturgruppe', 'bildnummer']),
    damageLabels: aposLabelIndex(database.rows('snk_schadensart_bez'), ['schadensart']),
  };
  const append = (map, key, value) => {
    const list = map.get(key) || [];
    list.push(value);
    map.set(key, list);
  };
  for (const row of database.rows('snk_reparaturgruppe_typmaske')) {
    append(index.groupMasks, aposKey(field(row, 'reparaturgruppe')), row);
  }
  for (const row of database.rows('snk_kdbauteil_typmaske')) {
    append(index.figureMasks, aposKey(field(row, 'reparaturgruppe'), field(row, 'bildnummer')), row);
  }
  for (const row of database.rows('snk_marke_kdbauteil_schadensart')) {
    const key = aposKey(field(row, 'marke'), field(row, 'reparaturgruppe'), field(row, 'bildnummer'));
    const codes = index.damageCodes.get(key) || new Set();
    const damageCode = aposIdentifier(field(row, 'schadensart'));
    if (damageCode) codes.add(damageCode);
    index.damageCodes.set(key, codes);
  }
  for (const row of database.rows('snk_reparaturgruppe_bildtafel')) {
    const group = aposIdentifier(field(row, 'reparaturgruppe'));
    const filename = aposIdentifier(field(row, 'dateiname'));
    if (group && /^[a-z0-9_-]+\.tiff?$/i.test(filename)) append(index.groupImages, group, filename);
  }
  for (const row of database.rows('snk_kdbauteil_bildtafel')) {
    const key = aposKey(field(row, 'reparaturgruppe'), field(row, 'bildnummer'));
    const filename = aposIdentifier(field(row, 'dateiname'));
    if (key && /^[a-z0-9_-]+\.tiff?$/i.test(filename)) append(index.figureImages, key, filename);
  }
  for (const row of database.rows('snk_kdbauteil_bildtafel_hotspot')) {
    const filename = aposIdentifier(field(row, 'dateiname')).toLowerCase();
    if (filename && /^[a-z0-9_-]+\.tiff?$/i.test(filename)) append(index.hotspots, filename, row);
  }
  snkDatabaseIndexes.set(database, index);
  return index;
}

function snkMaskRowsMatch(rows, vehicleTypes) {
  if (!rows?.length || !vehicleTypes.length) return true;
  return rows.some((row) => {
    const validity = aposIdentifier(field(row, 'gueltigkeitskennzeichen')).toLowerCase();
    if (['0', 'n', 'no', 'false', 'nein'].includes(validity)) return false;
    return matchesAposSalesType(field(row, 'typmaske'), vehicleTypes);
  });
}

function snkCodeLabel(value, label) {
  const codeValue = aposIdentifier(value);
  const labelValue = aposIdentifier(label);
  if (!labelValue) return codeValue;
  if (!codeValue || labelValue.toLowerCase().startsWith(codeValue.toLowerCase())) return labelValue;
  return `${codeValue} ${labelValue}`;
}

function applicableSnkEntries(database, locale, selection, packageId, sourceLabel) {
  const warnings = [];
  const required = ['snk_reparaturgruppe', 'snk_kdbauteil'];
  const missing = required.filter((table) => !database.hasTable(table));
  if (missing.length) return { entries: [], warnings: [`SNK database is missing table(s): ${missing.join(', ')}.`] };

  const index = snkDatabaseIndex(database);
  const requestedLocale = String(locale || '').toLowerCase();
  const vehicleTypes = selectedVehicleTypeCodes(selection)
    .map((value) => aposIdentifier(value).toUpperCase()).filter(Boolean);
  if (!vehicleTypes.length) warnings.push('The selected vehicle has no type code for SNK matching; results may be broader.');
  const makeCode = aposIdentifier(selection.makeCode);
  const groupRows = database.rows('snk_reparaturgruppe');
  const figureRows = database.rows('snk_kdbauteil');
  const figuresByGroup = new Map();
  for (const row of figureRows) {
    const group = aposIdentifier(field(row, 'reparaturgruppe'));
    const figure = aposIdentifier(field(row, 'bildnummer'));
    const key = aposKey(group, figure);
    if (!group || !figure) continue;
    const rows = figuresByGroup.get(group) || [];
    rows.push([key, row]);
    figuresByGroup.set(group, rows);
  }

  const entries = [];
  const entriesByFigure = new Map();
  for (const groupRow of groupRows) {
    const groupCode = aposIdentifier(field(groupRow, 'reparaturgruppe'));
    const assemblyCode = aposIdentifier(field(groupRow, 'baugruppe'));
    if (!groupCode || !snkMaskRowsMatch(index.groupMasks.get(aposKey(groupCode)), vehicleTypes)) continue;
    const groupLabel = snkCodeLabel(groupCode,
      aposLocalizedValue(index.groupLabels, aposKey(groupCode), requestedLocale, 'bez'));
    const assemblyLabel = snkCodeLabel(assemblyCode,
      aposLocalizedValue(index.assemblyLabels, aposKey(assemblyCode), requestedLocale, 'bez'));
    const treeGroups = [assemblyLabel, groupLabel].filter(Boolean);
    const groupImageNames = [...new Set(index.groupImages.get(groupCode) || [])];
    const groupFigures = figuresByGroup.get(groupCode) || [];
    let groupHasVisibleFigure = false;

    for (const [key, figureRow] of groupFigures) {
      const figureNumber = aposIdentifier(field(figureRow, 'bildnummer'));
      if (!snkMaskRowsMatch(index.figureMasks.get(key), vehicleTypes)) continue;
      groupHasVisibleFigure = true;
      const figureTitle = aposLocalizedValue(
        index.figureLabels, key, requestedLocale, 'bez', 'kurz_bez',
      ) || figureNumber;
      const title = `${figureNumber} · ${figureTitle}`;
      const damageCodes = [...(index.damageCodes.get(aposKey(makeCode, groupCode, figureNumber)) || [])];
      const damageTypes = damageCodes.map((damageCode) => ({
        code: damageCode,
        title: aposLocalizedValue(index.damageLabels, aposKey(damageCode), requestedLocale, 'bez') || damageCode,
      }));
      const item = {
        kind: 'figure',
        documentId: `snk:${groupCode}:${figureNumber}`,
        dataGroup: 'snk',
        packageId,
        sourceLabel,
        title,
        figureNumber,
        figureTitle,
        repairGroup: groupCode,
        repairGroupTitle: groupLabel,
        assembly: assemblyLabel,
        treeGroups,
        treePath: [...treeGroups, title].join(' / '),
        damageTypes,
        images: [],
      };
      const imageNames = [...new Set(index.figureImages.get(key) || [])];
      item._imageNames = imageNames;
      entries.push(item);
      entriesByFigure.set(key, item);
    }

    if (!groupHasVisibleFigure && !groupImageNames.length) continue;
    if (groupImageNames.length) {
      const title = 'Overview';
      entries.push({
        kind: 'overview',
        documentId: `snk:${groupCode}:overview`,
        dataGroup: 'snk',
        packageId,
        sourceLabel,
        title,
        figureNumber: '',
        figureTitle: '',
        repairGroup: groupCode,
        repairGroupTitle: groupLabel,
        assembly: assemblyLabel,
        treeGroups,
        treePath: [...treeGroups, title].join(' / '),
        damageTypes: [],
        images: [],
        _imageNames: groupImageNames,
      });
    }
  }

  for (const item of entries) {
    item.images = item._imageNames.map((filename) => ({
      filename,
      hotspots: (index.hotspots.get(filename.toLowerCase()) || []).flatMap((row) => {
        const key = aposKey(field(row, 'reparaturgruppe'), field(row, 'bildnummer'));
        const target = entriesByFigure.get(key);
        if (!target) return [];
        const left = Number(field(row, 'x1'));
        const top = Number(field(row, 'y1'));
        const right = Number(field(row, 'x2'));
        const bottom = Number(field(row, 'y2'));
        if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return [];
        return [{
          documentId: target.documentId,
          figureNumber: target.figureNumber,
          title: target.title,
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
        }];
      }),
    }));
    delete item._imageNames;
  }

  return { entries, warnings };
}

function aposDatabaseIndex(database) {
  if (aposDatabaseIndexes.has(database)) return aposDatabaseIndexes.get(database);
  const index = {
    familyGroups: new Map(),
    workByFamilyGroup: new Map(),
    groupLabels: aposLabelIndex(database.rows('REPARATURGRUPPE_BEZEICHNUNG'), ['Reparaturgruppe']),
    assemblyLabels: aposLabelIndex(database.rows('BAUGRUPPE_BEZEICHNUNG'), ['Baugruppe']),
    figureLabels: aposLabelIndex(database.rows('KDBAUTEIL_BEZEICHNUNG'), ['Reparaturgruppe', 'Bildnummer']),
    activityLabels: aposLabelIndex(database.rows('TAETIGKEIT_BEZEICHNUNG'), ['Taetigkeit']),
    groupImages: new Map(),
    imageFigures: new Map(),
  };

  for (const row of database.rows('TYPFAMILIE_REPARATURGRUPPE')) {
    const family = aposIdentifier(field(row, 'Typfamilie'));
    const group = aposIdentifier(field(row, 'Reparaturgruppe'));
    if (!family || !group) continue;
    const groups = index.familyGroups.get(family) || new Set();
    groups.add(group);
    index.familyGroups.set(family, groups);
  }

  for (const row of database.rows('AUFTRAGSPOSITION')) {
    const family = aposIdentifier(field(row, 'Typfamilie'));
    const group = aposIdentifier(field(row, 'Reparaturgruppe'));
    if (!family || !group) continue;
    const key = aposKey(family, group);
    const positions = index.workByFamilyGroup.get(key) || [];
    positions.push(row);
    index.workByFamilyGroup.set(key, positions);
  }

  for (const row of database.rows('REPARATURGRUPPE_TYPF_BILDTAFEL')) {
    const family = aposIdentifier(field(row, 'Typfamilie'));
    const group = aposIdentifier(field(row, 'Reparaturgruppe'));
    const filename = aposIdentifier(field(row, 'Dateiname'));
    if (!family || !group || !/^[a-z0-9_-]+\.tiff?$/i.test(filename)) continue;
    const key = aposKey(family, group);
    const images = index.groupImages.get(key) || [];
    if (!images.some((image) => image.toLowerCase() === filename.toLowerCase())) images.push(filename);
    index.groupImages.set(key, images);
  }

  for (const row of database.rows('KDBAUTEIL_BILDTAFEL')) {
    const group = aposIdentifier(field(row, 'Reparaturgruppe'));
    const figure = aposIdentifier(field(row, 'Bildnummer'));
    const filename = aposIdentifier(field(row, 'Dateiname')).toLowerCase();
    if (group && figure && filename && !index.imageFigures.has(aposKey(group, filename))) {
      index.imageFigures.set(aposKey(group, filename), figure);
    }
  }

  aposDatabaseIndexes.set(database, index);
  return index;
}

function applicableAposGroups(database, locale, selection) {
  const warnings = [];
  const required = ['FI_APOS', 'TYPFAMILIE_REPARATURGRUPPE', 'AUFTRAGSPOSITION'];
  const missing = required.filter((table) => !database.hasTable(table));
  if (missing.length) return { groups: [], warnings: [`APOS database is missing table(s): ${missing.join(', ')}.`] };

  const makeCode = aposIdentifier(selection.makeCode).toLowerCase();
  const year = aposIdentifier(selection.modelYear);
  const vehicleTypes = selectedVehicleTypeCodes(selection)
    .map((value) => aposIdentifier(value).toUpperCase()).filter(Boolean);
  if (!vehicleTypes.length) warnings.push('The selected vehicle has no type code for APOS matching; results may be broader.');

  const familyRows = database.rows('FI_APOS').filter((row) => {
    if (aposIdentifier(field(row, 'Marke')).toLowerCase() !== makeCode) return false;
    if (year && aposIdentifier(field(row, 'Modelljahr')) !== year) return false;
    return matchesAposSalesType(field(row, 'Verkaufstypmaske'), vehicleTypes);
  });
  const families = new Set(familyRows.map((row) => aposIdentifier(field(row, 'Typfamilie'))).filter(Boolean));
  if (!families.size) {
    warnings.push('No APOS vehicle family matched the selected make, model year, and vehicle type.');
    return { groups: [], warnings };
  }

  const index = aposDatabaseIndex(database);
  const groupCatalog = new Map(database.rows('REPARATURGRUPPE')
    .map((row) => [aposIdentifier(field(row, 'Reparaturgruppe')), row]));
  const operationsByGroup = new Map();
  for (const family of families) {
    for (const group of index.familyGroups.get(family) || []) {
      const workRows = index.workByFamilyGroup.get(aposKey(family, group)) || [];
      for (const row of workRows) {
        const figure = aposIdentifier(field(row, 'Bildnummer'));
        const activity = aposIdentifier(field(row, 'Taetigkeit'));
        const apIndex = aposIdentifier(field(row, 'APIndex'));
        const identity = aposKey(figure, activity, apIndex);
        let operation = (operationsByGroup.get(group) || new Map()).get(identity);
        if (!operation) {
          const figureTitle = aposLocalizedValue(
            index.figureLabels, aposKey(group, figure), locale,
            'Bezeichnung', 'Kurzbezeichnung',
          );
          const activityTitle = aposLocalizedValue(
            index.activityLabels, aposKey(activity), locale,
            'Bezeichnungpraesens', 'Kurzbezeichnungpraesens', 'Bezeichnungpraeteritum',
          );
          operation = {
            code: [group, figure, activity, apIndex].filter(Boolean).join('-'),
            figureNumber: figure,
            figureTitle,
            activityCode: activity,
            activityTitle,
            quantities: new Set(),
            timeUnits: new Set(),
            families: new Set(),
          };
          const groupOperations = operationsByGroup.get(group) || new Map();
          groupOperations.set(identity, operation);
          operationsByGroup.set(group, groupOperations);
        }
        operation.families.add(family);
        const quantity = aposIdentifier(field(row, 'APAnzahl'));
        const units = aposIdentifier(field(row, 'Zeiteinheiten'));
        if (quantity) operation.quantities.add(quantity);
        if (units && units !== '0') operation.timeUnits.add(units);
      }
    }
  }

  const groups = [];
  for (const family of families) {
    for (const group of index.familyGroups.get(family) || []) {
      const familyGroupKey = aposKey(family, group);
      const familyOperations = index.workByFamilyGroup.get(familyGroupKey) || [];
      const familyImages = index.groupImages.get(familyGroupKey) || [];
      if (!familyOperations.length && !familyImages.length) continue;
      const catalog = groupCatalog.get(group) || {};
      const assemblyCode = aposIdentifier(field(catalog, 'Baugruppe'));
      const assembly = aposLocalizedValue(
        index.assemblyLabels, aposKey(assemblyCode), locale, 'Bezeichnung',
      ) || (assemblyCode ? `Assembly ${assemblyCode}` : 'General repair');
      const groupTitle = aposLocalizedValue(
        index.groupLabels, aposKey(group), locale, 'Bezeichnung',
      ) || `Repair group ${group}`;
      const key = `${assembly.toLocaleLowerCase()}\u0000${group}`;
      let entry = groups.find((item) => item.mergeKey === key);
      if (!entry) {
        entry = {
          mergeKey: key,
          documentId: group,
          repairGroup: group,
          title: `${group} ${groupTitle}`,
          displayTitle: `${group} ${groupTitle}`,
          assembly,
          treeGroups: [assembly],
          treePath: `${assembly} / ${group} ${groupTitle}`,
          operations: [],
          images: [],
          typeFamilies: new Set(),
        };
        groups.push(entry);
      }
      entry.typeFamilies.add(family);
      const operationMap = operationsByGroup.get(group);
      if (operationMap) {
        const existing = new Map(entry.operations.map((operation) => [operation.code, operation]));
        for (const operation of operationMap.values()) {
          const current = existing.get(operation.code);
          if (current) {
            for (const value of operation.timeUnits) current.timeUnits.add(value);
            for (const value of operation.quantities) current.quantities.add(value);
            for (const value of operation.families) current.families.add(value);
          } else {
            entry.operations.push(operation);
            existing.set(operation.code, operation);
          }
        }
      }
      for (const filename of familyImages) {
        if (entry.images.some((image) => image.filename.toLowerCase() === filename.toLowerCase())) continue;
        const figureNumber = index.imageFigures.get(aposKey(group, filename.toLowerCase())) || '';
        const figureTitle = figureNumber
          ? aposLocalizedValue(index.figureLabels, aposKey(group, figureNumber), locale, 'Bezeichnung', 'Kurzbezeichnung')
          : '';
        entry.images.push({ filename, figureNumber, figureTitle, typeFamily: family });
      }
    }
  }

  for (const entry of groups) {
    entry.operations = [...new Map(entry.operations.map((operation) => [operation.code, operation])).values()]
      .map((operation) => ({
        ...operation,
        quantities: [...operation.quantities].sort((a, b) => Number(a) - Number(b)),
        timeUnits: [...operation.timeUnits].sort((a, b) => Number(a) - Number(b)),
        typeFamilies: [...operation.families].sort(),
      }))
      .sort((left, right) => left.figureNumber.localeCompare(right.figureNumber) ||
        left.activityCode.localeCompare(right.activityCode) || left.code.localeCompare(right.code));
    entry.images.sort((left, right) => left.figureNumber.localeCompare(right.figureNumber) ||
      left.filename.localeCompare(right.filename));
    entry.typeFamilies = [...entry.typeFamilies].sort();
    delete entry.mergeKey;
  }

  if (!groups.some((entry) => entry.images.length)) warnings.push('No family-specific APOS illustrations were found for these repair groups.');
  groups.sort((left, right) => left.assembly.localeCompare(right.assembly) ||
    left.repairGroup.localeCompare(right.repairGroup));
  if (!groups.length) warnings.push('No APOS repair groups matched the selected vehicle.');
  return { groups, warnings: [...new Set(warnings)] };
}

function passKey(...parts) {
  return aposKey(...parts.map((part) => aposIdentifier(part).toUpperCase()));
}

function passPositionNumber(value) {
  return aposIdentifier(value).replace(/[^a-z0-9]/gi, '').toUpperCase().padStart(8, '0');
}

function passAposPosition(group, figure, activity, apIndex) {
  const parts = [group, figure, activity, apIndex].map((part) => aposIdentifier(part));
  if (parts.some((part) => !part)) return '';
  return parts.map((part) => part.padStart(2, '0')).join('').toUpperCase();
}

function passRange(fromValue, toValue) {
  const from = aposIdentifier(fromValue);
  const to = aposIdentifier(toValue);
  if (!from && !to) return '';
  if (from && to && from === to) return from;
  return `${from || '…'}–${to || '…'}`;
}

function passApplicability(database, makeCode, ids, locale) {
  const wanted = new Set([...ids].map(String));
  if (!wanted.size) return new Map();
  const chains = new Map();
  for (const row of database.rows('Abgrenzungskette')) {
    if (aposIdentifier(field(row, 'Marke')).toLowerCase() !== String(makeCode).toLowerCase()) continue;
    const id = aposIdentifier(field(row, 'Abgrenzung_ID'));
    const chainId = aposIdentifier(field(row, 'Abgrenzungskette_ID'));
    if (!wanted.has(id) || !chainId) continue;
    chains.set(passKey(id, chainId), {
      id,
      chainId,
      excluded: ['1', 'true', 'j', 'y'].includes(aposIdentifier(field(row, 'Ausgrenzung')).toLowerCase()),
      conditions: [],
    });
  }

  const conditionTables = [
    ['Modelljahr', (row) => {
      const range = passRange(field(row, 'Modelljahr_von'), field(row, 'Modelljahr_bis'));
      return range ? { kind: 'modelYear', from: aposIdentifier(field(row, 'Modelljahr_von')), to: aposIdentifier(field(row, 'Modelljahr_bis')) } : null;
    }],
    ['Fahrgestellnummer', (row) => {
      const range = passRange(field(row, 'Fahrgestellnummer_von'), field(row, 'Fahrgestellnummer_bis'));
      return range ? { kind: 'chassis', from: aposIdentifier(field(row, 'Fahrgestellnummer_von')), to: aposIdentifier(field(row, 'Fahrgestellnummer_bis')) } : null;
    }],
    ['Motor', (row) => {
      const codeValue = aposIdentifier(field(row, 'MKB'));
      const range = passRange(field(row, 'Nummer_von'), field(row, 'Nummer_bis'));
      return codeValue || range ? { kind: 'engine', code: codeValue, from: aposIdentifier(field(row, 'Nummer_von')), to: aposIdentifier(field(row, 'Nummer_bis')) } : null;
    }],
    ['Getriebe', (row) => {
      const codeValue = aposIdentifier(field(row, 'GKB'));
      const range = passRange(field(row, 'Nummer_von'), field(row, 'Nummer_bis'));
      return codeValue || range ? { kind: 'gearbox', code: codeValue, from: aposIdentifier(field(row, 'Nummer_von')), to: aposIdentifier(field(row, 'Nummer_bis')) } : null;
    }],
    ['Achsantrieb', (row) => {
      const codeValue = aposIdentifier(field(row, 'AKB'));
      return codeValue ? { kind: 'finalDrive', code: codeValue } : null;
    }],
    ['Verkaufstyp', (row) => {
      const codeValue = aposIdentifier(field(row, 'Verkaufstyp'));
      return codeValue ? { kind: 'salesType', code: codeValue } : null;
    }],
    ['PR_Nummer', (row) => {
      const codeValue = aposIdentifier(field(row, 'PR_Nummer'));
      return codeValue ? { kind: 'prCode', code: codeValue } : null;
    }],
  ];

  for (const [table, getCondition] of conditionTables) {
    for (const row of database.rows(table)) {
      if (aposIdentifier(field(row, 'Marke')).toLowerCase() !== String(makeCode).toLowerCase()) continue;
      const id = aposIdentifier(field(row, 'Abgrenzung_ID'));
      const chainId = aposIdentifier(field(row, 'Abgrenzungskette_ID'));
      const chain = chains.get(passKey(id, chainId));
      if (!chain) continue;
      const condition = getCondition(row);
      if (condition) chain.conditions.push(condition);
    }
  }

  const textIndex = new Map();
  for (const row of database.rows('Text')) {
    if (aposIdentifier(field(row, 'Marke')).toLowerCase() !== String(makeCode).toLowerCase()) continue;
    const id = aposIdentifier(field(row, 'Abgrenzung_ID'));
    const chainId = aposIdentifier(field(row, 'Abgrenzungskette_ID'));
    const chain = chains.get(passKey(id, chainId));
    if (!chain) continue;
    const textId = aposIdentifier(field(row, 'Text_ID'));
    const key = passKey(id, chainId, textId);
    const translations = textIndex.get(key) || new Map();
    translations.set(aposIdentifier(field(row, 'Sprachkennzeichen')).toLowerCase(), row);
    textIndex.set(key, translations);
  }
  for (const [key, translations] of textIndex) {
    const [id, chainId, textId] = key.split('\u0000');
    const chain = chains.get(passKey(id, chainId));
    const text = aposLocalizedValue(new Map([[key, translations]]), key, locale, 'Text');
    if (chain && text) chain.conditions.push({ kind: 'text', textId, value: text });
  }

  const result = new Map();
  for (const chain of chains.values()) {
    const list = result.get(chain.id) || [];
    const grouped = new Map();
    for (const condition of chain.conditions) {
      const values = grouped.get(condition.kind) || new Map();
      values.set(JSON.stringify(condition), condition);
      grouped.set(condition.kind, values);
    }
    list.push({
      ...chain,
      conditions: [...grouped].map(([kind, values]) => ({ kind, values: [...values.values()] })),
    });
    result.set(chain.id, list);
  }
  for (const [id, list] of result) {
    list.sort((left, right) => left.chainId.localeCompare(right.chainId));
    result.set(id, list);
  }
  return result;
}

function cachedPassPositionIndexes(database, makeCode, locale, groups, partsDatabase) {
  let databaseCache = passPositionIndexes.get(database);
  if (!databaseCache) {
    databaseCache = new Map();
    passPositionIndexes.set(database, databaseCache);
  }
  const key = JSON.stringify([
    String(makeCode).toUpperCase(),
    String(locale).toLowerCase(),
    [...groups].sort(),
    partsDatabase?.path || '',
  ]);
  if (databaseCache.has(key)) return databaseCache.get(key);

  const groupSet = new Set(groups);
  const packageLabelRows = database.rows('Paketbezeichnung').filter((row) =>
    aposIdentifier(field(row, 'Marke')).toUpperCase() === String(makeCode).toUpperCase() &&
    groupSet.has(aposIdentifier(field(row, 'Reparaturgruppe'))));
  const packageLabels = aposLabelIndex(packageLabelRows, ['Marke', 'Reparaturgruppe', 'Bildnummer']);
  const seasonLabels = aposLabelIndex(database.rows('Saisonbezeichnung'), ['Marke', 'Saison_ID']);
  const workLabels = new Map();
  const wantedPositions = new Set();
  const wantedVariants = new Set();
  const wantedBaseVariants = new Set();
  const recordsByPosition = new Map();

  for (const row of database.rows('Arbeitsposition')) {
    if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
    const group = aposIdentifier(field(row, 'Reparaturgruppe'));
    const position = passPositionNumber(field(row, 'Arbeitspositionsnummer'));
    if (!groupSet.has(group) || !position) continue;
    const selectors = [
      field(row, 'Marke'), group, field(row, 'Bildnummer'),
      field(row, 'Selektionskennzeichen1'), field(row, 'Selektionskennzeichen2'),
      field(row, 'Alternativgruppe_ID'), field(row, 'Alternative_ID'),
    ];
    const fullKey = passKey(...selectors);
    const baseKey = passKey(...selectors.slice(0, 5));
    wantedPositions.add(position);
    wantedVariants.add(fullKey);
    wantedBaseVariants.add(baseKey);
    const entries = recordsByPosition.get(position) || [];
    entries.push({
      row,
      fullKey,
      baseKey,
      group,
      figure: aposIdentifier(field(row, 'Bildnummer')),
      selector1: aposIdentifier(field(row, 'Selektionskennzeichen1')),
      selector2: aposIdentifier(field(row, 'Selektionskennzeichen2')),
      alternativeGroupId: aposIdentifier(field(row, 'Alternativgruppe_ID')),
      alternativeId: aposIdentifier(field(row, 'Alternative_ID')),
      position,
    });
    recordsByPosition.set(position, entries);
  }

  for (const row of database.rows('Arbeitspositionsbezeichnung')) {
    if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
    const position = passPositionNumber(field(row, 'Arbeitspositionsnummer'));
    if (!wantedPositions.has(position)) continue;
    const key = passKey(
      field(row, 'Marke'), field(row, 'Reparaturgruppe'), field(row, 'Bildnummer'),
      field(row, 'Selektionskennzeichen1'), field(row, 'Selektionskennzeichen2'),
      field(row, 'Alternativgruppe_ID'), field(row, 'Alternative_ID'), position,
    );
    const translations = workLabels.get(key) || new Map();
    translations.set(aposIdentifier(field(row, 'Sprachkennzeichen')).toLowerCase(), row);
    workLabels.set(key, translations);
  }

  const partsByVariant = new Map();
  const pseudoParts = new Map();
  if (database.hasTable('Pseudoersatzteil')) {
    for (const row of database.rows('Pseudoersatzteil')) {
      if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
      const pseudo = aposIdentifier(field(row, 'Pseudoersatzteilnummer'));
      const part = aposIdentifier(field(row, 'Ersatzteilnummer'));
      if (!pseudo || !part) continue;
      const list = pseudoParts.get(pseudo) || [];
      list.push(part);
      pseudoParts.set(pseudo, list);
    }
  }
  const partRowsByVariant = new Map();
  const wantedPartNumbers = new Set();
  for (const row of database.rows('Ersatzteilposition')) {
    if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
    const variantKey = passKey(
      field(row, 'Marke'), field(row, 'Reparaturgruppe'), field(row, 'Bildnummer'),
      field(row, 'Selektionskennzeichen1'), field(row, 'Selektionskennzeichen2'),
      field(row, 'Alternativgruppe_ID'), field(row, 'Alternative_ID'),
    );
    if (!wantedVariants.has(variantKey)) continue;
    const number = aposIdentifier(field(row, 'Ersatzteilnummer'));
    if (!number) continue;
    const item = {
      number,
      quantity: aposIdentifier(field(row, 'Menge')),
      unit: aposIdentifier(field(row, 'Mengeneinheit')),
      replacements: [...new Set(pseudoParts.get(number) || [])],
    };
    const list = partRowsByVariant.get(variantKey) || [];
    if (!list.some((part) => part.number === item.number && part.quantity === item.quantity && part.unit === item.unit)) {
      list.push(item);
    }
    partRowsByVariant.set(variantKey, list);
    wantedPartNumbers.add(number);
    for (const replacement of item.replacements) wantedPartNumbers.add(replacement);
  }
  const partLabels = new Map();
  if (partsDatabase?.hasTable('Ersatzteilbezeichnung') && wantedPartNumbers.size) {
    for (const row of partsDatabase.rows('Ersatzteilbezeichnung')) {
      if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
      const number = aposIdentifier(field(row, 'Ersatzteilnummer'));
      if (!wantedPartNumbers.has(number)) continue;
      const key = aposKey(String(makeCode).toUpperCase(), number);
      const translations = partLabels.get(key) || new Map();
      translations.set(aposIdentifier(field(row, 'Sprachkennzeichen')).toLowerCase(), row);
      partLabels.set(key, translations);
    }
  }
  for (const [variantKey, rows] of partRowsByVariant) {
    partsByVariant.set(variantKey, rows.map((part) => ({
      ...part,
      description: aposLocalizedValue(partLabels, aposKey(String(makeCode).toUpperCase(), part.number), locale, 'Bezeichnung'),
      replacements: part.replacements.map((number) => ({
        number,
        description: aposLocalizedValue(partLabels, aposKey(String(makeCode).toUpperCase(), number), locale, 'Bezeichnung'),
      })),
    })));
  }

  const packageByFigure = new Map();
  for (const row of database.rows('Paket')) {
    if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
    const group = aposIdentifier(field(row, 'Reparaturgruppe'));
    const figure = aposIdentifier(field(row, 'Bildnummer'));
    if (!groupSet.has(group)) continue;
    const key = passKey(makeCode, group, figure);
    packageByFigure.set(key, {
      title: aposLocalizedValue(packageLabels, aposKey(String(makeCode).toUpperCase(), group, figure), locale, 'Bezeichnung'),
      seasonId: aposIdentifier(field(row, 'Saison_ID')),
      applicabilityId: aposIdentifier(field(row, 'Abgrenzung_ID')),
    });
  }

  const packageDataByVariant = new Map();
  for (const row of database.rows('Paketdaten')) {
    if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
    const key = passKey(
      field(row, 'Marke'), field(row, 'Reparaturgruppe'), field(row, 'Bildnummer'),
      field(row, 'Selektionskennzeichen1'), field(row, 'Selektionskennzeichen2'),
    );
    if (!wantedBaseVariants.has(key)) continue;
    const id = aposIdentifier(field(row, 'Abgrenzung_ID'));
    if (!id) continue;
    const list = packageDataByVariant.get(key) || [];
    list.push(id);
    packageDataByVariant.set(key, list);
  }

  const alternativeApplicability = new Map();
  for (const row of database.rows('Alternative')) {
    if (aposIdentifier(field(row, 'Marke')).toUpperCase() !== String(makeCode).toUpperCase()) continue;
    const key = passKey(
      field(row, 'Marke'), field(row, 'Reparaturgruppe'), field(row, 'Bildnummer'),
      field(row, 'Selektionskennzeichen1'), field(row, 'Selektionskennzeichen2'),
      field(row, 'Alternativgruppe_ID'), field(row, 'Alternative_ID'),
    );
    if (!wantedVariants.has(key)) continue;
    const id = aposIdentifier(field(row, 'Abgrenzung_ID'));
    if (!id) continue;
    const list = alternativeApplicability.get(key) || [];
    list.push(id);
    alternativeApplicability.set(key, list);
  }

  const applicabilityIds = new Set();
  for (const entry of packageByFigure.values()) if (entry.applicabilityId) applicabilityIds.add(entry.applicabilityId);
  for (const ids of packageDataByVariant.values()) for (const id of ids) applicabilityIds.add(id);
  for (const ids of alternativeApplicability.values()) for (const id of ids) applicabilityIds.add(id);
  const applicabilityById = passApplicability(database, makeCode, applicabilityIds, locale);

  const result = { recordsByPosition, workLabels, partsByVariant, packageByFigure, packageDataByVariant, alternativeApplicability, applicabilityById, seasonLabels, makeCode, locale };
  databaseCache.set(key, result);
  while (databaseCache.size > 6) databaseCache.delete(databaseCache.keys().next().value);
  return result;
}

function attachPassDetails(groups, database, partsDatabase, locale, makeCode) {
  if (!database.hasTable('Arbeitsposition')) return { matched: 0, variants: 0, parts: 0 };
  const pass = cachedPassPositionIndexes(database, makeCode, locale, groups.map((item) => item.repairGroup), partsDatabase);
  let matched = 0;
  let variantCount = 0;
  let partCount = 0;
  for (const group of groups) {
    const operationsByPosition = new Map(group.operations.map((operation) => {
      const position = passAposPosition(group.repairGroup, operation.figureNumber, operation.activityCode,
        operation.code.split('-').at(-1));
      return [position, operation];
    }).filter(([position]) => position));
    const variantsByOperation = new Map();
    for (const [position, operation] of operationsByPosition) {
      const records = pass.recordsByPosition.get(position) || [];
      if (!records.length) continue;
      const variants = variantsByOperation.get(operation) || new Map();
      for (const entry of records) {
        const workLabelKey = passKey(
          makeCode, group.repairGroup, operation.figureNumber, entry.selector1, entry.selector2,
          entry.alternativeGroupId, entry.alternativeId, position,
        );
        const workDescription = aposLocalizedValue(pass.workLabels, workLabelKey, locale, 'Bezeichnung');
        let variant = variants.get(entry.fullKey);
        if (!variant) {
          const packageInfo = pass.packageByFigure.get(passKey(makeCode, group.repairGroup, entry.figure));
          const scopes = [];
          const addScope = (scope, id) => {
            if (!id) return;
            const chains = pass.applicabilityById.get(String(id)) || [];
            if (!chains.length) return;
            const key = `${scope}\u0000${id}`;
            if (!scopes.some((item) => item.key === key)) scopes.push({ key, scope, id, chains });
          };
          addScope('package', packageInfo?.applicabilityId);
          for (const id of pass.packageDataByVariant.get(entry.baseKey) || []) addScope('packageVariant', id);
          for (const id of pass.alternativeApplicability.get(entry.fullKey) || []) addScope('alternative', id);
          const season = packageInfo?.seasonId
            ? aposLocalizedValue(pass.seasonLabels, aposKey(String(makeCode).toUpperCase(), packageInfo.seasonId), locale, 'Bezeichnung')
            : '';
          variant = {
            selector1: entry.selector1,
            selector2: entry.selector2,
            alternativeGroupId: entry.alternativeGroupId,
            alternativeId: entry.alternativeId,
            packageTitle: packageInfo?.title || '',
            season,
            workDescriptions: new Set(),
            parts: pass.partsByVariant.get(entry.fullKey) || [],
            applicability: scopes.map(({ key: scopeKey, ...scope }) => ({ ...scope, key: scopeKey })),
          };
          variants.set(entry.fullKey, variant);
        }
        if (workDescription) variant.workDescriptions.add(workDescription);
      }
      if (variants.size) variantsByOperation.set(operation, variants);
    }
    for (const operation of group.operations) {
      const variants = variantsByOperation.get(operation);
      if (!variants?.size) continue;
      operation.passVariants = [...variants.values()]
        .map((variant) => ({ ...variant, workDescriptions: [...variant.workDescriptions] }))
        .sort((left, right) => left.selector1.localeCompare(right.selector1) ||
          left.selector2.localeCompare(right.selector2) || left.alternativeId.localeCompare(right.alternativeId));
      matched += 1;
      variantCount += operation.passVariants.length;
      partCount += operation.passVariants.reduce((sum, variant) => sum + variant.parts.length, 0);
    }
  }
  return { matched, variants: variantCount, parts: partCount };
}

function slpIdentity(row) {
  return ['Typschluessel', 'Mj_von', 'Mj_bis', 'Nr']
    .map((name) => (code(field(row, name)) || '').toLowerCase())
    .join('\u0000');
}

function slpYear(database, value) {
  const source = code(value);
  if (!source) return null;
  if (/^\d{4}$/.test(source)) return Number(source);
  const match = database.rows('MODELLJAHR').find((row) =>
    (code(field(row, 'Modelljahr_codiert')) || '').toLowerCase() === source.toLowerCase(),
  );
  const year = code(field(match || {}, 'Modelljahr'));
  return /^\d{4}$/.test(year || '') ? Number(year) : null;
}

function applicableCurrentFlowDiagrams(database, selection, archive) {
  const requiredTables = ['STROMLAUFPLAN', 'STROMLAUFPLAN_BEZEICHNUNG'];
  const missing = requiredTables.filter((table) => !database.hasTable(table));
  if (missing.length) {
    return { diagrams: [], warnings: [`Current-flow-diagram index is missing table(s): ${missing.join(', ')}.`] };
  }

  const warnings = [];
  const planRows = database.rows('STROMLAUFPLAN');
  const descriptions = database.rows('STROMLAUFPLAN_BEZEICHNUNG');
  const pageRows = database.rows('SEITEN_BEZEICHNUNG');
  const vehicleTypes = selectedVehicleTypeCodes(selection).map((value) => value.toLowerCase());
  const selectedYear = /^\d{4}$/.test(String(selection.modelYear || '')) ? Number(selection.modelYear) : null;
  const selectedEngine = code(selection.engineCode);
  const descriptionIndex = new Map();
  for (const row of descriptions) {
    const key = slpIdentity(row);
    const bucket = descriptionIndex.get(key) || [];
    bucket.push(row);
    descriptionIndex.set(key, bucket);
  }
  const pageIndex = new Map();
  for (const row of pageRows) {
    const key = slpIdentity(row);
    const bucket = pageIndex.get(key) || [];
    bucket.push(row);
    pageIndex.set(key, bucket);
  }

  const diagrams = [];
  const seen = new Set();
  for (const plan of planRows) {
    const vehicleType = code(field(plan, 'Typschluessel'));
    // Older indexes store type keys as SQL LIKE patterns, e.g. "8D%".
    if (vehicleTypes.length && !vehicleTypes.some((type) => matchesCode(vehicleType, type))) continue;
    if (hasField(plan, 'Sprachkennzeichen') &&
        (code(field(plan, 'Sprachkennzeichen')) || '').toLowerCase() !== archive.locale.toLowerCase()) continue;
    if (Number.isFinite(selectedYear)) {
      const start = slpYear(database, field(plan, 'Mj_von_num', 'Modelljahr_von_num')) ||
        slpYear(database, field(plan, 'Mj_von'));
      const end = slpYear(database, field(plan, 'Mj_bis_num', 'Modelljahr_bis_num')) ||
        slpYear(database, field(plan, 'Mj_bis'));
      if ((start && selectedYear < start) || (end && selectedYear > end)) continue;
    }

    const identity = slpIdentity(plan);
    const planDescriptions = descriptionIndex.get(identity) || [];
    const applicableDescriptions = planDescriptions.filter((row) => matchesCode(field(row, 'MKB'), selectedEngine));
    if (selectedEngine && planDescriptions.length && !applicableDescriptions.length) continue;
    const preferredDescriptions = applicableDescriptions.length ? applicableDescriptions : planDescriptions;
    preferredDescriptions.sort((left, right) => {
      const leftEngine = code(field(left, 'MKB')) || '';
      const rightEngine = code(field(right, 'MKB')) || '';
      const leftSpecificity = selectedEngine && leftEngine.toLowerCase() === selectedEngine.toLowerCase() ? 0 : wildcard(leftEngine) ? 1 : 2;
      const rightSpecificity = selectedEngine && rightEngine.toLowerCase() === selectedEngine.toLowerCase() ? 0 : wildcard(rightEngine) ? 1 : 2;
      return leftSpecificity - rightSpecificity;
    });
    const title = code(field(preferredDescriptions[0] || {}, 'Stromlaufplan')) ||
      `Current flow diagram ${code(field(plan, 'Nr')) || ''}`.trim();
    const filename = code(field(plan, 'Filename'));
    if (!filename || !/^[a-z0-9_.-]+\.htm$/i.test(filename)) continue;
    const diagramKey = `${identity}\u0000${filename.toLowerCase()}`;
    if (seen.has(diagramKey)) continue;
    seen.add(diagramKey);
    const pages = (pageIndex.get(identity) || [])
      .filter((row) => !hasField(row, 'Sprachkennzeichen') ||
        (code(field(row, 'Sprachkennzeichen')) || '').toLowerCase() === archive.locale.toLowerCase())
      .map((row) => {
        const pageId = code(field(row, 'Seiten_id'));
        const pageNumber = code(field(row, 'Seite'));
        return {
          pageId: pageId && /^[a-z0-9_-]+$/i.test(pageId) ? pageId : '',
          pageNumber: pageNumber || '',
          title: code(field(row, 'Seiteninhalt')) || `Page ${pageNumber || ''}`.trim(),
        };
      })
      .filter((page, index, list) => list.findIndex((candidate) =>
        candidate.pageId === page.pageId && candidate.title === page.title) === index)
      .sort((left, right) => Number(left.pageNumber) - Number(right.pageNumber) || left.title.localeCompare(right.title));
    diagrams.push({
      diagramId: `${vehicleType || ''}:${code(field(plan, 'Nr')) || ''}:${filename}`,
      title,
      filename,
      memberPath: `docs/slp/${archive.brandCode}/${archive.locale}/${filename}`,
      vehicleType: vehicleType || '',
      modelYearFrom: slpYear(database, field(plan, 'Mj_von_num', 'Mj_von')),
      modelYearTo: slpYear(database, field(plan, 'Mj_bis_num', 'Mj_bis')),
      engineCodes: [...new Set(preferredDescriptions.map((row) => (code(field(row, 'MKB')) || '').toUpperCase()).filter((value) => value && !wildcard(value)))],
      pages,
    });
  }

  diagrams.sort((left, right) => left.title.localeCompare(right.title) || left.filename.localeCompare(right.filename));
  if (!pageRows.length) warnings.push('The SLP index has no page-description table; diagrams are listed without page links.');
  if ((selection.gearboxCode || selection.finalDriveCode) && diagrams.length) {
    warnings.push('The current-flow-diagram index does not include gearbox or final-drive applicability fields.');
  }
  if (!diagrams.length) warnings.push('No matching current-flow diagrams were found for this vehicle selection.');
  return { diagrams, warnings };
}

function documentTitle(row) {
  for (const name of ['ukap_bez', 'kap_bez', 'hkap_bez', 'rg_bez', 'bg_bez', 'og_bez']) {
    const value = code(field(row, name));
    if (value) return value;
  }
  const name = code(field(row, 'name'));
  return name ? name.split('::', 1)[0] : 'Untitled repair document';
}

function wiReference(row, family = 'rl') {
  const name = code(field(row, 'name'));
  if (!name) return null;
  const normalized = name.replaceAll('\\', '/');
  const archiveName = normalized.split('::', 1)[0].split('?', 1)[0];
  const leaf = archiveName.split('/').pop();
  if (!leaf || !leaf.toLowerCase().endsWith('.wi')) return null;
  const separator = normalized.indexOf('::');
  const stream = separator >= 0
    ? normalized.slice(separator + 2).split('?', 1)[0]
    : `${code(field(row, 'dokument_id'))}.xml`;
  if (!stream.toLowerCase().endsWith('.xml') || /[\\/]/.test(stream)) return null;
  const folder = family === 'ki2' ? 'ki' : family;
  return { memberPath: `docs/${folder}/${leaf}`, xmlStream: stream };
}

function foldIndexedManualText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function repairGroupLabel(row) {
  const groupCode = code(field(row, 'rg_id', 'repair group code'));
  const groupName = code(field(row, 'rg_bez', 'repair group name'));
  const displayCode = groupCode && /^\d+$/.test(groupCode) ? groupCode.padStart(2, '0') : groupCode;
  if (!displayCode) return groupName;
  if (!groupName) return displayCode;
  const hasCodePrefix = groupName.toLowerCase().startsWith(displayCode.toLowerCase()) &&
    /^[\s.:/-]/.test(groupName[displayCode.length] || '');
  return hasCodePrefix ? groupName : `${displayCode} ${groupName}`;
}

function metadataTreeGroups(row) {
  const levels = [
    code(field(row, 'og_bez')),
    code(field(row, 'bg_bez')),
    repairGroupLabel(row),
    code(field(row, 'hkap_bez')),
    code(field(row, 'kap_bez')),
    code(field(row, 'ukap_bez')),
  ].filter(Boolean);
  return levels.slice(0, -1);
}

function completeParentGroups(metadataGroups, parentGroups) {
  if (!metadataGroups.length) return parentGroups;
  let matchingIndex = 0;
  for (const label of parentGroups) {
    if (label.toLowerCase() === metadataGroups[matchingIndex]?.toLowerCase()) matchingIndex += 1;
  }
  return matchingIndex === metadataGroups.length ? parentGroups : metadataGroups;
}

function applicableDocuments(database, vehicle, family = 'rl') {
  const familyLabel = family === 'igg' ? 'IGG' : family === 'ki2' ? 'KI2' : 'Repair';
  const applications = database.rows('wi_dokument_fzg');
  const documents = database.rows('wi_dokument');
  if (!applications.length || !documents.length) {
    return { documents: [], warnings: [`The selected locale does not contain the expected ${familyLabel} index tables.`] };
  }

  const warnings = [];
  for (const [key, descriptionText] of [['marke', 'make'], ['vtyp', 'vehicle type']]) {
    if (!hasField(applications[0], key)) {
      warnings.push(`${familyLabel} index has no ${descriptionText} applicability field; results may be broader.`);
    }
  }
  if (!hasField(applications[0], 'dokument_id')) {
    return { documents: [], warnings: [...warnings, `${familyLabel} index has no document identifier field, so entries cannot be linked.`] };
  }
  for (const [key, selected, label] of [
    ['mkb', vehicle.engineCode, 'engine'],
    ['gkb', vehicle.gearboxCode, 'gearbox'],
    ['gtyp', vehicle.gearboxType, 'gearbox type'],
  ]) {
    if (selected && !hasField(applications[0], key)) {
      warnings.push(`${familyLabel} index has no ${label} field; that selection cannot narrow results.`);
    }
  }
  if (vehicle.modelYear && !hasField(applications[0], 'mj_von', 'year from', 'model year from') &&
      !hasField(applications[0], 'mj_bis', 'year to', 'model year to')) {
    warnings.push(`${familyLabel} index has no model-year interval fields; the selected year cannot narrow results.`);
  }

  const matchingIds = new Set();
  const vehicleTypes = selectedVehicleTypeCodes(vehicle);
  for (const row of applications) {
    if (!matchesCode(field(row, 'marke'), vehicle.makeCode)) continue;
    if (vehicleTypes.length && !vehicleTypes.some((vehicleType) => matchesCode(field(row, 'vtyp'), vehicleType))) continue;
    if (!matchesCode(field(row, 'mkb'), vehicle.engineCode)) continue;
    if (!matchesCode(field(row, 'gkb'), vehicle.gearboxCode)) continue;
    if (vehicle.gearboxType && hasField(applications[0], 'gtyp') && !matchesCode(field(row, 'gtyp'), vehicle.gearboxType)) continue;
    if (!matchesYear(row, vehicle.modelYear)) continue;
    const id = code(field(row, 'dokument_id'));
    if (id) matchingIds.add(id);
  }

  const documentMap = new Map();
  for (const row of documents) {
    const id = code(field(row, 'dokument_id'));
    if (id) documentMap.set(id, row);
  }
  const selectedRows = [...matchingIds].map((id) => documentMap.get(id)).filter(Boolean);
  const paths = new Map();
  for (const row of selectedRows) {
    const id = code(field(row, 'dokument_id'));
    const labels = [];
    const visited = new Set();
    let current = row;
    while (current) {
      const currentId = code(field(current, 'dokument_id')) || '';
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const label = documentTitle(current);
      if (!labels.length || labels[labels.length - 1] !== label) labels.push(label);
      const parentId = code(field(current, 'parent_dokument_id'));
      current = parentId ? documentMap.get(parentId) : null;
    }
    const parentGroups = labels.slice(1).reverse();
    const treeGroups = completeParentGroups(metadataTreeGroups(row), parentGroups);
    if (treeGroups[0]?.toLowerCase() !== 'overview') treeGroups.unshift('Overview');
    const fullPath = [...treeGroups, documentTitle(row)];
    const uniquePath = fullPath.filter((label, index) => index === 0 || label !== fullPath[index - 1]);
    paths.set(id, { treeGroups, treePath: uniquePath.join(' / ') });
  }

  const result = selectedRows.flatMap((row) => {
    const id = code(field(row, 'dokument_id'));
    const reference = wiReference(row, family);
    if (!id || !reference) return [];
    const hierarchy = paths.get(id) || { treeGroups: [], treePath: documentTitle(row) };
    return [{
      documentId: id,
      dataGroup: family === 'rl' ? 'repair' : family,
      extId: code(field(row, 'ext_id')) || '',
      repairGroup: code(field(row, 'rg_id')) || '',
      title: documentTitle(row),
      treePath: hierarchy.treePath,
      treeGroups: hierarchy.treeGroups,
      ...reference,
    }];
  }).sort((a, b) => a.treePath.localeCompare(b.treePath) || a.documentId.localeCompare(b.documentId));

  if (!result.length) warnings.push(`No matching ${familyLabel} .wi documents were found for this vehicle selection.`);
  return { documents: result, warnings };
}

function decodeXml(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const littleEndian = Buffer.from(bytes.subarray(2));
    for (let index = 0; index + 1 < littleEndian.length; index += 2) {
      const value = littleEndian[index];
      littleEndian[index] = littleEndian[index + 1];
      littleEndian[index + 1] = value;
    }
    return littleEndian.toString('utf16le');
  }
  if (bytes.length > 4 && bytes[1] === 0 && bytes[3] === 0) return bytes.toString('utf16le');
  return bytes.toString('utf8').replace(/^\uFEFF/, '');
}

function htmlText(value) {
  const namedEntities = {
    amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"',
    Aacute: 'Á', Auml: 'Ä', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Ouml: 'Ö',
    Uacute: 'Ú', Uuml: 'Ü', aacute: 'á', auml: 'ä', eacute: 'é', iacute: 'í',
    oacute: 'ó', ouml: 'ö', scaron: 'š', Scaron: 'Š', szlig: 'ß', uacute: 'ú',
    uuml: 'ü', yacute: 'ý', Yacute: 'Ý',
    bdquo: '„', copy: '©', deg: '°', emsp: ' ', ensp: ' ', hellip: '…',
    laquo: '«', ldquo: '“', micro: 'µ', mdash: '—', ndash: '–',
    plusmn: '±', raquo: '»', rarr: '→', reg: '®', rsquo: '’', sect: '§',
    trade: '™', frac14: '¼', frac34: '¾', sup2: '²', alpha: 'α', beta: 'β',
    Ocirc: 'Ô',
  };
  return String(value || '')
    .replace(/<!--([\s\S]*?)-->/g, ' ')
    .replace(/<br\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (entity, codePoint) => {
      if (codePoint[0] === '#') {
        const value = codePoint[1].toLowerCase() === 'x'
          ? Number.parseInt(codePoint.slice(2), 16)
          : Number.parseInt(codePoint.slice(1), 10);
        return Number.isFinite(value) && value > 0 && value <= 0x10ffff
          ? String.fromCodePoint(value)
          : entity;
      }
      return namedEntities[codePoint] || namedEntities[codePoint.toLowerCase()] || entity;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function llfPageTitle(html) {
  const heading = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1];
  const documentTitle = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
  return htmlText(heading) || htmlText(documentTitle);
}

class ElsaDataService {
  constructor(source, { vehicleIndexRoot = null, onVehicleIndexBuilding = null } = {}) {
    this.source = source;
    this.vehicleIndexRoot = vehicleIndexRoot;
    this.onVehicleIndexBuilding = onVehicleIndexBuilding;
    this.databases = new Map();
    this.packageMakeCodesCache = new Map();
    this.vehicleCatalogs = new Map();
    this.compounds = new Map();
    this.compoundReferenceIndexes = new WeakMap();
    this.crossCompoundReferenceIndexes = new Map();
    this.indexedManualTargetIndexes = new Map();
  }

  async refreshDataPackage(dataPackage) {
    if (typeof this.source.refreshPackage !== 'function') return dataPackage;
    const refreshed = await this.source.refreshPackage(dataPackage);
    if (refreshed.changed) {
      const prefix = `${dataPackage.id}\u0000`;
      for (const cache of [this.packageMakeCodesCache, this.vehicleCatalogs]) {
        for (const key of cache.keys()) {
          if (key.startsWith(prefix)) cache.delete(key);
        }
      }
    }
    if (!refreshed.dataPackage) throw new Error(`Dataset ${dataPackage.label} is no longer available.`);
    return refreshed.dataPackage;
  }

  vehicleIndexFilePath(dataPackage, locale) {
    if (!this.vehicleIndexRoot) return null;
    const key = `${dataPackage.id}\u0000${String(locale).toLowerCase()}`;
    const filename = crypto.createHash('sha256').update(key).digest('hex');
    return path.join(this.vehicleIndexRoot, `${filename}.json`);
  }

  async vehicleIndexFingerprint(dataPackage, locale) {
    const localeKey = String(locale).toLowerCase();
    const inputPaths = [
      dataPackage.elfiPath,
      ...dataPackage.repairs.filter((archive) => archive.locale.toLowerCase() === localeKey)
        .map((archive) => archive.path),
      ...(dataPackage.iggArchives || []).filter((archive) => archive.locale.toLowerCase() === localeKey)
        .map((archive) => archive.path),
      ...(dataPackage.ki2Archives || []).filter((archive) => archive.locale.toLowerCase() === localeKey)
        .map((archive) => archive.path),
      ...(dataPackage.snkArchives || []).filter((archive) => archive.locale.toLowerCase() === localeKey)
        .map((archive) => archive.path),
      ...(dataPackage.slpArchives || []).filter((archive) => archive.kind === 'data' &&
        archive.locale?.toLowerCase() === localeKey).map((archive) => archive.path),
      ...(dataPackage.hs2Archives || []).filter((archive) => archive.locale?.toLowerCase() === localeKey)
        .map((archive) => archive.path),
      ...(dataPackage.wtArchives || []).filter((archive) => archive.locale?.toLowerCase() === localeKey)
        .map((archive) => archive.path),
    ].filter(Boolean);
    const files = [];
    for (const inputPath of [...new Set(inputPaths)].sort()) {
      const stat = await fs.stat(inputPath);
      files.push([inputPath, stat.size, stat.mtimeMs, stat.ctimeMs]);
    }
    return JSON.stringify({ version: VEHICLE_INDEX_VERSION, root: dataPackage.root, locale: localeKey, files });
  }

  async readVehicleIndex(dataPackage, locale, fingerprint) {
    const indexPath = this.vehicleIndexFilePath(dataPackage, locale);
    if (!indexPath) return null;
    try {
      const saved = JSON.parse(await fs.readFile(indexPath, 'utf8'));
      if (saved.version !== VEHICLE_INDEX_VERSION || saved.packageId !== dataPackage.id ||
          saved.locale !== String(locale).toLowerCase() || saved.fingerprint !== fingerprint ||
          !saved.catalog || !Array.isArray(saved.catalog.makes) || !Array.isArray(saved.catalog.models) ||
          !Array.isArray(saved.catalog.sales) || !Array.isArray(saved.catalog.variants) ||
          !saved.catalog.sales.every((sale) => Object.hasOwn(sale, 'salesModelCode')) ||
          !Array.isArray(saved.catalog.notes) || !saved.catalog.descriptions ||
          !Array.isArray(saved.catalog.gearboxTypes)) return null;
      return saved.catalog;
    } catch {
      return null;
    }
  }

  async writeVehicleIndex(dataPackage, locale, fingerprint, catalog) {
    const indexPath = this.vehicleIndexFilePath(dataPackage, locale);
    if (!indexPath) return;
    await fs.mkdir(this.vehicleIndexRoot, { recursive: true });
    const temporaryPath = `${indexPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporaryPath, `${JSON.stringify({
        version: VEHICLE_INDEX_VERSION,
        packageId: dataPackage.id,
        locale: String(locale).toLowerCase(),
        fingerprint,
        catalog,
      })}\n`, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporaryPath, indexPath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true });
      throw error;
    }
  }

  async vehicleCatalog(dataPackage, locale, { notifyIndexing = false } = {}) {
    dataPackage = await this.refreshDataPackage(dataPackage);
    const localeKey = String(locale).toLowerCase();
    const cacheKey = `${dataPackage.id}\u0000${localeKey}`;
    const fingerprint = await this.vehicleIndexFingerprint(dataPackage, localeKey);
    const cached = this.vehicleCatalogs.get(cacheKey);
    if (cached?.fingerprint === fingerprint) return cached.loading;

    const loading = (async () => {
      const catalog = await this.readVehicleIndex(dataPackage, localeKey, fingerprint);
      const makeCacheKey = `${dataPackage.id}\u0000${localeKey}`;
      if (catalog) {
        this.packageMakeCodesCache.set(makeCacheKey, catalog.supportedMakeCodes === null
          ? null
          : new Set(catalog.supportedMakeCodes || []));
        return catalog;
      }

      this.packageMakeCodesCache.delete(makeCacheKey);
      if (notifyIndexing) {
        this.onVehicleIndexBuilding?.({ locale: localeKey, packageLabel: dataPackage.label });
      }
      const databasePath = await this.source.elfiDatabasePath(dataPackage);
      const database = await this.database(databasePath);
      const supportedMakeCodes = await this.packageMakeCodes(dataPackage, localeKey, database);
      const freshCatalog = buildVehicleCatalog(database, localeKey, supportedMakeCodes);
      this.packageMakeCodesCache.set(makeCacheKey, supportedMakeCodes);
      if (this.vehicleIndexRoot) {
        try {
          await this.writeVehicleIndex(dataPackage, localeKey, fingerprint, freshCatalog);
        } catch (error) {
          console.warn(`Could not persist vehicle search index for ${dataPackage.label}:`, error);
        }
      }
      return freshCatalog;
    })();
    this.vehicleCatalogs.set(cacheKey, { fingerprint, loading });
    try {
      return await loading;
    } catch (error) {
      if (this.vehicleCatalogs.get(cacheKey)?.loading === loading) this.vehicleCatalogs.delete(cacheKey);
      throw error;
    }
  }

  async prepareVehicleIndexes(packageIds, locale, { notifyIndexing = false } = {}) {
    const warnings = [];
    for (const packageId of packageIds) {
      const dataPackage = this.source.package(packageId);
      if (!this.source.locales(dataPackage).some((item) => item.toLowerCase() === String(locale).toLowerCase())) continue;
      try {
        await this.vehicleCatalog(dataPackage, locale, { notifyIndexing });
      } catch (error) {
        warnings.push(`${dataPackage.label}: Vehicle search index could not be prepared (${error.message || 'vehicle data unavailable'}).`);
      }
    }
    this.databases.clear();
    return warnings;
  }

  async removeVehicleIndexesForPackages(packageIds) {
    if (!this.vehicleIndexRoot) return;
    const ids = new Set(packageIds);
    if (!ids.size) return;
    let entries;
    try {
      entries = await fs.readdir(this.vehicleIndexRoot, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    await Promise.all(entries.filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map(async (entry) => {
        const indexPath = path.join(this.vehicleIndexRoot, entry.name);
        try {
          const saved = JSON.parse(await fs.readFile(indexPath, 'utf8'));
          if (ids.has(saved.packageId)) await fs.rm(indexPath, { force: true });
        } catch {
          // A corrupt index is disposable; leave it for normal rebuild handling.
        }
      }));
  }

  async compound(path) {
    if (!this.compounds.has(path)) {
      const loading = Promise.resolve().then(() => CFB.read(path, { type: 'file' })).catch((error) => {
        this.compounds.delete(path);
        throw error;
      });
      this.compounds.set(path, loading);
      while (this.compounds.size > 3) this.compounds.delete(this.compounds.keys().next().value);
    }
    return this.compounds.get(path);
  }

  compoundReferenceIndex(compound) {
    if (this.compoundReferenceIndexes.has(compound)) return this.compoundReferenceIndexes.get(compound);
    const index = new Map();
    for (const entry of compound.FileIndex) {
      if (entry.type !== 2 || !/\.xml$/i.test(entry.name)) continue;
      const xml = decodeXml(Buffer.from(entry.content));
      for (const match of xml.matchAll(/<[a-z][\w:.-]*\b[^>]*\sid\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi)) {
        const id = match[1] || match[2];
        if (!index.has(id.toLowerCase())) index.set(id.toLowerCase(), entry.name);
      }
    }
    this.compoundReferenceIndexes.set(compound, index);
    return index;
  }

  referenceTargets(compound, xml) {
    const index = this.compoundReferenceIndex(compound);
    const targets = new Set([
      ...xml.matchAll(/<qv-[a-z-]+\b[^>]*\sziel\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi),
      // Legacy WRKSHOPM documents link to another document's root ID.
      ...xml.matchAll(/<idref\b[^>]*\sdokument\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi),
    ].map((match) => match[1] || match[2]));
    return Object.fromEntries([...targets].map((id) => [id, index.get(id.toLowerCase()) || null]));
  }

  async crossCompoundReferenceIndex(dataPackage, locale, selection, documents, archive, dataGroup = 'repair') {
    const key = JSON.stringify([dataPackage.id, dataGroup, archive.filename, String(locale).toLowerCase(), selection]);
    if (this.crossCompoundReferenceIndexes.has(key)) {
      return this.crossCompoundReferenceIndexes.get(key);
    }

    const loading = (async () => {
      const index = new Map();
      const documentLocations = new Set(documents.map((document) =>
        `${document.memberPath}\u0000${document.xmlStream}`));
      const members = [...new Set(documents.map((document) => document.memberPath))];
      for (const memberPath of members) {
        const compoundPath = await this.source.extractMember(archive.path, memberPath);
        const compound = await this.compound(compoundPath);
        for (const [targetId, streamName] of this.compoundReferenceIndex(compound)) {
          const normalizedTargetId = targetId.toLowerCase();
          if (documentLocations.has(`${memberPath}\u0000${streamName}`) && !index.has(normalizedTargetId)) {
            index.set(normalizedTargetId, { memberPath, streamName });
          }
        }
      }
      return index;
    })().catch((error) => {
      this.crossCompoundReferenceIndexes.delete(key);
      throw error;
    });

    this.crossCompoundReferenceIndexes.set(key, loading);
    while (this.crossCompoundReferenceIndexes.size > 2) {
      this.crossCompoundReferenceIndexes.delete(this.crossCompoundReferenceIndexes.keys().next().value);
    }
    return loading;
  }

  async indexedManualDocumentContext(dataGroup, packageId, locale, selection, documentId) {
    if (!['repair', 'igg', 'ki2'].includes(dataGroup)) throw new Error('The indexed manual group is invalid.');
    const dataPackage = this.source.package(packageId);
    let archive;
    let result;
    if (dataGroup === 'repair') {
      const opened = await this.repairDatabase(dataPackage, locale, selection.makeCode);
      archive = opened.archive;
      result = applicableDocuments(opened.database, selection, 'rl');
    } else {
      const opened = await this.indexedManualDocuments(packageId, dataGroup, locale, selection);
      archive = opened.archive;
      result = opened;
    }
    const document = result.documents.find((item) => item.documentId === String(documentId));
    if (!document) throw new Error('That document is no longer applicable to the selected vehicle. Find the documents again.');
    const compoundPath = await this.source.extractMember(archive.path, document.memberPath);
    return {
      dataPackage,
      document,
      documents: result.documents,
      archive,
      compound: await this.compound(compoundPath),
    };
  }

  async readCompoundStream(dataPackage, document, compound, streamName) {
    const entry = CFB.find(compound, streamName);
    if (!entry?.content) throw new Error(`Could not find ${streamName} in the selected manual document.`);
    const xml = decodeXml(Buffer.from(entry.content));
    const imageNamesByKey = new Map([...xml.matchAll(/<(?:bild|image)\b[^>]*\bname=(?:"([^"]+)"|'([^']+)')/gi)]
      .map((match) => match[1] || match[2])
      .map((name) => [name.toLowerCase(), name]));
    const images = {};
    const missingImages = [];
    const imageNames = [...imageNamesByKey.values()];
    for (let offset = 0; offset < imageNames.length; offset += 4) {
      await Promise.all(imageNames.slice(offset, offset + 4).map(async (name) => {
        try {
          const image = await this.source.imageData(dataPackage, name);
          if (image) images[name.toLowerCase()] = image;
          else missingImages.push(name);
        } catch {
          missingImages.push(name);
        }
      }));
    }
    return {
      packageId: dataPackage.id,
      documentId: document.documentId,
      dataGroup: document.dataGroup || 'repair',
      memberPath: document.memberPath,
      title: document.title,
      treePath: document.treePath,
      streamName,
      xml,
      images,
      missingImages,
      referenceTargets: this.referenceTargets(compound, xml),
    };
  }

  async database(path) {
    if (!this.databases.has(path)) {
      const loading = AccessDatabase.open(path).catch((error) => {
        this.databases.delete(path);
        throw error;
      });
      this.databases.set(path, loading);
    }
    return this.databases.get(path);
  }

  async elfiDatabase(dataPackage) {
    const path = await this.source.elfiDatabasePath(dataPackage);
    return this.database(path);
  }

  async validateDataset(dataPackage) {
    if (!this.source.locales(dataPackage).length) {
      throw new Error('No supported language data was found.');
    }
    const database = await AccessDatabase.open(await this.source.elfiDatabasePath(dataPackage));
    const hasSalesModels = database.rows('VERKAUFSMODELL').some((row) =>
      code(field(row, 'Marke', 'make')) && salesModelIdentity(database, row));
    if (!hasSalesModels) {
      throw new Error('The vehicle database contains no usable sales models.');
    }
  }

  async repairDatabase(dataPackage, locale, makeCode = '') {
    const archive = this.source.repairArchive(dataPackage, locale, makeCode);
    const path = await this.source.repairDatabasePath(dataPackage, archive);
    return { archive, database: await this.database(path) };
  }

  async indexedManualDatabase(dataPackage, family, locale, makeCode = '') {
    const archive = this.source.indexedManualArchive(dataPackage, family, locale, makeCode);
    if (!archive) {
      throw new Error(`Package ${dataPackage.label} has no ${family.toUpperCase()} manual archive for ${makeCode || 'the selected make'} in ${locale}.`);
    }
    const path = await this.source.indexedManualDatabasePath(dataPackage, archive);
    return { archive, database: await this.database(path) };
  }

  async slpDatabase(dataPackage, locale, makeCode = '') {
    const { archive, path } = await this.source.slpDatabasePath(dataPackage, locale, makeCode);
    return { archive, database: await this.database(path) };
  }

  async hs2Database(dataPackage, locale, makeCode = '') {
    const { archive, path } = await this.source.hs2DatabasePath(dataPackage, locale, makeCode);
    return { archive, database: await this.database(path) };
  }

  async wtDatabase(dataPackage, locale, makeCode = '') {
    const { archive, path } = await this.source.wtDatabasePath(dataPackage, locale, makeCode);
    return { archive, database: await this.database(path) };
  }

  async auDatabase(dataPackage, locale, makeCode = '') {
    const archive = this.source.auArchive(dataPackage, locale, makeCode);
    if (!archive) {
      throw new Error(`Package ${dataPackage.label} has no AU archive for ${makeCode || 'the selected make'} in ${locale}.`);
    }
    const path = await this.source.auDatabasePath(dataPackage, archive);
    return { archive, database: await this.database(path) };
  }

  async aposDatabase(dataPackage) {
    const path = await this.source.aposDatabasePath(dataPackage);
    return this.database(path);
  }

  async passDatabase(dataPackage) {
    const path = await this.source.passDatabasePath(dataPackage);
    return this.database(path);
  }

  async passPartsDatabase(dataPackage) {
    if (typeof this.source.passPartsDatabasePath !== 'function') return null;
    const path = await this.source.passPartsDatabasePath(dataPackage);
    return path ? this.database(path) : null;
  }

  async sazDatabase(dataPackage) {
    const path = await this.source.sazDatabasePath(dataPackage);
    return this.database(path);
  }

  async sazWorkPositionDescriptions(dataPackage, locale, selection, workPositions) {
    const wantedIds = [...new Set(workPositions.map((item) => String(item.id || '')).filter(Boolean))];
    const descriptions = new Map();
    const warnings = [];
    if (!wantedIds.length) return { descriptions, warnings };
    const vehicleTypes = Array.isArray(selection.vehicleTypes) && selection.vehicleTypes.length
      ? selection.vehicleTypes
      : selection.vehicleType ? [selection.vehicleType] : [];
    const archives = this.source.sazVehicleArchives(
      dataPackage, locale, selection.makeCode, vehicleTypes,
    );
    for (const archive of archives) {
      try {
        const databasePath = await this.source.sazVehicleDatabasePath(dataPackage, archive);
        const database = await this.database(databasePath);
        if (!database.hasTable('ARBEITSPOSITION_BEZEICHNUNG')) continue;
        const index = sazWorkPositionIndex(database);
        for (const id of wantedIds) {
          const result = resolveSazWorkPosition(index, id, locale);
          if (result.description || result.currentId) {
            descriptions.set(id, result);
          }
        }
      } catch (error) {
        warnings.push(`${dataPackage.label}: Could not read localized SAZ work-position descriptions from ${archive.filename} (${error.message || 'unknown error'}).`);
      }
    }
    return { descriptions, warnings };
  }

  async packageMakeCodes(dataPackage, locale, elfiDatabase = null) {
    const cacheKey = `${dataPackage.id}\u0000${String(locale).toLowerCase()}`;
    if (this.packageMakeCodesCache.has(cacheKey)) return this.packageMakeCodesCache.get(cacheKey);

    const loading = (async () => {
      const database = elfiDatabase || await this.elfiDatabase(dataPackage);
      const salesMakes = databaseMakeCodes(database);
      const salesMakesByKey = new Map([...salesMakes].map((makeCode) => [makeCode.toLowerCase(), makeCode]));
      const supported = new Map();
      const addMake = (makeCode) => {
        const matched = salesMakesByKey.get(String(makeCode || '').toLowerCase());
        if (!matched) return false;
        supported.set(matched.toLowerCase(), matched);
        return true;
      };
      const localeKey = String(locale).toLowerCase();
      const repairArchives = dataPackage.repairs.filter((archive) =>
        archive.locale.toLowerCase() === localeKey);

      for (const archive of repairArchives) {
        if (archive.brandCode && addMake(archive.brandCode)) continue;
        try {
          const path = await this.source.repairDatabasePath(dataPackage, archive);
          const database = await this.database(path);
          for (const makeCode of repairMakeCodes(database) || []) addMake(makeCode);
        } catch {
          // A damaged or unsupported archive should not hide brands found in other archives.
        }
      }

      for (const family of ['igg', 'ki2']) {
        const archives = family === 'igg' ? dataPackage.iggArchives || [] : dataPackage.ki2Archives || [];
        for (const archive of archives.filter((item) => item.locale.toLowerCase() === localeKey)) {
          if (archive.brandCode && addMake(archive.brandCode)) continue;
          try {
            const archivePath = await this.source.indexedManualDatabasePath(dataPackage, archive);
            const database = await this.database(archivePath);
            for (const makeCode of repairMakeCodes(database) || []) addMake(makeCode);
          } catch {
            // Some package versions have incomplete or unsupported optional manual indexes.
          }
        }
      }

      for (const archive of (dataPackage.snkArchives || []).filter((item) =>
        item.locale.toLowerCase() === localeKey)) {
        if (archive.brandCode && addMake(archive.brandCode)) continue;
        try {
          const archivePath = await this.source.snkDatabasePath(dataPackage, archive);
          const database = await this.database(archivePath);
          for (const row of database.rows('DATABASEVERSION')) addMake(field(row, 'Marke', 'make'));
          for (const row of database.rows('snk_marke_kdbauteil_schadensart')) addMake(field(row, 'marke', 'make'));
        } catch {
          // Some package versions have incomplete optional damage-catalogue indexes.
        }
      }

      for (const archive of dataPackage.slpArchives || []) {
        if (archive.kind === 'data' && archive.locale?.toLowerCase() === localeKey) addMake(archive.brandCode);
      }
      for (const archive of dataPackage.hs2Archives || []) {
        if (archive.locale?.toLowerCase() === localeKey) addMake(archive.brandCode);
      }
      for (const archive of dataPackage.wtArchives || []) {
        if (archive.locale?.toLowerCase() === localeKey) addMake(archive.brandCode);
      }
      for (const archive of dataPackage.auArchives || []) {
        if (archive.locale?.toLowerCase() === localeKey) addMake(archive.brandCode);
      }
      return supported.size ? new Set(supported.values()) : null;
    })();
    this.packageMakeCodesCache.set(cacheKey, loading);
    try {
      const supported = await loading;
      this.packageMakeCodesCache.set(cacheKey, supported);
      return supported;
    } catch (error) {
      this.packageMakeCodesCache.delete(cacheKey);
      throw error;
    }
  }

  async packagesForMake(packageIds, locale, makeCode) {
    const ids = [...new Set((Array.isArray(packageIds) ? packageIds : [packageIds]).filter(Boolean))];
    const requestedMake = String(makeCode || '').toLowerCase();
    if (!requestedMake) {
      return { packages: ids.map((packageId) => this.source.package(packageId)), warnings: [] };
    }

    const profiles = await Promise.all(ids.map(async (packageId) => {
      let dataPackage = this.source.package(packageId);
      try {
        dataPackage = await this.refreshDataPackage(dataPackage);
        const supportedMakes = await this.packageMakeCodes(dataPackage, locale);
        // A null profile has no reliable brand scope, so keep it as a possible multi-brand source.
        const matches = supportedMakes === null || [...supportedMakes].some((item) =>
          String(item).toLowerCase() === requestedMake);
        return { dataPackage, matches, warning: '' };
      } catch (error) {
        return {
          dataPackage,
          matches: false,
          warning: `${dataPackage.label}: Could not determine make coverage; this dataset was skipped (${error.message || 'vehicle data unavailable'}).`,
        };
      }
    }));

    return {
      packages: profiles.filter((item) => item.matches).map((item) => item.dataPackage),
      warnings: profiles.map((item) => item.warning).filter(Boolean),
    };
  }

  async vehicleOptionsForPackages(packageIds, locale, selected = {}) {
    const ids = [...new Set((Array.isArray(packageIds) ? packageIds : [packageIds]).filter(Boolean))];
    const localizedPackages = ids.map((packageId) => {
      const dataPackage = this.source.package(packageId);
      return this.source.locales(dataPackage).some((item) =>
        item.toLowerCase() === String(locale).toLowerCase()) ? dataPackage : null;
    }).filter(Boolean);
    const selectedMake = String(selected.makeCode || '').toLowerCase();
    const profiles = [];
    const errors = [];
    for (const dataPackage of localizedPackages) {
      try {
        profiles.push({ dataPackage, catalog: await this.vehicleCatalog(dataPackage, locale, { notifyIndexing: true }) });
      } catch (error) {
        errors.push({ dataPackage, error });
      }
    }
    const makes = mergeOptionLists(profiles.map((item) => item.catalog.makes), (item) => item.code.toLowerCase());
    const packagesToQuery = selectedMake
      ? profiles.filter((item) => item.catalog.makes.some((make) => make.code.toLowerCase() === selectedMake))
      : profiles;
    const warnings = errors.map(({ dataPackage, error }) =>
      `${dataPackage.label}: ${error.message || 'Could not read vehicle data.'}`,
    );
    if (!packagesToQuery.length && warnings.length) throw new Error(warnings.join('\n'));

    const makeCode = makes.find((item) => item.code.toLowerCase() === selectedMake)?.code || '';
    const notes = [...new Set([
      ...warnings,
      ...packagesToQuery.flatMap(({ dataPackage, catalog }) => catalog.notes.map((note) => `${dataPackage.label}: ${note}`)),
    ])];
    const catalogs = makeCode ? packagesToQuery.map((item) => item.catalog) : [];
    return {
      ...vehicleOptionsFromCatalogs(catalogs, makeCode, selected),
      makes,
      notes,
      searchedPackageCount: packagesToQuery.length,
    };
  }

  async repairDocuments(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const { database } = await this.repairDatabase(dataPackage, locale, selection.makeCode);
    const missing = ['wi_dokument', 'wi_dokument_fzg'].filter((table) => !database.hasTable(table));
    if (missing.length) {
      return { documents: [], warnings: [`Repair index is missing table(s): ${missing.join(', ')}.`] };
    }
    return applicableDocuments(database, selection);
  }

  async indexedManualDocuments(packageId, family, locale, selection) {
    if (!['igg', 'ki2'].includes(family)) throw new Error('The indexed manual group is invalid.');
    const dataPackage = this.source.package(packageId);
    const { archive, database } = await this.indexedManualDatabase(
      dataPackage, family, locale, selection.makeCode,
    );
    const missing = ['wi_dokument', 'wi_dokument_fzg'].filter((table) => !database.hasTable(table));
    if (missing.length) {
      return { documents: [], warnings: [`${family.toUpperCase()} index is missing table(s): ${missing.join(', ')}.`] };
    }
    const indexed = applicableDocuments(database, selection, family);
    const memberIndex = await this.source.archiveMemberIndex(archive.path);
    const acceptedFolders = family === 'ki2' ? ['docs/ki/', 'docs/ki2/'] : ['docs/igg/'];
    const membersByName = new Map();
    for (const member of memberIndex.values()) {
      if (!acceptedFolders.some((folder) => member.toLowerCase().startsWith(folder))) continue;
      const leaf = path.posix.basename(member).toLowerCase();
      if (!membersByName.has(leaf)) membersByName.set(leaf, member);
    }
    let missingMembers = 0;
    const documents = indexed.documents.flatMap((item) => {
      let memberPath = memberIndex.get(item.memberPath.toLowerCase());
      if (!memberPath) memberPath = membersByName.get(path.posix.basename(item.memberPath).toLowerCase());
      if (!memberPath) {
        missingMembers += 1;
        return [];
      }
      return [{ ...item, memberPath }];
    });
    const warnings = [...indexed.warnings];
    if (missingMembers) {
      warnings.push(`${missingMembers} ${family.toUpperCase()} index reference(s) have no matching .wi file in the archive.`);
    }
    return { documents, warnings, archive };
  }

  async indexedManualDocumentsForPackages(packageIds, family, locale, selection) {
    if (!['igg', 'ki2'].includes(family)) throw new Error('The indexed manual group is invalid.');
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveIndexedManualArchive(dataPackage, family, locale, selection.makeCode)) return null;
      try {
        const result = await this.indexedManualDocuments(packageId, family, locale, selection);
        return {
          dataPackage,
          documents: result.documents.map((item) => ({
            ...item,
            dataGroup: family,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
          })),
          warnings: result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
        };
      } catch (error) {
        return {
          dataPackage,
          documents: [],
          warnings: [`${dataPackage.label}: ${error.message || `Could not read ${family.toUpperCase()} manuals.`}`],
        };
      }
    }));
    const documents = results.flatMap((item) => item?.documents || []);
    disambiguateSources(documents, (item) => `${item.treePath}\u0000${item.title}`);
    documents.sort((left, right) => left.treePath.localeCompare(right.treePath) ||
      left.displayTitle.localeCompare(right.displayTitle) || left.sourceLabel.localeCompare(right.sourceLabel));
    const warnings = [...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])];
    if (!documents.length && !warnings.length) {
      warnings.push(`No ${family.toUpperCase()} manuals are available for the selected make and language.`);
    }
    return { documents, warnings: [...new Set(warnings)] };
  }

  async repairDocumentsForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveRepairArchive(dataPackage, locale, selection.makeCode)) return null;
      try {
        const result = await this.repairDocuments(packageId, locale, selection);
        return {
          dataPackage,
          documents: result.documents.map((item) => ({
            ...item,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
          })),
          warnings: result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
        };
      } catch (error) {
        return { dataPackage, documents: [], warnings: [`${dataPackage.label}: ${error.message || 'Could not read repair documents.'}`] };
      }
    }));
    const documents = results.flatMap((item) => item?.documents || []);
    disambiguateSources(documents, (item) => `${item.treePath}\u0000${item.title}`);
    documents.sort((left, right) => left.treePath.localeCompare(right.treePath) ||
      left.displayTitle.localeCompare(right.displayTitle) || left.sourceLabel.localeCompare(right.sourceLabel));
    return {
      documents,
      warnings: [...new Set([...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])])],
    };
  }

  async llfPagesForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const pages = [];
    const pageTitles = new Map();
    const pageReplacementCounts = new Map();
    for (const dataPackage of scoped.packages) {
      if (!this.source.canResolveLlfArchive(dataPackage, locale)) continue;
      try {
        const archive = this.source.llfArchive(dataPackage, locale);
        const members = await this.source.llfPages(dataPackage.id, locale);
        const titleKey = (memberPath) => `${dataPackage.id}\u0000${memberPath.toLowerCase()}`;
        const uncachedTitles = members.filter((memberPath) => !pageTitles.has(titleKey(memberPath)));
        const extracted = await this.source.extractMembers(archive.path, uncachedTitles);
        for (const memberPath of uncachedTitles) {
          const filename = extracted.get(memberPath);
          const bytes = filename ? await fs.readFile(filename) : null;
          const html = bytes ? decodeHtml(bytes) : '';
          const title = html ? llfPageTitle(html) : '';
          pageReplacementCounts.set(titleKey(memberPath), (html.match(/\uFFFD/g) || []).length);
          pageTitles.set(titleKey(memberPath), title);
        }
        const membersByPath = new Map(members.map((memberPath) => [memberPath.toLowerCase(), memberPath]));
        const corruptedUtfDuplicates = new Set();
        for (const memberPath of members) {
          if (!/-UTF\.html?$/i.test(memberPath) || !(pageReplacementCounts.get(titleKey(memberPath)) > 0)) continue;
          const siblingPath = memberPath.replace(/-UTF(?=\.html?$)/i, '');
          const sibling = membersByPath.get(siblingPath.toLowerCase());
          if (sibling && pageReplacementCounts.get(titleKey(sibling)) === 0) {
            corruptedUtfDuplicates.add(memberPath.toLowerCase());
          }
        }
        const prefix = `docs/www/LLF_general/${locale}/`;
        for (const memberPath of members) {
          if (corruptedUtfDuplicates.has(memberPath.toLowerCase())) continue;
          const relative = memberPath.slice(prefix.length);
          const parts = relative.split('/');
          const leaf = parts.pop() || relative;
          const readableName = (value) => value
            .replace(/\.[^.]+$/, '')
            .replace(/^\d+(?:_\d+)*_?/, '')
            .replace(/[_-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const title = pageTitles.get(titleKey(memberPath)) || readableName(leaf) ||
            path.posix.basename(leaf, path.posix.extname(leaf));
          const treeGroups = parts.map((part) => readableName(part) || part.replace(/[_-]+/g, ' '));
          pages.push({
            packageId: dataPackage.id,
            sourceLabel: dataPackage.label,
            memberPath,
            title,
            displayTitle: title,
            treeGroups,
            treePath: treeGroups.join(' / '),
            dataGroup: 'llf',
          });
        }
      } catch (error) {
        scoped.warnings.push(`${dataPackage.label}: ${error.message || 'Could not read paint and lacquer guide pages.'}`);
      }
    }

    disambiguateSources(pages, (item) => `${item.treePath}\u0000${item.title}`);
    pages.sort((left, right) =>
      left.treePath.localeCompare(right.treePath) || left.title.localeCompare(right.title) ||
      left.sourceLabel.localeCompare(right.sourceLabel));
    const warnings = [...new Set(scoped.warnings)];
    if (!pages.length && !warnings.length) {
      warnings.push(`No paint and lacquer guide pages are available for ${locale}.`);
    }
    return { pages, warnings };
  }

  async currentFlowDiagrams(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const { archive, database } = await this.slpDatabase(dataPackage, locale, selection.makeCode);
    return applicableCurrentFlowDiagrams(database, selection, archive);
  }

  async currentFlowDiagramsForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveSlpArchive(dataPackage, locale, selection.makeCode)) return null;
      try {
        const result = await this.currentFlowDiagrams(packageId, locale, selection);
        return {
          dataPackage,
          diagrams: result.diagrams.map((item) => ({
            ...item,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
            diagramId: `${packageId}:${item.diagramId}`,
          })),
          warnings: result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
        };
      } catch (error) {
        return { dataPackage, diagrams: [], warnings: [`${dataPackage.label}: ${error.message || 'Could not read current-flow diagrams.'}`] };
      }
    }));
    const diagrams = results.flatMap((item) => item?.diagrams || []);
    disambiguateSources(diagrams, (item) => item.title);
    diagrams.sort((left, right) => left.title.localeCompare(right.title) ||
      left.sourceLabel.localeCompare(right.sourceLabel) || left.filename.localeCompare(right.filename));
    return {
      diagrams,
      warnings: [...new Set([...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])])],
    };
  }

  async technicalInformation(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const { archive, database } = await this.hs2Database(dataPackage, locale, selection.makeCode);
    return applicableTechnicalInformation(database, selection, archive);
  }

  async technicalInformationForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveHs2Archive(dataPackage, locale, selection.makeCode)) return null;
      try {
        const result = await this.technicalInformation(packageId, locale, selection);
        return {
          dataPackage,
          documents: result.documents.map((item) => ({
            ...item,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
          })),
          warnings: result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
        };
      } catch (error) {
        return { dataPackage, documents: [], warnings: [`${dataPackage.label}: ${error.message || 'Could not read technical information.'}`] };
      }
    }));
    const documents = results.flatMap((item) => item?.documents || []);
    disambiguateSources(documents, (item) => `${item.category}\u0000${item.title}`);
    documents.sort((left, right) => left.category.localeCompare(right.category) ||
      left.title.localeCompare(right.title) || left.sourceLabel.localeCompare(right.sourceLabel) ||
      left.memberPath.localeCompare(right.memberPath));
    return {
      documents,
      warnings: [...new Set([...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])])],
    };
  }

  async maintenanceTasks(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const { archive, database } = await this.wtDatabase(dataPackage, locale, selection.makeCode);
    return applicableMaintenanceTasks(database, selection, archive);
  }

  async maintenanceTasksForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveWtArchive(dataPackage, locale, selection.makeCode)) return null;
      try {
        const result = await this.maintenanceTasks(packageId, locale, selection);
        return {
          dataPackage,
          tasks: result.tasks.map((item) => ({
            ...item,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
          })),
          warnings: result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
        };
      } catch (error) {
        return { dataPackage, tasks: [], warnings: [`${dataPackage.label}: ${error.message || 'Could not read maintenance data.'}`] };
      }
    }));
    const tasks = results.flatMap((item) => item?.tasks || []);
    disambiguateSources(tasks, (item) =>
      `${item.eventTitle}\u0000${item.heading}\u0000${item.sortOrder}\u0000${item.title}`);
    tasks.sort((left, right) => left.eventTitle.localeCompare(right.eventTitle) ||
      left.heading.localeCompare(right.heading) || left.sortOrder - right.sortOrder ||
      left.title.localeCompare(right.title) || left.sourceLabel.localeCompare(right.sourceLabel));
    return {
      tasks,
      warnings: [...new Set([...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])])],
    };
  }

  async auDocuments(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const { archive, database } = await this.auDatabase(dataPackage, locale, selection.makeCode);
    const result = applicableAuDocuments(database, locale, selection, archive);
    const memberIndex = await this.source.archiveMemberIndex(archive.path);
    const brandDirectory = archive.brandCode ? `${archive.brandCode}/` : '';
    let missingMembers = 0;
    const documents = result.documents.flatMap((item) => {
      const expected = `docs/au/${brandDirectory}${archive.locale}/${item.filename}`;
      let memberPath = memberIndex.get(expected.toLowerCase());
      if (!memberPath) {
        const filename = item.filename.toLowerCase();
        const localePath = `/${archive.locale.toLowerCase()}/`;
        memberPath = [...memberIndex.values()].find((member) =>
          member.toLowerCase().startsWith('docs/au/') &&
          member.toLowerCase().includes(localePath) &&
          path.posix.basename(member).toLowerCase() === filename);
      }
      if (!memberPath) {
        missingMembers += 1;
        return [];
      }
      return [{ ...item, memberPath }];
    });

    if (missingMembers) {
      result.warnings.push(`${missingMembers} AU index reference(s) have no matching HTML sheet in the archive.`);
    }

    if (documents.length) {
      const extracted = await this.source.extractMembers(archive.path, documents.map((item) => item.memberPath));
      let elfiDatabase = null;
      try {
        elfiDatabase = await this.elfiDatabase(dataPackage);
      } catch {
        // AU page headings remain useful when the ELFI engine description is absent.
      }
      for (const item of documents) {
        const filePath = extracted.get(item.memberPath);
        let pageTitle = '';
        if (filePath) {
          try {
            pageTitle = auDocumentHeading(decodeHtml(await fs.readFile(filePath)));
          } catch {
            // Keep the indexed engine-code title if the optional HTML heading is malformed.
          }
        }
        const engineDescription = item.engineCode
          ? description(elfiDatabase || { rows: () => [] }, 'MOTOR', 'MKB', item.engineCode)
          : null;
        const engineLabel = item.engineCode
          ? `${item.engineCode}${engineDescription ? ` · ${engineDescription}` : ''}`
          : 'General applicability';
        item.title = pageTitle || `AU data — ${engineLabel}`;
        if (item.prCodes.length) item.title += ` · PR ${item.prCodes.join(', ')}`;
        item.displayTitle = item.title;
        item.treeGroups = [engineLabel];
        item.treePath = `${engineLabel} / ${item.title}`;
        item.dataGroup = 'au';
        item.packageId = packageId;
        item.sourceLabel = dataPackage.label;
        item.sourceFolderPath = dataPackage.sourceFolderPath;
        item.applicabilityNote = [
          item.prCodes.length ? `PR-code condition: ${item.prCodes.join(', ')}` : '',
          item.chassisConstrained ? 'Chassis-number range is not checked without a VIN.' : '',
        ].filter(Boolean).join(' · ');
      }
    }

    return {
      documents,
      warnings: [...new Set(result.warnings)],
    };
  }

  async auDocumentsForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveAuArchive(dataPackage, locale, selection.makeCode)) return null;
      try {
        const result = await this.auDocuments(packageId, locale, selection);
        return {
          dataPackage,
          documents: result.documents,
          warnings: result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
        };
      } catch (error) {
        return {
          dataPackage,
          documents: [],
          warnings: [`${dataPackage.label}: ${error.message || 'Could not read AU data.'}`],
        };
      }
    }));

    const documents = results.flatMap((item) => item?.documents || []);
    disambiguateSources(documents, (item) => `${item.treePath}\u0000${item.title}`);
    documents.sort((left, right) => left.treePath.localeCompare(right.treePath) ||
      left.displayTitle.localeCompare(right.displayTitle) || left.sourceLabel.localeCompare(right.sourceLabel));
    const warnings = [...new Set([...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])])];
    if (!documents.length && !warnings.length) {
      warnings.push(results.some(Boolean)
        ? 'No AU sheets matched this vehicle.'
        : 'No make-matched dataset contains an AU archive for this language.');
    }
    return { documents, warnings };
  }

  async aposGroups(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const database = await this.aposDatabase(dataPackage);
    const result = applicableAposGroups(database, locale, selection);
    if (result.groups.some((group) => group.operations.length) && this.source.canResolvePassArchive?.(dataPackage)) {
      try {
        const passDatabase = await this.passDatabase(dataPackage);
        let partsDatabase = null;
        let partsDatabaseWarning = '';
        if (dataPackage.passPartsArchive) {
          try {
            partsDatabase = await this.passPartsDatabase(dataPackage);
          } catch (error) {
            partsDatabaseWarning = `PASS part descriptions could not be read: ${error.message || 'unknown error'}.`;
          }
        }
        const attached = attachPassDetails(result.groups, passDatabase, partsDatabase, locale, selection.makeCode);
        if (attached.parts && !partsDatabase) {
          result.warnings.push(partsDatabaseWarning || 'PASS part numbers are available, but no part-description database was found.');
        } else if (attached.parts && !partsDatabase.hasTable('Ersatzteilbezeichnung')) {
          result.warnings.push('PASS part numbers are available, but this dataset has no part-description table.');
        } else if (partsDatabaseWarning) {
          result.warnings.push(partsDatabaseWarning);
        }
      } catch (error) {
        result.warnings.push(`PASS package and parts details could not be read: ${error.message || 'unknown error'}.`);
      }
    }
    return result;
  }

  async aposGroupsForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = [];
    for (const dataPackage of scoped.packages) {
      const packageId = dataPackage.id;
      if (!this.source.canResolveAposArchive(dataPackage)) continue;
      try {
        const result = await this.aposGroups(packageId, locale, selection);
        results.push({
          dataPackage,
          groups: result.groups.map((item) => ({
            ...item,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
          })),
          warnings: result.warnings,
        });
      } catch (error) {
        results.push({
          dataPackage,
          groups: [],
          warnings: [`${dataPackage.label}: ${error.message || 'Could not read APOS repair data.'}`],
        });
      }
    }
    const groups = results.flatMap((item) => item.groups);
    disambiguateSources(groups, (item) => `${item.assembly}\u0000${item.title}`);
    groups.sort((left, right) => left.assembly.localeCompare(right.assembly) ||
      left.repairGroup.localeCompare(right.repairGroup) || left.sourceLabel.localeCompare(right.sourceLabel));
    const warnings = [...scoped.warnings];
    let sawNoVehicleFamily = false;
    let missingVehicleType = false;
    for (const result of results) {
      for (const warning of result.warnings) {
        if (/^No APOS (?:vehicle family|repair groups) matched/i.test(warning)) {
          sawNoVehicleFamily = true;
          continue;
        }
        if (warning === 'The selected vehicle has no type code for APOS matching; results may be broader.') {
          missingVehicleType = true;
          continue;
        }
        warnings.push(`${result.dataPackage.label}: ${warning}`);
      }
    }
    if (!groups.length && sawNoVehicleFamily) {
      warnings.push('No APOS vehicle family matched the selected make, model year, and vehicle type in the available datasets.');
    }
    if (missingVehicleType) {
      warnings.push('The selected vehicle has no type code for APOS matching; results may be broader.');
    }
    if (!results.length && !scoped.packages.length) {
      warnings.push('No configured dataset is known to cover the selected make.');
    } else if (!results.length) {
      warnings.push('No make-matched dataset contains an APOS repair-operations archive.');
    }
    return { groups, warnings: [...new Set(warnings)] };
  }

  async snkCatalog(packageId, locale, selection) {
    const dataPackage = this.source.package(packageId);
    const archive = this.source.snkArchive(dataPackage, locale, selection.makeCode);
    if (!archive) {
      throw new Error(`Package ${dataPackage.label} has no SNK catalogue for ${selection.makeCode} in ${locale}.`);
    }
    const databasePath = await this.source.snkDatabasePath(dataPackage, archive);
    const database = await this.database(databasePath);
    return applicableSnkEntries(database, locale, selection, packageId, dataPackage.label);
  }

  async snkCatalogForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      const packageId = dataPackage.id;
      if (!this.source.canResolveSnkArchive(dataPackage, locale, selection.makeCode)) return null;
      try {
        const result = await this.snkCatalog(packageId, locale, selection);
        return {
          dataPackage,
          entries: result.entries.map((item) => ({
            ...item,
            packageId,
            sourceLabel: dataPackage.label,
            sourceFolderPath: dataPackage.sourceFolderPath,
          })),
          warnings: result.warnings,
        };
      } catch (error) {
        return {
          dataPackage,
          entries: [],
          warnings: [`${dataPackage.label}: ${error.message || 'Could not read the SNK catalogue.'}`],
        };
      }
    }));
    const entries = results.flatMap((item) => item?.entries || []);
    disambiguateSources(entries, (item) => item.treePath);
    entries.sort((left, right) => left.treePath.localeCompare(right.treePath) ||
      left.displayTitle.localeCompare(right.displayTitle) || left.sourceLabel.localeCompare(right.sourceLabel));
    const warnings = [...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])];
    if (!entries.length && !warnings.length) {
      warnings.push(results.some(Boolean)
        ? 'No damage and repair catalogue entries were found for this vehicle.'
        : 'No make-matched dataset contains an SNK catalogue for this language.');
    }
    return { entries, warnings: [...new Set(warnings)] };
  }

  async sazPackagesForPackages(packageIds, locale, selection) {
    const scoped = await this.packagesForMake(packageIds, locale, selection.makeCode);
    const results = await Promise.all(scoped.packages.map(async (dataPackage) => {
      if (!dataPackage.sazArchive) return null;
      try {
        const database = await this.sazDatabase(dataPackage);
        const result = applicableSazPackages(database, locale, selection, dataPackage);
        const workPositions = result.packages.flatMap((item) => item.workPositions);
        const workDescriptions = await this.sazWorkPositionDescriptions(
          dataPackage, locale, selection, workPositions,
        );
        for (const item of result.packages) {
          for (const work of item.workPositions) {
            const details = workDescriptions.descriptions.get(work.id);
            if (!details) continue;
            work.description = details.description;
            work.currentId = details.currentId;
          }
        }
        return {
          dataPackage,
          packages: result.packages,
          warnings: [
            ...result.warnings.map((warning) => `${dataPackage.label}: ${warning}`),
            ...workDescriptions.warnings,
          ],
        };
      } catch (error) {
        return {
          dataPackage,
          packages: [],
          warnings: [`${dataPackage.label}: ${error.message || 'Could not read the SAZ service-package database.'}`],
        };
      }
    }));
    const seenPackages = new Set();
    const packages = results.flatMap((item) => item?.packages || []).filter((item) => {
      const signature = JSON.stringify([
        item.packageNumber, item.title, item.mainGroup, item.subGroup, item.applicableVehicleTypes,
        item.applicableYears, item.applicableEngines, item.applicableGearboxes, item.applicableFinalDrives,
        item.equipment, item.equipmentNames, item.prCodes, item.chassis, item.parts, item.workPositions, item.workCodes,
      ]);
      if (seenPackages.has(signature)) return false;
      seenPackages.add(signature);
      return true;
    });
    const samePackageTitles = new Map();
    for (const item of packages) {
      const key = `${item.packageNumber}\u0000${item.title.toLocaleLowerCase()}`;
      const group = samePackageTitles.get(key) || [];
      group.push(item);
      samePackageTitles.set(key, group);
    }
    for (const group of samePackageTitles.values()) {
      for (const item of group) {
        item.displayTitle = `${item.title} · ${item.packageNumber}` +
          (group.length > 1 ? ` — ${item.sourceLabel}` : '');
        item.treePath = [...item.treeGroups, item.displayTitle].join(' / ');
      }
    }
    packages.sort((left, right) => left.treePath.localeCompare(right.treePath) ||
      left.packageNumber.localeCompare(right.packageNumber));
    const warnings = [...scoped.warnings, ...results.flatMap((item) => item?.warnings || [])];
    if (!packages.length && !warnings.length) {
      warnings.push(results.some(Boolean)
        ? 'No SAZ service packages matched the selected vehicle.'
        : 'No make-matched dataset contains a SAZ service-package archive.');
    }
    return { packages, warnings: [...new Set(warnings)] };
  }

  async aposImage(packageId, filename) {
    return this.source.aposImage(packageId, filename);
  }

  async snkImage(packageId, filename) {
    return this.source.snkImage(packageId, filename);
  }

  async readIndexedManualDocument(dataGroup, packageId, locale, selection, documentId) {
    const { dataPackage, document, compound } = await this.indexedManualDocumentContext(
      dataGroup, packageId, locale, selection, documentId,
    );
    return this.readCompoundStream(dataPackage, document, compound, document.xmlStream);
  }

  async readIndexedManualStream(dataGroup, packageId, locale, selection, documentId, sourceStreamName, targetId) {
    if (!['repair', 'igg', 'ki2'].includes(dataGroup) ||
        !/^[a-z0-9_.-]+\.xml$/i.test(String(sourceStreamName || '')) ||
        !/^[a-z0-9_-]+$/i.test(String(targetId || ''))) {
      throw new Error('That indexed-manual reference is invalid.');
    }
    const { dataPackage, document, documents, archive, compound } = await this.indexedManualDocumentContext(
      dataGroup, packageId, locale, selection, documentId,
    );
    const sourceEntry = CFB.find(compound, sourceStreamName);
    if (!sourceEntry?.content) throw new Error('The source manual section is no longer available.');
    const sourceXml = decodeXml(Buffer.from(sourceEntry.content));
    let targetStreamName = this.referenceTargets(compound, sourceXml)[targetId];
    let targetDocument = targetStreamName
      ? documents.find((item) => item.memberPath === document.memberPath && item.xmlStream === targetStreamName) || document
      : null;
    let targetCompound = compound;

    if (!targetStreamName) {
      const index = await this.crossCompoundReferenceIndex(
        dataPackage, locale, selection, documents, archive, dataGroup,
      );
      const location = index.get(targetId.toLowerCase());
      if (location) {
        targetStreamName = location.streamName;
        targetDocument = documents.find((item) =>
          item.memberPath === location.memberPath && item.xmlStream === location.streamName);
        if (targetDocument) {
          const targetCompoundPath = await this.source.extractMember(archive.path, location.memberPath);
          targetCompound = await this.compound(targetCompoundPath);
        }
      }
    }

    if (!targetStreamName || !targetDocument ||
        (targetDocument.memberPath === document.memberPath && targetStreamName === sourceStreamName)) {
      throw new Error('The linked manual section is not available for the selected vehicle.');
    }
    return this.readCompoundStream(dataPackage, targetDocument, targetCompound, targetStreamName);
  }

  async resolveIndexedManualReference(family, packageIds, locale, selection, reference = {}) {
    if (!['igg', 'ki2'].includes(family)) throw new Error('The indexed manual group is invalid.');
    const result = await this.indexedManualDocumentsForPackages(packageIds, family, locale, selection);
    const targetId = String(reference.targetId || '').trim();
    if (targetId && /^[a-z0-9_.:-]{1,200}$/i.test(targetId)) {
      const matches = await this.findIndexedManualChapterTargets(
        family, locale, selection, result.documents, targetId,
      );
      if (matches.length) {
        const preferred = matches.filter((item) => item.packageId === reference.preferredPackageId);
        return {
          matches: preferred.length ? preferred : matches,
          documents: result.documents,
          warnings: result.warnings,
          targetXmlId: targetId,
        };
      }
    }

    const title = foldIndexedManualText(reference.title || '');
    const referenceNumber = foldIndexedManualText(reference.referenceNumber || '');
    const titleTerms = [...new Set(title.split(' ').filter((word) => word.length > 2))];
    const numberTerms = [...new Set(referenceNumber.split(' ').filter((word) => word.length > 1))];
    const groupNumber = String(reference.groupNumber || '').match(/\d{1,3}/)?.[0] || '';
    const scored = result.documents.map((item) => {
      const haystack = foldIndexedManualText(`${item.title} ${item.treePath}`);
      let score = titleTerms.reduce((sum, word) => sum + Number(haystack.includes(word)), 0);
      score += numberTerms.reduce((sum, word) => sum + Number(haystack.includes(word)), 0);
      if (referenceNumber && haystack.includes(referenceNumber)) score += numberTerms.length + 2;
      if (family === 'ki2' && groupNumber) {
        const itemGroup = String(item.repairGroup || '').replace(/^0+/, '');
        if (itemGroup === groupNumber.replace(/^0+/, '')) score += titleTerms.length + 2;
        else if (item.treeGroups?.some((part) => new RegExp(`^0*${groupNumber}(?:\\D|$)`).test(part.trim()))) score += titleTerms.length + 1;
        else score = 0;
      }
      if (title && haystack.includes(title)) score += titleTerms.length + 3;
      return { item, score };
    }).filter(({ score }) => score > 0);
    if (!scored.length) return { matches: [], documents: result.documents, warnings: result.warnings, targetXmlId: '' };
    const bestScore = Math.max(...scored.map(({ score }) => score));
    let matches = scored.filter(({ score }) => score === bestScore).map(({ item }) => item);
    const preferred = matches.filter((item) => item.packageId === reference.preferredPackageId);
    if (preferred.length) matches = preferred;
    return { matches, documents: result.documents, warnings: result.warnings, targetXmlId: '' };
  }

  async findIndexedManualChapterTargets(family, locale, selection, documents, targetId) {
    const found = [];
    const byPackage = new Map();
    for (const document of documents) {
      const list = byPackage.get(document.packageId) || [];
      list.push(document);
      byPackage.set(document.packageId, list);
    }
    for (const [packageId, packageDocuments] of byPackage) {
      const dataPackage = this.source.package(packageId);
      const archive = this.source.indexedManualArchive(dataPackage, family, locale, selection.makeCode);
      if (!archive) continue;
      const archiveStat = await fs.stat(archive.path);
      const cacheKey = JSON.stringify([
        family, packageId, archive.path, archiveStat.size, archiveStat.mtimeMs,
        String(locale).toLowerCase(), selection,
      ]);
      let indexed = this.indexedManualTargetIndexes.get(cacheKey);
      if (!indexed) {
        indexed = (async () => {
          const targetIndex = new Map();
          const documentsByLocation = new Map(packageDocuments.map((item) => [
            `${item.memberPath}\u0000${item.xmlStream.toLowerCase()}`, item,
          ]));
          const memberPaths = [...new Set(packageDocuments.map((item) => item.memberPath))];
          for (const memberPath of memberPaths) {
            const compoundPath = await this.source.extractMember(archive.path, memberPath);
            const compound = await this.compound(compoundPath);
            for (const entry of compound.FileIndex) {
              if (entry.type !== 2 || !/\.xml$/i.test(entry.name)) continue;
              const document = documentsByLocation.get(`${memberPath}\u0000${entry.name.toLowerCase()}`);
              if (!document) continue;
              const xml = decodeXml(Buffer.from(entry.content));
              for (const match of xml.matchAll(/<[a-z][\w:.-]*\b[^>]*\sext-id\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi)) {
                const id = match[1] || match[2];
                if (id && !targetIndex.has(id.toLowerCase())) targetIndex.set(id.toLowerCase(), document);
              }
            }
          }
          return targetIndex;
        })().catch((error) => {
          this.indexedManualTargetIndexes.delete(cacheKey);
          throw error;
        });
        this.indexedManualTargetIndexes.set(cacheKey, indexed);
        while (this.indexedManualTargetIndexes.size > 3) {
          this.indexedManualTargetIndexes.delete(this.indexedManualTargetIndexes.keys().next().value);
        }
      }
      const targetIndex = await indexed;
      const document = targetIndex.get(targetId.toLowerCase());
      if (document) found.push(document);
    }
    return found;
  }
}

module.exports = { ElsaDataService };
