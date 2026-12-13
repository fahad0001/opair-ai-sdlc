// Child process used by embedSync(): reads { cfg, texts, root } on stdin and
// prints { vectors } on stdout. Providers:
//   command  cfg.command is run with JSON {texts} on stdin and must print
//            JSON {vectors: number[][]} (wrap any local model this way)
//   http     an OpenAI-compatible POST <endpoint>/embeddings with {model, input};
//            the bearer token is read from EMBEDDINGS_TOKEN (environment or .env)
import { spawnSync } from 'node:child_process';
import { readEnv } from './config.mjs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const { cfg, texts, root } = JSON.parse(Buffer.concat(chunks).toString('utf8'));

function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

if (cfg.provider === 'command') {
  if (!cfg.command) fail('embeddings.command is not set');
  const r = spawnSync(cfg.command, { shell: true, input: JSON.stringify({ texts, model: cfg.model }), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) fail(r.stderr || `command exited ${r.status}`);
  process.stdout.write(r.stdout);
} else if (cfg.provider === 'http') {
  if (!cfg.endpoint) fail('embeddings.endpoint is not set');
  const token = process.env.EMBEDDINGS_TOKEN || (root ? readEnv(root).EMBEDDINGS_TOKEN : undefined);
  const out = [];
  const batch = cfg.batch || 64;
  for (let i = 0; i < texts.length; i += batch) {
    const res = await fetch(cfg.endpoint.replace(/\/$/, '') + '/embeddings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ model: cfg.model, input: texts.slice(i, i + batch) }),
    });
    if (!res.ok) fail(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = await res.json();
    for (const d of j.data || []) out.push(d.embedding);
  }
  process.stdout.write(JSON.stringify({ vectors: out }));
} else {
  fail(`unknown embeddings provider "${cfg.provider}" (use off, command or http)`);
}
