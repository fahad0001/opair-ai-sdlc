#!/usr/bin/env node
// fw — the AI SDLC Framework engine. Kept in the hub's managed .framework folder;
// no server, no MCP and no CI needed. See `fw help`.
import { run } from './commands/index.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  process.stderr.write(`fw needs Node 22.13 or newer (found ${process.versions.node}); the graph index uses the built-in node:sqlite.\n`);
  if (major < 20) process.exit(2);
}
await run(process.argv.slice(2));
