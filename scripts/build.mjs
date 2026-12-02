import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { generateIcons } from './gen-icons.mjs';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

function copyStatic() {
  fs.mkdirSync(distDir, { recursive: true });
  fs.copyFileSync(
    path.join(root, 'public', 'manifest.json'),
    path.join(distDir, 'manifest.json')
  );
  generateIcons(distDir);
}

async function runBuild() {
  if (!watch) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }
  copyStatic();

  const sharedDefine = {
    'process.env.NODE_ENV': JSON.stringify('production'),
  };

  // 1. Content script (IIFE, self-contained bundle — required for Chrome MV3 content_scripts)
  const contentBuild = build({
    root,
    plugins: [react()],
    define: sharedDefine,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: watch ? {} : null,
      lib: {
        entry: path.join(root, 'src/content/index.tsx'),
        name: 'KalendarContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          extend: true,
        },
      },
    },
  });

  // 2. Background service worker (ES module)
  const bgBuild = build({
    root,
    define: sharedDefine,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: watch ? {} : null,
      lib: {
        entry: path.join(root, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
    },
  });

  // 3. Options page (HTML + assets)
  const optionsBuild = build({
    root,
    base: './',
    plugins: [react()],
    define: sharedDefine,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      watch: watch ? {} : null,
      rollupOptions: {
        input: {
          options: path.join(root, 'options.html'),
        },
      },
    },
  });

  await Promise.all([contentBuild, bgBuild, optionsBuild]);
  console.log('\n✓ Kalendar extension built to', distDir);
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
