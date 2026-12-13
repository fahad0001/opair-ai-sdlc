// Build and quality feedback after a push.
//
// The pre-push git hook starts `fw evidence watch <commit> --repo <name>` as a
// detached process. The watcher polls the status source (e.g. Bitbucket build
// statistics, GitHub check runs, GitLab pipelines) with back-off until no build
// is in progress or it gives up, then reads every evidence source (CI builds,
// failed tests, the log around the first error, the quality gate, coverage,
// new issues), always matched to the pushed commit. It writes the full result
// to .fw-cache/evidence/<repo>/<commit>.json, a digest of at most 2 KB beside
// it, and ledger evidence for each requirement the commit touches (failed tests
// are mapped to requirement IDs through their trace tags). Hooks hand the
// digest to the agent at its next step; the dashboard and an optional desktop
// notification tell the person. Agents never call the APIs; tokens never reach
// the model.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { findIds } from './ids.mjs';
import { ensureDir, exists, readJson, writeJsonAtomic, atomicWrite, readText, FwError, nowIso } from './util.mjs';
import { runConnector } from './connectors/sdk.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function repoConfig(project, name) {
  const repos = project.cfg.repos || [];
  let r = repos.find((x) => x.component === name || x.name === name || (x.folder && path.basename(x.folder) === name));
  if (!r && project.spoke && (project.spoke.component === name || project.spoke.name === name)) r = { component: project.spoke.component, folder: project.spoke.path };
  if (!r) return null;
  const folder = r.folder ? path.resolve(project.root, r.folder) : null;
  let link = {};
  if (folder && exists(path.join(folder, '.fw', 'repo.json'))) {
    try {
      link = readJson(path.join(folder, '.fw', 'repo.json'));
    } catch {
      link = {};
    }
  }
  return { ...link, ...r, folder, evidence: { ...(link.evidence || {}), ...(r.evidence || {}) }, name: r.component || r.name };
}

function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

export function evidenceDir(project, repo) {
  return path.join(project.paths.evidence, repo);
}

export function digestPath(project, repo, commit) {
  return path.join(evidenceDir(project, repo), `${commit}.digest.txt`);
}

// The sources: cfg.evidence.sources = [{ connector: 'bamboo' }, { connector: 'sonarqube' }]
// and an optional cfg.evidence.status = 'bitbucket-server' | 'github' | 'gitlab'.
export async function collect(project, { repo: repoName, commit, branch, fetchImpl } = {}) {
  const repo = repoConfig(project, repoName);
  if (!repo) throw new FwError('E_INPUT', `unknown repo "${repoName}". Repos: ${(project.cfg.repos || []).map((r) => r.component || r.name).join(', ') || 'none'}`);
  const sources = project.cfg.evidence?.sources || [];
  if (!sources.length) throw new FwError('E_CONFIG', 'no evidence sources: set "evidence.sources" in project/fw.config.json, e.g. [{ "connector": "bamboo" }, { "connector": "sonarqube" }]');
  const results = [];
  for (const s of sources) {
    try {
      const r = await runConnector(project, s.connector, 'commitEvidence', { repo, commit, branch, fetchImpl });
      for (const x of r.results || []) results.push(x);
    } catch (e) {
      results.push({ kind: 'error', system: s.connector, result: 'error', summary: e.message.slice(0, 300) });
    }
  }
  return { repo: repo.name, commit, branch, at: nowIso(), results };
}

export async function status(project, { repo: repoName, commit, fetchImpl } = {}) {
  const src = project.cfg.evidence?.status;
  if (!src) return null;
  const repo = repoConfig(project, repoName);
  const r = await runConnector(project, src, 'commitStatus', { repo, commit, fetchImpl });
  return r;
}

// Which requirements does this push concern? IDs in the branch name, in the
// pushed commit messages, and in the names of failing tests.
export function itemsFor(project, { repo, commit, base, branch, result }) {
  const prefixes = Object.values(project.way.types).map((t) => t.prefix);
  const ids = new Set();
  for (const id of findIds(branch || '', prefixes)) ids.add(id);
  const r = repoConfig(project, repo);
  if (r?.folder && exists(r.folder)) {
    const range = base && !/^0+$/.test(base) ? `${base}..${commit}` : `${commit}~20..${commit}`;
    for (const id of findIds(git(r.folder, ['log', '--format=%s %b', range]) || git(r.folder, ['log', '-n', '20', '--format=%s %b', commit]), prefixes)) ids.add(id);
  }
  for (const x of result?.results || []) for (const t of x.failedTests || []) for (const id of findIds(`${t.name} ${t.error || ''}`, prefixes)) ids.add(id);
  const out = new Set();
  for (const id of ids) {
    const rec = project.index.get(id);
    if (rec) out.add(rec.id);
  }
  return [...out];
}

export function makeDigest(project, res, { max } = {}) {
  const limit = max || project.cfg.evidence?.watch?.digestMaxBytes || 2048;
  const prefixes = Object.values(project.way.types).map((t) => t.prefix);
  const lines = [];
  for (const x of res.results) {
    if (x.kind === 'build') {
      const head = `${x.system} ${x.key || ''} ${String(x.result).toUpperCase()} · commit ${res.commit.slice(0, 7)}${res.branch ? ` · ${res.branch}` : ''}`.replace(/\s+/g, ' ');
      lines.push(head);
      if (x.tests && (x.tests.failed || x.tests.passed)) lines.push(`Tests: ${x.tests.failed || 0} of ${(x.tests.failed || 0) + (x.tests.passed || 0)} failed`);
      for (const t of (x.failedTests || []).slice(0, 5)) {
        const ids = findIds(`${t.name} ${t.error || ''}`, prefixes);
        lines.push(`  ${t.name.slice(0, 80)}${ids.length ? `   ${ids.join(' ')}` : ''}`);
      }
      if (x.logExcerpt) {
        const first = x.logExcerpt.split('\n').find((l) => /\b(error|exception|failed)\b/i.test(l)) || x.logExcerpt.split('\n')[0];
        lines.push(`First error: ${first.trim().slice(0, 200)}`);
      }
    } else if (x.kind === 'static') lines.push(`Static checks: ${x.result}${x.summary ? ` (${x.summary.slice(0, 120)})` : ''}`);
    else if (x.kind === 'quality') {
      const cov = x.newCoverage ?? x.coverage;
      const conds = (x.conditions || []).map((c) => `${c.metric} ${c.actual} (needs ${c.threshold})`).join(', ');
      lines.push(`Quality gate (${x.system}): ${String(x.result).toUpperCase()}${cov != null ? ` · coverage ${x.newCoverage != null ? 'on new code ' : ''}${cov}%` : ''}${conds ? ` · ${conds}` : ''}${x.newIssues?.length ? ` · ${x.newIssues.length} new issue(s), e.g. ${x.newIssues[0].rule} at ${x.newIssues[0].file}:${x.newIssues[0].line}` : ''}`);
    } else if (x.kind === 'error') lines.push(`${x.system}: could not read (${x.summary})`);
  }
  lines.push(`Details: fw evidence show ${res.commit.slice(0, 7)} --repo ${res.repo}`);
  let text = lines.join('\n');
  if (Buffer.byteLength(text) > limit) text = text.slice(0, limit - 40) + '\n… (fw evidence show --full)';
  return text;
}

// Record the result: files, digest, ledger evidence per requirement and slice.
export async function record(project, res, { base, source = 'server' } = {}) {
  const dir = evidenceDir(project, res.repo);
  ensureDir(dir);
  writeJsonAtomic(path.join(dir, `${res.commit}.json`), res);
  const digest = makeDigest(project, res);
  atomicWrite(digestPath(project, res.repo, res.commit), digest + '\n');
  const items = itemsFor(project, { repo: res.repo, commit: res.commit, base, branch: res.branch, result: res });
  const prefixes = Object.values(project.way.types).map((t) => t.prefix);
  for (const id of items) {
    for (const x of res.results) {
      if (!['build', 'static', 'quality'].includes(x.kind) || ['running', 'none', 'error'].includes(x.result)) continue;
      const type = x.kind === 'build' ? 'build' : x.kind === 'static' ? 'static' : 'quality-gate';
      await project.gates.evidence(id, { type, result: x.result, ref: x.url, slice: res.repo, commit: res.commit, source, metrics: x.kind === 'quality' ? { coverage: x.newCoverage ?? x.coverage } : x.tests ? { passed: x.tests.passed, failed: x.tests.failed } : undefined, summary: x.summary });
      if (x.kind === 'build' && (x.tests || x.failedTests)) {
        const mineFailed = (x.failedTests || []).filter((t) => findIds(`${t.name} ${t.error || ''}`, prefixes).some((f) => f === id || f.startsWith(id + '.')));
        await project.gates.evidence(id, { type: 'tests', result: mineFailed.length ? 'fail' : x.result === 'pass' ? 'pass' : x.failedTests?.length ? 'pass' : x.result, slice: res.repo, commit: res.commit, source, metrics: { failedTagged: mineFailed.length }, summary: mineFailed.map((t) => t.name).join('; ').slice(0, 300) || undefined });
      }
    }
  }
  project.ledger.append({ type: 'evidence.digest', data: { repo: res.repo, commit: res.commit, items, ok: res.results.every((x) => !['fail', 'error'].includes(x.result)) } });
  notify(project, res, digest);
  return { digest, items };
}

export function notify(project, res, digest) {
  const want = project.cfg.evidence?.notify || [];
  if (!want.includes('desktop')) return;
  const failed = res.results.some((x) => x.result === 'fail');
  const title = `fw: ${res.repo} ${res.commit.slice(0, 7)} ${failed ? 'FAILED' : 'passed'}`;
  const body = digest.split('\n').slice(0, 3).join(' · ').slice(0, 200);
  try {
    if (process.platform === 'win32') {
      const ps = `[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); $x = $t.GetElementsByTagName('text'); $x.Item(0).AppendChild($t.CreateTextNode(${JSON.stringify(title)})) | Out-Null; $x.Item(1).AppendChild($t.CreateTextNode(${JSON.stringify(body)})) | Out-Null; [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('fw').Show([Windows.UI.Notifications.ToastNotification]::new($t))`;
      spawnSync('powershell', ['-NoProfile', '-Command', ps], { timeout: 8000 });
    } else if (process.platform === 'darwin') spawnSync('osascript', ['-e', `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`], { timeout: 8000 });
    else spawnSync('notify-send', [title, body], { timeout: 8000 });
  } catch {
    /* notifications are best effort */
  }
}

// Poll until the commit's builds are done (or give up), then collect and record.
export async function watch(project, { repo, commit, branch, base, session, fetchImpl, pollSeconds, giveUpMinutes } = {}) {
  const w = project.cfg.evidence?.watch || {};
  const [minS, maxS] = pollSeconds || w.pollSeconds || [30, 120];
  const deadline = Date.now() + (giveUpMinutes ?? w.giveUpMinutes ?? 60) * 60e3;
  const marker = path.join(evidenceDir(project, repo), `${commit}.watching`);
  ensureDir(path.dirname(marker));
  atomicWrite(marker, JSON.stringify({ pid: process.pid, session, since: nowIso() }));
  let delay = minS * 1000;
  let res;
  try {
    for (;;) {
      let done = true;
      try {
        const st = await status(project, { repo, commit, fetchImpl });
        if (st) done = st.done;
      } catch {
        done = true;
      }
      if (done) {
        res = await collect(project, { repo, commit, branch, fetchImpl });
        if (!res.results.some((x) => x.result === 'running' || (x.kind === 'build' && x.result === 'none'))) break;
      }
      if (Date.now() > deadline) {
        res = res || (await collect(project, { repo, commit, branch, fetchImpl }));
        res.gaveUp = true;
        break;
      }
      await sleep(delay);
      delay = Math.min(delay * 2, maxS * 1000);
    }
    const out = await record(project, res, { base });
    if (session) project.ledger.append({ type: 'evidence.for-session', data: { session, repo, commit } });
    return { ...out, result: res };
  } finally {
    try {
      fs.unlinkSync(marker);
    } catch {
      /* gone */
    }
  }
}

export function startWatchDetached(project, { repo, commit, branch, base, session }) {
  const fw = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'fw.mjs');
  const args = [fw, 'evidence', 'watch', commit, '--repo', repo, ...(branch ? ['--branch', branch] : []), ...(base ? ['--base', base] : []), ...(session ? ['--session', session] : [])];
  const child = spawn(process.execPath, args, { cwd: project.root, detached: true, stdio: 'ignore', env: { ...process.env, FW_ROOT: project.root, FW_HARNESS: 'watcher' } });
  child.unref();
  return child.pid;
}

export function show(project, { repo, commit, full = false } = {}) {
  const repos = repo ? [repo] : exists(project.paths.evidence) ? fs.readdirSync(project.paths.evidence) : [];
  for (const r of repos) {
    const dir = evidenceDir(project, r);
    if (!exists(dir)) continue;
    const hit = fs.readdirSync(dir).find((f) => f.endsWith('.json') && f.startsWith(commit));
    if (!hit) continue;
    const res = readJson(path.join(dir, hit));
    if (!full) return { repo: r, commit: res.commit, digest: readText(path.join(dir, hit.replace(/\.json$/, '.digest.txt')), makeDigest(project, res)) };
    return { repo: r, commit: res.commit, result: res };
  }
  return null;
}

export function pending(project) {
  if (!exists(project.paths.evidence)) return [];
  const out = [];
  for (const r of fs.readdirSync(project.paths.evidence)) {
    const dir = evidenceDir(project, r);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.watching')) out.push({ repo: r, commit: f.replace(/\.watching$/, '') });
  }
  return out;
}

// Digests not yet seen by this session (for session start and post-tool).
export function unseen(project, session, { since } = {}) {
  const seenFile = path.join(project.paths.sessions, `${String(session).replace(/[^A-Za-z0-9._@-]/g, '_')}.evidence-seen.json`);
  let seen = {};
  try {
    seen = readJson(seenFile);
  } catch {
    seen = {};
  }
  const out = [];
  if (!exists(project.paths.evidence)) return out;
  const cutoff = since ? Date.parse(since) : Date.now() - 3 * 86400e3;
  for (const r of fs.readdirSync(project.paths.evidence)) {
    const dir = evidenceDir(project, r);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.digest.txt')) continue;
      const key = `${r}/${f}`;
      const st = fs.statSync(path.join(dir, f));
      if (seen[key] === st.mtimeMs || st.mtimeMs < cutoff) continue;
      out.push({ repo: r, commit: f.replace(/\.digest\.txt$/, ''), digest: readText(path.join(dir, f)).trim() });
      seen[key] = st.mtimeMs;
    }
  }
  if (out.length) writeJsonAtomic(seenFile, seen);
  return out;
}

export async function waitFor(project, { commit, repo, maxMs = 20 * 60e3 } = {}) {
  const end = Date.now() + maxMs;
  for (;;) {
    const s = show(project, { repo, commit });
    if (s) return s;
    if (!pending(project).some((p) => p.commit.startsWith(commit))) {
      const again = show(project, { repo, commit });
      if (again) return again;
      if (Date.now() > end) return null;
    }
    if (Date.now() > end) return null;
    await sleep(5000);
  }
}
