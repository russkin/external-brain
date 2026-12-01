'use strict';
/* Два устройства через фейковый GitHub с sha-семантикой: правки сходятся. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/logic.js');
const factory = require('../sync.js');

function makeServer() {
  const srv = { sha: null, state: null, n: 0 };
  srv.fetch = (url, opts) => {
    opts = opts || {};
    if (opts.method === 'PUT') {
      const body = JSON.parse(opts.body);
      if (srv.sha && body.sha !== srv.sha) {
        return Promise.resolve({ status: 409, ok: false, json: async () => ({ message: 'conflict' }) });
      }
      srv.n += 1;
      srv.sha = 'sha' + srv.n;
      srv.state = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
      return Promise.resolve({ status: 201, ok: true, json: async () => ({ content: { sha: srv.sha } }) });
    }
    if (!srv.sha) return Promise.resolve({ status: 404, ok: false, json: async () => ({}) });
    return Promise.resolve({
      status: 200, ok: true,
      json: async () => ({ sha: srv.sha, content: Buffer.from(JSON.stringify(srv.state)).toString('base64') })
    });
  };
  return srv;
}

function device(srv, now) {
  const api = factory(L, srv.fetch, { sleep: async () => {}, jitterMs: 0 });
  return { api, state: { tasks: L.blankTasks(), settings: { repo: 'r/x', token: 'TOK' }, updatedAt: now } };
}

describe('два устройства', () => {
  it('A пушит, B забирает', async () => {
    const srv = makeServer();
    const a = device(srv, 100);
    L.createTask(a.state.tasks, 'Дело A', 100, { id: 'a' });
    assert.equal((await a.api.syncNow(a.state)).status, 'pushed');
    const b = device(srv, 50);
    assert.equal((await b.api.syncNow(b.state)).status, 'pulled');
    assert.equal(b.state.tasks.length, 1);
    assert.equal(b.state.tasks[0].title, 'Дело A');
  });

  it('параллельные добавления не теряются', async () => {
    const srv = makeServer();
    const a = device(srv, 100);
    L.createTask(a.state.tasks, 'Дело A', 100, { id: 'a' });
    await a.api.syncNow(a.state);
    const b = device(srv, 100);
    await b.api.syncNow(b.state);
    L.createTask(a.state.tasks, 'Ещё A', 200, { id: 'a2' });
    a.state.updatedAt = 200;
    L.createTask(b.state.tasks, 'Дело B', 200, { id: 'b' });
    b.state.updatedAt = 200;
    const ra = await a.api.syncNow(a.state);
    assert.ok(ra.status === 'pushed' || ra.status === 'merged');
    const rb = await b.api.syncNow(b.state);
    assert.ok(rb.status === 'merged' || rb.status === 'pulled');
    await a.api.syncNow(a.state);
    const ids = a.state.tasks.map((t) => t.id).sort();
    assert.deepEqual(ids, ['a', 'a2', 'b']);
    assert.ok(L.tasksEqual(a.state.tasks, b.state.tasks));
  });

  it('поздняя правка одной задачи побеждает', async () => {
    const srv = makeServer();
    const a = device(srv, 100);
    L.createTask(a.state.tasks, 'Исходно', 100, { id: 't' });
    await a.api.syncNow(a.state);
    const b = device(srv, 100);
    await b.api.syncNow(b.state);
    L.clarifyTask(a.state.tasks, 't', { title: 'Ранняя', status: 'todo' }, 200);
    a.state.updatedAt = 200;
    L.clarifyTask(b.state.tasks, 't', { title: 'Поздняя', status: 'done' }, 300);
    b.state.updatedAt = 300;
    await a.api.syncNow(a.state);
    await b.api.syncNow(b.state);
    await a.api.syncNow(a.state);
    const ga = L.getTask(a.state.tasks, 't');
    assert.equal(ga.title, 'Поздняя');
    assert.equal(ga.status, 'done');
    assert.ok(L.tasksEqual(a.state.tasks, b.state.tasks));
  });

  it('удаление расходится как tombstone', async () => {
    const srv = makeServer();
    const a = device(srv, 100);
    L.createTask(a.state.tasks, 'Лишняя', 100, { id: 't' });
    await a.api.syncNow(a.state);
    const b = device(srv, 100);
    await b.api.syncNow(b.state);
    L.removeTask(a.state.tasks, 't', 200);
    a.state.updatedAt = 200;
    await a.api.syncNow(a.state);
    const rb = await b.api.syncNow(b.state);
    assert.ok(rb.status === 'pulled' || rb.status === 'merged');
    assert.equal(L.getTask(b.state.tasks, 't').deleted, true);
    assert.equal(L.todoList(b.state.tasks).length, 0);
  });
});

describe('два устройства: memorials (FR-107)', () => {
  function mem(id, patch) {
    return Object.assign({
      id: id, short: '', lastName: 'Иванов', firstName: 'Иван',
      middleName: '', birthDate: '', birthDay: '', relation: '',
      deathDate: '', deathDay: '', giftOn: false, lastFired: 0,
      createdAt: 100, updatedAt: 100, ts: 100, deleted: false
    }, patch || {});
  }
  function withMems(dev, mems) {
    dev.state.memorials = mems;
    return dev;
  }

  it('A пушит памятную дату, B забирает', async () => {
    const srv = makeServer();
    const a = withMems(device(srv, 100), [mem('m1')]);
    assert.equal((await a.api.syncNow(a.state)).status, 'pushed');
    const b = withMems(device(srv, 50), []);
    assert.equal((await b.api.syncNow(b.state)).status, 'pulled');
    assert.equal(b.state.memorials.length, 1, 'запись приехала на B');
    assert.equal(b.state.memorials[0].lastName, 'Иванов');
    assert.equal(b.state.tasks.length, 0, 'tasks не тронуты');
  });

  it('правки с двух устройств сливаются, свежая побеждает', async () => {
    const srv = makeServer();
    const a = withMems(device(srv, 100), [mem('m1', { firstName: 'Иван' })]);
    await a.api.syncNow(a.state);
    const b = withMems(device(srv, 100), []);
    await b.api.syncNow(b.state);
    /* A правит рано, B — позднее. */
    a.state.memorials = [mem('m1', { firstName: 'Ранний', ts: 200 })];
    a.state.updatedAt = 200;
    b.state.memorials = [mem('m1', { firstName: 'Поздний', ts: 300 })];
    b.state.updatedAt = 300;
    await a.api.syncNow(a.state);
    await b.api.syncNow(b.state);
    await a.api.syncNow(a.state);
    assert.equal(a.state.memorials[0].firstName, 'Поздний', 'поздняя ts победила');
    assert.equal(b.state.memorials[0].firstName, 'Поздний');
    assert.ok(L.memorialsEqual(a.state.memorials, b.state.memorials),
      'устройства сошлись');
    assert.ok(L.tasksEqual(a.state.tasks, b.state.tasks), 'tasks целы');
  });

  it('параллельные добавления не теряются', async () => {
    const srv = makeServer();
    const a = withMems(device(srv, 100), [mem('ma', { createdAt: 1, ts: 100 })]);
    await a.api.syncNow(a.state);
    const b = withMems(device(srv, 100), []);
    await b.api.syncNow(b.state);
    a.state.memorials.push(mem('ma2', { createdAt: 2, ts: 200 }));
    a.state.updatedAt = 200;
    b.state.memorials = [mem('mb', { createdAt: 3, ts: 250 })];
    b.state.updatedAt = 250;
    await a.api.syncNow(a.state);
    await b.api.syncNow(b.state);
    await a.api.syncNow(a.state);
    const ids = a.state.memorials.map((m) => m.id).sort();
    assert.deepEqual(ids, ['ma', 'ma2', 'mb'], 'ни одна запись не потеряна');
    assert.ok(L.memorialsEqual(a.state.memorials, b.state.memorials));
  });

  it('удаление памятной даты расходится как tombstone', async () => {
    const srv = makeServer();
    const a = withMems(device(srv, 100), [mem('m1')]);
    await a.api.syncNow(a.state);
    const b = withMems(device(srv, 100), []);
    await b.api.syncNow(b.state);
    /* A удаляет свеже, B живёт со старой копией. */
    a.state.memorials = [mem('m1', { ts: 200, deleted: true })];
    a.state.updatedAt = 200;
    await a.api.syncNow(a.state);
    await b.api.syncNow(b.state);
    assert.equal(b.state.memorials[0].deleted, true, 'могила доехала до B');
    /* Старая копия B не воскресила запись при следующем синке. */
    await b.api.syncNow(b.state);
    assert.equal(b.state.memorials[0].deleted, true, 'воскрешения нет');
    await a.api.syncNow(a.state);
    assert.equal(a.state.memorials[0].deleted, true, 'A не воскресила себя');
    assert.ok(L.memorialsEqual(a.state.memorials, b.state.memorials));
  });

  it('старый файл сервера без memorials не затирает локальные записи', async () => {
    const srv = makeServer();
    /* Сервер держит только задачи (файл до FR-107). */
    const a = device(srv, 100);
    L.createTask(a.state.tasks, 'Дело', 100, { id: 'a' });
    await a.api.syncNow(a.state);
    const b = withMems(device(srv, 50), [mem('m1')]);
    const rb = await b.api.syncNow(b.state);
    assert.notEqual(rb.status, 'in-sync');
    assert.equal(b.state.memorials.length, 1, 'записи B не удалены');
    /* B допушивает — файл получает ключ memorials. */
    await b.api.syncNow(b.state);
    assert.ok(srv.state && 'memorials' in srv.state, 'ключ появился на сервере');
    assert.equal(srv.state.memorials.length, 1);
    assert.equal(srv.state.tasks.length, 1, 'задачи сервера целы');
  });
});
