# Deliverables and publishing

Memory is the source of truth; documents and tracker items are **projections** of it. There are two kinds:

- **Generated documents**: any deliverable of the document set (SRS, SDD, STD by default, or your own) rendered from memory as Markdown, HTML or JSON.
- **Published items**: items pushed into an outside system (Jira, Polarion, Azure DevOps, GitHub, GitLab) through a mapping, created as drafts, with remote IDs remembered so the next publish updates instead of duplicating.

## Generating documents

```bash
fw generate                                   # list the deliverables of the current document set
fw generate SRS --format html --out deliverables/SRS.html
fw connector confluence publish --names SRS,SDD          # preview pages
fw connector confluence publish --names SRS,SDD --apply  # create or update the pages
```

Each deliverable in a document profile is a list of sections: fixed text, a list of items of a type (filtered by state, grouped by a field, with chosen fields and sections), or a matrix (for example requirements × tests over `verifies`). Write your own in a project profile (see [ways of working](ways-of-working.md)).

## Publishing items

### 1. Configure a deliverable

```json
"deliverables": {
  "stories": { "connector": "jira", "mapping": "jira/story", "types": ["requirement"], "per": "slice", "states": ["specified", "designed", "built"] },
  "polarion-requirements": { "connector": "polarion", "mapping": "polarion/requirement", "types": ["requirement"], "draftState": "draft" },
  "polarion-design":       { "connector": "polarion", "mapping": "polarion/design", "types": ["design", "decision"], "when": "designImpact", "draftState": "draft" }
}
```

| Key | Meaning |
| --- | --- |
| `connector` | the connector that publishes |
| `mapping` | `<target>/<name>`, looked up in `.framework/mappings/` and merged field by field with `project/mappings/` |
| `types`, `states` | which items are published |
| `per: slice` | one remote item per slice of a requirement (for example a frontend story and a backend story) |
| `when: designImpact` | only items whose requirement needs design |
| `draftState` | the state new remote items are created in |

`fw init` adds ready deliverables when you choose a tracker or ALM tool.

### 2. Mappings

A mapping says how each remote field is built from an item:

```yaml
# .framework/mappings/polarion/requirement.yaml
target: polarion.requirement
workItemType: requirement
fields:
  title: "requirement.title"
  description: "render(requirement-description.md)"
  priority: "map(requirement.priority, {P0: must, P1: should, P2: could, P3: wont})"
  verificationMethod: "requirement.verification"
links:
  - { role: refines, to: "feature.aliases.polarion" }
required: [title, description]
```

Expressions:

| Expression | Value |
| --- | --- |
| `requirement.title`, `requirement.id`, `requirement.priority`, `requirement.fields.<name>` | fields of the item (use the item's type name) |
| `requirement.section(Acceptance criteria)` | a section's text |
| `feature.title`, `feature.aliases.<tool>` | the item's feature, resolved |
| `slice` | the slice, for `per: slice` deliverables |
| `render(<template>.md)` | a template from `.framework/templates/projections/` or `project/mappings/`: `{{id}}`, `{{title}}`, `{{fields.x}}`, `{{section:Name}}`, `{{feature.title}}`, `{{slice}}` |
| `map(<expr>, {a: b, …})` | value mapping |
| `join(<expr>, ", ")` | joins a list into text |
| `'literal'` | a fixed value |

`required` lists fields that must be non-empty; the G1 `projection` check fails while an item would produce an invalid payload, so problems appear at specification time, not at publishing time. Jira mappings can declare **subtasks** created under each story (subtasks people add in Jira are kept, and existing ones are never duplicated).

Shipped mappings: `polarion/feature`, `polarion/requirement`, `polarion/design`, `polarion/test-case`, `jira/story`, `azure-devops/user-story`, `github/issue`, `gitlab/issue`. Projection templates: requirement, feature, design and test descriptions, story summary and story description.

### 3. Preview, dry run, apply

```bash
fw preview REQ-CART-K7Q2                  # the payloads this item projects to
fw publish stories                        # dry run: payloads and the diff (create, update, unchanged); nothing is sent
fw publish stories --apply                # create or update drafts through the connector
fw publish stories --apply --id REQ-CART-K7Q2   # only some items
fw pull stories                           # pull back remote IDs, review states and drift
```

- Publishing is a dry run unless `--apply` is given, and the pre-tool hook asks a person before an agent runs `--apply`. Unattended runs never publish.
- Only changed payloads are sent: fw keeps the hash of each published payload in a `publish.done` ledger event.
- Remote IDs are stored in `memory/aliases/<connector>.json` (committed), so every clone updates the same remote items.
- fw never moves a workflow state in the outside system. Items are created in the draft state; the tool's own workflow (reviews, approvals, signatures) takes them further, and `fw pull` brings the states back as `publish.state` events. G5's `external-approval` check reads them.
- Policy can forbid writes (`connectors.allowWrite: false`) or force dry runs (`connectors.dryRunOnly: true`).

## Limits

- Polarion: work items are created in the project, but placing them in a specific space and document (module) is not implemented yet; link them to documents in Polarion, or extend the connector.
- Field names and workflow states differ per server and project: adjust the mapping in `project/mappings/` and check with `fw preview` and a dry run before the first `--apply`.
- The connectors are tested against mocked responses, not live servers; see [limitations](limitations.md).
