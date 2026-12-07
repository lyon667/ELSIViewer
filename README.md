# Electronic Service Information Viewer (ELSIViewer)

The Electronic Service Information Viewer is an alternative, multiplatform,
open source, offline desktop viewer for workshop service data compatible with
ElsaWin. It does not include or distribute any copyrighted materials or connect
to an ElsaWin cloud service.

## License

The Electronic Service Information Viewer is licensed under the GNU General
Public License, version 2 or any later version (`GPL-2.0-or-later`). See
[LICENSE](LICENSE) and the [third-party notices](licenses/THIRD_PARTY_NOTICES.md)
for the terms that apply to bundled components.

## Trademarks and workshop data

The Electronic Service Information Viewer is not affiliated with, endorsed by,
sponsored by, or supported by Volkswagen AG or any Volkswagen Group company.
Volkswagen, ElsaWin, and other brand and product names identify the software and
data formats the viewer supports. Trademarks belong to their respective owners.

The viewer is distributed without Volkswagen Group software or workshop
datasets. Users are responsible for obtaining and using datasets they are
authorized to access and for complying with the terms that apply to them. The
project license grants no rights to third-party software, documentation, or
data.

## Use of AI in development

Much of this project's code was written by AI coding agents.

## Getting started

Electronic Service Information Viewer operates in real time over any provided
ElsaWin database installation media for any supported car brand available. It
neither uses an already installed ElsaWin instance nor performs any installation
on its own.

1. In **Settings**, add one or more brand base folders from ElsaWin
   installation media. The viewer reads the files in place without installing
   or modifying them.
2. Select an available data language and choose a vehicle.
3. Choose a data group, browse its entries, and find the document you need.

Settings also lets you manage multiple datasets, choose the interface language
independently from the data language, and set a size limit for the file cache.

## Supported data formats

The viewer reads database installation folders in place, including the CAB
archives and Microsoft Access (`.mdb`) databases used by the datasets. Depending
on the content available, it supports the following formats.

- HTML (`.htm`, `.html`) and XML (`.xml`) documents
- PDF documents (`.pdf`), displayed in the viewer
- Vector diagrams (`.svg`, `.svgz`)
- PNG, JPEG, GIF, and TIFF images (`.tif`, `.tiff` for TIFF)
- Microsoft Word documents (`.doc`), which can be opened with the system's
  default application

Available content may vary by dataset, vehicle, and language.

## Supported platforms

The current version targets all three desktop platforms.

- Linux (x86_64 and arm64), distributed as a separate AppImage for each architecture
- Windows (x64), distributed as a portable executable
- macOS (x64 and arm64), distributed as a separate unsigned ZIP for each architecture

The macOS build is unsigned. On first launch, macOS may require you to approve
it under **System Settings → Privacy & Security**. The ZIP must be unpacked
before use.

## Known limitations

Some source entries depend on chassis ranges or PR codes. The viewer does not
currently support VIN/chassis number or PR codes.

## Build from source

The build scripts use a POSIX shell, Node.js 22.12 or later, and npm. Install
the dependencies from the lockfile and set up Electron.

```sh
./scripts/with-local-caches.sh npm ci
npm run setup:electron
npm run build:all
```

Run `npm run build:linux:x64` or `npm run build:linux:arm64` to build an
AppImage for a single architecture.

Optionally run `npm start` to launch the app from the source tree.
See the [third-party notices](licenses/THIRD_PARTY_NOTICES.md) for bundled
component and license information.

