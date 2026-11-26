// Run: npm test  (node --test; Node strips the TypeScript types)
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { desktopEntry, PathIndex, skipName, type FsLike } from './pathIndex.ts';

type Tree = { [name: string]: Tree | number }; // number = file size
const R = path.join('C:', 'Users', 'me');

function fakeFs(tree: Tree, mtimes: Record<string, number> = {}) {
  const reads: string[] = [];
  const at = (p: string): Tree | number | undefined => {
    const parts = path.relative(R, p).split(path.sep).filter(Boolean);
    let node: Tree | number = tree;
    for (const part of parts) {
      if (typeof node === 'number' || !(part in node)) return undefined;
      node = node[part];
    }
    return node;
  };
  const fs: FsLike = {
    async readdir(p) {
      reads.push(p);
      const node = at(p);
      if (!node || typeof node === 'number') throw new Error('ENOTDIR');
      return Object.entries(node).map(([name, v]) => ({ name, isDirectory: () => typeof v !== 'number', isFile: () => typeof v === 'number' }));
    },
    async stat(p) {
      const node = at(p);
      if (node === undefined) throw new Error('ENOENT');
      return { mtimeMs: mtimes[p] ?? 1, size: typeof node === 'number' ? node : 0 };
    },
  };
  return { fs, reads, mtimes };
}

const TREE: Tree = {
  Documents: { 'report.docx': 10, node_modules: { junk: 1 }, '.hidden': { x: 1 }, Projects: { gargantua: { 'main.ts': 5 } } },
  Videos: { 'holiday.mp4': 5000 },
  AppData: { stuff: 1 },
  $Recycle: { x: 1 },
};

test('skips noisy folders and hidden names', async () => {
  const { fs } = fakeFs(TREE);
  const idx = new PathIndex();
  await idx.scan([R], fs);
  const all = [...idx.dirs.keys()].join('|');
  assert.ok(!/node_modules|AppData|\.hidden|\$Recycle/.test(all), all);
  assert.ok(idx.dirs.has(path.join(R, 'Documents', 'Projects', 'gargantua')));
});

test('reuses a folder whose mtime did not change', async () => {
  const { fs, reads, mtimes } = fakeFs(TREE);
  const idx = new PathIndex();
  await idx.scan([R], fs);
  reads.length = 0;
  mtimes[path.join(R, 'Videos')] = 2; // only Videos changed
  await idx.scan([R], fs);
  assert.deepEqual(reads, [path.join(R, 'Videos')]);
  assert.equal(idx.lastReads, 1);
});

test('toJSON / fromJSON round-trip and typo-tolerant lookup', async () => {
  const { fs } = fakeFs(TREE);
  const idx = new PathIndex();
  await idx.scan([R], fs);
  idx.apps = [{ name: 'Visual Studio Code', target: 'C:\\Code.exe' }];
  const copy = PathIndex.fromJSON(JSON.parse(JSON.stringify(idx.toJSON())));
  assert.equal(copy.dirs.size, idx.dirs.size);
  assert.equal(copy.lookup('holiday')[0]?.section, 'media_library');
  assert.equal(copy.lookup('holliday')[0]?.name, 'holiday.mp4'); // typo
  assert.equal(copy.lookup('visual', { sections: ['installed_apps'] })[0]?.path, 'C:\\Code.exe');
  const ctx = copy.contextFor('open the report about gargantua');
  assert.ok(ctx.personal_files?.some((p) => p.endsWith('report.docx')));
});

test('Linux .desktop entries: name of real apps, hidden and non-apps skipped', () => {
  const app = '[Desktop Entry]\nType=Application\nName=Firefox\nExec=firefox %u\n\n[Desktop Action new-window]\nName=New Window\n';
  assert.equal(desktopEntry(app), 'Firefox');
  assert.equal(desktopEntry(app.replace('Exec', 'NoDisplay=true\nExec')), null);
  assert.equal(desktopEntry('[Desktop Entry]\nType=Link\nName=Docs\n'), null);
  assert.equal(desktopEntry('[Desktop Entry]\r\nType=Application\r\nName=Code\r\n'), 'Code'); // CRLF files
  assert.equal(desktopEntry('Name=Orphan\n'), null);
});

test('macOS bundles are skipped only on macOS', () => {
  assert.equal(skipName('Slack.app', 'darwin'), true);
  assert.equal(skipName('Photos Library.photoslibrary', 'darwin'), true);
  assert.equal(skipName('Slack.app', 'win32'), false);
  assert.equal(skipName('projects', 'darwin'), false);
});
