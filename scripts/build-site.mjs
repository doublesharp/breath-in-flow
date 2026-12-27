import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist', 'site');
const copy = (source, destination) => copyFile(join(root, source), join(output, destination));
const { version } = JSON.parse(await readFile(join(root, 'packages/web/package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a numeric app version');
const html = await readFile(join(root, 'site/index.html'), 'utf8');

// The same filenames drive the static fallback, the browser and the CI release gate.
const installers = new Set();
const page = html
  .replaceAll('<!--release-->', 'v' + version)
  .replace(
    /(data-file="([^"]+)"\s+href="https:\/\/github.com\/doublesharp\/breath-in-flow\/releases\/)latest"/g,
    (_, prefix, template) => {
      const name = template.replace('{version}', version);
      installers.add(name);
      return `${prefix}download/v${version}/${name}"`;
    }
  );
if (installers.size !== 7) throw new Error('Expected seven distinct installer links');
if (process.argv[2] === '--check-installers') {
  const directory = process.argv[3];
  const files = await readdir(directory);
  for (const name of installers) {
    // Match electron-builder's spaces to the public download names before upload.
    const matches = files.filter((file) => file.replaceAll(' ', '.') === name);
    if (matches.length !== 1) throw new Error(`Expected one installer for ${name}`);
    const source = join(directory, matches[0]);
    const info = await stat(source);
    if (!info.isFile() || !info.size) throw new Error(`Invalid installer: ${name}`);
    if (matches[0] !== name) await rename(source, join(directory, name));
  }
  console.log('All seven installer files are present.');
  process.exit(0);
}
await mkdir(join(output, 'assets'), { recursive: true });

// Only the landing page and the art it uses belong on the public host.
await Promise.all([
  writeFile(join(output, 'index.html'), page),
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
