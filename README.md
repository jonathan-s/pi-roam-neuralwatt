# Neuralwatt

Neuralwatt models for Pi Roam: model sync, energy and billed cost in the composer footer, details on click

A person signs in with a Neuralwatt API key; the provider lists Neuralwatt's live chat models (GET /v1/models) and agents
use them through pi-ai's openai-completions API. Each streamed request's Neuralwatt SSE comments give its energy
(`: energy`) and billed cost (`: cost`), which the session's worker records on its session; the account's quota comes
from GET /v1/quota.

`docs/notes.md` describes what the core and the page are: what `src/contract.ts` exports, the session energy and quota
remotes, the composer footer's energy line and its detail popover (`src/energy-footer.tsx`, a part in the transcript's `ComposerParts` `footer`
slot, drawn in the row below the composer's field) and the provider's page (its API-key make form, its status line and
its Settings part in `src/provider-parts.tsx`).

Source files live in `src/` (Pi Roam plugin layout B), tests in `test/`.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
