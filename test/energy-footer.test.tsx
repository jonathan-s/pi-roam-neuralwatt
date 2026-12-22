// The Neuralwatt composer footer line on page stand-ins (`/v1/testing/page`): the session's energy and billed cost and
// the account's quota, drawn from the holds of `NeuralwattSessionEnergy` and `NeuralwattQuota` (played here by the
// test's stand-ins), live as the stand-in values change; nothing without a session or before a request was recorded;
// nothing from a hold the host refused (the other line still shows); the warning on overage and a blocked key; a press
// on the quota asks the server to refresh it. Run with `node --import @earendil-works/pi-roam/v1/testing/page --test
// "test/*.test.tsx"`.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	allow,
	constant,
	BACKGROUND_CONTEXT as context,
	NO_TIME,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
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
	NeuralwattQuota,
	type NeuralwattQuotaState,
	NeuralwattSessionEnergy,
	type SessionEnergy,
} from "../contract.ts";
import { EnergyFooter, formatCost, formatEnergy } from "../energy-footer.tsx";

const pi: WorkspaceId = ids.workspace("pi");
const session: SessionId = ids.session("s1");
/** A moment, as the holds carry times. */
const AT = ids.epochMs(1_787_000_000_000);

/** A session with no recorded request yet. */
const NO_ENERGY: SessionEnergy = {
	energyJoules: 0,
	costUsd: 0,
	cacheSavingsUsd: 0,
	carbonGCo2eq: 0,
	turns: 0,
	lastAt: NO_TIME,
};

/** No Neuralwatt provider with a stored key: nothing to show. */
const NO_QUOTA: NeuralwattQuotaState = {
	available: false,
	ok: false,
	fetchedAt: NO_TIME,
	subscription: null,
	creditsRemainingUsd: 0,
	allowance: null,
};

/** Admits everyone: the page's person holds the footer's objects. */
const ADMIT = { admit: () => constant(allow({})) };

/** Stand-in for `NeuralwattSessionEnergy`: the test's value, member by member as the server's object has them. */
function energyStandIn(source: StandInValue<SessionEnergy>): StandIn {
	return {
		serve: (host) => {
			host.serve(
				NeuralwattSessionEnergy,
				(_params, _principal, _admitted, self) => {
					const state = source.watch(self);
					return {
						energyJoules: self.derive([state], ([value]) => value.energyJoules),
						costUsd: self.derive([state], ([value]) => value.costUsd),
						cacheSavingsUsd: self.derive([state], ([value]) => value.cacheSavingsUsd),
						carbonGCo2eq: self.derive([state], ([value]) => value.carbonGCo2eq),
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

/** Stand-in for `NeuralwattQuota`: the test's value, and `refreshQuota` recorded and answered. */
function quotaStandIn(source: StandInValue<NeuralwattQuotaState>): StandIn {
	return {
		serve: (host, calls) => {
			host.serve(
				NeuralwattQuota,
				(_params, _principal, _admitted, self) => {
					const state = source.watch(self);
					return {
						available: self.derive([state], ([value]) => value.available),
						ok: self.derive([state], ([value]) => value.ok),
						fetchedAt: self.derive([state], ([value]) => value.fetchedAt),
						subscription: self.derive([state], ([value]) => value.subscription),
						creditsRemainingUsd: self.derive([state], ([value]) => value.creditsRemainingUsd),
						allowance: self.derive([state], ([value]) => value.allowance),
						refreshQuota: async () => {
							calls.record({ contract: NeuralwattQuota.name, params: {}, method: "refreshQuota", args: {} });
							return null;
						},
					};
				},
				ADMIT,
			);
		},
	};
}

/** The props a composer part gets for `session` (`undefined`: a new-session screen). */
function props(session: SessionId | undefined): ComposerButtonProps {
	return { where: { workspace: pi, session }, insert: () => {}, focus: () => {} };
}

let page: PageStandIns;
let energy: StandInValue<SessionEnergy>;
let quota: StandInValue<NeuralwattQuotaState>;

beforeEach(async () => {
	energy = standInValue<SessionEnergy>(NO_ENERGY);
	quota = standInValue<NeuralwattQuotaState>(NO_QUOTA);
	page = await pageStandIns({ serve: [energyStandIn(energy), quotaStandIn(quota)] }, context);
});

afterEach(() => page.close(context));

describe("the composer footer's Neuralwatt line", () => {
	it("shows the session's energy and billed cost and the account's quota, live as they change", async () => {
		energy.set({ ...NO_ENERGY, energyJoules: 12_300, costUsd: 0.36, turns: 2, lastAt: AT });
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
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("⚡ 12.3 kJ · $0.36");
		await page.screen.findByText("pro · 28.0/33.0 kWh · $12.40 · $5.00/$20.00/month");
		// The quota's tooltip says when the last check answered.
		assert.match(
			document.querySelector<HTMLElement>("[data-neuralwatt-quota]")?.title ?? "",
			/Neuralwatt quota checked/,
		);
		// Live: the session's next request, and the account's quota as the server fetches it again.
		energy.set({ ...energy.value, energyJoules: 20_000, costUsd: 0.61, turns: 3 });
		quota.set({ ...quota.value, subscription: null, creditsRemainingUsd: 9.5, allowance: null });
		await page.screen.findByText("⚡ 20.0 kJ · $0.61");
		await page.screen.findByText("payg · $9.50");
		assert.deepEqual(page.errors, []);
	});

	it("marks an overage and a blocked key", async () => {
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: {
				plan: "pro",
				status: "active",
				kwhIncluded: 33,
				kwhUsed: 34,
				kwhRemaining: -1,
				inOverage: true,
			},
			creditsRemainingUsd: 0,
			allowance: null,
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("pro · 34.0/33.0 kWh · $0.00 · ⚠ overage");
		assert.ok(document.querySelector<HTMLElement>("[data-neuralwatt-quota]")?.hasAttribute("data-warn") === true);
		// Live: the overage cleared, the key blocked.
		quota.set({
			...quota.value,
			subscription: {
				plan: "pro",
				status: "active",
				kwhIncluded: 33,
				kwhUsed: 34,
				kwhRemaining: -1,
				inOverage: false,
			},
			allowance: {
				name: "laptop",
				limitUsd: 20,
				spentUsd: 20,
				remainingUsd: 0,
				period: "month",
				blocked: true,
			},
		});
		await page.screen.findByText("pro · 34.0/33.0 kWh · $0.00 · $0.00/$20.00/month · ⚠ blocked");
		assert.deepEqual(page.errors, []);
	});

	it("draws nothing without a session or before a request was recorded, and nothing for a refused or absent quota", async () => {
		// No session (a new-session screen) and no quota to show: nothing at all.
		page.render(<EnergyFooter {...props(undefined)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "nothing on a new-session screen");
		page.close(context);

		// A session with no recorded request yet, and no Neuralwatt provider with a key: nothing either.
		page = await pageStandIns({ serve: [energyStandIn(energy), quotaStandIn(quota)] }, context);
		page.render(<EnergyFooter {...props(session)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "nothing before the first request");
		// The quota arrives (a provider is signed in), the energy still nothing: only the quota's line shows.
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: null,
			creditsRemainingUsd: 12.4,
			allowance: null,
		});
		await page.screen.findByText("payg · $12.40");
		assert.ok(document.querySelector("[data-neuralwatt-energy]") === null, "no energy line yet");
		// The session's first request is recorded: the energy line shows.
		energy.set({ ...NO_ENERGY, energyJoules: 20, costUsd: 0.004, turns: 1, lastAt: AT });
		await page.screen.findByText("⚡ 20.0 J · $0.004");
		// The quota's provider is gone: its line goes at once.
		quota.set({ ...NO_QUOTA });
		await waitFor(() => assert.ok(document.querySelector("[data-neuralwatt-quota]") === null));
		assert.deepEqual(page.errors, []);
	});

	it("draws the rest when one hold is refused, and nothing from the refused one", async () => {
		page.behavior.failHolds(NeuralwattSessionEnergy, "the host refused the hold");
		energy.set({ ...NO_ENERGY, energyJoules: 12_300, costUsd: 0.36, turns: 1, lastAt: AT });
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: null,
			creditsRemainingUsd: 12.4,
			allowance: null,
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("payg · $12.40");
		assert.ok(document.querySelector("[data-neuralwatt-energy]") === null, "the refused hold draws nothing");
		assert.deepEqual(page.errors, []);
	});

	it("asks the server to refresh the quota on a press", async () => {
		quota.set({
			available: true,
			ok: true,
			fetchedAt: AT,
			subscription: null,
			creditsRemainingUsd: 12.4,
			allowance: null,
		});
		page.render(<EnergyFooter {...props(session)} />);
		await page.user.click(await page.screen.findByRole("button", { name: "Neuralwatt account quota" }));
		await waitFor(() =>
			assert.ok(
				page.log.calls.some((call) => call.method === "refreshQuota"),
				"refreshQuota called",
			),
		);
		assert.deepEqual(page.errors, []);
	});

	it("formats energy in J, kJ, mJ and MJ, and dollars as the Neuralwatt extension does", () => {
		assert.equal(formatEnergy(0), "0 J");
		assert.equal(formatEnergy(0.5), "500 mJ");
		assert.equal(formatEnergy(20), "20.0 J");
		assert.equal(formatEnergy(12_300), "12.3 kJ");
		assert.equal(formatEnergy(2_500_000), "2.50 MJ");
		assert.equal(formatCost(0), "$0");
		assert.equal(formatCost(0.36), "$0.36");
		assert.equal(formatCost(0.004), "$0.004");
		assert.equal(formatCost(0.0005), "$0.0005");
		assert.equal(formatCost(12.4), "$12.40");
	});
});
