# EFFICIENCY.md - Agent Efficiency & Self-Improvement Ledger

> Scope note: Learned rules apply to agent turns and persona-specified requests; utility models (`flash-lite`, `gemini-2.5-flash`, `gemini-3-flash`, `gemini-3.8-flash`, `gemini-flash-worker-agy`) are exempt from system-prompt preamble injection by design (overseer replacement briefs still deliver learned rules directly in the brief).

<!-- AGENTIC_EFFICIENCY_SUMMARY:START -->
## Summary
- Last updated: 2026-12-27T00:00:00Z
- Total entries: 0
- Folded into system prompt: 0
- Counts by category:
  - (none yet)
- Top recurring patterns:
  - (none yet)
<!-- AGENTIC_EFFICIENCY_SUMMARY:END -->

## Schema
Each entry is append-only (newest last) and uses the following machine-parseable format:

```markdown
## <ISO-8601 timestamp> | <category> | <agentName> (<agentId>)
- Timestamp: <ISO-8601 timestamp>
- Agent ID: <agentId>
- Agent Name: <agentName>
- Category: <category>
- Symptom: <concise observable symptom>
- Evidence: <concrete observed tool call, step index, exit code, or metric>
- Root cause: <root cause>
- Rule: <one imperative sentence describing the behavior change>
- Folded into prompt: yes|no
```

## Entries
