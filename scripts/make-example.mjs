#!/usr/bin/env node
// Regenerates examples/: a worked hub for a fictional web shop, built only
// through fw commands, so every file in it is what fw really writes.
//
//   examples/hub/              the spec repo (hub) without its managed files
//   examples/shop-frontend/    a code repo (spoke): code, tagged tests, .fw/repo.json
//   examples/shop-backend/     a second spoke
//
// All people, products and results are invented sample data. Evidence comes
// from `fw evidence add` with source "example" in place of a real CI server.
// Run: node scripts/make-example.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FW = path.join(ROOT, 'package', '.framework', 'fw.mjs');
const EX = path.join(ROOT, 'examples');
const HUB = path.join(EX, 'hub');
const FE = path.join(EX, 'shop-frontend');
const BE = path.join(EX, 'shop-backend');

for (const d of [HUB, FE, BE]) fs.rmSync(d, { recursive: true, force: true });
fs.mkdirSync(HUB, { recursive: true });

const people = {
  alice: { roles: ['owner', 'product-owner'] },
  bob: { roles: ['architect', 'tech-lead'] },
  carol: { roles: ['qa', 'tester'] },
  dan: { roles: ['ux', 'designer'] },
};
function fw(args, { as = 'alice', role, agent = false, json = true, cwd = HUB, ok = [0] } = {}) {
  const env = { ...process.env, FW_ACTOR: as, FW_SESSION: agent ? `copilot-${as}-example` : `cli-${as}-example` };
  if (role) env.FW_ROLE = role;
  if (agent) env.FW_ACTOR_KIND = 'agent';
  const r = spawnSync(process.execPath, [FW, ...args, ...(json ? ['--json'] : [])], { cwd, env, encoding: 'utf8' });
  if (!ok.includes(r.status)) throw new Error(`fw ${args.join(' ')} exited ${r.status}\n${r.stderr}\n${r.stdout}`);
  if (!json) return r.stdout;
  try {
    return JSON.parse(r.stdout);
  } catch {
    return r.stdout;
  }
}
const write = (base, rel, text) => {
  const f = path.join(base, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text.replace(/^\n/, ''));
};
const sec = (o) => Object.entries(o).flatMap(([k, v]) => ['--section', `${k}=${v}`]);

// 1. The hub: fw init, then the managed files are left out of the example.
fw(['init', HUB, '--yes', '--key', 'SHOP', '--name', 'Shop', '--documents', 'ieee', '--methodology', 'scrum', '--team', 'single-team', '--topology', 'hub-and-spokes', '--repos', 'frontend=../shop-frontend,backend=../shop-backend', '--harness', 'copilot,claude', '--launcher', 'false'], { cwd: EX });
for (const d of ['.framework', '.github', '.claude', '.opencode', '.codex', '.agents', '.githooks', 'AGENTS.md', 'CLAUDE.md', '.git']) fs.rmSync(path.join(HUB, d), { recursive: true, force: true });
const cfgFile = path.join(HUB, 'project', 'fw.config.json');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
cfg.people = people;
cfg.components = { frontend: { description: 'Web shop UI (TypeScript, React)' }, backend: { description: 'Cart and order API (TypeScript, Node)' } };
fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2) + '\n');

// 2. The spokes: a little code and tests tagged with criterion IDs (filled in below).
for (const [dir, component] of [[FE, 'frontend'], [BE, 'backend']]) {
  write(dir, '.fw/repo.json', JSON.stringify({ project: 'SHOP', component, specRepo: '../hub', commands: { test: 'npm test', lint: 'npm run lint', typecheck: 'npm run typecheck' }, evidence: {} }, null, 2) + '\n');
  write(dir, 'AGENTS.md', `<!-- fw:begin -->\nThis repo is the "${component}" slice of Shop. Open the project workspace (../hub/shop.code-workspace) so the hub's agents, skills and hooks apply. Tag code and tests with requirement IDs (e.g. REQ-AREA-XXXX.AC2); never copy the framework here.\n<!-- fw:end -->\n`);
}

// 3. Knowledge, rules and risk that every agent sees.
const glossary = fw(['propose', 'new:knowledge', '--title', 'Shop domain glossary', '--set', 'owner=alice', ...sec({ Summary: 'Cart: the items a shopper intends to buy, kept per session.\nLine: one product in the cart with its quantity.\nTotal: the sum of line prices, in minor units (cents).' })]);
const feConv = fw(['propose', 'new:knowledge', '--title', 'Frontend conventions', '--set', 'component=frontend', '--set', 'owner=bob', ...sec({ Summary: 'Components live in src/<feature>/. Tests sit next to the component as <Name>.test.tsx and carry the criterion ID in the test name.' })]);
const rule = fw(['propose', 'new:rule', '--title', 'Money is integer minor units', '--set', 'owner=bob', ...sec({ Rule: 'Store and compute prices and totals as integers in minor units (cents). Format only at the edge, in the UI.' })]);
const risk = fw(['propose', 'new:risk', '--title', 'Price service latency at peak', '--set', 'owner=bob', ...sec({ Description: 'The price service slows down during sales; the cart total may lag behind quantity changes.' })]);

// 4. A feature, a prototype with claims, and the requirements extracted from them.
const feat = fw(['propose', 'new:feature', '--title', 'Cart page', '--set', 'owner=alice', '--set', 'priority=P1', ...sec({ Objective: 'Shoppers see what is in their cart and change it before checkout. Success: fewer abandoned carts on the cart page.', Scope: 'In scope: list lines, change quantity, remove a line, empty state.\nOut of scope: saved carts, promotions.', Stakeholders: 'Product (alice), engineering (bob), QA (carol), UX (dan)' })]);
fw(['check', 'feature-ready', feat.id], { ok: [0, 1] });
fw(['approve', feat.id, 'feature-ready']);
fw(['move', feat.id, 'ready']);

const proto = fw(['propose', 'new:prototype', '--title', 'Cart page prototype', '--set', 'owner=dan', '--set', 'location=prototypes/cart-page', '--link', `part-of=${feat.id}`, ...sec({ Screens: 'Cart with lines; empty cart; quantity stepper; removal undo toast.', Claims: 'CLM1: On the cart page with no items, an empty state with a "Browse products" action is shown.\nCLM2: Changing a quantity updates the line price and the cart total.\nCLM3: Removing a line shows an undo toast for 5 seconds.\nCLM4: rejected: a "save for later" list — out of scope for this feature.' })], { as: 'dan' });
write(HUB, 'prototypes/cart-page/README.md', '# Cart page prototype\n\nA clickable prototype lives here in a real project (a small app using the design tokens). The memory item ' + proto.id + ' holds its screens and claims.\n');

const REQ_ARGS = (title, sections, extra = []) => ['propose', 'new:requirement', '--title', title, '--set', `feature=${feat.id}`, '--set', 'owner={"human":"alice"}', '--set', 'priority=P1', '--set', 'verification=test', '--link', `refines=${feat.id}`, ...extra, ...sec(sections)];
const r1 = fw(REQ_ARGS('Empty cart state', {
  Statement: 'When the cart has no items, the cart page shall show an empty state with a way back to the products.',
  'Acceptance criteria': 'AC1: Given an empty cart, when the shopper opens the cart page, then an empty state with a "Browse products" action is shown.\nAC2: Given an empty cart, when the shopper selects "Browse products", then the product list opens.',
  'Unhappy flows': 'UF1: the cart request is slow; a skeleton is shown until it answers.',
  'Error cases': 'ERR1: the cart request fails; an error message with a retry action is shown.',
  'Edge cases': 'EDGE1: the last line is removed while the page is open; the empty state replaces the list without a reload.',
}, ['--set', 'slices=[frontend]', '--link', `derives-from=${proto.id}.CLM1`]));
const r2 = fw(REQ_ARGS('Quantity change updates the total', {
  Statement: 'When the shopper changes the quantity of a line, the cart shall update the line price and the cart total.',
  'Acceptance criteria': 'AC1: Given a line with quantity 1 at 1999 cents, when the shopper sets quantity 3, then the line shows 5997 cents and the total updates.\nAC2: Given any quantity change, when the backend answers, then the total equals the sum of line prices in minor units.',
  'Unhappy flows': 'UF1: the backend is slow; the stepper stays usable and the total shows "updating".',
  'Error cases': 'ERR1: the backend rejects the quantity (stock); the previous quantity is restored with a message.',
  'Edge cases': 'EDGE1: quantity 0 removes the line (see removal).',
}, ['--set', 'slices=[frontend,backend]', '--link', `derives-from=${proto.id}.CLM2`]));
const r3 = fw(REQ_ARGS('Undo a line removal', {
  Statement: 'When the shopper removes a line, the cart page shall offer to undo the removal for 5 seconds.',
  'Acceptance criteria': 'AC1: Given a removed line, when the shopper selects "Undo" within 5 seconds, then the line returns with its quantity.',
}, ['--set', 'slices=[frontend]', '--link', `derives-from=${proto.id}.CLM3`]));

// 5. REQ 1 walks the whole lifecycle: G1 .. G5.
fw(['check', 'G1', r1.id], { ok: [0, 1] });
fw(['approve', r1.id, 'G1']);
fw(['move', r1.id, 'specified']);
fw(['propose', r1.id, '--set', 'designImpact={"required":false,"reason":"reuses the existing EmptyState component"}'], { as: 'bob' });
const t1 = {};
for (const [c, title, steps] of [
  ['AC1', 'Empty cart shows the empty state', 'Given an empty cart\nWhen the cart page opens\nThen the empty state and "Browse products" are visible'],
  ['AC2', 'Browse products leaves the empty cart', 'Given the empty state\nWhen "Browse products" is selected\nThen the product list opens'],
  ['ERR1', 'Cart request failure offers retry', 'Given the cart request fails\nWhen the page opens\nThen an error and a retry action are shown'],
]) t1[c] = fw(['propose', 'new:test', '--title', title, '--set', 'slice=frontend', '--set', 'level=unit', '--link', `verifies=${r1.id}.${c}`, ...sec({ Objective: `Covers ${r1.id}.${c}`, Steps: steps, 'Expected results': 'As stated in the criterion' })], { as: 'carol' }).id;
fw(['approve', r1.id, 'G2', '--role', 'architect'], { as: 'bob' });
fw(['move', r1.id, 'designed'], { as: 'bob' });

write(FE, 'src/cart/CartPage.tsx', `
// Cart page. Implements ${r1.id} (empty state) and ${r2.id} (quantity).
import { EmptyState } from '../ui/EmptyState';
import { CartLine } from './CartLine';

export function CartPage({ cart, onBrowse, onRetry }: CartPageProps) {
  if (cart.status === 'error') return <ErrorMessage onRetry={onRetry} />; // ${r1.id}.ERR1
  if (cart.status === 'loading') return <CartSkeleton />; // ${r1.id}.UF1
  if (!cart.lines.length) return <EmptyState title="Your cart is empty" action={{ label: 'Browse products', onClick: onBrowse }} />; // ${r1.id}.AC1
  return <ul>{cart.lines.map((l) => <CartLine key={l.id} line={l} />)}</ul>;
}
`);
write(FE, 'src/cart/CartPage.test.tsx', `
import { render, screen } from '@testing-library/react';
import { CartPage } from './CartPage';

test('${r1.id}.AC1 empty cart shows the empty state', () => {
  render(<CartPage cart={{ status: 'ready', lines: [] }} onBrowse={() => {}} onRetry={() => {}} />);
  expect(screen.getByText('Your cart is empty')).toBeVisible();
});

test('${r1.id}.AC2 browse products leaves the empty cart', () => {
  const onBrowse = vi.fn();
  render(<CartPage cart={{ status: 'ready', lines: [] }} onBrowse={onBrowse} onRetry={() => {}} />);
  screen.getByRole('button', { name: 'Browse products' }).click();
  expect(onBrowse).toHaveBeenCalled();
});

test('${r1.id}.ERR1 a failed cart request offers retry', () => {
  render(<CartPage cart={{ status: 'error', lines: [] }} onBrowse={() => {}} onRetry={() => {}} />);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
});
`);
fw(['propose', t1.AC1, '--set', 'automatedId=src/cart/CartPage.test.tsx'], { as: 'carol' });

const commit = 'a1b2c3d';
const ev = (id, type, result, slice, extra = []) => fw(['evidence', 'add', id, '--type', type, '--result', result, '--slice', slice, '--commit', commit, '--source', 'example', ...extra], { as: 'carol' });
ev(r1.id, 'build', 'pass', 'frontend', ['--summary', 'CI build #41 passed']);
ev(r1.id, 'static', 'pass', 'frontend', ['--summary', 'lint, type-check and format clean']);
ev(r1.id, 'red-green', 'pass', 'frontend', ['--summary', '3 new tests fail on the base commit and pass on the head']);
fw(['check', 'G3', r1.id], { ok: [0, 1] });
fw(['move', r1.id, 'built'], { as: 'bob' });
ev(r1.id, 'tests', 'pass', 'frontend', ['--summary', '3 tagged tests passed', '--metric', 'passed=3', '--metric', 'failed=0']);
ev(r1.id, 'quality-gate', 'pass', 'frontend', ['--summary', 'quality gate passed', '--metric', 'coverage=91']);
ev(r1.id, 'mutation', 'pass', 'frontend', ['--summary', 'mutation score on changed code', '--metric', 'score=78']);
ev(r1.id, 'e2e-smoke', 'pass', 'frontend', ['--summary', 'empty cart smoke test on the preview environment']);
fw(['attest', r1.id, 'verdict', '--role', 'verifier', '--comment', 'pass: every criterion has a passing tagged test; empty state checked on the running app'], { as: 'verifier', role: 'verifier', agent: true });
fw(['approve', r1.id, 'G4']);
fw(['move', r1.id, 'verified']);
fw(['signoff', r1.id]);
fw(['check', 'G5', r1.id], { ok: [0, 1] });
fw(['approve', r1.id, 'G5']);
fw(['move', r1.id, 'accepted'], { ok: [0, 1, 2] });

// 6. REQ 2 needs design: a decision and a design element; the backend build fails.
const adr = fw(['propose', 'new:decision', '--title', 'The backend computes cart totals', '--set', 'owner=bob', '--link', `affects=${r2.id}`, ...sec({ Context: 'Totals must match what checkout charges; prices and stock live in the backend.', Options: '1. Compute totals in the UI: fast, but can disagree with checkout.\n2. Compute totals in the backend and return them with each change: one source of truth, one round trip per change.', Decision: 'Option 2, chosen by bob (architect). The UI shows "updating" while the request runs.', Consequences: 'One request per quantity change; debounce the stepper by 300 ms.' })], { as: 'bob' });
fw(['approve', adr.id, 'decision-ready', '--role', 'architect'], { as: 'bob' });
fw(['move', adr.id, 'accepted'], { as: 'bob', ok: [0, 1, 2] });
const des = fw(['propose', 'new:design', '--title', 'CartLine quantity stepper', '--set', 'owner=bob', '--set', 'component=frontend', '--link', `satisfies=${r2.id}.AC1`, '--link', `decided-by=${adr.id}`, ...sec({ Description: 'CartLine renders a stepper (1..99). Changes are debounced by 300 ms, sent to PATCH /cart/lines/:id and the returned line and total replace local state.' })], { as: 'bob' });
fw(['approve', r2.id, 'G1']);
fw(['move', r2.id, 'specified']);
fw(['relate', r2.id, 'decided-by', adr.id], { as: 'bob' });
fw(['propose', r2.id, '--set', `designImpact={"required":true,"reason":"new interaction and a new API contract","decisions":["${adr.id}"],"elements":["${des.id}"]}`], { as: 'bob' });
for (const [c, slice] of [['AC1', 'frontend'], ['AC2', 'backend'], ['ERR1', 'frontend']]) fw(['propose', 'new:test', '--title', `${r2.id} ${c}`, '--set', `slice=${slice}`, '--link', `verifies=${r2.id}.${c}`, ...sec({ Objective: `Covers ${r2.id}.${c}`, Steps: 'Given / When / Then as in the criterion', 'Expected results': 'As stated in the criterion' })], { as: 'carol' });
fw(['approve', r2.id, 'G2', '--role', 'architect'], { as: 'bob' });
fw(['move', r2.id, 'designed'], { as: 'bob' });
write(BE, 'src/cart/totals.ts', `
// Cart totals in integer minor units. ${r2.id}.AC2, rule: ${rule.id}
export function cartTotal(lines: { unitPrice: number; quantity: number }[]): number {
  return lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
}
`);
write(BE, 'src/cart/totals.test.ts', `
import { cartTotal } from './totals';

test('${r2.id}.AC2 total is the sum of line prices in minor units', () => {
  expect(cartTotal([{ unitPrice: 1999, quantity: 3 }, { unitPrice: 250, quantity: 2 }])).toBe(6497);
});
`);
ev(r2.id, 'build', 'pass', 'frontend', ['--summary', 'CI build #42 passed']);
ev(r2.id, 'build', 'fail', 'backend', ['--summary', 'CI build #17 failed: totals.test.ts expected 6497, received 6496.999']);
fw(['check', 'G3', r2.id], { ok: [0, 1] });
const finding = fw(['propose', 'new:finding', '--title', 'Totals computed with floating point', '--set', 'severity=major', '--set', 'owner=bob', '--link', `affects=${r2.id}.AC2`, ...sec({ Finding: 'The price service returns decimal prices; the cart multiplied them as floats, so one total was off by a fraction of a cent.', Evidence: 'Backend build #17: totals.test.ts expected 6497, received 6496.999 (fw evidence show a1b2c3d --repo backend)' })], { as: 'verifier', role: 'verifier', agent: true });
fw(['propose', 'new:learning', '--title', 'Floats crept into money arithmetic', '--set', 'owner=bob', '--link', `learned-from=${finding.id}`, '--link', `relates-to=${rule.id}`, ...sec({ 'What happened': 'Decimal prices from the price service were multiplied as floats.', Remedy: `Rule ${rule.id} applies to every service boundary; convert to minor units on input and add a property test for totals.` })], { as: 'bob' });

// 7. A preference, a baseline and the generated deliverables.
fw(['prefer', 'Prices use tabular numerals so columns line up', '--category', 'ui-design', '--scope', 'project', '--strength', 'should'], { as: 'dan' });
fw(['prefer', 'Prefer small pure functions over classes in the backend', '--category', 'code-style', '--scope', 'project'], { as: 'bob' });
fw(['baseline', 'create', 'sprint-1', '--note', 'end of sprint 1']);
fw(['index']);
fs.mkdirSync(path.join(HUB, 'deliverables'), { recursive: true });
for (const d of ['SRS', 'SDD', 'STD']) fw(['generate', d, '--out', path.join(HUB, 'deliverables', `${d}.md`)], { ok: [0, 1] });

// 8. A dashboard snapshot anyone can open without running anything.
const { exportDashboard } = await import(pathToFileURL(path.join(ROOT, 'package', '.framework', 'dashboard', 'server.mjs')).href);
await exportDashboard({ cwd: HUB, file: path.join(HUB, 'dashboard.html') });

// 9. Tidy: no cache, no secrets, nothing machine-specific.
for (const d of ['.fw-cache', '.env', 'project/policy.local.yaml']) fs.rmSync(path.join(HUB, d), { recursive: true, force: true });
const summary = { feature: feat.id, requirements: [r1.id, r2.id, r3.id], prototype: proto.id, decision: adr.id, design: des.id, finding: finding.id, knowledge: [glossary.id, feConv.id], rule: rule.id, risk: risk.id };
fs.writeFileSync(path.join(EX, 'example-ids.json'), JSON.stringify(summary, null, 2) + '\n');
console.log('examples regenerated:', summary);
