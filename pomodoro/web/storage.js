// 保存データの検証と読み書き。保存先（localStorage など）は引数で受け取る。
import { DURATIONS_MS } from './timer.js';

export const STORAGE_KEY = 'pomodoro-timer';
export const STORAGE_VERSION = 1;

const STATUSES = new Set(['idle', 'running', 'paused']);

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0;

function isValidTimer(timer) {
  if (typeof timer !== 'object' || timer === null) {
    return false;
  }
  const { mode, status, durationMs, remainingMs, endsAt, sessionId } = timer;
  if (typeof mode !== 'string' || !Object.hasOwn(DURATIONS_MS, mode) || !STATUSES.has(status)) {
    return false;
  }
  if (!isFiniteNumber(durationMs) || durationMs <= 0) {
    return false;
  }
  if (!isFiniteNumber(remainingMs) || remainingMs < 0 || remainingMs > durationMs) {
    return false;
  }
  if (status === 'running'
    ? !isFiniteNumber(endsAt) || Number.isNaN(new Date(endsAt).getTime())
    : endsAt !== null) {
    return false;
  }
  return status === 'idle' ? sessionId === null : isNonEmptyString(sessionId);
}

function isValidRecord(record) {
  return typeof record === 'object'
    && record !== null
    && isNonEmptyString(record.id)
    && typeof record.completedAt === 'string'
    && !Number.isNaN(Date.parse(record.completedAt))
    && isFiniteNumber(record.durationMs)
    && record.durationMs > 0;
}

export function serializeData({ timer, history }) {
  return JSON.stringify({ version: STORAGE_VERSION, timer, history });
}

// 文字列を検証して { timer, history } に戻す。形式が正しくなければ null を返す。
export function parseData(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || parsed.version !== STORAGE_VERSION) {
    return null;
  }
  const { timer, history } = parsed;
  if (!isValidTimer(timer) || !Array.isArray(history) || !history.every(isValidRecord)) {
    return null;
  }
  return { timer, history };
}

// 結果の status は次のいずれか。
// - empty：保存データがない
// - loaded：data に復元したデータが入る
// - corrupted：保存データが壊れている、または形式が違う
// - unavailable：保存先を読み込めない
export function loadData(storage) {
  let text;
  try {
    text = storage.getItem(STORAGE_KEY);
  } catch {
    return { status: 'unavailable' };
  }
  if (text === null) {
    return { status: 'empty' };
  }
  const data = parseData(text);
  return data ? { status: 'loaded', data } : { status: 'corrupted' };
}

// 書き込みに成功したかどうかを返す。容量不足や保存の禁止による例外は失敗として扱う。
export function saveData(storage, data) {
  try {
    storage.setItem(STORAGE_KEY, serializeData(data));
    return true;
  } catch {
    return false;
  }
}
