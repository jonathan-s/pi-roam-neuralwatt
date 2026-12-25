// The Neuralwatt model provider kind on the server: its API-key sign-in (a CredentialFlow, the key in Secrets), its
// live catalog of models (GET /v1/models, its definitions served through `ModelDefinitions`), its request auth and its
// prompt cache settings; the session energy totals its workers report into; and the account's quota.

import {
	type Admission,
	type AdmitSelf,
	allow,
	BACKGROUND_CONTEXT,
	type Ctx,
	constant,
	defineFacet,
	deny,
	epochNow,
	type FacetHost,
	invalid,
	type JsonValue,
	NO_TIME,
	type PiRoamPrincipal,
	reportError,
	type SessionId,
	sleep,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	type ProviderId,
	type RequestAuth,
} from "@earendil-works/pi-roam/v1/providers";
import { callerKey, callerOfPrincipal, givesTo, SessionAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, CredentialFlows, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import {
	type ModelDefinitionSource,
	ModelDefinitions,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { recordOf } from "./catalog.ts";
import {
	API_KEY_METHOD,
	NEURALWATT_PROVIDER_NAME,
	NEURALWATT_PROVIDER_TYPE,
	NeuralwattProvider,
	NeuralwattQuota,
	type NeuralwattQuotaState,
	NeuralwattSessionEnergy,
	type SessionEnergy,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { neuralwattPlugin } from "./plugin.ts";
import {
	NeuralwattModels,
	type NeuralwattProviderRow,
	NeuralwattStore,
	serveNeuralwattModels,
	serveNeuralwattStore,
} from "./store.server.ts";

/** The kind's one sign-in flow, named as the kind. */
const FLOW = flowOf(NeuralwattProvider);

/** How often a held quota object fetches the account's quota, and how old what it holds may be for `refreshQuota`. */
const QUOTA_EVERY_MS = 2 * 60 * 1000;
const QUOTA_FRESH_MS = 2 * 60 * 1000;

/** A session with no recorded request yet. */
const NO_ENERGY: SessionEnergy = {
	energyWh: 0,
	costUsd: 0,
	cacheSavingsUsd: 0,
	carbonGCo2eq: 0,
	promptTokens: 0,
	cachedTokens: 0,
	completionTokens: 0,
	gridId: "",
	gridIntensityGco2PerKwh: 0,
	lastModel: "",
	turns: 0,
	lastAt: NO_TIME,
};

/** No quota read yet (or no Neuralwatt provider with a key). */
const NO_QUOTA: NeuralwattQuotaState = {
	available: false,
	ok: false,
	fetchedAt: NO_TIME,
	subscription: null,
	creditsRemainingUsd: 0,
	allowance: null,
	dailyFreeEnergy: null,
};

/** The provider's prompt cache settings: pi's defaults until its Manage changes them. */
const PromptCacheValue = neuralwattPlugin.thingValue(NeuralwattProvider, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

/** What everyone let in on a provider sees of its login. */
function infoOf(row: NeuralwattProviderRow | undefined): ModelProviderInfo {
	return {
		providerType: NEURALWATT_PROVIDER_TYPE,
		providerName: NEURALWATT_PROVIDER_NAME,
		method: "api_key",
		status: row?.signedIn === true ? "signedIn" : "signInAgain",
		catalog: { kind: "listed" },
	};
}

/** When provider `row`'s models were last refreshed (`none`: no provider here at all). */
function refreshedOf(row: NeuralwattProviderRow | undefined): ModelsRefreshedAt {
	if (row === undefined) return { kind: "none" };
	return row.refreshedAt === NO_TIME ? { kind: "never" } : { kind: "refreshed", at: row.refreshedAt };
}

/** The credential a finished sign-in answers, checked: pi-ai's API key credential, trimmed. */
function prepareKey(credential: unknown): { value: unknown; metadata: { method: "api_key" } } {
	const record = recordOf(credential);
	const key = record?.type === "api_key" && typeof record.key === "string" ? record.key.trim() : "";
	if (key === "") {
		throw invalid("args", "meridian.neuralwatt: the sign-in gave no API key", {
			message: messages.message("badCredential"),
		});
	}
	return { value: { type: "api_key", key }, metadata: { method: "api_key" } };
}

/** The kind's sign-in flow: one method, the API key a person types. */
function neuralwattFlow(): CredentialFlow {
	return {
		flow: FLOW,
		methods: [{ method: API_KEY_METHOD, label: messages.message("apiKey") }],
		// Its failures are its own words: nothing of a provider's server to keep out.
		failures: "own",
		run: async (interaction) => {
			const key = (await interaction.prompt({ type: "secret", message: "Neuralwatt API key" })).trim();
			if (key === "") throw new Error("meridian.neuralwatt: no API key was entered");
			return { type: "api_key", key };
		},
	};
}

/** What a caller of the session's energy is granted: the session's own worker (`record`), or nothing (readers). */
type EnergyGranted = { granted: "worker"[] };

const ENERGY_WORKER: Admission<EnergyGranted> = allow({ granted: ["worker"] });
const ENERGY_READER: Admission<EnergyGranted> = allow({ granted: [] });
const ENERGY_NOT_LET_IN = deny("meridian.neuralwatt: not let in on this session", messages.message("notInSession"));

/**
 * Admits the session's own worker with its tick, the server with it, and anyone the session's agent thing lets in
 * (`SessionAccess`) without it, live. A worker of another session is refused.
 */
function admitEnergy(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<EnergyGranted>> {
	if (principal.kind === "server") return constant(ENERGY_WORKER);
	if (principal.kind === "worker") {
		return constant(
			principal.session === session
				? ENERGY_WORKER
				: deny("meridian.neuralwatt: a worker records only its own session's energy"),
		);
	}
	const answer = self.get(SessionAccess, { session, callerKey: callerKey(principal) }).answer;
	return self.derive([answer], ([given]) => (given === null ? ENERGY_NOT_LET_IN : ENERGY_READER));
}

/** What reading the quota grants a caller: whether they manage the provider (its Admin), the budget's to see. */
type QuotaGranted = { readonly budget: boolean };

const QUOTA_MANAGER: Admission<QuotaGranted> = allow({ budget: true });
const QUOTA_READER: Admission<QuotaGranted> = allow({ budget: false });
const QUOTA_NOT_LET_IN = deny("meridian.neuralwatt: not let in on this provider", messages.message("notOnProvider"));

/**
 * Admits the server, and people the provider's ticks in `workspace` let in: its `read` tick, or its `manage` tick for
 * its Admin (who alone sees the budget). Workers, and anyone with no tick on the provider (a guest of one session,
 * say), are refused. Live.
 */
function admitQuota(
	{ workspace, provider }: { readonly workspace: WorkspaceId; readonly provider: ProviderId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<QuotaGranted>> {
	if (principal.kind === "server") return constant(QUOTA_MANAGER);
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "person") return constant(deny("meridian.neuralwatt: the quota is for people"));
	const given = givesTo(self, workspace, caller);
	return self.derive([given], ([answers]) => {
		// Its own place only (depth 0): a guest's role at a place below does not grant the provider's account.
		const answer = Object.hasOwn(answers, provider) ? answers[provider] : undefined;
		if (answer === undefined || answer.depth !== 0) return QUOTA_NOT_LET_IN;
		if (answer.ticks.includes("manage")) return QUOTA_MANAGER;
		return answer.ticks.includes("read") ? QUOTA_READER : QUOTA_NOT_LET_IN;
	});
}

/** Serves `NeuralwattSessionEnergy`: one session's energy and billed cost totals, recorded by its worker. */
function serveEnergy(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		NeuralwattSessionEnergy,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(NeuralwattStore, {});
			const row = self.liveQuery(store.energy.one, { session }, { first: 1 });
			const totals = self.derive([row], ([{ rows }]) => rows[0] ?? NO_ENERGY);
			return {
				energyWh: self.derive([totals], ([now]) => now.energyWh),
				costUsd: self.derive([totals], ([now]) => now.costUsd),
				cacheSavingsUsd: self.derive([totals], ([now]) => now.cacheSavingsUsd),
				carbonGCo2eq: self.derive([totals], ([now]) => now.carbonGCo2eq),
				promptTokens: self.derive([totals], ([now]) => now.promptTokens),
				cachedTokens: self.derive([totals], ([now]) => now.cachedTokens),
				completionTokens: self.derive([totals], ([now]) => now.completionTokens),
				gridId: self.derive([totals], ([now]) => now.gridId),
				gridIntensityGco2PerKwh: self.derive([totals], ([now]) => now.gridIntensityGco2PerKwh),
				lastModel: self.derive([totals], ([now]) => now.lastModel),
				turns: self.derive([totals], ([now]) => now.turns),
				lastAt: self.derive([totals], ([now]) => now.lastAt),
				record: (
					{
						energyWh,
						costUsd,
						cacheSavingsUsd,
						carbonGCo2eq,
						promptTokens,
						cachedTokens,
						completionTokens,
						gridId,
						gridIntensityGco2PerKwh,
						model,
					},
					ctx,
				) =>
					store.record(
						{
							session,
							energyWh,
							costUsd,
							cacheSavingsUsd,
							carbonGCo2eq,
							promptTokens,
							cachedTokens,
							completionTokens,
							gridId,
							gridIntensityGco2PerKwh,
							model,
						},
						ctx,
					),
			};
		},
		{ admit: admitEnergy },
	);
}

/** Serves `NeuralwattQuota`: provider `provider`'s account quota, fetched while held at most every two minutes and at `refreshQuota`. */
function serveQuota(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		NeuralwattQuota,
		({ provider }, _principal, { budget }, self) => {
			const store = self.get(NeuralwattStore, {});
			const state = self.writable<NeuralwattQuotaState>(NO_QUOTA);
			let running = false;
			/** Publishes `value`, unless the object ended meanwhile (its readers then have what they had). */
			const publish = (value: NeuralwattQuotaState): void => {
				try {
					state.set(value);
				} catch {
					// The object ended while the request was out: nothing to show.
				}
			};
			const refresh = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
				if (running) return;
				running = true;
				try {
					const data = await store.quota({ provider }, ctx);
					if (ctx.abortSignal?.aborted === true) return;
					publish(data === null ? NO_QUOTA : { available: true, ok: true, fetchedAt: epochNow(), ...data });
				} catch (error) {
					if (ctx.abortSignal?.aborted === true) return;
					reportError(`meridian.neuralwatt: reading the quota of ${provider}`, error, ctx);
					publish({ ...state.value, ok: false });
				} finally {
					running = false;
				}
			};
			// While anything holds the quota: fetch at once (when what is held is stale) and every two minutes after.
			self.onLive(async (ctx) => {
				for (;;) {
					await refresh(ctx);
					try {
						await sleep(QUOTA_EVERY_MS, ctx);
					} catch {
						return;
					}
				}
			});
			return {
				available: self.derive([state], ([now]) => now.available),
				ok: self.derive([state], ([now]) => now.ok),
				fetchedAt: self.derive([state], ([now]) => now.fetchedAt),
				subscription: self.derive([state], ([now]) => now.subscription),
				// The budget is its Admin's alone: anyone else gets null, and the footer hides the row.
				creditsRemainingUsd: self.derive([state], ([now]) => (budget ? now.creditsRemainingUsd : null)),
				allowance: self.derive([state], ([now]) => now.allowance),
				dailyFreeEnergy: self.derive([state], ([now]) => now.dailyFreeEnergy),
				refreshQuota: async (_args, ctx) => {
					if (state.value.ok && Date.now() - state.value.fetchedAt < QUOTA_FRESH_MS) return null;
					await refresh(ctx);
					return null;
				},
			};
		},
		{ admit: admitQuota },
	);
}

export default defineFacet((host, self) => {
	serveNeuralwattStore(host);
	// A session removed for good takes its energy row.
	self.contribute(SessionRemoved, async (session, ctx) => {
		const store = await ctx.get(NeuralwattStore, {});
		await store.forget({ session }, ctx);
	});
	serveNeuralwattModels(host);
	serveEnergy(host);
	serveQuota(host);
	thingServer(host, NeuralwattProvider, {
		values: [PromptCacheValue],
		implement: ({ thing, caller, self: object }) => {
			const store = object.get(NeuralwattStore, {});
			const secrets = object.get(Secrets, {});
			const row = object.liveQuery(store.providers.one, { provider: thing }, { first: 1 });
			const promptCache = PromptCacheValue.at(object, thing);
			return {
				info: object.derive([row], ([{ rows }]) => infoOf(rows[0])),
				// Read whole: a model list shows every model of its provider.
				models: object.list("models", object.get(NeuralwattModels, { provider: thing }).rows).value,
				authorize: async (_args, ctx): Promise<RequestAuth> => ({
					auth: { apiKey: await store.apiKey({ provider: thing }, ctx) },
					source: "API key",
				}),
				signInAgain: async ({ attempt }, ctx) => {
					if (caller.kind !== "person") {
						throw invalid("args", "meridian.neuralwatt: a person signs in", {
							message: messages.message("noAttempt"),
						});
					}
					const { token } = await saveSignInCredential(
						{ person: caller.person, attempt, flow: FLOW, thing, binding: "unbound" },
						prepareKey,
						ctx,
					);
					// From here on no caller's end stops the selection: the new key is in Secrets already.
					const previous = await store.setToken({ provider: thing, token }, BACKGROUND_CONTEXT);
					if (previous !== "" && previous !== token) {
						await secrets.remove({ thing, token: previous }, BACKGROUND_CONTEXT).catch((error: unknown) => {
							reportError("meridian.neuralwatt: removing a replaced key", error, BACKGROUND_CONTEXT);
						});
					}
					return null;
				},
				modelsRefreshedAt: object.derive([row], ([{ rows }]): ModelsRefreshedAt => refreshedOf(rows[0])),
				refreshModels: async (_args, ctx) => {
					await store.refresh({ provider: thing }, ctx);
					return null;
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
		/** Selects the maker's finished sign-in: its API key goes to Secrets, its token to the store's row. */
		making: async ({ thing, input, by }, ctx) => {
			if (by.kind !== "person") {
				throw invalid("args", "meridian.neuralwatt: a person signs in", { message: messages.message("noAttempt") });
			}
			if (input.attempt === undefined) {
				throw invalid("args", "meridian.neuralwatt: a provider is made with its API key", {
					message: messages.message("noAttempt"),
				});
			}
			const store = await ctx.get(NeuralwattStore, {});
			const { token } = await saveSignInCredential(
				{ person: by.person, attempt: input.attempt, flow: FLOW, thing, binding: "unbound" },
				prepareKey,
				ctx,
			);
			await store.create({ provider: thing, token }, ctx);
		},
		/** Its row clears; its secret follows the thing's lifecycle in Secrets. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(NeuralwattStore, {})).remove({ provider: thing }, ctx);
		},
	});
	const definitions: ModelDefinitionSource = {
		kind: NeuralwattProvider.name,
		definition: async (provider, model, ctx) => {
			const store = await ctx.get(NeuralwattStore, {});
			const found = await store.definition({ provider, model }, ctx);
			// The definitions are plain JSON: `catalog.ts` mapped them so and the store read them back.
			return (found ?? undefined) as JsonValue | undefined;
		},
	};
	self.contribute(ModelDefinitions, [definitions]);
	self.contribute(CredentialFlows, [neuralwattFlow()]);
});
