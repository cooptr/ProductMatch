# Product Recommender Extension Skeleton

Manifest V3 Chrome/Edge side-panel extension + lightweight Node/Hono backend that turns liked products into decision rules (via LLM trait extraction + Axioms.ai), audits product pages you browse, and searches for matching alternatives.

## Layout

- `shared/` — Shared TypeScript interfaces (`RuleProfile`, `PageProduct`, `AuditResult`, etc.).
- `extension/` — Manifest V3 Chrome extension (`sidepanel`, `service-worker`, `extractor`).
- `server/` — Hono API server wrapping `axioms_consult`/`axioms_check`, product spec/INCI checks, LLM extraction, and web search.

## Setup (Requires Node.js >= 20)

1. Install dependencies from the repo root:
   ```bash
   npm install
   ```
2. Configure environment variables in `server/.env` (copy from `server/.env.example`):
   ```bash
   cp server/.env.example server/.env
   ```
3. Run the backend and extension build in separate terminals:
   ```bash
   npm run dev:server
   npm run dev:ext
   ```
4. Load the unpacked extension in Chrome:
   - Visit `chrome://extensions`
   - Enable **Developer mode**
   - Click **Load unpacked** and select `extension/dist/`

## Tests

```bash
npm run typecheck
npm test
```

## Next Integration Points

- `server/src/services/axioms-client.ts` — Connect your Axioms MCP/API transport (`axioms_consult` and `axioms_check`).
- `server/src/services/llm.ts` — Connect your Gemini Flash / OpenAI mini / Claude Haiku SDK call.
- `server/src/services/web-search.ts` — Connect your search provider (or Gemini Search grounding).
