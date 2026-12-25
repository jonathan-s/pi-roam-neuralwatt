// The Neuralwatt composer footer line on page stand-ins (`/v1/testing/page`): the session's energy and billed cost, a
// button opening the session's detail popover (energy, carbon footprint, grid, billed cost, requests, tokens, last
// model), drawn from the hold of `NeuralwattSessionEnergy` (played here by the test's stand-in), live as the stand-in
// values change; nothing without a session or before a request was recorded; nothing from a hold the host refused. Run
// with `node --import @earendil-works/pi-roam/v1/testing/page --test "test/*.test.tsx"`.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	NO_TIME,
	type SessionId,
	ThingPlace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	type StandInValue,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import {
	NeuralwattProvider,
	NeuralwattQuota,
	type NeuralwattQuotaState,
	NeuralwattSessionEnergy,
	type SessionEnergy,
} from "../src/contract.ts";
import {
	EnergyFooter,
	formatBilledCost,
	formatCarbon,
	formatCost,
	formatEnergy,
	formatEnergyDetail,
} from "../src/energy-footer.tsx";

const pi: WorkspaceId = ids.workspace("pi");
const session: SessionId = ids.session("s1");
/** A moment, as the holds carry times. */
const AT = ids.epochMs(1_787_000_000_000);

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

/** No Neuralwatt provider with a stored key: no account quota to show. */
const NO_QUOTA: NeuralwattQuotaState = {
	available: false,
	ok: false,
	fetchedAt: NO_TIME,
	subscription: null,
	creditsRemainingUsd: null,
	allowance: null,
	dailyFreeEnergy: null,
};

/** The model providers the test's conversations name (the footer reads the current model's provider's quota). */
const PROVIDER = ids.thing("p1", NeuralwattProvider) as unknown as ProviderId;
const PROVIDER_B = ids.thing("p2", NeuralwattProvider) as unknown as ProviderId;
const MODEL: ModelChoice = { provider: PROVIDER, model: ids.model("glm-5.2"), thinking: "medium" };

/** What the test's conversations hold: a model choice, a subagent's name (null: not a subagent), archived. */
type ChoiceState = { model: ModelChoice | null; name: string | null; archived: boolean };
const CHOICE: ChoiceState = { model: MODEL, name: null, archived: false };

/** Admits everyone: the page's person holds the footer's objects. */
const ADMIT = { admit: () => constant(allow({})) };

/** Admits the quota's reader without its management grant. */
const QUOTA_ADMIT = { admit: () => constant(allow({ budget: false })) };

/** Stand-in for `NeuralwattSessionEnergy`: the test's value, member by member as the server's object has them. */
function energyStandIn(source: StandInValue<SessionEnergy>): StandIn {
	return {
		serve: (host) => {
			host.serve(
				NeuralwattSessionEnergy,
				(_params, _principal, _admitted, self) => {
					const state = source.watch(self);
					return {
						energyWh: self.derive([state], ([value]) => value.energyWh),
						costUsd: self.derive([state], ([value]) => value.costUsd),
						cacheSavingsUsd: self.derive([state], ([value]) => value.cacheSavingsUsd),
						carbonGCo2eq: self.derive([state], ([value]) => value.carbonGCo2eq),
						promptTokens: self.derive([state], ([value]) => value.promptTokens),
						cachedTokens: self.derive([state], ([value]) => value.cachedTokens),
						completionTokens: self.derive([state], ([value]) => value.completionTokens),
						gridId: self.derive([state], ([value]) => value.gridId),
						gridIntensityGco2PerKwh: self.derive([state], ([value]) => value.gridIntensityGco2PerKwh),
						lastModel: self.derive([state], ([value]) => value.lastModel),
						turns: self.derive([state], ([value]) => value.turns),
						lastAt: self.derive([state], ([value]) => value.lastAt),
						record: async () => source.value,
					};
				},
				ADMIT,
			);
		},
	};
}

/** Stand-in for `NeuralwattQuota`: the test's value, member by member as the server's object has them; `seen` gets each hold's params. */
function quotaStandIn(
	source: StandInValue<NeuralwattQuotaState>,
	seen: (params: { workspace: WorkspaceId; provider: ProviderId }) => void,
): StandIn {
	return {
		serve: (host) => {
			host.serve(
				NeuralwattQuota,
				(params, _principal, _admitted, self) => {
					seen(params);
					const state = source.watch(self);
					return {
						available: self.derive([state], ([value]) => value.available),
						ok: self.derive([state], ([value]) => value.ok),
						fetchedAt: self.derive([state], ([value]) => value.fetchedAt),
						subscription: self.derive([state], ([value]) => value.subscription),
						creditsRemainingUsd: self.derive([state], ([value]) => value.creditsRemainingUsd),
						allowance: self.derive([state], ([value]) => value.allowance),
						dailyFreeEnergy: self.derive([state], ([value]) => value.dailyFreeEnergy),
						refreshQuota: async () => null,
					};
				},
				QUOTA_ADMIT,
			);
		},
	};
}

/** Stand-in for `ThingPlace`: the provider's place (the workspace its ticks are read at). */
function placeStandIn(source: StandInValue<WorkspaceId>): StandIn {
	return {
		serve: (host) => {
			host.serve(
				ThingPlace,
				(_params, _principal, _admitted, self) => {
					const state = source.watch(self);
					return { workspace: self.derive([state], ([value]) => value) };
				},
				ADMIT,
			);
		},
	};
}

/** Stand-in for `ConversationChoice`: the test's conversation state, recording each hold's params. */
function choiceStandIn(
	source: StandInValue<ChoiceState>,
	seen: (params: { session: SessionId; conversation: ConversationKey }) => void,
): StandIn {
	return {
		serve: (host) => {
			host.serve(
				ConversationChoice,
				(params, _principal, _admitted, self) => {
					seen(params);
					const state = source.watch(self);
					return {
						model: self.derive([state], ([value]) => value.model),
						name: self.derive([state], ([value]) => value.name),
						archived: self.derive([state], ([value]) => value.archived),
					};
				},
				ADMIT,
			);
		},
	};
}

/** The props a composer part gets for `session` (`undefined`: a new-session screen). */
function props(session: SessionId | undefined): ComposerButtonProps {
	return {
		where: {
			workspace: pi,
			session,
			conversation: session === undefined ? undefined : ids.conversation("1"),
		},
		insert: () => {},
		focus: () => {},
	};
}

/** The value of the detail popover's row named `label` (`null`: no such row). */
function rowValue(label: string): string | null {
	const rows = [...document.querySelectorAll<HTMLElement>("[data-neuralwatt-detail] dl > div")];
	const row = rows.find((each) => each.querySelector("dt")?.textContent === label);
	return row?.querySelector("dd")?.textContent ?? null;
}

let page: PageStandIns;
let energy: StandInValue<SessionEnergy>;
let quota: StandInValue<NeuralwattQuotaState>;
let place: StandInValue<WorkspaceId>;
let choice: StandInValue<ChoiceState>;
let quotaParams: { workspace: WorkspaceId; provider: ProviderId }[];

beforeEach(async () => {
	energy = standInValue<SessionEnergy>(NO_ENERGY);
	quota = standInValue<NeuralwattQuotaState>(NO_QUOTA);
	place = standInValue<WorkspaceId>(pi);
	choice = standInValue<ChoiceState>(CHOICE);
	quotaParams = [];
	page = await pageStandIns(
		{
			serve: [
				energyStandIn(energy),
				quotaStandIn(quota, (params) => quotaParams.push(params)),
				placeStandIn(place),
				choiceStandIn(choice, () => {}),
			],
		},
		context,
	);
});

afterEach(() => page.close(context));

describe("the composer footer's Neuralwatt line", () => {
	it("shows the session's energy and billed cost, live as they change, and opens its detail on a press", async () => {
		energy.set({
			...NO_ENERGY,
			energyWh: 0.003071,
			costUsd: 0,
			carbonGCo2eq: 0.37451,
			turns: 13,
			promptTokens: 21_766,
			cachedTokens: 259_456,
			completionTokens: 7_076,
			gridId: "US-NW-PSCO",
			gridIntensityGco2PerKwh: 439,
			lastModel: "deepseek-v4.1-flash",
			lastAt: AT,
		});
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: {
				plan: "pro",
				status: "active",
				kwhIncluded: 33,
				kwhUsed: 28,
				kwhRemaining: 5,
				inOverage: false,
			},
			creditsRemainingUsd: 12.4,
			allowance: {
				name: "laptop",
				limitUsd: 20,
				spentUsd: 15,
				remainingUsd: 5,
				period: "month",
				blocked: false,
			},
			dailyFreeEnergy: { kwhIncluded: 0.15, kwhUsed: 0.005279, kwhRemaining: 0.144721 },
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("3 mWh · $0");
		assert.ok(document.querySelector("[data-neuralwatt-energy] svg") !== null, "the bolt icon shows");
		// A press opens the detail popover with every figure.
		await page.user.click(await page.screen.findByRole("button", { name: "Session energy and billed cost" }));
		await waitFor(() => assert.ok(document.querySelector("[data-neuralwatt-detail]") !== null));
		await page.screen.findByText("Neuralwatt stats");
		assert.equal(rowValue("Energy"), "3.071 mWh");
		assert.equal(rowValue("Carbon footprint"), "374.51 mg CO₂e");
		assert.equal(rowValue("Grid"), "US-NW-PSCO · 439 g CO₂/kWh");
		assert.equal(rowValue("Billed cost"), "$0.00");
		assert.equal(rowValue("Requests"), "13");
		assert.equal(rowValue("Input tokens"), "21,766");
		assert.equal(rowValue("Cached input"), "259,456");
		assert.equal(rowValue("Output tokens"), "7,076");
		assert.equal(rowValue("Last model"), "deepseek-v4.1-flash");
		assert.equal(rowValue("Free energy left"), "144.7 Wh");
		assert.equal(rowValue("Energy remaining"), "5000.0 Wh");
		assert.equal(rowValue("Allowance remaining"), "$5.00");
		assert.equal(rowValue("Budget remaining"), "$12.40");
		// Live: the session's next request.
		energy.set({ ...energy.value, energyWh: 5.56, costUsd: 0.61, turns: 14 });
		await page.screen.findByText("5.6 Wh · $0.61");
		assert.equal(rowValue("Requests"), "14");
		assert.deepEqual(page.errors, []);
	});

	it("draws nothing on a new-session screen or before a request was recorded", async () => {
		page.render(<EnergyFooter {...props(undefined)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "nothing on a new-session screen");
		page.close(context);

		page = await pageStandIns(
			{
				serve: [
					energyStandIn(energy),
					quotaStandIn(quota, (params) => quotaParams.push(params)),
					placeStandIn(place),
					choiceStandIn(choice, () => {}),
				],
			},
			context,
		);
		page.render(<EnergyFooter {...props(session)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "nothing before the first request");
		// The session's first request is recorded: the energy line shows.
		energy.set({ ...NO_ENERGY, energyWh: 0.02, costUsd: 0.004, turns: 1, lastAt: AT });
		await page.screen.findByText("20 mWh · $0.004");
		assert.deepEqual(page.errors, []);
	});

	it("reads the quota of the provider of the session's current model", async () => {
		energy.set({ ...NO_ENERGY, energyWh: 3.42, costUsd: 0.36, turns: 1, lastAt: AT });
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: null,
			creditsRemainingUsd: 12.4,
			allowance: null,
			dailyFreeEnergy: { kwhIncluded: 0.15, kwhUsed: 0.005279, kwhRemaining: 0.144721 },
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("3.4 Wh · $0.36");
		await waitFor(() => assert.ok(quotaParams.some((params) => params.provider === PROVIDER)));
		// The conversation's model moves to another provider: its quota is requested instead.
		choice.set({ ...CHOICE, model: { ...MODEL, provider: PROVIDER_B } });
		await waitFor(() => assert.ok(quotaParams.some((params) => params.provider === PROVIDER_B)));
		// No model chosen: no provider, so no quota (the account rows draw the dash).
		choice.set({ ...CHOICE, model: null });
		quota.set({ ...NO_QUOTA });
		await page.user.click(await page.screen.findByRole("button", { name: "Session energy and billed cost" }));
		await waitFor(() => assert.ok(document.querySelector("[data-neuralwatt-detail]") !== null));
		await waitFor(() => assert.equal(rowValue("Free energy left"), "—"));
		assert.equal(rowValue("Budget remaining"), null);
		assert.deepEqual(page.errors, []);
	});

	it("hides Budget remaining unless the caller manages the provider", async () => {
		energy.set({ ...NO_ENERGY, energyWh: 3.42, costUsd: 0.36, turns: 1, lastAt: AT });
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: null,
			creditsRemainingUsd: null,
			allowance: null,
			dailyFreeEnergy: { kwhIncluded: 0.15, kwhUsed: 0.005279, kwhRemaining: 0.144721 },
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("3.4 Wh · $0.36");
		await page.user.click(await page.screen.findByRole("button", { name: "Session energy and billed cost" }));
		await waitFor(() => assert.ok(document.querySelector("[data-neuralwatt-detail]") !== null));
		assert.equal(rowValue("Free energy left"), "144.7 Wh");
		assert.equal(rowValue("Budget remaining"), null);
		// Its Admin sees the budget.
		quota.set({ ...quota.value, creditsRemainingUsd: 12.4 });
		await waitFor(() => assert.equal(rowValue("Budget remaining"), "$12.40"));
		assert.deepEqual(page.errors, []);
	});

	it("shows free energy left without a subscription or allowance, and — when the quota has none", async () => {
		energy.set({ ...NO_ENERGY, energyWh: 3.42, costUsd: 0.36, turns: 1, lastAt: AT });
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: null,
			creditsRemainingUsd: 12.4,
			allowance: null,
			dailyFreeEnergy: { kwhIncluded: 0.15, kwhUsed: 0.005279, kwhRemaining: 0.144721 },
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("3.4 Wh · $0.36");
		await page.user.click(await page.screen.findByRole("button", { name: "Session energy and billed cost" }));
		await waitFor(() => assert.ok(document.querySelector("[data-neuralwatt-detail]") !== null));
		assert.equal(rowValue("Free energy left"), "144.7 Wh");
		assert.equal(rowValue("Energy remaining"), null);
		assert.equal(rowValue("Allowance remaining"), null);
		assert.equal(rowValue("Budget remaining"), "$12.40");
		// The quota's provider is gone: the rows draw the dash.
		quota.set({ ...NO_QUOTA });
		await waitFor(() => assert.equal(rowValue("Free energy left"), "—"));
		assert.equal(rowValue("Budget remaining"), null);
		assert.deepEqual(page.errors, []);
	});

	it("draws nothing when the hold is refused", async () => {
		page.behavior.failHolds(NeuralwattSessionEnergy, "the host refused the hold");
		energy.set({ ...NO_ENERGY, energyWh: 3.42, costUsd: 0.36, turns: 1, lastAt: AT });
		page.render(<EnergyFooter {...props(session)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "the refused hold draws nothing");
		assert.deepEqual(page.errors, []);
	});

	it("formats the line's energy in Wh and mWh, the detail's energy, carbon and cost, and the cost as the extension does", () => {
		assert.equal(formatEnergy(0), "0 Wh");
		assert.equal(formatEnergy(0.5), "500 mWh");
		assert.equal(formatEnergy(0.02), "20 mWh");
		assert.equal(formatEnergy(1.5), "1.5 Wh");
		assert.equal(formatEnergy(20), "20.0 Wh");
		assert.equal(formatEnergyDetail(0), "0 mWh");
		assert.equal(formatEnergyDetail(0.003071), "3.071 mWh");
		assert.equal(formatEnergyDetail(1.2), "1.200 Wh");
		assert.equal(formatCarbon(0), "0 mg CO₂e");
		assert.equal(formatCarbon(0.37451), "374.51 mg CO₂e");
		assert.equal(formatCarbon(1.2), "1.20 g CO₂e");
		assert.equal(formatBilledCost(0), "$0.00");
		assert.equal(formatBilledCost(0.0032), "$0.0032");
		assert.equal(formatBilledCost(12.4), "$12.40");
		assert.equal(formatCost(0), "$0");
		assert.equal(formatCost(0.36), "$0.36");
		assert.equal(formatCost(0.004), "$0.004");
		assert.equal(formatCost(0.0005), "$0.0005");
		assert.equal(formatCost(12.4), "$12.40");
	});
});
