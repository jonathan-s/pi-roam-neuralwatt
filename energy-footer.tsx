// The Neuralwatt line in the composer footer: the session's energy and billed cost (`⚡ 12.3 kJ · $0.36`) and the
// account's quota (`pro · 28.0/33.0 kWh · $12.40`, the key's allowance beside them; a warning when in overage or
// blocked). It is a part in the transcript's `footer` slot (`web.tsx`), drawn in the row below the composer's field
// beside the model pickers and the figures. A session's energy comes from `NeuralwattSessionEnergy` (its worker's tick
// records it); the quota from `NeuralwattQuota` (fetched while held, every two minutes on the server). A new-session
// screen (`where.session` none), a session with no recorded request yet, a hold that is loading, refused or failed
// and a quota with no provider to read (`available` false) draw nothing.

import { formatTime } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ReactNode } from "react";
import { ENERGY_READ, NeuralwattQuota, NeuralwattSessionEnergy, QUOTA_READ } from "./contract.ts";
import styles from "./energy-footer.module.css";
import { messages } from "./messages.ts";

/** How the last quota check's time shows in the quota's tooltip: one options object, one formatter per language. */
const CHECKED: Intl.DateTimeFormatOptions = { timeStyle: "short" };

/**
 * The energy in the largest unit that keeps it readable: mJ under a joule, J under a kilojoule, kJ under a megajoule,
 * MJ above (`12.3 kJ`), one decimal for J and kJ, hundredths for MJ and none for mJ; `0 J` for nothing.
 */
export function formatEnergy(joules: number): string {
	if (!(joules > 0)) return "0 J";
	if (joules < 1) return `${(joules * 1000).toFixed(0)} mJ`;
	if (joules < 1000) return `${joules.toFixed(1)} J`;
	if (joules < 1_000_000) return `${(joules / 1000).toFixed(1)} kJ`;
	return `${(joules / 1_000_000).toFixed(2)} MJ`;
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

/** Dollars with two decimals, as the quota shows its credits and allowance (`$12.40`). */
function dollars(usd: number): string {
	return `$${usd.toFixed(2)}`;
}

/** Kilowatt-hours with one decimal (`28.0`). */
function kwh(value: number): string {
	return value.toFixed(1);
}

/** The Neuralwatt energy and quota line (see the file's head). */
export function EnergyFooter({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const session = where.session;
	// Both holds are taken on every render (no hook is conditional): a new-session screen holds no session energy, and
	// the quota needs no session at all.
	const energy = useHeld(NeuralwattSessionEnergy, session === undefined ? undefined : { session }, ENERGY_READ);
	const quota = useHeld(NeuralwattQuota, {}, QUOTA_READ);
	const ready = quota.kind === "ready" ? quota.held : undefined;
	const refreshing = useAction(ready);

	let energyNode: ReactNode = null;
	if (session !== undefined && energy.kind === "ready") {
		// Both read members are touched on every ready answer (a read member never used warns on the page).
		const { energyJoules, costUsd } = energy.held.data;
		if (energyJoules > 0 || costUsd > 0) {
			energyNode = (
				<span className={styles.energy} data-neuralwatt-energy="" title={t("energyLabel")}>
					⚡ {formatEnergy(energyJoules)} · {formatCost(costUsd)}
				</span>
			);
		}
	}

	let quotaNode: ReactNode = null;
	if (ready !== undefined) {
		const { available, ok, fetchedAt, subscription, creditsRemainingUsd, allowance } = ready.data;
		if (available) {
			const checked = fetchedAt > 0 ? formatTime(fetchedAt, CHECKED) : undefined;
			const title =
				checked === undefined
					? t("quotaRefresh")
					: `${ok ? t("quotaChecked", checked) : t("quotaStale", checked)} · ${t("quotaRefresh")}`;
			const parts: string[] = [];
			if (subscription === null) {
				parts.push(t("payg"));
			} else {
				parts.push(`${subscription.plan} · ${kwh(subscription.kwhUsed)}/${kwh(subscription.kwhIncluded)} kWh`);
			}
			parts.push(dollars(creditsRemainingUsd));
			if (allowance !== null) {
				const period = allowance.period === "" ? "" : `/${allowance.period}`;
				parts.push(`${dollars(allowance.remainingUsd)}/${dollars(allowance.limitUsd)}${period}`);
			}
			// A warning mark (the line in the negative hue) when the account is in overage or the key is blocked.
			let warning: string | undefined;
			if (subscription?.inOverage === true) warning = t("overage");
			else if (allowance?.blocked === true) warning = t("blocked");
			if (warning !== undefined) parts.push(`⚠ ${warning}`);
			quotaNode = (
				<button
					aria-label={t("quotaLabel")}
					className={styles.quota}
					data-neuralwatt-quota=""
					data-warn={warning === undefined ? undefined : ""}
					onClick={() => {
						if (ready === undefined) return;
						void refreshing.run((ctx) => ready.plain.refreshQuota({}, ctx));
					}}
					title={title}
					type="button"
				>
					{parts.join(" · ")}
				</button>
			);
		}
	}

	if (energyNode === null && quotaNode === null) return null;
	return (
		<span className={styles.footer} data-neuralwatt-footer="">
			{energyNode}
			{quotaNode}
		</span>
	);
}
