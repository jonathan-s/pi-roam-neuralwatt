// The plugin's texts people read: the kind's title, its sign-in method, the refusals its server answers and the
// composer footer's and Settings face's lines, in English and German.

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
		// The composer footer's lines.
		energyLabel: "Session energy and billed cost",
		quotaLabel: "Neuralwatt account quota",
		quotaRefresh: "Refresh the Neuralwatt quota",
		/** The quota's tooltip after a check that answered, and after one that failed (the values are the last ones). */
		quotaChecked: (when: string) => `Neuralwatt quota checked ${when}`,
		quotaStale: (when: string) => `Neuralwatt quota's last check failed (${when})`,
		/** The quota line without a subscription (credits only). */
		payg: "payg",
		/** The warning after the quota line: the account is past its included energy, or the key is blocked. */
		overage: "overage",
		blocked: "blocked",
		// The provider's make form, its status line and its Settings part.
		finishSignIn: "Finish signing in first.",
		signedInHow: (how: string) => `Signed in · ${how}`,
		methodApiKey: "API key",
		signInNeeded: "Sign-in required",
		signInAgain: "Sign in again",
	},
	de: {
		kindTitle: "Neuralwatt",
		apiKey: "API-Schlüssel",
		noAttempt: "Ein Neuralwatt-Anbieter wird durch Anmelden mit deinem API-Schlüssel erstellt.",
		badCredential: "Die Anmeldung bei Neuralwatt hat keinen API-Schlüssel geliefert.",
		notSignedIn: "Kein Neuralwatt-API-Schlüssel gespeichert. Melde dich erneut an.",
		refreshFailed: "Die Modelle von Neuralwatt konnten nicht aktualisiert werden.",
		notInSession: "Du bist nicht in dieser Sitzung.",
		energyLabel: "Energie und abgerechnete Kosten der Sitzung",
		quotaLabel: "Neuralwatt-Kontingent des Kontos",
		quotaRefresh: "Neuralwatt-Kontingent aktualisieren",
		quotaChecked: (when: string) => `Neuralwatt-Kontingent geprüft ${when}`,
		quotaStale: (when: string) => `Letzte Prüfung des Neuralwatt-Kontingents fehlgeschlagen (${when})`,
		payg: "payg",
		overage: "Überverbrauch",
		blocked: "gesperrt",
		finishSignIn: "Schließe zuerst die Anmeldung ab.",
		signedInHow: (how: string) => `Angemeldet · ${how}`,
		methodApiKey: "API-Schlüssel",
		signInNeeded: "Anmeldung erforderlich",
		signInAgain: "Erneut anmelden",
	},
});
