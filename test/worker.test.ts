// The Neuralwatt request code on a worker (`neuralwattProvider`): pi-ai's openai-completions stream code sends the
// request through our fetch, whose tee leaves the SDK's branch intact and reports the Neuralwatt SSE comments' energy
// and billed cost (`: energy`, `: cost`) to the reporter once the stream ended. A synthetic OpenAI SSE stream answers
// the request: nothing here reaches the network.

import assert from "node:assert/strict";
import { it } from "node:test";
import { type Api, type Model, normalizeContext } from "@earendil-works/pi-roam/v1/worker";
import { NEURALWATT_BASE_URL, NEURALWATT_PROVIDER_NAME, NEURALWATT_PROVIDER_TYPE } from "../src/contract.ts";
import { JOULES_PER_WH, type TurnEnergy } from "../src/energy-stream.ts";
import { neuralwattProvider } from "../src/worker.ts";

/** Neuralwatt's `glm-5.2` as the kind's `ModelDefinitions` gives it. */
const MODEL = {
	id: "glm-5.2",
	name: "GLM 5.2",
	api: "openai-completions",
	provider: NEURALWATT_PROVIDER_TYPE,
	baseUrl: NEURALWATT_BASE_URL,
	reasoning: false,
	input: ["text"],
	cost: { input: 0.6, output: 2.2, cacheRead: 0.1, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 32_000,
} as unknown as Model<Api>;

/** One request's SSE answer: two content chunks, a usage chunk, then the Neuralwatt comments and `[DONE]`. */
const SSE = [
	'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"glm-5.2","choices":[{"index":0,"delta":{"role":"assistant","content":"Hel"},"finish_reason":null}]}\n\n',
	'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"glm-5.2","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":"stop"}]}\n\n',
	'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"glm-5.2","choices":[],"usage":{"prompt_tokens":17,"completion_tokens":64,"total_tokens":81}}\n\n',
	': energy {"energy_joules":20.44,"energy_kwh":5.679e-06,"carbon_g_co2eq":0.0002726,"grid_id":"FI"}\n',
	': mcr-session {"session_fp":"8d8fb39168e7f5d0e7582b2b","stored_through":1}\n',
	': cost {"request_cost_usd":2.8e-05,"cache_savings_usd":1.5e-05,"allowance_remaining_usd":79.6}\n',
	"data: [DONE]\n\n",
].join("");

/** An SSE response body, sent in chunks so the tee's reader splits lines across chunk boundaries. */
function sseBody(): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	const chunks = [SSE.slice(0, 90), SSE.slice(90, 250), SSE.slice(250, 520), SSE.slice(520)];
	return new ReadableStream({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
			controller.close();
		},
	});
}

it("streams through pi-ai's openai-completions code and reports the turn's energy and billed cost", async () => {
	const turns: TurnEnergy[] = [];
	const reported = Promise.withResolvers<void>();
	const provider = neuralwattProvider({
		record: (turn) => {
			turns.push(turn);
			reported.resolve();
		},
	});
	assert.equal(provider.id, NEURALWATT_PROVIDER_TYPE);
	assert.equal(provider.name, NEURALWATT_PROVIDER_NAME);
	assert.deepEqual(provider.chatApis, ["openai-completions"]);

	const requests: { url: string; auth: string | null; body: unknown }[] = [];
	const stubFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		requests.push({
			url,
			auth: headers.get("authorization"),
			body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
		});
		return new Response(sseBody(), { status: 200, headers: { "content-type": "text/event-stream" } });
	};

	const context = normalizeContext({ messages: [{ role: "user", content: "Hi", timestamp: 0 }] });
	let text = "";
	for await (const event of provider.streamSimple(MODEL, context, { apiKey: "nw-test-key", fetch: stubFetch })) {
		if (event.type === "text_delta") text += event.delta;
	}
	// pi-ai's stream code read the SDK's branch: the answer arrived whole.
	assert.equal(text, "Hello");
	assert.equal(requests.length, 1);
	assert.equal(requests[0]?.url, `${NEURALWATT_BASE_URL}/chat/completions`);
	assert.equal(requests[0]?.auth, "Bearer nw-test-key");
	assert.equal((requests[0]?.body as { model?: string } | null)?.model, "glm-5.2");
	// The tee's other branch reported the request's energy and billed (energy-derived) cost.
	await reported.promise;
	assert.equal(turns.length, 1);
	assert.equal(turns[0]?.energyWh, 20.44 / JOULES_PER_WH);
	assert.equal(turns[0]?.costUsd, 2.8e-5);
	assert.equal(turns[0]?.cacheSavingsUsd, 1.5e-5);
	assert.equal(turns[0]?.carbonGCo2eq, 0.0002726);
	assert.equal(turns[0]?.promptTokens, 17);
	assert.equal(turns[0]?.cachedTokens, 0);
	assert.equal(turns[0]?.completionTokens, 64);
	assert.equal(turns[0]?.gridId, "FI");
	assert.equal(turns[0]?.gridIntensityGco2PerKwh, 0);
	assert.equal(turns[0]?.model, "glm-5.2");
});
