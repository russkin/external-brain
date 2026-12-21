'use strict';
/* Строковые регрессы устройства/кэша/версий: методика из alex/purchases. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const syncSrc = fs.readFileSync(path.join(root, 'sync.js'), 'utf8');
const storeSrc = fs.readFileSync(path.join(root, 'store.js'), 'utf8');
const swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const diagSrc = fs.readFileSync(path.join(root, 'src/diag.js'), 'utf8');
const historySrc = fs.readFileSync(path.join(root, 'src/history.js'), 'utf8');
const settingsSrc = fs.readFileSync(path.join(root, 'src/settings.js'), 'utf8');
const searchSrc = fs.readFileSync(path.join(root, 'src/search.js'), 'utf8');
const trigSrc = fs.readFileSync(path.join(root, 'src/triggers.js'), 'utf8');
const gestSrc = fs.readFileSync(path.join(root, 'src/gestures.js'), 'utf8');
const rendSrc = fs.readFileSync(path.join(root, 'src/render.js'), 'utf8');
const logicSrc = fs.readFileSync(path.join(root, 'src/logic.js'), 'utf8');
const pagesYml = fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8');

function appVersion() {
  const m = appSrc.match(/APP_VERSION\s*=\s*'([^']+)'/);
  return m && m[1];
}

function swCache() {
  const m = swSrc.match(/CACHE\s*=\s*'([^']+)'/);
  return m && m[1];
}

describe('версии app.js и sw.js меняются вместе', () => {
  it('APP_VERSION и CACHE содержат одну метку', () => {
    const v = appVersion();
    const c = swCache();
    assert.ok(v, 'нет APP_VERSION в app.js');
    assert.ok(c, 'нет CACHE в sw.js');
    assert.ok(c.includes(v), 'CACHE ' + c + ' не содержит ' + v);
  });
  it('версия видна в шапке', () => {
    assert.ok(html.includes('id="appVerHead"'), 'нет appVerHead в шапке');
    assert.ok(rendSrc.includes("el('appVerHead')"), 'версия не подставляется');
  });
});

describe('service worker: методика кэша', () => {
  it('install берёт файлы из сети (cache reload)', () => {
    assert.ok(swSrc.includes("cache: 'reload'"), 'нет cache reload в install');
  });
  it('чужие домены мимо воркера (иначе Safari роняет синк)', () => {
    assert.ok(swSrc.includes("indexOf(self.location.origin) !== 0"),
      'API синка идёт через SW — в Safari 15 respondWith(undefined)');
    assert.ok(swSrc.includes("Promise.reject(new Error('offline'))"),
      'обрыв без кэша даёт null вместо честной ошибки сети');
  });
  it('старые кэши чистятся, клиент захватывается', () => {
    assert.ok(swSrc.includes('skipWaiting'), 'нет skipWaiting');
    assert.ok(swSrc.includes('clients.claim'), 'нет clients.claim');
  });
  it('проверка версии идёт мимо кэша', () => {
    assert.ok(swSrc.includes('nocache='), 'нет bypass nocache в sw.js');
    assert.ok(trigSrc.includes('?nocache='), 'нет проверки версии в src/triggers.js');
    assert.ok(trigSrc.includes('caches.delete'), 'нет чистки кэша при обновлении');
  });
  it('в кэш положены все части оболочки', () => {
    for (const u of ["'./'", 'index.html', 'app.js', 'store.js', 'sync.js', 'src/logic.js', 'src/search.js', 'src/diag.js', 'src/settings.js', 'src/history.js', 'src/integrity.js', 'src/triggers.js', 'src/gestures.js', 'src/render.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'docs/USER_GUIDE.html', 'docs/VERSIONS.html']) {
      assert.ok(swSrc.includes(u), 'нет ' + u + ' в ASSETS');
    }
  });
});

describe('без системных диалогов (iOS)', () => {
  it('нет вызовов prompt(', () => {
    /* Точку исключаем: deferredPrompt.prompt() — не системный диалог. */
    assert.ok(!/(^|[^A-Za-z_$.])prompt\s*\(/.test(appSrc), 'найден prompt(');
  });
  it('нет вызовов confirm(', () => {
    assert.ok(!/(^|[^A-Za-z_$])confirm\s*\(/.test(appSrc), 'найден confirm(');
  });
  it('есть своя модалка', () => {
    assert.ok(appSrc.includes('modalBack'), 'нет modalBack');
    assert.ok(appSrc.includes('askText'), 'нет askText');
    assert.ok(appSrc.includes('askConfirm'), 'нет askConfirm');
    assert.ok(appSrc.includes('function askInfo'), 'нет инфо-окна без поля ввода');
    assert.ok(appSrc.includes("askInfo('Все удалённые уже сжаты") &&
      appSrc.includes("askInfo('Локальная копия пока не создавалась") &&
      appSrc.includes("askInfo('Постоянная копия не создавалась"),
      'инфо-поводы идут через askText с полем ввода');
    assert.ok(/function askInfo[\s\S]{0,1200}cancel\.style\.display = 'none'/.test(appSrc) &&
      /function askInfo[\s\S]{0,1200}cancel\.style\.display = ''/.test(appSrc),
      'инфо-окно не прячет/возвращает Отмену');
  });
});

describe('устойчивость к рассинхрону кэшей', () => {
  it('все подписки через защищённый on()', () => {
    assert.ok(appSrc.includes('function on(id, ev, fn)'), 'нет on()');
    assert.ok(!/getElementById\('[a-zA-Z]+'\)\.addEventListener/.test(appSrc), 'прямая подписка без on()');
  });
  it('глобальные ошибки видны в статусе', () => {
    assert.ok(appSrc.includes("addEventListener('error'"), 'нет onerror');
    assert.ok(appSrc.includes('bootStack'), 'нет bootStack');
    assert.ok(appSrc.includes('lastAction'), 'нет lastAction');
    assert.ok(html.includes('id="diagBtn"'), 'нет diagBtn');
    assert.ok(storeSrc.includes('external-brain-backup-v1') &&
      storeSrc.includes('backupWrite(lastPersisted)'),
      'нет локальной копии state перед каждым сохранением');
    assert.ok(storeSrc.includes('skipBackupOnce') && storeSrc.includes('restoreBackup'),
      'восстановление перетирает собственную копию');
    assert.ok(html.includes('id="restoreBtn"') && appSrc.includes('on(\'restoreBtn\''),
      'нет кнопки восстановления копии');
    assert.ok(diagSrc.includes('Локальная копия: ') && diagSrc.includes('backupInfo'),
      'копия не видна в диагностике');
    /* Диагностика v72: сжатая статистика + синк/размер/сеть/устройство/SW.
     * v249: строка «Задач» несёт расклад (планов + живых всего) — иначе
     * «живых 225» при «Задач: 82» читается как рассинхрон счётчиков.
     * v252: «готово» → «выполненных», планы разбиты на живые/выполненные. */
    assert.ok(diagSrc.includes("'Задач: ' + alive + ' · выполненных '") &&
      diagSrc.includes("' · планов ' + (plN - plDone) + ' · выполненных ' + plDone +") &&
      diagSrc.includes("' (живых всего ' + liveN + ')'"),
      'нет строки «Задач: N · выполненных M · планов P · выполненных K (живых всего L)»');
    assert.ok(!diagSrc.includes('Лягушка: '), 'строка диагностики про удалённое поле не удалена');
    assert.ok(diagSrc.includes("'Обновление: SW '"), 'нет строки SW/кэша');
    assert.ok(diagSrc.includes('external-brain-synclog-v1'), 'нет времени последнего синка');
    assert.ok(diagSrc.includes("'Ошибка синка: '"), 'нет строки ошибки синка');
    assert.ok(diagSrc.includes("'Данные: '"), 'нет времени изменения данных');
    assert.ok(diagSrc.includes("'Ошибок JS: нет'"), '«Ошибок: нет» спорит с журналом синка');
    assert.ok(diagSrc.includes('(локальный журнал цел)'), 'нет пометки о целости журнала при log-error');
    assert.ok(diagSrc.includes("' · свёрнуто групп '") && diagSrc.includes("'История: ↩ '"),
      'нет локальных флагов/истории');
    assert.ok(diagSrc.includes("'Размер: '") && diagSrc.includes("'Сеть: '") &&
      diagSrc.includes("'Устройство: '") && diagSrc.includes("'Последнее действие: '"),
      'нет размера/сети/устройства/последнего действия');
    assert.ok(diagSrc.includes('function diagSwInfo()') && diagSrc.includes('diagText().then'),
      'diagText не асинхронный/без SW-инфо');
    /* Окно диагностики: Поделиться + Закрыть (не OK), журнал синка внизу. */
    assert.ok(diagSrc.includes("showInfo('Диагностика', txt, txt)"),
      'диагностика не открывается через showInfo');
    assert.ok(appSrc.includes("ok.textContent = 'Закрыть'") &&
      appSrc.includes("clear.textContent = 'Поделиться'") &&
      appSrc.includes("cancel.style.display = 'none'"),
      'нет кнопок Поделиться+Закрыть / скрытой Отмены');
    assert.ok(appSrc.includes('insertBefore(clear, ok)') &&
      appSrc.includes('insertBefore(ok, clear)'),
      'Закрыть не после Поделиться / порядок кнопок не возвращается');
    assert.ok(diagSrc.includes("lines.push('Журнал:')") && trigSrc.includes("EBDiag.push('ошибка синка: "),
      'нет журнала синк-ошибок в диагностике');
    /* Постоянная («вечная») копия: кнопка + автокопия при обновлении версии. */
    assert.ok(storeSrc.includes('external-brain-pin-v1') && storeSrc.includes('external-brain-pin-ver-v1'),
      'нет ключей постоянной копии');
    assert.ok(storeSrc.includes('savePinNow') && storeSrc.includes('pinOnVersion') &&
      storeSrc.includes('restorePin'), 'нет API постоянной копии');
    assert.ok(html.includes('id="pinSaveBtn"') && appSrc.includes('on(\'pinSaveBtn\'') &&
      html.includes('id="pinRestoreBtn"') && appSrc.includes('on(\'pinRestoreBtn\''),
      'нет кнопок постоянной копии');
    assert.ok(appSrc.includes('pinOnVersion(APP_VERSION)') && diagSrc.includes('Постоянная копия: '),
      'нет авто-пина/диагностики постоянной копии');
    /* v66 + FR-107/D3: в пине ТОЛЬКО данные — tasks и memorials
     * (без настроек/токена) + история ↩ в localStorage. */
    assert.ok(/function pinWrite[\s\S]{0,400}state: \{ tasks:/.test(storeSrc) &&
      /function pinWrite[\s\S]{0,500}memorials:/.test(storeSrc) &&
      !/function pinWrite[\s\S]{0,400}settings/.test(storeSrc),
      'в постоянной копии не оба массива или хранятся настройки/токен');
    assert.ok(historySrc.includes('external-brain-undo-v1') && historySrc.includes('external-brain-redo-v1') &&
      historySrc.includes('pushUndo') && historySrc.includes('histSave'),
      'история отмены не переживает перезагрузку');
    assert.ok(appSrc.includes('window.EBHistory.load()') &&
      appSrc.includes('function snapTasks() { return window.EBHistory.snapTasks(); }'),
      'app.js не ходит в историю через мост (вынос нечистый)');
    /* v67: задачи с пустым текстом — полноценные строки, не черновики. */
    assert.ok(!appSrc.includes("if (!t || t.deleted || !String(t.title || '').trim()) continue;"),
      'lineTasks фильтрует пустые задачи');
    assert.ok(!appSrc.includes('return !t.deleted && t.title;'),
      'fullList фильтрует пустые задачи');
    assert.ok(appSrc.includes("placeTaskAfter(newAnchor, '', putIndent, true)"),
      'нет создания пустой задачи по Enter');
    assert.ok(!appSrc.includes("return 'removed'") &&
      appSrc.includes("clarifyTask(state.tasks, taskId, { title: '' })"),
      'commitLine удаляет задачу с пустым текстом вместо очистки');
    assert.ok(rendSrc.includes("inp.placeholder = '…';") && !rendSrc.includes('Новая задача'),
      'у пустой задачи остался черновик-плейсхолдер');
    /* v69: grabDy — при захвате, иначе дыра недобирает вверх. */
    assert.ok(gestSrc.includes('grabDy = e.clientY - div.getBoundingClientRect().top') &&
      gestSrc.includes('if (grabDy == null)'),
      'grabDy меряется в pointerdown, а не при старте режима');
    /* no-draft: создания по потере фокуса больше нет — строка рождается
     * задачей сразу по Enter; недописанное живёт в задаче (автосейв). */
    assert.ok(!appSrc.includes('function createDraftOnBlur'),
      'blur-создание осталось (черновик не выкручен)');
    assert.ok(!appSrc.includes('createDraftOnBlur(inp, indent)'),
      'подписка blur на создание осталась');
    /* v70: каретка в начале ПУСТОЙ строки — не «вставка сверху»:
     * иначе вторая пустая прыгает выше первой. */
    assert.ok(/atStart = inp\.selectionStart === 0 && inp\.selectionEnd === 0 &&\s*\n\s*!!String\(inp\.value \|\| ''\)\.trim\(\)/.test(appSrc),
      'atStart считает пустую строку вставкой сверху');
    /* no-draft: поля-черновика нет — пересчёт его якоря после драга
     * не нужен, порядок пишется досдвиговым слепком. */
    assert.ok(gestSrc.includes('var reordered = persistLineOrder(preDrop, box)') &&
      !gestSrc.includes('dR.afterId = newAfterB'),
      'пересчёт якоря черновика остался');
    /* Отмена возвращает и отступ: слепок истории — до applyDropIndent,
     * иначе ↩ возвращал порядок, но не уровень (родитель не уходил с 1 на 0). */
    assert.ok(gestSrc.includes('var preDrop = (di !== -1 && di !== oldPos) ? C.snapFull() : null'),
      'нет досдвигового слепка перед applyDropIndent');
    assert.ok(gestSrc.includes('function persistLineOrder(beforeOverride, boxOverride)'),
      'persistLineOrder не принимает досдвиговый слепок');
    assert.ok(gestSrc.includes('if (!reordered && preDrop && C.snapTasks() !== preDrop.tasks)'),
      'чистое изменение отступа без сдвига порядка не пишется в историю');
    assert.ok(html.includes('id="repoBtn"') && settingsSrc.includes('on(\'repoBtn\''),
      'нет пункта «Репозиторий и токен»');
    assert.ok(!appSrc.includes('on(\'repoBtn\'') && !appSrc.includes('openRepoModal'),
      'настройки остались в app.js (вынос нечистый)');
    assert.ok(html.includes('id="repoModalBack"') && html.includes('#repoModalBack { display: none;'),
      'настройки — не модальное окно по центру');
    assert.ok(html.includes('id="repoModalInput"') && html.includes('id="repoSaveBtn"') &&
      html.includes('id="repoCancelBtn"'),
      'в окне настроек нет двух полей и кнопок Сохранить/Отмена');
    assert.ok(settingsSrc.includes('только для администратора'), 'нет предупреждения для администратора');
    /* v74: светофор «!» при 409/422 + тап по нему — принудительный синк; сеть ⇅ в шапке.
     * Движок и триггеры — модуль src/triggers.js (этап 5). */
    assert.ok(trigSrc.includes("color === 'red' && /github-put (409|422)/.test(err)") &&
      trigSrc.includes("n.style.color = alert ? '#fff' : '#ffb300'"),
      'нет «!» цветом по типу ошибки (белый — конфликт, жёлтый — обычная)');
    assert.ok(trigSrc.includes("on('syncLight', 'click', function () { doSync(true); })"),
      'нет тапа по светофору — принудительного синка');
    /* v121/v127: игры с яркостью отменены (v128) — обычные яркие цвета;
     * v136: оба «!» поверх квадратика (отдельного слева нет), цвет
     * различает ошибки — белый при конфликте, жёлтый при обычной. */
    assert.ok(trigSrc.includes('#4caf50') && trigSrc.includes('#ffc107') &&
      trigSrc.includes('#f44336') && trigSrc.includes('#bbb'),
      'цвета светофора не исходные яркие');
    assert.ok(!html.includes('id="syncAlert"') && !trigSrc.includes("el('syncAlert')"),
      'отдельный знак слева от квадратика остался');
    assert.ok(trigSrc.includes("n.textContent = '!'") &&
      trigSrc.includes("var warn = color === 'red';"),
      'нет «!» поверх квадратика при ошибке');
    /* v266: значок сети (⇅ + скорость МБ/с) убран из шапки по заказу
     * хозяина — не используется. Элементов и логики быть не должно. */
    assert.ok(!trigSrc.includes('function renderNet()') && !trigSrc.includes("el('netStatus')") &&
      !trigSrc.includes("' МБ/с'"),
      'логика индикатора сети в src/triggers.js осталась');
    assert.ok(!html.includes('id="netStatus"') && !html.includes('id="netType"') &&
      !html.includes('netwrap'),
      'элементы сети в шапке остались');
    /* v75: журнал синка уходит на сервер при github-ошибке (как в purchases). */
    assert.ok(diagSrc.includes('function maybePublishJournal()') &&
      trigSrc.includes("if (/github-/.test(lastErrMsg)) window.EBDiag.maybePublishJournal();") &&
      diagSrc.includes("'logs/sync-'"),
      'нет публикации журнала в logs/');
    assert.ok(diagSrc.includes("now - lastJournalPublish < 15 * 60 * 1000"),
      'нет лимита 15 минут на публикацию журнала');
    assert.ok(diagSrc.includes('external-brain-device-v1') &&
      diagSrc.includes("'Публикация журнала: '") && diagSrc.includes("' · id '"),
      'нет deviceId/строк публикации в диагностике');
    assert.ok(trigSrc.includes('window.EBDiag.push(') && trigSrc.includes('window.EBDiag.save(') &&
      appSrc.includes('window.EBDiag.load()'),
      'движок синка не пишет в журнал модуля / метки не восстанавливаются');
    assert.ok(appSrc.includes('window.EBTriggers.restoreLog(window.EBDiag.load())'),
      'boot не отдаёт журнал модулю триггеров');
  });
});

describe('логика вызывается с state.tasks', () => {
  it('мутации получают state.tasks, а не state', () => {
    const fns = ['createTask', 'clarifyTask', 'completeTask', 'reopenBranch', 'removeTask', 'setIndent'];
    for (const fn of fns) {
      assert.ok(!new RegExp('L\\.' + fn + '\\(state[^.]').test(appSrc), 'найден вызов ' + fn + '(state, …)');
      assert.ok(!new RegExp('L\\.' + fn + '\\(state[^.]').test(gestSrc), 'найден вызов ' + fn + '(state, …) в жестах');
    }
    for (const fn of ['createTask', 'clarifyTask', 'removeTask', 'getTask', 'setIndent', 'reopenBranch']) {
      assert.ok(appSrc.includes('L.' + fn + '(state.tasks,'), 'нет вызова ' + fn + '(state.tasks, …)');
    }
  });
  it('стартовый экран: строки читаются из state.tasks', () => {
    for (const fn of ['shareText', 'doneShownList']) {
      assert.ok(appSrc.includes('L.' + fn + '(state.tasks'), 'нет ' + fn + '(state.tasks');
    }
    assert.ok(rendSrc.includes('L.stats(state.tasks'), 'нет stats(state.tasks');
    assert.ok(rendSrc.includes('renderLines'), 'нет renderLines');
    assert.ok(appSrc.includes("el('lines')"), 'нет lines в app.js');
    assert.ok(!appSrc.includes('focusTask(state.tasks'), 'фокус дня должен быть убран из UI');
  });
  it('стартовый экран: grip 6 точек + поле ввода', () => {
    assert.ok(html.includes('id="lines"'), 'нет lines в index.html');
    assert.ok(html.includes("class=\"grip\"") || html.includes('.grip'), 'нет grip в index.html');
    assert.ok(html.includes('tinput'), 'нет tinput в index.html/app');
    assert.ok(rendSrc.includes("className = 'tline'"), 'нет tline в src/render.js');
    assert.ok(rendSrc.includes("className = 'tinput'"), 'нет tinput в src/render.js');
    assert.ok(appSrc.includes('Enter'), 'нет Enter для новой строки');
  });
  it('отступ по месту отпускания: родители→0, внутри→от соседа', () => {
    assert.ok(gestSrc.includes('applyDropIndent'), 'нет пересчёта отступа при drop');
    assert.ok(gestSrc.includes('prevInd'), 'не смотрим соседа сверху');
    assert.ok(gestSrc.includes('nextInd'), 'не смотрим соседа снизу');
    assert.ok(gestSrc.includes('function nbrShown(r)') &&
      gestSrc.includes("rt.status === 'done'"),
      'соседи посадки — скрытые и выполненные (чужой отступ при drop)');
    assert.ok(gestSrc.includes('if (nbrShown(sibs[pi])) { prevRow = sibs[pi]; break; }'),
      'сосед сверху берётся без проверки видимости');
  });
  it('группы отступом: сдвиг за grip, наследование, потолок +1', () => {
    assert.ok(appSrc.includes('INDENT_STEP'), 'нет шага отступа');
    assert.ok(rendSrc.includes('marginLeft'), 'отступ не применяется к строке');
    assert.ok(appSrc.includes('lineIndent'), 'нет чтения уровня отступа');
    assert.ok(gestSrc.includes('indentBounds'), 'нет потолка «сосед сверху +1»');
    assert.ok(appSrc.includes('{ indent:'), 'новая строка не наследует отступ');
    assert.ok(/startIndent\(\)[\s\S]{0,1200}C\.lineIndent\(kt\) > lv0/.test(gestSrc),
      'сдвиг не собирает ветку — внучки отрываются');
    assert.ok(gestSrc.includes('C.lineIndent(kt) + delta'),
      'сдвиг двигает одну строку вместо ветки');
    assert.ok(gestSrc.includes('expandParentAbove(lvl)'),
      'сдвиг под свёрнутого прячет строку (родитель не разворачивается)');
    assert.ok(rendSrc.includes('function expandForAnchor(anchorId, indent)'),
      'создание под свёрнутым прячет задачу с рождения');
    assert.ok(rendSrc.includes('\nfunction expandForAnchor(anchorId, indent)'),
      'expandForAnchor внутри замыкания drag — из Enter не видна, Enter молча умирает');
  });
  it('уровни цветом, collapse, шапка с тремя кнопками', () => {
    assert.ok(html.includes('.tline[data-indent="1"]'), 'нет заливки уровней');
    assert.ok(html.includes('id="collapseAllBtn"'), 'нет кнопки свернуть всё');
    assert.ok(html.includes('id="expandAllBtn"'), 'нет кнопки развернуть всё');
    /* 🗑 из шапки убрана (FR-106, T-ANNIV-03a): на её месте 🗓, «Удалить
     * выполненные» осталось в ⚙ → Очистка (#clearDone). */
    assert.ok(!html.includes('id="deleteDoneBtn"'), 'кнопка deleteDoneBtn осталась в шапке');
    assert.ok(!appSrc.includes("on('deleteDoneBtn'"), 'подписка deleteDoneBtn осталась');
    assert.ok(appSrc.includes('toggleCollapse'), 'нет сворачивания по тапу');
    assert.ok(/function toggleCollapse\(id\)[\s\S]{0,800}e\.collapsed = bvCollapsed/.test(appSrc),
      'тап по точкам не пишет шаг истории — ↩ после разворота откатывает 📁 целиком');
    assert.ok(appSrc.includes('setAllCollapsed'), 'нет свернуть/развернуть всё');
    assert.ok(/function setAllCollapsed\(all\)[\s\S]{0,600}doneHidden = !!all/.test(appSrc),
      'свернуть/развернуть всё не трогает секцию выполненных');
    assert.ok(appSrc.includes('e.collapsed = bvCollapsed') && appSrc.includes('function setViewState'),
      '↩ после свернуть-всё не возвращает вид (только данные)');
    assert.ok(historySrc.includes('collapsed: vc') && historySrc.includes('setViewState'),
      'слепок истории без вида, возврат вида невозможен');
    assert.ok(appSrc.includes('askClearDone'), 'нет удаления выполненных с подтверждением');
    assert.ok(rendSrc.includes('collapsed-kid'), 'нет скрытия вложенных');
  });
  it('Корзина без выполненных не спрашивает подтверждение и убирает планы (v215)', () => {
    var iC = appSrc.indexOf('function askClearDone()');
    assert.ok(iC !== -1, 'нет askClearDone');
    var cBody = appSrc.slice(iC, appSrc.indexOf('function wire()', iC));
    assert.ok(cBody.includes('L.doneShownList(state.tasks)'),
      'корзина не по shown-выполненным (сработавший план не удалялся)');
    assert.ok(/if \(!L\.doneShownList\(state\.tasks\)\.length\) return;/.test(cBody),
      'нет раннего выхода при пустой секции выполненных');
    assert.ok(/doneShownList\(state\.tasks\)\.forEach/.test(cBody),
      'удаление идёт не по показанным выполненным');
    assert.ok(cBody.indexOf('doneShownList(state.tasks).length') < cBody.indexOf('askConfirm'),
      'пустая корзина показывает окно подтверждения');
    assert.ok(/hasPlan[\s\S]{0,200}задачи и планы/.test(cBody),
      'окно не предупреждает, что уйдут и планы');
    assert.ok(!/L\.doneList\(state\.tasks\)/.test(cBody),
      'остались по doneList — сработавший план корзине не попадает');
  });
  it('свайп-выполнено и секция под полем ввода', () => {
    assert.ok(html.includes('doneflag') || appSrc.includes('doneflag'), 'нет флага выполнено');
    assert.ok(gestSrc.includes('swiped'), 'нет раскрытия свайпом');
    assert.ok(appSrc.includes('toggleDoneSlide'), 'нет завершения со слайдом');
    assert.ok(rendSrc.includes('L.doneList(state.tasks)') &&
      appSrc.includes('L.doneShownList(state.tasks)'),
      'нет секции выполненных (render) или корзина не по показанным выполненным');
    assert.ok(rendSrc.includes('done-sep'), 'нет разделителя выполненных');
    assert.ok(rendSrc.includes('if (done.length)'),
      'разделитель пропадает, когда все выполненные спрятаны в свёрнутых группах');
    assert.ok(rendSrc.includes("addEventListener('click'") && appSrc.includes('toggleDoneHidden'),
      'нет тапа по разделителю для скрытия выполненных');
    assert.ok(appSrc.includes('loadDoneHidden') && appSrc.includes('doneHidden'),
      'состояние скрытия выполненных не сохраняется');
    assert.ok(rendSrc.includes("'Выполнено · ' + count"),
      'счётчик показывает видимых, а не всех выполненных');
    assert.ok(/sep\.addEventListener\('click'[\s\S]{0,600}e\.collapsed = bvCollapsed/.test(rendSrc),
      'тап по разделителю не пишет шаг истории');
    assert.ok(!appSrc.includes('expandDoneParents') && !appSrc.includes('anyDoneShown'),
      'тап по разделителю трогает сворачивание живых веток');
    assert.ok(!appSrc.includes('fullOrdered'),
      'обход предков по своему порядку: tombstone сдвигают индексы');
    assert.ok(rendSrc.includes('is-done'), 'нет зачёркивания');
    assert.ok(rendSrc.includes('doneShown: false') && !rendSrc.includes('isDoneShown(full'),
      'живые строки наследуют зачёркивание из полного порядка — фантом после сдвига под невидимого done-соседа (v188)');
    assert.ok(html.includes('user-select'), 'свайп проигрывает выделению текста');
    assert.ok(gestSrc.includes('_swOpen'), 'состояние свайпа рассинхронизировано');
    assert.ok(html.includes('translateX(-200px)'), 'флаг наезжает на поле задачи');
    assert.ok(gestSrc.includes('activeElement'), 'курсор остаётся в поле после выполнения');
  });
  it('возврат из выполненных и история undo/redo', () => {
    assert.ok(rendSrc.includes('Не выполнено'), 'нет флага возврата');
    assert.ok(appSrc.includes('L.reopenBranch(state.tasks'), 'нет возврата задачи');
    assert.ok(appSrc.includes('completeBranch'), 'ветка не выполняется целиком');
    assert.ok(appSrc.includes('reopenBranch'), 'ветка не возвращается целиком');
    assert.ok(appSrc.includes('hasLiveParent'), 'нет проверки живого родителя при возврате ветки');
    assert.ok(appSrc.includes('setIndent(state.tasks, taskId, 0)'), 'отступ вернувшейся не сбрасывается');
    assert.ok(html.includes('id="undoBtn"'), 'нет стрелки назад');
    assert.ok(html.includes('id="redoBtn"'), 'нет стрелки вперёд');
    assert.ok(historySrc.includes('function doUndo') && historySrc.includes('function doRedo'),
      'нет undo/redo');
    assert.ok(historySrc.includes('HISTORY_MAX'), 'история без лимита');
    assert.ok(!appSrc.includes('function doUndo') && !appSrc.includes('function applySnapshot'),
      'логика отмены осталась в app.js');
    assert.ok(historySrc.includes('deleted = true'), 'отмена создания не переживёт синк');
  });
  it('пустые строки: удаление флагом, сдвиг, перетаскивание; выполненные не таскаем', () => {
    assert.ok(rendSrc.includes('✕ Удалить'), 'нет флага удаления на пустой строке');
    assert.ok(rendSrc.includes('C.deleteEmptyTask(id)'), 'флаг не удаляет пустую строку');
    assert.ok(appSrc.includes('function deleteEmptyTask'), 'нет удаления пустой строки');
    assert.ok(appSrc.includes('lineTasks().length <= 1'), 'последняя строка удаляема');
    assert.ok(appSrc.includes('Backspace'), 'нет сброса пустого поля');
    assert.ok(appSrc.includes('placeTaskTop'), 'нет создания в начало');
    assert.ok(gestSrc.includes('не таскаем'), 'нет запрета drag выполненных');
  });
  it('Backspace: сцепка с предыдущей, курсор уезжает вверх', () => {
    assert.ok(appSrc.includes('function mergeTaskIntoPrev'), 'нет сцепки строк по Backspace');
    assert.ok(!appSrc.includes('function backspaceCreateDraft'), 'создание черновика по Backspace осталось');
    assert.ok(appSrc.includes('String(prev.title || \'\') + \' \' + curText'),
      'между наименованиями нет пробела');
    var iM = appSrc.indexOf('function mergeTaskIntoPrev');
    var mBody = appSrc.slice(iM, appSrc.indexOf('function commitLine'));
    assert.ok(mBody.includes('if (idx <= 0) return;'), 'Backspace в первой строке что-то делает');
    assert.ok(mBody.includes('L.removeTask(state.tasks, cur.id)'), 'текущая строка не удаляется');
    assert.ok(mBody.includes('focusTaskEnd(prev.id, prevLen + 1)'),
      'курсор не встаёт на стык верхней и перенесённого');
    assert.ok(mBody.includes('liveVal'), 'сцепка идёт не по живому значению строки');
    assert.ok(mBody.indexOf('var prevLen = String(prev.title') < mBody.lastIndexOf('mutate(function'),
      'длина верхней не запомнена до склейки');
    var iK = appSrc.indexOf("inp.addEventListener('keydown'");
    var kBody = appSrc.slice(iK, iK + 1400);
    assert.ok(!kBody.includes('backspaceCreateDraft()') && kBody.includes('mergeTaskIntoPrev(taskId, inp.value)'),
      'Backspace не обрабатывается в keydown');
    assert.ok(kBody.includes('inp.selectionStart === 0 && inp.selectionEnd === 0'),
      'нет каретки в начале строки');
  });
  it('Backspace на полностью удалённой строке: удалить её, ничего не копировать', () => {
    var iM = appSrc.indexOf('function mergeTaskIntoPrev');
    var mBody = appSrc.slice(iM, appSrc.indexOf('function commitLine'));
    assert.ok(mBody.includes('if (!live.trim())'), 'нет ветки пустой строки');
    assert.ok(mBody.includes('focusTaskEnd(prev.id);'),
      'курсор не в конец предыдущей при пустой строке');
    assert.ok(!mBody.includes('curText = String(cur.title'),
      'пустая строка тащит старый заголовок из state в склейку');
    var emptyBranch = mBody.slice(mBody.indexOf('if (!live.trim())'),
      mBody.indexOf('var curText = live.trim()'));
    assert.ok(!emptyBranch.includes('clarifyTask'),
      'в пустой ветке что-то пишет в предыдущую строку');
    assert.ok(emptyBranch.includes('L.removeTask(state.tasks, cur.id)'),
      'пустая строка не удаляется');
  });
  it('Сворачивание: выполненные дети прячутся, точки и 📁 смотрят в полном порядке', () => {
    assert.ok(appSrc.includes('function hasLiveKids'), 'нет проверки живых детей');
    assert.ok(appSrc.includes('function fullList'), 'нет полного списка задач');
    var iF = gestSrc.indexOf('function finish(e)');
    var fBody = gestSrc.slice(iF, iF + 2600);
    assert.ok(fBody.includes('hasLiveKids(tapped.id)'),
      'тап по точкам смотрит только на живых детей');
    var iS = appSrc.indexOf('function setAllCollapsed');
    var sBody = appSrc.slice(iS, iS + 450);
    assert.ok(sBody.includes('hasLiveKids(tasks[i].id)'),
      'свернуть все смотрит только на живых детей');
    assert.ok(rendSrc.includes('function makeGrip(arrow)') &&
      rendSrc.includes("g.textContent = arrow") &&
      rendSrc.includes("g.className = 'grip'"),
      'у родителя нет треугольника / grip пересобран');
    assert.ok(rendSrc.includes("arrow: !kids ? null : (collapsed[t.id] ? '▶' : '▼')") &&
      rendSrc.includes('makeGrip(opts.arrow)'),
      'треугольники ставятся не по состоянию группы (▶/▼)');
    assert.ok(rendSrc.includes('C.hasLiveKids(t.id)') &&
      appSrc.includes('hasLiveKids: hasLiveKids'),
      'треугольник смотрит и на выполненных детей (пустой треугольник)');
    assert.ok(html.includes('.grip.arrow'),
      'нет стиля треугольника');
    var iD = rendSrc.indexOf('Выполненные — под полем добавления');
    var dBody = rendSrc.slice(iD, iD + 2200);
    assert.ok(!dBody.includes('isHiddenByCollapse(full, di, collapsed)'),
      'секция выполненных зависит от сворачивания живых групп');
    assert.ok(dBody.includes('var doneVis = done.slice();'),
      'секция показывает не всех выполненных');
  });
  it('в жестах черновика нет: захват сразу ведёт строку', () => {
    assert.ok(!gestSrc.includes('var draftRowG'), 'коммит черновика при захвате остался');
    assert.ok(!gestSrc.includes('data-trailing'), 'жесты ищут поле-черновик');
    assert.ok(!gestSrc.includes('refocusDraft'), 'возврат курсора в черновик остался');
    assert.ok(!gestSrc.includes('C.touchLastPD') && !gestSrc.includes('C.setDraftTapBusy'),
      'гард blur-создания остался');
    assert.ok(!gestSrc.includes('C.getDraft(') && !gestSrc.includes('C.setDraft('),
      'жесты читают черновик через контекст');
    assert.ok(!gestSrc.includes('function commitTrailingIntoBranch'),
      'доводка поля при завершении ветки осталась');
  });
  it('Enter в середине: хвост уходит в задачу ниже, курсор в её начало', () => {
    assert.ok(appSrc.includes('splitPos > 0 && splitPos < splitVal.length'),
      'нет сплита строки по позиции каретки');
    assert.ok(appSrc.includes('splitVal.slice(0, splitPos).trim()'),
      'левая часть не отделяется и не проверяется');
    assert.ok(appSrc.includes('splitVal.slice(splitPos).trim()'),
      'хвост не отделяется от каретки');
    assert.ok(appSrc.includes('insertTaskAfter(taskId, splitTail, spIndent'),
      'хвост не создаётся задачей ниже');
    assert.ok(appSrc.includes('focusLineStart(madeSplit.id)'),
      'курсор не встаёт в начало хвоста');
    assert.ok(!appSrc.includes('trailingAfterId === taskId') &&
      !gestSrc.includes('trailingAfterId === taskId'),
      'сплит переякоривает мёртвое поле');
    assert.ok(appSrc.includes('function focusLineStart'), 'нет фокуса в начало строки');
    var iSp = appSrc.indexOf('var splitPos = inp.selectionStart');
    var spBody = appSrc.slice(iSp, appSrc.indexOf('commitLine(taskId, inp.value', iSp));
    assert.ok(spBody.includes('clearTimeout(saveTimer)'),
      'отложенное сохранение ввода вернёт перенесённый хвост обратно');
    assert.ok(spBody.includes('splitVal.slice(0, splitPos).trim()'),
      'в левой части остаётся лишний пробел');
    assert.ok(spBody.includes('inputClosed = true'),
      'сплит не закрывает input от позднего change');
  });
  it('Поздний change со старого input не склеивает сплит/сцепку обратно', () => {
    var iW = appSrc.indexOf('function wireLineInput');
    assert.ok(iW !== -1, 'нет wireLineInput');
    var wBody = appSrc.slice(iW, iW + 700);
    assert.ok(wBody.includes('var inputClosed = false'), 'нет флага закрытого input');
    var iCh = appSrc.indexOf("inp.addEventListener('change'");
    assert.ok(iCh !== -1, 'нет обработчика change');
    var chBody = appSrc.slice(iCh, iCh + 220);
    assert.ok(chBody.includes('if (inputClosed) return;'),
      'change с заменённого input коммитит старое значение обратно');
    var iInp = appSrc.indexOf("inp.addEventListener('input'");
    var inBody = appSrc.slice(iInp, iInp + 220);
    assert.ok(inBody.includes('if (inputClosed) return;'),
      'поздний input взводит saveTimer после сплита');
    var iMg = appSrc.indexOf('mergeTaskIntoPrev(taskId, inp.value)');
    var mgBody = appSrc.slice(Math.max(0, iMg - 260), iMg);
    assert.ok(mgBody.includes('inputClosed = true'),
      'сцепка не закрывает input от позднего change');
  });
  it('Enter в строке рождает пустую задачу ниже, курсор в неё', () => {
    assert.ok(appSrc.includes("placeTaskAfter(newAnchor, '', putIndent, true)"),
      'нет вставки пустой задачи по месту');
    assert.ok(appSrc.includes("placeTaskTop('', true)"), 'нет вставки сверху через TOP');
    assert.ok(appSrc.includes('focusTaskEnd(madeEnter.id)'), 'курсор не встаёт в новую строку');
    assert.ok(!appSrc.includes('focusLineAfter'), 'старый фокус дальше остался');
    assert.ok(appSrc.includes('expandForAnchor(newAnchor, putIndent)'),
      'строка под свёрнутым родится невидимой');
    assert.ok(appSrc.includes('var putCap = anchorTask ? lineIndent(anchorTask) + 1 : newIndent;') &&
      appSrc.includes('if (putIndent > putCap) putIndent = putCap;'),
      'рождение выше потолка сдвига (строку тут же зажмёт)');
  });
  it('потолок сдвига смотрит на видимого соседа сверху', () => {
    var iB = gestSrc.indexOf('function indentBounds');
    assert.ok(iB !== -1, 'нет indentBounds');
    var bBody = gestSrc.slice(iB, gestSrc.indexOf('function expandParentAbove', iB));
    assert.ok(bBody.includes('if (!rowShown(rows[i])) continue;'),
      'скрытая строка раздувает потолок сдвига');
  });
  it('Enter продолжает уровень: дочерняя за дочерней', () => {
    assert.ok(appSrc.includes('var newIndent = lineIndent(moved)'), 'Enter в строке не даёт сестру');
    assert.ok(appSrc.includes("placeTaskAfter(newAnchor, '', putIndent, true)"),
      'цепочка не держит отступ');
  });
  it('отмена Enter: задача уходит одним шагом', () => {
    assert.ok(historySrc.includes('function snapFull'), 'нет полного слепка');
    assert.ok(!appSrc.includes('afterId: oldAnchor'), 'лишняя точка появления поля');
    assert.ok(!historySrc.includes('C.getDraft(') && !historySrc.includes('C.setDraft(') &&
      !historySrc.includes('getDraft: getDraft'),
      'черновик остался в слепке истории');
    assert.ok(historySrc.includes('snapTasks() !== tasksJson'), 'возврат дёргает метки синка');
  });
  it('отмена возвращает курсор', () => {
    assert.ok(appSrc.includes('focusTaskEnd'), 'курсор не возвращается в конец задачи');
    assert.ok(appSrc.includes('setSelectionRange'), 'курсор не ставится в конец');
    assert.ok(appSrc.includes('focusAfterHistory'), 'отмена не ведёт курсор');
    assert.ok(!appSrc.includes('snapChainLive') && !appSrc.includes('data-trailing'),
      'поиск вызванного поля остался');
  });
  it('перетаскивание пишется в историю досдвиговым слепком', () => {
    assert.ok(gestSrc.includes('var preDrop = (di !== -1 && di !== oldPos) ? C.snapFull() : null'),
      'нет досдвигового слепка перед applyDropIndent');
    assert.ok(!gestSrc.includes('dragUiBefore'), 'стартовый слепок поля остался');
  });
  it('показ стека ↩ в диагностике убран (v121)', () => {
    assert.ok(!diagSrc.includes('Стек ↩') && !diagSrc.includes('getHistoryPeek'),
      'строка стека осталась в диагностике');
    assert.ok(!historySrc.includes('function peek') && !appSrc.includes('getHistoryPeek'),
      'peek остался в истории/контексте');
  });
  it('стартер при пустом списке: некуда встать — строка рождается сама', () => {
    assert.ok(appSrc.includes('function ensureStarter'), 'нет стартера пустого списка');
    assert.ok(appSrc.includes("insertTaskTop('', Date.now(), true)"),
      'стартер не создаётся пустой задачей сверху');
  });
  it('Enter в родителе: пустая задача на уровне первой дочерней', () => {
    var iN = appSrc.indexOf('var newIndent');
    assert.ok(iN !== -1, 'нет расчёта отступа строки под строкой');
    var iA = appSrc.indexOf("placeTaskAfter(newAnchor, '', putIndent, true)", iN);
    assert.ok(iA > iN, 'пустая задача не создаётся на вычисленном месте');
    var block = appSrc.slice(iN, iA);
    assert.ok(block.includes('lineIndent(nx) > newIndent'),
      'первая дочерняя не подхватывается (строка уходит на уровень родителя)');
    assert.ok(block.includes('lineTasks()'), 'следующая строка не из живого списка');
    assert.ok(appSrc.includes('if (madeEnter) focusTaskEnd(madeEnter.id);'),
      'курсор не встаёт в новую строку');
  });
  it('Enter с кареткой в начале: строка над текущей', () => {
    assert.ok(appSrc.includes('inp.selectionStart === 0 && inp.selectionEnd === 0'),
      'нет распознавания каретки в начале текста');
    assert.ok(appSrc.includes("newAnchor = li > 0 ? lt[li - 1].id : 'TOP'"),
      'нет якоря перед текущей строкой (или TOP для первой)');
    assert.ok(appSrc.includes("placeTaskTop('', true)"), 'нет вставки сверху через TOP');
    assert.ok(appSrc.includes("placeTaskAfter(newAnchor, '', putIndent, true)"),
      'строка над текущей не создаётся на её отступе');
    assert.ok(appSrc.includes('if (madeEnter) focusTaskEnd(madeEnter.id);'),
      'курсор не встаёт в созданную строку');
  });
  it('захват grip не гасит клавиатуру, pin держит страницу, коммит не рендерит', () => {
    assert.ok(gestSrc.includes('var dragActive = false'), 'нет флага жеста');
    assert.ok(appSrc.includes('if (!isDragActive()) render()'), 'mutate рендерит во время жеста');
    var iP = gestSrc.indexOf("grip.addEventListener('pointerdown'");
    assert.ok(iP !== -1, 'нет обработчика захвата grip');
    var block = gestSrc.slice(iP, iP + 3400);
    assert.ok(block.includes('dragActive = true'), 'флаг не поднимается на захвате');
    assert.ok(!block.includes('.blur()'),
      'клавиатуру гасят на захвате — прыжок вьюпорта посреди touch роняет жест');
    assert.ok(block.includes('pinScroll(dragSc)'), 'прокрутка не заперта на время жеста (по скроллеру жеста)');
    assert.ok(block.includes("document.addEventListener('pointerup', finish)"),
      'нет document-страховки от зависшего pid (жест умирает без pointerup на grip)');
    var iF = gestSrc.indexOf('function finish(e)');
    assert.ok(iF !== -1 && gestSrc.slice(iF, iF + 700).includes('dragActive = false'),
      'флаг не снимается на финише жеста');
    var fin = gestSrc.slice(iF, iF + 2200);
    assert.ok(fin.includes('.blur()'), 'фокус не снимается на финише жеста');
    assert.ok(fin.includes('unpinScroll(500)'),
      'закрытие клавиатуры после жеста не подстраховано пином');
    assert.ok(fin.includes('!(kf && mode ===') && fin.includes('var kf = keepFocus;'),
      'сдвиг-отступ своей пустой гасит клавиатуру как чужой жест');
  });
  it('v231: finish не падает NotFoundError при чужом render во время drag', () => {
    var iF = gestSrc.indexOf('function finish(e)');
    assert.ok(iF !== -1, 'нет finish в src/gestures.js');
    var iG = gestSrc.indexOf('div.parentNode !== box || (anchor && anchor.parentNode !== box)', iF);
    assert.ok(iG > iF, 'нет проверки строки/якоря в box перед insertBefore (drop упал NotFoundError)');
    var dg = gestSrc.slice(iG, iG + 1000);
    assert.ok(dg.includes("box.classList.remove('drag-active')") &&
      dg.includes("box.style.minHeight = ''") && dg.includes('order = null'),
      'деградация не чистит вид жеста (drag-active/minHeight залипают)');
    assert.ok(dg.includes('C.render();') && dg.includes('return;'),
      'деградация не перерисовывает список и не выходит до persistLineOrder');
  });
  it('сдвиг-отступ своей пустой строки не гасит клавиатуру', () => {
    assert.ok(gestSrc.includes('keepFocus = !!(ae0') && gestSrc.includes("div.contains(ae0)"),
      'захват не запоминает фокус своей строки');
    assert.ok(gestSrc.includes("!String(ae0.value || '').trim()"),
      'условие срабатывает не только на пустой строке');
    assert.ok(gestSrc.includes('Курсор — в строку на новом месте'),
      'после сдвига курсор не возвращается в строку');
  });
  it('жест держит прокрутку, порог вертикали симметричен, захват перехватывается', () => {
    assert.ok(gestSrc.includes('function pinScroll'), 'нет pinScroll');
    assert.ok(gestSrc.includes("window.addEventListener('scroll', onPinScroll, true)"),
      'скролл не слушается на время пина (элемент не всплывает — нужен capture)');
    assert.ok(gestSrc.includes('pinSet(pinY)'), 'пин не возвращает скроллер на место');
    assert.ok(gestSrc.includes('unpinScroll(500)'),
      'закрытие клавиатуры после жеста не подстраховано пином');
    assert.ok(gestSrc.includes('Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 2'),
      'порог вертикали не симметричен горизонтали — дрожь пальца лочит не тот режим');
    var iA = gestSrc.indexOf('function edgeTick');
    assert.ok(iA !== -1 && gestSrc.slice(iA, iA + 1400).includes('pinY = pinGet()'),
      'автопрокрутка не двигает пин — страница дёрнется обратно');
    var iL = gestSrc.indexOf("grip.addEventListener('lostpointercapture'");
    assert.ok(iL !== -1 && gestSrc.slice(iL, iL + 400).includes('setPointerCapture'),
      'упавший захват не перехватывается заново');
  });
  it('свайп и отметка выполненной снимают фокус, поле уходит с веткой', () => {
    var iS = gestSrc.indexOf('function wireLineSwipe');
    var swBlock = gestSrc.slice(iS, gestSrc.indexOf('function toggleDoneSlide'));
    assert.ok(swBlock.includes('.blur()'), 'свайп не снимает фокус с полей');
    assert.ok(swBlock.includes('dragActive = true'), 'render во время свайпа не подавлен');
    assert.ok(swBlock.includes('dragActive = false'), 'подавление render не снимается на конце свайпа');
    assert.ok(swBlock.includes('setPointerCapture'), 'отпускание мимо строки оставляет флаг жеста');
    var iT = gestSrc.indexOf('function toggleDoneSlide');
    var tBlock = gestSrc.slice(iT, gestSrc.indexOf('function persistLineOrder'));
    assert.ok(tBlock.includes("tagName === 'TEXTAREA'"), 'отметка не снимает фокус с полей');
    assert.ok(tBlock.includes("row.classList.add('sliding-done')") &&
      !tBlock.includes("inp.classList.add('is-done')") &&
      tBlock.slice(tBlock.indexOf("row.classList.add('sliding-done')"))
        .includes('C.mutate(function () { C.toggleDoneNow'),
      'строка зачёркивается до переезда в секцию');
    assert.ok(tBlock.includes("classList.add('landed')"),
      'строка не проявляется на новом месте');
    assert.ok(tBlock.includes('var aeB = document.activeElement;') &&
      tBlock.slice(tBlock.indexOf('var aeB = document.activeElement;'))
        .includes('C.mutate(function () { C.toggleDoneNow'),
      'каретка переживает анимацию ухода в выполненные');
    assert.ok(html.includes('.tline.sliding-done') && html.includes('ebLand'),
      'нет затухания ухода / проявления при переезде');
  });
  it('Время задачи: метка в углу, свайп вправо, модалка со стрелками', () => {
    assert.ok(html.includes('id="durCtl"'), 'нет блока часов в модалке');
    assert.ok(html.includes('id="durHp"') && html.includes('id="durMm"'),
      'нет кнопок стрелок часов/минут');
    var iCss = html.indexOf('.durchip');
    assert.ok(iCss !== -1, 'нет стиля метки времени');
    var cssD = iCss === -1 ? '' : html.slice(iCss, iCss + 320);
    assert.ok(cssD.includes('position: absolute'), 'метка не наложением на поле задачи');
    assert.ok(cssD.includes('background: transparent'), 'фон метки не прозрачный');
    assert.ok(cssD.includes('right: 2px') && cssD.includes('bottom: 6px'),
      'метка не отцентрована на нижнюю строку (v187: bottom 6px = середина 24px метки на середине строки)');
    assert.ok(!rendSrc.includes("chip.style.right") && !rendSrc.includes("chip.style.bottom"),
      'позиция метки дёргается из JS (размещение неодинаковое)');
    assert.ok(cssD.includes('align-items: center'),
      'цифры метки не по центру по вертикали');
    assert.ok(rendSrc.includes('paddingRight') && rendSrc.includes('offsetWidth'),
      'нет полосы справа под метку (текст заезжает под неё)');
    assert.ok(rendSrc.includes('function fitChipRow') &&
      rendSrc.includes("fitChipRow(rowsQ[qi], 'render')") &&
      appSrc.includes('function fitChipRow(div, src)'),
      'нет подгонки полосы под метку при вводе');
    assert.ok(rendSrc.includes('blurTimer') && rendSrc.includes(', 300)') &&
      rendSrc.includes('clearTimeout(blurTimer)'),
      'сброс дотяжки мгновенный — тап при клавиатуре мажет мимо кнопки (v181)');
    var iMk = rendSrc.indexOf('function makeLine');
    var mkBlock = rendSrc.slice(iMk, rendSrc.indexOf('function autosize'));
    assert.ok(mkBlock.includes('durchip'), 'строка не рисует метку времени');
    assert.ok(mkBlock.includes('L.fmtDur(opts.estMin)'), 'метка без формата из логики');
    assert.ok(!mkBlock.includes('openDuration'),
      'тап по метке не должен открывать модалку (v217) — только свайп вправо');
    var iW = gestSrc.indexOf('function wireLineSwipe');
    var swBlock = gestSrc.slice(iW, gestSrc.indexOf('function toggleDoneSlide'));
    assert.ok(swBlock.includes('dx > 48'), 'нет порога свайпа вправо');
    assert.ok(swBlock.includes('C.openDuration(taskId)'), 'свайп вправо не открывает время');
    assert.ok(swBlock.includes('swHadFlag = true') && swBlock.includes('!swHadFlag'),
      'возврат из-под раскрытого флага не глушит открытие времени');
    assert.ok(appSrc.includes('var parent = hasLiveKids(taskId)') &&
      appSrc.includes('task.sumKids === false'),
      'родителю не открыта установка времени при снятом флаге суммы');
    assert.ok(rendSrc.includes('function lineEstMin') && rendSrc.includes('estMin: lineEstMin(t)'),
      'метка родителя не считается автоматически');
    /* Формула — в src/logic.js (estMinAt, FR-104): lineEstMin — подстановка
     * экранных строк. Считаем по живому списку (arr[idx]), а не по живому
     * порядку дочерних: первое вложение — уровень indent+1. */
    assert.ok(logicSrc.includes('function estMinAt'), 'нет estMinAt в src/logic.js');
    assert.ok(logicSrc.includes('sum += estMinAt(arr, j)') &&
      logicSrc.includes('v === base + 1'),
      'сумма идёт не по первому вложению');
    assert.ok(rendSrc.includes('L.estMinAt(live, i)'),
      'lineEstMin не считает через estMinAt по экранным строкам');
    /* v71: выполненные вложения не входят в авто-сумму родителя — теперь
     * структурно: сумма идёт по живому порядку, выполненных там нет. */
    assert.ok(rendSrc.includes('var live = C.lineTasks()') &&
      !rendSrc.includes('lineEstMin(full[j])'),
      'сумма идёт по полному порядку — done-строка между рвала ветку (v173)');
    assert.ok(swBlock.includes('_swBlockUntil'), 'клик после свайпа не заглушен (двойная модалка/фокус)');
    assert.ok(swBlock.includes('div._swRArm = false'), 'отменённый свайп не оставляет флаг');
    assert.ok(appSrc.includes('function askDuration'), 'нет модалки времени');
    assert.ok(appSrc.includes('function openDuration'), 'нет точки входа модалки времени');
    assert.ok(appSrc.includes("clearBtn.textContent = 'Убрать'"), 'нет кнопки снятия метки');
    assert.ok(appSrc.includes('var patch = { estMin: res.min };') &&
      appSrc.includes('L.clarifyTask(state.tasks, taskId, patch)'),
      'время не пишется в задачу');
    assert.ok(html.includes('id="durSumRow"') && html.includes('id="durSum"') &&
      html.includes('Суммировать из вложенных'),
      'нет флага суммы в модалке времени');
    assert.ok(appSrc.includes('function askDuration(initialMin, showSum, initialSum)') &&
      appSrc.includes('sumBox.checked = durSum') &&
      appSrc.includes("if (parent) patch.sumKids = res.sum;"),
      'флаг суммы не ходит из модалки в задачу');
    assert.ok(logicSrc.includes('|| t.sumKids === false'),
      'снятый флаг не возвращает родителю ручную метку');
    assert.ok(rendSrc.includes('estMin: lineEstMin(t)') &&
      rendSrc.includes('estMin: lineEstMin(doneVis[dv])'),
      'редендер не отдаёт estMin в строку');
    assert.ok(appSrc.includes("wireDurBtn('durHp'") && appSrc.includes("wireDurBtn('durMm'"),
      'стрелки модалки подписаны не через wireDurBtn()');
    assert.ok(appSrc.includes('function wireDurBtn') && appSrc.includes('pointerup') &&
      appSrc.includes('pointercancel'),
      'стрелки слушают только click — первый тап после жеста съедается');
    assert.ok(rendSrc.includes('function updateDurchip') && rendSrc.includes('function refreshDurchips'),
      'нет пересчёта фона метки по тексту поля');
    assert.ok(rendSrc.includes("chip.style.backgroundColor = 'transparent'") &&
      rendSrc.includes("bg !== 'transparent'"),
      'фон метки не переключается прозрачный/непрозрачный');
    assert.ok(!rendSrc.includes("chip.style.right") && !rendSrc.includes("chip.style.bottom"),
      'позиция метки дёргается из JS (v162 откачен)');
    assert.ok(rendSrc.includes('refreshDurchips(box)') &&
      appSrc.includes("fitChipRow(div, 'input')"),
      'рендер/набор текста не пересчитывают фон метки');
    assert.ok(appSrc.includes("fitChipRow(div, 'change')") &&
      appSrc.includes("addEventListener('compositionend'"),
      'подстраховки change/compositionend нет (v180)');
    assert.ok(appSrc.includes("refreshDurchips(el('lines'))"),
      'ресайз (клавиатура/поворот) не пересчитывает фон метки');
  });
  it('Полоса под метку: вердикт высотой поля, замер без старой полосы', () => {
    var iFit = rendSrc.indexOf('function fitChipRow');
    assert.ok(iFit !== -1, 'нет fitChipRow');
    var fitBlock = rendSrc.slice(iFit, rendSrc.indexOf('function refreshDurchips'));
    assert.ok(fitBlock.includes('scrollHeight') && fitBlock.includes('h1 - h0'),
      'вердикт полосы через зеркало — на шрифте устройства врёт на слово (v184)');
    assert.ok(fitBlock.indexOf("paddingRight = ''") !== -1 &&
      fitBlock.indexOf("paddingRight = ''") < fitBlock.indexOf('scrollHeight'),
      'h0 меряется поверх старой полосы — вердикт инвертируется каждый ввод (v185)');
    assert.ok(!rendSrc.includes('chipDbg') && !rendSrc.includes('chipfit') &&
      !rendSrc.includes('snapChipBlur') && !diagSrc.includes('Метка: ') &&
      !diagSrc.includes('Метка-фокус'),
      'временная телеметрия метки не выпилена (v186)');
  });
  it('компактные строки: высота уменьшена', () => {
    assert.ok(html.includes('padding: 6px 12px'), 'поле ввода не ужато');
  });
  it('перенос текста: многострочное поле', () => {
    assert.ok(rendSrc.includes('textarea'), 'нет textarea вместо input');
    assert.ok(appSrc.includes('autosize'), 'поле не растёт за текстом');
    assert.ok(appSrc.includes('shiftKey'), 'Shift+Enter не отделён от Enter');
    assert.ok(html.includes('resize: none'), 'поле можно растягивать вручную');
    assert.ok(html.includes('overflow-y'), 'нет скрытия скролла поля');
  });
  it('autosize: рамки в высоту + fit-проверка с зеркалом (v224)', () => {
    var iA = rendSrc.indexOf('function autosize(');
    assert.ok(iA !== -1, 'нет autosize');
    var aBlock = rendSrc.slice(iA, rendSrc.indexOf('function updateDurchip'));
    /* scrollHeight не включает рамку, height — border-box: без прибавки
     * поле на 4px ниже нужного и низ последней строки подрезан. */
    assert.ok(aBlock.includes('offsetHeight - ta.clientHeight'),
      'рамки не прибавляются к высоте (поле подрезано на 4px)');
    assert.ok(aBlock.includes('scrollHeight > ta.clientHeight') &&
      aBlock.includes('autosizeMirror'),
      'нет fit-проверки с зеркальным замером (мобильный несвежий scrollHeight)');
    var iM = rendSrc.indexOf('function autosizeMirror');
    assert.ok(iM !== -1, 'нет autosizeMirror');
    var mBlock = rendSrc.slice(iM, rendSrc.indexOf('function updateDurchip'));
    assert.ok(mBlock.includes('ta.offsetWidth') && mBlock.includes('borderTopWidth'),
      'зеркало без ширины переноса поля и прибавки рамки');
    assert.ok(!/autosizeMirror[\s\S]{0,800}border:/.test(mBlock),
      'у зеркала скопирована рамка (перенос разойдётся с полем, грабль 48)');
  });
  it('поле плана на строковом пути: схлоп-замер, compositionend, без rAF/blur (v226)', () => {
    var iA = rendSrc.indexOf('function autosize(');
    var aBlock = rendSrc.slice(iA, rendSrc.indexOf('function updateDurchip'));
    assert.ok(!aBlock.includes('growOnly'),
      'остался режим только-рост (v225: на телефоне отстающий scrollHeight — поле не растёт)');
    assert.ok(aBlock.includes("ta.style.height = 'auto'") &&
      aBlock.includes('ta.scrollTop = 0') && aBlock.includes('autosizeMirror'),
      'нет строкового схлоп-замера, сброса прокрутки или fit-страховки');
    var iD = appSrc.indexOf('function savePlanDraft');
    var dBlock = appSrc.slice(iD, appSrc.indexOf('function clearPlanDraft', iD));
    assert.ok(/var pi = el\('planInput'\);\s*if \(!pi\) return;\s*autosize\(pi\);/.test(dBlock) &&
      !dBlock.includes('planProbe'),
      'поле плана растёт не строковым autosize (осталась телеметрия v227)');
    assert.ok(!dBlock.includes('requestAnimationFrame'),
      'лишний кадровый повтор у поля плана (у строк его нет)');
    assert.ok(!/on\('planInput', 'blur'/.test(appSrc),
      'blur-обработчик телеметрии (v227) не выпилен');
    assert.ok(/on\('planInput', 'compositionend', function \(\) \{ savePlanDraft\(\); \}\)/.test(appSrc),
      'нет финального замера на compositionend (как у строк)');
    assert.ok(/autosize\(inp\)/.test(rendSrc) && /autosize\(areas\[q\]\)/.test(rendSrc),
      'строки потеряли свой автозамер');
  });
  it('телеметрия поля плана выпилена (v230, sagа закрыта — поле растёт)', () => {
    assert.ok(!appSrc.includes('planProbe') && !appSrc.includes('PLANPROBE_KEY') &&
      !appSrc.includes('planSnap'),
      'осталась телеметрия поля плана в app.js');
    assert.ok(!rendSrc.includes('probe.shAuto') && !rendSrc.includes('probe.borders') &&
      !rendSrc.includes('probe.mirror') && /function autosize\(ta\) \{/.test(rendSrc),
      'autosize отдаёт пробные числа телеметрии или не принят без probe');
    assert.ok(!diagSrc.includes('Поле плана') &&
      !diagSrc.includes("getItem('external-brain-planprobe-v1')"),
      'осталась строка телеметрии в диагностике');
    assert.ok(/removeItem\('external-brain-planprobe-v1'\)/.test(diagSrc),
      'мёртвый ключ planprobe не чистится при старте');
  });
  it('квота localStorage: бюджет стека истории, автозамер до записи черновика (v228)', () => {
    /* Бюджет стека (грабль 53): полный JSON на шаг ×50 шагов заполнял
     * всю квоту и молча ронял ВСЕ записи. histSave ужимает стек
     * до бюджета, load чистит накопленное, неудача пишет флаг.
     * v230: бюджет — доля (30%) от лимита браузера, не константа. */
    assert.ok(historySrc.includes('var HIST_BUDGET_PCT = 0.3') &&
      /histBudgetBytes\(\)[\s\S]{0,400}EBDiag[\s\S]{0,120}lsLimitKb/.test(historySrc),
      'нет бюджета стека истории как доли от лимита квоты');
    assert.ok(!historySrc.includes('HISTORY_BUDGET = 1.5'),
      'осталась жёсткая константа бюджета 1.5 МБ');
    assert.ok(/function histFit\(\)[\s\S]{0,400}undoStack\.shift\(\)/.test(historySrc),
      'нет отбрасывания старых шагов при переполнении бюджета');
    assert.ok(/function histSave\(\) \{\s*try \{\s*histFit\(\);/.test(historySrc),
      'histSave не ужимает стек перед записью');
    assert.ok(historySrc.includes("noteWriteErr('histSave', e)"),
      'неудачная запись истории не фиксируется');
    assert.ok(/function load\(\)[\s\S]{0,700}histFit\(\)/.test(historySrc),
      'накопленные стеки при загрузке не ужимаются');
    /* Автозамер ДО setItem (иначе при полной квоте поле замирало —
     * схлоп-замер не вызывался вовсе, сага поля плана). */
    var iD = appSrc.indexOf('function savePlanDraft');
    var dBlock = appSrc.slice(iD, appSrc.indexOf('function clearPlanDraft', iD));
    var iAut = dBlock.indexOf('autosize(pi)');
    var iSet = dBlock.indexOf('setItem(PLANFIELD_KEY');
    assert.ok(iAut !== -1 && iSet !== -1 && iAut < iSet,
      'автозамер поля плана идёт не до записи черновика');
    /* Флаги неудач: store.js (backupWrite/lsWrite) + api. */
    assert.ok(storeSrc.includes("noteWriteErr('backupWrite', e)") &&
      storeSrc.includes("noteWriteErr('lsWrite', e)") &&
      storeSrc.includes('writeErr: function () { return writeErr; }'),
      'неудачные записи store не фиксируются / не отдаются в диагностику');
    /* Диагностика: строка квоты чтением, флаг записи, ужатие истории. */
    assert.ok(diagSrc.includes('function lsLimitKb()') &&
      diagSrc.includes("localStorage.key(i)") &&
      diagSrc.includes('ПЕРЕПОЛНЕН'),
      'нет строки занятости хранилища (чтением, с лимитом браузера)');
    assert.ok(diagSrc.includes('Запись хранилища:') &&
      diagSrc.includes('за сессию без ошибок'),
      'нет строки неудачных записей');
    assert.ok(diagSrc.includes('ужата (отброшено '),
      'нет пометки ужатия истории');
    /* lsLimitKb отдан в api — им пользуется бюджет истории. */
    assert.ok(/lsLimitKb: lsLimitKb/.test(diagSrc),
      'lsLimitKb не экспортирован для бюджета истории');
  });
  it('квота v229: лимит браузера, ужатое записывается сразу, week держит weekday', () => {
    /* Лимит (v229): Chrome 10240 КБ (стенд: ошибка ровно на 10 MiB
     * UTF-16), Safari/iOS — 5120. Жёсткого «из 5120» больше нет. */
    assert.ok(diagSrc.includes('return 5120') && diagSrc.includes('return 10240'),
      'нет выбора лимита под браузер (Safari 5120 / Chrome 10240)');
    assert.ok(!diagSrc.includes('LS_LIMIT_KB = 5120'),
      'остался жёсткий лимит 5120 для всех браузеров');
    /* Ужатие при загрузке сразу пишется на диск (v228 урезал только
     * память — квота не освобождалась: «↩7» рядом с «ПЕРЕПОЛНЕН»). */
    assert.ok(/if \(histFit\(\)\) histSave\(\);/.test(historySrc),
      'ужатые стеки истории не записываются при загрузке');
    assert.ok(/function histFit\(\)[\s\S]{0,500}return dropped;/.test(historySrc),
      'histFit не отдаёт число отброшенных шагов');
    /* Метки недельных повторов (v229): copyRepeat копирует weekday у
     * week — иначе normalize/clone (pull и слияние) выбрасывают поле и
     * все метки показывают «вс» (нет поля → 0 = воскресенье). */
    assert.ok(/else if \(r\.unit === 'week'\)/.test(logicSrc) &&
      logicSrc.indexOf('dst.repeatWeekday') > -1,
      'copyRepeat не копирует repeatWeekday у week (метки «вс» у всех)');
    assert.ok(logicSrc.includes('src.repeatWeekday != null'),
      'week weekday копируется безусловно — миграция v220 потеряет пустое поле');
  });
  it('групповой drag: дети прячутся под родителя и едут с ним', () => {
    assert.ok(gestSrc.includes('kids'), 'дети не собираются при drag');
    assert.ok(gestSrc.includes('holeShift'), 'дыра не покрывает весь блок');
    assert.ok(gestSrc.includes("cr.classList.contains('done-sep')"),
      'разделитель выполненных вне каркаса покоя (уезжает при drag)');
    assert.ok(gestSrc.includes('if (fr[phi].sep) break;'),
      'дыра может уйти в раздел выполненных');
  });
  it('каркас drag не считает спрятанных классом: дыра не плывёт мимо свёрнутых', () => {
    assert.ok(rendSrc.includes('collapsed-kid') && gestSrc.includes('rowShown'),
      'нет проверки видимости ряда (класс collapsed-kid)');
    assert.ok(gestSrc.includes('if (!rowShown(cr)) continue'),
      'замороженный каркас включает спрятанные ряды (фантомные зазоры)');
    assert.ok(gestSrc.includes('visKids'),
      'зазоры дыры считаются по всем детям, включая невидимых');
    assert.ok(gestSrc.includes('if (row2 === div || !row2.parentNode || !rowShown(row2)) continue'),
      'слепок посадки включает спрятанные ряды');
  });
  it('позиция страницы не прыгает, автопрокрутка не дёргает', () => {
    assert.ok(rendSrc.includes('keepY'), 'скролл не сохраняется при перерисовке');
    assert.ok(rendSrc.includes('scrollTo(0, keepY)'), 'скролл не возвращается');
    assert.ok(gestSrc.includes('minHeight'), 'высота списка не фиксируется на время drag');
    assert.ok(gestSrc.includes('lastScrollTs'), 'автопрокрутка без троттлинга');
    assert.ok(gestSrc.includes('dragDist'), 'автопрокрутка без порога движения');
    assert.ok(gestSrc.includes('setInterval(edgeTick, 20)'),
      'автопрокрутка только по движению пальца — стоящий палец не крутит');
    assert.ok(gestSrc.includes('pinY = pinGet()'),
      'пин убегает дальше клампа — дёргает страницу обратно');
    assert.ok(gestSrc.includes('updateHole(lastY, true)'),
      'дыра не едет за страницей на тиках автопрокрутки');
    assert.ok(/function finish\(e\)[\s\S]{0,300}stopEdge\(\);/.test(gestSrc),
      'таймер автопрокрутки не гасится на финише жеста');
  });
  it('drag живой: призрак идёт за пальцем, якорь посадки из каркаса (v203)', () => {
    /* v201 чинил «отстрел края» заменой dt на rect призрака — это УБИЛО
     * follow: dt перестал зависеть от пальца, призрак стоял на месте
     * захвата до отпускания (грабли 49). Якорь по data-id (тоже v201)
     * ломал посадку над разделителем done (у separator нет data-id →
     * anchorRow null → строка в конец). Правка откатена, сторожим
     * рабочие строки: их менять нельзя без стенда с реальным тачем. */
    var iU = gestSrc.indexOf('function updateHole');
    assert.ok(iU !== -1, 'нет updateHole');
    var uBlock = gestSrc.slice(iU, gestSrc.indexOf('function edgeTick'));
    assert.ok(/var dt = clientY - grabDy/.test(uBlock),
      'верх призрака не от пальца — drag замирает на месте захвата');
    assert.ok(!/getBoundingClientRect\(\)\.top;\s*\} catch/.test(uBlock) ||
      !/curTop/.test(uBlock),
      'координата призрака от его же rect — призрак не двигается');
    var iF = gestSrc.indexOf('function finish(e)');
    var fBlock = gestSrc.slice(iF, gestSrc.indexOf('var reordered = persistLineOrder'));
    assert.ok(/var anchor = phi < fr\.length \? fr\[phi\]\.row : null;/.test(fBlock),
      'якорь посадки не из каркаса — по data-id ломает посадку над done');
    assert.ok(/box\.insertBefore\(div, anchor\);/.test(fBlock),
      'insertBefore не по якорю каркаса');
  });
  it('перетаскивание: слепок на захвате, сдвиги соседей, посадка после', () => {
    assert.ok(gestSrc.includes('pointerdown'), 'нет pointerdown на grip');
    assert.ok(gestSrc.includes('pointermove'), 'нет pointermove для живого drag');
    assert.ok(gestSrc.includes('pointerup'), 'нет pointerup для завершения drag');
    assert.ok(gestSrc.includes('setPointerCapture'), 'нет захвата указателя');
    assert.ok(!appSrc.includes('phold') && !gestSrc.includes('phold'),
      'placeholder-раскладка вместо сдвигов');
    assert.ok(!appSrc.includes('cloneNode') && !gestSrc.includes('cloneNode'),
      'призрак вместо самой строки');
    assert.ok(gestSrc.includes('holeShift'), 'нет высоты блока для дыры');
    assert.ok(gestSrc.includes('setHole'), 'дыра не открывается сдвигами');
    assert.ok(gestSrc.includes('PEN'), 'нет порога въезда ведущим краем');
    assert.ok(gestSrc.includes('divH'), 'нет высоты тянущейся для симметрии вверх/вниз');
    assert.ok(gestSrc.includes('.18s linear'), 'анимация не линейная');
    assert.ok(gestSrc.includes('drag-active'), 'нет drag-active состояния');
    assert.ok(gestSrc.includes('persistLineOrder'), 'порядок не сохраняется');
    assert.ok(gestSrc.includes('lostpointercapture'), 'нет страховки завершения drag');
    assert.ok(gestSrc.includes('function dropMargins') && gestSrc.includes('dropMargins(div, kids)'),
      'посадка не ставит итоговый отступ в том же кадре (прыжок до render)');
  });
  it('сдвиги порядка двигают и выполненных, иначе зачёркивание гуляет', () => {
    assert.ok(appSrc.includes('sj && !sj.deleted && sj.createdAt > prev.createdAt'),
      'тесная вставка сдвигает только живых — перепрыг через замороженные done');
    assert.ok(appSrc.includes('sj && !sj.deleted && sj.createdAt >= slot'),
      'вставка сверху сдвигает только живых');
    assert.ok(gestSrc.includes('busyAt[t.createdAt] = true') &&
      gestSrc.includes('if (!busyAt[c0]) vals.unshift(c0)') &&
      gestSrc.includes('vals = null; }'),
      'посадка встаёт встык с чужими метками');
    assert.ok(gestSrc.includes('L.fitVisibleSlots(domAlive, state.tasks)'),
      'запасная ветка не идёт через слоты в порядке DOM');
    assert.ok(!gestSrc.includes('var base = now - all.length;'),
      'запасная ветка всё ещё нумерует всех по старым createdAt (грабля 50)');
  });
  it('v233: посадка при исчерпанном зазоре не отстреливает (грабля 50)', () => {
    const logicSrc = fs.readFileSync(path.join(root, 'src/logic.js'), 'utf8');
    assert.ok(/fitVisibleSlots: fitVisibleSlots/.test(logicSrc), 'fitVisibleSlots не в api logic.js');
    assert.ok(gestSrc.includes('st.ts = now'), 'изменённые слоты не получают свежий ts — синк откатит порядок');
    assert.ok(gestSrc.includes('typeof nv !== \'number\''), 'битый слот молча пишется в createdAt');
  });
  it('поиск: кнопка, оверлей, проводка (модуль src/search.js)', () => {
    assert.ok(html.includes('id="searchBtn"'), 'нет кнопки поиска в шапке');
    for (const sid of ['searchBar', 'searchInput', 'searchTotal', 'searchPos', 'searchGo', 'searchCancel', 'searchUp', 'searchDown']) {
      assert.ok(html.includes('id="' + sid + '"'), 'нет ' + sid + ' в оверлее поиска');
    }
    for (const fn of ['openSearch', 'closeSearch', 'doSearch', 'gotoSearch', 'updateSearchUI', 'ensureSearchVisible', 'scrollToSearchRow']) {
      assert.ok(searchSrc.includes('function ' + fn), 'нет ' + fn + ' в src/search.js');
      assert.ok(!appSrc.includes('function ' + fn), fn + ' остался в app.js (вынос нечистый)');
    }
    assert.ok(searchSrc.includes("on('searchBtn'") && searchSrc.includes("on('searchGo'") &&
      searchSrc.includes("on('searchCancel'") && searchSrc.includes("on('searchUp'") &&
      searchSrc.includes("on('searchDown'"), 'кнопки поиска не подписаны');
    assert.ok(searchSrc.includes('searchScrollY'), 'Отмена не возвращает скролл');
    assert.ok(html.includes('search-hit') && searchSrc.includes('applySearchHit'),
      'нет подсветки текущего совпадения');
    assert.ok(html.includes('type="search"'), 'поле поиска не type=search (полоса автозаполнения)');
    assert.ok(searchSrc.includes('visualViewport') && searchSrc.includes('searchLift'),
      'оверлей не поднимается над клавиатурой — кнопки перекрыты');
    assert.ok(searchSrc.includes('searchLanded'),
      'Отмена всегда возвращает скролл, даже если поиск останавливался');
    assert.ok(searchSrc.includes('collapsed[lt[i].id]') || searchSrc.includes('delete collapsed'),
      'переход не разворачивает свёрнутые группы');
    assert.ok(searchSrc.includes('getState()') && searchSrc.includes('getCollapsed()') &&
      searchSrc.includes('isDoneHidden()'),
      'модуль читает общее состояние напрямую, а не через контекст');
    assert.ok(searchSrc.includes('syncSearchSpace') && searchSrc.includes('paddingBottom'),
      'низ страницы уходит под панель поиска');
    assert.ok(appSrc.includes('EBSearch.init({') && rendSrc.includes('window.EBSearch.currentId()'),
      'app.js не отдаёт контекст модулю и не дотягивает подсветку');
    assert.ok(html.includes('src/search.js') && swSrc.includes('src/search.js'),
      'модуль не подключён (index.html / sw.js)');
  });
  it('поиск v223: подсветка снимается с обоих контейнеров; центровка по #planHead и положившейся панели; paste растит поле', () => {
    /* Отмена на плане: applySearchHit(null) чистит и #lines, и #planLines —
     * иначе зелёная обводка переживает закрытие оверлея. */
    assert.ok(/if \(!id\) \{[\s\S]{0,400}planLines[\s\S]{0,400}search-hit/.test(searchSrc),
      'снятие подсветки не чистит planLines');
    /* Центровка: план меряет свой #planHead, не скрытую под оверлеем
     * основную <header>; обе ветки идут по restingBarTop (гонка с
     * клавиатурой после blur «Поиск»). */
    assert.ok(searchSrc.includes('function restingBarTop') &&
      searchSrc.includes("el('planHead')"),
      'центровка не по #planHead / без restingBarTop');
    assert.ok(!/scrollToSearchRow[\s\S]{0,1200}querySelectorAll\('.tline'\)[\s\S]{0,800}querySelector\('header'\)\s*;\s*var headBottom/.test(searchSrc) ||
      searchSrc.indexOf("el('planHead')") < searchSrc.indexOf('function applySearchHit'),
      'плановая ветка scrollToSearchRow всё ещё меряет header');
    /* Paste: отложенный autosize у строк списка и поля создания плана. */
    assert.ok(/inp\.addEventListener\('paste'[\s\S]{0,200}autosize\(inp\)/.test(appSrc),
      'paste не растит строку списка');
    assert.ok(/on\('planInput', 'paste'[\s\S]{0,120}savePlanDraft/.test(appSrc),
      'paste не растит поле создания плана');
  });
  it('восстановление хоронит пропавших (синк не воскрешает)', () => {
    assert.ok(appSrc.includes('L.restoreWithTombstones(state.tasks, restored.tasks'),
      'восстановление без tombstone — синк вернёт удалённое');
    /* FR-107/D3: оба массива, в ОБОИХ точках (скользящая и постоянная). */
    const n = (appSrc.match(/L\.restoreMemorialsWithTombstones\(/g) || []).length;
    assert.equal(n, 2, 'restoreMemorialsWithTombstones должен быть в обеих точках');
    assert.ok(appSrc.includes('state.memorials = L.restoreMemorialsWithTombstones(state.memorials, restored.memorials'),
      'памятные даты не применяются при восстановлении копии');
  });
  it('резервные копии сгруппированы в подменю', () => {
    assert.ok(html.includes('id="backupBtn"') && html.includes('id="backupMenu"'),
      'нет пункта и подменю «Резервная копия»');
    assert.ok(html.includes('#backupMenu { display: none;'),
      'подменю копий видно сразу');
    assert.ok(html.includes('#backupMenu') && html.includes('rgba('),
      'у подменю нет подложки как в покупках');
    assert.ok(settingsSrc.includes("on('backupBtn'") && settingsSrc.includes("on('gearBtn'"),
      'подменю/меню не открываются');
    assert.ok(!appSrc.includes("on('backupBtn'") && !appSrc.includes("on('gearBtn'"),
      'подписки меню остались в app.js');
    for (const sid of ['restoreBtn', 'pinSaveBtn', 'pinRestoreBtn']) {
      assert.ok(html.includes('id="' + sid + '"'), 'нет ' + sid);
    }
  });
  it('v288: тактильная отдача при перетаскивании — пересечение и посадка', () => {
    assert.ok(/var HAPTIC_CROSS_MS = \d+;[\s\S]{0,120}var HAPTIC_LAND_MS = 24;/.test(gestSrc),
      'нет длительностей импульсов');
    assert.ok(/function haptic\(ms\)[\s\S]{0,320}typeof navigator\.vibrate === 'function'[\s\S]{0,120}navigator\.vibrate\(ms\)/.test(gestSrc),
      'нет безопасного вызова navigator.vibrate');
    var iU = gestSrc.indexOf('function updateHole');
    var uBody = gestSrc.slice(iU, gestSrc.indexOf('function edgeTick', iU));
    assert.ok(/if \(advanced && !quiet\) haptic\(HAPTIC_CROSS_MS\)/.test(uBody),
      'пересечение промежуточной строки не вибрирует');
    var iF = gestSrc.indexOf('function finish');
    var fBody = gestSrc.slice(iF, gestSrc.indexOf("grip.addEventListener('pointerup', finish)", iF));
    assert.ok(/var vertical = mode === 'vertical'/.test(fBody),
      'посадка не отличает вертикальный drag');
    assert.ok(/dropMargins\(div, kids\);[\s\S]{0,80}if \(vertical\) haptic\(HAPTIC_LAND_MS\)/.test(fBody),
      'посадка на место не вибрирует');
    assert.ok(fBody.indexOf('if (vertical) haptic') > fBody.indexOf("mode === 'indent'"),
      'вибрация срабатывает до возврата indent-ветки');
  });
  it('v289: автопрокрутка не повторяет вибрацию при стоящем пальце', () => {
    assert.ok(/function updateHole\(clientY, quiet\)/.test(gestSrc),
      'updateHole не принимает признак тихого вызова');
    assert.ok(/if \(advanced && !quiet\) haptic\(HAPTIC_CROSS_MS\)/.test(gestSrc),
      'вибрация не глушится для автопрокрутки');
    var iE = gestSrc.indexOf('function edgeTick');
    var eBody = gestSrc.slice(iE, gestSrc.indexOf('var mode = null', iE));
    assert.ok(/updateHole\(lastY, true\)/.test(eBody),
      'edgeTick двигает дыру с вибрацией');
    var iM = gestSrc.indexOf("grip.addEventListener('pointermove'");
    var mBody = gestSrc.slice(iM, gestSrc.indexOf('function finish', iM));
    assert.ok(/updateHole\(e\.clientY\);/.test(mBody),
      'движение пальца должно давать вибрацию');
  });
  it('v290: перетаскиваемая строка схлопывается до одной строки и разворачивается на посадке', () => {
    assert.ok(html.includes('.tline.dragging .tinput { max-height: calc(1.3em + 16px); }'),
      'нет схлопывания поля перетаскиваемой строки до одной строки');
    assert.ok(/\.tinput \{[^}]*overflow-y: hidden;/.test(html),
      'поле не обрезает текст по высоте');
    assert.ok(html.includes('.tline.dragging .durchip { display: none; }'),
      'метка времени перекрывает текст в схлопнутой строке');
    assert.ok(!/\.tline\.dragging \.tinput \{[^}]*[^-]height:/.test(html),
      'схлопывание перебивает inline-высоту автозамера через height');
    var iS = gestSrc.indexOf('function startVertical');
    var sBody = gestSrc.slice(iS, gestSrc.indexOf("grip.addEventListener('pointerdown'", iS));
    assert.ok(sBody.includes("div.classList.add('dragging')"),
      'строка не получает класс dragging при вертикальном перетаскивании');
    assert.ok(!/style\.(maxHeight|height)/.test(sBody),
      'высота схлопывается в JS вместо CSS');
    var iF = gestSrc.indexOf('function finish');
    var fBody = gestSrc.slice(iF, gestSrc.indexOf("grip.addEventListener('pointerup', finish)", iF));
    var iIns = fBody.indexOf('box.insertBefore(div, anchor)');
    var iRm = fBody.lastIndexOf("div.classList.remove('dragging')");
    assert.ok(iIns !== -1 && iRm > iIns,
      'класс dragging должен сниматься после возврата строки в поток — высота восстанавливается');
  });
  it('v291: дыра схлопывается до строки, палец и центр остаются на месте', () => {
    var iS = gestSrc.indexOf('function startVertical');
    var sBody = gestSrc.slice(iS, gestSrc.indexOf("grip.addEventListener('pointerdown'", iS));
    assert.ok(sBody.indexOf("div.classList.add('dragging')") > -1 &&
      sBody.indexOf("div.classList.add('dragging')") < sBody.indexOf('getBoundingClientRect().height || h'),
      'схлопнутая высота меряется до класса dragging');
    assert.ok(/var ghostShift = \(h - ch\) \/ 2/.test(sBody),
      'нет сдвига призрака к центру после схлопывания');
    assert.ok(/pinSet\(sc0 - ghostShift\)/.test(sBody) && sBody.includes('scrollShift = applied'),
      'страница не опускается на половину разницы высот');
    assert.ok(sBody.includes('grabDy -= applied'),
      'палец не удерживается на том же месте после сдвига страницы');
    assert.ok(/holeShift = ch \+ LINES_GAP/.test(sBody),
      'дыра не схлопывается до одной строки');
    var iR = gestSrc.indexOf('function restoreDragScroll');
    var rBody = gestSrc.slice(iR, gestSrc.indexOf('function updateHole', iR));
    assert.ok(/pinSet\(pinGet\(\) \+ sh\)/.test(rBody) && /pinY = pinGet\(\)/.test(rBody),
      'временный сдвиг страницы не возвращается с обновлением пина');
    var iF = gestSrc.indexOf('function finish');
    var fBody = gestSrc.slice(iF, gestSrc.indexOf("grip.addEventListener('pointerup', finish)", iF));
    var iRest = fBody.indexOf('restoreDragScroll()');
    assert.ok(iRest > -1 && iRest < fBody.indexOf('var firstTop'),
      'скролл возвращается не до замеров посадки');
    assert.ok(iRest < fBody.indexOf('dragSc = null'),
      'скролл возвращается после сброса скроллера жеста');
  });
  it('v287: выбор пункта в меню ⚙ закрывает меню', () => {
    assert.ok(settingsSrc.includes('function closeGearMenu'),
      'нет общей функции закрытия меню');
    var iC = settingsSrc.indexOf('function closeGearMenu');
    var cBody = settingsSrc.slice(iC, settingsSrc.indexOf('function init'));
    for (const mid of ["el('gearMenu')", "el('backupMenu')", "el('cleanupMenu')", "el('shareMenu')"]) {
      assert.ok(cBody.includes(mid), 'closeGearMenu не гасит ' + mid);
    }
    assert.ok(/on\('gearBtn'[\s\S]{0,220}closeGearMenu\(\)/.test(settingsSrc),
      'закрытие меню по ⚙ не гасит подменю');
    var iM = settingsSrc.indexOf("on('gearMenu', 'click'");
    var mBody = settingsSrc.slice(iM, iM + 400);
    assert.ok(iM >= 0 && mBody.includes("closest('#backupBtn, #cleanupBtn, #shareMenuBtn')"),
      'делегат не отличает заголовки подменю от пунктов');
    assert.ok(mBody.includes("t.closest('button, a')") && mBody.includes('closeGearMenu()'),
      'выбор пункта меню не закрывает меню');
  });
  it('очистка сгруппирована в подменю: выполненные + сжатие могил', () => {
    assert.ok(html.includes('id="cleanupBtn"') && html.includes('id="cleanupMenu"') &&
      html.includes('id="purgeBtn"'),
      'нет пункта и подменю «Очистка»');
    assert.ok(html.includes('#cleanupMenu { display: none;'),
      'подменю очистки видно сразу');
    assert.ok(settingsSrc.includes("on('cleanupBtn'"),
      'подменю очистки не открывается');
    assert.ok(appSrc.includes("on('purgeBtn'") && appSrc.includes('function askPurgeTombs'),
      'чистка могил не подписана');
    assert.ok(appSrc.includes('L.purgeTombstones(state.tasks, Date.now())'),
      'чистка идёт не через логику с историей');
    var iP = appSrc.indexOf('function askPurgeTombs');
    var pBody = appSrc.slice(iP, iP + 1600);
    assert.ok(pBody.includes('Все удалённые уже сжаты — сжимать нечего'),
      'нет честного «нечего сжимать»');
    assert.ok(appSrc.includes('t.min !== true'),
      'сжатые маркеры считаются кандидатами (пустой прогон с синком)');
    assert.ok(diagSrc.includes('(живых ') && diagSrc.includes('· удалённых '),
      'диагностика не показывает расклад живых/удалённых');
    assert.ok(diagSrc.includes('с текстом') && diagSrc.includes('сжатых'),
      'диагностика не расшивает удалённых: с текстом и сжатых');
    assert.ok(pBody.includes('сжато удалённых: '),
      'сжатие не сообщает счётчик результата');
    assert.ok(pBody.indexOf('askConfirm(') !== -1 &&
      pBody.indexOf('askConfirm(', pBody.indexOf('askConfirm(') + 1) !== -1,
      'нет двойного предупреждения');
  });
  it('v279: полное удаление могил — кнопка, синк-осознанная очистка', () => {
    assert.ok(html.includes('id="purgeAllBtn"') &&
      html.includes('Удалить удалённые из файла'),
      'нет кнопки полного удаления могил в подменю «Очистка»');
    assert.ok(appSrc.includes("on('purgeAllBtn', 'click', function () { askPurgeAllTombs(); })"),
      'кнопка полного удаления не подписана');
    assert.ok(appSrc.includes('function askPurgeAllTombs') &&
      appSrc.includes('window.EBSync.purgeAllTombstones(state)') &&
      appSrc.includes('L.dropTombstones(state.tasks)'),
      'нет синк-осознанного обработчика полного удаления');
    var iP = appSrc.indexOf('function askPurgeAllTombs');
    var body = appSrc.slice(iP, iP + 2200);
    assert.ok(body.includes('ЕДИНСТВЕННОЕ') &&
      body.includes('askConfirm('),
      'нет предупреждения про одно синхронизирующееся устройство');
    assert.ok(body.indexOf('if (!hasToken)') !== -1 &&
      body.indexOf('mutate(function ()') !== -1,
      'без токена локальная чистка не идёт через mutate');
    assert.ok(body.includes('Удалённых записей нет — чистить нечего'),
      'нет честного «нечего чистить»');
    assert.ok(syncSrc.includes('function purgeAllTombstones') &&
      syncSrc.includes('L.dropTombstones(') &&
      syncSrc.includes('purgeAllTombstones: purgeAllTombstones'),
      'sync.js без purgeAllTombstones');
    assert.ok(logicSrc.includes('function dropTombstones') &&
      logicSrc.includes('dropTombstones: dropTombstones'),
      'logic.js без dropTombstones');
  });
  it('v280: диагностика — список файлов localStorage с размерами построчно', () => {
    assert.ok(diagSrc.includes('function storageUsage') &&
      diagSrc.includes('items.push({ k: k, bytes: b })') &&
      /items\.sort\(function \(a, b\)[\s\S]{0,200}b\.bytes - a\.bytes/.test(diagSrc),
      'storageUsage не собирает и не сортирует файлы по размеру');
    assert.ok(diagSrc.includes('function shortLsKey') &&
      diagSrc.includes("replace(/^external-brain-/, '')") &&
      diagSrc.includes('function fmtBytes'),
      'нет коротких имён/формата размеров файлов');
    assert.ok(diagSrc.includes("lines.push('Файлы (' + su.items.length + '):')") &&
      diagSrc.includes("lines.push('  ' + shortLsKey(su.items[fi].k) + ' — ' + fmtBytes(su.items[fi].bytes))") &&
      !diagSrc.includes('fparts.join('),
      'диагностика не печатает файлы построчно');
  });
  it('меню не вылезает за маленький экран', () => {
    assert.ok(/#gearMenu\.open(?:,\s*#memorialMenu\.open)?\s*\{[^}]*max-height:\s*calc\(100vh - 70px\)[^}]*overflow-y:\s*auto/.test(html),
      'меню без потолка высоты и прокрутки');
    /* v258: меню памятных дат — тот же потолок (общий селектор). */
    assert.ok(/#memorialMenu\.open/.test(html), 'нет #memorialMenu.open в CSS');
  });
  it('ввод на iOS: поле печатаемое (без user-select:none)', () => {
    assert.ok(/\.tinput\s*\{[^}]*-webkit-user-select:\s*text/.test(html),
      'поле с запретом выделения — на iOS клавиатура есть, а печати нет');
  });
  it('совместимость с Safari 15: без нового синтаксиса и API', () => {
    const logic = fs.readFileSync(path.join(root, 'src/logic.js'), 'utf8');
    for (const [name, src] of [['app.js', appSrc], ['store.js', storeSrc], ['sync.js', syncSrc], ['logic.js', logic], ['triggers.js', trigSrc], ['gestures.js', gestSrc], ['render.js', rendSrc]]) {
      assert.ok(!/\?\./.test(src) && !/\?\?/.test(src), 'опциональная цепочка в ' + name);
      assert.ok(!/async\s+function/.test(src), 'async/await в ' + name);
      assert.ok(!/replaceAll|matchAll|allSettled|structuredClone|randomUUID/.test(src),
        'слишком новые API в ' + name);
    }
    assert.ok(!/\(\?<=|\(\?<!/.test(appSrc), 'lookbehind в регэкспах (Safari <16.4)');
    assert.ok(html.includes('viewport-fit=cover'), 'нет viewport-fit для чёлки iPhone');
    assert.ok(html.includes('-webkit-sticky'), 'нет фолбэка липкой шапки для Safari');
  });
  it('у инструкции есть кнопка закрытия (iPhone)', () => {
    const guide = fs.readFileSync(path.join(__dirname, '..', 'docs/USER_GUIDE.html'), 'utf8');
    assert.ok(guide.includes('id="guideClose"'), 'нет кнопки закрытия инструкции');
    assert.ok(guide.includes('window.close()') && guide.includes('window.history.back()') &&
      guide.includes("window.location.href = '../'"),
      'закрытие без цепочки закрыть/назад/на главную');
  });
  it('инструкция — нативная ссылка в новой вкладке (без двойного открытия)', () => {
    assert.ok(html.includes('id="guideBtn"'), 'нет пункта инструкции в меню');
    assert.ok(html.includes('📖 Инструкция пользователя'), 'пункт называется не «Инструкция пользователя»');
    assert.ok(html.includes('target="_blank"'), 'инструкция не в новой вкладке');
    assert.ok(!appSrc.includes("window.open('./docs/USER_GUIDE.html'"),
      'window.open + location дают две страницы инструкции');
  });
  it('быстрый ввод и фокус дня убраны из оболочки', () => {
    assert.ok(!html.includes('id="focus"'), 'focus остался в index.html');
    assert.ok(!html.includes('id="quick"'), 'quick остался в index.html');
    assert.ok(!html.includes('id="quickInput"'), 'quickInput остался в index.html');
    assert.ok(!html.includes('id="quickAdd"'), 'quickAdd остался в index.html');
  });
});

describe('синк: триггеры и протокол', () => {
  it('возврат на вкладку слушается тремя событиями (модуль src/triggers.js)', () => {
    assert.ok(trigSrc.includes('visibilitychange'), 'нет visibilitychange');
    assert.ok(trigSrc.includes("addEventListener('focus'"), 'нет focus');
    assert.ok(trigSrc.includes('pageshow'), 'нет pageshow');
    assert.ok(!appSrc.includes('visibilitychange') && !appSrc.includes('pageshow'),
      'триггеры возврата остались в app.js (вынос нечистый)');
  });
  it('фоновый опрос раз в 60 сек, debounce 2 сек', () => {
    assert.ok(trigSrc.includes('60000'), 'нет опроса 60 сек');
    assert.ok(/2000/.test(trigSrc), 'нет debounce 2 сек');
    assert.ok(!appSrc.includes('60000'), 'фоновый опрос остался в app.js');
  });
  it('single-flight: летит один, повтор в очереди', () => {
    assert.ok(trigSrc.includes('syncFlying'), 'нет флага syncFlying');
    assert.ok(trigSrc.includes('syncQueued'), 'нет очереди syncQueued');
    assert.ok(!appSrc.includes('syncFlying'), 'флаги single-flight остались в app.js');
  });
  it('синк не гасит клавиатуру: авто-синк ждёт потери фокуса (v194)', () => {
    assert.ok(trigSrc.includes('function isTypingNow') && trigSrc.includes("contains('tinput')"),
      'нет проверки фокуса в поле задачи');
    assert.ok(trigSrc.includes('focusDeferred') && trigSrc.includes("'deferred'"),
      'авто-синк не откладывается при наборе');
    assert.ok(trigSrc.includes("doSync(true)") &&
      trigSrc.includes("on('syncNowBtn', 'click', function () { doSync(true); })") &&
      trigSrc.includes("on('syncLight', 'click', function () { doSync(true); })"),
      'ручной синк тоже откладывается (тап сам снимает фокус — должен идти сразу)');
    assert.ok(trigSrc.includes("addEventListener('focusout'") && trigSrc.includes('flushFocusDeferred'),
      'отложенный синк не добирается на focusout');
  });
  it('движок и триггеры — модуль src/triggers.js (этап 5)', () => {
    for (const fn of ['scheduleSync', 'doSync', 'setLight', 'checkUpdate',
      'pokeSwUpdate', 'setupPolling', 'onReady', 'getSync', 'restoreLog', 'init']) {
      assert.ok(trigSrc.includes('function ' + fn), 'нет ' + fn + ' в src/triggers.js');
    }
    assert.ok(appSrc.includes('function doSync(force) { return window.EBTriggers.doSync(force); }') &&
      appSrc.includes('function scheduleSync() { return window.EBTriggers.scheduleSync(); }') &&
      appSrc.includes('function getSyncInfo() { return window.EBTriggers.getSync(); }'),
      'app.js не ходит в синк через тонкие алиасы (вынос нечистый)');
    assert.ok(!appSrc.includes('function renderNet') && !appSrc.includes('renderNet:'),
      'алиас renderNet в app.js остался (v266 — значок сети убран)');
    assert.ok(!appSrc.includes('function setLight') && !appSrc.includes('function checkUpdate') &&
      !appSrc.includes('function pokeSwUpdate') && !appSrc.includes('function setupPolling'),
      'функции триггеров остались в app.js (вынос нечистый)');
    assert.ok(appSrc.includes('EBTriggers.init({') && appSrc.includes('EBTriggers.onReady()'),
      'app.js не отдаёт контекст модулю триггеров / не запускает первый синк');
    assert.ok(trigSrc.includes('getState()') && trigSrc.includes('renderStatus') &&
      trigSrc.includes('getVersion()'),
      'модуль читает общее состояние напрямую, а не через контекст');
    assert.ok(html.includes('src/triggers.js') && swSrc.includes('src/triggers.js'),
      'модуль не подключён (index.html / sw.js)');
  });
  it('жесты — модуль src/gestures.js (этап 6, без черновика)', () => {
    for (const fn of ['wireLineSwipe', 'wireLineDrag', 'toggleDoneSlide', 'persistLineOrder',
      'applyDropIndent', 'dropMargins', 'pinScroll', 'init']) {
      assert.ok(gestSrc.includes('function ' + fn), 'нет ' + fn + ' в src/gestures.js');
    }
    assert.ok(gestSrc.includes('isDragActive') && gestSrc.includes('window.EBGestures'),
      'нет флага жеста / UMD-экспорта модуля');
    assert.ok(appSrc.includes('window.EBGestures.wireLineSwipe(div, taskId)') &&
      appSrc.includes('window.EBGestures.wireLineDrag(div, grip, inp)') &&
      appSrc.includes('window.EBGestures.toggleDoneSlide(taskId)') &&
      appSrc.includes('window.EBGestures.isDragActive()'),
      'app.js не ходит в жесты через тонкие алиасы (вынос нечистый)');
    assert.ok(!appSrc.includes('function wireLineDrag(div, grip, inp) {\n  var pid') &&
      !appSrc.includes('function persistLineOrder') && !appSrc.includes('function dropMargins') &&
      !appSrc.includes('function applyDropIndent') && !appSrc.includes('function commitTrailingIntoBranch') &&
      !appSrc.includes('var dragActive = false') && !appSrc.includes('function pinScroll') &&
      !appSrc.includes("grip.addEventListener('pointerdown'"),
      'жесты остались в app.js (вынос нечистый)');
    assert.ok(appSrc.includes('EBGestures.init({') && appSrc.includes('toggleDoneNow: toggleDoneNow') &&
      appSrc.includes('openDuration: openDuration') && !appSrc.includes('touchLastPD: touchLastPD'),
      'app.js не отдаёт контекст модулю жестов / мосты черновика остались');
    assert.ok(!gestSrc.includes('C.getDraft()') && !gestSrc.includes('C.setDraft(') &&
      gestSrc.includes('C.getState()') && gestSrc.includes('C.getCollapsed()'),
      'модуль читает черновик / состояние не через контекст');
    assert.ok(html.includes('src/gestures.js') && swSrc.includes('src/gestures.js'),
      'модуль не подключён (index.html / sw.js)');
  });
  it('отрисовка — модуль src/render.js (этап 7, без черновика)', () => {
    for (const fn of ['render', 'renderLines', 'renderStatus', 'makeLine', 'makeGrip',
      'autosize', 'fitChipRow', 'updateDurchip', 'refreshDurchips', 'lineEstMin', 'expandForAnchor',
      'init']) {
      assert.ok(rendSrc.includes('function ' + fn), 'нет ' + fn + ' в src/render.js');
    }
    assert.ok(rendSrc.includes('window.EBRender'),
      'нет UMD-экспорта модуля');
    assert.ok(appSrc.includes('window.EBRender.render()') &&
      appSrc.includes('window.EBRender.renderStatus()') &&
      !appSrc.includes('window.EBRender.focusTrailing()') &&
      appSrc.includes('window.EBRender.expandForAnchor(anchorId, indent)') &&
      appSrc.includes('window.EBRender.autosize(ta)') &&
      appSrc.includes('window.EBRender.fitChipRow(div, src)') &&
      appSrc.includes('window.EBRender.updateDurchip(inp, chip)') &&
      appSrc.includes('window.EBRender.refreshDurchips(box)'),
      'app.js не ходит в отрисовку через тонкие алиасы (вынос нечистый)');
    assert.ok(!rendSrc.includes('function focusTrailing') &&
      !rendSrc.includes('function wireLineInput') &&
      !appSrc.includes('function renderLines') && !appSrc.includes('function makeLine') &&
      !appSrc.includes('function lineEstMin') && !appSrc.includes('function makeGrip'),
      'проводка ввода уехала в модуль / отрисовка осталась в app.js (вынос нечистый)');
    assert.ok(appSrc.includes('EBRender.init({') && appSrc.includes('deleteEmptyTask: deleteEmptyTask') &&
      appSrc.includes('toggleDoneHidden: toggleDoneHidden') && appSrc.includes('wireLineInput: wireLineInput'),
      'app.js не отдаёт контекст модулю отрисовки');
    assert.ok(!rendSrc.includes('C.getDraft()') && !rendSrc.includes('C.setDraft(') &&
      rendSrc.includes('C.getState()') && rendSrc.includes('C.getCollapsed()') &&
      rendSrc.includes('C.isDoneHidden()'),
      'модуль читает черновик напрямую / состояние не через контекст');
    assert.ok(html.includes('src/render.js') && swSrc.includes('src/render.js'),
      'модуль не подключён (index.html / sw.js)');
    assert.ok(!html.includes('testBanner'),
      'плашка тестовой версии осталась после конца рефакторинга');
  });
  it('шапка не уезжает за экран при открытой клавиатуре', () => {
    assert.ok(rendSrc.includes('function syncHeaderLift'), 'нет дотяжки шапки');
    assert.ok(rendSrc.includes('visualViewport') && rendSrc.includes('offsetTop') &&
      rendSrc.includes('translateY'),
      'шапка не едет за визуальным вьюпортом');
    assert.ok(rendSrc.includes("querySelector('header')"), 'дотяжка не той шапки');
    assert.ok(rendSrc.includes("tagName === 'TEXTAREA'") && rendSrc.includes('focusin') &&
      rendSrc.includes('focusout'),
      'шапка дотягивается не только пока идёт набор');
    assert.ok(rendSrc.includes("addEventListener('resize', syncHeaderLift") &&
      rendSrc.includes("addEventListener('scroll', syncHeaderLift"),
      'панелирование клавиатуры не слушается');
    assert.ok(rendSrc.includes('sy < 0'),
      'дотяжка в оттяжке-резинке не гасится (шапка улетает в середину списка)');
    assert.ok(rendSrc.includes('lastGoodOff') && rendSrc.includes('> 160'),
      'всплески offsetTop не отсекаются (шапка улетает в середине списка)');
    assert.ok(rendSrc.includes('pageTop') && rendSrc.includes('scrollHeight') &&
      rendSrc.includes('vvt < 0 || vvt > maxTop'),
      'выезд вида за края не отсекается (резинка уносит шапку)');
    assert.ok(!rendSrc.includes('if (touchDown > 0) return'),
      'заморозка под пальцем осталась (шапка отстаёт весь скролл)');
    assert.ok(!rendSrc.includes('headDbg') && !rendSrc.includes('external-brain-headlift-v1'),
      'телеметрия дотяжки шапки не вычищена (v211)');
    assert.ok(!rendSrc.includes('touchDown'),
      'счётчик касаний для телеметрии не вычищен (v211)');
    assert.ok(!diagSrc.includes('Шапка: ') &&
      !/getItem\('external-brain-headlift-v1'\)/.test(diagSrc),
      'диагностика всё ещё показывает телеметрию шапки (v211)');
    assert.ok(diagSrc.includes("removeItem('external-brain-headlift-v1')"),
      'мёртвый ключ телеметрии шапки не чистится');
    assert.ok(rendSrc.includes('headWatchStart') && rendSrc.includes('setInterval') &&
      rendSrc.includes(', 500)'),
      'нет сторожа пересчёта дотяжки (залипание нечем лечить)');
    var iTu = rendSrc.indexOf('function touchUp');
    assert.ok(iTu !== -1 && rendSrc.slice(iTu, iTu + 200).includes('syncHeaderLift()'),
      'отпускание пальца не пересчитывает дотяжку');
    assert.ok(!rendSrc.includes('snapHeaderSoon') && !rendSrc.includes('focusTimer'),
      'мёртвый код снапшота v170 не вычищен');
  });
  it('активная строка — в центр видимого места', () => {
    assert.ok(rendSrc.includes('function centerActiveLine'), 'нет центрирования активной строки');
    assert.ok(rendSrc.includes("addEventListener('focusin', centerActiveLine"),
      'центровка не на focusin');
    assert.ok(rendSrc.includes("closest('.tline')"),
      'центровка трогает не только строки задач');
    assert.ok(rendSrc.includes('offsetTop') && rendSrc.includes('innerHeight'),
      'центр считается не от видимой области');
    assert.ok(rendSrc.includes('if (visTop >= hh + gap && visBottom <= vh - gap) return;'),
      'видимое поле тоже двигают');
  });
  it('v269: позиция редактирования — скролл держится при закрытии клавиатуры', () => {
    assert.ok(rendSrc.includes('function restoreEditScroll') &&
      rendSrc.includes('function trackEditScroll') &&
      rendSrc.includes('function onVvResizeEdit'),
      'нет восстановления позиции редактирования');
    assert.ok(rendSrc.includes('editScrollY'), 'нет editScrollY');
    /* Сохранение — после centerActiveLine (порядок подписок в init). */
    var iC = rendSrc.indexOf("addEventListener('focusin', centerActiveLine");
    var iE = rendSrc.indexOf('editScrollY = window.pageYOffset', iC);
    assert.ok(iC !== -1 && iE > iC, 'сохранение позиции не после centerActiveLine');
    /* Детект — база закрытого вьюпорта vvBaseH, а НЕ сравнение vv с
     * innerHeight: на Android Chrome (resizes-content) уменьшаются оба
     * и старый отсев (v268) никогда не срабатывал. */
    assert.ok(rendSrc.includes("addEventListener('resize', onVvResizeEdit"),
      'нет подписки на закрытие клавиатуры');
    assert.ok(!rendSrc.includes('vh > ih'),
      'старый отсев vv/ih остался — на resizes-content не работает');
    assert.ok(rendSrc.includes('kbEditOpen'), 'нет флага открытой клавиатуры');
    assert.ok(/h < \w+ - \d+/.test(rendSrc), 'открытие клавиатуры не меряется');
    assert.ok(/else if \(kbEditOpen\)[\s\S]{0,220}restoreEditScroll\(\)/.test(rendSrc),
      'возврат к базе не вызывает restoreEditScroll');
    /* Возврат — несколько заходов, обгоняем позднюю прокрутку браузера. */
    assert.ok(rendSrc.includes('setTimeout(attempt, 150)') &&
      rendSrc.includes('setTimeout(attempt, 400)') &&
      rendSrc.includes('setTimeout(attempt, 700)'), 'возврат без повторных заходов');
    /* Запись позиции — с focusin до закрытия (v271 снял гейт kbEditOpen:
     * scroll-into-view при открытии клавиатуры приходит ДО resize,
     * ставящего флаг, и старый гейт его пропускал); после close запись
     * гасит editCloseSeen — откат браузера не перёртывает значение до
     * restore. Слушатель передаёт явный false (Event пришёл бы truthy и
     * попал бы в ветку добра). */
    assert.ok(rendSrc.includes('!editCloseSeen && isT'),
      'запись позиции под гейтом');
    /* Чужое поле ввода (поиск/план/модалка) обнуляет позицию. */
    assert.ok(rendSrc.includes('editScrollY = null'), 'позиция не сбрасывается у чужого поля');
  });
  it('v286: телеметрия позиции выпилена', () => {
    assert.ok(!rendSrc.includes('external-brain-editpos-v1') &&
      !rendSrc.includes('function epLog') &&
      !rendSrc.includes('EP_KEY'),
      'кольцо телеметрии осталось в render.js');
    assert.ok(!diagSrc.includes('Позиция: ') &&
      !diagSrc.includes('ep.length'),
      'строка «Позиция:» осталась в диагностике');
    assert.ok(/removeItem\('external-brain-editpos-v1'\)/.test(diagSrc),
      'мёртвый ключ телеметрии не чистится');
  });
  it('v271: запись позиции без гейта kbEditOpen — scroll-into-view ловится', () => {
    /* Суть фикса: гейт «только пока kbEditOpen» (v269) пропускал
     * scroll-into-view при открытии клавиатуры (приходит до resize,
     * ставящего флаг) — editScrollY оставался позицией до правок,
     * close to=0 и restore уводил задачу назад. */
    assert.ok(rendSrc.includes('!editCloseSeen && isT'),
      'запись всё ещё под старым гейтом');
    assert.ok(!/if \(kbEditOpen && isT\)/.test(rendSrc),
      'остался гейт kbEditOpen в trackEditScroll');
    /* Окно отката браузера после close закрыто флагом: ставится ДО
     * restore, сбрасывается при focusin на строку и при переоткрытии. */
    assert.ok(/else if \(kbEditOpen\)[\s\S]{0,120}editCloseSeen = true[\s\S]{0,80}restoreEditScroll\(\)/.test(rendSrc),
      'close не гасит запись до restore');
    assert.ok(/contains\('tinput'\)[\s\S]{0,120}editCloseSeen = false/.test(rendSrc),
      'focusin на строку не сбрасывает editCloseSeen');
    assert.ok(/kbEditOpen = true;\s*\n\s*editCloseSeen = false/.test(rendSrc),
      'переоткрытие клавиатуры не разрешает запись');
  });
  it('v272: позиция = pageYOffset + панорама visualViewport', () => {
    /* Прогон v271: close to=38, r0..r3 38->38 — restore страницу не
     * двигал, сдвигала панорама vv.offsetTop (resizes-visual), её мы не
     * слушали; при закрытии браузер сбрасывает её сам — вид возвращался. */
    assert.ok(rendSrc.includes('var editPan'), 'нет editPan');
    assert.ok(/if \(vo > 0\) editPan = vo/.test(rendSrc),
      'панорама не накапливается / обвал в 0 при close не отсекается');
    assert.ok(/\(window\.pageYOffset \|\| 0\) \+ editPan/.test(rendSrc),
      'цель не составная (pageYOffset + панорама)');
    assert.ok(/visualViewport\.addEventListener\('scroll',[\s\S]{0,120}trackEditScroll/.test(rendSrc),
      'нет слушателя visualViewport scroll');
    /* focusin: клавиатура уже открыта (переключение полей) — составная
     * позиция с первого кадра, literal pageYOffset сохранён (v269-тест). */
    assert.ok(/editScrollY = window\.pageYOffset \|\| 0;[\s\S]{0,600}editScrollY \+= editPan/.test(rendSrc),
      'focusin не составляет позицию из панорамы');
    assert.ok(rendSrc.includes('editPan = 0'), 'editPan не сбрасывается у чужого поля');
  });
  it('v281: тап мимо задачи не отменяет возврат позиции', () => {
    /* При тапе по пустому месту фокус уходит в body — activeElement уже
     * не .tinput. v272 обнулял editScrollY на первом же заходе restore,
     * повторные (150/400/700) выходили, и поздний откат браузера после
     * закрытия клавиатуры возвращал страницу на позицию до фокуса.
     * Теперь обнуление — только после последнего захода (k === 3). */
    var iRest = rendSrc.indexOf('function restoreEditScroll');
    assert.ok(iRest !== -1, 'нет restoreEditScroll');
    var iTrack = rendSrc.indexOf('function trackEditScroll', iRest);
    assert.ok(iTrack > iRest, 'не найден конец restoreEditScroll');
    var blk = rendSrc.slice(iRest, iTrack);
    assert.ok(/if \(k === 3\) \{[\s\S]{0,200}contains\('tinput'\)[\s\S]{0,80}editScrollY = null/.test(blk),
      'позиция обнуляется до последнего захода — тап в body отменяет возврат');
    assert.ok(blk.includes('setTimeout(attempt, 700)'),
      'последний заход возврата потерян');
    assert.ok(/stopEditHold\(\);\s*\n\s*editScrollY = null;\s*\n\s*editPan = 0;/.test(rendSrc),
      'переход фокуса в чужое поле больше не обнуляет позицию сразу');
  });
  it('v282: удержание позиции после закрытия — откат гасится сразу', () => {
    /* Браузерный откат приходит позже первых заходов restore (между
     * 400 и 700 мс) — страница успевала показать старое место, потом
     * последний заход возвращал позицию (видимое прыганье). Удержание
     * (editHoldY) ловит откат в scroll-обработчике и возвращает
     * позицию сразу; ручное касание/колесо и чужое поле снимают. */
    assert.ok(rendSrc.includes('var editHoldY = null') &&
      rendSrc.includes('function stopEditHold'),
      'нет удержания позиции после закрытия');
    var iRest = rendSrc.indexOf('function restoreEditScroll');
    assert.ok(iRest !== -1, 'нет restoreEditScroll');
    var blk = rendSrc.slice(iRest, rendSrc.indexOf('function trackEditScroll', iRest));
    assert.ok(/editHoldY = y;[\s\S]{0,400}editHoldTimer = setTimeout\(stopEditHold, 1000\)/.test(blk),
      'restore не включает удержание на время возврата');
    assert.ok(/if \(editHoldY != null\)[\s\S]{0,600}Math\.abs\(holdCur - editHoldY\) > 1[\s\S]{0,200}window\.scrollTo\(0, holdPage\)/.test(rendSrc),
      'scroll-обработчик не возвращает позицию мгновенно');
    assert.ok(/var holdPage = Math\.max\(0, editHoldY - hvo\)/.test(rendSrc),
      'цель удержания не учитывает панораму visualViewport');
    /* Удержание снимают: ручное касание/колесо, чужое поле, новое
     * открытие клавиатуры (переоткрытие без focusin). */
    assert.ok(rendSrc.includes("addEventListener('touchstart', cancelEditHold") &&
      rendSrc.includes("addEventListener('pointerdown', cancelEditHold") &&
      rendSrc.includes("addEventListener('wheel', cancelEditHold"),
      'ручное касание/колесо не снимает удержание');
    assert.ok(/stopEditHold\(\);\s*\n\s*editScrollY = null;\s*\n\s*editPan = 0;/.test(rendSrc),
      'переход в чужое поле не снимает удержание');
    assert.ok(/kbEditOpen = true;\s*\n\s*editCloseSeen = false;\s*\n\s*stopEditHold\(\);/.test(rendSrc),
      'переоткрытие клавиатуры не снимает удержание');
    assert.ok(/contains\('tinput'\)[\s\S]{0,80}stopEditHold\(\)/.test(rendSrc),
      'новый фокус на задаче не снимает старое удержание');
  });
  it('v284: тап мимо при открытой клавиатуре — как «Назад» (readOnly)', () => {
    /* Проба v283 подтвердила на Honor: readOnly=true прячет клавиатуру
     * без blur, фокус/каретка и позиция остаются. Проба выпилена,
     * перехват — только тап (не свайп/скролл) мимо контролов. */
    assert.ok(!rendSrc.includes('ТЕСТ IME') &&
      !rendSrc.includes('kbTestBtn') && !rendSrc.includes('kbTestRun') &&
      !rendSrc.includes('kbTestLog') && !rendSrc.includes('showKbTestBtn') &&
      !rendSrc.includes('hideKbTestBtn'),
      'проба v283 осталась в render.js');
    assert.ok(rendSrc.includes('function hideKeyboardKeepFocus') &&
      rendSrc.includes('function kbKeepClear') &&
      rendSrc.includes('function kbKeepProtected'),
      'нет помощников удержания фокуса');
    assert.ok(/function hideKeyboardKeepFocus[\s\S]{0,700}ae\.readOnly = true[\s\S]{0,900}ae\.readOnly = false[\s\S]{0,400}ae\.blur\(\)/.test(rendSrc),
      'readOnly-трюк/страховочный blur не реализованы');
    assert.ok(rendSrc.includes("addEventListener('pointerdown', onKbTapDown, true)") &&
      rendSrc.includes("addEventListener('pointermove', onKbTapMove, true)") &&
      rendSrc.includes("addEventListener('pointerup', onKbTapUp, true)") &&
      rendSrc.includes("addEventListener('pointercancel', onKbTapCancel, true)"),
      'нет перехвата pointer-событий на документе');
    assert.ok(/function onKbTapDown[\s\S]{0,500}!kbEditOpen[\s\S]{0,300}contains\('tinput'\)[\s\S]{0,150}kbKeepProtected/.test(rendSrc),
      'перехват не ограничен открытой клавиатурой/строкой/контролами');
    assert.ok(rendSrc.includes("button, a, input, textarea, select, label") &&
      rendSrc.includes('.done-sep') && rendSrc.includes('#searchBar'),
      'тап по контролам/чужим полям не исключён');
    assert.ok(/function onKbTapDown[\s\S]{0,500}e\.preventDefault\(\)/.test(rendSrc),
      'тап не гасит blur на pointerdown');
    assert.ok(/function onKbTapMove[\s\S]{0,300}> 10[\s\S]{0,100}kbTapMoved = true/.test(rendSrc) &&
      /function onKbTapUp[\s\S]{0,500}if \(moved\) return;[\s\S]{0,100}hideKeyboardKeepFocus\(\)/.test(rendSrc),
      'свайп/скролл не отсекается от тапа');
    assert.ok(/else if \(kbEditOpen\)[\s\S]{0,260}restoreEditScroll\(\);[\s\S]{0,120}kbKeepClear\(\)/.test(rendSrc),
      'закрытие клавиатуры не снимает readOnly');
  });
  it('v285: тап по grip не прыгает; после возврата позиции фокус снимается', () => {
    /* v284: тап по .grip исключён из перехвата, но старый finish держал
     * pinScroll на offset открытой клавиатуры и blur'ил сразу — restore
     * 0/150/400 гасился пином, а на 700 мс прыгал на место. v285: на
     * тапе пин снимается сразу, клавиатура гасится через keepFocusClose
     * (readOnly), а после restore (1 с) фокус снимается. */
    assert.ok(gestSrc.includes('isTap') &&
      gestSrc.includes('C.keepFocusClose') &&
      /if \(isTap \|\| !didBlur\) unpinScroll\(\); else unpinScroll\(500\)/.test(gestSrc),
      'тап по grip всё ещё держит пин/делает blur до restore');
    assert.ok(/keepFocusClose: function \(\)[\s\S]{0,260}hideKeyboardKeepFocus/.test(appSrc),
      'жестам не отдан keepFocusClose');
    assert.ok(/hideKeyboardKeepFocus: hideKeyboardKeepFocus/.test(rendSrc),
      'render не экспортирует hideKeyboardKeepFocus');
    assert.ok(rendSrc.includes('function scheduleKbKeepBlur') &&
      rendSrc.includes('function cancelKbKeepBlur') &&
      /scheduleKbKeepBlur[\s\S]{0,700}setTimeout\(function \(\)[\s\S]{0,300}\}, 1000\)/.test(rendSrc),
      'нет отложенного снятия фокуса после restore');
    assert.ok(/document\.activeElement === e[\s\S]{0,120}e\.blur\(\)[\s\S]{0,200}editScrollY = null/.test(rendSrc),
      'blur не проверяет активную строку/не чистит позицию');
    assert.ok(/cancelEditHold\(\) \{ stopEditHold\(\); cancelKbKeepBlur\(\); \}/.test(rendSrc) &&
      /focusin[\s\S]{0,200}cancelKbKeepBlur\(\)/.test(rendSrc) &&
      /kbEditOpen = true;[\s\S]{0,160}cancelKbKeepBlur\(\)/.test(rendSrc),
      'отложенный blur не отменяется при новом касании/фокусе/клавиатуре');
  });
  it('sync.js: LWW по задачам, no-store, ретраи 409/422', () => {
    assert.ok(syncSrc.includes('mergeTasks'), 'нет mergeTasks в sync');
    assert.ok(syncSrc.includes('normalizeTasks'), 'нет normalizeTasks в sync');
    assert.ok(syncSrc.includes('tasksEqual'), 'нет tasksEqual в sync');
    assert.ok(syncSrc.includes('isTasksEmpty'), 'нет isTasksEmpty в sync');
    assert.ok(syncSrc.includes("cache: 'no-store'"), 'нет no-store в getRemote');
    assert.ok(/github-put \(409\|422\)/.test(syncSrc), 'нет ретрая 409/422');
    assert.ok(syncSrc.includes('backoffDelay'), 'нет backoff');
    assert.ok(syncSrc.includes('timedFetch'), 'нет timedFetch');
    assert.ok(syncSrc.includes('publishFile'), 'нет publishFile');
  });
  it('файл состояния — data/state.json', () => {
    assert.ok(syncSrc.includes('contents/data/state.json'), 'не тот путь состояния');
  });
  it('v231: синк не пересобирает список во время drag (гард в doSync)', () => {
    assert.ok(trigSrc.includes('if (!(C.isDragActive && C.isDragActive())) C.render();'),
      'нет гарда isDragActive перед C.render в doSync — merged/pulled во время drag рвал посадку (NotFoundError)');
    assert.ok(/EBTriggers\.init\(\{[\s\S]{0,700}isDragActive: isDragActive/.test(appSrc),
      'app.js не отдаёт isDragActive в контекст модуля триггеров');
  });
  it('v246: телеметрия посадки выпилена (грабля 50 подтверждена)', () => {
    assert.ok(!appSrc.includes('external-brain-landprobe-v1') &&
      !appSrc.includes('dragProbe') && !appSrc.includes('probeCaller'),
      'осталась телеметрия посадки в app.js');
    assert.ok(!gestSrc.includes('C.probe') && !trigSrc.includes('C.probe'),
      'остались пробы C.probe в жестах/триггерах');
    assert.ok(!diagSrc.includes("'Жест: сэмплов '") &&
      !diagSrc.includes("getItem('external-brain-landprobe-v1')"),
      'осталась строка «Жест:» в диагностике');
    assert.ok(/removeItem\('external-brain-landprobe-v1'\)/.test(diagSrc),
      'мёртвый ключ landprobe не чистится при старте');
  });
});

describe('v247: целостность данных (FR-105)', () => {
  const integritySrc = fs.readFileSync(path.join(root, 'src/integrity.js'), 'utf8');
  const histSrc = historySrc;
  const syncTestable = syncSrc;

  it('модуль подключён: index, SW ASSETS, сборка Pages', () => {
    assert.ok(html.includes('src/integrity.js'), 'нет скрипта в index.html');
    assert.ok(swSrc.includes("'./src/integrity.js'"), 'нет в ASSETS sw.js');
    assert.ok(pagesYml.includes('src/integrity.js'), 'нет копирования в pages.yml');
  });
  it('APP_VERSION и CACHE — v291 вместе', () => {
    assert.ok(/APP_VERSION\s*=\s*'v291'/.test(appSrc), 'APP_VERSION не v291');
    assert.ok(/CACHE\s*=\s*'extbrain-v291'/.test(swSrc), 'CACHE не extbrain-v291');
  });
  it('без новых localStorage-ключей (грабля 53)', () => {
    /* Слово в комментариях — ок; настоящие вызовы — нет. */
    assert.ok(!/(localStorage|sessionStorage)\s*\./.test(integritySrc) &&
      !/\.(getItem|setItem|removeItem)\s*\(/.test(integritySrc),
      'integrity.js трогает хранилище — сессионный бюджет съест');
  });
  it('хуки mutateWithHistory/applySnapshot: begin/end', () => {
    assert.ok(histSrc.includes("window.EBIntegrity.begin(op || 'edit')"),
      'нет begin в mutateWithHistory');
    assert.ok(histSrc.includes('window.EBIntegrity.end()'), 'нет end в mutateWithHistory');
    assert.ok(histSrc.includes("applySnapshotInner(s)"), 'applySnapshot не обёрнут');
    assert.ok(/doUndo: doUndo/.test(histSrc), 'doUndo не экспортирован для отмены из окна');
  });
  it('окно askIntegrity: «↩ Отменить»/«Понятно», дефолты восстанавливаются', () => {
    assert.ok(appSrc.includes('function askIntegrity(title, allowUndo)'), 'нет askIntegrity(title, allowUndo)');
    assert.ok(appSrc.includes("'↩ Отменить'") && appSrc.includes("'Понятно'"),
      'не те кнопки окна');
    assert.ok(appSrc.includes('var canUndo = allowUndo !== false'), 'canUndo не по allowUndo');
    assert.ok(/EBIntegrity\.init\(\{[\s\S]{0,400}askIntegrity: askIntegrity/.test(appSrc),
      'askIntegrity не отдан в контекст integrity');
    assert.ok(/EBIntegrity\.init\(\{[\s\S]{0,400}doUndo:/.test(appSrc),
      'doUndo не отдан в контекст integrity');
  });
  it('v248: синк — только «Понятно» (вариант А), локально — с отменой', () => {
    assert.ok(integritySrc.includes('fromSync') && integritySrc.includes("items[si].op === 'sync'"),
      'нет детекта op === sync в showWindow');
    assert.ok(integritySrc.includes('C.askIntegrity(title, !fromSync)'),
      'askIntegrity не получает allowUndo=false для синка');
    assert.ok(integritySrc.includes('Это результат синхронизации'), 'нет текста без отмены для синка');
    assert.ok(appSrc.includes("cancel.style.display = 'none'"), 'в askIntegrity не скрыта кнопка при allowUndo=false');
    assert.ok(appSrc.includes("ok.textContent = 'Понятно'"), 'нет single «Понятно» для синка');
  });
  it('v248: окно показывает что именно изменилось (details)', () => {
    assert.ok(integritySrc.includes('Что изменилось:'), 'нет заголовка деталей');
    assert.ok(integritySrc.includes('integrityStatusLabel'), 'нет ссылки на метки статусов');
    assert.ok(logicSrc.includes('integrityWithDetails'), 'нет обогащения details в logic');
    assert.ok(logicSrc.includes('titles[t.id]'), 'snapshot не хранит titles');
    assert.ok(logicSrc.includes('function integrityStatusLabel'), 'нет integrityStatusLabel');
    assert.ok(logicSrc.includes('integrityStatusLabel: integrityStatusLabel'), 'integrityStatusLabel не экспортирован');
  });
  it('синк: _remote/_localBefore и begin/endSync', () => {
    assert.ok(syncTestable.includes('_remote = remoteTasks') &&
      syncTestable.includes('_localBefore = localBefore'),
      'attempt не отдаёт снимки для integritySyncCheck');
    assert.ok(trigSrc.includes("window.EBIntegrity.begin('sync')"),
      'нет begin(sync) в doSync');
    assert.ok(trigSrc.includes('endIntegrity(res)') && trigSrc.includes('endIntegrity(null)'),
      'нет endIntegrity в путях doSync');
  });
  it('жесты: done/undone/indent/move', () => {
    assert.ok(gestSrc.includes("toDone ? 'done' : 'undone'"),
      'toggleDoneSlide не передаёт op done/undone');
    assert.ok(gestSrc.includes("}, 'indent')"), 'indent-сдвиг без op');
    assert.ok(gestSrc.includes("window.EBIntegrity.begin('move')"),
      'persistLineOrder без begin(move)');
    assert.ok(gestSrc.includes('persistLineOrderInner'), 'persist не обёрнут в try/finally');
  });
  it('строка «Целостность:» в диагностике', () => {
    assert.ok(diagSrc.includes("'Целостность: '"), 'нет строки в diagText');
    assert.ok(diagSrc.includes('EBIntegrity.info'), 'не вызывает info()');
  });
  it('чистые функции экспортированы из logic', () => {
    for (const n of ['integrityCounts', 'integritySnapshot', 'integrityCheck', 'integritySyncCheck']) {
      assert.ok(logicSrc.includes(n + ': ' + n), 'нет экспорта ' + n);
    }
  });
});

describe('PWA-оболочка', () => {
  it('манифест и иконки подключены', () => {
    assert.ok(html.includes('manifest.webmanifest'), 'нет манифеста');
    assert.ok(html.includes('icon.svg'), 'нет icon.svg');
    assert.ok(fs.existsSync(path.join(root, 'icon-192.png')), 'нет icon-192.png');
    assert.ok(fs.existsSync(path.join(root, 'icon-512.png')), 'нет icon-512.png');
  });
  it('все скрипты подключены', () => {
    for (const s of ['src/logic.js', 'src/search.js', 'src/diag.js', 'src/settings.js', 'src/history.js', 'src/integrity.js', 'src/triggers.js', 'src/gestures.js', 'src/render.js', 'store.js', 'sync.js', 'app.js']) {
      assert.ok(html.includes(s), 'нет ' + s + ' в index.html');
    }
  });
  it('все модули грузятся в Node (синтаксис браузерных скриптов)', () => {
    /* v154: правка комментария снесла `(function () {` в render.js —
     * строковые тесты зелёные, а приложение белый экран. require ловит. */
    for (const m of ['logic', 'search', 'diag', 'settings', 'history', 'integrity', 'triggers', 'gestures', 'render']) {
      assert.ok(require('../src/' + m + '.js'), 'не грузится src/' + m + '.js');
    }
  });
  it('токен живёт только в настройках', () => {
    assert.ok(!/type="password"/.test(html), 'постоянное поле пароля в html');
    assert.ok(settingsSrc.includes('tokenInput'), 'нет tokenInput');
    assert.ok(settingsSrc.includes('repoTokenBuild') && settingsSrc.includes('repoTokenDestroy'),
      'поле токена не создаётся/удаляется вместе с окном');
    assert.ok(settingsSrc.includes('getState()') && settingsSrc.includes('ctx.mutate') &&
      settingsSrc.includes('ctx.askConfirm') && settingsSrc.includes('ctx.doSync'),
      'модуль читает общее состояние напрямую, а не через контекст');
    assert.ok(appSrc.includes('EBSettings.init({'),
      'app.js не отдаёт контекст модулю настроек');
  });
  it('хранилище scoped под проект', () => {
    assert.ok(storeSrc.includes('external-brain-v1'), 'не тот LS-ключ');
    assert.ok(storeSrc.includes('normalizeTasks'), 'нет normalizeTasks в store');
  });
  it('service worker регистрируется, обновление перезагружает', () => {
    assert.ok(appSrc.includes('serviceWorker'), 'нет регистрации SW');
    assert.ok(appSrc.includes('controllerchange'), 'нет перезагрузки при смене контроллера');
  });
  it('поделиться приложением: ссылка страницы в системное меню', () => {
    assert.ok(html.includes('id="shareAppBtn"'), 'нет shareAppBtn в меню');
    assert.ok(appSrc.includes("on('shareAppBtn'"), 'нет подписки shareAppBtn');
    assert.ok(appSrc.includes('location.href'), 'шарится не ссылка страницы');
  });
});

describe('v245: поделиться папкой (FR-104)', () => {
  it('A. подменю «Поделиться» в меню и окно выбора папки', () => {
    assert.ok(html.includes('id="shareMenuBtn"') && html.includes('id="shareMenu"'),
      'нет пункта и подменю «Поделиться»');
    assert.ok(html.includes('id="shareBtn"') && html.includes('id="shareFolderBtn"'),
      'в подменю нет списка/папки');
    assert.ok(html.indexOf('id="shareMenuBtn"') < html.indexOf('id="shareAppBtn"'),
      'подменю не на месте бывшей кнопки списка');
    assert.ok(html.includes('#shareMenu { display: none;'),
      'подменю видно сразу');
    assert.ok(settingsSrc.includes("on('shareMenuBtn'"),
      'подменю не открывается (settings)');
    assert.ok(html.includes('id="shareFolderBox"') && html.includes('id="shareFolderSel"'),
      'нет контейнера/селекта выбора папки');
    assert.ok(html.includes('#shareFolderBox { display: none;'),
      'окно папки скрыто по умолчанию');
    /* Закрытие меню прячет и подменю — как backup/cleanup. */
    var iG = settingsSrc.indexOf('function closeGearMenu');
    var gBody = settingsSrc.slice(iG, settingsSrc.indexOf("on('backupBtn'"));
    assert.ok(gBody.includes("el('shareMenu')"),
      'закрытие меню не прячет подменю «Поделиться»');
    /* Токен/настройки не трогаем: флагов меток и папки в storage нет. */
    assert.ok(!appSrc.includes('shareFolderTimes') && !appSrc.includes('shareWithTimes'),
      'флаг меток не запоминается (Q8-А)');
    assert.ok(!/localStorage\.(get|set)Item\([^)]*share/.test(appSrc),
      'папка/флаг не пишутся в localStorage');
  });
  it('B. общий канал shareOut у всех трёх отправок', () => {
    assert.ok(appSrc.includes('function shareOut('), 'нет shareOut');
    var iS = appSrc.indexOf('function shareOut(');
    var sBody = appSrc.slice(iS, iS + 700);
    assert.ok(sBody.includes('navigator.share') && sBody.includes('clipboard.writeText') &&
      sBody.includes("askText(txt, '', false)") && sBody.includes("lastAction = 'скопировано'"),
      'shareOut не ведёт по каналам (меню/буфер/окно)');
    assert.ok(sBody.includes('renderStatus()'), 'буфер не пишет статус');
    var iShare = appSrc.indexOf("on('shareBtn'");
    var shareBody = appSrc.slice(iShare, appSrc.indexOf("on('shareFolderBtn'"));
    assert.ok(shareBody.includes('shareOut(L.shareText(state.tasks))'),
      'список не идёт через shareOut');
    var iApp = appSrc.indexOf("on('shareAppBtn'");
    var appBody = appSrc.slice(iApp, appSrc.indexOf("on('shareFolderBtn'"));
    assert.ok(appBody.includes('shareOut(window.location.href)'),
      'приложение не идёт через shareOut');
    /* Обработчик папки: вопрос → окно, отмена вопроса не открывает окно. */
    var iF = appSrc.indexOf("on('shareFolderBtn'");
    var fBody = appSrc.slice(iF, iF + 500);
    assert.ok(fBody.includes('askShareTimes()') && fBody.includes('askShareFolder(v === true)'),
      'флоу папки не такой (вопрос → выбор)');
    assert.ok(fBody.includes('if (v === null) return;'), 'отмена не выходит из флоу');
  });
  it('C. askShareTimes/askShareFolder/closeShareFolder с восстановлением модалки', () => {
    for (const fn of ['function askShareTimes', 'function askShareFolder', 'function closeShareFolder']) {
      assert.ok(appSrc.includes(fn), 'нет ' + fn);
    }
    var iT = appSrc.indexOf('function askShareTimes');
    var tBody = appSrc.slice(iT, appSrc.indexOf('function askShareFolder'));
    assert.ok(tBody.includes('Добавить метки времени к тексту папки'),
      'нет вопроса про метки');
    assert.ok(tBody.includes("clearBtn.textContent = 'Нет'") && tBody.includes("ok.textContent = 'Да'"),
      'нет кнопок Да/Нет');
    assert.ok(tBody.includes('if (input) input.style.display = \'none\''),
      'поле ввода не скрыто');
    assert.ok(tBody.includes("clearBtn.textContent = 'Очистить'") &&
      tBody.includes("ok.textContent = 'OK'"),
      'дефолты кнопок не восстанавливаются');
    var iF = appSrc.indexOf('function askShareFolder');
    var fBody = appSrc.slice(iF, appSrc.indexOf('function closeShareFolder'));
    assert.ok(fBody.includes('L.shareFolderList(state.tasks)'), 'список не из логики');
    assert.ok(fBody.includes('Нет папок'), 'нет инфо при пустом списке');
    assert.ok(fBody.includes('document.createElement(\'option\')') &&
      fBody.includes('op.textContent = String(folders[i].title).slice(0, 120)'),
      'option не через createElement+textContent / без обрезки');
    assert.ok(fBody.includes('L.shareFolderText(state.tasks, id, withTimes)'),
      'текст не из логики');
    assert.ok(fBody.includes('closeShareFolder();') &&
      fBody.indexOf('closeShareFolder();') < fBody.indexOf('shareOut(txt)'),
      'закрытие не до shareOut (сквозной клик v151)');
    assert.ok(fBody.includes("ok.textContent = 'Отправить'") &&
      fBody.includes("cancel.style.display = ''") &&
      fBody.includes("clearBtn.style.display = 'none'"),
      'кнопки модалки не перестроены/не восстановлены');
    assert.ok(!/\bprompt\(/.test(appSrc.slice(iF, iF + 3000)) &&
      !/\bconfirm\(/.test(appSrc.slice(iT, iF + 3000)),
      'использованы prompt/confirm (iOS-блокировка)');
    var iC = appSrc.indexOf('function closeShareFolder');
    var cBody = appSrc.slice(iC, iC + 900);
    assert.ok(cBody.includes("el('shareFolderBox')") &&
      cBody.includes("box.style.display = 'none'"),
      'контейнер не прячется при закрытии');
    /* Подписка на закрытие: gearBtn закрывает подменю, как backup/cleanup. */
    assert.ok(settingsSrc.includes("el('shareMenu')"), 'gearBtn не гасит подменю');
  });
});

describe('срок токена (v144–v145): поле, пороги 7/3, хинт 401', () => {
  it('поле срока в окне репозитория (не пароль, всегда в DOM)', () => {
    assert.ok(html.includes('id="repoExpInput"'), 'нет repoExpInput в index.html');
    assert.ok(html.includes('ДД.ММ.ГГГГ'), 'нет подсказки формата даты');
    assert.ok(!/id="repoExpInput"[^>]*type="password"/.test(html), 'поле срока — пароль');
  });
  it('срок хранится и пишется через нормализацию', () => {
    assert.ok(settingsSrc.includes('repoExpInput'), 'настройки не читают поле срока');
    assert.ok(settingsSrc.includes('normTokenExp'), 'срок пишется без нормализации');
    assert.ok(storeSrc.includes('tokenExp'), 'срок не хранится в store');
  });
  it('чистая логика: норма, дни, уровни 7/3', () => {
    for (const fn of ['normTokenExp', 'tokenDaysLeft', 'tokenWarnLevel']) {
      assert.ok(logicSrc.includes('function ' + fn), 'нет ' + fn + ' в src/logic.js');
    }
  });
  it('за 7 дней — строка в статусе, за 3 — окно раз в сутки', () => {
    assert.ok(rendSrc.includes('tokenWarnLevel'), 'статус не знает про срок токена');
    assert.ok(rendSrc.includes('Токен истекает!') && rendSrc.includes('Токен истёк'),
      'нет текстов порогов в статусе');
    assert.ok(trigSrc.includes('maybeWarnTokenExp'), 'нет разового окна о сроке');
    assert.ok(trigSrc.includes('external-brain-tokenwarn-v1'), 'окно без разового лимита в сутки');
    assert.ok(trigSrc.includes('tokenWarnLevel'), 'окно без проверки уровня 2');
  });
  it('срок виден в диагностике', () => {
    assert.ok(diagSrc.includes('tokenExp') || diagSrc.includes('срок вышел'),
      'нет срока токена в диагностике');
  });
  it('401 от GitHub расшифровывается человечески', () => {
    assert.ok(trigSrc.includes('401') && trigSrc.includes('токен истёк или отозван'),
      'нет хинта про истёкший токен при 401');
  });
  it('маска даты: только цифры, точки сами (вариант А)', () => {
    assert.ok(settingsSrc.includes('fmtExpDigits'), 'нет форматирования маски');
    assert.ok(settingsSrc.includes("ctx.on('repoExpInput', 'input'") &&
      settingsSrc.includes("ctx.on('repoExpInput', 'keydown'"),
      'маска не подписана на ввод/Backspace');
    assert.ok(settingsSrc.includes('expCaret'), 'каретка не держится за цифрой');
    assert.ok(html.includes('inputmode="numeric"'), 'нет цифровой клавиатуры у поля срока');
  });
});

describe('история версий (v148)', () => {
  it('пункт меню открывает страницу в новой вкладке (без двойного открытия)', () => {
    assert.ok(html.includes('id="versionsBtn"'), 'нет versionsBtn в меню');
    assert.ok(html.includes('docs/VERSIONS.html'), 'пункт не ведёт на VERSIONS.html');
    assert.ok(/id="versionsBtn"[^>]*target="_blank"/.test(html), 'история не в новой вкладке');
  });
  it('страница в офлайн-кэше и закрывается на iPhone', () => {
    const ver = fs.readFileSync(path.join(root, 'docs/VERSIONS.html'), 'utf8');
    assert.ok(ver.includes('id="guideClose"'), 'страницу не закрыть на iPhone');
    assert.ok(ver.includes("window.history.back()") && ver.includes("window.location.href = '../'"),
      'закрытие без цепочки закрыть/назад/на главную');
  });
  it('страница уезжает в прод (сборка Pages её копирует)', () => {
    assert.ok(pagesYml.includes('docs/VERSIONS.html'), 'VERSIONS.html нет в сборке _site — в проде будет 404');
  });
  it('история полная: от v1 до текущей версии', () => {
    const ver = fs.readFileSync(path.join(root, 'docs/VERSIONS.html'), 'utf8');
    const m = appSrc.match(/APP_VERSION\s*=\s*'([^']+)'/);
    const appV = m && m[1];
    assert.ok(ver.includes('<b>v1</b>'), 'нет первой версии');
    assert.ok(appV && ver.includes('<b>' + appV + '</b>'), 'нет текущей версии ' + appV);
  });
});

describe('удаление свайпом (v150)', () => {
  it('панель шире: зелёная + красная кнопки', () => {
    assert.ok(html.includes('.tline.swiped .delflag'), 'нет кнопки удаления в панели');
    assert.ok(html.includes('translateX(-200px)'), 'панель не расширена под две кнопки');
    assert.ok(rendSrc.includes("del.className = 'delflag'"), 'строка не строит кнопку удаления');
    assert.ok(rendSrc.includes('C.askDeleteTask(id)'), 'кнопка не зовёт удаление');
    assert.ok(rendSrc.includes("aria-label', 'Удалить задачу"), 'нет подсказки у кнопки');
  });
  it('удаление через историю, с подтверждением', () => {
    assert.ok(appSrc.includes('function askDeleteTask(taskId)'), 'нет askDeleteTask');
    assert.ok(appSrc.includes('L.removeTask(state.tasks, id)'), 'удаление не tombstone');
    assert.ok(appSrc.includes('askDeleteTask: askDeleteTask'), 'удаление не отдано отрисовке');
    assert.ok(/Удалить задачу/.test(appSrc), 'нет подтверждения удаления');
  });
  it('v280: удаление родителя уносит ветку (вариант А)', () => {
    assert.ok(logicSrc.includes('function branchIds') && logicSrc.includes('function removeBranch') &&
      logicSrc.includes('branchIds: branchIds') && logicSrc.includes('removeBranch: removeBranch'),
      'logic.js без удаления ветки');
    assert.ok(appSrc.includes('function removeTaskBranch') &&
      appSrc.includes('L.removeBranch(ord, id)') &&
      appSrc.includes('L.branchIds(ord, t.id)'),
      'UI не удаляет ветку');
    assert.ok(appSrc.includes('function deleteBranchOrder') &&
      appSrc.includes("if (t.status === 'done') return L.doneList(state.tasks)") &&
      appSrc.includes('if (!t || L.isPlanned(t)) return null') &&
      appSrc.includes('return lineTasks()'),
      'порядок ветки не как на экране (планы плоские, done отдельно)');
    assert.ok(/и вложенных \(/.test(appSrc) && appSrc.includes('вместе с вложенными ('),
      'подтверждение не называет число вложенных');
    var iRB = appSrc.indexOf('function removeTaskBranch');
    var rbBody = appSrc.slice(iRB, iRB + 700);
    assert.ok(rbBody.includes('L.removeBranch(ord, id)') && rbBody.includes('ensureStarter()') &&
      rbBody.includes("}, 'delete');"),
      'удаление ветки без стартера/истории');
  });
  it('тап по кнопке не закрывает панель', () => {
    assert.ok(gestSrc.includes('.delflag'), 'тап по удалению закрывает панель');
  });
  it('пустая строка: одна кнопка удаления, сквозной клик глушится', () => {
    assert.ok(rendSrc.includes('if (!rowEmpty)'), 'красная кнопка и на пустой строке — две «Удалить»');
    assert.ok(rendSrc.includes('clickBlocked'), 'нет глушения сквозного клика');
    assert.ok(rendSrc.includes('_ebUIClickBlocked'), 'нет метки блокировки кликов');
    assert.ok(appSrc.includes('_ebUIClickBlocked'), 'удаление не взводит блокировку');
  });
});

describe('планирование ФАЗА 0: модель в строках (FR-95–FR-101)', () => {
  it('whitelist и patch держат planDate/planFired', () => {
    assert.ok(logicSrc.includes('planDate: normPlanDate(t.planDate)'), 'whitelist без planDate');
    assert.ok(logicSrc.includes('planFired: toInt(t.planFired, 0)'), 'whitelist без planFired');
    assert.ok(/function clarifyTask[\s\S]{0,900}planFired = 0/.test(logicSrc),
      'смена даты не сбрасывает planFired');
    assert.ok(logicSrc.includes('planDueTasks: planDueTasks'), 'planDueTasks не в api');
    assert.ok(logicSrc.includes('isPlanned: isPlanned'), 'isPlanned не в api');
  });
  it('изоляция: lineTasks и логика прячут планы, fullList не тронут', () => {
    assert.ok(/function lineTasks[\s\S]{0,500}isPlanned/.test(appSrc), 'lineTasks планы не фильтрует');
    assert.ok(!/function fullList[\s\S]{0,300}isPlanned/.test(appSrc),
      'fullList трогать нельзя (там done-логика)');
    for (const fn of ['searchTasks', 'shareText', 'todoCount', 'stats']) {
      assert.ok(new RegExp('function ' + fn + '[\\s\\S]{0,700}isPlanned').test(logicSrc),
        fn + ' планы не фильтрует');
    }
  });
  it('sanitize чистит planTargetId/planFireHour', () => {
    assert.ok(storeSrc.includes('planTargetId'), 'нет planTargetId в store');
    assert.ok(storeSrc.includes('planFireHour'), 'нет planFireHour в store');
  });
});

describe('планирование ФАЗА 1: страница плана (FR-95)', () => {
  it('ВРЕМЕННАЯ плашка часов под шапкой (до решения хозяина)', () => {
    assert.ok(html.includes('id="clockBar"'), 'нет плашки clockBar');
    assert.ok(html.includes('#clockBar'), 'нет стиля clockBar');
    assert.ok(appSrc.includes('function tickClock') && appSrc.includes('setInterval(tickClock, 1000)'),
      'часы не тикают раз в секунду');
  });
  it('v234: плашка даты/времени на вкладке планирования — в шапке плана, вне скроллера', () => {
    assert.ok(html.includes('id="planClockBar"'), 'нет planClockBar');
    assert.ok(html.includes('#planClockBar'), 'нет стиля planClockBar');
    var iHead = html.indexOf('id="planHead"');
    var iBar = html.indexOf('id="planClockBar"');
    var iScroll = html.indexOf('id="planScroll"');
    assert.ok(iHead !== -1 && iBar > iHead && iBar < iScroll,
      'плашка не внутри #planHead или после #planScroll (поедет при прокрутке)');
    var headSlice = html.slice(html.indexOf('<div id="planHead">'), html.indexOf('<div id="planScroll">'));
    assert.ok(headSlice.includes('id="planClockBar"'), 'плашка вне блока шапки плана');
    assert.ok(!/id="planHead"[^>]*transform|planHead[^}]*transform/.test(html),
      'шапке плана навешен transform (плашка поедет вместе с ней)');
    assert.ok(appSrc.includes("el('planClockBar')"), 'tickClock не обновляет плашку плана');
    assert.ok(appSrc.includes('id="clockBar"') || appSrc.includes("el('clockBar')"),
      'старая плашка списка выпиленна');
    assert.ok(appSrc.includes('planClockBar'), 'нет упоминания planClockBar в app.js');
  });
  it('кнопка 📅 в шапке (id, класс, подсказки)', () => {
    assert.ok(html.includes('id="planBtn"'), 'нет planBtn в шапке');
    assert.ok(/id="planBtn"[^>]*class="hbtn"/.test(html), 'кнопка не в стиле шапки');
    assert.ok(html.includes('📅'), 'нет значка календаря');
    assert.ok(/id="planBtn"[^>]*title=/.test(html), 'нет title у кнопки');
    assert.ok(/id="planBtn"[^>]*aria-label=/.test(html), 'нет aria-label у кнопки');
    var iH = html.indexOf('id="headActions"');
    var iP = html.indexOf('id="planBtn"');
    assert.ok(iH !== -1 && iP > iH && iP < html.indexOf('</header>'), '📅 не в панели шапки');
    assert.ok(appSrc.includes("on('planBtn'"), 'открытие не подписано через on()');
  });
  it('экран #planPage: Назад, поле + дата, строки, целевая; час — фаза 3; скрытие классом', () => {
    assert.ok(html.includes('id="planPage"'), 'нет экрана плана');
    assert.ok(html.includes('id="planBack"'), 'нет кнопки Назад');
    assert.ok(/id="planBack"[^>]*aria-label="Назад к списку"/.test(html), 'у Назад нет подписи');
    assert.ok(!html.includes('← Назад'), 'Назад не компактная (с надписью)');
    assert.ok(html.includes('id="planInput"'), 'нет поля создания плана');
    assert.ok(html.includes('id="planDateInput"'), 'нет поля даты плана');
    assert.ok(html.includes('ДД.ММ.ГГГГ'), 'нет подсказки формата даты');
    assert.ok(html.includes('id="planLines"'), 'нет контейнера строк плана');
    assert.ok(html.includes('id="planTargetSel"') && html.includes('id="planTargetRow"'),
      'нет выбора целевой на странице плана (ФАЗА 2, FR-100)');
    assert.ok(!html.includes('planFireHour'),
      'час срабатывания — фаза 3');
    assert.ok(html.includes('#planPage.open'), 'скрытие не классом .open');
    assert.ok(!/id="planPage"[^>]*style=/.test(html),
      'инлайн display:none бьёт класс (панель откроется невидимкой)');
  });
  it('навигация: pushState/popstate, history.back, без авто-фокуса, скролл-пин', () => {
    assert.ok(appSrc.includes("pushState({ page: 'plan' }, '', '#plan')"),
      'открытие не через pushState #plan');
    assert.ok(appSrc.includes("on('planBack'"), 'Назад не подписана через on()');
    assert.ok(appSrc.includes('history.back()'), 'Назад не идёт через history.back()');
    assert.ok(appSrc.includes("addEventListener('popstate'"), 'системная Назад не слушаеся');
    assert.ok(appSrc.includes('function showPlanPage') && appSrc.includes('function hidePlanPage'),
      'нет показа/скрытия страницы');
    assert.ok(appSrc.includes('planScrollY'), 'скролл основного списка не пинится');
    var iS = appSrc.indexOf('function showPlanPage');
    var sBlock = appSrc.slice(iS, appSrc.indexOf('function hidePlanPage', iS));
    assert.ok(/el\('planInput'\)/.test(sBlock),
      'страница плана не восстанавливает черновик поля');
    assert.ok(!/\.focus\(\)/.test(sBlock),
      'открытие страницы плана само ставит фокус (выскакивает клавиатура, v210)');
  });
  it('шапка плана: заголовок + ⚙ справа, ряд 🔍 ↩ ↪ ⓘ ← (v278)', () => {
    for (const id of ['planBack', 'planUndoBtn', 'planRedoBtn', 'planDiagBtn', 'planSetBtn', 'planSearchBtn']) {
      assert.ok(html.includes('id="' + id + '"'), 'нет ' + id + ' в шапке плана');
    }
    assert.ok(html.includes('id="planHeadTop"') && html.includes('id="planHeadRow"'),
      'шапка плана не двухрядная');
    /* v277: ⚙ в верхнем ряду у правого края. */
    var top = html.slice(html.indexOf('<div id="planHeadTop">'),
      html.indexOf('</div>', html.indexOf('<div id="planHeadTop">')));
    assert.ok(top.indexOf('id="planSetBtn"') > top.indexOf('<h2>'),
      '⚙ плана не в правом верхнем углу');
    /* v278: ← в нижнем ряду справа, сразу под ⚙ (не плавающая). */
    var rowStart = html.indexOf('id="planHeadRow"');
    var row = html.slice(rowStart, html.indexOf('</div>', rowStart));
    assert.ok(row.indexOf('id="planSetBtn"') === -1, '⚙ плана осталась в нижнем ряду');
    assert.ok(row.indexOf('id="planBack"') > row.indexOf('id="planDiagBtn"'),
      '← плана не в нижнем ряду справа');
    assert.ok(!/class="backfab"/.test(html) && !/\.backfab\s*\{/.test(html),
      'плавающая кнопка назад осталась в вёрстке');
    assert.ok(appSrc.includes("on('planUndoBtn'") || historySrc.includes("on('planUndoBtn'"),
      '↩ плана не ведёт на отмену');
    assert.ok(appSrc.includes("on('planRedoBtn'") || historySrc.includes("on('planRedoBtn'"),
      '↪ плана не ведёт на возврат');
    assert.ok(appSrc.includes("on('planSearchBtn'"),
      '🔍 плана ведёт на открытие поиска');
    assert.ok(diagSrc.includes("on('planDiagBtn'"), 'ⓘ плана не открывает диагностику');
  });
  it('v235: светофор синка на вкладке планирования в верхнем ряду', () => {
    assert.ok(html.includes('id="planSyncLight"'), 'нет #planSyncLight в шапке плана');
    var top = html.slice(html.indexOf('<div id="planHeadTop">'), html.indexOf('</div>', html.indexOf('<div id="planHeadTop">')));
    assert.ok(top.indexOf('id="planSyncLight"') > top.indexOf('<h2>') &&
      top.indexOf('id="planSyncLight"') < top.indexOf('id="planSetBtn"'),
      'светофор плана не между заголовком и ⚙');
    assert.ok(html.includes('class="synclight"') &&
      (html.match(/class="synclight"/g) || []).length >= 2,
      'у светофоров нет общего класса .synclight');
    assert.ok(/#syncLight\b/.test(html) === false || !/#syncLight \{/.test(html),
      'стили светофора остались на #syncLight, а не на общем классе');
    assert.ok(trigSrc.includes("el('planSyncLight')") &&
      trigSrc.includes("ctx.on('planSyncLight', 'click', function () { doSync(true); })"),
      'setLight/тап не обновляют светофор плана');
    assert.ok(/nodes\.forEach/.test(trigSrc) && /filter\(function \(n\) \{ return n; \}\)/.test(trigSrc),
      'setLight не рассчитан на несколько узлов');
  });
  it('v250: неподвижная строка статуса #planStatus на странице планирования', () => {
    assert.ok(html.includes('id="planStatus"'), 'нет #planStatus');
    var open = '<div id="planLines"></div>';
    var iPage = html.indexOf('<div id="planPage">');
    var iLines = html.indexOf(open);
    var iPS = html.indexOf('id="planStatus"');
    var iMain = html.indexOf('<footer id="status">');
    assert.ok(iPage !== -1 && iLines > iPage && iPS > iLines && iPS < iMain,
      'planStatus не между списком плана и основным подвалом');
    /* Между planLines и открытием footer — ровно закрытие planScroll:
     * footer прямой ребёнок planPage после скроллера (вне его, как planHead). */
    var iFt = html.lastIndexOf('<footer id="planStatus">');
    var seg = html.slice(iLines + open.length, iFt)
      .replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(iFt !== -1 && iFt < iMain &&
      (seg.match(/<\/div>/g) || []).length === 1 && !seg.includes('<footer'),
      'planStatus не прямой ребёнок planPage после planScroll');
    assert.ok(/<footer id="planStatus">[^<]+<\/footer>/.test(html),
      'planStatus пуст или не footer');
    /* Общий селектор footer (fixed снизу) обслуживает оба узла. */
    assert.ok(/\n\s*footer \{[^}]*position: fixed/.test(html),
      'нет общего стиля footer');
    assert.ok(!/#planStatus\s*\{/.test(html), 'planStatus переопределяет стиль footer');
    /* Обновление — тем же проходом, что и основной подвал. */
    assert.ok(rendSrc.includes("var ps = el('planStatus')") &&
      rendSrc.includes('if (ps) ps.textContent ='),
      'renderStatus не пишет в planStatus');
    /* Ошибки загрузки видны и на странице плана. */
    assert.ok(appSrc.includes("document.getElementById('planStatus')") &&
      appSrc.includes("el('planStatus')"),
      'ошибки boot не пишут в planStatus');
  });
  it('v251: футер плана считает планы, а не задачи', () => {
    assert.ok(logicSrc.includes('function planStats') &&
      logicSrc.includes('planStats: planStats'),
      'planStats не в logic/экспорте');
    assert.ok(rendSrc.includes('L.planStats(state.tasks)'),
      'renderStatus не зовёт planStats');
    /* Головы разные: у плана — плановые счётчики, у списка — задачи. */
    assert.ok(rendSrc.includes("'Планов: ' + (pst.todo || 0)") &&
      rendSrc.includes("if (ps) ps.textContent"),
      'в planStatus не плановые счётчики');
    assert.ok(rendSrc.includes("'Задач: ' + (st.todo || 0)"),
      '#status потерял счётчик задач');
    /* Хвост (синхр/действие/токен/ошибка) общий — одна сборка tail. */
    assert.ok((rendSrc.match(/concat\(tail\)/g) || []).length === 2,
      'подвалы не собираются из общего хвоста tail');
  });
  it('форма плана в две строки, название с переносом (v196)', () => {
    assert.ok(/<textarea[^>]*id="planInput"/.test(html), 'название не textarea (нет переноса)');
    assert.ok(!/id="planInput"[^>]*wrap="off"/.test(html), 'перенос выключен');
    assert.ok(html.includes('id="planFormRow"'), 'дата и ＋ не во второй строке');
    assert.ok(/savePlanDraft[\s\S]{0,700}autosize\(/.test(appSrc), 'поле не растёт за текстом');
    /* v224: восстановленный черновик растит поле сразу при открытии —
     * строго ПОСЛЕ показа страницы (иначе autosize меряет display:none
     * и поле схлопывается), и после каждого ввода замер повторяется на
     * следующем кадре (несвежий scrollHeight мобильных движков). */
    var iShow = appSrc.indexOf('function showPlanPage');
    var showBlock = appSrc.slice(iShow, appSrc.indexOf('function hidePlanPage', iShow));
    assert.ok(/d != null\)\s*\{\s*pi\.value = d;\s*autosize\(pi\)/.test(showBlock),
      'восстановленный черновик не растит поле при открытии страницы');
    assert.ok(showBlock.indexOf("classList.add('open')") !== -1 &&
      showBlock.indexOf("classList.add('open')") < showBlock.indexOf('autosize(pi)'),
      'черновик восстанавливается до показа страницы — autosize меряет display:none');
    /* v226: кадрового повтора у поля нет — строковый путь (rAF-повтор
     * v224 вместе с ростом давал и лишние проходы под кареткой). */
    assert.ok(!/function savePlanDraft[\s\S]{0,700}requestAnimationFrame/.test(appSrc),
      'лишний кадровый повтор autosize поля плана (у строк его нет, v226)');
  });
  it('планы плоские: отступов нет, сдвиг не стартует (v197)', () => {
    assert.ok(/makeLine\(t\.id, t\.title, 0,/.test(rendSrc), 'строка плана едет со своим отступом');
    assert.ok(gestSrc.includes("if (_pb && _pb.id === 'planLines') return;"),
      'сдвиг на плане стартует (потом отскок)');
    assert.ok(gestSrc.includes("box.id === 'planLines'"), 'посадка на плане не в 0');
  });
  it('свайп вправо: плану — дата, списку — время (v205)', () => {
    var iW = gestSrc.indexOf('function wireLineSwipe');
    var swBlock = gestSrc.slice(iW, gestSrc.indexOf('function toggleDoneSlide'));
    assert.ok(swBlock.includes('C.openPlanDate(taskId)') &&
      swBlock.includes('C.openDuration(taskId)'),
      'pointerup не разводит план (дата) и обычную строку (время)');
    assert.ok(swBlock.includes("getAttribute('data-src') === 'plan'"),
      'нет сторожа строки плана в свайпе');
    assert.ok(!swBlock.includes("!(div.getAttribute && div.getAttribute('data-src') === 'plan')"),
      'свайп вправо на плане всё ещё замокан (замок v197 не снят)');
    assert.ok(appSrc.includes('function askPlanDate') && appSrc.includes('function openPlanDate'),
      'нет точки входа смены даты');
    assert.ok(appSrc.includes('openPlanDate: openPlanDate'),
      'жестам не отдан openPlanDate');
    assert.ok(/function planDateMaskInput\(inp\)/.test(appSrc) &&
      /planDateMaskInput\(input\)/.test(appSrc),
      'маска не параметризована полем (модалка даты без маски)');
    assert.ok(/planDateMaskBackspace\(e, input\)/.test(appSrc),
      'Backspace в модалке даты не через авто-точку');
    assert.ok(html.includes('#modalInput.err'), 'нет красной рамки битой даты в модалке');
    var iD = appSrc.indexOf('function openPlanDate');
    var dBlock = appSrc.slice(iD, appSrc.indexOf('function save()', iD));
    assert.ok(/L\.clarifyTask\(state\.tasks, taskId, patch\)/.test(dBlock),
      'дата не пишется через clarifyTask (planFired не сбросится)');
    /* Патч (v213): дата и повтор идут вместе — иначе applyRepeatToTask
     * не пересчитает якорный день у месяца и не подгонит weekday. */
    assert.ok(/if \(r\.date !== cur\) patch\.planDate = r\.date;/.test(dBlock) &&
      /patch\.repeat = r\.repeat;/.test(dBlock) &&
      /patch\.repeat = null;/.test(dBlock),
      'патч без даты/повтора — якорь и weekday-подгибка не считаются');
    assert.ok(/planGateKey = '';/.test(dBlock), 'смена даты не сбрасывает гейт (FR-98)');
    assert.ok(dBlock.includes("lastAction = 'дата плана изменена'"),
      'нет отметки в строке статуса');
    assert.ok(/if \(!r \|\| !state\) return;/.test(dBlock) &&
      /patch\.planDate === undefined && patch\.repeat === undefined/.test(dBlock),
      'отмена/ничего не поменяли пишут мёртвую мутацию');
  });
  it('повтор: форма создания — чекбокс, шаг, единица, weekday-ряд (v213)', () => {
    assert.ok(html.includes('id="planRepeatChk"') && html.includes('id="planRepeatEvery"'),
      'нет строки повтора в форме');
    assert.ok(/id="planRepeatUnit"[\s\S]{0,500}value="weekday"/.test(html),
      'в единицах нет «день недели в месяце»');
    assert.ok(html.includes('id="planRepeatOrdinal"') && html.includes('id="planRepeatWeekday"'),
      'нет ряда «N-я суббота»');
    assert.ok(/id="planRepeatWd"[\s\S]{0,1600}id="planRepeatHint"/.test(html),
      'нет подсказки «раз в N мес.» (weekday: N — интервал месяцев)');
    /* Фабрика: один комплект логики на два id-префикса. */
    assert.ok(/function makeRepeatControls\(prefix\)/.test(appSrc) &&
      appSrc.includes("makeRepeatControls('planRepeat')") &&
      appSrc.includes("makeRepeatControls('dateRepeat')"),
      'контролы повтора не собраны фабрикой на два префикса');
    assert.ok(/return L\.normRepeatObj\(rp\);/.test(appSrc),
      'get() не нормализует повтор той же функцией, что store/sync');
    assert.ok(/repeat: rp \}\)/.test(appSrc) || /\{ repeat: rp \}/.test(appSrc),
      'createPlan не получает повтор из формы');
    assert.ok(/formRepeatCtl\.set\(null\)/.test(appSrc),
      'после создания повтор не сброшен (следующий план унаследует)');
  });
  it('повтор: модалка даты — блок только в ней, предзаполнение, снятие (v213)', () => {
    assert.ok(html.includes('id="planDateRepeatBox"'), 'нет блока повтора в модалке');
    assert.ok(html.includes('id="dateRepeatChk"') && html.includes('id="dateRepeatUnit"'),
      'второй комплект контролов отсутствует');
    var iA = appSrc.indexOf('function askPlanDate');
    var aBlock = appSrc.slice(iA, appSrc.indexOf('function openPlanDate', iA));
    assert.ok(/repBox\.style\.display = 'block'/.test(aBlock) &&
      /dateRepeatCtl\.set\(repeatObj\)/.test(aBlock),
      'окно не показывает/не заполняет повтор');
    assert.ok(/repBox\.style\.display = '';/.test(aBlock),
      'при закрытии блок повтора не спрятан (следующий askText унаследует)');
    assert.ok(/done\(\{ date: nd, repeat:/.test(aBlock), 'OK не отдаёт повтор');
    assert.ok(/askPlanDate\(cur, curRep\)/.test(appSrc), 'openPlanDate не отдаёт текущий повтор');
    assert.ok(/dateRepeatCtl\.set\(null\)/.test(aBlock),
      'закрытие не обнуляет контролы (предзаполнение следующего окна)');
  });
  it('v267: подсказка повтора — ⓘ в форме, окно с инструкцией и примером', () => {
    /* Кнопка сразу после подписи «Повторять», только в форме создания:
     * в модалке даты общая модалка одна — окно подсказки перекрыло бы
     * окно даты (там свои обработчики поля/OK в замыкании). */
    assert.ok(/id="planRepeatLbl"[\s\S]{0,200}id="planRepeatInfo"/.test(html),
      'ⓘ не рядом с «Повторять»');
    assert.ok(!html.includes('id="dateRepeatInfo"'),
      'в модалке даты кнопки быть не должно');
    assert.ok(/\.repinfo \{[^}]*display: none/.test(html), 'нет CSS .repinfo');
    /* Показ/скрытие вместе с флагом, тап — окно подсказки. */
    assert.ok(/info\.style\.display = onFlag \? 'inline-flex' : 'none'/.test(appSrc),
      'кнопка не привязана к флагу «Повторять»');
    assert.ok(/prefix \+ 'Info', 'click'/.test(appSrc), 'нет подписки на тап ⓘ');
    var iH = appSrc.indexOf('function askRepeatHelp');
    assert.ok(iH > -1, 'нет askRepeatHelp');
    var hBlock = appSrc.slice(iH, appSrc.indexOf('function makeRepeatControls', iH));
    assert.ok(hBlock.includes('Как настроить повтор') &&
      hBlock.includes('дни — каждые N дней') &&
      hBlock.includes('день недели в месяце'),
      'в подсказке нет описания единиц повтора');
    assert.ok(hBlock.includes('14.08.2026') &&
      hBlock.includes('«2-я» и «пятница»') &&
      hBlock.includes('раз в N месяцев'),
      'нет примера «вторая пятница августа каждый год»');
    assert.ok(/ok\.textContent = 'Закрыть'/.test(hBlock) && /modalBack/.test(hBlock) &&
      /input\.style\.display = 'none'/.test(hBlock),
      'окно не паттерна askPlanNotify («Закрыть», без поля ввода)');
  });
  it('повтор: строка плана — бейдж ↻ из repeatLabel над меткой времени (v216)', () => {
    assert.ok(/repeat: L\.getRepeat\(t\)/.test(rendSrc), 'renderPlanLines не передаёт повтор');
    assert.ok(/opts\.repeat/.test(rendSrc) && /repeatbadge/.test(rendSrc),
      'нет метки повтора в строке плана');
    assert.ok(/'↻ ' \+ rlab/.test(rendSrc), 'бейдж без ↻ или без repeatLabel');
    assert.ok(/body\.appendChild\(rchip\)/.test(rendSrc),
      'бейдж не добавлен в строку (старое место — слева в потоке)');
    assert.ok(/inp\.classList\.add\('has-repeat'\)/.test(rendSrc),
      'поле не помечено под две метки — однострочная строка не растёт');
    assert.ok(/\.repeatbadge \{[^}]*bottom: 34px/.test(html),
      'бейдж не над меткой времени (bottom: 34 = 6 + 24 + 4)');
    assert.ok(/\.tinput\.has-repeat \{[^}]*min-height: 60px/.test(html),
      'нет min-height: 60px — метки вылезают из поля');
    assert.ok(/\.repeatbadge \{[^}]*text-overflow: ellipsis/.test(html),
      'нет CSS бейджа с обрезкой длинного ярлыка');
    assert.ok(/pointer-events: none/.test(html.slice(html.indexOf('.repeatbadge'))),
      'тап по бейджу не проходит в поле');
  });
  it('модалка даты: центр над клавиатурой (v208)', () => {
    assert.ok(/function modalKbSync\(\)/.test(appSrc) && /function modalKbWatch\(on\)/.test(appSrc),
      'нет синхронизации модалки с visualViewport');
    var iA = appSrc.indexOf('function askPlanDate');
    var aBlock = appSrc.slice(iA, appSrc.indexOf('function openPlanDate', iA));
    assert.ok(/modalKbWatch\(true\)/.test(aBlock) && /modalKbSync\(\)/.test(aBlock),
      'открытие даты не следит за клавиатурой');
    assert.ok(/modalKbWatch\(false\)/.test(aBlock) &&
      /back\.style\.paddingBottom = '';\n/.test(aBlock + '\n'),
      'закрытие даты не снимает наблюдателя и padding');
    assert.ok(/innerHeight - vv\.height - vv\.offsetTop/.test(appSrc),
      'хвост вьюпорты не считается — центр не между шапкой и клавиатурой');
  });
  it('прокрутка страницы плана переживает перестроение (v198)', () => {
    assert.ok(/scBox\.scrollTop = sc/.test(rendSrc) && rendSrc.includes("el('planScroll')"),
      'renderPlanLines не возвращает scrollTop скроллера — страница прыгает наверх');
  });
  it('шапка плана вне скроллера — как у живого списка (v200)', () => {
    assert.ok(html.includes('id="planScroll"'), 'нет скроллера #planScroll');
    assert.ok(/id="planScroll"[\s\S]{0,400}id="planForm"/.test(html) &&
      /id="planScroll"[\s\S]{0,2600}id="planLines"/.test(html),
      'форма/строки не внутри #planScroll');
    assert.ok(/#planPage\.open \{ display: flex/.test(html),
      'план не flex-колонка (шапка не отделена от скроллера)');
    assert.ok(/#planHead \{ flex: none/.test(html), 'шапка плана не flex:none');
    assert.ok(!/#planHead \{[^}]*position: sticky/.test(html),
      'шапка обратно sticky внутри скроллера — прыгает на старых WebView');
  });
  it('пин и краевой автоскролл жеста целятся в скроллер планов (v200)', () => {
    assert.ok(gestSrc.includes('function dragScrollerOf(box)'), 'нет выбора скроллера жеста');
    assert.ok(gestSrc.includes('pinScroll(dragSc)'), 'пин не по скроллеру жеста');
    assert.ok(gestSrc.includes("addEventListener('scroll', onPinScroll, true)"),
      'скролл контейнера не ловится (нет capture)');
    assert.ok(/dragSc\) dragSc\.scrollTop/.test(gestSrc),
      'краевой автоскролл не двигает скроллер планов');
  });
  it('кнопки шапки ровно в ряд (v196)', () => {
    assert.ok(html.includes('justify-content: space-between'), 'кнопки не разведены по ширине');
    assert.ok(/\.hbtn \{[^}]*flex: 1/.test(html), 'кнопки не равной ширины');
  });
  it('v261: порядок кнопок #headActions — 🔍 ↩ ↪ 📁 📂 📅 🗓', () => {
    var order = ['searchBtn', 'undoBtn', 'redoBtn', 'collapseAllBtn',
      'expandAllBtn', 'planBtn', 'memorialBtn'];
    var last = html.indexOf('id="headActions"');
    assert.ok(last !== -1, 'нет headActions');
    for (var i = 0; i < order.length; i++) {
      var p = html.indexOf('id="' + order[i] + '"');
      assert.ok(p > last, order[i] + ' не в headActions');
      if (i > 0) {
        var prev = html.indexOf('id="' + order[i - 1] + '"');
        assert.ok(p > prev, order[i] + ' стоит раньше ' + order[i - 1]);
      }
      last = p;
    }
  });
  it('черновик поля: ключ planfield-v1, запись на input, восстановление', () => {
    assert.ok(appSrc.includes('external-brain-planfield-v1'), 'нет ключа черновика поля');
    assert.ok(!appSrc.includes('planpage-v1'), 'ключ перепутан с planpage-v1');
    assert.ok(appSrc.includes("on('planInput', 'input'"), 'запись черновика не на input');
    assert.ok(appSrc.includes('localStorage.setItem(PLANFIELD_KEY'), 'черновик не пишется');
    assert.ok(appSrc.includes('localStorage.getItem(PLANFIELD_KEY'), 'черновик не восстанавливается');
  });
  it('создание плана: Enter в шапке, дата обязательна, один mutate', () => {
    assert.ok(appSrc.includes('function createPlanFromForm'), 'нет создания из шапки страницы');
    assert.ok(appSrc.includes('L.createPlan(state.tasks, title, dateStr'),
      'создание не через L.createPlan со state.tasks');
    assert.ok(appSrc.includes("on('planInput', 'keydown'") &&
      appSrc.includes("on('planDateInput', 'keydown'"), 'Enter не в обоих полях шапки');
    assert.ok(logicSrc.includes('function createPlan'), 'нет createPlan в логике');
    assert.ok(logicSrc.includes('createPlan: createPlan'), 'createPlan не в api');
    assert.ok(/mutate\(function \(\) \{\s*\n?\s*made = L\.createPlan/.test(appSrc),
      'создание + дата не одним mutate (не один шаг истории)');
    assert.ok(html.includes('id="planAddBtn"'), 'нет кнопки ＋ создания плана (только Enter в дате)');
    assert.ok(appSrc.includes("on('planAddBtn', 'click'"), 'кнопка ＋ не ведёт на создание');
    assert.ok(/planDateInput[\s\S]{0,300}focus\(\)/.test(appSrc),
      'пустая дата не ведёт курсор в поле даты (v191)');
    assert.ok(appSrc.includes("classList.add('err')") && html.includes('#planDateInput.err') &&
      html.includes('outline: 2px solid #f44336'),
      'ошибка краснеет только рамкой — чёрный outline фокуса её перекрывает (v193)');
  });
  it('поле создания плана: высота сбрасывается после создания (v209)', () => {
    var iC = appSrc.indexOf('function createPlanFromForm');
    var cBlock = appSrc.slice(iC, appSrc.indexOf('function planDateMaskInput', iC));
    assert.ok(/ti\.value = '';\s*autosize\(ti\)/.test(cBlock),
      'после создания высота поля плана не вернулась к однострочной');
  });
  it('v275: план — клавиатура закрывается (blur), вспышка после очистки формы и повторная центровка', () => {
    var iC = appSrc.indexOf('function createPlanFromForm');
    var cBlock = appSrc.slice(iC, appSrc.indexOf('function planDateMaskInput', iC));
    assert.ok(/flashHit\(made\.id, 'plan'\)/.test(cBlock),
      'после создания нет flashHit(made.id, \'plan\')');
    /* Только при успехе: ранний выход при !made вспышку не достигает. */
    var iFail = cBlock.indexOf('if (!made)');
    var iFlash = cBlock.search(/flashHit\(made\.id/);
    assert.ok(iFail !== -1 && iFlash > iFail, 'вспышка стоит до проверки !made (или её нет)');
    /* Вариант А: перед вспышкой клавиатура закрывается (blur), фокус в поле
     * НЕ возвращается — поздний scroll-into-view не откатывает центровку. */
    var iBlur = cBlock.indexOf('.blur()');
    assert.ok(iBlur > iFail && iFlash > iBlur, 'blur нет или стоит после вспышки');
    assert.ok(iBlur > cBlock.indexOf("ti.value = ''"),
      'blur/вспышка до очистки формы — autosize меняет высоту после центровки');
    assert.ok(!cBlock.includes('f.focus()'),
      'фокус возвращается в поле — клавиатура останется открытой');
    /* Повторная центровка после анимации закрытия клавиатуры (вьюпорт
     * растёт — первый заход центрировал по сжатому экрану). */
    assert.ok(/setTimeout\(function \(\) \{[\s\S]{0,240}flashHit\(made\.id, 'plan'\)/.test(cBlock),
      'нет повторной центровки после закрытия клавиатуры');
    assert.ok(cBlock.includes('flashId() === made.id'),
      'повторная центровка не проверяет, что вспышка ещё наша');
  });
  it('v276: дочка повторяемого плана несёт период и следующую дату', () => {
    var iF = logicSrc.indexOf('function fireChildTitle');
    var fBlock = logicSrc.slice(iF, logicSrc.indexOf('function fireMemorial', iF));
    assert.ok(/getRepeat\(item\)/.test(fBlock), 'повтор плана не читается в диспетчере');
    assert.ok(/nextPlanDate\(pd, rp, toInt\(nowMs, Date\.now\(\)\)\)/.test(fBlock),
      'следующая дата не считается в диспетчере');
    assert.ok(/repeatLabel\(rp\)/.test(fBlock), 'период повтора не передаётся в заголовок');
    var iP = logicSrc.indexOf('function planChildTitle');
    var pBlock = logicSrc.slice(iP, logicSrc.indexOf('function planDateKey', iP));
    assert.ok(/suffix \+= ', ' \+ rt \+ ', ' \+ nt/.test(pBlock),
      'в скобках нет пары «период, следующая дата»');
  });
  it('рамка ошибки формы плана — на незаполненном поле (v199)', () => {
    assert.ok(/titleMissing/.test(appSrc), 'выбор виновного поля не по пустому названию');
    assert.ok(/titleMissing \? \(ti2 \|\| di2\) : \(di2 \|\| ti2\)/.test(appSrc),
      'пустое название при заполненной дате красит дату, а не название');
    assert.ok(html.includes('#planInput.err'), 'у названия плана нет красной рамки');
    assert.ok(/on\('planInput', 'input'[\s\S]{0,300}classList\.remove\('err'\)/.test(appSrc),
      'ошибка на названии не гасится при вводе');
    assert.ok(/classList\.remove\('err'\)[\s\S]{0,80}classList\.remove\('err'\)[\s\S]{0,200}classList\.add\('err'\)/.test(appSrc),
      'перед подсветкой не снимаются обе рамки (старая горит)');
  });
  it('правка/удаление планов — те же точки, без своих удалялок', () => {
    assert.ok(!appSrc.includes('askDeletePlan') && !appSrc.includes('deletePlanTask'),
      'удаление плана дублирует askDeleteTask');
    assert.ok(rendSrc.includes("opts.src === 'plan'"), 'нет параметра источника в makeLine');
    assert.ok(rendSrc.includes('C.wireLineInput(div, inp, taskId, indent, src)'),
      'источник не едет в проводку ввода');
    assert.ok(/src === 'plan'[\s\S]{0,400}commitLine\(taskId, inp\.value/.test(appSrc),
      'Enter в плане не только сохраняет (рождает строки без даты)');
  });
  it('строка плана: метка даты отдельным чипом, индикатор сработавшей', () => {
    assert.ok(rendSrc.includes('planchip'), 'нет метки даты плана');
    assert.ok(!/src === 'plan'[\s\S]{0,600}durchip/.test(rendSrc),
      'план рисует длительность вместо даты');
    assert.ok(rendSrc.includes('planChipText'), 'текст метки не из логики');
    assert.ok(rendSrc.includes("classList.add('fired')"), 'нет индикатора сработавшей');
    assert.ok(rendSrc.includes('function renderPlanLines'), 'нет отрисовки строк плана');
    assert.ok(rendSrc.includes('C.planTasks()'), 'строки плана не из planTasks');
    assert.ok(html.includes('.planchip'), 'нет стилей метки даты');
    assert.ok(appSrc.includes('function planTasks'), 'нет порядка планов в app.js');
    assert.ok(logicSrc.includes('planChipText: planChipText'), 'planChipText не в api');
  });
  it('планы: сортировка по сроку, выполненные внизу, без ⠿ (v212)', () => {
    assert.ok(/function planDateKey/.test(appSrc), 'нет ключа сортировки плана по сроку');
    assert.ok(/active\.sort\(function \(a, b\) \{[^}]*planDateKey\(a\)/.test(appSrc),
      'активные планы не сортируются по дате срока');
    assert.ok(/return active\.concat\(done\)/.test(appSrc), 'выполненные не уходят вниз');
    assert.ok(/function doneSepEl/.test(rendSrc) && rendSrc.includes("'Выполнено · ' + count"),
      'нет общего разделителя выполненных');
    assert.ok(/doneSepEl\(done\.length, collapsed\)/.test(rendSrc),
      'живой список не через общий разделитель');
    var iR = rendSrc.indexOf('function renderPlanLines');
    var rBlock = rendSrc.slice(iR, rendSrc.indexOf('/* Шапка над клавиатурой', iR));
    assert.ok(rBlock.includes('doneSepEl(') && rBlock.includes('C.isDoneHidden()'),
      'на странице плана нет секции выполненных с разделителем');
    assert.ok(rBlock.includes("src: 'plan'") && rBlock.includes('planRow('),
      'строки плана не через общий planRow');
    assert.ok(/if \(src !== 'plan'\) \{\s*grip = makeGrip/.test(rendSrc),
      'у планов всё ещё строится grip (таскать нечего)');
    assert.ok(rendSrc.includes('if (grip) C.wireLineDrag(div, grip, inp)'),
      'drag не привязан к наличию grip (план без ⠿)');
  });
  it('планы: сработавший показан выполненным — вниз и с зачёркиванием (v214)', () => {
    /* Одна метрика на всё: разбиение секций, зачёркивание строки,
     * направление переключения. Иначе «↩ Не выполнено» помечал бы
     * сработавший план выполненным, а кнопка на нём была бы мёртвой. */
    assert.ok(/function planDoneShown\(t\)[\s\S]{0,200}t\.status === 'done' \|\| toInt\(t\.planFired/.test(logicSrc),
      'нет метрики planDoneShown');
    assert.ok(logicSrc.includes('planDoneShown: planDoneShown'), 'planDoneShown не в api');
    assert.ok(/L\.planDoneShown\(t\)[\s\S]{0,80}done\.push\(t\)/.test(appSrc),
      'planTasks всё ещё разбивает по status === done');
    assert.ok(/L\.planDoneShown\(plans\[i\]\)[\s\S]{0,80}done\.push\(plans\[i\]\)/.test(rendSrc),
      'renderPlanLines разбивает по status');
    assert.ok(/doneShown: L\.planDoneShown\(t\)/.test(rendSrc),
      'строка плана не зачёркивается по planDoneShown');
    assert.ok(/L\.isPlanned\(task\) \? !L\.planDoneShown\(task\) : task\.status !== 'done'/.test(gestSrc),
      'направление переключения не по planDoneShown');
    assert.ok(/if \(planned && toInt\(task\.planFired, 0\) !== 0\)[\s\S]{0,200}return task;/.test(logicSrc),
      'reopenTask не перевооружает сработавший план (кнопка ↩ мёртвая)');
  });
  it('маска даты плана — общие fmtExpDigits/expCaret, не копипаста', () => {
    assert.ok(settingsSrc.includes('fmtExpDigits: fmtExpDigits') &&
      settingsSrc.includes('expCaret: expCaret'), 'маска не вынесена в общий доступ');
    assert.ok(appSrc.includes('EBSettings.fmtExpDigits') &&
      appSrc.includes('EBSettings.expCaret'), 'поле даты не переиспользует маску');
    assert.ok(appSrc.includes("on('planDateInput', 'input'"), 'маска не подписана на ввод');
    assert.ok(html.includes('id="planDateInput"') &&
      /id="planDateInput"[^>]*inputmode="numeric"/.test(html), 'нет цифровой клавиатуры у даты');
  });
  it('бейдж дня недели в поле даты: форма и модалка, только верная дата (v221)', () => {
    /* Разметка: поле завёрнуто (input детей не умеет держать), бейджи в
     * форме и в модалке смены даты. */
    assert.ok(/id="planDateWrap"[\s\S]{0,300}id="planDateWd"/.test(html) &&
      html.indexOf('id="planDateWd"') > html.indexOf('id="planDateInput"'),
      'нет бейджа дня недели в форме даты');
    assert.ok(/id="modalInputWrap"[\s\S]{0,300}id="modalDateWd"/.test(html),
      'нет бейджа дня недели в модалке даты');
    assert.ok(/class="wdbadge"[^>]*aria-hidden="true"/.test(html),
      'бейдж без aria-hidden (скринридер прочитает мусор)');
    /* День недели — из логики (гейт normPlanDate: неполная/битая → ''). */
    assert.ok(logicSrc.includes('function weekdayName(dateStr)') &&
      logicSrc.includes('weekdayName: weekdayName'), 'нет weekdayName в логике');
    assert.ok(/weekdayName\(inp\.value\)/.test(appSrc), 'бейдж не читает weekdayName');
    /* Обновление: ввод (форма и модалка через одну маску), Backspace. */
    assert.ok(/function setWdBadge\(inp\)/.test(appSrc) &&
      /function hideWdBadge\(inp\)/.test(appSrc), 'нет set/hide бейджа');
    assert.ok(/function planDateMaskInput\(inp\)[\s\S]{0,400}setWdBadge\(inp\)/.test(appSrc),
      'ввод не обновляет бейдж');
    assert.ok(/fmtExpDigits\(digits[\s\S]{0,200}setWdBadge\(inp\)/.test(appSrc),
      'Backspace не обновляет бейдж');
    /* Открытие модалки — бейдж по текущей дате, закрытие — гасит. */
    assert.ok(/setWdBadge\(input\)/.test(appSrc), 'модалка не показывает бейдж на старте');
    assert.ok(/hideWdBadge\(input\)/.test(appSrc), 'закрытие модалки не гасит бейдж');
    assert.ok(/hideWdBadge\(di\)/.test(appSrc), 'после создания плана бейдж не гаснет');
    /* Тап идут в поле, цифры не уезжают под бейдж. */
    assert.ok(/\.wdbadge\s*\{[\s\S]{0,600}pointer-events: none/.test(html),
      'бейдж перехватывает тапы');
    assert.ok(/#planDateInput\.has-wd,\s*#modalInput\.has-wd\s*\{\s*padding-right/.test(html),
      'нет отступа поля под бейдж');
  });
  it('жесты на плане — те же функции, коробка своя, план выполняется одиночкой', () => {
    assert.ok(gestSrc.includes('planLines'), 'жесты не знают коробку плана');
    assert.ok(gestSrc.includes('function boxOf'), 'нет выбора коробки по строке');
    assert.ok(gestSrc.includes('C.planTasks()'), 'перестановка плана не в своём порядке');
    assert.ok(appSrc.includes('planTasks: planTasks'), 'план-порядок не отдан модулям');
    assert.ok(/L\.isPlanned\(pt0\)[\s\S]{0,300}L\.completeTask\(state\.tasks/.test(appSrc),
      'выполнение плана идёт веткой по чужому списку');
    assert.ok(!/getElementById\('plan[A-Za-z]+'\)\.addEventListener/.test(appSrc),
      'прямая подписка плана без on()');
    assert.ok(!/(^|[^A-Za-z_$.])prompt\s*\(/.test(appSrc) &&
      !/(^|[^A-Za-z_$])confirm\s*\(/.test(appSrc), 'системные диалоги в коде плана');
  });

  /* --- ФАЗА 2 (v204): срабатывание, дочка, уведомление, целевая --- */

  it('шедулер срабатывания: boot/будильники триггеров + откладывание до спокойного', () => {
    assert.ok(/function checkPlanFires\(\)/.test(appSrc), 'нет checkPlanFires');
    assert.ok(/function schedulePlanCheck\(ms\)/.test(appSrc), 'нет schedulePlanCheck');
    /* Будильники — территория триггеров (граница модуля). */
    assert.ok(/planCheck: function \(\) \{ schedulePlanCheck\(0\); \}/.test(appSrc),
      'триггерам не отдан будильник планов');
    assert.ok(/if \(planCheck\) planCheck\(\);\s*var now = Date\.now\(\);/.test(trigSrc),
      'возврат на вкладку не будит проверку');
    assert.ok(/addEventListener\('online'[\s\S]{0,120}planCheck\(\)/.test(trigSrc),
      'появление сети не будит проверку');
    assert.ok(/if \(planCheck\) planCheck\(\);\s*if \(!document\.hidden/.test(trigSrc),
      'тик 60 сек не будит проверку');
    assert.ok(!appSrc.includes('visibilitychange') && !appSrc.includes('pageshow') &&
      !appSrc.includes('60000'),
      'будильники сработали обратно в app.js (граница модуля нарушена)');
    assert.ok(/schedulePlanCheck\(600\)/.test(appSrc),
      'правки не будят проверку (save)');
    assert.ok(/onReady\(\);[\s\S]{0,200}schedulePlanCheck\(0\)/.test(appSrc),
      'boot не запускает первый проход (догон)');
    assert.ok(/if \(!planQuiet\(\)\) \{ schedulePlanCheck\(400\); return; \}/.test(appSrc),
      'нет откладывания до спокойного состояния');
    assert.ok(/function planQuiet\(\)[\s\S]{0,300}isDragActive\(\)/.test(appSrc),
      'посреди жеста не откладываемся');
    assert.ok(/planQuiet[\s\S]{0,300}modalBack/.test(appSrc),
      'посреди модалки не откладываемся');
  });

  it('детект внутри mutate, дочка последней, планFired, разворот цели', () => {
    var iM = appSrc.indexOf('mutate(function () {\n      var q = planFireRead();');
    assert.ok(iM !== -1, 'детект не внутри mutate (pull подменит цель/дату)');
    var mBlock = appSrc.slice(iM, appSrc.indexOf('lastAction', iM));
    assert.ok(/planBranchLastId\(target\.id\)/.test(mBlock), 'дочка не последняя в ветке');
    assert.ok(/insertTaskAfter\(prevId, title, L\.planChildIndent\(tInd\)/.test(mBlock),
      'посадка дочки не через insertTaskAfter');
    assert.ok(/L\.fireChildTitle\(item, now\)/.test(mBlock),
      'заголовок дочки не через диспетчер fireChildTitle');
    assert.ok(/L\.planChildIndent\(tInd\)/.test(mBlock), 'отступ дочки не min(indent+1, 8)');
    /* Огонь v213: повтор гасит nextPlanDate (сдвиг/перевооружение), без
     * повтора — до ручной перестановки; метки ts ставятся после. */
    assert.ok(/var rp = L\.getRepeat\(p\)/.test(mBlock), 'повтор не читается при огне');
    assert.ok(/var np = L\.nextPlanDate\(p\.planDate, rp, now\);[\s\S]{0,200}p\.planDate = np;[\s\S]{0,80}p\.planFired = 0;/.test(mBlock),
      'повтор не перевооружается (nextPlanDate)');
    assert.ok(/else \{\s*p\.planFired = now;\s*\}/.test(mBlock),
      'план без повтора не гасится до ручной перестановки');
    assert.ok(/p\.planFired = now;[\s\S]{0,200}p\.ts = now;\s*p\.updatedAt = now;/.test(mBlock),
      'метки ts не после огня');
    /* T-ANNIV-05 (FR-111): памятная дата в ТОМ ЖЕ mutate — дочка и
     * огонь одной мутацией, ↩ снимает оба. lastFired обновляется
     * (L.fireMemorial), не обнуляется. */
    assert.ok(/L\.fireMemorial\(mrec, now\)/.test(mBlock),
      'огонь памятной даты не в этой же мутации');
    assert.ok(/if \(mrec\)/.test(mBlock) && /mrec \? mrec\.id : item\.id/.test(mBlock),
      'события не различаются по типу (план/дата) в гейте');
    assert.ok(!/lastFired = 0/.test(mBlock), 'lastFired обнуляется при огне');
    assert.ok(/collapsed\[target\.id\]/.test(mBlock), 'свёрнутая цель не разворачивается');
    assert.ok(/expandForAnchor\(target\.id, tInd\)/.test(mBlock), 'предки цели не разворачиваются');
    assert.ok(/if \(!pre\) return;/.test(appSrc), 'нет раннего выхода без ждущих');
    assert.ok(/if \(!pre\.targetOk\) \{ planEdgeGate\(pre\); return; \}/.test(appSrc),
      'без рабочей цели идём в mutate вхолостую (писал бы state каждый тик)');
    var pre = appSrc.slice(appSrc.indexOf('function planFireRead'), appSrc.indexOf('function planBranchLastId'));
    assert.ok(/target\.status !== 'done'/.test(pre) && /L\.isPlanned\(target\)/.test(pre),
      'битая цель (выполнена/плановая) не задерживает проверку');
    assert.ok(/dueAll\(state\.tasks, state\.memorials, state\.settings/.test(pre),
      'порог/события не из state (dueAll: планы + memorials)');
    assert.ok(/if \(!L\.fireChildTitle\(item, now\)\) continue;/.test(pre),
      'событие без имени не выкинуто из ждущих — вечная петля проверка→безрезультатная мутация→save');
  });

  it('уведомление: одна кнопка «Закрыть», гейт на событие, список экранирован', () => {
    assert.ok(/function askPlanNotify\(titles\)/.test(appSrc), 'нет askPlanNotify');
    assert.ok(/ok\.textContent = 'Закрыть';/.test(appSrc), 'кнопка не «Закрыть»');
    /* FR-111: общий заголовок (планы + памятные даты), смешанный список. */
    assert.ok(/var html = 'Сработали планы и памятные даты:<br>';[\s\S]{0,500}text\.innerHTML = html;/.test(appSrc),
      'заголовок окна не общий (FR-111) или список не собирается в одну модалку');
    assert.ok(/\.replace\(\/&\/g, '&amp;'\)/.test(appSrc),
      'тексты дочек не экранируются перед innerHTML');
    assert.ok(/planGateKey/.test(appSrc), 'нет гейта');
    assert.ok(/firedIds\.slice\(\)\.sort\(\)/.test(appSrc),
      'ключ гейта не из отсортированных id');
    assert.ok(/planGateKey = '';\s*save\(\);/.test(appSrc),
      'смена целевой не сбрасывает гейт');
    assert.ok(/ok\.textContent = 'OK';/.test(appSrc),
      '«Закрыть» не возвращается в «OK» под askText/askConfirm');
  });

  it('целевая: селект живых, локальное хранение, повторный проход', () => {
    assert.ok(/function renderPlanTarget\(\)/.test(appSrc), 'нет renderPlanTarget');
    assert.ok(/state\.settings\.planTargetId = v;/.test(appSrc),
      'выбор не пишет planTargetId');
    assert.ok(/on\('planTargetSel', 'change'/.test(appSrc),
      'селект не подписан через on()');
    assert.ok(appSrc.includes("lastAction = 'целевая планов изменена'"),
      'нет отметки в строке статуса');
    var iCh = appSrc.indexOf("on('planTargetSel', 'change'");
    var chBlock = appSrc.slice(iCh, appSrc.indexOf('});', iCh));
    assert.ok(/schedulePlanCheck\(0\)/.test(chBlock),
      'после назначения цели нет повторного прохода ждущих');
    assert.ok(!/planTargetId/.test(syncSrc),
      'planTargetId не должен уезжать в синк');
    assert.ok(/textContent/.test(appSrc.slice(appSrc.indexOf('function renderPlanTarget'),
      appSrc.indexOf('function wire()'))),
      'заголовки задач кладутся в innerHTML селекта');
  });

  it('настройки планов в модалке по ⚙ (v207): строки убраны с основного вида', () => {
    var iSet = html.indexOf('id="planSetBox"');
    var iModal = html.indexOf('id="modalBox"');
    var iOk = html.indexOf('id="modalOk"');
    var iRow = html.indexOf('id="planTargetRow"');
    var iHour = html.indexOf('id="planHourRow"');
    var iScroll = html.indexOf('id="planScroll"');
    var iLines = html.indexOf('id="planLines"');
    assert.ok(iSet !== -1, 'нет контейнера настроек #planSetBox');
    assert.ok(iModal < iSet && iSet < iOk, 'planSetBox не внутри модалки (между modalBox и modalOk)');
    assert.ok(iSet < iRow && iRow < iHour && iHour < iOk,
      'строки целевой/часа не внутри контейнера настроек или не в порядке');
    assert.ok(!(iRow > iScroll && iRow < iLines) && !(iHour > iScroll && iHour < iLines),
      'строки остались в основном виде страницы (надо убрать в настройки)');
    assert.ok(/<label for="planTargetSel">Целевая: <\/label>/.test(html) ||
      /<label for="planTargetSel">Целевая:<\/label>/.test(html), 'нет подписи строки');
    assert.ok(/#planTargetRow \{[^}]*display: flex/.test(html) &&
      /#planHourRow \{[^}]*display: flex/.test(html), 'строки настроек не flex');
    assert.ok(/#planSetBox \{ display: none/.test(html), 'контейнер не спрятан по умолчанию');
    assert.ok(appSrc.includes("on('planSetBtn', 'click'"), 'кнопка ⚙ не подписана через on()');
    assert.ok(appSrc.includes('function askPlanSettings') &&
      appSrc.includes('function closePlanSettings'), 'нет открытия/закрытия настроек');
    assert.ok(appSrc.includes("'Настройки планирования'") && appSrc.includes("'Закрыть'"),
      'нет заголовка/кнопки окна настроек');
    var iS = appSrc.indexOf('function askPlanSettings');
    var sBlock = appSrc.slice(iS, appSrc.indexOf('function closePlanSettings', iS));
    assert.ok(/box\.style\.display = 'block'/.test(sBlock), 'контейнер не показывается');
    var iC = appSrc.indexOf('function closePlanSettings');
    var cBlock = appSrc.slice(iC, appSrc.indexOf('/* Опции цели', iC));
    assert.ok(/box\.style\.display = 'none'/.test(cBlock), 'контейнер не скрывается');
    assert.ok(/schedulePlanCheck\(0\)/.test(cBlock),
      'закрытие не будит проверку (модалка глушила planQuiet)');
    var iF = appSrc.indexOf('function focusPlanTarget');
    var fBlock = appSrc.slice(iF, appSrc.indexOf('function askPlanTargetMissing', iF));
    assert.ok(/askPlanSettings\(\)/.test(fBlock),
      '«в настройку целевой» не открывает окно настроек (селект спрятан)');
  });

  it('час срабатывания: поле, нормализация, локально, проход (фаза 3, FR-97, v206)', () => {
    assert.ok(/id="planHourInput"[^>]*inputmode="numeric"/.test(html) &&
      /id="planHourInput"[^>]*maxlength="2"/.test(html),
      'нет цифровой клавиатуры/лимита у поля часа');
    assert.ok(appSrc.includes("on('planHourInput', 'change'"), 'поле часа не подписано через on()');
    var iH = appSrc.indexOf("on('planHourInput', 'change'");
    var hBlock = appSrc.slice(iH, appSrc.indexOf('});', iH));
    assert.ok(/L\.normFireHour\(hi\.value\)/.test(hBlock), 'час не нормализуется через normFireHour');
    assert.ok(/state\.settings\.planFireHour = nv;/.test(hBlock), 'час не пишется в settings');
    assert.ok(hBlock.includes("lastAction = 'час срабатывания изменён'"), 'нет отметки в статусе');
    assert.ok(/schedulePlanCheck\(0\)/.test(hBlock),
      'после смены часа нет немедленного прохода ждущих (порог сместился)');
    assert.ok(/function renderPlanTarget\(\)[\s\S]*planHourInput/.test(appSrc),
      'значение часа не отрисовывается из настроек');
    assert.ok(!syncSrc.includes('planFireHour'), 'час уехал в payload синка (настройка локальная)');
  });

  it('краевые целевой: недоступна/выполнена — окна и повторный проход (фаза 3, FR-99, v206)', () => {
    assert.ok(appSrc.includes('function planEdgeGate') &&
      appSrc.includes('function askPlanTargetMissing') &&
      appSrc.includes('function askPlanTargetDone'),
      'нет краевых обработчиков целевой');
    assert.ok(/var key = 'edge:' \+ kind;/.test(appSrc), 'нет ключа гейта edge:');
    assert.ok(/if \(!pre\.targetOk\) \{ planEdgeGate\(pre\); return; \}/.test(appSrc),
      'битая цель не ведёт в edgeGate (молча ждёт без окна)');
    assert.ok(appSrc.includes("'Выбрать целевую'"), 'нет кнопки «в настройку целевой»');
    assert.ok(appSrc.includes("'Выбрать новую'") && appSrc.includes("'Восстановить'"),
      'у выполненной цели нет вопроса (новая/восстановить)');
    assert.ok(/L\.clarifyTask\(state\.tasks, tid, \{ status: 'todo' \}\)/.test(appSrc),
      'восстановление не через clarifyTask статусом todo');
    assert.ok(/function focusPlanTarget\(\)[\s\S]{0,300}openPlanPage\(\)/.test(appSrc),
      'кнопка выбора не уводит на страницу плана в селект');
    var iM = appSrc.indexOf('function askPlanTargetMissing');
    assert.ok(/schedulePlanCheck\(0\)/.test(appSrc.slice(iM, appSrc.indexOf('function askPlanTargetDone', iM))),
      'закрытие окна не будит повторный проход ждущих');
  });

  it('диагностика планирования: цель, счётчики, последнее срабатывание (фаза 3, FR-101, v206)', () => {
    assert.ok(diagSrc.includes("'Планирование: цель '"), 'нет строки планирования');
    assert.ok(diagSrc.includes("'Последнее срабатывание: '"), 'нет строки последнего срабатывания');
    var iP = diagSrc.indexOf("'Планирование: цель '");
    var iA = diagSrc.indexOf("'Последнее действие: '");
    var iC = diagSrc.indexOf("'Постоянная копия: '");
    assert.ok(iC !== -1 && iC < iP && iP < iA,
      'строки планирования не между «Постоянная копия» и «Последнее действие» (FR-53)');
    /* v249: цикл счётчиков переехал наверх (строка «Задач») — проверяем
     * по тем же isPlanned/planFired, но на новых именах arr[ti]. */
    assert.ok(/C\.L\.isPlanned\(arr\[ti\]\)/.test(diagSrc) && /arr\[ti\]\.planFired/.test(diagSrc),
      'счётчики не по планам/planFired');
  });
});

describe('T-ANNIV-01: memorials в состоянии и синке (FR-107)', () => {
  const integritySrc = fs.readFileSync(path.join(root, 'src/integrity.js'), 'utf8');

  it('синк: файл { updatedAt, tasks, memorials }, пустота по обоим', () => {
    assert.ok(syncSrc.includes('updatedAt, tasks,\n * memorials'),
      'заголовок sync.js не описывает memorials');
    /* 404-ветка: обе пустоты. */
    assert.ok(syncSrc.includes('L.isTasksEmpty(state.tasks) && L.isMemorialsEmpty(localMems)'),
      '404-ветка не считает пустоту по memorials');
    /* Обе точки PUT пишут оба массива: 404-ветка и attempt (payload). */
    assert.ok(syncSrc.includes('tasks: state.tasks, memorials: localMems'),
      '404-PUT не пишет memorials');
    assert.ok(/tasks: mergedTasks,\s*memorials: mergedMems/.test(syncSrc),
      'attempt-PUT не пишет memorials');
    assert.ok(syncSrc.includes('putRemote(repo, token, payload, remote.sha)'),
      'attempt не публикует payload');
    /* localChanged/remoteChanged по обоим массивам. */
    assert.ok(syncSrc.includes('!L.tasksEqual(mergedTasks, state.tasks) ||\n        !L.memorialsEqual(mergedMems, localMems)') ||
      syncSrc.includes('!L.memorialsEqual(mergedMems, localMems)'),
      'localChanged не смотрит memorials');
    assert.ok(syncSrc.includes('!L.memorialsEqual(mergedMems, remoteMems)'),
      'remoteChanged не смотрит memorials');
    /* Remote без ключа — не команда удалять. */
    assert.ok(syncSrc.includes('var remoteMems = L.normalizeMemorials(remoteState.memorials)'),
      'remote без ключа memorials не нормализуется');
    /* Целостность: оба массива снимков. */
    assert.ok(syncSrc.includes('_remoteMemorials = remoteMems') &&
      syncSrc.includes('_localBeforeMemorials = localBeforeMems'),
      'attempt не отдаёт memorials-снимки');
    /* mergeDecision из пути синка не вызывается (FR-65) — в комментарии
     * упоминание есть, вызова нет. */
    assert.ok(!/mergeDecision\s*\(/.test(syncSrc),
      'sync.js вызывает mergeDecision — нарушение FR-65');
  });

  it('store: defaultState, sanitize и pinWrite с memorials', () => {
    assert.ok(/defaultState[\s\S]{0,300}memorials: \[\]/.test(storeSrc),
      'defaultState без memorials');
    assert.ok(storeSrc.includes('state.memorials = window.EBLogic.normalizeMemorials(state.memorials)'),
      'sanitize не нормализует memorials');
    assert.ok(/function pinWrite[\s\S]{0,500}memorials:/.test(storeSrc),
      'pinWrite не пишет memorials');
    /* Скользящая копия — целое состояние (backupWrite(lastPersisted)). */
    assert.ok(storeSrc.includes('backupWrite(lastPersisted)'),
      'скользящая копия пишет не состояние целиком');
  });

  it('история: слепок {tasks, memorials}, старый массив принимается', () => {
    assert.ok(historySrc.includes('memorials: Array.isArray(state.memorials)'),
      'snapTasks не несёт memorials');
    /* v279: отдельное поле memorials из snapFull убрано — оно дублировало
     * массив внутри tasks; старые слепки читаются запасной веткой. */
    assert.ok(!historySrc.includes('memorials: memsJson') &&
      historySrc.includes('typeof s.memorials'),
      'snapFull всё ещё дублирует memorials или убрана старая ветка чтения');
    /* applySnapshotInner: объект-слепок и старый массив (FR-107/D4). */
    assert.ok(historySrc.includes('Array.isArray(parsed)'),
      'applySnapshot не принимает старый слепок-массив');
    assert.ok(historySrc.includes("snapTasks() !== tasksJson"),
      'гейт applySnapshot без сравнения слепка');
    assert.ok(historySrc.includes('restoreMemorialsWithTombstones('),
      'откат ↩ не применяет memorials');
    assert.ok(historySrc.includes('state.memorials, mems, now, true'),
      'откат ↩ без bumpTs — синк откатит могилы');
    /* Массив-слепок: memorials не трогаем (иначе всё в могилу). */
    assert.ok(historySrc.includes('старый слепок-массив: memorials не трогаем'),
      'нет ветки старого слепка без memorials');
    /* Правка только memorials не должна переписывать ts задач. */
    assert.ok(historySrc.includes('tasksDiffer') && historySrc.includes('memsDiffer'),
      'applySnapshot не разделяет отличия по массивам');
  });

  it('integrity: tasksNow отдаёт оба массива, endSync — memorials-снимки', () => {
    assert.ok(integritySrc.includes('memorials: st.memorials'),
      'tasksNow не отдаёт memorials');
    assert.ok(integritySrc.includes('LB.integritySnapshot(arr.tasks, arr.memorials)'),
      'begin/end снимают только tasks');
    assert.ok(integritySrc.includes('res._remoteMemorials, res._localBeforeMemorials'),
      'endSync не передаёт memorials-снимки');
    assert.ok(logicSrc.includes('integrityStatusOf: integrityStatusOf'),
      'integrityStatusOf не экспортирован');
    assert.ok(logicSrc.includes("operation === 'memorial-create'"),
      'нет op memorial-* в integrityCheck');
    assert.ok(logicSrc.includes("'памятная дата'") || logicSrc.includes('памятная дата'),
      'нет русской метки «памятная дата»');
  });

  it('модель: экспорт нормализации/merge/восстановления memorials', () => {
    for (const n of ['normMemorial', 'normalizeMemorials', 'cloneMemorial',
      'createMemorial', 'mergeMemorials', 'memorialsEqual', 'isMemorialsEmpty',
      'restoreMemorialsWithTombstones', 'memorialStatusOf']) {
      assert.ok(logicSrc.includes(n + ': ' + n), 'нет экспорта ' + n);
    }
    /* Ключи whitelist задач не плодим — memorials живут вне tasks:
     * в теле normalizeTask (до normalizeTasks) нет полей памятной даты. */
    const ntBody = logicSrc.slice(logicSrc.indexOf('function normalizeTask(t)'),
      logicSrc.indexOf('function normalizeTasks'));
    assert.ok(ntBody && !/lastName|birthDate|giftDays|lastFired/.test(ntBody),
      'поля памятной даты протащились в normalizeTask');
  });

  it('NG-18: механики гейта «обновите все устройства» в коде нет', () => {
    const files = [appSrc, storeSrc, syncSrc, historySrc, integritySrc,
      settingsSrc, html];
    for (const src of files) {
      assert.ok(!/обновите все устройства/i.test(src) &&
        !/обнови[те] все устройства/i.test(src),
        'строка гейта «обновите все устройства» в коде/UI');
    }
    assert.ok(!/syncGate|versionGate|gateAllDevices/.test(appSrc + storeSrc + syncSrc),
      'нет авто-проверки версий устройств');
  });
});

describe('T-ANNIV-01: чтение слепков истории (FR-107/D4, рантайм)', () => {
  const H = require('../src/history.js');
  const L = require('../src/logic.js');

  function makeC(tasks, memorials) {
    const state = { tasks: tasks, memorials: memorials, updatedAt: 1, settings: {} };
    return {
      state,
      ctx: {
        L: L,
        getState: () => state,
        save: () => {},
        render: () => {},
        getCollapsed: () => ({}),
        setViewState: () => {},
        isDoneHidden: () => false,
        focusAfterHistory: () => {},
        on: () => {}
      }
    };
  }

  it('↩ возвращает ОБА массива (слепок {tasks, memorials})', () => {
    const savedDoc = global.document;
    global.document = { getElementById: () => null };
    try {
      const arr = L.blankTasks();
      L.createTask(arr, 'Одна', 100, { id: 't1' });
      L.createTask(arr, 'Два', 100, { id: 't2' });
      const mems = [];
      L.createMemorial(mems, { id: 'm1', lastName: 'Иванов', firstName: 'Иван' }, 100);
      const { ctx, state } = makeC(L.normalizeTasks(arr), L.normalizeMemorials(mems));
      H.init(ctx);
      /* Шаг: состояние ДО правки. */
      H.pushUndo(H.snapFull());
      /* Правка: задача ушла, памятная дата добавлена. */
      state.tasks = state.tasks.filter((t) => t.id !== 't2');
      L.createMemorial(state.memorials, { id: 'm2', lastName: 'Пётр', firstName: 'Пётр' }, 200);
      state.updatedAt = 200;
      H.doUndo();
      assert.equal(state.tasks.length, 2, 'задача восстановлена');
      assert.ok(state.tasks.some((t) => t.id === 't2'));
      const m1 = state.memorials.filter((m) => m.id === 'm1')[0];
      const m2 = state.memorials.filter((m) => m.id === 'm2')[0];
      assert.ok(m1 && !m1.deleted, 'запись из слепка вернулась живой');
      assert.ok(m2 && m2.deleted, 'созданная после слепка — tombstone (как у задач)');
      assert.ok(m1.ts >= 200, 'bumpTs: свежая метка, иначе синк откатит ↩');
    } finally {
      global.document = savedDoc;
    }
  });

  it('старый слепок-массив: tasks читаются, memorials не трогаются', () => {
    const savedDoc = global.document;
    global.document = { getElementById: () => null };
    try {
      const arr = L.blankTasks();
      L.createTask(arr, 'Одна', 100, { id: 't1' });
      const mems = [];
      L.createMemorial(mems, { id: 'm1', lastName: 'Иванов', firstName: 'Иван' }, 100);
      const { ctx, state } = makeC(L.normalizeTasks(arr), L.normalizeMemorials(mems));
      H.init(ctx);
      /* Слепок ДО версии FR-107: чистый массив задач, без memorials. */
      H.pushUndo({ tasks: JSON.stringify(state.tasks) });
      /* Правка обеих сторон. */
      state.tasks = [];
      L.createMemorial(state.memorials, { id: 'm2', lastName: 'Пётр', firstName: 'Пётр' }, 200);
      H.doUndo();
      assert.equal(state.tasks.length, 1, 'задачи вернулись из старого слепка');
      assert.equal(state.tasks[0].id, 't1');
      /* memorials НЕ ушли в tombstone: старый слепок про них молчит. */
      assert.equal(state.memorials.length, 2, 'памятные даты не тронуты');
      assert.ok(state.memorials.every((m) => !m.deleted),
        '↩ по старому слепку не хоронит memorials');
    } finally {
      global.document = savedDoc;
    }
  });
});

describe('T-ANNIV-03a: каркас страницы памятных дат (FR-106, FR-113)', () => {
  it('🗑 удалена из шапки: кнопки и подписки нет; #clearDone и askClearDone живы', () => {
    assert.ok(!html.includes('id="deleteDoneBtn"'), 'кнопка deleteDoneBtn осталась в шапке');
    assert.ok(!appSrc.includes("on('deleteDoneBtn'"), 'подписка deleteDoneBtn осталась');
    assert.ok(html.includes('id="clearDone"'), 'пункт «Удалить выполненные» в ⚙ пропал');
    assert.ok(appSrc.includes('function askClearDone()'), 'askClearDone удалена');
    assert.ok(appSrc.includes("on('clearDone'"), 'подписка clearDone пропала');
    assert.ok(html.includes('id="planBtn"'), 'кнопка 📅 пропала');
  });

  it('кнопка 🗓 в шапке: id, класс, title/aria-label «Памятные даты», подписка через on()', () => {
    assert.ok(html.includes('🗓'), 'нет значка 🗓');
    assert.ok(/id="memorialBtn"[^>]*class="hbtn"/.test(html), '🗓 не в стиле шапки');
    assert.ok(/id="memorialBtn"[^>]*title="Памятные даты"/.test(html), 'нет title «Памятные даты»');
    assert.ok(/id="memorialBtn"[^>]*aria-label="Памятные даты"/.test(html), 'нет aria-label');
    var iH = html.indexOf('id="headActions"');
    var iM = html.indexOf('id="memorialBtn"');
    assert.ok(iH !== -1 && iM > iH && iM < html.indexOf('</header>'), '🗓 не в панели шапки');
    assert.ok(appSrc.includes("on('memorialBtn', 'click'"), 'открытие не подписано через on()');
  });

  it('экран #memorialPage: панель v278 (⚙ справа сверху, ряд 🔍 ↩ ↪ ＋ ←), без инлайн-форм', () => {
    assert.ok(html.includes('id="memorialPage"'), 'нет экрана памятных дат');
    assert.ok(html.includes('#memorialPage.open'), 'скрытие не классом .open');
    assert.ok(!/id="memorialPage"[^>]*style=/.test(html),
      'инлайн display:none бьёт класс (панель откроется невидимкой)');
    /* v278: ⚙ в верхнем ряду справа, ← в нижнем ряду справа (сразу под ⚙),
     * в ряду — 🔍 ↩ ↪ «＋ Памятная дата» ←; ⓘ отдельной кнопкой нет. */
    var topStart = html.indexOf('id="memorialHeadTop"');
    var top = html.slice(topStart, html.indexOf('</div>', topStart));
    assert.ok(top.indexOf('id="memorialSetBtn"') > top.indexOf('<h2>'),
      '⚙ памятных дат не в правом верхнем углу');
    var rowStart = html.indexOf('id="memorialHeadRow"');
    var row = html.slice(rowStart, html.indexOf('</div>', rowStart));
    var order = ['memorialSearchBtn', 'memorialUndoBtn', 'memorialRedoBtn', 'memorialAddBtn',
      'memorialBack'];
    var last = -1;
    for (const id of order) {
      var p = row.indexOf('id="' + id + '"');
      assert.ok(p !== -1, 'нет ' + id + ' в панели');
      assert.ok(p > last, id + ' не на своём месте в панели v278');
      last = p;
    }
    assert.ok(row.indexOf('id="memorialSetBtn"') === -1, '⚙ осталась в ряду кнопок');
    assert.ok(!/class="backfab"/.test(html) && !/\.backfab\s*\{/.test(html),
      'плавающая кнопка назад осталась в вёрстке');
    assert.ok(!row.includes('id="memorialDiagBtn"'), 'ⓘ остался в панели — должен быть в меню ⚙');
    assert.ok(row.includes('＋ Памятная дата'), 'нет кнопки «＋ Памятная дата»');
    /* Инлайн-полей нет: создание и правка — только модалкой (D7). */
    var pg = html.slice(html.indexOf('<div id="memorialPage">'), html.indexOf('<footer id="memorialStatus">'));
    assert.ok(!/<input|<textarea/.test(pg), 'на странице есть поля ввода (FR-106: только модалка)');
    /* Заглушка модалки подписана — кнопка не молчит зря (окно — 03b). */
    assert.ok(appSrc.includes('function openMemorialModal()') &&
      appSrc.includes("on('memorialAddBtn', 'click'"), '«＋ Памятная дата» не подписана');
    /* ⚙ (v258) — меню #memorialMenu, не модалка; целевая и диагностика — пункты. */
    assert.ok(appSrc.includes("on('memorialSetBtn', 'click'") &&
      /on\('memorialSetBtn'[\s\S]{0,200}memorialMenu/.test(appSrc),
      '⚙ не открывает меню #memorialMenu');
    assert.ok(html.includes('id="memorialMenu"') &&
      html.includes('id="memorialTargetBtn"') && html.includes('id="memorialDiagBtn"'),
      'нет меню с пунктами «Целевая»/«Диагностика»');
    assert.ok(appSrc.includes("on('memorialTargetBtn', 'click'") &&
      /on\('memorialTargetBtn'[\s\S]{0,200}askPlanSettings/.test(appSrc),
      '«Целевая» не открывает askPlanSettings');
    assert.ok(diagSrc.includes("on('memorialDiagBtn'"), '«Диагностика» не открывает диагностику');
  });

  it('v258: светофор #memorialSyncLight в верхнем ряду + setLight/тап', () => {
    assert.ok(html.includes('id="memorialSyncLight"'), 'нет #memorialSyncLight');
    var top = html.slice(html.indexOf('<div id="memorialHeadTop">'),
      html.indexOf('</div>', html.indexOf('<div id="memorialHeadTop">')));
    assert.ok(top.indexOf('id="memorialSyncLight"') > top.indexOf('<h2>'),
      'светофор не после заголовка');
    assert.ok(trigSrc.includes("el('memorialSyncLight')") &&
      trigSrc.includes("ctx.on('memorialSyncLight', 'click', function () { doSync(true); })"),
      'setLight/тап не обновляют светофор памятных дат');
  });

  it('структура: шапка вне скроллера, плашка под панелью, футер вне скроллера', () => {
    var iPage = html.indexOf('<div id="memorialPage">');
    var iHead = html.indexOf('id="memorialHead"');
    var iBar = html.indexOf('id="memorialClockBar"');
    var iScroll = html.indexOf('id="memorialScroll"');
    var iLines = html.indexOf('id="memorialLines"');
    var iPS = html.indexOf('id="memorialStatus"');
    var iMain = html.indexOf('<footer id="status">');
    assert.ok(iPage !== -1 && iHead > iPage && iBar > iHead && iBar < iScroll,
      'плашка не в шапке или после скроллера (поедет при прокрутке)');
    assert.ok(iScroll > iHead && iLines > iScroll && iPS > iLines && iPS < iMain,
      'скроллер/список/футер не в этом порядке');
    /* Плашка — последний ребёнок шапки (между панелью и скроллером). */
    var headSlice = html.slice(html.indexOf('<div id="memorialHead">'), html.indexOf('<div id="memorialScroll">'));
    assert.ok(headSlice.includes('id="memorialClockBar"'), 'плашка вне блока шапки');
    /* Футер — прямой ребёнок страницы после скроллера (вне его). */
    var open = '<div id="memorialLines"></div>';
    var iFt = html.lastIndexOf('<footer id="memorialStatus">');
    var seg = html.slice(html.indexOf(open) + open.length, iFt)
      .replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(iFt !== -1 && iFt < iMain &&
      (seg.match(/<\/div>/g) || []).length === 1 && !seg.includes('<footer'),
      'memorialStatus не прямой ребёнок memorialPage после memorialScroll');
    assert.ok(/<footer id="memorialStatus">[^<]+<\/footer>/.test(html),
      'memorialStatus пуст или не footer');
    /* Общий селектор footer обслуживает все три подвала. */
    assert.ok(/\n\s*footer \{[^}]*position: fixed/.test(html), 'нет общего стиля footer');
    assert.ok(!/#memorialStatus\s*\{/.test(html), 'memorialStatus переопределяет стиль footer');
  });

  it('навигация: pushState/popstate #memorial, ← через history.back', () => {
    assert.ok(appSrc.includes("pushState({ page: 'memorial' }, '', '#memorial')"),
      'открытие не через pushState #memorial');
    assert.ok(appSrc.includes('function showMemorialPage') &&
      appSrc.includes('function hideMemorialPage'), 'нет показа/скрытия страницы');
    assert.ok(appSrc.includes("on('memorialBack'"), '← не подписана через on()');
    assert.ok(/on\('memorialBack'[\s\S]{0,200}history\.back\(\)/.test(appSrc),
      '← не идёт через history.back()');
    assert.ok(appSrc.includes("if (pg === 'memorial') showMemorialPage();") &&
      appSrc.includes('else hideMemorialPage();'),
      'popstate не закрывает/открывает страницу по якорю #memorial');
    assert.ok(appSrc.includes('memScrollY'), 'скролл основного списка не пинится');
    /* Страницы не пересекаются: показ плана не оставляет памятные даты. */
    assert.ok(/pg === 'plan'\) showPlanPage\(\);[\s\S]{0,400}hideMemorialPage\(\)/.test(appSrc),
      'открытие плана не закрывает страницу памятных дат');
    /* v254: после .open — render(), иначе autosize меряет display:none
     * (scrollHeight = 0) и строки схлопываются после перезагрузки. */
    var iShowM = appSrc.indexOf('function showMemorialPage');
    var showMBlock = appSrc.slice(iShowM, appSrc.indexOf('function hideMemorialPage', iShowM));
    assert.ok(showMBlock.indexOf("classList.add('open')") !== -1 &&
      showMBlock.indexOf("classList.add('open')") < showMBlock.indexOf('render()'),
      'showMemorialPage: render() не после показа страницы');
    assert.ok(!/function showMemorialPage[\s\S]{0,400}renderStatus\(\);/.test(appSrc) ||
      /function showMemorialPage[\s\S]{0,400}render\(\);/.test(appSrc),
      'showMemorialPage остался только на renderStatus — строки не пересчитываются');
  });

  it('v256: ← закрывает с первого раза — replaceState вместо дубля pushState + сброс state при boot', () => {
    /* Перезагрузка на открытой странице сохраняет history.state, но boot
     * страницу не открывает: повторное открытие пушит дубль записи, и
     * ← попадает на старую {page:...} — popstate заново показывает
     * страницу («нужно до трёх нажатий назад»). Лечение А+В. */
    var iOpenM = appSrc.indexOf('function openMemorialPage');
    var iModal = appSrc.indexOf('/* --- Модалка записи памятной даты', iOpenM);
    var openMBlock = appSrc.slice(iOpenM, iModal > iOpenM ? iModal : iOpenM + 800);
    assert.ok(openMBlock.includes('replaceState') && openMBlock.includes('pushState'),
      'openMemorialPage: нет ветки replaceState/pushState');
    assert.ok(openMBlock.includes("st.page === 'memorial'") &&
      openMBlock.includes("location.hash === '#memorial'"),
      'openMemorialPage: не проверяет state и hash — запись не распознаётся как своя');
    var iOpenP = appSrc.indexOf('function openPlanPage');
    var openPBlock = appSrc.slice(iOpenP, iOpenM);
    assert.ok(openPBlock.includes('replaceState') && openPBlock.includes('pushState'),
      'openPlanPage: нет ветки replaceState/pushState');
    assert.ok(openPBlock.includes("st.page === 'plan'") &&
      openPBlock.includes("location.hash === '#plan'"),
      'openPlanPage: не проверяет state и hash — запись не распознаётся как своя');
    /* В: при boot сбрасывается history.state с page (hash остаётся —
     * open*Page поймёт запись своей и заменит, а не надует дубль). */
    var iBoot = appSrc.indexOf('function boot()');
    var bootBlock = appSrc.slice(iBoot, iBoot + 1600);
    assert.ok(bootBlock.includes('window.history.state') &&
      bootBlock.includes('replaceState(null'),
      'boot: history.state с page не сбрасывается через replaceState(null');
    /* pushState с якорями — прежние (для свежего открытия), регресс выше. */
    assert.ok(appSrc.includes("pushState({ page: 'plan' }, '', '#plan')") &&
      appSrc.includes("pushState({ page: 'memorial' }, '', '#memorial')"),
      'свежее открытие потеряло pushState');
  });

  it('v257: PTR — документ на верх при открытии, boot возвращает на страницу после reload', () => {
    /* Нативный pull-to-refresh (Chrome) цепляется от #planScroll/
     * #memorialScroll к документу: нужен document.scrollTop = 0 в момент
     * жеста. show*Page сохраняет позицию главного списка и садит
     * документ на верх; hide*Page возвращает (прежняя механика). */
    var iP = appSrc.indexOf('function showPlanPage');
    var iP2 = appSrc.indexOf('function hidePlanPage', iP);
    var blockP = appSrc.slice(iP, iP2 > iP ? iP2 : iP + 700);
    assert.ok(/scrollTo\(0,\s*0\)/.test(blockP),
      'showPlanPage: документ не на верх — PTR не сработает');
    assert.ok(/planScrollY\s*=\s*window\.pageYOffset/.test(blockP),
      'showPlanPage: позиция главного списка не сохранена до сброса');
    var iM = appSrc.indexOf('function showMemorialPage');
    var iM2 = appSrc.indexOf('function hideMemorialPage', iM);
    var blockM = appSrc.slice(iM, iM2 > iM ? iM2 : iM + 700);
    assert.ok(/scrollTo\(0,\s*0\)/.test(blockM),
      'showMemorialPage: документ не на верх — PTR не сработает');
    assert.ok(/memScrollY\s*=\s*window\.pageYOffset/.test(blockM),
      'showMemorialPage: позиция главного списка не сохранена до сброса');
    /* boot: страницу запоминаем ДО сброса state, открываем ПОСЛЕ
     * загрузки каталога (сброс на главный → быстрый возврат). */
    var iBoot = appSrc.indexOf('function boot()');
    var bootBlock = appSrc.slice(iBoot, appSrc.length);
    assert.ok(bootBlock.includes("restorePage = hs.page === 'plan' || hs.page === 'memorial'"),
      'boot: restorePage не запоминает страницу до сброса state');
    assert.ok(/restorePage === 'plan'\) openPlanPage\(\)/.test(bootBlock) &&
      /restorePage === 'memorial'\) openMemorialPage\(\)/.test(bootBlock),
      'boot: возврата на страницу после load() нет');
    /* Открытие идёт после render() главного списка — сброс виден, потом возврат. */
    var iRender = bootBlock.indexOf('render();');
    var iRestore = bootBlock.indexOf("restorePage === 'plan'");
    assert.ok(iRender > 0 && iRestore > iRender,
      'boot: restorePage раньше render() — главный список не отрисуется');
    /* open*Page после сброса state: hash наш → replaceState (без дубля). */
    assert.ok(bootBlock.includes('replaceState(null'), 'boot: state не сбрасывается');
  });

  it('плашка даты: общий CSS с #planClockBar, tickClock обновляет', () => {
    assert.ok(html.includes('#planClockBar, #memorialClockBar') ||
      html.includes('#memorialClockBar, #planClockBar'),
      'нет общего селектора плашек плана и памятных дат');
    assert.ok(appSrc.includes("el('memorialClockBar')"), 'tickClock не обновляет плашку');
  });

  it('футер FR-113: строка L.memStats в #memorialStatus, нули всегда', () => {
    assert.ok(logicSrc.includes('function memStats') && logicSrc.includes('memStats: memStats'),
      'memStats не в logic/экспорте');
    assert.ok(rendSrc.includes("var ms = el('memorialStatus')") &&
      rendSrc.includes('ms.textContent ='),
      'renderStatus не пишет в memorialStatus');
    assert.ok(rendSrc.includes('L.memStats(state.memorials)'), 'renderStatus не зовёт memStats');
    /* Все три сегмента на месте, нули печатаются (строка стабильна). */
    for (const part of ['\'всего записей \'', '\', дней рождений \'',
      '\' (в т.ч. умерли \'', '\'), смертей \'', '\' (без дат рождения)\'']) {
      assert.ok(rendSrc.includes(part), 'в строке футера нет сегмента ' + part);
    }
    /* Хвост синка в футер памятных дат НЕ идёт (только статистика):
     * блок memorialStatus целиком лежит ДО сборки tail. */
    var iMs = rendSrc.indexOf("var ms = el('memorialStatus')");
    var iSt = rendSrc.indexOf('var st = L.stats', iMs);
    assert.ok(iMs !== -1 && iSt > iMs &&
      !rendSrc.slice(iMs, iSt).includes('tail'),
      'в memorialStatus ушёл общий хвост статуса');
    /* Ошибки boot видны и на странице памятных дат. */
    assert.ok(appSrc.includes("document.getElementById('memorialStatus')") &&
      appSrc.includes("el('memorialStatus')"),
      'ошибки boot не пишут в memorialStatus');
  });

  it('↩↪ страницы: общая история с списком и планом (history.js)', () => {
    assert.ok(historySrc.includes("document.getElementById('memorialUndoBtn')") &&
      historySrc.includes("document.getElementById('memorialRedoBtn')"),
      'updateHistoryButtons не знает кнопки страницы');
    assert.ok(historySrc.includes("ctx.on('memorialUndoBtn', 'click'") &&
      historySrc.includes("ctx.on('memorialRedoBtn', 'click'"),
      'кнопки ↩↪ не подписаны на doUndo/doRedo');
    assert.ok(/mu\.disabled = !undoStack\.length/.test(historySrc) &&
      /mr\.disabled = !redoStack\.length/.test(historySrc),
      'состояние кнопок не то же, что у списка и плана');
  });
});

describe('T-ANNIV-03b: модалка записи и строка памятной даты (FR-108, FR-109, D6, D7)', () => {
  const iMemStart = appSrc.indexOf('var MEM_FIELDS');
  const iMemEnd = appSrc.indexOf('function savePlanDraft');
  const memBlock = appSrc.slice(iMemStart, iMemEnd);

  it('кнопка «＋ Памятная дата»: #memorialBox в общей модалке, прячется инлайн', () => {
    assert.ok(appSrc.includes('function openMemorialModal() { askMemorial(null); }'),
      'openMemorialModal не открывает окно');
    assert.ok(html.includes('id="memorialBox"'), 'нет блока #memorialBox');
    const iModal = html.indexOf('id="modalBox"');
    const iBox = html.indexOf('id="memorialBox"');
    const iOk = html.indexOf('id="modalOk"');
    assert.ok(iModal !== -1 && iBox > iModal && iBox < iOk,
      'memorialBox не внутри модалки (между modalBox и modalOk)');
    assert.ok(/#memorialBox \{ display: none/.test(html), 'блок не спрятан по умолчанию');
    assert.ok(memBlock.includes("box.style.display = 'block'") &&
      memBlock.includes("box.style.display = 'none'"),
      'окно не показывается/не прячется инлайн-стилем (паттерн durCtl/planSetBox)');
    /* Общее поле модалки спрятано — в окне только поля записи. */
    assert.ok(memBlock.includes("input.style.display = 'none'"),
      'поле #modalInput не убрано (в окне только поля записи)');
    assert.ok(memBlock.includes("ok.textContent = 'Сохранить'") &&
      memBlock.includes("ok.textContent = 'OK'"),
      'кнопка не переключается на «Сохранить» и обратно');
    /* Окно выше клавиатуры (v208), фокуса при открытии нет (v210). */
    assert.ok(memBlock.includes('modalKbWatch(true)') && memBlock.includes('modalKbWatch(false)'),
      'нет подъёма окна над клавиатурой');
    const askBlock = memBlock.slice(memBlock.indexOf('function askMemorial'));
    assert.ok(!/\.focus\(\)/.test(askBlock), 'фокус при открытии — клавиатура выскакивает сама');
    /* Черновиков полей нет (решение T-ANNIV-03b): замер — строковый
     * autosize, записи в localStorage здесь нет — грабли 52/53 мимо. */
    assert.ok(!/localStorage|requestAnimationFrame/.test(memBlock),
      'черновик модалки пишется в localStorage / кадровый повтор');
  });

  it('v260: autosize после показа, прокрутка на верх, #modalBox не выше вьюпорта', () => {
    const askBlock = memBlock.slice(memBlock.indexOf('function askMemorial'));
    const iShow = askBlock.indexOf("box.style.display = 'block'");
    const iOpen = askBlock.indexOf("back.classList.add('open')");
    const iAut = askBlock.indexOf('autosize(fe)');
    assert.ok(iShow !== -1 && iOpen !== -1 && iAut !== -1, 'нет показа/autosize в askMemorial');
    assert.ok(iShow < iAut && iOpen < iAut,
      'autosize до показа — меряет display:none, высота схлопывается');
    assert.ok(/try \{ box\.scrollTop = 0; \}/.test(askBlock),
      'прокрутка #memorialBox не сбрасывается при открытии');
    const iClose = memBlock.indexOf('function closeMemorialModal');
    const closeBlock = memBlock.slice(iClose, iClose + 600);
    assert.ok(/box\.style\.display = 'none';\s*try \{ box\.scrollTop = 0; \}/.test(closeBlock) ||
      (closeBlock.includes("box.style.display = 'none'") && closeBlock.includes('box.scrollTop = 0')),
      'прокрутка не сбрасывается при закрытии');
    assert.ok(/#modalBox \{[^}]*max-height: calc\(100vh - 40px\)[^}]*overflow-y: auto/.test(html),
      '#modalBox без max-height/overflow — верх контента недокручивается при центровке');
  });

  it('11 контролов: 9 полей в порядке FR-108 + giftOn + giftDays, обязательные подписаны', () => {
    const mf = appSrc.match(/var MEM_FIELDS = \[([\s\S]*?)\];/);
    assert.ok(mf, 'нет MEM_FIELDS');
    const fields = mf[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
    assert.deepEqual(fields, ['short', 'lastName', 'firstName', 'middleName',
      'birthDate', 'birthDay', 'relation', 'deathDate', 'deathDay'],
    'порядок полей не по FR-108');
    const ids = ['memShort', 'memLastName', 'memFirstName', 'memMiddleName',
      'memBirthDate', 'memBirthDay', 'memRelation', 'memDeathDate', 'memDeathDay',
      'memGiftOn', 'memGiftDays'];
    let last = -1;
    for (const id of ids) {
      const p = html.indexOf('id="' + id + '"');
      assert.ok(p !== -1, 'нет контроля ' + id);
      assert.ok(p > last, id + ' не на своём месте (порядок FR-108)');
      last = p;
    }
    const iBox = html.indexOf('id="memorialBox"');
    const boxHtml = html.slice(iBox, html.indexOf('</div>', html.indexOf('id="memGiftRow"')));
    assert.equal((boxHtml.match(/<textarea/g) || []).length, 5, 'текстовых полей не 5');
    assert.equal((boxHtml.match(/<input/g) || []).length, 6, 'даты и подарок: не 6 входов');
    /* Обязательные — подписи со звёздочкой (ответ хозяина 2А). */
    assert.ok(html.includes('<label for="memLastName">Фамилия *</label>'), 'нет подписи «Фамилия *»');
    assert.ok(html.includes('<label for="memFirstName">Имя *</label>'), 'нет подписи «Имя *»');
    assert.ok(appSrc.includes("var MEM_REQUIRED = ['lastName', 'firstName']"),
      'обязательные поля не те');
    /* Инлайн-полей на странице памятных дат нет (D7). */
    const pg = html.slice(html.indexOf('<div id="memorialPage">'),
      html.indexOf('<footer id="memorialStatus">'));
    assert.ok(!/<input|<textarea/.test(pg), 'на странице есть поля ввода (только модалка)');
  });

  it('сохранение без lastName/firstName: красная рамка на первом не хватающем, мутации нет', () => {
    assert.ok(memBlock.includes('if (!String(f[rk].value || \'\').trim()) { memFlagErr(f[rk]); return; }'),
      'нет проверки обязательных полей');
    const iReq = memBlock.indexOf('MEM_REQUIRED.length');
    const iCreate = memBlock.indexOf('L.createMemorial');
    const iClarify = memBlock.indexOf('L.clarifyMemorial');
    assert.ok(iReq !== -1 && iCreate > iReq && iClarify > iReq,
      'обязательные поля проверяются ПОСЛЕ мутации');
    assert.ok(/function memFlagErr\(inp\) \{[\s\S]{0,200}classList\.add\('err'\)/.test(memBlock),
      'нет красной рамки err');
    /* Полная дата: судья normPlanDate, значение — только из него (31.02 и
     * 29.02 невисокосного → рамка, подмены на ММ.ДД нет). */
    assert.ok(memBlock.includes('if (dv && !L.normPlanDate(dv)) { memFlagErr(f[dk]); return; }'),
      'битая полная дата не красит поле');
    assert.ok(memBlock.includes('dates[dk] = dv ? L.normPlanDate(dv) : \'\';'),
      'значение полной даты берётся не из normPlanDate');
    assert.ok(memBlock.includes('if (gv && !memNormDay(gv)) { memFlagErr(f[gk]); return; }'),
      'битое ММ.ДД не красит поле');
  });

  it('giftOn с пустым giftDays → 7 (ответ хозяина 4А)', () => {
    assert.ok(/if \(giftOn && !giftDays\) \{[\s\S]{0,240}giftDays = '7'/.test(memBlock),
      'нет дефолта 7 дней');
    assert.ok(memBlock.includes('gDays.value = \'7\''), 'значение не подставлено в форму');
    assert.ok(memBlock.includes('giftDays: giftOn ? giftDays : null'),
      'без флага дни не пишутся (FR-107: только при giftOn)');
  });

  it('маски: ДД.ММ.ГГГГ через fmtExpDigits, ММ.ДД своя (4 цифры), Backspace через точку', () => {
    assert.ok(appSrc.includes('function fmtMemDayDigits(d)'), 'нет маски ММ.ДД');
    assert.ok(/d = String\(d == null \? '' : d\)\.replace\(\/\\D\/g, ''\)\.slice\(0, 4\)/.test(appSrc),
      'ММ.ДД не ограничена 4 цифрами');
    assert.ok(memBlock.includes('which === \'day\' ? fmtMemDayDigits(before)'),
      'маска дня не выбирается по типу поля');
    assert.ok(memBlock.includes('window.EBSettings.fmtExpDigits(before)'),
      'полная дата не идёт через общий fmtExpDigits');
    assert.ok(appSrc.includes('function memMaskBackspace(e, inp, which)'),
      'нет Backspace через авто-точку');
    assert.ok(memBlock.includes('if (inp.value.charAt(s - 1) !== \'.\') return;'),
      'Backspace не стирает цифру перед авто-точкой');
    assert.ok(appSrc.includes('function memNormDay(s)'), 'нет судьи ММ.ДД');
    assert.ok(/mo < 1 \|\| mo > 12 \|\| d < 1 \|\| d > 31\) return '';/.test(appSrc),
      'мимо месяца/числа 1..31');
    /* Цифровая клавиатура и лимиты у дат. */
    assert.ok(/id="memBirthDate"[^>]*inputmode="numeric"/.test(html) &&
      /id="memBirthDate"[^>]*maxlength="10"/.test(html), 'нет маски у даты рождения');
    assert.ok(/id="memDeathDate"[^>]*maxlength="10"/.test(html), 'нет лимита у даты смерти');
    assert.ok(/id="memBirthDay"[^>]*maxlength="5"/.test(html) &&
      /id="memBirthDay"[^>]*placeholder="ММ.ДД"/.test(html), 'нет лимита/плейсхолдера у ММ.ДД');
    /* Красная рамка поля — как у #modalInput. */
    assert.ok(/\.memfld\.err \{ border-color: #f44336/.test(html), 'нет красной рамки .memfld.err');
    /* Чужую маску/бейдж дня недели плана не трогаем (там setWdBadge). */
    assert.ok(!memBlock.includes('setWdBadge') && !memBlock.includes('planDateMaskInput'),
      'поля записи лезут в маску/бейдж плана');
  });

  it('строка: формат L.memRowText, readonly, без grip/ввода, со свайпом (FR-109, D6, FR-112)', () => {
    const iM = rendSrc.indexOf('function makeMemorialLine');
    assert.ok(iM !== -1, 'нет makeMemorialLine');
    const mBlock = rendSrc.slice(iM, rendSrc.indexOf('function renderMemorialLines'));
    assert.ok(mBlock.includes("div.setAttribute('data-src', 'memorial')"), 'нет data-src');
    assert.ok(mBlock.includes("div.setAttribute('data-indent', '0')"), 'отступ строки не 0');
    assert.ok(mBlock.includes('L.memRowText(rec, now)'), 'текст строки не из memRowText');
    assert.ok(mBlock.includes('inp.readOnly = true') &&
      mBlock.includes("inp.setAttribute('readonly', 'readonly')"), 'поле не readonly');
    /* Вызовы, не упоминания в комментарии. Свайп ОСТАЁТСЯ (FR-112,
     * T-ANNIV-04): панель удаления влево, модалка правки вправо. */
    assert.ok(!/\b(makeGrip|wireLineDrag|wireLineInput)\(/.test(mBlock),
      'на строке есть grip/ввод (их быть не должно)');
    assert.ok(mBlock.includes('C.wireLineSwipe(div, rec.id)'),
      'свайп на строке не повешен (FR-112)');
    assert.ok(!mBlock.includes('placeholder'), 'многоточие-плейсхолдер рисуется');
    /* render() зовёт страницу; автозамер — строковый, после вставки в DOM. */
    const rBlock = rendSrc.slice(rendSrc.indexOf('function render()'),
      rendSrc.indexOf('function expandForAnchor'));
    assert.ok(rBlock.includes('renderMemorialLines();'), 'render не рисует страницу памятных дат');
    const rlBlock = rendSrc.slice(rendSrc.indexOf('function renderMemorialLines'),
      rendSrc.indexOf('var lastHeadLift'));
    const iApp = rlBlock.indexOf('box.appendChild(makeMemorialLine');
    const iAut = rlBlock.indexOf('autosize(areas[q])');
    assert.ok(iApp !== -1 && iAut > iApp, 'автозамер идёт не после вставки в DOM');
    assert.ok(rlBlock.includes('scBox.scrollTop = sc'), 'прокрутка страницы не пинится');
    assert.ok(rendSrc.includes('renderMemorialLines: renderMemorialLines'), 'нет экспорта');
  });

  it('шильдики: нижний «через N дн./сегодня/завтра» + «✓ в этом году», верхний возраст', () => {
    assert.ok(rendSrc.includes('function memDaysChip(rec, now)'), 'нет нижнего шильдика');
    assert.ok(rendSrc.includes("'сегодня'") && rendSrc.includes("'завтра'") &&
      rendSrc.includes("'через ' + d + ' дн.'"), 'нет текстов «сегодня/завтра/через N дн.»');
    assert.ok(rendSrc.includes("txt += ' ✓ в этом году'"), 'нет хвоста «✓ в этом году»');
    assert.ok(rendSrc.includes('L.memDaysLeft(rec, now)') &&
      rendSrc.includes('L.nextMemorialDate(rec, now)'), 'дни/год не из logic');
    assert.ok(/parseInt\(rec\.lastFired, 10\)/.test(rendSrc), 'lastFired не читается');
    assert.ok(rendSrc.includes('L.memElapsed(rec, now)'), 'нет возраста');
    assert.ok(rendSrc.includes("age.years + ' лет ' + age.months + ' мес. ' + age.days + ' дн.'"),
      'верхний шильдик не в том формате «N лет M мес. K дн.»');
    assert.ok(rendSrc.includes("className = 'memchip age'"), 'нет класса возраста');
    const mBlock = rendSrc.slice(rendSrc.indexOf('function makeMemorialLine'),
      rendSrc.indexOf('function renderMemorialLines'));
    assert.ok(mBlock.includes("inp.classList.add('has-chip')") &&
      mBlock.includes("inp.classList.add('has-age')"), 'классы шильдиков не ставятся');
    /* CSS: отступ под шильдики, рост поля, тап сквозь маркер. */
    assert.ok(/\.tline\[data-src="memorial"\] \.tinput\.has-chip \{ padding-right: 164px; \}/.test(html),
      'нет padding-right под шильдики');
    assert.ok(/\.tline\[data-src="memorial"\] \.tinput\.has-age \{ min-height: 60px; \}/.test(html),
      'поле с возрастом не растёт под второй шильдик');
    assert.ok(/\.memchip \{[\s\S]{0,400}pointer-events: none;/.test(html), 'шильдик ловит тапы');
  });

  it('порядок строк: по ближайшей дате, тай-брейк createdAt/id, могилы мимо', () => {
    assert.ok(rendSrc.includes('function memorialList()'), 'нет memorialList');
    assert.ok(rendSrc.includes('function memDateKey(rec, now)'), 'нет ключа даты');
    assert.ok(rendSrc.includes('var s = L.nextMemorialDate(rec, now)'), 'ключ не из nextMemorialDate');
    assert.ok(rendSrc.includes('return 99999999'), 'запись без даты не уходит в конец');
    const lBlock = rendSrc.slice(rendSrc.indexOf('function memorialList'),
      rendSrc.indexOf('function memDaysChip'));
    assert.ok(lBlock.includes('if (ka !== kb) return ka - kb;'), 'нет сортировки по дате');
    assert.ok(lBlock.includes('if (ca !== cb) return ca - cb;'), 'нет тай-брейка createdAt');
    assert.ok(lBlock.includes('a.id < b.id'), 'нет тай-брейка id');
    assert.ok(lBlock.includes('if (!m || m.deleted) continue;'), 'могилы не отфильтрованы');
  });

  it('v259: ключ сортировки — ГГГГММДД, а не склейка цифр ДДММГГГГ', () => {
    const keySrc = rendSrc.slice(rendSrc.indexOf('function memDateKey'),
      rendSrc.indexOf('function memorialList'));
    assert.ok(keySrc.length > 0, 'нет функции memDateKey');
    const keyOf = new Function('L', keySrc + '\nreturn memDateKey;')({
      nextMemorialDate: (rec) => rec.next
    });
    /* Склейка цифр давала 6122026 для 06.12.2026 и 4022027 для 04.02.2027:
     * «сегодня» уезжало под записи с бóльшим числом дня (порядок с фото
     * хозяина: 01.01, 02.01, 03.01, 04.02, 06.12, 07.01). */
    const photo = [
      { id: 'today', next: '06.12.2026' },
      { id: 'a', next: '01.01.2027' },
      { id: 'b', next: '02.01.2027' },
      { id: 'c', next: '03.01.2027' },
      { id: 'e', next: '04.02.2027' },
      { id: 'f', next: '07.01.2027' }
    ];
    const order = photo.slice()
      .sort((x, y) => keyOf(x) - keyOf(y))
      .map((r) => r.id);
    assert.deepEqual(order, ['today', 'a', 'b', 'c', 'f', 'e'],
      'порядок не по ближайшей дате (сегодня должно быть первым)');
    assert.equal(keyOf({ next: '01.01.2027' }), 20270101, 'ключ не ГГГГММДД');
    /* Дни 10–31 при склейке давали 8-значный ключ и уходили после 01–09. */
    assert.ok(keyOf({ next: '10.01.2027' }) < keyOf({ next: '02.02.2027' }),
      '10.01 позже 02.02 — порядок по числу дня');
    assert.equal(keyOf({ next: '' }), 99999999, 'без даты не уходит в конец');
    assert.equal(keyOf({ next: 'xx' }), 99999999, 'битая дата не уходит в конец');
  });

  it('создание/правка: один mutate с op, один шаг истории; без изменений — без мутации', () => {
    assert.ok(memBlock.includes(
      "mutate(function () { made = L.createMemorial(state.memorials, patch, Date.now()); }, 'memorial-create');"),
    'нет создания одним mutate с op');
    assert.ok(memBlock.includes(
      "mutate(function () { L.clarifyMemorial(state.memorials, id, patch); }, 'memorial-edit');"),
    'нет правки одним mutate с op');
    assert.ok(memBlock.includes('function memSame(rec, patch)'), 'нет дедупа «ничего не изменилось»');
    assert.ok(/if \(rec && memSame\(rec, patch\)\) \{ closeMemorialModal\(\); return; \}/.test(memBlock),
      'без изменений мутация всё равно создаётся (лишний шаг истории)');
    /* FR-111: правка даты сбрасывает гейт (v205-паттерн). */
    assert.ok(memBlock.includes('if (dateChanged) planGateKey = \'\''),
      'гейт не сброшен при правке даты записи');
    assert.ok(memBlock.includes("lastAction = 'памятная дата создана'") &&
      memBlock.includes("lastAction = 'памятная дата изменена'"), 'нет отметки в статусе');
  });

  it('v264: вспышка — flashHit только в ветке создания (2А: правку не трогаем)', () => {
    const iCr = memBlock.indexOf("lastAction = 'памятная дата создана'");
    assert.ok(iCr !== -1, 'нет ветки создания');
    const crSeg = memBlock.slice(iCr, iCr + 450);
    assert.ok(/made = L\.createMemorial/.test(crSeg) && /flashHit\(made\.id, 'memorial'\)/.test(crSeg),
      'после memorial-create нет вызова flashHit(made.id, …)');
    const iEd = memBlock.indexOf("lastAction = 'памятная дата изменена'");
    const edSeg = memBlock.slice(iEd, memBlock.indexOf('} else {', iEd));
    assert.ok(!edSeg.includes('flashHit'), 'вспышка срабатывает и при правке записи');
  });

  it('v264: flashHit — центровка, обводка .search-hit, таймер 3 с (1Б); экспорт в api', () => {
    assert.ok(searchSrc.includes('function flashHit') && searchSrc.includes('function flashId'),
      'нет flashHit/flashId в src/search.js');
    assert.ok(/flashHit: flashHit,\s*flashId: flashId/.test(searchSrc), 'нет экспорта в api');
    assert.ok(/scrollToSearchRow\(id, page\);\s*applySearchHit\(id, page\);/.test(searchSrc),
      'вспышка не центрирует строку и/или не ставит обводку');
    assert.ok(searchSrc.includes('ms > 0 ? ms : 3000'), 'дефолт вспышки не 3 секунды');
    assert.ok(/setTimeout\(flashOff/.test(searchSrc), 'обводка не снимается по таймеру');
  });

  it('v264: вспышка переживает render и не трогает текущее совпадение поиска', () => {
    assert.ok(rendSrc.includes('window.EBSearch.flashId') &&
      rendSrc.includes('window.EBSearch.applySearchHit(fid)'), 'render не дотягивает вспышку');
    const iOff = searchSrc.indexOf('function flashOff');
    const offSeg = searchSrc.slice(iOff, searchSrc.indexOf('function flashId', iOff));
    assert.ok(offSeg.includes("'lines', 'planLines', 'memorialLines'"),
      'снятие не чистит все контейнеры');
    assert.ok(offSeg.includes('currentId() === id'), 'снятие гасит текущее совпадение поиска');
  });

  it('v265: подпись флага напоминания живая — подарок ↔ дата упоминания', () => {
    /* Текст в span внутри label (label целиком переписать нельзя). */
    assert.ok(html.includes('<span id="memGiftLblTxt">Напомнить о подарке</span>'),
      'нет span подписи с дефолтным текстом');
    assert.ok(/function memGiftLabel\(\)/.test(memBlock), 'нет memGiftLabel');
    const lblSeg = memBlock.slice(memBlock.indexOf('function memGiftLabel'),
      memBlock.indexOf('function memWireField'));
    assert.ok(lblSeg.includes("'Напомнить о дате упоминания'") &&
      lblSeg.includes("'Напомнить о подарке'"), 'нет обеих подписей');
    assert.ok(lblSeg.includes("el('memDeathDate')") && lblSeg.includes("el('memDeathDay')"),
      'источник смерти не те поля');
    assert.ok(lblSeg.includes("L.normPlanDate") && lblSeg.includes('memNormDay'),
      'судьи подписи не normPlanDate/memNormDay (как в memSave)');
    assert.ok(lblSeg.includes("setAttribute('aria-label'"), 'aria-label дней не обновляется');
    /* Живой пересчёт: input и Backspace-маска death-полей. */
    const wireSeg = memBlock.slice(memBlock.indexOf('function memWireField'));
    assert.ok(/e\.id === 'memDeathDate' \|\| e\.id === 'memDeathDay'\) memGiftLabel\(\);/
      .test(wireSeg), 'подпись не пересчитывается по вводу в поля смерти');
    assert.ok(/memMaskBackspace\(ev, e, '\w+'\);\s*\/\* Маска через preventDefault[\s\S]{0,200}memGiftLabel\(\);/
      .test(memBlock), 'Backspace-маска не обновляет подпись');
    /* При открытии окна — по уже заполненным значениям записи. */
    assert.ok(/if \(gDays\) memWireField\(gDays, ok\);[\s\S]{0,160}memGiftLabel\(\);/
      .test(memBlock), 'при открытии окна подпись не по значениям записи');
  });

  it('openMemorialEdit отдана жестам; обработчики полей снимаются при закрытии', () => {
    assert.ok(appSrc.includes('openMemorialEdit: openMemorialEdit'),
      'нет openMemorialEdit в ctx жестов');
    assert.ok(/function openMemorialEdit\(id\) \{[\s\S]{0,320}L\.getMemorial\(state\.memorials, id\)/.test(appSrc),
      'правка не проверяет наличие записи');
    assert.ok(appSrc.includes("on('memorialAddBtn', 'click'"), 'кнопка не через on()');
    /* Модалка одна: маска/Enter живут до закрытия (паттерн askPlanDate). */
    assert.ok(memBlock.includes('function memWireField(e, ok)'), 'нет подписки полей');
    assert.ok(/e\.oninput = function \(\)/.test(memBlock) && /e\.onkeydown = function \(ev\)/.test(memBlock),
      'обработчики полей не те');
    assert.ok(/Enter' && !ev\.shiftKey/.test(memBlock), 'Enter не сохраняет (перенос строки)');
    const cBlock = memBlock.slice(memBlock.indexOf('function closeMemorialModal'),
      memBlock.indexOf('function memSame'));
    assert.ok(/e\.oninput = null;\s*e\.onkeydown = null;/.test(cBlock),
      'обработчики полей не снимаются при закрытии');
    assert.ok(cBlock.includes("back.style.paddingBottom = ''"), 'хвост клавиатуры не снят');
    /* Прямых addEventListener на полях нет — только свойства (Safari 15). */
    assert.ok(!/\.addEventListener\(/.test(memBlock), 'подписка поля не через свойство');
    /* Предзаполнение при правке и сброс чекбокса подарка. */
    assert.ok(/e\.value = rec \? String\(rec\[k\] == null \? '' : rec\[k\]\) : '';/.test(memBlock),
      'нет предзаполнения полей при правке');
    assert.ok(memBlock.includes('gOn.checked = !!(rec && rec.giftOn)'), 'флаг подарка не читается');
  });
});

describe('T-ANNIV-04: жесты строк памятных дат (FR-112)', () => {
  const iM = rendSrc.indexOf('function makeMemorialLine');
  const mBlock = rendSrc.slice(iM, rendSrc.indexOf('function renderMemorialLines'));
  const iW = gestSrc.indexOf('function wireLineSwipe');
  const swBlock = gestSrc.slice(iW, gestSrc.indexOf('function toggleDoneSlide'));

  it('свайп вправо: ветка data-src="memorial" → openMemorialEdit, 400 мс гашение', () => {
    assert.ok(swBlock.includes("getAttribute('data-src') === 'memorial'"),
      'нет ветки memorial в wireLineSwipe');
    assert.ok(swBlock.includes('C.openMemorialEdit(taskId)'),
      'pointerup не открывает модалку правки записи');
    assert.ok(swBlock.includes('div._swBlockUntil = Date.now() + 400'),
      'нет гашения сквозного клика 400 мс после свайпа');
    const iOpenR = swBlock.indexOf('if (openR)');
    const iMem = swBlock.indexOf('C.openMemorialEdit(');
    assert.ok(iOpenR !== -1 && iMem > iOpenR,
      'модалка правки открывается мимо guard openR (не на pointerup)');
    assert.equal((swBlock.match(/C\.openMemorialEdit\(/g) || []).length, 1,
      'модалка правки открывается в нескольких местах (двойное открытие)');
    assert.ok(appSrc.includes('openMemorialEdit: openMemorialEdit'),
      'модалка правки не отдана жестам');
    /* Та же модалка, что создание («теми же полями»): askMemorial(id). */
    assert.ok(/function openMemorialEdit\(id\) \{[\s\S]{0,240}askMemorial\(id\)/.test(appSrc),
      'правка идёт не через общую модалку записи');
    assert.ok(!rendSrc.includes('openMemorialEdit'),
      'модалка правки открывается не только свайпом вправо (тап — no-op)');
  });

  it('свайп влево: панель с красной «✕ Удалить» → askDeleteMemorial', () => {
    assert.ok(mBlock.includes("del.className = 'delflag'"), 'нет кнопки удаления в панели');
    assert.ok(mBlock.includes("del.textContent = '✕ Удалить'"), 'текст кнопки не «✕ Удалить»');
    assert.ok(mBlock.includes("aria-label', 'Удалить памятную дату"), 'нет подсказки у кнопки');
    assert.ok(mBlock.includes('C.askDeleteMemorial(id)'), 'кнопка не зовёт удаление');
    assert.ok(mBlock.includes('clickBlocked()'), 'сквозной click кнопки не гасится');
    assert.ok(mBlock.includes('C.wireLineSwipe(div, rec.id)'),
      'свайп (панель влево / модалка вправо) не повешен на строку');
    /* Панель под одну кнопку: зелёной «Выполнено» у записей нет. */
    assert.ok(html.includes('.tline[data-src="memorial"].swiped .tbody'),
      'нет своего сдвига панели у памятной даты');
    assert.ok(/\.tline\[data-src="memorial"\] \.delflag \{ right: 6px/.test(html),
      'кнопка не у правого края (дыра под несуществующую зелёную)');
  });

  it('askDeleteMemorial: tombstone + история + 400 мс блок клика, подтверждение', () => {
    assert.ok(appSrc.includes('function askDeleteMemorial(id)'), 'нет askDeleteMemorial');
    assert.ok(appSrc.includes('askDeleteMemorial: askDeleteMemorial'),
      'удаление не отдано отрисовке');
    assert.ok(/mutate\(function \(\) \{\s*L\.removeMemorial\(state\.memorials, id, Date\.now\(\)\);?\s*\}, 'memorial-delete'\)/.test(appSrc),
      'удаление не tombstone одной мутацией op memorial-delete (история ↩)');
    assert.ok(/function removeMemorialNow[\s\S]{0,400}_ebUIClickBlocked/.test(appSrc),
      'сквозной клик после удаления не гасится 400 мс (паттерн v151)');
    assert.ok(/function removeMemorialNow[\s\S]{0,400}lastAction/.test(appSrc),
      'нет отметки действия в статусе');
    assert.ok(/Удалить памятную дату/.test(appSrc),
      'нет подтверждения удаления (семантика askDeleteTask)');
    assert.ok(logicSrc.includes('function removeMemorial(memorials, id, nowMs)'),
      'нет removeMemorial в src/logic.js');
    assert.ok(logicSrc.includes('removeMemorial: removeMemorial'),
      'removeMemorial не экспортирован');
    assert.ok(logicSrc.includes("operation === 'memorial-delete'"),
      'целостность не знает op memorial-delete (FR-107/D5)');
  });

  it('тап по строке — no-op: правка только свайпом вправо (ответ 3Б)', () => {
    assert.ok(!mBlock.includes('div.addEventListener'),
      'на строке свой обработчик тапа (открыл бы модалку/фокус)');
    assert.ok(!mBlock.includes('openMemorialEdit') && !mBlock.includes('askMemorial('),
      'тап открывает модалку правки напрямую');
    assert.ok(!mBlock.includes('placeholder'), 'многоточие-плейсхолдер рисуется');
  });

  it('drag отсутствует: grip/wireLineDrag не вешаются, коробка жестам неизвестна', () => {
    assert.ok(!/\b(makeGrip|wireLineDrag)\(/.test(mBlock),
      'на строке памятной даты есть grip/drag');
    assert.ok(!gestSrc.includes('memorialLines'),
      'жесты знают #memorialLines (drag/каркас/посадка)');
    assert.ok(!gestSrc.includes('memorialScroll'),
      'краевой автоскролл жеста целятся в скроллер страницы памятных дат');
    assert.ok(mBlock.includes('C.wireLineSwipe(div, rec.id)'),
      'свайп — единственная жестовая подписка строки');
  });
});

describe('T-ANNIV-05: единый проход срабатывания (FR-111)', () => {
  it('dueAll + диспетчер в обоих call-site, прямых planChildTitle нет', () => {
    assert.ok(logicSrc.includes('function dueAll(tasks, memorials, settings, nowMs)'),
      'нет dueAll в src/logic.js');
    assert.ok(logicSrc.includes('dueAll: dueAll'), 'dueAll не экспортирован');
    assert.ok(logicSrc.includes('fireMemorial: fireMemorial'),
      'fireMemorial не экспортирован');
    var pre = appSrc.slice(appSrc.indexOf('function planFireRead'),
      appSrc.indexOf('function planBranchLastId'));
    assert.ok(/L\.dueAll\(state\.tasks, state\.memorials, state\.settings, now\)/.test(pre),
      'planFireRead не читает единый список dueAll');
    assert.ok(/L\.fireChildTitle\(item, now\)/.test(pre),
      'фильтр ждущих не через диспетчер fireChildTitle');
    assert.ok(!appSrc.includes('planChildTitle'),
      'прямые вызовы planChildTitle остались в app.js (диспетчер обязателен)');
    /* Оба call-site диспетчера: фильтр в planFireRead и создание дочки. */
    var calls = appSrc.match(/L\.fireChildTitle\(item, now\)/g) || [];
    assert.equal(calls.length, 2, 'диспетчер должен быть в фильтре и в создании дочки');
  });

  it('порог часа planFireHour общий на весь проход (FR-111)', () => {
    assert.ok(/if \(new Date\(now\)\.getHours\(\) < hour\) return \[\];/.test(logicSrc),
      'нет общего порога часа в dueAll');
    assert.ok(/planDueTasks\(tasks, settings, now\)/.test(logicSrc),
      'dueAll не собирает планы через planDueTasks');
  });

  it('lastAction: только планы / только даты / смешанное', () => {
    assert.ok(appSrc.includes("'план сработал'"), 'нет отметки для одного плана');
    assert.ok(appSrc.includes("'планов сработало: ' + planN"), 'нет отметки для планов');
    assert.ok(appSrc.includes("'напоминание сработало'"),
      'нет отметки для одного напоминания');
    assert.ok(appSrc.includes("'напоминаний сработало: ' + memN"),
      'нет отметки для напоминаний');
    assert.ok(appSrc.includes("'сработало: планов ' + planN + ', памятных дат ' + memN"),
      'нет смешанной отметки');
  });

  it('будильники триггеров будят общий проход', () => {
    assert.ok(/planCheck: function \(\) \{ schedulePlanCheck\(0\); \}/.test(appSrc),
      'триггерам не отдан будильник');
    assert.ok(/function checkPlanFires\(\)/.test(appSrc) && /L\.dueAll\(/.test(appSrc),
      'checkPlanFires не расширен до dueAll');
    /* Мемориалы едут на тех же будильниках: отдельного прохода нет. */
    assert.ok(!/memorialCheck|checkMemorials/.test(appSrc) &&
      !/memorialCheck|checkMemorials/.test(trigSrc),
      'заведён отдельный проход памятных дат (должен жить в checkPlanFires)');
  });

  it('гейт общий: edge-окно и сброс при правке даты записи (FR-111)', () => {
    assert.ok(/if \(key && key !== planGateKey\)/.test(appSrc),
      'гейт на событие не общий');
    assert.ok(/if \(dateChanged\) planGateKey = '';/.test(appSrc),
      'правка даты памятной даты не сбрасывает гейт');
    assert.ok(/if \(!pre\.targetOk\) \{ planEdgeGate\(pre\); return; \}/.test(appSrc),
      'краевое окно FR-99 не на общий список');
  });
});

describe('T-ANNIV-06: поиск и диагностика памятных дат (FR-109, FR-113)', () => {
  it('🔍 в панели: общий оверлей #searchBar, подпись в src/search.js', () => {
    assert.ok(html.includes('id="memorialSearchBtn"'), 'нет кнопки в панели');
    assert.ok(/on\('memorialSearchBtn', 'click', function \(\) \{ openSearch\(\); \}\)/.test(searchSrc),
      '🔍 не подписана / не открывает общий оверлей');
    /* Оверлей один на три страницы: Вверх/Вниз, счётчик, Отмена,
     * searchLift через visualViewport — как у планов. */
    assert.ok(html.includes('id="searchBar"'), 'нет общего оверлея поиска');
    assert.ok(searchSrc.includes('searchLift') && searchSrc.includes('visualViewport'),
      'searchLift пропал');
    /* Клавиатура при открытии с памятных дат не выскакивает (поиск по
     * кнопке); поле фокусируется тапом — тогда поднимет searchLift. */
    assert.ok(/if \(searchPage\(\) !== 'memorial'\)/.test(searchSrc),
      'открытие с памятных дат фокусирует поле — клавиатура выскакивает');
  });

  it('doSearch: страница памятных дат ищет через L.searchMemorials, не searchTasks/planTasks', () => {
    assert.ok(logicSrc.includes('function searchMemorials(') &&
      logicSrc.includes('searchMemorials: searchMemorials'),
      'searchMemorials нет в src/logic.js/экспорте');
    const iDo = searchSrc.indexOf('function doSearch');
    const doBlock = searchSrc.slice(iDo, searchSrc.indexOf('function init', iDo));
    assert.ok(/page === 'memorial'/.test(doBlock), 'нет ветки страницы памятных дат');
    assert.ok(/C\.L\.searchMemorials\(/.test(doBlock), 'поиск не через searchMemorials');
    /* Ветка memorial — раньше плановой и списковой (иначе планы перехватят). */
    assert.ok(doBlock.indexOf("page === 'memorial'") < doBlock.indexOf('C.L.planTasks('),
      'ветка памятных дат не раньше плановой');
    /* Свои ветки: ни searchTasks, ни planTasks. */
    const iMem = doBlock.indexOf("page === 'memorial'");
    const iRet = doBlock.indexOf('return;', iMem);
    assert.ok(iMem !== -1 && iRet > iMem &&
      !/searchTasks|planTasks/.test(doBlock.slice(iMem, iRet)),
      'ветка памятных дат лезет в searchTasks/planTasks');
    /* Ищем по state.memorials (могилы отсекает сама функция). */
    assert.ok(/state\.memorials/.test(doBlock.slice(iMem, iRet)),
      'поиск не берёт массив memorials');
  });

  it('скролл и подсветка по #memorialLines: своя шапка/скроллер, центровка как у планов', () => {
    assert.ok(/'memorialLines'/.test(searchSrc), 'нет коробки памятных дат в поиске');
    assert.ok(searchSrc.includes("el('memorialHead')"),
      'центровка не меряет шапку страницы памятных дат');
    assert.ok(/'memorialScroll'/.test(searchSrc), 'скролл не внутри #memorialScroll');
    assert.ok(/function searchPage\(\)/.test(searchSrc),
      'нет searchPage — страница не определяется по .open');
    /* Разворачивать нечего: строка записей всегда видна. */
    assert.ok(/if \(page === 'memorial'\) return;/.test(searchSrc),
      'ensureSearchVisible лезет в задачи на странице памятных дат');
    /* render() дотягивает подсветку без страницы — модуль определяет сам
     * (иначе после фонового синка обводка не переживёт перерисовку). */
    assert.ok(rendSrc.includes('window.EBSearch.applySearchHit(sid)'),
      'render не дотягивает подсветку');
    assert.ok(!rendSrc.includes('isPlanPage'),
      'render всё ещё передаёт страницу в applySearchHit');
  });

  it('отмена чистит все три контейнера (FR-89/FR-109), searchLanded — общий', () => {
    assert.ok(/'lines', 'planLines', 'memorialLines'/.test(searchSrc),
      'снятие подсветки не чистит memorialLines');
    assert.ok(searchSrc.includes('searchLanded'),
      'Отмена всегда возвращает скролл, даже если поиск останавливался');
  });

  it('диагностика: «Памятные даты: записей N, ждут M, сработало K, подарков P» в позиции FR-53', () => {
    assert.ok(diagSrc.includes("'Памятные даты: записей '"), 'нет строки FR-113');
    assert.ok(/lines\.push\('Памятные даты: записей ' \+ memN \+ ', ждут ' \+ memW \+/.test(diagSrc),
      'строка не в формате FR-113');
    /* Счётчики: живые записи, ждут/сработало по lastFired (как planFired
     * у планов), подарки по giftOn; могилы мимо. */
    assert.ok(/Array\.isArray\(state\.memorials\)/.test(diagSrc),
      'счётчики не из state.memorials');
    assert.ok(/if \(!mrec \|\| mrec\.deleted\) continue;/.test(diagSrc),
      'могилы не отфильтрованы');
    assert.ok(/if \(mrec\.giftOn\) memG\+\+/.test(diagSrc), 'подарки не по giftOn');
    assert.ok(/if \(mrec\.lastFired\) memF\+\+; else memW\+\+/.test(diagSrc),
      'ждут/сработало не по lastFired');
    /* Нули не опускаются: строка пушится безусловно, вне try планирования. */
    assert.ok(/^\s*lines\.push\('Памятные даты: записей '/m.test(diagSrc),
      'строка не пушится безусловно (нули должны быть видны)');
    /* Позиция FR-53: после «Постоянная копия»/«Планирование», до
     * «Целостности» и «Последнее действие». */
    const iC = diagSrc.indexOf("'Постоянная копия: '");
    const iP = diagSrc.indexOf("'Планирование: цель '");
    const iM = diagSrc.indexOf("'Памятные даты: записей '");
    const iInt = diagSrc.indexOf("'Целостность: '");
    const iA = diagSrc.indexOf("'Последнее действие: '");
    assert.ok(iC !== -1 && iP > iC && iM > iP && iM < iA,
      'строка не в позиции FR-53 (между планированием и целостностью)');
    if (iInt !== -1) assert.ok(iM < iInt, 'строка после «Целостности» (FR-53)');
    /* «Последнее срабатывание: …» (FR-113) — строка планирования на месте. */
    assert.ok(diagSrc.includes("'Последнее срабатывание: '"),
      'нет строки «Последнее срабатывание»');
  });

  it('строка «Задач» и планы памятные даты не считают (регресс)', () => {
    const iT = diagSrc.indexOf("'Задач: '");
    const iR = diagSrc.indexOf("'Размер: '", iT);
    assert.ok(iT !== -1 && iR > iT, 'нет строки «Задач»');
    const taskLine = diagSrc.slice(iT, iR);
    assert.ok(!/mem/i.test(taskLine), 'в строку «Задач» ушли памятные даты');
    /* stats/planStats — только tasks (памятные даты не задачи, NG-15). */
    assert.ok(/function planStats\(tasks\)/.test(logicSrc) &&
      /function stats\(tasks\)/.test(logicSrc), 'нет статистик по tasks');
    const iPf = logicSrc.indexOf('function planStats');
    const pfBody = logicSrc.slice(iPf, logicSrc.indexOf('\n}', iPf));
    assert.ok(!/memorials/.test(pfBody), 'planStats считает memorials');
    const iSt = logicSrc.indexOf('function stats(');
    const stBody = logicSrc.slice(iSt, logicSrc.indexOf('\n}', iSt));
    assert.ok(!/memorials/.test(stBody), 'stats считает memorials');
  });
});
