/* app.js — интерфейс «Внешнего мозга»: список дел по аналогии с Google Keep
 * (строки, выполнение, время) + свои фичи: поиск, заливка и многократный
 * отступ вложенных, сворачивание/разворачивание, история, копии, инструкция. */
'use strict';

(function () {
  var APP_VERSION = 'v288';
  var INDENT_STEP = 28;
  var LINES_GAP = 8;
  var COLLAPSED_KEY = 'external-brain-collapsed-v1';
  var DONE_HIDDEN_KEY = 'external-brain-done-hidden-v1';
  /* Черновик поля создания плана (ФАЗА 1, FR-95): автосохранённый текст
   * #planInput, не задача. Ключ — planfield-v1 (поле, не страница: словом
   * «черновик» называли выпиленное поле ввода). */
  var PLANFIELD_KEY = 'external-brain-planfield-v1';
  var L = window.EBLogic;
  var state = null;
  var lastAction = '';
  var bootError = '';
  var bootStack = '';

  function el(id) { return document.getElementById(id); }

  /* Подписка, стойкая к рассинхрону кэшей: если index.html старый, а app.js новый,
   * элемента может не быть — пропускаем подписку, а не роняем всё приложение. */
  function on(id, ev, fn) {
    var n = el(id);
    if (n) n.addEventListener(ev, fn);
    return n;
  }

  window.addEventListener('error', function (e) {
    var msg = (e && e.message) ? e.message : String(e);
    var stack = '';
    try {
      if (e && e.error && e.error.stack) stack = String(e.error.stack);
    } catch (x) { stack = ''; }
    if (!stack) stack = 'at ' + ((e && e.filename) ? e.filename : '?') + ':' + ((e && e.lineno) ? e.lineno : '?');
    bootError = 'ОШИБКА: ' + msg;
    bootStack = stack.slice(0, 1500);
    try { renderStatus(); } catch (err) {
      var s = document.getElementById('status');
      if (s) s.textContent = bootError;
      var ps = document.getElementById('planStatus');
      if (ps) ps.textContent = bootError;
      var ms = document.getElementById('memorialStatus');
      if (ms) ms.textContent = bootError;
    }
  });

  /* Своя модалка: prompt/confirm на iOS Chrome вне user-activation блокируются. */
  function askText(title, initial, showClear) {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), clear = el('modalClear'), cancel = el('modalCancel');
      if (!back || !input || !ok || !cancel) { resolve(null); return; }
      text.textContent = title;
      input.style.display = '';
      input.value = initial || '';
      var clearBtn = el('modalClear');
      if (clearBtn) clearBtn.style.display = showClear ? '' : 'none';
      back.classList.add('open');
      setTimeout(function () { try { input.focus(); } catch (e) {} }, 50);
      function done(v) {
        back.classList.remove('open');
        ok.onclick = null; cancel.onclick = null;
        if (clearBtn) clearBtn.onclick = null;
        resolve(v);
      }
      ok.onclick = function () { done(input.value); };
      if (clearBtn) clearBtn.onclick = function () { done(''); };
      cancel.onclick = function () { done(null); };
    });
  }

  function askConfirm(title) {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
      if (!back || !ok || !cancel) { resolve(false); return; }
      text.textContent = title;
      if (input) input.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      back.classList.add('open');
      function done(v) {
        back.classList.remove('open');
        ok.onclick = null; cancel.onclick = null;
        resolve(v);
      }
      ok.onclick = function () { done(true); };
      cancel.onclick = function () { done(false); };
    });
  }

  /* Информационное окно (v172): только текст и одна кнопка OK — без
   * поля ввода (незачем фокус и клавиатура) и без Отмены (выбора нет).
   * Скрытую Отмену возвращаем при закрытии, иначе следующий askConfirm
   * останется без неё. */
  function askInfo(title) {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
      if (!back || !ok) { resolve(null); return; }
      text.textContent = title;
      if (input) input.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      if (cancel) cancel.style.display = 'none';
      back.classList.add('open');
      function done() {
        back.classList.remove('open');
        ok.onclick = null;
        if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
        resolve(null);
      }
      ok.onclick = done;
      if (cancel) cancel.onclick = done;
    });
  }

  /* --- Время задачи (estMin, минуты): свайп вправо (тап по метке убран) --- */
  var durTot = 0;
  var durSum = true;
  function durRender() {
    var h = el('durHv'), m = el('durMv');
    if (h) h.textContent = String(Math.floor(durTot / 60));
    if (m) m.textContent = String(durTot % 60);
  }

  /* Модалка со стрелками: часы ±60, минуты ±5 (итог — общие минуты,
   * перенос разряда автоматический). OK — {минуты, флаг суммы}, «Убрать» —
   * {0, флаг}, Отмена — null. У родителя виден флаг «Суммировать
   * из вложенных»: снят — метка своя вручную (lineEstMin). Статичные
   * кнопки стрелок подписаны в wire() через wireDurBtn(). */
  function wireDurBtn(id, fn) {
    var n = el(id);
    if (!n) return;
    var armed = false;
    n.addEventListener('pointerdown', function () { armed = true; });
    function go() {
      if (!armed) return;
      armed = false;
      fn();
    }
    n.addEventListener('pointerup', go);
    n.addEventListener('pointercancel', function () { armed = false; });
    n.addEventListener('click', go);
  }
  function askDuration(initialMin, showSum, initialSum) {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
      var ctl = el('durCtl');
      var sumRow = el('durSumRow'), sumBox = el('durSum');
      if (!back || !ok || !cancel || !ctl) { resolve(null); return; }
      text.textContent = 'Сколько времени займёт?';
      if (input) input.style.display = 'none';
      durTot = Math.max(0, Math.min(59999, parseInt(initialMin, 10) || 0));
      durSum = !!initialSum;
      durRender();
      if (sumRow) sumRow.style.display = showSum ? '' : 'none';
      if (sumBox) {
        sumBox.checked = durSum;
        sumBox.onchange = function () { durSum = !!sumBox.checked; };
      }
      ctl.style.display = 'flex';
      if (clearBtn) { clearBtn.textContent = 'Убрать'; clearBtn.style.display = ''; }
      back.classList.add('open');
      function done(v) {
        back.classList.remove('open');
        ok.onclick = null; cancel.onclick = null;
        ctl.style.display = 'none';
        if (sumRow) sumRow.style.display = 'none';
        if (sumBox) sumBox.onchange = null;
        if (clearBtn) {
          clearBtn.onclick = null;
          clearBtn.textContent = 'Очистить';
          clearBtn.style.display = 'none';
        }
        resolve(v);
      }
      ok.onclick = function () { done({ min: durTot, sum: durSum }); };
      if (clearBtn) clearBtn.onclick = function () { done({ min: 0, sum: durSum }); };
      cancel.onclick = function () { done(null); };
    });
  }

  function openDuration(taskId) {
    if (!taskId || !state) return;
    var task = L.getTask(state.tasks, taskId);
    if (!task || task.deleted) return;
    /* Родитель: метка — авто-сумма, но флаг можно снять и поставить время
     * вручную (свайп вправо ведёт сюда). Листу флаг
     * не показываем — суммировать нечего. */
    var parent = hasLiveKids(taskId);
    var sum = parent ? task.sumKids !== false : false;
    var cur = (!parent || task.sumKids === false) ? (task.estMin || 0) : 0;
    askDuration(cur, parent, sum).then(function (res) {
      if (!res || (res.min === cur && res.sum === sum)) return;
      var patch = { estMin: res.min };
      if (parent) patch.sumKids = res.sum;
      mutate(function () { L.clarifyTask(state.tasks, taskId, patch); });
    });
  }

  /* --- Свайп вправо по плану: смена даты (v205) ---
   * Та же маска ДД.ММ.ГГГГ и тот же судья L.normPlanDate, что в форме:
   * пустое/битое — красная рамка, окно не закрывается (планов без даты
   * не бывает; убрать план — можно долгим нажатием). Смена даты через
   * L.clarifyTask сбрасывает planFired (логика, FR-97) — план получает
   * второй шанс, и гейт уведомлений чистится (FR-98: сброс и на смене
   * даты, как на смене цели) — новое срабатывание снова покажет окно. */
  /* Модалка над клавиатурой (v208): дата плана открывается сразу с
   * фокусом в поле — на iPhone клавиатура перекрывает низ экрана, а
   * модалка центрируется по всей вьюпорте и уезжает под неё. Берём
   * «хвост» вьюпорты (innerHeight − vv.height − vv.offsetTop) и кладём
   * модалке paddingBottom — центр остаётся между шапкой и клавиатурой.
   * visualViewport есть не везде (старый Android) — молчим. Снимается
   * при закрытии: следующие окна центрируются как раньше. */
  function modalKbSync() {
    var back = el('modalBack');
    if (!back) return;
    var vv = window.visualViewport;
    if (!vv || !back.classList.contains('open')) return;
    var tail = Math.round(window.innerHeight - vv.height - vv.offsetTop);
    if (!(tail > 0)) tail = 0;
    back.style.paddingBottom = tail ? tail + 'px' : '';
  }
  function modalKbWatch(on) {
    var vv = window.visualViewport;
    if (!vv) return;
    if (on) {
      if (vv._ebKb) return;
      vv._ebKb = modalKbSync;
      vv.addEventListener('resize', vv._ebKb);
      vv.addEventListener('scroll', vv._ebKb);
      modalKbSync();
    } else if (vv._ebKb) {
      vv.removeEventListener('resize', vv._ebKb);
      vv.removeEventListener('scroll', vv._ebKb);
      vv._ebKb = null;
    }
  }
  /* ===================== Контролы повтора (v213) =====================
   * Два комплекта одинаковой механики на разные id-префиксы: форма
   * создания (#planRepeat*) и модалка даты (#dateRepeat*). Логика одна —
   * здесь, чтобы «каждая среда» не расходилась в двух местах.
   *   get()  → {every, unit[, ordinal, weekday]} | null (чекбокс выкл)
   *   set(rp)→ предзаполнить из повтора плана (null — выключить)
   * Нормализация — L.normRepeatObj (та же, что в store/sync). */

  /* Подсказка по повторам (v267): ⓘ справа от «Повторять» в форме
   * создания (в модалке даты кнопки нет — там та же общая модалка, окно
   * подсказки перекрыло бы окно даты). Текст статичный, окно — паттерн
   * askPlanNotify: кнопка «Закрыть», поле ввода и Отмена скрыты, дефолты
   * кнопок возвращаются при закрытии. */
  function askRepeatHelp() {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    if (!back || !text || !ok) return;
    text.textContent = [
      'Как настроить повтор',
      '',
      'дни — каждые N дней от даты плана.',
      'недели — каждые N недель; день недели берётся из даты плана.',
      'месяцы — каждые N месяцев тем же числом. 31-е в коротком месяце сработает последний день: 31.01 → 28.02 → 31.03.',
      'годы — каждые N лет в тот же день и месяц.',
      'день недели в месяце — нужный день недели по счёту, например «2-я пятница» месяца; здесь N означает «раз в N месяцев».',
      '',
      'Пример: вторая пятница августа каждый год',
      '1) Дата плана — 14.08.2026: это вторая пятница августа, месяц задаёт повтор.',
      '2) «Повторять»: единица «день недели в месяце», N = 12 (раз в 12 мес.).',
      '3) Второй ряд: «2-я» и «пятница».',
      'Дата не должна быть позже второй пятницы августа — иначе план подгонит на сентябрь.'
    ].join('\n');
    if (input) input.style.display = 'none';
    if (clearBtn) clearBtn.style.display = 'none';
    if (cancel) cancel.style.display = 'none';
    ok.textContent = 'Закрыть';
    back.classList.add('open');
    ok.onclick = function () {
      back.classList.remove('open');
      ok.onclick = null;
      if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
      if (input) input.style.display = '';
      ok.textContent = 'OK';
    };
  }

  function makeRepeatControls(prefix) {
    var chk = on(prefix + 'Chk', 'change', function () { refresh(); });
    if (!chk) return null;
    var step = el(prefix + 'Step'), wd = el(prefix + 'Wd');
    var every = el(prefix + 'Every'), unit = el(prefix + 'Unit');
    var ord = el(prefix + 'Ordinal'), wkd = el(prefix + 'Weekday');
    var hint = el(prefix + 'Hint');
    var info = on(prefix + 'Info', 'click', function () { askRepeatHelp(); });
    function everyNum() {
      var n = every ? parseInt(every.textContent, 10) : 0;
      return n > 0 ? n : 1;
    }
    function refresh() {
      var onFlag = !!chk.checked;
      var isWd = !!unit && unit.value === 'weekday';
      if (step) step.style.display = onFlag ? 'inline-flex' : 'none';
      if (wd) wd.style.display = onFlag && isWd ? 'inline-flex' : 'none';
      if (info) info.style.display = onFlag ? 'inline-flex' : 'none';
      /* N в weekday-режиме — интервал «раз в N мес.», подсказка его и
       * оговаривает (в обычных режимах единицу называет select). */
      if (hint) hint.textContent = isWd ? 'раз в ' + everyNum() + ' мес.' : '';
    }
    function bump(delta) {
      var n = everyNum() + delta;
      if (n < 1) n = 1;
      if (n > 99) n = 99;
      if (every) every.textContent = String(n);
      refresh();
    }
    on(prefix + 'Minus', 'click', function () { bump(-1); });
    on(prefix + 'Plus', 'click', function () { bump(1); });
    on(prefix + 'Unit', 'change', function () { refresh(); });
    refresh();
    return {
      get: function () {
        if (!chk.checked) return null;
        var rp = { every: everyNum(), unit: unit ? unit.value : 'day' };
        if (rp.unit === 'weekday') {
          rp.ordinal = ord ? ord.value : 1;
          rp.weekday = wkd ? String(wkd.value) : 0;
        }
        return L.normRepeatObj(rp);
      },
      set: function (rp) {
        chk.checked = !!rp;
        if (every) every.textContent = String(rp && rp.every ? rp.every : 1);
        var u = rp ? L.normRepeatUnit(rp.unit) : '';
        if (unit) unit.value = u || 'day';
        if (ord) ord.value = String(rp && rp.ordinal ? rp.ordinal : 1);
        if (wkd) wkd.value = String(rp && rp.weekday != null ? rp.weekday : 1);
        refresh();
      },
      refresh: refresh
    };
  }
  var formRepeatCtl = null, dateRepeatCtl = null;

  function askPlanDate(initial, repeatObj) {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
      if (!back || !input || !ok || !cancel) { resolve(null); return; }
      text.textContent = 'Дата плана';
      input.style.display = '';
      input.value = initial || '';
      input.setAttribute('inputmode', 'numeric');
      input.setAttribute('placeholder', 'ДД.ММ.ГГГГ');
      input.classList.remove('err');
      setWdBadge(input);
      if (clearBtn) { clearBtn.style.display = 'none'; }
      /* Повтор (v213): блок виден только в этом окне, предзаполнен
       * текущим повтором плана; на закрытии прячется обратно (иначе
       * следующий askText/askConfirm унаследовал бы чужой блок, как
       * mask/Enter у input). */
      var repBox = el('planDateRepeatBox');
      if (repBox) {
        repBox.style.display = 'block';
        if (dateRepeatCtl) dateRepeatCtl.set(repeatObj);
      }
      /* Маска — та же, что в форме: input форматирует, Backspace не
       * прилипает к авто-точке, Enter работает как OK (старый iOS
       * Chrome Enter из поля сам не превратит). */
      input.oninput = function () { planDateMaskInput(input); };
      input.onkeydown = function (e) {
        if (e && e.key === 'Enter') {
          if (e.preventDefault) e.preventDefault();
          if (ok.onclick) ok.onclick();
          return;
        }
        planDateMaskBackspace(e, input);
      };
      back.classList.add('open');
      modalKbWatch(true);
      setTimeout(function () {
        try { input.focus(); } catch (e) {}
        modalKbSync();
      }, 50);
      function done(v) {
        back.classList.remove('open');
        modalKbWatch(false);
        back.style.paddingBottom = '';
        ok.onclick = null; cancel.onclick = null;
        /* Обработчики поля снимаем: модалка одна на все окна, следующий
         * askText/askConfirm не должен получить чужую маску и Enter. */
        input.oninput = null;
        input.onkeydown = null;
        if (clearBtn) clearBtn.onclick = null;
        if (repBox) { repBox.style.display = ''; if (dateRepeatCtl) dateRepeatCtl.set(null); }
        input.removeAttribute('placeholder');
        input.removeAttribute('inputmode');
        input.classList.remove('err');
        hideWdBadge(input);
        resolve(v);
      }
      ok.onclick = function () {
        var nd = L.normPlanDate(input.value);
        if (!nd) { input.classList.add('err'); return; }
        done({ date: nd, repeat: dateRepeatCtl ? dateRepeatCtl.get() : null });
      };
      cancel.onclick = function () { done(null); };
    });
  }

  function openPlanDate(taskId) {
    if (!taskId || !state) return;
    var task = L.getTask(state.tasks, taskId);
    if (!task || task.deleted) return;
    var cur = L.normPlanDate(task.planDate);
    var curRep = L.getRepeat(task);
    askPlanDate(cur, curRep).then(function (r) {
      if (!r || !state) return;
      /* Патч собираем так, чтобы applyRepeatToTask пересчитал якорь
       * (repeatDay у месяца) и подогнул дату под weekday-паттерн, а
       * отменённый повтор уехал в null (снятие полей). Без изменений —
       * тихо выходим (как раньше, когда вернулась та же дата). */
      var patch = {};
      if (r.date !== cur) patch.planDate = r.date;
      if (r.repeat) patch.repeat = r.repeat;
      else if (curRep) patch.repeat = null;
      if (patch.planDate === undefined && patch.repeat === undefined) return;
      planGateKey = '';
      lastAction = 'дата плана изменена';
      mutate(function () { L.clarifyTask(state.tasks, taskId, patch); });
      renderStatus();
    });
  }

  function save() {
    if (!state) return Promise.resolve(false);
    /* Правка любой задачи может изменить ситуацию плана (цель/дата
     * ждали) — дешёвая отложенная проверка срабатывания (ФАЗА 2). */
    schedulePlanCheck(600);
    return window.EBStore.save(state).then(function () {
      scheduleSync();
      return true;
    });
  }

  function mutate(fn, op) {
    return mutateWithHistory(fn, op);
  }

  /* --- История изменений (undo/redo стрелками в шапке, локально) ---
   * Слепок задач до каждой меняющей мутации; отмена применяется как новое
   * изменение со свежими метками (так честно и для синка): созданное после
   * превращается в tombstone, удалённое воскресает, правки побеждают.
   * В слепок входит и пустое поле (якорь/текст/сдвиг), чтобы Enter делился
   * на два шага отмены: сначала уходит новое пустое поле (задача остаётся),
   * затем — сама задача (текст возвращается в поле). */
  /* История — модуль src/history.js (этап 4): стопки, слепки, отмена там.
   * Здесь тонкие алиасы, чтобы десятки вызовов в жестах и вводе
   * не трогать: реализация живёт в модуле. */
  function snapTasks() { return window.EBHistory.snapTasks(); }
  function snapFull() { return window.EBHistory.snapFull(); }
  function pushUndo(entry) { return window.EBHistory.pushUndo(entry); }
  function updateHistoryButtons() { return window.EBHistory.updateHistoryButtons(); }
  function mutateWithHistory(fn, op) { return window.EBHistory.mutateWithHistory(fn, op); }
  try { if (window.EBHistory) window.EBHistory.load(); } catch (x) {}

  /* doUndo/doRedo/applySnapshot — в модуле (вызываются из его init);
   * focusAfterHistory остаётся здесь (курсор — рядом с focusTaskEnd). */

  /* Курсор в задачу по id: по умолчанию в конец (после отмены вызова
   * поля), с pos — на точную позицию (сцепка: стык верхней и хвоста). */
  function focusTaskEnd(taskId, pos) {
    if (!taskId) return;
    var box = el('lines');
    if (!box || !box.querySelectorAll) return;
    var rows = box.querySelectorAll('.tline[data-id]');
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].getAttribute || rows[i].getAttribute('data-id') !== taskId) continue;
      var inp = rows[i].querySelector ? rows[i].querySelector('.tinput') : null;
      if (inp && inp.focus) {
        try {
          inp.focus();
          var v = inp.value || '';
          var p = (pos == null || pos > v.length) ? v.length : pos;
          if (inp.setSelectionRange) inp.setSelectionRange(p, p);
        } catch (x) {}
      }
      return;
    }
  }

  /* Курсор в НАЧАЛО задачи по id (после сплита Enter в середине:
   * набор продолжается перед хвостом, как в редакторе). */
  function focusLineStart(taskId) {
    if (!taskId) return;
    var box = el('lines');
    if (!box || !box.querySelectorAll) return;
    var rows = box.querySelectorAll('.tline[data-id]');
    for (var i = 0; i < rows.length; i++) {
      if (!rows[i].getAttribute || rows[i].getAttribute('data-id') !== taskId) continue;
      var inp = rows[i].querySelector ? rows[i].querySelector('.tinput') : null;
      if (inp && inp.focus) {
        try {
          inp.focus();
          if (inp.setSelectionRange) inp.setSelectionRange(0, 0);
        } catch (x) {}
      }
      return;
    }
  }

  /* После отмены/возврата курсор — в задачу из точки (если пережила).
   * Старые слепки несут focusId вызовов поля — их тоже ведём в задачу. */
  function focusAfterHistory(s, isRedo) {
    if (s && s.focusId) focusTaskEnd(s.focusId);
  }

  /* Синк и его триггеры — модуль src/triggers.js (этап 5): single-flight,
   * debounce 2 сек, фоновый опрос, возврат на вкладку, сеть, светофор,
   * проверка версии. Здесь тонкие алиасы, чтобы вызовы в save/renderStatus
   * и контексте настроек не трогать; своё состояние (флаги/статус/метки) — там. */
  function doSync(force) { return window.EBTriggers.doSync(force); }
  function scheduleSync() { return window.EBTriggers.scheduleSync(); }
  function getSyncInfo() { return window.EBTriggers.getSync(); }

  /* --- Рендер --- */

  /* Отрисовка списка — модуль src/render.js (рефакторинг, этап 7):
   * здесь только тонкие алиасы, чтобы десятки вызовов во вводе, истории,
   * жестах и boot не трогать. */
  function render() {
    if (window.EBRender) window.EBRender.render();
    /* Опции цели — после строк: селект читает актуальный список (ФАЗА 2). */
    renderPlanTarget();
  }
  function renderStatus() {
    if (window.EBRender) window.EBRender.renderStatus();
  }
  function expandForAnchor(anchorId, indent) {
    if (window.EBRender) window.EBRender.expandForAnchor(anchorId, indent);
  }
  function autosize(ta) {
    if (window.EBRender) window.EBRender.autosize(ta);
  }
  function fitChipRow(div, src) {
    if (window.EBRender && window.EBRender.fitChipRow) window.EBRender.fitChipRow(div, src);
  }
  function updateDurchip(inp, chip) {
    if (window.EBRender) window.EBRender.updateDurchip(inp, chip);
  }
  function refreshDurchips(box) {
    if (window.EBRender) window.EBRender.refreshDurchips(box);
  }

  /* --- Стартовый экран: строки «grip 6 точек + поле ввода» --- */

  function lineTasks() {
    var out = [];
    for (var i = 0; i < state.tasks.length; i++) {
      var t = state.tasks[i];
      if (!t || t.deleted) continue;
      if (t.status === 'done') continue;
      if (L.isPlanned(t)) continue;
      out.push(t);
    }
    out.sort(function (a, b) {
      var ca = a.createdAt || 0, cb = b.createdAt || 0;
      if (ca !== cb) return ca - cb;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    return out;
  }

  /* Полный порядок (включая выполненных) — как в renderLines. */
  function fullList() {
    return L.normalizeTasks(state.tasks).filter(function (t) { return !t.deleted; });
  }

  /* Ключ сортировки плана по сроку (v212): ДД.ММ.ГГГГ → ГГГГММДД.
   * Битая/пустая дата — в конец (валидные планы её не имеют). */
  function planDateKey(t) {
    var pd = L.normPlanDate(t && t.planDate);
    if (!pd) return Infinity;
    var p = pd.split('.');
    return (parseInt(p[2], 10) * 10000) + (parseInt(p[1], 10) * 100) + parseInt(p[0], 10);
  }

  /* Планы для #planPage (ФАЗА 1, FR-95–FR-96): все неудалённые с датой
   * (включая выполненные и пустые). v212: активные — по сроку от ранних
   * к поздним (ближайшая сверху), выполненные — внизу, в порядке
   * создания (их по дате не сортируем); ручное перетаскивание планов
   * убрано — порядок задаёт дата. */
  function planTasks() {
    if (!state) return [];
    var active = [], done = [];
    for (var i = 0; i < state.tasks.length; i++) {
      var t = state.tasks[i];
      if (!t || t.deleted) continue;
      if (!L.isPlanned(t)) continue;
      /* v214: сработавший план (planFired) показывается выполненным —
       * уходит вниз, в секцию с зачёркиванием, как вручную выполненный. */
      if (L.planDoneShown(t)) done.push(t);
      else active.push(t);
    }
    function byCreated(a, b) {
      var ca = a.createdAt || 0, cb = b.createdAt || 0;
      if (ca !== cb) return ca - cb;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    }
    active.sort(function (a, b) {
      var ka = planDateKey(a), kb = planDateKey(b);
      if (ka !== kb) return ka - kb;
      return byCreated(a, b);
    });
    done.sort(byCreated);
    return active.concat(done);
  }

  /* Есть ли у id ЖИВЫЕ вложенные (v158): треугольник, тап по точкам
   * и «свернуть все» смотрят только на живых — выполненные дети живут
   * в своей секции, группу не показывают (иначе пустой треугольник,
   * который нечего разворачивать). Свёрнутые живые в lineTasks есть,
   * так что свёрнутая группа треугольник не теряет. */
  function hasLiveKids(id) {
    if (!id) return false;
    var live = lineTasks();
    for (var i = 0; i < live.length; i++) {
      if (live[i].id === id) return L.hasKids(live, i);
    }
    return false;
  }

  /* Свёрнутые группы: локально на устройстве (в синк не ходит). */
  var collapsed = {};
  function loadCollapsed() {
    collapsed = {};
    try {
      var raw = null;
      if (typeof localStorage !== 'undefined') raw = localStorage.getItem(COLLAPSED_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      for (var i = 0; i < arr.length; i++) collapsed[String(arr[i])] = true;
    } catch (x) { collapsed = {}; }
  }
  function saveCollapsed() {
    try {
      if (typeof localStorage === 'undefined') return;
      var arr = [];
      for (var id in collapsed) {
        if (collapsed[id]) arr.push(id);
      }
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(arr));
    } catch (x) {}
  }
  /* Тап по точкам — тоже действие для истории: иначе ↩ после разворота
   * одной группы откатывал бы 📁 целиком (разворачивал всё), а не возврат
   * этой группы. Шаг несёт вид до тапа; данные те же. */
  function toggleCollapse(id) {
    if (!id) return;
    var bvCollapsed = {}, k;
    for (k in collapsed) if (collapsed[k]) bvCollapsed[k] = true;
    var bvHidden = !!doneHidden;
    if (collapsed[id]) delete collapsed[id];
    else collapsed[id] = true;
    saveCollapsed();
    var e = snapFull();
    e.collapsed = bvCollapsed;
    e.doneHidden = bvHidden;
    pushUndo(e);
    updateHistoryButtons();
    render();
  }
  /* Свернуть/развернуть всё касается и секции выполненных — тоже флагом,
   * без обходов предков (обходы по createdAt-порядку для выполненных
   * бессмысленны: метки старые). Разделитель при этом работает как раньше. */
  /* Вид для истории: ↩ после 📁/📂 должен вернуть вид, а не только данные. */
  function setViewState(v) {
    if (!v || typeof v !== 'object') return;
    if (v.collapsed && typeof v.collapsed === 'object') {
      collapsed = {};
      for (var id in v.collapsed) if (v.collapsed[id]) collapsed[id] = true;
      saveCollapsed();
    }
    if (typeof v.doneHidden === 'boolean') {
      doneHidden = v.doneHidden;
      saveDoneHidden();
    }
  }
  function setAllCollapsed(all) {
    var bvCollapsed = {}, bvId;
    for (bvId in collapsed) if (collapsed[bvId]) bvCollapsed[bvId] = true;
    var bvHidden = !!doneHidden;
    collapsed = {};
    if (all && state) {
      var tasks = lineTasks();
      for (var i = 0; i < tasks.length; i++) {
        if (hasLiveKids(tasks[i].id)) collapsed[tasks[i].id] = true;
      }
    }
    saveCollapsed();
    doneHidden = !!all;
    saveDoneHidden();
    /* Шаг истории — только если вид реально изменился, иначе повторный
     * тап по 📁/📂 плодит пустые шаги и ↩ срабатывает вхолостую. */
    var same = (bvHidden === doneHidden), n = 0, m = 0, k;
    if (same) {
      for (k in bvCollapsed) if (bvCollapsed[k]) { n++; if (!collapsed[k]) same = false; }
      for (k in collapsed) if (collapsed[k]) m++;
      if (n !== m) same = false;
    }
    if (!same) {
      var e = snapFull();
      e.collapsed = bvCollapsed;
      e.doneHidden = bvHidden;
      pushUndo(e);
      updateHistoryButtons();
    }
    render();
  }

  /* Скрытая секция выполненных: локально на устройстве (в синк не ходит).
   * Разделитель «Выполнено · N» остаётся всегда — он же точка возврата. */
  var doneHidden = false;
  function loadDoneHidden() {
    try {
      doneHidden = typeof localStorage !== 'undefined' &&
        localStorage.getItem(DONE_HIDDEN_KEY) === '1';
    } catch (x) { doneHidden = false; }
  }
  function saveDoneHidden() {
    try {
      if (typeof localStorage === 'undefined') return;
      if (doneHidden) localStorage.setItem(DONE_HIDDEN_KEY, '1');
      else localStorage.removeItem(DONE_HIDDEN_KEY);
    } catch (x) {}
  }
  /* Полный порядок задач (живые + выполненные) для обхода предков. */
  /* Тап по разделителю — обычный тумблер секции. Сворачивание групп
   * живых на секцию не влияет (см. выше): живые ветки тап не трогает. */
  function toggleDoneHidden() {
    doneHidden = !doneHidden;
    saveDoneHidden();
    render();
  }

  /* Жесты списка (свайп, drag за grip, отметка со слайдом) — модуль
   * src/gestures.js (рефакторинг, этап 6): здесь только тонкие алиасы,
   * чтобы вызовы в makeLine/mutate и контексте истории не трогать.
   * Флаг жеста живёт в модуле — render в mutate его спрашивает. */
  function wireLineSwipe(div, taskId) {
    if (window.EBGestures) window.EBGestures.wireLineSwipe(div, taskId);
  }
  function wireLineDrag(div, grip, inp) {
    if (window.EBGestures) window.EBGestures.wireLineDrag(div, grip, inp);
  }
  function toggleDoneSlide(taskId) {
    if (window.EBGestures) window.EBGestures.toggleDoneSlide(taskId);
  }
  function isDragActive() {
    return window.EBGestures ? window.EBGestures.isDragActive() : false;
  }
  /* Отступ строки в пикселях. Задача с отступом входит в группу задачи сверху. */
  function lineIndent(t) {
    var v = parseInt(t && t.indent, 10);
    if (!(v >= 0)) return 0;
    if (v > 8) return 8;
    return v;
  }

  /* Есть ли у задачи живой структурный родитель: идём вверх по порядку
   * createdAt через всех предков с меньшим отступом (как isDoneShown) —
   * все должны быть живыми (не done). Пустые/удалённые — не в счёт. */
  function hasLiveParent(t) {
    if (!t || !state) return false;
    var base = lineIndent(t);
    if (base === 0) return true;
    var ord = state.tasks.slice().sort(function (a, b) {
      var ca = (a && a.createdAt) || 0, cb = (b && b.createdAt) || 0;
      if (ca !== cb) return ca - cb;
      var ia = a && a.id, ib = b && b.id;
      return ia < ib ? -1 : (ia > ib ? 1 : 0);
    });
    var idx = -1;
    for (var i = 0; i < ord.length; i++) {
      if (ord[i] && ord[i].id === t.id) { idx = i; break; }
    }
    if (idx === -1) return false;
    var cur = base;
    for (var j = idx - 1; j >= 0; j--) {
      var u = ord[j];
      if (!u || u.deleted || !String(u.title || '').trim()) continue;
      if (lineIndent(u) < cur) {
        if (u.status === 'done') return false;
        cur = lineIndent(u);
        if (cur === 0) return true;
      }
    }
    return cur === 0;
  }

  function toggleDoneNow(taskId, toDone) {
    /* План — плоская запись (ФАЗА 1): ветки нет, выполняем/возвращаем
     * одну задачу. completeBranch/reopenBranch идут по lineTasks, где
     * плана нет (изоляция FR-96), — молча ничего не сделали бы. */
    var pt0 = L.getTask(state.tasks, taskId);
    if (pt0 && !pt0.deleted && L.isPlanned(pt0)) {
      if (toDone) L.completeTask(state.tasks, taskId, Date.now());
      else L.reopenTask(state.tasks, taskId, Date.now());
      return L.getTask(state.tasks, taskId);
    }
    if (toDone) {
      L.completeBranch(lineTasks(), taskId, Date.now());
      /* Живых не осталось — стартер, иначе некуда вставать (в том же
       * mutate: одна точка истории, стартер отдельно не отменяется). */
      ensureStarter();
      return L.getTask(state.tasks, taskId);
    }
    /* Возврат — всей веткой: дети возвращаются к родителю в невыполненные. */
    var ids = L.reopenBranch(state.tasks, taskId, Date.now());
    var t = L.getTask(state.tasks, taskId);
    /* Вернувшаяся ветка без живого родителя: уводим всю ветку в 0
     * с сохранением относительных отступов — иначе висят чужой
     * отступ и чужое зачёркивание от done-группы. */
    if (t && ids.length && lineIndent(t) !== 0 && !hasLiveParent(t)) {
      var delta = lineIndent(t);
      L.setIndent(state.tasks, taskId, 0);
      for (var i = 0; i < ids.length; i++) {
        if (ids[i] === taskId) continue;
        var c = L.getTask(state.tasks, ids[i]);
        if (c) L.setIndent(state.tasks, c.id, lineIndent(c) - delta);
      }
    }
    return t;
  }

  /* Создать задачу сразу под prevId (той же цепочкой Enter вниз).
   * createdAt втискиваем между соседями целым числом; тесно — сдвигаем
   * всех выше на 1 (редко, ms-метки почти всегда с зазором). Сдвигаем
   * ВСЕ видимые (живых и выполненных): сдвиг только живых перепрыгивал
   * через замороженные createdAt выполненных — и обходы предков
   * (isDoneShown) видели чужого done-родителя: зачёркивание «гуляло». */
  function insertTaskAfter(prevId, title, indent, now, allowEmpty) {
    var alive = lineTasks();
    var idx = -1;
    for (var i = 0; i < alive.length; i++) {
      if (alive[i].id === prevId) { idx = i; break; }
    }
    var copts = { indent: indent || 0, allowEmpty: !!allowEmpty };
    if (idx === -1) return L.createTask(state.tasks, title, now, copts);
    var prev = alive[idx];
    var next = alive[idx + 1] || null;
    var slot;
    if (!next || next.createdAt - prev.createdAt > 1) {
      slot = next ? prev.createdAt + Math.floor((next.createdAt - prev.createdAt) / 2) : now;
    } else {
      for (var j = 0; j < state.tasks.length; j++) {
        var sj = state.tasks[j];
        if (sj && !sj.deleted && sj.createdAt > prev.createdAt) {
          sj.createdAt += 1;
          sj.ts = now;
          sj.updatedAt = now;
        }
      }
      slot = prev.createdAt + 1;
    }
    var created = L.createTask(state.tasks, title, now, copts);
    if (created) {
      created.createdAt = slot;
      created.ts = now;
      created.updatedAt = now;
    }
    return created;
  }

  function insertTaskTop(title, now, allowEmpty) {
    var alive = lineTasks();
    var slot = now;
    if (alive.length) {
      slot = alive[0].createdAt;
      /* Всех не ниже слота — включая выполненных (см. insertTaskAfter). */
      for (var j = 0; j < state.tasks.length; j++) {
        var sj = state.tasks[j];
        if (sj && !sj.deleted && sj.createdAt >= slot) {
          sj.createdAt += 1;
          sj.ts = now;
          sj.updatedAt = now;
        }
      }
    }
    /* Первая строка всегда без отступа (правило потолка). */
    var created = L.createTask(state.tasks, title, now, { indent: 0, allowEmpty: !!allowEmpty });
    if (created) {
      created.createdAt = slot;
      created.ts = now;
      created.updatedAt = now;
    }
    return created;
  }

  function placeTaskAfter(prevId, title, indent, allowEmpty) {
    var title0 = String(title == null ? '' : title).trim();
    if (!title0 && !allowEmpty) return null;
    var now = Date.now();
    var created = null;
    mutate(function () {
      created = insertTaskAfter(prevId, title0, indent, now, allowEmpty);
    }, 'create');
    return created;
  }

  function placeTaskTop(title, allowEmpty) {
    var title0 = String(title == null ? '' : title).trim();
    if (!title0 && !allowEmpty) return null;
    var now = Date.now();
    var created = null;
    mutate(function () {
      created = insertTaskTop(title0, now, allowEmpty);
    }, 'create');
    return created;
  }

  /* Ветка удаления (v280): порядок — как строки реально видны. Живые —
   * lineTasks, выполненные — doneList, планы плоские (отступов на
   * странице плана нет — ветки у них нет, удаляется только запись). */
  function deleteBranchOrder(t) {
    if (!t || L.isPlanned(t)) return null;
    if (t.status === 'done') return L.doneList(state.tasks);
    return lineTasks();
  }
  function deleteBranchN(t) {
    var ord = deleteBranchOrder(t);
    if (!ord) return 0;
    return Math.max(0, L.branchIds(ord, t.id).length - 1);
  }
  /* Удалить задачу вместе с вложенными (v280, вариант А): родитель и
   * дети — tombstone'ы одной мутацией (↩ возвращает всю ветку); если
   * список опустел — стартер. Планы — одиночным removeTask. */
  function removeTaskBranch(taskId) {
    var t = L.getTask(state.tasks, taskId);
    if (!t || t.deleted) return;
    var ord = deleteBranchOrder(t);
    var id = t.id;
    mutate(function () {
      if (ord) L.removeBranch(ord, id);
      else L.removeTask(state.tasks, id);
      ensureStarter();
    }, 'delete');
  }

  /* Удалить пустую строку кнопкой-флагом «✕ Удалить»: только если в списке
   * есть ещё живые (последняя неудаляема — иначе список опустеет и некуда
   * будет встать). С вложенными (v280) — вся ветка, с подтверждением. */
  function deleteEmptyTask(taskId) {
    var t = L.getTask(state.tasks, taskId);
    if (!t || t.deleted) return;
    if (lineTasks().length <= 1) return;
    var kids = deleteBranchN(t);
    if (kids > 0) {
      askConfirm('Удалить пустую строку вместе с вложенными (' + kids + ')? Отменить можно стрелкой ↩.').then(function (ok) {
        if (!ok || !state) return;
        removeTaskBranch(taskId);
        try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
      });
      return;
    }
    removeTaskBranch(taskId);
    /* Строка перестроена синхронно — следом придёт click того же тапа
     * уже по новому дому: глушим его (см. clickBlocked в render.js). */
    try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
  }

  /* Строка-стартер: живых нет — создать одну пустую сверху напрямую
   * (без mutate/истории: нечего отменять, стартер — не действие).
   * Вызывается только в точках, где живые могли кончиться: загрузка,
   * выполнение последней, восстановление копии. */
  function ensureStarter() {
    if (lineTasks().length) return null;
    return insertTaskTop('', Date.now(), true);
  }

  /* Эффективный отступ черновика: ручной сдвиг, иначе 0.
   * Отступ строки сверху НЕ наследуем: новое поле всегда начинается
   * без отступа, в группу входит только сдвигом за grip. */
  /* Backspace в начале строки задачи: сцепка с предыдущей живой — её
   * текст пополняется текущим, текущая удаляется (дети остаются на
   * месте: отступ не трогаем, вложением их держит сцепленная строка).
   * Одна точка истории: отмена возвращает и разъединение, и строку. */
  function mergeTaskIntoPrev(taskId, liveVal) {
    var lt = lineTasks();
    var idx = -1;
    for (var i = 0; i < lt.length; i++) {
      if (lt[i] && lt[i].id === taskId) { idx = i; break; }
    }
    if (idx <= 0) return;
    var prev = lt[idx - 1];
    var cur = lt[idx];
    /* Живое значение строки (null → из state): нажатие могло прийти
     * раньше, чем отложенное сохранение последнего ввода (800 мс). */
    var live = liveVal == null ? String(cur.title || '') : String(liveVal);
    if (!live.trim()) {
      /* Текст строки удалён полностью: в склейку старый заголовок из
       * state НЕ тащим — строку просто удаляем, курсор — в конец
       * предыдущей. Отложенное сохранение удаляемой — no-op. */
      mutate(function () {
        L.removeTask(state.tasks, cur.id);
      }, 'delete');
      focusTaskEnd(prev.id);
      return;
    }
    var curText = live.trim();
    var prevLen = String(prev.title || '').length;
    var joined = (String(prev.title || '') + ' ' + curText).trim();
    mutate(function () {
      L.clarifyTask(state.tasks, prev.id, { title: joined });
      L.removeTask(state.tasks, cur.id);
    }, 'delete');
    /* Курсор — на стык: конец текста верхней, пробел, дальше перенесённый.
     * Длину верхней запоминаем ДО mutate (после — там уже склейка). */
    focusTaskEnd(prev.id, prevLen + 1);
  }

  function commitLine(taskId, value) {
    var title = String(value == null ? '' : value).trim();
    if (!taskId) return null;
    var task = L.getTask(state.tasks, taskId);
    if (!task) return null;
    if (!title) {
      /* Пустой текст — задача остаётся пустой (полноценная строка),
       * а не удаляется: удаление — явный жест (Backspace в пустой). */
      if (String(task.title || '') !== '') {
        mutate(function () { L.clarifyTask(state.tasks, taskId, { title: '' }); });
      }
      return task;
    }
    if (title !== task.title) {
      mutate(function () { L.clarifyTask(state.tasks, taskId, { title: title }); });
    }
    return task;
  }

  /* Источник строки (ФАЗА 1 планирования): src 'plan' — строка #planPage.
   * Ввод/автосейв/Backspace — те же (Backspace в начале строки плана —
   * no-op: mergeTaskIntoPrev план в lineTasks не находит); Enter в плане
   * только сохраняет название (commitLine → clarifyTask) — новых строк
   * не рождаем: план без названия/даты запрещён, а поле создания живёт
   * в шапке страницы (#planInput + #planDateInput). */
  function wireLineInput(div, inp, taskId, indent, src) {
    var saveTimer = null;
    /* Строка расщеплена (Enter-сплит) или склеена/удалена (Backspace-merge):
     * render() сносит этот input, а Chrome шлёт с него поздний change со
     * СТАРЫМ значением — commitLine вернул бы в задачу уже перенесённый
     * хвост (правка пробела выставляет dirty-флаг, без правки change нет). */
    var inputClosed = false;
    inp.addEventListener('input', function () {
      if (inputClosed) return;
      autosize(inp);
      /* Полоса под метку сразу при вводе (v178) + на сопутствующих
       * событиях (v180): если какой-то способ ввода не шлёт input,
       * change/compositionend подстрахуют — вызовы идемпотентны. */
      fitChipRow(div, 'input');
      if (!taskId) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        var title = inp.value.trim();
        if (!title || title === (L.getTask(state.tasks, taskId) || {}).title) return;
        L.clarifyTask(state.tasks, taskId, { title: title });
        save();
        renderStatus();
      }, 800);
    });
    inp.addEventListener('change', function () {
      if (inputClosed) return;
      fitChipRow(div, 'change');
      if (!taskId) return;
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      var r = commitLine(taskId, inp.value);
      if (r === 'removed') { if (!isDragActive()) render(); }
      else renderStatus();
    });
    inp.addEventListener('compositionend', function () {
      if (inputClosed) return;
      autosize(inp);
      fitChipRow(div, 'comp');
    });
    /* Вставка из буфера (v223): на части мобильных WebView scrollHeight
     * textarea с overflow-y:hidden к моменту input ещё не пересчитан —
     * autosize меряет вчерашнюю высоту, текст обрезается. Повторный
     * замер на следующем кадре (после paste) догоняет. */
    inp.addEventListener('paste', function () {
      if (inputClosed) return;
      setTimeout(function () {
        if (inputClosed) return;
        autosize(inp);
        fitChipRow(div, 'paste');
      }, 0);
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Backspace' && taskId &&
          inp.selectionStart === 0 && inp.selectionEnd === 0) {
        /* Курсор в начале строки: backspace сцепляет её с предыдущей
         * живой — текст приклеивается вверх, текущая строка удаляется. */
        e.preventDefault();
        inputClosed = true;
        mergeTaskIntoPrev(taskId, inp.value);
        return;
      }
      if (e.key !== 'Enter' || e.shiftKey) return;
      e.preventDefault();
      if (src === 'plan') {
        commitLine(taskId, inp.value, false);
        focusTaskEnd(taskId);
        return;
      }
      /* Enter в середине текста: левая часть остаётся задачей, хвост
       * (от каретки до конца) уходит в новую задачу ниже — как в
       * редакторе. Отступ — по правилу поля под строкой: у родителя
       * хвост встаёт на уровень первой дочерней, чтобы не сорвать
       * вложенность. Одна точка истории, курсор — в начало хвоста
       * (набор продолжается перед ним). Поле-продолжение, стоявшее
       * под строкой, переякоривается на хвост. */
      var splitPos = inp.selectionStart;
      var splitVal = String(inp.value == null ? '' : inp.value);
      var splitCur = L.getTask(state.tasks, taskId);
      if (splitPos > 0 && splitPos < splitVal.length &&
          splitVal.slice(0, splitPos).trim() && splitVal.slice(splitPos).trim() &&
          splitCur && splitCur.status !== 'done') {
        /* Отложенное сохранение последнего ввода (saveTimer, 800 мс)
         * позже вернуло бы в задачу уже перенесённый хвост — гасим,
         * как и поздний change с этого же input (см. inputClosed);
         * обе части сплита берутся из inp.value, терять нечего. */
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        inputClosed = true;
        var splitLeft = splitVal.slice(0, splitPos).trim();
        var splitTail = splitVal.slice(splitPos).trim();
        var spIndent = lineIndent(splitCur);
        var ltSp = lineTasks();
        for (var si = 0; si < ltSp.length; si++) {
          if (!ltSp[si] || ltSp[si].id !== taskId) continue;
          var nxSp = ltSp[si + 1];
          if (nxSp && lineIndent(nxSp) > spIndent) spIndent = lineIndent(nxSp);
          break;
        }
        var madeSplit = null;
        mutate(function () {
          L.clarifyTask(state.tasks, taskId, { title: splitLeft });
          madeSplit = insertTaskAfter(taskId, splitTail, spIndent, Date.now());
        }, 'create');
        if (madeSplit) focusLineStart(madeSplit.id);
        return;
      }
      commitLine(taskId, inp.value, false);
      /* Поля-черновика больше нет: Enter сразу рождает пустую задачу
       * на вычисленном месте. Каретка в начале набранного — НАД текущей
       * строкой на её же отступе (вставка сверху); иначе — под строкой:
       * у родителя сразу на отступе первой дочерней, у листа — свой
       * уровень. Создание — одна точка истории (через placeTask*,
       * отмена — tombstone), курсор — в новую строку. */
      var moved = L.getTask(state.tasks, taskId);
      if (moved && moved.status !== 'done') {
        /* Каретка в начале ПУСТОЙ строки — не «вставка сверху», а строка
         * ПОД текущей (иначе вторая пустая прыгает выше первой). Вставка
         * сверху — только при каретке в начале НАБРАННОГО текста. */
        var atStart = inp.selectionStart === 0 && inp.selectionEnd === 0 &&
          !!String(inp.value || '').trim();
        var newIndent = lineIndent(moved);
        var newAnchor = taskId;
        var lt = lineTasks();
        for (var li = 0; li < lt.length; li++) {
          if (lt[li].id !== taskId) continue;
          if (atStart) {
            newAnchor = li > 0 ? lt[li - 1].id : 'TOP';
          } else {
            var nx = lt[li + 1];
            if (nx && lineIndent(nx) > newIndent) newIndent = lineIndent(nx);
          }
          break;
        }
        /* Потолок drag (сосед сверху + 1) действует и на рождение: иначе
         * строка встаёт туда, где сдвиг её сразу зажмёт вниз (второй
         * вместо первого и наоборот — «через раз»). TOP всегда в 0. */
        var putIndent = newIndent;
        if (newAnchor !== 'TOP') {
          var anchorTask = L.getTask(state.tasks, newAnchor);
          var putCap = anchorTask ? lineIndent(anchorTask) + 1 : newIndent;
          if (putIndent > putCap) putIndent = putCap;
          if (putIndent < 0) putIndent = 0;
        } else {
          putIndent = 0;
        }
        var madeEnter = (newAnchor === 'TOP') ?
          placeTaskTop('', true) :
          placeTaskAfter(newAnchor, '', putIndent, true);
        if (madeEnter) expandForAnchor(newAnchor, putIndent);
        render();
        if (madeEnter) focusTaskEnd(madeEnter.id);
      } else {
        render();
      }
    });
  }

  /* Дата локальной копии (store.js) для диагностики. */
  function fmtWhen(ms) {
    try { return new Date(ms).toLocaleString('ru-RU'); } catch (x) { return 'есть'; }
  }
  /* Текст диагностики и журнал — модуль src/diag.js (этап 2).
   * Здесь остаются только общая модалка (showInfo/shareDiag) и fmtWhen
   * (нужен ещё диалогам пинов). */

  /* Окно диагностики как в purchases (showInfo): OK + Поделиться,
   * поле ввода и «Отмена» скрыты. Закрытие возвращает дефолты кнопок,
   * чтобы askText/askConfirm не показывали «Поделиться» вместо «Очистить». */
  function showInfo(title, body, shareable) {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), clear = el('modalClear'), cancel = el('modalCancel');
    if (!back || !ok || !text) return Promise.resolve();
    text.textContent = title + '\n\n' + body;
    if (input) input.style.display = 'none';
    /* Диагностика: «Закрыть» вместо «OK», и оно после «Поделиться».
     * Порядок возвращаем при закрытии — иначе askText/askConfirm
     * покажут кнопки в переставленном виде и с чужим текстом. */
    ok.textContent = 'Закрыть';
    if (clear) {
      clear.textContent = 'Поделиться';
      clear.style.display = shareable ? '' : 'none';
      if (ok.parentNode) ok.parentNode.insertBefore(clear, ok);
    }
    if (cancel) cancel.style.display = 'none';
    back.classList.add('open');
    return new Promise(function (resolve) {
      function done() {
        back.classList.remove('open');
        ok.onclick = null;
        ok.textContent = 'OK';
        if (clear) {
          clear.onclick = null;
          clear.textContent = 'Очистить';
          clear.style.display = 'none';
          if (ok.parentNode) ok.parentNode.insertBefore(ok, clear);
        }
        if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
        if (input) input.style.display = '';
        resolve();
      }
      ok.onclick = done;
      if (cancel) cancel.onclick = done;
      if (clear) {
        clear.onclick = function () {
          var t = shareable;
          done();
          shareDiag(t);
        };
      }
    });
  }

  /* Отправка текста наружу: системное меню, иначе буфер, иначе окно. */
  function shareDiag(text) {
    if (navigator.share) {
      try {
        var p = navigator.share({ title: 'Диагностика', text: text });
        if (p && p.catch) p.catch(function () {});
        return;
      } catch (e) {}
    }
    function manual(title, body) { showInfo(title, body, null); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        manual('Готово', 'Скопировано — вставь в мессенджер.\n\n' + text);
      }, function () { manual('Скопируй вручную', text); });
    } else manual('Скопируй вручную', text);
  }

  /* Общий канал отправки текста наружу (FR-104, v245): системное меню,
   * иначе буфер («скопировано» в статусе), иначе окно с текстом. Им же
   * идут «Поделиться списком» и «Поделиться приложением» — поведение
   * прежнее, байт-в-байт. */
  function shareOut(txt) {
    if (navigator.share) navigator.share({ text: txt }).catch(function () {});
    else if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { lastAction = 'скопировано'; renderStatus(); });
    else askText(txt, '', false).then(function () {});
  }

  /* Сжать могилы: все tombstone заменяются короткими метками
   * (файл худеет). Живые и выполненные не трогаются; шаг пишется в историю
   * (↩ возвращает полные могилы). ДВОЙНОЕ предупреждение: текст могил
   * после синка пропадёт везде, а забытые устройства безопасны — метки
   * свежее их копий, воскрешения не будет (кроме рассинхрона часов). */
  function askPurgeTombs() {
    if (!state) return;
    var n = 0;
    for (var i = 0; i < state.tasks.length; i++) {
      var t = state.tasks[i];
      /* Кандидаты — только несжатые (v169): маркеры с min уже сжаты,
       * повторный прогон по ним лишь освежил бы метки и дёрнул синк. */
      if (t && t.deleted && t.min !== true) n++;
    }
    if (!n) {
      askInfo('Все удалённые уже сжаты — сжимать нечего').then(function () {});
      return;
    }
    askConfirm('Сжать ' + n + ' удалённых записей? Текст удалённых сотрётся, останутся короткие метки, файл похудеет. Живые и выполненные не тронутся, отмена ↩ вернёт всё обратно. Продолжить?').then(function (ok) {
      if (!ok || !state) return;
      askConfirm('Точно сжать? Лучше сначала синкнуть ВСЕ устройства, включая забытые, — тогда чистка разлетится сразу. Забытые воскресить удалённое не смогут (метки свежее их копий). Сжимаем?').then(function (ok2) {
        if (!ok2 || !state) return;
        /* mutate возвращает результат fn — число сжатых (v167): видно,
         * что чистка реально сделала, а не просто «сжаты». */
        var squeezed = mutate(function () { return L.purgeTombstones(state.tasks, Date.now()); }, 'purge');
        lastAction = 'сжато удалённых: ' + (squeezed || 0);
        renderStatus();
      });
    });
  }

  /* Полное удаление могил из файла и с телефона (v279): безопасно, когда
   * синхронизируется ОДНО устройство (у дочки локальное хранилище, синка
   * нет). С токеном — через EBSync.purgeAllTombstones: сначала могилы
   * уезжают в файл (защита от воскрешения), затем файл и локальное
   * состояние чистятся от них. Без токена — просто чистка локально. */
  function askPurgeAllTombs() {
    if (!state) return;
    var n = 0;
    for (var i = 0; i < state.tasks.length; i++) {
      if (state.tasks[i] && state.tasks[i].deleted) n++;
    }
    if (!n) {
      askInfo('Удалённых записей нет — чистить нечего').then(function () {});
      return;
    }
    var hasToken = !!(state.settings && state.settings.token);
    askConfirm('Удалить ' + n + ' удалённых записей из файла и с телефона? ' +
      'Живые задачи не тронутся. Делать только если это ЕДИНСТВЕННОЕ ' +
      'устройство, которое синхронизируется с репозиторием.').then(function (ok) {
      if (!ok || !state) return;
      if (!hasToken) {
        var had = 0;
        mutate(function () {
          var before = state.tasks.length;
          state.tasks = L.dropTombstones(state.tasks);
          had = before - state.tasks.length;
          state.updatedAt = Date.now();
          return had;
        }, 'purge-all');
        lastAction = 'удалено записей: ' + had;
        renderStatus();
        return;
      }
      lastAction = 'удаляю из файла…';
      renderStatus();
      window.EBSync.purgeAllTombstones(state).then(function (res) {
        if (!res || res.status === 'error' || res.status === 'no-token') {
          lastAction = 'очистка отменена';
          renderStatus();
          askInfo('Не получилось удалить из файла: ' +
            (res && res.error ? res.error : 'нет связи') +
            '. Удалённые записи оставлены.').then(function () {});
          return;
        }
        save();
        render();
        lastAction = 'удалено из файла: ' + (res.removed || 0);
        renderStatus();
        doSync(true);
      });
    });
  }

  /* Удалить задачу кнопкой «✕ Удалить» из свайп-панели (v150): через
   * историю (↩ вернёт, удаление — tombstone), с подтверждением — палец
   * после свайпа стоит ровно на кнопках. Пустая строка — сразу без
   * вопросов (как флаг «✕ Удалить»). Последняя удаляемая рождает
   * стартер, иначе списку некуда вставать. */
  function askDeleteTask(taskId) {
    if (!taskId || !state) return;
    var t = L.getTask(state.tasks, taskId);
    if (!t || t.deleted) return;
    var name = String(t.title || '').trim();
    var kids = deleteBranchN(t);
    var extra = kids > 0 ? ' и вложенных (' + kids + ')' : '';
    if (!name) {
      if (kids > 0) {
        askConfirm('Удалить пустую строку' + extra + '? Отменить можно стрелкой ↩.').then(function (ok) {
          if (!ok || !state) return;
          removeTaskBranch(taskId);
          try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
          lastAction = 'ветка удалена';
          renderStatus();
        });
        return;
      }
      removeTaskBranch(taskId);
      try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
      lastAction = 'строка удалена';
      renderStatus();
      return;
    }
    askConfirm('Удалить задачу «' + name.slice(0, 80) + '»' + extra + '? Отменить можно стрелкой ↩.').then(function (ok) {
      if (!ok || !state) return;
      removeTaskBranch(taskId);
      /* Модалка подтверждения съела исходный тап (нового click уже не
       * будет), но глушим на всякий случай — строка перестроена. */
      try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
      lastAction = kids > 0 ? 'ветка удалена' : 'задача удалена';
      renderStatus();
    });
  }

  /* Удалить памятную дату кнопкой «✕ Удалить» из свайп-панели (FR-112,
   * T-ANNIV-04): семантика как у задач (askDeleteTask) — tombstone одной
   * мутацией op 'memorial-delete' (↩ вернёт), подтверждение именем (запись
   * без ФИО не бывает — lastName+firstName обязательны, но ветка «сразу»
   * держится на случай старых данных, как у пустой строки). Сквозной клик
   * после перерисовки гасится 400 мс (паттерн v151). */
  function askDeleteMemorial(id) {
    if (!id || !state) return;
    var m = L.getMemorial(state.memorials, id);
    if (!m || m.deleted) return;
    var who = [];
    if (m.lastName) who.push(String(m.lastName));
    if (m.firstName) who.push(String(m.firstName));
    if (m.middleName) who.push(String(m.middleName));
    var name = who.join(' ').trim();
    if (!name) {
      removeMemorialNow(id);
      return;
    }
    askConfirm('Удалить памятную дату «' + name.slice(0, 80) + '»? Отменить можно стрелкой ↩.').then(function (ok) {
      if (!ok || !state) return;
      removeMemorialNow(id);
    });
  }

  function removeMemorialNow(id) {
    mutate(function () {
      L.removeMemorial(state.memorials, id, Date.now());
    }, 'memorial-delete');
    /* Модалка подтверждения съела исходный тап (нового click уже не
     * будет), но глушим на всякий случай — строка перестроена. */
    try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
    lastAction = 'памятная дата удалена';
    renderStatus();
  }

  /* Удалить выполненные — с подтверждением (кнопка в шапке и в ⚙). */
  function askClearDone() {
    /* Выполненных нет — и корзина, и пункт меню ничего не удаляют:
     * пустое окно подтверждения только мешает (тап по 🗑 в шапке).
     * v215: сметаем всё, что показано выполненным — обычные задачи
     * (первая страница) И сработавшие планы (вторая, секция
     * «Выполнено»): раньше брался doneList (status === 'done') и
     * сработавший план, показанный выполненным с v214, корзине не
     * попадал. Дочки сработавших — независимые задачи, их не трогаем. */
    if (!L.doneShownList(state.tasks).length) return;
    var shown = L.doneShownList(state.tasks);
    var hasPlan = false;
    for (var i = 0; i < shown.length; i++) {
      if (L.isPlanned(shown[i])) { hasPlan = true; break; }
    }
    askConfirm(hasPlan ? 'Удалить все выполненные задачи и планы?'
      : 'Удалить все выполненные задачи?').then(function (ok) {
      if (!ok) return;
      mutate(function () {
        L.doneShownList(state.tasks).forEach(function (t) { L.removeTask(state.tasks, t.id); });
      }, 'delete-many');
    });
  }

  /* --- Страница планирования #planPage (ФАЗА 1, FR-95) ---
   * Вторая страница: кнопка 📅 в шапке открывает (pushState + показ),
   * «Назад» и системная Назад закрывают (history.back / popstate).
   * На странице: поле создания (#planInput + дата #planDateInput,
   * Enter создаёт план — название и дата обязательны), строки планов
   * (#planLines через renderPlanLines с src 'plan'), правка названия —
   * инлайн (clarifyTask), удаление — askDeleteTask (tombstone,
   * с подтверждением; пустая — сразу). Все мутации — через mutate;
   * создание + дата — один mutate (один шаг истории). Выбор цели —
   * селект #planTargetSel под формой (ФАЗА 2, FR-100); час срабатывания
   * и краевые цели — фаза 3. Индикатор «сработала» —
   * только отображение (planFired!==0, класс fired у метки). */

  /* Скролл-пин основного списка: где были — туда и вернулись. */
  var planScrollY = 0;

  function showPlanPage() {
    var pg = el('planPage');
    if (!pg) return;
    var gm = el('gearMenu');
    if (gm) gm.classList.remove('open');
    try { planScrollY = window.pageYOffset || 0; } catch (x) { planScrollY = 0; }
    if (!pg.classList.contains('open')) pg.classList.add('open');
    /* v257: главный документ на верх — нативный «потяни вниз — обнови»
     * (Chrome) цепляется от #planScroll к корню и срабатывает сразу;
     * позиция сохранена в planScrollY, вернётся в hidePlanPage. */
    try { window.scrollTo(0, 0); } catch (x) {}
    /* Черновик поля — восстановить при открытии (пишется на каждый
     * input). Строго ПОСЛЕ показа страницы: autosize на display:none
     * меряет scrollHeight = 0 и поле схлопывается в 0px (v224). */
    try {
      if (typeof localStorage !== 'undefined') {
        var d = localStorage.getItem(PLANFIELD_KEY);
        var pi = el('planInput');
        if (pi && d != null) {
          pi.value = d;
          autosize(pi);
        }
      }
    } catch (x) {}
    render();
    /* v210: фокус в поле создания НЕ ставим — страница открывается без
     * клавиатуры (она закрывала полсписка); курсор — по тапу в поле. */
  }

  function hidePlanPage() {
    var pg = el('planPage');
    if (!pg || !pg.classList.contains('open')) return;
    pg.classList.remove('open');
    try { window.scrollTo(0, planScrollY); } catch (x) {}
  }

  function openPlanPage() {
    showPlanPage();
    /* v256 (А): перезагрузка сохраняет history.state/hash, но boot страницу
     * не открывает — повторное открытие пушит ДУБЛЬ записи, и ← попадает
     * на старую {page:'plan'} (popstate заново показывает — «назад не
     * работает», нужно 2–3 нажатия). Запись уже наша (state или hash
     * после сброса state в boot) — replaceState, стек не растёт. */
    try {
      var st = window.history.state;
      if ((st && st.page === 'plan') || window.location.hash === '#plan') {
        window.history.replaceState({ page: 'plan' }, '', '#plan');
      } else {
        window.history.pushState({ page: 'plan' }, '', '#plan');
      }
    } catch (x) {}
  }

  /* --- Страница памятных дат #memorialPage (T-ANNIV-03a, FR-106) ---
   * Каркас: открытие/закрытие как у планов — pushState/popstate с
   * якорем #memorial, «Назад» через history.back, скролл-пин основного
   * списка. Строки, шильдики, поиск и модалка записи — T-ANNIV-03b/06. */
  var memScrollY = 0;

  function showMemorialPage() {
    var pg = el('memorialPage');
    if (!pg) return;
    var gm = el('gearMenu');
    if (gm) gm.classList.remove('open');
    var mm = el('memorialMenu');
    if (mm) mm.classList.remove('open');
    try { memScrollY = window.pageYOffset || 0; } catch (x) { memScrollY = 0; }
    if (!pg.classList.contains('open')) pg.classList.add('open');
    /* v257: как у планов — документ на верх для нативного PTR. */
    try { window.scrollTo(0, 0); } catch (x) {}
    /* Строго ПОСЛЕ показа: autosize на display:none меряет scrollHeight = 0
     * и строки схлопываются (тот же грабль, что у планов v224 — после
     * перезагрузки boot рендерит при закрытой странице). render() пишет и
     * футер FR-113. */
    render();
  }

  function hideMemorialPage() {
    var pg = el('memorialPage');
    if (!pg || !pg.classList.contains('open')) return;
    var mm = el('memorialMenu');
    if (mm) mm.classList.remove('open');
    pg.classList.remove('open');
    try { window.scrollTo(0, memScrollY); } catch (x) {}
  }

  function openMemorialPage() {
    showMemorialPage();
    /* v256 (А): как у планов — запись уже наша → replaceState, без дубля
     * (иначе после перезагрузки ← закрывает со 2–3-го нажатия). */
    try {
      var st = window.history.state;
      if ((st && st.page === 'memorial') || window.location.hash === '#memorial') {
        window.history.replaceState({ page: 'memorial' }, '', '#memorial');
      } else {
        window.history.pushState({ page: 'memorial' }, '', '#memorial');
      }
    } catch (x) {}
  }

  /* --- Модалка записи памятной даты (FR-108, D7, T-ANNIV-03b) ---
   * 11 контролов: 9 полей + чекбокс подарка + число дней. Окно общее
   * (#modalBox): блок #memorialBox прячется/показывается инлайн, как
   * durCtl/planSetBox — инлайн-форм на странице памятных дат нет (D7).
   * Обязательны lastName и firstName (ответ хозяина 2А): без них
   * сохранение не проходит, красная рамка на первом не хватающем поле.
   * Маски: ДД.ММ.ГГГГ (общий fmtExpDigits) и ММ.ДД (своя, 4 цифры);
   * битая полная дата (31.02, 29.02 невисокосного) — красная рамка,
   * подмены на месяц-число нет (судья L.normPlanDate). Черновиков полей
   * не пишем (как askPlanDate): замер — строковый autosize, записи в
   * localStorage здесь нет — грабли 52/53 не касаются. */
  var MEM_FIELDS = ['short', 'lastName', 'firstName', 'middleName',
    'birthDate', 'birthDay', 'relation', 'deathDate', 'deathDay'];
  var MEM_IDS = {
    short: 'memShort', lastName: 'memLastName', firstName: 'memFirstName',
    middleName: 'memMiddleName', birthDate: 'memBirthDate',
    birthDay: 'memBirthDay', relation: 'memRelation',
    deathDate: 'memDeathDate', deathDay: 'memDeathDay'
  };
  var MEM_REQUIRED = ['lastName', 'firstName'];
  var MEM_FULLDATE = ['birthDate', 'deathDate'];
  var MEM_MONTHDAY = ['birthDay', 'deathDay'];

  function memEls() {
    var out = {};
    for (var i = 0; i < MEM_FIELDS.length; i++) {
      var e = el(MEM_IDS[MEM_FIELDS[i]]);
      if (!e) return null;
      out[MEM_FIELDS[i]] = e;
    }
    return out;
  }

  /* Месяц/число 'ММ.ДД' — судья как L.normMonthDay (тот в api не
   * экспортирован): месяц 1..12, день 1..31, битое — ''. Пустое — ок
   * (поле опционально, полная дата главнее). */
  function memNormDay(s) {
    var v = String(s == null ? '' : s).trim();
    var mm = /^(\d{2})\.(\d{2})$/.exec(v);
    if (!mm) return '';
    var mo = parseInt(mm[1], 10), d = parseInt(mm[2], 10);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(mo) + '.' + p(d);
  }

  /* Маска ММ.ДД: цифры и авто-точка после 2-й, максимум 4 — хвост
   * fmtExpDigits (год) здесь не нужен; каретка — общий expCaret. */
  function fmtMemDayDigits(d) {
    d = String(d == null ? '' : d).replace(/\D/g, '').slice(0, 4);
    var out = d.slice(0, 2);
    if (d.length >= 2) out += '.';
    if (d.length > 2) out += d.slice(2, 4);
    return out;
  }

  function memMaskDo(inp, which) {
    if (!inp) return;
    try { inp.classList.remove('err'); } catch (x) {}
    if (!window.EBSettings || !window.EBSettings.expCaret) return;
    var pos = null;
    try { pos = inp.selectionStart; } catch (x) { pos = null; }
    var before = inp.value, db = 0;
    if (pos != null) db = before.slice(0, pos).replace(/\D/g, '').length;
    var fmt = which === 'day' ? fmtMemDayDigits(before)
      : (window.EBSettings.fmtExpDigits ? window.EBSettings.fmtExpDigits(before) : before);
    if (fmt !== before) {
      inp.value = fmt;
      if (pos != null) window.EBSettings.expCaret(inp, fmt, db);
    }
  }

  /* Backspace через авто-точку стирает цифру, а не точку (v146-паттерн). */
  function memMaskBackspace(e, inp, which) {
    if (!e || e.key !== 'Backspace') return;
    if (!inp || !window.EBSettings || !window.EBSettings.expCaret) return;
    var s = null, en = null;
    try { s = inp.selectionStart; en = inp.selectionEnd; } catch (x) { return; }
    if (s == null || s !== en || s === 0) return;
    if (inp.value.charAt(s - 1) !== '.') return;
    if (e.preventDefault) e.preventDefault();
    var digits = inp.value.replace(/\D/g, '');
    var dc = inp.value.slice(0, s).replace(/\D/g, '').length;
    var raw = digits.slice(0, dc - 1) + digits.slice(dc);
    var fmt = which === 'day' ? fmtMemDayDigits(raw)
      : (window.EBSettings.fmtExpDigits ? window.EBSettings.fmtExpDigits(raw) : raw);
    inp.value = fmt;
    window.EBSettings.expCaret(inp, fmt, dc - 1);
  }

  function memFlagErr(inp) {
    if (!inp) return;
    try { inp.classList.add('err'); } catch (x) {}
    try { inp.focus(); } catch (x) {}
  }

  /* Подпись флага напоминания (v265): заполнены дата ИЛИ месяц/число
   * смерти — «Напомнить о дате упоминания» (окно к годовщине смерти),
   * иначе — «Напомнить о подарке» (к дню рождения). Живой пересчёт по
   * вводу в поля смерти + при открытии окна (ответ хозяина 2А). */
  function memGiftLabel() {
    var lbl = el('memGiftLblTxt'), gDays = el('memGiftDays');
    var dd = el('memDeathDate'), dm = el('memDeathDay');
    var death = !!((dd && L.normPlanDate(String(dd.value || ''))) ||
      (dm && memNormDay(String(dm.value || ''))));
    if (lbl) {
      lbl.textContent = death ? 'Напомнить о дате упоминания'
        : 'Напомнить о подарке';
    }
    if (gDays) {
      gDays.setAttribute('aria-label', death
        ? 'Дней до даты упоминания для подготовки'
        : 'Дней до дня рождения для подарка');
    }
  }

  /* Подписка поля: маска по типу, гашение ошибки, Enter = сохранение
   * (старый iOS Chrome Enter из поля сам не превратит). Обработчики
   * снимаются при закрытии — окно одно на все окна (паттерн askPlanDate). */
  function memWireField(e, ok) {
    if (!e) return;
    e.oninput = function () {
      if (e.id === 'memBirthDate' || e.id === 'memDeathDate') memMaskDo(e, 'date');
      else if (e.id === 'memBirthDay' || e.id === 'memDeathDay') memMaskDo(e, 'day');
      else { try { e.classList.remove('err'); } catch (x) {} }
      if (e.id === 'memDeathDate' || e.id === 'memDeathDay') memGiftLabel();
      if (e.tagName === 'TEXTAREA') autosize(e);
    };
    e.onkeydown = function (ev) {
      if (!ev) return;
      if (ev.key === 'Enter' && !ev.shiftKey) {
        if (ev.preventDefault) ev.preventDefault();
        if (ok && ok.onclick) ok.onclick();
        return;
      }
      if (ev.key === 'Backspace') {
        if (e.id === 'memBirthDate' || e.id === 'memDeathDate') memMaskBackspace(ev, e, 'date');
        else if (e.id === 'memBirthDay' || e.id === 'memDeathDay') memMaskBackspace(ev, e, 'day');
        /* Маска через preventDefault не шлёт input — подпись даты
         * смерти пересчитываем сами (v265). */
        if (e.id === 'memDeathDate' || e.id === 'memDeathDay') memGiftLabel();
      }
    };
  }

  function openMemorialModal() { askMemorial(null); }

  /* Правка записи: свайп вправо по строке (FR-112, T-ANNIV-04) и любые
   * будущие точки входа — то же окно, предзаполненное текущими значениями. */
  function openMemorialEdit(id) {
    if (!id || !state) return;
    if (!L.getMemorial(state.memorials, id)) return;
    askMemorial(id);
  }

  function askMemorial(id) {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    var box = el('memorialBox');
    var f = memEls();
    if (!back || !text || !ok || !cancel || !box || !f) return;
    var rec = null;
    if (id) {
      if (!state) return;
      rec = L.getMemorial(state.memorials, id);
      if (!rec) return;
    }
    var title = 'Новая памятная дата';
    if (rec) {
      var who = [];
      if (rec.lastName) who.push(String(rec.lastName));
      if (rec.firstName) who.push(String(rec.firstName));
      if (rec.middleName) who.push(String(rec.middleName));
      title = 'Правка: ' + who.join(' ');
    }
    text.textContent = title;
    if (input) input.style.display = 'none';
    if (clearBtn) { clearBtn.style.display = 'none'; clearBtn.onclick = null; }
    ok.textContent = 'Сохранить';
    for (var i = 0; i < MEM_FIELDS.length; i++) {
      var k = MEM_FIELDS[i], e = f[k];
      e.value = rec ? String(rec[k] == null ? '' : rec[k]) : '';
      e.classList.remove('err');
    }
    var gOn = el('memGiftOn'), gDays = el('memGiftDays');
    if (gOn) gOn.checked = !!(rec && rec.giftOn);
    if (gDays) {
      gDays.value = rec && rec.giftOn && rec.giftDays != null ? String(rec.giftDays) : '';
      gDays.classList.remove('err');
    }
    for (i = 0; i < MEM_FIELDS.length; i++) memWireField(f[MEM_FIELDS[i]], ok);
    if (gDays) memWireField(gDays, ok);
    /* Подпись флага — по уже заполненным полям смерти (v265). */
    memGiftLabel();
    box.style.display = 'block';
    back.classList.add('open');
    /* v260: autosize строго ПОСЛЕ показа (как черновик поля плана) —
     * иначе замер идёт по display:none, высота схлопывается и текст в
     * предзаполненных textarea обрезается. Прокрутка — на верх: у #memorialBox
     * общий DOM, прошлая позиция переживала закрытие. */
    for (i = 0; i < MEM_FIELDS.length; i++) {
      var fe = f[MEM_FIELDS[i]];
      if (fe && fe.tagName === 'TEXTAREA') autosize(fe);
    }
    try { box.scrollTop = 0; } catch (x) {}
    /* Окно выше клавиатуры (v208): хвост visualViewport — в paddingBottom
     * модалки, снимается при закрытии. Фокуса при открытии не ставим —
     * клавиатура не выскакивает (как на странице плана, v210). */
    modalKbWatch(true);
    ok.onclick = function () { memSave(id, f); };
    cancel.onclick = function () { closeMemorialModal(); };
  }

  function closeMemorialModal() {
    var back = el('modalBack'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    var box = el('memorialBox');
    var f = memEls();
    if (box) {
      box.style.display = 'none';
      /* v260: сброс прокрутки при закрытии — страховка (основной сброс
       * при открытии в askMemorial). */
      try { box.scrollTop = 0; } catch (x) {}
    }
    if (f) {
      for (var i = 0; i < MEM_FIELDS.length; i++) {
        var e = f[MEM_FIELDS[i]];
        e.oninput = null;
        e.onkeydown = null;
        e.classList.remove('err');
      }
    }
    var gDays = el('memGiftDays');
    if (gDays) { gDays.oninput = null; gDays.onkeydown = null; gDays.classList.remove('err'); }
    if (back) { back.classList.remove('open'); back.style.paddingBottom = ''; }
    modalKbWatch(false);
    if (ok) { ok.onclick = null; ok.textContent = 'OK'; }
    if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
    if (clearBtn) { clearBtn.onclick = null; clearBtn.style.display = 'none'; clearBtn.textContent = 'Очистить'; }
    if (input) { input.style.display = ''; input.value = ''; }
  }

  /* Те же значения, что уже в записи? Без изменений мутации нет:
   * шаг истории и свежий ts не плодятся впустую. */
  function memSame(rec, patch) {
    for (var i = 0; i < MEM_FIELDS.length; i++) {
      var k = MEM_FIELDS[i];
      if (String(rec[k] == null ? '' : rec[k]) !== String(patch[k] == null ? '' : patch[k])) {
        return false;
      }
    }
    if (!!rec.giftOn !== !!patch.giftOn) return false;
    if (rec.giftOn) {
      var cd = rec.giftDays == null ? '' : String(rec.giftDays);
      var nd = patch.giftDays == null ? '' : String(patch.giftDays);
      if (cd !== nd) return false;
    }
    return true;
  }

  function memSave(id, f) {
    if (!f || !state) return;
    for (var i = 0; i < MEM_FIELDS.length; i++) f[MEM_FIELDS[i]].classList.remove('err');
    /* Обязательны фамилия и имя (ответ хозяина 2А): первое не хватающее
     * поле краснеет, сохранение не проходит. */
    for (i = 0; i < MEM_REQUIRED.length; i++) {
      var rk = MEM_REQUIRED[i];
      if (!String(f[rk].value || '').trim()) { memFlagErr(f[rk]); return; }
    }
    /* Полная дата главнее месяца/числа; битая (31.02, 29.02 невисокосного)
     * — красная рамка, подмены на ММ.ДД нет (FR-108). */
    var dates = {};
    for (i = 0; i < MEM_FULLDATE.length; i++) {
      var dk = MEM_FULLDATE[i];
      var dv = String(f[dk].value || '').trim();
      if (dv && !L.normPlanDate(dv)) { memFlagErr(f[dk]); return; }
      dates[dk] = dv ? L.normPlanDate(dv) : '';
    }
    for (i = 0; i < MEM_MONTHDAY.length; i++) {
      var gk = MEM_MONTHDAY[i];
      var gv = String(f[gk].value || '').trim();
      if (gv && !memNormDay(gv)) { memFlagErr(f[gk]); return; }
      dates[gk] = gv ? memNormDay(gv) : '';
    }
    var gOn = el('memGiftOn'), gDays = el('memGiftDays');
    var giftOn = !!(gOn && gOn.checked);
    var giftDays = gDays ? String(gDays.value || '').trim() : '';
    if (giftOn && !giftDays) {
      /* Пустой срок подарка = 7 дней (ответ хозяина 4А): значение и в
       * форму, и в запись. */
      giftDays = '7';
      if (gDays) gDays.value = '7';
    }
    var patch = {
      short: String(f.short.value || ''),
      lastName: String(f.lastName.value || ''),
      firstName: String(f.firstName.value || ''),
      middleName: String(f.middleName.value || ''),
      relation: String(f.relation.value || ''),
      birthDate: dates.birthDate, birthDay: dates.birthDay,
      deathDate: dates.deathDate, deathDay: dates.deathDay,
      giftOn: giftOn,
      giftDays: giftOn ? giftDays : null
    };
    var rec = id ? L.getMemorial(state.memorials, id) : null;
    if (id && !rec) { closeMemorialModal(); return; }
    if (rec && memSame(rec, patch)) { closeMemorialModal(); return; }
    var dateChanged = !!rec && (dates.birthDate !== String(rec.birthDate || '') ||
      dates.birthDay !== String(rec.birthDay || '') ||
      dates.deathDate !== String(rec.deathDate || '') ||
      dates.deathDay !== String(rec.deathDay || ''));
    closeMemorialModal();
    if (id) {
      /* FR-111: при правке даты сбрасываем гейт — иначе новая дата не
       * сработает в этом же окне (v205-паттерн). */
      if (dateChanged) planGateKey = '';
      lastAction = 'памятная дата изменена';
      mutate(function () { L.clarifyMemorial(state.memorials, id, patch); }, 'memorial-edit');
    } else {
      lastAction = 'памятная дата создана';
      var made = null;
      mutate(function () { made = L.createMemorial(state.memorials, patch, Date.now()); }, 'memorial-create');
      /* v264: новая запись — в центр экрана с обводкой на 3 секунды,
       * чтобы глазами видеть: дата создалась (FR-109). */
      if (made && window.EBSearch) window.EBSearch.flashHit(made.id, 'memorial');
    }
  }

  /* Черновик поля создания плана — запись на каждый input.
   * Рост — строковый схлоп-замер v226; v228 (грабль 53): автозамер
   * ПЕРЕД setItem — при полной квоте запись падала, поле замирало. */
  function savePlanDraft() {
    try {
      if (typeof localStorage === 'undefined') return;
      var pi = el('planInput');
      if (!pi) return;
      autosize(pi);
      try { localStorage.setItem(PLANFIELD_KEY, pi.value); } catch (e) {}
    } catch (x) {}
  }

  function clearPlanDraft() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(PLANFIELD_KEY);
    } catch (x) {}
  }

  /* Создать план из шапки страницы: название + дата обязательны
   * (проверяет L.createPlan — без даты/названия вернёт null и ничего
   * не тронет). Один mutate — один шаг истории. */
  function createPlanFromForm() {
    if (!state) return;
    var ti = el('planInput'), di = el('planDateInput');
    var title = ti ? ti.value : '', dateStr = di ? di.value : '';
    lastAction = 'план создан';
    var made = null;
    var rp = formRepeatCtl ? formRepeatCtl.get() : null;
    mutate(function () {
      made = L.createPlan(state.tasks, title, dateStr, Date.now(), { repeat: rp });
    }, 'create');
    if (!made) {
      lastAction = 'план: нужны название и дата ДД.ММ.ГГГГ';
      renderStatus();
      /* Громко, а не только строкой в подвале (его закрывает клавиатура):
       * красная рамка на поле, КОТОРОГО не хватает (v199) — пустое
       * название при заполненной дате красит название, а не дату.
       * Название — первым: без него не бывает планов, дата бывает
       * некорректной. Снимается при вводе в любое поле. */
      var di2 = el('planDateInput');
      var ti2 = el('planInput');
      var titleMissing = !String(title || '').trim();
      var badField = titleMissing ? (ti2 || di2) : (di2 || ti2);
      try {
        if (ti2) ti2.classList.remove('err');
        if (di2) di2.classList.remove('err');
      } catch (x) {}
      if (badField) {
        try { badField.classList.add('err'); } catch (x) {}
        if (badField.focus) { try { badField.focus(); } catch (x) {} }
      }
      return;
    }
    if (ti) { ti.value = ''; autosize(ti); }
    if (di) {
      di.value = '';
      try { di.classList.remove('err'); } catch (x) {}
      hideWdBadge(di);
    }
    try { var ti3 = el('planInput'); if (ti3) ti3.classList.remove('err'); } catch (x) {}
    clearPlanDraft();
    /* Повтор — на один план: после создания гасим чекбокс, чтобы не
     * накапливался молча (следующий план — без повтора, как раньше). */
    if (formRepeatCtl) formRepeatCtl.set(null);
    renderStatus();
    /* Вариант А (v275): при успешном создании клавиатура закрывается —
     * как в памятных датах: без фокуса поздний scroll-into-view браузера
     * не откатывает центровку, и клавиатура не прячет строку под собой.
     * Ошибка (!made) blur не делает — курсор в поле правки остаётся. */
    try {
      var ae = document.activeElement;
      if (ae && ae.blur) ae.blur();
    } catch (x) {}
    if (made && window.EBSearch) {
      window.EBSearch.flashHit(made.id, 'plan');
      /* Клавиатура закрывается с анимацией (сотни мс): первый заход центрирует
       * по ещё сжатому вьюпорту, повтор — по уже полному экрану. */
      setTimeout(function () {
        try {
          if (window.EBSearch && window.EBSearch.flashId() === made.id) {
            window.EBSearch.flashHit(made.id, 'plan');
          }
        } catch (x) {}
      }, 400);
    }
  }

  /* Бейдж дня недели в поле даты (v221): пилюля справа внутри поля
   * (форма #planDateWd, модалка #modalDateWd — по id поля). Показываем
   * ТОЛЬКО при календарно верной полной дате: L.weekdayName возвращает
   * '' и для неполной («05.10.20»), и для битой («31.02.2026»). Вместе
   * с текстом поле получает .has-wd — padding-right, чтобы цифры не
   * уезжали под бейдж. */
  function wdBadgeEl(inp) {
    if (!inp) return null;
    return el(inp.id === 'modalInput' ? 'modalDateWd' : 'planDateWd');
  }

  function setWdBadge(inp) {
    var b = wdBadgeEl(inp);
    if (!b) return;
    var txt = '';
    try { txt = (L && L.weekdayName) ? L.weekdayName(inp.value) : ''; } catch (x) { txt = ''; }
    b.textContent = txt;
    if (txt) { b.classList.add('on'); inp.classList.add('has-wd'); }
    else { b.classList.remove('on'); inp.classList.remove('has-wd'); }
  }

  function hideWdBadge(inp) {
    var b = wdBadgeEl(inp);
    if (b) { b.textContent = ''; b.classList.remove('on'); }
    if (inp) inp.classList.remove('has-wd');
  }

  /* Маска даты плана — те же fmtExpDigits/expCaret, что у срока токена
   * (общий доступ через window.EBSettings, не копипаста). Поле можно
   * передать аргументом: одна маска обслуживает и форму (#planDateInput),
   * и модалку смены даты (#modalInput, v205). */
  function planDateMaskInput(inp) {
    inp = inp || el('planDateInput');
    if (!inp) return;
    /* Раз пользователь правит — красную ошибку гасим. */
    try { inp.classList.remove('err'); } catch (x) {}
    setWdBadge(inp);
    if (!window.EBSettings || !window.EBSettings.fmtExpDigits) return;
    var pos = null;
    try { pos = inp.selectionStart; } catch (x) { pos = null; }
    var before = inp.value;
    var digitsBefore = 0;
    if (pos != null) digitsBefore = before.slice(0, pos).replace(/\D/g, '').length;
    var fmt = window.EBSettings.fmtExpDigits(before);
    if (fmt !== before) {
      inp.value = fmt;
      if (pos != null && window.EBSettings.expCaret) window.EBSettings.expCaret(inp, fmt, digitsBefore);
    }
  }

  function planDateMaskBackspace(e, inp) {
    if (!e || e.key !== 'Backspace') return;
    inp = inp || el('planDateInput');
    if (!inp || !window.EBSettings || !window.EBSettings.fmtExpDigits) return;
    var s = null, en = null;
    try { s = inp.selectionStart; en = inp.selectionEnd; } catch (x) { return; }
    if (s == null || s !== en || s === 0) return;
    if (inp.value.charAt(s - 1) !== '.') return;
    /* Каретка сразу за авто-точкой: стираем цифру перед ней, а не точку. */
    if (e.preventDefault) e.preventDefault();
    var digits = inp.value.replace(/\D/g, '');
    var dc = inp.value.slice(0, s).replace(/\D/g, '').length;
    inp.value = window.EBSettings.fmtExpDigits(digits.slice(0, dc - 1) + digits.slice(dc));
    if (window.EBSettings.expCaret) window.EBSettings.expCaret(inp, inp.value, dc - 1);
    setWdBadge(inp);
  }

  /* --- Срабатывание: планы и памятные даты (ФАЗА 2, FR-97–98, FR-111) ---
   * Локальный шедулер: boot, возврат на вкладку, сеть, тик 60 сек и
   * каждая правка (save). Работает без сети и ключа. Откладывается до
   * спокойного состояния — не посреди жеста или открытой модалки.
   * Детект (L.dueAll: планы + даты + подарки) читается ПО ЗАМЫКАНИЮ
   * state внутри mutate (FR-98): между решением и применением ничего не
   * асинхронно, но свежий взгляд внутри mutate страхует от подмены
   * состояния. Дочка (FR-98/FR-111): последней в ветке целевой, слот как
   * у Enter, огонь (planFired / lastFired) — той же точкой истории
   * (↩ отменяет и дочку, и отметку). */

  /* Ключ гейта: показали модалку один раз на это событие (список id
   * сработавших, планов и памятных дат); сброс — смена целевой и правка
   * даты события (v205-паттерн, FR-111). Память, не переживает
   * перезагрузку — после неё planFired/lastFired уже стоит, срабатывания
   * нет. */
  var planGateKey = '';
  var planTimer = null;

  function planQuiet() {
    if (isDragActive()) return false;
    var mb = el('modalBack');
    if (mb && mb.classList.contains('open')) return false;
    return true;
  }

  function schedulePlanCheck(ms) {
    if (planTimer) return;
    planTimer = setTimeout(function () {
      planTimer = null;
      checkPlanFires();
    }, ms || 0);
  }

  /* Ситуация срабатывания (только чтение): единый список due-событий
   * (L.dueAll: планы + памятные даты + подарки) + цель. null — нечего
   * делать. targetOk=false — ждущие есть, но цели нет/она бита: по FR-99
   * события ждут, мутируем только при РАБОЧЕЙ цели (иначе каждый тик
   * писал бы state вхолостую). События, у которых нечем делать дочку
   * (пустое имя — мусор данных), выкидываем сразу через диспетчер
   * fireChildTitle: иначе mutate нашёл бы работу пустой и save заводил бы
   * вечную петлю проверка→save→проверка. */
  function planFireRead() {
    if (!state || !state.settings) return null;
    var now = Date.now();
    var all = L.dueAll(state.tasks, state.memorials, state.settings, now);
    var due = [];
    for (var i = 0; i < all.length; i++) {
      var item = all[i];
      if (!item) continue;
      if (!L.fireChildTitle(item, now)) continue;
      due.push(item);
    }
    if (!due.length) return null;
    var tid = String(state.settings.planTargetId || '');
    var target = tid ? L.getTask(state.tasks, tid) : null;
    var ok = !!(target && !target.deleted && !L.isPlanned(target) &&
      target.status !== 'done');
    return { due: due, target: target, targetOk: ok };
  }

  /* Последняя живая строка ветки целевой — под ней и встаёт дочка
   * («последней»: после всех её живых потомков, done-дети живут в
   * своей секции и на посадку не влияют). */
  function planBranchLastId(targetId) {
    var live = lineTasks(), ti = -1, i;
    for (i = 0; i < live.length; i++) {
      if (live[i].id === targetId) { ti = i; break; }
    }
    if (ti === -1) return null;
    var ind = lineIndent(live[ti]), last = targetId;
    for (i = ti + 1; i < live.length; i++) {
      if (lineIndent(live[i]) <= ind) break;
      last = live[i].id;
    }
    return last;
  }

  function checkPlanFires() {
    if (!state) return;
    /* Сначала «есть работа» — и только потом ожидание: иначе тихий
     * 400-мс опрос крутится, когда планов и дат не ждёт. */
    var pre = planFireRead();
    if (!pre) return;
    if (!planQuiet()) { schedulePlanCheck(400); return; }
    /* Краевой FR-99 (фаза 3): события due, но целевая бита — ждущие
     * получают одно окно на событие (гейт с префиксом edge:). */
    if (!pre.targetOk) { planEdgeGate(pre); return; }
    var created = [];
    var firedIds = [];
    var planN = 0, memN = 0;
    var now = Date.now();
    mutate(function () {
      var q = planFireRead();
      if (!q || !q.targetOk) return;
      var target = q.target;
      var tInd = lineIndent(target);
      for (var i = 0; i < q.due.length; i++) {
        var item = q.due[i];
        if (!item) continue;
        /* Памятная дата — обёртка { mem, event }; план — сама задача. */
        var mrec = item.mem && typeof item.mem === 'object' ? item.mem : null;
        if (mrec) { if (mrec.deleted) continue; }
        else if (item.deleted || item.planFired) continue;
        var title = L.fireChildTitle(item, now);
        if (!title) continue;
        var prevId = planBranchLastId(target.id);
        if (!prevId) continue;
        var child = insertTaskAfter(prevId, title, L.planChildIndent(tInd),
          now, false);
        if (!child) continue;
        if (mrec) {
          /* Памятная дата/подарок (FR-111): дочка по шаблону диспетчера,
           * огонь — L.fireMemorial (lastFired = now: обновление без
           * обнуления, защита от дубля; следующий год считает
           * nextMemorialDate сам — дату в запись не пишем, NG-17). */
          L.fireMemorial(mrec, now);
          memN++;
        } else {
          var p = item;
          /* Огонь плана. Дочка уже построена по СТАРОЙ дате (см. выше),
           * дальше либо перевооружаем (повтор v213: nextPlanDate строго
           * после сегодняшнего дня — пропущенные за простой не плодят
           * дочек, Вариант А), либо гасим до ручной перестановки. */
          var rp = L.getRepeat(p);
          if (rp) {
            var np = L.nextPlanDate(p.planDate, rp, now);
            if (np) { p.planDate = np; p.planFired = 0; }
            else p.planFired = now; // битый/исчерпанный повтор — гасим
          } else {
            p.planFired = now;
          }
          p.ts = now;
          p.updatedAt = now;
          planN++;
        }
        created.push(child.title);
        firedIds.push(mrec ? mrec.id : item.id);
      }
      if (!created.length) return;
      /* Цель должна дочку показать: свёрнутая группа — развернуть,
       * предки — тем же ходом (expandForAnchor, как у Enter). */
      if (collapsed[target.id]) { delete collapsed[target.id]; saveCollapsed(); }
      expandForAnchor(target.id, tInd);
      render();
    }, 'plan');
    if (!created.length) return;
    /* Отметка в статусе: только планы / только даты — своими словами,
     * смешанное — оба счётчика (FR-111). */
    if (planN && memN) {
      lastAction = 'сработало: планов ' + planN + ', памятных дат ' + memN;
    } else if (memN) {
      lastAction = memN === 1 ? 'напоминание сработало'
        : 'напоминаний сработало: ' + memN;
    } else {
      lastAction = planN === 1 ? 'план сработал'
        : 'планов сработало: ' + planN;
    }
    renderStatus();
    var key = firedIds.slice().sort().join('|');
    if (key && key !== planGateKey) {
      planGateKey = key;
      askPlanNotify(created);
    }
  }

  /* Модалка о сработавших планах и памятных датах (FR-98/FR-111): одна
   * на событие, список ВСЕХ новых дочек (смешанный), кнопка «Закрыть».
   * Тексты экранируем — заголовки приходят из задач/записей. Закрытие
   * возвращает кнопки под askText/askConfirm (паттерн askInfo) и
   * перепроверяет ждущие. */
  function askPlanNotify(titles) {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    if (!back || !text || !ok) return;
    function esc(s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;')
        .replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    var html = 'Сработали планы и памятные даты:<br>';
    for (var i = 0; i < titles.length; i++) {
      html += '— ' + esc(titles[i]) + (i < titles.length - 1 ? '<br>' : '');
    }
    text.innerHTML = html;
    if (input) input.style.display = 'none';
    if (clearBtn) clearBtn.style.display = 'none';
    if (cancel) cancel.style.display = 'none';
    ok.textContent = 'Закрыть';
    back.classList.add('open');
    ok.onclick = function () {
      back.classList.remove('open');
      ok.onclick = null;
      if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
      if (input) input.style.display = '';
      if (clearBtn) clearBtn.style.display = 'none';
      ok.textContent = 'OK';
      schedulePlanCheck(0);
    };
  }

  /* Окно тревоги целостности (FR-105, v247): «↩ Отменить» (ok) /
   * «Понятно» (cancel). allowUndo=false (синк, вариант А v248) — только
   * «Понятно» (ok), кнопка отмены скрыта. Дефолты кнопок восстанавливаются —
   * иначе следующий askText/askConfirm показал бы наши подписи. */
  function askIntegrity(title, allowUndo) {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
      if (!back || !text || !ok || !cancel) { resolve(false); return; }
      var canUndo = allowUndo !== false;
      text.textContent = String(title == null ? '' : title);
      if (input) input.style.display = 'none';
      if (clearBtn) clearBtn.style.display = 'none';
      if (canUndo) {
        cancel.style.display = '';
        ok.textContent = '↩ Отменить';
        cancel.textContent = 'Понятно';
      } else {
        /* Вариант А: один «Понятно» — откат pull не в истории. */
        cancel.style.display = 'none';
        ok.textContent = 'Понятно';
      }
      back.classList.add('open');
      function done(v) {
        back.classList.remove('open');
        ok.onclick = null;
        cancel.onclick = null;
        ok.textContent = 'OK';
        cancel.textContent = 'Отмена';
        cancel.style.display = '';
        if (input) input.style.display = '';
        if (clearBtn) clearBtn.style.display = 'none';
        resolve(v);
      }
      ok.onclick = function () { done(canUndo); };
      cancel.onclick = function () { done(false); };
    });
  }

  /* --- Краевые целевой (фаза 3, FR-99) ---
   * Планы due, но целевая бита: «нет/удалена/сделана планом» → планы
   * ждут с одним окном «в настройку целевой»; «выполнена» → вопрос:
   * выбрать новую или восстановить текущую. Гейт — тот же planGateKey
   * с префиксом edge: (раз на событие, память на сессию); после
   * назначения/восстановления гейт чистится, ждущие идут своим ходом
   * (сработавшие не пересчитываются — FR-99). */
  function planEdgeGate(pre) {
    var kind = (pre.target && pre.target.status === 'done') ? 'done' : 'none';
    var key = 'edge:' + kind;
    if (key === planGateKey) return;
    planGateKey = key;
    if (kind === 'done') askPlanTargetDone();
    else askPlanTargetMissing();
  }

  /* Увести в настройку целевой: страница плана + окно настроек
   * (v207: селект живёт там) + фокус в селект — выбор и есть
   * повторный проход ждущих (change чистит гейт и будит проверку). */
  function focusPlanTarget() {
    var pg = el('planPage');
    if (!pg || !pg.classList.contains('open')) openPlanPage();
    var back = el('modalBack');
    if (!back || !back.classList.contains('open')) askPlanSettings();
    var sel = el('planTargetSel');
    if (sel && sel.focus) { try { sel.focus(); } catch (x) {} }
  }

  /* Цели нет/она недоступна (удалена, сжатый маркер, сделана планом):
   * одна кнопка ведёт в селект, Отмена — планы просто ждут. */
  function askPlanTargetMissing() {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    if (!back || !text || !ok || !cancel) return;
    text.textContent = 'Планы ждут: целевая не выбрана или недоступна. ' +
      'Выберите задачу обычного списка — в неё лягут сработавшие планы.';
    if (input) input.style.display = 'none';
    if (clearBtn) { clearBtn.style.display = 'none'; clearBtn.onclick = null; }
    cancel.style.display = '';
    ok.textContent = 'Выбрать целевую';
    back.classList.add('open');
    function done() {
      back.classList.remove('open');
      ok.onclick = null; cancel.onclick = null;
      ok.textContent = 'OK';
      schedulePlanCheck(0);
    }
    ok.onclick = function () { done(); focusPlanTarget(); };
    cancel.onclick = function () { done(); };
  }

  /* Целевая выполнена: OK — выбрать новую (селект), «Восстановить» —
   * вернуть текущую статусом todo и положить в неё же ждущие планы
   * (clarifyTask + повторный проход), Отмена — планы ждут. */
  function askPlanTargetDone() {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    if (!back || !text || !ok || !cancel) return;
    text.textContent = 'Целевая задача выполнена. Восстановить её или выбрать новую?';
    if (input) input.style.display = 'none';
    cancel.style.display = '';
    ok.textContent = 'Выбрать новую';
    if (clearBtn) { clearBtn.style.display = ''; clearBtn.textContent = 'Восстановить'; }
    back.classList.add('open');
    function done() {
      back.classList.remove('open');
      ok.onclick = null; cancel.onclick = null;
      if (clearBtn) { clearBtn.onclick = null; clearBtn.textContent = 'Очистить'; clearBtn.style.display = 'none'; }
      ok.textContent = 'OK';
      schedulePlanCheck(0);
    }
    ok.onclick = function () { done(); focusPlanTarget(); };
    if (clearBtn) clearBtn.onclick = function () {
      var tid = state && state.settings ? String(state.settings.planTargetId || '') : '';
      done();
      if (!tid || !state) return;
      var t = L.getTask(state.tasks, tid);
      if (!t || t.deleted || t.status !== 'done') return;
      planGateKey = '';
      lastAction = 'целевая восстановлена';
      mutate(function () { L.clarifyTask(state.tasks, tid, { status: 'todo' }); }, 'undone');
      renderStatus();
      schedulePlanCheck(0);
    };
    cancel.onclick = function () { done(); };
  }

  /* --- Настройки планов (v207): кнопка ⚙ в ряду ↩ ↪ ⓘ шапки ---
   * Целевая и час живут в модалке (#planSetBox, как durCtl у времени):
   * строки больше не тратят место над списком. Контролы живые — change
   * сохраняет сам (обработчики planTargetSel/planHourInput в wire),
   * окно только открывает/закрывает (одна кнопка «Закрыть», паттерн
   * askPlanNotify). Закрытие будит проверку: пока окно было открыто,
   * срабатывание откладывалось (planQuiet). */
  function askPlanSettings() {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    var box = el('planSetBox');
    if (!back || !text || !ok || !box) return;
    text.textContent = 'Настройки планирования';
    if (input) input.style.display = 'none';
    if (clearBtn) { clearBtn.style.display = 'none'; clearBtn.onclick = null; }
    if (cancel) { cancel.style.display = 'none'; cancel.onclick = null; }
    ok.textContent = 'Закрыть';
    box.style.display = 'block';
    back.classList.add('open');
    ok.onclick = function () { closePlanSettings(); };
    /* На iOS клик мимо не закрывает — страхуем и Отменой (скрытой
     * кнопкой виден только «Закрыть», как в уведомлении). */
    if (cancel) cancel.onclick = function () { closePlanSettings(); };
  }

  function closePlanSettings() {
    var back = el('modalBack'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    var box = el('planSetBox');
    if (box) box.style.display = 'none';
    if (back) back.classList.remove('open');
    if (ok) { ok.onclick = null; ok.textContent = 'OK'; }
    if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
    if (clearBtn) { clearBtn.onclick = null; clearBtn.style.display = 'none'; }
    if (input) input.style.display = '';
    schedulePlanCheck(0);
  }

  /* Вопрос про метки времени (FR-104, Q2-А): КАЖДЫЙ раз при «Поделиться
   * папкой», ДО выбора папки. «Да»/«Нет» — к выбору папки (true/false),
   * «Отмена» — выход из флоу (null). Своя модалка: prompt/confirm на
   * iOS вне user-activation блокируются. При закрытии возвращаем всё
   * к дефолтам — иначе следующий askText/askConfirm сломается. */
  function askShareTimes() {
    return new Promise(function (resolve) {
      var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
      var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
      if (!back || !ok || !cancel) { resolve(null); return; }
      text.textContent = 'Добавить метки времени к тексту папки? (например, 1ч 30м)';
      if (input) input.style.display = 'none';
      if (clearBtn) { clearBtn.style.display = ''; clearBtn.textContent = 'Нет'; }
      ok.textContent = 'Да';
      cancel.style.display = '';
      back.classList.add('open');
      function done(v) {
        back.classList.remove('open');
        ok.onclick = null; cancel.onclick = null;
        if (clearBtn) { clearBtn.onclick = null; clearBtn.style.display = 'none'; clearBtn.textContent = 'Очистить'; }
        ok.textContent = 'OK';
        if (input) input.style.display = '';
        resolve(v);
      }
      ok.onclick = function () { done(true); };
      if (clearBtn) clearBtn.onclick = function () { done(false); };
      cancel.onclick = function () { done(null); };
    });
  }

  /* Отправить папку (FR-104, v245): окно выбора папки (паттерн
   * askPlanSettings — инлайн display в #modalBox, кнопка OK —
   * «Отправить»). Флаг меток уже спрошен (askShareTimes), чекбокса в
   * окне нет; папка и флаг НЕ запоминаются (Q8-А) — селект каждый раз
   * заново, первый пункт дефолт. Папок нет — инфо-окно, селект не
   * открываем. Текст собирает L.shareFolderText (корень + живые
   * вложения, отступы от корня), отправка — общим shareOut. */
  function askShareFolder(withTimes) {
    var back = el('modalBack'), text = el('modalText'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    var box = el('shareFolderBox'), sel = el('shareFolderSel');
    if (!back || !text || !ok || !box || !sel || !state) return;
    var folders = L.shareFolderList(state.tasks);
    if (!folders.length) {
      askInfo('Нет папок: ни у одной живой задачи нет вложенных с текстом — отправлять нечего.').then(function () {});
      return;
    }
    sel.innerHTML = '';
    for (var i = 0; i < folders.length; i++) {
      var op = document.createElement('option');
      op.value = folders[i].id;
      op.textContent = String(folders[i].title).slice(0, 120);
      sel.appendChild(op);
    }
    text.textContent = 'Отправить папку';
    if (input) input.style.display = 'none';
    if (clearBtn) { clearBtn.style.display = 'none'; clearBtn.onclick = null; }
    if (cancel) { cancel.style.display = ''; cancel.onclick = function () { closeShareFolder(); }; }
    ok.textContent = 'Отправить';
    box.style.display = 'block';
    back.classList.add('open');
    ok.onclick = function () {
      var id = String(sel.value || '');
      closeShareFolder();
      if (!state || !id) return;
      var txt = L.shareFolderText(state.tasks, id, withTimes);
      if (txt) shareOut(txt);
    };
  }

  /* Закрытие окна папки: восстановить кнопки/поле и спрятать контейнер
   * (паттерн closePlanSettings). ДО shareOut — сквозной клик v151. */
  function closeShareFolder() {
    var back = el('modalBack'), input = el('modalInput');
    var ok = el('modalOk'), cancel = el('modalCancel'), clearBtn = el('modalClear');
    var box = el('shareFolderBox');
    if (box) box.style.display = 'none';
    if (back) back.classList.remove('open');
    if (ok) { ok.onclick = null; ok.textContent = 'OK'; }
    if (cancel) { cancel.onclick = null; cancel.style.display = ''; }
    if (clearBtn) { clearBtn.onclick = null; clearBtn.style.display = 'none'; clearBtn.textContent = 'Очистить'; }
    if (input) input.style.display = '';
  }

  /* Опции цели в селекте страницы плана (FR-100): живые задачи в
   * порядке списка + всегда пункт «(не выбрана)» (пустая цель —
   * норма: планы ждут). Тексты — через textContent (заголовки —
   * пользовательские, в innerHTML их не кладём). */
  function renderPlanTarget() {
    var sel = el('planTargetSel');
    if (!sel || !state || !state.settings) return;
    var cur = String(state.settings.planTargetId || '');
    var live = lineTasks();
    var opts = [{ id: '', label: '(не выбрана)' }];
    var seen = false, i;
    for (i = 0; i < live.length; i++) {
      var t = live[i];
      if (!t.title) continue;
      opts.push({ id: t.id, label: t.title });
      if (t.id === cur) seen = true;
    }
    if (cur && !seen) {
      var ct = L.getTask(state.tasks, cur);
      if (ct && !ct.deleted && !L.isPlanned(ct)) {
        opts.push({
          id: cur,
          label: (ct.title || '(без названия)') + (ct.status === 'done' ? ' ✓' : '')
        });
      } else {
        opts.push({ id: cur, label: '(целевая недоступна)' });
      }
    }
    sel.innerHTML = '';
    for (i = 0; i < opts.length; i++) {
      var op = document.createElement('option');
      op.value = opts[i].id;
      op.textContent = String(opts[i].label).slice(0, 120);
      sel.appendChild(op);
    }
    try { sel.value = cur; } catch (x) {}
    /* Час срабатывания (фаза 3, FR-97): значение из настроек, норма —
     * L.normFireHour (битое показывается как 5). Пока в поле печатают —
     * не затираем (пользовательский фокус). */
    var hi = el('planHourInput');
    if (hi && document.activeElement !== hi) {
      hi.value = String(L.normFireHour(state.settings.planFireHour));
    }
  }

  /* Поиск — отдельным модулем src/search.js (рефакторинг, этап 1):
   * состояние внутри модуля, общее — только через контекст в init.
   * Подсветка дотягивается из render() через EBSearch.currentId(). */

  function wire() {
    /* Настройки — модуль src/settings.js (этап 3): меню ⚙, подменю копий,
     * модалка репозитория. Сюда отдаём только контекст. */
    if (window.EBSettings) window.EBSettings.init({
      on: on,
      getState: function () { return state; },
      mutate: mutate,
      askConfirm: askConfirm,
      doSync: doSync
    });
    /* Диагностика — модуль src/diag.js (этап 2): кнопка и текст там,
     * сюда отдаём только контекст. */
    if (window.EBDiag) window.EBDiag.init({
      on: on, L: L, showInfo: showInfo, renderStatus: renderStatus, fmtWhen: fmtWhen,
      getState: function () { return state; },
      getVersion: function () { return APP_VERSION; },
      getSync: getSyncInfo,
      getLastAction: function () { return lastAction; },
      getBoot: function () { return { error: bootError, stack: bootStack }; },
      getHistoryCounts: function () { return window.EBHistory.counts(); },
      getCollapsed: function () { return collapsed; },
      isDoneHidden: function () { return doneHidden; }
    });

    /* Триггеры синка — модуль src/triggers.js (этап 5): кнопки синка,
     * светофор, возврат на вкладку, сеть. Сюда отдаём только контекст. */
    if (window.EBTriggers) window.EBTriggers.init({
      on: on,
      getState: function () { return state; },
      render: render,
      renderStatus: renderStatus,
      askConfirm: askConfirm,
      getVersion: function () { return APP_VERSION; },
      /* Будильник срабатывания планов (ФАЗА 2): триггеры зовут его на
       * возврате на вкладку, по сети и на тике 60 сек. */
      planCheck: function () { schedulePlanCheck(0); },
      /* v231: синк не рендерит список во время drag'а (гард в doSync). */
      isDragActive: isDragActive
    });

    /* Часы под шапкой: ДД.ММ.ГГГГ ЧЧ:ММ:СС локального времени, раз в
     * секунду. Три плашки (v234 + T-ANNIV-03a): #clockBar — в шапке
     * списка, #planClockBar — в шапке страницы планирования,
     * #memorialClockBar — в шапке страницы памятных дат (вне их
     * скроллеров, при прокрутке не двигаются). */
    function tickClock() {
      try {
        var d = new Date();
        function p(n) { return (n < 10 ? '0' : '') + n; }
        var s = p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + ' '
          + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
        var bars = [el('clockBar'), el('planClockBar'), el('memorialClockBar')];
        for (var i = 0; i < bars.length; i++) if (bars[i]) bars[i].textContent = s;
      } catch (x) {}
    }
    try {
      tickClock();
      setInterval(tickClock, 1000);
    } catch (x) {}

    on('installBtn', 'click', function () {
      if (window._deferredPrompt) {
        window._deferredPrompt.prompt();
        window._deferredPrompt = null;
      } else {
        askConfirm('Установка: в меню браузера выберите «Установить приложение» / «На экран Домой». Понятно?').then(function () {});
      }
    });
    on('shareBtn', 'click', function () {
      shareOut(L.shareText(state.tasks));
    });
    on('shareAppBtn', 'click', function () {
      shareOut(window.location.href);
    });
    /* Отправить папку (FR-104): вопрос про метки (каждый раз, до выбора)
     * → окно выбора папки → текст → общий shareOut. */
    on('shareFolderBtn', 'click', function () {
      askShareTimes().then(function (v) {
        if (v === null) return;
        askShareFolder(v === true);
      });
    });
    /* Поиск — модуль src/search.js (этап 1): подписки внутри init,
     * сюда отдаём только контекст (всё изменяемое — через геттеры). */
    if (window.EBSearch) window.EBSearch.init({
      on: on, L: L, render: render,
      getState: function () { return state; },
      lineTasks: lineTasks, lineIndent: lineIndent,
      getCollapsed: function () { return collapsed; },
      saveCollapsed: saveCollapsed,
      isDoneHidden: function () { return doneHidden; },
      toggleDoneHidden: toggleDoneHidden
    });
    /* Страница планирования (ФАЗА 1): открытие по 📅, закрытие по
     * «Назад» (history.back) и системной кнопке (popstate → основной
     * вид). Все подписки — только через on(). */
    on('planBtn', 'click', function () { openPlanPage(); });
    on('planBack', 'click', function () {
      try { window.history.back(); } catch (x) { hidePlanPage(); }
    });
    /* Страница памятных дат (FR-106): открытие по 🗓, закрытие по
     * «Назад» (history.back) и системной кнопке (popstate ниже).
     * 🔍 (поиск) — T-ANNIV-06. ⚙ (v258) — меню #memorialMenu (как
     * #gearMenu): «Целевая» → askPlanSettings, «Диагностика» — в diag. */
    on('memorialBtn', 'click', function () { openMemorialPage(); });
    on('memorialBack', 'click', function () {
      try { window.history.back(); } catch (x) { hideMemorialPage(); }
    });
    on('memorialAddBtn', 'click', function () { openMemorialModal(); });
    on('memorialSetBtn', 'click', function () {
      var m = el('memorialMenu');
      if (m) m.classList.toggle('open');
    });
    on('memorialTargetBtn', 'click', function () {
      var m = el('memorialMenu');
      if (m) m.classList.remove('open');
      askPlanSettings();
    });
    on('planSearchBtn', 'click', function () { 
      if (window.EBSearch) window.EBSearch.openSearch(); 
    });
    on('planInput', 'input', function () {
      /* Раз пользователь правит — красную ошибку гасим (v199). */
      var t = el('planInput');
      if (t) { try { t.classList.remove('err'); } catch (x) {} }
      savePlanDraft();
    });
    /* Составной ввод (Gboard и т.п.): как у строк списка — финальный
     * замер на compositionend (v226). */
    on('planInput', 'compositionend', function () { savePlanDraft(); });
    /* Вставка из буфера (v223): как у строк списка — отложенный замер,
     * иначе scrollHeight к моменту input врёт и текст обрезается. */
    on('planInput', 'paste', function () {
      setTimeout(function () { savePlanDraft(); }, 0);
    });
    on('planInput', 'keydown', function (e) {
      if (!e || e.key !== 'Enter') return;
      if (e.preventDefault) e.preventDefault();
      /* Enter в названии: дата уже есть — создаём; нет — ведём в дату. */
      var dv = el('planDateInput');
      if (dv && String(dv.value || '').trim()) createPlanFromForm();
      else if (dv && dv.focus) { try { dv.focus(); } catch (x) {} }
    });
    on('planAddBtn', 'click', function () { createPlanFromForm(); });
    on('planInput', 'keydown', function (e) {
      if (e && e.key === 'Enter') {
        if (e.preventDefault) e.preventDefault();
        createPlanFromForm();
      }
    });
    on('planDateInput', 'input', function () { planDateMaskInput(); });
    on('planDateInput', 'keydown', function (e) {
      if (e && e.key === 'Enter') {
        if (e.preventDefault) e.preventDefault();
        createPlanFromForm();
        return;
      }
      planDateMaskBackspace(e);
    });
    /* Повтор (v213): два комплекта контролов — форма создания и модалка
     * даты (заполняется там же при открытии). */
    formRepeatCtl = makeRepeatControls('planRepeat');
    dateRepeatCtl = makeRepeatControls('dateRepeat');
    /* Выбор цели (ФАЗА 2, FR-100): локально (save пишет settings,
     * в payload синка они не входят), гейт уведомлений сброшен,
     * повторный проход ждущих — как в FR-99 после назначения. */
    on('planTargetSel', 'change', function () {
      var sel = el('planTargetSel');
      if (!sel || !state || !state.settings) return;
      var v = String(sel.value || '');
      if (v === String(state.settings.planTargetId || '')) return;
      state.settings.planTargetId = v;
      planGateKey = '';
      save();
      renderPlanTarget();
      lastAction = 'целевая планов изменена';
      renderStatus();
      schedulePlanCheck(0);
    });
    /* Настройки планов (v207): ⚙ в ряду шапки плана открывает модалку
     * с целевой и часом (строки живут в #planSetBox). */
    on('planSetBtn', 'click', function () { askPlanSettings(); });
    /* Час срабатывания (фаза 3, FR-97): нормализация L.normFireHour
     * (битое/пустое → 5), локально (settings не в payload синка), один
     * save только при реальном изменении + немедленный проход ждущих:
     * порог сместился — «вчерашние» планы могли стать due. */
    on('planHourInput', 'change', function () {
      var hi = el('planHourInput');
      if (!hi || !state || !state.settings) return;
      var nv = L.normFireHour(hi.value);
      hi.value = String(nv);
      if (nv === L.normFireHour(state.settings.planFireHour)) return;
      state.settings.planFireHour = nv;
      save();
      lastAction = 'час срабатывания изменён';
      renderStatus();
      schedulePlanCheck(0);
    });
    /* Будильники срабатывания — модуль триггеров (территория возврата
     * на вкладку/сети/тика): отдаём ему schedulePlanCheck как planCheck
     * (ФАЗА 2, FR-97); до загрузки состояния проверка молчит. */
    window.addEventListener('popstate', function (e) {
      var pg = (e && e.state && e.state.page) || '';
      if (pg === 'plan') showPlanPage();
      else hidePlanPage();
      /* Системная «Назад» при открытой странице памятных дат (FR-106):
       * якорь #memorial, как у #plan. Страницы не пересекаются — при
       * плане показ memorial закрыт и наоборот. */
      if (pg === 'memorial') showMemorialPage();
      else hideMemorialPage();
    });
    on('clearDone', 'click', function () { askClearDone(); });
    on('purgeBtn', 'click', function () { askPurgeTombs(); });
    on('purgeAllBtn', 'click', function () { askPurgeAllTombs(); });
    on('restoreBtn', 'click', function () {
      if (!state) return;
      var info = window.EBStore.backupInfo ? window.EBStore.backupInfo() : null;
      if (!info) {
        askInfo('Локальная копия пока не создавалась').then(function () {});
        return;
      }
          askConfirm('Заменить текущие задачи локальной копией (состояние до последнего сохранения)? Отменить можно стрелкой ↩.')
        .then(function (yes) {
          if (!yes || !state) return;
          var restored = window.EBStore.restoreBackup ? window.EBStore.restoreBackup() : null;
          if (!restored) return;
          mutate(function () {
            /* Пропавшие хоронятся tombstone'ом, иначе синк воскресит их.
             * Оба массива (FR-107/D3): иначе union-синк воскресил бы
             * удалённые памятные даты — та же яма, что v113 у задач. */
          state.tasks = L.restoreWithTombstones(state.tasks, restored.tasks, Date.now());
          state.memorials = L.restoreMemorialsWithTombstones(state.memorials, restored.memorials, Date.now());
          state.updatedAt = Date.now();
          ensureStarter();
          }, 'restore');
          lastAction = 'копия восстановлена';
          renderStatus();
        });
    });
    on('pinSaveBtn', 'click', function () {
      if (!state) return;
      var info = window.EBStore.pinInfo ? window.EBStore.pinInfo() : null;
      function doPin() {
        if (window.EBStore.savePinNow) window.EBStore.savePinNow(state, APP_VERSION);
        lastAction = 'постоянная копия сохранена';
        renderStatus();
      }
      if (!info) { doPin(); return; }
      askConfirm('Заменить постоянную копию от ' + fmtWhen(info.savedAt) + '?')
        .then(function (yes) { if (yes) doPin(); });
    });
    on('pinRestoreBtn', 'click', function () {
      if (!state) return;
      var info = window.EBStore.pinInfo ? window.EBStore.pinInfo() : null;
      if (!info) {
        askInfo('Постоянная копия не создавалась (кнопка «Сделать постоянную копию» ' +
          'или автокопия при обновлении приложения)').then(function () {});
        return;
      }
      askConfirm('Заменить текущие задачи постоянной копией от ' + fmtWhen(info.savedAt) + '? Отменить можно стрелкой ↩.')
        .then(function (yes) {
          if (!yes || !state) return;
          var restored = window.EBStore.restorePin ? window.EBStore.restorePin() : null;
          if (!restored) return;
          mutate(function () {
            /* Пропавшие хоронятся tombstone'ом, иначе синк воскресит их.
             * Оба массива (FR-107/D3) — как в локальной копии выше. */
          state.tasks = L.restoreWithTombstones(state.tasks, restored.tasks, Date.now());
          state.memorials = L.restoreMemorialsWithTombstones(state.memorials, restored.memorials, Date.now());
          state.updatedAt = Date.now();
          ensureStarter();
          }, 'restore');
          lastAction = 'постоянная копия восстановлена';
          renderStatus();
        });
    });
    on('collapseAllBtn', 'click', function () { setAllCollapsed(true); });
    on('expandAllBtn', 'click', function () { setAllCollapsed(false); });
    /* История — модуль src/history.js (этап 4): кнопки и логика там,
     * сюда отдаём только контекст. */
    if (window.EBHistory) window.EBHistory.init({
      on: on, L: L, save: save, render: render, focusAfterHistory: focusAfterHistory,
      getState: function () { return state; },
      isDragActive: isDragActive,
      getCollapsed: function () { return collapsed; },
      isDoneHidden: function () { return doneHidden; },
      setViewState: setViewState
    });
    /* Жесты списка — модуль src/gestures.js (этап 6): свайп, drag за grip,
     * отметка со слайдом, сохранение порядка. Сюда отдаём только контекст. */
    if (window.EBGestures) window.EBGestures.init({
      L: L,
      getState: function () { return state; },
      render: render,
      save: save,
      mutate: mutate,
      lineIndent: lineIndent,
      lineTasks: lineTasks,
      planTasks: planTasks,
      getCollapsed: function () { return collapsed; },
      saveCollapsed: saveCollapsed,
      hasLiveKids: hasLiveKids,
      toggleCollapse: toggleCollapse,
      keepFocusClose: function () {
        if (window.EBRender && window.EBRender.hideKeyboardKeepFocus) {
          return window.EBRender.hideKeyboardKeepFocus();
        }
        return false;
      },
      toggleDoneNow: toggleDoneNow,
      openDuration: openDuration,
      openPlanDate: openPlanDate,
      openMemorialEdit: openMemorialEdit,
      snapFull: snapFull,
      snapTasks: snapTasks,
      pushUndo: pushUndo,
      updateHistoryButtons: updateHistoryButtons,
      INDENT_STEP: INDENT_STEP,
      LINES_GAP: LINES_GAP
    });
    /* Целостность данных (FR-105, v247): окно тревоги + отмена. */
    if (window.EBIntegrity) window.EBIntegrity.init({
      getState: function () { return state; },
      L: L,
      isDragActive: isDragActive,
      askIntegrity: askIntegrity,
      doUndo: function () {
        if (window.EBHistory && window.EBHistory.doUndo) window.EBHistory.doUndo();
      }
    });
    /* Отрисовка списка — модуль src/render.js (этап 7): строки, порядок,
     * секция выполненных, статус. Сюда отдаём только контекст. */
    if (window.EBRender) window.EBRender.init({
      L: L,
      getState: function () { return state; },
      getVersion: function () { return APP_VERSION; },
      getSyncInfo: getSyncInfo,
      getLastAction: function () { return lastAction; },
      getBoot: function () { return { error: bootError, stack: bootStack }; },
      updateHistoryButtons: updateHistoryButtons,
      lineTasks: lineTasks,
      planTasks: planTasks,
      fullList: fullList,
      lineIndent: lineIndent,
      hasLiveKids: hasLiveKids,
      getCollapsed: function () { return collapsed; },
      isDoneHidden: function () { return doneHidden; },
      toggleDoneHidden: toggleDoneHidden,
      snapFull: snapFull,
      pushUndo: pushUndo,
      wireLineInput: wireLineInput,
      deleteEmptyTask: deleteEmptyTask,
      askDeleteTask: askDeleteTask,
      askDeleteMemorial: askDeleteMemorial,
      openDuration: openDuration,
      toggleDoneSlide: toggleDoneSlide,
      wireLineSwipe: wireLineSwipe,
      wireLineDrag: wireLineDrag,
      INDENT_STEP: INDENT_STEP
    });
    /* Стрелки модалки времени (часы ±60, минуты ±5 от общего итога). */
    /* Стрелки модалки времени (v152): слушают pointerup И click. Браузер
     * иногда отменяет click первого тапа после жеста (микроскролл,
     * захват указателя, сдвиг раскладки), а pointerup доезжает всегда —
     * иначе первый «+» молчит, работает только второй. Повтор гасится
     * флагом, как у кнопок свайп-панели. */
    wireDurBtn('durHp', function () { durTot = Math.min(durTot + 60, 59999); durRender(); });
    wireDurBtn('durHm', function () { durTot = Math.max(durTot - 60, 0); durRender(); });
    wireDurBtn('durMp', function () { durTot = Math.min(durTot + 5, 59999); durRender(); });
    wireDurBtn('durMm', function () { durTot = Math.max(durTot - 5, 0); durRender(); });

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      window._deferredPrompt = e;
    });
    /* Возврат на вкладку/сеть — подписки модуля triggers (этап 5):
     * три события возврата (в т.ч. bfcache) и online. */
  }

  function boot() {
    /* v256 (В) + v257: перезагрузка (F5, PTR, SW) сохраняет history.state
     * ({page:'plan'|'memorial'}). Сбрасываем state, чтобы запись не
     * «врала» (popstate заново показал бы закрытую страницу), hash
     * оставляем — open*Page по нему поймёт запись своей и заменит, а не
     * надует дубль (А). Запомненную страницу (v257) открываем снова
     * ПОСЛЕ загрузки данных — сброс на главный, затем быстрый
     * автоматический возврат. Hash без state (ссылка #memorial/#plan
     * извне) — наоборот, чистим: иначе open*Page replaceState'ом
     * переписал бы САМУ первую запись сессии и ← закрывал бы страницу
     * только выходом из приложения. */
    var restorePage = '';
    try {
      var hs = window.history.state;
      if (hs && hs.page) {
        restorePage = hs.page === 'plan' || hs.page === 'memorial' ? hs.page : '';
        window.history.replaceState(null, '', window.location.href);
      } else if (window.location.hash === '#plan' ||
                 window.location.hash === '#memorial') {
        window.history.replaceState(null, '',
          window.location.pathname + window.location.search);
      }
    } catch (x) {}
    wire();
    /* Клавиатура/поворот меняют ширину поля: перенос строк другой —
     * пересчитываем, накрыт ли текст меткой времени. */
    var chipResizeT = null;
    window.addEventListener('resize', function () {
      if (chipResizeT) clearTimeout(chipResizeT);
      chipResizeT = setTimeout(function () {
        chipResizeT = null;
        refreshDurchips(el('lines'));
      }, 120);
    });
    loadCollapsed();
    loadDoneHidden();
    /* Журнал — модуль (этап 2); метки движка забирает модуль триггеров. */
    try { window.EBTriggers.restoreLog(window.EBDiag.load()); } catch (x) {}
    window.EBStore.load().then(function (s) {
      state = s;
      /* Пустой список (первый запуск, переезд): стартер сверху сразу,
       * иначе некуда встать. Истории нет — отменять нечего. */
      if (!lineTasks().length) {
        insertTaskTop('', Date.now(), true);
        save();
      }
      /* Первая загрузка новой версии: авто-пин «перед обновлением». */
      try {
        if (window.EBStore.pinOnVersion) window.EBStore.pinOnVersion(APP_VERSION);
      } catch (e) {}
      render();
      /* v257: сброс на главный (boot его и рисует), затем быстрый
       * автоматический возврат на страницу, с которой перезагружались
       * (PTR/ F5 / SW). open*Page: hash ещё наш → replaceState, стек
       * не растёт, ← по-прежнему закрывает с первого раза (v256). */
      if (restorePage === 'plan') openPlanPage();
      else if (restorePage === 'memorial') openMemorialPage();
      /* Светофор/статус/первый синк/проверка версии/опрос — модуль
       * триггеров (этап 5); статус строки рисуем после. */
      if (window.EBTriggers) window.EBTriggers.onReady();
      renderStatus();
      /* Первый проход срабатывания планов (ФАЗА 2): догон за прошлое. */
      schedulePlanCheck(0);
    }).catch(function (e) {
      bootError = 'ОШИБКА загрузки: ' + String(e && e.message || e);
      var s = el('status');
      if (s) s.textContent = bootError;
      var ps = el('planStatus');
      if (ps) ps.textContent = bootError;
      var ms = el('memorialStatus');
      if (ms) ms.textContent = bootError;
    });
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () {});
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (!window._ebReloaded) { window._ebReloaded = true; location.reload(); }
        });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
