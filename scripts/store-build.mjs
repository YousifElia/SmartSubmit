// Builds the packages to upload to the Chrome Web Store and Firefox Add-ons,
// the way Firefox's reviewers will rebuild them: from the source package
// alone, in a fresh folder, with the locked dependencies and no .env file. So
// the store versions have no built-in sync server, and the Firefox package is
// exactly what the source package builds.
//
// Usage: npm run zip:store
//   --sync-server  build in the sync server set in .env.production.local
//                  (Firefox's reviewers then need those values to rebuild it)
//
// Writes to .output/store/:
//   smartsubmit-<version>-chrome-web-store.zip   no manifest "key"
//   smartsubmit-<version>-firefox-addons.zip
//   smartsubmit-<version>-firefox-sources.zip    upload with the Firefox package
//   privacy-policy.txt                           PRIVACY.md as plain text, for Firefox Add-ons
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const withSyncServer = process.argv.includes('--sync-server');
const ENV_FILE = '.env.production.local';

function run(command, cwd, env = {}) {
  console.log(`\n> ${command}${cwd === root ? '' : `   (in ${cwd})`}`);
  const result = spawnSync(command, { cwd, stdio: 'inherit', shell: true, env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`Failed: ${command}`);
}

function unzipTo(zip, dir) {
  for (const [path, bytes] of Object.entries(unzipSync(readFileSync(zip)))) {
    if (path.endsWith('/')) continue;
    const out = join(dir, path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bytes);
  }
}

/** The files of a zip, by path. */
const filesOf = (zip) => unzipSync(readFileSync(zip));

/** Markdown as plain text: Firefox Add-ons shows a privacy policy as typed. */
const plainText = (markdown) =>
  markdown
    .replace(/^#+\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^_(.+)_$/gm, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, text, url) => (text === url ? url : `${text} (${url})`))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^- /gm, '• ');

// 1. The source package, as WXT makes it (it leaves out dotfiles, so no .env).
run('npx wxt zip -b firefox --mv3', root);
const sources = join(root, '.output', `${name}-${version}-sources.zip`);

// 2. A fresh folder with only what's in it.
const work = mkdtempSync(join(tmpdir(), 'smartsubmit-store-'));
try {
  unzipTo(sources, work);
  if (withSyncServer) {
    if (!existsSync(join(root, ENV_FILE))) throw new Error(`--sync-server needs ${ENV_FILE}.`);
    copyFileSync(join(root, ENV_FILE), join(work, ENV_FILE));
  }

  // 3. The reviewers' steps.
  run('npm ci --no-audit --no-fund', work);
  run('npx wxt zip -b firefox --mv3', work);
  run('npx wxt zip', work, { SMARTSUBMIT_STORE: '1' });

  // 4. Out to .output/store, with names that say where each goes.
  const out = join(root, '.output', 'store');
  mkdirSync(out, { recursive: true });
  const built = (browser) => join(work, '.output', `${name}-${version}-${browser}.zip`);
  const chrome = join(out, `${name}-${version}-chrome-web-store.zip`);
  const firefox = join(out, `${name}-${version}-firefox-addons.zip`);
  copyFileSync(built('chrome'), chrome);
  copyFileSync(built('firefox'), firefox);
  copyFileSync(sources, join(out, `${name}-${version}-firefox-sources.zip`));
  writeFileSync(join(out, 'privacy-policy.txt'), plainText(readFileSync(join(root, 'PRIVACY.md'), 'utf8')));

  // 5. Checks.
  const manifest = (zip) => JSON.parse(new TextDecoder().decode(filesOf(zip)['manifest.json']));
  if ('key' in manifest(chrome)) throw new Error('The Chrome package still has a manifest key.');
  for (const zip of [chrome, firefox]) {
    if (manifest(zip).version !== version) throw new Error(`${zip} isn't version ${version}.`);
  }
  if (!withSyncServer && existsSync(join(root, ENV_FILE))) {
    const url = /^WXT_SUPABASE_URL=(.*)$/m.exec(readFileSync(join(root, ENV_FILE), 'utf8'))?.[1]?.trim();
    const host = url ? new URL(url).host : '';
    for (const zip of [chrome, firefox]) {
      for (const [path, bytes] of Object.entries(filesOf(zip))) {
        if (host && new TextDecoder().decode(bytes).includes(host)) throw new Error(`${path} in ${zip} names your sync server.`);
      }
    }
  }
  console.log(`\nStore packages in ${out}:`);
  for (const file of [chrome, firefox, join(out, `${name}-${version}-firefox-sources.zip`), join(out, 'privacy-policy.txt')]) console.log(`  ${file}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
