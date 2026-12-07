// Dashboard users. `tokenVersion` is bumped to revoke every existing session (e.g. on password change).
//  • admin  — the site owner: website editing, inbox, accounts and the trackers (/admin).
//  • member — a friend with their own trackers only (/others). Created by the admin.
import { Schema, model } from './_shared.js';

const userSchema = new Schema(
  {
    username: { type: String, required: true, unique: true, trim: true, lowercase: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['admin', 'member'], default: 'admin' },
    name: { type: String, trim: true, default: '', maxlength: 60 },
    // Passcode for the Money and The Secret tabs (HMAC of the digits). Empty = not set yet.
    lockHash: { type: String, default: '', select: false },
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => ({ id: String(ret._id), username: ret.username, name: ret.name ?? '', role: ret.role ?? 'admin', lastLoginAt: ret.lastLoginAt, createdAt: ret.createdAt }),
    },
  }
);

export const User = model('User', userSchema);
