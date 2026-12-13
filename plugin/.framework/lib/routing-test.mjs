// Skill-routing tests: about five test prompts per skill, each naming the skill
// it should trigger. Every release runs them on the light tier; a miss blocks
// the release. Until a headless runtime is allowed this runs in chat: the
// light-tier agent names the skill it would load for each prompt, saves the
// answers as JSON, and `fw routing --check answers.json` scores them.
import path from 'node:path';
import { parse as yamlParse } from './vendor/yaml.mjs';
import { FRAMEWORK_DIR } from './config.mjs';
import { exists, readText, readJson, listFiles, FwError } from './util.mjs';

function testsDir() {
  const candidates = [path.resolve(FRAMEWORK_DIR, '..', '..', 'tests', 'skill-routing'), path.resolve(FRAMEWORK_DIR, 'tests', 'skill-routing')];
  const d = candidates.find(exists);
  if (!d) throw new FwError('E_NOT_FOUND', 'routing tests live in the framework repo (tests/skill-routing); run this there');
  return d;
}

export function loadRoutingTests() {
  const out = [];
  for (const f of listFiles(testsDir(), { filter: (x) => x.endsWith('.yaml') })) {
    const j = yamlParse(readText(f)) || {};
    for (const prompt of j.prompts || []) out.push({ skill: j.skill, prompt });
  }
  return out;
}

export function routingTests(flags = {}) {
  const tests = loadRoutingTests().filter((t) => !flags.skill || t.skill === flags.skill);
  if (!flags.check) {
    return { count: tests.length, instructions: 'For each prompt, answer with the one skill name you would load. Save [{ "n": 1, "skill": "..." }, ...] and run fw routing --check <file>.', prompts: tests.map((t, i) => ({ n: i + 1, prompt: t.prompt })) };
  }
  const answers = readJson(flags.check);
  const byN = new Map(answers.map((a) => [a.n, a.skill]));
  const perSkill = {};
  tests.forEach((t, i) => {
    const s = (perSkill[t.skill] ||= { skill: t.skill, hits: 0, total: 0 });
    s.total++;
    if (byN.get(i + 1) === t.skill) s.hits++;
  });
  const rows = Object.values(perSkill);
  const failing = rows.filter((r) => r.hits < Math.min(4, r.total));
  return { passed: !failing.length, rule: 'at least 4 of 5 prompts per skill pick the expected skill', failing, rows };
}
