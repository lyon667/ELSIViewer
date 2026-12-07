const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');
const arch = process.argv[2];

if (!['x64', 'arm64'].includes(arch)) {
  throw new Error('Specify the macOS ZIP architecture: x64 or arm64.');
}

// The app does not use electron-updater, so its macOS ZIP block map is not needed.
const blockmapPath = path.resolve(__dirname, '..', 'dist', `ELSIViewer-${version}-macos-${arch}.zip.blockmap`);

try {
  fs.unlinkSync(blockmapPath);
  console.log('Removed unused macOS ZIP update block map.');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
