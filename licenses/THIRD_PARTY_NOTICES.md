# Third-party components

The original source code for the Electronic Service Information Viewer is
licensed under GPL version 2 or any later version (`GPL-2.0-or-later`). The
combined app uses GPL version 3 terms to include
`@stackline/cfb` under Apache-2.0. Both GPL texts are included in
`resources/licenses/`.

The packaged application includes these components under their own licenses:

- Electron is licensed under MIT. Its notice and the Chromium notices are in
  `LICENSE.electron.txt` and `LICENSES.chromium.html`.
- `@stackline/cfb` is licensed under Apache-2.0. `mdb-reader` and `utif` are
  licensed under MIT. JavaScript package notices are included with their
  packages in the application archive.
- `7zip-bin-full` supplies the 7-Zip CAB extractor, which the viewer runs as a
  separate program. The npm package's MIT notice is in
  `resources/tools/7zip-bin-license.txt`. The redistributed 7-Zip binaries
  have their own LGPL 2.1 or later, BSD, and unRAR license terms in
  `resources/tools/7zip-License.txt`. The full LGPL 2.1 text is in
  `resources/licenses/LGPL-2.1.txt`. Upstream source releases are available
  from the [7-Zip download page](https://www.7-zip.org/download.html).
  The macOS packages use the architecture-specific `7zzc` executables.
  Their modified source is available from the
  [ollm/7zip fork](https://github.com/ollm/7zip).
