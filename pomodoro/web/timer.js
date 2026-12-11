// タイマーの状態遷移と時間計算。DOM・現在時刻の取得・保存には依存しない純粋関数だけを置く。

const MINUTE_MS = 60 * 1000;

export const DURATIONS_MS = Object.freeze({
  focus: 25 * MINUTE_MS,
  shortBreak: 5 * MINUTE_MS,
});

export function createTimer(mode = 'focus') {
  const durationMs = DURATIONS_MS[mode];
  if (durationMs === undefined) {
    throw new Error(`unknown mode: ${mode}`);
  }
  return {
    mode,
    status: 'idle',
    durationMs,
    remainingMs: durationMs,
    endsAt: null,
    sessionId: null,
  };
}

// OS の時計が戻っても、残り時間がモードの長さを超えないようにする
export function getRemainingMs(timer, now) {
  if (timer.status === 'running') {
    return Math.min(timer.durationMs, Math.max(0, timer.endsAt - now));
  }
  return timer.remainingMs;
}

export function start(timer, now, sessionId) {
  if (timer.status !== 'idle') {
    return timer;
  }
  return { ...timer, status: 'running', endsAt: now + timer.remainingMs, sessionId };
}

export function pause(timer, now) {
  if (timer.status !== 'running') {
    return timer;
  }
  return { ...timer, status: 'paused', remainingMs: getRemainingMs(timer, now), endsAt: null };
}

export function resume(timer, now) {
  if (timer.status !== 'paused') {
    return timer;
  }
  return { ...timer, status: 'running', endsAt: now + timer.remainingMs };
}

export function reset(timer) {
  return createTimer(timer.mode);
}

// 円形プログレスに使う残り時間の割合（1 = 満タン、0 = 終了）
export function getRemainingRatio(timer, now) {
  return getRemainingMs(timer, now) / timer.durationMs;
}

// 残り時間を MM:SS で表す。1秒未満の端数は切り上げ、終了するまで 00:00 を表示しない。
export function formatClock(ms) {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

const PRIMARY_ACTION_LABELS = Object.freeze({
  idle: '開始',
  running: '一時停止',
  paused: '再開',
});

export function getPrimaryActionLabel(timer) {
  return PRIMARY_ACTION_LABELS[timer.status];
}

const MODE_LABELS = Object.freeze({
  focus: '作業中',
  shortBreak: '休憩中',
});

export function getModeLabel(timer) {
  return MODE_LABELS[timer.mode];
}

// 1つ目のボタンの操作。状態に応じて開始・一時停止・再開を切り替える。
export function togglePrimary(timer, now, createSessionId) {
  switch (timer.status) {
    case 'idle':
      return start(timer, now, createSessionId());
    case 'running':
      return pause(timer, now);
    case 'paused':
      return resume(timer, now);
    default:
      return timer;
  }
}

export function getNextMode(mode) {
  return mode === 'focus' ? 'shortBreak' : 'focus';
}

// 終了予定時刻に達していれば、次のモードの待機状態へ進める。次のセッションは自動で開始しない。
// 作業の完了時だけ、終了予定時刻を完了時刻とした記録を返す。
export function advance(timer, now) {
  if (timer.status !== 'running' || now < timer.endsAt) {
    return { timer, finishedMode: null, record: null };
  }
  const record = timer.mode === 'focus'
    ? {
        id: timer.sessionId,
        completedAt: new Date(timer.endsAt).toISOString(),
        durationMs: timer.durationMs,
      }
    : null;
  return { timer: createTimer(getNextMode(timer.mode)), finishedMode: timer.mode, record };
}

// 同じセッションの記録は1件だけ残す
export function addRecord(history, record) {
  if (!record || history.some((entry) => entry.id === record.id)) {
    return history;
  }
  return [...history, record];
}

// 画面からの操作と定期更新をまとめて扱う。state は { timer, history }。
// 操作の前に必ず終了判定を行い、終了した瞬間の操作は次のセッションに適用しない。
export function dispatch(state, action, now, createSessionId) {
  const { timer: advanced, finishedMode, record } = advance(state.timer, now);
  const history = addRecord(state.history, record);
  if (finishedMode) {
    return { state: { timer: advanced, history }, finishedMode };
  }

  let timer = advanced;
  switch (action) {
    case 'toggle':
      timer = togglePrimary(timer, now, createSessionId);
      break;
    case 'reset':
      timer = reset(timer);
      break;
    case 'tick':
      break;
    default:
      throw new Error(`unknown action: ${action}`);
  }
  return { state: { timer, history }, finishedMode: null };
}

function isSameLocalDate(a, b) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}

// now と同じローカル日付に完了した作業の件数と合計時間を返す
export function summarizeDay(history, now) {
  const today = new Date(now);
  let completedCount = 0;
  let focusMs = 0;
  for (const record of history) {
    if (isSameLocalDate(new Date(record.completedAt), today)) {
      completedCount += 1;
      focusMs += record.durationMs;
    }
  }
  return { completedCount, focusMs };
}

// 集中時間を「1時間40分」「25分」の形式で表す。1分未満は切り捨てる。
export function formatFocusTime(ms) {
  const totalMinutes = Math.floor(Math.max(0, ms) / MINUTE_MS);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes}分`;
  }
  return minutes === 0 ? `${hours}時間` : `${hours}時間${minutes}分`;
}

const FINISHED_MESSAGES = Object.freeze({
  focus: '作業が終わりました。休憩を開始できます。',
  shortBreak: '休憩が終わりました。作業を開始できます。',
});

// 読み上げ用のメッセージ。毎秒ではなく、セッションが終わってモードが切り替わったときだけ使う。
export function getFinishedMessage(finishedMode) {
  return FINISHED_MESSAGES[finishedMode] ?? null;
}
