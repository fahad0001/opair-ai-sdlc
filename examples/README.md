# Examples

Everything here is invented sample data for a fictional web shop. The hub and its two code repos were produced by `node scripts/make-example.mjs`, which only calls `fw` commands, so each file is exactly what the framework writes. Evidence was recorded with `fw evidence add --source example` in place of a CI server.

| Folder | What it shows |
| --- | --- |
| `hub/` | A spec repo (hub) after one sprint, without its managed files. `project/` holds the settings, `memory/` the items, ledger and baselines, `deliverables/` generated documents, `dashboard.html` a dashboard snapshot. |
| `shop-frontend/`, `shop-backend/` | Code repos (spokes): a `.fw/repo.json` link file, a little code and tests tagged with criterion IDs such as `REQ-SHOP-XXXX.AC1`. |
| `policies/org-baseline.yaml` | An organisation layer (`FW_ORG_POLICY`): shell and path limits, separation of duties, secrets kept out of memory, keys locked with `enforce`. |
| `policies/team-frontend.yaml` | A team layer that adds limits on top of the project. |
| `profiles/documents/product-docs.yaml` | A custom document set that keeps the canonical memory model and changes only the deliverables. |
| `connectors/local-results.mjs` | A custom evidence connector that reads result files instead of a CI server. |
| `sdk/` | Scripts that run framework agents through the Claude Agent, GitHub Copilot, Codex and OpenCode SDKs, and the engine as a library. |
| `example-ids.json` | The IDs the generator created, for orientation. |

## What is in the hub

- **FEAT** Cart page, moved to `ready` through the `feature-ready` gate.
- **PROTO** Cart page prototype with four claims: three became requirements (`derives-from PROTO-….CLM1` …), one is rejected with a reason.
- **REQ** Empty cart state, walked through G1 to G5 to `accepted`: owner approval, design impact recorded as not required, a test case per criterion and error case, tagged tests in `shop-frontend`, build, static, red-green, test, quality-gate, mutation and smoke evidence, the verifier agent's verdict, and a committed sign-off pack in `memory/baselines/signoff/`.
- **REQ** Quantity change updates the total, `designed`: it needs design, so it links an accepted **ADR** and a **DES** element; its backend build failed, which produced a **VER** finding and a **LRN** learning that points at the **RULE** "Money is integer minor units".
- **REQ** Undo a line removal, still `draft`.
- **KNW** project glossary and frontend conventions (`memory/knowledge/frontend/`), a **RSK**, two preferences in `memory/knowledge/preferences/`, and the `sprint-1` baseline.
- `memory/ledger/<ITEM>/<session>.jsonl` holds every approval, attestation, evidence record and gate result. Item files never carry them.

## Try it

From the repository root (Node 22.13 or later):

```bash
cd examples/hub
node ../../package/.framework/fw.mjs status
node ../../package/.framework/fw.mjs context REQ-SHOP-XXXX --for developer --slice frontend   # use an ID from example-ids.json
node ../../package/.framework/fw.mjs check G3 <the designed requirement>
node ../../package/.framework/fw.mjs dashboard
```

Or open `hub/dashboard.html` in a browser. To turn the example into a full hub with agents, skills and hooks, run `node ../../package/.framework/fw.mjs install --harness copilot` inside a copy of `hub/`.

Commands write to the ledger and the cache, so work in a copy if you want to keep the example unchanged.
