/**
 * Child usage reconstruction.
 *
 * A delegated child reports usage as loose JSON over RPC, but the parent
 * records it with `pi.appendUsage`, which needs a complete usage record. Cost
 * parts the child omits stay zero rather than being guessed: the footer sums
 * `cost.total`, while the split is only used for per-token accounting.
 */

export interface ChildUsagePayload {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	totalTokens?: number;
	cost?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		total?: number;
		totalFromProvider?: boolean;
	};
}

export interface ChildUsage {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	totalTokens: number;
	cost: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		total: number;
		totalFromProvider?: boolean;
	};
}

export function childUsage(u: ChildUsagePayload): ChildUsage {
	const input = u.input ?? 0;
	const output = u.output ?? 0;
	const cacheRead = u.cacheRead ?? 0;
	const cacheWrite = u.cacheWrite ?? 0;
	const cost = u.cost ?? {};
	return {
		input,
		output,
		cacheRead,
		cacheWrite,
		totalTokens: u.totalTokens ?? input + output + cacheRead + cacheWrite,
		cost: {
			input: cost.input ?? 0,
			output: cost.output ?? 0,
			cacheRead: cost.cacheRead ?? 0,
			cacheWrite: cost.cacheWrite ?? 0,
			total: cost.total ?? 0,
			...(cost.totalFromProvider === undefined ? {} : { totalFromProvider: cost.totalFromProvider }),
		},
	};
}
