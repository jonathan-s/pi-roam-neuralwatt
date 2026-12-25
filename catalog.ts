// Neuralwatt's live API shapes read as Pi Roam's: GET /v1/models mapped to pi-ai chat model definitions, and
// GET /v1/quota mapped to the quota a footer shows. Chat models only: classifier models (`capabilities.task` `decision`)
// are left out of the catalog.

import type { ModelId, ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { NEURALWATT_BASE_URL, NEURALWATT_PROVIDER_TYPE, type NeuralwattQuotaData } from "./contract.ts";

/** A JSON object read off the wire, its fields unknown until checked. */
export type WireRecord = { readonly [key: string]: unknown };

/** `value` as a JSON object, `undefined` for anything else (arrays, null, primitives). */
export function recordOf(value: unknown): WireRecord | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as WireRecord) : undefined;
}

/** `value` as a finite number, `undefined` for anything else. */
export function numberOf(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** `value` as a non-empty string, `undefined` for anything else. */
export function stringOf(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** `value` as a boolean, `undefined` for anything else. */
export function booleanOf(value: unknown): boolean | undefined {
	return typeof value === "boolean" ? value : undefined;
}

/** `value` as the strings it holds (anything else left out). */
function stringsOf(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** One chat model of Neuralwatt's catalog, as pi-ai's model definition: the fields every definition carries. */
export type NeuralwattModel = {
	readonly id: string;
	readonly name: string;
	readonly api: "openai-completions";
	readonly provider: string;
	readonly baseUrl: string;
	readonly reasoning: boolean;
	readonly input: ("text" | "image")[];
	readonly cost: {
		readonly input: number;
		readonly output: number;
		readonly cacheRead: number;
		readonly cacheWrite: number;
	};
	readonly contextWindow: number;
	readonly maxTokens: number;
	readonly thinkingLevelMap?: Record<string, string | null>;
	readonly compat?: Record<string, boolean>;
};

/** pi's thinking levels in order, low to high ("off" is mapped on its own; see `thinkingLevelMapOf`). */
const PI_THINKING_LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * pi's `thinkingLevelMap` derived from the API's `metadata.reasoning` block (`mandatory`, `default_enabled`,
 * `supported_efforts`, `accepted_efforts`): only canonical `supported_efforts` become visible levels, and `off` is
 * hidden (`null`) for a mandatory model, an explicit `"none"` effort when the API accepts one, absent when thinking is
 * off by default, else hidden. `undefined` when the block exposes no canonical pi level (boolean-only thinking: pi's
 * defaults apply).
 */
export function thinkingLevelMapOf(reasoning: unknown): Record<string, string | null> | undefined {
	const block = recordOf(reasoning);
	if (block === undefined) return undefined;
	const supported = stringsOf(block.supported_efforts);
	const accepted = Array.isArray(block.accepted_efforts) ? stringsOf(block.accepted_efforts) : supported;
	const canonical = new Set(
		supported.filter((effort): effort is (typeof PI_THINKING_LEVELS)[number] =>
			(PI_THINKING_LEVELS as readonly string[]).includes(effort),
		),
	);
	if (canonical.size === 0) return undefined;
	const map: Record<string, string | null> = {};
	if (block.mandatory === true) map.off = null;
	else if (accepted.includes("none")) map.off = "none";
	else if (block.default_enabled !== false) map.off = null;
	for (const level of PI_THINKING_LEVELS) map[level] = canonical.has(level) ? level : null;
	return map;
}

/**
 * One model of GET /v1/models as pi-ai's definition, `null` for a model the chat list leaves out (a classifier:
 * `metadata.capabilities.task` `"decision"`) and for an answer without an id.
 */
export function piNeuralwattModel(apiModel: unknown): NeuralwattModel | null {
	const raw = recordOf(apiModel);
	const id = stringOf(raw?.id);
	if (raw === undefined || id === undefined) return null;
	const meta = recordOf(raw.metadata) ?? {};
	const pricing = recordOf(meta.pricing) ?? {};
	const caps = recordOf(meta.capabilities) ?? {};
	if (caps.task === "decision") return null;
	const limits = recordOf(meta.limits) ?? {};
	const reasoning = caps.reasoning === true;
	const input: ("text" | "image")[] = ["text", ...(caps.vision === true ? (["image"] as const) : [])];
	const contextWindow = numberOf(limits.max_context_length) ?? numberOf(raw.max_model_len) ?? 131_072;
	const maxTokens = numberOf(limits.max_output_tokens) ?? contextWindow;
	const model: NeuralwattModel = {
		id,
		name: stringOf(meta.display_name) ?? id,
		api: "openai-completions",
		provider: NEURALWATT_PROVIDER_TYPE,
		baseUrl: NEURALWATT_BASE_URL,
		reasoning,
		input,
		cost: {
			input: numberOf(pricing.input_per_million) ?? 0,
			output: numberOf(pricing.output_per_million) ?? 0,
			cacheRead: numberOf(pricing.cached_input_per_million) ?? 0,
			cacheWrite: 0,
		},
		contextWindow,
		maxTokens,
	};
	const thinkingLevelMap = reasoning ? thinkingLevelMapOf(meta.reasoning) : undefined;
	const compat: Record<string, boolean> = {};
	if (caps.developer_role === false) compat.supportsDeveloperRole = false;
	if (caps.reasoning_effort === true) compat.supportsReasoningEffort = true;
	return {
		...model,
		...(thinkingLevelMap === undefined ? {} : { thinkingLevelMap }),
		...(Object.keys(compat).length === 0 ? {} : { compat }),
	};
}

/** GET /v1/models's answer (an array, or `{ data: [...] }`) as the chat models it lists, each id once, in answer order. */
export function catalogOf(answer: unknown): NeuralwattModel[] {
	const listed = Array.isArray(answer) ? answer : (recordOf(answer)?.data ?? []);
	if (!Array.isArray(listed)) return [];
	const seen = new Set<string>();
	const models: NeuralwattModel[] = [];
	for (const item of listed) {
		const model = piNeuralwattModel(item);
		if (model === null || seen.has(model.id)) continue;
		seen.add(model.id);
		models.push(model);
	}
	return models;
}

/** Model `model` as its provider's `ModelInfo` row (the pickers' and agents' summary). */
export function modelInfoOf(model: NeuralwattModel): ModelInfo {
	return {
		// pi-ai's model id, a model of its provider's: the brand is made here.
		model: model.id as ModelId,
		name: model.name,
		reasoning: model.reasoning,
		contextWindow: model.contextWindow,
		cost: {
			input: model.cost.input,
			output: model.cost.output,
			cacheRead: model.cost.cacheRead,
			cacheWrite: model.cost.cacheWrite,
		},
	};
}

/** GET /v1/quota's answer as the quota fields a footer shows (missing fields: zeroes, no subscription or allowance). */
export function quotaOf(answer: unknown): NeuralwattQuotaData {
	const root = recordOf(answer) ?? {};
	const balance = recordOf(root.balance) ?? {};
	const subscription = recordOf(root.subscription);
	const key = recordOf(root.key);
	const allowance = recordOf(key?.allowance);
	const free = recordOf(root.daily_free_energy);
	return {
		subscription:
			subscription === undefined
				? null
				: {
						plan: stringOf(subscription.plan) ?? "",
						status: stringOf(subscription.status) ?? "",
						kwhIncluded: numberOf(subscription.kwh_included) ?? 0,
						kwhUsed: numberOf(subscription.kwh_used) ?? 0,
						kwhRemaining: numberOf(subscription.kwh_remaining) ?? 0,
						inOverage: booleanOf(subscription.in_overage) ?? false,
					},
		creditsRemainingUsd: numberOf(balance.credits_remaining_usd) ?? 0,
		allowance:
			allowance === undefined
				? null
				: {
						name: stringOf(key?.name) ?? "",
						limitUsd: numberOf(allowance.limit_usd) ?? 0,
						spentUsd: numberOf(allowance.spent_usd) ?? 0,
						remainingUsd: numberOf(allowance.remaining_usd) ?? 0,
						period: stringOf(allowance.period) ?? "",
						blocked: booleanOf(allowance.blocked) ?? false,
					},
		dailyFreeEnergy:
			free === undefined
				? null
				: {
						kwhIncluded: numberOf(free.kwh_included) ?? 0,
						kwhUsed: numberOf(free.kwh_used) ?? 0,
						kwhRemaining: numberOf(free.kwh_remaining) ?? 0,
					},
	};
}

/** How long a catalog or quota request waits for Neuralwatt's API. */
const FETCH_TIMEOUT_MS = 8_000;

/** Signal `signal` (when given) bounded by the API's timeout. */
function timed(signal: AbortSignal | undefined): AbortSignal {
	const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
	return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

/** GET /v1/models with `apiKey`: the chat models it lists (a failed request throws, its words carrying no key). */
export async function fetchNeuralwattModels(apiKey: string, signal?: AbortSignal): Promise<NeuralwattModel[]> {
	const response = await globalThis.fetch(`${NEURALWATT_BASE_URL}/models`, {
		headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
		signal: timed(signal),
	});
	if (!response.ok) throw new Error(`the models request answered ${response.status}`);
	return catalogOf(await response.json());
}

/** GET /v1/quota with `apiKey`: the account's quota (a failed request throws, its words carrying no key). */
export async function fetchNeuralwattQuota(apiKey: string, signal?: AbortSignal): Promise<NeuralwattQuotaData> {
	const response = await globalThis.fetch(`${NEURALWATT_BASE_URL}/quota`, {
		headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
		signal: timed(signal),
	});
	if (!response.ok) throw new Error(`the quota request answered ${response.status}`);
	return quotaOf(await response.json());
}
