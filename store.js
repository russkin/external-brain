/* store.js — локальное хранилище: IndexedDB с fallback на localStorage.
 * Ключ: 'external-brain-v1' -> { tasks, settings, updatedAt }.
 */
'use strict';

(function () {
  var LS_KEY = 'external-brain-v1';
  var BACKUP_KEY = 'external-brain-backup-v1';
  /* Постоянная («вечная») копия: не двигается автоматически — создаётся
   * кнопкой «Сделать постоянную копию» или автоматически при смене версии
   * приложения (первый запуск новой версии, PINVER_KEY хранит увиденную
   * версию). Авто-пин никогда не перетирает существующую копию.
   * В копии — только задачи (без настроек и токена). */
  var PIN_KEY = 'external-brain-pin-v1';
  var PINVER_KEY = 'external-brain-pin-ver-v1';
  var DB_NAME = 'external-brain';
  var STORE = 'state';

  /* Локальная копия состояния («state.json в браузере»): перед каждой
   * записью в основное хранилище предыдущее сохранённое состояние уходит
   * в localStorage под BACKUP_KEY — копия всегда «на шаг позади» и
   * переживает сбой синка/очистку задач. restoreBackup() помечает, что
   * следующая запись НЕ должна перетирать копию — иначе сам акт
   * восстановления затёр бы хорошую копию текущим состоянием. */
  var lastPersisted = null;
  var skipBackupOnce = false;

  /* Последняя неудачная запись localStorage (v228, грабль 53): память
   * сессии { t, who, name } — при полной квоте setItem падает молча,
   * без флага в диагностике «Локальная копия замерла» — единственный
   * симптом. Показывает src/diag.js (строка «Запись хранилища:»). */
  var writeErr = null;
  function noteWriteErr(who, e) {
    writeErr = { t: Date.now(), who: who, name: (e && e.name) || '' };
  }

  function snap(s) {
    try { return JSON.parse(JSON.stringify(s)); } catch (e) { return null; }
  }
  function backupWrite(prev) {
    try {
      localStorage.setItem(BACKUP_KEY, JSON.stringify({ savedAt: Date.now(), state: prev }));
    } catch (e) { noteWriteErr('backupWrite', e); }
  }
  function backupRead() {
    try {
      var raw = localStorage.getItem(BACKUP_KEY);
      var o = raw ? JSON.parse(raw) : null;
      return (o && o.state && typeof o.state === 'object') ? o : null;
    } catch (e) { return null; }
  }

  function pinRead() {
    try {
      var raw = localStorage.getItem(PIN_KEY);
      var o = raw ? JSON.parse(raw) : null;
      return (o && o.state && typeof o.state === 'object') ? o : null;
    } catch (e) { return null; }
  }
  function pinWrite(state, by, ver) {
    /* В копию уходят ТОЛЬКО данные (задачи + памятные даты, FR-107/D3):
     * настройки и токен здесь не хранятся — восстановлению подлежат
     * массивы, второй копии ключа быть не должно. */
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify({
        savedAt: Date.now(), by: by || 'manual', version: ver || '',
        state: { tasks: (state && Array.isArray(state.tasks)) ? state.tasks : [],
          memorials: (state && Array.isArray(state.memorials)) ? state.memorials : [] }
      }));
      return true;
    } catch (e) { return false; }
  }

  function lsRead() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function lsWrite(state) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      noteWriteErr('lsWrite', e);
      return false;
    }
  }

  /* Самопроверка памяти: пишет и читает тестовый ключ. */
  function lsWorks() {
    try {
      var k = LS_KEY + '-probe';
      localStorage.setItem(k, '1');
      var ok = localStorage.getItem(k) === '1';
      localStorage.removeItem(k);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) return reject(new Error('no-indexeddb'));
      try {
        var req = window.indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () {
          req.result.createObjectStore(STORE);
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('idb-open')); };
      } catch (e) {
        reject(e);
      }
    });
  }

  function idbGet(db) {
    return new Promise(function (resolve, reject) {
      try {
        var tx = db.transaction(STORE, 'readonly');
        var rq = tx.objectStore(STORE).get(LS_KEY);
        rq.onsuccess = function () { resolve(rq.result || null); };
        rq.onerror = function () { reject(rq.error); };
      } catch (e) {
        reject(e);
      }
    });
  }

  function idbSet(db, state) {
    return new Promise(function (resolve, reject) {
      try {
        var tx = db.transaction(STORE, 'readwrite');
        var rq = tx.objectStore(STORE).put(state, LS_KEY);
        rq.onsuccess = function () { resolve(); };
        rq.onerror = function () { reject(rq.error); };
      } catch (e) {
        reject(e);
      }
    });
  }

  var dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = idbOpen().catch(function () { return null; });
    }
    return dbPromise;
  }

  function defaultState() {
    return {
      tasks: window.EBLogic.blankTasks(),
      memorials: [],
      settings: { repo: 'russkin/external-brain', token: '' },
      updatedAt: Date.now()
    };
  }

  function sanitize(state) {
    if (!state || typeof state !== 'object') return defaultState();
    if (!Array.isArray(state.tasks)) {
      state.tasks = window.EBLogic.blankTasks();
    } else {
      state.tasks = window.EBLogic.normalizeTasks(state.tasks);
    }
    /* Памятные даты (FR-107): отдельный массив; старый файл без ключа
     * или мусор → []. Нормализация — как у задач (merge чистые данные). */
    if (!Array.isArray(state.memorials)) {
      state.memorials = [];
    } else {
      state.memorials = window.EBLogic.normalizeMemorials(state.memorials);
    }
    if (!state.settings) state.settings = { repo: 'russkin/external-brain', token: '' };
    if (!state.settings.repo) state.settings.repo = 'russkin/external-brain';
    if (state.settings.token == null) state.settings.token = '';
    /* Срок токена — необязательное поле 'ДД.ММ.ГГГГ' (v144–v145): битое чистим,
     * иначе кривая дата вечно пугала бы предупреждениями. */
    if (window.EBLogic && window.EBLogic.normTokenExp) {
      state.settings.tokenExp = window.EBLogic.normTokenExp(state.settings.tokenExp);
    } else if (state.settings.tokenExp == null) {
      state.settings.tokenExp = '';
    }
    /* Планирование, ФАЗА 0 (FR-100/FR-97): целевая задача — только локально
     * (в синк не едет), строка ≤64, дефолт ''; час срабатывания 0..23,
     * битый → 5. */
    var pt = state.settings.planTargetId;
    state.settings.planTargetId = (typeof pt === 'string') ? pt.slice(0, 64) : '';
    if (window.EBLogic && window.EBLogic.normFireHour) {
      state.settings.planFireHour = window.EBLogic.normFireHour(state.settings.planFireHour);
    } else {
      var ph = parseInt(state.settings.planFireHour, 10);
      state.settings.planFireHour = (ph >= 0 && ph <= 23) ? ph : 5;
    }
    if (!state.updatedAt) state.updatedAt = Date.now();
    /* Миграция v220: еженедельные повторы без weekday — вычислить из planDate. */
    if (Array.isArray(state.tasks) && window.EBLogic && window.EBLogic.computeWeekday) {
      for (var i = 0; i < state.tasks.length; i++) {
        var t = state.tasks[i];
        if (t && t.repeatUnit === 'week' && (t.repeatWeekday == null || t.repeatWeekday < 0)) {
          t.repeatWeekday = window.EBLogic.computeWeekday(t.planDate);
        }
      }
    }
    return state;
  }

  window.EBStore = {
    load: function () {
      function track(s) { lastPersisted = snap(s); return s; }
      return db().then(function (d) {
        if (!d) return track(sanitize(lsRead()));
        return idbGet(d).then(function (s) {
          return track(sanitize(s || lsRead()));
        }).catch(function () {
          return track(sanitize(lsRead()));
        });
      });
    },
    save: function (state) {
      if (skipBackupOnce) skipBackupOnce = false;
      else if (lastPersisted) backupWrite(lastPersisted);
      state.updatedAt = Date.now();
      var ok = lsWrite(state);
      if (ok) lastPersisted = snap(state);
      return db().then(function (d) {
        if (!d) return ok && lsWorks();
        return idbSet(d, state).then(function () {
          lastPersisted = snap(state);
          return true;
        }).catch(function () { return ok; });
      });
    },
    /* { savedAt, state } — копия для диагностики, или null. */
    backupInfo: function () { return backupRead(); },
    /* Последняя неудачная запись (v228): { t, who, name } или null —
     * для строки «Запись хранилища:» в диагностике. */
    writeErr: function () { return writeErr; },
    /* Копия состояния для восстановления + защита от перетирания
     * самой копии при последующем сохранении. null — копии нет. */
    restoreBackup: function () {
      var b = backupRead();
      if (!b) return null;
      skipBackupOnce = true;
      return b.state;
    },
    /* Постоянная копия: { savedAt, by, version, state } или null. */
    pinInfo: function () { return pinRead(); },
    /* Кнопка «Сделать постоянную копию» — только вручную перезаписывается. */
    savePinNow: function (state, ver) {
      return state ? pinWrite(state, 'manual', ver || '') : false;
    },
    /* Первый запуск новой версии приложения: запомнить версию и, если
     * постоянной копии ещё нет, сохранить текущее состояние (авто-пин
     * «перед обновлением» — данные на момент первого запуска новой версии
     * не меняются обновлением). Свежая установка (версии ещё не было)
     * пин не создаёт — только запоминает версию. */
    pinOnVersion: function (ver) {
      try {
        if (!ver) return false;
        var last = null;
        try { last = localStorage.getItem(PINVER_KEY); } catch (e) {}
        if (last === ver) return false;
        try { localStorage.setItem(PINVER_KEY, ver); } catch (e) {}
        if (last == null) return false;              // первый запуск — не обновление
        if (pinRead() || !lastPersisted) return false;
        return pinWrite(lastPersisted, 'auto', ver);
      } catch (e) { return false; }
    },
    /* Копия состояния из постоянной точки + защита от перетирания
     * скользящей копии. null — постоянной копии нет. */
    restorePin: function () {
      var p = pinRead();
      if (!p) return null;
      skipBackupOnce = true;
      return p.state;
    }
  };
})();
