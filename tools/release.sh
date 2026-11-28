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
# A publicação acontece no GitHub Actions: suba a versão no package.json,
# escreva release-notes.md e envie para a main.
