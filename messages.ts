// The plugin's texts people read: the kind's title, its sign-in method, and the refusals its server answers, in
// English and German.

import { neuralwattPlugin } from "./plugin.ts";

export const messages = neuralwattPlugin.messages({
	en: {
		kindTitle: "Neuralwatt",
		apiKey: "API key",
		noAttempt: "A Neuralwatt provider is made by signing in with your API key.",
		badCredential: "Neuralwatt's sign-in gave no API key.",
		notSignedIn: "No Neuralwatt API key is stored. Sign in again.",
		refreshFailed: "Neuralwatt's models could not be refreshed.",
		notInSession: "You're not in this session.",
	},
	de: {
		kindTitle: "Neuralwatt",
		apiKey: "API-Schlüssel",
		noAttempt: "Ein Neuralwatt-Anbieter wird durch Anmelden mit deinem API-Schlüssel erstellt.",
		badCredential: "Die Anmeldung bei Neuralwatt hat keinen API-Schlüssel geliefert.",
		notSignedIn: "Kein Neuralwatt-API-Schlüssel gespeichert. Melde dich erneut an.",
		refreshFailed: "Die Modelle von Neuralwatt konnten nicht aktualisiert werden.",
		notInSession: "Du bist nicht in dieser Sitzung.",
	},
});
