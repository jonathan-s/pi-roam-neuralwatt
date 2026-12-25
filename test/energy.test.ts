// The energy tee (`energy-stream.ts`): each chat completions response is teed, the SDK's branch is left untouched and
// the other branch's Neuralwatt SSE comments (`: energy`, `: cost`, `: mcr-session`) are summed into one turn's energy
// and billed cost (`: cost`'s `request_cost_usd`), a malformed comment ignored, any other request left alone.

import assert from "node:assert/strict";
import { it } from "node:test";
import { JOULES_PER_WH, readTurnEnergy, type TurnEnergy, withEnergyFetch } from "../src/energy-stream.ts";

/** A response body sending `chunks` in order. */
function bodyOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
}

/** The SSE stream Neuralwatt sends: content chunks and the trailing comments, split across chunk boundaries. */
const SSE = [
	'data: {"id":"1","choices":[{"index":0,"delta":{"content":"Hel"}}]}\n\n',
	'data: {"id":"1","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n',
	'data: {"id":"1","choices":[],"usage":{"prompt_tokens":17,"completion_tokens":64,"total_tokens":81}}\n\n',
	': energy {"energy_joules":20.44,"energy_kwh":5.679e-06,"carbon_g_co2eq":0.0002726,"grid_id":"FI"}\n',
	': mcr-session {"session_fp":"abc","stored_through":1}\n',
	': cost {"request_cost_usd":2.8e-05,"cache_savings_usd":1.5e-05,"allowance_remaining_usd":79.6}\n',
	"data: [DONE]\n\n",
].join("");

it("tees a chat completion: the caller's branch is intact, the other sums the energy and cost comments", async () => {
	const seen: TurnEnergy[] = [];
	const reported = Promise.withResolvers<void>();
	const inner = async () =>
		new Response(bodyOf([SSE.slice(0, 120), SSE.slice(120, 380), SSE.slice(380)]), {
			status: 200,
			headers: { "content-type": "text/event-stream" },
		});
	const fetch = withEnergyFetch(
		inner,
		(turn) => {
			seen.push(turn);
			reported.resolve();
		},
		undefined,
		"glm-5.2",
	);
	const response = await fetch("https://api.neuralwatt.com/v1/chat/completions", { method: "POST" });
	assert.equal(response.status, 200);
	assert.equal(response.headers.get("content-type"), "text/event-stream");
	// The caller (the OpenAI SDK) reads every data chunk the server sent.
	const text = await response.text();
	assert.equal(text, SSE);
	await reported.promise;
	assert.equal(seen.length, 1);
	const turn = seen[0]!;
	assert.equal(turn.energyWh, 20.44 / JOULES_PER_WH);
	assert.equal(turn.carbonGCo2eq, 0.0002726);
	assert.equal(turn.costUsd, 2.8e-5);
	assert.equal(turn.cacheSavingsUsd, 1.5e-5);
	assert.equal(turn.promptTokens, 17);
	assert.equal(turn.cachedTokens, 0);
	assert.equal(turn.completionTokens, 64);
	assert.equal(turn.gridId, "FI");
	assert.equal(turn.gridIntensityGco2PerKwh, 0);
	assert.equal(turn.model, "glm-5.2");
	assert.deepEqual(turn.energy, {
		energy_joules: 20.44,
		energy_kwh: 5.679e-6,
		carbon_g_co2eq: 0.0002726,
		grid_id: "FI",
	});
	assert.deepEqual(turn.mcrSession, { session_fp: "abc", stored_through: 1 });
	assert.deepEqual(turn.cost, { request_cost_usd: 2.8e-5, cache_savings_usd: 1.5e-5, allowance_remaining_usd: 79.6 });
});

it("leaves any request that is not a chat completion untouched", async () => {
	let reported = false;
	const inner = async () =>
		new Response(bodyOf(['data: {"ok":true}\n']), { status: 200, headers: { "content-type": "text/plain" } });
	const fetch = withEnergyFetch(inner, () => {
		reported = true;
	});
	const response = await fetch("https://api.neuralwatt.com/v1/models");
	assert.equal(await response.text(), 'data: {"ok":true}\n');
	assert.equal(reported, false);
});

it("ignores malformed comments, sums several energy comments and reads a last line without its newline", async () => {
	const body = bodyOf([
		": energy {not json}\n",
		': energy {"energy_joules":10,"energy_kwh":0.001,"carbon_g_co2eq":1}\n',
		': energy {"energy_joules":5.5,"carbon_g_co2eq":0.5}\n',
		": cost {\n",
		'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":8}}}\n',
		'data: {"choices":[],"usage":{"prompt_tokens":2,"completion_tokens":1,"cache_read_input_tokens":1}}\n',
		': cost {"request_cost_usd":0.01}\n',
		': cost {"request_cost_usd":0.02,"cache_savings_usd":0.03}',
	]);
	const turn = await readTurnEnergy(body);
	assert.ok(Math.abs(turn.energyWh - 15.5 / JOULES_PER_WH) < 1e-12);
	assert.equal(turn.carbonGCo2eq, 1.5);
	assert.equal(turn.costUsd, 0.03);
	assert.equal(turn.cacheSavingsUsd, 0.03);
	assert.equal(turn.promptTokens, 12);
	assert.equal(turn.cachedTokens, 9);
	assert.equal(turn.completionTokens, 6);
});

it("answers what it read when the stream errors, and ends at once when the request was aborted", async () => {
	const encoder = new TextEncoder();
	let pulls = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			pulls += 1;
			if (pulls === 1) controller.enqueue(encoder.encode(': energy {"energy_joules":7}\n'));
			else controller.error(new Error("the stream broke"));
		},
	});
	const turn = await readTurnEnergy(body);
	assert.equal(turn.energyWh, 7 / JOULES_PER_WH);
	// An aborted request stops its tee reader: the stream is never closed by the test and the read still settles.
	const controller = new AbortController();
	controller.abort();
	const aborted = await readTurnEnergy(
		new ReadableStream<Uint8Array>({
			start() {},
		}),
		controller.signal,
	);
	assert.deepEqual([aborted.energyWh, aborted.costUsd, aborted.promptTokens, aborted.model], [0, 0, 0, ""]);
});
