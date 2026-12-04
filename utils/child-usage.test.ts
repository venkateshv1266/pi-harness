/**
 * Child-usage tests: a cache-heavy child costs almost nothing in input tokens,
 * so the reported cost split must survive; omitted parts must default to zero
 * instead of being invented.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { childUsage } from "./child-usage.ts";

test("keeps the child's reported cost split", () => {
	const usage = childUsage({
		input: 3,
		output: 66,
		cacheRead: 0,
		cacheWrite: 9680,
		totalTokens: 9749,
		cost: { input: 3e-7, output: 0.000033, cacheRead: 0, cacheWrite: 0.00121, total: 0.0012433 },
	});
	assert.equal(usage.totalTokens, 9749);
	assert.equal(usage.cost.cacheWrite, 0.00121);
	assert.equal(usage.cost.total, 0.0012433);
});

test("defaults omitted cost parts to zero and derives totalTokens", () => {
	const usage = childUsage({ input: 10, output: 5 });
	assert.equal(usage.cacheRead, 0);
	assert.equal(usage.totalTokens, 15);
	assert.deepEqual(usage.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
});

test("preserves the provider-reported cost flag only when the child sets it", () => {
	assert.equal(childUsage({ cost: { total: 1, totalFromProvider: true } }).cost.totalFromProvider, true);
	assert.equal("totalFromProvider" in childUsage({ cost: { total: 1 } }).cost, false);
});
