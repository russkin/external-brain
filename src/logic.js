/* logic.js — чистая логика «Внешнего мозга» без DOM.
 * Совместимость: ES2017 без optional chaining, работает в Node и в браузере.
 * Модель (плоский список, как задачи в Google Keep): статусы 'inbox'/'next'
 *   УДАЛЕНЫ (T-cleanup-inbox-next, в UI не различались — всё живое теперь
 *   'todo'); старые данные с ними нормализация молча приводит к 'todo'.
  *   task = { id, title, status, estMin, sumKids, planDate, planFired,
  *            indent, createdAt, updatedAt, doneAt, ts, deleted }
  *   sumKids: у родителя — считать ли метку авто-суммой вложенных (по
  *            умолчанию true; false — своё estMin вручную, как у листа).
  *   planDate/planFired (ФАЗА 0 планирования, FR-95–FR-101): дата плана
  *            'ДД.ММ.ГГГГ' ('' — не план) + момент срабатывания (0 — ждёт);
  *            оба поля — в whitelist, смена даты сбрасывает planFired.
 *   status: 'todo' (живая) | 'done' (готово)
 *   indent: уровень отступа 0..8 — задача с отступом входит в группу задачи
 *           без отступа (или с меньшим отступом) сверху.
 * Правила:
 *   - всё новое падает в список живых, цель — пустой список;
 *   - правка полей задачи — через clarifyTask;
 *   - нарезка (slicesTotal/slicesDone) УДАЛЕНА в v77 — из UI не управлялась,
 *     в живых задачах не использовалась;
 *   - удаление — tombstone (deleted=true), чтобы синк не воскрешал/не терял.
 */
'use strict';

var STATUSES = ['todo', 'done'];

var _counter = 0;

function normTitle(s) {
  return String(s == null ? '' : s).trim().slice(0, 500);
}

function isStatus(s) {
  return STATUSES.indexOf(s) !== -1;
}

function toInt(n, fallback) {
  var v = parseInt(n, 10);
  if (!(v >= 0)) return fallback;
  return v;
}

var MAX_INDENT = 8;

/* Уровень отступа 0..MAX_INDENT. Мусор (строки, минусы, null) — в 0. */
function normIndent(n) {
  var v = toInt(n, 0);
  if (v > MAX_INDENT) return MAX_INDENT;
  return v;
}

function makeId(nowMs, hint) {
  _counter += 1;
  var t = toInt(nowMs, Date.now());
  var h = hint ? String(hint).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) : '';
  return 't' + t + '-' + _counter + (h ? '-' + h : '');
}

function blankTasks() {
  return [];
}

function getTask(tasks, id) {
  for (var i = 0; i < tasks.length; i++) {
    if (tasks[i] && tasks[i].id === id) return tasks[i];
  }
  return null;
}

/* Создать живую задачу. Пустой заголовок — вернуть null, ничего не трогать. */
function createTask(tasks, title, nowMs, opts) {
  opts = opts || {};
  var t = normTitle(title);
  if (!t && !opts.allowEmpty) return null;
  var now = toInt(nowMs, Date.now());
  var task = {
    id: opts.id ? String(opts.id) : makeId(now),
    title: t,
    status: 'todo',
    estMin: normEst(opts.estMin),
    sumKids: true,
    indent: normIndent(opts.indent),
    createdAt: now,
    updatedAt: now,
    doneAt: 0,
    ts: now,
    deleted: false
  };
  tasks.push(task);
  return task;
}

/* Правка полей задачи: patch
 * { status, title, indent, estMin, sumKids, planDate }. Невалидный status игнорируется.
 * Смена planDate ВСЕГДА сбрасывает planFired=0 (повторное срабатывание). */
function clarifyTask(tasks, id, patch, nowMs) {
  var task = getTask(tasks, id);
  if (!task || task.deleted) return null;
  var now = toInt(nowMs, Date.now());
  patch = patch || {};
  if (patch.status != null) {
    var s = String(patch.status);
    if (isStatus(s)) {
      task.status = s;
      task.doneAt = (s === 'done') ? now : 0;
    }
  }
  if (patch.title != null) task.title = normTitle(patch.title);
  if (patch.indent != null) task.indent = normIndent(patch.indent);
  if (patch.estMin != null) task.estMin = normEst(patch.estMin);
  if (patch.sumKids != null) task.sumKids = patch.sumKids !== false;
  if (patch.planDate != null) {
    var nd = normPlanDate(patch.planDate);
    if (nd !== normPlanDate(task.planDate)) {
      task.planDate = nd;
      task.planFired = 0;
    }
  }
  /* Повтор (v213): patch.repeat = объект (выставить/пересчитать) | null
   * (снять). Идёт ПОСЛЕ planDate — weekday-подгибка и якорный день
   * считают от уже записанной даты; сама подгибка сбрасывает planFired. */
  if (patch.repeat !== undefined) applyRepeatToTask(task, patch.repeat, now);
  task.updatedAt = now;
  task.ts = now;
  return task;
}

function completeTask(tasks, id, nowMs) {
  var task = getTask(tasks, id);
  if (!task || task.deleted) return null;
  var now = toInt(nowMs, Date.now());
  task.status = 'done';
  task.doneAt = now;
  task.updatedAt = now;
  task.ts = now;
  return task;
}

/* Выполнить ветку: задачу и всех вложенных ниже (по порядку массива —
 * передавать lineTasks()). doneAt убывает: родитель выше детей в секции
 * выполненных. Возвращает id выполненных. */
function completeBranch(arr, id, nowMs) {
  if (!Array.isArray(arr)) return [];
  var idx = -1;
  for (var i = 0; i < arr.length; i++) {
    if (arr[i] && arr[i].id === id) { idx = i; break; }
  }
  if (idx === -1) return [];
  var now = toInt(nowMs, Date.now());
  var base = normIndent(arr[idx].indent);
  var done = [];
  for (var j = idx; j < arr.length; j++) {
    var t = arr[j];
    if (!t || t.deleted) continue;
    if (j > idx && normIndent(t.indent) <= base) break;
    if (t.status === 'done') continue;
    t.status = 'done';
    t.doneAt = now - done.length;
    t.updatedAt = now;
    t.ts = now;
    done.push(t.id);
  }
  return done;
}

function reopenTask(tasks, id, nowMs) {
  var task = getTask(tasks, id);
  if (!task || task.deleted) return null;
  var now = toInt(nowMs, Date.now());
  var planned = isPlanned(task);
  if (task.status !== 'done') {
    /* Сработавший план (v214): status остался todo, но строка показана
     * выполненной (planDoneShown). Без сброса planFired кнопка была бы
     * мёртвой (ранний return) и строка не ушла бы из секции выполненных:
     * «↩ Не выполнено» = вернуть в ожидание, как смена даты (FR-97). */
    if (planned && toInt(task.planFired, 0) !== 0) {
      task.planFired = 0;
      task.updatedAt = now;
      task.ts = now;
      return task;
    }
    return task;
  }
  task.status = 'todo';
  task.doneAt = 0;
  /* План снимаем и с галочки огня: выполненный вручную и сработавший
   * одновременно (старые версии) тоже должен снова ждать. */
  if (planned && toInt(task.planFired, 0) !== 0) task.planFired = 0;
  task.updatedAt = now;
  task.ts = now;
  return task;
}

/* Вернуть ветку: задачу и всех вложенных ниже — зеркало completeBranch.
 * Порядок структурный (createdAt, затем id): выполненные в секции done
 * лежат по doneAt и для отступов не годятся, поэтому массив-аргумент
 * не принимаем — работаем со всем списком по ссылкам (мутируем оригиналы).
 * Живые (не done) пропускаем, но ветку не обрываем. Возвращает id
 * возвращённых. Отступы не трогаем — это делает вызывающий UI. */
function reopenBranch(tasks, id, nowMs) {
  if (!Array.isArray(tasks)) return [];
  var now = toInt(nowMs, Date.now());
  var ordered = [];
  for (var k = 0; k < tasks.length; k++) {
    if (tasks[k] && tasks[k].id) ordered.push(tasks[k]);
  }
  ordered.sort(function (a, b) {
    var ca = toInt(a.createdAt, 0), cb = toInt(b.createdAt, 0);
    if (ca !== cb) return ca - cb;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  var idx = -1;
  for (var i = 0; i < ordered.length; i++) {
    if (ordered[i].id === id) { idx = i; break; }
  }
  if (idx === -1) return [];
  var base = normIndent(ordered[idx].indent);
  var back = [];
  for (var j = idx; j < ordered.length; j++) {
    var t = ordered[j];
    if (!t || t.deleted) continue;
    if (j > idx && normIndent(t.indent) <= base) break;
    if (t.status !== 'done') continue;
    t.status = 'todo';
    t.doneAt = 0;
    t.updatedAt = now;
    t.ts = now;
    back.push(t.id);
  }
  return back;
}

/* v233 (грабля 50): слоты видимых строк для запасной ветки persistLineOrder,
 * когда зазор между соседями исчерпан (busyAt съел свободные значения).
 * Старый код нумеровал живых по СТАРОМУ createdAt — порядок DOM (новая
 * посадка) выбрасывался, render сортировал по меткам и отстреливал задачу
 * назад на старое место. Здесь видимые получают СВОИ же старые значения
 * (множество меток не растёт), но в порядке DOM: первый видимый — своё
 * старое значение или выше, каждый следующий — строго больше предыдущего;
 * занятые чужие значения (выполненные, планы) обходятся вперёд. Чужие
 * метки не двигаются вообще. Возвращает { id: createdAt } по видимым —
 * вызывающий пишет только реально изменившиеся и ставит им свежий ts. */
function fitVisibleSlots(domIds, tasks) {
  var out = {};
  if (!Array.isArray(domIds) || !Array.isArray(tasks)) return out;
  var inDom = {};
  var i, t;
  for (i = 0; i < domIds.length; i++) inDom[domIds[i]] = true;
  var slots = [];
  var busy = {};
  for (i = 0; i < tasks.length; i++) {
    t = tasks[i];
    if (!t || t.deleted) continue;
    if (inDom[t.id]) slots.push(toInt(t.createdAt, 0));
    else busy[t.createdAt] = true;
  }
  slots.sort(function (a, b) { return a - b; });
  var prev = null;
  for (i = 0; i < domIds.length; i++) {
    var slot = i < slots.length ? slots[i] : (prev === null ? 0 : prev + 1);
    var val = prev === null ? slot : Math.max(slot, prev + 1);
    while (busy[val]) val++;
    out[domIds[i]] = val;
    prev = val;
  }
  return out;
}

/* Удаление — tombstone, чтобы LWW-синк не воскрешал задачу на других устройствах. */
function removeTask(tasks, id, nowMs) {
  var task = getTask(tasks, id);
  if (!task) return null;
  var now = toInt(nowMs, Date.now());
  task.deleted = true;
  task.updatedAt = now;
  task.ts = now;
  return task;
}

/* Ветка для удаления (v280): задача и все вложенные ниже в переданном
 * порядке (как completeBranch — lineTasks/doneList). Обход до первой
 * строки с отступом <= отступа корня. Возвращает id (сам корень первым). */
function branchIds(ordered, id) {
  if (!Array.isArray(ordered)) return [];
  var idx = -1;
  for (var i = 0; i < ordered.length; i++) {
    if (ordered[i] && ordered[i].id === id) { idx = i; break; }
  }
  if (idx === -1 || !ordered[idx] || ordered[idx].deleted) return [];
  var base = normIndent(ordered[idx].indent);
  var out = [];
  for (var j = idx; j < ordered.length; j++) {
    var t = ordered[j];
    if (!t) continue;
    if (j > idx && normIndent(t.indent) <= base) break;
    if (t.deleted) continue;
    out.push(t.id);
  }
  return out;
}

/* Удалить ветку (v280): родитель + все вложенные — tombstone'ы одной
 * мутацией (↩ возвращает всю ветку). Порядок — как на экране (передаёт
 * UI: lineTasks для живых, doneList для выполненных; планы плоские).
 * Возвращает id удалённых (пусто — задачи нет/уже удалена). */
function removeBranch(ordered, id, nowMs) {
  var ids = branchIds(ordered, id);
  if (!ids.length) return [];
  var now = toInt(nowMs, Date.now());
  var out = [];
  for (var k = 0; k < ids.length; k++) {
    for (var j = 0; j < ordered.length; j++) {
      var t = ordered[j];
      if (t && t.id === ids[k] && !t.deleted) {
        t.deleted = true;
        t.updatedAt = now;
        t.ts = now;
        out.push(t.id);
        break;
      }
    }
  }
  return out;
}

/* Сжатие могил: tombstone заменяется минимальным маркером
 * {id, deleted, ts/updatedAt, min:true} (флаг — чтобы диагностика
 * отличала сжатые от полных; whitelist его хранит, старые версии
 * вычищают) — вес файла составляют могилы (текст
 * и поля), поэтому сжимаются ВСЕ могилы, а не только с текстом: иначе
 * счёт «живые + сжатие» не сходится с размером файла и путает.
 * Маркер свежее (ts = max(now, старая)): забытое устройство с живой копией
 * его не воскресит (LWW побеждает свежий), могилы с других устройств сами
 * сойдутся в маркеры при слиянии. Возвращает число сжатых. */
function purgeTombstones(tasks, nowMs) {
  if (!Array.isArray(tasks)) return 0;
  var now = toInt(nowMs, Date.now());
  var n = 0;
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t || !t.id || !t.deleted) continue;
    var ts = toInt(t.ts, 0);
    if (now > ts) ts = now;
    tasks[i] = { id: String(t.id).slice(0, 64), deleted: true, ts: ts, updatedAt: ts, min: true };
    n++;
  }
  return n;
}

/* Полное удаление могил (v279): возвращает новый массив ТОЛЬКО живых
 * задач. Применять, когда синхронизируется ОДНО устройство: тогда
 * воскрешать удалённое некому. При нескольких устройствах union-слив
 * вернул бы удалённое с отставшей копии — для них сжатие (выше). */
function dropTombstones(tasks) {
  if (!Array.isArray(tasks)) return [];
  var out = [];
  for (var i = 0; i < tasks.length; i++) {
    if (tasks[i] && !tasks[i].deleted) out.push(tasks[i]);
  }
  return out;
}

/* Отступ: задача с отступом входит в группу задачи сверху.
 * Уровень ограничен 0..MAX_INDENT; правило «не глубже соседа сверху +1»
 * держит UI, сюда приходит уже проверенное значение. */
function setIndent(tasks, id, level, nowMs) {
  var task = getTask(tasks, id);
  if (!task || task.deleted) return null;
  var now = toInt(nowMs, Date.now());
  task.indent = normIndent(level);
  task.updatedAt = now;
  task.ts = now;
  return task;
}

/* --- Группы: работа с упорядоченным массивом (порядок = экран сверху вниз) --- */

function indentOf(t) {
  return normIndent(t && t.indent);
}

/* Есть ли у строки idx вложенные (следующие с большим отступом до равного). */
function hasKids(arr, idx) {
  if (!arr || idx == null || !arr[idx]) return false;
  var base = indentOf(arr[idx]);
  for (var j = idx + 1; j < arr.length; j++) {
    var v = indentOf(arr[j]);
    if (v > base) return true;
    if (v <= base) return false;
  }
  return false;
}

/* Показывать ли зачёркнутой: своя done или done у родителя выше по цепочке. */
function isDoneShown(arr, idx) {
  var t = arr ? arr[idx] : null;
  if (!t) return false;
  if (t.status === 'done') return true;
  var ind = indentOf(t);
  for (var j = idx - 1; j >= 0; j--) {
    if (indentOf(arr[j]) < ind) return isDoneShown(arr, j);
  }
  return false;
}

/* Спрятана ли строка под свёрнутого родителя (collapsed: {id:true}). */
function isHiddenByCollapse(arr, idx, collapsed) {
  if (!arr || !arr[idx]) return false;
  var ind = indentOf(arr[idx]);
  for (var j = idx - 1; j >= 0; j--) {
    var pj = indentOf(arr[j]);
    if (pj < ind) {
      if (collapsed && arr[j].id && collapsed[arr[j].id]) return true;
      ind = pj;
    }
  }
  return false;
}

function isAlive(t) {
  return !!t && !t.deleted;
}

/* Поиск: регистр не важен, ё=е. Пустой запрос — пусто. Возвращает id
 * в порядке переданного массива (порядок экрана готовит вызывающий). */
function normSearch(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е');
}

function searchTasks(tasks, query, opts) {
  var q = normSearch(query).trim();
  if (!q || !Array.isArray(tasks)) return [];
  var out = [];
  var searchPlans = opts && opts.searchPlans;
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t || t.deleted || !t.title) continue;
    // Если ищем по планам, то исключаем только удаленные
    // Если ищем по живым задачам, то исключаем плановые
    if (searchPlans) {
      // Для поиска по планам: показываем все задачи кроме удаленных
      if (normSearch(t.title).indexOf(q) !== -1) out.push(t.id);
    } else {
      // Для поиска по живым задачам: исключаем плановые
      if (isPlanned(t)) continue;
      if (normSearch(t.title).indexOf(q) !== -1) out.push(t.id);
    }
  }
  return out;
}

/* Поиск по памятным датам (FR-109, T-ANNIV-06): та же нормализация,
 * что у searchTasks — регистр не важен, ё=е. Ищем по short, ФИО
 * (lastName/firstName/middleName) и relation; могилы мимо. Возвращает
 * id в порядке переданного массива (порядок экрана готовит вызывающий,
 * как у searchTasks). Живёт здесь же — обе функции чистые и берут
 * один массив на вход; search.js зовёт обе. */
function searchMemorials(memorials, query) {
  var q = normSearch(query).trim();
  if (!q || !Array.isArray(memorials)) return [];
  var out = [];
  for (var i = 0; i < memorials.length; i++) {
    var m = memorials[i];
    if (!m || m.deleted) continue;
    /* join: undefined/null в полях дают пустую строку, не "undefined". */
    var hay = normSearch([m.short, m.lastName, m.firstName,
      m.middleName, m.relation].join(' '));
    if (hay.indexOf(q) !== -1) out.push(m.id);
  }
  return out;
}

function byStatus(tasks, status) {
  return tasks.filter(function (t) { return isAlive(t) && t.status === status; });
}

/* Живые задачи по времени создания (T-cleanup-inbox-next: inbox/next
 * слиты в todo — списков по ним больше нет). */
function todoList(tasks) {
  return byStatus(tasks, 'todo').sort(function (a, b) { return a.createdAt - b.createdAt; });
}

function doneList(tasks) {
  return byStatus(tasks, 'done').sort(function (a, b) { return b.doneAt - a.doneAt; });
}

/* Корзина (v215): всё, что ПОКАЗАНО выполненным — вручную отмеченные
 * задачи И сработавшие планы (planDoneShown). Планы на первой странице
 * не видны (lineTasks их пропускает), но лежат в «Выполнено» на
 * второй — без этого списка 🗑 со страницы 1 их не трогал вовсе. */
function doneShownList(tasks) {
  var out = [];
  if (!tasks) return out;
  for (var i = 0; i < tasks.length; i++) {
    if (isAlive(tasks[i]) && planDoneShown(tasks[i])) out.push(tasks[i]);
  }
  return out;
}

function todoCount(tasks) {
  return todoList(tasks).filter(function (t) { return !!t.title && !isPlanned(t); }).length;
}

function stats(tasks) {
  var tl = [];
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (t && !t.deleted && t.title && !isPlanned(t)) tl.push(t);
  }
  return {
    todo: todoList(tl).length,
    done: doneList(tl).length
  };
}

/* Текст для «Поделиться»: как на экране — живые по порядку с отступами,
 * ниже выполненные (новые выше). */
function shareItem(t) {
  var pad = '';
  for (var k = 0; k < normIndent(t.indent); k++) pad += '  ';
  var s = pad + '- ' + t.title;
  return s;
}

function shareText(tasks) {
  var lines = [];
  var all = normalizeTasks(tasks).filter(function (t) { return !t.deleted && t.title && !isPlanned(t); });
  var i, t;
  for (i = 0; i < all.length; i++) {
    t = all[i];
    if (t.status === 'done') continue;
    lines.push(shareItem(t));
  }
  var done = [];
  for (i = 0; i < all.length; i++) {
    if (all[i].status === 'done') done.push(all[i]);
  }
  done.sort(function (a, b) { return (b.doneAt || 0) - (a.doneAt || 0); });
  if (done.length) {
    if (lines.length) lines.push('');
    lines.push('Выполнено:');
    for (i = 0; i < done.length; i++) lines.push(shareItem(done[i]));
  }
  return lines.join('\n');
}

/* --- Отправка папки (FR-104): поддерево одной группы отдельным текстом --- */

/* Живые строки для отправки — как их видит экран: normalizeTasks (ТОЛЬКО
 * он, не свои сортировки — могилы без createdAt ломали бы порядок, v243)
 * с фильтром мимо могил/планов/выполненных. ПУСТЫЕ title СОХРАНЯЮТСЯ:
 * на экране пустая строка — полноценная граница ветки (v237); убрав её
 * до обхода, отправка перепрыгивала бы за пределы папки. В сам текст
 * пустые не идут — фильтр при печати (как в shareText). Внутренняя. */
function shareLiveList(tasks) {
  return normalizeTasks(tasks).filter(function (t) {
    return !t.deleted && !isPlanned(t) && t.status !== 'done';
  });
}

/* Есть ли у строки idx вложение С НЕПУСТЫМ текстом (Q7-Б): скан вперёд
 * до границы indentOf ≤ base; титлованная строка глубже — да. Пустые
 * строки границу держат, но папку не делают — hasKids здесь не годится
 * (у папки только из пустых детей на экране стоит ▶, а текста она не
 * даст). Внутренняя. */
function shareHasTextKids(arr, idx) {
  if (!arr || idx == null || !arr[idx]) return false;
  var base = indentOf(arr[idx]);
  for (var j = idx + 1; j < arr.length; j++) {
    var v = indentOf(arr[j]);
    if (v <= base) return false;
    if (arr[j].title) return true;
  }
  return false;
}

/* Список папок для выбора (Q7-Б): живые непустые строки, у которых есть
 * вложение с текстом; порядок — экранный. [] если папок нет. */
function shareFolderList(tasks) {
  var all = shareLiveList(tasks);
  var out = [];
  for (var i = 0; i < all.length; i++) {
    if (!all[i].title) continue;
    if (shareHasTextKids(all, i)) out.push({ id: all[i].id, title: all[i].title });
  }
  return out;
}

/* Единая формула «экранного» времени (база lineEstMin в src/render.js):
 * лист ИЛИ снятый sumKids → своё estMin; иначе сумма estMinAt по строкам
 * уровня indent+1 до границы indentOf ≤ base (рекурсия по вложенным
 * родителям). Статусы НЕ фильтрует — фильтр на вызывающем (экран —
 * lineTasks, текст папки — обход поддерева в shareLiveList). */
function estMinAt(arr, idx) {
  if (!arr || idx == null || !arr[idx]) return 0;
  var t = arr[idx];
  if (!hasKids(arr, idx) || t.sumKids === false) return t.estMin || 0;
  var base = indentOf(t);
  var sum = 0;
  for (var j = idx + 1; j < arr.length; j++) {
    var v = indentOf(arr[j]);
    if (v <= base) break;
    if (v === base + 1) sum += estMinAt(arr, j);
  }
  return sum;
}

/* Текст папки (FR-104): как shareText, только корень + живые вложения
 * одного поддерева. Границы ветки — по экранному списку (shareLiveList),
 * пустые строки держат границу, но в текст не идут. Отступы пересчитаны
 * от корня папки (2 пробела/уровень), строки вида «- текст»; withTimes —
 * метки времени fmtDur в скобках (у 0 скобок нет), у родителя время
 * расчётное (estMinAt: авто-сумма, пока sumKids не снят). Папка не
 * найдена (могила/план/чужой id/null) — ''. */
function shareFolderText(tasks, folderId, withTimes) {
  var all = shareLiveList(tasks);
  var fid = String(folderId == null ? '' : folderId);
  var fi = -1, i;
  for (i = 0; i < all.length; i++) {
    if (all[i].id === fid) { fi = i; break; }
  }
  if (fi === -1) return '';
  var base = indentOf(all[fi]);
  var sub = [all[fi]];
  for (i = fi + 1; i < all.length; i++) {
    var v = indentOf(all[i]);
    if (v <= base) break;
    sub.push(all[i]);
  }
  var lines = [];
  for (i = 0; i < sub.length; i++) {
    if (!sub[i].title) continue;
    var pad = '';
    var rel = indentOf(sub[i]) - base;
    for (var k = 0; k < rel; k++) pad += '  ';
    var s = pad + '- ' + sub[i].title;
    if (withTimes) {
      var d = fmtDur(estMinAt(sub, i));
      if (d) s += ' (' + d + ')';
    }
    lines.push(s);
  }
  return lines.join('\n');
}

/* --- Нормализация (защита от битых данных старых версий/синка) --- */

/* Оценка времени в минутах: целое 0..59999 (99ч 59м — потолок модалки). */
function normEst(v) {
  var n = toInt(v, 0);
  if (n < 0) n = 0;
  if (n > 59999) n = 59999;
  return n;
}

/* Срок действия токена синка (настройка settings.tokenExp, 'ДД.ММ.ГГГГ'):
 * необязательное поле — GitHub показывает срок при создании токена.
 * Пустое/битое — '' (предупреждений нет). Только календарные даты.
 * Старый формат 'ГГГГ-ММ-ДД' (v144) молча приводим к новому. */
function normTokenExp(s) {
  var v = String(s == null ? '' : s).trim();
  var d, m, y;
  var iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (iso) {
    y = parseInt(iso[1], 10); m = parseInt(iso[2], 10); d = parseInt(iso[3], 10);
  } else {
    var dm = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(v);
    if (!dm) return '';
    d = parseInt(dm[1], 10); m = parseInt(dm[2], 10); y = parseInt(dm[3], 10);
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  var back = new Date(Date.UTC(y, m - 1, d));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return '';
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return p(d) + '.' + p(m) + '.' + y;
}

/* Полных дней до даты exp (по UTC-полуночам — часовой пояс не влияет).
 * Пустое/битое — 9999 (предупреждений нет). Прошлое — 0 и меньше. */
function tokenDaysLeft(exp, nowMs) {
  var n = normTokenExp(exp);
  if (!n) return 9999;
  var now = toInt(nowMs, Date.now());
  var p = n.split('.');
  var end = Date.UTC(parseInt(p[2], 10), parseInt(p[1], 10) - 1, parseInt(p[0], 10));
  var nd = new Date(now);
  var start = Date.UTC(nd.getUTCFullYear(), nd.getUTCMonth(), nd.getUTCDate());
  return Math.floor((end - start) / 86400000);
}

/* Уровень предупреждения о сроке токена: 0 — тихо, 1 — за 7 дней
 * (строка в статусе/диагностике), 2 — за 3 дня и после срока
 * (плюс разовое окно). */
function tokenWarnLevel(exp, nowMs) {
  var left = tokenDaysLeft(exp, nowMs);
  if (left <= 3) return 2;
  if (left <= 7) return 1;
  return 0;
}

/* --- Планирование, ФАЗА 0 (FR-95–FR-101): только модель и изоляция,
 * страницы плана и срабатывания-побочки здесь НЕТ. --- */

/* Дата плана 'ДД.ММ.ГГГГ' (по образцу normTokenExp): мусор, битые даты,
 * 29.02 невисокосного года → ''. Старый ISO 'ГГГГ-ММ-ДД' молча приводим. */
function normPlanDate(s) {
  var v = String(s == null ? '' : s).trim();
  var d, m, y;
  var iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (iso) {
    y = parseInt(iso[1], 10); m = parseInt(iso[2], 10); d = parseInt(iso[3], 10);
  } else {
    var dm = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(v);
    if (!dm) return '';
    d = parseInt(dm[1], 10); m = parseInt(dm[2], 10); y = parseInt(dm[3], 10);
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  var back = new Date(Date.UTC(y, m - 1, d));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return '';
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return p(d) + '.' + p(m) + '.' + y;
}

/* Час срабатывания планов (настройка settings.planFireHour): целое 0..23,
 * битое/пустое → 5 (порог по умолчанию — 05:00 локального времени). */
function normFireHour(v) {
  var n = parseInt(v, 10);
  if (!(n >= 0) || n > 23) return 5;
  return n;
}

/* Плановая ли задача: стоит дата плана (могилы — не планы). */
function isPlanned(t) {
  return !!t && !t.deleted && normPlanDate(t.planDate) !== '';
}

/* План показывается выполненным (v214): вручную (status done) ИЛИ уже
 * сработал (planFired !== 0 — дочка уже положена). Повтор после огня
 * перевооружён и planFired=0 → снова активен, пока не наступит новая
 * дата. Одна метрика на всё: разбиение секций, зачёркивание, кнопка
 * флага и направление переключения в жестах (иначе «↩ Не выполнено»
 * помечало бы сработавший план выполненным). */
function planDoneShown(t) {
  return !!t && (t.status === 'done' || toInt(t.planFired, 0) !== 0);
}

/* Создать план (ФАЗА 1, FR-95): название + дата ОБЯЗАТЕЛЬНЫ — планов
 * без даты не бывает, пустой title не создаётся. Невалидно → null,
 * массив не трогаем. Запись плоская (indent 0), в конец списка
 * (порядок планов — по createdAt, как у живых). */
function createPlan(tasks, title, planDate, nowMs, opts) {
  if (!Array.isArray(tasks)) return null;
  var t = normTitle(title);
  /* Потолок 460 (ФАЗА 2, FR-98): суффикс дочки « (ДД.ММ.ГГГГ)» — ещё
   * 13 символов, normTitle режет на 500 — дата ушла бы под нож и
   * заголовок дочки остался бы без неё. */
  if (t.length > 460) t = t.slice(0, 460);
  var pd = normPlanDate(planDate);
  if (!t || !pd) return null;
  opts = opts || {};
  var now = toInt(nowMs, Date.now());
  var task = {
    id: opts.id ? String(opts.id).slice(0, 64) : makeId(now),
    title: t,
    status: 'todo',
    estMin: 0,
    sumKids: true,
    planDate: pd,
    planFired: 0,
    indent: 0,
    createdAt: now,
    updatedAt: now,
    doneAt: 0,
    ts: now,
    deleted: false
  };
  /* Повтор (v213): opts.repeat = {every, unit, ...} (подгибка weekday/
   * якорный день идут внутри applyRepeatToTask). */
  if (opts.repeat !== undefined) {
    applyRepeatToTask(task, opts.repeat, now);
    if (task.repeatUnit === 'week' && !task.repeatWeekday) {
      task.repeatWeekday = computeWeekday(task.planDate);
    }
  }
  tasks.push(task);
  return task;
}

/* Текст метки даты для строки плана (ФАЗА 1, вёрстка): '' — не план
 * (метки нет); иначе дата, у сработавшей (planFired!==0) — с галочкой
 * (только индикатор, кнопок нет). */
function planChipText(t) {
  if (!isPlanned(t)) return '';
  var pd = normPlanDate(t.planDate);
  if (!pd) return '';
  return toInt(t.planFired, 0) !== 0 ? pd + ' ✓' : pd;
}

/* ===================== Повторение планов (v213) =====================
 * Модель: repeatEvery 1..99 + repeatUnit ('day'|'week'|'month'|'year'|
 * 'weekday') + для month/year — repeatDay (якорный день, без дрейфа
 * 31-го) + для weekday — repeatOrdinal (1..4, 5=последняя) и
 * repeatWeekday (0=Вс..6=Сб, как Date.getDay). Поля пишутся ТОЛЬКО когда
 * повтор есть (файл не пухнет у невозвращающихся задач), поэтому идут в
 * белый список normalizeTask/cloneTask/clarifyTask. */
var REPEAT_UNITS = { day: 1, week: 1, month: 1, year: 1, weekday: 1 };

function normRepeatEvery(v) {
  var n = toInt(v, 0);
  if (n < 1) return 0;
  if (n > 99) return 99;
  return n;
}
function normRepeatUnit(v) {
  var s = String(v == null ? '' : v);
  return REPEAT_UNITS[s] ? s : '';
}
function normRepeatOrdinal(v) {
  var n = toInt(v, 1);
  if (n < 1) return 1;
  if (n > 5) return 5;
  return n;
}
function normRepeatWeekday(v) {
  var n = toInt(v, 0);
  if (n < 0 || n > 6) return 0;
  return n;
}
function normRepeatDay(v) {
  var n = toInt(v, 0);
  if (n < 1) return 0;
  if (n > 31) return 31;
  return n;
}

/* Нормализация объекта повтора. Невалидно (нет every или unit) → null. */
function normRepeatObj(r) {
  if (!r || typeof r !== 'object') return null;
  var every = normRepeatEvery(r.every);
  var unit = normRepeatUnit(r.unit);
  if (!every || !unit) return null;
  var o = { every: every, unit: unit, ordinal: 1, weekday: 0, day: 0 };
  if (unit === 'weekday') {
    o.ordinal = normRepeatOrdinal(r.ordinal);
    o.weekday = normRepeatWeekday(r.weekday);
  } else if (unit === 'month' || unit === 'year') {
    o.day = normRepeatDay(r.day);
  } else if (unit === 'week') {
    o.weekday = normRepeatWeekday(r.weekday);
  }
  return o;
}

/* Повтор задачи или null (повтора нет / битый). */
function getRepeat(t) {
  if (!t) return null;
  return normRepeatObj({
    every: t.repeatEvery, unit: t.repeatUnit,
    ordinal: t.repeatOrdinal, weekday: t.repeatWeekday, day: t.repeatDay
  });
}

/* Вычислить день недели для еженедельного повтора из даты плана. */
function computeWeekday(planDate) {
  var pd = normPlanDate(planDate);
  if (!pd) return 0;
  var parts = pd.split('.');
  if (parts.length !== 3) return 0;
  var dt = new Date(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
  return dt.getDay();
}

/* Имя дня недели для даты (бейдж в поле даты плана, v221): 'пн'…'вс',
 * '' для пустой/неполной/битой даты — бейдж показываем ТОЛЬКО при
 * календарно верной полной дате (normPlanDate: 31.02 не пропускает). */
function weekdayName(dateStr) {
  var pd = normPlanDate(dateStr);
  if (!pd) return '';
  var wd = WD[computeWeekday(pd)];
  return wd ? wd.n : '';
}

/* Даты чистыми компонентами (без TZ-сюрпризов): 'ДД.ММ.ГГГГ' ↔ дней. */
function ymdParts(s) {
  var p = String(s == null ? '' : s).split('.');
  return { y: parseInt(p[2], 10), m: parseInt(p[1], 10), d: parseInt(p[0], 10) };
}
function ymdStr(o) {
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return p(o.d) + '.' + p(o.m) + '.' + o.y;
}
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function ymdToDays(o) { return Math.floor(Date.UTC(o.y, o.m - 1, o.d) / 86400000); }
function strToDays(s) { var o = ymdParts(s); return o.y ? ymdToDays(o) : 0; }
function daysToYmd(n) {
  var dt = new Date(n * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
function msToYmd(ms) {
  var d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

/* День месяца для k-го (1..4) или последнего (5) заданного дня недели. */
function weekdayOccurrence(y, m, weekday, ordinal) {
  var first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  var firstOcc = 1 + ((weekday - first + 7) % 7);
  var dim = daysInMonth(y, m);
  if (ordinal >= 5) return firstOcc + 7 * Math.floor((dim - firstOcc) / 7);
  var day = firstOcc + (ordinal - 1) * 7;
  return day > dim ? 0 : day;
}

/* Один шаг повтора от текущей даты. */
function addRepeatStep(dateStr, r) {
  var o = ymdParts(dateStr);
  var n = r.every;
  if (r.unit === 'day') return ymdStr(daysToYmd(ymdToDays(o) + n));
  if (r.unit === 'week') return ymdStr(daysToYmd(ymdToDays(o) + n * 7));
  if (r.unit === 'month') {
    var tm = o.y * 12 + (o.m - 1) + n;
    var y = Math.floor(tm / 12), m = tm % 12 + 1;
    var d = r.day || o.d;
    if (d > daysInMonth(y, m)) d = daysInMonth(y, m);
    return ymdStr({ y: y, m: m, d: d });
  }
  if (r.unit === 'year') {
    var y2 = o.y + n;
    var d2 = r.day || o.d;
    if (d2 > daysInMonth(y2, o.m)) d2 = daysInMonth(y2, o.m);
    return ymdStr({ y: y2, m: o.m, d: d2 });
  }
  if (r.unit === 'weekday') {
    var tm2 = o.y * 12 + (o.m - 1) + n;
    var y3 = Math.floor(tm2 / 12), m3 = tm2 % 12 + 1;
    var day = weekdayOccurrence(y3, m3, r.weekday, r.ordinal);
    if (!day) return dateStr;
    return ymdStr({ y: y3, m: m3, d: day });
  }
  return dateStr;
}

/* Следующая дата строго ПОСЛЕ локального дня nowMs (Вариант А: пропущенные
 * за простой не плодят дочек — прыжок на ближайшую будущую). Пусто на
 * битых входе. */
function nextPlanDate(dateStr, r, nowMs) {
  if (!r || !dateStr) return '';
  var today = ymdToDays(msToYmd(toInt(nowMs, Date.now())));
  var cur = dateStr, guard = 0;
  while (guard++ < 100000) {
    cur = addRepeatStep(cur, r);
    var o = ymdParts(cur);
    if (!o.y) return '';
    if (ymdToDays(o) > today) return cur;
  }
  return cur;
}

/* Первое вхождение weekday-паттерна НЕ РАНЬШЕ dateStr (подгибка даты). */
function snapToWeekdayPattern(dateStr, r) {
  var o = ymdParts(dateStr);
  if (!o.y || !r) return dateStr;
  var from = ymdToDays(o), y = o.y, m = o.m;
  for (var i = 0; i < 1200; i++) {
    var day = weekdayOccurrence(y, m, r.weekday, r.ordinal);
    if (day && ymdToDays({ y: y, m: m, d: day }) >= from) return ymdStr({ y: y, m: m, d: day });
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return dateStr;
}

/* Дни недели: 2-буквое сокращение (метка повтора узкая, v214) + род
 * (м/ж/с) для согласования порядкового («3-я сб», «1-й пн», «1-е вс»). */
var WD = [
  { n: 'вс', g: 'n' }, { n: 'пн', g: 'm' },
  { n: 'вт', g: 'm' }, { n: 'ср', g: 'f' },
  { n: 'чт', g: 'm' }, { n: 'пт', g: 'f' },
  { n: 'сб', g: 'f' }
];

/* Понятная метка повтора (короткая, v217): «кажд. д.», «кажд. 5 дн.»,
 * «3-я сб мес.», «посл. вт мес.» — «каждый/каждые/каждую» → «кажд.»,
 * «день/дня/дней» → «д.»/«дн.», «неделя…» → «нед.», «год/года/лет» →
 * «г.», «последний…» → «посл.», интервал weekday → «· N мес.»
 * (просьба хозяина 21.10.2026). Смысл сокращений сохранён. */
function repeatLabel(r) {
  r = normRepeatObj(r);
  if (!r) return '';
  var n = r.every;
  if (r.unit === 'day') return n === 1 ? 'кажд. д.'
    : 'кажд. ' + n + ' дн.';
  if (r.unit === 'week') {
    if (n === 1 && r.weekday >= 0) {
      var wd = WD[r.weekday] || WD[0];
      return 'кажд. ' + wd.n;
    }
    return 'кажд. ' + n + ' нед.';
  }
  if (r.unit === 'month') return n === 1 ? 'кажд. мес.'
    : 'кажд. ' + n + ' мес.';
  if (r.unit === 'year') return n === 1 ? 'кажд. г.'
    : 'кажд. ' + n + ' г.';
  /* weekday */
  var wd = WD[r.weekday] || WD[0];
  var suf = r.ordinal >= 5 ? 'посл.'
    : r.ordinal + '-' + (wd.g === 'f' ? 'я' : wd.g === 'n' ? 'е' : 'й');
  var base = suf + ' ' + wd.n + ' мес.';
  return n === 1 ? base : base + ' · ' + n + ' мес.';
}

/* Копия повтора в задачу-приёмник (нормализованный белый список).
 * v229: unit 'week' тоже копирует repeatWeekday — иначе normalize/clone
 * (каждый pull и слияние) выкидывали поле, getRepeat → 0 = «вс», и ВСЕ
 * еженедельные метки показывали воскресенье, хоть даты были разные
 * (расчёт даты от repeatWeekday не зависит — поле у 'week' только для
 * метки). Миграция v220 в store.js чинит по planDate только при старте,
 * а синк снова стирал. */
function copyRepeat(src, dst) {
  var r = getRepeat(src);
  if (!r) return;
  dst.repeatEvery = r.every;
  dst.repeatUnit = r.unit;
  if (r.unit === 'weekday') {
    dst.repeatOrdinal = r.ordinal;
    dst.repeatWeekday = r.weekday;
  } else if (r.unit === 'month' || r.unit === 'year') {
    dst.repeatDay = r.day;
  } else if (r.unit === 'week') {
    /* Только если поле есть: пустое не записываем — миграция v220
     * (store.js) заполнит его по planDate при следующей загрузке,
     * а записанный здесь «0» (вс) она бы уже не тронула. */
    if (src && src.repeatWeekday != null && src.repeatWeekday !== '') {
      dst.repeatWeekday = normRepeatWeekday(src.repeatWeekday);
    }
  }
}

function clearRepeat(task) {
  delete task.repeatEvery;
  delete task.repeatUnit;
  delete task.repeatOrdinal;
  delete task.repeatWeekday;
  delete task.repeatDay;
}

/* Применить patch.repeat к задаче: weekday подгибает дату к паттерну,
 * month/year проставляют якорный день из даты, уже сработавший план с
 * прошедшей датой подвигается вперёд (иначе повтор «повисит» навсегда).
 * rp: объект → выставить; null/0/пустое → снять. */
function applyRepeatToTask(task, rp, nowMs) {
  if (rp === undefined) return;
  var now = toInt(nowMs, Date.now());
  if (!rp || typeof rp !== 'object') { clearRepeat(task); return; }
  var r = normRepeatObj(rp);
  if (!r) { clearRepeat(task); return; }
  var pd = normPlanDate(task.planDate);
  if (r.unit === 'weekday' && pd) {
    var snapped = snapToWeekdayPattern(pd, r);
    if (snapped && snapped !== pd) { task.planDate = snapped; task.planFired = 0; pd = snapped; }
  }
  if ((r.unit === 'month' || r.unit === 'year') && pd) {
    r.day = parseInt(pd.split('.')[0], 10) || 0;
  }
  task.repeatEvery = r.every;
  task.repeatUnit = r.unit;
  if (r.unit === 'weekday') {
    task.repeatOrdinal = r.ordinal;
    task.repeatWeekday = r.weekday;
    delete task.repeatDay;
  } else if (r.unit === 'month' || r.unit === 'year') {
    task.repeatDay = r.day;
    delete task.repeatOrdinal;
    delete task.repeatWeekday;
  } else if (r.unit === 'week' && pd) {
    var parts = pd.split('.');
    if (parts.length === 3) {
      var dt = new Date(parseInt(parts[2], 10), parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
      task.repeatWeekday = dt.getDay();
    }
    delete task.repeatDay;
    delete task.repeatOrdinal;
  } else {
    delete task.repeatDay;
    delete task.repeatOrdinal;
    delete task.repeatWeekday;
  }
  if (task.planFired && pd && strToDays(pd) <= ymdToDays(msToYmd(now))) {
    var np = nextPlanDate(pd, r, now);
    if (np) { task.planDate = np; task.planFired = 0; }
  }
}

/* Чистый детект сроков (без побочек — само срабатывание НЕ здесь):
 * план ждёт, если дата <= локальный день устройства И локальный час
 * >= planFireHour (граница >=: ровно в час порога — уже пора).
 * Только planFired===0 (сработавшие/битые planFired≠0 — skip),
 * битая дата — skip. Возвращает ссылки (массив новый, задачи те же). */
function planDueTasks(tasks, settings, nowMs) {
  if (!Array.isArray(tasks)) return [];
  var hour = 5;
  if (settings && typeof settings === 'object') hour = normFireHour(settings.planFireHour);
  var now = toInt(nowMs, Date.now());
  var d = new Date(now);
  var ty = d.getFullYear(), tm = d.getMonth(), td = d.getDate();
  if (d.getHours() < hour) return [];
  var out = [];
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t || t.deleted) continue;
    var pd = normPlanDate(t.planDate);
    if (!pd) continue;
    /* Выполненный план не срабатывает и не создаёт живых задач
     * (v213, требование хозяина 20.10.2026): done-строка — она уже
     * закрыта, дочка из неё не нужна. Возврат ↩ (status todo) снова
     * ставит план в очередь. */
    if (t.status === 'done') continue;
    if (toInt(t.planFired, 0) !== 0) continue;
    var p = pd.split('.');
    var py = parseInt(p[2], 10), pm = parseInt(p[1], 10) - 1, pdd = parseInt(p[0], 10);
    if (py < ty || (py === ty && (pm < tm || (pm === tm && pdd <= td)))) out.push(t);
  }
  return out;
}

/* Заголовок дочки плана (ФАЗА 2, FR-98): «<Название> (ДД.ММ.ГГГГ)» —
 * без «до». Название режется до 460 ДО суффикса (см. createPlan):
 * normTitle обрезает на 500, дата обязана целой. Битая дата или пустое
 * название → '' (дочку не создаём). */
function planChildTitle(title, planDate, repeatText, nextDate) {
  var pd = normPlanDate(planDate);
  var raw = String(title == null ? '' : title).trim();
  if (!raw || !pd) return '';
  var suffix = pd;
  var nt = normPlanDate(nextDate);
  var rt = String(repeatText == null ? '' : repeatText).trim();
  if (rt && nt) suffix += ', ' + rt + ', ' + nt;
  var lim = 500 - (' (' + suffix + ')').length;
  if (lim > 460) lim = 460;
  if (lim < 1) lim = 1;
  return normTitle(raw.slice(0, lim) + ' (' + suffix + ')');
}

/* Отступ дочки под целевой: +1, потолок 8 (цель на 8 — дочка рядом с
 * ней на том же уровне, глубже некуда). Битые значения → 1. */
/* Ключ сортировки планов по дате: YYYYMMDD как число, пустая дата → Infinity. */
function planDateKey(t) {
  var pd = normPlanDate(t && t.planDate);
  if (!pd) return Infinity;
  var p = pd.split('.');
  return (parseInt(p[2], 10) * 10000) + (parseInt(p[1], 10) * 100) + parseInt(p[0], 10);
}

/* Планы для #planPage (ФАЗА 1, FR-95–FR-96): все неудалённые с датой
 * (поэтому плановые скрыты из основного списка, FR-96). Порядок:
 * активные — по сроку от ранних к поздним (тай-брейк `createdAt`),
 * выполненные (вручную отмеченные и сработавшие — `planDoneShown`, v214)
 * — внизу за разделителем «Выполнено · N». */
function planTasks(tasks) {
  if (!Array.isArray(tasks)) return [];
  var active = [], done = [];
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t || t.deleted || !isPlanned(t)) continue;
    if (planDoneShown(t)) done.push(t);
    else active.push(t);
  }
  /* Активные — по сроку от ранних к поздним (тай-брейк `createdAt`).
   * Выполненные — по времени срабатывания (planFired) внизу. */
  active.sort(function (a, b) {
    var pa = planDateKey(a), pb = planDateKey(b);
    if (pa !== pb) return pa - pb;
    return a.createdAt - b.createdAt;
  });
  done.sort(function (a, b) {
    return (b.planFired || 0) - (a.planFired || 0);
  });
  return active.concat(done);
}

/* Счётчики планов для футера страницы планирования (v251): живые
 * (ждущие) и показанные выполненным (planDoneShown — та же метрика, что
 * секции на экране). Мёртвые и неплановые мимо. */
function planStats(tasks) {
  var out = { todo: 0, done: 0 };
  if (!Array.isArray(tasks)) return out;
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t || t.deleted || !isPlanned(t)) continue;
    if (planDoneShown(t)) out.done++;
    else out.todo++;
  }
  return out;
}

function planChildIndent(indent) {
  var v = parseInt(indent, 10);
  if (!(v >= 0)) v = 0;
  if (v > 8) v = 8;
  return v < 8 ? v + 1 : 8;
}

/* Метка времени для строки: 0 → '', 30 → '30м', 60 → '1ч', 90 → '1ч 30м'. */
function fmtDur(mins) {
  var m = toInt(mins, 0);
  if (m <= 0) return '';
  var h = Math.floor(m / 60), r = m % 60;
  if (h && r) return h + 'ч ' + r + 'м';
  if (h) return h + 'ч';
  return r + 'м';
}

function normalizeTask(t) {
  if (!t || typeof t !== 'object') return null;
  var id = String(t.id || '');
  if (!id) return null;
  /* Сжатая могила — форму НЕ раздуваем (v171): иначе каждая загрузка
   * и каждое слияние превращали маркер ~100 Б в полную могилу ~200 Б,
   * и файл рос обратно сразу после сжатия (91.6 КБ при всех сжатых).
   * Возвращаем канонический минимум; ts/updatedAt страхуют друг друга. */
  if (t.min === true && t.deleted) {
    var mts = toInt(t.ts, toInt(t.updatedAt, 0));
    return { id: id.slice(0, 64), deleted: true, ts: mts,
      updatedAt: toInt(t.updatedAt, mts), min: true };
  }
  /* Живой статус один — 'todo' (T-cleanup-inbox-next): 'done' остаётся,
   * всё остальное ('inbox', 'next', 'waiting', 'someday', мусор) — в 'todo'.
   * Старые устройства пишут 'inbox'/'next' — после обновления читаются
   * как живые, данные не теряются. */
  var status = (t.status === 'done') ? 'done' : 'todo';
  var createdAt = toInt(t.createdAt, 0);
  var updatedAt = toInt(t.updatedAt, 0);
  var doneAt = (status === 'done') ? toInt(t.doneAt, updatedAt) : 0;
  var ts = toInt(t.ts, updatedAt);
  var indent = normIndent(t.indent);
  var n = {
    id: id.slice(0, 64),
    title: normTitle(t.title),
    status: status,
    estMin: normEst(t.estMin),
    sumKids: t.sumKids !== false,
    planDate: normPlanDate(t.planDate),
    planFired: toInt(t.planFired, 0),
    indent: indent,
    createdAt: createdAt,
    updatedAt: updatedAt,
    doneAt: doneAt,
    ts: ts,
    deleted: !!t.deleted
  };
  /* Флаг сжатой могилы (v167): только если стоит — обычным задачам
   * и полным могилам лишнего ключа не пишем (файл не пухнет, тесты
   * с deepEqual целы). Старые версии флаг вычищают — их сжатые могилы
   * считаются полными, лечится повторным сжатием на новой версии. */
  if (t.min === true) n.min = true;
  copyRepeat(t, n);
  return n;
}

/* Восстановление из копии: пропавшие живые задачи хоронятся tombstone'ом
 * со свежей меткой — иначе следующий синк воскресит их с сервера
 * (union-семантика слияния: нет локально + есть удалённо = добавить).
 * Присутствующие едут как есть (нормализованные). */
function restoreWithTombstones(currentTasks, incomingTasks, nowMs) {
  var now = toInt(nowMs, Date.now());
  var out = normalizeTasks(incomingTasks);
  var have = {}, i;
  for (i = 0; i < out.length; i++) have[out[i].id] = true;
  var cur = Array.isArray(currentTasks) ? currentTasks : [];
  for (i = 0; i < cur.length; i++) {
    var t = cur[i];
    if (!t || !t.id || have[t.id]) continue;
    /* Уже похороненные — несём могилу дальше, иначе стирается память
     * об удалении и чужое старое живое их воскресит. */
    if (t.deleted) { out.push(t); continue; }
    out.push({
      id: String(t.id).slice(0, 64),
      title: '', status: 'todo', estMin: 0, indent: 0,
      createdAt: 0, updatedAt: now, doneAt: 0, ts: now, deleted: true
    });
  }
  return out;
}

/* Любой вход -> массив нормализованных задач с id. Без id — отбрасывается. */
function normalizeTasks(tasks) {
  if (!Array.isArray(tasks)) return [];
  var out = [];
  var seen = {};
  for (var i = 0; i < tasks.length; i++) {
    var n = normalizeTask(tasks[i]);
    if (!n || seen[n.id]) continue;
    seen[n.id] = true;
    out.push(n);
  }
  out.sort(function (a, b) {
    var ca = a.createdAt || 0, cb = b.createdAt || 0;
    if (ca !== cb) return ca - cb;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  return out;
}

/* --- Позадачное слияние LWW --- */

function cloneTask(t) {
  /* Маркер копируем минимумом (v171, та же причина, что в normalizeTask). */
  if (t.min === true && t.deleted) {
    var mts = toInt(t.ts, toInt(t.updatedAt, 0));
    return { id: t.id, deleted: true, ts: mts,
      updatedAt: toInt(t.updatedAt, mts), min: true };
  }
  var c = {
    id: t.id, title: t.title, status: t.status, indent: normIndent(t.indent),
    estMin: normEst(t.estMin), sumKids: t.sumKids !== false,
    planDate: normPlanDate(t.planDate), planFired: toInt(t.planFired, 0),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt, doneAt: t.doneAt, ts: t.ts || 0, deleted: !!t.deleted
  };
  if (t.min === true) c.min = true;
  copyRepeat(t, c);
  return c;
}

/* Для каждой задачи побеждает свежая ts; при равных — локальная. */
function mergeTask(local, remote) {
  var lt = local.ts || 0;
  var rt = remote.ts || 0;
  if (rt > lt) return cloneTask(remote);
  return cloneTask(local);
}

function mergeTasks(localTasks, remoteTasks) {
  var a = normalizeTasks(localTasks);
  var b = normalizeTasks(remoteTasks);
  var map = {};
  var i, t;
  for (i = 0; i < a.length; i++) { t = a[i]; map[t.id] = { local: t, remote: null }; }
  for (i = 0; i < b.length; i++) {
    t = b[i];
    if (map[t.id]) map[t.id].remote = t;
    else map[t.id] = { local: null, remote: t };
  }
  var out = [];
  var ids = Object.keys(map).sort();
  for (i = 0; i < ids.length; i++) {
    var e = map[ids[i]];
    if (e.local && e.remote) out.push(mergeTask(e.local, e.remote));
    else out.push(cloneTask(e.local || e.remote));
  }
  out.sort(function (x, y) {
    var cx = x.createdAt || 0, cy = y.createdAt || 0;
    if (cx !== cy) return cx - cy;
    return x.id < y.id ? -1 : (x.id > y.id ? 1 : 0);
  });
  return out;
}

function tasksEqual(a, b) {
  return JSON.stringify(normalizeTasks(a)) === JSON.stringify(normalizeTasks(b));
}

function isTasksEmpty(tasks) {
  var n = normalizeTasks(tasks);
  for (var i = 0; i < n.length; i++) {
    if (!n[i].deleted) return false;
  }
  return true;
}

/* Пустое состояние никогда не затирает непустое: 'pull' | 'push' | 'in-sync'.
 * Пустота — по ОБОИМ массивам (FR-65/FR-107): пустые tasks с непустыми
 * memorials — это непустое состояние. Из пути синка не вызывается. */
function mergeDecision(localState, remoteState) {
  var localEmpty = isTasksEmpty(localState.tasks) &&
    isMemorialsEmpty(localState.memorials);
  var remoteEmpty = isTasksEmpty(remoteState.tasks) &&
    isMemorialsEmpty(remoteState.memorials);
  if (localEmpty && !remoteEmpty) return 'pull';
  if (!localEmpty && remoteEmpty) return 'push';
  var rTime = remoteState.updatedAt || 0;
  var lTime = localState.updatedAt || 0;
  if (rTime > lTime) return 'pull';
  if (lTime > rTime) return 'push';
  return 'in-sync';
}

/* --- Памятные даты (FR-107): ОТДЕЛЬНЫЙ массив memorials ВНЕ tasks ---
 * Форма записи: id, short, ФИО, даты (полная ДД.ММ.ГГГГ / месяца-числа
 * ММ.ДД), relation, подарок (giftOn/giftDays только при включённом флаге),
 * lastFired («✓ в этом году»), createdAt/updatedAt/ts, deleted (tombstone,
 * минимальная форма — паттерн v171, файл не пухнет). */

/* Обрезка строки поля: trim + лимит. */
function normMemStr(s, max) {
  return String(s == null ? '' : s).trim().slice(0, max);
}

/* Месяц/число 'ММ.ДД' (день рождения/смерти без года): месяц 1..12,
 * день 1..31, битое — ''. Полная дата важнее (FR-108) — здесь не трогаем. */
function normMonthDay(s) {
  var v = String(s == null ? '' : s).trim();
  var mm = /^(\d{2})\.(\d{2})$/.exec(v);
  if (!mm) return '';
  var mo = parseInt(mm[1], 10), d = parseInt(mm[2], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return p(mo) + '.' + p(d);
}

/* Дней наперёд для подарка: 1..365, битое/пустое — 7 (FR-111). */
function normGiftDays(v) {
  var n = toInt(v, 7);
  if (n < 1) n = 7;
  if (n > 365) n = 365;
  return n;
}

/* Нормализация записи памятной даты. Без id — null. Тomestone сводится
 * к минимальной форме (старые версии чистят лишнее молча). */
function normMemorial(m) {
  if (!m || typeof m !== 'object') return null;
  var id = String(m.id || '').slice(0, 64);
  if (!id) return null;
  var updatedAt = toInt(m.updatedAt, 0);
  var ts = toInt(m.ts, updatedAt);
  var createdAt = toInt(m.createdAt, 0);
  if (m.deleted) {
    return { id: id, deleted: true, ts: ts, updatedAt: updatedAt,
      createdAt: createdAt };
  }
  var n = {
    id: id,
    short: normMemStr(m.short, 120),
    lastName: normMemStr(m.lastName, 64),
    firstName: normMemStr(m.firstName, 64),
    middleName: normMemStr(m.middleName, 64),
    birthDate: normPlanDate(m.birthDate),
    birthDay: normMonthDay(m.birthDay),
    relation: normMemStr(m.relation, 64),
    deathDate: normPlanDate(m.deathDate),
    deathDay: normMonthDay(m.deathDay),
    lastFired: toInt(m.lastFired, 0),
    createdAt: createdAt,
    updatedAt: updatedAt,
    ts: ts,
    deleted: false
  };
  /* giftOn/giftDays пишутся только при включённом флаге (FR-107). */
  if (m.giftOn) {
    n.giftOn = true;
    n.giftDays = normGiftDays(m.giftDays);
  }
  return n;
}

/* Любой вход -> массив нормализованных записей с id, порядок как у задач. */
function normalizeMemorials(list) {
  if (!Array.isArray(list)) return [];
  var out = [];
  var seen = {};
  for (var i = 0; i < list.length; i++) {
    var n = normMemorial(list[i]);
    if (!n || seen[n.id]) continue;
    seen[n.id] = true;
    out.push(n);
  }
  out.sort(function (a, b) {
    var ca = a.createdAt || 0, cb = b.createdAt || 0;
    if (ca !== cb) return ca - cb;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  return out;
}

function cloneMemorial(m) {
  if (m.deleted) {
    return { id: m.id, deleted: true, ts: m.ts || 0,
      updatedAt: toInt(m.updatedAt, 0), createdAt: toInt(m.createdAt, 0) };
  }
  var c = {
    id: m.id, short: m.short, lastName: m.lastName, firstName: m.firstName,
    middleName: m.middleName, birthDate: m.birthDate, birthDay: m.birthDay,
    relation: m.relation, deathDate: m.deathDate, deathDay: m.deathDay,
    lastFired: toInt(m.lastFired, 0),
    createdAt: m.createdAt, updatedAt: m.updatedAt, ts: m.ts || 0,
    deleted: false
  };
  if (m.giftOn) {
    c.giftOn = true;
    c.giftDays = normGiftDays(m.giftDays);
  }
  return c;
}

/* Для каждой записи побеждает свежая ts; при равных — локальная. */
function mergeMemorial(local, remote) {
  var lt = local.ts || 0;
  var rt = remote.ts || 0;
  if (rt > lt) return cloneMemorial(remote);
  return cloneMemorial(local);
}

function mergeMemorials(localMems, remoteMems) {
  var a = normalizeMemorials(localMems);
  var b = normalizeMemorials(remoteMems);
  var map = {};
  var i, m;
  for (i = 0; i < a.length; i++) { m = a[i]; map[m.id] = { local: m, remote: null }; }
  for (i = 0; i < b.length; i++) {
    m = b[i];
    if (map[m.id]) map[m.id].remote = m;
    else map[m.id] = { local: null, remote: m };
  }
  var out = [];
  var ids = Object.keys(map).sort();
  for (i = 0; i < ids.length; i++) {
    var e = map[ids[i]];
    if (e.local && e.remote) out.push(mergeMemorial(e.local, e.remote));
    else out.push(cloneMemorial(e.local || e.remote));
  }
  out.sort(function (x, y) {
    var cx = x.createdAt || 0, cy = y.createdAt || 0;
    if (cx !== cy) return cx - cy;
    return x.id < y.id ? -1 : (x.id > y.id ? 1 : 0);
  });
  return out;
}

function memorialsEqual(a, b) {
  return JSON.stringify(normalizeMemorials(a)) ===
    JSON.stringify(normalizeMemorials(b));
}

function isMemorialsEmpty(list) {
  var n = normalizeMemorials(list);
  for (var i = 0; i < n.length; i++) {
    if (!n[i].deleted) return false;
  }
  return true;
}

/* Восстановление из копии/слепка: пропавшие живые записи хоронятся
 * tombstone'ом со свежей меткой — иначе union-синк воскресит их (та же
 * яма, что v113 у задач). Присутствующие едут нормализованными.
 * bumpTs (откат ↩): все записи из слепка получают свежие ts/updatedAt —
 * иначе слепок со старой меткой проиграл бы следующему синку. */
function restoreMemorialsWithTombstones(currentMems, incomingMems, nowMs, bumpTs) {
  var now = toInt(nowMs, Date.now());
  var out = normalizeMemorials(incomingMems);
  var have = {}, i;
  for (i = 0; i < out.length; i++) have[out[i].id] = true;
  if (bumpTs) {
    for (i = 0; i < out.length; i++) {
      out[i].ts = now;
      out[i].updatedAt = now;
    }
  }
  var cur = Array.isArray(currentMems) ? currentMems : [];
  for (i = 0; i < cur.length; i++) {
    var m = cur[i];
    if (!m || !m.id || have[m.id]) continue;
    var nm = normMemorial(m);
    if (!nm) continue;
    /* Уже похороненные — несём могилу дальше (память об удалении). */
    if (nm.deleted) { out.push(nm); continue; }
    out.push({ id: nm.id, deleted: true, ts: now, updatedAt: now,
      createdAt: nm.createdAt });
  }
  return out;
}

/* Создать запись в массиве (как createTask): поля из формы (FR-108),
 * нормализация — normMemorial. Возвращает запись или null. */
function createMemorial(memorials, fields, nowMs) {
  fields = fields || {};
  var now = toInt(nowMs, Date.now());
  var raw = {
    id: fields.id ? String(fields.id) : makeId(now),
    short: fields.short,
    lastName: fields.lastName,
    firstName: fields.firstName,
    middleName: fields.middleName,
    birthDate: fields.birthDate,
    birthDay: fields.birthDay,
    relation: fields.relation,
    deathDate: fields.deathDate,
    deathDay: fields.deathDay,
    giftOn: !!fields.giftOn,
    giftDays: fields.giftDays,
    lastFired: toInt(fields.lastFired, 0),
    createdAt: now,
    updatedAt: now,
    ts: now,
    deleted: false
  };
  var m = normMemorial(raw);
  if (!m) return null;
  /* Обязательны lastName+firstName (FR-108, ответ хозяина 2А): без них
   * записи нет — красная рамка живёт на уровне UI, здесь — null. */
  if (!m.lastName || !m.firstName) return null;
  if (Array.isArray(memorials)) memorials.push(m);
  return m;
}

/* Живая запись по id (tombstone не находит — как deleted-задача). */
function getMemorial(memorials, id) {
  if (!Array.isArray(memorials)) return null;
  for (var i = 0; i < memorials.length; i++) {
    var m = memorials[i];
    if (m && m.id === id && !m.deleted) return m;
  }
  return null;
}

/* Удаление записи — tombstone (FR-107/D2, FR-112): свежие ts/updatedAt,
 * чтобы LWW-синк не воскресил запись с другого устройства — как у задач
 * (removeTask). Живая запись по id; уже удалённая — null (no-op). */
function removeMemorial(memorials, id, nowMs) {
  var m = getMemorial(memorials, id);
  if (!m) return null;
  var now = toInt(nowMs, Date.now());
  m.deleted = true;
  m.updatedAt = now;
  m.ts = now;
  return m;
}

/* Правка полей записи (FR-108): patch { short, lastName, firstName,
 * middleName, birthDate, birthDay, relation, deathDate, deathDay,
 * giftOn, giftDays, lastFired }. Обязательны lastName+firstName — патч,
 * оставляющий запись без фамилии/имени, отвергается (null) ДО применения
 * (красная рамка — уровень UI). lastFired при перевооружении (даты,
 * подарок) НЕ сбрасывается — его двигает только срабатывание.
 * giftOn:false снимает обе поля подарка. Возвращает запись или null. */
function clarifyMemorial(memorials, id, patch, nowMs) {
  var m = getMemorial(memorials, id);
  if (!m) return null;
  patch = patch || {};
  var lastName = patch.lastName != null ? normMemStr(patch.lastName, 64) : m.lastName;
  var firstName = patch.firstName != null ? normMemStr(patch.firstName, 64) : m.firstName;
  if (!lastName || !firstName) return null;
  var now = toInt(nowMs, Date.now());
  if (patch.short != null) m.short = normMemStr(patch.short, 120);
  if (patch.lastName != null) m.lastName = lastName;
  if (patch.firstName != null) m.firstName = firstName;
  if (patch.middleName != null) m.middleName = normMemStr(patch.middleName, 64);
  if (patch.relation != null) m.relation = normMemStr(patch.relation, 64);
  if (patch.birthDate != null) m.birthDate = normPlanDate(patch.birthDate);
  if (patch.birthDay != null) m.birthDay = normMonthDay(patch.birthDay);
  if (patch.deathDate != null) m.deathDate = normPlanDate(patch.deathDate);
  if (patch.deathDay != null) m.deathDay = normMonthDay(patch.deathDay);
  if (patch.giftOn != null) {
    if (patch.giftOn) {
      m.giftOn = true;
      m.giftDays = normGiftDays(patch.giftDays != null ? patch.giftDays : m.giftDays);
    } else {
      delete m.giftOn;
      delete m.giftDays;
    }
  } else if (patch.giftDays != null && m.giftOn) {
    m.giftDays = normGiftDays(patch.giftDays);
  }
  if (patch.lastFired != null) m.lastFired = toInt(patch.lastFired, 0);
  m.updatedAt = now;
  m.ts = now;
  return m;
}

/* Запись памятной даты? (в белом списке задач таких полей нет —
 * normalizeTask их вычищает). */
function isMemorialRec(t) {
  return !!(t && (t.lastName !== undefined || t.firstName !== undefined ||
    t.middleName !== undefined || t.short !== undefined ||
    t.relation !== undefined || t.birthDate !== undefined ||
    t.birthDay !== undefined || t.deathDate !== undefined ||
    t.deathDay !== undefined || t.giftOn !== undefined ||
    t.lastFired !== undefined));
}

/* Статус записи для целостности: tomb / memorial-fired (lastFired ≠ 0 —
 * «✓ в этом году») / memorial. Источника memorial-done НЕТ (FR-107/D5):
 * операции выполнения у памятных дат не бывает. */
function memorialStatusOf(m) {
  if (!m || !m.id) return '';
  if (m.deleted) return 'tomb';
  return toInt(m.lastFired, 0) !== 0 ? 'memorial-fired' : 'memorial';
}

/* --- Памятные даты: расчёты и тексты (FR-108…FR-111, FR-113) ---
 * Чистые функции: без DOM и состояния, «сейчас» — параметр nowMs. */

/* Родительный падеж месяца: «25 декабря», «1 января» — в строке и
 * шаблонах пишем день + месяц («{month} {day}» из ТЗ). */
var MEM_MONTH_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

function memMonthGen(m) {
  var n = parseInt(m, 10);
  if (!(n >= 1) || n > 12) return '';
  return MEM_MONTH_GEN[n - 1];
}

/* «Фамилия Имя Отчество» — только заполненные, без двойных пробелов. */
function memFio(rec) {
  if (!rec || typeof rec !== 'object') return '';
  var parts = [];
  var last = normMemStr(rec.lastName, 64);
  var first = normMemStr(rec.firstName, 64);
  var mid = normMemStr(rec.middleName, 64);
  if (last) parts.push(last);
  if (first) parts.push(first);
  if (mid) parts.push(mid);
  return parts.join(' ');
}

/* Сцепка «relation + ФИО» для заголовка дочки: ≤400, чтобы итог со
 * скобкой влезал в normTitle 500 (FR-108). */
function memChildBase(rec) {
  var parts = [];
  var rel = normMemStr(rec && rec.relation, 64);
  if (rel) parts.push(rel);
  var fio = memFio(rec);
  if (fio) parts.push(fio);
  return parts.join(' ').slice(0, 400);
}

/* Источник даты записи: жёсткий приоритет deathDate > deathDay >
 * birthDate > birthDay (FR-109: слово «родился»/«умер» и значение в
 * строке). which: 'auto' (дефолт) | 'birth' | 'death'. Возвращает
 * { kind: 'death'|'birth', full: 'ДД.ММ.ГГГГ'|'' (год есть),
 *   y: год|0 (только ММ.ДД), m, d } либо null — дат нет. */
function memDateParts(rec, which) {
  if (!rec || typeof rec !== 'object') return null;
  var w = which || 'auto';
  var kind = '', full = '', md = '';
  if (w !== 'birth') {
    full = normPlanDate(rec.deathDate);
    if (full) kind = 'death';
    else { md = normMonthDay(rec.deathDay); if (md) kind = 'death'; }
  }
  if (!kind && w !== 'death') {
    full = normPlanDate(rec.birthDate);
    if (full) kind = 'birth';
    else { md = normMonthDay(rec.birthDay); if (md) kind = 'birth'; else full = ''; }
  }
  if (!kind) return null;
  if (full) {
    var p = ymdParts(full);
    return { kind: kind, full: full, y: p.y, m: p.m, d: p.d };
  }
  var q = md.split('.');
  return { kind: kind, full: '', y: 0,
    m: parseInt(q[0], 10), d: parseInt(q[1], 10) };
}

/* Дата источника в заданном году: 29.02 → 28.02 в невисокосный (та же
 * подгибка, что у повторов — addRepeatStep, FR-110). */
function memDateInYear(p, year) {
  if (!p) return '';
  var d = p.d;
  var dim = daysInMonth(year, p.m);
  if (d > dim) d = dim;
  return ymdStr({ y: year, m: p.m, d: d });
}

/* Ближайшая дата: в текущем году, если ещё не наступила (или наступила
 * сегодня), иначе в следующем. Год подставляется всегда — ежегодность
 * подразумевается, поля повтора не пишутся (NG-17). Пусто — дат нет. */
function nextMemorialDate(rec, nowMs, which) {
  var p = memDateParts(rec, which);
  if (!p) return '';
  var now = toInt(nowMs, Date.now());
  var t = msToYmd(now);
  var today = ymdToDays({ y: t.y, m: t.m, d: t.d });
  var cand = memDateInYear(p, t.y);
  if (ymdToDays(ymdParts(cand)) < today) cand = memDateInYear(p, t.y + 1);
  return cand;
}

/* Дни от локального дня nowMs до ближайшей даты источника (0 — сегодня). */
function memDaysTo(rec, nowMs, which) {
  var s = nextMemorialDate(rec, nowMs, which);
  if (!s) return null;
  var now = toInt(nowMs, Date.now());
  var t = msToYmd(now);
  return ymdToDays(ymdParts(s)) - ymdToDays({ y: t.y, m: t.m, d: t.d });
}

/* Календарные дни до ближайшей даты (нижний шильдик FR-109); null —
 * дат нет. */
function memDaysLeft(rec, nowMs) {
  return memDaysTo(rec, nowMs, 'auto');
}

/* Возраст к ближайшему дню рождения: год ближайшей даты − год рождения
 * (FR-110, Q1: 25.12 в 2026 ещё не наступило → 67 при рождении 1959,
 * после → 68). Без года (только ММ.ДД) — null. */
function memAge(rec, nowMs) {
  var p = memDateParts(rec, 'birth');
  if (!p || !p.y) return null;
  var next = nextMemorialDate(rec, nowMs, 'birth');
  return ymdParts(next).y - p.y;
}

/* Полных лет до ближайшей годовщины смерти (зеркально memAge):
 * 2016 и дата ещё не прошла → 10, после → 11. Без года — null. */
function memYearsSince(rec, nowMs) {
  var p = memDateParts(rec, 'death');
  if (!p || !p.y) return null;
  var next = nextMemorialDate(rec, nowMs, 'death');
  return ymdParts(next).y - p.y;
}

/* Полные годы/месяцы/дни от выбранного источника (приоритет deathDate >
 * deathDay > birthDate > birthDay) до сегодня; без года — null (FR-110). */
function memElapsed(rec, nowMs) {
  var p = memDateParts(rec);
  if (!p || !p.y) return null;
  var b = msToYmd(toInt(nowMs, Date.now()));
  var days = b.d - p.d;
  var months = b.m - p.m;
  var years = b.y - p.y;
  if (days < 0) {
    months -= 1;
    var pm = b.m - 1, py = b.y;
    if (pm < 1) { pm = 12; py -= 1; }
    days += daysInMonth(py, pm);
  }
  if (months < 0) { months += 12; years -= 1; }
  return { years: years, months: months, days: days };
}

/* Строка списка (FR-109): «Ф И О · родство · родился/умер · значение».
 * Родство — поле 4 сцепки, после отчества через тот же разделитель « · »,
 * что между остальными сегментами (v262), пустое — без него. Возраст в
 * строку НЕ идёт (v255) — он только на верхнем шильдике;
 * без дат — одно ФИО. Многоточия нет (рисует UI). */
function memRowText(rec, nowMs) {
  if (!rec || rec.deleted) return '';
  var seg = [];
  var fio = memFio(rec);
  if (fio) seg.push(fio);
  var rel = normMemStr(rec.relation, 64);
  if (rel) seg.push(rel);
  var p = memDateParts(rec);
  if (p) {
    seg.push(p.kind === 'death' ? 'умер' : 'родился');
    if (p.full) seg.push(p.full);
    else {
      var two = function (n) { return (n < 10 ? '0' : '') + n; };
      /* ММ.ДД храним, в строке печатаем ДД.ММ — как в примере FR-109
       * («25.12»): русский читает и полную дату, и месяц-число одинаково. */
      seg.push(two(p.d) + '.' + two(p.m));
    }
  }
  return seg.join(' · ');
}

/* Шаблон дочки (FR-111) по выбранному источнику: рождение —
 * «Поздравить с днём рождения …», смерть — «Упомянуть …». Опускаем
 * аккуратно: нет relation/middleName — без них; нет года у источника —
 * скобки с одной датой, без лет (v273); нет дат или пустое
 * «relation+ФИО» — '' (дочку не создаём, как planChildTitle у битой
 * даты). */
function memChildTitle(rec, nowMs) {
  if (!rec || rec.deleted) return '';
  var p = memDateParts(rec);
  if (!p) return '';
  var base = memChildBase(rec);
  if (!base) return '';
  var verb = p.kind === 'death' ? 'Упомянуть ' : 'Поздравить с днём рождения ';
  var tail = '';
  if (p.y && p.kind === 'death') {
    var y = memYearsSince(rec, nowMs);
    if (y != null) tail = p.d + ' ' + memMonthGen(p.m) + ' - ' + y +
      ' лет назад с ' + p.y + ' года';
  } else if (p.y) {
    var a = memAge(rec, nowMs);
    if (a != null) tail = p.d + ' ' + memMonthGen(p.m) + ' - исполняется ' +
      a + ' лет с ' + p.y + ' года';
  }
  /* Без года (только ММ.ДД) — скобки с одной датой (v273). */
  if (!tail) {
    var mon = memMonthGen(p.m);
    tail = mon ? p.d + ' ' + mon : String(p.d);
  }
  return normTitle(verb + base + ' (' + tail + ')');
}

/* Дочка напоминания (FR-111): только при giftOn; источник — дата смерти,
 * если заполнены death-поля («Подготовиться к дате упоминания» — окно
 * к годовщине смерти, v265), иначе день рождения («Выбрать подарок»);
 * без года у источника — скобки с одной датой, без лет (v273). */
function giftChildTitle(rec, nowMs) {
  if (!rec || rec.deleted || !rec.giftOn) return '';
  var death = !!(normPlanDate(rec.deathDate) || normMonthDay(rec.deathDay));
  var p = memDateParts(rec, death ? 'death' : 'birth');
  if (!p) return '';
  var base = memChildBase(rec);
  if (!base) return '';
  var tail = '';
  if (p.y && death) {
    var y = memYearsSince(rec, nowMs);
    if (y != null) tail = p.d + ' ' + memMonthGen(p.m) + ' - ' + y +
      ' лет назад с ' + p.y + ' года';
  } else if (p.y) {
    var a = memAge(rec, nowMs);
    if (a != null) tail = 'день рождения ' + p.d + ' ' + memMonthGen(p.m) +
      ' - исполняется ' + a + ' лет';
  }
  /* Без года (только ММ.ДД) — скобки с одной датой (v273). */
  if (!tail) {
    var mon = memMonthGen(p.m);
    var dm = mon ? p.d + ' ' + mon : String(p.d);
    tail = death ? dm : 'день рождения ' + dm;
  }
  var head = death ? 'Подготовиться к дате упоминания: '
    : 'Выбрать подарок для ';
  return normTitle(head + base + ' (' + tail + ')');
}

/* Детект главного срабатывания (чистый: без гейта и мутирования — сам
 * огонь в app.js): дата ТЕКУЩЕГО года уже наступила И запись в этом году
 * ещё не срабатывала (lastFired ≥ дня кандидата — дубля нет).
 * 'death' | 'birth' | ''. */
function memDueKind(rec, nowMs) {
  if (!rec || rec.deleted) return '';
  var p = memDateParts(rec);
  if (!p) return '';
  var t = msToYmd(toInt(nowMs, Date.now()));
  var today = ymdToDays({ y: t.y, m: t.m, d: t.d });
  var candDays = ymdToDays(ymdParts(memDateInYear(p, t.y)));
  if (candDays > today) return '';
  var lf = toInt(rec.lastFired, 0);
  if (lf && ymdToDays(msToYmd(lf)) >= candDays) return '';
  return p.kind;
}

/* Готовность напоминания (FR-111): giftOn, источник (дата смерти при
 * заполненных death-полях — v265, иначе день рождения) есть и до него
 * 1..giftDays дней (сам день — уже главный повод, его даёт memDueKind).
 * lastFired ≥ начала окна — в этом окне уже срабатывали, дубля нет. */
function memGiftDue(rec, nowMs) {
  if (!rec || rec.deleted || !rec.giftOn) return false;
  var death = !!(normPlanDate(rec.deathDate) || normMonthDay(rec.deathDay));
  var p = memDateParts(rec, death ? 'death' : 'birth');
  if (!p) return false;
  var t = msToYmd(toInt(nowMs, Date.now()));
  var today = ymdToDays({ y: t.y, m: t.m, d: t.d });
  /* Ближайшая годовщина: в этом году ещё впереди — она, прошла —
   * следующий год (v265: иначе окно, пересекающее Новый год, для
   * январских дат не срабатывало никогда — cand оставался в прошлом). */
  var cand = memDateInYear(p, t.y);
  if (ymdToDays(ymdParts(cand)) < today) cand = memDateInYear(p, t.y + 1);
  var candDays = ymdToDays(ymdParts(cand));
  var days = candDays - today;
  var lim = normGiftDays(rec.giftDays);
  if (days < 1 || days > lim) return false;
  var lf = toInt(rec.lastFired, 0);
  if (lf && ymdToDays(msToYmd(lf)) >= candDays - lim) return false;
  return true;
}

/* Счётчики футера (FR-113): живые записи; запись с рождением и смертью
 * идёт в «дней рождений (в т.ч. умерли)», в «смертей» — только без даты
 * рождения. Нулевые значения печатаются всегда (все ключи на месте). */
function memStats(memorials) {
  var out = { total: 0, births: 0, birthsWithDeath: 0, deathsWithoutBirth: 0 };
  var list = normalizeMemorials(memorials);
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    if (m.deleted) continue;
    out.total++;
    var hasB = !!(m.birthDate || m.birthDay);
    var hasD = !!(m.deathDate || m.deathDay);
    if (hasB) { out.births++; if (hasD) out.birthsWithDeath++; }
    else if (hasD) out.deathsWithoutBirth++;
  }
  return out;
}

/* Диспетчер текста дочки (FR-111): план → planChildTitle, памятная дата →
 * memChildTitle, подарок (item.event === 'gift') → giftChildTitle.
 * Обёртка dueAll: { mem: запись, event: 'birth'|'death'|'gift' }; план —
 * сама задача, запись можно дать и без обёртки (событие по источнику). */
function fireChildTitle(item, nowMs) {
  if (!item || typeof item !== 'object') return '';
  if (item.mem && typeof item.mem === 'object') {
    return item.event === 'gift' ? giftChildTitle(item.mem, nowMs)
      : memChildTitle(item.mem, nowMs);
  }
  if (isMemorialRec(item)) return memChildTitle(item, nowMs);
  var pd = normPlanDate(item.planDate);
  var rp = getRepeat(item);
  var np = rp && pd ? nextPlanDate(pd, rp, toInt(nowMs, Date.now())) : '';
  return planChildTitle(item.title, pd, rp ? repeatLabel(rp) : '', np);
}

/* Огонь памятной даты (FR-111): lastFired = now — обновление, НЕ
 * обнуление (как planFired у плана с повтором): защита от дубля в этом
 * окне, а следующий год считает nextMemorialDate сам (NG-17, дату в
 * запись не пишем). Свежие ts/updatedAt — синк и LWW. Могила/мусор —
 * null (дочку не строим). */
function fireMemorial(rec, nowMs) {
  if (!rec || typeof rec !== 'object' || rec.deleted) return null;
  var now = toInt(nowMs, Date.now());
  rec.lastFired = now;
  rec.ts = now;
  rec.updatedAt = now;
  return rec;
}

/* Единый список due-событий (FR-111): планы (planDueTasks — планы идут
 * самими задачами, диспетчер читает title/planDate) + памятные даты
 * (memDueKind → 'birth'|'death') + подарки (memGiftDue → 'gift') в
 * обёртке { mem, event } для fireChildTitle. Общий порог часа
 * planFireHour на ВЕСЬ проход — до порога не срабатывает ничего.
 * Порядок стабильный: планы (порядок tasks), затем записи (порядок
 * memorials); у записи главное событие раньше подарка — одновременно
 * они не due (окно подарка 1..giftDays дней, день — уже главный повод).
 * Дублей нет: planFired у планов, lastFired у записей считают сами
 * memDueKind/memGiftDue. */
function dueAll(tasks, memorials, settings, nowMs) {
  var now = toInt(nowMs, Date.now());
  var hour = 5;
  if (settings && typeof settings === 'object') hour = normFireHour(settings.planFireHour);
  if (new Date(now).getHours() < hour) return [];
  var out = planDueTasks(tasks, settings, now);
  if (!Array.isArray(memorials)) return out;
  for (var i = 0; i < memorials.length; i++) {
    var m = memorials[i];
    if (!m || m.deleted) continue;
    var kind = memDueKind(m, now);
    if (kind) out.push({ mem: m, event: kind });
    else if (memGiftDue(m, now)) out.push({ mem: m, event: 'gift' });
  }
  return out;
}

/* --- Целостность данных (FR-105) ---
 * Свои счётчики (НЕ stats/todoCount — те исключают пустые строки и планы):
 *   alive  — живые записи (!deleted), включая пустые и планы;
 *   tomb   — удалённые (deleted, включая сжатые маркеры min:true);
 *   done   — показанные выполнением (isAlive && planDoneShown);
 *   plan*  — то же среди планов (isPlanned / deleted-планы / fired).
 * Слепок: счётчики + карта id → статус; сравнение — по op-таблице. */
function integrityCounts(tasks) {
  var c = { alive: 0, tomb: 0, done: 0, planAlive: 0, planTomb: 0, planDone: 0, fired: 0 };
  if (!Array.isArray(tasks)) return c;
  for (var i = 0; i < tasks.length; i++) {
    var t = tasks[i];
    if (!t || !t.id) continue;
    if (t.deleted) {
      c.tomb++;
      if (normPlanDate(t.planDate) !== '') c.planTomb++;
      continue;
    }
    c.alive++;
    var planned = normPlanDate(t.planDate) !== '';
    if (planned) c.planAlive++;
    if (planDoneShown(t)) {
      c.done++;
      if (planned) c.planDone++;
    }
    if (planned && toInt(t.planFired, 0) !== 0) c.fired++;
  }
  return c;
}

function integrityStatusOf(t) {
  if (!t || !t.id) return '';
  /* Запись памятной даты (FR-107/D5): свои статусы, не «план…». */
  if (isMemorialRec(t)) return memorialStatusOf(t);
  if (t.deleted) return 'tomb';
  var planned = normPlanDate(t.planDate) !== '';
  var doneShown = planDoneShown(t);
  if (planned) return doneShown ? 'plan-done' : (toInt(t.planFired, 0) !== 0 ? 'plan-fired' : 'plan');
  return doneShown ? 'done' : 'alive';
}

/* Слепок: counts + byId (id → статус) + titles (id → короткий текст).
 * Набор id включает могилы. Памятные даты — под префиксом m: (id записи
 * и задачи могут совпасть). titles — для окна тревоги (память сессии). */
function integritySnapshot(tasks, memorials) {
  var byId = {};
  var titles = {};
  if (Array.isArray(tasks)) {
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      if (t && t.id) {
        byId[t.id] = integrityStatusOf(t);
        titles[t.id] = String(t.title == null ? '' : t.title).replace(/\s+/g, ' ').slice(0, 60);
      }
    }
  }
  if (Array.isArray(memorials)) {
    for (var j = 0; j < memorials.length; j++) {
      var m = memorials[j];
      if (m && m.id) {
        var mid = 'm:' + m.id;
        byId[mid] = memorialStatusOf(m);
        var nm = [m.lastName, m.firstName, m.middleName].filter(function (x) {
          return x;
        }).join(' ');
        if (!nm) nm = String(m.short == null ? '' : m.short);
        titles[mid] = nm.replace(/\s+/g, ' ').slice(0, 60);
      }
    }
  }
  return { counts: integrityCounts(tasks), byId: byId, titles: titles };
}

function integritySampleIds(ids, max) {
  var out = [];
  var n = max || 5;
  for (var i = 0; i < ids.length && i < n; i++) out.push(String(ids[i]));
  return out;
}

function integrityBad(why, ids) {
  return { reason: why, sampleIds: integritySampleIds(ids || []) };
}

/* Человеческая расшифровка статуса для окна тревоги. */
function integrityStatusLabel(st) {
  switch (String(st == null ? '' : st)) {
    case 'alive': return 'живая';
    case 'done': return 'выполнена';
    case 'tomb': return 'удалена';
    case 'plan': return 'план';
    case 'plan-fired': return 'план сработал';
    case 'plan-done': return 'план выполнен';
    case 'memorial': return 'памятная дата';
    case 'memorial-fired': return 'памятная дата сработала';
    case '': case '—': return 'нет';
    default: return String(st);
  }
}

/* Детали для окна: по sampleIds — название + «было → стало».
 * Обогащается в конце integrityCheck / integritySyncCheck. */
function integrityWithDetails(bad, before, after) {
  if (!bad || !bad.sampleIds || !bad.sampleIds.length) return bad;
  if (!before || !after || !before.byId || !after.byId) return bad;
  var details = [];
  for (var i = 0; i < bad.sampleIds.length; i++) {
    var id = bad.sampleIds[i];
    var from = before.byId[id];
    var to = after.byId[id];
    var title = (after.titles && after.titles[id]) ||
      (before.titles && before.titles[id]) || '';
    details.push({
      id: id,
      title: title,
      from: from === undefined ? '—' : from,
      to: to === undefined ? '—' : to
    });
  }
  bad.details = details;
  return bad;
}

/* Статус «помечен выполненным/удалённым/пропал» — общий путь. */
function integrityUnexpectedStatus(before, after, op, allowDoneFlip, allowTombFlip) {
  var ids = Object.keys(before.byId);
  var dropped = [];
  var badDone = [];
  var badTomb = [];
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i];
    var b = before.byId[id];
    var a = after.byId[id];
    if (a === undefined) { dropped.push(id); continue; }
    if (b === a) continue;
    var bDone = b === 'done' || b === 'plan-done';
    var aDone = a === 'done' || a === 'plan-done';
    var bTomb = b === 'tomb';
    var aTomb = a === 'tomb';
    if (!bTomb && aTomb && !allowTombFlip) badTomb.push(id);
    else if (bTomb && !aTomb && !allowTombFlip) badTomb.push(id);
    else if (bDone !== aDone && !allowDoneFlip) badDone.push(id);
  }
  if (dropped.length) {
    return integrityBad('Пропало задач: ' + dropped.length + ' (id исчез из списка)', dropped);
  }
  if (badTomb.length) {
    return integrityBad(op === 'delete' || op === 'delete-many'
      ? 'Удаление задело чужие задачи'
      : 'Задача неожиданно помечена удалённой', badTomb);
  }
  if (badDone.length) {
    return integrityBad('Задача неожиданно помечена выполненной', badDone);
  }
  return null;
}

/* Проверка локальной операции. op — тип (см. таблицу); неизвестный → edit. */
function integrityCheck(before, after, op) {
  var bad = integrityCheckRaw(before, after, op);
  return bad ? integrityWithDetails(bad, before, after) : null;
}

function integrityCheckRaw(before, after, op) {
  if (!before || !after || !before.byId || !after.byId) return null;
  var operation = String(op || 'edit');
  var ids = Object.keys(before.byId);
  var i, id, b, a;

  /* Любой op: id не должен исчезать (tomb остаётся в массиве). */
  var dropped = [];
  for (i = 0; i < ids.length; i++) {
    id = ids[i];
    if (after.byId[id] === undefined) dropped.push(id);
  }
  if (dropped.length) {
    return integrityBad('Пропало задач: ' + dropped.length + ' (id исчез из списка)', dropped);
  }

  if (operation === 'move' || operation === 'indent') {
    /* Только порядок/отступ: статусы и наборы не меняются. */
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      if (before.byId[id] !== after.byId[id]) {
        return integrityBad('Перемещение изменило статус задачи', [id]);
      }
    }
    var addedMove = Object.keys(after.byId);
    for (i = 0; i < addedMove.length; i++) {
      if (before.byId[addedMove[i]] === undefined) {
        return integrityBad('Перемещение добавило задачу', [addedMove[i]]);
      }
    }
    return null;
  }

  if (operation === 'undo' || operation === 'redo') {
    /* Откат: статусы могут меняться (applySnapshot), исчезновений нет — уже проверено. */
    return null;
  }

  if (operation === 'delete' || operation === 'delete-many') {
    /* Ушедшие в tomb: легальны; появление живых — только стартер (пустой). */
    var toTomb = [];
    var fromTomb = [];
    var doneFlip = [];
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      b = before.byId[id];
      a = after.byId[id];
      if (b === a) continue;
      var bT = b === 'tomb';
      var aT = a === 'tomb';
      if (!bT && aT) toTomb.push(id);
      else if (bT && !aT) fromTomb.push(id);
      else {
        var bd = b === 'done' || b === 'plan-done';
        var ad = a === 'done' || a === 'plan-done';
        if (bd !== ad) doneFlip.push(id);
      }
    }
    if (fromTomb.length) {
      return integrityBad('Удаление воскресило удалённые задачи', fromTomb);
    }
    if (doneFlip.length) {
      return integrityBad('Удаление изменило выполнение чужих задач', doneFlip);
    }
    /* Цели: delete — 1 id (или 0, если уже был tomb); delete-many — все done-shown до. */
    if (operation === 'delete' && toTomb.length > 1) {
      /* Один вызов мог удалить ветку? removeTask — одна задача. Больше одного — баг
       * (или ensureStarter не в счёт). Лишние живые, ставшие tomb, — тревога. */
      return integrityBad('После удаления пропало задач: ' + toTomb.length, toTomb);
    }
    /* Новые живые: только пустой стартер. */
    var added = Object.keys(after.byId);
    for (i = 0; i < added.length; i++) {
      if (before.byId[added[i]] !== undefined) continue;
      /* Новый id — проверим, что он «пустой живой» (стартер). */
      /* Статус в after: 'alive' или 'plan' — планы в delete не рождаются. */
      if (after.byId[added[i]] !== 'alive') {
        return integrityBad('Удаление добавило не-пустую задачу', [added[i]]);
      }
    }
    /* Проверим, что новые действительно пустые — по counts: done не вырос. */
    if (after.counts.done > before.counts.done) {
      return integrityBad('Удаление увеличило число выполненных', []);
    }
    return null;
  }

  if (operation === 'done' || operation === 'undone') {
    /* Ветка: completeBranch/reopenBranch меняют НЕСКОЛЬКО задач (родитель
     * + вложенные) — один flip не требуем. Легально: любое число переходов
     * done-ness В НУЖНУЮ сторону; additions — только пустой стартер;
     * tomb не двигается; исчезновений нет (проверено выше). */
    var badFlip = [];
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      b = before.byId[id];
      a = after.byId[id];
      if (b === a) continue;
      var bD = b === 'done' || b === 'plan-done';
      var aD = a === 'done' || a === 'plan-done';
      if (operation === 'done' && !aD) badFlip.push(id);
      if (operation === 'undone' && aD) badFlip.push(id);
      /* Переключение могилами/прочим (tomb ↔ живой) — уже ловится ниже
       * по счётчикам; здесь только направление done-ness. */
      if (b === 'tomb' || a === 'tomb') badFlip.push(id);
    }
    if (badFlip.length) {
      return integrityBad(operation === 'done'
        ? 'Задача неожиданно помечена выполненной'
        : 'Задача неожиданно снята с выполнения', badFlip);
    }
    if (after.counts.tomb !== before.counts.tomb) {
      return integrityBad('Отметка выполнением изменила состав списка', []);
    }
    /* additions — только пустой живой стартер (ensureStarter в toggleDoneNow). */
    var addedDu = Object.keys(after.byId);
    for (i = 0; i < addedDu.length; i++) {
      if (before.byId[addedDu[i]] === undefined &&
          after.byId[addedDu[i]] !== 'alive') {
        return integrityBad('Отметка выполнением добавила чужую задачу', [addedDu[i]]);
      }
    }
    if (after.counts.done < before.counts.done && operation === 'done') {
      return integrityBad('Отметка выполнением уменьшила число выполненных', []);
    }
    if (after.counts.done > before.counts.done && operation === 'undone') {
      return integrityBad('Снятие выполнения увеличило число выполненных', []);
    }
    return null;
  }

  if (operation === 'plan') {
    /* Срабатывание: additions (дочки) легальны; у плана — переход к fired/done;
     * исчезновений и чужих переходов в tomb — нет. */
    var planBad = [];
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      b = before.byId[id];
      a = after.byId[id];
      if (b === a) continue;
      if (b === 'tomb' || a === 'tomb') { planBad.push(id); continue; }
      /* Срабатывание (FR-111): памятная дата могла стать memorial-fired. */
      var bMem = b === 'memorial' || b === 'memorial-fired';
      var aMem = a === 'memorial' || a === 'memorial-fired';
      if (bMem && aMem) continue;
      /* План мог стать plan-fired/plan-done; живая задача — не трогаем. */
      var bPlanned = b === 'plan' || b === 'plan-fired' || b === 'plan-done';
      var aPlanned = a === 'plan' || a === 'plan-fired' || a === 'plan-done';
      if (bPlanned && aPlanned) continue;
      /* Дочка могла… нет, дочка — addition. Смена живой не-плана — баг. */
      planBad.push(id);
    }
    if (planBad.length) {
      return integrityBad('Срабатывание плана изменило чужие задачи', planBad);
    }
    if (after.counts.tomb !== before.counts.tomb) {
      return integrityBad('Срабатывание плана пометило задачи удалёнными', []);
    }
    return null;
  }

  if (operation === 'restore') {
    /* Пропавшие живые уходят в tomb — легально; additions из копии легальны;
     * из tomb в живые — легально (копия старше могил?). Нет: restoreWithTombstones
     * кладёт свежие ts, входящие могут воскрешать — легально. Главное — id не пропадают. */
    return null;
  }

  if (operation === 'purge') {
    /* Сжатие: id обязаны сохраниться (проверено), статусы tomb → tomb. */
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      if (before.byId[id] !== 'tomb' && after.byId[id] !== before.byId[id]) {
        return integrityBad('Сжатие изменило живую задачу', [id]);
      }
      if (after.byId[id] !== 'tomb' && before.byId[id] === 'tomb') {
        return integrityBad('Сжатие воскресило удалённую', [id]);
      }
    }
    return null;
  }

  /* Памятные даты (FR-107/D5): СВОИ op и allowed-переходы — не
   * подстановка 'plan'. Задачи в этих операциях не меняются вовсе. */
  if (operation === 'memorial-create' || operation === 'memorial-edit' ||
      operation === 'memorial-delete') {
    var memBad = [];
    var mToTomb = [];
    for (i = 0; i < ids.length; i++) {
      id = ids[i];
      b = before.byId[id];
      a = after.byId[id];
      if (b === a) continue;
      if (id.indexOf('m:') !== 0) { memBad.push(id); continue; }
      var mbT = b === 'tomb';
      var maT = a === 'tomb';
      if (operation === 'memorial-delete') {
        /* Цель: любая запись → tomb; воскрешение/прочие смены — тревога.
         * Больше одной записи — как у задач (logic.js:1764, op delete):
         * удаление по одной, пачкой — баг или чужая запись. */
        if (!mbT && maT) mToTomb.push(id);
        else memBad.push(id);
      } else {
        /* create — только addition; edit — статусы не двигаются
         * (lastFired меняет op 'plan' при срабатывании). */
        memBad.push(id);
      }
    }
    var mExtra = Object.keys(after.byId);
    var memAdded = [];
    for (i = 0; i < mExtra.length; i++) {
      if (before.byId[mExtra[i]] !== undefined) continue;
      if (operation !== 'memorial-create' || mExtra[i].indexOf('m:') !== 0) {
        memAdded.push(mExtra[i]);
      }
    }
    if (memBad.length) {
      return integrityBad(operation === 'memorial-delete'
        ? 'Удаление памятной даты изменило чужие записи'
        : (operation === 'memorial-create'
          ? 'Создание памятной даты изменило существующие записи'
          : 'Правка памятной даты неожиданно изменила статус'), memBad);
    }
    if (operation === 'memorial-delete' && mToTomb.length > 1) {
      return integrityBad('После удаления пропало записей: ' + mToTomb.length,
        mToTomb);
    }
    if (memAdded.length) {
      return integrityBad('Неожиданное появление записей: ' + memAdded.length,
        memAdded);
    }
    return null;
  }

  /* create / edit / неизвестный: статусы существующих не меняются;
   * additions — только у create (edit не добавляет). */
  var allowAdd = operation === 'create';
  var unexpected = [];
  for (i = 0; i < ids.length; i++) {
    id = ids[i];
    if (before.byId[id] !== after.byId[id]) unexpected.push(id);
  }
  if (unexpected.length) {
    return integrityBad(operation === 'create'
      ? 'Создание изменило существующие задачи'
      : 'Правка неожиданно изменила статус задачи', unexpected);
  }
  if (!allowAdd) {
    var extra = Object.keys(after.byId);
    var extras = [];
    for (i = 0; i < extra.length; i++) {
      if (before.byId[extra[i]] === undefined) extras.push(extra[i]);
    }
    if (extras.length) {
      return integrityBad('Неожиданное появление задач: ' + extras.length, extras);
    }
  }
  return null;
}

/* Синк (Q1-Б): изменение deleted/status легально только по LWW — у remote
 * свежее ts. Исчезновение id — всегда тревога. localBefore — массивы до
 * merge; memorials идут отдельными массивами (ключи в картах — m:<id>). */
function integritySyncCheck(beforeSnap, afterSnap, remoteTasks, localBefore,
    remoteMemorials, localBeforeMemorials) {
  var bad = integritySyncCheckRaw(beforeSnap, afterSnap, remoteTasks, localBefore,
    remoteMemorials, localBeforeMemorials);
  return bad ? integrityWithDetails(bad, beforeSnap, afterSnap) : null;
}

function integritySyncCheckRaw(beforeSnap, afterSnap, remoteTasks, localBefore,
    remoteMemorials, localBeforeMemorials) {
  if (!beforeSnap || !afterSnap || !beforeSnap.byId || !afterSnap.byId) return null;
  var remoteById = {};
  if (Array.isArray(remoteTasks)) {
    for (var r = 0; r < remoteTasks.length; r++) {
      var rt = remoteTasks[r];
      if (rt && rt.id) remoteById[rt.id] = rt;
    }
  }
  if (Array.isArray(remoteMemorials)) {
    for (var rm = 0; rm < remoteMemorials.length; rm++) {
      var rmem = remoteMemorials[rm];
      if (rmem && rmem.id) remoteById['m:' + rmem.id] = rmem;
    }
  }
  var localById = {};
  if (Array.isArray(localBefore)) {
    for (var l = 0; l < localBefore.length; l++) {
      var lt = localBefore[l];
      if (lt && lt.id) localById[lt.id] = lt;
    }
  }
  if (Array.isArray(localBeforeMemorials)) {
    for (var lm = 0; lm < localBeforeMemorials.length; lm++) {
      var lmem = localBeforeMemorials[lm];
      if (lmem && lmem.id) localById['m:' + lmem.id] = lmem;
    }
  }
  var ids = Object.keys(beforeSnap.byId);
  var dropped = [];
  var illegal = [];
  for (var i = 0; i < ids.length; i++) {
    var id = ids[i];
    var b = beforeSnap.byId[id];
    var a = afterSnap.byId[id];
    if (a === undefined) { dropped.push(id); continue; }
    if (b === a) continue;
    /* Статус изменился: легально, если remote нёс более свежий ts. */
    var rem = remoteById[id];
    var loc = localById[id];
    var remTs = rem ? toInt(rem.ts, 0) : -1;
    var locTs = loc ? toInt(loc.ts, 0) : 0;
    if (!rem || remTs <= locTs) illegal.push(id);
  }
  if (dropped.length) {
    return integrityBad('Синк удалил задачи из списка: ' + dropped.length, dropped);
  }
  if (illegal.length) {
    return integrityBad('Синк изменил задачи без свежей копии на сервере', illegal);
  }
  return null;
}

var api = {
  blankTasks: blankTasks,
  getTask: getTask,
  createTask: createTask,
  clarifyTask: clarifyTask,
  completeTask: completeTask,
  completeBranch: completeBranch,
  reopenTask: reopenTask,
  reopenBranch: reopenBranch,
  fitVisibleSlots: fitVisibleSlots,
  removeTask: removeTask,
  branchIds: branchIds,
  removeBranch: removeBranch,
  purgeTombstones: purgeTombstones,
  dropTombstones: dropTombstones,
  setIndent: setIndent,
  hasKids: hasKids,
  isDoneShown: isDoneShown,
  isHiddenByCollapse: isHiddenByCollapse,
  todoList: todoList,
  doneList: doneList,
  doneShownList: doneShownList,
  todoCount: todoCount,
  stats: stats,
  shareText: shareText,
  estMinAt: estMinAt,
  shareFolderList: shareFolderList,
  shareFolderText: shareFolderText,
  searchTasks: searchTasks,
  searchMemorials: searchMemorials,
  fmtDur: fmtDur,
  normTokenExp: normTokenExp,
  tokenDaysLeft: tokenDaysLeft,
  tokenWarnLevel: tokenWarnLevel,
  normPlanDate: normPlanDate,
  normFireHour: normFireHour,
  normRepeatEvery: normRepeatEvery,
  normRepeatUnit: normRepeatUnit,
  normRepeatOrdinal: normRepeatOrdinal,
  normRepeatWeekday: normRepeatWeekday,
  normRepeatDay: normRepeatDay,
  normRepeatObj: normRepeatObj,
  getRepeat: getRepeat,
  applyRepeatToTask: applyRepeatToTask,
  nextPlanDate: nextPlanDate,
  snapToWeekdayPattern: snapToWeekdayPattern,
  weekdayOccurrence: weekdayOccurrence,
  computeWeekday: computeWeekday,
  weekdayName: weekdayName,
  repeatLabel: repeatLabel,
  isPlanned: isPlanned,
  planDoneShown: planDoneShown,
  createPlan: createPlan,
  planChipText: planChipText,
  planDueTasks: planDueTasks,
  planChildTitle: planChildTitle,
  planChildIndent: planChildIndent,
  planTasks: planTasks,
  planStats: planStats,
  normalizeTask: normalizeTask,
  normalizeTasks: normalizeTasks,
  cloneTask: cloneTask,
  restoreWithTombstones: restoreWithTombstones,
  normMemorial: normMemorial,
  normalizeMemorials: normalizeMemorials,
  cloneMemorial: cloneMemorial,
  restoreMemorialsWithTombstones: restoreMemorialsWithTombstones,
  createMemorial: createMemorial,
  getMemorial: getMemorial,
  removeMemorial: removeMemorial,
  clarifyMemorial: clarifyMemorial,
  memorialStatusOf: memorialStatusOf,
  memMonthGen: memMonthGen,
  nextMemorialDate: nextMemorialDate,
  memAge: memAge,
  memYearsSince: memYearsSince,
  memElapsed: memElapsed,
  memDaysLeft: memDaysLeft,
  memRowText: memRowText,
  memChildTitle: memChildTitle,
  giftChildTitle: giftChildTitle,
  memDueKind: memDueKind,
  memGiftDue: memGiftDue,
  memStats: memStats,
  fireChildTitle: fireChildTitle,
  fireMemorial: fireMemorial,
  dueAll: dueAll,
  integrityStatusOf: integrityStatusOf,
  mergeTask: mergeTask,
  mergeTasks: mergeTasks,
  mergeMemorial: mergeMemorial,
  mergeMemorials: mergeMemorials,
  tasksEqual: tasksEqual,
  memorialsEqual: memorialsEqual,
  isTasksEmpty: isTasksEmpty,
  isMemorialsEmpty: isMemorialsEmpty,
  mergeDecision: mergeDecision,
  integrityCounts: integrityCounts,
  integritySnapshot: integritySnapshot,
  integrityCheck: integrityCheck,
  integritySyncCheck: integritySyncCheck,
  integrityStatusLabel: integrityStatusLabel
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.EBLogic = api;
}
