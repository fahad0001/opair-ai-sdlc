// Advisory item locks with leases, for one machine (or one shared filesystem).
//
// - Acquire is an exclusive create (open with 'wx'), which the OS makes atomic
//   across processes: two writers can never both own a lock.
// - Every lock has a lease (expiresAt). An expired lock, or one whose holder
//   process is gone on this host, can be taken over; the takeover is logged.
// - Deadlocks are avoided two ways: transactions lock items in sorted ID order,
//   and contended waits follow wait-die: an older requester waits for a younger
//   holder; a younger requester aborts at once with E_DEADLOCK_AVOIDED and can
//   retry. Locks held across agent turns (check-out) take part the same way.
// - Re-entrant: the same owner may re-acquire or renew its own lock.
//
// Locks are local coordination. Concurrency across machines is handled by
// optimistic versioning and the git merge driver (see store.mjs and merge.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, readJson, writeJsonAtomic, nowIso, hostName, processAlive, FwError, sleep, randomToken, isWinTransient, retryWin } from './util.mjs';

export class LockManager {
  constructor(dir, { onEvent = () => {}, defaultMinutes = 30, beforeTakeover = null } = {}) {
    this.dir = dir;
    this.onEvent = onEvent;
    this.beforeTakeover = beforeTakeover;
    this.defaultMinutes = defaultMinutes;
    ensureDir(dir);
  }

  file(id) {
    return path.join(this.dir, `${id.replace(/[^A-Za-z0-9._:-]/g, '_').replace(/:/g, '__')}.lock`);
  }

  read(id) {
    const f = this.file(id);
    try {
      return readJson(f);
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      // Windows: still unreadable after the retries means it is being deleted;
      // the caller treats it as released and tries again.
      if (isWinTransient(e)) return null;
      if (e instanceof SyntaxError) {
        let mtime = Date.now();
        try {
          mtime = fs.statSync(f).mtimeMs;
        } catch {
          return null;
        }
        return { id, corrupt: true, mtime, expiresAt: new Date(0).toISOString() };
      }
      throw e;
    }
  }

  // Serialised takeover: only one process at a time may remove a stale lock,
  // and only if it is still the same stale lock it inspected.
  takeover(id, held, owner) {
    const f = this.file(id);
    const steal = `${f}.steal`;
    if (!createExclusive(steal, String(process.pid))) {
      try {
        if (Date.now() - fs.statSync(steal).mtimeMs > 5000) fs.rmSync(steal, { force: true });
      } catch {
        /* gone */
      }
      return true; // retry acquisition; someone else is taking over
    }
    try {
      const cur = this.read(id);
      if (!cur) return true;
      const same = cur.corrupt ? held.corrupt : cur.token === held.token;
      if (same && this.isStale(cur)) {
        retryWin(() => fs.rmSync(f, { force: true }));
        this.onEvent({ type: 'lock.takeover', item: id, data: { previous: held.owner, previousActor: held.actor, expiredAt: held.expiresAt, by: owner.id } });
      }
      return true;
    } finally {
      retryWin(() => fs.rmSync(steal, { force: true }));
    }
  }

  list() {
    ensureDir(this.dir);
    return fs
      .readdirSync(this.dir)
      .filter((f) => f.endsWith('.lock'))
      .map((f) => {
        try {
          return readJson(path.join(this.dir, f));
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .map((l) => ({ ...l, expired: this.isStale(l) }));
  }

  isStale(lock) {
    if (!lock) return true;
    if (lock.corrupt) return Date.now() - (lock.mtime || 0) > 10000; // a lock being written is not stale
    if (Date.parse(lock.expiresAt) < Date.now()) return true;
    if (lock.host === hostName() && lock.pid && lock.pid !== process.pid && lock.transient && !processAlive(lock.pid)) return true;
    return false;
  }

  // owner: { id (session or tx id), actor, ts (age for wait-die), transient (true for tx locks) }
  tryAcquire(id, owner, { minutes, purpose, depth = 0 } = {}) {
    const f = this.file(id);
    const rec = {
      id,
      owner: owner.id,
      session: owner.session || owner.id,
      actor: owner.actor || 'unknown',
      ts: owner.ts || Date.now(),
      transient: !!owner.transient,
      purpose: purpose || '',
      host: hostName(),
      pid: process.pid,
      token: randomToken(6),
      acquiredAt: nowIso(),
      expiresAt: new Date(Date.now() + (minutes || this.defaultMinutes) * 60000).toISOString(),
    };
    if (createExclusive(f, JSON.stringify(rec, null, 2))) {
      if (!rec.transient) this.onEvent({ type: 'lock.acquired', item: id, data: { owner: rec.owner, actor: rec.actor, expiresAt: rec.expiresAt, purpose: rec.purpose } });
      return { ok: true, lock: rec };
    }
    const held = this.read(id);
    if (!held) return depth < 20 ? this.tryAcquire(id, owner, { minutes, purpose, depth: depth + 1 }) : { ok: false, holder: { id, actor: 'unknown', ts: 0 } }; // released meanwhile
    if (held.owner === owner.id || (held.session && held.session === owner.session && !held.transient)) {
      // re-entrant: renew the lease, keep the original holder record
      const renewed = { ...held, expiresAt: rec.expiresAt, purpose: purpose || held.purpose };
      writeJsonAtomic(f, renewed);
      return { ok: true, lock: renewed, reentrant: true };
    }
    if (this.isStale(held)) {
      // A stale transaction lock may belong to a crashed commit: finish or
      // discard that commit first, so its half-applied state is never overwritten.
      if (held.transient && this.beforeTakeover) {
        try {
          this.beforeTakeover(held);
        } catch {
          /* recovery problems are reported by doctor */
        }
      }
      if (depth < 20 && this.takeover(id, held, owner)) return this.tryAcquire(id, owner, { minutes, purpose, depth: depth + 1 });
    }
    return { ok: false, holder: held };
  }

  // Wait-die acquisition with timeout.
  async acquire(id, owner, { minutes, purpose, timeoutMs = 10000, waitDie = true } = {}) {
    const deadline = Date.now() + timeoutMs;
    let delay = 25;
    for (;;) {
      const r = this.tryAcquire(id, owner, { minutes, purpose });
      if (r.ok) return r.lock;
      const holder = r.holder;
      if (waitDie && (owner.ts || Date.now()) > (holder.ts || 0)) {
        // requester is younger than holder: die (abort) instead of waiting
        throw new FwError('E_DEADLOCK_AVOIDED', `${id} is locked by ${holder.actor} (${holder.owner}) since ${holder.acquiredAt}; this request is younger and aborts to avoid a deadlock. Retry later or ask the holder to release.`, { item: id, holder: publicLock(holder), retryable: true });
      }
      if (Date.now() >= deadline) {
        throw new FwError('E_LOCKED', `${id} is locked by ${holder.actor} (${holder.owner}) until ${holder.expiresAt}`, { item: id, holder: publicLock(holder), retryable: true });
      }
      await sleep(delay + Math.random() * delay);
      delay = Math.min(delay * 2, 500);
    }
  }

  release(id, ownerId, { force = false, by } = {}) {
    const held = this.read(id);
    if (!held) return false;
    if (!force && held.owner !== ownerId && held.session !== ownerId) {
      throw new FwError('E_NOT_OWNER', `${id} is locked by ${held.actor} (${held.owner}), not by ${ownerId}`, { holder: publicLock(held) });
    }
    try {
      retryWin(() => fs.unlinkSync(this.file(id)));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (!held.transient || force) this.onEvent({ type: force ? 'lock.forced-release' : 'lock.released', item: id, data: { owner: held.owner, by: by || ownerId } });
    return true;
  }

  releaseAll(ownerId, { by } = {}) {
    const released = [];
    for (const l of this.list()) if (l.owner === ownerId || (l.session === ownerId && !l.transient)) {
      try {
        this.release(l.id, ownerId, { by });
        released.push(l.id);
      } catch {
        /* skip */
      }
    }
    return released;
  }

  heldBy(ownerId) {
    return this.list().filter((l) => (l.owner === ownerId || l.session === ownerId) && !l.expired);
  }
}

// Create a file with its full content atomically, failing if it exists:
// write a temp file, then hard-link it into place (link fails with EEXIST).
// Falls back to an exclusive open on file systems without hard links.
export function createExclusive(file, content) {
  const tmp = `${file}.${process.pid}.${randomToken(4)}.new`;
  fs.writeFileSync(tmp, content);
  try {
    fs.linkSync(tmp, file);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    if (!['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV', 'EOPNOTSUPP'].includes(e.code)) throw e;
    try {
      const fd = fs.openSync(file, 'wx');
      try {
        fs.writeFileSync(fd, content);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return true;
    } catch (e2) {
      // On Windows a lock file whose delete is still pending refuses the
      // create with EPERM: it is still held for this attempt.
      if (e2.code === 'EEXIST' || isWinTransient(e2)) return false;
      throw e2;
    }
  } finally {
    retryWin(() => fs.rmSync(tmp, { force: true }));
  }
}

export function publicLock(l) {
  if (!l) return null;
  const { token, ...rest } = l;
  return rest;
}
