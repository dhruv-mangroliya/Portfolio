import { User } from '../../models/index.js';
import * as auth from './auth.service.js';

export async function login(req, res) {
  const { username, password } = req.valid.body;
  const user = await auth.authenticate(username, password);
  auth.setSessionCookie(res, user);
  req.log.info({ user: user.username, role: user.role }, 'Signed in');
  res.json({ user });
}

export function logout(_req, res) {
  auth.clearSessionCookie(res);
  res.status(204).end();
}

export async function me(req, res) {
  const { lockHash } = (await User.findById(req.user._id).select('+lockHash').lean()) ?? {};
  res.json({ user: { ...req.user.toJSON(), hasPasscode: !!lockHash } });
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body;
  const user = await auth.changePassword(req.user._id, currentPassword, newPassword);
  auth.setSessionCookie(res, user); // keep this session signed in
  res.status(204).end();
}
