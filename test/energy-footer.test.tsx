// The Neuralwatt composer footer line on page stand-ins (`/v1/testing/page`): the session's energy and billed cost,
// drawn from the hold of `NeuralwattSessionEnergy` (played here by the test's stand-in), live as the stand-in values
// change; nothing without a session or before a request was recorded; nothing from a hold the host refused. Run with
// `node --import @earendil-works/pi-roam/v1/testing/page --test "test/*.test.tsx"`.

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
import { NeuralwattSessionEnergy, type SessionEnergy } from "../contract.ts";
import { EnergyFooter, formatCost, formatEnergy } from "../energy-footer.tsx";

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
	turns: 0,
	lastAt: NO_TIME,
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
						energyWh: self.derive([state], ([value]) => value.energyWh),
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

/** The props a composer part gets for `session` (`undefined`: a new-session screen). */
function props(session: SessionId | undefined): ComposerButtonProps {
	return { where: { workspace: pi, session }, insert: () => {}, focus: () => {} };
}

let page: PageStandIns;
let energy: StandInValue<SessionEnergy>;

beforeEach(async () => {
	energy = standInValue<SessionEnergy>(NO_ENERGY);
	page = await pageStandIns({ serve: [energyStandIn(energy)] }, context);
});

afterEach(() => page.close(context));

describe("the composer footer's Neuralwatt line", () => {
	it("shows the session's energy and billed cost, live as they change", async () => {
		energy.set({ ...NO_ENERGY, energyWh: 3.42, costUsd: 0.36, turns: 2, lastAt: AT });
		page.render(<EnergyFooter {...props(session)} />);
		await page.screen.findByText("3.4 Wh · $0.36");
		assert.ok(document.querySelector("[data-neuralwatt-energy] svg") !== null, "the bolt icon shows");
		// Live: the session's next request.
		energy.set({ ...energy.value, energyWh: 5.56, costUsd: 0.61, turns: 3 });
		await page.screen.findByText("5.6 Wh · $0.61");
		assert.deepEqual(page.errors, []);
	});

	it("draws nothing on a new-session screen or before a request was recorded", async () => {
		page.render(<EnergyFooter {...props(undefined)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "nothing on a new-session screen");
		page.close(context);

		page = await pageStandIns({ serve: [energyStandIn(energy)] }, context);
		page.render(<EnergyFooter {...props(session)} />);
		await new Promise((resolve) => setTimeout(resolve, 20));
		assert.ok(document.querySelector("[data-neuralwatt-footer]") === null, "nothing before the first request");
		// The session's first request is recorded: the energy line shows.
		energy.set({ ...NO_ENERGY, energyWh: 0.02, costUsd: 0.004, turns: 1, lastAt: AT });
		await page.screen.findByText("20 mWh · $0.004");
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

	it("formats energy in Wh and mWh, and dollars as the Neuralwatt extension does", () => {
		assert.equal(formatEnergy(0), "0 Wh");
		assert.equal(formatEnergy(0.5), "500 mWh");
		assert.equal(formatEnergy(0.02), "20 mWh");
		assert.equal(formatEnergy(1.5), "1.5 Wh");
		assert.equal(formatEnergy(20), "20.0 Wh");
		assert.equal(formatCost(0), "$0");
		assert.equal(formatCost(0.36), "$0.36");
		assert.equal(formatCost(0.004), "$0.004");
		assert.equal(formatCost(0.0005), "$0.0005");
		assert.equal(formatCost(12.4), "$12.40");
	});
});
