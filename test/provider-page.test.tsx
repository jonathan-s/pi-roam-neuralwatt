// The Neuralwatt provider's page on page stand-ins (`/v1/testing/page`): its Settings face (the things plugin's
// `Settings` at `/w/<pi>/t/<provider>/settings`) draws the status line ("Signed in · API key", or "Sign-in required"),
// its models and when they were last refreshed with Refresh models under them, Sign in again and the prompt cache
// settings' place; without Manage nothing is offered to change; Refresh models calls the provider's method. The make
// form tells its frame what is missing ("Finish signing in first.") until a sign-in finished. Run with `node --import
// @earendil-works/pi-roam/v1/testing/page --test "test/*.test.tsx"`.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, CredentialSignIn, type FlowChoice, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	type ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	type PromptCache,
	type PromptCacheChange,
} from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	type StandInValue,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { type MakeState, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import {
	API_KEY_METHOD,
	NEURALWATT_PROVIDER_NAME,
	NEURALWATT_PROVIDER_TYPE,
	NeuralwattProvider,
	type NeuralwattProviderInput,
} from "../src/contract.ts";
import { messages } from "../src/messages.ts";
import { NeuralwattMake } from "../src/provider-parts.tsx";
import neuralwattWeb from "../src/web.tsx";

const pi: WorkspaceId = ids.workspace("pi");
const provider = ids.thing("nw1", NeuralwattProvider);
/** The kind's sign-in flow (`meridian.neuralwatt.provider`). */
const FLOW = flowOf(NeuralwattProvider);
const AT: EpochMs = ids.epochMs(1_787_000_000_000);

/** What a signed-in Neuralwatt provider's `info` says. */
const INFO: ModelProviderInfo = {
	providerType: NEURALWATT_PROVIDER_TYPE,
	providerName: NEURALWATT_PROVIDER_NAME,
	method: "api_key",
	status: "signedIn",
	catalog: { kind: "listed" },
};

/** One chat model of its live catalog. */
const MODELS: readonly ModelInfo[] = [
	{
		model: "glm-5.2" as ModelId,
		name: "GLM 5.2",
		reasoning: true,
		contextWindow: 200_000,
		cost: { input: 0.6, output: 2.2, cacheRead: 0.1, cacheWrite: 0 },
	},
];

/** When its models were last refreshed. */
const REFRESHED: ModelsRefreshedAt = { kind: "refreshed", at: AT };

/** Admits everyone: the page's person holds the provider's objects. */
const ADMIT = { admit: () => constant(allow({})) };

/** The page: what its address shows, drawn by the page host (as the chrome's frame draws it). */
function Page() {
	return <PageView current page={usePageView()} />;
}

let page: PageStandIns;
let info: StandInValue<ModelProviderInfo>;

beforeEach(async () => {
	info = standInValue<ModelProviderInfo>(INFO);
	// The provider's server, as the test plays it: its login, its catalog, its refresh time and its prompt cache.
	const providerStandIn = standIn(NeuralwattProvider, ({ self }) => ({
		info: info.watch(self),
		models: constant({ rows: [...MODELS], moreAfter: false }),
		modelsRefreshedAt: constant(REFRESHED),
		promptCache: constant<PromptCache>(DEFAULT_PROMPT_CACHE),
		authorize: async () => ({ auth: { apiKey: "nw-test" }, source: "API key" }),
		signInAgain: async () => null,
		refreshModels: async () => null,
		setPromptCache: async (change: PromptCacheChange) => ({
			retention: change.retention ?? DEFAULT_PROMPT_CACHE.retention,
			warm: change.warm ?? DEFAULT_PROMPT_CACHE.warm,
		}),
	}));
	// The person's sign-ins, as Auth serves them: the kind's one flow, one API-key method, nothing running.
	const flows: FlowChoice[] = [
		{ flow: FLOW, methods: [{ method: API_KEY_METHOD, label: messages.message("apiKey") }] },
	];
	const signInStandIn: StandIn = {
		serve: (host, calls) => {
			host.serve(
				CredentialSignIn,
				() => ({
					flows: constant(flows),
					attempt: constant(null),
					start: async () => {
						calls.record({ contract: CredentialSignIn.name, params: {}, method: "start", args: undefined });
						return "a1" as AttemptId;
					},
					answer: async () => null,
					cancel: async () => null,
				}),
				ADMIT,
			);
		},
	};
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: provider, kind: NeuralwattProvider.name, name: "Neuralwatt", ticks: ["manage"] }],
			},
			kinds: [NeuralwattProvider],
			serve: [providerStandIn, signInStandIn],
			builtIns: ["things", "transcript", "mentions", "preferences", "providers", "auth"],
			facets: [{ name: "meridian.neuralwatt", facet: neuralwattWeb }],
			address: `/w/${pi}/t/${provider}/settings`,
		},
		context,
	);
});

afterEach(() => page.close(context));

describe("the Neuralwatt provider's page", () => {
	it("draws its status, its models, when they were last refreshed, Refresh models and Sign in again, live", async () => {
		page.render(<Page />);
		// The status line under the provider's name: signed in with its API key.
		await waitFor(() =>
			assert.match(document.querySelector("[data-neuralwatt-status]")?.textContent ?? "", /Signed in · API key/),
		);
		// Its Settings part: its models ("Models 1"), when they were last refreshed and Refresh models.
		await page.screen.findByText("1");
		assert.ok(document.querySelector("[data-providers-models-open]") !== null, "the models row");
		assert.ok(document.querySelector("[data-providers-models-refreshed]") !== null, "the refresh time's row");
		const refresh = document.querySelector<HTMLElement>("[data-providers-refresh-models]");
		assert.ok(refresh !== null, "Refresh models with Manage");
		// Sign in again, offered with Manage.
		const again = document.querySelector("[data-neuralwatt-sign-in-again]");
		assert.ok(again !== null, "Sign in again with Manage");
		await waitFor(() => assert.match(again.textContent ?? "", /Sign in again/));
		// A press on Refresh models calls the provider's `refreshModels`.
		await page.user.click(refresh);
		await waitFor(() =>
			assert.ok(
				page.log.calls.some((call) => call.method === "refreshModels"),
				"refreshModels called",
			),
		);
		// The login needs signing in again: the status says so.
		info.set({ ...INFO, status: "signInAgain" });
		await waitFor(() =>
			assert.match(document.querySelector("[data-neuralwatt-status]")?.textContent ?? "", /Sign-in required/),
		);
		assert.deepEqual(page.errors, []);
	});

	it("offers nothing to change without Manage", async () => {
		page.behavior.setTicks(provider, ["read"]);
		page.render(<Page />);
		await waitFor(() =>
			assert.match(document.querySelector("[data-neuralwatt-status]")?.textContent ?? "", /Signed in · API key/),
		);
		assert.ok(document.querySelector("[data-providers-models-open]") !== null, "the models row");
		assert.ok(document.querySelector("[data-providers-models-refreshed]") !== null, "the refresh time's row");
		assert.ok(document.querySelector("[data-providers-refresh-models]") === null, "no Refresh models");
		assert.ok(document.querySelector("[data-neuralwatt-sign-in-again]") === null, "no Sign in again");
		assert.deepEqual(page.errors, []);
	});

	it("tells the make step what is missing until a sign-in finished", async () => {
		const states: MakeState<NeuralwattProviderInput>[] = [];
		function Make() {
			return (
				<NeuralwattMake
					blocked={false}
					onState={(state) => {
						states.push(state);
					}}
					workspace={pi}
				/>
			);
		}
		page.render(<Make />);
		await waitFor(() => assert.ok(states.length > 0, "the make step's state"));
		const last = states.at(-1);
		assert.equal(last?.kind, "missing");
		assert.equal(last?.kind === "missing" ? last.line : "", "Finish signing in first.");
		// Auth's form starts the kind's one API-key sign-in as it shows (`press="choices"`).
		await waitFor(() =>
			assert.ok(
				page.log.calls.some((call) => call.method === "start" && call.contract === CredentialSignIn.name),
				"start called",
			),
		);
		assert.deepEqual(page.errors, []);
	});
});
