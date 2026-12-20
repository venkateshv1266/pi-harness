# Extensions

All pi extensions in this repo. `install.sh` copies this directory into
`~/.pi/agent/extensions/`, where pi auto-discovers direct `.ts` files and
subdirectories with an `index.ts` entry point. To uninstall one, delete it from
`~/.pi/agent/extensions/` and `/reload`.

**Docs layout:** directory extensions ship their own `README.md` (linked
below); every single-file extension is documented in a section on this page.
New docs follow
[`docs/extension-readme-template.md`](../docs/extension-readme-template.md).

## Directory extensions

| Extension | Docs | What it does |
|---|---|---|
| `delegate` | [README](delegate/README.md) | The only spawn door in root sessions — validates the call shape and routes each delegation between the one-shot and persistent engines, logging every decision. |
| `subagent` | [README](subagent/README.md) | One-shot engine behind `delegate`: blocking isolated children, parallel task batches (≤8), sequential chains, per-agent tool allowlists. |
| `persistent-subagent` | [README](persistent-subagent/README.md) | Persistent engine behind `delegate`: named, steerable, resumable children with on-disk sessions; idle-unload and transparent resume. |
| `jev-context-curator` | [README](jev-context-curator/README.md) | GoalSpec-first context curation: Jev classification, verifier-approved evidence ledger, `curator_find` + `jev_recall`, GoalSpec-carrying compaction. |
| `jev-memory` | [README](jev-memory/README.md) | Persistent memory, session search, and skills with Jev-gated admission, review, correction adjudication, and search rerank. |
| `ask-jev` | [README](ask-jev/README.md) | Jev as agent tools: `ask_jev_file_bool/choice/score`, `ask_jev_files`, `pick_first_file`, `ask_jev`, `triage_log` — typed judgments about files and logs without reading them into context. |
| `jev-guard` | [README](jev-guard/README.md) | Invisible Jev guardrails: confidence-gated bash command gate (readonly/reversible/irreversible + destructive intent) and a prompt-injection screen on read/bash/web_fetch results. |
| `recite` | [README](recite/README.md) | Tail recitation — keeps a compact goal/todo block at the model's most-attended position, exactly one live copy. |
| `ttsr` | [README](ttsr/README.md) | Time-Traveling Stream Rules with zero idle token cost, plus the context registry (`/ttsr`, `/contexts`, `context_list`). |
| `course-check` | [README](course-check/README.md) | Periodic Jev supervision — every N turns, judge the trajectory against the session goal; off-track verdicts inject a rethink nudge. |
| `decision-tuner` | [README](decision-tuner/README.md) | Weekly auto-run of the decision report plus prune/reword proposals, refine floor proposals when probe measurement disagrees with the paper score, and 14-day silent-extension prune proposals; surfaced in `/setup → Decisions`. |
| `setup` | [README](setup/README.md) | `/setup` — full-screen settings window plus a command/rule/MCP cheat sheet; extensible via `setup.ts`. |
| `refine` | [README](refine/README.md) | `/refine` plus a background self-improvement loop: proposes rules, notes, memory, context, agents, skills, settings and extensions; measures staged triggers against a probe corpus; behavioural kinds stage for one-glance arming, and extensions must pass compile + fake-pi smoke + safety before arming atomically with their trigger. Rolled-back, gate-blocked and pruned outcomes distil bounded lessons that feed the next planner prompt. |
| `observatory` | [README](observatory/README.md) | Local web dashboard for the harness itself: every jev decision and outcome, curator per-session flow, model/cost analytics, session traces, extension inventory, and a daily **Improvements** page (day strip, N vs N−1 compare, ledger) over materialized snapshots — adapter-first, so a new subsystem appears by adding one adapter file. |

## Single-file extensions

| Extension | What it does |
|---|---|
| [`claude-compat`](#claude-compat) | Surfaces Claude Code resources (`.claude/CLAUDE.md`, `.claude/skills/`) from the repo tree. |
| [`confirm-destructive`](#confirm-destructive) | Confirmation prompts before session switch and fork. |
| [`custom-footer`](#custom-footer) | Guardrail footer (blank margin row, D left / M right) + a rounded box around the editor (model, branch, context/cost strips, side borders); `/footer` toggles. |
| [`decisions-report`](#decisions-report) | `/decisions-report` joins decision logs to outcomes and flags prune/reword candidates. |
| [`dirty-repo-guard`](#dirty-repo-guard) | Blocks session switch/fork while the repo has uncommitted changes. |
| [`handoff`](#handoff) | `/handoff <goal>` distills the conversation into a fresh focused session. |
| [`mcp-cookie-gate`](#mcp-cookie-gate) | Pre-call auth hooks before `mcp__redash-*` (SSO cookie check), `mcp__snowflake-*` (OAuth token check + lazy `pi mcp login`), and the legacy stdio `grafana-*-local` wrappers tool calls; blocks the call and launches browser re-auth when needed. |
| [`model-fallback`](#model-fallback) | Switches to a fallback model on provider-attributable failures; loops and transport errors are guarded. |
| [`model-roles`](#model-roles) | `/roles` assigns the `@smol`/`@slow`/`@plan`/`@task`/`@designer` role settings. |
| [`model-router`](#model-router) | Route-ahead: Jev classifies each new task and picks the tier before the first token. |
| [`plugins`](#plugins) | `/plugins` browses and installs skills from local Claude plugin marketplaces. |
| [`questionnaire`](#questionnaire) | Interactive question tool: pick an option or type an answer that isn't listed. |
| [`repo-agents-guard`](#repo-agents-guard) | Blocks repo-targeting tool calls until the nearest `AGENTS.md` is read. |
| [`rewind`](#rewind) | `/rewind` checkpoints edits and restores code and/or conversation to any prompt. |
| [`summarize`](#summarize) | `/summarize [role]` scrollable summary overlay; `/summarize view` reopens the cached one. |
| [`todo`](#todo) | `todo` tool + `/todos` — todo state persisted in session entries, not files. |
| [`web-search`](#web-search) | `web_search` + `web_fetch` tools with keyless Exa MCP search default (anonymous, rate-limited), optional Exa/Tavily/Brave keys. |

---
## claude-compat

Surfaces Claude Code resources — `.claude/CLAUDE.md` and `.claude/skills/` — from the repo tree.

**What it does** — Walks from the cwd to the filesystem root collecting each directory's `.claude/CLAUDE.md` (injected as system-prompt context) and `.claude/skills/<name>/SKILL.md` (registered as skill paths). Useful in repos that already carry Claude Code config: pi applies it without duplication.

**How it works** — `session_start` refreshes the cache and notifies; `resources_discover` recomputes and returns `{ skillPaths }`; `before_agent_start` appends the cached CLAUDE.md under `## Project-local Claude context (.claude/CLAUDE.md)` inside a `<project_instructions>` block. The innermost `.claude` wins (context files deduped by realpath); `~/.claude` counts only when home is an ancestor of the cwd. Skills whose names collide with pi's default global skill dirs (`~/.pi/agent/skills`, `~/.agents/skills`) are skipped in favor of pi-native, and the skipped count is surfaced in the notification.

**Caveats** — No settings, env vars, or off switch — removing the extension is the only disable. Hooks and `.claude/` contexts are not discovered: only `CLAUDE.md` and `skills/`.

## model-roles

`/roles` assigns the model-role settings consumed as `@smol` / `@slow` / `@plan` / `@task` / `@designer`.

**What it does** — Interactive flow: role picker (alias, purpose, current value) → searchable model picker → thinking level. One-liner and clear subcommands for scripting.

**Commands and tools**

| Command | What it does |
|---|---|
| `/roles` | Full interactive flow (TUI) |
| `/roles <role> <model:thinking>` | One-liner; `<role>` is the settings key case-insensitively (`smolModel`, not `smol`) |
| `/roles <role>` | Interactive, starting at the model picker |
| `/roles clear [role]` | Delete a key; the picker lists configured roles |

**Configuration** — Written keys (top level of `~/.pi/agent/settings.json`): `smolModel`, `slowModel`, `planModel`, `taskModel`, `designerModel`. The resolver also honors read-only aliases: `fastModel` (after `smolModel`), `reasoningModel` (after `slowModel`), and nested `modelRoles.{smol,slow,plan,task,designer}` (lowest priority). Model refs resolve exact `provider/id` → exact id → substring; the `:thinking` suffix is restricted to `minimal low medium high xhigh max`.

Env precedence per role (example `@smol`): `PI_SMOL_MODEL` → `PI_FAST_MODEL` → `smolModel` → `fastModel` → `modelRoles.smol` → `PI_MODEL` → `defaultModel`. `@plan` chains through `PI_SLOW_MODEL`/`slowModel` before its own keys; an unknown `@role` falls back to `PI_MODEL` → `defaultModel`. Env vars affect `@role` consumers (subagent spawns, router tier refs) but not the router's tier defaults, which read settings only.

**How it works** — Writes are an immediate read-modify-write of `settings.json`; consumers that re-read per call pick changes up without a reload. `install.sh` seeds `smol`/`slow`/`plan`/`task` add-only (it never overwrites keys you set, and seeds no `designer` default).

**Caveats** — The interactive confirmation reminds you to restart pi or `/reload`; re-reading consumers don't need it. The nested `modelRoles.*` block has no writer in this repo — it is honored by the resolver only.

## repo-agents-guard

Blocks repo-targeting tool calls until the repo's nearest `AGENTS.md` has been read.

**What it does** — Gates path tools (`read`/`edit`/`write`/`grep`/`find`/`ls` via their `path` argument), shell tools (`bash`/`powershell`: the session cwd, literal absolute/`~` tokens, and args of `cd`, `git -C`, `git --git-dir`, `git --work-tree`), and subagent launches (`subagent`/`subagent_spawn`/`delegate`: the session cwd, the launch `cwd`, and absolute/`~` tokens anywhere in the input) until the target repository's nearest `AGENTS.md` is read.

**How it works** — Only a successful `read` of the exact nearest `AGENTS.md` clears a repo — tracked per tool-call id and confirmed on a non-error tool result; failed reads don't clear and can be retried. Paths are compared by canonical identity: symlinked directories (e.g. `/tmp` → `/private/tmp` on macOS) and write targets that don't exist yet (resolved through the deepest existing ancestor) match the read of the same `AGENTS.md`; an `AGENTS.md` that is itself a symlink (e.g. to `CLAUDE.md`) is matched by its target, so reading either path counts, while the reminder keeps the `AGENTS.md` spelling. An `AGENTS.md` that pi already preloaded into system context counts as read, but only when it is itself the nearest file — a closer `AGENTS.md` still requires its own read. The `AGENTS.md` read itself is always allowed. Any other tool with a string `cwd` argument falls under the same rule. Regression tests: `node --experimental-strip-types paths.test.ts` in `extensions/repo-agents-guard/`.

**Caveats** — Does not intercept user `!`/`!!` shell commands or paths hidden inside shell variables (literal assignments like `d=~/repo` are caught). No env or setting can disable it — removing the extension is the only off switch.
## web-search

LLM-callable `web_search` and `web_fetch` tools with keyless default Exa MCP search and a search fallback chain.

**What it does** — Registers two tools the model can call: `web_search` returns ranked title/URL/snippet results; `web_fetch` returns a URL's content as clean markdown. Search backends are tried in order until one succeeds: Tavily if `TAVILY_API_KEY` is set, Brave if `BRAVE_SEARCH_API_KEY` is set, otherwise the official [Exa hosted MCP](https://docs.exa.ai/reference/exa-mcp) (`web_search_exa`; [server](https://github.com/exa-labs/exa-mcp-server)), which works anonymously with rate limits. Optional `EXA_API_KEY` is sent as `x-api-key`. Fetching goes through Jina Reader with a raw-fetch fallback. Notifies `Web search loaded (backend: <name>)` at session start.

**Commands and tools**

| Tool | Params | Behavior |
|---|---|---|
| `web_search` | `query` (string), `max_results` (optional number, default 5, clamped 1–10) | Empty query → tool error. Tavily/Brave requests time out at 15 s; Exa requests time out at 30 s. Returns `Results (backend: <name>)` or `No results (backend: <name>)`. Output capped at 20 000 chars with a `[truncated at 20k chars]` note. |
| `web_fetch` | `url` (string, absolute http/https required) | Jina Reader (`https://r.jina.ai/<url>`, 30 s timeout); on HTTP or transport failure retries a raw fetch + tag-stripped text (20 s timeout). Output truncated at 20 000 chars with a `[truncated at 20k chars]` note. |

**Configuration**

| Env var | Default | Effect |
|---|---|---|
| `TAVILY_API_KEY` | unset | Tavily search (highest priority) |
| `BRAVE_SEARCH_API_KEY` | unset | Brave search when Tavily unset |
| `EXA_API_KEY` | unset | Optional Exa key sent as `x-api-key`; anonymous Exa usage works without it but is rate-limited |
| (none set) | — | Exa hosted MCP `web_search_exa` (anonymous, rate-limited) |

No settings.json keys and no state files.

**How it works** — Backends are re-evaluated per call from env and tried in order until one returns results; when all fail, the error lists each backend's failure. Exa responses may be JSON or SSE JSON-RPC; records are parsed from `Title:`/`URL:`/`Highlights:` or `Text:` blocks, validated as http(s) URLs, deduplicated in rank order, and snippets are whitespace-normalized and capped at 600 chars. Rate-limit signals (HTTP 429 or `result._meta['ai.exa/rateLimited']`) surface as errors. Tool results render collapsed to a 5-line preview, expandable like the bash tool. Install as `extensions/web-search.ts` for auto-discovery.

**Caveats** — Anonymous Exa hosted MCP usage is rate-limited; retry later or set `EXA_API_KEY`, or configure Tavily/Brave. Hard failures fall through to the next backend; the final error lists each backend's failure. Both tools cap output at 20 000 chars. [pi-web-access](https://github.com/nicobailon/pi-web-access) was evaluated as an alternative but changes tool names/parameters and adds dependencies, so this extension preserves its existing tool contract with zero runtime dependencies.

## rewind

Claude-Code-style checkpointing with `/rewind` to restore code and/or conversation.

**What it does** — Tracks every file the agent modifies via the `edit` and `write` tools, snapshots all tracked files at each user prompt, and stores the pre-session "original" of each tracked file. `/rewind` lists the prompts on the active branch and restores code and/or conversation to a chosen point.

**Commands and tools**

| Command | What it does |
|---|---|
| `/rewind` | Interactive, takes no args. Pick a prompt (`#N <preview> · N files/no files`), then an action: restore code and conversation, conversation only, code only, summarize from here, never mind. Code actions show how many files will change. |

**Configuration** — No settings or env vars. State in `~/.pi/agent/rewind/<sessionId>/`: `manifest.json` (tracked paths, originals, checkpoints keyed by user-message id, prompt text), `originals/<fileId>`, `checkpoints/<entryId>/<fileId>`. Persisted after every tracked change and on session shutdown; survives `/resume`, `/fork`, restarts, and `/reload`.

**How it works** — The original is captured from disk just before a path's first `edit`/`write` (`@` prefixes stripped, resolved against the session cwd). A checkpoint is written when a user message ends; a duplicate (retry, auto-compaction re-run) keeps the earliest snapshot. The restore target for a checkpoint is its snapshot if present, else the original. Conversation rewind navigates the session tree to the selected prompt's parent — rewound messages are never deleted and stay reachable via `/tree` — and puts the prompt text back in the editor for editing/re-sending; rewinding at the first prompt navigates to the prompt itself without pre-filling. "Summarize from here" navigates to the selected prompt with summarize enabled. Restoring writes captured content, re-applies saved permission bits (best-effort), and deletes files that did not exist at the checkpoint.

**Caveats** — Files modified through `bash` (sed/awk/…) are not tracked; use git. Directories are never checkpointed. Symlinked/hard-linked paths are restored best-effort and may be skipped. Failed restores are logged to stderr and skipped; the reported count reflects what actually changed. Non-interactive (print/json) mode silently does nothing. Session-scoped local undo, not a git replacement.

## mcp-cookie-gate

Pre-call auth hooks for MCP servers, layered on pi's built-in MCP support.

**What it does** — Before a tool call on a gated server, runs the matching `check-*-cookies.sh` hook (under `$MCP_SERVERS_ROOT`, default `~/mcp-servers`): it validates SSO cookies and launches browser re-auth when they expired. Cookie hooks are for stdio wrappers only: a server moved to a remote OAuth endpoint gets a 401 from pi instead and must not be gated on a cookie file it no longer reads. Before any `mcp__<snowflake-*>` tool call, runs `check-snowflake-token.sh`, which validates the OAuth tokens in `~/.pi/agent/mcp-auth.json` and runs `pi mcp login` when they are missing or expired (Snowflake issues no refresh token, so pi cannot always auto-refresh; the login tries a silent refresh first and opens the browser only when that fails). Exit 0 allows the call, anything else blocks it with the hook output shown to the model.

**How it works** — `session_start` reads `~/.pi/agent/mcp.json` plus the project `.pi/mcp.json` override to resolve server env; a `tool_call` handler matches the server-name prefix against `AUTH_HOOKS` and spawns the hook detached (its own process group) with stdin `{"tool_name": …}` and an env of denylist-filtered `process.env` merged with the server's configured env, so URL/cookie-file vars reach the hook. Hooks run under a 120 s timeout (snowflake: 330 s, covering `pi mcp login --timeout 300`); timeout and `session_shutdown` SIGKILL the whole process group, reaping wrapper-script grandchildren.

**Caveats** — `AUTH_HOOKS` keys match the exact server name first, then fall back to a prefix; cookie brands that also have remote-OAuth siblings (grafana) are keyed by exact legacy name so the OAuth entry is not gated. A new brand with its own `check-*-cookies.sh` needs one line added to `AUTH_HOOKS`. The hook's exit code is the contract: 0 allow, non-zero block. Removing the extension removes cookie-SSO re-auth for the cookie-jar servers and lazy re-login for snowflake MCP servers.

## model-fallback

Automatic switch to a configured fallback model after repeated provider failures, with auto-resume.

**What it does** — Counts consecutive failures per model (HTTP 429 or ≥500 responses, and stream errors that end a turn with `stopReason: "error"`; aborts, cancels, and other 4xx never count). At `failThreshold` consecutive failures, pi switches to that model's configured fallback, optionally with a thinking level. If a run dies on an error after a mid-run switch, it auto-resumes by sending a short continuation marker, capped at 2 resumes.

**Commands and tools**

| Command | What it does |
|---|---|
| `/fallback` | List pairs, threshold, auto-resume cap, shared-infra window, current fail counts, config path |
| `/fallback add [primary] [fallback] [thinking]` | Add a pair. Omitted args open pickers (fuzzy type-to-filter model picker in TUI, plain select otherwise; thinking picker always a select). `thinking` ∈ minimal, low, medium, high, xhigh, max. Primary and fallback must differ. |
| `/fallback remove [primary]` | Remove a pair; matches exact key, then substring. Omitted arg opens a picker. |

**Configuration** — `~/.pi/agent/settings.json` → `modelFallback`:

| Key | Default | Effect |
|---|---|---|
| `modelFallback.failThreshold` | `1` | Consecutive failures before switching |
| `modelFallback."<primary>"` | none | Fallback ref, `provider/model` or `provider/model:thinking` |
| `modelFallback` as a bare string | none | Fallback applied to every model |

Primary matching tries exact `provider/model`, then bare model id, then any key contained in the model id. Refs resolve the same way (registry `provider/model` lookup, then bare id, then substring). No env vars and no state files; fail counts are in-memory and reset on restart.

**How it works** — Transport-level errors (fetch failed, DNS, connection refused/reset, socket hang up, closed websocket, …) never trigger a switch — a notify suggests re-sending instead. If a *different* model failed within the last 60 s, the failure is treated as shared infrastructure and no switch happens. A switch never targets the current model or one already visited this run. A successful response (<400) resets that model's count. On switch: `setModel`, optional `setThinkingLevel`, target's count reset; if the fallback has no auth, pi stays put with an error. The resume epoch resets when a new run starts outside an auto-resume (new prompt, `/retry`, queued steer).

**Caveats** — Auto-resume marker ("The previous attempt died mid-run…") is sent as a follow-up; after 2 resumes the run is abandoned with a warning. Writing a pair rewrites the whole settings.json (formatting normalized to 2-space indent). Auth/config errors (non-429 4xx) do not trigger fallback.

## model-router

Jev-scored per-task routing: classifies each new prompt and switches model or thinking tier before the first provider call.

**What it does** — For each new task it sends the prompt (plus recent history) to a small classifier, which answers new-task vs follow-up, execution vs deciding, and a compute tier (keep/fast/mid/deep). If it is confidently a new task and a tier clears the threshold, pi switches to that tier's model — or only changes the thinking level when the tier maps to the current base model. Follow-ups keep the current model to preserve prompt-cache coherence.

**Commands and tools**

| Command | What it does |
|---|---|
| `/route` (same as `/route status`) | Enabled state, prefer-roles, threshold, timeout, per-tier resolution, pin, breaker, last 8 routes, log and config paths |
| `/route on` / `/route off` | Enable/disable routing (persisted) |
| `/route prefer <on\|off>` | On: `/roles` settings win over explicit tier refs |
| `/route tier [tier] [model]` | Set a tier to a model ref or `@role`; `off`/`none` disables it. Omitted args open pickers (tier → off/configured roles/registry models, plus a thinking-level picker in TUI). |
| `/route clear [tier]` | Remove the explicit ref; tier falls back to its role default |
| `/route threshold [value]` | Number 0.5–0.95; picker offers 0.6/0.7/0.75/0.8/0.9 |

**Configuration** — `~/.pi/agent/settings.json` → `modelRouter`, plus env:

| Key / env var | Default | Effect |
|---|---|---|
| `enabled` | `true` | Only an explicit `false` disables routing |
| `threshold` | `0.75` | Minimum probability to act |
| `timeoutMs` | `1500` | Classifier request timeout |
| `preferRoles` | `false` | Role refs beat explicit tier refs |
| `fast` / `mid` / `deep` | unset → `@smol` / `@task` / `@slow` from `/roles`; `null` = off | Tier ref `provider/model:thinking` or `@role` |
| `MODEL_ROUTER` | unset | `0` disables routing entirely |
| `JEV_BASE_URL` | `https://openrouter.ai/api` | Classifier endpoint |
| `JEV_MODEL` | `jev-latest` | Classifier model |
| `JEV_API_KEY` / `OPENROUTER_API_KEY` | unset → `openrouter.key` in `~/.pi/agent/auth.json` | Classifier auth |

Telemetry state: `~/.pi/agent/jev-decisions/model-router.jsonl` (decision + outcome records) and per-session `model-route` audit entries. With no `/roles` roles configured and no explicit tiers set, routing stays inert.

**How it works** — Routing fires after prompt submission but before the first provider call, so the routed model serves the whole task. Prompts shorter than 12 chars and slash-commands are skipped. The classifier payload — prompt (first 4000 chars), up to 3 previous user prompts (200 chars each), project directory name, current model — is scrubbed of common secret patterns (PEM blocks, `sk-`, GitHub, AWS, JWT tokens). With no session history the new-task probability is 1; otherwise `new_task=yes` must clear the threshold. The execution answer is recorded for telemetry but does not gate behavior. A manual model pick or cycle pins the current choice for the rest of that task; auto-routing resumes at the next task boundary. Three consecutive classifier failures trip a breaker that pauses routing for 10 minutes. Outcomes are logged back to the JSONL: a `bash` tool run matching a test runner (`pnpm`/`npm`/`yarn`/`bun`/`npx` test scripts, `vitest`, `jest`, `pytest`, `go test`, `cargo test`, `make test`) records `tests_passed`/`tests_failed`; manual model changes record `model_override`; prompts matching the correction heuristic record `user_corrected` — matched to the route within a 10-turn window.

**Caveats** — No auth for a routed model → stays on the current model with a warning. Unresolved tier refs (role unset, model not in registry) are warned once per ref and skip routing. Settings edits apply to the next prompt — no `/reload` needed. Depends on `model-fallback.ts` (imports its picker and thinking levels), so both files must be present.
## plugins

Browse and install skills from local Claude Code plugin marketplaces with `/plugins`.

**What it does** — Opens an interactive menu (Browse & install / Installed / Marketplaces) with searchable pickers, or manages marketplaces and plugins from the command line. Installed plugins load in place via `resources_discover` — a `git pull` of the marketplace updates its skills without reinstalling.

**Commands and tools**

| Command | What it does |
|---|---|
| `/plugins` | Interactive menu; non-TUI sessions print usage |
| `/plugins list` | Installed plugins with `[✓]`/`[✗]` state |
| `/plugins list all` / `list available` | Browse catalog (TUI picker; text catalog with 60-char descriptions otherwise) |
| `/plugins install\|uninstall\|enable\|disable <name>` | Mutate installed plugins |
| `/plugins marketplace` / `marketplace add <path>` / `marketplace remove <name-or-path>` | Manage marketplaces (`<path>` = repo root or direct `…/marketplace.json`) |

Tab completion offers catalog names for install and installed names for the rest; after every mutation a `/reload` is offered (TUI only).

**Configuration** — Catalog at `<marketplace-root>/.claude-plugin/marketplace.json`:

```json
{
  "name": "my-marketplace",
  "plugins": [
    { "name": "my-skill-pack", "description": "…", "source": "./skills-pack" }
  ]
}
```

Plugin fields: `name` (required), `description`, `author` (string or `{name}`), `category`, `source` (relative to the marketplace root or absolute; `git:`/`github:`/`https?:` sources are listed but not installable). A plugin ships `skills/` (recursive `SKILL.md`) or a root `SKILL.md`; `agents/`, `commands/`, and `.mcp.json` are detected for display only ("not supported yet").

State: `~/.pi/agent/plugins.json` — `{version: 1, marketplaces: [{name, path}], installed: {<name>: {marketplace, path, enabled, installedAt}}}`, re-read on every command and discovery.

| Env var | Default | Effect |
|---|---|---|
| `PI_PLUGIN_MARKETPLACE` | unset | Seeds the first marketplace only while `plugins.json` is missing/unreadable and `<path>/.claude-plugin/marketplace.json` exists; ignored once state is saved |

**Caveats** — Remote marketplace sources (`git:`/`github:`/`https:`) show in listings but cannot be installed. The picker matches by substring, not fuzzy search.

## questionnaire

Interactive question tool for the model: multiple-choice options plus a free-text escape hatch, so the user can select an answer or type one that isn't listed.

**What it does** — Registers a `questionnaire` tool. The model passes one or more questions, each with a short `label`, the full `prompt`, and 2–4 `options` (`value`, `label`, optional `description`). With `allowOther` (default `true`), every question gets a final **"Type something."** entry that opens an inline editor; Enter submits the typed text, Escape returns to the options. A single question renders as a plain list; multiple questions render as tabs (`Tab`/`←→` switch, `↑↓` select, `Enter` confirm, `Esc` cancel).

**Tool**

| Field | What it does |
|---|---|
| `questions[].id` | Unique identifier for the question (required) |
| `questions[].label` | Short name shown in the tab and the result |
| `questions[].prompt` | Full question text |
| `questions[].options[]` | `value`, `label`, optional `description` |
| `questions[].allowOther` | Adds the free-text "Type something." entry (default `true`) |

**How it works** — `ctx.ui.custom()` owns the interactive area while the questionnaire is open. Each answer comes back as `Label: user selected: 2. Postgres` or `Label: user wrote: <text>`, with structured `details` for renderers. Cancelling returns `User cancelled the questionnaire`.

**Caveats** — Requires interactive (TUI) mode; print/RPC runs get `Error: UI not available (running in non-interactive mode)`. The [grill-me](../skills/grill-me/SKILL.md) skill uses this tool for its rounds and falls back to markdown questions when it is unavailable.

## summarize

`/summarize` renders a scrollable, full-terminal summary overlay of the conversation.

**What it does** — Flattens the conversation (user/assistant text plus `Tool <name> was called with args <json>` lines) and asks a model to produce a goals/decisions/progress/open-questions/next-steps summary, shown in a scrollable overlay (mouse wheel + keyboard). `/summarize view` reopens the last summary without a model call.

**Commands and tools**

| Command | What it does |
|---|---|
| `/summarize [model]` | Generate and open. The optional arg is a role alias (default `@smol`) or a `provider/model[:thinking]` ref; a concurrent generation is rejected |
| `/summarize view` (`show`, `last`) | Reopen the cached summary; warns "No summary yet" if none |

**Configuration** — No settings of its own. The model resolves through `utils/model-role.ts`: aliases `@smol`/`@fast`, `@slow`/`@reasoning`, `@plan`, `@task`, `@designer`; settings keys `smolModel`/`fastModel`/`slowModel`/`reasoningModel`/`planModel`/`taskModel`/`designerModel`/`modelRoles.*`; env overrides `PI_SMOL_MODEL` … `PI_MODEL`; default thinking effort `high`, overridable with a `:thinking` suffix.

**How it works** — Overlay keys: `↑/↓`/`k/j` line, Space, pageUp/pageDown, `home`/`g`, `end`/`G`, Esc close, mouse wheel; non-TUI contexts skip the overlay. The generation call runs in a fresh session (`uuidv7`, `cacheRetention: "none"`) so it never pollutes the current session; gated on a registry model and configured auth. An empty conversation is a no-op.

**Caveats** — The last summary is cached in memory only and is lost on restart or `/reload`.

## handoff

`/handoff <goal>` distills the current conversation into a fresh, focused session.

**What it does** — Serializes the current branch into one user message (`## Conversation History` / `## User's Goal for New Thread`), asks the currently selected model — with a fixed system prompt — to draft a self-contained handoff prompt, lets you edit the draft, then replaces the current session with a new one whose editor is pre-filled. You submit the prompt when ready.

**Commands and tools**

| Command | What it does |
|---|---|
| `/handoff <goal>` | Transfer context to a new focused session. TUI-only; requires a selected model, a non-empty goal, and a non-empty conversation |

**How it works** — Message entries pass through as-is; a compaction entry contributes its summary plus entries from `firstKeptEntryId` onward; other entry types are dropped. The draft generation runs in a fresh session (`uuidv7`, `cacheRetention: "none"`); the draft is edited via the UI editor, then `ctx.newSession({ parentSession, withSession })` replaces the session and records the old session file as parent.

**Caveats** — Only the distilled prompt transfers: verbatim history and tool outputs are lost, and pre-compaction content survives only via the summary.

## decisions-report

`/decisions-report` joins every decision log to its outcomes and flags what to prune or reword.

**What it does** — Auto-discovers every `*.jsonl` under `~/.pi/agent/jev-decisions/`, joins each system's decision records to their outcome records, and writes a markdown report with per-system tables (decisions / outcomes / joined / verdicts / stale / untyped) plus action flags.

**Commands and tools**

| Command | What it does |
|---|---|
| `/decisions-report [days]` | Analysis window, default 7 (clamped 1–365); writes the report and notifies with its path |

**Configuration** — Reads the record contract from `utils/jev-outcomes.ts`: `decision` (carries `id`), `outcome` (resolves a decision via `ref`, carries a domain `outcome` and the universal `verdict`: good/bad/mixed/unknown), and `event`; reserved keys `kind`, `system`, `id`, `ref`, `outcome`, `verdict`, `ts`. A decision with no outcome after 24 h counts as stale; `joined` = outcomes minus orphans. Known logs: `ttsr-jev.jsonl`, `model-router.jsonl`, `jev-curator.jsonl`, `jev-memory.jsonl`, `ask-jev.jsonl`, `jev-guard.jsonl` — any new `*.jsonl` in the directory is picked up automatically.

**How it works** — The report lands at `~/.pi/agent/jev-decisions/reports/decisions-<date>.md` (UTC date, overwritten same day). Flags: TTSR rules with ≥20 evaluations and zero delivered fires as prune candidates (plus adverse wording when ≥3 resolved and ≥50% adverse); router routes followed by `tests_failed`; curator extracts emitted >3 days that were never recalled. Legacy (pre-telemetry) rows are reported separately from telemetry-era counts.

**Caveats** — Outcome records only exist for decisions made after the telemetry rollout, so early history shows as legacy-only. The automated loop over these flags lives in [`decision-tuner`](decision-tuner/README.md).
## todo

Session-scoped todo list exposed to the model as a `todo` tool and to the user as a `/todos` overlay.

**What it does** — Registers a `todo` tool the model uses to `list`, `add`, `toggle`, and `clear` todos, plus a `/todos` command that opens an interactive overlay showing the list with a done/total count. State is not stored in external files: each tool result embeds the full todo snapshot, so state is reconstructed by replaying the session. Branching to an earlier point in history therefore restores the todo state as of that point.

**Commands and tools**

| Command / tool | What it does |
|---|---|
| `todo` (tool) | `list`; `add` (needs `text`); `toggle` (needs `id`); `clear` |
| `/todos` | Show all todos on the current branch in an overlay (Escape or Ctrl+C closes) |

**How it works** — On `session_start` and `session_tree`, the extension scans the current branch's entries for `todo` tool results in order and adopts the `todos`/`nextId` snapshot from the last one. IDs are sequential starting at 1; `clear` resets the counter. Tool results render as compact summaries — the collapsed list shows at most 5 items, expanding shows all.

**Caveats** — `/todos` requires interactive (TUI) mode; elsewhere it notifies and does nothing. `add` without `text` and `toggle` with an unknown id return error results. Only the current branch's entries are replayed, so state is branch-scoped.

## custom-footer

Guardrail footer with a blank margin row above it plus status strips on the editor's border rows — enabled by default.

**What it does** — Replaces the default footer with a blank margin row and one content line: `D: $used/$cap (pct%)` on the left and `M: $used/$cap (pct%)` on the right (the loading/unavailable notice takes the left half). Three non-capturing overlay strips decorate the input box's border rows in the editor's thinking-level border color: the model id with thinking level on the top border (right-aligned), the 📁 directory name with the 🌿 git branch (the branch is omitted outside a git repo) on the bottom border (left-aligned), and the context fill with session cost — `ctx% (max) $cost` — on the bottom border (right-aligned). Rounded corners (`╭ ╮ ╰ ╯`; the left pair is always drawn, independent of the branch strip) plus side borders (`│`) on the content rows close the input area into a clear rounded box; the side borders need `editorPaddingX` ≥ 1 (they are skipped at 0, where a border cell would cover the first character). `/footer` toggles everything off (restoring the default footer) and back on.

**Guardrail configuration**

| Key | Default | Effect |
|---|---|---|
| `openrouterGuardrails.dailyLimit` | unset (`install.sh` seeds `75`) | Daily cap; falls back to the key's `daily_limit` |
| `openrouterGuardrails.monthlyLimit` | unset (`install.sh` seeds `500`) | Monthly cap; falls back to the key's `monthly_limit` |

Limit fallback chain: setting → the key's per-period limit → the key's `limit` when `limit_reset` matches the period → `—` (percentage shown only when the limit is > 0). Also editable in `/setup` → Guardrails.

**Commands and tools**

| Command | What it does |
|---|---|
| `/footer` | Toggle the custom footer; off restores the default footer |

**How it works** — The strips are re-created whenever the editor's rendered geometry (visible content rows, autocomplete height — read from the focused editor on every footer render), the terminal width, or a strip's content width changes, with offsets computed from the terminal bottom (the footer occupies two rows: blank margin + guardrails): model at `−(3 + autocomplete + rows)`, location and usage at `−(2 + autocomplete)`. Each strip is sized to its content, so it neither trims its own text nor covers the other side. The usage strip (context %, window size, cost) always keeps its full form — when space runs short the location strip yields first, the branch name getting a middle ellipsis, and it drops only when the leftover space is below its minimum; the usage strip falls back to a compact form without the window size only when the terminal is too narrow for the full form. Strips hide while the editor is not focused (a dialog is open). Session cost sums `usage.cost.total` over assistant messages on the current branch, prefixed with `~` unless every message reports `usage.cost.totalFromProvider` (pi marks a total provider-billed only when all its parts are); context fill comes from `ctx.getContextUsage()` against the model's context window (warning ≥60%, error ≥85%). Guardrail budgets come from `GET /api/v1/key` on the OpenRouter API with the key from pi's provider auth (10 s timeout), refreshed every 5 minutes and immediately on install; settings are re-read on every refresh, so cap edits need no `/reload`. Usage combines credit and BYOK spend; colors are error ≥90%, warning ≥75%, success below, muted when no limit is known. The footer re-renders on git branch changes via `footerData.onBranchChange` (unsubscribed on dispose). It is reinstalled on every `session_start` (new, resume, fork, reload) while enabled.

**Caveats** — The on/off toggle is in-memory: it survives session switches but resets to enabled on extension reload or restart. Never installed in non-TUI sessions. Strip placement relies on the editor's rendered geometry; if a replacement editor does not expose it the strips hide. Side borders are skipped when `editorPaddingX` is 0 (no free column for them). Guardrails show loading/unavailable notices instead of numbers until the API responds; the key comes from pi's provider auth, not `OPENROUTER_API_KEY`.

## confirm-destructive

Confirms session switches and forks so unfinished conversations aren't discarded.

**What it does** — Hooks `session_before_switch` and `session_before_fork`. Switching to another session prompts for confirmation when the session contains at least one user message; forking always prompts with an explicit yes/no dialog. Declining cancels the action.

**How it works** — Returns `{ cancel: true }` from the `before_*` events to abort. A `session_before_switch` with reason `new` (starting a fresh session) is never blocked, and both hooks no-op without a UI. The switch prompt warns "You have messages in the current session. Switch anyway?"; the fork prompt shows the first 8 characters of the fork entry id.

**Caveats** — Only switch and fork are guarded: the file's header comment also mentions `clear`, but no such handler exists in the code. In non-interactive sessions there is no UI, so the hooks silently do nothing (no confirmation, no block). The "unsaved work" check is any user message in the session — not just messages since the last assistant response, despite the in-file comment.

## dirty-repo-guard

Blocks session switches and forks while the git working tree has uncommitted changes.

**What it does** — Before a session switch or fork, runs `git status --porcelain` and, if the tree is dirty, asks "You have N uncommitted file(s). \<action\> anyway?" with options to proceed or stay and commit first. Anything other than "Yes, proceed anyway" cancels the action with a "Commit your changes first" warning. Applies to both switch reasons ("new session", "switch session") and forks.

**How it works** — The changed-file count is the number of non-empty `--porcelain` lines (untracked files included). A non-zero git exit (not a git repo) or a clean tree allows the action without prompting. In non-interactive mode there is no prompt: a dirty tree blocks by default.

**Caveats** — In non-interactive sessions a dirty tree always blocks; there is no override. Relies on `git` being on `PATH` — a failing git command is treated as "not a repo" and the action is silently allowed.
