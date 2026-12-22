# Neuralwatt core: what the web facet builds on

The core (contract, server, worker) is done and tested; `web.tsx` is a placeholder (the kind's page and the plugin's texts). This file is the contract for the next step: every name `./contract.ts` exports, the types and hooks the page calls, and what is not there yet.

## Contents

- [What the core provides](#what-the-core-provides)
- [Per-session energy and billed cost](#per-session-energy-and-billed-cost)
- [The account's quota](#the-accounts-quota)
- [The composer footer, in code](#the-composer-footer-in-code)
- [The provider's make form and Settings](#the-providers-make-form-and-settings)
- [Exports of `contract.ts`](#exports-of-contractts)
- [Messages](#messages)
- [Not there yet](#not-there-yet)
- [Tests](#tests)

## What the core provides

| Piece                   | Name                                                             | What it is                                                                                                                                                                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The model provider kind | `meridian.neuralwatt.provider` (`NeuralwattProvider`)            | implements `pi.providers.model-provider`; a person signs in with a Neuralwatt API key (flow `meridian.neuralwatt.provider`, method `api_key`); its models come from GET /v1/models (refreshed at Manage or hourly while held)                                                                          |
| The model definitions   | contributed to `ModelDefinitions`                                | pi-ai `Model` JSON of each chat model: `api` `openai-completions`, `baseUrl` `https://api.neuralwatt.com/v1`, `provider` `neuralwatt`, prices per million tokens, limits, vision, reasoning, derived `thinkingLevelMap` and `compat`; classifier models (`capabilities.task` `"decision"`) are skipped |
| The sign-in flow        | contributed to `CredentialFlows`                                 | one method, `api_key`: prompts for a secret, answers pi-ai's API key credential `{ type: "api_key", key }`; the make adopts it into Secrets                                                                                                                                                            |
| The request code        | `ModelProviderCode` for the kind                                 | pi-ai's openai-completions code with a fetch that tees each `/chat/completions` response and reads Neuralwatt's SSE comments (`: energy`, `: cost`, `: mcr-session`)                                                                                                                                   |
| Session energy          | `meridian.neuralwatt.session-energy` (`NeuralwattSessionEnergy`) | remote, params `{ session: SessionId }`; the session's worker's tick records each request's `energy_joules` and billed `request_cost_usd`, everyone let in on the session reads the totals                                                                                                             |
| Account quota           | `meridian.neuralwatt.quota` (`NeuralwattQuota`)                  | remote, params `{}`; GET /v1/quota with the first Neuralwatt provider's key, fetched while held at most every two minutes and at `refreshQuota`                                                                                                                                                        |

The page never sees the key: the key lives in Secrets on the server, an agent's request gets it as its `apiKey` in memory only.

## Per-session energy and billed cost

`NeuralwattSessionEnergy` is a remote keyed by the session id (a composer's `where.session`). Its state (all plain, readable by anyone the session's agent thing lets in):

| Member            | Type      | Meaning                                                                                                         |
| ----------------- | --------- | --------------------------------------------------------------------------------------------------------------- |
| `energyJoules`    | `number`  | total energy of the session's recorded requests, in joules (joules / 1000 = kJ)                                 |
| `costUsd`         | `number`  | total **billed** cost, in USD (the `: cost` comment's `request_cost_usd`, energy-derived, not token list price) |
| `cacheSavingsUsd` | `number`  | total cache savings, in USD (`cache_savings_usd`)                                                               |
| `carbonGCo2eq`    | `number`  | total carbon, in grams CO2eq (`carbon_g_co2eq`)                                                                 |
| `turns`           | `number`  | how many requests were recorded (a request with no Neuralwatt comment on its stream records nothing)            |
| `lastAt`          | `EpochMs` | when the last request was recorded (`0`: none)                                                                  |

Zeroes before the first recorded request (the object always has a value; no `missing` state). Totals are kept in a server table, so they survive a worker restart and a page reload.

The method `record` is given only by the `worker` tick (the session's own worker); the page never calls it. The state needs no tick: a reader holds the object with the read set it wants.

Reading it in a component:

```tsx
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { ENERGY_READ, NeuralwattSessionEnergy } from "./contract.ts";

const energy = useHeld(NeuralwattSessionEnergy, { session }, ENERGY_READ);
if (energy.kind === "ready") {
    const { energyJoules, costUsd } = energy.held.data;
    // e.g. "⚡ 20 kJ · $0.36"
}
```

`ENERGY_READ` is `["energyJoules", "costUsd"] as const`; name `cacheSavingsUsd`, `carbonGCo2eq`, `turns` or `lastAt` in the read set instead to show more. The hold's other states are `loading` (first frame), `unavailable` (the person isn't let in on the session) and `failed` (the server refused the hold): draw nothing for all three.

## The account's quota

`NeuralwattQuota` is a remote with no params (`{}`). Its state:

| Member                | Type                             | Meaning                                                                                                         |
| --------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `available`           | `boolean`                        | a Neuralwatt model provider with a stored key exists (else there is no quota to show)                           |
| `ok`                  | `boolean`                        | the last fetch answered (`false` before the first, and after a failure; the fields then keep their last values) |
| `fetchedAt`           | `EpochMs`                        | when the quota was last fetched (`0`: never)                                                                    |
| `subscription`        | `NeuralwattSubscription \| null` | `{ plan, status, kwhIncluded, kwhUsed, kwhRemaining, inOverage }` or `null`                                     |
| `creditsRemainingUsd` | `number`                         | `balance.credits_remaining_usd`                                                                                 |
| `allowance`           | `NeuralwattAllowance \| null`    | `{ name, limitUsd, spentUsd, remainingUsd, period, blocked }` or `null`                                         |

The method `refreshQuota({})` (plain, callable by anyone admitted) fetches when what is held is older than two minutes and sends nothing otherwise. While anything holds the object, the server object fetches at its first activation and every two minutes after. Holding it with `useHeld` is what makes it refresh; there is no poll to write.

```tsx
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { NeuralwattQuota, QUOTA_READ } from "./contract.ts";

const quota = useHeld(NeuralwattQuota, {}, QUOTA_READ);
const ready = quota.kind === "ready" ? quota.held : undefined;
const action = useAction(ready);
const refresh = () => void action.run((ctx) => ready!.plain.refreshQuota({}, ctx));
// ready.data.available, .ok, .fetchedAt, .subscription, .creditsRemainingUsd, .allowance
```

`QUOTA_READ` is `["available", "ok", "fetchedAt", "subscription", "creditsRemainingUsd", "allowance"] as const` (read it whole: it is a handful of fields). What to show is the page's choice, for example:

- credits: `$` + `creditsRemainingUsd.toFixed(2)` when `available`;
- subscription: `plan` and `kwhRemaining` of `kwhIncluded` (kWh) when `subscription !== null`, `inOverage` a warning;
- key allowance: `remainingUsd` of `limitUsd` per `period`, `blocked` a warning, when `allowance !== null`.

## The composer footer, in code

The composer's footer is the transcript plugin's `footer` slot: a `ComposerPart` component gets `ComposerButtonProps` (`where`: the composer's `workspace`, and `session` and `conversation` inside a session; `insert`, `focus`). `where.session` is `undefined` on a new-session screen: draw nothing there.

```tsx
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
    ENERGY_READ,
    NeuralwattSessionEnergy,
    NeuralwattQuota,
    QUOTA_READ,
} from "./contract.ts";

/** The Neuralwatt energy and quota line in the composer footer. */
function NeuralwattFooter({ where }: ComposerButtonProps) {
    const session = where.session;
    const energy = useHeld(
        NeuralwattSessionEnergy,
        session === undefined ? undefined : { session },
        ENERGY_READ,
    );
    const quota = useHeld(NeuralwattQuota, {}, QUOTA_READ);
    if (session === undefined) return null;
    // ... draw energy.held.data and quota.held.data ...
    return null;
}

export default defineFacet((_host, self) => {
    composerPart(self, {
        slot: "footer",
        part: "meridian.neuralwatt.footer",
        component: NeuralwattFooter,
    });
});
```

`useHeld(Type, undefined, read)` is `loading` and holds nothing (how a part without a session holds nothing; `NeuralwattQuota` needs no session, but calling `useHeld` unconditionally before the early return keeps the hook order fixed).

Alternatively `ComposerFooterView` (from `/v1/web/transcript`) can be replaced as a token to place the line inside the built-in row; the `footer` part slot is what the built-in row already draws.

## The provider's make form and Settings

- **Sign-in:** start the kind's flow from Auth's sign-in form token `SignInForm` (`@earendil-works/pi-roam/v1/web/auth`) with `flow: flowOf(NeuralwattProvider)`, `name: NEURALWATT_PROVIDER_NAME`, `press: "choices"`, and `onDone: (attempt) => ...`; the attempt id is what the make takes as `input: { attempt }`. The form's method label is the flow's ("API key", from `messages`).
- **Making:** `useMakeIn()` (from `@earendil-works/pi-roam/v1/web`) returns `makeIn(workspace, Kind, { name, input }, ctx)`; `makeIn(where.workspace, NeuralwattProvider, { name: "Neuralwatt", input: { attempt } }, ctx)` answers `{ thing }`. The kind is configuration (`thingPage(..., { configuration: true })`): it is shared through its place, no Share of its own.
- **Settings:** the interface `ModelProvider` already has the interface heading (`interfaceHeading` in the providers plugin's web facet): a thing of our kind shows under the model provider heading. The provider's own members are the interface's: `info`, `models` (`listOf(ModelInfo)`), `modelsRefreshedAt`, `promptCache`, and with the ticks: `read` (people Viewer) `info`/`models`/`modelsRefreshedAt`/`promptCache`; `use` (agents) `authorize`; `manage` (people Admin) `read`, `signInAgain`, `refreshModels`, `setPromptCache`. The providers plugin already draws generic model provider rows as component tokens the Settings part can place: `ModelsRow`, `ModelsRefreshedRow`, `PromptCacheSettings` (`@earendil-works/pi-roam/v1/web/providers`), over `ModelProviderModels { provider }` and `ModelProviderPromptCache { provider }` (`@earendil-works/pi-roam/v1/providers`) — the same pieces the built-in kinds' Settings use.
- **Sign in again** takes a finished attempt of the same flow (`held.can.manage.signInAgain({ attempt }, ctx)`), **Refresh models** is `held.can.manage.refreshModels({}, ctx)` (refused when the API answers a failure), **prompt cache** is `held.can.manage.setPromptCache({ retention?, warm? }, ctx)` answering the committed settings.

## Exports of `contract.ts`

Every export of `./contract.ts` (all plain data or schemas; safe on the page):

| Export                     | Kind                                   | Notes                                                                                                           |
| -------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `NEURALWATT_BASE_URL`      | `string`                               | `https://api.neuralwatt.com/v1`                                                                                 |
| `NEURALWATT_PROVIDER_TYPE` | `ProviderTypeId`                       | `"neuralwatt"` (pi-ai provider id of its models)                                                                |
| `NEURALWATT_PROVIDER_NAME` | `string`                               | `"Neuralwatt"`                                                                                                  |
| `API_KEY_METHOD`           | `string`                               | `"api_key"`, the flow's one method                                                                              |
| `NeuralwattProviderInput`  | schema + type                          | `{ attempt?: AttemptId }`                                                                                       |
| `NeuralwattProvider`       | thing kind                             | implements `ModelProvider`; `.name` is `meridian.neuralwatt.provider`, `.contract` its Chord contract           |
| `NeuralwattProviderId`     | type                                   | `IdOf<typeof NeuralwattProvider>`                                                                               |
| `TurnEnergyRecord`         | schema + type                          | `{ energyJoules, costUsd, cacheSavingsUsd, carbonGCo2eq }`, the `record` argument                               |
| `SessionEnergy`            | schema + type                          | the totals `{ energyJoules, costUsd, cacheSavingsUsd, carbonGCo2eq, turns, lastAt }`                            |
| `NeuralwattSessionEnergy`  | remote                                 | params `{ session: SessionId }`; state = `SessionEnergy`'s fields; method `record` (worker tick only)           |
| `ENERGY_READ`              | `readonly ["energyJoules", "costUsd"]` | ready-made read set for `useHeld(NeuralwattSessionEnergy, { session }, ENERGY_READ)`                            |
| `NeuralwattSubscription`   | schema + type                          | `{ plan, status, kwhIncluded, kwhUsed, kwhRemaining, inOverage }`                                               |
| `NeuralwattAllowance`      | schema + type                          | `{ name, limitUsd, spentUsd, remainingUsd, period, blocked }`                                                   |
| `NeuralwattQuotaData`      | schema + type                          | `{ subscription: NeuralwattSubscription \| null, creditsRemainingUsd, allowance: NeuralwattAllowance \| null }` |
| `NeuralwattQuotaState`     | schema + type                          | `NeuralwattQuotaData` plus `{ available, ok, fetchedAt }`                                                       |
| `NeuralwattQuota`          | remote                                 | params `{}`; state = `NeuralwattQuotaState`'s fields; plain method `refreshQuota({})`                           |
| `QUOTA_READ`               | `readonly string[]`                    | ready-made read set for `useHeld(NeuralwattQuota, {}, QUOTA_READ)`                                              |

Types the page gets from pi-roam rather than from this plugin: `ModelInfo`, `ModelsRefreshedAt`, `PromptCache`, `PromptCacheChange`, `ModelProviderInfo`, `ProviderId` from `@earendil-works/pi-roam/v1/providers`; `SessionId`, `EpochMs` from `@earendil-works/pi-roam/v1`; `AttemptId`, `FlowName`, `flowOf` from `@earendil-works/pi-roam/v1/auth`.

## Messages

`messages` from `./messages.ts` (contributed to `Translations` in `web.tsx`), English and German:

| Key             | English                                                        |
| --------------- | -------------------------------------------------------------- |
| `kindTitle`     | Neuralwatt                                                     |
| `apiKey`        | API key                                                        |
| `noAttempt`     | A Neuralwatt provider is made by signing in with your API key. |
| `badCredential` | Neuralwatt's sign-in gave no API key.                          |
| `notSignedIn`   | No Neuralwatt API key is stored. Sign in again.                |
| `refreshFailed` | Neuralwatt's models could not be refreshed.                    |
| `notInSession`  | You're not in this session.                                    |

The web facet adds its own keys (footer labels, Settings rows); keep both languages in step.

## Not there yet

- **`web.tsx` is a placeholder:** the kind's page (title `Neuralwatt`, icon `NeurologyIcon`, no views, `configuration: true`) and the plugin's texts. It has no composer footer part, no make form, no Settings part, no sign-in-again UI. See the sections above for what to build.
- **Classifier models are skipped, not exposed:** `task === "decision"` models (`mammoth-1`, `nw-decision`) are left out of the chat catalog and there is no `ModelDefinitions.typed` entry (no image or classifier models). Adding them as classifier models is simple (`typed` + a classifier request code) and not done.
- **One account's quota:** `NeuralwattQuota` reads the quota with the key of the first Neuralwatt provider row (by provider id) that has one. With two Neuralwatt logins of two accounts, only that one is shown; a per-provider quota would key the remote by `{ provider: ProviderId }`.
- **Quota failures are data, not text:** a failed fetch sets `ok: false` and keeps the last values; there is no English error text in state (`fetchedAt` tells the page how old the numbers are).
- **A failed request with no Neuralwatt comments records nothing:** the worker records only turns whose stream carried `: energy` or `: cost`. An aborted request that lost its trailing comments adds nothing to the totals.
- **The worker's hold was not run in a real worker process in tests:** `test/worker.test.ts` drives `neuralwattProvider().streamSimple` in-process (pi-ai's openai-completions code over a synthetic SSE answer) and `test/server.test.ts` exercises the energy remote's admission for the session's own worker with the server's root; the worker facet's `hold` inside `part.open` is the same idiom the providers plugin's `ModelsInUse` uses, and runs the first time a real session requests a Neuralwatt model.

## Tests

- `test/catalog.test.ts`: GET /v1/models mapped to pi-ai definitions (chat models only, prices, limits, vision, reasoning, `thinkingLevelMap`, `compat`, defaults, dedupe) and GET /v1/quota mapped to the footer fields.
- `test/energy.test.ts`: the tee — the SDK's branch is intact, the other branch sums `: energy` and `: cost`, malformed comments ignored, non-chat requests untouched, errors and aborts answer what was read.
- `test/worker.test.ts`: `neuralwattProvider().streamSimple` through pi-ai's openai-completions code on a synthetic OpenAI SSE answer: the answer arrives whole and the turn's energy and billed cost are reported.
- `test/server.test.ts`: on Pi Roam's real server (`testServer`, Neuralwatt's API stubbed at `globalThis.fetch`): the sign-in flow's prompt and the make adopting the key, the provider's `info` / `models` / `modelsRefreshedAt` / `authorize` / `refreshModels` / `setPromptCache`, a reader's view without Manage, the stored model definition, recording a session's energy (server and the session's own worker) and reading it back, refusal to a non-member and to another session's worker, the quota fetched while held and rate limited at `refreshQuota`.
