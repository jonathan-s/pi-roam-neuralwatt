// The Neuralwatt provider's page parts (its `thingPage` in `web.tsx`): the make form (Auth's sign-in form over the
// kind's API-key flow, the attempt the make adopts), the status line under its name on the Settings face (signed in, or
// sign-in required) and its Settings part: its models (`ModelsRow`), when they were last refreshed with Refresh models
// under them (`ModelsRefreshedRow`), Sign in again (Auth's form pressing a row, the finished attempt handed to Manage's
// `signInAgain`) and its prompt cache settings (`PromptCacheSettings`). Those three rows are the providers plugin's
// component tokens (`/v1/web/providers`), the same ones the built-in model providers' Settings part draws; Refresh
// models, Sign in again and the prompt cache changes only with Manage, never where the part is shown read only.

import { Stack, Text } from "@earendil-works/elanor-react";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ErrorLine,
	type MakeProps,
	RefreshIcon,
	RowList,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { NEURALWATT_PROVIDER_NAME, NeuralwattProvider, type NeuralwattProviderInput } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./provider-parts.module.css";

/** The kind's one sign-in flow (`meridian.neuralwatt.provider`). */
const FLOW = flowOf(NeuralwattProvider);

/** What the Settings part reads: its login, its models, when they were refreshed and its prompt cache settings. */
export const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "promptCache"] as const;

/** What the status line reads: its login. */
export const STATUS_READ = ["info"] as const;

/**
 * The kind's make step: the person signs in with their Neuralwatt API key (`SignInForm` over the kind's flow), and the
 * frame makes the provider with the finished attempt's id (`input: { attempt }`); Make stays held until a sign-in
 * finished ("Finish signing in first."). While the frame makes it (`blocked`) the form takes no input.
 */
export function NeuralwattMake({ onState, blocked }: MakeProps<NeuralwattProviderInput>) {
	const { t } = useMessages(messages);
	const [done, setDone] = useState<AttemptId | undefined>(undefined);
	useMakeState(
		onState,
		() =>
			done === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt: done } },
		[done, t],
	);
	return (
		<div data-neuralwatt-make={blocked ? "blocked" : ""} inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={FLOW}
					name={NEURALWATT_PROVIDER_NAME}
					onDone={setDone}
					onUndone={() => setDone(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

/**
 * The one-line status under the provider's name on its Settings face: signed in with its API key (a green dot), or
 * that it needs signing in again (a warning dot).
 */
export function NeuralwattStatus({ held }: ThingSettingsProps<typeof NeuralwattProvider, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const { info } = held.data;
	const status = info.status === "signInAgain" ? t("signInNeeded") : t("signedInHow", t("methodApiKey"));
	return (
		<Stack gap="xxSmall">
			<Text data-neuralwatt-status={info.status}>
				<span className={styles.dot} data-ok={info.status === "signedIn" ? "" : undefined} />
				{status}
			</Text>
		</Stack>
	);
}

/**
 * The provider's Settings part: its models and when they were last refreshed (Refresh models with Manage), Sign in
 * again (an attempt of the kind's flow handed to Manage's `signInAgain`) and its prompt cache settings. Shown read only
 * (from above) nothing here changes anything.
 */
export function NeuralwattSettings({
	thing,
	held,
	readOnly,
}: ThingSettingsProps<typeof NeuralwattProvider, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, promptCache } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const refreshModels = manage?.refreshModels;
	const signInAgain = manage?.signInAgain;
	// Its own action: a refresh out never makes Sign in again busy, nor the other way round.
	const refreshing = useAction(manage);
	const signingIn = useAction(held);
	return (
		<div className={styles.settings} data-neuralwatt-settings="">
			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refresh={
						refreshModels === undefined
							? undefined
							: {
									run: () => void refreshing.run((ctx) => refreshModels({}, ctx)),
									pending: refreshing.pending,
								}
					}
					refreshedAt={modelsRefreshedAt}
				/>
			</RowList>
			<ErrorLine text={refreshing.error} />
			{signInAgain === undefined ? null : (
				<div className={styles.again} data-neuralwatt-sign-in-again="">
					<SignInForm
						flow={FLOW}
						Icon={RefreshIcon}
						label={t("signInAgain")}
						name={NEURALWATT_PROVIDER_NAME}
						onDone={(attempt) => void signingIn.run((ctx) => signInAgain({ attempt }, ctx))}
						press="row"
					/>
					<ErrorLine text={signingIn.error} />
				</div>
			)}
			<PromptCacheSettings provider={thing} promptCache={promptCache} set={manage?.setPromptCache} />
		</div>
	);
}
