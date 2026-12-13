# ADR 0005: Harness files are generated from one set of templates

Status: accepted (4.0.0)

## Context

Copilot, Claude Code, OpenCode, Codex and others each read agents, prompts, skills and hooks from different places and formats, and these formats change.

## Decision

Agent and prompt templates, the skill folders and one hook handler in the engine are the source; fw install generates each harness's files from them and the hub's model tiers. Skills are copied to the smallest set of folders the chosen harnesses read.

## Consequences

One change reaches every harness. Supporting a new harness means a renderer and an adapter, not a fork. Generated files are managed and should not be edited; overlays add to them.
