// The Neuralwatt line in the composer footer: the session's energy and billed cost (bolt icon, `5.7 Wh · $0.36`). It
// is a part in the transcript's `footer` slot (`web.tsx`), drawn in the row below the composer's field beside the
// model pickers and the figures. The session's energy comes from `NeuralwattSessionEnergy` (its worker's tick records
// it). A new-session screen (`where.session` none), a session with no recorded request yet and a hold that is loading,
// refused or failed draw nothing.

import { BoltIcon, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { ENERGY_READ, NeuralwattSessionEnergy } from "./contract.ts";
import styles from "./energy-footer.module.css";
import { messages } from "./messages.ts";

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

/** The Neuralwatt energy line (see the file's head). */
export function EnergyFooter({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const session = where.session;
	// The hold is taken on every render (no hook is conditional): a new-session screen holds no session energy.
	const energy = useHeld(NeuralwattSessionEnergy, session === undefined ? undefined : { session }, ENERGY_READ);
	if (session === undefined || energy.kind !== "ready") return null;
	// Both read members are touched on the ready answer (a read member never used warns on the page).
	const { energyWh, costUsd } = energy.held.data;
	if (!(energyWh > 0 || costUsd > 0)) return null;
	return (
		<span className={styles.footer} data-neuralwatt-footer="">
			<span className={styles.energy} data-neuralwatt-energy="" title={t("energyLabel")}>
				<BoltIcon aria-hidden="true" className={styles.bolt} size={16} />
				{formatEnergy(energyWh)} · {formatCost(costUsd)}
			</span>
		</span>
	);
}
