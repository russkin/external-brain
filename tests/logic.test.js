'use strict';
/* Unit-тесты чистой логики (src/logic.js): живые, правка полей, слияние. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../src/logic.js');

function mk(tasks, title, now, opts) {
  return L.createTask(tasks, title, now, opts);
}

describe('создание и живые', () => {
  it('новое падает в живые (todo)', () => {
    const t = L.blankTasks();
    const task = mk(t, 'Купить хлеб', 1000, { id: 'a1' });
    assert.equal(task.status, 'todo');
    assert.equal(task.title, 'Купить хлеб');
    assert.equal(L.todoCount(t), 1);
  });
  it('пустой заголовок — null, массив не растёт', () => {
    const t = L.blankTasks();
    assert.equal(mk(t, '   ', 1000), null);
    assert.equal(mk(t, '', 1000), null);
    assert.equal(mk(t, null, 1000), null);
    assert.equal(t.length, 0);
    const e = L.createTask(t, '', 1000, { allowEmpty: true });
    assert.equal(e.title, '', 'allowEmpty создаёт пустую задачу');
    assert.equal(t.length, 1);
  });
  it('заголовок тримится, id генерируется, проекта больше нет', () => {
    const t = L.blankTasks();
    const a = mk(t, '  Дело  ', 1000, { project: '  Дом ' });
    assert.equal(a.title, 'Дело');
    assert.equal(a.project, undefined, 'поле project удалено из модели');
    assert.ok(a.id);
    const b = mk(t, 'Второе', 1001);
    assert.notEqual(a.id, b.id);
  });
  it('getTask находит и возвращает null для чужого', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'x' });
    assert.equal(L.getTask(t, 'x').title, 'Дело');
    assert.equal(L.getTask(t, 'nope'), null);
  });
  it('нарезка удалена: opts.slicesTotal игнорируется', () => {
    const t = L.blankTasks();
    const task = mk(t, 'Дело', 1000, { slicesTotal: 5000 });
    assert.equal(task.slicesTotal, undefined);
    assert.equal(task.slicesDone, undefined);
    assert.equal(L.setSlices, undefined);
    assert.equal(L.completeSlice, undefined);
  });
});

describe('правка полей (clarify)', () => {
  it('раскладывает по статусам', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    for (const s of ['todo', 'done']) {
      L.clarifyTask(t, 'a', { status: s }, 2000);
      assert.equal(L.getTask(t, 'a').status, s);
    }
  });
  it('невалидный статус игнорируется', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { status: 'someday' }, 2000);
    assert.equal(L.getTask(t, 'a').status, 'todo');
  });
  it('done ставит doneAt, уход из done сбрасывает', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { status: 'done' }, 2000);
    assert.equal(L.getTask(t, 'a').doneAt, 2000);
    L.clarifyTask(t, 'a', { status: 'todo' }, 3000);
    assert.equal(L.getTask(t, 'a').doneAt, 0);
  });
  it('переименование; поля project, frog и slicesTotal выпилены', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { project: 'Работа', frog: true, slicesTotal: 5, title: 'Важное' }, 2000);
    const g = L.getTask(t, 'a');
    assert.equal(g.project, undefined);
    assert.equal(g.frog, undefined);
    assert.equal(g.slicesTotal, undefined);
    assert.equal(g.title, 'Важное');
  });
  it('пустое переименование очищает заголовок', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { title: '  ' }, 2000);
    const g = L.getTask(t, 'a');
    assert.equal(g.title, '', 'clarifyTask принимает пустой заголовок');
  });
  it('чужая и удалённая задачи — null', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    assert.equal(L.clarifyTask(t, 'zzz', { status: 'todo' }, 2000), null);
    L.removeTask(t, 'a', 2000);
    assert.equal(L.clarifyTask(t, 'a', { status: 'todo' }, 3000), null);
  });
  it('estMin: ставится через patch, клампится 0..59999, метки обновляются', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { estMin: 90 }, 2000);
    assert.equal(L.getTask(t, 'a').estMin, 90);
    assert.equal(L.getTask(t, 'a').ts, 2000);
    L.clarifyTask(t, 'a', { estMin: -5 }, 3000);
    assert.equal(L.getTask(t, 'a').estMin, 0);
    L.clarifyTask(t, 'a', { estMin: 999999 }, 4000);
    assert.equal(L.getTask(t, 'a').estMin, 59999);
    assert.equal(L.getTask(t, 'a').ts, 4000);
  });
  it('sumKids: ставится через patch, по умолчанию авто-сумма', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    assert.equal(L.getTask(t, 'a').sumKids, true, 'новая задача суммирует');
    L.clarifyTask(t, 'a', { sumKids: false }, 2000);
    assert.equal(L.getTask(t, 'a').sumKids, false);
    assert.equal(L.getTask(t, 'a').ts, 2000);
    L.clarifyTask(t, 'a', { sumKids: true }, 3000);
    assert.equal(L.getTask(t, 'a').sumKids, true);
    L.clarifyTask(t, 'a', {}, 4000);
    assert.equal(L.getTask(t, 'a').sumKids, true, 'пустой patch флаг не трогает');
  });
});

describe('готово / вернуть / удалить', () => {
  it('complete и reopen', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.completeTask(t, 'a', 2000);
    assert.equal(L.getTask(t, 'a').status, 'done');
    assert.equal(L.doneList(t).length, 1);
    L.reopenTask(t, 'a', 3000);
    assert.equal(L.getTask(t, 'a').status, 'todo');
    assert.equal(L.getTask(t, 'a').doneAt, 0);
  });
  it('reopen не-done возвращает как есть', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    const r = L.reopenTask(t, 'a', 2000);
    assert.equal(r.status, 'todo');
  });
  it('удаление — tombstone, списки его не видят', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { status: 'todo' }, 1500);
    L.removeTask(t, 'a', 2000);
    const g = L.getTask(t, 'a');
    assert.equal(g.deleted, true);
    assert.equal(L.todoList(t).length, 0);
    assert.equal(L.todoCount(t), 0);
  });
  it('операции над чужими — null', () => {
    const t = L.blankTasks();
    assert.equal(L.completeTask(t, 'z', 1), null);
    assert.equal(L.reopenTask(t, 'z', 1), null);
    assert.equal(L.removeTask(t, 'z', 1), null);
  });
  it('removeBranch: ветка целиком tombstone, соседи не тронуты (v280)', () => {
    const t = L.blankTasks();
    mk(t, 'P', 1000, { id: 'p' });
    mk(t, 'K1', 2000, { id: 'k1', indent: 1 });
    mk(t, 'V', 3000, { id: 'v', indent: 2 });
    mk(t, 'K2', 4000, { id: 'k2', indent: 1 });
    mk(t, 'S', 5000, { id: 's', indent: 2 });
    mk(t, 'Q', 6000, { id: 'q' });
    const order = ['p', 'k1', 'v', 'k2', 's', 'q'].map((id) => L.getTask(t, id));
    assert.deepEqual(L.branchIds(order, 'p'), ['p', 'k1', 'v', 'k2', 's']);
    assert.deepEqual(L.branchIds(order, 'k1'), ['k1', 'v']);
    assert.deepEqual(L.branchIds(order, 'q'), ['q']);
    assert.deepEqual(L.branchIds(order, 'nope'), []);
    assert.deepEqual(L.branchIds(null, 'p'), []);
    const removed = L.removeBranch(order, 'p', 9000);
    assert.deepEqual(removed, ['p', 'k1', 'v', 'k2', 's']);
    for (const id of removed) {
      assert.equal(L.getTask(t, id).deleted, true, id + ' не удалена');
      assert.equal(L.getTask(t, id).ts, 9000);
    }
    assert.ok(!L.getTask(t, 'q').deleted);
    assert.deepEqual(L.removeBranch(order, 'p', 9500), [], 'повтор — no-op');
    assert.deepEqual(L.removeBranch(null, 'p', 1), []);
  });
});

describe('выпиленное: фокус и нарезка', () => {
  it('нарезка выпилена: setSlices/completeSlice отсутствуют в API', () => {
    assert.equal(L.setSlices, undefined);
    assert.equal(L.completeSlice, undefined);
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    const n = L.normalizeTask({ id: 'x', title: 'С', slicesTotal: 5, slicesDone: 2 });
    assert.equal(n.slicesTotal, undefined);
    assert.equal(n.slicesDone, undefined);
  });
  it('поле frog выпилено: setFrog отсутствует в API (старые данные чистятся нормализацией)', () => {
    assert.equal(L.setFrog, undefined);
    assert.equal(typeof L.setFrog, 'undefined');
  });
  it('todo: frog не пишется и не влияет на порядок', () => {
    const t = L.blankTasks();
    mk(t, 'Обычное', 1000, { id: 'a' });
    mk(t, 'Второе', 2000, { id: 'b' });
    L.clarifyTask(t, 'a', { status: 'todo', frog: true }, 3000);
    L.clarifyTask(t, 'b', { status: 'todo' }, 3000);
    assert.equal(L.getTask(t, 'a').frog, undefined);
    const nx = L.todoList(t);
    assert.equal(nx[0].id, 'a');
    assert.equal(nx[1].id, 'b');
  });
  it('порядок живых — по времени создания', () => {
    const t = L.blankTasks();
    mk(t, 'Второе', 2000, { id: 'b' });
    mk(t, 'Первое', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { status: 'todo' }, 3000);
    L.clarifyTask(t, 'b', { status: 'todo' }, 3000);
    const nx = L.todoList(t);
    assert.equal(nx[0].id, 'a');
    assert.equal(nx[1].id, 'b');
  });
  it('UMD: в браузере ставит window.EBLogic', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/logic.js'), 'utf8');
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    assert.ok(sandbox.window.EBLogic);
    assert.equal(typeof sandbox.window.EBLogic.createTask, 'function');
  });
});

describe('списки и фокус', () => {
  it('списки по статусам, живые по времени', () => {
    const t = L.blankTasks();
    mk(t, 'Позже', 2000, { id: 'b' });
    mk(t, 'Раньше', 1000, { id: 'a' });
    const ib = L.todoList(t);
    assert.equal(ib[0].id, 'a');
    L.clarifyTask(t, 'a', { status: 'done' }, 3000);
    assert.equal(L.todoList(t).length, 1);
    assert.equal(L.doneList(t).length, 1);
    assert.equal(L.todoCount(t), 1);
    t.push({ id: 'z', title: '', status: 'todo', indent: 0, createdAt: 0, updatedAt: 3000, ts: 3000, deleted: false });
    assert.equal(L.todoCount(t), 1, 'задача без текста не считается живой');
  });
  it('done сортируется свежими первыми', () => {
    const t = L.blankTasks();
    mk(t, 'Старое', 1000, { id: 'a' });
    mk(t, 'Новое', 1000, { id: 'b' });
    L.completeTask(t, 'a', 2000);
    L.completeTask(t, 'b', 3000);
    assert.equal(L.doneList(t)[0].id, 'b');
  });
  it('waiting/someday/project/focusTask удалены из API', () => {
    assert.equal(L.waitingList, undefined);
    assert.equal(L.somedayList, undefined);
    assert.equal(L.focusTask, undefined);
    const n = L.normalizeTask({ id: 'x', title: 'Старая', status: 'waiting', project: 'Дом' });
    assert.equal(n.status, 'todo', 'старый waiting гасится в todo');
    assert.equal(n.project, undefined);
    assert.equal(L.normalizeTask({ id: 'i', title: 'С', status: 'inbox' }).status, 'todo', 'старый inbox маппится в todo');
    assert.equal(L.normalizeTask({ id: 'n', title: 'С', status: 'next' }).status, 'todo', 'старый next маппится в todo');
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { status: 'someday' }, 2000);
    assert.equal(L.getTask(t, 'a').status, 'todo', 'someday игнорируется');
  });
  it('stats считает всё', () => {
    const t = L.blankTasks();
    mk(t, 'I', 1000, { id: 'i' });
    mk(t, 'N', 1000, { id: 'n' });
    mk(t, 'D', 1000, { id: 'd' });
    L.clarifyTask(t, 'n', { status: 'todo' }, 2000);
    L.completeTask(t, 'd', 2000);
    t.push({ id: 'z', title: '', status: 'todo', indent: 0, createdAt: 5000, updatedAt: 1000, ts: 1000, deleted: false });
    const st = L.stats(t);
    assert.deepEqual(st, { todo: 2, done: 1 });
  });
  it('shareText: пусто и с данными', () => {
    assert.equal(L.shareText(L.blankTasks()), '');
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'f' });
    L.clarifyTask(t, 'f', { status: 'todo' }, 2000);
    const txt = L.shareText(t);
    assert.equal(txt, '- Дело');
  });
  it('shareText: как на экране — порядок, отступы, выполненные ниже', () => {
    const t = L.blankTasks();
    mk(t, 'Верх', 1000, { id: 'a' });
    mk(t, 'Внутрь', 2000, { id: 'b', indent: 1 });
    mk(t, 'Старая', 3000, { id: 'old' });
    mk(t, 'Новая', 4000, { id: 'new' });
    L.completeTask(t, 'old', 5000);
    L.completeTask(t, 'new', 9000);
    const lines = L.shareText(t).split('\n');
    assert.deepEqual(lines, [
      '- Верх',
      '  - Внутрь',
      '',
      'Выполнено:',
      '- Новая',
      '- Старая'
    ]);
  });

  it('v243: порядок шаринга переживает могилы без createdAt (баг «Поделиться списком»)', () => {
    // min-могилы после «Сжать удалённые»: normalizeTask возвращает их
    // ранним выходом БЕЗ createdAt — старый компаратор давал NaN
    // и sort не упорядочивал (шаринг отдавал порядок массива).
    const t = [];
    for (let i = 0; i < 6; i++) {
      t.push({ id: 'min-tomb-' + i, deleted: true, ts: 1000 + i, updatedAt: 1000 + i, min: true });
    }
    mk(t, 'Верх', 1000, { id: 'a' });
    mk(t, 'Середина', 2000, { id: 'b' });
    mk(t, 'Низ', 3000, { id: 'c' });
    t.splice(3, 0, { id: 'min-tomb-x', deleted: true, ts: 2000, updatedAt: 2000, min: true });
    t.splice(5, 0, { id: 'min-tomb-y', deleted: true, ts: 3000, updatedAt: 3000, min: true });
    const outLive = L.normalizeTasks(t).filter((x) => !x.deleted);
    assert.deepEqual(outLive.map((x) => x.id), ['a', 'b', 'c'],
      'normalizeTasks: живые не в c-порядке');
    assert.deepEqual(L.shareText(t).split('\n'), ['- Верх', '- Середина', '- Низ'],
      'shareText: порядок не как на экране');
    const mLive = L.mergeTasks(t, t).filter((x) => !x.deleted);
    assert.deepEqual(mLive.map((x) => x.id), ['a', 'b', 'c'],
      'mergeTasks: живые не в c-порядке');
  });
});

describe('отправка папки (FR-104): время, список папок, текст', () => {
  /* Дерево: Папка > (Дело 30м, Влож. > Глубокая 1ч, Пустая-граница);
   * ниже — соседняя строка, которую грабля перепрыгивания не должна
   * захватить. */
  function seed() {
    const t = L.blankTasks();
    mk(t, 'Папка', 1000, { id: 'p', indent: 0, estMin: 99 });
    mk(t, 'Дело', 2000, { id: 'c1', indent: 1, estMin: 30 });
    mk(t, 'Влож.', 3000, { id: 'c2', indent: 1 });
    mk(t, 'Глубокая', 4000, { id: 'c3', indent: 2, estMin: 60 });
    mk(t, '', 5000, { id: 'gap', indent: 1, allowEmpty: true });
    mk(t, 'Сосед', 6000, { id: 's', indent: 0, estMin: 15 });
    return t;
  }

  describe('estMinAt', () => {
    it('лист: своё estMin; без индекса/пустой массив — 0', () => {
      const t = seed();
      const live = L.normalizeTasks(t).filter((x) => !x.deleted && !x.planDate && x.status !== 'done');
      const iC1 = live.findIndex((x) => x.id === 'c1');
      assert.equal(L.estMinAt(live, iC1), 30);
      assert.equal(L.estMinAt(live, 0), 60 + 30, 'родитель: сумма первого вложения');
      assert.equal(L.estMinAt([], 0), 0);
      assert.equal(L.estMinAt(live, null), 0);
      assert.equal(L.estMinAt(undefined, 0), 0);
    });
    it('сумма по уровню indent+1 с рекурсией: вложенный родитель даёт итог вложенных', () => {
      const t = seed();
      const live = L.normalizeTasks(t).filter((x) => !x.deleted && !x.planDate && x.status !== 'done');
      const iC2 = live.findIndex((x) => x.id === 'c2');
      /* Влож. — сумма Глубокой (60), Папка — 30 + 60 = 90, не 99 своя. */
      assert.equal(L.estMinAt(live, iC2), 60, 'вложенный-родитель: сумма дочки');
      assert.equal(L.estMinAt(live, 0), 90, 'итог по всем своим, не своё estMin');
    });
    it('снятый sumKids: родитель показывает своё estMin, поддерево не считается', () => {
      const t = seed();
      L.clarifyTask(t, 'p', { sumKids: false }, 7000);
      const live = L.normalizeTasks(t).filter((x) => !x.deleted && !x.planDate && x.status !== 'done');
      assert.equal(L.estMinAt(live, 0), 99, 'свое время при снятом флаге');
    });
    it('граница ветки: сосед после пустой-границы в сумму не входит', () => {
      const t = seed();
      const live = L.normalizeTasks(t).filter((x) => !x.deleted && !x.planDate && x.status !== 'done');
      const ids = live.map((x) => x.id);
      assert.ok(ids.indexOf('s') > ids.indexOf('gap'), 'Сосед живёт после границы');
      /* Сосед на indent 0 останавливает обход — 15 в сумму Папки не идёт. */
      assert.equal(L.estMinAt(live, 0), 90);
    });
    it('пустая строка-граница: у неё нет детей — возвращает своё (0)', () => {
      const t = seed();
      const live = L.normalizeTasks(t).filter((x) => !x.deleted && !x.planDate && x.status !== 'done');
      const iGap = live.findIndex((x) => x.id === 'gap');
      assert.equal(L.estMinAt(live, iGap), 0);
    });
  });

  describe('shareFolderList', () => {
    it('папка — живая строка с вложением С текстом; пустые детей папку не делают', () => {
      const t = seed();
      /* Родитель только из пустых детей: на экране ▶ стоит, текста нет. */
      mk(t, 'ТолькоПустые', 6500, { id: 'tp', indent: 0 });
      mk(t, '', 6600, { id: 'tpk', indent: 1, allowEmpty: true });
      const ids = L.shareFolderList(t).map((x) => x.id);
      assert.ok(ids.includes('p'), 'Папка с детьми-текстом должна предлагаться');
      assert.ok(!ids.includes('c1'), 'лист папкой не является');
      assert.ok(!ids.includes('s'), 'Сосед без вложений не папка');
      assert.ok(!ids.includes('tp'), 'папка только из пустых детей не предлагается');
    });
    it('нет папок — пустой массив', () => {
      const t = L.blankTasks();
      mk(t, 'Одно', 1000, { id: 'a' });
      mk(t, '', 2000, { id: 'b', indent: 1, allowEmpty: true });
      /* b пустая — a папкой не считается, других строк нет. */
      assert.deepEqual(L.shareFolderList(t), []);
      assert.deepEqual(L.shareFolderList(L.blankTasks()), []);
    });
    it('могилы, планы и выполненные в список не идут', () => {
      const t = seed();
      mk(t, 'Мертвец', 7000, { id: 'dead' });
      L.removeTask(t, 'dead', 7100);
      /* План-лист (без детей): его строка не должна фигурировать. */
      mk(t, 'План', 8000, { id: 'pl', indent: 0 });
      L.clarifyTask(t, 'pl', { planDate: '01.01.2030' }, 8200);
      mk(t, 'Готово', 9000, { id: 'dn' });
      L.completeTask(t, 'dn', 9100);
      /* c2 — папка по-настоящему (дочка Глубокая с текстом), s — нет. */
      const ids = L.shareFolderList(t).map((x) => x.id);
      assert.deepEqual(ids.sort(), ['c2', 'p'],
        'папкой считается только живая неплановая с текстовым вложением');
    });
    it('порядок — экранный (createdAt), title как у строки', () => {
      const t = L.blankTasks();
      mk(t, 'Вторая', 2000, { id: 'b' });
      mk(t, 'Дочь', 2100, { id: 'bk', indent: 1 });
      mk(t, 'Первая', 1000, { id: 'a' });
      mk(t, 'Дочь2', 1100, { id: 'ak', indent: 1 });
      const list = L.shareFolderList(t);
      assert.deepEqual(list.map((x) => x.id), ['a', 'b']);
      assert.equal(list[0].title, 'Первая');
    });
    it('глубокие вложения (до MAX_INDENT=8) видят папку', () => {
      const t = L.blankTasks();
      mk(t, 'Корень', 1000, { id: 'r', indent: 0 });
      mk(t, 'Шаг', 1100, { id: 'd1', indent: 1 });
      for (let i = 2; i <= 8; i++) mk(t, 'Шаг' + i, 1100 + i, { id: 'd' + i, indent: i });
      mk(t, 'Текст', 1200, { id: 'leaf', indent: 9, allowEmpty: false });
      /* leaf на уровне 9 — за потолком; вложением считаем текст на 8. */
      L.clarifyTask(t, 'd8', { title: 'Глубокий текст' }, 1300);
      const ids = L.shareFolderList(t).map((x) => x.id);
      assert.ok(ids.includes('r'), 'глубина не прячет корень-папку');
      assert.ok(ids.includes('d7'), 'папка с дочкой-текстом на глубине видна');
      assert.ok(!ids.includes('leaf'), 'одиночная глубокая строка не папка');
    });
  });

  describe('shareFolderText', () => {
    it('корень + живые вложения, отступы от корня (2 пробела/уровень)', () => {
      const txt = L.shareFolderText(seed(), 'p', false);
      assert.equal(txt, [
        '- Папка',
        '  - Дело',
        '  - Влож.',
        '    - Глубокая'
      ].join('\n'), 'пустая граница не печатается, но держит ветку');
    });
    it('метки времени: fmtDur в скобках, у 0 скобок нет', () => {
      const t = seed();
      /* Между границей (5000) и Соседом (6000) — своя строка папки. */
      mk(t, 'БезВремени', 5500, { id: 'c4', indent: 1 });
      const withT = L.shareFolderText(t, 'p', true).split('\n');
      assert.equal(withT[1], '  - Дело (30м)');
      assert.equal(withT[2], '  - Влож. (1ч)', 'у родителя авто-сумма 60м = 1ч');
      assert.equal(withT[3], '    - Глубокая (1ч)');
      assert.equal(withT[4], '  - БезВремени', '0 — без скобок');
    });
    it('без флага — меток нет вообще', () => {
      const txt = L.shareFolderText(seed(), 'p', false);
      assert.ok(!/\(\d/.test(txt), 'withTimes=false не должен добавлять скобки');
    });
    it('снятый sumKids: у родителя своё время, не сумма', () => {
      const t = seed();
      L.clarifyTask(t, 'p', { sumKids: false }, 7000);
      const line = L.shareFolderText(t, 'p', true).split('\n')[0];
      assert.equal(line, '- Папка (1ч 39м)', '99 мин по fmtDur, поддерево не суммируется');
    });
    it('чужой/мёртвый/плановый id — пустая строка', () => {
      const t = seed();
      mk(t, 'Мертвец', 7000, { id: 'dead' });
      L.removeTask(t, 'dead', 7100);
      assert.equal(L.shareFolderText(t, 'nope', true), '');
      assert.equal(L.shareFolderText(t, 'dead', true), '');
      assert.equal(L.shareFolderText(t, null, true), '');
      mk(t, 'План', 8000, { id: 'pl' });
      L.clarifyTask(t, 'pl', { planDate: '01.01.2030' }, 8200);
      assert.equal(L.shareFolderText(t, 'pl', true), '');
    });
    it('граница-пустая не пускает чужих детей: текст обрывается у соседа', () => {
      const t = seed();
      const txt = L.shareFolderText(t, 'p', false);
      assert.ok(!txt.includes('Сосед'), 'сосед папки не попадает в текст');
      assert.ok(txt.includes('Глубокая'), 'свои вложения внутри');
      /* Сосед сам — папкой не является, но его собственный текст отдаётся. */
      const sTxt = L.shareFolderText(t, 's', false);
      assert.equal(sTxt, '- Сосед');
    });
    it('пустые строки-терминаторы печатаются как текст (свой смысл ветки)', () => {
      const t = L.blankTasks();
      mk(t, 'Папка', 1000, { id: 'p' });
      mk(t, '', 2000, { id: 'inner', indent: 1, allowEmpty: true });
      mk(t, 'Вторая', 3000, { id: 'p2' });
      /* inner — пустая, у неё title '' — не печатается (фильтр как shareText),
       * но её ветка в текст не попадает: после неё — новый уровень 0. */
      const txt = L.shareFolderText(t, 'p', false);
      assert.equal(txt, '- Папка');
      assert.ok(!txt.includes('Вторая'), 'граница-пустая удержала чужую строку');
    });
  });
});

describe('поиск', () => {
  function seed() {
    const t = L.blankTasks();
    mk(t, 'Купить молоко', 1000, { id: 'a' });
    mk(t, 'Ёлка и ель', 2000, { id: 'b' });
    mk(t, 'МОЛОКО убежало', 3000, { id: 'c' });
    mk(t, '', 4000, { id: 'e', allowEmpty: true });
    return t;
  }
  it('пустой запрос — пусто', () => {
    assert.deepEqual(L.searchTasks(seed(), ''), []);
    assert.deepEqual(L.searchTasks(seed(), '   '), []);
  });
  it('регистр не важен, порядок — как на экране', () => {
    assert.deepEqual(L.searchTasks(seed(), 'молоко'), ['a', 'c']);
  });
  it('ё равно е', () => {
    assert.deepEqual(L.searchTasks(seed(), 'елка'), ['b']);
    assert.deepEqual(L.searchTasks(seed(), 'ЁЛКА'), ['b']);
  });
  it('пустые и удалённые не ищутся', () => {
    const t = seed();
    L.removeTask(t, 'a', 5000);
    assert.deepEqual(L.searchTasks(t, 'молоко'), ['c']);
  });
  it('не-массив и мусор — пусто', () => {
    assert.deepEqual(L.searchTasks(null, 'x'), []);
  });
});

describe('поиск памятных дат (FR-109)', () => {
  function seed() {
    return [
      { id: 'm1', short: 'Дед Мороз', lastName: 'Иванов', firstName: 'Иван',
        middleName: 'Иванович', relation: 'дед', deleted: false },
      { id: 'm2', short: '', lastName: 'Петрова', firstName: 'Анна',
        middleName: '', relation: 'бабушка', deleted: false },
      { id: 'm3', short: 'Ёжик', lastName: 'Ёлкин', firstName: 'Ён',
        middleName: '', relation: '', deleted: false },
      { id: 'm4', short: 'Удалённый', lastName: 'Мёртвый', firstName: 'Ён',
        relation: 'тест', deleted: true }
    ];
  }
  it('пустой запрос и не-массив — пусто', () => {
    assert.deepEqual(L.searchMemorials(seed(), ''), []);
    assert.deepEqual(L.searchMemorials(seed(), '   '), []);
    assert.deepEqual(L.searchMemorials(null, 'x'), []);
  });
  it('регистр не важен, ё=е — как searchTasks', () => {
    assert.deepEqual(L.searchMemorials(seed(), 'ЁЖИК'), ['m3']);
    assert.deepEqual(L.searchMemorials(seed(), 'ежик'), ['m3']);
    assert.deepEqual(L.searchMemorials(seed(), 'ПЕТРОВА'), ['m2']);
  });
  it('ищет по short, ФИО и relation', () => {
    assert.deepEqual(L.searchMemorials(seed(), 'дед мороз'), ['m1']);
    assert.deepEqual(L.searchMemorials(seed(), 'иванович'), ['m1']);
    assert.deepEqual(L.searchMemorials(seed(), 'бабушка'), ['m2']);
    assert.deepEqual(L.searchMemorials(seed(), 'анна'), ['m2']);
    assert.deepEqual(L.searchMemorials(seed(), 'петрова анна'), ['m2']);
  });
  it('могилы не ищутся', () => {
    assert.deepEqual(L.searchMemorials(seed(), 'удалённый'), []);
    assert.deepEqual(L.searchMemorials(seed(), 'мёртвый'), []);
    assert.deepEqual(L.searchMemorials(seed(), 'тест'), []);
  });
  it('порядок id — порядок массива', () => {
    assert.deepEqual(L.searchMemorials(seed(), 'н'), ['m1', 'm2', 'm3']);
  });
  it('пустые поля не дают «undefined» в тексте', () => {
    const list = [{ id: 'm5', lastName: 'Сидоров', firstName: 'Пётр', deleted: false }];
    assert.deepEqual(L.searchMemorials(list, 'undefined'), []);
    assert.deepEqual(L.searchMemorials(list, 'сидоров'), ['m5']);
  });
});

describe('восстановление с tombstone', () => {
  function task(id, title, ts) {
    return { id: id, title: title, status: 'todo', indent: 0, createdAt: ts, updatedAt: ts, ts: ts, deleted: false };
  }
  it('пропавшие хоронятся со свежей меткой', () => {
    const cur = [task('a', 'A', 100), task('b', 'B', 200)];
    const out = L.restoreWithTombstones(cur, [task('a', 'A', 100)], 9000);
    assert.equal(out.length, 2);
    const tomb = out.filter((t) => t.id === 'b')[0];
    assert.equal(tomb.deleted, true);
    assert.equal(tomb.ts, 9000);
  });
  it('присутствующие едут как есть, удалённые не дублируются', () => {
    const cur = [task('a', 'A', 100), { id: 'z', title: '', status: 'todo', indent: 0, createdAt: 50, updatedAt: 50, ts: 50, deleted: true }];
    const out = L.restoreWithTombstones(cur, [task('a', 'A!', 300)], 9000);
    assert.equal(out.length, 2);
    assert.equal(out.filter((t) => t.id === 'a')[0].title, 'A!');
  });
  it('пустая копия хоронит всех живых', () => {
    const out = L.restoreWithTombstones([task('a', 'A', 100)], [], 9000);
    assert.equal(out.length, 1);
    assert.equal(out[0].deleted, true);
  });
});

describe('нормализация', () => {
  it('normalizeTask отбрасывает мусор', () => {
    assert.equal(L.normalizeTask(null), null);
    assert.equal(L.normalizeTask(42), null);
    assert.equal(L.normalizeTask({ title: 'без id' }), null);
  });
  it('битые поля приводятся к форме', () => {
    const n = L.normalizeTask({ id: 'a', title: 123, status: 'todo', slicesTotal: 'x', slicesDone: 99, frog: 1 });
    assert.equal(n.title, '123');
    assert.equal(n.status, 'todo');
    assert.equal(n.slicesTotal, undefined);
    assert.equal(n.slicesDone, undefined);
    assert.equal(n.frog, undefined);
  });
  it('estMin: мусор и потолки, новая задача без времени', () => {
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', estMin: '75' }).estMin, 75);
    assert.equal(L.normalizeTask({ id: 'a', title: 'x' }).estMin, 0);
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', estMin: 'abc' }).estMin, 0);
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', estMin: -3 }).estMin, 0);
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', estMin: 70000 }).estMin, 59999);
    assert.equal(L.normalizeTask({ id: 'a', title: 'x' }).sumKids, true, 'по умолчанию авто-сумма');
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', sumKids: false }).sumKids, false, 'отказ переживает нормализацию');
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', sumKids: 0 }).sumKids, true, 'только явный false отключает');
    assert.equal(L.normalizeTask({ id: 'a', title: 'x', sumKids: 1 }).sumKids, true);
    assert.equal(mk([], 'Дело', 1000).estMin, 0);
  });
  it('fmtDur: метка в углу строки', () => {
    assert.equal(L.fmtDur(0), '');
    assert.equal(L.fmtDur(undefined), '');
    assert.equal(L.fmtDur(-10), '');
    assert.equal(L.fmtDur(30), '30м');
    assert.equal(L.fmtDur(60), '1ч');
    assert.equal(L.fmtDur(90), '1ч 30м');
    assert.equal(L.fmtDur(600), '10ч');
    assert.equal(L.fmtDur(125), '2ч 5м');
  });
  it('done без doneAt берёт updatedAt, не-done обнуляет', () => {
    const d = L.normalizeTask({ id: 'a', title: 'T', status: 'done', updatedAt: 500 });
    assert.equal(d.doneAt, 500);
    const n = L.normalizeTask({ id: 'b', title: 'T', status: 'todo', doneAt: 500 });
    assert.equal(n.doneAt, 0);
  });
  it('normalizeTasks: не-массив, дубли, сортировка', () => {
    assert.deepEqual(L.normalizeTasks(null), []);
    assert.deepEqual(L.normalizeTasks({}), []);
    const out = L.normalizeTasks([
      { id: 'b', title: 'B', createdAt: 2000 },
      { id: 'a', title: 'A', createdAt: 1000 },
      { id: 'a', title: 'A2', createdAt: 1000 },
      { title: 'без id' }
    ]);
    assert.equal(out.length, 2);
    assert.equal(out[0].id, 'a');
  });
});

describe('слияние LWW', () => {
  it('свежая ts побеждает, равные — локальная', () => {
    const l = { id: 'a', title: 'Лок', ts: 100 };
    const r = { id: 'a', title: 'Удал', ts: 200 };
    assert.equal(L.mergeTask(l, r).title, 'Удал');
    assert.equal(L.mergeTask(r, l).title, 'Удал');
    const e = { id: 'a', title: 'Лок', ts: 100 };
    const q = { id: 'a', title: 'Удал', ts: 100 };
    assert.equal(L.mergeTask(e, q).title, 'Лок');
    /* Регресс v64: cloneTask терял estMin — слияние стирало ВСЕ метки
     * времени (в т.ч. при равных ts), включая файл на сервере. */
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 1, estMin: 45 },
      { id: 'a', title: 'R', ts: 2 }).estMin, 0, 'победа remote без времени');
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 2, estMin: 45 },
      { id: 'a', title: 'R', ts: 1 }).estMin, 45, 'победа local с временем');
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 2, estMin: 45 },
      { id: 'a', title: 'R', ts: 2 }).estMin, 45, 'равные ts — локальное время не теряется');
    const me = L.mergeTasks(
      [{ id: 'x', title: 'X', ts: 1, createdAt: 1, updatedAt: 1, estMin: 30 }],
      [{ id: 'y', title: 'Y', ts: 1, createdAt: 2, updatedAt: 1, estMin: 15 }]);
    assert.equal(me[0].estMin, 30, 'mergeTasks сохранил время x');
    assert.equal(me[1].estMin, 15, 'mergeTasks сохранил время y');
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 2, sumKids: false },
      { id: 'a', title: 'R', ts: 1 }).sumKids, false, 'слияние несёт отказ от суммы');
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 1 },
      { id: 'a', title: 'R', ts: 2, sumKids: false }).sumKids, false, 'победа remote с отказом');
  });
  it('mergeTasks объединяет наборы', () => {
    const a = [{ id: 'x', title: 'X', status: 'todo', ts: 100, createdAt: 100, updatedAt: 100 }];
    const b = [{ id: 'y', title: 'Y', status: 'todo', ts: 100, createdAt: 200, updatedAt: 100 }];
    const m = L.mergeTasks(a, b);
    assert.equal(m.length, 2);
    assert.equal(m[0].id, 'x');
  });
  it('удаление побеждает только свежей меткой', () => {
    const live = [{ id: 'a', title: 'Жива', ts: 100, createdAt: 100, updatedAt: 100 }];
    const dead = [{ id: 'a', title: 'Жива', ts: 200, deleted: true, createdAt: 100, updatedAt: 200 }];
    assert.equal(L.mergeTasks(live, dead)[0].deleted, true);
    assert.equal(L.mergeTasks(dead, live)[0].deleted, true);
    const oldDead = [{ id: 'a', title: 'Жива', ts: 50, deleted: true, createdAt: 100, updatedAt: 50 }];
    assert.equal(L.mergeTasks(live, oldDead)[0].deleted, false);
  });
  it('tasksEqual и isTasksEmpty', () => {
    const a = [{ id: 'x', title: 'X', ts: 1, createdAt: 1, updatedAt: 1 }];
    const b = [{ id: 'x', title: 'X', ts: 1, createdAt: 1, updatedAt: 1 }];
    assert.equal(L.tasksEqual(a, b), true);
    assert.equal(L.tasksEqual(a, []), false);
    assert.equal(L.isTasksEmpty([]), true);
    assert.equal(L.isTasksEmpty([{ id: 'x', deleted: true, ts: 1 }]), true);
    assert.equal(L.isTasksEmpty(a), false);
    assert.equal(L.isTasksEmpty([{ id: 'e', title: '', ts: 1, createdAt: 1, updatedAt: 1 }]), false,
      'задача с пустым текстом — это данные, а не пустое состояние');
  });
  it('mergeDecision: пустое не затирает', () => {
    assert.equal(L.mergeDecision({ tasks: [], updatedAt: 100 }, { tasks: [{ id: 'a', title: 'T' }], updatedAt: 50 }), 'pull');
    assert.equal(L.mergeDecision({ tasks: [{ id: 'a', title: 'T' }], updatedAt: 50 }, { tasks: [], updatedAt: 100 }), 'push');
    assert.equal(L.mergeDecision({ tasks: [{ id: 'a', title: 'T' }], updatedAt: 200 }, { tasks: [{ id: 'b', title: 'U' }], updatedAt: 100 }), 'push');
    assert.equal(L.mergeDecision({ tasks: [{ id: 'a', title: 'T' }], updatedAt: 100 }, { tasks: [{ id: 'b', title: 'U' }], updatedAt: 200 }), 'pull');
    assert.equal(L.mergeDecision({ tasks: [{ id: 'a', title: 'T' }], updatedAt: 100 }, { tasks: [{ id: 'b', title: 'U' }], updatedAt: 100 }), 'in-sync');
  });
});

describe('отступ (группы)', () => {
  it('createTask берёт indent из opts, по умолчанию 0', () => {
    const t = L.blankTasks();
    const a = mk(t, 'Верх', 1000, { id: 'a' });
    const b = mk(t, 'Внутрь', 2000, { id: 'b', indent: 1 });
    assert.equal(a.indent, 0);
    assert.equal(b.indent, 1);
  });
  it('setIndent ставит уровень, клампит 0..8, ставит ts', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    assert.equal(L.setIndent(t, 'a', 1, 2000).indent, 1);
    assert.equal(L.setIndent(t, 'a', 99, 3000).indent, 8);
    assert.equal(L.setIndent(t, 'a', -5, 4000).indent, 0);
    assert.equal(L.getTask(t, 'a').ts, 4000);
    assert.equal(L.setIndent(t, 'nope', 1, 5000), null);
    L.removeTask(t, 'a', 6000);
    assert.equal(L.setIndent(t, 'a', 1, 7000), null);
  });
  it('clarify принимает patch.indent', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    L.clarifyTask(t, 'a', { indent: 2 }, 2000);
    assert.equal(L.getTask(t, 'a').indent, 2);
  });
  it('нормализация чинит мусор indent', () => {
    assert.equal(L.normalizeTask({ id: 'a', title: 'T', indent: 'x' }).indent, 0);
    assert.equal(L.normalizeTask({ id: 'a', title: 'T', indent: -2 }).indent, 0);
    assert.equal(L.normalizeTask({ id: 'a', title: 'T', indent: 99 }).indent, 8);
    assert.equal(L.normalizeTask({ id: 'a', title: 'T' }).indent, 0);
  });
  it('слияние везёт indent свежей версии', () => {
    const m = L.mergeTasks(
      [{ id: 'a', title: 'A', ts: 100, createdAt: 100, updatedAt: 100, indent: 0 }],
      [{ id: 'a', title: 'A', ts: 200, createdAt: 100, updatedAt: 200, indent: 1 }]
    );
    assert.equal(m[0].indent, 1);
    assert.equal(L.tasksEqual(
      [{ id: 'a', title: 'A', ts: 1, createdAt: 1, updatedAt: 1, indent: 0 }],
      [{ id: 'a', title: 'A', ts: 1, createdAt: 1, updatedAt: 1, indent: 1 }]
    ), false);
  });
  it('completeBranch выполняет ветку целиком, doneAt убывает', () => {
    const t = L.blankTasks();
    mk(t, 'P', 1000, { id: 'p' });
    mk(t, 'K1', 2000, { id: 'k1', indent: 1 });
    mk(t, 'K2', 3000, { id: 'k2', indent: 1 });
    mk(t, 'Q', 4000, { id: 'q' });
    const order = [L.getTask(t, 'p'), L.getTask(t, 'k1'), L.getTask(t, 'k2'), L.getTask(t, 'q')];
    assert.deepEqual(L.completeBranch(order, 'p', 9000), ['p', 'k1', 'k2']);
    assert.equal(L.getTask(t, 'q').status, 'todo');
    assert.ok(L.getTask(t, 'p').doneAt > L.getTask(t, 'k1').doneAt);
    assert.ok(L.getTask(t, 'k1').doneAt > L.getTask(t, 'k2').doneAt);
    assert.equal(L.completeBranch(order, 'nope', 9000).length, 0);
    assert.deepEqual(L.completeBranch(null, 'p', 9000), []);
  });
  it('reopenBranch возвращает ветку целиком: дети к родителю', () => {
    const t = L.blankTasks();
    mk(t, 'P', 1000, { id: 'p' });
    mk(t, 'K1', 2000, { id: 'k1', indent: 1 });
    mk(t, 'K2', 3000, { id: 'k2', indent: 2 });
    mk(t, 'Q', 4000, { id: 'q' });
    const order = [L.getTask(t, 'p'), L.getTask(t, 'k1'), L.getTask(t, 'k2'), L.getTask(t, 'q')];
    L.completeBranch(order, 'p', 9000);
    assert.deepEqual(L.reopenBranch(t, 'p', 9500), ['p', 'k1', 'k2']);
    assert.equal(L.getTask(t, 'p').status, 'todo');
    assert.equal(L.getTask(t, 'k1').status, 'todo');
    assert.equal(L.getTask(t, 'k2').status, 'todo');
    assert.equal(L.getTask(t, 'q').status, 'todo');
    assert.equal(L.getTask(t, 'p').doneAt, 0);
  });
  it('reopenBranch останавливается на соседе, живых пропускает', () => {
    const t = L.blankTasks();
    mk(t, 'A', 1000, { id: 'a' });
    mk(t, 'B', 2000, { id: 'b', indent: 1 });
    mk(t, 'C', 3000, { id: 'c' });
    L.getTask(t, 'a').status = 'done';
    L.getTask(t, 'b').status = 'done';
    L.getTask(t, 'c').status = 'done';
    assert.deepEqual(L.reopenBranch(t, 'b', 9999), ['b']);
    assert.equal(L.getTask(t, 'a').status, 'done');
    assert.equal(L.getTask(t, 'c').status, 'done');
    const u = L.blankTasks();
    mk(u, 'P', 1000, { id: 'p' });
    mk(u, 'K', 2000, { id: 'k', indent: 1 });
    L.getTask(u, 'p').status = 'done';
    assert.deepEqual(L.reopenBranch(u, 'p', 9999), ['p']);
    assert.equal(L.getTask(u, 'k').status, 'todo');
    assert.deepEqual(L.reopenBranch(u, 'nope', 1), []);
    assert.deepEqual(L.reopenBranch(null, 'p', 1), []);
  });
  it('shareText показывает отступ пробелами', () => {
    const t = L.blankTasks();
    mk(t, 'Верх', 1000, { id: 'a' });
    mk(t, 'Внутрь', 2000, { id: 'b', indent: 1 });
    const txt = L.shareText(t);
    assert.ok(txt.includes('\n  - Внутрь'), 'нет отступа у вложенной:\n' + txt);
  });
  it('hasKids видит вложенных', () => {
    const arr = [
      { id: 'p', title: 'P', indent: 0 },
      { id: 'a', title: 'A', indent: 1 },
      { id: 'q', title: 'Q', indent: 0 }
    ];
    assert.equal(L.hasKids(arr, 0), true);
    assert.equal(L.hasKids(arr, 1), false);
    assert.equal(L.hasKids(arr, 2), false);
    assert.equal(L.hasKids(arr, 9), false);
  });
  it('isDoneShown наследует done родителя, но не соседей', () => {
    const arr = [
      { id: 'p', title: 'P', status: 'done', indent: 0 },
      { id: 'a', title: 'A', status: 'todo', indent: 1 },
      { id: 'q', title: 'Q', status: 'todo', indent: 0 },
      { id: 'b', title: 'B', status: 'todo', indent: 1 }
    ];
    assert.equal(L.isDoneShown(arr, 0), true);
    assert.equal(L.isDoneShown(arr, 1), true);
    assert.equal(L.isDoneShown(arr, 2), false);
    assert.equal(L.isDoneShown(arr, 3), false);
  });
  it('isHiddenByCollapse прячет только свою ветку', () => {
    const arr = [
      { id: 'p', title: 'P', indent: 0 },
      { id: 'a', title: 'A', indent: 1 },
      { id: 'a1', title: 'A1', indent: 2 },
      { id: 'q', title: 'Q', indent: 0 }
    ];
    assert.equal(L.isHiddenByCollapse(arr, 1, { p: true }), true);
    assert.equal(L.isHiddenByCollapse(arr, 2, { p: true }), true);
    assert.equal(L.isHiddenByCollapse(arr, 3, { p: true }), false);
    assert.equal(L.isHiddenByCollapse(arr, 1, {}), false);
    assert.equal(L.isHiddenByCollapse(arr, 2, { a: true }), true);
    assert.equal(L.isHiddenByCollapse(arr, 1, { a: true }), false);
  });
});

describe('слоты посадки при исчерпанном зазоре (v233, грабля 50)', () => {
  function task(id, ca, status) {
    return { id: id, title: id, status: status || 'todo', indent: 0,
      createdAt: ca, updatedAt: ca, doneAt: status === 'done' ? ca : 0,
      ts: ca, deleted: false };
  }
  /* Отскок 09.11.2026: блок b1..b3 уехал вниз на строку мимо x, в зазоре
   * P=10..N=15 стоят выполненные (d1=11, d2=14) — зазор исчерпан
   * (busyAt), срабатывает запасная ветка. */
  function sample() {
    return [
      task('p', 10), task('b1', 11), task('b2', 12), task('b3', 13),
      task('x', 14), task('n', 15),
      task('d1', 11, 'done'), task('d2', 14, 'done')
    ];
  }
  it('видимые встают в порядке DOM, префикс держит старую метку', () => {
    const dom = ['p', 'x', 'b1', 'b2', 'b3', 'n'];
    const slots = L.fitVisibleSlots(dom, sample());
    const got = dom.slice().sort(function (a, b) { return slots[a] - slots[b]; });
    assert.deepEqual(got, dom, 'сортировка по слотам не даёт порядок DOM — отстрел остался');
    assert.equal(slots.p, 10, 'префикс до сдвига получил новую метку (лишний ts)');
    for (let i = 1; i < dom.length; i++) {
      assert.ok(slots[dom[i]] > slots[dom[i - 1]], 'слоты не строго возрастают вдоль DOM');
    }
  });
  it('чужие метки не двигаются и их значения не берутся', () => {
    const dom = ['p', 'x', 'b1', 'b2', 'b3', 'n'];
    const tasks = sample();
    const slots = L.fitVisibleSlots(dom, tasks);
    assert.deepEqual(Object.keys(slots).sort(), ['b1', 'b2', 'b3', 'n', 'p', 'x']);
    const taken = Object.keys(slots).map(function (k) { return slots[k]; });
    assert.ok(!taken.includes(11) && !taken.includes(14), 'слот занял чужое (выполненное) значение');
    const d1 = tasks.filter(function (t) { return t.id === 'd1'; })[0];
    const d2 = tasks.filter(function (t) { return t.id === 'd2'; })[0];
    assert.equal(d1.createdAt, 11, 'чужой d1 сдвинут');
    assert.equal(d2.createdAt, 14, 'чужой d2 сдвинут');
  });
  it('без сдвига порядка — те же метки (вызывающий не трогает ts)', () => {
    const tasks = [
      task('p', 10), task('a', 11), task('b', 12), task('x', 13),
      task('n', 14), task('d', 20, 'done')
    ];
    const slots = L.fitVisibleSlots(['p', 'a', 'b', 'x', 'n'], tasks);
    assert.deepEqual(slots, { p: 10, a: 11, b: 12, x: 13, n: 14 });
  });
  it('дубликат createdAt у видимых разводится мимо чужих значений', () => {
    const tasks = [
      task('p', 10), task('a', 11), task('b', 11), task('n', 15),
      task('d', 12, 'done')
    ];
    const slots = L.fitVisibleSlots(['p', 'a', 'b', 'n'], tasks);
    assert.deepEqual(slots, { p: 10, a: 11, b: 13, n: 15 });
  });
});

describe('сжатие могил (purgeTombstones)', () => {
  function tomb(id, title, ts) {
    return { id: id, title: title, status: 'todo', estMin: 0, sumKids: true,
      indent: 0, createdAt: ts, updatedAt: ts, doneAt: 0, ts: ts, deleted: true };
  }
  it('все могилы сжимаются в маркеры, остальные целы', () => {
    const t = [
      { id: 'a', title: 'Жива', status: 'todo', ts: 100, createdAt: 100, updatedAt: 100 },
      { id: 'b', title: 'Готово', status: 'done', ts: 100, createdAt: 101, updatedAt: 100 },
      tomb('c', 'Мусор', 200),
      tomb('d', '', 200)
    ];
    assert.equal(L.purgeTombstones(t, 500), 2, 'сжаты все могилы, не только с текстом');
    assert.equal(t[0].title, 'Жива', 'живая тронута');
    assert.equal(t[1].status, 'done', 'выполненная тронута');
    assert.deepEqual(t[2], { id: 'c', deleted: true, ts: 500, updatedAt: 500, min: true });
    assert.deepEqual(t[3], { id: 'd', deleted: true, ts: 500, updatedAt: 500, min: true });
  });
  it('метка свежее (max) — забытое устройство не воскресит', () => {
    const t = [tomb('c', 'Мусор', 900)];
    L.purgeTombstones(t, 500);
    assert.equal(t[0].ts, 900, 'старая метка не занижается');
    const stale = [{ id: 'c', title: 'Мусор', status: 'todo', ts: 800, createdAt: 100, updatedAt: 800 }];
    const m = L.mergeTasks(stale, t);
    assert.equal(m[0].deleted, true, 'живая копия с забытого устройства воскресла');
  });
  it('маркер переживает нормализацию и слияние', () => {
    const t = [{ id: 'c', deleted: true, ts: 500, updatedAt: 500, min: true }];
    const n = L.normalizeTasks(t);
    assert.equal(n.length, 1);
    assert.equal(n[0].deleted, true);
    assert.equal(n[0].ts, 500);
    assert.equal(n[0].min, true, 'флаг сжатия потерян нормализацией');
    assert.equal('title' in n[0], false, 'нормализация раздула маркер полями');
    assert.equal(L.purgeTombstones(null), 0);
    assert.equal(L.purgeTombstones([]), 0);
  });
  it('сжатие не расползается обратно (v171)', () => {
    const t = [{ id: 'a', title: 'Жива', status: 'todo', ts: 100, createdAt: 100, updatedAt: 100 },
      { id: 'c', title: 'Мусор', status: 'todo', ts: 200, createdAt: 200, updatedAt: 200, deleted: true }];
    assert.equal(L.purgeTombstones(t, 500), 1);
    const before = JSON.stringify(L.getTask(t, 'c')).length;
    const afterLoad = L.normalizeTasks(JSON.parse(JSON.stringify(t)));
    const afterMerge = L.mergeTasks(afterLoad, []);
    const ml = L.getTask(afterLoad, 'c');
    const mc = L.getTask(afterMerge, 'c');
    assert.ok(JSON.stringify(ml).length <= before, 'загрузка раздула маркеры');
    assert.ok(JSON.stringify(mc).length <= before, 'слияние раздуло маркеры');
    assert.equal(mc.min, true);
    assert.equal('title' in mc, false);
  });
  it('флаг min: только у маркеров, обычным не пишется', () => {
    const n = L.normalizeTask({ id: 'a', title: 'Жива', status: 'todo' });
    assert.equal('min' in n, false, 'обычной задаче дописан лишний ключ');
    assert.equal(L.normalizeTask({ id: 'c', deleted: true, ts: 1, updatedAt: 1 }).min, undefined);
    const c = L.mergeTasks(
      [{ id: 'c', title: 'Мусор', status: 'todo', ts: 100, createdAt: 100, updatedAt: 100 }],
      [{ id: 'c', deleted: true, ts: 500, updatedAt: 500, min: true }]);
    assert.equal(c[0].min, true, 'флаг не пережил слияние');
  });
});

describe('полное удаление могил (dropTombstones, v279)', () => {
  it('оставляет только живые задачи, исходный массив не мутирует', () => {
    const t = [
      { id: 'a', title: 'Жива', status: 'todo', ts: 100, createdAt: 100, updatedAt: 100 },
      { id: 'b', deleted: true, ts: 200, updatedAt: 200, min: true },
      { id: 'c', title: 'Удалена', status: 'todo', ts: 300, createdAt: 300, updatedAt: 300, deleted: true },
      { id: 'd', title: 'Тоже жива', status: 'done', ts: 100, createdAt: 400, updatedAt: 100 }
    ];
    const out = L.dropTombstones(t);
    assert.deepEqual(out.map((x) => x.id), ['a', 'd']);
    assert.equal(t.length, 4, 'исходный массив изменён');
    assert.equal('dropTombstones' in L, true, 'dropTombstones не экспортирован');
    assert.equal(L.dropTombstones(null).length, 0);
    assert.equal(L.dropTombstones([]).length, 0);
    assert.equal(L.dropTombstones([null, { deleted: true, ts: 1 }, { id: 'x' }]).length, 1);
  });
});

describe('срок токена (tokenExp)', () => {
  const DAY = 86400000;
  const NOW = Date.UTC(2026, 9, 12, 12, 0, 0);
  function exp(days) {
    const d = new Date(NOW + days * DAY);
    const p = (n) => (n < 10 ? '0' : '') + n;
    return p(d.getUTCDate()) + '.' + p(d.getUTCMonth() + 1) + '.' + d.getUTCFullYear();
  }
  it('normTokenExp: ДД.ММ.ГГГГ проходит, мусор — нет', () => {
    assert.equal(L.normTokenExp('01.11.2026'), '01.11.2026');
    assert.equal(L.normTokenExp(' 01.11.2026 '), '01.11.2026', 'пробелы тримятся');
    assert.equal(L.normTokenExp('2026-11-01'), '01.11.2026', 'старый формат приводится');
    assert.equal(L.normTokenExp(''), '');
    assert.equal(L.normTokenExp(null), '');
    assert.equal(L.normTokenExp(12345), '');
    assert.equal(L.normTokenExp('2026.11.01'), '');
    assert.equal(L.normTokenExp('01-11-2026'), '');
    assert.equal(L.normTokenExp('01.13.2026'), '', 'месяца 13 нет');
    assert.equal(L.normTokenExp('01.00.2026'), '', 'месяца 0 нет');
    assert.equal(L.normTokenExp('30.02.2026'), '', '30 февраля нет');
    assert.equal(L.normTokenExp('32.11.2026'), '', '32-го нет');
  });
  it('tokenDaysLeft: дни по UTC-полуночам, битое — 9999', () => {
    assert.equal(L.tokenDaysLeft(exp(10), NOW), 10);
    assert.equal(L.tokenDaysLeft(exp(0), NOW), 0);
    assert.equal(L.tokenDaysLeft(exp(-2), NOW), -2);
    assert.equal(L.tokenDaysLeft('', NOW), 9999);
    assert.equal(L.tokenDaysLeft('мусор', NOW), 9999);
  });
  it('tokenWarnLevel: тихо / за 7 / за 3 и после срока', () => {
    assert.equal(L.tokenWarnLevel(exp(8), NOW), 0);
    assert.equal(L.tokenWarnLevel(exp(7), NOW), 1, 'ровно 7 — мягкое');
    assert.equal(L.tokenWarnLevel(exp(4), NOW), 1);
    assert.equal(L.tokenWarnLevel(exp(3), NOW), 2, 'ровно 3 — настойчивое');
    assert.equal(L.tokenWarnLevel(exp(1), NOW), 2);
    assert.equal(L.tokenWarnLevel(exp(0), NOW), 2);
    assert.equal(L.tokenWarnLevel(exp(-5), NOW), 2, 'после срока — настойчивое');
    assert.equal(L.tokenWarnLevel('', NOW), 0);
    assert.equal(L.tokenWarnLevel('мусор', NOW), 0);
  });
});

describe('планирование ФАЗА 0: модель и изоляция (FR-95–FR-101)', () => {
  function localMs(y, mo, d, h, mi) { return new Date(y, mo - 1, d, h || 0, mi || 0).getTime(); }
  function ids(arr) { return arr.map(function (x) { return x.id; }); }
  function mkPlan(tasks, title, date, now, id) {
    mk(tasks, title, now, { id: id });
    L.clarifyTask(tasks, id, { planDate: date }, now);
    return L.getTask(tasks, id);
  }
  it('normPlanDate: формат, мусор, 29.02, ISO', () => {
    assert.equal(L.normPlanDate('05.10.2026'), '05.10.2026');
    assert.equal(L.normPlanDate('  05.10.2026  '), '05.10.2026');
    assert.equal(L.normPlanDate(''), '');
    assert.equal(L.normPlanDate(null), '');
    assert.equal(L.normPlanDate(undefined), '');
    assert.equal(L.normPlanDate(12345), '');
    assert.equal(L.normPlanDate('мусор'), '');
    assert.equal(L.normPlanDate('5.10.2026'), '', 'без ведущих нулей — мусор');
    assert.equal(L.normPlanDate('05-10-2026'), '');
    assert.equal(L.normPlanDate('05.13.2026'), '', 'месяца 13 нет');
    assert.equal(L.normPlanDate('05.00.2026'), '', 'месяца 0 нет');
    assert.equal(L.normPlanDate('32.10.2026'), '', '32-го нет');
    assert.equal(L.normPlanDate('31.02.2026'), '', '31 февраля нет');
    assert.equal(L.normPlanDate('29.02.2024'), '29.02.2024', 'високосный держим');
    assert.equal(L.normPlanDate('29.02.2025'), '', '29.02 невисокосного — битое');
    assert.equal(L.normPlanDate('2026-10-05'), '05.10.2026', 'старый ISO приводим');
    assert.equal(L.normPlanDate('2026-13-01'), '');
    assert.equal(L.normPlanDate('2026-02-30'), '');
  });
  it('weekdayName: день недели полной верной даты, пусто для неполной/битой (бейдж v221)', () => {
    assert.equal(L.weekdayName('05.10.2026'), 'пн');
    assert.equal(L.weekdayName('11.10.2026'), 'вс');
    assert.equal(L.weekdayName('01.01.2026'), 'чт');
    assert.equal(L.weekdayName('29.02.2024'), 'чт', 'високосный проходит');
    assert.equal(L.weekdayName('2026-10-05'), 'пн', 'старый ISO приводим');
    assert.equal(L.weekdayName('05.10.20'), '', 'год не добит — бейджа нет');
    assert.equal(L.weekdayName('05.10'), '', 'нет года — бейджа нет');
    assert.equal(L.weekdayName('5.10.2026'), '', 'без ведущих нулей — бейджа нет');
    assert.equal(L.weekdayName('31.02.2026'), '', 'календарно битая — бейджа нет');
    assert.equal(L.weekdayName('29.02.2025'), '', '29.02 невисокосного — бейджа нет');
    assert.equal(L.weekdayName(''), '', 'пусто');
    assert.equal(L.weekdayName(null), '', 'null');
    assert.equal(L.weekdayName('мусор'), '', 'мусор');
  });
  it('whitelist: normalizeTask держит planDate/planFired', () => {
    const n = L.normalizeTask({ id: 'x', title: 'П', planDate: '05.10.2026', planFired: 777 });
    assert.equal(n.planDate, '05.10.2026');
    assert.equal(n.planFired, 777);
    const g = L.normalizeTask({ id: 'x', title: 'П', planDate: 'мусор', planFired: -5 });
    assert.equal(g.planDate, '');
    assert.equal(g.planFired, 0);
    const d = L.normalizeTask({ id: 'x', title: 'П' });
    assert.equal(d.planDate, '');
    assert.equal(d.planFired, 0);
  });
  it('whitelist: cloneTask/merge держит поля при равных ts', () => {
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 2, planDate: '05.10.2026', planFired: 0 },
      { id: 'a', title: 'R', ts: 1 }).planDate, '05.10.2026', 'победа local с планом');
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 1 },
      { id: 'a', title: 'R', ts: 2, planDate: '05.10.2026', planFired: 9 }).planFired, 9,
      'победа remote со сработавшим');
    assert.equal(L.mergeTask({ id: 'a', title: 'L', ts: 2, planDate: '05.10.2026' },
      { id: 'a', title: 'R', ts: 2 }).planDate, '05.10.2026',
      'равные ts — локальный план не теряется');
    assert.ok(L.isPlanned(L.normalizeTask({ id: 'x', title: 'П', planDate: '05.10.2026' })));
    assert.equal(L.isPlanned(L.normalizeTask({ id: 'x', title: 'П' })), false);
    assert.equal(L.isPlanned({ id: 'x', planDate: '05.10.2026', deleted: true }), false, 'могила — не план');
    assert.equal(L.isPlanned(null), false);
  });
  it('clarify: смена planDate сбрасывает planFired', () => {
    const t = L.blankTasks();
    mkPlan(t, 'План', '05.10.2026', 1000, 'p');
    L.getTask(t, 'p').planFired = 777;
    L.clarifyTask(t, 'p', { planDate: '06.10.2026' }, 2000);
    assert.equal(L.getTask(t, 'p').planDate, '06.10.2026');
    assert.equal(L.getTask(t, 'p').planFired, 0, 'смена даты сбросила флаг');
    L.getTask(t, 'p').planFired = 555;
    L.clarifyTask(t, 'p', { planDate: '06.10.2026' }, 3000);
    assert.equal(L.getTask(t, 'p').planFired, 555, 'та же дата — не смена');
    L.clarifyTask(t, 'p', { title: 'Новое' }, 4000);
    assert.equal(L.getTask(t, 'p').planFired, 555, 'чужой patch флаг не трогает');
    L.clarifyTask(t, 'p', { planDate: '' }, 5000);
    assert.equal(L.getTask(t, 'p').planFired, 0, 'очистка даты тоже сброс');
  });
  it('planDueTasks: порог 05:00 включительно (граница >=)', () => {
    const t = L.blankTasks();
    mkPlan(t, 'Сегодня', '16.10.2026', 1000, 'p');
    assert.deepEqual(ids(L.planDueTasks(t, {}, localMs(2026, 10, 16, 5, 0))), ['p'], 'ровно 05:00 — пора');
    assert.deepEqual(ids(L.planDueTasks(t, {}, localMs(2026, 10, 16, 6, 0))), ['p']);
    assert.deepEqual(L.planDueTasks(t, {}, localMs(2026, 10, 16, 4, 59)), [], 'до порога — ждёт');
  });
  it('planDueTasks: прошлое — пора, будущее — нет', () => {
    const t = L.blankTasks();
    mkPlan(t, 'Сегодня', '16.10.2026', 1000, 'p');
    mkPlan(t, 'Вчера', '15.10.2026', 1000, 'y');
    mkPlan(t, 'Завтра', '17.10.2026', 1000, 'f');
    assert.deepEqual(ids(L.planDueTasks(t, {}, localMs(2026, 10, 16, 12, 0))), ['p', 'y']);
    assert.deepEqual(ids(L.planDueTasks(t, {}, localMs(2026, 10, 20, 12, 0))), ['p', 'y', 'f'], 'догон: старые ждут');
  });
  it('planDueTasks: planFired≠0, битая дата, удалённые — skip', () => {
    const t = L.blankTasks();
    mkPlan(t, 'Ждёт', '15.10.2026', 1000, 'w');
    mkPlan(t, 'Был', '15.10.2026', 1000, 'f');
    L.getTask(t, 'f').planFired = 777;
    t.push({ id: 'b', title: 'Битая', status: 'todo', planDate: 'мусор', planFired: 0 });
    mkPlan(t, 'Снос', '15.10.2026', 1000, 'd');
    L.removeTask(t, 'd', 2000);
    assert.deepEqual(ids(L.planDueTasks(t, {}, localMs(2026, 10, 16, 12, 0))), ['w']);
  });
  it('planDueTasks: выполненный план не срабатывает (v213)', () => {
    const t = L.blankTasks();
    const p = mkPlan(t, 'Готов', '16.10.2026', 1000, 'p');
    L.completeTask(t, 'p', 2000);
    assert.equal(L.getTask(t, 'p').status, 'done');
    assert.deepEqual(L.planDueTasks(t, {}, localMs(2026, 10, 16, 12, 0)), [],
      'done-план не в очереди срабатывания');
    L.reopenTask(t, 'p', 3000);
    assert.deepEqual(ids(L.planDueTasks(t, {}, localMs(2026, 10, 16, 12, 0))), ['p'],
      '↩ Не выполнено — снова ждёт срока');
    assert.ok(p, 'mkPlan вернул задачу');
  });
  it('план: сработавший показан выполненным, ↩ возвращает в ожидание (v214)', () => {
    const t = L.blankTasks();
    const p = mkPlan(t, 'Молоко', '16.10.2026', 1000, 'p');
    assert.equal(L.planDoneShown(p), false, 'свежий план — активный');
    p.planFired = 555;
    assert.equal(p.status, 'todo', 'огонь не ставит status (только planFired)');
    assert.equal(L.planDoneShown(p), true, 'сработавший = выполненный (строке грозит)');
    L.completeTask(t, 'p', 2000);
    assert.equal(L.planDoneShown(L.getTask(t, 'p')), true, 'вручную выполненный');
    L.reopenTask(t, 'p', 3000);
    assert.equal(L.getTask(t, 'p').status, 'todo', '↩ снял галочку');
    assert.equal(L.getTask(t, 'p').planFired, 0, 'и перевооружил план');
    /* Сработавший: status всё ещё todo — раньше ранний return reopenTask
     * его морозил (кнопка ↩ была мёртвой и строка не уходила вниз). */
    const q = mkPlan(t, 'Свет', '16.10.2026', 4000, 'q');
    q.planFired = 666;
    L.reopenTask(t, 'q', 5000);
    assert.equal(L.getTask(t, 'q').status, 'todo', '↩ сработавшему: status не тронут');
    assert.equal(L.getTask(t, 'q').planFired, 0, 'planFired сброшен');
    assert.equal(L.planDoneShown(L.getTask(t, 'q')), false, 'снова активный');
    /* Выполненный вручную план со следом огня (писали старые версии). */
    const r = mkPlan(t, 'Газ', '16.10.2026', 6000, 'r');
    L.completeTask(t, 'r', 7000);
    r.planFired = 777;
    L.reopenTask(t, 'r', 8000);
    assert.equal(L.getTask(t, 'r').planFired, 0, '↩ по выполненному гасит и огонь');
    /* Повтор после огня перевооружён (nextPlanDate в огне обнуляет
     * planFired) → снова активен, пока не наступит новая дата. */
    assert.equal(L.planDoneShown({ status: 'todo', planDate: '16.10.2026', planFired: 0 }),
      false, 'повтор с planFired=0 — активный');
    assert.ok(p && q && r);
  });
  it('doneShownList: корзина видит и сработавшие планы (v215)', () => {
    const t = L.blankTasks();
    mk(t, 'Живая', 1000, { id: 'a' });
    mk(t, 'Готова', 1000, { id: 'b' });
    L.completeTask(t, 'b', 2000);
    mkPlan(t, 'План готов', '16.10.2026', 1000, 'p');
    L.completeTask(t, 'p', 2000);
    mkPlan(t, 'План сработал', '16.10.2026', 1000, 'f');
    L.getTask(t, 'f').planFired = 777;
    mkPlan(t, 'План ждёт', '16.10.2026', 1000, 'w');
    mk(t, 'Удалена', 1000, { id: 'd' });
    L.removeTask(t, 'd', 2000);
    assert.deepEqual(L.doneShownList(t).map(function (x) { return x.id; }).sort(),
      ['b', 'f', 'p'],
      'убираем: выполненную, выполненный план и СРАБОТАВШИЙ; живая/ждущий/могила — нет');
    assert.deepEqual(L.doneShownList(null), [], 'пусто не падает');
    assert.deepEqual(L.doneShownList([]), []);
    assert.ok(t.length >= 6, 'массив не тронут');
  });
  it('planStats: живые и выполненные планы для футера (v251)', () => {
    const t = L.blankTasks();
    assert.deepEqual(L.planStats(t), { todo: 0, done: 0 }, 'пусто');
    assert.deepEqual(L.planStats(null), { todo: 0, done: 0 }, 'не-массив');
    mk(t, 'Обычная', 1000, { id: 'a' });
    mkPlan(t, 'Ждёт', '16.10.2026', 1000, 'p1');
    mkPlan(t, 'Сработал', '16.10.2026', 1000, 'p2');
    L.getTask(t, 'p2').planFired = 555;
    mkPlan(t, 'Готов', '16.10.2026', 1000, 'p3');
    L.completeTask(t, 'p3', 2000);
    mkPlan(t, 'Мёртв', '16.10.2026', 1000, 'p4');
    L.removeTask(t, 'p4', 2000);
    assert.deepEqual(L.planStats(t), { todo: 1, done: 2 },
      'ждущий — живой, сработавший+готовый — выполненные, могила и обычная — мимо');
  });
  it('planDueTasks: свой planFireHour, битый → 5', () => {
    const t = L.blankTasks();
    mkPlan(t, 'Сегодня', '16.10.2026', 1000, 'p');
    assert.deepEqual(L.planDueTasks(t, { planFireHour: 9 }, localMs(2026, 10, 16, 8, 0)), []);
    assert.deepEqual(ids(L.planDueTasks(t, { planFireHour: 9 }, localMs(2026, 10, 16, 9, 0))), ['p']);
    assert.equal(L.normFireHour('мусор'), 5);
    assert.equal(L.normFireHour(99), 5);
    assert.equal(L.normFireHour(-1), 5);
    assert.equal(L.normFireHour(0), 0);
    assert.equal(L.normFireHour(23), 23);
    assert.deepEqual(ids(L.planDueTasks(t, { planFireHour: 'мусор' }, localMs(2026, 10, 16, 5, 0))), ['p']);
  });
  it('repeat: нормализация и getRepeat (v213)', () => {
    assert.equal(L.normRepeatEvery(5), 5);
    assert.equal(L.normRepeatEvery(0), 0, '0 — повтора нет');
    assert.equal(L.normRepeatEvery(150), 99, 'потолок 99');
    assert.equal(L.normRepeatEvery('x'), 0);
    assert.equal(L.normRepeatUnit('week'), 'week');
    assert.equal(L.normRepeatUnit('bogus'), '');
    assert.equal(L.normRepeatUnit(undefined), '');
    assert.equal(L.normRepeatOrdinal(9), 5, '5 = последняя');
    assert.equal(L.normRepeatOrdinal(0), 1);
    assert.equal(L.normRepeatWeekday(9), 0);
    assert.equal(L.normRepeatDay(40), 31);
    assert.equal(L.normRepeatObj({ every: 2, unit: 'week' }).every, 2);
    assert.equal(L.normRepeatObj({ every: 0, unit: 'week' }), null, 'без every — нет');
    assert.equal(L.normRepeatObj({ every: 2, unit: 'bogus' }), null, 'без unit — нет');
    assert.equal(L.normRepeatObj(null), null);
    assert.equal(L.getRepeat({}), null, 'без полей — null');
    assert.equal(L.getRepeat({ repeatEvery: 2, repeatUnit: 'week' }).unit, 'week');
  });
  it('repeat: normalize/clone держит weekday у week (v229 — метки «вс» у всех)', () => {
    /* copyRepeat раньше не копировал repeatWeekday у unit 'week':
     * каждый pull/слияние выбрасывало поле, getRepeat → 0 = «вс» и
     * все еженедельные метки показывали воскресенье (даты при этом
     * считались верно — расчёт от repeatWeekday не зависит). */
    var src = {
      id: 'w1', title: 'бюджет', status: 'todo', planDate: '04.11.2026',
      repeatEvery: 1, repeatUnit: 'week', repeatWeekday: 3,
      createdAt: 1, updatedAt: 1, ts: 1
    };
    var n = L.normalizeTask(src);
    assert.equal(n.repeatWeekday, 3, 'normalize потерял repeatWeekday у week');
    assert.equal(L.repeatLabel(L.getRepeat(n)), 'кажд. ср', 'метка после normalize');
    var c = L.cloneTask(n);
    assert.equal(c.repeatWeekday, 3, 'clone потерял repeatWeekday у week');
    /* Пустое поле НЕ записываем (миграция v220 заполнит по planDate):
     * записанный здесь «0» она бы уже не тронула. */
    var old = { id: 'w2', title: 'x', status: 'todo', planDate: '01.11.2026',
      repeatEvery: 1, repeatUnit: 'week', ts: 1 };
    var on = L.normalizeTask(old);
    assert.equal(on.repeatWeekday, undefined, 'пустое поле не выдумывается');
    /* Недельный повтор переживает JSON-раундтрип (пулл с сервера). */
    var rt = JSON.parse(JSON.stringify(n));
    assert.equal(L.normalizeTask(rt).repeatWeekday, 3, 'JSON-раундтрип потерял weekday');
  });
  it('repeat: nextPlanDate день/неделя — фиксированный сдвиг', () => {
    assert.equal(L.nextPlanDate('16.10.2026', { every: 5, unit: 'day' }, localMs(2026, 10, 16, 12, 0)), '21.10.2026');
    assert.equal(L.nextPlanDate('16.10.2026', { every: 2, unit: 'week' }, localMs(2026, 10, 16, 12, 0)), '30.10.2026');
    assert.equal(L.nextPlanDate('16.10.2026', { every: 1, unit: 'week' }, localMs(2026, 10, 16, 12, 0)), '23.10.2026');
    assert.equal(L.nextPlanDate('', { every: 1, unit: 'day' }, Date.now()), '', 'без даты — пусто');
    assert.equal(L.nextPlanDate('16.10.2026', null, Date.now()), '', 'без повтора — пусто');
  });
  it('repeat: месяц — якорный день без дрейфа 31-го', () => {
    const m31 = { every: 1, unit: 'month', day: 31 };
    assert.equal(L.nextPlanDate('31.01.2026', m31, localMs(2026, 1, 31, 12, 0)), '28.02.2026', 'февраль клампит');
    assert.equal(L.nextPlanDate('28.02.2026', m31, localMs(2026, 2, 28, 12, 0)), '31.03.2026', 'без дрейфа — якорь 31');
    assert.equal(L.nextPlanDate('31.03.2026', m31, localMs(2026, 3, 31, 12, 0)), '30.04.2026', 'апрель 30 дней');
    const m15 = { every: 2, unit: 'month', day: 15 };
    assert.equal(L.nextPlanDate('15.01.2026', m15, localMs(2026, 1, 15, 12, 0)), '15.03.2026', 'каждые 2 месяца');
  });
  it('repeat: год — 29.02 в невисокосный → 28, в високосный → 29', () => {
    const y = { every: 1, unit: 'year', day: 29 };
    assert.equal(L.nextPlanDate('29.02.2024', y, localMs(2024, 2, 29, 12, 0)), '28.02.2025', '2025 не високосный');
    assert.equal(L.nextPlanDate('28.02.2027', y, localMs(2027, 2, 28, 12, 0)), '29.02.2028', '2028 високосный → 29');
    const y2 = { every: 2, unit: 'year', day: 1 };
    assert.equal(L.nextPlanDate('01.01.2026', y2, localMs(2026, 1, 1, 12, 0)), '01.01.2028', 'каждые 2 года');
  });
  it('repeat: weekday — 3-я суббота / 1-я суббота месяца', () => {
    const w3 = { every: 1, unit: 'weekday', ordinal: 3, weekday: 6 };
    assert.equal(L.nextPlanDate('17.10.2026', w3, localMs(2026, 10, 17, 12, 0)), '21.11.2026');
    const w1 = { every: 1, unit: 'weekday', ordinal: 1, weekday: 6 };
    assert.equal(L.nextPlanDate('03.10.2026', w1, localMs(2026, 10, 3, 12, 0)), '07.11.2026');
    const wf = { every: 1, unit: 'weekday', ordinal: 5, weekday: 5 };
    assert.equal(L.nextPlanDate('30.10.2026', wf, localMs(2026, 10, 30, 12, 0)), '27.11.2026', 'последняя пятница ноя');
    assert.equal(L.weekdayOccurrence(2026, 10, 6, 3), 17, '3-я сбта 2026-10');
    assert.equal(L.weekdayOccurrence(2026, 10, 1, 1), 5, '1-й понедельник 2026-10');
  });
  it('repeat: nextPlanDate пропускает до будущего (Вариант А)', () => {
    const wk = { every: 1, unit: 'week' };
    // 25.09 + 1н → 02.10, 09.10, 16.10 (все <= 16.10) → 23.10
    assert.equal(L.nextPlanDate('25.09.2026', wk, localMs(2026, 10, 16, 12, 0)), '23.10.2026',
      'пропущенные за простой не плодят — ближайшая будущая');
  });
  it('repeat: snapToWeekdayPattern — подгибка даты к паттерну', () => {
    const w3 = { every: 1, unit: 'weekday', ordinal: 3, weekday: 6 };
    // 10.10.2026 (до 3-й сбты 17.10) → 17.10.2026
    assert.equal(L.snapToWeekdayPattern('10.10.2026', w3), '17.10.2026');
    // уже 3-я сбта → остаётся
    assert.equal(L.snapToWeekdayPattern('17.10.2026', w3), '17.10.2026');
    // после 3-й сбты → следующий месяц (21.11)
    assert.equal(L.snapToWeekdayPattern('25.10.2026', w3), '21.11.2026');
  });
  it('repeat: repeatLabel — короткие метки v217 и согласование weekday', () => {
    assert.equal(L.repeatLabel({ every: 1, unit: 'day' }), 'кажд. д.', 'день → «д.» (v217)');
    assert.equal(L.repeatLabel({ every: 2, unit: 'day' }), 'кажд. 2 дн.');
    assert.equal(L.repeatLabel({ every: 5, unit: 'day' }), 'кажд. 5 дн.');
    assert.equal(L.repeatLabel({ every: 11, unit: 'day' }), 'кажд. 11 дн.');
    assert.equal(L.repeatLabel({ every: 1, unit: 'week', weekday: 4 }), 'кажд. чт');
    assert.equal(L.repeatLabel({ every: 2, unit: 'week' }), 'кажд. 2 нед.');
    assert.equal(L.repeatLabel({ every: 1, unit: 'month' }), 'кажд. мес.');
    assert.equal(L.repeatLabel({ every: 3, unit: 'month' }), 'кажд. 3 мес.');
    assert.equal(L.repeatLabel({ every: 1, unit: 'year' }), 'кажд. г.', 'год → «г.» (v217)');
    assert.equal(L.repeatLabel({ every: 2, unit: 'year' }), 'кажд. 2 г.');
    assert.equal(L.repeatLabel({ every: 1, unit: 'weekday', ordinal: 3, weekday: 6 }), '3-я сб мес.', 'день — 2 буквы (v214)');
    assert.equal(L.repeatLabel({ every: 1, unit: 'weekday', ordinal: 1, weekday: 1 }), '1-й пн мес.', 'муж. род → «-й»');
    assert.equal(L.repeatLabel({ every: 1, unit: 'weekday', ordinal: 1, weekday: 0 }), '1-е вс мес.', 'сред. род → «-е»');
    assert.equal(L.repeatLabel({ every: 1, unit: 'weekday', ordinal: 5, weekday: 5 }), 'посл. пт мес.', 'последняя → «посл.» (v217)');
    assert.equal(L.repeatLabel({ every: 2, unit: 'weekday', ordinal: 3, weekday: 6 }), '3-я сб мес. · 2 мес.', '«раз в» убрано (v217)');
    assert.equal(L.repeatLabel(null), '');
  });
  it('repeat: applyRepeatToTask — якорь, weekday-подгибка, снятие', () => {
    const t = L.blankTasks();
    const p = mkPlan(t, 'П', '31.01.2026', 1000, 'p');
    L.applyRepeatToTask(p, { every: 1, unit: 'month' }, 2000);
    assert.equal(p.repeatUnit, 'month', 'unit записан');
    assert.equal(p.repeatDay, 31, 'якорный день из даты');
    L.applyRepeatToTask(p, { every: 1, unit: 'weekday', ordinal: 3, weekday: 6 }, 3000);
    assert.equal(p.repeatUnit, 'weekday');
    assert.equal(p.repeatOrdinal, 3, 'ordinal записан');
    // 31.01 — 5-я сбта; первая «3-я сбта» НЕ РАНЬШЕ неё — 21.02.2026
    assert.equal(p.planDate, '21.02.2026', 'дата подтянута вперёд к паттерну');
    L.applyRepeatToTask(p, null, 4000);
    assert.equal(p.repeatUnit, undefined, 'null снимает повтор');
    assert.equal(p.repeatDay, undefined, 'поля очищены');
  });
  it('repeat: applyRepeatToTask — сработавший с прошедшей датой подвигается', () => {
    const t = L.blankTasks();
    const p = mkPlan(t, 'П', '10.10.2026', 1000, 'p');
    p.planFired = 555; // уже сработал
    L.applyRepeatToTask(p, { every: 1, unit: 'week' }, localMs(2026, 10, 16, 12, 0));
    assert.equal(p.planDate, '17.10.2026', 'подвинул: 10.10+1н=17.10 > 16.10 (сегодня)');
    assert.equal(p.planFired, 0, 'перевооружён');
  });
  it('repeat: normalizeTask/cloneTask не теряют повтор', () => {
    const t = L.blankTasks();
    const p = mkPlan(t, 'П', '17.10.2026', 1000, 'p');
    L.applyRepeatToTask(p, { every: 2, unit: 'weekday', ordinal: 3, weekday: 6 }, 2000);
    const n = L.normalizeTask(p);
    assert.equal(n.repeatEvery, 2, 'normalize сохранил');
    assert.equal(n.repeatUnit, 'weekday');
    assert.equal(n.repeatOrdinal, 3);
    const c = L.cloneTask(p);
    assert.equal(c.repeatEvery, 2, 'clone сохранил');
    assert.equal(c.repeatWeekday, 6);
    const plain = L.normalizeTask({ id: 'x', title: 'Обычная', status: 'todo' });
    assert.equal(plain.repeatEvery, undefined, 'без повтора полей нет (файл не пухнет)');
    assert.equal(L.getRepeat(plain), null);
  });
  it('repeat: clarifyTask patch.repeat выставляет и снимает', () => {
    const t = L.blankTasks();
    mkPlan(t, 'П', '17.10.2026', 1000, 'p');
    L.clarifyTask(t, 'p', { repeat: { every: 3, unit: 'day' } }, 2000);
    let task = L.getTask(t, 'p');
    assert.equal(task.repeatEvery, 3);
    assert.equal(task.repeatUnit, 'day');
    L.clarifyTask(t, 'p', { repeat: { every: 2, unit: 'year' } }, 3000);
    task = L.getTask(t, 'p');
    assert.equal(task.repeatUnit, 'year', 'смена unit');
    assert.equal(task.repeatDay, 17, 'якорный день 17 из даты');
    L.clarifyTask(t, 'p', { repeat: null }, 4000);
    task = L.getTask(t, 'p');
    assert.equal(task.repeatUnit, undefined, 'null снимает');
  });
  it('planDueTasks: чистый (не мутирует), не-массив — пусто', () => {
    const t = L.blankTasks();
    mkPlan(t, 'Сегодня', '16.10.2026', 1000, 'p');
    const before = JSON.stringify(t);
    const out = L.planDueTasks(t, {}, localMs(2026, 10, 16, 12, 0));
    assert.equal(JSON.stringify(t), before, 'вход не тронут');
    assert.notEqual(out, t);
    assert.deepEqual(L.planDueTasks(null, {}, 1), []);
    assert.deepEqual(L.planDueTasks('мусор', {}, 1), []);
  });
  it('изоляция: stats/todoCount/shareText/searchTasks планов не видят', () => {
    const t = L.blankTasks();
    mk(t, 'Дело', 1000, { id: 'a' });
    mkPlan(t, 'План дело', '16.10.2026', 2000, 'p');
    assert.deepEqual(L.stats(t), { todo: 1, done: 0 });
    assert.equal(L.todoCount(t), 1);
    assert.equal(L.shareText(t), '- Дело');
    assert.deepEqual(L.searchTasks(t, 'дело'), ['a']);
  });
});

describe('планирование ФАЗА 1: создание плана и метка даты (FR-95)', () => {
  it('createPlan: название и дата обязательны, иначе null', () => {
    const t = L.blankTasks();
    assert.equal(L.createPlan(t, '', '16.10.2026', 1000), null, 'пустой title — не создавать');
    assert.equal(L.createPlan(t, '   ', '16.10.2026', 1000), null);
    assert.equal(L.createPlan(t, 'План', '', 1000), null, 'без даты — не создавать');
    assert.equal(L.createPlan(t, 'План', 'мусор', 1000), null, 'битая дата — не создавать');
    assert.equal(L.createPlan(t, 'План', '32.10.2026', 1000), null);
    assert.equal(L.createPlan(t, 'План', '29.02.2025', 1000), null, '29.02 невисокосного — не создавать');
    assert.equal(t.length, 0, 'массив не растёт при отказе');
    assert.equal(L.createPlan(null, 'План', '16.10.2026', 1000), null, 'не-массив — null');
  });
  it('createPlan: плоская живая запись с датой, флаг ждёт', () => {
    const t = L.blankTasks();
    const p = L.createPlan(t, '  Позвонить  ', '16.10.2026', 1000, { id: 'p1' });
    assert.equal(p.id, 'p1');
    assert.equal(p.title, 'Позвонить');
    assert.equal(p.status, 'todo');
    assert.equal(p.planDate, '16.10.2026');
    assert.equal(p.planFired, 0, 'новый план — ждёт');
    assert.equal(p.indent, 0, 'план плоский');
    assert.equal(p.deleted, false);
    assert.ok(L.isPlanned(p));
    assert.equal(L.createPlan(t, 'Второй', '2026-10-17', 2000, { id: 'p2' }).planDate,
      '17.10.2026', 'ISO-дата приводится');
  });
  it('createPlan: whitelist держит план после normalize/merge', () => {
    const t = L.blankTasks();
    L.createPlan(t, 'План', '16.10.2026', 1000, { id: 'p' });
    const n = L.normalizeTasks(t);
    assert.equal(n.length, 1);
    assert.equal(n[0].planDate, '16.10.2026');
    const m = L.mergeTasks([], t);
    assert.equal(m.length, 1);
    assert.equal(m[0].planDate, '16.10.2026');
  });
  it('planChipText: дата, сработавшая с галочкой, не-план пусто', () => {
    assert.equal(L.planChipText({ planDate: '16.10.2026', planFired: 0 }), '16.10.2026');
    assert.equal(L.planChipText({ planDate: '16.10.2026', planFired: 777 }), '16.10.2026 ✓');
    assert.equal(L.planChipText({ planDate: '', planFired: 0 }), '', 'не план — метки нет');
    assert.equal(L.planChipText({ planDate: 'мусор', planFired: 0 }), '');
    assert.equal(L.planChipText({ planDate: '16.10.2026', deleted: true }), '', 'могила — не план');
    assert.equal(L.planChipText(null), '');
  });
});

describe('планирование ФАЗА 2: дочка — заголовок и отступ (FR-98)', () => {
  it('planChildTitle: суффикс «(ДД.ММ.ГГГГ)» из planDate', () => {
    assert.equal(L.planChildTitle('Купить масло', '16.10.2026'), 'Купить масло (16.10.2026)');
    assert.equal(L.planChildTitle('  Проверить  ', '01.01.2027'), 'Проверить (01.01.2027)');
  });
  it('planChildTitle: битые дата/название → пусто (дочки нет)', () => {
    assert.equal(L.planChildTitle('План', ''), '');
    assert.equal(L.planChildTitle('План', 'мусор'), '');
    assert.equal(L.planChildTitle('', '16.10.2026'), '');
    assert.equal(L.planChildTitle(null, '16.10.2026'), '');
    assert.equal(L.planChildTitle(undefined, undefined), '');
  });
  it('planChildTitle: название режется до 460 — дата под нож не идёт', () => {
    const long = 'х'.repeat(500);
    const child = L.planChildTitle(long, '16.10.2026');
    assert.equal(child, 'х'.repeat(460) + ' (16.10.2026)', 'суффикс цел, база 460');
    assert.ok(child.length <= 500, 'в лимит normTitle');
    assert.ok(child.endsWith('(16.10.2026)'), 'дата в конце');
  });
  it('planChildTitle: повтор — в скобках дата сработки, период и следующая дата', () => {
    assert.equal(L.planChildTitle('Купить масло', '01.12.2026', 'кажд. д.', '02.12.2026'),
      'Купить масло (01.12.2026, кажд. д., 02.12.2026)');
    assert.equal(L.planChildTitle('Купить масло', '01.12.2026', 'кажд. д.', ''),
      'Купить масло (01.12.2026)', 'без следующей даты — только дата');
    assert.equal(L.planChildTitle('Купить масло', '01.12.2026', '', '02.12.2026'),
      'Купить масло (01.12.2026)', 'без периода — только дата');
  });
  it('planChildTitle: длинное название уступает место хвосту повтора', () => {
    const long = 'х'.repeat(600);
    const child = L.planChildTitle(long, '01.12.2026', 'кажд. д.', '02.12.2026');
    assert.ok(child.length <= 500, 'в лимит normTitle');
    assert.ok(child.endsWith(' (01.12.2026, кажд. д., 02.12.2026)'),
      'хвост повтора целиком');
    assert.ok(child.startsWith('х'.repeat(450)), 'название сохранено');
  });
  it('planChildIndent: под целевой на 1, потолок 8, мусор → 1', () => {
    assert.equal(L.planChildIndent(0), 1);
    assert.equal(L.planChildIndent(7), 8);
    assert.equal(L.planChildIndent(8), 8, 'цель на потолке — дочка рядом с ней');
    assert.equal(L.planChildIndent(9), 8, 'данные чиним к потолку');
    assert.equal(L.planChildIndent(-3), 1);
    assert.equal(L.planChildIndent('мусор'), 1);
    assert.equal(L.planChildIndent(null), 1);
  });
  it('createPlan: заголовок режется до 460 ещё при создании', () => {
    const t = L.blankTasks();
    const p = L.createPlan(t, 'х'.repeat(600), '16.10.2026', 1000);
    assert.ok(p, 'план создан');
    assert.equal(p.title.length, 460, 'потолок 460 под будущий суффикс');
    assert.equal(L.planChildTitle(p.title, p.planDate).length, 460 + 13,
      'дочка влезает целиком');
  });
});

describe('целостность (FR-105)', () => {
  function sample() {
    /* a — живая, b — выполненная, c — могила, p — план, e — пустая живая */
    const tasks = [
      { id: 'a', title: 'Живая', status: 'todo', indent: 0, createdAt: 1, updatedAt: 1, ts: 1 },
      { id: 'b', title: 'Готово', status: 'done', indent: 0, createdAt: 2, updatedAt: 2, ts: 2, doneAt: 2 },
      { id: 'c', title: 'Мертвая', status: 'todo', indent: 0, createdAt: 3, updatedAt: 3, ts: 3, deleted: true },
      { id: 'p', title: 'План', status: 'todo', indent: 0, createdAt: 4, updatedAt: 4, ts: 4, planDate: '01.01.2027' },
      { id: 'e', title: '', status: 'todo', indent: 0, createdAt: 5, updatedAt: 5, ts: 5 },
      { id: 'f', title: 'Сработал', status: 'todo', indent: 0, createdAt: 6, updatedAt: 6, ts: 6, planDate: '01.01.2027', planFired: 99 },
      { id: 'm', title: 'Сжата', status: 'todo', indent: 0, createdAt: 7, updatedAt: 7, ts: 7, deleted: true, min: true }
    ];
    return tasks;
  }
  function clone(t) { return JSON.parse(JSON.stringify(t)); }

  it('integrityCounts: живые/могилы/выполненные/планы, пустые считаются', () => {
    const c = L.integrityCounts(sample());
    /* alive: a,b,p,e,f = 5 (c,m — tomb); done: b,f = 2 (f — planFired) */
    assert.equal(c.alive, 5, 'alive включает пустую и планы');
    assert.equal(c.tomb, 2, 'tomb: c + сжатая m');
    assert.equal(c.done, 2, 'done: b + сработавший план f');
    assert.equal(c.planAlive, 2, 'p и f — планы');
    assert.equal(c.planTomb, 0, 'сжатая без planDate');
    assert.equal(c.planDone, 1, 'f показан выполненным');
    assert.equal(c.fired, 1, 'f с planFired');
  });
  it('integritySnapshot: карта статусов по id', () => {
    const s = L.integritySnapshot(sample());
    assert.equal(s.byId.a, 'alive');
    assert.equal(s.byId.b, 'done');
    assert.equal(s.byId.c, 'tomb');
    assert.equal(s.byId.p, 'plan');
    assert.equal(s.byId.e, 'alive', 'пустая строка — живая');
    assert.equal(s.byId.f, 'plan-done', 'план с planFired');
    assert.equal(s.byId.m, 'tomb');
    assert.equal(typeof s.titles.a, 'string', 'snapshot хранит titles для окна');
    assert.ok(s.titles.a.length > 0, 'title не пуст');
  });
  it('v248: integrityStatusLabel — русские метки статусов', () => {
    assert.equal(L.integrityStatusLabel('alive'), 'живая');
    assert.equal(L.integrityStatusLabel('done'), 'выполнена');
    assert.equal(L.integrityStatusLabel('tomb'), 'удалена');
    assert.equal(L.integrityStatusLabel('plan'), 'план');
    assert.equal(L.integrityStatusLabel('plan-fired'), 'план сработал');
    assert.equal(L.integrityStatusLabel('plan-done'), 'план выполнен');
    assert.equal(L.integrityStatusLabel(undefined), 'нет');
    assert.equal(L.integrityStatusLabel('—'), 'нет');
  });
  it('v248: check даёт details — название + было/стало', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    /* b: done → alive (неожиданный undone без op undone) */
    const b = afterTasks.find(t => t.id === 'b');
    const st = b.status; b.status = 'todo';
    const bad = L.integrityCheck(before, L.integritySnapshot(afterTasks), 'edit');
    assert.ok(bad, 'должна быть тревога');
    assert.ok(Array.isArray(bad.details) && bad.details.length > 0, 'нет details');
    const d = bad.details.find(x => x.id === 'b') || bad.details[0];
    assert.equal(typeof d.title, 'string', 'details несёт title');
    assert.ok(d.from && d.to, 'details несёт from/to');
    assert.equal(L.integrityStatusLabel(d.from), 'выполнена');
    assert.equal(L.integrityStatusLabel(d.to), 'живая');
  });
  it('check edit: правка без смены статусов — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[0].title = 'Новое имя';
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integrityCheck(before, after, 'edit'), null);
  });
  it('check edit: чужая ушла в tomb — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[1].deleted = true; /* b — не цель правки */
    const after = L.integritySnapshot(afterTasks);
    const bad = L.integrityCheck(before, after, 'edit');
    assert.ok(bad, 'должна быть тревога');
    assert.ok(bad.sampleIds.indexOf('b') !== -1, 'id жертвы в sample');
  });
  it('check edit: id исчез из массива — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample().filter(t => t.id !== 'a');
    const after = L.integritySnapshot(afterTasks);
    const bad = L.integrityCheck(before, after, 'edit');
    assert.ok(bad);
    assert.ok(/Пропало/.test(bad.reason), bad.reason);
  });
  it('check delete: одна в tomb + стартер — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    /* удаляем a */
    afterTasks[0].deleted = true;
    /* ensureStarter не нужен — живые ещё есть */
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integrityCheck(before, after, 'delete'), null);
  });
  it('check delete: задета чужая дочка — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[0].deleted = true; /* цель */
    afterTasks[4].deleted = true; /* чужая e — лишняя */
    const after = L.integritySnapshot(afterTasks);
    const bad = L.integrityCheck(before, after, 'delete');
    assert.ok(bad, 'две могилы при op=delete — тревога');
    assert.ok(bad.sampleIds.indexOf('e') !== -1, 'лишний id найден');
  });
  it('check delete: последняя живая + стартер — null', () => {
    const one = [{ id: 'solo', title: 'Одна', status: 'todo', indent: 0, createdAt: 1, updatedAt: 1, ts: 1 }];
    const before = L.integritySnapshot(one);
    const afterTasks = clone(one);
    afterTasks[0].deleted = true;
    afterTasks.push({ id: 'starter', title: '', status: 'todo', indent: 0, createdAt: 2, updatedAt: 2, ts: 2 });
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integrityCheck(before, after, 'delete'), null, 'стартер легален');
  });
  it('check delete-many: все done-shoven в tomb — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[1].deleted = true; /* b done */
    afterTasks[5].deleted = true; /* f plan-done */
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integrityCheck(before, after, 'delete-many'), null);
  });
  it('check done: ветка (несколько flip в done) — null; обратный flip — тревога', () => {
    const before = L.integritySnapshot(sample());
    const okTasks = sample();
    okTasks[0].status = 'done'; /* a */
    okTasks[4].status = 'done'; /* e — ветка, два flip легальны */
    assert.equal(L.integrityCheck(before, L.integritySnapshot(okTasks), 'done'), null,
      'completeBranch меняет несколько — это норма');
    const badTasks = sample();
    badTasks[1].status = 'todo'; /* b done → todo при op=done */
    assert.ok(L.integrityCheck(before, L.integritySnapshot(badTasks), 'done'),
      'снятие выполнения при op=done — тревога');
  });
  it('check done: удаление живой при op=done — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[0].status = 'done';
    afterTasks[0].deleted = true;
    const bad = L.integrityCheck(before, L.integritySnapshot(afterTasks), 'done');
    assert.ok(bad, 'tomb при op=done — тревога');
  });
  it('check done: стартер (пустая alive) легален', () => {
    const one = [{ id: 'solo', title: 'Одна', status: 'todo', indent: 0, createdAt: 1, updatedAt: 1, ts: 1 }];
    const before = L.integritySnapshot(one);
    const afterTasks = clone(one);
    afterTasks[0].status = 'done';
    afterTasks.push({ id: 'starter', title: '', status: 'todo', indent: 0, createdAt: 2, updatedAt: 2, ts: 2 });
    assert.equal(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'done'), null);
  });
  it('check undone: снятие выполнения — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[1].status = 'todo';
    assert.equal(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'undone'), null);
  });
  it('check move: без смен статусов — null; со сменой — тревога', () => {
    const before = L.integritySnapshot(sample());
    const ok = sample();
    ok[0].createdAt = 100;
    assert.equal(L.integrityCheck(before, L.integritySnapshot(ok), 'move'), null);
    const bad = sample();
    bad[0].status = 'done';
    assert.ok(L.integrityCheck(before, L.integritySnapshot(bad), 'move'));
  });
  it('check plan: дочка добавлена, план стал fired — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    /* p сработала: planFired + дочка */
    afterTasks[3].planFired = 1000;
    afterTasks.push({ id: 'ch', title: 'План (01.01.2027)', status: 'todo', indent: 1, createdAt: 8, updatedAt: 8, ts: 8 });
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integrityCheck(before, after, 'plan'), null);
    assert.equal(after.counts.alive, before.counts.alive + 1, 'alive +1');
    assert.equal(after.counts.planDone, before.counts.planDone + 1, 'planDone +1');
  });
  it('check plan: дочка не создалась, ничего не изменилось — null', () => {
    const before = L.integritySnapshot(sample());
    assert.equal(L.integrityCheck(before, L.integritySnapshot(sample()), 'plan'), null);
  });
  it('check plan: чужая ушла в tomb — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[3].planFired = 1000;
    afterTasks[0].deleted = true;
    const bad = L.integrityCheck(before, L.integritySnapshot(afterTasks), 'plan');
    assert.ok(bad);
  });
  it('check restore: пропавшие в tomb — null (id сохранены)', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[0].deleted = true; /* a ушла в tomb при restore */
    assert.equal(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'restore'), null);
  });
  it('check purge: tomb остаются tomb — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    /* сжимаем c */
    afterTasks[2] = { id: 'c', deleted: true, ts: 3, updatedAt: 3, min: true };
    assert.equal(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'purge'), null);
  });
  it('check purge: живая сжата — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[0] = { id: 'a', deleted: true, ts: 1, updatedAt: 1, min: true };
    assert.ok(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'purge'));
  });
  it('check undo/redo: только сохранность id', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks[1].status = 'todo';
    afterTasks[0].deleted = true;
    assert.equal(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'undo'), null);
    const dropped = sample().filter(t => t.id !== 'a');
    assert.ok(L.integrityCheck(before, L.integritySnapshot(dropped), 'redo'));
  });
  it('check create: additions легальны, статусы не тронуты — null', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks.push({ id: 'n', title: 'Новая', status: 'todo', indent: 0, createdAt: 9, updatedAt: 9, ts: 9 });
    assert.equal(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'create'), null);
  });
  it('check edit: неожиданное появление — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample();
    afterTasks.push({ id: 'n', title: 'Левая', status: 'todo', indent: 0, createdAt: 9, updatedAt: 9, ts: 9 });
    assert.ok(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'edit'));
  });
  it('check done: живая исчезла — тревога', () => {
    const before = L.integritySnapshot(sample());
    const afterTasks = sample().filter(t => t.id !== 'a');
    assert.ok(L.integrityCheck(before, L.integritySnapshot(afterTasks), 'done'));
  });

  it('integritySyncCheck: LWW remote свежее — null', () => {
    const local = sample();
    const before = L.integritySnapshot(local);
    const afterTasks = clone(local);
    /* a выполнена на сервере с более свежим ts */
    afterTasks[0].status = 'done';
    afterTasks[0].ts = 500;
    const remote = clone(afterTasks);
    remote[0].ts = 500;
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integritySyncCheck(before, after, remote, local), null);
  });
  it('integritySyncCheck: смена без свежего remote — тревога', () => {
    const local = sample();
    const before = L.integritySnapshot(local);
    const afterTasks = clone(local);
    afterTasks[0].status = 'done'; /* локальный сброс без remote */
    const remote = clone(local); /* remote не менял a */
    const after = L.integritySnapshot(afterTasks);
    const bad = L.integritySyncCheck(before, after, remote, local);
    assert.ok(bad, 'изменение без remote — тревога');
    assert.ok(bad.sampleIds.indexOf('a') !== -1);
  });
  it('integritySyncCheck: remote с тем же ts (равные — локальное) — тревога', () => {
    const local = sample();
    const before = L.integritySnapshot(local);
    const afterTasks = clone(local);
    afterTasks[0].status = 'done';
    const remote = clone(local);
    remote[0].status = 'done';
    remote[0].ts = local[0].ts; /* равные ts: merge оставил бы локальное */
    const after = L.integritySnapshot(afterTasks);
    assert.ok(L.integritySyncCheck(before, after, remote, local));
  });
  it('integritySyncCheck: id исчез — всегда тревога', () => {
    const local = sample();
    const before = L.integritySnapshot(local);
    const afterTasks = local.filter(t => t.id !== 'a');
    const after = L.integritySnapshot(afterTasks);
    const bad = L.integritySyncCheck(before, after, clone(afterTasks), local);
    assert.ok(bad);
    assert.ok(/Пропало|удалил/.test(bad.reason), bad.reason);
  });
  it('integritySyncCheck: remote добавил новую — null', () => {
    const local = sample();
    const before = L.integritySnapshot(local);
    const afterTasks = clone(local);
    afterTasks.push({ id: 'r1', title: 'С сервера', status: 'todo', indent: 0, createdAt: 10, updatedAt: 10, ts: 700 });
    const remote = clone(afterTasks);
    const after = L.integritySnapshot(afterTasks);
    assert.equal(L.integritySyncCheck(before, after, remote, local), null);
  });
});

describe('памятные даты: модель и слияние (FR-107)', () => {
  function mem(patch) {
    return Object.assign({
      id: 'm1', short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: '', birthDate: '25.12.1959', birthDay: '', relation: '',
      deathDate: '', deathDay: '', lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }

  it('removeMemorial: tombstone со свежими ts/updatedAt, живая запись — null', () => {
    const mems = [];
    L.createMemorial(mems, { id: 'm1', lastName: 'Иванов', firstName: 'Иван' }, 1000);
    const r = L.removeMemorial(mems, 'm1', 5000);
    assert.ok(r, 'запись не удалена');
    assert.equal(r.deleted, true, 'нет tombstone');
    assert.equal(r.ts, 5000, 'ts не свежий — LWW-синк воскресит');
    assert.equal(r.updatedAt, 5000, 'updatedAt не свежий');
    assert.equal(L.getMemorial(mems, 'm1'), null, 'могила не находится как живая');
    assert.equal(L.removeMemorial(mems, 'm1', 6000), null, 'повтор — no-op');
    assert.equal(L.removeMemorial(mems, 'zzz', 1), null, 'нет такой записи');
    /* Нормализация могилу держит (та же яма, что с задачами). */
    assert.equal(L.normalizeMemorials(mems)[0].deleted, true);
  });

  it('mergeMemorials: свежая ts побеждает, при равных — локальная', () => {
    const l = [mem({ ts: 100, firstName: 'Лок' })];
    const r = [mem({ ts: 200, firstName: 'Удал' })];
    assert.equal(L.mergeMemorials(l, r)[0].firstName, 'Удал');
    assert.equal(L.mergeMemorials(r, l)[0].firstName, 'Удал');
    const e = [mem({ ts: 100, firstName: 'Лок' })];
    const q = [mem({ ts: 100, firstName: 'Прав' })];
    assert.equal(L.mergeMemorials(e, q)[0].firstName, 'Лок', 'равные ts — локальная');
    /* cloneMemorial не теряет поля (паттерн FR-66): подарок и lastFired. */
    const g = [mem({ ts: 300, giftOn: true, giftDays: 14, lastFired: 9 })];
    const bare = [mem({ ts: 100 })];
    const mg = L.mergeMemorials(bare, g)[0];
    assert.equal(mg.giftOn, true, 'победа remote несла giftOn');
    assert.equal(mg.giftDays, 14, 'победа remote несла giftDays');
    assert.equal(mg.lastFired, 9, 'победа remote несла lastFired');
  });

  it('mergeMemorials: объединяет наборы, tombstone не воскресает', () => {
    const a = [mem({ id: 'x', createdAt: 1, ts: 100 })];
    const b = [mem({ id: 'y', createdAt: 2, ts: 100 })];
    const m = L.mergeMemorials(a, b);
    assert.equal(m.length, 2, 'union: обе записи');
    /* Свежая могила побеждает живую; старая — проигрывает. */
    const live = [mem({ id: 'z', ts: 100 })];
    const dead = [mem({ id: 'z', ts: 200, deleted: true })];
    assert.equal(L.mergeMemorials(live, dead)[0].deleted, true);
    assert.equal(L.mergeMemorials(dead, live)[0].deleted, true);
    const oldDead = [mem({ id: 'z', ts: 50, deleted: true })];
    assert.equal(L.mergeMemorials(live, oldDead)[0].deleted, false,
      'старая могила живую не убивает');
    /* Удалённая запись — минимальная форма (файл не пухнет). */
    const t = L.mergeMemorials([], dead)[0];
    assert.deepEqual(Object.keys(t).sort(),
      ['createdAt', 'deleted', 'id', 'ts', 'updatedAt'].sort(),
      'tombstone свёрнут к минимуму');
  });

  it('normMemorial: лимиты, даты, подарок, могила', () => {
    const n = L.normMemorial({
      id: 'x', short: 's'.repeat(200), lastName: 'l'.repeat(100),
      firstName: 'f'.repeat(100), middleName: 'm'.repeat(100),
      relation: 'r'.repeat(100),
      birthDate: '31.02.2000', birthDay: '13.45',
      deathDate: '29.02.2024', deathDay: '02.29',
      giftOn: true, giftDays: 999, createdAt: 1, updatedAt: 1, ts: 1
    });
    assert.equal(n.short.length, 120, 'short ≤120');
    assert.equal(n.lastName.length, 64, 'lastName ≤64');
    assert.equal(n.firstName.length, 64, 'firstName ≤64');
    assert.equal(n.middleName.length, 64, 'middleName ≤64');
    assert.equal(n.relation.length, 64, 'relation ≤64');
    assert.equal(n.birthDate, '', '31.02 — битая дата');
    assert.equal(n.birthDay, '', '13.45 — битый месяц/число');
    assert.equal(n.deathDate, '29.02.2024', 'високосный — ок');
    assert.equal(n.deathDay, '02.29', 'ММ.ДД валиден');
    assert.equal(n.giftDays, 365, 'giftDays ≤365');
    assert.equal(L.normMemorial({ id: 'y', giftOn: true, giftDays: 0 }).giftDays, 7,
      'пустой giftDays → 7');
    assert.equal('giftDays' in L.normMemorial({ id: 'y' }), false,
      'без giftOn giftDays не пишется');
    assert.equal('giftOn' in L.normMemorial({ id: 'y' }), false,
      'выключенный подарок не пишется');
    assert.equal(L.normMemorial({}), null, 'без id — null');
    const tomb = L.normMemorial({ id: 'z', deleted: true, lastName: 'X', ts: 5 });
    assert.deepEqual(Object.keys(tomb).sort(),
      ['createdAt', 'deleted', 'id', 'ts', 'updatedAt'].sort(),
      'могила — минимальная форма');
  });

  it('memorialsEqual / isMemorialsEmpty / createMemorial', () => {
    const a = [mem()];
    const b = [mem()];
    assert.equal(L.memorialsEqual(a, b), true);
    assert.equal(L.memorialsEqual(a, [mem({ ts: 2 })]), false);
    assert.equal(L.memorialsEqual(a, []), false);
    assert.equal(L.isMemorialsEmpty(undefined), true, 'нет массива — пусто');
    assert.equal(L.isMemorialsEmpty([]), true);
    assert.equal(L.isMemorialsEmpty([mem({ deleted: true })]), true,
      'одни могилы — пусто');
    assert.equal(L.isMemorialsEmpty(a), false);
    const arr = [];
    const m = L.createMemorial(arr, { lastName: 'Пётр', firstName: 'П', birthDate: '01.01.2000' }, 500);
    assert.equal(arr.length, 1, 'запись добавлена в массив');
    assert.equal(m.ts, 500, 'ts = now');
    assert.equal(m.lastName, 'Пётр');
    assert.equal(L.createMemorial(arr, { id: 'x', lastName: 'X', firstName: 'Y' }, 600).id, 'x',
      'свой id берётся как есть');
    assert.equal(L.normMemorial(null), null, 'null не превращается в запись');
  });

  it('restoreMemorialsWithTombstones: пропавшие в могилу, bumpTs для отката', () => {
    const keep = mem({ id: 'k', ts: 100 });
    const gone = mem({ id: 'g', ts: 100 });
    const out = L.restoreMemorialsWithTombstones([keep, gone], [keep], 900);
    assert.equal(out.length, 2, 'обе: копия + могила пропавшей');
    const g = out.find(x => x.id === 'g');
    assert.equal(g.deleted, true, 'пропавшая ушла в tombstone');
    assert.equal(g.ts, 900, 'свежая метка — синк не воскресит');
    const k = out.find(x => x.id === 'k');
    assert.equal(k.deleted, false, 'присутствующая жива');
    assert.equal(k.ts, 100, 'без bumpTs метка не трогается (восстановление копии)');
    /* Откат ↩: bumpTs=true — все записи из слепка со свежими метками. */
    const undo = L.restoreMemorialsWithTombstones([keep, gone], [keep], 900, true);
    assert.equal(undo.find(x => x.id === 'k').ts, 900, 'bumpTs поднял метку');
    /* Старая копия без memorials (undefined) — все текущие в могилу. */
    const all = L.restoreMemorialsWithTombstones([keep], undefined, 900);
    assert.equal(all.filter(x => x.deleted).length, 1);
    /* Свежая могила в копии не воскресает уже удалённую. */
    const dead = mem({ id: 'd', ts: 50, deleted: true });
    const res = L.restoreMemorialsWithTombstones([dead], [dead], 900);
    assert.equal(res[0].deleted, true, 'могила осталась могилой');
  });

  it('planTasks/planStats: памятные даты в tasks не попадают (регресс)', () => {
    /* Запись с полями памятной даты, затесавшаяся в tasks, — не план
     * (нет planDate) и не считается; памятные даты живут вне tasks. */
    const tasks = [
      { id: 'p', title: 'План', status: 'todo', indent: 0, planDate: '01.01.2027',
        createdAt: 1, updatedAt: 1, ts: 1 },
      { id: 'm', status: 'todo', indent: 0, lastName: 'Иванов', firstName: 'И',
        createdAt: 2, updatedAt: 2, ts: 2 }
    ];
    assert.equal(L.planTasks(tasks).length, 1, 'только настоящий план');
    assert.deepEqual(L.planStats(tasks), { todo: 1, done: 0 });
  });
});

describe('памятные даты: целостность (FR-107/D5)', () => {
  function mem(patch) {
    return Object.assign({
      id: 'm1', short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: '', birthDate: '', birthDay: '', relation: '',
      deathDate: '', deathDay: '', lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }
  const tasks = () => [
    { id: 'a', title: 'Живая', status: 'todo', indent: 0, createdAt: 1, updatedAt: 1, ts: 1 }
  ];

  it('integrityStatusOf: memorial / memorial-fired / tomb', () => {
    assert.equal(L.integrityStatusOf(mem()), 'memorial');
    assert.equal(L.integrityStatusOf(mem({ lastFired: 77 })), 'memorial-fired');
    assert.equal(L.integrityStatusOf(mem({ deleted: true })), 'tomb');
    /* Обычная задача — прежние статусы не тронуты. */
    assert.equal(L.integrityStatusOf({ id: 'a', title: 'X', status: 'todo' }), 'alive');
  });

  it('integritySnapshot: записи под префиксом m: + titles', () => {
    const s = L.integritySnapshot(tasks(), [mem(), mem({ id: 'm2', deleted: true })]);
    assert.equal(s.byId.a, 'alive');
    assert.equal(s.byId['m:m1'], 'memorial');
    assert.equal(s.byId['m:m2'], 'tomb');
    assert.equal(s.titles['m:m1'], 'Иванов Иван', 'title — ФИО');
    assert.equal(s.counts.alive, 1, 'counts считаются только по tasks');
  });

  it('integrityStatusLabel: «памятная дата…», а не «план…»', () => {
    assert.equal(L.integrityStatusLabel('memorial'), 'памятная дата');
    assert.equal(L.integrityStatusLabel('memorial-fired'), 'памятная дата сработала');
    /* Неожиданный переход ловится и метка читается по-русски. */
    const before = L.integritySnapshot([], [mem()]);
    const after = L.integritySnapshot([], [mem({ lastFired: 5 })]);
    const bad = L.integrityCheck(before, after, 'edit');
    assert.ok(bad, 'смена статуса при edit — тревога');
    const d = bad.details.find(x => x.id === 'm:m1');
    assert.equal(L.integrityStatusLabel(d.from), 'памятная дата');
    assert.equal(L.integrityStatusLabel(d.to), 'памятная дата сработала');
  });

  it('op memorial-create: addition легален, статусы существующих — нет', () => {
    const before = L.integritySnapshot([], [mem()]);
    /* Добавка — ок. */
    const add = L.integritySnapshot([], [mem(), mem({ id: 'm2', createdAt: 200, ts: 200 })]);
    assert.equal(L.integrityCheck(before, add, 'memorial-create'), null);
    /* Смена существующей при create — тревога. */
    const flip = L.integritySnapshot([], [mem({ lastFired: 5 })]);
    assert.ok(L.integrityCheck(before, flip, 'memorial-create'));
    /* Задача не должна меняться в memorial-операции. */
    const t2 = tasks();
    t2[0].deleted = true;
    const withTask = L.integritySnapshot(t2, [mem()]);
    assert.ok(L.integrityCheck(before, withTask, 'memorial-create'),
      'задача, тронутая memorial-create, — тревога');
  });

  it('op memorial-edit: статусы не двигаются, additions — тревога', () => {
    const before = L.integritySnapshot([], [mem()]);
    /* Смена имени (статус тот же) — ок. */
    const renamed = L.integritySnapshot([], [mem({ firstName: 'Пётр' })]);
    assert.equal(L.integrityCheck(before, renamed, 'memorial-edit'), null);
    /* Добавка при edit — тревога. */
    const add = L.integritySnapshot([], [mem(), mem({ id: 'm2', createdAt: 200, ts: 200 })]);
    assert.ok(L.integrityCheck(before, add, 'memorial-edit'));
    /* Воскрешение могилы при edit — тревога. */
    const deadBefore = L.integritySnapshot([], [mem({ deleted: true })]);
    const aliveAfter = L.integritySnapshot([], [mem()]);
    assert.ok(L.integrityCheck(deadBefore, aliveAfter, 'memorial-edit'));
  });

  it('op memorial-delete: только переход в tomb легален', () => {
    const before = L.integritySnapshot([], [mem(), mem({ id: 'm2', createdAt: 200, ts: 200 })]);
    const after = L.integritySnapshot([], [
      mem({ deleted: true, ts: 300 }),
      mem({ id: 'm2', createdAt: 200, ts: 200 })
    ]);
    assert.equal(L.integrityCheck(before, after, 'memorial-delete'), null,
      'цель удалена, чужая не тронута — ок');
    /* Чужая тоже ушла — тревога. */
    const both = L.integritySnapshot([], [
      mem({ deleted: true, ts: 300 }),
      mem({ id: 'm2', createdAt: 200, ts: 200, deleted: true })
    ]);
    assert.ok(L.integrityCheck(before, both, 'memorial-delete'));
    /* Задача задета — тревога. */
    const t2 = tasks();
    t2[0].deleted = true;
    assert.ok(L.integrityCheck(before, L.integritySnapshot(t2, [mem({ deleted: true, ts: 300 }),
      mem({ id: 'm2', createdAt: 200, ts: 200 })]), 'memorial-delete'));
  });

  it('op plan: memorial → memorial-fired легален', () => {
    const before = L.integritySnapshot(tasks(), [mem()]);
    const after = L.integritySnapshot(tasks(), [mem({ lastFired: 500 })]);
    assert.equal(L.integrityCheck(before, after, 'plan'), null,
      'срабатывание памятной даты в op plan — норма');
    /* А вот tomb-переход в plan — тревога. */
    const dead = L.integritySnapshot(tasks(), [mem({ deleted: true })]);
    assert.ok(L.integrityCheck(before, dead, 'plan'));
  });

  it('integritySyncCheck: memorials по LWW через m:-ключи', () => {
    const localMems = [mem({ ts: 100 })];
    const before = L.integritySnapshot(tasks(), localMems);
    /* Remote с более свежим lastFired/ts — легально. */
    const remoteMems = [mem({ ts: 500, lastFired: 400 })];
    const afterMems = [mem({ ts: 500, lastFired: 400 })];
    const after = L.integritySnapshot(tasks(), afterMems);
    assert.equal(L.integritySyncCheck(before, after, tasks(), tasks(),
      remoteMems, localMems), null, 'remote свежее — ок');
    /* Изменение без свежего remote — тревога. */
    const noRemote = L.integritySnapshot(tasks(), [mem({ ts: 100, lastFired: 9 })]);
    const bad = L.integritySyncCheck(before, noRemote, tasks(), tasks(),
      localMems, localMems);
    assert.ok(bad, 'правка без remote — тревога');
    assert.ok(bad.sampleIds.indexOf('m:m1') !== -1, 'id записи в sample');
  });
});

describe('памятные даты: краевые ветки (FR-107)', () => {
  function mem(patch) {
    return Object.assign({
      id: 'm1', short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: '', birthDate: '', birthDay: '', relation: '',
      deathDate: '', deathDay: '', lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }

  it('memorial-delete: воскрешение и смена статуса — тревога (ветка else)', () => {
    const before = L.integritySnapshot([], [mem({ deleted: true })]);
    /* Воскрешение: tomb → живая. */
    const alive = L.integritySnapshot([], [mem()]);
    assert.ok(L.integrityCheck(before, alive, 'memorial-delete'),
      'воскрешение при удалении — тревога');
    /* Смена статуса без tomb: memorial → memorial-fired. */
    const before2 = L.integritySnapshot([], [mem()]);
    const fired = L.integritySnapshot([], [mem({ lastFired: 5 })]);
    assert.ok(L.integrityCheck(before2, fired, 'memorial-delete'),
      'lastFired при удалении — тревога');
    /* Могила осталась могилой — ок (0 переходов). */
    const same = L.integritySnapshot([], [mem({ deleted: true })]);
    assert.equal(L.integrityCheck(before, same, 'memorial-delete'), null);
  });

  it('normMemorial: без ts берёт updatedAt, битые giftDays/deathDay', () => {
    const n = L.normMemorial({ id: 'x', updatedAt: 77, deathDay: '13.45' });
    assert.equal(n.ts, 77, 'ts отсутствует → updatedAt');
    assert.equal(n.deathDay, '', 'битый deathDay отброшен');
    assert.equal(L.normMemorial({ id: 'y', updatedAt: 5 }).updatedAt, 5);
    /* Повреждённый объект не роняет нормализацию массива. */
    const arr = L.normalizeMemorials([null, 42, { id: 'ok', ts: 1 }, 'x']);
    assert.equal(arr.length, 1, 'мусор отфильтрован, живая запись осталась');
    assert.equal(arr[0].id, 'ok');
  });

  it('mergeMemorials: записи без ts и мусор в массивах', () => {
    /* lt/rt = 0 (нет ts) — локальная побеждает при равных нулях. */
    const l = [{ id: 'a', createdAt: 1 }];
    const r = [{ id: 'a', createdAt: 2 }];
    assert.equal(L.mergeMemorials(l, r)[0].createdAt, 1, 'равные 0 — локальная');
    const m = L.mergeMemorials([null, { id: 'b', ts: 5 }], [{ id: 'c', ts: 6 }, false]);
    assert.deepEqual(m.map((x) => x.id).sort(), ['b', 'c'], 'мусор не мешает union');
  });

  it('restoreMemorialsWithTombstones: текущего нет, могила в текущем без копии', () => {
    /* Текущего массива нет — возвращается копия как есть. */
    const out = L.restoreMemorialsWithTombstones(undefined, [mem({ ts: 9 })], 500);
    assert.equal(out.length, 1);
    assert.equal(out[0].ts, 9, 'без bumpTs метка копии не тронута');
    /* Мусор в текущем не мешает. */
    const out2 = L.restoreMemorialsWithTombstones([null, { id: 'g', ts: 1 }],
      [], 500);
    assert.equal(out2.length, 1, 'null пропущен, живая похоронена');
    assert.equal(out2[0].deleted, true);
    /* Уже удалённая, отсутствующая в копии, — несёт могилу дальше. */
    const dead = mem({ id: 'd', ts: 10, deleted: true });
    const out3 = L.restoreMemorialsWithTombstones([dead], [], 500);
    assert.equal(out3.length, 1);
    assert.equal(out3[0].deleted, true, 'старая могила сохранена');
    assert.equal(out3[0].ts, 10, 'могила без bumpTs не переписана');
  });

  it('createMemorial: обязательны lastName/firstName, giftOn:false без giftDays', () => {
    const arr = [];
    const m = L.createMemorial(arr, { lastName: 'Иванов', firstName: 'Иван' });
    assert.equal(arr.length, 1, 'валидная запись в массиве (nowMs по умолчанию)');
    assert.ok(m.id, 'id сгенерирован');
    assert.equal(m.deleted, false);
    /* Обязательны lastName+firstName (FR-108/2А) — иначе null, в массив не идёт. */
    assert.equal(L.createMemorial(arr, { id: 'b', firstName: 'Иван' }), null, 'без фамилии');
    assert.equal(L.createMemorial(arr, { id: 'c', lastName: 'Иванов' }), null, 'без имени');
    assert.equal(L.createMemorial(arr, { id: 'd' }), null, 'без обоих');
    assert.equal(L.createMemorial(arr, { id: 'e', lastName: '', firstName: 'Иван' }), null,
      'пустая фамилия после trim');
    assert.equal(arr.length, 1, 'отклонённые не попадают в массив');
    /* giftOn:false с giftDays не пишет giftDays. */
    const n = L.normMemorial({ id: 'z', giftOn: false, giftDays: 3 });
    assert.equal('giftDays' in n, false);
  });
});

describe('памятные даты: расчёты и тексты (FR-108…FR-113)', () => {
  /* Локальное время (форматы дат календарные, TZ не важен). */
  function localMs(y, mo, d, h) { return new Date(y, mo - 1, d, h || 12, 0, 0).getTime(); }
  function mem(patch) {
    return Object.assign({
      id: 'm1', short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: 'Иванович', birthDate: '25.12.1959', birthDay: '',
      relation: '', deathDate: '', deathDay: '', lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }
  const NOW = localMs(2026, 11, 1); /* 01.11.2026 — до 25.12 */

  it('экспорты расчётов в api (DoD)', () => {
    for (const n of ['clarifyMemorial', 'getMemorial', 'nextMemorialDate',
      'memAge', 'memYearsSince', 'memElapsed', 'memDaysLeft', 'memMonthGen',
      'memRowText', 'memChildTitle', 'giftChildTitle', 'memDueKind',
      'memGiftDue', 'memStats', 'fireChildTitle', 'fireMemorial', 'dueAll']) {
      assert.equal(typeof L[n], 'function', 'нет экспорта ' + n);
    }
  });

  it('clarifyMemorial: дата/подарок пишутся, lastFired не сбрасывается', () => {
    const arr = [];
    L.createMemorial(arr, { id: 'x', lastName: 'Иванов', firstName: 'Иван',
      deathDay: '12.25' }, 100);
    L.clarifyMemorial(arr, 'x', { lastFired: 500 }, 200); /* сработала */
    const out = L.clarifyMemorial(arr, 'x', {
      deathDate: '25.12.2016', giftOn: true, giftDays: 5 }, 300);
    assert.equal(out.deathDate, '25.12.2016', 'дата пишется');
    assert.equal(out.giftOn, true, 'giftOn пишется');
    assert.equal(out.giftDays, 5, 'giftDays пишется');
    assert.equal(out.lastFired, 500, 'lastFired при перевооружении не сброшен');
    assert.equal(out.ts, 300, 'ts = now');
    assert.equal(out.updatedAt, 300);
    /* Пустой giftDays при включённом giftOn → дефолт 7. */
    assert.equal(L.clarifyMemorial(arr, 'x', { giftDays: '' }, 400).giftDays, 7);
    /* giftOn:false снимает обе поля подарка. */
    const off = L.clarifyMemorial(arr, 'x', { giftOn: false }, 500);
    assert.equal(off.giftOn, undefined, 'giftOn снят');
    assert.equal('giftDays' in off, false, 'giftDays снят вместе с флагом');
    /* Патч, оставляющий запись без фамилии/имени, отвергается целиком. */
    assert.equal(L.clarifyMemorial(arr, 'x', { lastName: '   ' }, 600), null);
    assert.equal(L.getMemorial(arr, 'x').lastName, 'Иванов',
      'отклонённый патч не применился');
    assert.equal(L.clarifyMemorial(arr, 'x', { firstName: '' }, 700), null);
    /* Нет записи (или она в могиле) — null. */
    assert.equal(L.clarifyMemorial(arr, 'nope', { lastName: 'X', firstName: 'Y' }), null);
    assert.equal(L.getMemorial(arr, 'nope'), null);
    assert.equal(L.getMemorial(arr, 'tomb'), null, 'могила не находится');
    /* Невалидные даты правятся в пустоту (как norm). */
    const bad = L.clarifyMemorial(arr, 'x', { birthDate: '31.02.2000', birthDay: '13.45' }, 800);
    assert.equal(bad.birthDate, '', '31.02 — битая');
    assert.equal(bad.birthDay, '', '13.45 — битая');
  });

  it('NG-15: clarifyTask памятные даты не пишет', () => {
    const t = L.blankTasks();
    L.createTask(t, 'Задача', 100, { id: 't1' });
    L.clarifyTask(t, 't1', { lastName: 'Иванов', firstName: 'Иван',
      birthDate: '25.12.1959', giftOn: true, giftDays: 7, lastFired: 5,
      relation: 'дед', short: 'коротко' }, 200);
    const task = L.getTask(t, 't1');
    assert.equal(task.title, 'Задача');
    assert.equal(task.lastName, undefined, 'lastName не пишется в задачу');
    assert.equal(task.firstName, undefined);
    assert.equal(task.birthDate, undefined, 'birthDate не пишется в задачу');
    assert.equal(task.giftOn, undefined);
    assert.equal(task.giftDays, undefined);
    assert.equal(task.lastFired, undefined);
    assert.equal(task.relation, undefined);
    assert.equal(task.short, undefined);
    assert.equal(L.normalizeTask({ id: 'y', title: 'З', lastName: 'X' }).lastName, undefined,
      'normalizeTask вычищает поля памятной даты');
  });

  it('nextMemorialDate: сегодня/прошло → следующий год (FR-110)', () => {
    const r = mem();
    assert.equal(L.nextMemorialDate(r, localMs(2026, 11, 1)), '25.12.2026',
      'ещё не наступило — текущий год');
    assert.equal(L.nextMemorialDate(r, localMs(2026, 12, 25)), '25.12.2026',
      'наступила сегодня — текущий год');
    assert.equal(L.nextMemorialDate(r, localMs(2026, 12, 26)), '25.12.2027',
      'прошла — следующий год');
    assert.equal(L.nextMemorialDate(r, localMs(2026, 11, 1), 'death'), '',
      'для смерти даты нет');
    assert.equal(L.nextMemorialDate(mem({ birthDate: '' }), localMs(2026, 1, 1)), '',
      'дат нет — пусто');
    assert.equal(L.nextMemorialDate(null, localMs(2026, 1, 1)), '', 'null — пусто');
    /* Только ММ.ДД: год подставляется (поле повтора не пишется). */
    assert.equal(L.nextMemorialDate(mem({ birthDate: '', birthDay: '12.25' }),
      localMs(2026, 11, 1)), '25.12.2026');
  });

  it('nextMemorialDate: 29.02 → 28.02 в невисокосный, 29.02 в високосный', () => {
    const r = mem({ birthDate: '29.02.2000' });
    assert.equal(L.nextMemorialDate(r, localMs(2026, 1, 1)), '28.02.2026',
      '2026 не високосный — кламп 28');
    assert.equal(L.nextMemorialDate(r, localMs(2026, 3, 1)), '28.02.2027',
      'после 28.02 ушли в следующий год');
    assert.equal(L.nextMemorialDate(r, localMs(2028, 1, 1)), '29.02.2028',
      '2028 високосный — снова 29');
    assert.equal(L.nextMemorialDate(r, localMs(2028, 3, 1)), '28.02.2029',
      '2029 невисокосный');
  });

  it('memDaysLeft: календарные дни до ближайшей даты', () => {
    assert.equal(L.memDaysLeft(mem(), localMs(2026, 11, 1)), 54, '01.11 → 25.12');
    assert.equal(L.memDaysLeft(mem(), localMs(2026, 12, 24)), 1, 'завтра');
    assert.equal(L.memDaysLeft(mem(), localMs(2026, 12, 25)), 0, 'сегодня');
    assert.equal(L.memDaysLeft(mem({ birthDate: '', birthDay: '' }), NOW), null,
      'дат нет — null');
  });

  it('memAge: год ближайшего дня рождения (1959/2026 → 67, после → 68)', () => {
    const r = mem();
    assert.equal(L.memAge(r, localMs(2026, 11, 1)), 67, '25.12 ещё не наступило');
    assert.equal(L.memAge(r, localMs(2026, 12, 25)), 67, 'в день — текущий год');
    assert.equal(L.memAge(r, localMs(2026, 12, 26)), 68, 'после даты — следующий');
    assert.equal(L.memAge(mem({ birthDate: '', birthDay: '12.25' }), NOW), null,
      'без года — null');
    assert.equal(L.memAge(mem({ birthDate: '' }), NOW), null, 'дат рождения нет');
    /* birthDate главнее birthDay: год берётся из полной даты. */
    assert.equal(L.memAge(mem({ birthDate: '25.12.1959', birthDay: '01.03' }), NOW), 67);
  });

  it('memYearsSince: год ближайшей годовщины смерти (2016 → 10, после → 11)', () => {
    const r = mem({ birthDate: '', deathDate: '25.12.2016' });
    assert.equal(L.memYearsSince(r, localMs(2026, 11, 1)), 10, 'дата ещё не прошла');
    assert.equal(L.memYearsSince(r, localMs(2026, 12, 25)), 10, 'в день — текущий');
    assert.equal(L.memYearsSince(r, localMs(2026, 12, 26)), 11, 'прошла — следующий');
    assert.equal(L.memYearsSince(mem({ deathDate: '', deathDay: '12.25' }), NOW), null,
      'без года — null');
    assert.equal(L.memYearsSince(mem({ deathDate: '' }), NOW), null, 'даты смерти нет');
    /* deathDate главнее deathDay. */
    assert.equal(L.memYearsSince(mem({ deathDate: '25.12.2016', deathDay: '07.07' }), NOW), 10);
  });

  it('приоритет дат: deathDate > deathDay > birthDate > birthDay', () => {
    const both = mem({ deathDate: '01.01.2016', deathDay: '07.07' });
    assert.equal(L.nextMemorialDate(both, NOW), '01.01.2027', 'смерть главнее рождения');
    assert.ok(L.memRowText(both, NOW).includes('· умер · 01.01.2016'),
      'значение из deathDate');
    assert.equal(L.nextMemorialDate(mem({ birthDate: '25.12.1959', birthDay: '01.03' }),
      NOW), '25.12.2026', 'полная дата главнее месяца-числа');
    assert.equal(L.nextMemorialDate(mem({ birthDate: '', birthDay: '15.12',
      deathDate: '', deathDay: '07.07' }), NOW), '07.07.2027',
      'deathDay главнее birthDay (даже когда рождение ближе по календарю)');
    assert.ok(L.memRowText(mem({ deathDate: '', deathDay: '07.07' }), NOW)
      .includes('· умер · 07.07'), 'значение из deathDay');
    assert.ok(L.memRowText(mem(), NOW).includes('· родился · 25.12.1959'),
      'нет death — берём birth');
  });

  it('memElapsed: полные годы/месяцы/дни; без года — null', () => {
    assert.deepEqual(L.memElapsed(mem(), localMs(2026, 12, 26)),
      { years: 67, months: 0, days: 1 });
    assert.deepEqual(L.memElapsed(mem(), localMs(2026, 11, 1)),
      { years: 66, months: 10, days: 7 });
    assert.deepEqual(L.memElapsed(mem(), localMs(2026, 12, 25)),
      { years: 67, months: 0, days: 0 }, 'в день рождения — ровно 67');
    assert.equal(L.memElapsed(mem({ birthDate: '', birthDay: '12.25' }), NOW), null,
      'без года — не считается');
    assert.equal(L.memElapsed(mem({ birthDate: '', birthDay: '' }), NOW), null,
      'дат нет — null');
    /* Источник — приоритет: смерть, а не рождение. */
    assert.deepEqual(L.memElapsed(mem({ deathDate: '01.01.2016' }), localMs(2026, 11, 1)),
      { years: 10, months: 10, days: 0 });
  });

  it('memRowText: формат FR-109 без возраста (v255 — годы только на шильдике)', () => {
    assert.equal(L.memRowText(mem(), NOW),
      'Иванов Иван Иванович · родился · 25.12.1959');
    /* Возраст в текст поля не попадает — дублирования с шильдиком нет. */
    assert.ok(!/\d+ лет/.test(L.memRowText(mem(), NOW)), 'в строке есть возраст');
    /* Только deathDay: год нет → всё равно три сегмента. */
    const onlyDeathDay = mem({ birthDate: '', middleName: '', lastName: 'Петров',
      firstName: 'Пётр', deathDate: '', deathDay: '12.25' });
    assert.equal(L.memRowText(onlyDeathDay, NOW), 'Петров Пётр · умер · 25.12');
    assert.equal(L.memRowText(onlyDeathDay, NOW).split(' · ').length, 3,
      'три сегмента, сегмента лет нет');
    /* Без middleName — без него; без дат — одно ФИО. */
    assert.equal(L.memRowText(mem({ middleName: '' }), NOW),
      'Иванов Иван · родился · 25.12.1959');
    assert.equal(L.memRowText(mem({ birthDate: '', birthDay: '' }), NOW),
      'Иванов Иван Иванович');
    assert.equal(L.memRowText(mem({ lastName: '', firstName: '', middleName: '',
      birthDate: '', birthDay: '' }), NOW), '', 'пустая запись — пустая строка');
    assert.equal(L.memRowText(mem({ deleted: true }), NOW), '', 'могила — пусто');
  });

  it('memRowText: родство после отчества через « · » (v262 — поле 4 сцепки)', () => {
    /* Родство — отдельный сегмент с тем же разделителем, что у « · родился ·». */
    assert.equal(L.memRowText(mem({ relation: 'дедушка' }), NOW),
      'Иванов Иван Иванович · дедушка · родился · 25.12.1959');
    /* Пустое родство — без него, без двойных разделителей. */
    assert.equal(L.memRowText(mem({ relation: '' }), NOW),
      'Иванов Иван Иванович · родился · 25.12.1959');
    /* Без отчества — родство после имени. */
    assert.equal(L.memRowText(mem({ middleName: '', relation: 'бабушка' }), NOW),
      'Иванов Иван · бабушка · родился · 25.12.1959');
    /* Без дат — только ФИО и родство. */
    assert.equal(L.memRowText(mem({ birthDate: '', birthDay: '',
      relation: 'дедушка' }), NOW), 'Иванов Иван Иванович · дедушка');
    /* Родство без ФИО — только родство (нет висячего разделителя). */
    assert.equal(L.memRowText(mem({ lastName: '', firstName: '', middleName: '',
      birthDate: '', birthDay: '', relation: 'дядя' }), NOW), 'дядя');
    /* Сегменты сцепки не рвут « · ». */
    assert.equal(L.memRowText(mem({ relation: 'дедушка' }), NOW)
      .split(' · ').length, 4, 'четыре сегмента');
    assert.equal(L.memRowText(mem({ relation: '' }), NOW)
      .split(' · ').length, 3, 'три сегмента без родства');
  });

  it('memMonthGen: родительный падеж месяца', () => {
    assert.equal(L.memMonthGen(12), 'декабря');
    assert.equal(L.memMonthGen(1), 'января');
    assert.equal(L.memMonthGen('7'), 'июля');
    assert.equal(L.memMonthGen(0), '', 'месяца 0 нет');
    assert.equal(L.memMonthGen(13), '', 'месяца 13 нет');
    assert.equal(L.memMonthGen(''), '', 'пусто');
    assert.equal(L.memMonthGen('мусор'), '', 'мусор');
    assert.equal(L.memMonthGen(null), '', 'null');
  });

  it('memChildTitle: шаблоны дня рождения и годовщины (FR-111)', () => {
    assert.equal(L.memChildTitle(mem({ relation: 'дедушке', middleName: '' }), NOW),
      'Поздравить с днём рождения дедушке Иванов Иван ' +
      '(25 декабря - исполняется 67 лет с 1959 года)');
    assert.equal(L.memChildTitle(mem({ relation: 'бабушке', birthDate: '',
      deathDate: '25.12.2016' }), NOW),
      'Упомянуть бабушке Иванов Иван Иванович (25 декабря - 10 лет назад с 2016 года)');
    /* Приоритет: смерть важнее рождения — шаблон «Упомянуть». */
    assert.ok(L.memChildTitle(mem({ deathDate: '25.12.2016' }), NOW)
      .startsWith('Упомянуть '), 'источник — death');
    /* Опускание отсутствующих частей. */
    assert.equal(L.memChildTitle(mem({ relation: '', middleName: '' }), NOW),
      'Поздравить с днём рождения Иванов Иван ' +
      '(25 декабря - исполняется 67 лет с 1959 года)', 'без relation и отчества');
    assert.equal(L.memChildTitle(mem({ birthDate: '', middleName: '', relation: '',
      deathDate: '', deathDay: '12.25' }), NOW), 'Упомянуть Иванов Иван (25 декабря)',
      'deathDay без года — скобки с датой (v273)');
    assert.equal(L.memChildTitle(mem({ birthDate: '', birthDay: '12.25',
      deathDate: '', deathDay: '', relation: '', middleName: '' }), NOW),
      'Поздравить с днём рождения Иванов Иван (25 декабря)',
      'birthDay без года — скобки с датой (v273)');
    assert.equal(L.memChildTitle(mem({ birthDate: '', birthDay: '',
      deathDate: '', deathDay: '' }), NOW), '', 'дат нет — дочки нет');
    assert.equal(L.memChildTitle(mem({ lastName: '', firstName: '',
      middleName: '' }), NOW), '',
      'пустое «relation+ФИО» — дочки нет');
    assert.equal(L.memChildTitle(mem({ deleted: true }), NOW), '', 'могила — пусто');
  });

  it('giftChildTitle: подарок без года — скобки с датой (v273)', () => {
    assert.equal(L.giftChildTitle(mem({ relation: 'дедушке', giftOn: true }), NOW),
      'Выбрать подарок для дедушке Иванов Иван Иванович ' +
      '(день рождения 25 декабря - исполняется 67 лет)');
    assert.equal(L.giftChildTitle(mem({ giftOn: true, birthDate: '', birthDay: '12.25' }),
      NOW), 'Выбрать подарок для Иванов Иван Иванович (день рождения 25 декабря)',
      'birthDay без года — скобки с датой');
    assert.equal(L.giftChildTitle(mem({ giftOn: true, birthDate: '' }), NOW), '',
      'дня рождения нет — дочки нет');
    assert.equal(L.giftChildTitle(mem({ giftOn: false }), NOW), '',
      'без giftOn — подарка нет');
    /* v265: death-поля — не запрет, а смена источника и шаблона. */
    assert.equal(L.giftChildTitle(mem({ giftOn: true, deathDate: '01.01.2020' }),
      NOW), 'Подготовиться к дате упоминания: Иванов Иван Иванович ' +
      '(1 января - 7 лет назад с 2020 года)', 'deathDate — подготовка к упоминанию');
    assert.equal(L.giftChildTitle(mem({ giftOn: true, deathDate: '',
      deathDay: '01.01' }), NOW),
      'Подготовиться к дате упоминания: Иванов Иван Иванович (1 января)',
      'deathDay без года — скобки с датой');
  });

  it('memGiftDue: окно giftDays от дня рождения или даты смерти (v265)', () => {
    const g = mem({ relation: 'дедушке', giftOn: true, giftDays: 7 });
    assert.equal(L.memGiftDue(g, localMs(2026, 12, 17)), false, 'за 8 дней — рано');
    assert.equal(L.memGiftDue(g, localMs(2026, 12, 18)), true, 'за 7 дней — граница');
    assert.equal(L.memGiftDue(g, localMs(2026, 12, 24)), true, 'за 1 день');
    assert.equal(L.memGiftDue(g, localMs(2026, 12, 25)), false,
      'в день рождения — уже главный повод');
    assert.equal(L.memGiftDue(g, localMs(2026, 11, 1)), false, 'ещё далеко');
    assert.equal(L.memGiftDue(mem({ giftOn: false }), localMs(2026, 12, 20)), false,
      'флаг выключен');
    /* v265: death-поля включают окно к годовщине смерти (01.01), а не
     * к дню рождения (25.12): в декабре — мимо, у 01.01 — в окне. */
    assert.equal(L.memGiftDue(mem({ giftOn: true, deathDate: '01.01.2020' }),
      localMs(2026, 12, 20)), false, 'окно идёт к дате смерти, не к рождению');
    assert.equal(L.memGiftDue(mem({ giftOn: true, deathDate: '01.01.2020' }),
      localMs(2025, 12, 27)), true, 'за 5 дней до годовщины — пора');
    assert.equal(L.memGiftDue(mem({ giftOn: true, deathDate: '01.01.2020' }),
      localMs(2025, 12, 24)), false, 'за 8 дней до годовщины — рано');
    assert.equal(L.memGiftDue(mem({ giftOn: true, deathDate: '', deathDay: '01.01' }),
      localMs(2025, 12, 28)), true, 'deathDay без года — окно тоже работает');
    assert.equal(L.memGiftDue(mem({ giftOn: true, deathDate: '', deathDay: '01.01' }),
      localMs(2026, 1, 1)), false, 'в сам день — главный повод (memDueKind)');
    /* Окно уже срабатывало (lastFired ≥ начала окна) — дубля нет. */
    assert.equal(L.memGiftDue(mem({ giftOn: true, lastFired: localMs(2026, 12, 18) }),
      localMs(2026, 12, 19)), false, 'в этом окне уже срабатывала');
    assert.equal(L.memGiftDue(mem({ giftOn: true, lastFired: localMs(2026, 11, 1) }),
      localMs(2026, 12, 20)), true, 'прошлогодняя/давняя метка окно не блокирует');
    /* Нет даты рождения и смерти — напоминание не считается. */
    assert.equal(L.memGiftDue(mem({ giftOn: true, birthDate: '', birthDay: '' }),
      localMs(2026, 12, 20)), false);
    assert.equal(L.memGiftDue(null, NOW), false, 'null — false');
    /* v265: окно пересекает Новый год — январские даты живы. */
    const jan = mem({ giftOn: true, giftDays: 7, birthDate: '', birthDay: '01.01' });
    assert.equal(L.memGiftDue(jan, localMs(2025, 12, 28)), true,
      'за 4 дня до 01.01 — окно прошлогоднего декабря работает');
    assert.equal(L.memGiftDue(jan, localMs(2025, 12, 24)), false,
      'за 8 дней до 01.01 — рано');
    assert.equal(L.memGiftDue(jan, localMs(2026, 1, 1)), false,
      'в сам день 01.01 — главный повод');
  });

  it('memDueKind: главная дата текущего года наступила и не срабатывала', () => {
    const r = mem();
    assert.equal(L.memDueKind(r, localMs(2026, 11, 1)), '', 'до 25.12 — не пора');
    assert.equal(L.memDueKind(r, localMs(2026, 12, 25)), 'birth', 'в день — пора');
    assert.equal(L.memDueKind(r, localMs(2026, 12, 26)), 'birth',
      'после даты в этом году — пора, пока не срабатывала');
    assert.equal(L.memDueKind(mem({ lastFired: localMs(2026, 12, 25) }),
      localMs(2026, 12, 26)), '', 'сработала — дубля нет');
    assert.equal(L.memDueKind(mem({ lastFired: localMs(2025, 12, 25) }),
      localMs(2026, 12, 26)), 'birth', 'прошлогодний огонь не мешает');
    assert.equal(L.memDueKind(mem({ birthDate: '', deathDate: '01.01.2016' }),
      localMs(2026, 1, 1)), 'death', 'источник — смерть');
    assert.equal(L.memDueKind(mem({ birthDate: '', birthDay: '' }), NOW), '',
      'дат нет — не срабатывает');
    assert.equal(L.memDueKind(mem({ deleted: true }), localMs(2026, 12, 25)), '',
      'могила не срабатывает');
  });

  it('memStats: классификация записей и нулевые счётчики (acceptance)', () => {
    const list = [
      mem({ id: 'a', birthDate: '25.12.1959', deathDate: '01.01.2020' }),
      mem({ id: 'b', birthDate: '', birthDay: '12.25' }),
      mem({ id: 'c', birthDate: '', birthDay: '', deathDate: '01.01.2020' }),
      mem({ id: 'd', birthDate: '', birthDay: '', deathDate: '', short: 'без дат' }),
      mem({ id: 'e', deleted: true, birthDate: '01.01.2000' })
    ];
    assert.deepEqual(L.memStats(list),
      { total: 4, births: 2, birthsWithDeath: 1, deathsWithoutBirth: 1 },
      'рождение+смерть — в «дней рождений (в т.ч. умерли)», могилы нет');
    assert.deepEqual(L.memStats([]),
      { total: 0, births: 0, birthsWithDeath: 0, deathsWithoutBirth: 0 },
      'нули печатаются всегда');
    assert.deepEqual(L.memStats(undefined),
      { total: 0, births: 0, birthsWithDeath: 0, deathsWithoutBirth: 0 },
      'нет массива — нули');
    assert.deepEqual(L.memStats([null, 42, mem({ id: 'z' })]),
      { total: 1, births: 1, birthsWithDeath: 0, deathsWithoutBirth: 0 },
      'мусор в массиве пропускается');
  });

  it('fireChildTitle: диспетчер план / памятная дата / подарок', () => {
    assert.equal(L.fireChildTitle({ title: 'Купить масло', planDate: '16.10.2026' }),
      'Купить масло (16.10.2026)', 'план — planChildTitle');
    assert.equal(L.fireChildTitle({ title: 'X', planDate: '' }), '', 'битый план — пусто');
    assert.equal(L.fireChildTitle({ title: 'Купить масло', planDate: '01.12.2026',
      repeatEvery: 1, repeatUnit: 'day' }, localMs(2026, 12, 1)),
      'Купить масло (01.12.2026, кажд. д., 02.12.2026)',
      'повторяемый план — период и следующая дата');
    assert.equal(L.fireChildTitle({ title: 'Купить масло', planDate: '31.01.2026',
      repeatEvery: 1, repeatUnit: 'month', repeatDay: 31 }, localMs(2026, 1, 31)),
      'Купить масло (31.01.2026, кажд. мес., 28.02.2026)',
      'повтор на 31-е — следующая дата поджимается к короткому месяцу');
    const r = mem({ relation: '', middleName: '', giftOn: true });
    assert.ok(L.fireChildTitle({ mem: r, event: 'birth' }, NOW)
      .startsWith('Поздравить с днём рождения '), 'event birth → memChildTitle');
    assert.ok(L.fireChildTitle({ mem: r, event: 'death' }, NOW).startsWith('Поздравить '),
      'event death у записи без death-полей идёт по источнику (рождение)');
    assert.ok(L.fireChildTitle({ mem: mem({ deathDate: '25.12.2016' }), event: 'death' }, NOW)
      .startsWith('Упомянуть '), 'event death → «Упомянуть»');
    assert.ok(L.fireChildTitle({ mem: r, event: 'gift' }, NOW)
      .startsWith('Выбрать подарок для '), 'event gift → giftChildTitle');
    assert.ok(L.fireChildTitle(r, NOW)
      .startsWith('Поздравить с днём рождения '), 'запись без обёртки — по источнику');
    assert.equal(L.fireChildTitle(null), '', 'null — пусто');
    assert.equal(L.fireChildTitle(undefined), '', 'undefined — пусто');
    assert.equal(L.fireChildTitle('мусор'), '', 'строка — пусто');
    assert.equal(L.fireChildTitle({}), '', 'пустой объект — пусто');
  });

  it('fireMemorial: огонь — lastFired = now (обновление, не обнуление)', () => {
    const r = mem({ lastFired: 500 });
    const out = L.fireMemorial(r, 1000);
    assert.equal(out, r, 'возвращает ту же запись');
    assert.equal(r.lastFired, 1000, 'lastFired = now');
    assert.equal(r.ts, 1000, 'свежий ts для синка');
    assert.equal(r.updatedAt, 1000);
    /* Повторный огонь двигает вперёд, НЕ обнуляет (в отличие от
     * planFired у плана с повтором): ноль открыл бы дубль в этом же окне. */
    L.fireMemorial(r, 2000);
    assert.equal(r.lastFired, 2000);
    assert.notEqual(r.lastFired, 0);
    assert.equal(L.fireMemorial(mem({ deleted: true }), 1000), null, 'могила — null');
    assert.equal(L.fireMemorial(null, 1000), null, 'null — null');
    assert.equal(L.fireMemorial('мусор', 1000), null, 'строка — null');
  });

  it('dueAll: единый список планов, дат и подарков (FR-111)', () => {
    const day = localMs(2026, 12, 25, 12, 0);
    /* Общий порог часа planFireHour на ВЕСЬ проход: до порога не
     * срабатывает ничего — ни планы, ни даты. */
    assert.deepEqual(L.dueAll([], [], {}, localMs(2026, 12, 25, 4, 0)), [],
      'до 05:00 — тишина');
    assert.deepEqual(L.dueAll([], [], { planFireHour: 9 }, localMs(2026, 12, 25, 8, 0)), [],
      'свой порог часа');
    const tasks = [{ id: 'p', title: 'Купить', status: 'todo',
      planDate: '25.12.2026', planFired: 0, indent: 0, createdAt: 1, ts: 1 }];
    const birth = mem({ id: 'm1', birthDate: '25.12.1959' });
    const death = mem({ id: 'm2', birthDate: '', deathDate: '25.12.2016' });
    const out = L.dueAll(tasks, [birth, death], {}, day);
    assert.equal(out.length, 3, 'план + две записи');
    assert.equal(out[0].title, 'Купить', 'план — сама задача (без обёртки)');
    assert.equal(out[1].event, 'birth', 'день рождения → birth');
    assert.equal(out[1].mem.id, 'm1');
    assert.equal(out[2].event, 'death', 'годовщина смерти → death');
    assert.equal(out[2].mem.id, 'm2');
    /* Диспетчер по элементам списка даёт нужные шаблоны. */
    assert.ok(L.fireChildTitle(out[0], day).startsWith('Купить (25.12.2026)'));
    assert.ok(L.fireChildTitle(out[1], day)
      .startsWith('Поздравить с днём рождения '), 'birth → «Поздравить»');
    assert.ok(L.fireChildTitle(out[2], day).startsWith('Упомянуть '), 'death → «Упомянуть»');
    /* Пустые/битые массивы. */
    assert.deepEqual(L.dueAll([], undefined, {}, day), [], 'нет memorials — только планы');
    assert.deepEqual(L.dueAll(undefined, [], {}, day), [], 'нет tasks — пусто');
    assert.deepEqual(L.dueAll(null, null, null, day), [], 'мусор — пусто');
    /* Могилы и сработавшие в список не попадают. */
    assert.deepEqual(L.dueAll([], [mem({ id: 'z', deleted: true, birthDate: '25.12.2000' })],
      {}, day), [], 'могила не due');
    assert.deepEqual(L.dueAll([], [mem({ id: 'z', birthDate: '25.12.1959',
      lastFired: day })], {}, day), [], 'в этом году уже сработала');
    const fired = tasks[0];
    fired.planFired = day;
    assert.deepEqual(L.dueAll([fired], [], {}, day), [], 'сработавший план не due');
  });

  it('dueAll: окно за giftDays дней — подарок или подготовка к упоминанию (v265)', () => {
    /* 18.12 → 25.12 = 7 дней: окно подарка (пустой giftDays = 7);
     * birthDay хранится как ММ.ДД (FR-107), т.е. 12.25. */
    const win = localMs(2026, 12, 18, 12, 0);
    const g = mem({ id: 'g1', birthDate: '', birthDay: '12.25', giftOn: true });
    const out = L.dueAll([], [g], {}, win);
    assert.equal(out.length, 1, 'за 7 дней подарок пора');
    assert.equal(out[0].event, 'gift');
    assert.ok(L.fireChildTitle(out[0], win)
      .startsWith('Выбрать подарок для '), 'подарок → «Выбрать подарок»');
    /* Раньше окна (8 дней) — тишина; в день главного повода подарок
     * не due (days < 1) — его делает memDueKind отдельным событием. */
    assert.deepEqual(L.dueAll([], [g], {}, localMs(2026, 12, 17, 12, 0)), [],
      'за 8 дней — рано');
    assert.equal(L.dueAll([], [g], {}, localMs(2026, 12, 25, 12, 0))[0].event, 'birth',
      'в день — главный повод, не подарок');
    /* v265: запись с death-полями — окно идёт к годовщине смерти, а не
     * к дню рождения: в декабре (к 01.01) окно закрыто, главный повод —
     * догон прошедшей годовщины (memDueKind). */
    const gd = mem({ id: 'g2', birthDate: '25.12.1959', deathDate: '01.01.2020',
      giftOn: true });
    assert.equal(L.dueAll([], [gd], {}, win)[0].event, 'death',
      'в декабре умершего — догон годовщины, не подарок');
    assert.equal(L.dueAll([], [gd], {}, localMs(2026, 12, 25, 12, 0))[0].event, 'death',
      'в день — смерть');
    /* v265: за giftDays дней до годовщины — событие gift с текстом
     * «Подготовиться к дате упоминания»; в сам день годовщины его
     * вытесняет memDueKind («Упомянуть») — окно day-of не блокирует. */
    const gp = mem({ id: 'g4', birthDate: '25.12.1959', deathDate: '01.01.2020',
      giftOn: true, giftDays: 7, lastFired: localMs(2025, 1, 1) });
    const winP = localMs(2025, 12, 27, 12, 0);
    const outP = L.dueAll([], [gp], {}, winP);
    assert.equal(outP.length, 1, 'за 5 дней до годовщины — пора');
    assert.equal(outP[0].event, 'gift', 'подготовка — событие gift');
    assert.ok(L.fireChildTitle(outP[0], winP)
      .startsWith('Подготовиться к дате упоминания: '),
      'death → «Подготовиться к дате упоминания»');
    assert.deepEqual(L.dueAll([], [gp], {}, localMs(2025, 12, 24, 12, 0)), [],
      'за 8 дней до годовщины — рано');
    /* Дубля нет: подарок сработал — в этом окне второй раз не due. */
    const g2 = mem({ id: 'g3', birthDate: '', birthDay: '12.25', giftOn: true });
    L.fireMemorial(g2, win);
    assert.deepEqual(L.dueAll([], [g2], {}, win), [], 'окно уже отработано');
    assert.deepEqual(L.dueAll([], [g2], {}, localMs(2026, 12, 20, 12, 0)), [],
      'и позже в окне — тоже');
  });

  it('dueAll: перевооружение — в этом году дубля нет, в следующем пора', () => {
    const rec = mem({ id: 'y', birthDate: '25.12.1959' });
    const fireAt = localMs(2026, 12, 25, 12, 0);
    L.fireMemorial(rec, fireAt);
    assert.deepEqual(L.dueAll([], [rec], {}, localMs(2026, 12, 25, 13, 0)), [],
      'после огня в тот же день — дубля нет');
    assert.deepEqual(L.dueAll([], [rec], {}, localMs(2026, 12, 31, 12, 0)), [],
      'до конца года — тишина');
    const next = L.dueAll([], [rec], {}, localMs(2027, 12, 25, 12, 0));
    assert.equal(next.length, 1, 'следующий год — снова пора');
    assert.equal(next[0].event, 'birth', 'событие то же');
    assert.equal(L.nextMemorialDate(rec, localMs(2027, 1, 1)), '25.12.2027',
      'дата «ушла» в следующий год (NG-17 — в запись не пишем)');
    /* lastFired не сброшен — защита от дубля живёт. */
    assert.equal(rec.lastFired, fireAt, 'lastFired обновлён, не обнулён');
  });

  it('модели дочки держат лимит: relation+ФИО ≤400, итог ≤500', () => {
    const long = mem({ lastName: 'И'.repeat(64), firstName: 'И'.repeat(64),
      middleName: 'И'.repeat(64), relation: 'Р'.repeat(64) });
    const title = L.memChildTitle(long, NOW);
    assert.ok(title.length <= 500, 'в normTitle 500');
    const huge = mem({ relation: 'Р'.repeat(64) });
    assert.ok(L.memChildTitle(huge, NOW).length <= 500);
    assert.equal(L.fireChildTitle({ mem: huge, event: 'gift' }, NOW).length <= 500, true);
  });
});
