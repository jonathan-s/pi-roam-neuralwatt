// Neuralwatt's SSE comments (energy, billed cost, MCR session) read off a tee of the chat completions response body:
// the OpenAI SDK drops every `:` comment line, so the request's energy and billed cost would be lost. The tee hands one
// branch to the SDK untouched and reads the other line by line after the stream ends.

import type { JsonValue } from "@earendil-works/pi-roam/v1";

/** One streamed request's energy and billed cost, as the SSE comments reported them. */
export type TurnEnergy = {
	/** The `: energy` payloads' `energy_joules`, summed. */
	readonly energyJoules: number;
	/** Their `energy_kwh`, summed. */
	readonly energyKwh: number;
	/** Their `carbon_g_co2eq`, summed. */
	readonly carbonGCo2eq: number;
	/** The `: cost` payloads' `request_cost_usd` (billed, energy-derived), summed. */
	readonly costUsd: number;
	/** Their `cache_savings_usd`, summed. */
	readonly cacheSavingsUsd: number;
	/** The last `: energy` payload, verbatim (`null`: none). */
	readonly energy: JsonValue | null;
	/** The last `: cost` payload, verbatim (`null`: none). */
	readonly cost: JsonValue | null;
	/** The last `: mcr-session` payload, verbatim (`null`: none). */
	readonly mcrSession: JsonValue | null;
};

/** No energy reported yet (a stream that ended before its comments, or one that failed). */
export const NO_ENERGY: TurnEnergy = {
	energyJoules: 0,
	energyKwh: 0,
	carbonGCo2eq: 0,
	costUsd: 0,
	cacheSavingsUsd: 0,
	energy: null,
	cost: null,
	mcrSession: null,
};

/** A number off a parsed JSON object, `undefined` for anything else. */
function numberOf(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** What `line` (one SSE line) reports, added to `into`; lines that are no Neuralwatt comment leave it as it is. */
function applyLine(into: Mutable<TurnEnergy>, line: string): void {
	const trimmed = line.trim();
	if (trimmed.startsWith(": energy ")) {
		try {
			const energy: unknown = JSON.parse(trimmed.slice(9));
			if (typeof energy !== "object" || energy === null || Array.isArray(energy)) return;
			const fields = energy as { readonly [key: string]: unknown };
			into.energyJoules += numberOf(fields.energy_joules) ?? 0;
			into.energyKwh += numberOf(fields.energy_kwh) ?? 0;
			into.carbonGCo2eq += numberOf(fields.carbon_g_co2eq) ?? 0;
			into.energy = energy as JsonValue;
		} catch {
			// A malformed comment: nothing to record.
		}
	} else if (trimmed.startsWith(": cost ")) {
		try {
			const cost: unknown = JSON.parse(trimmed.slice(7));
			if (typeof cost !== "object" || cost === null || Array.isArray(cost)) return;
			const fields = cost as { readonly [key: string]: unknown };
			into.costUsd += numberOf(fields.request_cost_usd) ?? 0;
			into.cacheSavingsUsd += numberOf(fields.cache_savings_usd) ?? 0;
			into.cost = cost as JsonValue;
		} catch {
			// A malformed comment: nothing to record.
		}
	} else if (trimmed.startsWith(": mcr-session ")) {
		try {
			const mcr: unknown = JSON.parse(trimmed.slice(14));
			if (typeof mcr === "object" && mcr !== null && !Array.isArray(mcr)) into.mcrSession = mcr as JsonValue;
		} catch {
			// A malformed comment: nothing to record.
		}
	}
}

/** A `TurnEnergy`'s fields written as its lines arrive. */
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * Reads `body` (the tee's second branch) to its end, summing its `: energy` and `: cost` comments; a stream that
 * errors or is aborted answers what it read so far. `signal` (the request's) cancels the reading without waiting for
 * the SDK's branch to finish.
 */
export async function readTurnEnergy(body: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<TurnEnergy> {
	const reader = body.getReader();
	// Cancelling one tee branch may wait on the SDK's; close our reader without awaiting that cancellation.
	const abort = (): void => {
		void reader.cancel().catch(() => undefined);
	};
	signal?.addEventListener("abort", abort, { once: true });
	if (signal?.aborted === true) abort();
	const decoder = new TextDecoder();
	const into: Mutable<TurnEnergy> = { ...NO_ENERGY };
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
 * unchanged, the other is read by `readTurnEnergy` and handed to `seen` once the stream ended. Any other request is
 * answered untouched.
 */
export function withEnergyFetch(inner: FetchLike, seen: (turn: TurnEnergy) => void, signal?: AbortSignal): FetchLike {
	return async (input, init) => {
		const response = await inner(input, init);
		if (response.body === null || !urlOf(input).includes("/chat/completions")) return response;
		const [forSdk, forEnergy] = response.body.tee();
		void readTurnEnergy(forEnergy, signal).then(seen, () => undefined);
		return new Response(forSdk, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		});
	};
}
