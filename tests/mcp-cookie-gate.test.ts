import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveHookKey } from "../extensions/mcp-cookie-gate.ts";

const HOOKS: Record<string, string> = {
	"grafana-prod-local": "/hooks/grafana-cookies.sh",
	"redash-": "/hooks/redash-cookies.sh",
	"snowflake-": "/hooks/snowflake-token.sh",
};

test("a prefix hook does not gate the OAuth sibling of a cookie-jar server", () => {
	assert.equal(resolveHookKey("grafana-prod", HOOKS), undefined);
});

test("the legacy stdio wrapper still resolves through its exact name", () => {
	assert.equal(resolveHookKey("grafana-prod-local", HOOKS), "grafana-prod-local");
});

test("any environment of a prefix brand resolves to the prefix hook", () => {
	assert.equal(resolveHookKey("redash-prod", HOOKS), "redash-");
	assert.equal(resolveHookKey("redash-test", HOOKS), "redash-");
	assert.equal(resolveHookKey("snowflake-prod", HOOKS), "snowflake-");
});

test("an ungated server resolves to nothing", () => {
	assert.equal(resolveHookKey("linear", HOOKS), undefined);
	assert.equal(resolveHookKey("figma-desktop", HOOKS), undefined);
});
