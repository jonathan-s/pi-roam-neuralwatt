// The Neuralwatt server facet on Pi Roam's real server (`testServer`): a person's finished sign-in (an API key typed
// into the kind's sign-in flow) makes the model provider; holding it shows it signed in with its live catalog
// (GET /v1/models, stubbed at `globalThis.fetch`), a request's auth carries the stored key, Manage refreshes the
// catalog and changes the prompt cache settings, and the stored model definitions are pi-ai's definitions of the chat
// models. A session's energy is recorded by its worker's tick (the server here) and read back, refused to others; the
// quota is fetched while held and at `refreshQuota`. Every other fetch fails: nothing here reaches Neuralwatt's API.

import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	sessionOf,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { DEFAULT_PROMPT_CACHE, type ModelInfo, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	type PagePerson,
	person,
	type TestServer,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	NeuralwattProvider,
	NeuralwattQuota,
	type NeuralwattQuotaState,
	NeuralwattSessionEnergy,
	type SessionEnergy,
} from "../src/contract.ts";
import { NeuralwattStore } from "../src/store.server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/**
 * A copy of this repository outside it, its `node_modules` symlinked: `testServer` loads the plugins under test from a
 * root of their own, and Pi Roam's built-in plugins live inside this repository's `node_modules`, which would be inside
 * the plugin's folder (plugins never lie inside one another).
 */
async function copyOfRepo(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "neuralwatt-plugin-"));
	try {
		for (const entry of await readdir(ROOT)) {
			if (entry === "node_modules" || entry === ".git") continue;
			await cp(join(ROOT, entry), join(dir, entry), { recursive: true });
		}
		await symlink(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
	} catch (error) {
		await rm(dir, { recursive: true, force: true });
		throw error;
	}
	return dir;
}

let pluginRoot: string;

before(async () => {
	pluginRoot = await copyOfRepo();
});

after(async () => {
	await rm(pluginRoot, { recursive: true, force: true });
});

/** This test's session id (no session is made: only its energy object is held). */
const SESSION = ids.session("s1");

/** GET /v1/models as Neuralwatt answers it: one chat model and one classifier (left out of the chat list). */
const MODELS = [
	{
		id: "glm-5.2",
		metadata: {
			display_name: "GLM 5.2",
			pricing: { input_per_million: 0.6, output_per_million: 2.2, cached_input_per_million: 0.1 },
			capabilities: { vision: true, reasoning: true, task: "chat", reasoning_effort: true },
			limits: { max_context_length: 200_000, max_output_tokens: 32_000 },
			reasoning: { supported_efforts: ["low", "medium", "high"], accepted_efforts: ["none", "low", "high"] },
		},
	},
	{ id: "mammoth-1", metadata: { display_name: "Mammoth 1", capabilities: { task: "decision" } } },
];

/** GET /v1/quota as Neuralwatt answers it. */
const QUOTA = {
	balance: { credits_remaining_usd: 12.5 },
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
};

type Stub = {
	readonly calls: { url: string; auth: string | null }[];
	models: unknown;
	quota: unknown;
	/** What /quota answers for a given Authorization header, else `quota`. */
	quotaByAuth: Record<string, unknown>;
};

let t: TestServer;
let ann: PagePerson;
let pi: WorkspaceId;
let stub: Stub;
let realFetch: typeof globalThis.fetch;

beforeEach(async () => {
	realFetch = globalThis.fetch;
	stub = { calls: [], models: MODELS, quota: QUOTA, quotaByAuth: {} };
	// Neuralwatt's API only, in this process (the test server runs here): any other fetch fails the case.
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		if (!url.startsWith("https://api.neuralwatt.com/v1/")) throw new Error(`unexpected fetch: ${url}`);
		stub.calls.push({ url, auth: headers.get("authorization") });
		const body = url.endsWith("/models")
			? stub.models
			: url.endsWith("/quota")
				? (stub.quotaByAuth[headers.get("authorization") ?? ""] ?? stub.quota)
				: undefined;
		if (body === undefined) return new Response("not found", { status: 404 });
		return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
	}) as typeof globalThis.fetch;
	t = await testServer({ plugins: [pluginRoot] }, context);
	ann = await person(t, { name: "Ann" }, context);
	pi = (await thingsStore(t.host, context)).pi;
});

afterEach(async () => {
	globalThis.fetch = realFetch;
	try {
		await t?.close(context);
	} finally {
		// The server reported no failure in the background (the catalog's or the quota's refresh).
		assert.deepEqual(t?.errors ?? [], []);
	}
});

/** Runs `fn` as trusted server code (the server's own root: every tick a thing has). */
function asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return t.host.root(fn, context);
}

/** Runs `fn` as `who` over a link signed in as them (what their page does). */
async function as<T>(who: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const client = await t.client(who, context);
	return client.root(fn, context);
}

/** Ann signs in with the kind's flow, typing `key`, and makes Neuralwatt model provider `name` with that finished sign-in. */
async function makeProvider(key = "nw-test-key", name = "Neuralwatt"): Promise<ReturnType<typeof ids.thing>> {
	// Pi's file vault (a `one` thing, seeded when its kind registers) holds the key: wait until it is there.
	await asServer(async (ctx) => {
		const vault = (await ctx.get(OneThing, { kind: FileVaultKind.name })).thing;
		await until(vault, (id) => id !== "", within("the file vault", ctx));
	});
	const attempt = await asServer(async (ctx) => {
		const signIns = await ctx.get(CredentialSignIns, { person: ann.person });
		const started = await signIns.start({ flow: flowOf(NeuralwattProvider), method: "api_key" }, ctx);
		const asked = await until(
			signIns.attempt,
			(now) => now?.status === "working" && now.prompt !== null,
			within("the API key prompt", ctx),
		);
		if (asked?.status !== "working" || asked.prompt === null) throw new Error("the sign-in asked nothing");
		assert.equal(asked.prompt.type, "secret");
		await signIns.answer({ prompt: asked.prompt.prompt, value: key }, ctx);
		await until(
			signIns.attempt,
			(now) => now?.attempt === started && now.status === "done",
			within("the finished sign-in", ctx),
		);
		return started;
	});
	const things = await thingsStore(t.host, context);
	return things.make(
		{
			kind: NeuralwattProvider.name,
			name,
			workspace: pi,
			input: { attempt },
			by: { kind: "person", person: ann.person },
		},
		context,
	);
}

it("signs in with an API key: the provider lists its live catalog, authorizes with the key and refreshes its models", async () => {
	const provider = await makeProvider();
	await as(ann, async (ctx) => {
		const ref = await ctx.get(NeuralwattProvider.contract, { workspace: pi, thing: provider });
		const info = await until(ref.info, (now) => now.status === "signedIn", within("the provider's info", ctx));
		assert.equal(info.providerType, "neuralwatt");
		assert.equal(info.providerName, "Neuralwatt");
		assert.equal(info.method, "api_key");
		assert.deepEqual(info.catalog, { kind: "listed" });
		// Its prompt cache settings are pi's defaults.
		assert.deepEqual(ref.promptCache.value, DEFAULT_PROMPT_CACHE);
		// Manage: refresh the models now.
		await ref.refreshModels!({}, ctx);
		await until(ref.modelsRefreshedAt, (at) => at.kind === "refreshed", within("the refresh's time", ctx));
		const list = await until(ref.models, (models) => models.rows.length > 0, within("the provider's models", ctx));
		const rows: readonly ModelInfo[] = list.rows;
		assert.deepEqual(
			rows.map((row) => [row.model, row.name, row.reasoning, row.contextWindow]),
			[["glm-5.2", "GLM 5.2", true, 200_000]],
		);
		assert.deepEqual(rows[0]?.cost, { input: 0.6, output: 2.2, cacheRead: 0.1, cacheWrite: 0 });
		// Manage: change the prompt cache settings (only what is named).
		assert.deepEqual(await ref.setPromptCache!({ retention: "long" }, ctx), { retention: "long", warm: true });
		assert.deepEqual(ref.promptCache.value, { retention: "long", warm: true });
		// A reader (not its Admin) sees the login and the models, and no Manage.
		const reader = await person(t, { name: "Ben", in: [pi], role: "viewer" }, context);
		await as(reader, async (ctx) => {
			const held = await ctx.get(NeuralwattProvider.contract, { workspace: pi, thing: provider });
			assert.equal(held.info.value.status, "signedIn");
			assert.equal(held.refreshModels, undefined);
			assert.equal(held.setPromptCache, undefined);
			assert.equal(held.authorize, undefined);
		});
	});
	// The catalog was fetched with the stored key.
	assert.ok(stub.calls.some((call) => call.url.endsWith("/models") && call.auth === "Bearer nw-test-key"));
	// The request's auth (Use: the server's root holds every tick) carries the key, and no address of its own.
	const auth = await asServer(async (ctx) => {
		const ref = await ctx.get(NeuralwattProvider.contract, { workspace: pi, thing: provider });
		return ref.authorize!({}, ctx);
	});
	assert.equal(auth.auth.apiKey, "nw-test-key");
	assert.equal(auth.auth.baseUrl, undefined);
	// The model's definition (what `ModelDefinitions` serves a session's worker) is pi-ai's definition of the chat model.
	const definition = await asServer((ctx) =>
		ctx.get(NeuralwattStore, {}).then((store) =>
			// A thing of our kind is its provider's id in the store's schema.
			store.definition({ provider: provider as unknown as ProviderId, model: ids.model("glm-5.2") }, ctx),
		),
	);
	assert.deepEqual(definition, {
		id: "glm-5.2",
		name: "GLM 5.2",
		api: "openai-completions",
		provider: "neuralwatt",
		baseUrl: "https://api.neuralwatt.com/v1",
		reasoning: true,
		input: ["text", "image"],
		cost: { input: 0.6, output: 2.2, cacheRead: 0.1, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 32_000,
		thinkingLevelMap: {
			off: "none",
			minimal: null,
			low: "low",
			medium: "medium",
			high: "high",
			xhigh: null,
			max: null,
		},
		compat: { supportsReasoningEffort: true },
	});
});

it("records a session's energy, billed cost, tokens, grid and model, read back with the totals, refused to a person not in the session", async () => {
	const totals = await asServer(async (ctx) => {
		const ref = await ctx.get(NeuralwattSessionEnergy, { session: SESSION });
		const first = await ref.record!(
			{
				energyWh: 3.5,
				costUsd: 0.000028,
				cacheSavingsUsd: 0.000015,
				carbonGCo2eq: 0.00027,
				promptTokens: 100,
				cachedTokens: 20,
				completionTokens: 40,
				gridId: "FI",
				gridIntensityGco2PerKwh: 0,
				model: "glm-5.2",
			},
			ctx,
		);
		const second = await ref.record!(
			{
				energyWh: 1000,
				costUsd: 0.24,
				cacheSavingsUsd: 0.01,
				carbonGCo2eq: 0.5,
				promptTokens: 900,
				cachedTokens: 0,
				completionTokens: 100,
				gridId: "US-NW-PSCO",
				gridIntensityGco2PerKwh: 439,
				model: "deepseek-v4.1-flash",
			},
			ctx,
		);
		return { first, second };
	});
	assert.deepEqual(totals.first, {
		energyWh: 3.5,
		costUsd: 0.000028,
		cacheSavingsUsd: 0.000015,
		carbonGCo2eq: 0.00027,
		promptTokens: 100,
		cachedTokens: 20,
		completionTokens: 40,
		gridId: "FI",
		gridIntensityGco2PerKwh: 0,
		lastModel: "glm-5.2",
		turns: 1,
		lastAt: totals.first.lastAt,
	});
	const read: SessionEnergy = totals.second;
	assert.equal(read.turns, 2);
	assert.ok(Math.abs(read.costUsd - 0.240028) < 1e-9);
	assert.ok(Math.abs(read.energyWh - 1003.5) < 1e-9);
	assert.equal(read.promptTokens, 1000);
	assert.equal(read.cachedTokens, 20);
	assert.equal(read.completionTokens, 140);
	assert.equal(read.gridId, "US-NW-PSCO");
	assert.equal(read.gridIntensityGco2PerKwh, 439);
	assert.equal(read.lastModel, "deepseek-v4.1-flash");
	// The session's own worker records on it too (the tick its worker holds); a turn with no grid or model keeps the
	// last ones.
	const own = await t.host.root(
		async (ctx) => {
			const ref = await ctx.get(NeuralwattSessionEnergy, { session: SESSION });
			return ref.record!(
				{
					energyWh: 0.5,
					costUsd: 0.0002,
					cacheSavingsUsd: 0,
					carbonGCo2eq: 0,
					promptTokens: 10,
					cachedTokens: 0,
					completionTokens: 5,
					gridId: "",
					gridIntensityGco2PerKwh: 0,
					model: "",
				},
				ctx,
			);
		},
		context,
		{ principal: { kind: "worker", session: SESSION } },
	);
	assert.equal(own.turns, 3);
	assert.ok(Math.abs(own.energyWh - 1004) < 1e-9);
	assert.equal(own.promptTokens, 1010);
	assert.equal(own.completionTokens, 145);
	assert.equal(own.gridId, "US-NW-PSCO");
	assert.equal(own.gridIntensityGco2PerKwh, 439);
	assert.equal(own.lastModel, "deepseek-v4.1-flash");
	// Read back live from a fresh hold.
	const shown = await asServer(async (ctx) => {
		const ref = await ctx.get(NeuralwattSessionEnergy, { session: SESSION });
		await until(ref.turns, (value) => value === 3, within("the session's turns", ctx));
		return ref.costUsd.value;
	});
	assert.equal(shown, own.costUsd);
	// A person not in the session holds nothing.
	await assert.rejects(as(ann, async (ctx) => ctx.get(NeuralwattSessionEnergy, { session: SESSION })));
	// A worker of another session records nothing.
	await assert.rejects(
		t.host.root(
			async (ctx) => {
				const ref = await ctx.get(NeuralwattSessionEnergy, { session: SESSION });
				await ref.record!(
					{
						energyWh: 1,
						costUsd: 1,
						cacheSavingsUsd: 0,
						carbonGCo2eq: 0,
						promptTokens: 0,
						cachedTokens: 0,
						completionTokens: 0,
						gridId: "",
						gridIntensityGco2PerKwh: 0,
						model: "",
					},
					ctx,
				);
			},
			context,
			{ principal: { kind: "worker", session: ids.session("s2") } },
		),
	);
});

it("reads the account's quota while held and at refreshQuota, at most every two minutes", async () => {
	const provider = await makeProvider();
	await as(ann, async (ctx) => {
		const ref = await ctx.get(NeuralwattQuota, {
			workspace: pi,
			provider: provider as unknown as ProviderId,
		});
		const subscription = await until(ref.subscription, (value) => value !== null, within("the subscription", ctx));
		const allowance = await until(ref.allowance, (value) => value !== null, within("the allowance", ctx));
		const dailyFreeEnergy = await until(
			ref.dailyFreeEnergy,
			(value) => value !== null,
			within("the daily free energy", ctx),
		);
		const state: NeuralwattQuotaState = {
			available: ref.available.value,
			ok: ref.ok.value,
			fetchedAt: ref.fetchedAt.value,
			subscription,
			creditsRemainingUsd: await until(
				ref.creditsRemainingUsd,
				(value) => value !== null && value > 0,
				within("the credits", ctx),
			),
			allowance,
			dailyFreeEnergy,
		};
		assert.equal(state.available, true);
		assert.equal(state.ok, true);
		assert.ok(state.fetchedAt > 0);
		assert.deepEqual(state.subscription, {
			plan: "pro",
			status: "active",
			kwhIncluded: 50,
			kwhUsed: 12.5,
			kwhRemaining: 37.5,
			inOverage: false,
		});
		assert.equal(state.creditsRemainingUsd, 12.5);
		assert.deepEqual(state.allowance, {
			name: "laptop",
			limitUsd: 10,
			spentUsd: 2.5,
			remainingUsd: 7.5,
			period: "month",
			blocked: false,
		});
		assert.deepEqual(state.dailyFreeEnergy, {
			kwhIncluded: 0.15,
			kwhUsed: 0.005279,
			kwhRemaining: 0.144721,
		});
		// `refreshQuota` within two minutes of the fetch sends nothing.
		const before = stub.calls.filter((call) => call.url.endsWith("/quota")).length;
		await ref.refreshQuota!({}, ctx);
		assert.equal(stub.calls.filter((call) => call.url.endsWith("/quota")).length, before);
	});
	assert.ok(stub.calls.some((call) => call.url.endsWith("/quota") && call.auth === "Bearer nw-test-key"));
});

it("refuses the quota of a provider that does not exist, without fetching", async () => {
	await as(ann, async (ctx) => {
		const provider = ids.thing("np", NeuralwattProvider) as unknown as ProviderId;
		await assert.rejects(ctx.get(NeuralwattQuota, { workspace: pi, provider }));
	});
	assert.equal(
		stub.calls.filter((call) => call.url.endsWith("/quota")).length,
		0,
		"no quota request for a missing provider",
	);
});

it("reads each Neuralwatt provider's quota with that provider's key", async () => {
	const a = await makeProvider("nw-key-a", "Neuralwatt A");
	const b = await makeProvider("nw-key-b", "Neuralwatt B");
	stub.quotaByAuth["Bearer nw-key-b"] = { ...QUOTA, balance: { credits_remaining_usd: 99 } };
	await as(ann, async (ctx) => {
		const quotaA = await ctx.get(NeuralwattQuota, { workspace: pi, provider: a as unknown as ProviderId });
		const quotaB = await ctx.get(NeuralwattQuota, { workspace: pi, provider: b as unknown as ProviderId });
		await until(quotaA.creditsRemainingUsd, (value) => value === 12.5, within("A's quota", ctx));
		await until(quotaB.creditsRemainingUsd, (value) => value === 99, within("B's quota", ctx));
	});
	const calls = stub.calls.filter((call) => call.url.endsWith("/quota"));
	assert.ok(calls.some((call) => call.auth === "Bearer nw-key-a"));
	assert.ok(calls.some((call) => call.auth === "Bearer nw-key-b"));
});

it("admits the quota only to people the provider lets in, and its budget only to its Admin", async () => {
	const provider = await makeProvider();
	const viewer = await person(t, { name: "Ben", in: [pi], role: "viewer" }, context);
	const outsider = await person(t, { name: "Cat" }, context);
	// Its maker (its Admin) reads the quota with the budget.
	await as(ann, async (ctx) => {
		const ref = await ctx.get(NeuralwattQuota, {
			workspace: pi,
			provider: provider as unknown as ProviderId,
		});
		await until(ref.creditsRemainingUsd, (value) => value === 12.5, within("the budget", ctx));
	});
	// A viewer of the provider reads the quota without the budget.
	await as(viewer, async (ctx) => {
		const ref = await ctx.get(NeuralwattQuota, {
			workspace: pi,
			provider: provider as unknown as ProviderId,
		});
		await until(ref.allowance, (value) => value !== null, within("the allowance", ctx));
		assert.equal(ref.creditsRemainingUsd.value, null);
	});
	// A guest invited to a single session has no tick on the provider: refused.
	const things = await thingsStore(t.host, context);
	const sessionWorkspace = await things.makeWorkspace(
		{
			kind: SessionWorkspace.name,
			workspace: pi,
			name: "Shared",
			input: { model: null },
			by: { kind: "person", person: ann.person },
		},
		context,
	);
	const guest = await person(t, { name: "Dee", in: [sessionWorkspace], role: "viewer" }, context);
	await assert.rejects(
		as(guest, async (ctx) =>
			ctx.get(NeuralwattQuota, { workspace: sessionWorkspace, provider: provider as unknown as ProviderId }),
		),
	);
	// Nor has anyone with no role at all.
	await assert.rejects(
		as(outsider, async (ctx) =>
			ctx.get(NeuralwattQuota, { workspace: pi, provider: provider as unknown as ProviderId }),
		),
	);
});

it("forgets a session's energy row when the session is removed", async () => {
	const things = await thingsStore(t.host, context);
	const workspace = await things.makeWorkspace(
		{
			kind: SessionWorkspace.name,
			workspace: pi,
			name: "Brief",
			input: { model: null },
			by: { kind: "person", person: ann.person },
		},
		context,
	);
	const session = sessionOf(workspace);
	await asServer(async (ctx) => {
		const ref = await ctx.get(NeuralwattSessionEnergy, { session });
		await ref.record!(
			{
				energyWh: 1,
				costUsd: 0.01,
				cacheSavingsUsd: 0,
				carbonGCo2eq: 0,
				promptTokens: 1,
				cachedTokens: 0,
				completionTokens: 1,
				gridId: "",
				gridIntensityGco2PerKwh: 0,
				model: "glm-5.2",
			},
			ctx,
		);
	});
	await asServer(async (ctx) => {
		const ref = await ctx.get(NeuralwattSessionEnergy, { session });
		await until(ref.turns, (value) => value === 1, within("the session's turn", ctx));
	});
	await things.removeWorkspace({ workspace }, context);
	await asServer(async (ctx) => {
		const ref = await ctx.get(NeuralwattSessionEnergy, { session });
		await until(ref.turns, (value) => value === 0, within("the removed session's row", ctx));
	});
});
