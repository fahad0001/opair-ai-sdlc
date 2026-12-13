// Connector tests against mocked HTTP responses shaped after each vendor's
// published REST API. They prove the requests fw sends (paths, auth, matching on
// the commit, never the latest build) and how responses become evidence or
// remote IDs. They do not prove conformance with a live server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpProject, open } from './helpers.mjs';
import { runConnector } from '../package/.framework/lib/connectors/sdk.mjs';

function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
    const r = routes.find(([m, rx]) => m === (init.method || 'GET') && rx.test(url));
    if (!r) return new Response(JSON.stringify({ message: `no route for ${init.method} ${url}` }), { status: 404 });
    const body = typeof r[2] === 'function' ? r[2](url, init) : r[2];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { calls, fetchImpl };
}
function project(connectors, env = {}) {
  const dir = tmpProject();
  const cfgFile = path.join(dir, 'project', 'fw.config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  cfg.connectors = connectors;
  fs.writeFileSync(cfgFile, JSON.stringify(cfg));
  fs.writeFileSync(path.join(dir, '.env'), Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  return open(dir);
}
const SHA = '3f9c2ab77d1e0a4b5c6d7e8f9a0b1c2d3e4f5a6b';

test('bamboo: matches the build on the commit, collects failed tests, log and static jobs', async () => {
  const p = project({ bamboo: { baseUrl: 'https://ci.example.com/', tokenEnv: 'BAMBOO_TOKEN' } }, { BAMBOO_TOKEN: 'tkn' });
  const { calls, fetchImpl } = fakeFetch([
    ['GET', /\/plan\/SHOP-FE\/branch\/feature-REQ-1\.json$/, { key: 'SHOP-FE5' }],
    ['GET', /\/result\/SHOP-FE5\.json\?max-results=25/, { results: { result: [{ buildResultKey: 'SHOP-FE5-40', vcsRevisionKey: 'aaaaaaa', lifeCycleState: 'Finished' }, { buildResultKey: 'SHOP-FE5-41', vcsRevisionKey: SHA, lifeCycleState: 'Finished' }] } }],
    ['GET', /\/result\/SHOP-FE5-41\.json\?expand=stages/, { buildResultKey: 'SHOP-FE5-41', buildState: 'Failed', successfulTestCount: 40, failedTestCount: 1, stages: { stage: [{ results: { result: [{ buildResultKey: 'SHOP-FE5-UNIT-41', jobName: 'Unit tests', buildState: 'Failed' }, { buildResultKey: 'SHOP-FE5-LINT-41', jobName: 'Lint', buildState: 'Successful' }] } }] } }],
    ['GET', /\/result\/SHOP-FE5-UNIT-41\.json\?expand=testResults/, { testResults: { failedTests: { testResult: [{ className: 'CartPage', methodName: 'REQ-SHOP-K7Q2.AC2 shows one line', errors: { error: [{ message: 'expected 1 line\n at x' }] } }] } } }],
    ['GET', /\/result\/SHOP-FE5-UNIT-41\.json\?expand=logEntries/, { logEntries: { logEntry: [{ unstyledLog: 'running tests' }, { unstyledLog: 'Error: expected 1 line' }] } }],
  ]);
  const r = await runConnector(p, 'bamboo', 'commitEvidence', { repo: { name: 'frontend', evidence: { bambooPlan: 'SHOP-FE' } }, commit: SHA, branch: 'feature/REQ-1', fetchImpl });
  const [build, stat] = r.results;
  assert.equal(build.result, 'fail');
  assert.equal(build.key, 'SHOP-FE5-41', 'the build of this commit, not the newest');
  assert.deepEqual(build.tests, { passed: 40, failed: 1 });
  assert.match(build.failedTests[0].name, /REQ-SHOP-K7Q2\.AC2/);
  assert.equal(build.failedTests[0].error, 'expected 1 line');
  assert.match(build.logExcerpt, /Error: expected 1 line/);
  assert.equal(stat.kind, 'static');
  assert.equal(stat.result, 'pass');
  assert.ok(calls.every((c) => c.headers.Authorization === 'Bearer tkn'));
  assert.ok(calls.every((c) => c.method === 'GET'), 'evidence is read-only');
});

test('bamboo: a build still running, and no build yet for the commit', async () => {
  const p = project({ bamboo: { baseUrl: 'https://ci.example.com', tokenEnv: 'BAMBOO_TOKEN' } }, { BAMBOO_TOKEN: 't' });
  const running = fakeFetch([['GET', /\/result\/SHOP-FE\.json/, { results: { result: [{ buildResultKey: 'SHOP-FE-9', vcsRevisionKey: SHA, lifeCycleState: 'InProgress' }] } }]]);
  assert.equal((await runConnector(p, 'bamboo', 'commitEvidence', { repo: { evidence: { bambooPlan: 'SHOP-FE' } }, commit: SHA.slice(0, 7), fetchImpl: running.fetchImpl })).results[0].result, 'running');
  const none = fakeFetch([['GET', /\/result\/SHOP-FE\.json/, { results: { result: [] } }]]);
  assert.equal((await runConnector(p, 'bamboo', 'commitEvidence', { repo: { evidence: { bambooPlan: 'SHOP-FE' } }, commit: SHA, fetchImpl: none.fetchImpl })).results[0].result, 'none');
});

test('sonarqube: the quality gate of the analysis of this commit, failing conditions, coverage, new issues', async () => {
  const p = project({ sonarqube: { baseUrl: 'https://sonar.example.com', tokenEnv: 'SONAR_TOKEN' } }, { SONAR_TOKEN: 's' });
  const { calls, fetchImpl } = fakeFetch([
    ['GET', /\/api\/project_analyses\/search\?project=shop-frontend/, { analyses: [{ key: 'AN-2', revision: 'bbbbbbb' }, { key: 'AN-1', revision: SHA }] }],
    ['GET', /\/api\/qualitygates\/project_status\?analysisId=AN-1/, { projectStatus: { status: 'ERROR', conditions: [{ status: 'ERROR', metricKey: 'new_coverage', actualValue: '71.0', errorThreshold: '80' }, { status: 'OK', metricKey: 'new_bugs' }] } }],
    ['GET', /\/api\/measures\/component/, { component: { measures: [{ metric: 'coverage', value: '84.2' }, { metric: 'new_coverage', period: { value: '71.0' } }] } }],
    ['GET', /\/api\/issues\/search/, { issues: [{ rule: 'ts:S1481', component: 'shop-frontend:src/cart/CartPage.tsx', line: 12, message: 'Remove unused variable' }] }],
  ]);
  const [q] = (await runConnector(p, 'sonarqube', 'commitEvidence', { repo: { evidence: { sonarProject: 'shop-frontend' } }, commit: SHA, branch: 'main', fetchImpl })).results;
  assert.equal(q.result, 'fail');
  assert.equal(q.analysisId, 'AN-1');
  assert.deepEqual(q.conditions, [{ metric: 'new_coverage', actual: '71.0', threshold: '80' }]);
  assert.equal(q.coverage, 84.2);
  assert.equal(q.newCoverage, 71);
  assert.equal(q.newIssues[0].file, 'src/cart/CartPage.tsx');
  assert.ok(calls[0].url.includes('branch=main'));
});

test('bitbucket server, github, gitlab, jenkins, azure devops: build state for one commit', async () => {
  const p = project({ 'bitbucket-server': { baseUrl: 'https://git.example.com', tokenEnv: 'BB' }, github: { repo: 'acme/shop', tokenEnv: 'GH' }, gitlab: { baseUrl: 'https://gitlab.example.com', projectId: '42', tokenEnv: 'GL' }, jenkins: { baseUrl: 'https://jenkins.example.com', userEnv: 'JU', tokenEnv: 'JT' }, 'azure-devops': { org: 'acme', project: 'shop', tokenEnv: 'AZ' } }, { BB: 'b', GH: 'g', GL: 'l', JU: 'u', JT: 'j', AZ: 'z' });
  const bb = fakeFetch([['GET', new RegExp(`/rest/build-status/latest/commits/stats/${SHA}$`), { successful: 2, failed: 0, inProgress: 1 }]]);
  assert.deepEqual(await runConnector(p, 'bitbucket-server', 'commitStatus', { commit: SHA, fetchImpl: bb.fetchImpl }), { connector: 'bitbucket-server', action: 'commitStatus', dryRun: true, policy: undefined, successful: 2, failed: 0, inProgress: 1, done: false });
  const gh = fakeFetch([['GET', new RegExp(`/repos/acme/shop/commits/${SHA}/check-runs`), { check_runs: [{ name: 'build', status: 'completed', conclusion: 'success' }, { name: 'eslint', status: 'completed', conclusion: 'failure', output: { summary: '2 errors' } }] }]]);
  const ghr = (await runConnector(p, 'github', 'commitEvidence', { repo: {}, commit: SHA, fetchImpl: gh.fetchImpl })).results;
  assert.equal(ghr[0].result, 'fail');
  assert.equal(ghr[1].kind, 'static');
  assert.equal(ghr[1].result, 'fail');
  assert.equal(gh.calls[0].headers['X-GitHub-Api-Version'], '2022-11-28');
  const jk = fakeFetch([['GET', /\/job\/shop\/job\/frontend\/api\/json/, { builds: [{ number: 7, result: 'FAILURE', building: false, url: 'u7', actions: [{ lastBuiltRevision: { SHA1: 'ccccccc' } }] }, { number: 6, result: 'SUCCESS', building: false, url: 'u6', actions: [{}, { lastBuiltRevision: { SHA1: SHA } }] }] }]]);
  const jkr = (await runConnector(p, 'jenkins', 'commitEvidence', { repo: { evidence: { jenkinsJob: 'shop/frontend' } }, commit: SHA, fetchImpl: jk.fetchImpl })).results[0];
  assert.deepEqual([jkr.result, jkr.key], ['pass', '#6']);
  assert.equal(jk.calls[0].headers.Authorization, `Basic ${Buffer.from('u:j').toString('base64')}`);
  const az = fakeFetch([['GET', /\/acme\/shop\/_apis\/build\/builds\?/, { value: [{ sourceVersion: SHA, status: 'completed', result: 'succeeded', buildNumber: '20261212.3', _links: { web: { href: 'w' } } }] }]]);
  assert.equal((await runConnector(p, 'azure-devops', 'commitEvidence', { repo: {}, commit: SHA, fetchImpl: az.fetchImpl })).results[0].result, 'pass');
});

test('jira: creates one story with template subtasks, then updates it without duplicating subtasks', async () => {
  const p = project({ jira: { baseUrl: 'https://jira.example.com', projectKey: 'SHOP', tokenEnv: 'JIRA_TOKEN' } }, { JIRA_TOKEN: 'j' });
  const created = [];
  const { calls, fetchImpl } = fakeFetch([
    ['POST', /\/rest\/api\/2\/issue$/, (u, init) => {
      const f = JSON.parse(init.body).fields;
      created.push(f);
      return { key: f.parent ? `SHOP-${10 + created.length}` : 'SHOP-10' };
    }],
    ['GET', /\/issue\/SHOP-10\?fields=subtasks/, () => ({ fields: { subtasks: created.filter((f) => f.parent).map((f) => ({ fields: { summary: f.summary } })) } })],
    ['PUT', /\/issue\/SHOP-10$/, {}],
  ]);
  const payloads = [{ key: 'REQ-SHOP-K7Q2#frontend', item: 'REQ-SHOP-K7Q2', type: 'Story', fields: { summary: 'Empty cart state (frontend)', description: 'Statement...', labels: ['fw'], customfield_10010: 'REQ-SHOP-K7Q2' }, subtasks: [{ summary: 'Implement' }, { summary: 'Tests' }] }];
  const first = await runConnector(p, 'jira', 'publishItems', { payloads, dryRun: false, fetchImpl });
  assert.equal(first.dryRun, false);
  assert.equal(first.actions[0].op, 'create');
  assert.equal(first.actions[0].remote, 'SHOP-10');
  assert.equal(created[0].customfield_10010, 'REQ-SHOP-K7Q2');
  assert.deepEqual(created.filter((f) => f.parent).map((f) => [f.parent.key, f.issuetype.name, f.summary]), [['SHOP-10', 'Sub-task', 'Implement'], ['SHOP-10', 'Sub-task', 'Tests']]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p.root, 'memory', 'aliases', 'jira.json'), 'utf8')), { 'REQ-SHOP-K7Q2#frontend': 'SHOP-10' }, 'the remote ID is kept in memory/aliases');
  const p2 = open(p.root);
  const second = await runConnector(p2, 'jira', 'publishItems', { payloads, dryRun: false, fetchImpl });
  assert.equal(second.actions[0].op, 'update');
  assert.equal(created.length, 3, 'no new story and no duplicate subtasks');
  assert.ok(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/issue/SHOP-10')));
});

test('publishing is a dry run unless asked, and policy can forbid writes', async () => {
  const p = project({ jira: { baseUrl: 'https://jira.example.com', projectKey: 'SHOP', tokenEnv: 'JIRA_TOKEN' } }, { JIRA_TOKEN: 'j' });
  const { calls, fetchImpl } = fakeFetch([]);
  const dry = await runConnector(p, 'jira', 'publishItems', { payloads: [{ key: 'K', fields: { summary: 's' } }], fetchImpl });
  assert.equal(dry.dryRun, true);
  assert.equal(calls.length, 0, 'a dry run sends nothing');
  fs.writeFileSync(path.join(p.root, 'project', 'policy.yaml'), 'policy: 1\nconnectors: { dryRunOnly: true }\n');
  const locked = await runConnector(open(p.root), 'jira', 'publishItems', { payloads: [{ key: 'K', fields: { summary: 's' } }], dryRun: false, fetchImpl });
  assert.equal(locked.dryRun, true);
  assert.match(locked.policy, /dry/i);
  assert.equal(calls.length, 0);
});

test('polarion: work items created in draft, updates never move the workflow, states pulled back', async () => {
  const p = project({ polarion: { baseUrl: 'https://alm.example.com/polarion', projectId: 'SHOP', tokenEnv: 'POLARION_TOKEN' } }, { POLARION_TOKEN: 'pt' });
  const { calls, fetchImpl } = fakeFetch([
    ['POST', /\/rest\/v1\/projects\/SHOP\/workitems$/, { data: [{ type: 'workitems', id: 'SHOP/SHOP-123' }] }],
    ['PATCH', /\/workitems\/SHOP-123$/, {}],
    ['GET', /\/workitems\/SHOP-123\?fields/, { data: { attributes: { status: 'approved', title: 't' } } }],
  ]);
  const payloads = [{ key: 'REQ-SHOP-K7Q2', item: 'REQ-SHOP-K7Q2', type: 'requirement', fields: { title: 'Empty cart state', description: 'a <b>\n\nb', status: 'approved' } }];
  const c = await runConnector(p, 'polarion', 'publishItems', { payloads, config: { draftState: 'draft' }, dryRun: false, fetchImpl });
  assert.equal(c.actions[0].remote, 'SHOP-123');
  const post = calls.find((x) => x.method === 'POST').body.data[0].attributes;
  assert.equal(post.status, 'draft', 'created in the draft state whatever the mapping says');
  assert.deepEqual(post.description, { type: 'text/html', value: '<p>a &lt;b&gt;</p><p>b</p>'.replace('&gt;', '>') });
  await runConnector(open(p.root), 'polarion', 'publishItems', { payloads, dryRun: false, fetchImpl });
  const patch = calls.find((x) => x.method === 'PATCH').body.data;
  assert.equal(patch.id, 'SHOP/SHOP-123');
  assert.equal('status' in patch.attributes, false, 'fw never moves a Polarion workflow state');
  const s = await runConnector(open(p.root), 'polarion', 'pullStates', { refs: [{ item: 'REQ-SHOP-K7Q2', key: 'REQ-SHOP-K7Q2', remote: 'SHOP-123' }], fetchImpl });
  assert.equal(s.states[0].state, 'approved');
  assert.ok(calls.every((x) => x.headers.Authorization === 'Bearer pt'));
});

test('a missing token is reported as configuration, not sent as an empty header', async () => {
  const p = project({ sonarqube: { baseUrl: 'https://sonar.example.com', tokenEnv: 'SONAR_TOKEN' } });
  const { calls, fetchImpl } = fakeFetch([]);
  await assert.rejects(runConnector(p, 'sonarqube', 'commitEvidence', { repo: { evidence: { sonarProject: 'x' } }, commit: SHA, fetchImpl }), /SONAR_TOKEN is not set/);
  assert.equal(calls.length, 0);
});
