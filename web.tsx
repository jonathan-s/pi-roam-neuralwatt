// The page facet: the Neuralwatt provider's thing page (title, icon, its make form, its status line and its Settings
// part), the composer footer's energy and quota line (`composerPart`, the transcript's `footer` slot, drawn in the row
// below the composer's field beside the model pickers and the figures) and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { NeurologyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { NeuralwattProvider } from "./contract.ts";
import { EnergyFooter } from "./energy-footer.tsx";
import { messages } from "./messages.ts";
import { NeuralwattMake, NeuralwattSettings, NeuralwattStatus, SETTINGS_READ, STATUS_READ } from "./provider-parts.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, NeuralwattProvider, {
		title: messages.message("kindTitle"),
		icon: NeurologyIcon,
		views: [],
		configuration: true,
		make: { component: NeuralwattMake },
		status: { component: NeuralwattStatus, read: STATUS_READ },
		settings: { component: NeuralwattSettings, read: SETTINGS_READ },
	});
	composerPart(self, { slot: "footer", part: "meridian.neuralwatt.footer", component: EnergyFooter });
	self.contribute(Translations, messages.translations);
});
