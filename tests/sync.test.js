'use strict';
/* Тесты синхронизации: fetch мокается, логика настоящая (src/logic.js). */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../src/logic.js');
const factory = require('../sync.js');

function stateWith(tasks, t) {
  return { tasks, settings: { repo: 'r/x', token: 'TOK' }, updatedAt: t };
}

function demoTasks(t) {
  const tasks = L.blankTasks();
  L.createTask(tasks, 'Дело', t, { id: 'a' });
  return tasks;
}

function fileResp(sha, state) {
  return {
    status: 200, ok: true,
    json: async () => ({ sha, content: Buffer.from(JSON.stringify(state)).toString('base64') })
  };
}

function stubFetch(handler) {
  const calls = [];
  const fn = (url, opts) => { calls.push({ url, opts: opts || {} }); return handler(url, opts || {}, calls.length); };
  fn.calls = calls;
  return fn;
}

function decodePut(call) {
  const body = JSON.parse(call.opts.body);
  return { payload: body, state: JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')) };
}

describe('syncNow: базовые исходы', () => {
  it('без токена — no-token, сеть не трогаем', async () => {
    const fetch = stubFetch(() => { throw new Error('must not fetch'); });
    const api = factory(L, fetch);
    const s = stateWith(demoTasks(100), 100);
    s.settings.token = '';
    const res = await api.syncNow(s);
    assert.equal(res.status, 'no-token');
    assert.equal(fetch.calls.length, 0);
  });

  it('файла нет + локально пусто — in-sync без PUT', async () => {
    const fetch = stubFetch(async () => ({ status: 404, ok: false, json: async () => ({}) }));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWith(L.blankTasks(), 100));
    assert.equal(res.status, 'in-sync');
    assert.equal(fetch.calls.length, 1);
  });

  it('файла нет + локально есть данные — pushed без sha', async () => {
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return { status: 404, ok: false, json: async () => ({}) };
    });
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWith(demoTasks(100), 100));
    assert.equal(res.status, 'pushed');
    assert.equal(fetch.calls.length, 2);
    assert.ok(!JSON.parse(fetch.calls[1].opts.body).sha);
  });

  it('удалённый новее — pulled', async () => {
    const remote = { tasks: demoTasks(200), updatedAt: 200 };
    L.completeTask(remote.tasks, 'a', 200);
    const fetch = stubFetch(async () => fileResp('AAA', remote));
    const api = factory(L, fetch);
    const local = stateWith(demoTasks(100), 100);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'pulled');
    assert.equal(res.state.tasks[0].status, 'done');
    assert.equal(fetch.calls.length, 1);
  });

  it('локальный новее — pushed с sha', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const local = stateWith(demoTasks(200), 200);
    L.clarifyTask(local.tasks, 'a', { status: 'todo' }, 200);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'pushed');
    assert.equal(JSON.parse(fetch.calls[1].opts.body).sha, 'AAA');
    const sent = decodePut(fetch.calls[1]).state;
    assert.equal(sent.tasks[0].status, 'todo');
  });

  it('одинаковые — in-sync без PUT', async () => {
    const shared = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async () => fileResp('AAA', shared));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWith(demoTasks(100), 100));
    assert.equal(res.status, 'in-sync');
    assert.equal(fetch.calls.length, 1);
  });

  it('правки с обеих сторон — merged', async () => {
    const base = demoTasks(100);
    L.createTask(base, 'Общая', 100, { id: 'shared' });
    const remoteTasks = L.normalizeTasks(base);
    L.clarifyTask(remoteTasks, 'shared', { status: 'todo' }, 200);
    const remote = { tasks: remoteTasks, updatedAt: 200 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const localTasks = L.normalizeTasks(base);
    L.createTask(localTasks, 'Локальная', 150, { id: 'local' });
    const res = await api.syncNow(stateWith(localTasks, 150));
    assert.equal(res.status, 'merged');
    const ids = res.state.tasks.map((t) => t.id).sort();
    assert.deepEqual(ids, ['a', 'local', 'shared']);
  });
});

describe('syncNow: конфликты и ошибки', () => {
  it('409 — ретрай, затем успех', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    let puts = 0;
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') {
        puts += 1;
        if (puts === 1) return { status: 409, ok: false, json: async () => ({ message: 'conflict' }) };
        return { status: 201, ok: true, json: async () => ({}) };
      }
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch, { sleep: async () => {}, jitterMs: 0 });
    const local = stateWith(demoTasks(200), 200);
    L.clarifyTask(local.tasks, 'a', { status: 'todo' }, 200);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'pushed');
    assert.equal(puts, 2);
  });

  it('409 исчерпан — error', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 422, ok: false, json: async () => ({ message: 'conflict' }) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch, { sleep: async () => {}, jitterMs: 0, maxRetries: 2 });
    const local = stateWith(demoTasks(200), 200);
    L.clarifyTask(local.tasks, 'a', { status: 'todo' }, 200);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'error');
    assert.ok(/github-put 422/.test(res.error));
  });

  it('не-409 ошибка PUT — сразу error', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 500, ok: false, json: async () => ({ message: 'boom' }) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch, { sleep: async () => {} });
    const local = stateWith(demoTasks(200), 200);
    L.clarifyTask(local.tasks, 'a', { status: 'todo' }, 200);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'error');
    assert.ok(/github-put 500/.test(res.error));
  });

  it('ошибка GET — error без исключений', async () => {
    const fetch = stubFetch(async () => ({ status: 403, ok: false, json: async () => ({ message: 'denied' }) }));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWith(demoTasks(100), 100));
    assert.equal(res.status, 'error');
    assert.ok(/github-get 403/.test(res.error));
  });

  it('битый ответ без content — error', async () => {
    const fetch = stubFetch(async () => ({ status: 200, ok: true, json: async () => ({ message: 'empty' }) }));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWith(demoTasks(100), 100));
    assert.equal(res.status, 'error');
    assert.ok(/github-get/.test(res.error));
  });

  it('таймаут fetch — error', async () => {
    const fetch = stubFetch(() => new Promise(() => {}));
    const api = factory(L, fetch, { timeoutMs: 20 });
    const res = await api.syncNow(stateWith(demoTasks(100), 100));
    assert.equal(res.status, 'error');
    assert.ok(/timeout/.test(res.error));
  });

  it('обрыв fetch — error', async () => {
    const fetch = stubFetch(() => Promise.reject(new Error('net down')));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWith(demoTasks(100), 100));
    assert.equal(res.status, 'error');
    assert.ok(/net down/.test(res.error));
  });

  it('409 с дефолтным сном — ретрай, затем успех', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    let puts = 0;
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') {
        puts += 1;
        if (puts === 1) return { status: 409, ok: false, json: async () => ({ message: 'conflict' }) };
        return { status: 201, ok: true, json: async () => ({}) };
      }
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch, { baseMs: 10, capMs: 20, jitterMs: 0 });
    const local = stateWith(demoTasks(200), 200);
    L.clarifyTask(local.tasks, 'a', { status: 'todo' }, 200);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'pushed');
    assert.equal(puts, 2);
  });

  it('UMD: в браузере ставит window.EBSync', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'sync.js'), 'utf8');
    const sandbox = { window: { EBLogic: L, fetch: async () => ({}) } };
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    assert.ok(sandbox.window.EBSync);
    assert.equal(typeof sandbox.window.EBSync.syncNow, 'function');
  });

  it('fmtErr покрывает варианты', () => {
    const api = factory(L, stubFetch(async () => ({})));
    assert.equal(api.fmtErr(null), 'unknown');
    assert.equal(api.fmtErr(undefined), 'unknown');
    assert.ok(api.fmtErr(new Error('oops')).includes('oops'));
    assert.ok(api.fmtErr('строка').includes('строка'));
  });

  it('putRemote возвращает json', async () => {
    const fetch = stubFetch(async () => ({ status: 201, ok: true, json: async () => ({ ok: true }) }));
    const api = factory(L, fetch);
    const r = await api.putRemote('r/x', 'TOK', { updatedAt: 1, tasks: [] }, null);
    assert.equal(r.ok, true);
  });
});

describe('publishFile: журналы', () => {
  it('файла нет — создаёт, возвращает logged', async () => {
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return { status: 404, ok: false, json: async () => ({}) };
    });
    const api = factory(L, fetch);
    assert.equal(await api.publishFile('r/x', 'TOK', 'logs/a.json', { a: 1 }), 'logged');
  });

  it('файл есть — перезаписывает по sha', async () => {
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') {
        assert.equal(JSON.parse(opts.body).sha, 'OLD');
        return { status: 200, ok: true, json: async () => ({}) };
      }
      return { status: 200, ok: true, json: async () => ({ sha: 'OLD', content: 'x' }) };
    });
    const api = factory(L, fetch);
    assert.equal(await api.publishFile('r/x', 'TOK', 'logs/a.json', { a: 1 }), 'logged');
  });

  it('ошибка чтения — log-error', async () => {
    const fetch = stubFetch(async () => ({ status: 500, ok: false, json: async () => ({}) }));
    const api = factory(L, fetch);
    const r = await api.publishFile('r/x', 'TOK', 'logs/a.json', { a: 1 });
    assert.ok(r.startsWith('log-error:'));
  });

  it('ошибка записи — log-error', async () => {
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 500, ok: false, json: async () => ({}) };
      return { status: 404, ok: false, json: async () => ({}) };
    });
    const api = factory(L, fetch);
    const r = await api.publishFile('r/x', 'TOK', 'logs/a.json', { a: 1 });
    assert.ok(r.startsWith('log-error:'));
  });
});

describe('план едет через merge (ФАЗА 0)', () => {
  it('planDate/planFired переживают слияние по ts', () => {
    const l = [{ id: 'p', title: 'План', ts: 2, createdAt: 1, updatedAt: 2, planDate: '05.10.2026', planFired: 0 }];
    const bare = [{ id: 'p', title: 'План', ts: 1, createdAt: 1, updatedAt: 1 }];
    assert.equal(L.mergeTasks(l, bare)[0].planDate, '05.10.2026', 'свежая локальная хранит план');
    const fired = [{ id: 'p', title: 'План', ts: 3, createdAt: 1, updatedAt: 3, planDate: '05.10.2026', planFired: 777 }];
    assert.equal(L.mergeTasks(l, fired)[0].planFired, 777, 'свежая удалённая несёт срабатывание');
    const same = [{ id: 'p', title: 'План', ts: 2, createdAt: 1, updatedAt: 2 }];
    assert.equal(L.mergeTasks(l, same)[0].planDate, '05.10.2026', 'равные ts — локальный план не теряется');
  });
});

describe('повтор едет через синк (v213)', () => {
  const full = () => ({
    id: 'p', title: 'План', status: 'todo', estMin: 0, sumKids: true,
    planDate: '17.10.2026', planFired: 0, indent: 0,
    createdAt: 1, updatedAt: 3, doneAt: 0, ts: 3, deleted: false,
    repeatEvery: 2, repeatUnit: 'weekday', repeatOrdinal: 3, repeatWeekday: 6
  });
  it('поля повтора выживают в normalizeTask (белый список)', () => {
    const n = L.normalizeTask(full());
    assert.equal(n.repeatEvery, 2, 'repeatEvery выкинут белым списком');
    assert.equal(n.repeatUnit, 'weekday', 'repeatUnit выкинут');
    assert.equal(n.repeatOrdinal, 3, 'repeatOrdinal выкинут');
    assert.equal(n.repeatWeekday, 6, 'repeatWeekday выкинут');
    /* Точно так же ведёт себя путь pull → normalizeTask (sync.js:165):
     * иначе каждая перезагрузка устройства стирала бы повтор. */
    const rt = L.normalizeTask(JSON.parse(JSON.stringify(n)));
    assert.equal(L.getRepeat(rt).unit, 'weekday', 'JSON-раундтрип повтор не потерял');
    assert.equal(rt.repeatEvery, 2);
  });
  it('без повтора полей нет — файл не пухнет', () => {
    const plain = full();
    delete plain.repeatEvery; delete plain.repeatUnit;
    delete plain.repeatOrdinal; delete plain.repeatWeekday;
    const n = L.normalizeTask(plain);
    assert.equal('repeatEvery' in n, false, 'пустое поле протекло в normalized');
    assert.equal(L.getRepeat(n), null, 'getRepeat должен вернуть null, а не фантом');
  });
  it('битый повтор (нет every/неверный unit) не даёт фантомного повтора', () => {
    const bad = full();
    bad.repeatEvery = 0;
    assert.equal(L.getRepeat(bad), null, 'repeatEvery=0 — не повтор');
    bad.repeatEvery = 2; bad.repeatUnit = 'минуты';
    assert.equal(L.getRepeat(bad), null, 'неизвестный unit — не повтор');
    /* normalize не должен чинить битое в валидное: чужой мусор из
     * старой версии превращается в отсутствие повтора, а не в «каждый
     * день» (молча план перестал бы повторяться неверно). */
    const n = L.normalizeTask(bad);
    assert.equal(L.getRepeat(n), null, 'normalize не выдумал повтор из мусора');
  });
  it('mergeTasks: свежая с повтором побеждает и несёт повтор, локальная держит', () => {
    const remoteNew = full(); // ts: 3
    const localOld = full();  // ts: 2, без повтора
    delete localOld.repeatEvery; delete localOld.repeatUnit;
    delete localOld.repeatOrdinal; delete localOld.repeatWeekday;
    localOld.ts = 2; localOld.updatedAt = 2;
    assert.equal(L.mergeTasks([localOld], [remoteNew])[0].repeatUnit, 'weekday',
      'свежий снимок с сервера повтор унёс');
    const localNew = full(); // ts: 5, повтор изменился
    localNew.repeatUnit = 'week'; localNew.repeatEvery = 5;
    const remoteStale = full(); // ts: 3
    const m = L.mergeTasks([localNew], [remoteStale]);
    assert.equal(m[0].repeatUnit, 'week', 'равных/старых ts — локальная версия повтора');
    assert.equal(m[0].repeatEvery, 5);
    /* Пустые (ts=0) не затирают: отдельная задача без ts и повтора
     * не должна сносить чужой повтор (правило merge «пустое не топит»). */
    const empty = [{ id: 'p', title: '', ts: 0, createdAt: 1, updatedAt: 1 }];
    assert.equal(L.mergeTasks([full()], empty)[0].repeatUnit, 'weekday',
      'ts=0 стёр повтор');
  });
});

describe('memorials в синке (FR-107)', () => {
  function mem(id, patch) {
    return Object.assign({
      id: id, short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: '', birthDate: '', birthDay: '', relation: '',
      deathDate: '', deathDay: '', giftOn: false, lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }
  function stateWithMems(tasks, mems, t) {
    const s = stateWith(tasks, t);
    s.memorials = mems;
    return s;
  }

  it('404: пустые tasks + непустые memorials — не пусто, pushed с обоими массивами', async () => {
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return { status: 404, ok: false, json: async () => ({}) };
    });
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWithMems(L.blankTasks(), [mem('m1')], 100));
    assert.equal(res.status, 'pushed', 'непустые памятные даты — не in-sync');
    const put = decodePut(fetch.calls[1]).state;
    assert.ok(Array.isArray(put.tasks), 'PUT несёт tasks');
    assert.equal(put.memorials.length, 1, 'PUT несёт memorials');
    assert.equal(put.memorials[0].id, 'm1');
  });

  it('404: оба пустых — in-sync без PUT', async () => {
    const fetch = stubFetch(async () => ({ status: 404, ok: false, json: async () => ({}) }));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWithMems(L.blankTasks(), [], 100));
    assert.equal(res.status, 'in-sync');
    assert.equal(fetch.calls.length, 1, 'PUT не летит');
  });

  it('remote без ключа memorials — локальные не удаляются, PUT возвращает ключ', async () => {
    /* Старый файл: { updatedAt, tasks } — ключа memorials нет. Локальная
     * правка только memorials → merged, в файл возвращается ключ. */
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const local = stateWithMems(demoTasks(100), [mem('m1')], 100);
    const res = await api.syncNow(local);
    /* merged == local (правка уже учтена) → localChanged=false, файл
     * нуждается в записи → 'pushed' — главное: НЕ in-sync и PUT летит. */
    assert.notEqual(res.status, 'in-sync', 'правка только memorials — не in-sync');
    assert.equal(res.status, 'pushed');
    assert.equal(local.memorials.length, 1, 'локальные записи не удалены');
    assert.equal(local.memorials[0].deleted, false);
    const put = decodePut(fetch.calls[1]).state;
    assert.ok('memorials' in put, 'ключ memorials вернулся в файл');
    assert.equal(put.memorials.length, 1);
    assert.ok(Array.isArray(put.tasks));
  });

  it('правка только memorials при remote с ключом — не in-sync, свежая победила', async () => {
    const remoteMems = [mem('m1', { ts: 100 })];
    const remote = { tasks: demoTasks(100), updatedAt: 100, memorials: remoteMems };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    /* Локальная правка: ts свежее, tasks не тронуты. */
    const local = stateWithMems(demoTasks(100), [mem('m1', { ts: 200, firstName: 'Пётр' })], 200);
    const res = await api.syncNow(local);
    assert.notEqual(res.status, 'in-sync', 'tasksEqual не увидел правку — memorialsEqual должен');
    assert.equal(res.status, 'pushed', 'merged == local → файл обновляем push\'ем');
    const put = decodePut(fetch.calls[1]).state;
    assert.equal(put.memorials[0].firstName, 'Пётр', 'свежая ts победила');
    assert.equal(put.tasks.length, local.tasks.length, 'tasks в файле целы');
    assert.ok(L.tasksEqual(put.tasks, demoTasks(100)));
  });

  it('memorials с обеих сторон — merged, оба вклада в файле', async () => {
    /* Локально правят m1, remote добавляет m2: результат отличается
     * от ОБЕИХ сторон → 'merged' (та же семантика, что у задач). */
    const remote = {
      tasks: demoTasks(100), updatedAt: 100,
      memorials: [mem('m1', { ts: 100 }), mem('m2', { ts: 150, lastName: 'Серг' })]
    };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const local = stateWithMems(demoTasks(100),
      [mem('m1', { ts: 200, firstName: 'Пётр' })], 200);
    const res = await api.syncNow(local);
    assert.equal(res.status, 'merged');
    const byId = {};
    local.memorials.forEach((m) => { byId[m.id] = m; });
    assert.equal(byId.m1.firstName, 'Пётр', 'локальная правка m1 победила');
    assert.equal(byId.m2.lastName, 'Серг', 'remote-добавка m2 пришла');
    const put = decodePut(fetch.calls[1]).state;
    assert.equal(put.memorials.length, 2, 'PUT несёт оба вклада');
  });

  it('tombstone: удалённая запись свежее — воскресения нет', async () => {
    const remote = {
      tasks: demoTasks(100), updatedAt: 100,
      memorials: [mem('m1', { ts: 100, deleted: false })]
    };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const local = stateWithMems(demoTasks(100),
      [mem('m1', { ts: 200, deleted: true })], 200);
    const res = await api.syncNow(local);
    assert.notEqual(res.status, 'in-sync');
    assert.equal(res.status, 'pushed', 'merged == могиле → push файла');
    assert.equal(local.memorials[0].deleted, true, 'могила осталась могилой');
    const put = decodePut(fetch.calls[1]).state;
    assert.equal(put.memorials[0].deleted, true, 'в файл ушла могила');
    /* Обратный ход: сервер свежее удалил — локальная живая не воскресает. */
    const srv2 = {
      tasks: demoTasks(100), updatedAt: 100,
      memorials: [mem('m1', { ts: 300, deleted: true })]
    };
    const f2 = stubFetch(async () => fileResp('BBB', srv2));
    const api2 = factory(L, f2);
    const loc2 = stateWithMems(demoTasks(100), [mem('m1', { ts: 100 })], 100);
    const r2 = await api2.syncNow(loc2);
    assert.equal(r2.status, 'pulled');
    assert.equal(loc2.memorials[0].deleted, true, 'свежий remote- tombstone победил');
  });

  it('in-sync: одинаковые tasks и memorials — PUT нет', async () => {
    const shared = {
      tasks: demoTasks(100), updatedAt: 100,
      memorials: [mem('m1', { ts: 100 })]
    };
    const fetch = stubFetch(async () => fileResp('AAA', shared));
    const api = factory(L, fetch);
    const res = await api.syncNow(stateWithMems(demoTasks(100), [mem('m1', { ts: 100 })], 100));
    assert.equal(res.status, 'in-sync');
    assert.equal(fetch.calls.length, 1, 'второй вызов — PUT, его нет');
  });

  it('памятная дата не попадает в tasks при слиянии', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100, memorials: [mem('m1')] };
    const fetch = stubFetch(async () => fileResp('AAA', remote));
    const api = factory(L, fetch);
    const local = stateWithMems(demoTasks(100), [], 100);
    await api.syncNow(local);
    assert.equal(local.tasks.length, 1, 'tasks не раздуты записью памятной даты');
    assert.equal(local.memorials.length, 1);
    assert.ok(!local.tasks.some((t) => t.id === 'm1'));
  });
});

describe('purgeAllTombstones: полное удаление могил (v279)', () => {
  function tomb(id, ts) {
    return { id, deleted: true, ts, updatedAt: ts, min: true };
  }
  function mem(id, patch) {
    return Object.assign({
      id: id, short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: '', birthDate: '', birthDay: '', relation: '',
      deathDate: '', deathDay: '', giftOn: false, lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }
  function stateWithMems(tasks, mems, t) {
    const s = stateWith(tasks, t);
    s.memorials = mems;
    return s;
  }
  function localWithTomb(ts) {
    const tasks = demoTasks(100);
    tasks.push(tomb('x', ts || 200));
    return stateWith(L.normalizeTasks(tasks), 300);
  }
  function putOk(sha) {
    return { status: 201, ok: true, json: async () => ({ content: { sha: sha || 'NEW' } }) };
  }

  it('без токена — no-token, сеть не трогаем', async () => {
    const fetch = stubFetch(() => { throw new Error('must not fetch'); });
    const api = factory(L, fetch);
    const s = localWithTomb(200);
    s.settings.token = '';
    const res = await api.purgeAllTombstones(s);
    assert.equal(res.status, 'no-token');
    assert.equal(fetch.calls.length, 0);
  });

  it('файл уже с могилой — один PUT без могил, локально чисто', async () => {
    const local = localWithTomb(200);
    const remote = { tasks: JSON.parse(JSON.stringify(local.tasks)), updatedAt: 300 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return putOk();
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'purged');
    assert.equal(res.removed, 1);
    assert.deepEqual(local.tasks.map((t) => t.id), ['a'], 'локальные могилы не удалены');
    assert.equal(fetch.calls.length, 2, 'GET + один PUT');
    const put = decodePut(fetch.calls[1]);
    assert.equal(put.payload.sha, 'AAA', 'PUT не по sha файла');
    assert.equal(put.state.tasks.length, 1, 'в файл ушла могила');
    assert.ok(!put.state.tasks.some((t) => t.deleted), 'в файле осталась могила');
  });

  it('в файле могилы ещё нет — сначала PUT с могилой, потом без', async () => {
    const local = localWithTomb(200);
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return putOk('S1');
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'purged');
    assert.equal(res.removed, 1);
    assert.equal(fetch.calls.length, 3, 'GET + 2 PUT');
    const p1 = decodePut(fetch.calls[1]);
    assert.equal(p1.state.tasks.length, 2, 'первый PUT без могилы (воскрешение удалённого)');
    assert.ok(p1.state.tasks.some((t) => t.deleted && t.id === 'x'), 'первый PUT не уехал с могилой');
    const p2 = decodePut(fetch.calls[2]);
    assert.equal(p2.payload.sha, 'S1', 'второй PUT не по свежему sha');
    assert.equal(p2.state.tasks.length, 1, 'второй PUT с могилой');
    assert.equal(local.tasks.length, 1);
  });

  it('404: файла нет — просто чистим локально, без PUT', async () => {
    const fetch = stubFetch(async () => ({ status: 404, ok: false, json: async () => ({}) }));
    const api = factory(L, fetch);
    const local = localWithTomb(200);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'purged');
    assert.equal(res.removed, 1);
    assert.equal(fetch.calls.length, 1);
    assert.deepEqual(local.tasks.map((t) => t.id), ['a']);
  });

  it('живые задачи файла не теряются (union), могил в итоге нет', async () => {
    const local = localWithTomb(200);
    const remoteTasks = demoTasks(100);
    L.createTask(remoteTasks, 'Из файла', 150, { id: 'b' });
    const remote = { tasks: L.normalizeTasks(remoteTasks), updatedAt: 150 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return putOk('S2');
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'purged');
    const ids = local.tasks.map((t) => t.id).sort();
    assert.deepEqual(ids, ['a', 'b'], 'живая задача из файла потеряна');
    const last = decodePut(fetch.calls[fetch.calls.length - 1]).state;
    assert.deepEqual(last.tasks.map((t) => t.id).sort(), ['a', 'b']);
    assert.ok(!last.tasks.some((t) => t.deleted));
  });

  it('in-sync: могил нигде нет — без PUT, removed 0', async () => {
    const remote = { tasks: demoTasks(100), updatedAt: 100 };
    const fetch = stubFetch(async () => fileResp('AAA', remote));
    const api = factory(L, fetch);
    const local = stateWith(demoTasks(100), 100);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'in-sync');
    assert.equal(res.removed, 0);
    assert.equal(fetch.calls.length, 1);
  });

  it('409 — ретрай, затем успех', async () => {
    const local = localWithTomb(200);
    const remote = { tasks: JSON.parse(JSON.stringify(local.tasks)), updatedAt: 300 };
    let puts = 0;
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') {
        puts += 1;
        if (puts === 1) return { status: 409, ok: false, json: async () => ({ message: 'conflict' }) };
        return putOk('S3');
      }
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch, { sleep: async () => {}, jitterMs: 0 });
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'purged');
    assert.equal(puts, 2);
    assert.equal(fetch.calls.length, 4, 'GET + PUT(409) + GET + PUT');
    assert.deepEqual(local.tasks.map((t) => t.id), ['a']);
  });

  it('могил нет, но файл отстал (правка памятных дат) — PUT и pushed без чистки', async () => {
    const local = stateWithMems(demoTasks(100), [mem('m1', { ts: 100 }), mem('m2', { ts: 200 })], 200);
    const remote = { tasks: demoTasks(100), updatedAt: 100, memorials: [mem('m1', { ts: 100 })] };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 201, ok: true, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'pushed');
    assert.equal(res.removed, 0);
    /* PUT без content.sha → sha добирается повторным GET (фолбэк). */
    assert.equal(fetch.calls.length, 3, 'GET + PUT + GET за sha');
    assert.equal(local.memorials.length, 2, 'правка памятных дат потеряна');
  });

  it('ошибка PUT — error, локальные могилы остаются', async () => {
    const local = localWithTomb(200);
    const remote = { tasks: JSON.parse(JSON.stringify(local.tasks)), updatedAt: 300 };
    const fetch = stubFetch(async (url, opts) => {
      if (opts.method === 'PUT') return { status: 500, ok: false, json: async () => ({}) };
      return fileResp('AAA', remote);
    });
    const api = factory(L, fetch, { sleep: async () => {} });
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'error');
    assert.ok(/github-put 500/.test(res.error));
    assert.equal(local.tasks.length, 2, 'могилы потеряны при ошибке PUT');
  });

  it('ошибка GET — error, локальные могилы остаются', async () => {
    const fetch = stubFetch(async () => ({ status: 500, ok: false, json: async () => ({}) }));
    const api = factory(L, fetch);
    const local = localWithTomb(200);
    const res = await api.purgeAllTombstones(local);
    assert.equal(res.status, 'error');
    assert.ok(/github-get 500/.test(res.error));
    assert.equal(local.tasks.length, 2, 'могилы потеряны при ошибке');
  });
});
