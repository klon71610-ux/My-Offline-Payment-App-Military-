
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const webDir = path.join(root, 'www');

const webFiles = [
  'index.html',
  'style.css',
  'script.js',
  'auth.js',
  'payment-sync.js',
  'supabase-config.js',
  'manifest.json',
  'service-worker.js',
  'icon-192.png',
  'icon-512.png'
];

await mkdir(webDir, { recursive: true });

for (const file of webFiles) {
  await copyFile(
    path.join(root, file),
    path.join(webDir, file)
  );
}

const sdkSource = path.join(
  root,
  'node_modules',
  '@supabase',
  'supabase-js',
  'dist',
  'umd',
  'supabase.js'
);

const sdkDestination = path.join(webDir, 'supabase.min.js');

await copyFile(sdkSource, sdkDestination);

const indexPath = path.join(webDir, 'index.html');
let html = await readFile(indexPath, 'utf8');

const cdnScript =
  /<script\s+src=["']https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2["']\s*><\/script>/i;

if (!cdnScript.test(html)) {
  throw new Error('Supabase CDN script was not found in index.html');
}

html = html.replace(
  cdnScript,
  '<script src="./supabase.min.js"></script>'
);

await writeFile(indexPath, html, 'utf8');

console.log('Android web assets prepared successfully.');
