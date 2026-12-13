# ADR 0003: A deterministic engine under the agents

Status: accepted (4.0.0)

## Context

Prompts and instructions are followed most of the time, not all of the time. Gates, scopes and records must hold every time.

## Decision

All checks, writes, records, guardrails and context selection are code in the fw engine. Agents act through fw commands and their hooks call fw at every step. Agents propose; the engine validates and refuses; people approve.

## Consequences

Behaviour is testable and the same for every harness and model. The engine must be fast enough for hooks (each call is short; slow work runs in the background). Some judgement (is this criterion good?) stays with agents and people, supported by lint rules.
