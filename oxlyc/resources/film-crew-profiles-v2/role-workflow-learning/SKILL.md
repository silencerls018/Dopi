---
name: role-workflow-learning
description: Capture reusable workflow lessons for this role.
version: 0.1.0
author: Hermes
metadata:
  hermes:
    tags: [Workflow, Learning, Reliability]
---

# Role Workflow Learning

Store verified, reusable procedures that help the current role complete future work with fewer errors, fewer unnecessary tool calls, and less repeated reasoning. This skill supplements the role's SOUL and core department skill; it never overrides either one.

## When to Use

- After a complex task succeeds and reveals a reusable workflow.
- After an error or dead end is resolved by a verified method.
- After the user corrects the role's approach, sequence, format, or efficiency.
- When repeated work can safely reuse a validated result or deterministic helper.

## Procedure

Kanban crew workers record verified workflow issues in a concise current-task comment before completion, then end after successful completion. They must not call `skill_manage` or modify long-term role rules; application maintenance owns those changes. The skill editing procedure below applies only outside a crew worker.

1. Follow the role's SOUL, core department skill, current brief, and explicit user instructions first.
2. Apply only lessons relevant to the current task; do not load unrelated history.
3. Before adding a lesson, confirm the final method worked. Record the trigger, verified method, and verification signal.
4. Prefer a targeted `skill_manage` patch over rewriting this whole skill.
5. Keep lessons class-level and concise. Move detailed evidence into `references/` only when future work needs it.
6. If a lesson conflicts with SOUL, the core department skill, the current brief, or the user's instruction, ignore the lesson and report the conflict.

## Durable Lessons

- No learned lesson has been validated yet.

## Do Not Learn

- One production's story facts, creative choices, task IDs, credentials, or local secrets.
- Unverified attempts, unresolved failures, or transient environment errors that disappeared after retrying.
- Rules that weaken or replace the role's professional boundaries or required output contract.
- Broad claims that a tool is broken when only one invocation failed.

## Pitfalls

- More history is not automatically better context. Retrieve the smallest relevant evidence.
- Repeating a successful deliverable is not learning unless the reusable method is identified.
- A faster workflow is invalid if it changes the required result or skips verification.

## Verification

A saved lesson is valid only when a later task can identify when it applies, execute the method, and verify the result without contradicting the role's authoritative instructions.
