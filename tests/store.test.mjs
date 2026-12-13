import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tmpProject, open, REQ } from './helpers.mjs';

const story = (p, extra = {}) => p.store.create({ type: 'requirement', title: 'Empty state', fields: { owner: { human: 'alice' }, priority: 'P2', verification: 'test' }, sections: { ...REQ }, ...extra });

test('create assigns readable unique ids (PREFIX-AREA-XXXX) and version 1', async () => {
  const p = open(tmpProject());
  const a = await story(p);
  const b = await story(p);
  assert.match(a.id, /^REQ-CORE-[0-9A-Z]{4}$/);
  assert.notEqual(a.id, b.id);
  assert.equal(a.version, 1);
  assert.equal(p.store.get(a.id).state, 'draft');
  assert.ok(fs.existsSync(path.join(p.root, 'memory', 'spec', 'requirements', `${a.id}.md`)));
});

test('update requires the version that was read (no lost updates)', async () => {
  const p = open(tmpProject());
  const s = await story(p);
  await p.store.update(s.id, { fields: { priority: 'P1' } }, { expectedVersion: 1 });
  await assert.rejects(p.store.update(s.id, { fields: { source: 'x' } }, { expectedVersion: 1 }), { code: 'E_CONFLICT' });
  assert.equal(p.store.get(s.id).fields.source, undefined);
});

test('auto merge combines non-overlapping changes and refuses overlapping ones', async () => {
  const p = open(tmpProject());
  const s = await story(p);
  await p.store.update(s.id, { fields: { priority: 'P1' } }, { expectedVersion: 1 });
  const m = await p.store.update(s.id, { sections: { Rationale: 'from another agent' } }, { expectedVersion: 1, merge: 'auto' });
  assert.equal(m.merged, true);
  const cur = p.store.get(s.id);
  assert.equal(cur.fields.priority, 'P1');
  assert.equal(cur.sections.Rationale, 'from another agent');
  await assert.rejects(p.store.update(s.id, { fields: { priority: 'P3' } }, { expectedVersion: 1, merge: 'auto' }), (e) => e.code === 'E_CONFLICT' && e.details.conflicts.some((c) => c.key === 'priority'));
});

test('multi-item transactions are all or nothing', async () => {
  const p = open(tmpProject());
  const a = await story(p);
  const b = await story(p);
  await p.store.update(b.id, { title: 'changed meanwhile' }, { expectedVersion: 1 });
  await assert.rejects(p.store.transaction((tx) => {
    tx.update(a.id, { fields: { priority: 'P0' } }, { expectedVersion: 1 });
    tx.update(b.id, { fields: { priority: 'P0' } }, { expectedVersion: 1 });
  }), { code: 'E_CONFLICT' });
  assert.equal(p.store.get(a.id).version, 1, 'first item untouched when the second conflicts');
  assert.equal(p.store.get(a.id).fields.priority, 'P2');
});

test('a crash before the commit point rolls back; after it rolls forward', async () => {
  const dir = tmpProject();
  const p = open(dir);
  const a = await story(p);
  const b = await story(p);
  // Simulate a crash after the commit point: stop applying after the first rename.
  let applied = 0;
  p.testHooks = { duringApply: async () => { if (++applied === 2) throw Object.assign(new Error('simulated crash'), { code: 'CRASH' }); } };
  p.activeTx.clear();
  const tx = p.store.begin();
  tx.update(a.id, { fields: { priority: 'P0' } });
  tx.update(b.id, { fields: { priority: 'P0' } });
  await assert.rejects(tx.commit(), /simulated crash/);
  const q = open(dir); // reopening recovers
  assert.equal(q.store.get(a.id).fields.priority, 'P0');
  assert.equal(q.store.get(b.id).fields.priority, 'P0', 'second item rolled forward by recovery');
  assert.ok(q.ledger.read({ type: 'tx.recovered' }).length + q.ledger.read({ type: 'item.updated' }).length > 0);
  // Before the commit point: nothing visible.
  const r = open(dir);
  r.testHooks = { beforeCommitPoint: async () => { throw new Error('crash before commit'); } };
  const tx2 = r.store.begin();
  tx2.update(a.id, { title: 'never visible' });
  await assert.rejects(tx2.commit(), /crash before commit/);
  assert.equal(open(dir).store.get(a.id).title, 'Empty state');
  assert.deepEqual(fs.readdirSync(path.join(dir, '.fw-cache', 'tx')), []);
});

test('concurrent processes never lose updates (read-modify-write with retry)', async () => {
  const dir = tmpProject();
  const p = open(dir);
  const s = await story(p, { fields: { counter: 0 } });
  const worker = `
    import { openProject } from ${JSON.stringify(new URL('../package/.framework/lib/project.mjs', import.meta.url).href)};
    const p = openProject({ cwd: ${JSON.stringify(dir)}, harness: 'worker' });
    for (let i = 0; i < 10; i++) {
      for (;;) {
        const it = p.store.get(${JSON.stringify(s.id)});
        try { await p.store.update(it.id, { fields: { counter: (it.fields.counter || 0) + 1 } }, { expectedVersion: it.version, }); break; }
        catch (e) { if (!['E_CONFLICT','E_LOCKED','E_DEADLOCK_AVOIDED'].includes(e.code)) throw e; await new Promise(r => setTimeout(r, Math.random() * 20)); }
      }
    }`;
  const runs = Array.from({ length: 6 }, () => new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', worker], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => (err += d));
    c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err))));
  }));
  await Promise.all(runs);
  const final = open(dir).store.get(s.id);
  assert.equal(final.fields.counter, 60);
  assert.equal(final.version, 61);
});

test('concurrent creates in several processes produce unique ids', async () => {
  const dir = tmpProject();
  const worker = `
    import { openProject } from ${JSON.stringify(new URL('../package/.framework/lib/project.mjs', import.meta.url).href)};
    const p = openProject({ cwd: ${JSON.stringify(dir)}, harness: 'worker' });
    for (let i = 0; i < 15; i++) await p.store.create({ type: 'feature', title: 'n' + i });`;
  await Promise.all(Array.from({ length: 4 }, () => new Promise((res, rej) => {
    const c = spawn(process.execPath, ['--input-type=module', '-e', worker], { env: process.env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    c.stderr.on('data', (d) => (err += d));
    c.on('close', (code) => (code ? rej(new Error(`worker failed (exit ${code}):\n${err}`)) : res()));
  })));
  const p = open(dir);
  const all = p.index.refresh().query({ type: 'feature' });
  assert.equal(all.length, 60);
  assert.equal(new Set(all.map((r) => r.id)).size, 60);
  assert.equal(p.index.problems.length, 0);
});

test('locks: exclusive, re-entrant, wait-die, takeover of expired holders', async () => {
  const p = open(tmpProject());
  const older = { id: 'A', session: 'A', actor: 'a', ts: 1000 };
  const younger = { id: 'B', session: 'B', actor: 'b', ts: 2000 };
  assert.ok(p.locks.tryAcquire('X', younger).ok);
  assert.equal(p.locks.tryAcquire('X', younger).reentrant, true);
  assert.equal(p.locks.tryAcquire('X', older).ok, false);
  await assert.rejects(p.locks.acquire('X', { ...younger, id: 'C', session: 'C', ts: 3000 }, { timeoutMs: 50 }), { code: 'E_DEADLOCK_AVOIDED' });
  await assert.rejects(p.locks.acquire('X', older, { timeoutMs: 60 }), { code: 'E_LOCKED' });
  p.locks.release('X', 'B');
  p.locks.tryAcquire('Y', younger, { minutes: -1 });
  assert.ok(p.locks.tryAcquire('Y', older).ok, 'expired lock taken over');
  assert.ok(p.ledger.read({ type: 'lock.takeover' }).length >= 1);
});

test('direct file edits are adopted with a version bump and ledger entry', async () => {
  const p = open(tmpProject());
  const s = await story(p);
  const file = path.join(p.root, s.path);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Empty state', 'Empty state shown'));
  const r = p.store.adopt(file);
  assert.equal(r.changed, true);
  assert.equal(r.item.version, 2);
  assert.equal(p.store.get(s.id).title, 'Empty state shown');
  assert.equal(p.ledger.read({ item: s.id }).at(-1).data.via, 'direct-edit');
});

test('proposals and baselines', async () => {
  const p = open(tmpProject());
  const s = await story(p);
  const prop = p.store.propose({ title: 'tighten', ops: [{ op: 'update', id: s.id, patch: { fields: { priority: 'P0' } } }, { op: 'create', type: 'feature', title: 'New need', fields: { owner: 'alice' } }] });
  const r = await p.store.applyProposal(prop.id);
  assert.equal(r.items.length, 2);
  p.store.createBaseline('r1');
  await p.store.update(s.id, { title: 'v2 title' }, { expectedVersion: p.store.get(s.id).version });
  const d = p.store.diffBaselines('r1');
  assert.equal(d.changed.length, 1);
  assert.throws(() => p.store.createBaseline('r1'), { code: 'E_EXISTS' });
});
