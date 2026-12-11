import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DURATIONS_MS,
  createTimer,
  formatClock,
  getRemainingMs,
  getRemainingRatio,
  pause,
  reset,
  getModeLabel,
  getPrimaryActionLabel,
  togglePrimary,
  addRecord,
  advance,
  dispatch,
  formatFocusTime,
  summarizeDay,
  getFinishedMessage,
  resume,
  start,
} from './timer.js';

const T0 = Date.UTC(2026, 11, 11, 9, 0, 0);
const SEC = 1000;

test('start sets endsAt from the current time and keeps counting down', () => {
  const timer = start(createTimer(), T0, 's1');

  assert.equal(timer.status, 'running');
  assert.equal(timer.endsAt, T0 + DURATIONS_MS.focus);
  assert.equal(timer.sessionId, 's1');
  assert.equal(getRemainingMs(timer, T0 + 60 * SEC), DURATIONS_MS.focus - 60 * SEC);
});

test('remaining time never goes below zero', () => {
  const timer = start(createTimer(), T0, 's1');

  assert.equal(getRemainingMs(timer, T0 + DURATIONS_MS.focus + 5 * SEC), 0);
});

test('remaining time never exceeds the duration even if the clock goes back', () => {
  const timer = start(createTimer(), T0, 's1');
  const pausedAfterClockChange = pause(timer, T0 - 10 * 60 * SEC);

  assert.equal(getRemainingMs(timer, T0 - 10 * 60 * SEC), DURATIONS_MS.focus);
  assert.equal(pausedAfterClockChange.remainingMs, DURATIONS_MS.focus);
});

test('time passing while paused does not reduce the remaining time', () => {
  const paused = pause(start(createTimer(), T0, 's1'), T0 + 10 * SEC);

  assert.equal(paused.status, 'paused');
  assert.equal(paused.endsAt, null);
  assert.equal(getRemainingMs(paused, T0 + 10 * 60 * SEC), DURATIONS_MS.focus - 10 * SEC);
});

test('resume continues from the remaining time at pause and keeps the session', () => {
  const paused = pause(start(createTimer(), T0, 's1'), T0 + 10 * SEC);
  const resumed = resume(paused, T0 + 60 * SEC);

  assert.equal(resumed.status, 'running');
  assert.equal(resumed.sessionId, 's1');
  assert.equal(getRemainingMs(resumed, T0 + 70 * SEC), DURATIONS_MS.focus - 20 * SEC);
});

test('reset returns to the initial state of the current mode from any status', () => {
  const running = start(createTimer('shortBreak'), T0, 's1');

  for (const timer of [running, pause(running, T0 + SEC), createTimer('shortBreak')]) {
    assert.deepEqual(reset(timer), createTimer('shortBreak'));
  }
});

test('actions that do not apply to the current status leave the timer unchanged', () => {
  const idle = createTimer();
  const running = start(idle, T0, 's1');
  const paused = pause(running, T0 + SEC);

  assert.equal(pause(idle, T0), idle);
  assert.equal(resume(running, T0), running);
  assert.equal(start(paused, T0, 's2'), paused);
});

test('createTimer rejects unknown modes', () => {
  assert.throws(() => createTimer('nap'), /unknown mode/);
});

test('remaining ratio goes from 1 to 0', () => {
  const timer = start(createTimer(), T0, 's1');

  assert.equal(getRemainingRatio(timer, T0), 1);
  assert.equal(getRemainingRatio(timer, T0 + DURATIONS_MS.focus / 2), 0.5);
  assert.equal(getRemainingRatio(timer, T0 + DURATIONS_MS.focus), 0);
});

test('formatClock rounds partial seconds up and pads to MM:SS', () => {
  assert.equal(formatClock(25 * 60 * SEC), '25:00');
  assert.equal(formatClock(61 * SEC), '01:01');
  assert.equal(formatClock(1), '00:01');
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(-5), '00:00');
});

test('primary button cycles through start, pause and resume', () => {
  let ids = 0;
  const createSessionId = () => `s${++ids}`;

  const idle = createTimer();
  assert.equal(getPrimaryActionLabel(idle), '開始');

  const running = togglePrimary(idle, T0, createSessionId);
  assert.equal(running.status, 'running');
  assert.equal(running.sessionId, 's1');
  assert.equal(getPrimaryActionLabel(running), '一時停止');

  const paused = togglePrimary(running, T0 + SEC, createSessionId);
  assert.equal(paused.status, 'paused');
  assert.equal(getPrimaryActionLabel(paused), '再開');

  const resumed = togglePrimary(paused, T0 + 2 * SEC, createSessionId);
  assert.equal(resumed.status, 'running');
  assert.equal(resumed.sessionId, 's1', 'resuming must not start a new session');
});

test('mode label describes the current mode', () => {
  assert.equal(getModeLabel(createTimer('focus')), '作業中');
  assert.equal(getModeLabel(createTimer('shortBreak')), '休憩中');
});

const runningFocus = () => start(createTimer('focus'), T0, 'focus-1');
const FOCUS_END = T0 + DURATIONS_MS.focus;

test('a session does not finish one millisecond before endsAt', () => {
  const result = advance(runningFocus(), FOCUS_END - 1);

  assert.equal(result.finishedMode, null);
  assert.equal(result.record, null);
  assert.equal(result.timer.status, 'running');
});

test('a focus session finishes exactly at endsAt and switches to an idle break', () => {
  const result = advance(runningFocus(), FOCUS_END);

  assert.equal(result.finishedMode, 'focus');
  assert.deepEqual(result.timer, createTimer('shortBreak'));
  assert.deepEqual(result.record, {
    id: 'focus-1',
    completedAt: new Date(FOCUS_END).toISOString(),
    durationMs: DURATIONS_MS.focus,
  });
});

test('completion time is endsAt even when detected much later', () => {
  const result = advance(runningFocus(), FOCUS_END + 8 * 60 * 60 * SEC);

  assert.equal(result.record.completedAt, new Date(FOCUS_END).toISOString());
  assert.equal(result.timer.status, 'idle', 'the next session must not start automatically');
});

test('a finished break switches back to idle focus without a record', () => {
  const breakTimer = start(createTimer('shortBreak'), T0, 'break-1');
  const result = advance(breakTimer, T0 + DURATIONS_MS.shortBreak);

  assert.equal(result.finishedMode, 'shortBreak');
  assert.equal(result.record, null);
  assert.deepEqual(result.timer, createTimer('focus'));
});

test('paused and idle timers never finish', () => {
  const paused = pause(runningFocus(), T0 + SEC);

  for (const timer of [paused, createTimer()]) {
    assert.equal(advance(timer, FOCUS_END + 60 * 60 * SEC).finishedMode, null);
  }
});

test('addRecord ignores a record whose session is already recorded', () => {
  const record = advance(runningFocus(), FOCUS_END).record;
  const once = addRecord([], record);

  assert.equal(addRecord(once, { ...record }), once);
  assert.equal(addRecord(once, null), once);
  assert.equal(once.length, 1);
});

test('repeated ticks after completion record the session only once', () => {
  let state = { timer: runningFocus(), history: [] };
  for (const now of [FOCUS_END, FOCUS_END + SEC, FOCUS_END + 2 * SEC]) {
    state = dispatch(state, 'tick', now, () => 'unused').state;
  }

  assert.equal(state.history.length, 1);
});

test('a click at the moment a session ends does not start the next one', () => {
  const result = dispatch({ timer: runningFocus(), history: [] }, 'toggle', FOCUS_END, () => 'next');

  assert.equal(result.finishedMode, 'focus');
  assert.equal(result.state.timer.mode, 'shortBreak');
  assert.equal(result.state.timer.status, 'idle');
});

test('dispatch applies actions while the session is still running', () => {
  const state = { timer: createTimer(), history: [] };
  const started = dispatch(state, 'toggle', T0, () => 'new-id').state;
  const resetState = dispatch(started, 'reset', T0 + SEC, () => 'unused').state;

  assert.equal(started.timer.sessionId, 'new-id');
  assert.deepEqual(resetState.timer, createTimer());
  assert.throws(() => dispatch(state, 'jump', T0, () => 'x'), /unknown action/);
});

// 日付境界の検証はローカル時刻で組み立て、実行環境のタイムゾーンに依存しないようにする
const localTime = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const focusRecord = (id, completedAt) => ({
  id,
  completedAt: new Date(completedAt).toISOString(),
  durationMs: DURATIONS_MS.focus,
});

test('summarizeDay counts only focus sessions completed on the same local date', () => {
  const history = [
    focusRecord('yesterday', localTime(10, 23, 59)),
    focusRecord('morning', localTime(11, 0, 0)),
    focusRecord('evening', localTime(11, 23, 59)),
    focusRecord('tomorrow', localTime(12, 0, 0)),
  ];

  assert.deepEqual(summarizeDay(history, localTime(11, 12)), {
    completedCount: 2,
    focusMs: 2 * DURATIONS_MS.focus,
  });
  assert.deepEqual(summarizeDay([], localTime(11, 12)), { completedCount: 0, focusMs: 0 });
});

test('a focus session that ended before midnight counts for that day even if detected the next morning', () => {
  const lateStart = localTime(10, 23, 30); // 23:55 に終了予定
  let state = { timer: start(createTimer(), lateStart, 'late'), history: [] };
  const nextMorning = localTime(11, 8);
  state = dispatch(state, 'tick', nextMorning, () => 'unused').state;

  assert.equal(summarizeDay(state.history, localTime(10, 23, 59)).completedCount, 1);
  assert.equal(summarizeDay(state.history, nextMorning).completedCount, 0);
});

test('finished breaks are not included in the focus time', () => {
  let state = { timer: start(createTimer('shortBreak'), localTime(11, 9), 'break'), history: [] };
  state = dispatch(state, 'tick', localTime(11, 9, 5), () => 'unused').state;

  assert.deepEqual(summarizeDay(state.history, localTime(11, 10)), { completedCount: 0, focusMs: 0 });
});

test('formatFocusTime shows hours and minutes', () => {
  const minutes = (n) => n * 60 * SEC;
  assert.equal(formatFocusTime(0), '0分');
  assert.equal(formatFocusTime(minutes(25)), '25分');
  assert.equal(formatFocusTime(minutes(100)), '1時間40分');
  assert.equal(formatFocusTime(minutes(120)), '2時間');
  assert.equal(formatFocusTime(minutes(25) - 1), '24分');
});

test('a finished session has a message to announce, other updates do not', () => {
  assert.match(getFinishedMessage('focus'), /作業が終わりました/);
  assert.match(getFinishedMessage('shortBreak'), /休憩が終わりました/);
  assert.equal(getFinishedMessage(null), null);
});
