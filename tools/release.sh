#!/usr/bin/env bash
# Gera o instalador e publica uma versão nova no GitHub Releases.
# Uso: tools/release.sh "Notas da versão"
set -euo pipefail
cd "$(dirname "$0")/.."
VER=$(node -p "require('./package.json').version")
REPO=$(node -p "require('./package.json').vertice.updateRepo")
npx tsc --noEmit
npx vite build
rm -rf release
WINEDEBUG=-all npx electron-builder --win dir --x64
(cd build && LANG=C.UTF-8 LC_ALL=C.UTF-8 makensis -V2 -DVERSION="$VER" installer.nsi)
echo "Instalador: release/Vertice-Setup-$VER.exe"
if [[ "$REPO" != OWNER/* ]]; then
  gh release create "v$VER" "release/Vertice-Setup-$VER.exe" --repo "$REPO" --title "Vértice $VER" --notes "${1:-Melhorias e correções.}"
fi
