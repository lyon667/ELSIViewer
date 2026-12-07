let MDBReaderPromise;

function normalizeName(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function loadMDBReader() {
  MDBReaderPromise ||= import('mdb-reader').then((module) => module.default);
  return MDBReaderPromise;
}

class AccessDatabase {
  constructor(path, reader) {
    this.path = path;
    this.reader = reader;
    this.tables = new Map(
      reader.getTableNames().map((name) => [normalizeName(name), name]),
    );
    this.rowsCache = new Map();
  }

  static async open(path) {
    const fs = require('node:fs/promises');
    const MDBReader = await loadMDBReader();
    const bytes = await fs.readFile(path);
    return new AccessDatabase(path, new MDBReader(bytes));
  }

  hasTable(name) {
    return this.tables.has(normalizeName(name));
  }

  rows(name) {
    const key = normalizeName(name);
    if (this.rowsCache.has(key)) return this.rowsCache.get(key);
    const actualName = this.tables.get(key);
    if (!actualName) {
      this.rowsCache.set(key, []);
      return [];
    }
    const rows = this.reader.getTable(actualName).getData();
    this.rowsCache.set(key, rows);
    return rows;
  }
}

module.exports = { AccessDatabase, normalizeName };
