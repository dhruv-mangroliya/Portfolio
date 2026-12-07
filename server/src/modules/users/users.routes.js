// Friends' accounts (site owner only). Members sign in at /others and see only their own trackers.
//   GET    /admin/users                      { users }   members, newest first
//   POST   /admin/users                      { username, name?, password }
//   PATCH  /admin/users/:id                  { name?, password? }  a new password signs them out everywhere
//   POST   /admin/users/:id/reset-passcode   they choose a new Money / Secret passcode next time
//   DELETE /admin/users/:id                  removes the account and all of its tracker data
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { User } from '../../models/index.js';
import { ownedPlugin, runAsOwner } from '../../models/owned.js';
import { AppError, NotFound } from '../../utils/errors.js';
import { hashPassword } from '../../utils/password.js';
import { zObjectId, zText } from '../../utils/validators.js';

const zUsername = z
  .string({ required_error: 'Username is required.' })
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'Use 3–40 letters, digits, dots, dashes or underscores.');
const zPassword = z.string({ required_error: 'Password is required.' }).min(10, 'At least 10 characters.').max(200, 'At most 200 characters.');
const idParam = z.object({ id: zObjectId });

/** Every model holding per-person tracker data. */
const ownedModels = () => mongoose.modelNames().map((n) => mongoose.model(n)).filter((M) => M.schema.plugins.some((p) => p.fn === ownedPlugin));

async function member(id) {
  const user = await User.findOne({ _id: id, role: 'member' });
  if (!user) throw NotFound('Account not found.');
  return user;
}
const out = async (u) => {
  const { lockHash } = (await User.findById(u._id).select('+lockHash').lean()) ?? {};
  return { ...u.toJSON(), hasPasscode: !!lockHash };
};

export const userRoutes = Router()
  .get('/', async (_req, res) => {
    const users = await User.find({ role: 'member' }).select('+lockHash').sort({ createdAt: -1 });
    res.json({ users: users.map((u) => ({ ...u.toJSON(), hasPasscode: !!u.lockHash })) });
  })
  .post('/', validate({ body: z.object({ username: zUsername, name: zText(60), password: zPassword }) }), async (req, res) => {
    const { username, name, password } = req.valid.body;
    if (await User.exists({ username })) throw new AppError(409, 'VALIDATION_ERROR', 'That username is taken.', { fields: { username: 'That username is taken.' } });
    const user = await User.create({ username, name, role: 'member', passwordHash: await hashPassword(password) });
    res.status(201).json({ user: await out(user) });
  })
  .patch('/:id', validate({ params: idParam, body: z.object({ name: zText(60).optional(), password: zPassword.optional() }) }), async (req, res) => {
    const user = await member(req.valid.params.id);
    const { name, password } = req.valid.body;
    if (name !== undefined) user.name = name;
    if (password) {
      user.passwordHash = await hashPassword(password);
      user.tokenVersion += 1; // signs them out everywhere
    }
    await user.save();
    res.json({ user: await out(user) });
  })
  .post('/:id/reset-passcode', validate({ params: idParam }), async (req, res) => {
    const user = await member(req.valid.params.id);
    await User.updateOne({ _id: user._id }, { $set: { lockHash: '' } });
    res.json({ user: await out(user) });
  })
  .delete('/:id', validate({ params: idParam }), async (req, res) => {
    const user = await member(req.valid.params.id);
    await runAsOwner(user._id, () => Promise.all(ownedModels().map((M) => M.deleteMany({}))));
    await User.deleteOne({ _id: user._id });
    res.status(204).end();
  });
