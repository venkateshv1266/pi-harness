---
name: add-mcp-server
description: Add a new MCP server to pi (local stdio scripts or remote HTTP servers with OAuth/API keys like Slack, Linear, Grafana, Redash, Snowflake). Covers mcp.json, the pi mcp CLI, OAuth sign-in, exposure settings, cookie-gate auth-hook prefixes, and verification. Use when the user asks to add/configure/register a new MCP server in pi.
---

# Adding an MCP Server to pi

pi's built-in MCP support connects servers from `~/.pi/agent/mcp.json` (user-level) and `.pi/mcp.json` in a project (only in trusted projects; a project entry replaces a same-named user entry). Every tool is registered as `mcp__<server>__<tool>`.

## Quick start

1. Add an entry under `"mcpServers"` in `~/.pi/agent/mcp.json`, or run
   `pi mcp add my-new-server -- /path/to/launcher.sh` from a shell.
2. Validate: `pi mcp list` — it connects every enabled server and prints
   state, tools, and errors. Exits 1 while anything is wrong.
3. `/reload` (or start a new session) so the running session connects it.

## Config shape

```jsonc
{
  // Editor validation and completion; pi ignores unknown top-level keys.
  "$schema": "https://pi.dev/schemas/mcp.schema.json",
  "mcpServers": {
    // stdio: command is one executable, args its arguments (not a shell string)
    "my-local-server": {
      "command": "/path/to/server-launcher.sh",
      "args": [],
      "env": { "API_URL": "https://example.internal" },
      "cwd": "optional-dir"
    },
    // remote: streamable HTTP (legacy SSE is rejected; most SSE servers also
    // serve streamable HTTP, often at /mcp instead of /sse)
    "my-remote": {
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${MY_TOKEN}" },
      "oauth": { "clientId": "…", "callbackPort": 8765 }
    }
  }
}
```

Per-entry extras: `type` (`stdio`, `http`, `streamable-http`; inferred from
`command`/`url`), `timeout` (seconds per request, default 60; progress
notifications reset it), `enabled: false`, `exposure`, `toolExposure`, and
`description` (shown in the `/mcp` manager). `env`/`headers` values may
reference environment variables (`${NAME}`) or run a command that prints the
whole value (`!command`, e.g. `"Authorization": "!echo Bearer $(gh auth token)"`).
Keep secrets out of the file.

## Exposure (important for skills)

The default is `codemode`: tools are callable from codemode scripts but are
**not declared to the model**, so direct `mcp__<server>__<tool>` calls fail.
Skills that call MCP tools directly need the server marked:

```json
"my-server": { "…": "…", "exposure": "direct" }
```

Other values: `deferred` (declared on demand via `tool_search`), `hidden`.
`toolExposure` overrides per tool using exact names or `*` patterns.

## OAuth sign-in

- `pi mcp login <server>` (or `/mcp login <server>` in-session) opens the
  browser and waits for approval. Tokens land in `~/.pi/agent/mcp-auth.json`
  and refresh automatically; `/mcp logout <server>` deletes them.
- Dynamic client registration is the default. For servers that need a
  pre-registered client: `oauth: { clientId, clientSecret, callbackPort,
  callbackUrl, scope, clientName }`. `callbackUrl` is sent exactly as written.
- Prefer a remote `type: http` MCP endpoint over a stdio wrapper that scrapes
  browser cookies: the sign-in is one browser round-trip and the tokens refresh
  themselves. Reuse the already-registered `clientId` and redirect port when one
  exists, since the authorization server only accepts the exact redirect URIs
  registered for that client.
- Set `callbackUrl`, not `callbackPort`, when the registered redirect uses
  `localhost`. `callbackPort` alone builds `http://127.0.0.1:<port>/callback`,
  which Keycloak rejects as an invalid redirect URI even though it is the same
  loopback address. Probe before committing: an authorize request with a
  registered URI answers `303` (to the login form), an unregistered one `400`.
- With a realm that blocks anonymous dynamic registration (`insufficient_scope`,
  "Host not trusted"), `clientId` is mandatory — there is no self-service DCR.

## Cookie-gate auth hooks (legacy-stdio-grafana-\*/redash-\*/snowflake-\*)

The `mcp-cookie-gate` extension runs a pre-call hook before a tool call on a
gated server. Cookie hooks belong to stdio wrappers only — an `http` server pi
signs into over OAuth is already nudged by its own 401, and gating it on a stale
cookie file would block calls on a server that no longer reads that file. That
is why the Grafana hooks below are keyed by the exact names of the legacy stdio
servers rather than by a `grafana-` prefix. The cookie hooks validate SSO
cookies and launch browser re-auth when they expired; the snowflake hook
validates the OAuth tokens in
`~/.pi/agent/mcp-auth.json` and runs `pi mcp login` when they are missing or
expired (Snowflake issues no refresh token, so pi cannot always auto-refresh;
`pi mcp login` tries the stored refresh token first and opens the browser only
when that is impossible). A non-zero exit blocks the call and surfaces the
hook output. Hook scripts live under `$MCP_SERVERS_ROOT` (default
`~/mcp-servers`):

`AUTH_HOOKS` keys match the exact server name first, then fall back to a prefix.

| Server name | Hook script | Server env it reads |
|---|---|---|
| `grafana-prod-local`, `grafana-test-local` (exact) | `grafana-mcp/check-grafana-cookies.sh` | `GRAFANA_URL`, `GRAFANA_COOKIE_FILE` |
| `redash-` (prefix) | `redash-mcp/check-redash-cookies.sh` | `REDASH_URL`, `REDASH_COOKIE_FILE` |
| `snowflake-` (prefix) | `snowflake-mcp/check-snowflake-token.sh` | none (reads `~/.pi/agent/mcp-auth.json`) |

- Moving a server from a cookie-jar stdio wrapper to a remote OAuth endpoint:
  rename the wrapper `<brand>-<env>-local`, disable it, and point the gate at the
  new exact name — a bare `grafana-` prefix would otherwise gate the OAuth entry.
- Adding another cookie-jar Redash instance: name it `redash-<env>` and put the
  URL + cookie file in the server's `env` — the hook applies automatically.
- Adding another Snowflake instance: name it `snowflake-<env>` — the hook
  resolves its `mcp-auth.json` entry from the tool name automatically.
- Adding a new brand with its own `check-*-cookies.sh`: add one line to
  `AUTH_HOOKS` in `~/.pi/agent/extensions/mcp-cookie-gate.ts`, then `/reload`.

## Verification

1. `pi mcp list` exits 0.
2. In-session `/mcp` shows the server connected with its tool count.
3. For cookie-gated servers, trigger one tool call to exercise the hook.
4. Config edits need `/reload` — servers connect at session start, not lazily.