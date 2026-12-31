// API v1 route table.
import { Router } from 'express';
import { dbState, isDbReady } from '../db/connection.js';
import { requireAdmin, requireAuth } from '../middleware/authenticate.js';
import { withOwner } from '../models/owned.js';
import { lockRoutes } from '../modules/auth/lock.routes.js';
import { userRoutes } from '../modules/users/users.routes.js';
import { requireDb } from '../middleware/requireDb.js';
import { authRoutes } from '../modules/auth/auth.routes.js';
import { collectionRoutes } from '../modules/collections/collections.routes.js';
import { contactRoutes } from '../modules/contact/contact.routes.js';
import { contentRoutes } from '../modules/content/content.routes.js';
import { dashboardRoutes } from '../modules/dashboard/dashboard.routes.js';
import { mediaAdminRoutes } from '../modules/media/media.admin.routes.js';
import { dietRoutes } from '../modules/diet/diet.routes.js';
import { todoRoutes } from '../modules/todo/todo.routes.js';
import { moneyRoutes } from '../modules/money/money.routes.js';
import { interviewRoutes } from '../modules/interviews/interviews.routes.js';
import { targetRoutes } from '../modules/targets/targets.routes.js';
import { todayRoutes } from '../modules/today/today.routes.js';
import { secretRoutes } from '../modules/secret/secret.routes.js';
import { sdeRoutes } from '../modules/sde/sde.routes.js';
import { weightRoutes } from '../modules/weight/weight.routes.js';
import { mediaRoutes } from '../modules/media/media.routes.js';
import { messageRoutes } from '../modules/messages/messages.routes.js';
import { profileRoutes } from '../modules/profile/profile.routes.js';
import { themeRoutes } from '../modules/theme/theme.routes.js';

export function apiV1() {
  const api = Router();

  // Health checks work even while the database is down.
  api.get('/health', (_req, res) =>
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()), db: dbState() })
  );
  api.get('/health/ready', (_req, res) =>
    res.status(isDbReady() ? 200 : 503).json({ ready: isDbReady(), db: dbState() })
  );

  api.use(requireDb);

  // Public
  api.use('/content', contentRoutes);
  api.use('/contact', contactRoutes);
  api.use('/auth', authRoutes);
  api.use('/media', mediaRoutes);

  // Signed in. Trackers are for everyone with an account (each sees only their own records);
  // website editing, inbox, accounts, SDE-2 and Interviews are for the site owner only.
  const admin = Router();
  admin.use(requireAuth, withOwner);
  admin.use('/weight', weightRoutes);
  admin.use('/diet', dietRoutes);
  admin.use('/today', todayRoutes);
  admin.use('/todo', todoRoutes);
  admin.use('/money', moneyRoutes);
  admin.use('/secret', secretRoutes);
  admin.use('/targets', targetRoutes);
  admin.use('/lock', lockRoutes);
  admin.use('/theme', (req, res, next) => (req.method === 'GET' ? next() : requireAdmin(req, res, next)), themeRoutes); // everyone sees the site's colours

  const owner = Router();
  owner.use(requireAdmin);
  owner.use('/dashboard', dashboardRoutes);
  owner.use('/profile', profileRoutes);
  owner.use('/media', mediaAdminRoutes);
  owner.use('/messages', messageRoutes);
  owner.use('/users', userRoutes);
  owner.use('/sde', sdeRoutes);
  owner.use('/interviews', interviewRoutes);
  owner.use('/collections/:collection', collectionRoutes);
  admin.use(owner);
  api.use('/admin', admin);

  return api;
}
