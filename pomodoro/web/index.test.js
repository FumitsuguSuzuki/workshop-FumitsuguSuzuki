import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (name) => readFile(new URL(name, import.meta.url), 'utf8');

// app.js が参照する要素が index.html から消えると、画面が動かなくなる。
test('every element id used by app.js exists in index.html', async () => {
  const [html, app] = await Promise.all([read('./index.html'), read('./app.js')]);
  const ids = [...app.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);

  assert.ok(ids.length > 0);
  for (const id of ids) {
    assert.match(html, new RegExp(`\\bid="${id}"`), `index.html has no element with id="${id}"`);
  }
});
