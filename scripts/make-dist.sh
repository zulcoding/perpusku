#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
rm -rf dist && mkdir dist
tar --exclude=node_modules --exclude=data --exclude=dist -czf dist/library-spike-hono.tar.gz package.json bun.lock src test docs README.md
ls -lh dist/library-spike-hono.tar.gz
