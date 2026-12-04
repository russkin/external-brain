/* triggers.js — триггеры и движок синка: single-flight (летит один, повтор
 * ждёт очереди), debounce 2 сек, фоновый опрос 60 сек, возврат на вкладку
 * (visibilitychange + focus + pageshow, троттл 15 сек), появление сети,
 * светофор и сеть ⇅ в шапке, проверка новой версии мимо кэша SW.
 * Вынесено из app.js (рефакторинг, этап 5): код перенесён как есть.
 * В app.js остались тонкие алиасы (doSync/scheduleSync/renderNet/getSyncInfo),
 * чтобы вызовы в save/renderStatus и контексте настроек не трогать.
 * Своё состояние (флаги, статус, метки времени синка) живёт здесь;
 * журнал и публикация — src/diag.js (этап 2), сюда пишем через него.
 * UMD: браузер (window.EBTriggers) + Node (module.exports) для тестов.
 *
 * Контекст ctx: on, getState, render, renderStatus, askConfirm, getVersion —
 *   стабильные ссылки; изменяемое (state) только через getState();
 *   planCheck — будильник срабатывания планов (ФАЗА 2): зовётся на
 *   возврате на вкладку, по сети и на тике 60 сек (сама проверка —
 *   в app.js, она схлопывает повторы сама).
 */
(function () {
'use strict';

function el(id) { return document.getElementById(id); }

var C = null;
/* Будильник срабатывания планов (ФАЗА 2, FR-97) — тонкая ссылка из app.js. */
var planCheck = null;

/* --- single-flight синк: летит один, повтор ждёт очереди --- */
var syncFlying = false;
var syncQueued = false;
var syncFails = 0;
var syncTimer = null;

/* Статус и метки времени последнего синка (диагностика читает через
 * getSync; время успеха/ошибки переживает перезагрузку через журнал
 * модуля diag — restoreLog раскладывает его по переменным). */
var syncStatus = '';
var lastSyncAt = 0;
var lastErrAt = 0;
var lastErrMsg = '';

function getSync() {
  return { status: syncStatus, at: lastSyncAt, errAt: lastErrAt, err: lastErrMsg };
}

function restoreLog(jt) {
  jt = jt || {};
  lastSyncAt = jt.at || 0;
  lastErrAt = jt.errAt || 0;
  lastErrMsg = jt.err || '';
}

function scheduleSync() {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(function () { doSync(); }, 2000);
}

/* 401 от GitHub — почти всегда истёкший или отозванный токен: дописываем
 * человеческую расшифровку, иначе виден только код ошибки. */
function errHint(msg) {
  var m = String(msg || 'ошибка');
  if (/github-\S*\s401/.test(m)) {
    m += ' — похоже, токен истёк или отозван (открой меню, пункт с ключом)';
  }
  return m.slice(0, 160);
}

/* Разовое предупреждение о сроке токена (v144): уровень 2 (3 дня и меньше,
 * включая истёкший) — окном, не чаще раза в сутки (иначе задолбает при
 * каждом возврате на вкладку). Уровень 1 (7 дней) — только строкой
 * в статусе/диагностике, без окна. */
var TOKENWARN_KEY = 'external-brain-tokenwarn-v1';
function tokenWarnDay() {
  var d = new Date();
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}
function tokenWarnedToday() {
  try {
    var raw = localStorage.getItem(TOKENWARN_KEY);
    if (!raw) return false;
    var o = JSON.parse(raw);
    return !!(o && o.day === tokenWarnDay());
  } catch (x) { return false; }
}
function tokenWarnMark() {
  try {
    localStorage.setItem(TOKENWARN_KEY, JSON.stringify({ day: tokenWarnDay() }));
  } catch (x) {}
}
function maybeWarnTokenExp() {
  try {
    if (!C || typeof C.askConfirm !== 'function') return;
    var EB = (typeof window !== 'undefined') ? window.EBLogic : null;
    if (!EB || !EB.normTokenExp) return;
    var state = C.getState();
    var st = state && state.settings;
    if (!st || !st.token) return;
    var exp = EB.normTokenExp(st.tokenExp);
    if (!exp || EB.tokenWarnLevel(exp, Date.now()) < 2) return;
    if (tokenWarnedToday()) return;
    tokenWarnMark();
    var left = EB.tokenDaysLeft(exp, Date.now());
    var txt = left < 0
      ? 'Срок токена вышел (' + exp + '). Синк встал — список живёт только в этом телефоне. Открой меню, пункт с ключом, и введи новый токен.'
      : 'До конца срока токена осталось ' + left + ' дн. (' + exp + '). Без нового токена синк встанет — список останется только в этом телефоне. Продлить сейчас? (пункт с ключом в меню)';
    C.askConfirm(txt).then(function () {});
  } catch (x) {}
}

function doSync(force) {
  var state = C ? C.getState() : null;
  if (!state || !state.settings.token) {
    syncStatus = 'выключен (нет ключа)';
    C.renderStatus();
    return Promise.resolve('no-token');
  }
  /* Фокус в поле задачи — авто-синк откладываем (v194): pulled/merged
   * перестраивает список (C.render) и гасит клавиатуру прямо посреди
   * набора. Ручной (кнопка/светофор, force) идёт всегда — тап по ним
   * сам снимает фокус первым. Отложенное добираем на focusout. */
  if (!force && isTypingNow()) {
    focusDeferred = true;
    return Promise.resolve('deferred');
  }
  if (syncFlying) { syncQueued = true; return Promise.resolve('queued'); }
  syncFlying = true;
  setLight('yellow', true);
  /* Целостность (FR-105): слепок до pull, сравнение после — изменения
   * легальны только по LWW (remote.ts > localBefore.ts), исчезновение
   * id — всегда тревога. endSync сам читает res._remote/_localBefore. */
  if (typeof window !== 'undefined' && window.EBIntegrity) {
    window.EBIntegrity.begin('sync');
  }
  function endIntegrity(res) {
    if (typeof window !== 'undefined' && window.EBIntegrity) {
      window.EBIntegrity.endSync(res || null);
    }
  }
  return window.EBSync.syncNow(state).then(function (res) {
    syncFlying = false;
    endIntegrity(res);
    syncStatus = res.status;
    if (res.status === 'error') {
      lastErrAt = Date.now();
      lastErrMsg = errHint(res.error);
      window.EBDiag.push('ошибка синка: ' + lastErrMsg);
      window.EBDiag.save({ at: lastSyncAt, errAt: lastErrAt, err: lastErrMsg });
      setLight('red', false);
      syncFails += 1;
      if (syncFails <= 5) {
        setTimeout(function () { doSync(); }, 2000);
      }
      /* Обрыв сети (без github-) публиковать бессмысленно — сети нет
       * и для самой публикации (как в purchases). */
      if (/github-/.test(lastErrMsg)) window.EBDiag.maybePublishJournal();
    } else {
      syncFails = 0;
      lastSyncAt = Date.now();
      lastErrMsg = '';
      lastErrAt = 0;
      window.EBDiag.push('синк: ' + res.status);
      window.EBDiag.save({ at: lastSyncAt, errAt: lastErrAt, err: lastErrMsg });
      setLight(res.status === 'in-sync' ? 'green' : 'green', false);
      if (res.status === 'pulled' || res.status === 'merged') {
        var st = C.getState();
        if (st) {
          st.updatedAt = Date.now();
          window.EBStore.save(st);
        }
        /* v231 (вариант А): во время перетаскивания список не пересобираем —
         * renderLines делает box.innerHTML='' и отвязывает строки, замороженные
         * в каркасе жеста: finish падал NotFoundError'ем на insertBefore,
         * посадка не сохранялась («задача отскакивает назад»). Догон — сам
         * finish рендерит в конце жеста. */
        if (!(C.isDragActive && C.isDragActive())) C.render();
      }
    }
    if (syncQueued) { syncQueued = false; doSync(); }
    else if (!force) { /* ждём следующий триггер */ }
    C.renderStatus();
    return res.status;
  }).catch(function (e) {
    syncFlying = false;
    endIntegrity(null);
    syncStatus = 'error: ' + String(e && e.message || e).slice(0, 120);
    lastErrAt = Date.now();
    lastErrMsg = errHint(e && e.message || e);
    window.EBDiag.push('ошибка синка: ' + lastErrMsg);
    window.EBDiag.save({ at: lastSyncAt, errAt: lastErrAt, err: lastErrMsg });
    setLight('red', false);
    if (/github-/.test(lastErrMsg)) window.EBDiag.maybePublishJournal();
    C.renderStatus();
    return 'error';
  });
}

function setLight(color, blink) {
  /* Три светофора (v235 + v258): шапка списка, страница планирования
   * (#planSyncLight рядом с ←) и страница памятных дат (#memorialSyncLight
   * в верхнем ряду). Статус у них общий. */
  var nodes = [el('syncLight'), el('planSyncLight'), el('memorialSyncLight')]
    .filter(function (n) { return n; });
  if (!nodes.length) return;
  /* Цвета светофора — обычные яркие (игры с яркостью v121/v127
   * отменены: приглушённые на мелком квадратике читались как чёрные). */
  var map = { green: '#4caf50', yellow: '#ffc107', red: '#f44336', gray: '#bbb' };
  var bg = map[color] || map.gray;
  /* Знаки — оба поверх квадратика (отдельного слева нет): «!» внутри,
   * цвет различает ошибки — белый при конфликте 409/422, жёлтый при
   * любой другой ошибке синка. Тап — принудительный синк. */
  var err = (syncStatus || '') + ' ' + (lastErrMsg || '');
  var alert = color === 'red' && /github-put (409|422)/.test(err);
  var warn = color === 'red';
  var title;
  if (color === 'yellow') title = 'Идёт синхронизация…';
  else if (alert) title = 'Конфликт записи (409/422). Нажми — принудительный синк.';
  else if (color === 'red') title = (syncStatus || 'Ошибка синка') + '. Нажми — попробовать снова.';
  else if (color === 'green') title = 'Синк: ' + (syncStatus || 'выполнено') + '. Нажми — синхронизировать.';
  else {
    var st = C ? C.getState() : null;
    title = st && st.settings.token
      ? 'Синк ещё не запускался. Нажми — синхронизировать.'
      : 'Синк выключен (нет ключа).';
  }
  nodes.forEach(function (n) {
    n.style.background = bg;
    if (blink) n.classList.add('blink');
    else n.classList.remove('blink');
    n.classList.toggle('alert', alert);
    if (warn) {
      n.textContent = '!';
      n.style.color = alert ? '#fff' : '#ffb300';
    } else {
      n.textContent = '';
      n.style.color = '';
    }
    n.title = title;
  });
}

/* Шапка ⇅: цвет — online/offline, подпись — скорость (downlink → МБ/с,
 * отдаёт не каждый браузер, на iPhone пусто). */
function renderNet() {
  var net = el('netStatus');
  if (net) {
    net.textContent = '⇅';
    net.style.color = navigator.onLine ? '#2e9e44' : '#bbb';
    net.title = navigator.onLine ? 'Есть сеть' : 'Нет сети';
  }
  var speed = '';
  try {
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn && conn.downlink > 0) {
      speed = String(Math.round(conn.downlink / 8 * 100) / 100).replace('.', ',') + ' МБ/с';
    }
  } catch (e) { speed = ''; }
  var nt = el('netType');
  if (nt) nt.textContent = (navigator.onLine && speed) ? speed : '';
}

/* --- Проверка новой версии: качает app.js мимо кэша SW --- */
var lastCheck = 0;
function checkUpdate() {
  var now = Date.now();
  if (now - lastCheck < 5 * 60 * 1000) return;
  lastCheck = now;
  fetch('./app.js?nocache=' + now).then(function (r) {
    if (!r.ok) return null;
    return r.text();
  }).then(function (txt) {
    if (!txt) return;
    var m = txt.match(/APP_VERSION\s*=\s*'([^']+)'/);
    if (m && m[1] !== C.getVersion()) {
      C.askConfirm('Вышла новая версия (' + m[1] + ') — обновить?').then(function (ok) {
        if (!ok) return;
        if ('caches' in window) {
          caches.keys().then(function (keys) {
            return Promise.all(keys.map(function (k) { return caches.delete(k); }));
          }).then(function () { location.reload(); });
        } else location.reload();
      });
    }
  }).catch(function () {});
}

function pokeSwUpdate() {
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.getRegistration) {
      navigator.serviceWorker.getRegistration().then(function (reg) {
        if (reg && reg.update) reg.update();
      }).catch(function () {});
    }
  } catch (e) {}
}

/* Курсор в поле задачи (.tinput живёт в перестраиваемых строках):
 * рендер по итогам синка его уничтожит вместе с клавиатурой. */
function isTypingNow() {
  try {
    var ae = document.activeElement;
    return !!(ae && ae.classList && ae.classList.contains('tinput'));
  } catch (x) { return false; }
}

/* Отложенный фокусом авто-синк: добираем после потери фокуса, с паузой
 * 300мс — тап, снявший фокус (флаг/свайп-кнопка), должен долететь
 * до старого DOM раньше перестроения. */
var focusDeferred = false;
function flushFocusDeferred() {
  if (!focusDeferred) return;
  focusDeferred = false;
  try {
    setTimeout(function () { doSync(); }, 300);
  } catch (x) {}
}

function setupPolling() {
  setInterval(function () {
    var state = C ? C.getState() : null;
    if (planCheck) planCheck();
    if (!document.hidden && navigator.onLine && state && state.settings.token) doSync();
  }, 60000);
}

/* Первый запуск после загрузки состояния (boot): светофор, статус без
 * ключа, первый синк, проверка версии, фоновый опрос. */
function onReady() {
  var state = C ? C.getState() : null;
  setLight('gray', false);
  syncStatus = (state && state.settings.token) ? '' : 'выключен (нет ключа)';
  doSync();
  checkUpdate();
  maybeWarnTokenExp();
  setupPolling();
}

function init(ctx) {
  C = ctx;
  planCheck = (ctx && typeof ctx.planCheck === 'function') ? ctx.planCheck : null;
  ctx.on('syncNowBtn', 'click', function () { doSync(true); });
  /* Тап по светофору — принудительный синк (как в purchases).
   * v235: второй светофор на странице планирования — тот же тап. */
  ctx.on('syncLight', 'click', function () { doSync(true); });
  ctx.on('planSyncLight', 'click', function () { doSync(true); });
  ctx.on('memorialSyncLight', 'click', function () { doSync(true); });

  /* Возврат на вкладку: три события (visibilitychange + focus + pageshow),
   * иначе bfcache/focus без visibility оставляет старое. */
  var lastFg = 0;
  function onForeground() {
    /* Планы — ДО троттла (ФАЗА 2): проверка дешёвая и схлопывается
     * сама (schedulePlanCheck), а срабатывать может и между синками. */
    if (planCheck) planCheck();
    var now = Date.now();
    if (now - lastFg < 15000) return;
    lastFg = now;
    pokeSwUpdate();
    checkUpdate();
    maybeWarnTokenExp();
    doSync();
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) onForeground();
  });
  window.addEventListener('focus', onForeground);
  window.addEventListener('pageshow', onForeground);
  window.addEventListener('online', function () {
    if (planCheck) planCheck();
    renderNet();
    doSync();
  });
  window.addEventListener('offline', renderNet);
  /* Потеря фокуса полем задачи — добираем отложенный авто-синк. */
  document.addEventListener('focusout', function (e) {
    try {
      var t = e && e.target;
      if (t && t.classList && t.classList.contains('tinput')) flushFocusDeferred();
    } catch (x) {}
  });
  if (navigator.connection && navigator.connection.addEventListener) {
    navigator.connection.addEventListener('change', renderNet);
  }
}

var api = {
  init: init,
  doSync: doSync,
  scheduleSync: scheduleSync,
  setLight: setLight,
  renderNet: renderNet,
  checkUpdate: checkUpdate,
  pokeSwUpdate: pokeSwUpdate,
  setupPolling: setupPolling,
  onReady: onReady,
  getSync: getSync,
  restoreLog: restoreLog
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.EBTriggers = api;
}
})();
