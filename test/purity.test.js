import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

test('core runs in a browser: nothing outside core/node touches a Node API', async () => {
  const files = (await readdir('core')).filter(f => f.endsWith('.js'));
  assert.ok(files.length >= 14);
  for (const f of files) {
    const src = await readFile(`core/${f}`, 'utf8');
    assert.doesNotMatch(src, /from\s+['"]node:|require\(|\bprocess\.|\bBuffer\b|__dirname/, f);
  }
});

test('the public index exports the names later phases build on', async () => {
  const api = await import('../core/index.js');
  for (const name of ['openWorkspace', 'resolveId', 'defaultConfig', 'normalizeConfig', 'parseModelReply', 'normalizeChangeSet',
                      'validate', 'stampChangeSet', 'reviveChangeSet', 'applyChangeSet', 'undo', 'exportBundle', 'importBundle', 'countWords', 'measureBudgets',
                      'ConfigError', 'ReplyError', 'ApplyError', 'LandError', 'UndoError', 'BundleError']) {
    assert.equal(typeof api[name], 'function', name);
  }
});
