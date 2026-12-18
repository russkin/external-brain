/* diag.js — диагностика и журнал синка: кольцевой журнал, публикация
 * в logs/, текст диагностики, device id.
 * Вынесено из app.js (рефакторинг, этап 2): код перенесён как есть.
 * Движок синка пишет через push/save/maybePublishJournal; своё состояние
 * (syncStatus, метки времени, lastAction, bootError) живёт в приложении
 * и читается только через ctx. Своих глобалов не трогает.
 * UMD: браузер (window.EBDiag) + Node (module.exports) для тестов.
 *
 * Контекст ctx: on, L, showInfo, renderStatus — стабильные ссылки;
 *   getState, getSync() {status,at,errAt,err}, getLastAction,
 *   getBoot() {error,stack}, getHistoryCounts() {u,r},
 *   getCollapsed(), isDoneHidden(), getVersion() — изменяемое только так;
 *   fmtWhen — общая с диалогами пинов, живёт в приложении.
 */
(function () {
'use strict';

function el(id) { return document.getElementById(id); }

/* Диагностика синка: время последнего успеха/ошибки переживает
 * перезагрузку (иначе после F5 «когда был синк» не ответить). */
var SYNCLOG_KEY = 'external-brain-synclog-v1';
/* Кольцо последних синк-событий для «Журнал:» в диагностике —
 * как в purchases (там journal.js): успехи и ошибки, последние 50. */
var syncLog = [];

function push(text) {
  syncLog.push({ t: Date.now(), text: String(text).slice(0, 300) });
  if (syncLog.length > 50) syncLog.shift();
}

/* Восстанавливает кольцо и публикацию; метки времени движка (at/errAt/err)
 * живут в приложении — возвращаем их, boot сам разложит по переменным. */
function load() {
  var out = { at: 0, errAt: 0, err: '' };
  try {
    var r = JSON.parse(localStorage.getItem(SYNCLOG_KEY));
    if (r && typeof r === 'object') {
      out.at = +r.at || 0;
      out.errAt = +r.errAt || 0;
      out.err = String(r.err || '').slice(0, 120);
      syncLog = Array.isArray(r.log) ? r.log.slice(-50) : [];
      pubAt = +r.pubAt || 0;
      pubStatus = String(r.pub || '').slice(0, 120);
    }
  } catch (x) {}
  return out;
}

function save(extra) {
  extra = extra || {};
  try {
    localStorage.setItem(SYNCLOG_KEY, JSON.stringify({
      at: extra.at || 0,
      errAt: extra.errAt || 0,
      err: String(extra.err || '').slice(0, 120),
      log: syncLog.slice(-50),
      pubAt: pubAt, pub: pubStatus
    }));
  } catch (x) {}
}

/* Публикация журнала в logs/ при ошибке синка — как в purchases:
 * не чаще раза в 15 минут (иначе спам коммитами), имя в сутки
 * logs/sync-ГГГГ-ММ-ДД-<device>.json, обрывы сети (без github-) не публикуем. */
var lastJournalPublish = 0;
var pubAt = 0, pubStatus = '';
var DEVICE_KEY = 'external-brain-device-v1';

function journalDeviceId() {
  try {
    var id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = Math.random().toString(16).slice(2, 10);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch (x) { return 'nodev'; }
}

function logFileName() {
  var d = new Date();
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return 'logs/sync-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' +
    p(d.getDate()) + '-' + journalDeviceId() + '.json';
}

var C = null;

function maybePublishJournal() {
  try {
    var state = C.getState();
    var st = state && state.settings;
    if (!st || !st.repo || !st.token) return;
    var now = Date.now();
    if (now - lastJournalPublish < 15 * 60 * 1000) return;
    lastJournalPublish = now;
    var body = {
      device: journalDeviceId(),
      version: C.getVersion(),
      at: new Date(now).toISOString(),
      journal: syncLog.slice(-50)
    };
    window.EBSync.publishFile(st.repo, st.token, logFileName(), body).then(function (res) {
      pubAt = Date.now();
      pubStatus = String(res || '');
      push('публикация журнала: ' + pubStatus);
      save({});
      C.renderStatus();
    });
  } catch (x) {}
}

function fmtDT(ms) {
  try {
    var d = new Date(ms);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  } catch (x) { return '—'; }
}

function connLine() {
  try {
    var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!c) return 'н/д';
    var parts = [];
    if (c.effectiveType) parts.push(c.effectiveType);
    if (typeof c.downlink === 'number') parts.push(c.downlink + ' Мбит/с');
    return parts.length ? parts.join(' · ') : 'н/д';
  } catch (x) { return 'н/д'; }
}

function deviceLine() {
  try {
    var ua = navigator.userAgent || '';
    var os = 'Другое';
    if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';
    var br = '';
    var m = ua.match(/(?:Chrome|Chromium|Edg)\/([\d.]+)/);
    if (m) br = 'Chrome ' + m[1].split('.')[0];
    else if ((m = ua.match(/Firefox\/([\d.]+)/))) br = 'Firefox ' + m[1].split('.')[0];
    else if ((m = ua.match(/Version\/([\d.]+).*Safari/))) br = 'Safari ' + m[1].split('.')[0];
    return os + (br ? ' · ' + br : '');
  } catch (x) { return 'н/д'; }
}

/* SW и версия кэша — асинхронно (caches.keys), поэтому diagText — промис. */
function diagSwInfo() {
  try {
    if (!('serviceWorker' in navigator)) return Promise.resolve('нет поддержки');
    var act = navigator.serviceWorker.controller ? 'активен' : 'не активен';
    if (typeof caches === 'undefined' || !caches || !caches.keys) {
      return Promise.resolve(act + ', кэш н/д');
    }
    return caches.keys().then(function (ks) {
      var hit = '';
      for (var i = 0; i < ks.length; i++) {
        if (String(ks[i]).indexOf('extbrain-') === 0) hit = String(ks[i]);
      }
      return act + (hit ? ', ' + hit : ', кэш пуст');
    }).catch(function () { return act; });
  } catch (x) { return Promise.resolve('н/д'); }
}

function backupLabel(fmtWhen) {
  var b = window.EBStore && window.EBStore.backupInfo ? window.EBStore.backupInfo() : null;
  if (!b) return 'нет';
  return fmtWhen(b.savedAt);
}

function pinLabel(fmtWhen) {
  var p = window.EBStore && window.EBStore.pinInfo ? window.EBStore.pinInfo() : null;
  if (!p) return 'нет';
  var src = (p.by === 'auto' && p.version) ? 'перед ' + p.version : 'вручную';
  return fmtWhen(p.savedAt) + ' (' + src + ')';
}

/* Занятость localStorage (v228, грабль 53): сумма длин ключей+значений
 * ЧТЕНИЕМ — при полной квоте чтение работает, только setItem падает.
 * Номинал лимита (v229): Chrome ~10240 КБ (10 MiB, проверено стендом:
 * QuotaExceededError ровно на 5 242 880 UTF-16 символов) — исторические
 * 5120 КБ остались у Safari/iOS (5 MiB). Строки в UTF-16 (×2). */
function lsLimitKb() {
  try {
    var ua = navigator.userAgent || '';
    var iosChrome = /CriOS/.test(ua);            /* Chrome на iOS */
    var safari = /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua);
    if (safari && !iosChrome) return 5120;
  } catch (x) {}
  return 10240;
}
function storageUsage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    var bytes = 0, items = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k == null) continue;
      var v = localStorage.getItem(k);
      var b = (k.length + (v ? v.length : 0)) * 2;
      bytes += b;
      items.push({ k: k, bytes: b });
    }
    /* v279: список файлов по убыванию размера — видно, что раздулось
     * (история ↩/↪, копии, кольца телеметрии). */
    items.sort(function (a, b) {
      if (b.bytes !== a.bytes) return b.bytes - a.bytes;
      return a.k < b.k ? -1 : (a.k > b.k ? 1 : 0);
    });
    return { kb: Math.round(bytes / 1024), limit: lsLimitKb(), items: items };
  } catch (x) { return null; }
}

/* Короткое имя файла localStorage для строки диагностики (v279). */
function shortLsKey(k) {
  return String(k).replace(/^external-brain-/, '');
}

/* Размер файла в человеческом виде (v279): Б / КБ / МБ. */
function fmtBytes(b) {
  if (b < 1024) return b + ' Б';
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' КБ';
  return (b / 1048576).toFixed(1) + ' МБ';
}

/* Последняя неудачная запись (память сессии): у store.js свой флаг
 * (backupWrite/lsWrite), у истории свой (histSave) — берём свежайшую. */
function lastWriteErr() {
  var a = null, b = null;
  try { if (window.EBStore && window.EBStore.writeErr) a = window.EBStore.writeErr(); } catch (x) {}
  try { if (window.EBHistory && window.EBHistory.writeErr) b = window.EBHistory.writeErr(); } catch (x) {}
  if (!a) return b || null;
  if (!b) return a;
  return (b.t || 0) > (a.t || 0) ? b : a;
}

function diagText() {
  var state = C.getState();
  var sy = C.getSync();
  var st = state ? C.L.stats(state.tasks)
    : { todo: 0, done: 0 };
  var alive = (st.todo || 0);
  var recs = 0, bytes = 0, liveN = 0, deadN = 0, deadFull = 0, deadMin = 0;
  /* Счётчики планов считаем здесь же (v249): строка «Задач» показывает
   * расклад, а не только неплановые — иначе «живых 225» при «Задач: 82»
   * читается как рассинхрон. Раньше цикл жил в блоке «Планирование». */
  var plN = 0, plW = 0, plF = 0, lastF = 0, plDone = 0;
  /* Счётчики памятных дат (FR-113, T-ANNIV-06): живые записи —
   * «ждут» без lastFired / «сработало» с ним (та же логика присутствия
   * флага, что planFired у планов), подарки — giftOn; могилы мимо.
   * Строка «Задач» их НЕ считает (памятные даты не задачи, NG-15). */
  var memN = 0, memW = 0, memF = 0, memG = 0;
  try {
    recs = state ? state.tasks.length : 0;
    bytes = JSON.stringify(state ? state.tasks : []).length;
    var arr = state ? state.tasks : [];
    for (var ti = 0; ti < arr.length; ti++) {
      /* Сжатая могила — маркер с флагом min (v167); без флага — полная
       * (с текстом). Маркеры без флага от старых версий тоже считаются
       * полными — лечится повторным сжатием. */
      if (arr[ti] && arr[ti].deleted) {
        deadN++;
        if (arr[ti].min === true) deadMin++;
        else deadFull++;
      } else {
        liveN++;
        if (C.L.isPlanned(arr[ti])) {
          plN++;
          /* Выполненные планы — та же метрика, что секции на экране
           * (v252): status done ИЛИ сработавший planFired. */
          if (C.L.planDoneShown(arr[ti])) plDone++;
          if (arr[ti].planFired) {
            plF++;
            if (arr[ti].planFired > lastF) lastF = arr[ti].planFired;
          } else plW++;
        }
      }
    }
  } catch (x) {}
  try {
    var marr = state && Array.isArray(state.memorials) ? state.memorials : [];
    for (var mi = 0; mi < marr.length; mi++) {
      var mrec = marr[mi];
      if (!mrec || mrec.deleted) continue;
      memN++;
      if (mrec.giftOn) memG++;
      if (mrec.lastFired) memF++; else memW++;
    }
  } catch (x) {}
  var collapsed = C.getCollapsed();
  var collapsedN = 0;
  for (var id in collapsed) if (collapsed[id]) collapsedN++;
  var lines = [
    'Внешний мозг ' + C.getVersion(),
    'Задач: ' + alive + ' · выполненных ' + (st.done || 0) +
      ' · планов ' + (plN - plDone) + ' · выполненных ' + plDone +
      ' (живых всего ' + liveN + ')',
    'Размер: ' + recs + ' записей (живых ' + liveN + ' · удалённых ' + deadN +
      ' (с текстом ' + deadFull + ' · сжатых ' + deadMin + ')) · ' +
      (bytes < 1024 ? bytes + ' Б' : (bytes / 1024).toFixed(1) + ' КБ'),
    'Синк: ' + (sy.status || '—') + (sy.at ? ' (в ' + fmtDT(sy.at) + ')' : '')
  ];
  if (sy.err) lines.push('Ошибка синка: ' + fmtDT(sy.errAt) + ' — ' + sy.err);
  lines.push('Данные: ' + (state && state.updatedAt ? fmtDT(state.updatedAt) + ' (изменены)' : '—'));
  lines.push('Локально: выполненные ' + (C.isDoneHidden() ? 'скрыты' : 'видны') +
    ' · свёрнуто групп ' + collapsedN);
  var h = C.getHistoryCounts();
  var hLine = 'История: ↩ ' + h.u + ' · ↪ ' + h.r;
  /* Ужатие стека по бюджету (v228): видно, что лечение квоты работает. */
  try {
    if (window.EBHistory && window.EBHistory.trimInfo) {
      var tr = window.EBHistory.trimInfo();
      if (tr && tr.dropped) hLine += ' · ужата (отброшено ' + tr.dropped + ')';
    }
  } catch (x) {}
  lines.push(hLine);
  /* Занятость квоты и неудачные записи (v228, грабль 53): читаем ключи
   * сами — при полной квоте чтение работает, падает только запись. */
  try {
    var su = storageUsage();
    if (su) {
      lines.push('Хранилище: ' + su.kb + ' КБ из ' + su.limit + ' · ' +
        (su.kb >= su.limit ? 'ПЕРЕПОЛНЕН' : 'норма'));
      /* v279: список файлов localStorage с размерами (крупные сверху).
       * v280: построчно — каждый файл отдельной строкой. */
      if (su.items && su.items.length) {
        lines.push('Файлы (' + su.items.length + '):');
        for (var fi = 0; fi < su.items.length; fi++) {
          lines.push('  ' + shortLsKey(su.items[fi].k) + ' — ' + fmtBytes(su.items[fi].bytes));
        }
      }
    }
  } catch (x) {}
  try {
    var we = lastWriteErr();
    lines.push(we
      ? 'Запись хранилища: не удалась ' + fmtDT(we.t) + ' (' + we.who +
        (we.name ? ', ' + we.name : '') + ')'
      : 'Запись хранилища: за сессию без ошибок');
  } catch (x) {}
  lines.push('Сеть: ' + connLine());
  lines.push('Устройство: ' + deviceLine() + ' · id ' + journalDeviceId());
  lines.push('Repo: ' + (state ? state.settings.repo : '?'));
  /* Срок токена (v144): та же шкала, что в статусе, но с точной датой. */
  var keyLine = 'Ключ: ' + (state && state.settings.token ? 'введён' : 'выключен (нет ключа)');
  try {
    if (state && state.settings.token && state.settings.tokenExp) {
      var exp = C.L.normTokenExp(state.settings.tokenExp);
      if (exp) {
        var dleft = C.L.tokenDaysLeft(exp, Date.now());
        keyLine += dleft < 0 ? ' — срок вышел ' + exp + '!'
          : ' — до ' + exp + ' (осталось ' + dleft + ' дн.)';
      }
    }
  } catch (x) {}
  lines.push(keyLine);
  /* При ошибке отправки дописываем, что локальный журнал цел: иначе
   * «log-error» читается как потеря диагностики. */
  var pubNote = pubStatus.indexOf('log-error') === 0 ? ' (локальный журнал цел)' : '';
  lines.push('Публикация журнала: ' +
    (pubAt ? fmtDT(pubAt) + ' · ' + pubStatus + pubNote : 'ещё не было'));
  lines.push('Локальная копия: ' + backupLabel(C.fmtWhen));
  lines.push('Постоянная копия: ' + pinLabel(C.fmtWhen));
  /* Планирование (фаза 3, FR-101): цель, счётчики (считаны выше вместе
   * со строкой «Задач», v249) и последнее срабатывание (макс planFired;
   * план живёт и после удаления дочки). */
  try {
    if (state && state.settings && state.tasks) {
      var tgId = String(state.settings.planTargetId || '');
      var tg = tgId ? C.L.getTask(state.tasks, tgId) : null;
      var tgLabel = !tgId ? '(не выбрана)'
        : (!tg || tg.deleted) ? '(удалена)'
        : C.L.isPlanned(tg) ? '(сделана планом)'
        : tg.status === 'done' ? (tg.title || '(без названия)') + ' ✓'
        : (tg.title || '(без названия)');
      lines.push('Планирование: цель ' + tgLabel + ', планов ' + plN +
        ', ждут ' + plW + ', сработало ' + plF);
      lines.push('Последнее срабатывание: ' + (lastF ? fmtDT(lastF) : 'нет'));
    }
  } catch (x) {}
  /* Памятные даты (FR-113, T-ANNIV-06): позиция по FR-53 — после блока
   * планирования, до «Целостности». Нули не опускаются (правило FR-113,
   * как в футере): строка пушится всегда. Счётчики считаны выше. */
  lines.push('Памятные даты: записей ' + memN + ', ждут ' + memW +
    ', сработало ' + memF + ', подарков ' + memG);
  /* Целостность (FR-105, v247): последняя тревога/проверка из памяти
   * сессии (без localStorage — грабля 53). */
  try {
    if (typeof window !== 'undefined' && window.EBIntegrity && window.EBIntegrity.info) {
      lines.push('Целостность: ' + window.EBIntegrity.info());
    }
  } catch (x) {}
  var lastAction = C.getLastAction();
  if (lastAction) lines.push('Последнее действие: ' + lastAction);
  /* Только непойманные JS-ошибки (window.onerror); ошибки синка живут
   * в «Ошибка синка» и журнале ниже — поэтому «Ошибок JS: нет» не спорит
   * с журналом. */
  var b = C.getBoot();
  lines.push(b.error ? b.error + ' ' + b.stack : 'Ошибок JS: нет');
  /* Телеметрия позиции (v270, временная): кольцо из render.js —
   * события вьюпорта, запись и возврат позиции при закрытии клавиатуры.
   * Кольцо сбрасывается при фокусе на строке; последние 20 записей
   * с дельтами мс от первой (v283: временно 20 — проба readOnly). */
  try {
    var ep = JSON.parse(localStorage.getItem('external-brain-editpos-v1') || '[]');
    if (Array.isArray(ep) && ep.length) {
      var t0ep = ep[0].at || 0;
      var epp = [];
      var epFrom = Math.max(0, ep.length - 20);
      for (var epi = epFrom; epi < ep.length; epi++) {
        epp.push('+' + Math.max(0, ((ep[epi].at || 0) - t0ep)) + ' ' + ep[epi].s);
      }
      lines.push('Позиция: ' + epp.join(' · '));
    }
  } catch (x) {}
  if (syncLog.length) {
    lines.push('Журнал:');
    var from = Math.max(0, syncLog.length - 12);
    for (var k = from; k < syncLog.length; k++) {
      lines.push('  ' + fmtDT(syncLog[k].t) + ' [sync] ' + syncLog[k].text);
    }
  }
  return diagSwInfo().then(function (sw) {
    lines.splice(1, 0, 'Обновление: SW ' + sw);
    return lines.join('\n');
  });
}

function init(ctx) {
  C = ctx;
  /* Выпил временной телеметрии (v186 — метки, v211 — дотяжки шапки,
   * v230 — поле плана, v246 — посадка drag): мёртвые ключи чистим сами,
   * иначе лежат в localStorage вечно. */
  try {
    localStorage.removeItem('external-brain-chipfit-v1');
    localStorage.removeItem('external-brain-chipblur-v1');
    localStorage.removeItem('external-brain-headlift-v1');
    localStorage.removeItem('external-brain-planprobe-v1');
    localStorage.removeItem('external-brain-landprobe-v1');
  } catch (x) {}
  ctx.on('diagBtn', 'click', function () {
    diagText().then(function (txt) {
      ctx.showInfo('Диагностика', txt, txt);
    });
  });
  /* Кнопка ⓘ в шапке плана — та же диагностика (модалка поверх страницы). */
  ctx.on('planDiagBtn', 'click', function () {
    diagText().then(function (txt) {
      ctx.showInfo('Диагностика', txt, txt);
    });
  });
  /* Кнопка «ⓘ Диагностика» в меню ⚙ страницы памятных дат (v258,
   * была отдельной ⓘ в панели FR-106) — та же диагностика. */
  ctx.on('memorialDiagBtn', 'click', function () {
    var mm = el('memorialMenu');
    if (mm) mm.classList.remove('open');
    diagText().then(function (txt) {
      ctx.showInfo('Диагностика', txt, txt);
    });
  });
}

var api = {
  init: init,
  push: push,
  save: save,
  load: load,
  maybePublishJournal: maybePublishJournal,
  diagText: diagText,
  journalDeviceId: journalDeviceId,
  /* v230: бюджет стека истории — доля от этого лимита (история живёт
   * в том же localStorage). */
  lsLimitKb: lsLimitKb
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.EBDiag = api;
}
})();
