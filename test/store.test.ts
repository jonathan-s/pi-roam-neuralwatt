// The server store's migrations (`store.server.ts`): a session's energy recorded at version 1 (in joules, as
// `energyJoules`) is read back at version 3 as watt-hours (`energyWh`, joules / 3600) with the detail fields at their
// defaults.

import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	EpochMs,
	epochNow,
	type Facet,
	type Host,
	int,
	method,
	nul,
	num,
	obj,
	openStore,
	type PiRoamPrincipal,
	Server,
	SessionId,
	sqliteBackend,
	union,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { SessionEnergy } from "../src/contract.ts";
import { neuralwattPlugin } from "../src/plugin.ts";
import { SessionEnergyTable, SessionEnergyTableV1 } from "../src/store.server.ts";

// Version 1's stored shape: energy in joules. Written through a store object of the same name, so it is the same table.
const OldStore = neuralwattPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		put: method(
			obj({
				session: SessionId,
				energyJoules: num(),
				costUsd: num(),
				cacheSavingsUsd: num(),
				carbonGCo2eq: num(),
				turns: int(),
				lastAt: EpochMs,
			}),
		),
	},
});

const oldFacet = defineFacet((host) => {
	host.serve(OldStore, (_params, self) => {
		const rows = self.table(SessionEnergyTableV1);
		return {
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, row);
					return null;
				}, ctx),
		};
	});
});

// The current store contract's read side over the evolved table.
const NewStore = neuralwattPlugin.local("store", {
	version: 5,
	params: {},
	members: {
		get: method(obj({ session: SessionId }), union([SessionEnergy, nul()])),
	},
});

const newFacet = defineFacet((host) => {
	host.serve(NewStore, (_params, self) => {
		const rows = self.table(SessionEnergyTable);
		return {
			get: ({ session }, ctx) => self.tx(async (tx) => (await tx.get(rows, { session })) ?? null, ctx),
		};
	});
});

/** A host on the store file at `path` with `facet` loaded, for `work`; closed after it. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: "meridian.neuralwatt", facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}

it("converts a session's version 1 energy from joules to watt-hours and fills the detail fields", async () => {
	const path = join(await mkdtemp(join(tmpdir(), "neuralwatt-")), "store.db");
	const session = ids.session("s1");
	const lastAt = epochNow();
	await on(path, oldFacet, async (host) => {
		const store = await host.get(OldStore, {}, context);
		await store.put(
			{
				session,
				energyJoules: 12600,
				costUsd: 0.02,
				cacheSavingsUsd: 0.005,
				carbonGCo2eq: 0.1,
				turns: 2,
				lastAt,
			},
			context,
		);
	});
	await on(path, newFacet, async (host) => {
		const store = await host.get(NewStore, {}, context);
		const row = await store.get({ session }, context);
		assert.deepEqual(row, {
			session,
			energyWh: 3.5,
			costUsd: 0.02,
			cacheSavingsUsd: 0.005,
			carbonGCo2eq: 0.1,
			promptTokens: 0,
			cachedTokens: 0,
			completionTokens: 0,
			gridId: "",
			gridIntensityGco2PerKwh: 0,
			lastModel: "",
			turns: 2,
			lastAt,
		});
	});
});
