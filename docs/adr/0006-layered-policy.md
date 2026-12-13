# ADR 0006: Open by default, guardrails in layers

Status: accepted (4.0.0)

## Context

An open-source framework cannot know each organisation's rules, but organisations must be able to enforce theirs without forking.

## Decision

The framework protects only its own integrity and secrets. Policy layers (presets, organisation, federation parent, project, team, local) merge in order; restricting lists are unioned; enforce locks keys so later layers can only tighten them. The engine, hooks and git hooks all evaluate the same composed policy.

## Consequences

Teams start without friction and add limits as needed. Organisations roll out one file. Policy on a machine can be changed by whoever controls that machine, so organisations should deliver their layer through managed configuration.
