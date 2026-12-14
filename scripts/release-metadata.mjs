import { readFileSync } from 'node:fs';

// Native packages keep the numeric version even when the Git tag names a preview.
const { version } = JSON.parse(
  readFileSync(new URL('../packages/web/package.json', import.meta.url), 'utf8')
);
const tag = process.argv[2];
const match = /^v(\d+\.\d+\.\d+)(?:-([a-z0-9-]+(?:\.[a-z0-9-]+)*))?$/i.exec(tag);
if (!match || match[1] !== version) {
  throw new Error(`Expected v${version} or a prerelease tag such as v${version}-preview.1`);
}
console.log(`asset_version=${version}`);
console.log(`prerelease=${Boolean(match[2])}`);
