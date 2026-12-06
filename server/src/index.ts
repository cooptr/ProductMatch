import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { auditRoute } from './routes/audit.js';
import { checkStatusRoute } from './routes/check-status.js';
import { recommendRoute } from './routes/recommend.js';
import { rulesRoute } from './routes/rules.js';

const app = new Hono();
const allowedOrigin = process.env.ALLOWED_EXTENSION_ORIGIN ?? '*';

app.use(
  '/api/*',
  cors({
    origin: allowedOrigin,
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type'],
  }),
);

app.get('/health', (c) => c.json({ ok: true }));
app.route('/api', rulesRoute);
app.route('/api', auditRoute);
app.route('/api', checkStatusRoute);
app.route('/api', recommendRoute);

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, () => {
  console.log(`Product Recommender API listening on http://localhost:${port}`);
});

export { app };
