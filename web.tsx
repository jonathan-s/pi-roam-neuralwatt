// The page facet's placeholder: the kind's page (its title, icon and texts) until the Neuralwatt bits come: the
// composer footer's energy and quota lines and the provider's Settings part read `contract.ts`'s `NeuralwattSessionEnergy`
// and `NeuralwattQuota` (see NOTES.md).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { NeurologyIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { NeuralwattProvider } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, NeuralwattProvider, {
		title: messages.message("kindTitle"),
		icon: NeurologyIcon,
		views: [],
		configuration: true,
	});
	self.contribute(Translations, messages.translations);
});
