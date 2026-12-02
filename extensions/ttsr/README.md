# TTSR rules for pi

A pi extension that brings omp's TTSR (Time-Traveling Stream Rules) to stock
`@earendil-works/pi-coding-agent`, with ast-grep structural matching.

## The bucket: TTSR

**TTSR is the only bucket that justifies a rule file.** Rules sit dormant until
the model's live output stream matches a regex or ast-grep pattern; then they
abort+remind (text/thinking) or block/prepend (tool). **Zero tokens until a
match fires.**

Other buckets exist in the engine for legacy compatibility but are rejected by
the validator:
- **always-apply** (`alwaysApply: true`) — perpetual token tax, zero TTSR
  advantage. Put short invariants in `AGENTS.md` / `CLAUDE.md`. The validator
  errors on it.
- **rulebook** (`description`, no condition) — a passive one-line description in
  every system prompt, body on demand. The validator errors if it names a
  specific command (convert to TTSR tool-scope non-interrupting instead) and
  warns otherwise (it belongs in CLAUDE.md's context tree — no advantage over
  it). The only legit use is guidance with NO single-command trigger (e.g.
  multi-step symptom investigation) that's too long for a CLAUDE.md tree row.

## Install

Already at `~/.pi/agent/extensions/ttsr/` (auto-discovered). Restart pi or `/reload`.
Native deps (`@ast-grep/napi`, `typebox`, `yaml`) are in `package.json`; run `npm install`
in this directory once if `node_modules` is missing.

Verify:
```
/ttsr
```

## Rules

Drop `.md` files in any of (first-wins by `name`):

- `.pi/rules/` and `.omp/rules/` (project, requires trust)
- `~/.pi/agent/rules/` and `~/.omp/agent/rules/` (user)

### Frontmatter

```yaml
---
name: my-rule                              # required, kebab-case
condition: ["regex1", "regex2"]            # TTSR regex, OR'd
astCondition: ["if ($X) clearTimeout($X)"] # TTSR ast-grep, OR'd (tool scope only)
scope: [text, thinking, tool]              # default: all three
globs: ["src/**/*.ts"]                     # optional path gate (tool scope only)
interrupt: true                            # default: true for text/thinking, false for tool
repeat: once                               # "once" | "after-gap:3"
coveredBy: ["**/skills/push-changes/SKILL.md"]  # optional: a read of these silences the rule
flags: i                                   # optional regex flags (e.g. i for case-insensitive)
verify: {"type":"noul","instructions":"...","threshold":0.8}  # optional Jev intent gate
---
Rule body — the reminder injected on match.
```

Legacy aliases: `ttsrTrigger`/`ttsr_trigger` → `condition`; `ast_condition` → `astCondition`;
`covered_by` → `coveredBy`.

Values may be written inline (`condition: ["a", "b"]`) or as YAML blocks — a
nested `verify:` mapping, a `- item` list, or a `|`/`>` scalar. Flow mappings
with unquoted keys (`verify: {type: noul, ...}`) parse too. A leading PCRE-style
`(?i)` folds into RegExp flags. Whatever the shape, a `condition`/`astCondition`
that compiles to nothing, or a `verify` that does not parse, is reported at load
(`ttsr: <file>: dropped frontmatter verify — rule is disarmed`) instead of
running half-armed.

`coveredBy` (globs) silences a rule while a matching doc has been read this
session and is unchanged since: the doc states what the rule body repeats, so
the reminder is noise. Coverage is decided in `canFire` — before the verify gate
and before any interrupt — so it costs no Jev call; each skip is logged to
`ttsr-jev.jsonl` as `mode: "covered"` so a rule that goes quiet stays auditable.
Example: a `commit-standards` rule is covered by the `/push-changes` skill, whose
text already spells out the commit standard.

### Subagent children never enforce text/thinking rules

Both spawn engines run children with `PI_SUBAGENT_CHILD=1`. In those
sessions the engine skips text/thinking matching entirely: those rules coach
root-session behavior ("delegate read-only surveys instead of doing them
inline"), and aborting a child mid-run loses its assigned work
irrecoverably — a one-shot child exits with nothing and the parent sees
`Subagent was aborted`. Tool-scope rules (safety blocks, delegate seeding)
still apply in children: a blocked tool call carries its reason and the child
can adapt, unlike an aborted run.

## Context registry (synthesized rules)

Context docs registered in a registry become TTSR rules automatically — no
hand-written rule file per doc. Two registries merge (project wins by id):

- `~/.pi/contexts/registry.yaml` — user contexts
- `~/.pi/contexts/entries/*.yaml` — one-entry fragment files (refine arms context
  proposals here; a fragment may be a bare `id:` entry instead of a `contexts:`
  list, and is loaded after the main registry so it never shadows a
  hand-written id)
- `<dir>/contexts/registry.yaml` — project contexts, trusted sessions only; the
  nearest ancestor of cwd (up to `$HOME`) carrying one is used, so a workspace
  root registry also applies inside its sub-repos.

```yaml
version: 1
defaults:
  tier: advisory
  onFail: suppress
  gate: { mode: necessity, threshold: 0.75 }   # 0.75 = proven calibration for gated entries

contexts:
  # 1) Tool-EXECUTION trigger — the tool name only appears when the tool is
  #    actually invoked. Gateless: fires deterministically on the first
  #    matching call per session (the ledger bounds noise, see below).
  - id: grafana
    file: grafana-runbook.md       # resolved under the registry's own dir
    when: "before Grafana queries — env choice, time window, label filters"
    triggers:
      - tool: '^mcp__grafana'      # regex vs tool-name prefix of the haystack
    gate: { mode: none }
    reads: [grafana-runbook.md]    # extra docs read together (multi-doc)
    subagents: true                # seed delegated children with the docs

  # 2) Incidental-match bash trigger — the hostname can also appear in greps,
  #    so a necessity gate separates executions from mentions.
  - id: prod-db
    file: prod-db.md
    when: "before psql access to the prod database"
    tier: gated                    # advisory | gated | index-only
    onFail: fire                   # fail-closed: a Jev outage still pre-flights
    triggers:
      - tool: '^bash$'
        match: 'psql.*prod-db-internal|prod-db-internal:5432'
    gate:
      threshold: 0.75
      criteria:
        read_now: "the command connects to or queries the prod DB, or prepares to (probing connection details ahead of a planned query)"
        not_needed: "the match is incidental — grepping source or docs for the hostname, editing code that references it — with no DB connection in preparation"
    reads: [prod-db.md]
```

### Choosing the gate per entry (measured, not guessed)

| Trigger signal | Example | Gate |
|---|---|---|
| MCP tool name | `^mcp__grafana` | `mode: none` |
| Command-position CLI regex | `(^|[;&|\n]\s*)kubectl(\s|$)` | `mode: none` |
| write/edit with repo globs | `globs: ['**/migrations/**']` | `mode: none` |
| The delegate tool itself | `^(delegate)$` | `mode: none` |
| Bash payload that can be a grep/mention | hostname in `match:` | `necessity` + decidable criteria |
| Intent-narrow doc (sub-case of a broad tool family) | "only when checking agent status" | `necessity` + digest-decidable criteria |

Why: a Jev gate can only suppress what it cannot decide. On an execution
signal there is no mention-vs-execution ambiguity to resolve — telemetry on
gated MCP-tool entries showed probabilities hovering 0.3–0.6 against the
threshold, i.e. every fire suppressed (a dead rule). Rules for gated entries:

1. Criteria must be decidable from tool name + payload + session digest alone.
   Never write session-state clauses ("not already read this session") — the
   ledger enforces those mechanically and Jev cannot see them.
2. Override `read_now` AND `not_needed` together; the default `not_needed` is
   bash-oriented.
3. Threshold 0.75 is the proven calibration (0.8 suppresses genuine fires;
   delegate gates stay at 0.85 by design).
4. Verify after arming: `grep '"rule":"ctx-<id>"'
   ~/.pi/agent/jev-decisions/ttsr-jev.jsonl` — real usage showing only
   `suppressed` at prob <0.5 means a dead gate; `fired` entries are healthy.

- Each trigger group (same `globs`) synthesizes one rule `ctx-<id>` /
  `ctx-<id>-2`; `tool` is anchored to the tool name, a trailing `$` becomes a
  non-consuming boundary, and `match` must also match the payload.
- `gate.mode: necessity` emits a Jev `noul` gate composed from the criteria
  (`read_now` / `already_covered` / `not_needed`); `none` fires on match.
  Engine defaults: threshold 0.8, `onFail: suppress` — prefer setting 0.75 in
  `defaults` (calibration note above).
- `digest:` (top level) wires the gate's session state to the curator, e.g.
  `digest: { goalspecEntryType: jev-curator-goalspec, goalEntryType: jev-curator-goal }`.
  Empty (default) → fallback to the pinned goal, then the last user message. The
  chosen source is logged as `digestSource` on every adjudication.
- `subagents: true` adds a `ctxdelegate-<id>` rule that blocks `delegate` /
  `subagent_spawn` when the child task needs the context, so the parent
  re-issues with the docs in the child's task (children start with empty
  context). Its gate is forced `onFail: suppress` — Jev outages never block.
  Omit `triggers:` on such an entry to make it delegate-seeding-only: no
  inline `ctx-<id>` push attaches to tool results, only the spawn gate
  remains (`subagent-patterns` uses this — its post-hoc push made parents
  re-do finished delegations).
- Session ledger: trigger rules re-arm only when their doc changed since the
  last receipt (`read` and `read_context` both count); an ignored push gets one
  retry (advisory), then a block (gated) — except on `write`/`edit`, where the
  content is already generated and a block would discard the whole file; those
  keep the reminder on the tool result and never block. ≤2 context pushes per
  turn; repeated identical adjudications are cached.
- `tier: index-only` entries synthesize no rule — pull them with
  `context_list` / `read_context`; `status: retired` is skipped.
- Session start writes `~/.pi/contexts/INDEX.md` (generated; do not hand-edit)
  and injects a one-line pointer to it into the system prompt.
- Disable the registry with `TTSR_CONTEXT_REGISTRY=0`. Run its tests with
  `npm test` (Node ≥ 22.18 type stripping).

## Jev verification (second-stage arbiter)

Regex/AST matching stays the free pre-filter; a rule can additionally declare a
`verify:` question so that a match only acts once a fast structured-decision
model (TypeSafe Jev) confirms the *intent* behind the match. The call happens
only after the pre-filter fires, so the zero-cost-until-match property holds.

```yaml
verify: {"type":"noul","instructions":"Is this actually X?","threshold":0.8,"onFail":"degrade"}
```

- `type`: `noul` (yes/no 0–1) | `choice` (requires `criteria` object) | `score`
  (requires `criteria` array). Fires when calibrated probability ≥ `threshold`
  (default 0.8) and confidence ≥ `minConfidence` (default 0).
- `onFail` (Jev unreachable / malformed answer): `fire` = status-quo behavior
  (use for fail-closed gates), `degrade` (default) = interrupt rules remind
  without aborting and tool blocks become prepends, `suppress` = stay armed
  silently.
- A suppressed match does **not** consume the `repeat: once` budget — the rule
  stays armed. All adjudications are appended to
  `~/.pi/agent/jev-decisions/ttsr-jev.jsonl` for threshold tuning.
- Simultaneously-matched rules are batched into one call. Stream-scope matches
  verify asynchronously (the stream keeps flowing; abort fires on confirmation)
  and are re-checked if the buffer grows ≥2000 chars since the last check.
- Matched text is sent as a bounded window around the first match (tool inputs
  capped at 24k chars) after scrubbing obvious secret shapes.
- Gate state is a session digest (GoalSpec → goal pin → last user message) plus
  the matched event. Tool-scope *action* gates additionally get
  `LAST USER MESSAGE:` and `SESSION GIT CONTEXT: branch=…, pr=#N`
  (or `pr=none-seen-in-session`), so a rule can judge authorization and whether
  a PR is already raised. Text/thinking gates deliberately omit both: user prose
  is noise when the question is about the model's own output.

### Config (env)

| Variable | Default | Purpose |
|---|---|---|
| `JEV_API_KEY` / `OPENROUTER_API_KEY` | key from `~/.pi/agent/auth.json` | System One API key |
| `JEV_BASE_URL` | `https://openrouter.ai/api` | base URL, `/v1/systemone` is appended |
| `JEV_MODEL` | `jev-latest` | System One model ID |
| `JEV_TIMEOUT_MS` | `2000` | on timeout the `onFail` policy applies |
| `TTSR_JEV` | unset | set `0` to disable verification globally |

## TTSR trigger patterns

| Signal lives in | Scope | Interrupt | Example |
|-----------------|-------|-----------|---------|
| prose / thinking | `text` / `thinking` | `true` (abort + remind) | "I'm done" → verify-before-done |
| bash command args | `tool` | `true` blocks, `false` prepends reminder to tool result | `git push --force` without `--with-lease` |
| MCP tool name | `tool` | usually `false` | `grafana` → "read the observability runbook first" |
| file path being edited | `tool` + `globs` | usually `false` | edits in `**/migrations/**` → "read the migration guide first" |
| code structure (write/edit content) | `tool` + `astCondition` | usually `true` | `if ($X) clearTimeout($X)` |

## ast-grep structural matching

`astCondition` patterns are matched with `@ast-grep/napi` against the text being
introduced by `write`/`edit` tool calls (the new content, not the full file
snapshot). Language is inferred from the file extension:

- `.ts` `.mts` `.cts` → TypeScript
- `.tsx` → Tsx
- `.js` `.mjs` `.cjs` `.jsx` → JavaScript
- `.css` → Css, `.html` `.htm` → Html

Repeated metavariables (`$X ... $X`) must bind equal — same semantic as omp.
Multi-metavariables (`$$$ARGS`) match zero-or-more. If the native module fails to
load, the extension degrades to regex-only and warns on session start.

For other languages (Python, Rust, Go, …) install the matching `@ast-grep/lang-*`
package and register it — see the `langFromPath` map in `matcher.ts`.

## Programmatic matching (probe API)

`extensions/ttsr/matcher.ts` is the engine's parsing and matching core, extracted so
other modules can evaluate a rule without booting pi. refine's probe engine uses it to
measure a staged trigger over a fixture corpus:

```ts
import { initAstGrep, matchRules, parseRuleSource } from "../ttsr/matcher.ts";

await initAstGrep(); // optional native AST support; regex works without it
const rule = parseRuleSource(source, "my-rule.md");
const hits = rule ? matchRules([rule], haystack, "tool", "src/foo.ts") : [];
```

`matchRules` is pure (scope/glob gating + OR'd conditions); runtime state — repeat
suppression, read receipts, turn counters — stays in `index.ts`. `matchAstRules` needs
the native module and a tool path; `synthesizeFragmentRules` in `registry.ts` compiles a
standalone registry fragment the same way the live registry does.

## Commands

- `/ttsr` — list all rules with armed/fired status and AST on/off
- `/rules` — alias for `/ttsr`
- `/ttsr-reload` — reload rules from disk without restarting
- `/contexts` — registry entries with per-entry fired/suppressed gate stats
  (aggregated from `ttsr-jev.jsonl`; override the log path with
  `TTSR_CONTEXT_STATS_FILE`)
- `/contexts prune` — adds prune candidates (never fired but often suppressed,
  suppression ≫ fires, or adverse outcomes) for the periodic hygiene pass
- `/omfg <complaint>` — draft a TTSR rule: prompts for a regex trigger + name,
  writes `.pi/rules/<name>.md`, then `/ttsr-reload`

## Tools

- `read_rule` — callable by the LLM; loads a rulebook rule's full body by name.
  Only useful for the rare rulebook entry that passed the validator.
- `context_list` — list context-registry entries (id, when-to-use, tier,
  resolved doc paths); the pull path for `index-only` docs.
- `read_context` — read registry docs by id (comma-separated), resolved across
  user and project roots.

## Persistence

Fired TTSR rules are recorded as `ttsr-injection` custom entries in the session
and restored on resume, so `repeat: once` suppression survives compaction and
reload.

## Outcome telemetry

Each fire appends a `kind:"decision"` record to
`~/.pi/agent/jev-decisions/ttsr-jev.jsonl` (the shared telemetry contract in
`utils/jev-outcomes.ts`) — rule, scope, session, turn, whether the reminder was
delivered to the model, and (for tool-scope fires) the tool and whether the call
was blocked. The fire then resolves to a `kind:"outcome"` record referencing it
via `ref`, when the window closes or a signal arrives:

- `survived` — nothing adverse within 5 turns (the intervention stuck)
- `retried` — the blocked call was re-issued unchanged with no user input in between
- `repeated` — the same rule fired again
- `user_corrected` — the next interactive user message matches the correction heuristic
- `unresolved` — the session ended before the window closed

Outcomes are advisory heuristics, not ground truth. `/decisions-report` joins
them per rule and flags rules to prune (evaluated often, never delivered) or to
reword (mostly adverse outcomes).

## Honest limitations vs omp's native TTSR

1. **No mid-stream retry-from-same-point.** pi's public extension API has no
   `agent.continue()` or in-place message slicing. After aborting a text/thinking
   match, the extension waits for the aborted run to settle (capped at 15s) and
   re-prompts with the reminder as a fresh user turn; the aborted partial stays
   in context (`contextMode: keep` is the only mode). A follow-up queued while
   the run is still settling would be stranded — pi's loop exits early on
   `stopReason: "aborted"` without draining the follow-up queue — hence the
   settle-wait. omp can discard the partial and retry mid-stream.
2. **AST matching covers introduced text only** (the `newText` of an edit, or the
   full `content` of a write), not the full reconstructed file snapshot omp uses.
3. **Tool-scope "interrupt" blocks the call** rather than aborting mid-stream;
   the reminder is delivered as the block reason (the tool result the model sees).
   This is the reliable pi-native equivalent and course-corrects on the same turn.

These are inherent to building on pi's public event API rather than inside the
agent engine. For the full feature set, run omp.
