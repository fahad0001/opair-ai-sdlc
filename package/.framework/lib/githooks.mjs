// The managed git hooks (.githooks/*) call these. They repeat every check an
// agent hook makes, because agent hooks can be off or skipped.
//   pre-commit  (hub)  schema and link checks on staged memory files, duplicate IDs,
//                      edits to managed framework files, tokens in staged files
//   commit-msg  (spoke) a requirement tag in the message (warn or block by policy)
//   pre-push    (both) the full check of the pushed range; in a spoke it starts the build watcher
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tryOpenProject } from './project.mjs';
import { findIds } from './ids.mjs';
import { managedDrift } from './install.mjs';
import { readText, exists, toPosix } from './util.mjs';
import { isCentral, centralProjects } from './config.mjs';
import { startWatchDetached } from './evidence.mjs';
import { repoCheck } from './install.mjs';

const git = (args, cwd) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const TOKEN = /\b(?:ghp|gho|ghs|github_pat|glpat|xox[abp])_[A-Za-z0-9_]{16,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

export async function gitHook(name, args = []) {
  const cwd = process.cwd();
  const p = tryOpenProject({ cwd, harness: 'git' });
  if (!p) return { exitCode: 0 };
  const inHub = !p.spoke;
  const strict = p.policy.get('git.block') !== false;
  const problems = [];
  if (name === 'pre-commit') {
    const staged = (git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'], cwd).stdout || '').split('\n').filter(Boolean);
    for (const f of staged) {
      const abs = path.join(cwd, f);
      if (!exists(abs)) continue;
      const text = readText(abs, '');
      if (TOKEN.test(text) || /(^|\/)\.env$/.test(f)) problems.push(`${f}: looks like a token or secret; never commit it`);
    }
    if (inHub) {
      try {
        const d = managedDrift(p.root);
        const touched = staged.filter((f) => d.changed.includes(f));
        if (touched.length && process.env.FW_ALLOW_MANAGED !== '1') problems.push(`managed framework files edited: ${touched.join(', ')} — put changes in project/overlays (set FW_ALLOW_MANAGED=1 only for a deliberate local patch)`);
      } catch {
        /* no lock */
      }
      // The hub, and in a central spec repo each project whose files are staged.
      const hubs = [{ q: p, prefix: '' }];
      if (isCentral(p.cfg)) {
        for (const c of centralProjects(p.root, p.cfg)) {
          const prefix = toPosix(path.relative(cwd, c.root)) + '/';
          if (!staged.some((f) => f.startsWith(prefix))) continue;
          const q = tryOpenProject({ cwd: c.root, harness: 'git' });
          if (q) hubs.push({ q, prefix });
        }
      }
      for (const { q, prefix } of hubs) {
        const mine = staged.filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length));
        const idx = q.index.refresh();
        for (const pr of idx.problems) if (mine.some((f) => pr.path && pr.path.endsWith(f.replace(/^memory\//, '')))) problems.push(`${prefix}${pr.path}: ${pr.problem}`);
        for (const pr of idx.problems.filter((x) => /duplicate id/.test(x.problem))) problems.push(`${prefix ? `[${q.cfg.project.key}] ` : ''}${pr.problem}`);
        for (const f of mine.filter((x) => x.startsWith('memory/ledger/'))) if (git(['diff', '--cached', '--numstat', '--', prefix + f], cwd).stdout.split('\t')[1] !== '0') problems.push(`${prefix}${f}: the ledger is append-only; lines were removed`);
      }
    }
  } else if (name === 'commit-msg') {
    if (!inHub) {
      const msg = readText(args[0] || path.join(cwd, '.git', 'COMMIT_EDITMSG'), '');
      const prefixes = Object.values(p.way.types).map((t) => t.prefix);
      if (!/^(Merge|Revert)/.test(msg) && !findIds(msg, prefixes).length) {
        const m = `commit message has no requirement tag (e.g. "REQ-AREA-XXXX: ..."); fw trace links code to requirements through these tags`;
        if (p.cfg.trace?.requireTagInCommits === true) problems.push(m);
        else return { exitCode: 0, message: `fw: warning: ${m}` };
      }
    }
  } else if (name === 'pre-push') {
    // stdin: <local ref> <local sha> <remote ref> <remote sha>
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const lines = Buffer.concat(chunks).toString('utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      const [, localSha, remoteRef, remoteSha] = line.split(/\s+/);
      if (!localSha || /^0+$/.test(localSha)) continue;
      if (!inHub) {
        const r = repoCheck(p, { repo: p.spoke.component, base: /^0+$/.test(remoteSha || '0') ? undefined : remoteSha });
        if (!r.passed && p.cfg.trace?.requireTagInCommits === true) problems.push(...r.problems);
        if ((p.cfg.evidence?.sources || []).length) {
          const branch = (remoteRef || '').replace(/^refs\/heads\//, '');
          startWatchDetached(p, { repo: p.spoke.component, commit: localSha, branch, base: /^0+$/.test(remoteSha || '0') ? undefined : remoteSha, session: process.env.FW_SESSION });
          process.stderr.write(`fw: watching the build of ${p.spoke.component} ${localSha.slice(0, 7)}\n`);
        }
      } else {
        const idx = p.index.refresh();
        if (idx.problems.length) problems.push(...idx.problems.slice(0, 10).map((x) => `${x.path}: ${x.problem}`));
      }
    }
  }
  if (!problems.length) return { exitCode: 0 };
  p.ledger.append({ type: 'git.refused', data: { hook: name, problems: problems.slice(0, 20) } });
  return { exitCode: strict ? 1 : 0, message: `fw ${name}:\n${problems.map((x) => `  - ${x}`).join('\n')}${strict ? '\n(skipping with --no-verify is visible to fw audit)' : ''}` };
}
