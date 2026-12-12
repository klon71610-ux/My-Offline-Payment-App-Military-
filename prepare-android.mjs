import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const webDir = join(root, 'www');
const files = [
  'index.html', 'style.css', 'script.js', 'auth.js',
  'payment-sync.js', 'supabase-config.js', 'manifest.json', 'service-worker.js',
  'icon-192.png', 'icon-512.png'
];

await mkdir(webDir, { recursive: true });
for (const file of files) {
  await cp(join(root, file), join(webDir, file));
}

const sdkPath = join(root, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
if (!existsSync(sdkPath)) {
  throw new Error(`Supabase browser SDK not found at ${sdkPath}`);
}
await cp(sdkPath, join(webDir, 'supabase.min.js'));

const indexPath = join(webDir, 'index.html');
let html = await readFile(indexPath, 'utf8');
const cdnTag = '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>';
if (!html.includes(cdnTag)) {
  throw new Error('Expected Supabase CDN script tag was not found in index.html');
}
html = html.replace(cdnTag, '<script src="./supabase.min.js"></script>');
await writeFile(indexPath, html, 'utf8');
console.log('Android web assets prepared; Supabase SDK is bundled locally.');
