#!/bin/sh
# Run after bun install --frozen-lockfile. Publish only the listed files.
set -eu
cd "$(dirname "$0")/.."
mkdir -p dist
work=$(mktemp -d "$PWD/dist/.release.XXXXXX")
trap 'rm -rf "$work"' EXIT
version=$(node -p 'require("./package.json").version')
name="perpusku-$version-node"
bun build src/server.js --target=node --format=cjs --outfile="$work/server.cjs"
node scripts/release-manifest.js "$work"
cp docs/PANDUAN-HOSTING.md "$work/"
# The panel may unpack as a different user from the Node process.
chmod 0644 "$work/package.json" "$work/server.cjs" "$work/PANDUAN-HOSTING.md" "$work/THIRD-PARTY-NOTICES.txt"
(cd "$work" && zip -q -X "$name.zip" package.json server.cjs PANDUAN-HOSTING.md THIRD-PARTY-NOTICES.txt)
mv "$work/$name.zip" dist/
(cd dist && sha256sum "$name.zip" > "$name.zip.sha256")
ls -lh "dist/$name.zip"
