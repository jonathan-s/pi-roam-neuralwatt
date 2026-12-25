// The Neuralwatt model provider kind on a session's worker: pi-ai's openai-completions request code for a Neuralwatt
// model, each chat completions response teed so the SSE comments' energy and billed cost are recorded on the session
// (`NeuralwattSessionEnergy`) after the stream ended. The session's totals are held as the worker for its life.

import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	type Provider,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import {
	type Api,
	hold,
	type Model,
	openAICompletionsApi,
	type ProviderStreams,
	type SimpleStreamOptions,
	type StreamOptions,
	WorkerRuntime,
	withChordHost,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import {
	NEURALWATT_PROVIDER_NAME,
	NEURALWATT_PROVIDER_TYPE,
	NeuralwattProvider,
	NeuralwattSessionEnergy,
} from "./contract.ts";
import { type TurnEnergy, withEnergyFetch } from "./energy-stream.ts";
import { neuralwattPlugin } from "./plugin.ts";

/** Where `neuralwattProvider` hands each finished request's energy and billed cost (the worker's `TurnReporter`). */
export type EnergyReporter = { record(turn: TurnEnergy): void };

/** Records each finished request's energy and billed cost on the session's totals, while the worker holds them. */
class TurnReporter implements EnergyReporter {
	#ref: Reference<typeof NeuralwattSessionEnergy> | undefined;

	attach(ref: Reference<typeof NeuralwattSessionEnergy>): void {
		this.#ref = ref;
	}

	detach(ref: Reference<typeof NeuralwattSessionEnergy>): void {
		if (this.#ref === ref) this.#ref = undefined;
	}

	/**
	 * Adds `turn` to the session's totals; a failure is reported and leaves the stream the caller's. A stream that
	 * carried no Neuralwatt comment (an error answer, a request aborted before the comments) records nothing.
	 */
	record(turn: TurnEnergy): void {
		if (turn.energy === null && turn.cost === null) return;
		const record = this.#ref?.record;
		if (record === undefined) return;
		const values = {
			energyWh: turn.energyWh,
			costUsd: turn.costUsd,
			cacheSavingsUsd: turn.cacheSavingsUsd,
			carbonGCo2eq: turn.carbonGCo2eq,
			promptTokens: turn.promptTokens,
			cachedTokens: turn.cachedTokens,
			completionTokens: turn.completionTokens,
			gridId: turn.gridId,
			gridIntensityGco2PerKwh: turn.gridIntensityGco2PerKwh,
			model: turn.model,
		};
		void Promise.resolve(record(values, BACKGROUND_CONTEXT)).catch((error: unknown) => {
			reportError("meridian.neuralwatt: recording a turn's energy", error, BACKGROUND_CONTEXT);
		});
	}
}

/**
 * pi-ai's provider for Neuralwatt's models: openai-completions requests with a fetch that tees each chat completions
 * response and reports its energy and billed cost to `reporter`. It lists no models and resolves no auth of its own:
 * the held model provider gives both (the model provider's definitions and `authorize`).
 */
export function neuralwattProvider(reporter: EnergyReporter): Provider {
	const streams: ProviderStreams = openAICompletionsApi();
	const withEnergy = (model: Model<Api>, options: StreamOptions | undefined): StreamOptions => ({
		...options,
		fetch: withEnergyFetch(
			options?.fetch ?? globalThis.fetch,
			(turn) => reporter.record(turn),
			options?.signal,
			model.id,
		),
	});
	return {
		id: NEURALWATT_PROVIDER_TYPE,
		name: NEURALWATT_PROVIDER_NAME,
		auth: { apiKey: { name: "API key", resolve: async () => undefined } },
		chatApis: ["openai-completions"],
		getModels: () => [],
		stream: (model, context, options) => streams.stream(model, context, withEnergy(model, options)),
		streamSimple: (model, context, options: SimpleStreamOptions | undefined) =>
			streams.streamSimple(model, context, { ...withEnergy(model, options) }),
	};
}

export default defineFacet((host, self) => {
	thingHarness(self, NeuralwattProvider);
	contribute(host, neuralwattPlugin.id("energy"), (part) => {
		const runtime = part.registry(WorkerRuntime);
		const reporter = new TurnReporter();
		part.open(
			async (context) => {
				// The worker holds its session's totals for its whole life: the session's id is the worker's.
				const ref = hold(
					NeuralwattSessionEnergy,
					{ session: runtime.value.session },
					withChordHost(runtime.value.host, context),
				);
				reporter.attach(ref);
				return ref;
			},
			(ref) => {
				reporter.detach(ref);
				try {
					ref.release();
				} catch {
					// Released already (the attempt's context aborted): nothing left to release.
				}
			},
		);
		part.contribute(ModelProviderCode, [
			{ kind: NeuralwattProvider.name, load: async () => neuralwattProvider(reporter) },
		]);
	});
});
