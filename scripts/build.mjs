#!/usr/bin/env node
// Builds the generated parts of the framework repo from their sources:
//   package/.github/agents, prompts, hooks       (Copilot)
//   package/.claude, .opencode, .codex           (other harnesses)
//   plugin/                                      (the marketplace plugin)
//   .claude-plugin/ .github/plugin/ .agents/plugins/   (marketplace manifests)
// Sources: package/.framework/templates/{agents,prompts}, package/.github/skills,
// package/.framework (engine). Run: npm run build
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = path.join(ROOT, 'package');
const PLUGIN = path.join(ROOT, 'plugin');
const inst = await import(pathToFileURL(path.join(PKG, '.framework', 'lib', 'install.mjs')).href);
const { VERSION } = await import(pathToFileURL(path.join(PKG, '.framework', 'lib', 'config.mjs')).href);
const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const REPO = String(pkgJson.repository?.url || '').replace(/^git\+/, '').replace(/\.git$/, '');
const cfg = JSON.parse(fs.readFileSync(path.join(PKG, '.framework', 'templates', 'hub', 'fw.config.json'), 'utf8'));
const NAME = 'ai-sdlc'; // the plugin
const MARKET = 'opair'; // the marketplace: /plugin install ai-sdlc@opair
const META = {
  description: 'AI SDLC Framework v4: agents, skills, hooks, gates and one shared project memory for spec-driven delivery with AI coding agents. Any document set, methodology, team shape and repository topology; tools and guardrails are pluggable.',
  author: { name: (typeof pkgJson.author === 'string' ? pkgJson.author : pkgJson.author?.name) || 'AI SDLC Framework contributors' },
  homepage: REPO || undefined,
  repository: REPO || undefined,
  license: pkgJson.license || 'MIT',
  keywords: ['sdlc', 'requirements', 'traceability', 'memory', 'agents', 'skills', 'hooks', 'gates', 'guardrails', 'spec-driven'],
};
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const write = (base, rel, content) => {
  const f = path.join(base, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
};
const copyDir = (from, to, skip = () => false) => {
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, ent.name);
    const b = path.join(to, ent.name);
    if (skip(a)) continue;
    if (ent.isDirectory()) copyDir(a, b, skip);
    else {
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.copyFileSync(a, b);
    }
  }
};

// 1. Harness files inside package/ (default tiers from the hub template).
for (const d of ['.github/agents', '.github/prompts', '.github/hooks', '.claude/agents', '.claude/commands', '.opencode', '.codex']) rm(path.join(PKG, d));
rm(path.join(PKG, '.claude', 'settings.json'));
const written = inst.generateHarnessFiles(PKG, { cfg, harnesses: ['copilot', 'claude', 'opencode', 'codex'] });

// 2. The plugin: standard plugin layout plus the engine and the launcher.
rm(PLUGIN);
copyDir(path.join(PKG, '.framework'), path.join(PLUGIN, '.framework'), (p) => p.endsWith('framework.lock'));
copyDir(path.join(PKG, '.github', 'skills'), path.join(PLUGIN, 'skills'));
const L = '${CLAUDE_PLUGIN_ROOT}/.framework/launcher/fw.cjs';
const variants = inst.agentVariants(cfg);
for (const a of variants) {
  const c = inst.renderAgent('claude', a, cfg);
  write(PLUGIN, `agents/${a.name}.md`, c.text);
  const g = inst.renderAgent('copilot', a, cfg);
  write(PLUGIN, `com.github.copilot/agents/${a.name}.agent.md`, g.text.replace(/node \.framework\/fw\.mjs/g, 'fw'));
  const x = inst.renderAgent('codex', a, cfg);
  write(PLUGIN, `com.openai/agents/${a.name}.toml`, x.text);
}
for (const pr of inst.promptTemplates()) {
  write(PLUGIN, `commands/fw-${pr.name}.md`, inst.renderPrompt('claude', pr).text);
  write(PLUGIN, `com.github.copilot/commands/fw-${pr.name}.md`, inst.renderPrompt('claude', pr).text);
}
write(PLUGIN, 'hooks/hooks.json', { description: 'fw v4 hooks: load context, capture into the ledger, guard each step, definition-of-done check', hooks: inst.claudeHooks(`node "${L}"`) });
write(PLUGIN, 'com.github.copilot/hooks/hooks.json', inst.copilotHookFile('fw'));
write(PLUGIN, 'com.openai/hooks/hooks.json', inst.codexHooks('node "$PLUGIN_ROOT/.framework/launcher/fw.cjs"'));
write(PLUGIN, '.claude-plugin/plugin.json', { name: NAME, version: VERSION, ...META });
write(PLUGIN, 'plugin.json', { $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: NAME, version: VERSION, ...META, extensions: { 'com.openai': { hooks: './com.openai/hooks/hooks.json', onboardingSkill: 'shared-onboard', interface: { displayName: 'AI SDLC Framework', shortDescription: 'Agents, skills, gates and shared memory for spec-driven delivery', category: 'Developer Tools', defaultPrompt: ['Run fw status and tell me what to work on next'] } } } });
write(PLUGIN, '.codex-plugin/plugin.json', { name: NAME, version: VERSION, ...META, skills: './skills/', hooks: './com.openai/hooks/hooks.json', interface: { displayName: 'AI SDLC Framework', shortDescription: 'Agents, skills, gates and shared memory for spec-driven delivery', developerName: META.author.name, category: 'Developer Tools', capabilities: ['Read', 'Write'] } });
write(PLUGIN, 'README.md', `# ${NAME} plugin (generated)\n\nGenerated by \`npm run build\` from \`package/\`. Do not edit here. The plugin brings the agents, skills, prompts and hooks to Claude Code, GitHub Copilot CLI and Codex; hooks run through the launcher, which uses the hub's own pinned engine and does nothing outside a hub. Run \`fw init\` in a spec repo to create the hub.\n`);
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(PLUGIN, 'LICENSE'));

// 3. Marketplaces.
const entry = { name: NAME, source: './plugin', description: META.description, version: VERSION };
const owner = { name: META.author.name };
write(ROOT, '.claude-plugin/marketplace.json', { name: MARKET, owner, metadata: { description: 'opair: the AI SDLC Framework plugin' }, plugins: [{ ...entry, category: 'development', keywords: META.keywords }] });
write(ROOT, '.github/plugin/marketplace.json', { name: MARKET, owner, plugins: [entry] });
write(ROOT, '.agents/plugins/marketplace.json', { name: MARKET, interface: { displayName: 'opair AI SDLC' }, plugins: [{ name: NAME, source: { source: 'local', path: './plugin' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Developer Tools' }] });

const skills = fs.readdirSync(path.join(PKG, '.github', 'skills')).length;
console.log(`built ${NAME} ${VERSION}: ${variants.length} agent files per harness (${variants.filter((v) => !v.helper && !v.strongOf).length} roles, ${variants.filter((v) => v.strongOf).length} strong variants, ${variants.filter((v) => v.helper).length} helpers), ${inst.promptTemplates().length} prompts, ${skills} skills, ${written.length} harness files in package/`);
