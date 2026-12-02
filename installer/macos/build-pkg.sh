#!/bin/bash
# Pack release/installer/mac/root into release/promptpaint-mac.pkg (run on macOS after build-installer --platform mac).
# Not signed: see installer/README.md for what that means for the person and what signing costs.
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSION="$(node -p "require('./package.json').version")"
ROOT="release/installer/mac/root"
OUT="release/installer/mac"
chmod 755 installer/macos/postinstall
mkdir -p "$OUT/scripts"
cp installer/macos/postinstall "$OUT/scripts/postinstall"
pkgbuild --root "$ROOT" --scripts "$OUT/scripts" --identifier io.github.molidestroyer.promptpaint \
  --version "$VERSION" --install-location / --ownership recommended "$OUT/promptpaint-component.pkg"
sed "s/@VERSION@/$VERSION/g" installer/macos/distribution.xml > "$OUT/distribution.xml"
productbuild --distribution "$OUT/distribution.xml" --resources installer/macos/resources --package-path "$OUT" release/promptpaint-mac.pkg
ls -lh release/promptpaint-mac.pkg
