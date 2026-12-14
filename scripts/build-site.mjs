import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist', 'site');
const copy = (source, destination) => copyFile(join(root, source), join(output, destination));
await mkdir(join(output, 'assets'), { recursive: true });

// Only the landing page and the art it uses belong on the public host.
await Promise.all([
  ...['index.html', 'site.css', 'site.js'].map((file) => copy('site/' + file, file)),
  ...['horizon.webp', 'sky.webp', 'alpine-dawn.webp', 'silk.webp'].map((file) =>
    copy('packages/web/src/assets/' + file, 'assets/' + file)
  ),
  copy('packages/web/assets/icon.svg', 'assets/icon.svg'),
  copy('packages/web/public/favicon.svg', 'favicon.svg'),
  copy('packages/web/public/og-image.png', 'assets/og-image.png'),
  copy('packages/web/public/privacy.html', 'privacy.html'),
]);
console.log('Static site built in dist/site');
