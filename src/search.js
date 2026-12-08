/* search.js — поиск по задачам: оверлей, навигация, подсветка.
 * Вынесен из app.js (рефакторинг, этап 1): код перенесён как есть,
 * всё общее — только через ctx (см. init). Своих глобалов не трогает.
 * UMD: браузер (window.EBSearch) + Node (module.exports) для тестов.
 *
 * Контекст ctx (всё обязательное, без значений по умолчанию нет работы):
 *   on, L, render — стабильные ссылки;
 *   getState() — state переназначается (boot/undo), читать только так;
 *   lineTasks, lineIndent — стабильные ссылки;
 *   getCollapsed() — collapsed переназначается (setAllCollapsed/load);
 *   saveCollapsed, isDoneHidden(), toggleDoneHidden.
 */
(function () {
'use strict';

var C = null;
var searchIds = [], searchIdx = -1, searchScrollY = 0, searchLanded = false;

function el(id) { return document.getElementById(id); }

/* Какая полноэкранная страница открыта: 'list' | 'plan' | 'memorial'.
 * Страницы mutually exclusive (открытие другой закрывает первую) —
 * достаточно класса .open. Нужно для скролла/центровки/подсветки:
 * у каждого списка свой контейнер и свой скроллер (FR-109). */
function searchPage() {
  try {
    var mp = el('memorialPage');
    if (mp && mp.classList.contains('open')) return 'memorial';
  } catch (x) {}
  try {
    var pp = el('planPage');
    if (pp && pp.classList.contains('open')) return 'plan';
  } catch (x) {}
  return 'list';
}

/* Оверлей над клавиатурой: сама клавиатура (и её полоса с картой/
 * ключом/геопозицией) — системная, кнопки оверлея она перекрывает.
 * Поднимаем оверлей на высоту клавиатуры через visualViewport. */
function searchLift() {
  var bar = el('searchBar');
  if (!bar || !bar.classList.contains('open')) return;
  var off = 0;
  try {
    if (window.visualViewport) {
      off = (window.innerHeight || 0) - window.visualViewport.height -
        (window.visualViewport.offsetTop || 0);
      if (!(off > 0)) off = 0;
    }
  } catch (x) { off = 0; }
  bar.style.bottom = off ? off + 'px' : '';
  syncSearchSpace();
}
/* Низ страницы — на уровне верха окна поиска: иначе нижние задачи
 * уходят под панель (особенно когда клавиатура спряталась и панель
 * снова внизу). Отступ = высота панели, снимается при закрытии. */
function syncSearchSpace() {
  var main = null;
  try { main = document.querySelector('main'); } catch (x) { main = null; }
  if (!main) return;
  var bar = el('searchBar');
  if (bar && bar.classList.contains('open')) {
    var h = 0;
    try { h = bar.getBoundingClientRect().height; } catch (x) { h = 0; }
    if (h > 0) main.style.paddingBottom = (h + 12) + 'px';
  } else {
    main.style.paddingBottom = '';
  }
}

function searchUnlift() {
  try {
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', searchLift);
  } catch (x) {}
  var bar = el('searchBar');
  if (bar) bar.style.bottom = '';
}

function searchSetDisabled(id, v) {
  var b = el(id);
  if (b) b.disabled = !!v;
}

function updateSearchUI() {
  var inp = el('searchInput');
  var has = !!(inp && String(inp.value).trim());
  var n = searchIds.length;
  searchSetDisabled('searchGo', !has);
  searchSetDisabled('searchUp', !has || searchIdx <= 0);
  searchSetDisabled('searchDown', !has || searchIdx < 0 || searchIdx >= n - 1);
  var tot = el('searchTotal'), pos = el('searchPos');
  if (tot) tot.textContent = 'Совпадений: ' + n;
  if (pos) pos.textContent = n ? (searchIdx + 1) + '/' + n : '0/0';
}

function openSearch() {
  var state = C.getState();
  if (!state) return;
  try { searchScrollY = window.pageYOffset; } catch (x) { searchScrollY = 0; }
  searchIds = [];
  searchIdx = -1;
  searchLanded = false;
  var bar = el('searchBar');
  if (bar) bar.classList.add('open');
  var gm = el('gearMenu');
  if (gm) gm.classList.remove('open');
  var mm = el('memorialMenu');
  if (mm) mm.classList.remove('open');
  try {
    if (window.visualViewport) window.visualViewport.addEventListener('resize', searchLift);
  } catch (x) {}
  searchLift();
  var inp = el('searchInput');
  if (inp) {
    inp.value = '';
    /* Памятные даты (FR-109): клавиатура при открытии НЕ выскакивает —
     * поиск по кнопке; поле фокусируется только тапом пользователя.
     * Когда клавиатура появится — её поднимет тот же searchLift, что
     * у списка и планов. */
    if (searchPage() !== 'memorial') { try { inp.focus(); } catch (x) {} }
  }
  updateSearchUI();
}

function closeSearch(restore) {
  applySearchHit(null);
  searchUnlift();
  var bar = el('searchBar');
  if (bar) bar.classList.remove('open');
  syncSearchSpace();
  var inp = el('searchInput');
  if (inp) { try { inp.blur(); } catch (x) {} }
  searchIds = [];
  searchIdx = -1;
  /* Отмена: ничего не искали — вернуть страницу на место открытия;
   * поиск останавливался на задаче — оставить как есть. */
  if (restore && !searchLanded) { try { window.scrollTo(0, searchScrollY); } catch (x) {} }
  searchLanded = false;
}

/* Цель видна: разворачиваем предков (свёрнутые группы) и секцию
 * выполненных, если совпадение там. Памятные даты (FR-109): сворачивания
 * и секции у записей нет — строка всегда видна, разворачивать нечего. */
function ensureSearchVisible(id, page) {
  var state = C.getState();
  if (!state) return;
  if (page === 'memorial') return;
  var isPlanPage = page === 'plan';
  var t = C.L.getTask(state.tasks, id);
  if (!t) return;
  
  if (isPlanPage) {
    // Для плановой страницы: если план выполнен (planDoneShown), показываем секцию выполненных
    if (C.L.planDoneShown(t)) {
      if (C.isDoneHidden()) C.toggleDoneHidden();
    }
    // Планы не имеют сворачиваемых групп, поэтому просто рендерим
    C.render();
    return;
  }
  
  if (t.status === 'done') {
    if (C.isDoneHidden()) C.toggleDoneHidden();
  } else {
    var lt = [];
    try { lt = C.lineTasks(); } catch (x) { lt = []; }
    var idx = -1, i;
    for (i = 0; i < lt.length; i++) {
      if (lt[i].id === id) { idx = i; break; }
    }
    if (idx !== -1) {
      var collapsed = C.getCollapsed();
      var minInd = 999, changed = false;
      for (i = idx; i >= 0; i--) {
        var ind = C.lineIndent(lt[i]);
        if (ind < minInd) {
          minInd = ind;
          if (i !== idx && collapsed[lt[i].id]) {
            delete collapsed[lt[i].id];
            changed = true;
          }
        }
      }
      if (changed) C.saveCollapsed();
    }
  }
  C.render();
}

/* Низ зоны центровки — верх ПОЛОЖИВШЕЙСЯ панели поиска. Живой
 * getBoundingClientRect().top врёт сразу после «Поиск»: blur спрятал
 * клавиатуру, но панель ещё поднята (searchLift) — клавиатура доезжает
 * за 200–300 мс, панель опускается, задача остаётся выше центра.
 * Отдых = bottom:0, верх = innerHeight − высота панели (v223). */
function restingBarTop() {
  var bar = el('searchBar');
  var h = 0;
  try { h = bar ? bar.offsetHeight : 0; } catch (x) { h = 0; }
  if (!(h > 0)) return window.innerHeight || 800;
  return (window.innerHeight || 0) - h;
}

/* Строка — в середину между шапкой и верхом окна поиска. */
function scrollToSearchRow(id, page) {
  var box = el(page === 'plan' ? 'planLines'
    : page === 'memorial' ? 'memorialLines' : 'lines');
  if (!box || !box.querySelectorAll) return;
  var rows = box.querySelectorAll('.tline[data-id]');
  var row = null, i;
  for (i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-id') === id) { row = rows[i]; break; }
  }
  if (!row) return;
  
  /* Планы и памятные даты (FR-109): скролл внутри своей страницы —
   * окно не двигаем. */
  if (page === 'plan' || page === 'memorial') {
    var scroller = el(page === 'plan' ? 'planScroll' : 'memorialScroll');
    if (!scroller) return;
    
    /* Верхняя граница — шапка страницы (двухрядная), НЕ
     * основная <header>: та под оверлеем поиска и по высоте другая (v223). */
    var hd = null;
    if (page === 'plan') hd = el('planHead');
    else hd = el('memorialHead');
    var headBottom = hd ? hd.getBoundingClientRect().bottom : 0;
    var barTop = restingBarTop();
    var rh = row.getBoundingClientRect().height;
    
    /* Видимая высота между шапкой и панелью поиска */
    var visibleHeight = barTop - headBottom;
    
    /* Позиция строки относительно скроллера */
    var rowTopInScroller = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    
    /* Целевая позиция скролла: строка должна быть в центре видимой области
     * Для этого нужно, чтобы верх строки был на расстоянии (visibleHeight / 2 - rh / 2) от верха видимой области */
    var targetRowTop = headBottom + (visibleHeight / 2) - (rh / 2);
    var currentRowTop = row.getBoundingClientRect().top;
    var scrollDelta = currentRowTop - targetRowTop;
    
    var targetScroll = scroller.scrollTop + scrollDelta;
    if (targetScroll < 0) targetScroll = 0;
    var maxScroll = scroller.scrollHeight - scroller.clientHeight;
    if (targetScroll > maxScroll) targetScroll = maxScroll;
    
    try { scroller.scrollTop = targetScroll; } catch (x) {}
    return;
  }
  
  var headB = 0, barTop = restingBarTop(), rh = 0;
  try {
    var hd = document.querySelector('header');
    headB = hd ? hd.getBoundingClientRect().bottom : 0;
    rh = row.getBoundingClientRect().height;
  } catch (x) {}
  var want = headB + (barTop - headB) / 2 - rh / 2;
  var y = 0;
  try { y = window.pageYOffset + row.getBoundingClientRect().top - want; } catch (x) { y = 0; }
  if (y < 0) y = 0;
  try { window.scrollTo(0, y); } catch (x) {}
}

/* Подсветка текущего совпадения: снять со старой, поставить на новую.
 * Только классы — вёрстка не едет. Вызывать после каждого render(),
 * иначе фоновый синк снесут подсветку вместе со строками.
 * Снятие (id=null) чистит ВСЕ контейнера (v223 + FR-109): closeSearch
 * не знает, откуда пришли, и обводка не должна пережить отмену —
 * #lines, #planLines и #memorialLines.
 * page — 'list' | 'plan' | 'memorial'; без него страница определяется
 * сама (render дотягивает подсветку, не зная страницы). */
function applySearchHit(id, page) {
  if (!id) {
    var boxes = ['lines', 'planLines', 'memorialLines'], bi;
    for (bi = 0; bi < boxes.length; bi++) {
      var bx = el(boxes[bi]);
      if (!bx || !bx.querySelectorAll) continue;
      var all = bx.querySelectorAll('.tline.search-hit');
      var ai;
      for (ai = 0; ai < all.length; ai++) all[ai].classList.remove('search-hit');
    }
    return;
  }
  if (page !== 'plan' && page !== 'memorial') page = searchPage();
  var box = el(page === 'plan' ? 'planLines'
    : page === 'memorial' ? 'memorialLines' : 'lines');
  if (!box || !box.querySelectorAll) return;
  var rows = box.querySelectorAll('.tline[data-id]');
  var i;
  for (i = 0; i < rows.length; i++) {
    if (rows[i].getAttribute('data-id') === id) { rows[i].classList.add('search-hit'); break; }
  }
}

/* Текущее совпадение для перерисовки из приложения (render). */
function currentId() {
  if (searchIdx >= 0 && searchIdx < searchIds.length) return searchIds[searchIdx];
  return null;
}

/* Вспышка новой записи (v264, FR-109): скролл в центр + та же обводка
 * .search-hit, что в поиске, и снятие класса через ms (по умолчанию 3 сек).
 * Живёт вне текущего поиска: render() дотягивает по flashId(), пока вспышка
 * активна — фоновый синк внутри окна не снесёт обводку со строки. */
var flashRowId = null, flashTimer = null;

function flashHit(id, page, ms) {
  if (!id) return;
  flashOff();
  flashRowId = id;
  if (page !== 'plan' && page !== 'memorial') page = searchPage();
  scrollToSearchRow(id, page);
  applySearchHit(id, page);
  try {
    flashTimer = setTimeout(flashOff, ms > 0 ? ms : 3000);
  } catch (x) { flashTimer = null; }
}

/* Снять вспышку: таймер (если был) + класс у строки с id во всех
 * контейнерах — строка могла пересоздаться render'ом за окно вспышки.
 * Своё текущее совпадение поиска не трогаем (обводку вернёт render). */
function flashOff() {
  if (flashTimer) { try { clearTimeout(flashTimer); } catch (x) {} flashTimer = null; }
  var id = flashRowId;
  flashRowId = null;
  if (!id || currentId() === id) return;
  var boxes = ['lines', 'planLines', 'memorialLines'], bi;
  for (bi = 0; bi < boxes.length; bi++) {
    var bx = el(boxes[bi]);
    if (!bx || !bx.querySelectorAll) continue;
    var all = bx.querySelectorAll('.tline.search-hit');
    var ai;
    for (ai = 0; ai < all.length; ai++) {
      if (all[ai].getAttribute('data-id') === id) all[ai].classList.remove('search-hit');
    }
  }
}

/* Активная вспышка для дотяжки из render(). */
function flashId() {
  return flashRowId;
}

function gotoSearch(i) {
  if (!searchIds.length) return;
  if (i < 0) i = 0;
  if (i > searchIds.length - 1) i = searchIds.length - 1;
  searchIdx = i;
  searchLanded = true;
  
  /* Где ищем (FR-109): список / планы / памятные даты. */
  var page = searchPage();
  ensureSearchVisible(searchIds[i], page);
  
  /* Планы: render между (ensure зовёт render, строки строятся заново) —
   * скролл и подсветка отложенным кадром. Список и памятные даты
   * (строки на месте, render не нужен) — сразу. */
  if (page === 'plan') {
    setTimeout(function() {
      scrollToSearchRow(searchIds[i], page);
      applySearchHit(searchIds[i], page);
    }, 50);
  } else {
    scrollToSearchRow(searchIds[i], page);
    applySearchHit(searchIds[i], page);
  }
  
  updateSearchUI();
}

function doSearch() {
  var state = C.getState();
  if (!state) return;
  var inp = el('searchInput');
  var q = inp ? inp.value : '';
  /* Скрываем клавиатуру — дальше прыжок к первому совпадению. */
  if (inp) { try { inp.blur(); } catch (x) {} }
  
  var page = searchPage();
  
  /* Памятные даты (FR-109, T-ANNIV-06): отдельный поиск по массиву
   * memorials — НЕ searchTasks и не planTasks (записи не задачи, NG-15).
   * Порядок id — порядок массива; скролл/подсветка — по #memorialLines. */
  if (page === 'memorial') {
    searchIds = C.L.searchMemorials(
      Array.isArray(state.memorials) ? state.memorials : [], q);
    searchIdx = searchIds.length ? 0 : -1;
    if (searchIds.length) gotoSearch(0);
    else { applySearchHit(null); updateSearchUI(); }
    return;
  }
  
  var isPlanPage = page === 'plan';
  
  var live = [], dn = [];
  try { 
    if (isPlanPage) {
      // Для вкладки планирования ищем по всем задачам (включая плановые)
      live = C.L.planTasks(state.tasks);
    } else {
      // Для основной вкладки ищем только по живым задачам
      live = C.lineTasks(); 
    }
  } catch (x) { live = []; }
  
  try { 
    if (!isPlanPage) {
      dn = C.L.doneList(state.tasks); 
    }
  } catch (x) { dn = []; }
  
  var searchOpts = isPlanPage ? { searchPlans: true } : {};
  searchIds = C.L.searchTasks(live.concat(dn), q, searchOpts);
  searchIdx = searchIds.length ? 0 : -1;
  if (searchIds.length) gotoSearch(0);
  else { applySearchHit(null); updateSearchUI(); }
}

function init(ctx) {
  C = ctx;
  ctx.on('searchBtn', 'click', function () { openSearch(); });
  /* 🔍 в панели страницы памятных дат (FR-109): тот же оверлей
   * #searchBar, что у списка и планов — поведение (Вверх/Вниз, счётчик,
   * Отмена, searchLift) общее, отличие — только в doSearch. */
  ctx.on('memorialSearchBtn', 'click', function () { openSearch(); });
  ctx.on('searchGo', 'click', function () { doSearch(); });
  ctx.on('searchCancel', 'click', function () { closeSearch(true); });
  ctx.on('searchUp', 'click', function () { if (searchIdx > 0) gotoSearch(searchIdx - 1); });
  ctx.on('searchDown', 'click', function () { if (searchIdx >= 0 && searchIdx < searchIds.length - 1) gotoSearch(searchIdx + 1); });
  ctx.on('searchInput', 'input', function () {
    /* Запрос поменялся — старые совпадения недействительны. */
    searchIds = [];
    searchIdx = -1;
    updateSearchUI();
  });
  ctx.on('searchInput', 'keydown', function (e) {
    if (e && e.key === 'Enter') {
      var inp = el('searchInput');
      if (inp && String(inp.value).trim()) {
        if (e.cancelable) e.preventDefault();
        doSearch();
      }
    }
  });
}

var api = {
  init: init,
  openSearch: openSearch,
  applySearchHit: applySearchHit,
  currentId: currentId,
  flashHit: flashHit,
  flashId: flashId
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else if (typeof window !== 'undefined') {
  window.EBSearch = api;
}
})();
