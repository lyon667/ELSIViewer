const { TextDecoder } = require('node:util');

const charsetAliases = new Map([
  ['utf8', 'utf-8'],
  ['cp1250', 'windows-1250'],
  ['x-cp1250', 'windows-1250'],
  ['cp1251', 'windows-1251'],
  ['x-cp1251', 'windows-1251'],
  ['cp1252', 'windows-1252'],
  ['x-cp1252', 'windows-1252'],
  ['latin1', 'windows-1252'],
  ['latin2', 'iso-8859-2'],
  ['iso8859-2', 'iso-8859-2'],
  ['iso8859-5', 'iso-8859-5'],
  ['cyrillic', 'iso-8859-5'],
]);

function decodeHtml(input) {
  const bytes = Buffer.from(input);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return bytes.subarray(2).toString('utf16le');
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2)).replace(/^\uFEFF/, '');
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.subarray(3).toString('utf8');
  }
  if (bytes.length > 4 && bytes[1] === 0 && bytes[3] === 0) {
    return bytes.toString('utf16le').replace(/^\uFEFF/, '');
  }
  if (bytes.length > 4 && bytes[0] === 0 && bytes[2] === 0) {
    return new TextDecoder('utf-16be').decode(bytes).replace(/^\uFEFF/, '');
  }

  const declared = detectHtmlCharset(bytes);
  const label = charsetAliases.get(declared.toLowerCase()) || declared;

  try {
    return new TextDecoder(label).decode(bytes).replace(/^\uFEFF/, '');
  } catch (error) {
    console.warn(`Unsupported HTML charset "${declared}"; falling back to UTF-8: ${error.message}`);
    return bytes.toString('utf8').replace(/^\uFEFF/, '');
  }
}

function detectHtmlCharset(input) {
  const bytes = Buffer.from(input);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes.length > 4 && bytes[1] === 0 && bytes[3] === 0) return 'utf-16le';
  if (bytes.length > 4 && bytes[0] === 0 && bytes[2] === 0) return 'utf-16be';
  const header = bytes.subarray(0, 8192).toString('latin1');
  return header.match(/<meta\b[^>]*\bcharset\s*=\s*["']?\s*([^\s"'/>;]+)/i)?.[1]
    || header.match(/<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)["']/i)?.[1]
    || 'utf-8';
}

function normalizeHtmlCharset(html) {
  return String(html).replace(/<meta\b[^>]*>/gi, (tag) => {
    if (!/\bcharset\s*=/i.test(tag)) return tag;
    return tag.replace(/(\bcharset\s*=\s*)(["']?)[^\s"'/>;]+\2/i, '$1$2utf-8$2');
  });
}

module.exports = { decodeHtml, normalizeHtmlCharset };
