// Neuralwatt's server store: the model provider rows (its Secrets token, its last catalog and when that was fetched)
// and the sessions' energy totals, each owned here and written only here; the kind's model rows; the catalog's
// background refresh (one an hour, or at Manage). Server code of this plugin only.

import {
	arr,
	bool,
	type Context,
	type Ctx,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	json,
	map,
	method,
	NO_TIME,
	nul,
	num,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	reportError,
	SessionId,
	type Static,
	sleep,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { fetchNeuralwattModels, fetchNeuralwattQuota, modelInfoOf, type NeuralwattModel, recordOf } from "./catalog.ts";
import { NeuralwattQuotaData, SessionEnergy } from "./contract.ts";
import { JOULES_PER_WH } from "./energy-stream.ts";
import { messages } from "./messages.ts";
import { neuralwattPlugin } from "./plugin.ts";

/** How long a catalog counts as fresh: an older one is fetched again in the background. */
export const CATALOG_TTL_MS = 60 * 60 * 1000;

/** How long a failed background refresh waits before trying again. */
const CATALOG_RETRY_MS = 5 * 60 * 1000;

/** How long a refresh loop with nothing due sleeps before looking again (a provider made meanwhile turns due). */
const CATALOG_IDLE_MS = 60 * 1000;

/**
 * Each Neuralwatt model provider: its Secrets token (`""`: none yet), when its catalog was last fetched (0: never) and
 * the catalog itself (pi-ai model definitions as plain JSON, `catalog.ts`'s mapping).
 */
const Providers = neuralwattPlugin.table("providers", {
	version: 1,
	columns: {
		provider: ProviderId,
		token: str(),
		refreshedAt: EpochMs,
		catalog: json(arr(map(unknown())), { version: 1 }),
	},
	key: ["provider"],
});

/** Each session's energy and billed cost totals, summed over every recorded request (version 1: energy in joules). */
export const SessionEnergyTableV1 = neuralwattPlugin.table("session-energy", {
	version: 1,
	columns: {
		session: SessionId,
		energyJoules: num(),
		costUsd: num(),
		cacheSavingsUsd: num(),
		carbonGCo2eq: num(),
		turns: int(),
		lastAt: EpochMs,
	},
	key: ["session"],
});

/** Version 2: the energy column is `energyWh`, stored joules divided by 3600. */
const SessionEnergyTableV2 = evolveTable(SessionEnergyTableV1, (t) =>
	t.rename("energyJoules", "energyWh").rows((row) => ({ energyWh: row.energyWh / JOULES_PER_WH })),
);

/** Version 3: the detail fields (tokens, grid, last model); older rows get zeroes and empty strings. */
export const SessionEnergyTable = evolveTable(SessionEnergyTableV2, (t) =>
	t
		.add("promptTokens", int({ default: 0 }))
		.add("cachedTokens", int({ default: 0 }))
		.add("completionTokens", int({ default: 0 }))
		.add("gridId", str({ default: "" }))
		.add("gridIntensityGco2PerKwh", num({ default: 0 }))
		.add("lastModel", str({ default: "" })),
);

/** A stored provider row. */
type ProviderStored = {
	readonly provider: ProviderId;
	readonly token: string;
	readonly refreshedAt: EpochMs;
	readonly catalog: Record<string, unknown>[];
};

/** A model provider as its holders read it: how it stands, when its models were last refreshed and its models. Never
 * its token. */
const ProviderRow = obj({
	provider: ProviderId,
	/** Whether a key is stored. */
	signedIn: bool(),
	refreshedAt: EpochMs,
	models: arr(map(unknown())),
});

/** A model provider as its holders read it (see `ProviderRow`). */
export type NeuralwattProviderRow = Static<typeof ProviderRow>;

/** What a recorded request adds to its session's totals. */
const TurnArgs = obj({
	session: SessionId,
	energyWh: num(),
	costUsd: num(),
	cacheSavingsUsd: num(),
	carbonGCo2eq: num(),
	promptTokens: int({ min: 0 }),
	cachedTokens: int({ min: 0 }),
	completionTokens: int({ min: 0 }),
	gridId: str(),
	gridIntensityGco2PerKwh: num(),
	model: str(),
});

/**
 * Neuralwatt's store on the server: the provider rows (`providers.one`, `providers.all`), the sessions' energy
 * (`energy.one`), the key (read from Secrets, never durable here but as its token), the catalog refresh, the stored
 * model definitions and the account's quota. Server code of this plugin only: it checks no caller (the things layer
 * and the remotes admit them).
 */
export const NeuralwattStore = neuralwattPlugin.local("store", {
	// 5: a removed session's energy row can be forgotten; version 4's holders are refused.
	version: 5,
	params: {},
	members: {
		/** Provider `provider`'s row (`one`) and every provider's row (`all`, by provider id). */
		providers: queries(ProviderRow, { one: obj({ provider: ProviderId }), all: obj({}) }),
		/** Session `session`'s energy and billed cost totals (`one`; no row: zeroes, the reader's). */
		energy: queries(SessionEnergy, { one: obj({ session: SessionId }) }),
		/** Provider `provider`'s API key from Secrets, refused when it has none. */
		apiKey: method(obj({ provider: ProviderId }), str()),
		/** Provider `provider`'s Secrets token (`""`: none): for the store's own writers. */
		token: method(obj({ provider: ProviderId }), str()),
		/** Writes provider `provider`'s first row: its token, no catalog yet, never refreshed. */
		create: method(obj({ provider: ProviderId, token: str() })),
		/** Selects `token` as provider `provider`'s key, answering the token it had (`""`: none). */
		setToken: method(obj({ provider: ProviderId, token: str() }), str()),
		/** Deletes provider `provider`'s row (its thing went). Safe to repeat. */
		remove: method(obj({ provider: ProviderId })),
		/** Fetches provider `provider`'s catalog now (GET /v1/models with its key) and stores it, stamped now. */
		refresh: method(obj({ provider: ProviderId })),
		/** Model `model` of provider `provider` as pi-ai's definition (plain JSON; `null`: not offered). */
		definition: method(obj({ provider: ProviderId, model: ModelId }), unknown()),
		/** Adds one streamed request's energy and cost to session `session`'s totals; answers the totals after it. */
		record: method(TurnArgs, SessionEnergy),
		/** Provider `provider`'s quota (GET /v1/quota with its key), `null` when it has no key. */
		quota: method(obj({ provider: ProviderId }), union([nul(), NeuralwattQuotaData])),
		/** Deletes session `session`'s energy row (its session is gone). Safe to repeat. */
		forget: method(obj({ session: SessionId })),
	},
});

/** Serves `NeuralwattStore` on `host`: its tables, its key reads and the catalog's hourly refresh. */
export function serveNeuralwattStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(NeuralwattStore, (_params, self) => {
		const providers = self.table(Providers);
		const energyTable = self.table(SessionEnergyTable);
		const secrets = self.get(Secrets, {});

		/** A stored credential's API key (pi-ai's API key credential, JSON in Secrets). */
		const keyFrom = (value: Uint8Array): string => {
			let parsed: unknown;
			try {
				parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(value));
			} catch {
				throw invalid("args", "meridian.neuralwatt: the stored credential is not JSON", {
					message: messages.message("badCredential"),
				});
			}
			const record = recordOf(parsed);
			const key = record?.type === "api_key" && typeof record.key === "string" ? record.key : undefined;
			if (key === undefined || key === "") {
				throw invalid("args", "meridian.neuralwatt: the stored credential holds no API key", {
					message: messages.message("badCredential"),
				});
			}
			return key;
		};

		const rowOf = (provider: ProviderId, ctx: Context): Promise<ProviderStored | undefined> =>
			self.tx((tx) => tx.get(providers, { provider }), ctx);

		const apiKeyOf = async (provider: ProviderId, ctx: Ctx<PiRoamPrincipal>): Promise<string> => {
			const row = await rowOf(provider, ctx);
			if (row === undefined || row.token === "") {
				throw invalid("args", `meridian.neuralwatt: ${provider} has no key`, {
					message: messages.message("notSignedIn"),
				});
			}
			return withSecret(secrets, { thing: provider, token: row.token }, keyFrom, ctx);
		};

		/** Every provider row, by provider id. */
		const allRows = (ctx: Context): Promise<ProviderStored[]> =>
			self.tx(async (tx) => {
				const found: ProviderStored[] = [];
				for await (const row of tx.rows(
					providers,
					query(Providers).orderBy((one) => one.provider),
				)) {
					found.push(row);
				}
				return found;
			}, ctx);

		const refreshOf = async (provider: ProviderId, ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			const key = await apiKeyOf(provider, ctx);
			let models: NeuralwattModel[];
			try {
				models = await fetchNeuralwattModels(key, ctx.abortSignal);
			} catch (error) {
				const reason = error instanceof Error ? error.message : "the request failed";
				throw invalid("args", `meridian.neuralwatt: ${provider}: its models could not be refreshed: ${reason}`, {
					message: messages.message("refreshFailed"),
				});
			}
			// pi-ai's definitions as plain JSON (`catalog.ts` mapped them; each is an object of JSON fields).
			const catalog = models as unknown as Record<string, unknown>[];
			await self.tx(async (tx) => {
				const row = await tx.get(providers, { provider });
				if (row === undefined) return;
				tx.put(providers, { ...row, catalog, refreshedAt: epochNow() });
			}, ctx);
		};

		/** Refreshes every provider whose catalog is due; answers how long until the next one is due. */
		const refreshDue = async (ctx: Ctx<PiRoamPrincipal>): Promise<number> => {
			const rows = await allRows(ctx);
			let wait = CATALOG_IDLE_MS;
			for (const row of rows) {
				if (row.token === "") continue;
				const now = Date.now();
				const dueAt = row.refreshedAt === NO_TIME ? now : row.refreshedAt + CATALOG_TTL_MS;
				if (dueAt > now) {
					wait = Math.min(wait, dueAt - now);
					continue;
				}
				try {
					await refreshOf(row.provider, ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted === true) throw error;
					reportError(`meridian.neuralwatt: refreshing the models of ${row.provider}`, error, ctx);
					wait = Math.min(wait, CATALOG_RETRY_MS);
				}
			}
			return wait;
		};

		/** Provider `provider`'s quota (`null`: no provider row, or no key). */
		const quotaOf = async (provider: ProviderId, ctx: Ctx<PiRoamPrincipal>): Promise<NeuralwattQuotaData | null> => {
			const row = await rowOf(provider, ctx);
			if (row === undefined || row.token === "") return null;
			const key = await withSecret(secrets, { thing: provider, token: row.token }, keyFrom, ctx);
			return fetchNeuralwattQuota(key, ctx.abortSignal);
		};

		// The catalog's refresh while anything holds this store: at the object's first activation, then hourly (or as
		// soon as a row is due, checking at least every minute for a provider made meanwhile).
		self.onLive(async (ctx) => {
			for (;;) {
				let wait = CATALOG_IDLE_MS;
				try {
					wait = await refreshDue(ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted === true) return;
					reportError("meridian.neuralwatt: refreshing the model catalogs", error, ctx);
				}
				try {
					await sleep(Math.max(1_000, wait), ctx);
				} catch {
					return;
				}
			}
		});

		return {
			providers: self.queries(
				providers,
				{
					map: ({ provider, token, refreshedAt, catalog }) => ({
						provider,
						signedIn: token !== "",
						refreshedAt,
						models: catalog,
					}),
					reads: ["provider", "token", "refreshedAt", "catalog"],
				},
				{
					// The key.
					one: ({ provider }: { provider: ProviderId }) =>
						query(Providers).where((row) => eq(row.provider, provider)),
					// The key's order: every provider, by id.
					all: (_args: Record<string, never>) => query(Providers).orderBy((row) => row.provider),
				},
			),
			energy: self.queries(
				energyTable,
				{
					map: ({
						energyWh,
						costUsd,
						cacheSavingsUsd,
						carbonGCo2eq,
						promptTokens,
						cachedTokens,
						completionTokens,
						gridId,
						gridIntensityGco2PerKwh,
						lastModel,
						turns,
						lastAt,
					}) => ({
						energyWh,
						costUsd,
						cacheSavingsUsd,
						carbonGCo2eq,
						promptTokens,
						cachedTokens,
						completionTokens,
						gridId,
						gridIntensityGco2PerKwh,
						lastModel,
						turns,
						lastAt,
					}),
					reads: [
						"energyWh",
						"costUsd",
						"cacheSavingsUsd",
						"carbonGCo2eq",
						"promptTokens",
						"cachedTokens",
						"completionTokens",
						"gridId",
						"gridIntensityGco2PerKwh",
						"lastModel",
						"turns",
						"lastAt",
					],
				},
				{
					// The key.
					one: ({ session }: { session: SessionId }) =>
						query(SessionEnergyTable).where((row) => eq(row.session, session)),
				},
			),
			apiKey: ({ provider }, ctx) => apiKeyOf(provider, ctx),
			token: async ({ provider }, ctx) => (await rowOf(provider, ctx))?.token ?? "",
			create: ({ provider, token }, ctx) =>
				self.tx((tx) => {
					tx.put(providers, { provider, token, refreshedAt: NO_TIME, catalog: [] });
					return null;
				}, ctx),
			setToken: ({ provider, token }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(providers, { provider });
					if (row === undefined) {
						tx.put(providers, { provider, token, refreshedAt: NO_TIME, catalog: [] });
						return "";
					}
					tx.put(providers, { ...row, token });
					return row.token;
				}, ctx),
			remove: ({ provider }, ctx) =>
				self.tx((tx) => {
					tx.delete(providers, { provider });
					return null;
				}, ctx),
			refresh: async ({ provider }, ctx) => {
				await refreshOf(provider, ctx);
				return null;
			},
			definition: async ({ provider, model }, ctx) => {
				const row = await rowOf(provider, ctx);
				// The stored definitions are `catalog.ts`'s pi-ai models, as `refreshOf` wrote them.
				const found = (row?.catalog as readonly NeuralwattModel[] | undefined)?.find((one) => one.id === model);
				return found ?? null;
			},
			record: (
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
			) =>
				self.tx(async (tx) => {
					const before = await tx.get(energyTable, { session });
					const next = {
						session,
						energyWh: (before?.energyWh ?? 0) + energyWh,
						costUsd: (before?.costUsd ?? 0) + costUsd,
						cacheSavingsUsd: (before?.cacheSavingsUsd ?? 0) + cacheSavingsUsd,
						carbonGCo2eq: (before?.carbonGCo2eq ?? 0) + carbonGCo2eq,
						promptTokens: (before?.promptTokens ?? 0) + promptTokens,
						cachedTokens: (before?.cachedTokens ?? 0) + cachedTokens,
						completionTokens: (before?.completionTokens ?? 0) + completionTokens,
						gridId: gridId !== "" ? gridId : (before?.gridId ?? ""),
						gridIntensityGco2PerKwh:
							gridIntensityGco2PerKwh > 0 ? gridIntensityGco2PerKwh : (before?.gridIntensityGco2PerKwh ?? 0),
						lastModel: model !== "" ? model : (before?.lastModel ?? ""),
						turns: (before?.turns ?? 0) + 1,
						lastAt: epochNow(),
					};
					tx.put(energyTable, next);
					return {
						energyWh: next.energyWh,
						costUsd: next.costUsd,
						cacheSavingsUsd: next.cacheSavingsUsd,
						carbonGCo2eq: next.carbonGCo2eq,
						promptTokens: next.promptTokens,
						cachedTokens: next.cachedTokens,
						completionTokens: next.completionTokens,
						gridId: next.gridId,
						gridIntensityGco2PerKwh: next.gridIntensityGco2PerKwh,
						lastModel: next.lastModel,
						turns: next.turns,
						lastAt: next.lastAt,
					};
				}, ctx),
			quota: ({ provider }, ctx) => quotaOf(provider, ctx),
			forget: ({ session }, ctx) =>
				self.tx((tx) => {
					tx.delete(energyTable, { session });
					return null;
				}, ctx),
		};
	});
}

/** Model provider `provider`'s models as rows (`ModelRows`, by name then id): the kind's `models` list reads them. */
export const NeuralwattModels = neuralwattPlugin.local("models", {
	version: 1,
	params: { provider: ProviderId },
	members: { rows: ModelRows },
});

/** The models `row` holds, as `catalog.ts` stored them. */
function modelsIn(row: NeuralwattProviderRow | undefined): NeuralwattModel[] {
	return (row?.models ?? []) as unknown as NeuralwattModel[];
}

/** Serves `NeuralwattModels`: provider `provider`'s models as rows, ordered by name then id. */
export function serveNeuralwattModels(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(NeuralwattModels, ({ provider }, self) => {
		const store = self.get(NeuralwattStore, {});
		const row = self.liveQuery(store.providers.one, { provider }, { first: 1 });
		const infos = self.derive([row], ([{ rows }]) => modelsIn(rows[0]).map(modelInfoOf));
		return { rows: modelRows(self, infos) };
	});
}
