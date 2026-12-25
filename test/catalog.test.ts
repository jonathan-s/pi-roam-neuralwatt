// Neuralwatt's API shapes read as Pi Roam's (`catalog.ts`): the live model catalog mapped to pi-ai definitions (chat
// models only: classifiers left out; prices per million, limits, vision, reasoning and pi's thinking levels) and the
// quota mapped to the fields a footer shows.

import assert from "node:assert/strict";
import { it } from "node:test";
import { catalogOf, piNeuralwattModel, quotaOf, thinkingLevelMapOf } from "../src/catalog.ts";
import { NEURALWATT_BASE_URL, NEURALWATT_PROVIDER_TYPE } from "../src/contract.ts";

/** One chat model as GET /v1/models lists it. */
const CHAT_MODEL = {
	id: "glm-5.2",
	metadata: {
		display_name: "GLM 5.2",
		pricing: { input_per_million: 0.6, output_per_million: 2.2, cached_input_per_million: 0.1 },
		capabilities: {
			vision: true,
			reasoning: true,
			task: "chat",
			developer_role: false,
			reasoning_effort: true,
		},
		limits: { max_context_length: 200_000, max_output_tokens: 32_000 },
		reasoning: {
			mandatory: false,
			default_enabled: true,
			supported_efforts: ["minimal", "low", "medium", "high", "xhigh", "max"],
			accepted_efforts: ["none", "low", "high"],
			default_effort: "medium",
		},
	},
};

it("maps a chat model to pi-ai's definition: name, prices per million, limits, vision, reasoning and thinking levels", () => {
	const model = piNeuralwattModel(CHAT_MODEL);
	assert.ok(model !== null);
	assert.deepEqual(model, {
		id: "glm-5.2",
		name: "GLM 5.2",
		api: "openai-completions",
		provider: NEURALWATT_PROVIDER_TYPE,
		baseUrl: NEURALWATT_BASE_URL,
		reasoning: true,
		input: ["text", "image"],
		cost: { input: 0.6, output: 2.2, cacheRead: 0.1, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 32_000,
		thinkingLevelMap: {
			off: "none",
			minimal: "minimal",
			low: "low",
			medium: "medium",
			high: "high",
			xhigh: "xhigh",
			max: "max",
		},
		compat: { supportsDeveloperRole: false, supportsReasoningEffort: true },
	});
});

it("leaves out classifier models and models without an id", () => {
	assert.equal(
		piNeuralwattModel({
			...CHAT_MODEL,
			id: "mammoth-1",
			metadata: { ...CHAT_MODEL.metadata, capabilities: { task: "decision" } },
		}),
		null,
	);
	assert.equal(piNeuralwattModel({ metadata: CHAT_MODEL.metadata }), null);
	assert.equal(piNeuralwattModel({ id: "nw-decision", metadata: { capabilities: { task: "decision" } } }), null);
});

it("fills missing metadata with defaults: display name is the id, limits from max_model_len or 131072, prices 0, text only", () => {
	const model = piNeuralwattModel({ id: "plain-1", max_model_len: 16_000 });
	assert.ok(model !== null);
	assert.equal(model.name, "plain-1");
	assert.equal(model.reasoning, false);
	assert.deepEqual(model.input, ["text"]);
	assert.deepEqual(model.cost, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	assert.equal(model.contextWindow, 16_000);
	assert.equal(model.maxTokens, 16_000);
	assert.equal(model.thinkingLevelMap, undefined);
	assert.equal(model.compat, undefined);
	const bare = piNeuralwattModel({ id: "plain-2" });
	assert.equal(bare?.contextWindow, 131_072);
	assert.equal(bare?.maxTokens, 131_072);
});

it("derives pi's thinking levels from metadata.reasoning: mandatory hides off, a default-off model leaves it out", () => {
	assert.deepEqual(thinkingLevelMapOf({ mandatory: true, supported_efforts: ["low", "high"] }), {
		off: null,
		minimal: null,
		low: "low",
		medium: null,
		high: "high",
		xhigh: null,
		max: null,
	});
	// Accepts no "none", thinking off by default: omitting the effort is off, so no `off` entry.
	assert.deepEqual(thinkingLevelMapOf({ default_enabled: false, supported_efforts: ["high"] }), {
		minimal: null,
		low: null,
		medium: null,
		high: "high",
		xhigh: null,
		max: null,
	});
	// Only aliases or no pi level: pi's defaults apply.
	assert.equal(thinkingLevelMapOf({ supported_efforts: ["ultra"] }), undefined);
	assert.equal(thinkingLevelMapOf(undefined), undefined);
});

it("catalogOf reads an array or a { data } answer, each model id once", () => {
	const answer = [
		CHAT_MODEL,
		{ id: "glm-5.2" },
		{ id: "nw-decision", metadata: { capabilities: { task: "decision" } } },
	];
	const models = catalogOf(answer);
	assert.deepEqual(
		models.map((model) => model.id),
		["glm-5.2"],
	);
	assert.deepEqual(
		catalogOf({ data: [CHAT_MODEL] }).map((model) => model.id),
		["glm-5.2"],
	);
	assert.deepEqual(catalogOf({}), []);
	assert.deepEqual(catalogOf(null), []);
});

it("maps GET /v1/quota's answer to the fields a footer shows: subscription, credits remaining, key allowance", () => {
	const quota = quotaOf({
		snapshot_at: "2026-12-01T00:00:00Z",
		balance: {
			credits_remaining_usd: 12.5,
			total_credits_usd: 20,
			credits_used_usd: 7.5,
			accounting_method: "energy",
		},
		subscription: {
			plan: "pro",
			status: "active",
			kwh_included: 50,
			kwh_used: 12.5,
			kwh_remaining: 37.5,
			in_overage: false,
		},
		key: {
			name: "laptop",
			allowance: { limit_usd: 10, period: "month", spent_usd: 2.5, remaining_usd: 7.5, blocked: false },
		},
		daily_free_energy: { kwh_included: 0.15, kwh_used: 0.005279, kwh_remaining: 0.144721 },
	});
	assert.deepEqual(quota, {
		subscription: {
			plan: "pro",
			status: "active",
			kwhIncluded: 50,
			kwhUsed: 12.5,
			kwhRemaining: 37.5,
			inOverage: false,
		},
		creditsRemainingUsd: 12.5,
		allowance: { name: "laptop", limitUsd: 10, spentUsd: 2.5, remainingUsd: 7.5, period: "month", blocked: false },
		dailyFreeEnergy: { kwhIncluded: 0.15, kwhUsed: 0.005279, kwhRemaining: 0.144721 },
	});
});

it("maps a quota without subscription or allowance to nulls and zeroes", () => {
	assert.deepEqual(
		quotaOf({ balance: { credits_remaining_usd: 3 }, subscription: null, key: { name: null, allowance: null } }),
		{
			subscription: null,
			creditsRemainingUsd: 3,
			allowance: null,
			dailyFreeEnergy: null,
		},
	);
	assert.deepEqual(quotaOf(undefined), {
		subscription: null,
		creditsRemainingUsd: 0,
		allowance: null,
		dailyFreeEnergy: null,
	});
});
