const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { deflateSync } = require('node:zlib');
const UTIF = require('utif');

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function archiveSignature(archivePath) {
  const archive = await fs.stat(archivePath);
  return `${archivePath}|${archive.size}|${archive.mtimeMs}|${archive.ctimeMs}`;
}

function normalizeMember(value) {
  return value.replaceAll('\\', '/').replace(/^\/+/, '');
}

function aposImageNameKey(value) {
  const extension = path.posix.extname(value).toLowerCase();
  const stem = path.posix.basename(value, path.posix.extname(value)).toLowerCase();
  const normalizedStem = stem.replace(/_(\d+)$/, (_match, number) =>
    `_${number.replace(/^0+(?=\d)/, '')}`);
  return `${normalizedStem}${extension}`;
}

async function namedFile(directory, expectedName) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const found = entries.find(
    (entry) => entry.isFile() && entry.name.toLowerCase() === expectedName.toLowerCase(),
  );
  return found ? path.join(directory, found.name) : null;
}

function repairArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  if (stem.includes('#')) return null;
  const parts = stem.split('.');
  if (parts[0]?.toLowerCase() !== 'rl') return null;

  let brandCode;
  let locale;
  if (parts.length === 2) {
    locale = parts[1];
  } else if (parts.length === 3) {
    brandCode = parts[1] || null;
    locale = parts[2];
  } else {
    return null;
  }

  if (!/^[a-z]{2}-[a-z]{2}$/i.test(locale || '')) return null;
  return { filename, locale, brandCode };
}

function indexedManualArchiveInfo(filename, family) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem.split('.');
  if (parts[0]?.toLowerCase() !== family) return null;

  let brandCode = null;
  let locale = '';
  if (parts.length === 2) {
    locale = parts[1];
  } else if (parts.length === 3) {
    brandCode = parts[1] || null;
    locale = parts[2];
  } else {
    return null;
  }
  if (!/^[a-z]{2}-[a-z]{2}$/i.test(locale)) return null;
  return { filename, brandCode, locale, family };
}

function slpArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  if (/^slp#icons$/i.test(stem)) {
    return { filename, brandCode: null, locale: null, kind: 'icons' };
  }
  if (!/^slp(?:\.|#)/i.test(stem)) return null;
  const [archivePart, graphicsPart] = stem.split('#', 2);
  const parts = archivePart.split('.');
  if (parts[0]?.toLowerCase() !== 'slp') return null;
  const brandCode = parts[1] || null;
  const locale = /^[a-z]{2}-[a-z]{2}$/i.test(parts[2] || '') ? parts[2] : null;
  return {
    filename,
    brandCode,
    locale,
    kind: graphicsPart ? (locale ? 'locale-graphics' : 'shared-graphics') : 'data',
  };
}

function hs2ArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem.split('.');
  if (parts[0]?.toLowerCase() !== 'hs2' || parts.length !== 3 ||
      !/^[a-z]{2}-[a-z]{2}$/i.test(parts[2] || '')) return null;
  return { filename, brandCode: parts[1] || null, locale: parts[2], kind: 'data' };
}

function wtArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem.split('.');
  if (parts[0]?.toLowerCase() !== 'wt' || parts.length !== 3 ||
      !/^[a-z]{2}-[a-z]{2}$/i.test(parts[2] || '')) return null;
  return { filename, brandCode: parts[1] || null, locale: parts[2], kind: 'data' };
}

function auArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem.split('.');
  if (parts[0]?.toLowerCase() !== 'au') return null;
  let brandCode = null;
  let locale = '';
  if (parts.length === 2) {
    locale = parts[1];
  } else if (parts.length === 3) {
    brandCode = parts[1] || null;
    locale = parts[2];
  } else {
    return null;
  }
  if (!/^[a-z]{2}-[a-z]{2}$/i.test(locale)) return null;
  return { filename, brandCode, locale };
}

function sazVehicleArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem.split('.');
  if (parts.length !== 4 || parts[0]?.toLowerCase() !== 'saz' ||
      !/^[a-z]{2}-[a-z]{2}$/i.test(parts[2] || '') || !/^[a-z0-9_-]+$/i.test(parts[3] || '')) return null;
  return { filename, brandCode: parts[1] || null, locale: parts[2], salesType: parts[3] };
}

function llfArchiveInfo(filename) {
  const stem = path.basename(filename, path.extname(filename));
  const localized = stem.match(/^www\.\.([a-z]{2}-[a-z]{2})#llf$/i);
  if (localized) return { filename, locale: localized[1], kind: 'llf' };
  const shared = stem.match(/^www#llf-(css|images|js|videos)$/i);
  if (shared) return { filename, locale: null, kind: `llf-${shared[1].toLowerCase()}` };
  return null;
}

function pngCrcTable() {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
}

const PNG_CRC_TABLE = pngCrcTable();

function pngCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = PNG_CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const chunk = Buffer.allocUnsafe(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  typeBytes.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(pngCrc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function stripInvalidExifIfdPointers(tiffBytes) {
  const bytes = Buffer.from(tiffBytes);
  if (bytes.length < 8) throw new Error('The illustration TIFF header is incomplete.');
  const littleEndian = bytes[0] === 0x49 && bytes[1] === 0x49;
  const bigEndian = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!littleEndian && !bigEndian) throw new Error('The illustration is not a supported TIFF file.');

  const readU16 = (offset) => littleEndian ? bytes.readUInt16LE(offset) : bytes.readUInt16BE(offset);
  const readU32 = (offset) => littleEndian ? bytes.readUInt32LE(offset) : bytes.readUInt32BE(offset);
  const writeU16 = (offset, value) => littleEndian
    ? bytes.writeUInt16LE(value, offset)
    : bytes.writeUInt16BE(value, offset);
  const writeU32 = (offset, value) => littleEndian
    ? bytes.writeUInt32LE(value, offset)
    : bytes.writeUInt32BE(value, offset);
  if (readU16(2) !== 42) throw new Error('The illustration uses an unsupported TIFF variant.');

  const directoryFits = (offset) => {
    if (!Number.isSafeInteger(offset) || offset < 8 || offset + 2 > bytes.length) return false;
    const entries = readU16(offset);
    const end = offset + 2 + entries * 12;
    return Number.isSafeInteger(end) && end + 4 <= bytes.length;
  };

  let directoryOffset = readU32(4);
  const visited = new Set();
  for (let index = 0; directoryOffset && index < 32; index += 1) {
    if (!directoryFits(directoryOffset) || visited.has(directoryOffset)) {
      if (index === 0) throw new Error('The illustration TIFF has an invalid image directory.');
      break;
    }
    visited.add(directoryOffset);
    const entryCount = readU16(directoryOffset);
    const entriesOffset = directoryOffset + 2;
    for (let entryIndex = 0; entryIndex < entryCount; entryIndex += 1) {
      const entryOffset = entriesOffset + entryIndex * 12;
      // The viewer does not use EXIF metadata. Some ElsaWin TIFFs have a stale
      // ExifIFD pointer into image data, which UTIF then parses as a huge IFD.
      if (readU16(entryOffset) === 34665) writeU16(entryOffset, 0);
      // A few SNK images contain zero-length ASCII metadata. UTIF treats that
      // malformed value as a one-byte string with length -1.
      if (readU16(entryOffset + 2) === 2 && readU32(entryOffset + 4) === 0) {
        writeU16(entryOffset + 2, 0);
      }
    }

    const nextOffsetPosition = entriesOffset + entryCount * 12;
    const nextOffset = readU32(nextOffsetPosition);
    if (!nextOffset) break;
    if (!directoryFits(nextOffset) || visited.has(nextOffset) || index === 31) {
      writeU32(nextOffsetPosition, 0);
      break;
    }
    directoryOffset = nextOffset;
  }
  return bytes;
}

function fillMissingTiffByteCounts(directories, sourceLength) {
  // Some SNK TIFFs omit StripByteCounts. Their single image strip starts at
  // StripOffsets and runs to the end of the file; avoid guessing for multi-
  // strip, tiled, or multi-directory TIFFs.
  if (directories.length !== 1) return;
  const directory = directories[0];
  const offsetsTag = directory.t273 ? 't273' : directory.t324 ? 't324' : '';
  if (!offsetsTag) return;
  const countsTag = offsetsTag === 't273' ? 't279' : 't325';
  if (directory[countsTag]?.length) return;
  const offsets = directory[offsetsTag];
  if (!Array.isArray(offsets) || offsets.length !== 1) return;
  const offset = Number(offsets[0]);
  if (!Number.isSafeInteger(offset) || offset < 8 || offset >= sourceLength) return;
  directory[countsTag] = [sourceLength - offset];
}

function tiffToPng(tiffBytes) {
  const preparedTiff = stripInvalidExifIfdPointers(tiffBytes);
  const source = preparedTiff.buffer.slice(
    preparedTiff.byteOffset,
    preparedTiff.byteOffset + preparedTiff.byteLength,
  );
  const directories = UTIF.decode(source);
  fillMissingTiffByteCounts(directories, source.byteLength);
  const image = directories.find((directory) => Number(directory.width || directory.t256?.[0]) > 0 &&
    Number(directory.height || directory.t257?.[0]) > 0);
  if (!image) throw new Error('The illustration has no readable TIFF image.');
  const width = Number(image.width || image.t256?.[0]);
  const height = Number(image.height || image.t257?.[0]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 20000 || height > 20000 || width * height > 16_000_000) {
    throw new Error('The illustration dimensions are not supported.');
  }
  UTIF.decodeImage(source, image);
  const rgba = Buffer.from(UTIF.toRGBA8(image));
  const stride = width * 4;
  if (rgba.length !== stride * height) throw new Error('The illustration pixels could not be decoded.');

  const scanlines = Buffer.allocUnsafe((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const targetOffset = y * (stride + 1);
    scanlines[targetOffset] = 0;
    rgba.copy(scanlines, targetOffset + 1, y * stride, (y + 1) * stride);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const DEFAULT_CACHE_LIMIT_BYTES = 1024 ** 3;
const MIN_CACHE_LIMIT_BYTES = 256 * 1024 ** 2;
const MAX_CACHE_LIMIT_BYTES = 4 * 1024 ** 4;
const CACHE_USE_GRACE_MS = 60 * 1000;
const CACHE_PRUNE_DELAY_MS = 1500;

class DataSource {
  constructor(cacheRoot, sevenZipPath, cacheLimitBytes = DEFAULT_CACHE_LIMIT_BYTES) {
    this.cacheRoot = cacheRoot;
    this.sevenZipPath = sevenZipPath;
    this.cacheLimitBytes = cacheLimitBytes;
    this.cacheUsageBytes = 0;
    this.cacheUsageKnown = false;
    this.cacheRevision = 0;
    this.recentlyUsed = new Map();
    this.activeExtractions = new Set();
    this.cachePrunePromise = null;
    this.cachePruneTimer = null;
    this.cachePruneDueAt = 0;
    this.packages = new Map();
    this.graphicsIndexes = new Map();
    this.archiveMemberIndexes = new Map();
    this.aposImageCache = new Map();
    this.snkImageCache = new Map();
  }

  cacheStatus() {
    return {
      usedBytes: this.cacheUsageBytes,
      limitBytes: this.cacheLimitBytes,
      overLimit: this.cacheUsageBytes > this.cacheLimitBytes,
    };
  }

  async setCacheLimitBytes(cacheLimitBytes) {
    if (!Number.isSafeInteger(cacheLimitBytes) || cacheLimitBytes < MIN_CACHE_LIMIT_BYTES ||
        cacheLimitBytes > MAX_CACHE_LIMIT_BYTES) {
      throw new Error('The cache limit must be between 0.25 and 4096 GiB.');
    }
    this.cacheLimitBytes = cacheLimitBytes;
    if (this.cachePrunePromise) await this.cachePrunePromise.catch(() => undefined);
    return this.pruneCache();
  }

  scheduleCachePrune(delayMs = CACHE_PRUNE_DELAY_MS) {
    const dueAt = Date.now() + delayMs;
    if (this.cachePruneTimer && this.cachePruneDueAt <= dueAt) return;
    if (this.cachePruneTimer) clearTimeout(this.cachePruneTimer);
    this.cachePruneDueAt = dueAt;
    this.cachePruneTimer = setTimeout(() => {
      this.cachePruneTimer = null;
      this.cachePruneDueAt = 0;
      this.pruneCache().catch((error) => {
        console.warn('Could not prune the data cache:', error);
      });
    }, delayMs);
    this.cachePruneTimer.unref?.();
  }

  async noteCacheUse(filePath) {
    const now = Date.now();
    this.recentlyUsed.set(filePath, now + CACHE_USE_GRACE_MS);
    try {
      await fs.utimes(filePath, new Date(now), new Date(now));
    } catch {
      // The file may have been removed after the cache lookup.
    }
    if (!this.cacheUsageKnown || this.cacheUsageBytes > this.cacheLimitBytes) this.scheduleCachePrune();
  }

  async cacheFiles() {
    const files = [];
    const directories = [];
    const visit = async (directory) => {
      let entries;
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          directories.push(entryPath);
          await visit(entryPath);
        } else if (entry.isFile()) {
          try {
            const stat = await fs.stat(entryPath);
            files.push({ path: entryPath, size: stat.size, mtimeMs: stat.mtimeMs });
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
      }
    };
    await visit(this.cacheRoot);
    return { files, directories };
  }

  async pruneCache() {
    if (this.cachePrunePromise) return this.cachePrunePromise;
    const loading = this.performCachePrune();
    this.cachePrunePromise = loading;
    try {
      return await loading;
    } finally {
      if (this.cachePrunePromise === loading) this.cachePrunePromise = null;
    }
  }

  async performCachePrune() {
    const startingRevision = this.cacheRevision;
    const { files, directories } = await this.cacheFiles();
    let usedBytes = files.reduce((total, file) => total + file.size, 0);
    const now = Date.now();
    let nextProtectedExpiry = Infinity;
    for (const [filePath, useUntil] of this.recentlyUsed) {
      if (useUntil <= now) this.recentlyUsed.delete(filePath);
    }

    if (usedBytes > this.cacheLimitBytes) {
      const candidates = files.sort((left, right) => left.mtimeMs - right.mtimeMs || left.path.localeCompare(right.path));
      for (const file of candidates) {
        if (usedBytes <= this.cacheLimitBytes) break;
        const useUntil = this.recentlyUsed.get(file.path) || 0;
        if (this.activeExtractions.has(file.path)) continue;
        if (useUntil > now) {
          nextProtectedExpiry = Math.min(nextProtectedExpiry, useUntil);
          continue;
        }
        try {
          const current = await fs.stat(file.path);
          if (current.mtimeMs > file.mtimeMs && current.mtimeMs > now - CACHE_USE_GRACE_MS) continue;
          await fs.rm(file.path);
          usedBytes -= current.size;
          this.recentlyUsed.delete(file.path);
        } catch (error) {
          if (error.code === 'ENOENT') usedBytes -= file.size;
          if (error.code !== 'ENOENT' && error.code !== 'EPERM' && error.code !== 'EBUSY') throw error;
        }
      }
      for (const directory of directories.reverse()) {
        try {
          await fs.rmdir(directory);
        } catch {
          // Non-empty directories and directories removed by another prune are expected.
        }
      }
    }

    this.cacheUsageBytes = Math.max(0, usedBytes);
    this.cacheUsageKnown = startingRevision === this.cacheRevision;
    if (!this.cacheUsageKnown) {
      this.scheduleCachePrune();
    } else if (this.cacheUsageBytes > this.cacheLimitBytes) {
      const retryDelay = Number.isFinite(nextProtectedExpiry)
        ? Math.max(CACHE_PRUNE_DELAY_MS, nextProtectedExpiry - Date.now() + 25)
        : 60 * 1000;
      this.scheduleCachePrune(retryDelay);
    }
    return this.cacheStatus();
  }

  async inspectFolder(rootPath) {
    const root = await fs.realpath(rootPath);
    const rootInfo = await fs.stat(root);
    if (!rootInfo.isDirectory()) throw new Error('Choose a folder containing ElsaWin data.');

    const directElfi = await namedFile(root, 'elfi.cab');
    let candidates;
    if (directElfi) {
      candidates = [{ directory: root, elfiPath: directElfi }];
    } else {
      const entries = await fs.readdir(root, { withFileTypes: true });
      candidates = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const directory = path.join(root, entry.name);
        const elfiPath = await namedFile(directory, 'elfi.cab');
        if (elfiPath) candidates.push({ directory, elfiPath });
      }
    }

    const result = [];
    for (const candidate of candidates) {
      const packageRoot = await fs.realpath(candidate.directory);
      const packageInfo = await fs.stat(packageRoot);
      const id = digest(packageRoot);
      const entries = await fs.readdir(packageRoot, { withFileTypes: true });
      const repairs = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().startsWith('rl'))
        .map((entry) => repairArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const indexedManualArchives = (family) => entries
        .filter((entry) => entry.isFile())
        .map((entry) => indexedManualArchiveInfo(entry.name, family))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const graphicsArchives = entries
        .filter((entry) => entry.isFile() &&
          /^wi(?:\.[^.]+)?(?:\.#graphics(?:\.\d+)?)?\.cab$/i.test(entry.name))
        .map((entry) => path.join(packageRoot, entry.name))
        .sort((left, right) => left.localeCompare(right));
      const slpArchives = entries
        .filter((entry) => entry.isFile())
        .map((entry) => slpArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const hs2Archives = entries
        .filter((entry) => entry.isFile())
        .map((entry) => hs2ArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const wtArchives = entries
        .filter((entry) => entry.isFile())
        .map((entry) => wtArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const auArchives = entries
        .filter((entry) => entry.isFile())
        .map((entry) => auArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const sazVehicleArchives = entries
        .filter((entry) => entry.isFile())
        .map((entry) => sazVehicleArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const auGraphicsArchives = entries
        .filter((entry) => entry.isFile() && /^au(?:\.#graphics(?:\.\d+)?)?\.cab$/i.test(entry.name))
        .map((entry) => path.join(packageRoot, entry.name))
        .sort((left, right) => left.localeCompare(right));
      const llfArchives = entries
        .filter((entry) => entry.isFile())
        .map((entry) => llfArchiveInfo(entry.name))
        .filter(Boolean)
        .map((archive) => ({ ...archive, path: path.join(packageRoot, archive.filename) }))
        .sort((left, right) => left.filename.localeCompare(right.filename));
      const aposArchive = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === 'apos.cab');
      const aposGraphicsArchive = entries.find((entry) =>
        entry.isFile() && entry.name.toLowerCase() === 'apos.#graphics.cab');
      const snkGraphicsArchive = entries.find((entry) =>
        entry.isFile() && entry.name.toLowerCase() === 'snk.#graphics.cab');
      const passArchive = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === 'pass-vw.cab');
      const passPartsArchive = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === 'pass-et.cab');
      const sazArchive = entries.find((entry) => entry.isFile() && entry.name.toLowerCase() === 'saz.cab');

      const dataPackage = {
        id,
        label: path.basename(packageRoot),
        root: packageRoot,
        inventoryMtimeMs: packageInfo.mtimeMs,
        sourceFolderPath: root,
        elfiPath: candidate.elfiPath,
        repairs,
        iggArchives: indexedManualArchives('igg'),
        ki2Archives: indexedManualArchives('ki2'),
        snkArchives: indexedManualArchives('snk'),
        graphicsArchives,
        slpArchives,
        hs2Archives,
        wtArchives,
        auArchives,
        sazVehicleArchives,
        auGraphicsArchives,
        llfArchives,
        aposArchive: aposArchive ? path.join(packageRoot, aposArchive.name) : null,
        aposGraphicsArchive: aposGraphicsArchive ? path.join(packageRoot, aposGraphicsArchive.name) : null,
        snkGraphicsArchive: snkGraphicsArchive ? path.join(packageRoot, snkGraphicsArchive.name) : null,
        passArchive: passArchive ? path.join(packageRoot, passArchive.name) : null,
        passPartsArchive: passPartsArchive ? path.join(packageRoot, passPartsArchive.name) : null,
        sazArchive: sazArchive ? path.join(packageRoot, sazArchive.name) : null,
      };
      result.push(dataPackage);
    }

    return {
      rootPath: root,
      rootLabel: path.basename(root),
      packages: result.sort((a, b) => a.label.localeCompare(b.label)),
    };
  }

  async scan(rootPath) {
    const inspected = await this.inspectFolder(rootPath);
    const packages = inspected.packages.map((dataPackage) => {
      const { id, label } = dataPackage;
      this.packages.set(id, dataPackage);
      return { id, label, locales: this.locales(dataPackage) };
    });
    return { ...inspected, packages };
  }

  async refreshPackage(dataPackage) {
    const current = await fs.stat(dataPackage.root);
    if (current.mtimeMs === dataPackage.inventoryMtimeMs) return { dataPackage, changed: false };
    const result = await this.scan(dataPackage.root);
    const refreshed = result.packages.some((item) => item.id === dataPackage.id)
      ? this.packages.get(dataPackage.id)
      : null;
    if (!refreshed) {
      this.packages.delete(dataPackage.id);
      return { dataPackage: null, changed: true };
    }
    refreshed.sourceFolderPath = dataPackage.sourceFolderPath;
    return { dataPackage: refreshed, changed: true };
  }

  async scanFolders(rootPaths = []) {
    this.packages.clear();
    this.graphicsIndexes.clear();
    this.archiveMemberIndexes.clear();
    this.aposImageCache.clear();
    this.snkImageCache.clear();
    const folders = [];
    for (const value of rootPaths) {
      const folderPath = path.resolve(String(value || ''));
      try {
        const result = await this.scan(folderPath);
        folders.push({
          path: folderPath,
          label: result.rootLabel,
          packages: result.packages,
          error: '',
        });
      } catch (error) {
        folders.push({
          path: folderPath,
          label: path.basename(folderPath),
          packages: [],
          error: error.message || `Could not scan ${folderPath}.`,
        });
      }
    }
    const packages = [...this.packages.values()].map((dataPackage) => ({
      id: dataPackage.id,
      label: dataPackage.label,
      locales: this.locales(dataPackage),
      sourceFolderPath: dataPackage.sourceFolderPath,
    }));
    return { folders, packages };
  }

  locales(dataPackage) {
    return [...new Set([
      ...dataPackage.repairs.map((archive) => archive.locale),
      ...(dataPackage.iggArchives || []).map((archive) => archive.locale),
      ...(dataPackage.ki2Archives || []).map((archive) => archive.locale),
      ...(dataPackage.snkArchives || []).map((archive) => archive.locale),
      ...(dataPackage.slpArchives || []).filter((archive) => archive.kind === 'data').map((archive) => archive.locale),
      ...(dataPackage.hs2Archives || []).map((archive) => archive.locale),
      ...(dataPackage.wtArchives || []).map((archive) => archive.locale),
      ...(dataPackage.auArchives || []).map((archive) => archive.locale),
      ...(dataPackage.sazVehicleArchives || []).map((archive) => archive.locale),
      ...(dataPackage.llfArchives || []).filter((archive) => archive.kind === 'llf').map((archive) => archive.locale),
    ])]
      .sort((a, b) => a.localeCompare(b));
  }

  package(id) {
    const dataPackage = this.packages.get(id);
    if (!dataPackage) throw new Error('The selected data package is no longer available. Choose the data folder again.');
    return dataPackage;
  }

  repairArchive(dataPackage, locale, brandCode = '') {
    const candidates = dataPackage.repairs.filter(
      (archive) => archive.locale.toLowerCase() === String(locale).toLowerCase(),
    );
    if (candidates.length === 0) {
      throw new Error(`Package ${dataPackage.label} has no repair archive for ${locale}.`);
    }
    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      const branded = candidates.filter((archive) =>
        String(archive.brandCode || '').toLowerCase() === requestedBrand);
      if (branded.length === 1) return branded[0];
      if (branded.length > 1) {
        throw new Error(`Package ${dataPackage.label} has more than one ${brandCode} repair archive for ${locale}.`);
      }
      const generic = candidates.filter((archive) => !archive.brandCode);
      if (generic.length === 1) return generic[0];
      if (generic.length > 1) {
        throw new Error(`Package ${dataPackage.label} has more than one unbranded repair archive for ${locale}.`);
      }
      throw new Error(`Package ${dataPackage.label} has no repair archive for ${brandCode} in ${locale}.`);
    }
    if (candidates.length > 1) {
      throw new Error(`Package ${dataPackage.label} has multiple repair archives for ${locale}; select a make.`);
    }
    return candidates[0];
  }

  canResolveRepairArchive(dataPackage, locale, brandCode = '') {
    const candidates = dataPackage.repairs.filter(
      (archive) => archive.locale.toLowerCase() === String(locale).toLowerCase(),
    );
    if (!candidates.length) return false;
    if (!brandCode) return candidates.length === 1;
    const requestedBrand = String(brandCode).toLowerCase();
    return candidates.some((archive) => !archive.brandCode ||
      String(archive.brandCode).toLowerCase() === requestedBrand);
  }

  async extractMember(archivePath, memberPath) {
    const member = normalizeMember(memberPath);
    const sourceSignature = await archiveSignature(archivePath);
    const folder = path.join(this.cacheRoot, digest(sourceSignature));
    const extension = path.extname(path.posix.basename(member));
    const target = path.join(folder, `${digest(member)}${extension}`);
    await fs.mkdir(folder, { recursive: true });

    try {
      const cached = await fs.stat(target);
      if (cached.isFile() && cached.size > 0) {
        await this.noteCacheUse(target);
        return target;
      }
    } catch {
      // A cache miss is expected the first time a member is requested.
    }

    const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.partial`;
    this.activeExtractions.add(temporary);
    const child = spawn(
      this.sevenZipPath,
      ['x', '-so', '-y', archivePath, member],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const stderr = [];
    let stderrBytes = 0;
    child.stderr.on('data', (chunk) => {
      if (stderrBytes >= 65536) return;
      const remaining = 65536 - stderrBytes;
      stderr.push(chunk.subarray(0, remaining));
      stderrBytes += Math.min(chunk.length, remaining);
    });
    const exit = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => resolve(code));
    });

    try {
      const writePromise = pipeline(child.stdout, createWriteStream(temporary, { flags: 'wx' }));
      const [exitCode] = await Promise.all([exit, writePromise]);
      if (exitCode !== 0) {
        const details = Buffer.concat(stderr).toString('utf8').trim();
        throw new Error(
          `Could not extract ${member} from ${path.basename(archivePath)}` +
          (details ? `: ${details}` : '.'),
        );
      }
      const extractedFile = await fs.stat(temporary);
      if (extractedFile.size === 0) throw new Error(`Archive member is empty or missing: ${member}`);
      await fs.rename(temporary, target);
      this.activeExtractions.delete(temporary);
      this.cacheRevision += 1;
      if (this.cacheUsageKnown) this.cacheUsageBytes += extractedFile.size;
      await this.noteCacheUse(target);
      return target;
    } catch (error) {
      this.activeExtractions.delete(temporary);
      child.kill();
      await Promise.allSettled([exit]);
      await fs.rm(temporary, { force: true });
      this.cacheRevision += 1;
      this.cacheUsageKnown = false;
      this.scheduleCachePrune();
      throw error;
    }
  }

  async extractMembers(archivePath, memberPaths) {
    const sourceSignature = await archiveSignature(archivePath);
    const folder = path.join(this.cacheRoot, digest(sourceSignature));
    await fs.mkdir(folder, { recursive: true });
    const uniqueMembers = [...new Set((Array.isArray(memberPaths) ? memberPaths : [])
      .map((value) => normalizeMember(String(value || '')))
      .filter((member) => member && !member.startsWith('/') && !member.split('/').includes('..')))];
    const targets = new Map();
    const missing = [];

    for (const member of uniqueMembers) {
      const extension = path.extname(path.posix.basename(member));
      const target = path.join(folder, `${digest(member)}${extension}`);
      targets.set(member, target);
      try {
        const cached = await fs.stat(target);
        if (cached.isFile() && cached.size > 0) {
          await this.noteCacheUse(target);
          continue;
        }
      } catch {
        // A cache miss is expected the first time a member is requested.
      }
      missing.push(member);
    }

    for (let offset = 0; offset < missing.length; offset += 32) {
      const batch = missing.slice(offset, offset + 32);
      const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'elsiviewer-extract-'));
      try {
        const child = spawn(
          this.sevenZipPath,
          ['x', '-y', `-o${temporaryDirectory}`, archivePath, ...batch],
          { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
        );
        const stderr = [];
        let stderrBytes = 0;
        child.stderr.on('data', (chunk) => {
          if (stderrBytes >= 65536) return;
          const remaining = 65536 - stderrBytes;
          stderr.push(chunk.subarray(0, remaining));
          stderrBytes += Math.min(chunk.length, remaining);
        });
        const exitCode = await new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', resolve);
        });
        if (exitCode !== 0) {
          const details = Buffer.concat(stderr).toString('utf8').trim();
          throw new Error(
            `Could not extract ${batch.length} members from ${path.basename(archivePath)}` +
            (details ? `: ${details}` : '.'),
          );
        }

        for (const member of batch) {
          const extracted = path.join(temporaryDirectory, ...member.split('/'));
          const target = targets.get(member);
          const temporary = `${target}.${process.pid}.${crypto.randomUUID()}.partial`;
          let extractedFile;
          try {
            extractedFile = await fs.stat(extracted);
          } catch {
            const fallback = await this.extractMember(archivePath, member);
            targets.set(member, fallback);
            continue;
          }
          if (!extractedFile.isFile() || extractedFile.size === 0) {
            const fallback = await this.extractMember(archivePath, member);
            targets.set(member, fallback);
            continue;
          }

          this.activeExtractions.add(temporary);
          try {
            await fs.copyFile(extracted, temporary);
            const copiedFile = await fs.stat(temporary);
            try {
              await fs.rename(temporary, target);
              this.cacheRevision += 1;
              if (this.cacheUsageKnown) this.cacheUsageBytes += copiedFile.size;
            } catch (error) {
              if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
              const existing = await fs.stat(target).catch(() => null);
              if (!existing?.isFile() || existing.size === 0) throw error;
              await fs.rm(temporary, { force: true });
            }
          } finally {
            this.activeExtractions.delete(temporary);
            await fs.rm(temporary, { force: true });
          }
          await this.noteCacheUse(target);
        }
      } finally {
        await fs.rm(temporaryDirectory, { recursive: true, force: true });
      }
    }

    return new Map([...targets.entries()].map(([member, target]) => [member, target]));
  }

  async elfiDatabasePath(dataPackage) {
    return this.extractMember(dataPackage.elfiPath, 'data/dbsvrfi.mdb');
  }

  async repairDatabasePath(dataPackage, repairArchive) {
    const brandPart = repairArchive.brandCode ? `.${repairArchive.brandCode}` : '';
    const member = `data/rldal${brandPart}.${repairArchive.locale}.mdb`;
    return this.extractMember(repairArchive.path, member);
  }

  indexedManualArchive(dataPackage, family, locale, brandCode = '') {
    if (!['igg', 'ki2'].includes(family)) throw new Error('The indexed manual family is invalid.');
    const archives = family === 'igg' ? dataPackage.iggArchives || [] : dataPackage.ki2Archives || [];
    const candidates = archives.filter((archive) =>
      archive.locale.toLowerCase() === String(locale || '').toLowerCase());
    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      const exact = candidates.find((archive) =>
        String(archive.brandCode || '').toLowerCase() === requestedBrand);
      if (exact) return exact;
      const generic = candidates.filter((archive) => !archive.brandCode);
      return generic.length === 1 ? generic[0] : null;
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  canResolveIndexedManualArchive(dataPackage, family, locale, brandCode = '') {
    return Boolean(this.indexedManualArchive(dataPackage, family, locale, brandCode));
  }

  async indexedManualDatabasePath(dataPackage, archive) {
    const stem = archive.family === 'igg' ? 'iggdal' : 'kidal';
    const brandPart = archive.brandCode ? `.${archive.brandCode}` : '';
    const expectedMember = `data/${stem}${brandPart}.${archive.locale}.mdb`;
    const members = await this.archiveMemberIndex(archive.path);
    let actualMember = members.get(expectedMember.toLowerCase());
    if (!actualMember) {
      const suffix = `.${String(archive.locale).toLowerCase()}.mdb`;
      const candidates = [...members.values()].filter((member) => {
        const lower = member.toLowerCase();
        return lower.startsWith(`data/${stem}`) && lower.endsWith(suffix);
      });
      if (candidates.length === 1) actualMember = candidates[0];
    }
    if (!actualMember) throw new Error(`Could not locate the ${stem} database in ${archive.filename}.`);
    return this.extractMember(archive.path, actualMember);
  }

  slpArchive(dataPackage, locale, kind = 'data', brandCode = '') {
    const localeKey = String(locale || '').toLowerCase();
    if (kind === 'icons') return (dataPackage.slpArchives || []).find((item) => item.kind === 'icons') || null;
    let candidates = (dataPackage.slpArchives || []).filter((item) => item.kind === kind);
    if (kind === 'data' || kind === 'locale-graphics') {
      candidates = candidates.filter((item) => item.locale?.toLowerCase() === localeKey);
    }

    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      const exact = candidates.find((item) => String(item.brandCode || '').toLowerCase() === requestedBrand);
      if (exact) return exact;
      const generic = candidates.filter((item) => !item.brandCode);
      if (generic.length === 1) return generic[0];
      throw new Error(`Package ${dataPackage.label} has no ${kind === 'data' ? 'current-flow-diagram data' : kind} archive for ${brandCode}${locale ? ` in ${locale}` : ''}.`);
    }

    if (candidates.length === 1) return candidates[0];
    if (!candidates.length && kind === 'shared-graphics') return null;
    if (!candidates.length) {
      throw new Error(`Package ${dataPackage.label} has no current-flow-diagram data for ${locale}.`);
    }
    throw new Error(`Package ${dataPackage.label} has multiple ${kind} archives${locale ? ` for ${locale}` : ''}; select a make.`);
  }

  canResolveSlpArchive(dataPackage, locale, brandCode = '') {
    const candidates = (dataPackage.slpArchives || []).filter((item) => item.kind === 'data' &&
      item.locale?.toLowerCase() === String(locale || '').toLowerCase());
    if (!candidates.length) return false;
    if (!brandCode) return candidates.length === 1;
    const requestedBrand = String(brandCode).toLowerCase();
    return candidates.some((item) => !item.brandCode ||
      String(item.brandCode).toLowerCase() === requestedBrand);
  }

  async slpDatabasePath(dataPackage, locale, brandCode = '') {
    const archive = this.slpArchive(dataPackage, locale, 'data', brandCode);
    const member = `data/ipsvrslp.${archive.brandCode}.${archive.locale}.mdb`;
    return { archive, path: await this.extractMember(archive.path, member) };
  }

  hs2Archive(dataPackage, locale, brandCode = '') {
    const candidates = (dataPackage.hs2Archives || []).filter((archive) =>
      archive.locale?.toLowerCase() === String(locale || '').toLowerCase());
    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      const exact = candidates.find((archive) => String(archive.brandCode || '').toLowerCase() === requestedBrand);
      if (exact) return exact;
      return null;
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  canResolveHs2Archive(dataPackage, locale, brandCode = '') {
    return Boolean(this.hs2Archive(dataPackage, locale, brandCode));
  }

  async hs2DatabasePath(dataPackage, locale, brandCode = '') {
    const archive = this.hs2Archive(dataPackage, locale, brandCode);
    if (!archive) throw new Error(`Package ${dataPackage.label} has no technical-information archive for ${brandCode || 'the selected make'} in ${locale}.`);
    const member = `data/ipsvrhs2.${archive.brandCode}.${archive.locale}.mdb`;
    return { archive, path: await this.extractMember(archive.path, member) };
  }

  wtArchive(dataPackage, locale, brandCode = '') {
    const candidates = (dataPackage.wtArchives || []).filter((archive) =>
      archive.locale?.toLowerCase() === String(locale || '').toLowerCase());
    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      return candidates.find((archive) => String(archive.brandCode || '').toLowerCase() === requestedBrand) || null;
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  canResolveWtArchive(dataPackage, locale, brandCode = '') {
    return Boolean(this.wtArchive(dataPackage, locale, brandCode));
  }

  auArchive(dataPackage, locale, brandCode = '') {
    const candidates = (dataPackage.auArchives || []).filter((archive) =>
      archive.locale.toLowerCase() === String(locale || '').toLowerCase());
    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      const exact = candidates.find((archive) => String(archive.brandCode || '').toLowerCase() === requestedBrand);
      if (exact) return exact;
      const generic = candidates.filter((archive) => !archive.brandCode);
      return generic.length === 1 ? generic[0] : null;
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  canResolveAuArchive(dataPackage, locale, brandCode = '') {
    return Boolean(this.auArchive(dataPackage, locale, brandCode));
  }

  async auDatabasePath(dataPackage, archive) {
    const brandPart = archive.brandCode ? `.${archive.brandCode}` : '';
    const expectedMember = `data/audal${brandPart}.${archive.locale}.mdb`;
    const members = await this.archiveMemberIndex(archive.path);
    let actualMember = members.get(expectedMember.toLowerCase());
    if (!actualMember) {
      const suffix = `.${String(archive.locale).toLowerCase()}.mdb`;
      const candidates = [...members.values()].filter((member) => {
        const lower = member.toLowerCase();
        return lower.startsWith('data/audal') && lower.endsWith(suffix);
      });
      if (candidates.length === 1) actualMember = candidates[0];
    }
    if (!actualMember) throw new Error(`Could not locate the AU database in ${archive.filename}.`);
    return this.extractMember(archive.path, actualMember);
  }

  async auAsset(packageId, memberPath) {
    const dataPackage = this.package(packageId);
    const member = normalizeMember(String(memberPath || ''));
    if (!member || member.startsWith('/') || member.split('/').includes('..') ||
        !/^(?:docs\/au\/|graphics\/au\/)/i.test(member)) return null;

    let candidates = [];
    const localizedDocument = member.match(/^docs\/au\/([^/]+)\/([a-z]{2}-[a-z]{2})\//i);
    const brandAsset = member.match(/^docs\/au\/([^/]+)\//i);
    const genericDocument = member.match(/^docs\/au\/([a-z]{2}-[a-z]{2})\//i);
    if (/^graphics\/au\//i.test(member)) {
      for (const archivePath of dataPackage.auGraphicsArchives || []) {
        candidates.push({ path: archivePath });
      }
    } else if (localizedDocument) {
      candidates = (dataPackage.auArchives || []).filter((archive) =>
        String(archive.brandCode || '').toLowerCase() === localizedDocument[1].toLowerCase() &&
        archive.locale.toLowerCase() === localizedDocument[2].toLowerCase());
    } else if (brandAsset) {
      candidates = (dataPackage.auArchives || []).filter((archive) =>
        String(archive.brandCode || '').toLowerCase() === brandAsset[1].toLowerCase());
    } else if (genericDocument) {
      candidates = (dataPackage.auArchives || []).filter((archive) =>
        !archive.brandCode && archive.locale.toLowerCase() === genericDocument[1].toLowerCase());
    }

    const requestedKey = member.toLowerCase();
    for (const archive of candidates) {
      const index = await this.archiveMemberIndex(archive.path);
      const actualMember = index.get(requestedKey);
      if (actualMember) {
        return { path: await this.extractMember(archive.path, actualMember), memberPath: actualMember };
      }
    }
    return null;
  }

  async wtDatabasePath(dataPackage, locale, brandCode = '') {
    const archive = this.wtArchive(dataPackage, locale, brandCode);
    if (!archive) throw new Error(`Package ${dataPackage.label} has no maintenance archive for ${brandCode || 'the selected make'} in ${locale}.`);
    const member = `data/wtdal.${archive.brandCode}.${archive.locale}.mdb`;
    return { archive, path: await this.extractMember(archive.path, member) };
  }

  canResolveAposArchive(dataPackage) {
    return Boolean(dataPackage.aposArchive);
  }

  async aposDatabasePath(dataPackage) {
    if (!dataPackage.aposArchive) throw new Error(`Package ${dataPackage.label} has no APOS repair-operations database.`);
    return this.extractMember(dataPackage.aposArchive, 'data/ipsvrap.mdb');
  }

  snkArchive(dataPackage, locale, brandCode = '') {
    const candidates = (dataPackage.snkArchives || []).filter((archive) =>
      archive.locale.toLowerCase() === String(locale || '').toLowerCase());
    const requestedBrand = String(brandCode || '').toLowerCase();
    if (requestedBrand) {
      const exact = candidates.find((archive) =>
        String(archive.brandCode || '').toLowerCase() === requestedBrand);
      if (exact) return exact;
      const generic = candidates.filter((archive) => !archive.brandCode);
      return generic.length === 1 ? generic[0] : null;
    }
    return candidates.length === 1 ? candidates[0] : null;
  }

  canResolveSnkArchive(dataPackage, locale, brandCode = '') {
    return Boolean(this.snkArchive(dataPackage, locale, brandCode));
  }

  async snkDatabasePath(dataPackage, archive) {
    const brandPart = archive.brandCode ? `.${archive.brandCode}` : '';
    const expectedMember = `data/snkdal${brandPart}.${archive.locale}.mdb`;
    const members = await this.archiveMemberIndex(archive.path);
    let actualMember = members.get(expectedMember.toLowerCase());
    if (!actualMember) {
      const suffix = `.${String(archive.locale).toLowerCase()}.mdb`;
      const candidates = [...members.values()].filter((member) => {
        const lower = member.toLowerCase();
        return lower.startsWith('data/snkdal') && lower.endsWith(suffix);
      });
      if (candidates.length === 1) actualMember = candidates[0];
    }
    if (!actualMember) throw new Error(`Could not locate the SNK database in ${archive.filename}.`);
    return this.extractMember(archive.path, actualMember);
  }

  canResolvePassArchive(dataPackage) {
    return Boolean(dataPackage.passArchive);
  }

  async passDatabasePath(dataPackage) {
    if (!dataPackage.passArchive) throw new Error(`Package ${dataPackage.label} has no PASS work-position database.`);
    return this.extractMember(dataPackage.passArchive, 'data/pass-vw.mdb');
  }

  async passPartsDatabasePath(dataPackage) {
    if (!dataPackage.passPartsArchive) return null;
    return this.extractMember(dataPackage.passPartsArchive, 'data/pass-et.mdb');
  }

  async sazDatabasePath(dataPackage) {
    if (!dataPackage.sazArchive) throw new Error(`Package ${dataPackage.label} has no SAZ service-package archive.`);
    const members = await this.archiveMemberIndex(dataPackage.sazArchive);
    let member = members.get('data/lcsvrsazx.mdb');
    if (!member) {
      const candidates = [...members.values()].filter((item) =>
        item.toLowerCase().endsWith('/lcsvrsazx.mdb'));
      if (candidates.length === 1) member = candidates[0];
    }
    if (!member) throw new Error(`Could not locate the SAZ database in ${path.basename(dataPackage.sazArchive)}.`);
    return this.extractMember(dataPackage.sazArchive, member);
  }

  sazVehicleArchives(dataPackage, locale, makeCode, vehicleTypes = []) {
    const localeKey = String(locale || '').toLowerCase();
    const makeKey = String(makeCode || '').toLowerCase();
    const types = new Set((Array.isArray(vehicleTypes) ? vehicleTypes : [vehicleTypes])
      .map((value) => String(value || '').trim().toLowerCase()).filter(Boolean));
    return (dataPackage.sazVehicleArchives || []).filter((archive) =>
      archive.locale.toLowerCase() === localeKey &&
      String(archive.brandCode || '').toLowerCase() === makeKey &&
      types.has(String(archive.salesType || '').toLowerCase()));
  }

  async sazVehicleDatabasePath(dataPackage, archive) {
    const expected = `data/ipsvret.${archive.brandCode}.${archive.salesType}.${archive.locale}.mdb`;
    const members = await this.archiveMemberIndex(archive.path);
    let member = members.get(expected.toLowerCase());
    if (!member) {
      const name = path.posix.basename(expected).toLowerCase();
      const candidates = [...members.values()].filter((item) =>
        item.toLowerCase().startsWith('data/') && path.posix.basename(item).toLowerCase() === name);
      if (candidates.length === 1) member = candidates[0];
    }
    if (!member) throw new Error(`Could not locate the localized SAZ database in ${archive.filename}.`);
    return this.extractMember(archive.path, member);
  }

  async aposImage(packageId, filename) {
    if (!/^[a-z0-9_-]+\.tiff?$/i.test(String(filename || ''))) {
      throw new Error('The selected APOS illustration reference is invalid.');
    }
    const dataPackage = this.package(packageId);
    if (!dataPackage.aposGraphicsArchive) return null;
    const cacheKey = `${packageId}\u0000${filename.toLowerCase()}`;
    if (this.aposImageCache.has(cacheKey)) return this.aposImageCache.get(cacheKey);

    const loading = (async () => {
      const archiveMembers = await this.archiveMemberIndex(dataPackage.aposGraphicsArchive);
      const requestedPath = `graphics/apos/${filename}`;
      let memberPath = archiveMembers.get(requestedPath.toLowerCase());
      if (!memberPath) {
        const wantedName = aposImageNameKey(filename);
        const matches = [...archiveMembers.entries()].filter(([member]) =>
          member.startsWith('graphics/apos/') &&
          aposImageNameKey(path.posix.basename(member)) === wantedName);
        if (matches.length === 1) memberPath = matches[0][1];
      }
      if (!memberPath) return null;

      const filePath = await this.extractMember(dataPackage.aposGraphicsArchive, memberPath);
      let png;
      try {
        png = tiffToPng(await fs.readFile(filePath));
      } catch (error) {
        const details = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not decode APOS illustration ${filename}: ${details}`);
      }
      return `data:image/png;base64,${png.toString('base64')}`;
    })();
    this.aposImageCache.set(cacheKey, loading);
    try {
      const image = await loading;
      this.aposImageCache.set(cacheKey, image);
      return image;
    } catch (error) {
      this.aposImageCache.delete(cacheKey);
      throw error;
    }
  }

  async snkImage(packageId, filename) {
    if (!/^[a-z0-9_-]+\.tiff?$/i.test(String(filename || ''))) {
      throw new Error('The selected SNK illustration reference is invalid.');
    }
    const dataPackage = this.package(packageId);
    if (!dataPackage.snkGraphicsArchive) return null;
    const cacheKey = `${packageId}\u0000${filename.toLowerCase()}`;
    if (this.snkImageCache.has(cacheKey)) return this.snkImageCache.get(cacheKey);

    const loading = (async () => {
      const memberPath = `graphics/snk/${filename}`;
      const filePath = await this.extractMember(dataPackage.snkGraphicsArchive, memberPath);
      let png;
      try {
        png = tiffToPng(await fs.readFile(filePath));
      } catch (error) {
        const details = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not decode SNK illustration ${filename}: ${details}`);
      }
      return {
        data: `data:image/png;base64,${png.toString('base64')}`,
        width: png.readUInt32BE(16),
        height: png.readUInt32BE(20),
      };
    })();
    this.snkImageCache.set(cacheKey, loading);
    try {
      const image = await loading;
      this.snkImageCache.set(cacheKey, image);
      return image;
    } catch (error) {
      this.snkImageCache.delete(cacheKey);
      throw error;
    }
  }

  async archiveMemberIndex(archivePath, signature) {
    signature ??= await archiveSignature(archivePath);
    if (this.archiveMemberIndexes.get(archivePath)?.signature !== signature) {
      const loading = (async () => {
        const child = spawn(this.sevenZipPath, ['l', '-slt', archivePath], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        const output = [];
        const stderr = [];
        child.stdout.on('data', (chunk) => output.push(chunk));
        child.stderr.on('data', (chunk) => stderr.push(chunk));
        const exitCode = await new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', resolve);
        });
        if (exitCode !== 0) {
          const details = Buffer.concat(stderr).toString('utf8').trim();
          throw new Error(`Could not list ${path.basename(archivePath)}` + (details ? `: ${details}` : '.'));
        }
        const index = new Map();
        for (const line of Buffer.concat(output).toString('utf8').split(/\r?\n/)) {
          if (!line.startsWith('Path = ')) continue;
          const member = normalizeMember(line.slice(7).trim());
          if (!member || member === path.basename(archivePath) || member === archivePath) continue;
          index.set(member.toLowerCase(), member);
        }
        return index;
      })().catch((error) => {
        if (this.archiveMemberIndexes.get(archivePath)?.loading === loading) {
          this.archiveMemberIndexes.delete(archivePath);
        }
        throw error;
      });
      this.archiveMemberIndexes.set(archivePath, { signature, loading });
    }
    return this.archiveMemberIndexes.get(archivePath).loading;
  }

  async slpAsset(packageId, memberPath) {
    const dataPackage = this.package(packageId);
    const member = normalizeMember(String(memberPath || ''));
    if (member.includes('..') || member.startsWith('/') || !/^(?:docs\/slp\/|graphics\/slp\/)/i.test(member)) return null;
    const parts = member.split('/');
    let candidates = [];
    if (/^docs\/slp\//i.test(member)) {
      const locale = parts[3];
      candidates = (dataPackage.slpArchives || []).filter((archive) => archive.kind === 'data' &&
        archive.locale?.toLowerCase() === String(locale || '').toLowerCase() &&
        String(archive.brandCode || '').toLowerCase() === String(parts[2] || '').toLowerCase());
    } else if (/^graphics\/slp\/ft_icons\//i.test(member)) {
      candidates = (dataPackage.slpArchives || []).filter((archive) => archive.kind === 'icons');
    } else {
      const locale = /^[a-z]{2}-[a-z]{2}$/i.test(parts[3] || '') ? parts[3] : null;
      const brandCode = String(parts[2] || '').toLowerCase();
      const archives = (dataPackage.slpArchives || []).filter((archive) =>
        String(archive.brandCode || '').toLowerCase() === brandCode);
      if (locale) {
        const graphicsLocale = path.posix.basename(member).match(/\.([a-z]{2}-[a-z]{2})[-.]/i)?.[1]?.toLowerCase();
        const localized = archives.filter((archive) => archive.kind === 'locale-graphics');
        candidates = [
          ...localized.filter((archive) => archive.locale?.toLowerCase() === locale.toLowerCase()),
          ...localized.filter((archive) => archive.locale?.toLowerCase() === graphicsLocale &&
            archive.locale?.toLowerCase() !== locale.toLowerCase()),
          ...localized.filter((archive) => archive.locale?.toLowerCase() !== locale.toLowerCase() &&
            archive.locale?.toLowerCase() !== graphicsLocale),
          ...archives.filter((archive) => archive.kind === 'shared-graphics'),
        ];
      } else {
        candidates = archives.filter((archive) => archive.kind === 'shared-graphics');
      }
    }
    const requestedKey = member.toLowerCase();
    const requestedBasename = path.posix.basename(member).toLowerCase();
    for (const archive of candidates) {
      const index = await this.archiveMemberIndex(archive.path);
      const actualMember = index.get(requestedKey) ||
        (archive.kind === 'locale-graphics' || archive.kind === 'shared-graphics'
          ? [...index.values()].find((candidate) => path.posix.basename(candidate).toLowerCase() === requestedBasename)
          : null);
      if (actualMember) {
        return { path: await this.extractMember(archive.path, actualMember), memberPath: actualMember };
      }
    }
    return null;
  }

  async hs2Asset(packageId, memberPath) {
    const dataPackage = this.package(packageId);
    const member = normalizeMember(String(memberPath || ''));
    if (member.includes('..') || member.startsWith('/') || !/^docs\/hs2\//i.test(member)) return null;
    const parts = member.split('/');
    const brandCode = String(parts[2] || '').toLowerCase();
    const locale = String(parts[3] || '').toLowerCase();
    if (!brandCode || !/^[a-z]{2}-[a-z]{2}$/i.test(locale)) return null;
    const candidates = (dataPackage.hs2Archives || []).filter((archive) =>
      String(archive.brandCode || '').toLowerCase() === brandCode &&
      String(archive.locale || '').toLowerCase() === locale);
    const requestedKey = member.toLowerCase();
    for (const archive of candidates) {
      const index = await this.archiveMemberIndex(archive.path);
      const actualMember = index.get(requestedKey);
      if (actualMember) {
        const extractedPath = await this.extractMember(archive.path, actualMember);
        if (/-UTF\.html?$/i.test(actualMember)) {
          const extractedBytes = await fs.readFile(extractedPath);
          if (extractedBytes.includes(Buffer.from('\uFFFD', 'utf8'))) {
            const siblingKey = actualMember.replace(/-UTF(?=\.html?$)/i, '').toLowerCase();
            const siblingMember = index.get(siblingKey);
            if (siblingMember) {
              const siblingPath = await this.extractMember(archive.path, siblingMember);
              const siblingBytes = await fs.readFile(siblingPath);
              if (!siblingBytes.includes(Buffer.from('\uFFFD', 'utf8'))) {
                return { path: siblingPath, memberPath: siblingMember };
              }
            }
          }
        }
        return { path: extractedPath, memberPath: actualMember };
      }
    }
    return null;
  }

  llfArchive(dataPackage, locale) {
    const localeKey = String(locale || '').toLowerCase();
    return (dataPackage.llfArchives || []).find((archive) => archive.kind === 'llf' &&
      archive.locale?.toLowerCase() === localeKey) || null;
  }

  canResolveLlfArchive(dataPackage, locale) {
    return Boolean(this.llfArchive(dataPackage, locale));
  }

  async llfPages(packageId, locale) {
    const dataPackage = this.package(packageId);
    const archive = this.llfArchive(dataPackage, locale);
    if (!archive) return [];
    const index = await this.archiveMemberIndex(archive.path);
    const prefix = `docs/www/llf_general/${String(locale).toLowerCase()}/`;
    return [...index.values()]
      .filter((member) => member.toLowerCase().startsWith(prefix) && /\.html?$/i.test(member))
      .sort((left, right) => left.localeCompare(right));
  }

  async llfAsset(packageId, memberPath) {
    const dataPackage = this.package(packageId);
    const member = normalizeMember(String(memberPath || ''));
    if (member.includes('..') || member.startsWith('/') ||
        !/^docs\/www\/llf_general\//i.test(member)) return null;

    const relative = member.replace(/^docs\/www\/llf_general\//i, '');
    const localized = relative.match(/^([a-z]{2}-[a-z]{2})\//i);
    let candidates = [];
    if (localized) {
      candidates = (dataPackage.llfArchives || []).filter((archive) => archive.kind === 'llf' &&
        archive.locale?.toLowerCase() === localized[1].toLowerCase());
    } else {
      const sharedDirectory = relative.split('/')[0].toLowerCase();
      const kind = ({
        lackcss: 'llf-css',
        lackimages: 'llf-images',
        lackjs: 'llf-js',
        lackvideos: 'llf-videos',
      })[sharedDirectory];
      if (!kind) return null;
      candidates = (dataPackage.llfArchives || []).filter((archive) => archive.kind === kind);
    }

    const requestedKey = member.toLowerCase();
    for (const archive of candidates) {
      const index = await this.archiveMemberIndex(archive.path);
      const actualMember = index.get(requestedKey);
      if (actualMember) {
        return { path: await this.extractMember(archive.path, actualMember), memberPath: actualMember };
      }
    }
    return null;
  }

  async graphicsIndex(dataPackage) {
    const archives = dataPackage.graphicsArchives || [];
    const signatures = await Promise.all(archives.map(archiveSignature));
    const signature = JSON.stringify(signatures);
    if (this.graphicsIndexes.get(dataPackage.id)?.signature !== signature) {
      const loading = (async () => {
        const index = new Map();
        for (const [position, archivePath] of archives.entries()) {
          const members = await this.archiveMemberIndex(archivePath, signatures[position]);
          for (const [memberKey, memberPath] of members) {
            if (!memberKey.startsWith('graphics/wi/')) continue;
            const filename = path.posix.basename(memberPath);
            const extension = path.posix.extname(filename).toLowerCase();
            if (!['.png', '.jpg', '.jpeg', '.gif', '.svg'].includes(extension)) continue;
            const key = filename.slice(0, -extension.length).toLowerCase();
            if (!index.has(key)) index.set(key, { archivePath, memberPath, extension });
          }
        }
        return index;
      })().catch((error) => {
        if (this.graphicsIndexes.get(dataPackage.id)?.loading === loading) {
          this.graphicsIndexes.delete(dataPackage.id);
        }
        throw error;
      });
      this.graphicsIndexes.set(dataPackage.id, { signature, loading });
    }
    return this.graphicsIndexes.get(dataPackage.id).loading;
  }

  async imageData(dataPackage, reference) {
    const name = String(reference || '').trim();
    if (!/^[a-z0-9_-]+(?:\.(?:png|jpe?g|gif|svg))?$/i.test(name)) return null;
    const key = name.replace(/\.(?:png|jpe?g|gif|svg)$/i, '').toLowerCase();
    const index = await this.graphicsIndex(dataPackage);
    const image = index.get(key);
    if (!image) return null;
    const filePath = await this.extractMember(image.archivePath, image.memberPath);
    const bytes = await fs.readFile(filePath);
    const mimeTypes = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
    };
    return { mimeType: mimeTypes[image.extension], data: bytes.toString('base64') };
  }
}

module.exports = { DataSource };
