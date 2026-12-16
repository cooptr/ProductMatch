# ProductMatch

A Chrome side-panel extension and a small API server. You pick products someone enjoyed, and ProductMatch finds similar ones. It shows which claims were verified, which were not, and who verified them.

It was built at the Holiday Shopping MCP Hackathon (Axioms.ai × Product.ai × SimplyCodes, Dec 6 2026) on the Axioms.ai MCP servers.

<p align="center"><img src="docs/demo.gif" alt="ProductMatch side panel in mock mode: creating a list for Mom, adding two favorites, finding matches, and seeing which claims Axioms verified and which failed" width="360"></p>

*The side panel in [mock mode](#mock-mode): make a list for someone, add things they like, and find matches. Each result shows which claims were verified, which failed or weren't settled, and who checked them. Every item is fixture data, labeled MOCK.*

## How it works

```
1. Favorites      You keep named lists ("Me", "Mom", "Sam's gift"), each with its own items.
2. Traits         An LLM (Gemini by default) reads the list and extracts what the items share.
3. Truths         axioms_consult on https://mcp.axioms.ai/mcp returns the category's verified laws
                  for those traits (falling back to a free-text topic, then axioms_ground).
4. Search         The LLM writes a search query from traits + truths; a web search provider runs it;
                  the LLM picks specific products from the results (URLs always come from the results).
5. Verification   Each product's factual claims are graded one by one with axioms_check (pending
                  checks are polled); product-page stores are looked up with SimplyCodes'
                  get_merchant_verification. Verified codes are shown on request, reveal-only.
6. Results        Every line says what was verified, what was not, by whom (Axioms.ai or
                  SimplyCodes) and on what date.
```

Honesty rules the code enforces:

- **No made-up savings or prices.** No price is shown, because there is no verified live price source. Promo codes are never shown: only SimplyCodes `reveal_url` links and capsules.
- **Unverified means unverified.** AI-extracted traits and "why it may fit" reasons are labelled as AI output. A claim that could not be graded (cap reached, no access, budget used, still pending) says so and gives the reason.
- **Mock is never mistaken for real.** Mock mode shows a banner on every screen and a MOCK pill on every item. Fixture law IDs start with `MOCK.` and fixture stores use `.example` domains. The server refuses to start with `MOCK_MODE=true` while any real key is set.
- **No personal details sent to Axioms.** Axioms may store `question` and `topic` text for 30 days, so the consult question is built only from the trait lists. List names, item names and notes are never sent.

## Repository layout

| Path | What |
| --- | --- |
| `shared/types.ts` | Types shared by the server and the extension. |
| `server/src/config.ts` | All environment variables, validated at startup. |
| `server/src/pipeline/pipeline.ts` | Steps 2 to 6. |
| `server/src/services/axioms/` | MCP client (`mcp-client.ts`), schemas (`schemas.ts`), truth service (consult/ground/check) and deals service (SimplyCodes). |
| `server/src/services/llm/` | LLM provider interface plus the Gemini and OpenAI-compatible implementations, prompts, and output validation. |
| `server/src/services/search/` | Web search providers (Tavily, Brave). |
| `server/src/mock/` | Mock mode: a fixture MCP server that speaks the real protocol, a mock LLM and mock search. |
| `server/src/app.ts` | HTTP routes, CORS, rate limit. |
| `extension/` | Manifest V3 side panel (`src/sidepanel`), lists storage (`src/storage`), page extractor (`src/content`). |
| `scripts/e2e-mock.mjs` | End-to-end run of the built server in mock mode. |
| `Dockerfile` | Production image for the server. |

## Setup

Requires Node.js 20.12 or newer.

```bash
npm install
```

### Try it with no keys (mock mode)

```bash
npm run dev:mock                                   # server on http://localhost:3000, fixture data
npm run build -w shared && npm run dev:ext         # builds extension/dist for localhost, watching
```

Load `extension/dist` in Chrome (see [Loading the extension](#loading-the-extension)). A yellow **MOCK MODE** banner appears at the top of the panel.

### Run with real keys

```bash
cp server/.env.example server/.env    # fill in AXIOMS_API_KEY, GEMINI_API_KEY, TAVILY_API_KEY
npm run dev:server
npm run build -w shared && npm run dev:ext
```

The server reads `server/.env` when it exists. If anything is missing or invalid, it refuses to start and lists every problem.

## Environment variables

The server's variables are documented in full in [`server/.env.example`](server/.env.example). The main ones:

| Variable | Default | Notes |
| --- | --- | --- |
| `MOCK_MODE` | `false` | `true` runs on fixtures and needs no keys. It can't be combined with real keys. |
| `NODE_ENV` | `development` | `production` requires `CORS_ALLOWED_ORIGINS`. |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Cloud Run sets `PORT`. |
| `CORS_ALLOWED_ORIGINS` | (empty) | Comma-separated exact origins, e.g. `chrome-extension://<id>`. When empty in development, any `chrome-extension://` origin and `http://localhost` are allowed. |
| `RATE_LIMIT_PER_MINUTE` | `30` | POSTs per minute per client IP. `0` turns it off. |
| `AXIOMS_API_KEY` | (none) | **Required in live mode.** One key for both MCP servers, from [console.axioms.ai/account/keys](https://console.axioms.ai/account/keys). |
| `AXIOMS_TRUTH_URL` / `AXIOMS_DEALS_URL` | `https://mcp.axioms.ai/mcp` / `…/mcp/deals` | |
| `LLM_PROVIDER` | `gemini` | `gemini` or `openai` (any OpenAI-compatible API, via `OPENAI_BASE_URL`). |
| `GEMINI_API_KEY` | (none) | **Required** with `gemini`. The free tier works. |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | `gemini-3.8-flash` / `gemini-3.5-flash-lite` | The fallback is used when the main model is overloaded. |
| `SEARCH_PROVIDER` | `tavily` | `tavily` or `brave`. |
| `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` | (none) | **Required** for the chosen provider. |
| `MAX_CANDIDATES`, `MAX_CLAIMS_PER_CANDIDATE`, `MAX_CLAIM_CHECKS`, `MAX_MERCHANT_CHECKS`, `CHECK_WAIT_MS` | 5, 2, 8, 5, 6000 | Per-search budgets. Each check or lookup is one upstream call. |

The extension has one build-time setting:

| Variable | Notes |
| --- | --- |
| `VITE_API_BASE_URL` | The server URL baked into the extension. Production builds (`npm run build -w extension`) fail without it, and it must be `https` unless it points at localhost. Local builds (`build:local`, `dev`) read `extension/.env.development` (`http://localhost:3000`). The value also goes into the manifest's `host_permissions`. |

## Mock mode

`MOCK_MODE=true` (or `npm run dev:mock`) runs the whole pipeline without keys or network calls:

- Axioms and SimplyCodes calls go through the **real MCP client** to an in-process fixture server (`server/src/mock/fake-axioms-server.ts`). That server speaks the same protocol: sessions, SSE replies, `pending` checks that need polling, `merchant_not_found`, and literal codes that the client must strip. Mock mode therefore exercises the same code path as live.
- The LLM is a keyword heuristic, and search returns fixture pages on `.example` domains.
- Every response carries `mock: true`, and `/health` reports `"mode": "mock"`. The extension shows a banner and MOCK pills.

## Tests and checks

```bash
npm run typecheck     # shared build + server tsc + extension tsc
npm test              # server and extension unit/integration tests
npm run build         # server bundle + extension build for localhost
npm run e2e:mock      # starts the built server in mock mode and walks the pipeline over HTTP
```

The tests cover:

- **MCP client.** Request shape (initialize, then `notifications/initialized`, then a single `tools/call` with Bearer auth and `mcp-session-id`, never a batch), one request in flight at a time, SSE and JSON replies, session re-open, `developer_access_required` (tool result and JSON-RPC `-32001`), `invalid_token`, `rate_capped`, `rate_limited` with `retry_after` and the `Retry-After` header (both HTTP 200 and 429), `merchant_not_found`, and network failure.
- **Pipeline.** The full mock flow, privacy of the consult question, the claim-check budget, stopping on `rate_capped`, Axioms being unavailable, rejection of LLM output that points at nonexistent results, and live wiring that uses no mocks.
- **Multiple lists.** Create, rename, delete, select, per-list items and traits, guards against stale results, and migration of the old single-list storage.
- **Side panel.** Rendering rules (verifier and date, unverified states, reveal-only deals, MOCK labels, no `javascript:` links), plus a jsdom run of the real controller.

## Deploying the server (Google Cloud Run)

Cloud Run fits this server: it is stateless, scales to zero, and gives you HTTPS. The `Dockerfile` bundles the server into one file and runs it on `node:22-alpine` as a non-root user. `/health` is the health check.

1. **Get the extension ID first.** The server's CORS needs it. Build and load the extension once (`npm run build`, then load `extension/dist` unpacked) and copy its ID from `chrome://extensions`. An unpacked extension keeps the same ID as long as it is loaded from the same folder. To fix the ID across machines, add a `"key"` to `extension/manifest.json`, or publish to the Chrome Web Store.
2. **Store the keys as secrets.**
   ```bash
   printf %s "$AXIOMS_API_KEY"  | gcloud secrets create axioms-api-key --data-file=-
   printf %s "$GEMINI_API_KEY"  | gcloud secrets create gemini-api-key --data-file=-
   printf %s "$TAVILY_API_KEY"  | gcloud secrets create tavily-api-key --data-file=-
   ```
3. **Deploy** from the repo root (Cloud Build uses the `Dockerfile`):
   ```bash
   gcloud run deploy productmatch --source . --region us-central1 --allow-unauthenticated \
     --set-env-vars NODE_ENV=production,CORS_ALLOWED_ORIGINS=chrome-extension://<your-extension-id> \
     --set-secrets AXIOMS_API_KEY=axioms-api-key:latest,GEMINI_API_KEY=gemini-api-key:latest,TAVILY_API_KEY=tavily-api-key:latest
   ```
   Check it with `curl https://<service-url>/health`, which should return `"mode":"live"`.
4. **Build the extension against it** and reload it from the same folder:
   ```bash
   VITE_API_BASE_URL=https://<service-url> npm run build:prod
   ```

Notes:

- Caches (truth packs, merchant records) and the rate limiter are in memory per instance, which is fine for this load. Pending `axioms_check` jobs live at Axioms and are polled by `check_id`, so any instance can answer a poll.
- The API holds your upstream keys and has no user accounts. The CORS allow-list and the per-IP rate limit are the protection. Keep the budgets in `.env.example` conservative.
- The image also runs on any container host (Fly.io, Render, a VM). Set the same variables there.

## Loading the extension

1. Build it: `npm run build` for localhost, or `VITE_API_BASE_URL=https://… npm run build:prod` for a deployed server.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `extension/dist`.
3. Click the toolbar icon to open the side panel. Pick or create a list, add favorites (type a name, or use "Add the product in this tab"), then click **Find matches**.

## Axioms.ai MCP notes

- The request and response shapes are in one file, `server/src/services/axioms/schemas.ts`. They were transcribed from <https://developers.axioms.ai/tools.json> and `llms-full.txt` (fetched 2026-12-15).
- **Not confirmed with a live call:** the exact body of refusals. The published output schemas don't include them. From the docs' prose, the client reads `structuredContent.error`, `retry_after`, `resets_at`, `apply_url` and `target_endpoint`, falls back to scanning the text content for the error code, and maps anything unknown to `upstream_error`. If a live call shows a different shape, update `RefusalBody` in `schemas.ts` and `callToolNow` in `mcp-client.ts`.
- **Error states** and how they appear:

  | State | Shown as |
  | --- | --- |
  | `developer_access_required` | A notice with the apply link. |
  | `invalid_token` | A notice to check `AXIOMS_API_KEY`. |
  | `rate_capped` | A notice with the reset time (daily cap, 4:00 PM PT). Further checks in that search are skipped and marked as such. |
  | `rate_limited` | Waited out and retried when `retry_after` ≤ `AXIOMS_MAX_RETRY_AFTER_SEC`, otherwise reported. |
  | `merchant_not_found` | "SimplyCodes has no record for …". |
- `get_merchant_verification`, which is outside the promo cap, runs automatically. `get_merchant_codes`, which counts toward the cap, runs only when the user clicks "Show verified codes".
- The merchant sent to SimplyCodes is the exact host of the product page the search returned, minus `www.`. It is never a guessed domain.
