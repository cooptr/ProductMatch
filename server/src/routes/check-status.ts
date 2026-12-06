import { Hono } from 'hono';
import { pollClaimCheck } from '../services/axioms-client.js';

export const checkStatusRoute = new Hono();

/** Poll the status of a pending axioms_check claim verification job. */
checkStatusRoute.get('/check/:id', async (c) => {
  const checkId = c.req.param('id');
  if (!/^chk_[0-9a-f]{32}$/i.test(checkId)) {
    return c.json({ error: 'Invalid checkId format.' }, 400);
  }
  const status = await pollClaimCheck(checkId);
  return c.json(status);
});
