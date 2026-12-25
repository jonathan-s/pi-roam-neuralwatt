// Neuralwatt's SSE comments (energy, billed cost, MCR session) and OpenAI-compatible usage chunks read off a tee of the
// chat completions response body: the OpenAI SDK drops every `:` comment line, so the request's energy and billed cost
// would be lost. The tee hands one branch to the SDK untouched and reads the other line by line after the stream ends.

import type { JsonValue } from "@earendil-works/pi-roam/v1";

/** Joules in one watt-hour. */
export const JOULES_PER_WH = 3600;

/** One streamed request's energy, billed cost, tokens and grid, as the stream reported them (energy in Wh). */
export type TurnEnergy = {
	/** The `: energy` payloads' `energy_joules` converted to Wh (1 Wh = 3600 J), summed. */
	readonly energyWh: number;
	/** Their `carbon_g_co2eq`, summed. */
	readonly carbonGCo2eq: number;
	/** The `: cost` payloads' `request_cost_usd` (billed, energy-derived), summed. */
	readonly costUsd: number;
	/** Their `cache_savings_usd`, summed. */
	readonly cacheSavingsUsd: number;
	/** The usage chunks' `prompt_tokens`, summed. */
	readonly promptTokens: number;
	/** Their cached input (`prompt_tokens_details.cached_tokens`, or `cached_tokens`, or `cache_read_input_tokens`), summed. */
	readonly cachedTokens: number;
	/** Their `completion_tokens`, summed. */
	readonly completionTokens: number;
	/** The last `: energy` payload's `grid_id` (`""`: none). */
	readonly gridId: string;
	/** Its grid carbon intensity in g CO2/kWh (`0`: none reported). */
	readonly gridIntensityGco2PerKwh: number;
	/** The request's model id (`""`: not given). */
	readonly model: string;
	/** The last `: energy` payload, verbatim (`null`: none). */
	readonly energy: JsonValue | null;
	/** The last `: cost` payload, verbatim (`null`: none). */
	readonly cost: JsonValue | null;
	/** The last `: mcr-session` payload, verbatim (`null`: none). */
	readonly mcrSession: JsonValue | null;
};

/** No energy reported yet (a stream that ended before its comments, or one that failed). */
export const NO_ENERGY: TurnEnergy = {
	energyWh: 0,
	carbonGCo2eq: 0,
	costUsd: 0,
	cacheSavingsUsd: 0,
	promptTokens: 0,
	cachedTokens: 0,
	completionTokens: 0,
	gridId: "",
	gridIntensityGco2PerKwh: 0,
	model: "",
	energy: null,
	cost: null,
	mcrSession: null,
};

/** A number off a parsed JSON object, `undefined` for anything else. */
function numberOf(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** A JSON object off a parsed value, `undefined` for anything else (arrays, null, primitives). */
function objectOf(value: unknown): { readonly [key: string]: unknown } | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as { readonly [key: string]: unknown })
		: undefined;
}

/** A non-empty string, `undefined` for anything else. */
function stringOf(value: unknown): string | undefined {
	return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * What `line` (one SSE line) reports, added to `into`; lines that are neither a Neuralwatt comment nor a JSON data
 * chunk leave it as it is.
 */
function applyLine(into: Mutable<TurnEnergy>, line: string): void {
	const trimmed = line.trim();
	if (trimmed.startsWith(": energy ")) {
		try {
			const fields = objectOf(JSON.parse(trimmed.slice(9)));
			if (fields === undefined) return;
			into.energyWh += (numberOf(fields.energy_joules) ?? 0) / JOULES_PER_WH;
			into.carbonGCo2eq += numberOf(fields.carbon_g_co2eq) ?? 0;
			const gridId = stringOf(fields.grid_id);
			if (gridId !== undefined) into.gridId = gridId;
			const intensity =
				numberOf(fields.grid_carbon_intensity_gco2perkwhr) ?? numberOf(fields.grid_carbon_intensity_gco2_per_kwh);
			if (intensity !== undefined && intensity > 0) into.gridIntensityGco2PerKwh = intensity;
			into.energy = fields as JsonValue;
		} catch {
			// A malformed comment: nothing to record.
		}
	} else if (trimmed.startsWith(": cost ")) {
		try {
			const fields = objectOf(JSON.parse(trimmed.slice(7)));
			if (fields === undefined) return;
			into.costUsd += numberOf(fields.request_cost_usd) ?? 0;
			into.cacheSavingsUsd += numberOf(fields.cache_savings_usd) ?? 0;
			into.cost = fields as JsonValue;
		} catch {
			// A malformed comment: nothing to record.
		}
	} else if (trimmed.startsWith(": mcr-session ")) {
		try {
			const mcr = objectOf(JSON.parse(trimmed.slice(14)));
			if (mcr !== undefined) into.mcrSession = mcr as JsonValue;
		} catch {
			// A malformed comment: nothing to record.
		}
	} else if (trimmed.startsWith("data: ") && trimmed.includes('"usage"')) {
		try {
			const usage = objectOf(objectOf(JSON.parse(trimmed.slice(6)))?.usage);
			if (usage === undefined) return;
			into.promptTokens += numberOf(usage.prompt_tokens) ?? 0;
			into.completionTokens += numberOf(usage.completion_tokens) ?? 0;
			const details = objectOf(usage.prompt_tokens_details);
			into.cachedTokens +=
				numberOf(details?.cached_tokens) ??
				numberOf(usage.cached_tokens) ??
				numberOf(usage.cache_read_input_tokens) ??
				0;
		} catch {
			// A malformed data chunk: nothing to record.
		}
	}
}

/** A `TurnEnergy`'s fields written as its lines arrive. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Reads `body` (the tee's second branch) to its end, summing its `: energy` and `: cost` comments and its usage
 * chunks' tokens; `model` is the request's model id. A stream that errors or is aborted answers what it read so far.
 * `signal` (the request's) cancels the reading without waiting for the SDK's branch to finish.
 */
export async function readTurnEnergy(
	body: ReadableStream<Uint8Array>,
	signal?: AbortSignal,
	model = "",
): Promise<TurnEnergy> {
	const reader = body.getReader();
	// Cancelling one tee branch may wait on the SDK's; close our reader without awaiting that cancellation.
	const abort = (): void => {
		void reader.cancel().catch(() => undefined);
	};
	signal?.addEventListener("abort", abort, { once: true });
	if (signal?.aborted === true) abort();
	const decoder = new TextDecoder();
	const into: Mutable<TurnEnergy> = { ...NO_ENERGY, model };
	let buffer = "";
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split("\n");
			buffer = lines.pop() ?? "";
			for (const line of lines) applyLine(into, line);
		}
	} catch {
		// The tee branch errors when the SDK's is cancelled or the request aborted: what was read stands.
	}
	// Flush the decoder and process a last line the stream left without its newline.
	const rest = (buffer + decoder.decode(new Uint8Array(0), { stream: false })).trim();
	if (rest !== "" && signal?.aborted !== true) applyLine(into, rest);
	signal?.removeEventListener("abort", abort);
	try {
		reader.releaseLock();
	} catch {
		// The reader was cancelled by the abort: its lock is gone.
	}
	return into;
}

/** A `fetch` of pi-ai's options (`options.fetch`). */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** `input`'s URL as text. */
function urlOf(input: string | URL | Request): string {
	if (typeof input === "string") return input;
	return input instanceof URL ? input.toString() : input.url;
}

/**
 * `inner` wrapped so that each chat completions response is teed: one branch goes to the caller (the OpenAI SDK)
 * unchanged, the other is read by `readTurnEnergy` (with `model`, the request's model id) and handed to `seen` once
 * the stream ended. Any other request is answered untouched.
 */
export function withEnergyFetch(
	inner: FetchLike,
	seen: (turn: TurnEnergy) => void,
	signal?: AbortSignal,
	model = "",
): FetchLike {
	return async (input, init) => {
		const response = await inner(input, init);
		if (response.body === null || !urlOf(input).includes("/chat/completions")) return response;
		const [forSdk, forEnergy] = response.body.tee();
		void readTurnEnergy(forEnergy, signal, model).then(seen, () => undefined);
		return new Response(forSdk, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	};
}
