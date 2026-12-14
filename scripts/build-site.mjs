import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist', 'site');
const copy = (source, destination) => copyFile(join(root, source), join(output, destination));
const { version } = JSON.parse(await readFile(join(root, 'packages/web/package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a numeric app version');
const html = await readFile(join(root, 'site/index.html'), 'utf8');
await mkdir(join(output, 'assets'), { recursive: true });

// Only the landing page and the art it uses belong on the public host.
await Promise.all([
  writeFile(join(output, 'index.html'), html.replaceAll('<!--release-->', 'v' + version)),
  ...['site.css', 'site.js'].map((file) => copy('site/' + file, file)),
  ...['horizon.webp', 'sky.webp', 'alpine-dawn.webp', 'silk.webp'].map((file) =>
    copy('packages/web/src/assets/' + file, 'assets/' + file)
  ),
  copy('packages/web/assets/icon.svg', 'assets/icon.svg'),
  copy('packages/web/public/favicon.svg', 'favicon.svg'),
  copy('packages/web/public/og-image.png', 'assets/og-image.png'),
  copy('packages/web/public/privacy.html', 'privacy.html'),
]);
console.log('Static site built in dist/site');
