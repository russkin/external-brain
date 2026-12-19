/* render.js — отрисовка списка: построение строк (makeLine/makeGrip),
 * проводка уже созданных строк жестами и вводом, пересчёт меток времени,
 * порядок строк и секция выполненных (renderLines), статусная строка,
 * фокус черновика и разворот предков при создании.
 * Вынесено из app.js (рефакторинг, этап 7): код перенесён как есть.
 * В app.js остались тонкие алиасы (render/renderStatus/
 * expandForAnchor/autosize/updateDurchip/refreshDurchips), чтобы десятки
 * вызовов во вводе, истории, жестах и boot не трогать. Проводка ввода
 * (wireLineInput) и мутации черновика остались в app.js и идут сюда
 * через контекст.
 * Своё состояние модуль не держит (карта свёрнутых, черновик, doneHidden —
 * в app.js, читаются через геттеры контекста).
 * UMD: браузер (window.EBRender) + Node (module.exports) для тестов.
 *
 * Контекст ctx: L, getState, getVersion, getSyncInfo,
 *   getLastAction, getBoot, updateHistoryButtons, lineTasks, planTasks,
 *   fullList, lineIndent, getCollapsed, isDoneHidden, toggleDoneHidden,
 *   snapFull, pushUndo, wireLineInput, deleteEmptyTask, openDuration,
 *   toggleDoneSlide, wireLineSwipe, wireLineDrag, hasLiveKids, INDENT_STEP,
 *   askDeleteTask, askDeleteMemorial —
 *   (planTasks — порядок планов для #planPage, ФАЗА 1).
 *   стабильные ссылки; изменяемое (state, черновик, карта свёрнутых)
 *   только через геттеры. L/INDENT_STEP фиксируются в init.
 */
(function () {
'use strict';

function el(id) { return document.getElementById(id); }

var C = null;
var L = null;
var INDENT_STEP = 0;

/* Глушение «сквозного» клика (v151): тап по кнопке в свайп-панели удаляет
 * строку, mutate тут же синхронно перестраивает список — а браузер следом
 * шлёт click от того же тапа уже по НОВОМУ дому: под палец подъезжает
 * соседняя строка, и если там метка времени — открывается чужая модалка
 * («окно не знаю к какой задаче»). После удаляющего тапа клики гаснут
 * 400 мс (как `_swBlockUntil` у свайпа); взводит app.js. Обычные тапы
 * метка не трогает — она живёт только 400 мс после удаления. */
function clickBlocked() {
  try {
    return !!window._ebUIClickBlocked && Date.now() < window._ebUIClickBlocked;
  } catch (x) { return false; }
}
function blockClicks() {
  try { window._ebUIClickBlocked = Date.now() + 400; } catch (x) {}
}

function render() {
  var state = C.getState();
  if (!state) return;
  /* Позиция страницы: перестроение схлопывает список на кадр и браузер
   * увозит скролл наверх — запоминаем и возвращаем обратно. */
  var keepY = 0;
  try { keepY = window.pageYOffset || document.documentElement.scrollTop || 0; } catch (x) { keepY = 0; }
  var v = el('appVerHead');
  if (v) v.textContent = C.getVersion();
  var v2 = el('appVer');
  if (v2) v2.textContent = C.getVersion();
  renderLines();
  /* Страница плана (если открыта) — в ногу с данными: фоновый синк
   * и мутации перерисовывают оба списка одним render(). */
  renderPlanLines();
  /* Страница памятных дат — та же история (FR-109, T-ANNIV-03b). */
  renderMemorialLines();
  renderStatus();
  C.updateHistoryButtons();
  /* Подсветка поиска переживает перерисовки (фоновый синк): строка
   * та же (по id), скролл не трогаем — только класс. Состояние живёт
   * в модуле поиска (этап 1), модуля может не быть — гард. Страницу
   * (список/планы/памятные даты) applySearchHit определяет сама. */
  if (window.EBSearch) {
    var sid = window.EBSearch.currentId();
    if (sid) window.EBSearch.applySearchHit(sid);
    /* Вспышка новой записи (v264): та же дотяжка, что у поиска —
     * пока flashId активен, обводка переживает перерисовки. */
    var fid = window.EBSearch.flashId ? window.EBSearch.flashId() : null;
    if (fid) window.EBSearch.applySearchHit(fid);
  }
  try {
    var curY = window.pageYOffset || 0;
    if (curY !== keepY) window.scrollTo(0, keepY);
  } catch (x) {}
}

/* Разворот при создании через Enter — на уровне модуля (а не внутри
 * wireLineDrag): вызывается из обработчика Enter, где замыкания жеста
 * не видно (иначе ReferenceError роняет создание поля целиком). */
function expandForAnchor(anchorId, indent) {
  var state = C.getState();
  var collapsed = C.getCollapsed();
  if (!anchorId || anchorId === 'TOP' || !(indent > 0)) return;
  var box = el('lines');
  if (!box || !box.querySelectorAll) return;
  var rows = Array.prototype.slice.call(box.querySelectorAll('.tline'));
  var ai = -1, i;
  for (i = 0; i < rows.length; i++) {
    var aid = rows[i].getAttribute ? rows[i].getAttribute('data-id') : null;
    if (aid === anchorId) { ai = i; break; }
  }
  if (ai === -1) return;
  var minInd = indent, changed = false;
  for (i = ai; i >= 0; i--) {
    var pid = rows[i].getAttribute ? rows[i].getAttribute('data-id') : null;
    var pt = pid ? L.getTask(state.tasks, pid) : null;
    if (!pt) continue;
    var ind = C.lineIndent(pt);
    if (ind < minInd) {
      minInd = ind;
      if (collapsed[pt.id]) { delete collapsed[pt.id]; changed = true; }
    }
  }
  if (changed) C.saveCollapsed();
}

function makeGrip(arrow) {
  var g = document.createElement('span');
  g.className = 'grip';
  if (arrow === '▶' || arrow === '▼') {
    /* Родительская группа: треугольник вместо точек (▶ — свёрнута,
     * ▼ — развёрнута). Сам элемент тот же (класс grip, размер, подписки
     * жестов висят на нём, а не на точках): таскать и тапать работает
     * как раньше, механика не тронута. */
    g.classList.add('arrow');
    g.title = arrow === '▶' ? 'Развернуть группу' : 'Свернуть группу';
    g.setAttribute('aria-label', g.title);
    g.textContent = arrow;
    return g;
  }
  g.title = 'Тащить / свернуть группу';
  g.setAttribute('aria-label', 'Тащить');
  for (var i = 0; i < 6; i++) {
    var d = document.createElement('span');
    d.className = 'dot';
    g.appendChild(d);
  }
  return g;
}

/* Метка времени строки (opts.estMin в makeLine): у обычной задачи — своё
 * estMin; у РОДИТЕЛЯ — авто-сумма первого вложения (дети уровня indent+1;
 * у вложенных-родителей — их такая же сумма, т.е. итог по всем своим).
 * Выполненные вложения в сумму НЕ входят (v71): чип родителя — только
 * остаток невыполненного; когда всё закрыто — сумма 0 и метки нет.
 * Своё estMin родителя в вёрстку не идёт — ему время ставить нельзя
 * (openDuration закрыт), данные не трогаем на случай расформировки группы:
 * без детей задача снова показывает своё время. Появление метки у родителя
 * — только если сумма > 0 (хотя бы у одной задачи первого вложения
 * задано время).
 * Обход — по ЖИВОМУ порядку (v173), как hasLiveKids: выполненные живут
 * в отдельной секции, но в полном порядке лежат на своих createdAt —
 * такая строка между родителем и живыми детьми рвала обход (break)
 * и гасила сумму, хотя на экране ветка цела. Флаг «Суммировать
 * из вложенных» снят (sumKids === false) — родитель показывает своё
 * estMin вручную, как лист, поддерево не считается.
 * Формула живёт в src/logic.js (estMinAt, FR-104 — её же пользуется
 * «Поделиться папкой»): здесь только подстановка экранного списка. */
function lineEstMin(t) {
  if (!t) return 0;
  var live = C.lineTasks();
  for (var i = 0; i < live.length; i++) {
    if (live[i].id === t.id) return L.estMinAt(live, i);
  }
  return t.estMin || 0;
}

/* Источник строки (ФАЗА 1 планирования, FR-95): opts.src 'plan' — строка
 * страницы плана, иначе обычный список. Жесты НЕ дублируются: те же
 * C.wireLineSwipe/C.wireLineDrag/C.wireLineInput, источник едет параметром
 * (план: Enter только сохраняет, см. wireLineInput в app.js; drag строит
 * каркас в своей коробке, см. boxOf в gestures.js). */
function makeLine(taskId, value, indent, opts) {
  opts = opts || {};
  var src = opts.src === 'plan' ? 'plan' : 'list';
  var div = document.createElement('div');
  div.className = 'tline';
  div.setAttribute('data-id', taskId);
  indent = C.lineIndent({ indent: indent });
  div.setAttribute('data-indent', String(indent));
  if (src === 'plan') div.setAttribute('data-src', 'plan');
  div._indent = indent;
  if (indent) div.style.marginLeft = (indent * INDENT_STEP) + 'px';
  if (opts.hidden) div.classList.add('collapsed-kid');
  var body = document.createElement('div');
  body.className = 'tbody';
  div.appendChild(body);
  var grip = null;
  /* v212: у планов точки ⠿ нет — порядок задаёт дата, таскать нечего. */
  if (src !== 'plan') {
    grip = makeGrip(opts.arrow);
    body.appendChild(grip);
  }
  var inp = document.createElement('textarea');
  inp.className = 'tinput';
  inp.value = value || '';
  inp.rows = 1;
  inp.placeholder = '…';
  inp.autocomplete = 'off';
  inp.setAttribute('aria-label', 'Задача');
  if (opts.doneShown) inp.classList.add('is-done');
  body.appendChild(inp);
  autosize(inp);
  /* Пустая строка (кроме выполненных): вместо «✓ Выполнено» — «✕ Удалить».
   * Пустота для поведения — по живому тексту поля в момент тапа (набранное,
   * но не сохранённое за 800 мс, удалять нельзя); текст кнопки — на момент
   * отрисовки и может отставать на кадр. */
  var rowEmpty = !opts.doneShown && !String(value || '').trim();
  var flag = document.createElement('button');
  flag.className = 'doneflag';
  if (opts.doneShown) {
    flag.textContent = '↩ Не выполнено';
    flag.setAttribute('aria-label', 'Вернуть в работу');
  } else if (rowEmpty) {
    flag.textContent = '✕ Удалить';
    flag.setAttribute('aria-label', 'Удалить строку');
  } else {
    flag.textContent = '✓ Выполнено';
    flag.setAttribute('aria-label', 'Отметить выполненной');
  }
  (function (id, fl, field, noDel) {
    /* Тап срабатывает и по click, и по pointerup: если браузер съел
     * одно событие — дойдёт второе. Двойное выполнение отсекает guard
     * внутри toggleDoneSlide (удаление идемпотентно через deleted). */
    var flagDownX = 0, flagDownY = 0, flagDown = false;
    fl.addEventListener('pointerdown', function (ev) {
      flagDownX = ev.clientX;
      flagDownY = ev.clientY;
      flagDown = true;
    });
    function flagGo(ev) {
      if (!flagDown) return;
      flagDown = false;
      /* Click после удаляющего pointerup — уже сквозной (см. clickBlocked):
       * строка перестроена, под пальцем сосед. Глушим только click (ev null),
       * сам pointerup идёт как шёл. */
      if (!ev && clickBlocked()) return;
      if (ev && (Math.abs(ev.clientX - flagDownX) > 12 || Math.abs(ev.clientY - flagDownY) > 12)) return;
      var live = field && field.value != null ? String(field.value).trim() : '';
      if (!noDel && !live) { C.deleteEmptyTask(id); return; }
      C.toggleDoneSlide(id);
    }
    fl.addEventListener('pointerup', flagGo);
    fl.addEventListener('pointercancel', function () { flagDown = false; });
    fl.addEventListener('click', function () { flagGo(null); });
  })(taskId, flag, inp, !!opts.doneShown);
  div.appendChild(flag);
  /* Красная «✕ Удалить» левее зелёной (v150): видна при том же свайпе,
   * для всех строк включая выполненные — КРОМЕ пустых (v151): там уже
   * есть зелёная «✕ Удалить», две кнопки с одним текстом путали.
   * Тап — как у флага: pointerup или click, сдвиг > 12 px — не клик,
   * повтор гасится тем же флагом, сквозной click — через clickBlocked. */
  if (!rowEmpty) {
    var del = document.createElement('button');
    del.className = 'delflag';
    del.textContent = '✕ Удалить';
    del.setAttribute('aria-label', 'Удалить задачу');
    (function (id, dl) {
      var delDownX = 0, delDownY = 0, delDown = false;
      dl.addEventListener('pointerdown', function (ev) {
        delDownX = ev.clientX;
        delDownY = ev.clientY;
        delDown = true;
      });
      function delGo(ev) {
        if (!delDown) return;
        delDown = false;
        if (!ev && clickBlocked()) return;
        if (ev && (Math.abs(ev.clientX - delDownX) > 12 || Math.abs(ev.clientY - delDownY) > 12)) return;
        C.askDeleteTask(id);
      }
      dl.addEventListener('pointerup', delGo);
      dl.addEventListener('pointercancel', function () { delDown = false; });
      dl.addEventListener('click', function () { delGo(null); });
    })(taskId, del);
    div.appendChild(del);
  }
  C.wireLineSwipe(div, taskId);
  /* Метка даты плана — отдельный .planchip, НЕ .durchip (решение ФАЗЫ 1):
   * длительность план не показывает, поэтому замер накрытия (fitChipRow),
   * фон-зеркало (updateDurchip) и модалка длительности (открывается
   * свайпом вправо) его не трогают; текст даты всегда цел статичным
   * отступом поля справа (CSS .tline[data-src="plan"] .tinput). Тап
   * сквозь метку — в поле (pointer-events: none): индикатор
   * срабатывания только отображается (planFired!==0 → класс fired). */
  if (src === 'plan') {
    var ptext = L.planChipText({ planDate: opts.planDate, planFired: opts.planFired });
    if (ptext) {
      var pchip = document.createElement('span');
      pchip.className = 'planchip';
      if (opts.planFired) pchip.classList.add('fired');
      pchip.textContent = ptext;
      pchip.setAttribute('aria-label', 'Дата плана: ' + ptext);
      body.appendChild(pchip);
    }
    /* Метка повтора (v216): НАД меткой времени в правом нижнем углу,
     * обе — внутри поля (абсолют против .tline, как .planchip). Поле с
     * повтором растёт по min-height (.tinput.has-repeat), чтобы
     * однострочная строка вместила обе метки. pointer-events
     * выключены: тап идёт в поле, как у .planchip. */
    if (opts.repeat) {
      var rlab = L.repeatLabel(opts.repeat);
      if (rlab) {
        var rchip = document.createElement('span');
        rchip.className = 'repeatbadge';
        rchip.textContent = '↻ ' + rlab;
        rchip.setAttribute('aria-label', 'Повтор: ' + rlab);
        body.appendChild(rchip);
        inp.classList.add('has-repeat');
      }
    }
  } else if (taskId && opts.estMin > 0) {
  /* Метка времени — НАЛОЖЕНИЕ в правом нижнем углу поля задачи
   * (position: absolute против .tline): индикатор, НЕ кнопка — модалка
   * открывается ТОЛЬКО свайпом вправо (просьба хозяина 21.10.2026,
   * v217: тап по метке убран — не работал и не нужен). Фон прозрачный,
   * пока текст не доходит до метки (см. updateDurchip — при пересчёте
   * становится непрозрачным). Пустое время (estMin=0) — метки нет,
   * угол поля свободен. */
    var chip = document.createElement('span');
    chip.className = 'durchip';
    chip.textContent = L.fmtDur(opts.estMin);
    chip.setAttribute('aria-label', 'Время задачи: ' + L.fmtDur(opts.estMin));
    body.appendChild(chip);
  }
  C.wireLineInput(div, inp, taskId, indent, src);
  if (grip) C.wireLineDrag(div, grip, inp);
  return div;
}

/* Многострочность: поле растёт за текстом, переносы сохраняются в задачу.
 * Быстрый путь — scrollHeight самого поля: он НЕ включает рамку, а height —
 * border-box (глобальный `* { box-sizing: border-box }`), поэтому к замеру
 * прибавляются рамки (offsetHeight − clientHeight) — иначе поле всегда на
 * 4px ниже нужного и низ последней строки подрезан (v224).
 * После установки проверяется fit: scrollHeight > clientHeight — текст всё
 * ещё не помещается, т.е. замер соврал (на части мобильных движков
 * scrollHeight textarea с overflow-y:hidden отстаёт от ввода — вставка из
 * буфера v223 не росла). Тогда высота меряется независимым зеркалом
 * (autosizeMirror).
 * ПОРЯДОК СВЯЩЕНЕН (v226): схлоп `height='auto'` перед чтением — единственный
 * способ на телефоне получить свежий замер; любые «упрощения» без схлопа
 * (grow-only, v225) читают отстающее значение — поле не растёт, контент
 * вылезает, и браузер с клавиатурой крутит поле к каретке (текст уезжает
 * вверх). Поле создания плана переведено на ЭТОТ же путь (строки и поле —
 * одна механика). scrollTop = 0 в конце — страховка от прилипшей
 * внутренней прокрутки. */
function autosize(ta) {
  if (!ta || !ta.style) return;
  ta.style.height = 'auto';
  try {
    var sh = ta.scrollHeight;
    ta.style.height = sh + 'px';
    var borders = (ta.offsetHeight - ta.clientHeight) || 0;
    if (borders) ta.style.height = (sh + borders) + 'px';
    /* Fit-проверка: без клиентской высоты (нет вёрстки/скрытая строка)
     * сверять не с чем. */
    if (ta.clientHeight && ta.scrollHeight > ta.clientHeight) autosizeMirror(ta);
    /* v226: схлоп-возврат мог оставить внутреннюю прокрутку (телефон
     * докручивает каретку) — текст снова от верхнего края. */
    if (ta.scrollTop) ta.scrollTop = 0;
  } catch (x) {}
}

/* Зеркальный замер высоты для autosize (редкий путь — только когда поле
 * само показало нехватку высоты). Див с теми же шрифтами/переносами и
 * ШИРИНОЙ ПЕРЕНОСА самого поля: width = offsetWidth БЕЗ рамки — textarea
 * переносит, будто рамки нет (грабль 48, та же копипаста, что в
 * updateDurchip). Паддинги копируются, рамка зеркала нет — она прибавится
 * вызывающему. Замер — scrollHeight зеркала (текст + паддинги). */
function autosizeMirror(ta) {
  var m = document.createElement('div');
  try {
    var cs = window.getComputedStyle(ta);
    var props = ['font-family', 'font-size', 'font-weight', 'font-style',
      'line-height', 'letter-spacing', 'word-spacing', 'text-indent',
      'text-align', 'text-transform', 'white-space', 'word-break',
      'overflow-wrap', 'direction', 'padding-top', 'padding-right',
      'padding-bottom', 'padding-left', 'box-sizing'];
    m.style.position = 'absolute';
    m.style.left = '-9999px';
    m.style.top = '0';
    m.style.visibility = 'hidden';
    m.style.pointerEvents = 'none';
    m.style.width = ta.offsetWidth + 'px';
    for (var i = 0; i < props.length; i++) {
      var v = cs.getPropertyValue(props[i]);
      if (v) m.style.setProperty(props[i], v);
    }
    /* Пустое поле — строка-заглушка (ZWSP): у непустого зеркало меряет
     * ровно свой текст. */
    m.appendChild(document.createTextNode(ta.value || '\u200b'));
    document.body.appendChild(m);
    var bt = parseFloat(cs.borderTopWidth) || 0;
    var bb = parseFloat(cs.borderBottomWidth) || 0;
    ta.style.height = (m.scrollHeight + bt + bb) + 'px';
  } catch (x) {} finally {
    try { if (m.parentNode) m.parentNode.removeChild(m); } catch (x) {}
  }
}

/* Фон метки времени: прозрачный, пока текст поля под ней не мешает;
 * если последняя строка текста доезжает до метки — непрозрачный (цвета
 * поля), иначе два текста слипаются. Замер зеркалом поля (как в
 * getCaretCoordinates): браузер сам переносит строки, берём X конца
 * текста и сравниваем с левым краем метки. Возвращает true, если текст
 * доехал (v166: тогда вызывающий даёт полосу справа). */
function updateDurchip(inp, chip) {
  if (!inp || !chip || !chip.style) return false;
  chip.style.backgroundColor = 'transparent';
  var text = inp.value || '';
  if (!text) return false;
  var m = document.createElement('div');
  var reached = false;
  try {
    var ir = inp.getBoundingClientRect();
    var cr = chip.getBoundingClientRect();
    /* Нет вёрстки (jsdom, скрытая строка) — остаёмся прозрачными. */
    if (!ir.width || !cr.width) return false;
    var cs = window.getComputedStyle(inp);
    var props = ['font-family', 'font-size', 'font-weight', 'font-style',
      'line-height', 'letter-spacing', 'word-spacing', 'text-indent',
      'text-align', 'text-transform', 'white-space', 'word-break',
      'overflow-wrap', 'direction', 'padding-top', 'padding-right',
      'padding-bottom', 'padding-left', 'box-sizing'];
    m.style.position = 'absolute';
    m.style.left = (ir.left + (window.pageXOffset || 0)) + 'px';
    m.style.top = (ir.top + (window.pageYOffset || 0)) + 'px';
    m.style.width = ir.width + 'px';
    m.style.visibility = 'hidden';
    m.style.pointerEvents = 'none';
    for (var i = 0; i < props.length; i++) {
      var v = cs.getPropertyValue(props[i]);
      if (v) m.style.setProperty(props[i], v);
    }
    m.appendChild(document.createTextNode(text));
    /* Пустой маркер после текста: его X = позиция конца последней строки. */
    var marker = document.createElement('span');
    m.appendChild(marker);
    document.body.appendChild(m);
    var mr = marker.getBoundingClientRect();
    if (mr.left >= cr.left - 2) {
      var bg = cs.getPropertyValue('background-color') || '';
      chip.style.backgroundColor =
        (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') ? bg : '#fff';
      /* Позицию не трогаем (v164): отступ 2px задан в CSS всем меткам —
       * размещение одинаковое и у свободных, и у накрытых. */
      reached = true;
    }
  } catch (x) {} finally {
    if (m.parentNode) m.parentNode.removeChild(m);
  }
  return reached;
}

/* Полоса справа под метку для одной строки (v178, при вводе; v184:
 * вердикт — БЕЗ зеркала: высота контента самого поля без полосы (h0)
 * против высоты с полосой метки (h1). Пользовалось текстом зону метки —
 * полоса добавляет строку (h1 > h0), вердикт шрифто-независим: тот же
 * элемент, тот же шрифт, тот же движок. Зеркало-div (updateDurchip)
 * врало на Honor Sans: при той же ширине 276 и том же тексте его
 * последняя строка короче реальной на слово (mw 184 против наезда
 * глазами) — 4px рамки, не скопированные в зеркало, перевернули слово
 * «поводу» между строками. Мерцания нет: вердикт детерминирован
 * содержимым, за один вызов переключения туда-сюда нет.
 * Возвращает, ставилась ли полоса. Каретку не трогает (позиция
 * по символам переживает reflow). */
function fitChipRow(div) {
  if (!div || !div.querySelector) return false;
  var chipQ = div.querySelector('.durchip');
  var inpQ = div.querySelector('.tinput');
  if (!chipQ || !inpQ) return false;
  var cw = 0;
  try { cw = chipQ.offsetWidth || 0; } catch (x) { cw = 0; }
  if (!(cw > 0)) return false;
  var pad = cw + 12;
  var h0 = 0, h1 = 0;
  try {
    /* Сброс старой полосы ПЕРЕД h0 (v185): иначе h0 читается поверх
     * вчерашнего paddingRight и вердикт инвертируется каждый ввод
     * (чётные буквы — 5 строк, нечётные — 4, как на фото). Всё синхронно,
     * кадра между нет — сброса не видно. */
    inpQ.style.paddingRight = '';
    inpQ.style.height = 'auto';
    h0 = inpQ.scrollHeight || 0;
    inpQ.style.paddingRight = pad + 'px';
    inpQ.style.height = 'auto';
    h1 = inpQ.scrollHeight || 0;
  } catch (x) { h0 = 0; h1 = 0; }
  var dh = h1 - h0;
  if (dh > 0) {
    try {
      inpQ.style.height = h1 + 'px';
      chipQ.style.backgroundColor = 'transparent';
    } catch (x) {}
    return true;
  }
  try {
    inpQ.style.paddingRight = '';
    inpQ.style.height = 'auto';
    inpQ.style.height = inpQ.scrollHeight + 'px';
  } catch (x) {}
  return false;
}

/* Пересчитать метки внутри списка: после рендера, набора и ресайза. */
function refreshDurchips(box) {
  if (!box || !box.querySelectorAll) return;
  var chips = box.querySelectorAll('.durchip');
  for (var c = 0; c < chips.length; c++) {
    var rw = chips[c].closest ? chips[c].closest('.tline') : null;
    updateDurchip(rw && rw.querySelector('.tinput'), chips[c]);
  }
}

/* Разделитель секции выполненных (v212 — общий для списка и планов):
 * тап скрывает/показывает выполненные разом, это шаг истории (как 📁/
 * точки). Стрелка показывает состояние (▸ скрыты, ▾ видны), в скрытом
 * состоянии разделитель остаётся — он же точка возврата и кламп дыры
 * при перетаскивании. */
function doneSepEl(count, collapsed) {
  var sep = document.createElement('div');
  sep.className = 'done-sep';
  sep.textContent = 'Выполнено · ' + count + (C.isDoneHidden() ? ' ▸' : ' ▾');
  sep.setAttribute('title', C.isDoneHidden() ? 'Показать выполненные' : 'Скрыть выполненные');
  sep.addEventListener('click', function () {
    var bvCollapsed = {}, bvId;
    for (bvId in collapsed) if (collapsed[bvId]) bvCollapsed[bvId] = true;
    var bvHidden = !!C.isDoneHidden();
    C.toggleDoneHidden();
    var e = C.snapFull();
    e.collapsed = bvCollapsed;
    e.doneHidden = bvHidden;
    C.pushUndo(e);
    C.updateHistoryButtons();
  });
  return sep;
}

function renderLines() {
  var state = C.getState();
  var collapsed = C.getCollapsed();
  var box = el('lines');
  if (!box || !state) return;
  box.innerHTML = '';
  var tasks = C.lineTasks();
  function taskRow(t, i) {
    /* Треугольник — только по живым детям (v158): выполненные живут
     * в своей секции и пустой треугольник не дают. */
    var kids = C.hasLiveKids(t.id);
    return makeLine(t.id, t.title, C.lineIndent(t), {
      /* Живые строки зачёркиваются только статусом (v188): наследование
       * isDoneShown от done-родителя из полного порядка давало фантомные
       * зачёркивания — сдвиг под невидимого done-соседа (замороженный
       * createdAt в секции выполненных) молча «выполнял» задачу, а тап
       * по «↩ Не выполнено» завершал её по-настоящему. Выполненные
       * рисуются ниже с doneShown:true явно. */
      doneShown: false,
      hidden: L.isHiddenByCollapse(tasks, i, collapsed),
      arrow: !kids ? null : (collapsed[t.id] ? '▶' : '▼'),
      estMin: lineEstMin(t)
    });
  }
  for (var i = 0; i < tasks.length; i++) {
    box.appendChild(taskRow(tasks[i], i));
  }
  /* Выполненные — под полем добавления, новые выше старых. Сворачивание
   * групп секцию НЕ прячет: видимость — только тумблером разделителя.
   * (Прятали обходом предков по createdAt-порядку, но у выполненных метки
   * старые — позиции бессмысленны: тап разворачивал чужие живые ветки,
   * а выполненные оставались скрыты.) */
  var done = L.doneList(state.tasks);
  var doneVis = done.slice();
  if (done.length) {
    box.appendChild(doneSepEl(done.length, collapsed));
    if (!C.isDoneHidden()) {
      for (var dv = 0; dv < doneVis.length; dv++) {
        box.appendChild(makeLine(doneVis[dv].id, doneVis[dv].title, C.lineIndent(doneVis[dv]), { doneShown: true, estMin: lineEstMin(doneVis[dv]) }));
      }
    }
  }
  /* Полоса справа под метку (v166, при вводе — v178): ТОЛЬКО если текст
   * реально заходит под неё (замер updateDurchip) — иначе поле как было.
   * Вынесено в fitChipRow: renderLines зовёт для всех строк, обработчик
   * ввода — для текущей (иначе полоса появлялась лишь на следующем
   * рендере). Снимается полоса только пересборкой строк (свежие узлы),
   * при вводе — только ставится: иначе печать на границе давала бы
   * мерцание раскладки туда-сюда. */
  var rowsQ = box.querySelectorAll ? box.querySelectorAll('.tline') : [];
  for (var qi = 0; qi < rowsQ.length; qi++) fitChipRow(rowsQ[qi], 'render');
  /* Раскрыть многострочные по содержимому (в потоке, после вставки). */
  var areas = box.querySelectorAll ? box.querySelectorAll('.tinput') : [];
  for (var q = 0; q < areas.length; q++) autosize(areas[q]);
  refreshDurchips(box);
}

/* Строки страницы планирования (ФАЗА 1, FR-95): все планы (включая
 * выполненные — с зачёркиванием, и пустые — с «✕ Удалить») плоским
 * списком в #planLines. v212: активные — по сроку (ранние сверху),
 * выполненные — внизу за разделителем «Выполнено · N» (как в списке,
 * тап — скрыть/показать). Поле создания (#planInput/#planDateInput)
 * живёт ВНЕ #planLines — пересборка фокус и черновик не трогает. */
function renderPlanLines() {
  var state = C.getState();
  var box = el('planLines');
  if (!box || !state) return;
  /* Прокрутка страницы плана (v198→v200): innerHTML схлопывает высоту и
   * браузер клампит scrollTop в 0 — страница прыгает наверх при любом
   * перестроении (посадка drag'а, создание плана, фоновый синк). Основной
   * список от этого держит keepY, здесь — свой сейв. Скроллер — #planScroll
   * (v200: шапка вне его), на старой разметке — сам #planPage. Кламп
   * естественный. */
  var scBox = null, sc = 0;
  try {
    scBox = el('planScroll') || el('planPage');
    sc = scBox ? (scBox.scrollTop || 0) : 0;
  } catch (x) { scBox = null; sc = 0; }
  box.innerHTML = '';
  /* planTasks уже отдаёт активные (по сроку) и следом выполненные —
   * разделяем по статусу, чтобы вставить разделитель на границе. */
  var plans = C.planTasks();
  var active = [], done = [];
  for (var i = 0; i < plans.length; i++) {
    /* Та же метрика, что в planTasks (v214): сработавший = выполненный. */
    if (L.planDoneShown(plans[i])) done.push(plans[i]);
    else active.push(plans[i]);
  }
  function planRow(t) {
    /* Планы плоские (отступов на странице плана нет): отступ всегда 0,
     * что бы ни лежало в данных. В живых задачах разошьёшь при переносе. */
    return makeLine(t.id, t.title, 0, {
      src: 'plan',
      doneShown: L.planDoneShown(t),
      planDate: t.planDate,
      planFired: t.planFired,
      repeat: L.getRepeat(t)
    });
  }
  for (var ai = 0; ai < active.length; ai++) box.appendChild(planRow(active[ai]));
  if (done.length) {
    box.appendChild(doneSepEl(done.length, C.getCollapsed() || {}));
    if (!C.isDoneHidden()) {
      for (var di = 0; di < done.length; di++) box.appendChild(planRow(done[di]));
    }
  }
  var areas = box.querySelectorAll ? box.querySelectorAll('.tinput') : [];
  for (var q = 0; q < areas.length; q++) autosize(areas[q]);
  try { if (scBox) scBox.scrollTop = sc; } catch (x) {}
}

/* --- Строки страницы памятных дат (FR-109, T-ANNIV-03b) ---
 * Живые записи в порядке ближайшей даты (ранние сверху; без дат — внизу;
 * тай-брейк createdAt, затем id — как у планов v212). Строки СВОИ
 * (makeMemorialLine): readonly-поле, шильдики, без grip/свайпа/ввода —
 * правка только модалкой (D7), тап ничего не делает (FR-112). */
function memDateKey(rec, now) {
  var s = L.nextMemorialDate(rec, now);
  if (!s) return 99999999;
  /* Ключ — ГГГГММДД (как planDateKey): сортировка по ближайшей дате, а не
   * по числу дня. Склейка цифр ДД.ММ.ГГГГ (v258 и раньше) давала ДДММГГГГ:
   * записи шли по числу дня, а 01–09 (7 знаков) — вообще после 10–31. */
  var p = String(s).split('.');
  var n = (parseInt(p[2], 10) * 10000) + (parseInt(p[1], 10) * 100) +
    parseInt(p[0], 10);
  return isNaN(n) ? 99999999 : n;
}

function memorialList() {
  var state = C.getState();
  var out = [];
  if (!state || !Array.isArray(state.memorials)) return out;
  var now = Date.now();
  for (var i = 0; i < state.memorials.length; i++) {
    var m = state.memorials[i];
    if (!m || m.deleted) continue;
    out.push(m);
  }
  out.sort(function (a, b) {
    var ka = memDateKey(a, now), kb = memDateKey(b, now);
    if (ka !== kb) return ka - kb;
    var ca = a.createdAt || 0, cb = b.createdAt || 0;
    if (ca !== cb) return ca - cb;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  return out;
}

/* Текст нижнего шильдика (FR-109): «сегодня» / «завтра» / «через N дн.»;
 * ближайшая дата уже ушла в следующий год (nextMemorialDate) и запись в
 * этом году срабатывала (lastFired) — хвост «✓ в этом году». */
function memDaysChip(rec, now) {
  var d = L.memDaysLeft(rec, now);
  if (d == null) return '';
  var txt;
  if (d <= 0) txt = 'сегодня';
  else if (d === 1) txt = 'завтра';
  else txt = 'через ' + d + ' дн.';
  var nd = L.nextMemorialDate(rec, now);
  if (nd) {
    var y = parseInt(String(nd).slice(0, 4), 10);
    var cy = new Date(now).getFullYear();
    if (y > cy) {
      var lf = parseInt(rec.lastFired, 10) || 0;
      if (lf && new Date(lf).getFullYear() === cy) txt += ' ✓ в этом году';
    }
  }
  return txt;
}

function makeMemorialLine(rec, now) {
  var div = document.createElement('div');
  div.className = 'tline';
  div.setAttribute('data-id', rec.id);
  div.setAttribute('data-indent', '0');
  div.setAttribute('data-src', 'memorial');
  var body = document.createElement('div');
  body.className = 'tbody';
  div.appendChild(body);
  var inp = document.createElement('textarea');
  inp.className = 'tinput';
  inp.value = L.memRowText(rec, now);
  inp.rows = 1;
  /* Инлайн-правки нет (D7): поле только читается, модалка — по свайпу
   * вправо (FR-112). Многоточия не рисуем — строка целиком в поле. */
  inp.readOnly = true;
  inp.setAttribute('readonly', 'readonly');
  inp.setAttribute('aria-label', 'Памятная дата');
  body.appendChild(inp);
  autosize(inp);
  /* Нижний шильдик — дни до ближайшей даты. */
  var dtext = memDaysChip(rec, now);
  if (dtext) {
    var dc = document.createElement('span');
    dc.className = 'memchip';
    dc.textContent = dtext;
    dc.setAttribute('aria-label', 'До даты: ' + dtext);
    body.appendChild(dc);
    inp.classList.add('has-chip');
  }
  /* Верхний — N лет M мес. K дн. с выбранной даты (без года — нет). */
  var age = L.memElapsed(rec, now);
  if (age) {
    var atext = age.years + ' лет ' + age.months + ' мес. ' + age.days + ' дн.';
    var ac = document.createElement('span');
    ac.className = 'memchip age';
    ac.textContent = atext;
    ac.setAttribute('aria-label', 'С выбранной даты: ' + atext);
    body.appendChild(ac);
    inp.classList.add('has-age');
  }
  /* Панель свайпа влево (FR-112, T-ANNIV-04): одна красная «✕ Удалить» —
   * зелёной «Выполнено» у записей нет. Тап — как у кнопок makeLine:
   * pointerup или click, сдвиг > 12 px — не клик, повтор гасится флагом,
   * сквозной click — через clickBlocked (паттерн v151). */
  var del = document.createElement('button');
  del.className = 'delflag';
  del.textContent = '✕ Удалить';
  del.setAttribute('aria-label', 'Удалить памятную дату');
  (function (id, dl) {
    var delDownX = 0, delDownY = 0, delDown = false;
    dl.addEventListener('pointerdown', function (ev) {
      delDownX = ev.clientX;
      delDownY = ev.clientY;
      delDown = true;
    });
    function delGo(ev) {
      if (!delDown) return;
      delDown = false;
      if (!ev && clickBlocked()) return;
      if (ev && (Math.abs(ev.clientX - delDownX) > 12 || Math.abs(ev.clientY - delDownY) > 12)) return;
      C.askDeleteMemorial(id);
    }
    dl.addEventListener('pointerup', delGo);
    dl.addEventListener('pointercancel', function () { delDown = false; });
    dl.addEventListener('click', function () { delGo(null); });
  })(rec.id, del);
  div.appendChild(del);
  /* Свайпы — на строке (FR-112): влево панель удаления, вправо модалка
   * правки записи. Ни grip, ни wireLineDrag/wireLineInput:
   * перетаскивания и инлайн-правки нет — тап мимо зон свайпа ничего не
   * делает (ответ хозяина 3Б). */
  C.wireLineSwipe(div, rec.id);
  return div;
}

function renderMemorialLines() {
  var state = C.getState();
  var box = el('memorialLines');
  if (!box || !state) return;
  /* Прокрутка страницы памятных дат — как у планов (v198→v200):
   * innerHTML схлопывает высоту и браузер клампит scrollTop в 0. */
  var scBox = null, sc = 0;
  try {
    scBox = el('memorialScroll') || el('memorialPage');
    sc = scBox ? (scBox.scrollTop || 0) : 0;
  } catch (x) { scBox = null; sc = 0; }
  box.innerHTML = '';
  var list = memorialList();
  var now = Date.now();
  for (var i = 0; i < list.length; i++) box.appendChild(makeMemorialLine(list[i], now));
  /* Автозамер — строковым путём (autosize: схлоп → scrollHeight → высота,
   * в конце scrollTop = 0), ПОСЛЕ вставки в DOM — как у строк и планов. */
  var areas = box.querySelectorAll ? box.querySelectorAll('.tinput') : [];
  for (var q = 0; q < areas.length; q++) autosize(areas[q]);
  try { if (scBox) scBox.scrollTop = sc; } catch (x) {}
}

/* Шапка над клавиатурой: в оверлейном режиме (iOS Safari, часть Android)
 * браузер везёт к полю ВИЗУАЛЬНЫЙ вьюпорт (visualViewport.offsetTop > 0),
 * а липкая шапка привязана к верху РАСКЛАДКИ — и уезжает вверх за экран,
 * когда работаешь с задачей в нижней половине списка. Пока идёт набор
 * (фокус в поле), дотягиваем шапку вниз на величину сдвига; без клавиатуры
 * и вне набора — без transform. Как searchLift в src/search.js. */
var lastHeadLift = null;
/* Последний принятый сдвиг (v160): всплески offsetTop в резинке/флике
 * отбрасываем сравнением с ним, а не с нулём. */
var lastGoodOff = null;
/* Сторож пересчёта дотяжки (v176): таймер, пока фокус в поле. */
var headWatch = null;
function headWatchStart() {
  headWatchStop();
  try {
    headWatch = setInterval(function () {
      try {
        var ae = document.activeElement;
        if (ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT')) syncHeaderLift();
        else headWatchStop();
      } catch (x) {}
    }, 500);
  } catch (x) {}
}
function headWatchStop() {
  if (headWatch) { try { clearInterval(headWatch); } catch (x) {} headWatch = null; }
}
function syncHeaderLift() {
  var h = null;
  try { h = document.querySelector('header'); } catch (x) { h = null; }
  if (!h || !h.style) return;
  var off = 0;
  var sy = 0;
  try {
    var ae = document.activeElement;
    if (ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') && window.visualViewport) {
      off = Math.round(window.visualViewport.offsetTop || 0);
      if (!(off > 1)) off = 0;
    }
    try { sy = window.pageYOffset || 0; } catch (e2) { sy = 0; }
  } catch (x) { off = 0; }
  if (off > 0) {
    /* Оттяжка-резинка (v159): в момент pull-down layout уезжает в минус —
     * тогда дотяжку не трогаем вовсе. */
    if (sy < 0) { return; }
    /* За краем раскладки (v177): визуальный вьюпорт выехал за границы
     * документа (резинка сверху/снизу) — offsetTop там врёт, а нативная
     * резинка сама везёт содержимое вместе с шапкой. Проверяем по
     * visualViewport.pageTop: норма — [0, высотаДокумента - высотаВида].
     * Это замена заморозке v174: та слепила и честный скролл под пальцем
     * (телеметрия v176: off 91→283 честно рос, sy стоял — панорама вида
     * при замороженной раскладке). Нет данных — пропускаем проверку. */
    try {
      if (window.visualViewport && typeof window.visualViewport.pageTop === 'number' &&
          typeof window.visualViewport.height === 'number' && window.visualViewport.height > 0) {
        var de = document.documentElement;
        var maxTop = Math.max(0, (de ? de.scrollHeight : 0) - window.visualViewport.height);
        var vvt = window.visualViewport.pageTop;
        if (vvt < 0 || vvt > maxTop) { return; }
      }
    } catch (x) {}
    /* Всплеск (v160): одиночный прыжок offsetTop на сотни px за одно
     * событие — это резинка/флик, а не честный сдвиг (честные идут
     * потоком мелких шагов: анимация клавиатуры, скролл). Такой прыжок
     * игнорируем, ждём settled-события — оно вернётся около lastGoodOff
     * и шапка встанет сама. Порог 160: кадровый сдвиг даже лютого флика
     * меньше, а шапка ~110. Потолка нет специально: честный сдвиг при
     * глубоком скролле больше высоты шапки. */
    if (lastGoodOff !== null && Math.abs(off - lastGoodOff) > 160) {
      return;
    }
    lastGoodOff = off;
  } else {
    lastGoodOff = null;
  }
  var lift = off ? 'translateY(' + off + 'px)' : '';
  if (lift === lastHeadLift) { return; }
  lastHeadLift = lift;
  h.style.transform = lift;
}

/* Активная строка — в центр видимого места: браузер подвозит поле минимумом,
 * и оно остаётся под шапкой или под клавиатурой, а работать надо глазами.
 * На focusin (браузерный скролл ещё не отработал — полю уже видно, ему
 * нечего двигать) подвозим страницу так, чтобы середина поля встала
 * в середину видимой области. Только если поле реально перекрыто
 * (верх — под шапкой, низ — под клавиатурой); уже видимое не трогаем.
 * Только строки задач (.tline): модалки и поиск живут своей жизнью. */
function centerActiveLine() {
  var ae = null;
  try { ae = document.activeElement; } catch (x) { ae = null; }
  if (!ae || !ae.getBoundingClientRect) return;
  if (ae.tagName !== 'TEXTAREA' && ae.tagName !== 'INPUT') return;
  var row = null;
  try { row = ae.closest ? ae.closest('.tline') : null; } catch (x) { row = null; }
  if (!row) return;
  var r = ae.getBoundingClientRect();
  var fh = r.height || 0;
  if (!(fh > 0)) return;
  var vv = null;
  try { vv = window.visualViewport || null; } catch (x) { vv = null; }
  /* rect — от верха раскладки, видимая позиция — минус пан клавиатуры. */
  var pan = vv ? (vv.offsetTop || 0) : 0;
  var vh = vv ? (vv.height || 0) : 0;
  if (!(vh > 0)) vh = window.innerHeight || 0;
  if (!(vh > 0)) return;
  var h = null;
  try { h = document.querySelector('header'); } catch (x) { h = null; }
  var hh = 0;
  try { hh = h && h.offsetHeight ? h.offsetHeight : 0; } catch (x) { hh = 0; }
  var gap = 8;
  var visTop = r.top - pan;
  var visBottom = visTop + fh;
  if (visTop >= hh + gap && visBottom <= vh - gap) return;
  var y = 0;
  try { y = window.pageYOffset || 0; } catch (x) { y = 0; }
  var target;
  if (fh > vh - hh - gap * 2) {
    /* Поле выше видимого места: верх — под шапку с зазором. */
    target = y + r.top - (hh + gap);
  } else {
    target = y + r.top + fh / 2 - (pan + vh / 2);
  }
  try { window.scrollTo(0, Math.round(target)); } catch (x) {}
}

/* Позиция редактирования (v268, детект v269, запись v271): пока идёт
 * правка, держим скролл, бывший при редактировании; закрытие клавиатуры
 * возвращает его — браузер иначе откатывает прокрутку на позицию до
 * фокуса («задача съезжает вниз»). editScrollY — последняя позиция за
 * время правки; чужое поле ввода (поиск, план, модалка) её обнуляет —
 * там своя логика скролла.
 * Запись (v271): с focusin и до закрытия клавиатуры — КАЖДЫЙ скролл
 * строки. Гейт «только пока kbEditOpen» (v269) пропускал критический
 * scroll-into-view при открытии клавиатуры — он приходит до resize,
 * ставящего флаг (+112 resize → +113 open), уходил в ветку «без
 * записи», editScrollY оставался позицией до правок и restore сам
 * уводил задачу назад (фото + кольцо 12.12.2026: close to=0, между
 * open/close ни одной t:/c:-записи). Флаг editCloseSeen ставится в
 * ветке close ДО restore — окно отката браузера после закрытия
 * позицию больше не перёртывает.
 * Клавиатура меряется НЕ сравнением vv с innerHeight (v268: на Android
 * Chrome `resizes-content` уменьшаются оба — отсев никогда не срабатывал,
 * позиция оставалась до правок и возврат уводил назад), а базой
 * vvBaseH — высота закрытого вьюпорта (растёт только вверх): высота
 * на 80+ px ниже базы — клавиатура открыта (kbEditOpen), возврат к
 * базе — закрыта, editCloseSeen и restore.
 * Позиция СОСТАВНАЯ (v272): visual viewport может панорамировать
 * (resizes-visual, Android Chrome) — сдвиг идёт через vv.offsetTop,
 * а не pageYOffset (прогон v271: close to=38, r0..r3 38->38 — restore
 * страницу не двигал, возвращался сам браузер со сбросом панорамы).
 * editScrollY = pageYOffset + editPan, где editPan — последняя панорама
 * vv.offsetTop > 0 за сессию: обвал в 0 при закрытии НЕ перёртывает
 * запомненное (порядок событий «vv-scroll раньше resize»), на
 * resizes-content (vo всегда 0) editPan=0 — поведение как v271.
 * Панораму ловит подписка visualViewport 'scroll' → trackEditScroll.
 * v281: при тапе по пустому месту фокус уходит в body, и activeElement
 * уже не .tinput — раньше первый же заход restore обнулял editScrollY,
 * повторные заходы выходили, а поздний откат браузера после закрытия
 * клавиатуры возвращал страницу на позицию до фокуса. Теперь editScrollY
 * при уходе фокуса не в поле задачи обнуляется только после последнего
 * захода (k === 3); переход в чужое поле ввода по-прежнему обнуляет
 * позицию сразу в focusin.
 * v282: удержание позиции после закрытия — editHoldY/stopEditHold.
 * Браузер откатывает прокрутку позже первых заходов restore (между
 * 400 и 700 мс), и страница успевала показать позицию «до клавиатуры»
 * до возврата — видимое прыганье. Пока удержание активно (~1 с),
 * обработчик scroll/visualViewport scroll мгновенно возвращает
 * editHoldY (до отрисовки кадра); ручное касание/колесо и переход в
 * чужое поле ввода удержание снимают. */
var editScrollY = null;
var editPan = 0;
var editHoldY = null;
var editHoldTimer = null;
var kbEditOpen = false;
var editCloseSeen = false;
var vvBaseH = 0;

/* Телеметрия позиции (v270, ВРЕМЕННАЯ — для разбора бага «позиция при
 * закрытии клавиатуры», выпилить по команде): кольцо в localStorage —
 * события вьюпорта, что запомнили, что вернули. Сбрасывается при каждом
 * фокусе на строке (одна правка = один журнал); строку «Позиция:»
 * печатает diagText. Как читать: `v:h/base:k:e/vo` — событие вьюпорта
 * (высота/база/флаг клавиатуры/есть ли позиция/сдвиг visualViewport,
 * v271 — ловит прокрутку не через pageYOffset), `open`/`close` —
 * смена флага, `t:`/`c:` — запись позиции (скролл/добор), `s:` — скролл
 * БЕЗ записи (после close или не по строке, `/k0`), `rN:to->cur`
 * — заход N возврата (целевая → фактическая после scrollTo). */
var EP_KEY = 'external-brain-editpos-v1';
var epLastScroll = -1;

function epLog(s) {
  try {
    var a = [];
    try { a = JSON.parse(localStorage.getItem(EP_KEY) || '[]'); } catch (x) { a = []; }
    if (!Array.isArray(a)) a = [];
    a.push({ at: Date.now(), s: String(s) });
    while (a.length > 40) a.shift();
    localStorage.setItem(EP_KEY, JSON.stringify(a));
  } catch (x) {}
}

/* v284: тап мимо редактируемой задачи при открытой клавиатуре ведёт
 * себя как Android «Назад» — клавиатура закрывается, фокус и каретка
 * остаются в строке. Трюк проверен пробой v283 на Honor: readOnly=true
 * прячет IME без blur (позиция не откатывается), readOnly=false можно
 * вернуть сразу после закрытия. Обычные тапы мимо перехватываются
 * только пока клавиатура открыта и цель — не чужой контрол. */
var kbKeepEl = null;
var kbKeepTimer = null;
var kbTapPid = null;
var kbTapX = 0;
var kbTapY = 0;
var kbTapMoved = false;

function kbKeepProtected(t) {
  try {
    if (!t || !t.closest) return false;
    return !!t.closest('button, a, input, textarea, select, label, ' +
      '.grip, .doneflag, .delflag, .done-sep, .synclight, ' +
      '#modalBack, #repoModalBack, #gearMenu, #memorialMenu, #searchBar, ' +
      '#planPage, #memorialPage');
  } catch (x) { return true; }
}

function kbKeepClear() {
  if (kbKeepTimer) {
    try { clearTimeout(kbKeepTimer); } catch (x) {}
    kbKeepTimer = null;
  }
  if (kbKeepEl) {
    try { kbKeepEl.readOnly = false; } catch (x) {}
    kbKeepEl = null;
  }
}

var kbBlurTimer = null;
var kbBlurEl = null;

function cancelKbKeepBlur() {
  if (kbBlurTimer) {
    try { clearTimeout(kbBlurTimer); } catch (x) {}
    kbBlurTimer = null;
  }
  kbBlurEl = null;
}

/* v285: после возврата позиции (заходы 0/150/400/700 и удержание ~1 с)
 * снимаем фокус с задачи — тап мимо не оставляет каретку в поле. */
function scheduleKbKeepBlur(el) {
  if (!el) return;
  cancelKbKeepBlur();
  kbBlurEl = el;
  kbBlurTimer = setTimeout(function () {
    kbBlurTimer = null;
    var e = kbBlurEl;
    kbBlurEl = null;
    if (!e) return;
    if (kbEditOpen) return;
    try {
      if (document.activeElement === e && e.blur) e.blur();
    } catch (x) {}
    stopEditHold();
    editScrollY = null;
    editPan = 0;
    epLog('k:blur');
  }, 1000);
}

function hideKeyboardKeepFocus() {
  if (!kbEditOpen || editScrollY == null) return false;
  var ae = document.activeElement;
  if (!ae || !ae.classList || !ae.classList.contains('tinput')) {
    epLog('k:noact');
    return false;
  }
  cancelKbKeepBlur();
  kbKeepClear();
  kbKeepEl = ae;
  try { ae.readOnly = true; } catch (x) {
    kbKeepEl = null;
    return false;
  }
  try {
    var vv = window.visualViewport;
    epLog('k:on,y=' + Math.round(window.pageYOffset || 0) + ',h=' +
      Math.round(vv ? (vv.height || 0) : 0));
  } catch (x) {}
  /* Страховка: readOnly не спрятал клавиатуру — обычный blur, позицию
   * удержит restore (v282). */
  kbKeepTimer = setTimeout(function () {
    kbKeepTimer = null;
    if (kbKeepEl !== ae) return;
    if (kbEditOpen) {
      epLog('k:fb');
      try { ae.readOnly = false; } catch (x) {}
      kbKeepEl = null;
      try { ae.blur(); } catch (x) {}
    } else {
      try { ae.readOnly = false; } catch (x) {}
      kbKeepEl = null;
    }
  }, 300);
  return true;
}

function onKbTapDown(e) {
  try {
    kbTapPid = null;
    if (!kbEditOpen || editScrollY == null) return;
    if (!e || (e.button != null && e.button !== 0)) return;
    var ae = document.activeElement;
    if (!ae || !ae.classList || !ae.classList.contains('tinput')) return;
    if (kbKeepProtected(e.target)) return;
    kbTapPid = e.pointerId;
    kbTapX = e.clientX || 0;
    kbTapY = e.clientY || 0;
    kbTapMoved = false;
    if (e.cancelable && e.preventDefault) e.preventDefault();
  } catch (x) {}
}

function onKbTapMove(e) {
  try {
    if (kbTapPid == null || !e || e.pointerId !== kbTapPid) return;
    if (Math.abs((e.clientX || 0) - kbTapX) > 10 ||
      Math.abs((e.clientY || 0) - kbTapY) > 10) kbTapMoved = true;
  } catch (x) {}
}

function onKbTapUp(e) {
  try {
    if (kbTapPid == null) return;
    if (e && e.pointerId != null && e.pointerId !== kbTapPid) return;
    var moved = kbTapMoved;
    kbTapPid = null;
    kbTapMoved = false;
    if (moved) return;
    hideKeyboardKeepFocus();
  } catch (x) {}
}

function onKbTapCancel(e) {
  try {
    if (kbTapPid == null) return;
    if (e && e.pointerId != null && e.pointerId !== kbTapPid) return;
    kbTapPid = null;
    kbTapMoved = false;
  } catch (x) {}
}

function stopEditHold() {
  editHoldY = null;
  if (editHoldTimer) {
    try { clearTimeout(editHoldTimer); } catch (x) {}
    editHoldTimer = null;
  }
}

function restoreEditScroll() {
  if (editScrollY == null) return;
  var y = editScrollY;
  var n = 0;
  /* v282: активное удержание — любой поздний откат браузера гасим
   * в том же обработчике scroll, не давая странице показать старое место. */
  editHoldY = y;
  if (editHoldTimer) {
    try { clearTimeout(editHoldTimer); } catch (x) {}
  }
  editHoldTimer = setTimeout(stopEditHold, 1000);
  function attempt() {
    var k = n++;
    try {
      if (editScrollY !== y) return;
      var cur = window.pageYOffset || 0;
      if (Math.abs(cur - y) > 1) window.scrollTo(0, y);
      epLog('r' + k + ':' + y + '->' + (window.pageYOffset || 0));
      /* v281: не обнуляем позицию на первом заходе — при тапе мимо
       * (фокус в body) поздний откат браузера ещё впереди, повторные
       * заходы должны его перебить. Чистим только после последнего. */
      if (k === 3) {
        var ae = document.activeElement;
        if (!(ae && ae.classList && ae.classList.contains('tinput'))) editScrollY = null;
      }
    } catch (x) {}
  }
  attempt();
  /* Браузер дотягивает прокрутку после анимации закрытия — повторяем
   * несколько раз, пока позиция не «прилипнет». */
  setTimeout(attempt, 150);
  setTimeout(attempt, 400);
  setTimeout(attempt, 700);
}

/* Записываем позицию с focusin и до закрытия клавиатуры (v271) — так
 * ловится scroll-into-view при открытии (до установки kbEditOpen) и
 * любой скролл во время правки. После close (editCloseSeen) скролл-слушатель
 * пишет в журнал, но НЕ запоминает — откат браузера не перёртывает
 * значение, пока идёт restore. fromTimer — добор settled-позиции после
 * открытия (скролл-слушатель передаёт false). v272: сверху копится
 * панорама vv.offsetTop (vo > 0) — итоговая цель pageYOffset + editPan. */
function trackEditScroll(fromTimer) {
  try {
    /* v282: пока идёт удержание, мгновенно возвращаем позицию при
     * любом откате (window scroll или панорама visualViewport). */
    if (editHoldY != null) {
      var hvv = window.visualViewport;
      var hvo = hvv ? (hvv.offsetTop || 0) : 0;
      var holdCur = (window.pageYOffset || 0) + hvo;
      if (Math.abs(holdCur - editHoldY) > 1) {
        var holdPage = Math.max(0, editHoldY - hvo);
        try { window.scrollTo(0, holdPage); } catch (x2) {}
        epLog('h:' + holdCur + '->' + (window.pageYOffset || 0));
      }
    }
    if (editScrollY == null) return;
    /* v272: панорама visual viewport копится отдельно и НЕ сбрасывается
     * обвалом в 0 (close-сброс может прийти раньше resize). */
    var vv = window.visualViewport;
    var vo = vv ? (vv.offsetTop || 0) : 0;
    if (vo > 0) editPan = vo;
    var y = (window.pageYOffset || 0) + editPan;
    var ae = document.activeElement;
    var isT = !!(ae && ae.classList && ae.classList.contains('tinput'));
    if (!editCloseSeen && isT) {
      if (y !== editScrollY) {
        editScrollY = y;
        epLog((fromTimer ? 'c:' : 't:') + (window.pageYOffset || 0) +
          '+' + editPan);
      }
    } else if (!fromTimer && y !== epLastScroll) {
      epLastScroll = y;
      epLog('s:' + y + (kbEditOpen ? '' : '/k0'));
    }
  } catch (x) {}
}

function onVvResizeEdit() {
  try {
    var vv = window.visualViewport;
    if (!vv) return;
    var h = vv.height || 0;
    if (!(h > 0)) return;
    /* База — высота закрытого вьюпорта (high-water): при закрытой
     * клавиатуре текущая высота её не меньше, при открытой — не растёт. */
    if (h > vvBaseH) vvBaseH = h;
    epLog('v:' + h + '/' + vvBaseH + ':' + (kbEditOpen ? 1 : 0) +
      ':' + (editScrollY == null ? 0 : 1) + '/' + (vv.offsetTop || 0));
    if (editScrollY == null || !(vvBaseH > 0)) return;
    if (h < vvBaseH - 80) {
      if (!kbEditOpen) {
        kbEditOpen = true;
        editCloseSeen = false;
        stopEditHold();
        cancelKbKeepBlur();
        epLog('open');
        /* Нативный скролл «в вид» может прийти позже resize —
         * добираем settled-позицию. */
        setTimeout(function () { trackEditScroll(true); }, 300);
      }
    } else if (kbEditOpen) {
      kbEditOpen = false;
      editCloseSeen = true;
      epLog('close to=' + editScrollY);
      var keepEl = kbKeepEl;
      restoreEditScroll();
      kbKeepClear();
      if (keepEl) scheduleKbKeepBlur(keepEl);
    }
  } catch (x) {}
}

function renderStatus() {
  var state = C.getState();
  var s = el('status');
  /* Строка статуса и на странице планирования (v250): #planStatus внутри
   * #planPage — основной #status уходит под полноэкранный план (z 44).
   * Головы разные (v251): у списка — задачи, у плана — планы; хвост
   * (синхр, действие, срок токена, ошибка) общий. */
  var ps = el('planStatus');
  /* Футер страницы памятных дат (FR-113, T-ANNIV-03a): строка
   * счётчиков L.memStats — БЕЗ хвоста синка (только статистика записей). */
  var ms = el('memorialStatus');
  if ((!s && !ps && !ms) || !state) return;
  if (ms) {
    var mst = L.memStats(state.memorials);
    ms.textContent = 'всего записей ' + mst.total +
      ', дней рождений ' + mst.births +
      ' (в т.ч. умерли ' + mst.birthsWithDeath +
      '), смертей ' + mst.deathsWithoutBirth +
      ' (без дат рождения)';
  }
  var st = L.stats(state.tasks);
  var pst = L.planStats(state.tasks);
  var tail = ['синхр: ' + (C.getSyncInfo().status || '—')];
  var la = C.getLastAction();
  if (la) tail.push(la);
  /* Срок токена (v144): за 7 дней — мягко в статус, за 3 и после — громко.
   * Без токена или без даты молчим (выключенный синк — норма). */
  try {
    var set = state.settings || {};
    if (set.token && set.tokenExp) {
      var lvl = L.tokenWarnLevel(set.tokenExp, Date.now());
      if (lvl === 1) {
        tail.push('Токен до ' + set.tokenExp + ' (' +
          L.tokenDaysLeft(set.tokenExp, Date.now()) + ' дн.)');
      } else if (lvl === 2) {
        var left = L.tokenDaysLeft(set.tokenExp, Date.now());
        tail.push(left < 0 ? 'Токен истёк ' + set.tokenExp + ' — синк встал'
          : 'Токен истекает! Осталось ' + left + ' дн.');
      }
    }
  } catch (x) {}
  var be = C.getBoot().error;
  if (be) tail.push(be);
  if (s) s.textContent = ['Задач: ' + (st.todo || 0),
    'выполненных: ' + (st.done || 0)].concat(tail).join(' · ');
  if (ps) ps.textContent = ['Планов: ' + (pst.todo || 0),
    'выполненных: ' + (pst.done || 0)].concat(tail).join(' · ');
}

function init(ctx) {
  C = ctx;
  L = ctx.L;
  INDENT_STEP = ctx.INDENT_STEP;
  /* Живой трекинг шапки (возврат v174): везём за визуальным вьюпортом,
   * только пока идёт набор. Прямые подписки (как в жестах): id нет. */
  try {
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncHeaderLift);
      window.visualViewport.addEventListener('scroll', syncHeaderLift);
    }
    document.addEventListener('focusin', syncHeaderLift);
    /* Отложенный сброс (v181): тап по кнопке при открытой клавиатуре
     * сначала гасит фокус — и мгновенный сброс дотяжки дёргает шапку
     * прямо из-под пальца (клик мажет мимо). Ждём 300мс: тап успевает
     * долететь, клавиатура — начать закрываться; следующий фокус
     * отменяет таймер и дотягивает сразу. */
    var blurTimer = null;
    document.addEventListener('focusout', function () {
      if (blurTimer) { try { clearTimeout(blurTimer); } catch (x) {} }
      blurTimer = null;
      try {
        blurTimer = setTimeout(function () {
          blurTimer = null;
          syncHeaderLift();
        }, 300);
      } catch (x) {}
    });
    document.addEventListener('focusin', function () {
      if (blurTimer) { try { clearTimeout(blurTimer); } catch (x) {} blurTimer = null; }
    });
    document.addEventListener('focusin', centerActiveLine);
    /* Позиция редактирования (v268, детект v269): сохраняем ПОСЛЕ
     * centerActiveLine (порядок подписок), при закрытии клавиатуры
     * возвращаем. Фокус на чужом поле ввода обнуляет позицию. */
    try {
      if (window.visualViewport) {
        vvBaseH = window.visualViewport.height || 0;
        window.visualViewport.addEventListener('resize', onVvResizeEdit);
        /* v272: панорама vv (открытие/сброс при закрытии клавиатуры)
         * не шлёт window scroll — слушаем и её. */
        window.visualViewport.addEventListener('scroll',
          function () { trackEditScroll(false); });
      }
      /* v284: тап мимо с сохранением фокуса (как «Назад»). Pointer-события
       * на документе: тап без сдвига гасит клавиатуру через readOnly,
       * свайп/прокрутка (сдвиг > 10px) не перехватываются. */
      try {
        document.addEventListener('pointerdown', onKbTapDown, true);
        document.addEventListener('pointermove', onKbTapMove, true);
        document.addEventListener('pointerup', onKbTapUp, true);
        document.addEventListener('pointercancel', onKbTapCancel, true);
      } catch (x) {
        document.addEventListener('pointerdown', onKbTapDown, true);
        document.addEventListener('pointermove', onKbTapMove, true);
        document.addEventListener('pointerup', onKbTapUp, true);
      }
      /* Слушатель передаёт явный флаг: события scroll приходят с Event
       * (truthy) — без обёртки ветка добра приняла бы его за таймер. */
      window.addEventListener('scroll', function () { trackEditScroll(false); }, true);
      document.addEventListener('focusin', function (e) {
        try {
          cancelKbKeepBlur();
          var t = e && e.target;
          if (!t || (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA')) return;
          if (t.classList && t.classList.contains('tinput')) {
            stopEditHold();
            editScrollY = window.pageYOffset || 0;
            editCloseSeen = false;
            /* Телеметрия (v270): одна правка = один журнал —
             * кольцо сбрасываем при каждом фокусе на строке. */
            try { localStorage.removeItem(EP_KEY); } catch (x) {}
            epLastScroll = -1;
            /* v272: панорама уже открыта (переключение полей) —
             * составная позиция с первого кадра. */
            editPan = (window.visualViewport &&
              window.visualViewport.offsetTop) || 0;
            editScrollY += editPan;
            epLog('f:' + (window.pageYOffset || 0) + '/' +
              ((window.visualViewport && window.visualViewport.offsetTop) || 0));
            /* База закрытого вьюпорта: при уже открытой клавиатуре
             * (переключение полей) текущая высота меньше — не трогаем. */
            var evv = window.visualViewport;
            var eh = evv ? (evv.height || 0) : 0;
            if (eh > vvBaseH) vvBaseH = eh;
          } else {
            if (editScrollY != null) epLog('fx');
            stopEditHold();
            editScrollY = null;
            editPan = 0;
          }
        } catch (x) {}
      });
      /* v282: ручное касание/колесо после закрытия клавиатуры снимает
       * удержание — пользователь может свободно прокручивать список. */
      function cancelEditHold() { stopEditHold(); cancelKbKeepBlur(); }
      try {
        document.addEventListener('touchstart', cancelEditHold, { passive: true });
        document.addEventListener('pointerdown', cancelEditHold);
        window.addEventListener('wheel', cancelEditHold, { passive: true });
      } catch (x) {
        try {
          document.addEventListener('touchstart', cancelEditHold);
          document.addEventListener('pointerdown', cancelEditHold);
        } catch (e2) {}
      }
    } catch (x) {}
    /* Пересчёт при отпускании: settled-события иногда не приходят вовсе —
     * принудительный пересчёт на touchend лечит без ожидания событий. */
    function touchUp() {
      try { syncHeaderLift(); } catch (x) {}
    }
    try {
      document.addEventListener('touchend', touchUp, { passive: true });
      document.addEventListener('touchcancel', touchUp, { passive: true });
    } catch (x) {
      try {
        document.addEventListener('touchend', touchUp);
        document.addEventListener('touchcancel', touchUp);
      } catch (e2) {}
    }
    /* Сторож (v176): пока фокус в поле, раз в 500мс принудительно
     * пересчитываем дотяжку. Лечит любое залипание (непришедшие события,
     * пропущенный touchend): хуже не делает — без изменений dedup
     * отбрасывает лишнее. Гасится потерей фокуса и скрытием вкладки. */
    try {
      document.addEventListener('focusin', headWatchStart);
      document.addEventListener('focusout', headWatchStop);
      document.addEventListener('visibilitychange', function () {
        try { if (document.hidden) headWatchStop(); } catch (x) {}
      });
    } catch (x) {}
  } catch (x) {}
}

var api = {
  init: init,
  render: render,
  renderPlanLines: renderPlanLines,
  renderMemorialLines: renderMemorialLines,
  renderStatus: renderStatus,
  expandForAnchor: expandForAnchor,
  autosize: autosize,
  fitChipRow: fitChipRow,
  updateDurchip: updateDurchip,
  refreshDurchips: refreshDurchips,
  hideKeyboardKeepFocus: hideKeyboardKeepFocus
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.EBRender = api;
}
})();
