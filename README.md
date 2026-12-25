# Neuralwatt

Neuralwatt provider for Pi Roam: model sync, energy and billed cost in the composer footer, details on click.

Sign in with a Neuralwatt API key and the provider lists Neuralwatt's live chat models (`GET /v1/models`), which agents use through pi-ai's openai-completions API. Each request's Neuralwatt SSE comments (`: energy`, `: cost`) and usage chunks are read off the stream, and the session's worker records the turn's energy (converted from joules to Wh), billed cost, carbon, tokens, grid and model on the session.

## What it gives you

- **Provider Settings** (`Settings → Providers → Neuralwatt`). API key stored on the server in Pi Roam secret storage.
- **Composer footer line**: the session's energy and billed cost (`⚡ 5.7 Wh · $0.36`)
- **Detail popover** on click: Energy, Carbon footprint, Grid, Billed cost, Requests, Input tokens, Cached input, Output tokens, Last model, plus the account's Free energy left, subscription Energy remaining, Allowance remaining and Budget remaining (the quota of the provider of the session's current model; only people let in on that provider see it, and the budget only its Admin).
- Removing a session deletes its energy row.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
