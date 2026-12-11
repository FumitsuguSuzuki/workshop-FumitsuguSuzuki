import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DURATIONS_MS, createTimer, dispatch, pause, start } from './timer.js';
import { STORAGE_KEY, STORAGE_VERSION, loadData, parseData, saveData, serializeData } from './storage.js';

const T0 = Date.UTC(2026, 11, 11, 9, 0, 0);

function createMemoryStorage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    items,
  };
}

const sampleData = () => ({
  timer: start(createTimer(), T0, 'session-1'),
  history: [{ id: 'done-1', completedAt: '2026-12-11T08:00:00.000Z', durationMs: 25 * 60 * 1000 }],
});

test('saved data can be loaded back unchanged', () => {
  const storage = createMemoryStorage();
  const data = sampleData();

  assert.equal(saveData(storage, data), true);
  assert.deepEqual(loadData(storage), { status: 'loaded', data });
  assert.equal(JSON.parse(storage.items.get(STORAGE_KEY)).version, STORAGE_VERSION);
});

test('every timer status survives a round trip', () => {
  const running = start(createTimer('shortBreak'), T0, 'b1');
  for (const timer of [createTimer(), running, pause(running, T0 + 1000)]) {
    assert.deepEqual(parseData(serializeData({ timer, history: [] })), { timer, history: [] });
  }
});

test('missing data is reported as empty, not as an error', () => {
  assert.deepEqual(loadData(createMemoryStorage()), { status: 'empty' });
});

test('broken or unexpected data is reported as corrupted', () => {
  const valid = JSON.parse(serializeData(sampleData()));
  const cases = {
    'invalid JSON': '{"version":1,',
    'not an object': '42',
    'other version': JSON.stringify({ ...valid, version: 99 }),
    'unknown mode': JSON.stringify({ ...valid, timer: { ...valid.timer, mode: 'nap' } }),
    'running without endsAt': JSON.stringify({ ...valid, timer: { ...valid.timer, endsAt: null } }),
    'idle with endsAt': JSON.stringify({ ...valid, timer: { ...createTimer(), endsAt: T0 } }),
    'remaining longer than duration': JSON.stringify({
      ...valid,
      timer: { ...createTimer(), remainingMs: 26 * 60 * 1000 },
    }),
    'history is not an array': JSON.stringify({ ...valid, history: {} }),
    'record with invalid date': JSON.stringify({
      ...valid,
      history: [{ ...valid.history[0], completedAt: 'yesterday' }],
    }),
    'record without id': JSON.stringify({ ...valid, history: [{ ...valid.history[0], id: '' }] }),
  };

  for (const [name, text] of Object.entries(cases)) {
    const storage = createMemoryStorage({ [STORAGE_KEY]: text });
    assert.deepEqual(loadData(storage), { status: 'corrupted' }, name);
  }
});

test('a storage that cannot be read is reported as unavailable', () => {
  const storage = {
    getItem() {
      throw new Error('SecurityError');
    },
  };
  assert.deepEqual(loadData(storage), { status: 'unavailable' });
});

test('a failed write is reported as a failure', () => {
  const storage = {
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(saveData(storage, sampleData()), false);
});

test('a focus session that expired while the page was closed is recorded at its end time on restore', () => {
  const storage = createMemoryStorage();
  saveData(storage, { timer: start(createTimer(), T0, 'closed-tab'), history: [] });

  const loaded = loadData(storage);
  const reopenedAt = T0 + 10 * 60 * 60 * 1000;
  const { state } = dispatch(loaded.data, 'tick', reopenedAt, () => 'unused');

  assert.deepEqual(state.timer, createTimer('shortBreak'));
  assert.deepEqual(state.history, [{
    id: 'closed-tab',
    completedAt: new Date(T0 + DURATIONS_MS.focus).toISOString(),
    durationMs: DURATIONS_MS.focus,
  }]);
});

test('a timer paused after the clock went back can still be restored', () => {
  const storage = createMemoryStorage();
  const timer = pause(start(createTimer(), T0, 'clock-back'), T0 - 10 * 60 * 1000);
  saveData(storage, { timer, history: [] });

  assert.equal(loadData(storage).status, 'loaded');
});
