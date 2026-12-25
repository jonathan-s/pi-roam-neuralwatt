# Neuralwatt core: what the web facet builds on

The core (contract, server, worker) is done and tested, and the web facet stands on it: `web.tsx` registers the
provider's page (its make form, its status line and its Settings part), the composer footer's energy line and its detail
popover (`src/energy-footer.tsx`, a part in the transcript's `ComposerParts` `footer` slot) and the plugin's texts. The
source files all live under `src/` and the tests under `test/`. This file is
the contract the page builds on: every name `./contract.ts` exports, the types and hooks the page calls, what the web
facet built and where it lands, and what is not there yet.

## Contents

- [What the core provides](#what-the-core-provides)
- [Per-session energy and billed cost](#per-session-energy-and-billed-cost)
- [The account's quota](#the-accounts-quota)
- [The composer footer, in code](#the-composer-footer-in-code)
- [The provider's make form and Settings](#the-providers-make-form-and-settings)
- [The web facet: what was built](#the-web-facet-what-was-built)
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
| The request code        | `ModelProviderCode` for the kind                                 | pi-ai's openai-completions code with a fetch that tees each `/chat/completions` response and reads Neuralwatt's SSE comments (`: energy`, `: cost`, `: mcr-session`) and the usage chunks' tokens                                                                                                      |
| Session energy          | `meridian.neuralwatt.session-energy` (`NeuralwattSessionEnergy`) | remote, params `{ session: SessionId }`; the session's worker's tick records each request's energy (the API's `energy_joules` converted to Wh, 1 Wh = 3600 J), billed `request_cost_usd`, tokens, grid and model; everyone let in on the session reads the totals                                      |
| Account quota           | `meridian.neuralwatt.quota` (`NeuralwattQuota`)                  | remote, params `{}`; GET /v1/quota with the first Neuralwatt provider's key, fetched while held at most every two minutes and at `refreshQuota`                                                                                                                                                        |

The page never sees the key: the key lives in Secrets on the server, an agent's request gets it as its `apiKey` in memory only.

## Per-session energy and billed cost

`NeuralwattSessionEnergy` is a remote keyed by the session id (a composer's `where.session`). Its state (all plain, readable by anyone the session's agent thing lets in):

| Member                    | Type      | Meaning                                                                                                              |
| ------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------- |
| `energyWh`                | `number`  | total energy of the session's recorded requests, in watt-hours (the API's `energy_joules` / 3600)                    |
| `costUsd`                 | `number`  | total **billed** cost, in USD (the `: cost` comment's `request_cost_usd`, energy-derived, not token list price)      |
| `cacheSavingsUsd`         | `number`  | total cache savings, in USD (`cache_savings_usd`)                                                                    |
| `carbonGCo2eq`            | `number`  | total carbon, in grams CO2eq (`carbon_g_co2eq`)                                                                      |
| `promptTokens`            | `number`  | total input tokens (the usage chunks' `prompt_tokens`)                                                               |
| `cachedTokens`            | `number`  | total cached input tokens (`prompt_tokens_details.cached_tokens`, else `cached_tokens` or `cache_read_input_tokens`) |
| `completionTokens`        | `number`  | total output tokens (the usage chunks' `completion_tokens`)                                                          |
| `gridId`                  | `string`  | the last request's grid id (`: energy`'s `grid_id`; `""`: none)                                                      |
| `gridIntensityGco2PerKwh` | `number`  | the last request's grid carbon intensity in g CO2/kWh (`: energy`; `0`: none reported)                               |
| `lastModel`               | `string`  | the last request's model id (`""`: none)                                                                             |
| `turns`                   | `number`  | how many requests were recorded (a request with no Neuralwatt comment on its stream records nothing)                 |
| `lastAt`                  | `EpochMs` | when the last request was recorded (`0`: none)                                                                       |

Zeroes before the first recorded request (the object always has a value; no `missing` state). Totals are kept in a server table, so they survive a worker restart and a page reload.

The method `record` is given only by the `worker` tick (the session's own worker); the page never calls it. The state needs no tick: a reader holds the object with the read set it wants.

Reading it in a component:

```tsx
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { ENERGY_READ, NeuralwattSessionEnergy } from "./contract.ts";

const energy = useHeld(NeuralwattSessionEnergy, { session }, ENERGY_READ);
if (energy.kind === "ready") {
    const { energyWh, costUsd } = energy.held.data;
    // e.g. bolt icon + "5.7 Wh · $0.36"
}
```

`ENERGY_READ` is `["energyWh", "costUsd", "carbonGCo2eq", "turns", "promptTokens", "cachedTokens", "completionTokens", "gridId", "gridIntensityGco2PerKwh", "lastModel"] as const`; name `cacheSavingsUsd` or `lastAt` in the read set instead to show more. The hold's other states are `loading` (first frame), `unavailable` (the person isn't let in on the session) and `failed` (the server refused the hold): draw nothing for all three.

The totals live in the plugin's `session-energy` table (version 3: version 2 renamed `energyJoules` to `energyWh` and divided by 3600, version 3 added the detail columns with zeroes and empty strings); `test/store.test.ts` opens a version 1 store and reads it back at version 3.

## The account's quota

The composer footer's line is the session's energy only; its detail popover reads the account's quota for the
free energy left (and, with a subscription, the energy remaining, and the key's allowance remaining).

`NeuralwattQuota` is a remote with no params (`{}`). Its state:

| Member                | Type                                | Meaning                                                                                                         |
| --------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `available`           | `boolean`                           | a Neuralwatt model provider with a stored key exists (else there is no quota to show)                           |
| `ok`                  | `boolean`                           | the last fetch answered (`false` before the first, and after a failure; the fields then keep their last values) |
| `fetchedAt`           | `EpochMs`                           | when the quota was last fetched (`0`: never)                                                                    |
| `subscription`        | `NeuralwattSubscription \| null`    | `{ plan, status, kwhIncluded, kwhUsed, kwhRemaining, inOverage }` or `null`                                     |
| `creditsRemainingUsd` | `number`                            | `balance.credits_remaining_usd`                                                                                 |
| `allowance`           | `NeuralwattAllowance \| null`       | `{ name, limitUsd, spentUsd, remainingUsd, period, blocked }` or `null`                                         |
| `dailyFreeEnergy`     | `NeuralwattDailyFreeEnergy \| null` | `{ kwhIncluded, kwhUsed, kwhRemaining }` (`daily_free_energy`) or `null`                                        |

The method `refreshQuota({})` (plain, callable by anyone admitted) fetches when what is held is older than two minutes and sends nothing otherwise. While anything holds the object, the server object fetches at its first activation and every two minutes after. Holding it with `useHeld` is what makes it refresh; there is no poll to write.

```tsx
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { NeuralwattQuota, QUOTA_READ } from "./contract.ts";

const quota = useHeld(NeuralwattQuota, {}, QUOTA_READ);
const ready = quota.kind === "ready" ? quota.held : undefined;
const action = useAction(ready);
const refresh = () => void action.run((ctx) => ready!.plain.refreshQuota({}, ctx));
// ready.data.available, .ok, .fetchedAt, .subscription, .creditsRemainingUsd, .allowance, .dailyFreeEnergy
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
import { ENERGY_READ, NeuralwattSessionEnergy } from "./contract.ts";

/** The Neuralwatt energy line in the composer footer. */
function NeuralwattFooter({ where }: ComposerButtonProps) {
    const session = where.session;
    const energy = useHeld(
        NeuralwattSessionEnergy,
        session === undefined ? undefined : { session },
        ENERGY_READ,
    );
    if (session === undefined || energy.kind !== "ready") return null;
    // ... draw energy.held.data ...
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

`useHeld(Type, undefined, read)` is `loading` and holds nothing (how a part without a session holds nothing).

Alternatively `ComposerFooterView` (from `/v1/web/transcript`) can be replaced as a token to place the line inside the built-in row; the `footer` part slot is what the built-in row already draws.

## The provider's make form and Settings

- **Sign-in:** start the kind's flow from Auth's sign-in form token `SignInForm` (`@earendil-works/pi-roam/v1/web/auth`) with `flow: flowOf(NeuralwattProvider)`, `name: NEURALWATT_PROVIDER_NAME`, `press: "choices"`, and `onDone: (attempt) => ...`; the attempt id is what the make takes as `input: { attempt }`. The form's method label is the flow's ("API key", from `messages`).
- **Making:** `useMakeIn()` (from `@earendil-works/pi-roam/v1/web`) returns `makeIn(workspace, Kind, { name, input }, ctx)`; `makeIn(where.workspace, NeuralwattProvider, { name: "Neuralwatt", input: { attempt } }, ctx)` answers `{ thing }`. The kind is configuration (`thingPage(..., { configuration: true })`): it is shared through its place, no Share of its own.
- **Settings:** the interface `ModelProvider` already has the interface heading (`interfaceHeading` in the providers plugin's web facet): a thing of our kind shows under the model provider heading. The provider's own members are the interface's: `info`, `models` (`listOf(ModelInfo)`), `modelsRefreshedAt`, `promptCache`, and with the ticks: `read` (people Viewer) `info`/`models`/`modelsRefreshedAt`/`promptCache`; `use` (agents) `authorize`; `manage` (people Admin) `read`, `signInAgain`, `refreshModels`, `setPromptCache`. The providers plugin already draws generic model provider rows as component tokens the Settings part can place: `ModelsRow`, `ModelsRefreshedRow`, `PromptCacheSettings` (`@earendil-works/pi-roam/v1/web/providers`), over `ModelProviderModels { provider }` and `ModelProviderPromptCache { provider }` (`@earendil-works/pi-roam/v1/providers`) — the same pieces the built-in kinds' Settings use.
- **Sign in again** takes a finished attempt of the same flow (`held.can.manage.signInAgain({ attempt }, ctx)`), **Refresh models** is `held.can.manage.refreshModels({}, ctx)` (refused when the API answers a failure), **prompt cache** is `held.can.manage.setPromptCache({ retention?, warm? }, ctx)` answering the committed settings.

## The web facet: what was built

### The composer footer's line (`energy-footer.tsx`, `energy-footer.module.css`)

`EnergyFooter` is contributed to the transcript's `ComposerParts` registry as a part in the `footer` slot:

```tsx
composerPart(self, {
    slot: "footer",
    part: "meridian.neuralwatt.footer",
    component: EnergyFooter,
});
```

**Where it lands.** The transcript's composer renders its row below the field as
`<Composer.Footer data-composer-footer="">`: first the `footer` slot's parts (`ComposerButtons slot="footer"`, each in a
`<span class="entry">` with `display: contents`, so the part's root element is a flex item of the row), then the
built-in `ComposerFooterView` (the model and thinking pickers at the start, the location and the figures at the end).
The Neuralwatt line is therefore **the first item of that same `data-composer-footer` row, before the model picker**, on
the figures' baseline (secondary text, `ui-tertiary`, tabular figures). The `footer` slot already lands in the same row
as the figures, so the built-in `ComposerFooterView` is left alone: the token that could replace it
(`componentOf(ComposerFooterView, …, { replaces: true })`) is not taken, and nothing can clash with another plugin
that does replace it. On a narrow composer the row wraps (`composer-footer.module.css`), and the line keeps its width
(`flex: none`).

**What it shows.**

| Hold                                                         | Data used             | Drawn as                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useHeld(NeuralwattSessionEnergy, { session }, ENERGY_READ)` | `energyWh`, `costUsd` | a button: bolt icon (`BoltIcon`) + `5.7 Wh · $0.36` — energy only in Wh or mWh (`formatEnergy`, never joules), dollars as the Neuralwatt pi extension's `formatCost` (`$0`, `$0.36`, `$0.004`, `$12.40`); nothing when `where.session` is none or both values are 0 (before the first recorded request) |

- **The line is a button** (Elanor's `Popover` and `usePopup` from `/v1/web`, the transcript figures' idiom): a press
  opens the session's detail popover above it, the title row `⚡ Neuralwatt stats`, a rule, then a row per figure:
  Energy (`formatEnergyDetail`: `3.071 mWh`), Carbon footprint (`formatCarbon`: `374.51 mg CO₂e`), Grid (the
  last request's grid id and its intensity, `US-NW-PSCO · 439 g CO₂/kWh`, `—` without either), Billed cost
  (`formatBilledCost`: `$0.00`), Requests, Input tokens, Cached input, Output tokens (grouped with `formatNumber`) and Last
  model. Below them the account's rows (from `useHeld(NeuralwattQuota, {}, QUOTA_READ)`, when `available`): Free energy left
  (`dailyFreeEnergy.kwhRemaining * 1000` in Wh, `—` without one), Energy remaining (with a subscription only,
  `subscription.kwhRemaining * 1000` in Wh), Allowance remaining (with a key allowance only, `formatBilledCost` of
  `allowance.remainingUsd`) and Budget remaining (`formatBilledCost` of `creditsRemainingUsd`, `—` without a quota).
- Every read member of `ENERGY_READ` and `QUOTA_READ` is touched on every ready answer (the line reads `energyWh` and
  `costUsd`; the detail the rest, the account object built on each render): no read member is left unused (the page
  reports one read and never used).
- A hold that is `loading`, `unavailable` or `failed` draws nothing. No hook is conditional.

### The provider's page (`web.tsx`, `provider-parts.tsx`, `provider-parts.module.css`)

`thingPage(self, NeuralwattProvider, { title, icon, views: [], configuration: true, make, status, settings })`:

| Part          | Component            | Read set                                                 | What it draws                                                                                                                                                                                                                                                         |
| ------------- | -------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Make form     | `NeuralwattMake`     | —                                                        | Auth's `SignInForm` (`flow` `flowOf(NeuralwattProvider)`, `name` `Neuralwatt`, `press: "choices"`) inside `SignInResume value="started-here"`; `useMakeState` says "Finish signing in first." until an attempt finished, then `{ kind: "ready", input: { attempt } }` |
| Status line   | `NeuralwattStatus`   | `["info"]`                                               | a dot (green signed in, warning otherwise) and "Signed in · API key" or "Sign-in required"                                                                                                                                                                            |
| Settings part | `NeuralwattSettings` | `["info", "models", "modelsRefreshedAt", "promptCache"]` | providers' `ModelsRow` ("Models 1 ›") and `ModelsRefreshedRow` (Refresh models with Manage) in a `RowList`; Sign in again (Auth's form pressing a row, the attempt to `held.can.manage.signInAgain`); `PromptCacheSettings` (set with Manage's `setPromptCache`)      |

The **make form** is the same idiom as the providers plugin's `signInMake`: the frame makes the thing with
`useMakeIn()` and the input `{ attempt }`; the kind's `making` on the server adopts the key. There is no generic make
form for other plugins' `ModelProvider` kinds in the providers plugin to reuse, so the form is registered here.

The providers plugin's generic model provider Settings (`modelProviderSettings`) is registered **only for its own
built-in kinds and the compatible kind**, not for other plugins' `ModelProvider` kinds; so the Neuralwatt kind
registers its own `NeuralwattSettings` (and `NeuralwattStatus`). It places the providers plugin's component tokens
`ModelsRow`, `ModelsRefreshedRow` and `PromptCacheSettings` (from `/v1/web/providers`) — the same rows the built-in
kinds' Settings draw. `readOnly` (a Settings part shown read-only from above) hides every change: no Refresh models,
no Sign in again, `set` undefined for the prompt cache rows.

**Prompt cache rows** (`PromptCacheSettings`) draw only while `ModelProviderPromptCache` answers tiers, i.e. while the
models' pi-ai definitions carry `promptCache` (`plugins/providers/prompt-cache-tiers.ts`). Neuralwatt's catalog
(`catalog.ts`) sets no `promptCache` tiers, so on a real Pi the part draws no prompt cache rows today: the provider's
`promptCache` state stays at pi's defaults (`DEFAULT_PROMPT_CACHE`) and is still changeable through Manage's
`setPromptCache` (the server's test covers it). Adding `promptCache` tiers to the model definitions in `catalog.ts`
would bring the rows out without touching the page.

## Exports of `contract.ts`

Every export of `./contract.ts` (all plain data or schemas; safe on the page):

| Export                      | Kind                | Notes                                                                                                                                                                      |
| --------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEURALWATT_BASE_URL`       | `string`            | `https://api.neuralwatt.com/v1`                                                                                                                                            |
| `NEURALWATT_PROVIDER_TYPE`  | `ProviderTypeId`    | `"neuralwatt"` (pi-ai provider id of its models)                                                                                                                           |
| `NEURALWATT_PROVIDER_NAME`  | `string`            | `"Neuralwatt"`                                                                                                                                                             |
| `API_KEY_METHOD`            | `string`            | `"api_key"`, the flow's one method                                                                                                                                         |
| `NeuralwattProviderInput`   | schema + type       | `{ attempt?: AttemptId }`                                                                                                                                                  |
| `NeuralwattProvider`        | thing kind          | implements `ModelProvider`; `.name` is `meridian.neuralwatt.provider`, `.contract` its Chord contract                                                                      |
| `NeuralwattProviderId`      | type                | `IdOf<typeof NeuralwattProvider>`                                                                                                                                          |
| `TurnEnergyRecord`          | schema + type       | `{ energyWh, costUsd, cacheSavingsUsd, carbonGCo2eq, promptTokens, cachedTokens, completionTokens, gridId, gridIntensityGco2PerKwh, model }`, the `record` argument        |
| `SessionEnergy`             | schema + type       | the totals `{ energyWh, costUsd, cacheSavingsUsd, carbonGCo2eq, promptTokens, cachedTokens, completionTokens, gridId, gridIntensityGco2PerKwh, lastModel, turns, lastAt }` |
| `NeuralwattSessionEnergy`   | remote              | params `{ session: SessionId }`; state = `SessionEnergy`'s fields; method `record` (worker tick only)                                                                      |
| `ENERGY_READ`               | `readonly string[]` | ready-made read set for `useHeld(NeuralwattSessionEnergy, { session }, ENERGY_READ)`                                                                                       |
| `NeuralwattSubscription`    | schema + type       | `{ plan, status, kwhIncluded, kwhUsed, kwhRemaining, inOverage }`                                                                                                          |
| `NeuralwattAllowance`       | schema + type       | `{ name, limitUsd, spentUsd, remainingUsd, period, blocked }`                                                                                                              |
| `NeuralwattDailyFreeEnergy` | schema + type       | `{ kwhIncluded, kwhUsed, kwhRemaining }`                                                                                                                                   |
| `NeuralwattQuotaData`       | schema + type       | `{ subscription: NeuralwattSubscription \| null, creditsRemainingUsd, allowance: NeuralwattAllowance \| null, dailyFreeEnergy: NeuralwattDailyFreeEnergy \| null }`        |
| `NeuralwattQuotaState`      | schema + type       | `NeuralwattQuotaData` plus `{ available, ok, fetchedAt }`                                                                                                                  |
| `NeuralwattQuota`           | remote              | params `{}`; state = `NeuralwattQuotaState`'s fields; plain method `refreshQuota({})`                                                                                      |
| `QUOTA_READ`                | `readonly string[]` | ready-made read set for `useHeld(NeuralwattQuota, {}, QUOTA_READ)`                                                                                                         |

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

The web facet adds its own keys (the footer's lines, the make form, the status line and Sign in again):

| Key                     | English                        |
| ----------------------- | ------------------------------ |
| `energyLabel`           | Session energy and billed cost |
| `energyDetail`          | Neuralwatt stats               |
| `rowEnergy`             | Energy                         |
| `rowCarbon`             | Carbon footprint               |
| `rowGrid`               | Grid                           |
| `rowCost`               | Billed cost                    |
| `rowRequests`           | Requests                       |
| `rowInputTokens`        | Input tokens                   |
| `rowCachedInput`        | Cached input                   |
| `rowOutputTokens`       | Output tokens                  |
| `rowLastModel`          | Last model                     |
| `rowFreeEnergy`         | Free energy left               |
| `rowEnergyRemaining`    | Energy remaining               |
| `rowAllowanceRemaining` | Allowance remaining            |
| `rowBudgetRemaining`    | Budget remaining               |
| `finishSignIn`          | Finish signing in first.       |
| `signedInHow`           | `Signed in · {how}` (function) |
| `methodApiKey`          | API key                        |
| `signInNeeded`          | Sign-in required               |
| `signInAgain`           | Sign in again                  |

## Not there yet

- **A composer footer part lands before the pickers, not among the figures:** the transcript's `footer` slot is rendered first
  in the `data-composer-footer` row, before the built-in `ComposerFooterView` (the pickers, then the location and the figures
  at the end). The Neuralwatt line is in that row as asked; placing it between the location and the figures would need a
  `ComposerFooterView` replacement (`replaces: true`), a global token swap not taken here.
- **Prompt cache settings draw no rows on a real Pi today:** the providers' `PromptCacheSettings` shows only while the models'
  definitions carry pi-ai `promptCache` tiers and `catalog.ts` sets none (see "The web facet"). The server's `setPromptCache`
  works and is tested; the page shows the rows as soon as `catalog.ts` maps tiers.
- **The prompt cache part's hold is not served in the page test:** `ModelProviderPromptCache` is internal to the providers
  plugin (not exported from `/v1/web/providers`), so `test/provider-page.test.tsx` leaves it loading (it draws no rows); the
  plugin's other Settings parts are tested on the real page host, and `models` / `refreshModels` / `signInAgain` on the real
  server (`test/server.test.ts`).
- **The footer is tested by rendering `EnergyFooter` alone, not through a whole composer:** the composer part's registration
  (slot, part name, component) is `web.tsx`'s and is checked by the type checker and `pi-roam plugin check`; the composer's own
  rendering of footer parts is the transcript plugin's. The component's holds are real (`/v1/web`'s held store) against stand-in
  servers.
- **Classifier models are skipped, not exposed:** `task === "decision"` models (`mammoth-1`, `nw-decision`) are left out of the chat catalog and there is no `ModelDefinitions.typed` entry (no image or classifier models). Adding them as classifier models is simple (`typed` + a classifier request code) and not done.
- **One account's quota:** `NeuralwattQuota` reads the quota with the key of the first Neuralwatt provider row (by provider id) that has one. With two Neuralwatt logins of two accounts, only that one is shown; a per-provider quota would key the remote by `{ provider: ProviderId }`.
- **Quota failures are data, not text:** a failed fetch sets `ok: false` and keeps the last values; there is no English error text in state (`fetchedAt` tells the page how old the numbers are).
- **A failed request with no Neuralwatt comments records nothing:** the worker records only turns whose stream carried `: energy` or `: cost`. An aborted request that lost its trailing comments adds nothing to the totals.
- **Grid intensity comes only from the stream:** Neuralwatt's `: energy` comment carries `grid_id` and `carbon_g_co2eq`, not the grid's g CO2/kWh (the desktop plugin reads it from `/v1/usage/requests`). The detail popover reads `grid_carbon_intensity_gco2perkwhr` from the comment when it is there and shows the grid id alone otherwise.
- **The detail popover is totals only, not per-request:** the desktop plugin's card also lists the last dozen requests with energy, CO₂ and latency and the account quota; the popover shows the session's totals (the plugin's own stream measurement, not `/v1/usage/requests`).
- **The worker's hold was not run in a real worker process in tests:** `test/worker.test.ts` drives `neuralwattProvider().streamSimple` in-process (pi-ai's openai-completions code over a synthetic SSE answer) and `test/server.test.ts` exercises the energy remote's admission for the session's own worker with the server's root; the worker facet's `hold` inside `part.open` is the same idiom the providers plugin's `ModelsInUse` uses, and runs the first time a real session requests a Neuralwatt model.

## Tests

- `test/catalog.test.ts`: GET /v1/models mapped to pi-ai definitions (chat models only, prices, limits, vision, reasoning, `thinkingLevelMap`, `compat`, defaults, dedupe) and GET /v1/quota mapped to the quota fields (subscription, credits, allowance, daily free energy).
- `test/energy.test.ts`: the tee — the SDK's branch is intact, the other branch sums `: energy`, `: cost` and the usage chunks' tokens (cached input too), takes the grid id, malformed comments ignored, non-chat requests untouched, errors and aborts answer what was read.
- `test/worker.test.ts`: `neuralwattProvider().streamSimple` through pi-ai's openai-completions code on a synthetic OpenAI SSE answer: the answer arrives whole and the turn's energy, billed cost, tokens, grid and model are reported.
- `test/server.test.ts`: on Pi Roam's real server (`testServer`, Neuralwatt's API stubbed at `globalThis.fetch`): the sign-in flow's prompt and the make adopting the key, the provider's `info` / `models` / `modelsRefreshedAt` / `authorize` / `refreshModels` / `setPromptCache`, a reader's view without Manage, the stored model definition, recording a session's energy and detail fields (server and the session's own worker) and reading them back, refusal to a non-member and to another session's worker, the quota fetched while held (with its daily free energy) and rate limited at `refreshQuota`.
- `test/energy-footer.test.tsx` (page stand-ins): `EnergyFooter` on the real page host against stand-ins for `NeuralwattSessionEnergy` and `NeuralwattQuota`: the energy and cost button (`3 mWh · $0` with `BoltIcon`) live as the stand-in values change, a press opening the detail popover (every row's value, `3.071 mWh`, `374.51 mg CO₂e`, `US-NW-PSCO · 439 g CO₂/kWh`, `$0.00`, `21,766`, `deepseek-v4.1-flash`, `144.7 Wh` free energy, `5000.0 Wh` energy remaining, `$5.00` allowance remaining, `$12.40` budget remaining), free energy without a subscription or allowance (and `—` without a quota), nothing on a new-session screen or before the first recorded request, nothing from a refused hold, and the formatters.
- `test/store.test.ts`: the store migrations — a version 1 session energy (joules) reads back at version 3 in Wh with the detail fields at their defaults.
- `test/provider-page.test.tsx` (page stand-ins): the provider's Settings face at `/w/<pi>/t/<provider>/settings` on the real page host with the things, transcript, mentions, preferences, providers and auth built-in facets: its status line (live `signedIn` → `signInAgain`), its models row, its refresh time, Refresh models (calling `refreshModels`) and Sign in again with Manage; without Manage neither Refresh models nor Sign in again; and the make form's state ("Finish signing in first.") and its start of the kind's API-key sign-in through Auth's form.
