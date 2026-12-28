import { adminRoutes } from './api/admin';
import { publicRoutes } from './api/public';
import { setupRoutes } from './api/setup';
import { staffRoutes } from './api/staff';
import { nowSec } from './domain/time';
import type { Env } from './env';
import { handle } from './http';
import { purgeOld } from './store/requests';

const routes = [...setupRoutes, ...publicRoutes, ...staffRoutes, ...adminRoutes];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    return handle(req, env, routes, nowSec());
  },
  async scheduled(_c: ScheduledController, env: Env): Promise<void> {
    await purgeOld(env, nowSec());
  },
};
