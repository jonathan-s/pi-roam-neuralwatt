# Neuralwatt

Neuralwatt models for Pi Roam: model sync, energy and billed cost per response, quota in the composer footer

A person signs in with a Neuralwatt API key; the provider lists Neuralwatt's live chat models (GET /v1/models) and agents
use them through pi-ai's openai-completions API. Each streamed request's Neuralwatt SSE comments give its energy
(`: energy`) and billed cost (`: cost`), which the session's worker records on its session; the account's quota comes
from GET /v1/quota.

`NOTES.md` describes the core's contract for the page: what `contract.ts` exports, the session energy and quota remotes,
and how the composer footer reads them.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
