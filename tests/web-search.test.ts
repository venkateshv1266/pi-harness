import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

interface ToolResult {
	content: Array<{ type: string; text?: string }>;
	isError?: boolean;
	details?: Record<string, unknown>;
}

interface RegisteredTool {
	name: string;
	execute(
		toolCallId: string,
		params: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<ToolResult>;
}

interface CapturedExtension {
	tools: Map<string, RegisteredTool>;
	sessionStart: ((event: unknown, ctx: { ui: { notify(message: string, level: string): void } }) => unknown) | undefined;
}

const tuiStub = `data:text/javascript,${encodeURIComponent(`
export class Container {
  constructor() { this.children = []; }
  addChild(child) { this.children.push(child); }
  clear() { this.children = []; }
}
export class Text {
  constructor(text, x, y) { this.text = text; this.x = x; this.y = y; }
}
export function truncateToWidth(text, width) { return String(text).slice(0, width); }
`)}`;

const typeboxStub = `data:text/javascript,${encodeURIComponent(`
export const Type = {
  Object: (properties) => ({ type: "object", properties }),
  String: (options) => ({ type: "string", ...options }),
  Number: (options) => ({ type: "number", ...options }),
  Optional: (schema) => schema,
};
`)}`;

async function loadExtension(): Promise<CapturedExtension> {
	const hooks = registerHooks({
		resolve(specifier, context, nextResolve) {
			if (specifier === "@earendil-works/pi-tui") {
				return { url: tuiStub, shortCircuit: true };
			}
			if (specifier === "typebox") {
				return { url: typeboxStub, shortCircuit: true };
			}
			return nextResolve(specifier, context);
		},
	});
	try {
		const mod = await import("../extensions/web-search.ts");
		const tools = new Map<string, RegisteredTool>();
		const handlers: Record<string, Array<(...args: unknown[]) => unknown>> = {};
		const fakePi = {
			on(event: string, handler: (...args: unknown[]) => unknown) {
				(handlers[event] ??= []).push(handler);
			},
			registerTool(definition: unknown) {
				const tool = definition as RegisteredTool;
				tools.set(tool.name, tool);
			},
		};
		(mod.default as (pi: unknown) => void)(fakePi);
		return {
			tools,
			sessionStart: handlers.session_start?.[0] as CapturedExtension["sessionStart"],
		};
	} finally {
		hooks.deregister();
	}
}

const extension = await loadExtension();
const searchTool = extension.tools.get("web_search");
const fetchTool = extension.tools.get("web_fetch");
assert.ok(searchTool, "web_search tool registered");
assert.ok(fetchTool, "web_fetch tool registered");

const ENV_KEYS = ["TAVILY_API_KEY", "BRAVE_SEARCH_API_KEY", "EXA_API_KEY"] as const;
type EnvKey = (typeof ENV_KEYS)[number];
type EnvOverrides = Partial<Record<EnvKey, string>>;

interface FetchCall {
	url: string;
	init?: RequestInit;
}

type FetchHandler = (
	url: string,
	init?: RequestInit,
	index?: number,
) => Response | Promise<Response>;

interface ExaRequestBody {
	jsonrpc?: string;
	id?: number;
	method?: string;
	params?: {
		name?: string;
		arguments?: {
			query?: string;
			numResults?: number;
			objective?: string;
		};
	};
}

async function withWebEnv(
	env: EnvOverrides,
	handler: FetchHandler,
	fn: (calls: FetchCall[]) => Promise<void>,
): Promise<void> {
	const savedEnv = new Map<EnvKey, string | undefined>();
	for (const key of ENV_KEYS) {
		savedEnv.set(key, process.env[key]);
		delete process.env[key];
	}
	for (const [key, value] of Object.entries(env)) {
		process.env[key as EnvKey] = value;
	}
	const savedFetch = globalThis.fetch;
	const calls: FetchCall[] = [];
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		calls.push({ url, init });
		return handler(url, init, calls.length - 1);
	}) as typeof fetch;
	try {
		await fn(calls);
	} finally {
		globalThis.fetch = savedFetch;
		for (const [key, value] of savedEnv) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

function textResponse(body: string, status = 200, contentType = "text/plain"): Response {
	return new Response(body, { status, headers: { "Content-Type": contentType } });
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function rpcResult(content: unknown[], extra: Record<string, unknown> = {}) {
	return { jsonrpc: "2.0", id: 1, result: { content, ...extra } };
}

function textBlock(text: string) {
	return { type: "text", text };
}

function sseResponse(payload: unknown): Response {
	return textResponse(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, 200, "text/event-stream");
}

function exaRecords(records: Array<{ title: string; url: string; snippet: string; label?: string; meta?: string[] }>): string {
	return records
		.map((record) =>
			[
				`Title: ${record.title}`,
				`URL: ${record.url}`,
				...(record.meta ?? []),
				`${record.label ?? "Highlights"}:`,
				record.snippet,
			].join("\n"),
		)
		.join("\n\n---\n\n");
}

function headerValue(name: string, init?: RequestInit): string | undefined {
	const headers = init?.headers;
	if (!headers) return undefined;
	const lower = name.toLowerCase();
	if (headers instanceof Headers) return headers.get(name) ?? undefined;
	if (Array.isArray(headers)) {
		return headers.find(([key]) => key.toLowerCase() === lower)?.[1];
	}
	return Object.entries(headers as Record<string, string>).find(
		([key]) => key.toLowerCase() === lower,
	)?.[1];
}

function jsonBody(init?: RequestInit): ExaRequestBody {
	return JSON.parse(String(init?.body ?? "")) as ExaRequestBody;
}

function resultText(result: ToolResult): string {
	return result.content.map((block) => block.text ?? "").join("");
}

function pendingUntilAbort(signal?: AbortSignal): Promise<Response> {
	return new Promise((_resolve, reject) => {
		const abort = () => reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
		if (!signal) return;
		if (signal.aborted) abort();
		else signal.addEventListener("abort", abort, { once: true });
	});
}

function assertToolError(result: ToolResult, pattern?: RegExp): void {
	assert.equal(result.isError, true);
	const text = resultText(result);
	assert.match(text, /^Web search failed:/);
	assert.doesNotMatch(text, /No results/);
	if (pattern) assert.match(text, pattern);
}

test("session_start reports exa instead of DuckDuckGo", async () => {
	await withWebEnv({}, () => textResponse("unused"), async () => {
		assert.ok(extension.sessionStart);
		const messages: string[] = [];
		await extension.sessionStart(
			{},
			{ ui: { notify: (message: string) => messages.push(message) } },
		);
		assert.equal(messages.length, 1);
		assert.match(messages[0], /backend: exa/);
		assert.doesNotMatch(messages[0], /duckduckgo/i);
	});
});

test("keyless Exa search succeeds over SSE and clamps max results", async () => {
	const records = exaRecords([
		{
			title: "Alpha Result",
			url: "https://example.com/alpha",
			meta: ["Published: 2026-01-01T00:00:00.000Z", "Author: Ada"],
			snippet: "Alpha   snippet\nwith breaks",
		},
		{ title: "Beta Result", url: "https://example.com/beta", label: "Text", snippet: "Beta text snippet" },
		{ title: "Gamma Result", url: "https://example.com/gamma", snippet: "Gamma snippet" },
	]) + "\n\n---";

	await withWebEnv(
		{},
		(url) => {
			assert.equal(url, "https://mcp.exa.ai/mcp?tools=web_search_exa");
			return sseResponse(rpcResult([textBlock(records)]));
		},
		async (calls) => {
			const result = await searchTool.execute("call-1", { query: "alpha query", max_results: 99 });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 1);
			assert.equal(calls[0].init?.method, "POST");
			assert.equal(headerValue("Content-Type", calls[0].init), "application/json");
			const accept = headerValue("Accept", calls[0].init) ?? "";
			assert.match(accept, /application\/json/);
			assert.match(accept, /text\/event-stream/);
			assert.equal(headerValue("x-api-key", calls[0].init), undefined);
			assert.equal(headerValue("authorization", calls[0].init), undefined);

			const body = jsonBody(calls[0].init);
			assert.equal(body.jsonrpc, "2.0");
			assert.equal(body.id, 1);
			assert.equal(body.method, "tools/call");
			assert.equal(body.params?.name, "web_search_exa");
			assert.equal(body.params?.arguments?.query, "alpha query");
			assert.equal(body.params?.arguments?.objective, "alpha query");
			assert.equal(body.params?.arguments?.numResults, 10);

			assert.equal(result.details?.backend, "exa");
			assert.equal(result.details?.count, 3);
			const text = resultText(result);
			assert.match(text, /Results \(backend: exa\):/);
			assert.match(text, /1\. Alpha Result/);
			assert.match(text, /Alpha snippet with breaks/);
			assert.match(text, /2\. Beta Result/);
			assert.match(text, /3\. Gamma Result/);
			assert.ok(text.indexOf("Alpha Result") < text.indexOf("Beta Result"));
			assert.ok(text.indexOf("Beta Result") < text.indexOf("Gamma Result"));

			const longQuery = `alpha ${"q".repeat(4200)}`;
			const limited = await searchTool.execute("call-2", {
				query: longQuery,
				max_results: 2,
			});
			assert.equal(limited.details?.count, 2);
			const secondBody = jsonBody(calls[1].init);
			assert.equal(secondBody.params?.arguments?.query, longQuery);
			assert.equal(secondBody.params?.arguments?.objective, longQuery.slice(0, 4096));
			assert.equal(secondBody.params?.arguments?.numResults, 2);
			const limitedText = resultText(limited);
			assert.match(limitedText, /Alpha Result/);
			assert.match(limitedText, /Beta Result/);
			assert.doesNotMatch(limitedText, /Gamma Result/);
		},
	);
});

test("decodes ordinary JSON with multiple text blocks, Text/Highlights, and CRLF", async () => {
	const payload = rpcResult([
		textBlock(
			"Title: JSON One\r\nURL: https://example.com/json-one\r\nPublished: N/A\r\nHighlights:\r\nLine 1\r\nLine 2",
		),
		textBlock("Title: JSON Two\r\nURL: https://example.com/json-two\r\nText:\r\nSecond   block\ttext"),
	]);
	await withWebEnv(
		{},
		() => jsonResponse(payload),
		async () => {
			const result = await searchTool.execute("call", { query: "json" });
			assert.notEqual(result.isError, true);
			assert.equal(result.details?.count, 2);
			const text = resultText(result);
			assert.match(text, /1\. JSON One/);
			assert.match(text, /Line 1 Line 2/);
			assert.match(text, /2\. JSON Two/);
			assert.match(text, /Second block text/);
			assert.ok(text.indexOf("JSON One") < text.indexOf("JSON Two"));
		},
	);
});

test("decodes CRLF SSE with multiline data, notifications, comments, and [DONE]", async () => {
	const recordText =
		"Title: SSE Result\nURL: https://example.com/sse\nHighlights:\nSSE snippet";
	const sse = [
		": keepalive",
		"",
		"event: message",
		'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}',
		"",
		"event: message",
		'data: {"jsonrpc":"2.0","id":1,',
		`data: "result":{"content":[{"type":"text","text":${JSON.stringify(recordText)}}]}}`,
		"",
		"data: [DONE]",
		"",
		"",
	].join("\r\n");
	await withWebEnv(
		{},
		() => textResponse(sse, 200, "text/event-stream"),
		async () => {
			const result = await searchTool.execute("call", { query: "sse" });
			assert.notEqual(result.isError, true);
			assert.equal(result.details?.count, 1);
			assert.match(resultText(result), /SSE Result/);
			assert.match(resultText(result), /https:\/\/example\.com\/sse/);
			assert.match(resultText(result), /SSE snippet/);
		},
	);
});

test("sends optional EXA_API_KEY only in the x-api-key header", async () => {
	const key = "exa-secret-key-123";
	const recordText = exaRecords([
		{ title: "Keyed Result", url: "https://example.com/keyed", snippet: "Keyed snippet" },
	]);
	await withWebEnv(
		{ EXA_API_KEY: key },
		() => sseResponse(rpcResult([textBlock(recordText)])),
		async (calls) => {
			const result = await searchTool.execute("call", { query: "keyed" });
			assert.notEqual(result.isError, true);
			assert.equal(headerValue("x-api-key", calls[0].init), key);
			assert.ok(!calls[0].url.includes(key));
			assert.ok(!String(calls[0].init?.body ?? "").includes(key));
			assert.ok(!resultText(result).includes(key));
			assert.ok(!JSON.stringify(result.details ?? {}).includes(key));
			assert.match(resultText(result), /Keyed Result/);
		},
	);
});

test("tries Tavily then Brave then Exa when configured backends fail", async () => {
	const recordText = exaRecords([
		{ title: "Fallback Result", url: "https://example.com/fallback", snippet: "Fallback snippet" },
	]);
	await withWebEnv(
		{ TAVILY_API_KEY: "tavily-key", BRAVE_SEARCH_API_KEY: "brave-key" },
		(url) => {
			if (url.includes("api.tavily.com")) return textResponse("down", 503);
			if (url.includes("api.search.brave.com")) return textResponse("down", 502);
			if (url.startsWith("https://mcp.exa.ai/mcp?")) {
				return sseResponse(rpcResult([textBlock(recordText)]));
			}
			throw new Error(`unexpected fetch ${url}`);
		},
		async (calls) => {
			const result = await searchTool.execute("call", { query: "fallback" });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 3);
			assert.match(calls[0].url, /^https:\/\/api\.tavily\.com\/search$/);
			assert.match(calls[1].url, /^https:\/\/api\.search\.brave\.com\/res\/v1\/web\/search/);
			assert.equal(calls[2].url, "https://mcp.exa.ai/mcp?tools=web_search_exa");
			assert.equal(result.details?.backend, "exa");
			assert.match(resultText(result), /Fallback Result/);
		},
	);
});

test("configured Tavily and Brave keys take priority over Exa", async () => {
	await withWebEnv(
		{ TAVILY_API_KEY: "tavily-key", BRAVE_SEARCH_API_KEY: "brave-key" },
		(url) => {
			if (url.includes("api.tavily.com")) {
				return jsonResponse({
					results: [{ title: "Tavily Hit", url: "https://example.com/tavily", content: "Tavily snippet" }],
				});
			}
			throw new Error(`unexpected fallback fetch ${url}`);
		},
		async (calls) => {
			const result = await searchTool.execute("call", { query: "priority" });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 1);
			assert.equal(result.details?.backend, "tavily");
			assert.match(resultText(result), /Tavily Hit/);
		},
	);

	await withWebEnv(
		{ BRAVE_SEARCH_API_KEY: "brave-key" },
		(url) => {
			if (url.includes("api.search.brave.com")) {
				return jsonResponse({
					web: {
						results: [
							{ title: "Brave Hit", url: "https://example.com/brave", description: "Brave snippet" },
						],
					},
				});
			}
			throw new Error(`unexpected fallback fetch ${url}`);
		},
		async (calls) => {
			const result = await searchTool.execute("call", { query: "priority" });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 1);
			assert.equal(result.details?.backend, "brave");
			assert.match(resultText(result), /Brave Hit/);
		},
	);
});

test("surfaces Exa HTTP 429 and HTTP 200 rate-limit metadata as rate-limit errors", async () => {
	await withWebEnv(
		{},
		() => textResponse("raw upstream secret body", 429),
		async () => {
			const result = await searchTool.execute("call", { query: "limited" });
			assertToolError(result, /rate limit/i);
			assert.match(resultText(result), /retry later/i);
			assert.match(resultText(result), /EXA_API_KEY/);
			assert.doesNotMatch(resultText(result), /raw upstream secret body/);
		},
	);

	await withWebEnv(
		{ EXA_API_KEY: "secret-rate-key" },
		() =>
			jsonResponse({
				jsonrpc: "2.0",
				id: 1,
				result: {
					content: [
						textBlock(
							exaRecords([{ title: "Hidden", url: "https://example.com/hidden", snippet: "hidden" }]),
						),
					],
					_meta: { "ai.exa/rateLimited": true },
				},
			}),
		async () => {
			const result = await searchTool.execute("call", { query: "limited" });
			assertToolError(result, /rate limit/i);
			assert.match(resultText(result), /retry later/i);
			assert.doesNotMatch(resultText(result), /Hidden/);
			assert.doesNotMatch(resultText(result), /secret-rate-key/);
		},
	);
});

test("surfaces RPC errors, MCP isError, malformed responses, and unparseable prose as errors", async () => {
	await withWebEnv(
		{},
		() =>
			jsonResponse({
				jsonrpc: "2.0",
				id: 1,
				error: { code: -32000, message: "RPC exploded" },
			}),
		async () => {
			const result = await searchTool.execute("call", { query: "rpc" });
			assertToolError(result, /RPC error/);
			assert.match(resultText(result), /RPC exploded/);
		},
	);

	await withWebEnv(
		{},
		() =>
			jsonResponse({
				jsonrpc: "2.0",
				id: 1,
				result: { isError: true, content: [textBlock("MCP says nope")] },
			}),
		async () => {
			const result = await searchTool.execute("call", { query: "mcp" });
			assertToolError(result, /MCP error/);
			assert.match(resultText(result), /MCP says nope/);
		},
	);

	await withWebEnv(
		{},
		() => textResponse("not json at all", 200, "text/plain"),
		async () => {
			const result = await searchTool.execute("call", { query: "bad" });
			assertToolError(result, /malformed|missing|unexpected/i);
		},
	);

	await withWebEnv(
		{},
		() =>
			textResponse(
				'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n',
				200,
				"text/event-stream",
			),
		async () => {
			const result = await searchTool.execute("call", { query: "bad" });
			assertToolError(result, /missing|malformed/i);
		},
	);

	await withWebEnv(
		{},
		() => sseResponse(rpcResult([textBlock("Some unrelated prose without records.")])),
		async () => {
			const result = await searchTool.execute("call", { query: "prose" });
			assertToolError(result, /unexpected|unparseable|malformed/i);
		},
	);

	await withWebEnv(
		{},
		() =>
			sseResponse(
				rpcResult([
					textBlock(
						exaRecords([
							{ title: "Bad Url One", url: "ftp://example.com/one", snippet: "one" },
							{ title: "Bad Url Two", url: "not a url", snippet: "two" },
						]),
					),
				]),
			),
		async () => {
			const result = await searchTool.execute("call", { query: "badurls" });
			assertToolError(result, /valid http\(s\) URLs/);
		},
	);
});

test("validates and deduplicates URLs, normalizes snippets, and honors max_results", async () => {
	const recordText = exaRecords([
		{ title: "Bad Scheme", url: "javascript:alert(1)", snippet: "bad" },
		{ title: "No Scheme", url: "example.com/missing", snippet: "bad" },
		{ title: "Good One", url: "https://example.com/good-one", snippet: "  good \t one\n  snippet  " },
		{ title: "Duplicate One", url: "https://example.com/good-one/", snippet: "duplicate" },
		{ title: "Good Two", url: "https://example.com/good-two", snippet: Array(200).fill("word").join(" ") },
	]);
	await withWebEnv(
		{},
		() => sseResponse(rpcResult([textBlock(recordText)])),
		async () => {
			const result = await searchTool.execute("call", { query: "urls", max_results: 5 });
			assert.notEqual(result.isError, true);
			assert.equal(result.details?.count, 2);
			const text = resultText(result);
			assert.match(text, /1\. Good One/);
			assert.match(text, /https:\/\/example\.com\/good-one/);
			assert.match(text, /good one snippet/);
			assert.match(text, /2\. Good Two/);
			assert.doesNotMatch(text, /Bad Scheme|No Scheme|Duplicate One/);
			const snippetLine = text.split("\n").find((line) => line.trim().startsWith("word word"));
			assert.ok(snippetLine);
			const trimmedSnippet = snippetLine.trim();
			assert.ok(trimmedSnippet.length <= 600);
			assert.doesNotMatch(trimmedSnippet, /\s{2,}/);

			const limited = await searchTool.execute("call", { query: "urls", max_results: 1 });
			assert.equal(limited.details?.count, 1);
			assert.match(resultText(limited), /Good One/);
			assert.doesNotMatch(resultText(limited), /Good Two/);
		},
	);
});

test("recognizes explicit no-results as genuine zero results", async () => {
	await withWebEnv(
		{},
		() =>
			sseResponse(
				rpcResult([
					textBlock("No search results found. Please try a different query."),
				]),
			),
		async () => {
			const result = await searchTool.execute("call", { query: "nothing" });
			assert.notEqual(result.isError, true);
			assert.equal(result.details?.backend, "exa");
			assert.equal(result.details?.count, 0);
			assert.equal(resultText(result), "No results (backend: exa).");
		},
	);
});

test("normalizes max_results bounds and non-finite values", async () => {
	const recordText = exaRecords([
		{ title: "One", url: "https://example.com/one", snippet: "one" },
	]);
	await withWebEnv(
		{},
		() => sseResponse(rpcResult([textBlock(recordText)])),
		async (calls) => {
			const values = [Number.NaN, 3.9, -5, 99, undefined] as const;
			const expected = [5, 3, 1, 10, 5];
			for (let i = 0; i < values.length; i++) {
				const params: Record<string, unknown> = { query: "normalize" };
				if (values[i] !== undefined) params.max_results = values[i];
				await searchTool.execute(`call-${i}`, params);
				assert.equal(jsonBody(calls[i].init).params?.arguments?.numResults, expected[i]);
			}
		},
	);
});

test("pre-aborted search makes no requests", async () => {
	await withWebEnv(
		{ TAVILY_API_KEY: "tavily-key", BRAVE_SEARCH_API_KEY: "brave-key" },
		() => {
			throw new Error("should not fetch");
		},
		async (calls) => {
			const controller = new AbortController();
			controller.abort(new Error("already cancelled"));
			const result = await searchTool.execute("call", { query: "abort" }, controller.signal);
			assert.equal(calls.length, 0);
			assertToolError(result, /already cancelled/);
		},
	);
});

test("mid-flight caller cancellation stops search fallback and extra requests", async () => {
	let markStarted!: () => void;
	const started = new Promise<void>((resolve) => {
		markStarted = resolve;
	});
	await withWebEnv(
		{ TAVILY_API_KEY: "tavily-key", BRAVE_SEARCH_API_KEY: "brave-key" },
		(_url, init) => {
			markStarted();
			return pendingUntilAbort(init?.signal ?? undefined);
		},
		async (calls) => {
			const controller = new AbortController();
			const pending = searchTool.execute("call", { query: "cancel" }, controller.signal);
			await started;
			controller.abort(new Error("caller cancelled search"));
			const result = await pending;
			assert.equal(calls.length, 1);
			assert.match(calls[0].url, /^https:\/\/api\.tavily\.com\/search$/);
			assertToolError(result, /caller cancelled search/);
		},
	);
});

test("web_fetch success uses Jina markdown", async () => {
	await withWebEnv(
		{},
		() => textResponse("# Markdown content", 200, "text/markdown"),
		async (calls) => {
			const result = await fetchTool.execute("call", { url: "https://example.com/doc" });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 1);
			assert.equal(calls[0].url, "https://r.jina.ai/https://example.com/doc");
			assert.match(resultText(result), /Fetched https:\/\/example\.com\/doc:\n\n# Markdown content/);
			assert.equal(result.details?.length, "# Markdown content".length);
		},
	);
});

test("web_fetch falls back to raw fetch on Jina HTTP and transport failures", async () => {
	await withWebEnv(
		{},
		(url) => {
			if (url.startsWith("https://r.jina.ai/")) return textResponse("jina unavailable", 500);
			return textResponse(
				"<html><body>Hello <b>world</b><script>evil()</script></body></html>",
				200,
				"text/html",
			);
		},
		async (calls) => {
			const result = await fetchTool.execute("call", { url: "https://example.com/page" });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 2);
			assert.equal(calls[0].url, "https://r.jina.ai/https://example.com/page");
			assert.equal(calls[1].url, "https://example.com/page");
			const text = resultText(result);
			assert.match(text, /Hello world/);
			assert.doesNotMatch(text, /evil/);
		},
	);

	await withWebEnv(
		{},
		(url) => {
			if (url.startsWith("https://r.jina.ai/")) throw new Error("connect ECONNREFUSED");
			return textResponse("plain raw content", 200, "text/plain");
		},
		async (calls) => {
			const result = await fetchTool.execute("call", { url: "https://example.com/raw" });
			assert.notEqual(result.isError, true);
			assert.equal(calls.length, 2);
			assert.match(resultText(result), /plain raw content/);
		},
	);
});

test("web_fetch cancellation does not trigger raw fallback", async () => {
	let markStarted!: () => void;
	const started = new Promise<void>((resolve) => {
		markStarted = resolve;
	});
	await withWebEnv(
		{},
		(_url, init) => {
			markStarted();
			return pendingUntilAbort(init?.signal ?? undefined);
		},
		async (calls) => {
			const controller = new AbortController();
			const pending = fetchTool.execute(
				"call",
				{ url: "https://example.com/cancelled" },
				controller.signal,
			);
			await started;
			controller.abort(new Error("caller cancelled fetch"));
			const result = await pending;
			assert.equal(calls.length, 1);
			assert.equal(calls[0].url, "https://r.jina.ai/https://example.com/cancelled");
			assert.equal(result.isError, true);
			assert.match(resultText(result), /caller cancelled fetch/);
		},
	);

	await withWebEnv(
		{},
		() => {
			throw new Error("should not fetch");
		},
		async (calls) => {
			const controller = new AbortController();
			controller.abort(new Error("pre-aborted fetch"));
			const result = await fetchTool.execute(
				"call",
				{ url: "https://example.com/pre" },
				controller.signal,
			);
			assert.equal(calls.length, 0);
			assert.equal(result.isError, true);
			assert.match(resultText(result), /pre-aborted fetch/);
		},
	);
});

test("empty query is rejected without fetching", async () => {
	await withWebEnv(
		{},
		() => {
			throw new Error("should not fetch");
		},
		async (calls) => {
			const result = await searchTool.execute("call", { query: "   " });
			assert.equal(calls.length, 0);
			assert.equal(result.isError, true);
			assert.equal(resultText(result), "Error: empty query.");
		},
	);
});

test("search output is bounded to 20k chars with a truncation note", async () => {
	const records = Array.from({ length: 10 }, (_, index) => ({
		title: `Title ${index} ${"T".repeat(3000)}`,
		url: `https://example.com/${index}/${"u".repeat(3000)}`,
		snippet: "s".repeat(800),
	}));
	await withWebEnv(
		{},
		() => sseResponse(rpcResult([textBlock(exaRecords(records))])),
		async () => {
			const result = await searchTool.execute("call", { query: "big", max_results: 10 });
			assert.notEqual(result.isError, true);
			assert.equal(result.details?.count, 10);
			const text = resultText(result);
			assert.ok(text.includes("[truncated at 20k chars]"));
			assert.ok(text.length <= 20_000);
		},
	);
});
