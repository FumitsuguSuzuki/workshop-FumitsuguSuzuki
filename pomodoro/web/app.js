// 画面とタイマーの接続。現在時刻の取得・定期更新・イベント処理・保存の呼び出し・描画だけを担当する。
import {
  createTimer,
  dispatch,
  formatClock,
  formatFocusTime,
  getFinishedMessage,
  getModeLabel,
  getPrimaryActionLabel,
  getRemainingMs,
  getRemainingRatio,
  summarizeDay,
} from './timer.js';
import { loadData, saveData } from './storage.js';

const TICK_INTERVAL_MS = 250;

const LOAD_NOTICES = {
  corrupted: '保存データが壊れていたため、初期状態から始めます。',
  unavailable: 'このブラウザーでは記録を保存できません。再読み込みすると記録は失われます。',
};
const SAVE_FAILED_NOTICE = '記録を保存できませんでした。再読み込みすると、最新の記録が失われる可能性があります。';

const elements = {
  notice: document.getElementById('storage-notice'),
  modeLabel: document.getElementById('mode-label'),
  clock: document.getElementById('clock'),
  ringProgress: document.getElementById('ring-progress'),
  primaryButton: document.getElementById('primary-button'),
  resetButton: document.getElementById('reset-button'),
  completedCount: document.getElementById('completed-count'),
  focusTime: document.getElementById('focus-time'),
  announcer: document.getElementById('announcer'),
};

// localStorage へのアクセス自体が禁止されている環境では null になり、読み書きは失敗として扱われる
function getStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

const storage = getStorage();
const loaded = loadData(storage);
let state = loaded.status === 'loaded' ? loaded.data : { timer: createTimer(), history: [] };
let loadNotice = LOAD_NOTICES[loaded.status] ?? null;
let saveFailed = false;

function createSessionId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function renderNotice() {
  const message = saveFailed && loaded.status !== 'unavailable' ? SAVE_FAILED_NOTICE : loadNotice;
  if (elements.notice.textContent !== (message ?? '')) {
    elements.notice.textContent = message ?? '';
  }
  elements.notice.hidden = !message;
}

function render(now) {
  const { timer } = state;
  elements.modeLabel.textContent = getModeLabel(timer);
  elements.clock.textContent = formatClock(getRemainingMs(timer, now));
  elements.ringProgress.setAttribute('stroke-dashoffset', String(100 * (1 - getRemainingRatio(timer, now))));
  elements.primaryButton.textContent = getPrimaryActionLabel(timer);

  const today = summarizeDay(state.history, now);
  elements.completedCount.textContent = String(today.completedCount);
  elements.focusTime.textContent = formatFocusTime(today.focusMs);
  renderNotice();
}

function handle(action) {
  const now = Date.now();
  const { state: next, finishedMode } = dispatch(state, action, now, createSessionId);
  // 毎秒は書き込まず、状態が変わったときだけ保存する
  const changed = next.timer !== state.timer || next.history !== state.history;
  state = next;
  if (changed) {
    saveFailed = !saveData(storage, state);
  }
  if (finishedMode) {
    elements.announcer.textContent = getFinishedMessage(finishedMode);
  }
  render(now);
}

elements.primaryButton.addEventListener('click', () => handle('toggle'));
elements.resetButton.addEventListener('click', () => handle('reset'));

// バックグラウンドでは定期処理が間引かれるため、タブに戻った時点ですぐ再計算する
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    handle('tick');
  }
});

setInterval(() => handle('tick'), TICK_INTERVAL_MS);
// 起動時の最初の判定で、閉じている間に終了したセッションを終了予定時刻で記録する
handle('tick');
