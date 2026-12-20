/**
 * Web Search extension for pi.
 *
 * Registers two LLM-callable tools:
 *   - `web_search` : search the web and return titles + URLs + snippets
 *   - `web_fetch`  : fetch a URL and return its content as clean markdown
 *
 * Search backends (in order): Tavily / Brave when their API keys are set, then
 * official Exa hosted MCP, which works anonymously (optional EXA_API_KEY).
 * Fetch goes through Jina Reader with a raw-fetch fallback.
 *
 * Place this file in ~/.pi/agent/extensions/ for auto-discovery and hot-reload
 * via /reload.
 */

import {
  type ExtensionAPI,
  type KeybindingHints,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import { Container, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";

/** Number of output lines shown in the collapsed (default) tool view. */
const PREVIEW_LINES = 5;

/**
 * Width-aware, cached collapsed preview component for text tool results.
 * Mirrors the built-in bash tool's renderResult behavior: a one-line summary
 * plus a short preview, with the full output revealed only when the user
 * expands the row (ctrl+o / app.tools.expand).
 */
interface TextResultState {
  cachedWidth: number | undefined;
  cachedLines: string[] | undefined;
  cachedSkipped: number | undefined;
}

class TextResultComponent extends Container {
  state: TextResultState = {
    cachedWidth: undefined,
    cachedLines: undefined,
    cachedSkipped: undefined,
  };
}

function buildTextResult(
  component: TextResultComponent,
  output: string,
  summary: string,
  options: { expanded: boolean; isPartial: boolean },
  theme: Theme,
  keyHint?: KeybindingHints["keyHint"],
): void {
  const state = component.state;
  component.clear();

  if (options.isPartial) {
    component.addChild(new Text(theme.fg("warning", "Working..."), 0, 0));
    return;
  }

  component.addChild(new Text(theme.fg("muted", summary), 0, 0));

  if (!output) return;

  const styledLines = output.split("\n").map((l) => theme.fg("toolOutput", l));

  if (options.expanded) {
    component.addChild(new Text(`\n${styledLines.join("\n")}`, 0, 0));
    return;
  }

  // Collapsed: show the first PREVIEW_LINES lines (top of search/fetched
  // content is the most useful), then a hint to expand for the rest.
  component.addChild({
    render: (width: number) => {
      if (state.cachedLines === undefined || state.cachedWidth !== width) {
        const total = styledLines.length;
        state.cachedLines = styledLines
          .slice(0, PREVIEW_LINES)
          .map((l) => truncateToWidth(l, width, "..."));
        state.cachedSkipped = Math.max(total - PREVIEW_LINES, 0);
        state.cachedWidth = width;
      }
      const lines = ["", ...(state.cachedLines ?? [])];
      if (state.cachedSkipped && state.cachedSkipped > 0) {
        const hint =
          theme.fg("muted", `... (${state.cachedSkipped} more lines,`) +
          ` ${keyHint ? keyHint("app.tools.expand", "to expand") : "to expand"}${theme.fg("muted", ")")}`;
        lines.push(truncateToWidth(hint, width, "..."));
      }
      return lines;
    },
    invalidate: () => {
      state.cachedWidth = undefined;
      state.cachedLines = undefined;
      state.cachedSkipped = undefined;
    },
  });
}

/** Extract the text payload from a tool result. */
function resultText(result: {
  content: Array<{ type: string; text?: string }>;
}): string {
  const content = result.content[0];
  return content?.type === "text" && content.text ? content.text : "";
}

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

const EXA_MCP_URL = "https://mcp.exa.ai/mcp?tools=web_search_exa";
const MAX_OUTPUT_CHARS = 20_000;
const TRUNCATION_NOTE = "\n\n[truncated at 20k chars]";
const MAX_SNIPPET_CHARS = 600;

function abortError(signal: AbortSignal): Error {
  const reason = signal.reason;
  if (reason instanceof Error) return reason;
  const err = new Error(reason === undefined ? "Aborted" : String(reason));
  err.name = "AbortError";
  return err;
}

/** Tiny fetch wrapper with timeout + abort support. */
async function fetchText(
  url: string,
  opts: RequestInit & { timeoutMs?: number } = {},
  signal?: AbortSignal,
): Promise<{ status: number; text: string }> {
  if (signal?.aborted) throw abortError(signal);
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    if (signal?.aborted) throw abortError(signal);
    throw err;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", onAbort);
  }
}

/* --------------------------- Search backends --------------------------- */

interface JsonObject {
  [key: string]: unknown;
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exaRateLimitError(): Error {
  return new Error(
    "Exa search rate limited (anonymous usage is limited); retry later or set EXA_API_KEY / TAVILY_API_KEY / BRAVE_SEARCH_API_KEY.",
  );
}

function redactExaError(message: string): string {
  const key = process.env.EXA_API_KEY;
  const redacted = key ? message.replaceAll(key, "[redacted]") : message;
  return redacted.slice(0, 300);
}

function parseExaSse(text: string): unknown {
  let selected: JsonObject | undefined;
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line.startsWith("data:")) continue;
      let value = line.slice(5);
      if (value.startsWith(" ")) value = value.slice(1);
      dataLines.push(value);
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch (err) {
      throw new Error("Exa returned malformed SSE data", { cause: err });
    }
    if (!isObject(parsed)) throw new Error("Exa returned malformed SSE response");
    if (parsed.id === 1) selected = parsed;
  }
  if (!selected) {
    throw new Error("Exa returned missing JSON-RPC response (id 1) in SSE stream");
  }
  return selected;
}

function parseExaEnvelope(text: string): JsonObject {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) throw new Error("Exa returned an empty response");
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error("Exa returned malformed JSON response", { cause: err });
    }
    if (!isObject(parsed)) throw new Error("Exa returned malformed JSON-RPC response");
    return validateExaEnvelope(parsed);
  }
  return validateExaEnvelope(parseExaSse(trimmed));
}

function validateExaEnvelope(value: unknown): JsonObject {
  if (!isObject(value)) throw new Error("Exa returned malformed JSON-RPC response");
  if (value.error !== undefined && value.error !== null) return value;
  if (value.id !== 1) {
    throw new Error("Exa returned JSON-RPC response with missing id 1");
  }
  if (!isObject(value.result)) {
    throw new Error("Exa returned malformed JSON-RPC response (missing result)");
  }
  return value;
}

function isExplicitNoResults(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= 300 && /^(?:sorry,?\s+)?no\s+(?:search\s+)?results?\b/i.test(trimmed);
}

function parseHttpUrl(raw: string): { url: string; key: string } | undefined {
  const candidate = raw.trim();
  if (!candidate) return undefined;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return { url: candidate, key: parsed.href.replace(/\/$/, "") };
  } catch {
    return undefined;
  }
}

function parseExaRecords(text: string): Array<{ title: string; url: string; snippet: string }> {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const starts: number[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (/^Title:[ \t]*/.test(lines[i]) && /^URL:[ \t]*/.test(lines[i + 1])) {
      starts.push(i);
    }
  }
  const records: Array<{ title: string; url: string; snippet: string }> = [];
  for (let s = 0; s < starts.length; s++) {
    const start = starts[s];
    const limit = starts[s + 1] ?? lines.length;
    const title = lines[start].replace(/^Title:[ \t]*/, "").trim();
    const url = lines[start + 1].replace(/^URL:[ \t]*/, "").trim();
    let i = start + 2;
    let bodyStart = -1;
    let inlineBody = "";
    while (i < limit) {
      if (/^(Published|Author):[ \t]*/.test(lines[i])) {
        i++;
        continue;
      }
      const body = /^(Highlights|Text):[ \t]*(.*)$/.exec(lines[i]);
      if (body) {
        bodyStart = i;
        inlineBody = body[2];
      }
      break;
    }
    if (bodyStart < 0) continue;
    let bodyEnd = limit;
    while (bodyEnd > bodyStart + 1) {
      const last = lines[bodyEnd - 1].trim();
      if (last === "" || last === "---") bodyEnd--;
      else break;
    }
    records.push({
      title,
      url,
      snippet: [inlineBody, ...lines.slice(bodyStart + 1, bodyEnd)].join("\n"),
    });
  }
  return records;
}

function extractExaSearchResults(response: JsonObject, maxResults: number): SearchResult[] {
  const rpcError = response.error;
  if (rpcError !== undefined && rpcError !== null) {
    const message = isObject(rpcError) && typeof rpcError.message === "string" ? rpcError.message : "";
    if (/rate.?limit/i.test(message)) throw exaRateLimitError();
    const code = isObject(rpcError) && typeof rpcError.code === "number" ? ` (code ${rpcError.code})` : "";
    const detail = message ? `: ${redactExaError(message)}` : "";
    throw new Error(`Exa RPC error${code}${detail}`);
  }
  const result = response.result;
  if (!isObject(result)) throw new Error("Exa returned malformed MCP result");
  if (isObject(result._meta) && result._meta["ai.exa/rateLimited"] === true) {
    throw exaRateLimitError();
  }
  if (result.isError === true) {
    const texts = Array.isArray(result.content)
      ? result.content
          .filter((block): block is JsonObject => isObject(block) && block.type === "text" && typeof block.text === "string")
          .map((block) => String(block.text).replace(/\s+/g, " ").trim())
          .filter(Boolean)
      : [];
    const detail = texts.length ? `: ${redactExaError(texts.join(" | "))}` : "";
    throw new Error(`Exa MCP error${detail}`);
  }
  if (!Array.isArray(result.content)) {
    throw new Error("Exa returned malformed MCP result content");
  }

  const results: SearchResult[] = [];
  const seen = new Set<string>();
  let sawText = false;
  let sawRecords = false;
  let sawNoResults = false;
  for (const block of result.content) {
    if (!isObject(block) || block.type !== "text" || typeof block.text !== "string") continue;
    sawText = true;
    const text = block.text.replace(/\r\n?/g, "\n");
    if (!text.trim()) continue;
    const records = parseExaRecords(text);
    if (records.length === 0) {
      if (isExplicitNoResults(text)) {
        sawNoResults = true;
        continue;
      }
      throw new Error("Exa returned an unexpected/unparseable search response");
    }
    sawRecords = true;
    for (const record of records) {
      if (results.length >= maxResults) break;
      const parsedUrl = parseHttpUrl(record.url);
      if (!parsedUrl || seen.has(parsedUrl.key)) continue;
      seen.add(parsedUrl.key);
      results.push({
        title: record.title.replace(/\s+/g, " ").trim() || parsedUrl.url,
        url: parsedUrl.url,
        snippet: record.snippet.replace(/\s+/g, " ").trim().slice(0, MAX_SNIPPET_CHARS),
      });
    }
  }
  if (!sawText) throw new Error("Exa returned no text content blocks");
  if (!sawRecords && !sawNoResults) {
    throw new Error("Exa returned an unexpected/unparseable search response");
  }
  if (sawRecords && results.length === 0 && !sawNoResults) {
    throw new Error("Exa returned records without any valid http(s) URLs");
  }
  return results;
}

/** Official Exa hosted MCP — anonymous with optional EXA_API_KEY. */
async function searchExa(
  query: string,
  maxResults: number,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  const key = process.env.EXA_API_KEY;
  if (key) headers["x-api-key"] = key;
  const { status, text } = await fetchText(
    EXA_MCP_URL,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "web_search_exa",
          arguments: {
            query,
            numResults: maxResults,
            objective: query.slice(0, 4096),
          },
        },
      }),
      timeoutMs: 30_000,
    },
    signal,
  );
  if (status === 429) throw exaRateLimitError();
  if (status !== 200) throw new Error(`Exa returned HTTP ${status}`);
  return extractExaSearchResults(parseExaEnvelope(text), maxResults);
}

/** Tavily Search API — requires TAVILY_API_KEY. */
async function searchTavily(
  query: string,
  maxResults: number,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) throw new Error("TAVILY_API_KEY not set");
  const { status, text } = await fetchText(
    "https://api.tavily.com/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: key,
        query,
        max_results: maxResults,
        include_answer: false,
      }),
    },
    signal,
  );
  if (status !== 200) {
    throw new Error(`Tavily returned HTTP ${status}: ${text.slice(0, 200)}`);
  }
  const json = JSON.parse(text) as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };
  return (json.results ?? []).map((r) => ({
    title: r.title ?? r.url ?? "",
    url: r.url ?? "",
    snippet: r.content ?? "",
  }));
}

/** Brave Search API — requires BRAVE_SEARCH_API_KEY. */
async function searchBrave(
  query: string,
  maxResults: number,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) throw new Error("BRAVE_SEARCH_API_KEY not set");
  const { status, text } = await fetchText(
    `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(
      query,
    )}&count=${maxResults}`,
    {
      headers: {
        Accept: "application/json",
        "X-Subscription-Token": key,
      },
    },
    signal,
  );
  if (status !== 200) {
    throw new Error(`Brave returned HTTP ${status}: ${text.slice(0, 200)}`);
  }
  const json = JSON.parse(text) as {
    web?: {
      results?: Array<{
        title?: string;
        url?: string;
        description?: string;
      }>;
    };
  };
  return (json.web?.results ?? []).map((r) => ({
    title: r.title ?? r.url ?? "",
    url: r.url ?? "",
    snippet: r.description ?? "",
  }));
}

/** Try backends in order until one succeeds. */
async function search(
  query: string,
  maxResults: number,
  signal?: AbortSignal,
): Promise<{ backend: string; results: SearchResult[] }> {
  const backends: Array<[string, () => Promise<SearchResult[]>]> = [];
  if (process.env.TAVILY_API_KEY) {
    backends.push(["tavily", () => searchTavily(query, maxResults, signal)]);
  }
  if (process.env.BRAVE_SEARCH_API_KEY) {
    backends.push(["brave", () => searchBrave(query, maxResults, signal)]);
  }
  backends.push(["exa", () => searchExa(query, maxResults, signal)]);

  const failures: string[] = [];
  for (const [name, run] of backends) {
    if (signal?.aborted) throw abortError(signal);
    try {
      return { backend: name, results: await run() };
    } catch (err) {
      if (signal?.aborted) throw abortError(signal);
      failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  throw new Error(`all backends failed — ${failures.join(" | ")}`);
}

/* ---------------------------- Fetch backend ---------------------------- */

/** Fetch a URL as clean markdown via Jina Reader (free, no key). */
async function fetchAsMarkdown(
  targetUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const jinaUrl = `https://r.jina.ai/${targetUrl}`;
  try {
    const { status, text } = await fetchText(
      jinaUrl,
      {
        headers: {
          Accept: "text/markdown",
          "User-Agent": "pi-web-search-extension/1.0",
        },
        timeoutMs: 30_000,
      },
      signal,
    );
    if (status === 200 && text.trim().length > 0) {
      return text;
    }
  } catch (err) {
    if (signal?.aborted) throw abortError(signal);
  }
  const raw = await fetchText(targetUrl, { timeoutMs: 20_000 }, signal);
  if (raw.status >= 400) {
    throw new Error(`Fetch failed: HTTP ${raw.status}`);
  }
  return stripTags(raw.text).slice(0, 20_000);
}

/* ------------------------------ Utilities ------------------------------ */

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatSearchResults(results: SearchResult[], backend: string): string {
  if (results.length === 0) {
    return `No results (backend: ${backend}).`;
  }
  const lines = results.map((r, i) =>
    [
      `${i + 1}. ${r.title}`,
      `   ${r.url}`,
      r.snippet ? `   ${r.snippet}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );
  return `Results (backend: ${backend}):\n\n${lines.join("\n\n")}`;
}

function normalizeMaxResults(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 5;
  return Math.min(Math.max(Math.trunc(value), 1), 10);
}

function truncateSearchOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return text.slice(0, MAX_OUTPUT_CHARS - TRUNCATION_NOTE.length) + TRUNCATION_NOTE;
}

/* ------------------------------ Extension ------------------------------ */

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx) => {
    const backend = process.env.TAVILY_API_KEY
      ? "tavily"
      : process.env.BRAVE_SEARCH_API_KEY
        ? "brave"
        : "exa";
    ctx.ui.notify(`Web search loaded (backend: ${backend})`, "info");
  });

  pi.registerTool({
    name: "web_search",
    label: "Web Search",
    description:
      "Search the web and return ranked results (title, URL, snippet). " +
      "Use for current information, documentation, error messages, library " +
      "usage, or anything not already in the codebase. Returns up to N results.",
    promptSnippet: "Search the web for current info or docs.",
    promptGuidelines: [
      "Use web_search when you need current information, public docs, error " +
        "messages, or library/API usage that is not in the local codebase.",
      "Prefer web_search over guessing facts, versions, or API signatures " +
        "that may have changed.",
    ],
    parameters: Type.Object({
      query: Type.String({ description: "The search query." }),
      max_results: Type.Optional(
        Type.Number({
          description: "Max results to return (default 5, max 10).",
          minimum: 1,
          maximum: 10,
        }),
      ),
    }),
    renderCall(args, theme, _context) {
      let text = theme.fg("toolTitle", theme.bold("web_search"));
      const q = String(args?.query ?? "");
      if (q) text += " " + theme.fg("accent", q);
      return new Text(text, 0, 0);
    },
    renderResult(result, options, theme, context) {
      const component =
        (context.lastComponent as TextResultComponent | undefined) ??
        new TextResultComponent();
      const details = result.details as
        | { backend?: string; count?: number; query?: string }
        | undefined;
      const count = details?.count ?? 0;
      const isError = (result as { isError?: boolean }).isError;
      const summary = isError
        ? "search failed"
        : `${count} result${count === 1 ? "" : "s"}${details?.backend ? ` (${details.backend})` : ""}`;
      buildTextResult(component, resultText(result), summary, options, theme, context.keyHint);
      component.invalidate();
      return component;
    },
    async execute(_toolCallId, params, signal) {
      const query = params.query.trim();
      const max = normalizeMaxResults(params.max_results);
      if (!query) {
        return {
          content: [{ type: "text", text: "Error: empty query." }],
          isError: true,
          details: { query: params.query },
        };
      }
      try {
        const { backend, results } = await search(query, max, signal);
        return {
          content: [
            {
              type: "text",
              text: truncateSearchOutput(formatSearchResults(results, backend)),
            },
          ],
          details: { backend, count: results.length, query },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Web search failed: ${msg}` }],
          isError: true,
          details: { query },
        };
      }
    },
  });

  pi.registerTool({
    name: "web_fetch",
    label: "Web Fetch",
    description:
      "Fetch a single URL and return its content as clean markdown. " +
      "Use after web_search to read a specific result page, or to load any " +
      "public doc/article directly.",
    promptSnippet: "Fetch a URL as readable markdown.",
    promptGuidelines: [
      "Use web_fetch to read the full content of a URL found via web_search " +
        "or supplied by the user.",
    ],
    parameters: Type.Object({
      url: Type.String({ description: "The absolute URL to fetch." }),
    }),
    renderCall(args, theme, _context) {
      let text = theme.fg("toolTitle", theme.bold("web_fetch"));
      const u = String(args?.url ?? "");
      if (u) text += " " + theme.fg("accent", u);
      return new Text(text, 0, 0);
    },
    renderResult(result, options, theme, context) {
      const component =
        (context.lastComponent as TextResultComponent | undefined) ??
        new TextResultComponent();
      const details = result.details as
        | { url?: string; length?: number }
        | undefined;
      const len = details?.length ?? 0;
      const isError = (result as { isError?: boolean }).isError;
      const summary = isError
        ? "fetch failed"
        : `fetched ${len.toLocaleString()} chars`;
      buildTextResult(component, resultText(result), summary, options, theme, context.keyHint);
      component.invalidate();
      return component;
    },
    async execute(_toolCallId, params, signal) {
      const url = params.url.trim();
      if (!url || !/^https?:\/\//i.test(url)) {
        return {
          content: [
            { type: "text", text: "Error: provide an absolute http(s) URL." },
          ],
          isError: true,
          details: { url: params.url },
        };
      }
      try {
        const markdown = await fetchAsMarkdown(url, signal);
        const truncated = markdown.slice(0, 20_000);
        const note =
          markdown.length > 20_000 ? "\n\n[truncated at 20k chars]" : "";
        return {
          content: [
            { type: "text", text: `Fetched ${url}:\n\n${truncated}${note}` },
          ],
          details: { url, length: markdown.length },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: "text", text: `Web fetch failed: ${msg}` }],
          isError: true,
          details: { url },
        };
      }
    },
  });
}
