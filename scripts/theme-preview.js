#!/usr/bin/env bun
// Slice 2 fixture preview export: writes landing/katalog/login HTML for every
// built-in theme (light + dark) using fixture data only, and — when
// CHROME_BIN points at a Chromium/Chrome binary — headless screenshots at
// desktop (1280) and mobile (375) widths next to each HTML file.
// Usage: bun scripts/theme-preview.js [outDir]   (default: preview-out)
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { THEMES } from '../src/themes/index.js';
import { renderThemePreviewSet } from '../src/themes/preview.js';

const outDir = process.argv[2] || 'preview-out';
await mkdir(outDir, { recursive: true });
const chrome = process.env.CHROME_BIN;
let files = 0;
for (const theme of THEMES) {
  const set = renderThemePreviewSet(theme.package);
  if (!set.ok) throw new Error(`preview failed for ${theme.id}: ${JSON.stringify(set.errors)}`);
  for (const render of set.renders) {
    const base = `${theme.id}-${render.surface}-${render.mode}`;
    const htmlPath = join(outDir, `${base}.html`);
    await writeFile(htmlPath, render.html);
    files++;
    if (chrome) {
      for (const [label, width] of [['desktop', 1280], ['mobile', 375]]) {
        const shotPath = resolve(join(outDir, `${base}-${label}.png`));
        const shot = spawnSync(chrome, [
          '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
          `--window-size=${width},900`, `--screenshot=${shotPath}`,
          pathToFileURL(resolve(htmlPath)).href,
        ], { timeout: 30_000, encoding: 'utf8' });
        if (shot.status !== 0) throw new Error(`screenshot failed for ${base}-${label}: ${shot.stderr || shot.error}`);
        if (!(await stat(shotPath).catch(() => null))?.size) throw new Error(`screenshot missing or empty for ${base}-${label}: ${shotPath}`);
        files++;
      }
    }
  }
}
console.log(`theme preview: ${files} file(s) in ${outDir}${chrome ? ' (with screenshots)' : ' (HTML only; set CHROME_BIN for screenshots)'}`);
