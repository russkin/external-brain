/* history.js — история изменений (undo/redo стрелками в шапке, локально).
 * Слепок задач до каждой меняющей мутации; отмена применяется как новое
 * изменение со свежими метками (так честно и для синка): созданное после
 * превращается в tombstone, удалённое воскресает, правки побеждают.
 * Слепок — только задачи + вид (карта сворачивания, флаг секции);
 * черновик из слепков убран (no-draft): старые записи с afterId/text
 * молча игнорируются.
 * Вынесено из app.js (рефакторинг, этап 4): код перенесён как есть.
 * В app.js остались тонкие алиасы (snapTasks/snapFull/pushUndo/
 * updateHistoryButtons/mutate), чтобы десятки вызовов в жестах и вводе
 * не трогать. Изменяемое — только через ctx. Своих глобалов не трогает.
 * UMD: браузер (window.EBHistory) + Node (module.exports) для тестов.
 *
 * Контекст ctx: on, L, save, render, focusAfterHistory — стабильные ссылки;
 *   getState() (state переназначается), isDragActive() (флаг жеста),
 *   getCollapsed(), isDoneHidden(), setViewState(v) (вид переназначается).
 */
(function () {
'use strict';

var C = null;
var undoStack = [];
var redoStack = [];
var HISTORY_MAX = 50;

/* История переживает перезагрузку и обновление приложения: обе стопки
 * держим в localStorage (слепки — сырые JSON задач, до 50 шагов каждая).
 * histLoad() чистит битые записи; pushUndo — ЕДИНСТВЕННАЯ точка записи
 * нового шага (сбрасывает redo и сохраняет обе стопки). */
var UNDO_KEY = 'external-brain-undo-v1';
var REDO_KEY = 'external-brain-redo-v1';

/* Бюджет стеков (v228, грабль 53; v230 — доля от квоты): слепки —
 * ПОЛНЫЙ JSON списка на шаг, при большом списке 50 шагов заполняют
 * всю квоту localStorage и дальше молча падают ВСЕ записи (черновик,
 * копия, история). Держим 30% квоты браузера: Safari 5120 КБ → ~1.5 МБ,
 * Chrome 10240 КБ → ~3 МБ (стенд v229). UTF-16: длина строки ×2.
 * Лимит — из EBDiag.lsLimitKb (тот же localStorage); в Node/тестах —
 * дефолт 5120. Ограничение памяти сессии: трим виден в диагностике
 * (счётчик отброшенных). */
var HIST_BUDGET_PCT = 0.3;
var trimInfo = null;   /* { at, dropped } — память сессии, в ⓘ */
var writeErr = null;   /* { t, who, name } — неудачная запись (память) */

function histBudgetBytes() {
  var kb = 5120;
  try {
    if (typeof window !== 'undefined' && window.EBDiag && window.EBDiag.lsLimitKb) {
      kb = window.EBDiag.lsLimitKb();
    }
  } catch (x) {}
  return Math.round(kb * 1024 * HIST_BUDGET_PCT);
}

function histBytes() {
  return (JSON.stringify(undoStack).length + JSON.stringify(redoStack).length) * 2;
}

/* Ставит флаг неудачной записи (кто/когда/имя ошибки) — его же ставит
 * store.js для backupWrite/lsWrite; читает diag. */
function noteWriteErr(who, e) {
  writeErr = { t: Date.now(), who: who, name: (e && e.name) || '' };
}

function histFit() {
  var dropped = 0;
  while (histBytes() > histBudgetBytes() &&
         undoStack.length + redoStack.length > 1) {
    if (redoStack.length) redoStack.shift();
    else undoStack.shift();
    dropped++;
  }
  if (dropped) {
    trimInfo = {
      at: Date.now(),
      dropped: (trimInfo ? trimInfo.dropped : 0) + dropped
    };
  }
  return dropped;   /* сколько отброшено (0 — стек в бюджете) */
}

function histSave() {
  try {
    histFit();
    localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack));
    localStorage.setItem(REDO_KEY, JSON.stringify(redoStack));
  } catch (e) { noteWriteErr('histSave', e); }
}

function histClean(arr) {
  var out = [];
  if (!Array.isArray(arr)) return out;
  for (var i = 0; i < arr.length; i++) {
    var e = arr[i];
    if (e && typeof e === 'object' && typeof e.tasks === 'string') out.push(e);
  }
  return out;
}

function load() {
  try {
    var u = JSON.parse(localStorage.getItem(UNDO_KEY) || '[]');
    var r = JSON.parse(localStorage.getItem(REDO_KEY) || '[]');
    u = histClean(u).slice(-HISTORY_MAX);
    r = histClean(r).slice(-HISTORY_MAX);
    undoStack = u;
    redoStack = r;
    /* Накопленные старые стеки (до бюджета v228) ужимаем сразу — иначе
     * сгоревшая квота не даст им уменьшиться, пока histSave не вызван.
     * v229: ужатое СРАЗУ записываем (v228 урезал только память — на
     * диске оставались старые стеки ~5–6 МиБ и квота не освобождалась:
     * «История: ↩ 7» рядом с «Хранилище: ПЕРЕПОЛНЕН»). */
    if (histFit()) histSave();
  } catch (e) {}
}

function pushUndo(entry) {
  undoStack.push(entry);
  if (undoStack.length > HISTORY_MAX) undoStack.shift();
  redoStack = [];
  histSave();
}

function counts() {
  return { u: undoStack.length, r: redoStack.length };
}

function snapTasks() {
  if (!C) return '{"tasks":[],"memorials":[]}';
  var state = C.getState();
  /* Слепок — ОБА массива (FR-107/D4): правка только memorials тоже
   * должна давать шаг истории и откатываться ↩. */
  try {
    return JSON.stringify({
      tasks: state.tasks,
      memorials: Array.isArray(state.memorials) ? state.memorials : []
    });
  } catch (x) { return '{"tasks":[],"memorials":[]}'; }
}

/* Полный слепок для истории: задачи + memorials (обе строки внутри
 * snapTasks) + вид (карта сворачивания, флаг секции). Без вида ↩ после
 * 📁/📂 возвращал бы данные под чужое сворачивание — строки прыгали как
 * попало. v279: отдельное поле memorials убрано — оно дублировало массив
 * внутри tasks и раздувало каждый шаг истории вдвое. Старые слепки с ним
 * по-прежнему читаются в applySnapshotInner. */
function snapFull() {
  if (!C) return { tasks: snapTasks(), collapsed: {}, doneHidden: false };
  var vc = {};
  try {
    var cm = C.getCollapsed();
    for (var id in cm) if (cm[id]) vc[id] = true;
  } catch (x) {}
  return {
    tasks: snapTasks(),
    collapsed: vc,
    doneHidden: C.isDoneHidden()
  };
}

function mutateWithHistory(fn, op) {
  if (!C) return null;
  var state = C.getState();
  if (!state) return null;
  var before = snapFull();
  /* Целостность (FR-105): слепок до fn, сравнение после (op — тип
   * операции для таблицы allowed-переходов; вложенные mutate держат
   * внешний begin/end — depth в integrity.js). */
  if (typeof window !== 'undefined' && window.EBIntegrity) {
    window.EBIntegrity.begin(op || 'edit');
  }
  var r;
  try {
    r = fn();
  } finally {
    if (typeof window !== 'undefined' && window.EBIntegrity) {
      window.EBIntegrity.end();
    }
  }
  if (snapTasks() !== before.tasks) {
    pushUndo(before);
    state.updatedAt = Date.now();
  }
  if (!C.isDragActive()) C.render();
  C.save();
  updateHistoryButtons();
  return r;
}

function applySnapshot(s, op) {
  if (typeof window !== 'undefined' && window.EBIntegrity) {
    window.EBIntegrity.begin(op || 'undo');
  }
  try {
    applySnapshotInner(s);
  } finally {
    if (typeof window !== 'undefined' && window.EBIntegrity) {
      window.EBIntegrity.end();
    }
  }
}

function applySnapshotInner(s) {
  var state = C.getState();
  /* Слепок бывает двух видов (FR-107/D4): новый — строка
   * '{"tasks":…,"memorials":…}' (s.tasks; отдельная s.memorials —
   * запасной источник), старый — чистый массив задач. */
  var tasksJson = (s && typeof s === 'object') ? s.tasks : s;
  var now = Date.now(), snap = [], mems = null;
  try {
    var parsed = JSON.parse(tasksJson);
    if (Array.isArray(parsed)) {
      snap = parsed;   /* старый слепок-массив: memorials не трогаем */
    } else if (parsed && typeof parsed === 'object') {
      snap = Array.isArray(parsed.tasks) ? parsed.tasks : [];
      mems = Array.isArray(parsed.memorials) ? parsed.memorials : [];
    }
  } catch (x) { snap = []; }
  if (mems === null && s && typeof s === 'object' &&
      typeof s.memorials === 'string') {
    try {
      var pm = JSON.parse(s.memorials);
      if (Array.isArray(pm)) mems = pm;
    } catch (x) {}
  }
  /* ОБЯЗАТЕЛЬНАЯ точка (FR-107/D4): !Array.isArray(snap) отбросил бы
   * объект-слепок → ↩ увёл бы всё в tombstone. Сравнение — по обоим
   * массивам отдельно: правка только memorials не должна переписывать
   * ts задач (иначе следующий синк пушит весь список). */
  if (snapTasks() !== tasksJson) {
    var tasksDiffer = JSON.stringify(snap) !== JSON.stringify(state.tasks);
    var memsDiffer = mems !== null &&
      JSON.stringify(Array.isArray(state.memorials) ? state.memorials : []) !==
        JSON.stringify(mems);
    if (tasksDiffer || memsDiffer) {
      state.updatedAt = now;
      if (tasksDiffer) {
        var keep = {}, out = [], i, t, c;
        for (i = 0; i < snap.length; i++) {
          t = snap[i];
          if (!t || !t.id) continue;
          keep[t.id] = true;
          c = C.L.normalizeTask(t);
          if (!c) continue;
          c.ts = now;
          c.updatedAt = now;
          out.push(c);
        }
        for (i = 0; i < state.tasks.length; i++) {
          t = state.tasks[i];
          if (!t || !t.id || keep[t.id] || t.deleted) continue;
          c = C.L.normalizeTask(t);
          if (!c) continue;
          c.deleted = true;
          c.ts = now;
          c.updatedAt = now;
          out.push(c);
        }
        state.tasks = out;
      }
      if (memsDiffer) {
        /* Пропавшие записи хоронятся tombstone'ом, присутствующие
         * получают свежие ts (bumpTs) — иначе слепок проиграл бы синку. */
        state.memorials = C.L.restoreMemorialsWithTombstones(
          state.memorials, mems, now, true);
      }
      C.save();
    }
  }
  if (s && typeof s === 'object') {
    /* Вид восстанавливаем только если он есть в слепке: старые записи
     * (без collapsed/doneHidden) оставляют текущий вид как есть. Поля
     * черновика в старых слепках (afterId/text/indent) игнорируются. */
    if (s.collapsed || typeof s.doneHidden === 'boolean') {
      C.setViewState({ collapsed: s.collapsed, doneHidden: s.doneHidden });
    }
  }
  C.render();
  updateHistoryButtons();
}

function doUndo() {
  if (!C) return;
  var state = C.getState();
  if (!state || !undoStack.length) return;
  redoStack.push(snapFull());
  if (redoStack.length > HISTORY_MAX) redoStack.shift();
  var us = undoStack.pop();
  histSave();
  applySnapshot(us, 'undo');
  C.focusAfterHistory(us, false);
}

function doRedo() {
  if (!C) return;
  var state = C.getState();
  if (!state || !redoStack.length) return;
  undoStack.push(snapFull());
  if (undoStack.length > HISTORY_MAX) undoStack.shift();
  var rs = redoStack.pop();
  histSave();
  applySnapshot(rs, 'redo');
  C.focusAfterHistory(rs, true);
}

function updateHistoryButtons() {
  var u = document.getElementById('undoBtn'), r = document.getElementById('redoBtn');
  if (u) u.disabled = !undoStack.length;
  if (r) r.disabled = !redoStack.length;
  /* Кнопки шапки плана — то же состояние (история общая). */
  var pu = document.getElementById('planUndoBtn'), pr = document.getElementById('planRedoBtn');
  if (pu) pu.disabled = !undoStack.length;
  if (pr) pr.disabled = !redoStack.length;
  /* Кнопки шапки страницы памятных дат (FR-106) — третья пара той же
   * общей истории: состояние единое, что у списка и плана. */
  var mu = document.getElementById('memorialUndoBtn'), mr = document.getElementById('memorialRedoBtn');
  if (mu) mu.disabled = !undoStack.length;
  if (mr) mr.disabled = !redoStack.length;
}

function init(ctx) {
  C = ctx;
  ctx.on('undoBtn', 'click', function () { doUndo(); });
  ctx.on('redoBtn', 'click', function () { doRedo(); });
  ctx.on('planUndoBtn', 'click', function () { doUndo(); });
  ctx.on('planRedoBtn', 'click', function () { doRedo(); });
  ctx.on('memorialUndoBtn', 'click', function () { doUndo(); });
  ctx.on('memorialRedoBtn', 'click', function () { doRedo(); });
}

var api = {
  init: init,
  load: load,
  counts: counts,
  snapTasks: snapTasks,
  snapFull: snapFull,
  pushUndo: pushUndo,
  updateHistoryButtons: updateHistoryButtons,
  mutateWithHistory: mutateWithHistory,
  doUndo: doUndo,
  doRedo: doRedo,
  /* v228: бюджет стека — { at, dropped } или null (память сессии);
   * последняя неудачная запись истории — { t, who, name } или null. */
  trimInfo: function () { return trimInfo; },
  writeErr: function () { return writeErr; }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.EBHistory = api;
}
})();
