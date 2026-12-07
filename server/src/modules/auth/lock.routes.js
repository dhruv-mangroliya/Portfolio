// Passcode for the Money and The Secret tabs (stored hashed on the user).
//   POST /admin/lock   { passcode }            first time only (a new account, or after the site owner resets it)
//   PUT  /admin/lock   { current, passcode }   change it; needs the current one
import { Router } from 'express';
import { z } from 'zod';
import { loginLimiter } from '../../middleware/rateLimiters.js';
import { validate } from '../../middleware/validate.js';
import { User } from '../../models/index.js';
import { AppError } from '../../utils/errors.js';
import { lockHashOf, passcodeMatches } from '../../utils/passcode.js';

const digits = (label) => z.string({ required_error: `${label} is required.` }).regex(/^\d{4,12}$/, 'Use 4 to 12 digits.');
const me = (req) => User.findById(req.user._id).select('+lockHash');

export const lockRoutes = Router()
  .post('/', validate({ body: z.object({ passcode: digits('Passcode') }) }), async (req, res) => {
    const user = await me(req);
    if (user.lockHash) throw new AppError(409, 'PASSCODE_ALREADY_SET', 'A passcode is already set. Change it in Settings.');
    user.lockHash = lockHashOf(req.valid.body.passcode);
    await user.save();
    res.status(204).end();
  })
  .put('/', loginLimiter, validate({ body: z.object({ current: digits('Current passcode'), passcode: digits('New passcode') }) }), async (req, res) => {
    const user = await me(req);
    const { current, passcode } = req.valid.body;
    if (!user.lockHash) throw new AppError(409, 'PASSCODE_NOT_SET', 'No passcode yet — choose one first.');
    if (!passcodeMatches(current, user.lockHash)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Current passcode is wrong.', { fields: { current: 'Current passcode is wrong.' } });
    }
    user.lockHash = lockHashOf(passcode);
    await user.save();
    res.status(204).end();
  });
