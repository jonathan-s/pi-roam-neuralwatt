// The Neuralwatt line in the composer footer: the session's energy and billed cost (bolt icon, `5.7 Wh · $0.36`), a
// button opening the session's detail popover (energy, carbon footprint, grid, billed cost, requests, tokens, last
// model). It is a part in the transcript's `footer` slot (`web.tsx`), drawn in the row below the composer's field
// beside the model pickers and the figures. The session's energy comes from `NeuralwattSessionEnergy` (its worker's
// tick records it). A new-session screen (`where.session` none), a session with no recorded request yet and a hold
// that is loading, refused or failed draw nothing.

import { formatNumber, ThingPlace } from "@earendil-works/pi-roam/v1";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { BoltIcon, Popover, useHeld, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import {
	ENERGY_READ,
	NeuralwattQuota,
	type NeuralwattQuotaState,
	NeuralwattSessionEnergy,
	QUOTA_READ,
	type SessionEnergy,
} from "./contract.ts";
import styles from "./energy-footer.module.css";
import { messages } from "./messages.ts";

/** The grid intensity's format: at most one decimal (`439 g CO₂/kWh`). */
const INTENSITY: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };

/** What the footer reads of its conversation: the model, whose provider's quota the detail shows. */
const CHOICE_READ = ["model"] as const;

/** What it reads of the provider: where it lives (the workspace its ticks are read at). */
const PLACE_READ = ["workspace"] as const;

/**
 * The energy only in Wh or mWh: mWh under a watt-hour, Wh from there (`5.7 Wh`), none for mWh and one decimal for
 * Wh; `0 Wh` for nothing.
 */
export function formatEnergy(wh: number): string {
	if (!(wh > 0)) return "0 Wh";
	if (wh < 1) return `${(wh * 1000).toFixed(0)} mWh`;
	return `${wh.toFixed(1)} Wh`;
}

/**
 * The energy in the detail popover: mWh under a watt-hour with three decimals (`3.071 mWh`), Wh from there
 * (`1.234 Wh`).
 */
export function formatEnergyDetail(wh: number): string {
	if (!(wh > 0)) return "0 mWh";
	if (wh < 1) return `${(wh * 1000).toFixed(3)} mWh`;
	return `${wh.toFixed(3)} Wh`;
}

/**
 * The carbon footprint in the detail popover: mg CO₂e under a gram (`374.51 mg CO₂e`), grams from there
 * (`1.20 g CO₂e`).
 */
export function formatCarbon(grams: number): string {
	if (!(grams > 0)) return "0 mg CO₂e";
	if (grams < 1) return `${(grams * 1000).toFixed(2)} mg CO₂e`;
	return `${grams.toFixed(2)} g CO₂e`;
}

/**
 * The cost in dollars, as the Neuralwatt pi extension formats it: `$0` for nothing, exponential under a millionth,
 * six decimals under a cent and four under a dollar (trailing zeroes dropped: `$0.36`), else two decimals (`$12.40`).
 */
export function formatCost(usd: number): string {
	if (usd === 0) return "$0";
	if (usd < 0.000001) return `$${usd.toExponential(1)}`;
	if (usd < 0.01) return `$${usd.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
	if (usd < 1) return `$${usd.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}`;
	return `$${usd.toFixed(2)}`;
}

/** The billed cost in the detail popover: two decimals (`$0.00`), four under a cent (`$0.0032`). */
export function formatBilledCost(usd: number): string {
	if (!(usd > 0)) return "$0.00";
	if (usd < 0.01) return `$${usd.toFixed(4)}`;
	return `$${usd.toFixed(2)}`;
}

/** The grid line of the detail popover: its id and its intensity (`US-NW-PSCO · 439 g CO₂/kWh`), `—` without either. */
function gridLine(gridId: string, intensity: number): string {
	const parts: string[] = [];
	if (gridId !== "") parts.push(gridId);
	if (intensity > 0) parts.push(`${formatNumber(intensity, INTENSITY)} g CO₂/kWh`);
	return parts.length === 0 ? "—" : parts.join(" · ");
}

/** What the detail popover shows (the read members of `ENERGY_READ`). */
type Detail = Pick<
	SessionEnergy,
	| "energyWh"
	| "costUsd"
	| "carbonGCo2eq"
	| "turns"
	| "promptTokens"
	| "cachedTokens"
	| "completionTokens"
	| "gridId"
	| "gridIntensityGco2PerKwh"
	| "lastModel"
>;

/** One row of the detail popover: its label and its value at the end. */
function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
	return (
		<div>
			<dt>{label}</dt>
			<dd>{children}</dd>
		</div>
	);
}

/** The session's energy in detail and the account's energy and allowance (see the file's head). */
function EnergyDetail({
	detail,
	account,
}: {
	readonly detail: Detail;
	readonly account: NeuralwattQuotaState | undefined;
}) {
	const { t } = useMessages(messages);
	const quota = account?.available === true ? account : undefined;
	const free = quota?.dailyFreeEnergy ?? null;
	const subscription = quota?.subscription ?? null;
	const allowance = quota?.allowance ?? null;
	return (
		<section className={styles.section} data-neuralwatt-detail="">
			<header className={styles.head}>
				<Popover.Title className={styles.title}>
					<BoltIcon aria-hidden="true" className={styles.bolt} size={16} />
					{t("energyDetail")}
				</Popover.Title>
			</header>
			<dl className={styles.rows}>
				<Row label={t("rowEnergy")}>{formatEnergyDetail(detail.energyWh)}</Row>
				<Row label={t("rowCarbon")}>{formatCarbon(detail.carbonGCo2eq)}</Row>
				<Row label={t("rowGrid")}>{gridLine(detail.gridId, detail.gridIntensityGco2PerKwh)}</Row>
				<Row label={t("rowCost")}>{formatBilledCost(detail.costUsd)}</Row>
				<Row label={t("rowRequests")}>{formatNumber(detail.turns)}</Row>
				<Row label={t("rowInputTokens")}>{formatNumber(detail.promptTokens)}</Row>
				<Row label={t("rowCachedInput")}>{formatNumber(detail.cachedTokens)}</Row>
				<Row label={t("rowOutputTokens")}>{formatNumber(detail.completionTokens)}</Row>
				<Row label={t("rowLastModel")}>{detail.lastModel === "" ? "—" : detail.lastModel}</Row>
				<Row label={t("rowFreeEnergy")}>{free === null ? "—" : formatEnergy(free.kwhRemaining * 1000)}</Row>
				{subscription === null ? null : (
					<Row label={t("rowEnergyRemaining")}>{formatEnergy(subscription.kwhRemaining * 1000)}</Row>
				)}
				{allowance === null ? null : (
					<Row label={t("rowAllowanceRemaining")}>{formatBilledCost(allowance.remainingUsd)}</Row>
				)}
				{quota === undefined || quota.creditsRemainingUsd === null ? null : (
					<Row label={t("rowBudgetRemaining")}>{formatBilledCost(quota.creditsRemainingUsd)}</Row>
				)}
			</dl>
		</section>
	);
}

/** The Neuralwatt energy line and its detail popover (see the file's head). */
export function EnergyFooter({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const session = where.session;
	const conversation = where.conversation;
	// Every hook is taken on every render (no hook is conditional): a new-session screen holds neither a session's
	// energy nor a conversation.
	const energy = useHeld(NeuralwattSessionEnergy, session === undefined ? undefined : { session }, ENERGY_READ);
	const choice = useHeld(
		ConversationChoice,
		session === undefined || conversation === undefined ? undefined : { session, conversation },
		CHOICE_READ,
	);
	// The session's current model names its provider: the detail reads that provider's account quota at the
	// provider's own place (its ticks are read there, not at the session's place below).
	const provider = choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
	const place = useHeld(ThingPlace, provider === undefined ? undefined : { thing: provider }, PLACE_READ);
	const workspace = place.kind === "ready" ? place.held.data.workspace : "";
	const held = useHeld(
		NeuralwattQuota,
		provider === undefined || workspace === "" ? undefined : { workspace, provider },
		QUOTA_READ,
	);
	// Every read member of the quota hold is touched on each ready answer (a read member never used warns on the page).
	const quota = held.kind !== "ready" ? undefined : held.held.data;
	const account: NeuralwattQuotaState | undefined =
		quota === undefined
			? undefined
			: {
					available: quota.available,
					ok: quota.ok,
					fetchedAt: quota.fetchedAt,
					subscription: quota.subscription,
					creditsRemainingUsd: quota.creditsRemainingUsd,
					allowance: quota.allowance,
					dailyFreeEnergy: quota.dailyFreeEnergy,
				};
	if (session === undefined || energy.kind !== "ready") return null;
	// Every read member is touched on the ready answer (a read member never used warns on the page): the line reads
	// energyWh and costUsd, the detail the rest.
	const {
		energyWh,
		costUsd,
		carbonGCo2eq,
		turns,
		promptTokens,
		cachedTokens,
		completionTokens,
		gridId,
		gridIntensityGco2PerKwh,
		lastModel,
	} = energy.held.data;
	if (!(energyWh > 0 || costUsd > 0)) return null;
	const detail: Detail = {
		energyWh,
		costUsd,
		carbonGCo2eq,
		turns,
		promptTokens,
		cachedTokens,
		completionTokens,
		gridId,
		gridIntensityGco2PerKwh,
		lastModel,
	};
	return (
		<span className={styles.footer} data-neuralwatt-footer="">
			<Popover.Root popup={popup}>
				<Popover.Trigger
					aria-label={t("energyLabel")}
					className={styles.energy}
					data-neuralwatt-energy=""
					title={t("energyLabel")}
				>
					<BoltIcon aria-hidden="true" className={styles.bolt} size={16} />
					{formatEnergy(energyWh)} · {formatCost(costUsd)}
				</Popover.Trigger>
				<Popover.Portal>
					<Popover.Positioner align="start" side="top" sideOffset={4}>
						<Popover.Popup data-neuralwatt-popup="">
							<EnergyDetail account={account} detail={detail} />
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
		</span>
	);
}
