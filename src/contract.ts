// Neuralwatt's names for every host, data only: the model provider kind (`meridian.neuralwatt.provider`, implementing
// `pi.providers.model-provider`), the session's energy and billed cost (`meridian.neuralwatt.session-energy`), the
// account's quota (`meridian.neuralwatt.quota`), and the types those carry.

import {
	bool,
	EpochMs,
	editor,
	type IdOf,
	int,
	method,
	nul,
	num,
	obj,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider, ProviderId, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { neuralwattPlugin } from "./plugin.ts";

/** The base address of Neuralwatt's OpenAI-compatible API (`openai-completions`). */
export const NEURALWATT_BASE_URL = "https://api.neuralwatt.com/v1";

/** The pi-ai provider id of Neuralwatt's models (each definition's `provider`). */
export const NEURALWATT_PROVIDER_TYPE = "neuralwatt" as ProviderTypeId;

/** The provider's name as people read it. */
export const NEURALWATT_PROVIDER_NAME = "Neuralwatt";

/** The sign-in flow's method: an API key typed by the person. */
export const API_KEY_METHOD = "api_key";

/** What a make hands over: the maker's finished sign-in of the kind's flow (its API key). */
export const NeuralwattProviderInput = obj({ attempt: opt(AttemptId) });

/** What a make hands over (see `NeuralwattProviderInput`). */
export type NeuralwattProviderInput = Static<typeof NeuralwattProviderInput>;

/**
 * A Neuralwatt model provider: a person's Neuralwatt API key (in Secrets), its live catalog of chat models (GET
 * /v1/models, refreshed at Manage or while its list is older than an hour) and its prompt cache settings
 * (a thing value, pi's defaults).
 */
export const NeuralwattProvider = neuralwattPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	// A credential, money: a person signs in; no agent makes one.
	make: { atLeast: editor, for: "people" },
	input: NeuralwattProviderInput,
	ticks: {},
});

/** A Neuralwatt model provider's id. */
export type NeuralwattProviderId = IdOf<typeof NeuralwattProvider>;

/** One request's energy, billed cost, tokens, grid and model, as the worker records them on its session. */
export const TurnEnergyRecord = obj({
	/** The request's energy in watt-hours (`: energy`'s `energy_joules` / 3600, summed). */
	energyWh: num(),
	/** The request's billed cost in USD (`: cost`'s `request_cost_usd`). */
	costUsd: num(),
	/** What the prompt cache saved on the request, in USD (`: cost`'s `cache_savings_usd`). */
	cacheSavingsUsd: num(),
	/** The request's carbon, in grams CO2eq (`: energy`'s `carbon_g_co2eq`). */
	carbonGCo2eq: num(),
	/** The request's input tokens (the stream's `usage.prompt_tokens`). */
	promptTokens: int({ min: 0 }),
	/** The request's cached input tokens (`usage.prompt_tokens_details.cached_tokens`). */
	cachedTokens: int({ min: 0 }),
	/** The request's output tokens (the stream's `usage.completion_tokens`). */
	completionTokens: int({ min: 0 }),
	/** The request's grid id (`: energy`'s `grid_id`; `""`: none). */
	gridId: str(),
	/** The request's grid carbon intensity in g CO2/kWh (`: energy`; `0`: none reported). */
	gridIntensityGco2PerKwh: num(),
	/** The request's model id (`""`: none). */
	model: str(),
});

/** One request's energy and billed cost (see `TurnEnergyRecord`). */
export type TurnEnergyRecord = Static<typeof TurnEnergyRecord>;

/** The fields of a session's energy totals (see `SessionEnergy`). */
const SessionEnergyState = {
	/** The session's requests' energy, in watt-hours (Wh). */
	energyWh: num(),
	/** Their billed cost, in USD. */
	costUsd: num(),
	/** What the prompt cache saved them, in USD. */
	cacheSavingsUsd: num(),
	/** Their carbon, in grams CO2eq. */
	carbonGCo2eq: num(),
	/** Their input tokens, summed. */
	promptTokens: int({ min: 0 }),
	/** Their cached input tokens, summed. */
	cachedTokens: int({ min: 0 }),
	/** Their output tokens, summed. */
	completionTokens: int({ min: 0 }),
	/** The last request's grid id (`""`: none). */
	gridId: str(),
	/** The last request's grid carbon intensity in g CO2/kWh (`0`: none reported). */
	gridIntensityGco2PerKwh: num(),
	/** The last request's model id (`""`: none). */
	lastModel: str(),
	/** How many requests were recorded. */
	turns: int({ min: 0 }),
	/** When the last request was recorded (0: none). */
	lastAt: EpochMs,
} as const;

/** A session's energy and billed cost totals (see `NeuralwattSessionEnergy`). */
export const SessionEnergy = obj(SessionEnergyState);

/** A session's energy and billed cost totals (see `NeuralwattSessionEnergy`). */
export type SessionEnergy = Static<typeof SessionEnergy>;

/**
 * One session's energy and billed cost, summed over every model request its worker streamed through the Neuralwatt
 * provider (`session` is the session's id, its workspace). `record` is the session's own worker's (tick `worker`);
 * everyone let in on the session's agent thing reads the totals (plain state members). Zeroes before the first
 * recorded request. Kept in a table: totals survive a worker restart and a page reload.
 */
export const NeuralwattSessionEnergy = neuralwattPlugin.remote("session-energy", {
	// 3: the detail fields (tokens, grid, last model); version 2's holders are refused.
	version: 3,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: SessionEnergyState,
	methods: {
		/** Adds one streamed request's energy and cost to the session's totals; answers the totals after it. */
		record: method(TurnEnergyRecord, SessionEnergy),
	},
	ticks: { worker: { gives: ["record"] } },
});

/** A Neuralwatt account's subscription, as GET /v1/quota reports it. */
const SubscriptionState = {
	plan: str(),
	status: str(),
	kwhIncluded: num(),
	kwhUsed: num(),
	kwhRemaining: num(),
	inOverage: bool(),
} as const;

/** A Neuralwatt account's subscription (see `NeuralwattSubscription`). */
export const NeuralwattSubscription = obj(SubscriptionState);

/** A Neuralwatt account's subscription (see `NeuralwattSubscription`). */
export type NeuralwattSubscription = Static<typeof NeuralwattSubscription>;

/** The account's free daily energy, as GET /v1/quota reports it (`daily_free_energy`). */
const DailyFreeEnergyState = {
	kwhIncluded: num(),
	kwhUsed: num(),
	kwhRemaining: num(),
} as const;

/** The account's free daily energy (see `NeuralwattDailyFreeEnergy`). */
export const NeuralwattDailyFreeEnergy = obj(DailyFreeEnergyState);

/** The account's free daily energy (see `NeuralwattDailyFreeEnergy`). */
export type NeuralwattDailyFreeEnergy = Static<typeof NeuralwattDailyFreeEnergy>;

/** A key's allowance, as GET /v1/quota reports it. */
const AllowanceState = {
	/** The key's name at Neuralwatt ("" when unnamed). */
	name: str(),
	limitUsd: num(),
	spentUsd: num(),
	remainingUsd: num(),
	/** The allowance's period ("" when none). */
	period: str(),
	blocked: bool(),
} as const;

/** A key's allowance (see `NeuralwattAllowance`). */
export const NeuralwattAllowance = obj(AllowanceState);

/** A key's allowance (see `NeuralwattAllowance`). */
export type NeuralwattAllowance = Static<typeof NeuralwattAllowance>;

/** The account's quota, as GET /v1/quota answers it, in the fields a footer shows. */
export const NeuralwattQuotaData = obj({
	/** The subscription, `null` when the account has none. */
	subscription: union([NeuralwattSubscription, nul()]),
	/** Credits remaining, in USD (`balance.credits_remaining_usd`). */
	creditsRemainingUsd: num(),
	/** The key's allowance, `null` when the key has none. */
	allowance: union([NeuralwattAllowance, nul()]),
	/** The free daily energy, `null` when none is reported. */
	dailyFreeEnergy: union([NeuralwattDailyFreeEnergy, nul()]),
});

/** The account's quota (see `NeuralwattQuotaData`). */
export type NeuralwattQuotaData = Static<typeof NeuralwattQuotaData>;

/** A Neuralwatt account's quota now (see `NeuralwattQuota`). */
export const NeuralwattQuotaState = obj({
	/** Whether a Neuralwatt model provider with a stored key exists: there is a quota to read. */
	available: bool(),
	/** Whether the last fetch answered (`false` before the first and after a failure; the fields then keep their last values). */
	ok: bool(),
	/** When the quota was last fetched (0: never). */
	fetchedAt: EpochMs,
	subscription: union([NeuralwattSubscription, nul()]),
	/** Credits remaining, in USD (`balance.credits_remaining_usd`); `null` unless the caller manages the provider. */
	creditsRemainingUsd: union([num(), nul()]),
	allowance: union([NeuralwattAllowance, nul()]),
	dailyFreeEnergy: union([NeuralwattDailyFreeEnergy, nul()]),
});

/** A Neuralwatt account's quota now (see `NeuralwattQuota`). */
export type NeuralwattQuotaState = Static<typeof NeuralwattQuotaState>;

/**
 * The quota of Neuralwatt model provider `provider` at `workspace` (GET /v1/quota with that provider's key): fetched
 * while the object is held at most every two minutes (`refreshQuota` asks at once, still at most every two minutes),
 * and live to its readers. Admitted only to the server and to people the provider's ticks let in there (`read`, or
 * `manage` for its Admin, who alone sees the budget); its state carries no secret (the key stays in Secrets).
 */
export const NeuralwattQuota = neuralwattPlugin.remote("quota", {
	// 5: the budget is null for anyone who does not manage the provider; version 4's holders are refused.
	version: 5,
	params: { workspace: WorkspaceId, provider: ProviderId },
	// The provider's ticks in `workspace`: people who can read it, its Admin with the budget.
	hostAddress: () => Server(),
	/** Whether the caller manages the provider (its Admin): the budget is theirs to see. */
	admission: obj({ budget: bool() }),
	state: {
		available: bool(),
		ok: bool(),
		fetchedAt: EpochMs,
		subscription: union([NeuralwattSubscription, nul()]),
		creditsRemainingUsd: union([num(), nul()]),
		allowance: union([NeuralwattAllowance, nul()]),
		dailyFreeEnergy: union([NeuralwattDailyFreeEnergy, nul()]),
	},
	methods: {
		/** Fetches the account's quota when what is held is older than two minutes (`null`). */
		refreshQuota: method(obj({}), nul()),
	},
	ticks: {},
});

/** The state members the composer footer's energy line and its detail read (`useHeld(NeuralwattSessionEnergy, { session }, ENERGY_READ)`). */
export const ENERGY_READ = [
	"energyWh",
	"costUsd",
	"carbonGCo2eq",
	"turns",
	"promptTokens",
	"cachedTokens",
	"completionTokens",
	"gridId",
	"gridIntensityGco2PerKwh",
	"lastModel",
] as const;

/** The state members the composer footer's detail reads of the account's quota (`useHeld(NeuralwattQuota, { workspace, provider }, QUOTA_READ)`). */
export const QUOTA_READ = [
	"available",
	"ok",
	"fetchedAt",
	"subscription",
	"creditsRemainingUsd",
	"allowance",
	"dailyFreeEnergy",
] as const;
