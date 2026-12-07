// Per-person tracker data. Every tracker collection (weight, diet, to-do, money, SDE-2, interviews,
// The Secret) gets an `owner` field, and every query on it is limited to the signed-in person
// automatically, so a route can never see or change someone else's records — even if it forgets to filter.
//
// The signed-in user is carried through each request with AsyncLocalStorage (see withOwner()).
// With no user in context, owned queries refuse to run instead of touching everyone's data.
import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';

const store = new AsyncLocalStorage();

/** Runs `fn` with `userId` as the owner of every tracker query made inside it. */
export const runAsOwner = (userId, fn) => store.run({ userId }, fn);

/** Express middleware: tracker queries in this request belong to req.user. */
export const withOwner = (req, _res, next) => runAsOwner(req.user._id, next);

function ownerId() {
  const id = store.getStore()?.userId;
  if (!id) throw new Error('Tracker data was queried without a signed-in owner.');
  return new mongoose.Types.ObjectId(String(id));
}

const QUERY_OPS = ['find', 'findOne', 'countDocuments', 'distinct', 'updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'replaceOne', 'deleteOne', 'deleteMany'];

export function ownedPlugin(schema) {
  schema.add({ owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true, index: true } });
  schema.pre(QUERY_OPS, function scope() {
    this.where({ owner: ownerId() });
  });
  schema.pre('aggregate', function scope() {
    this.pipeline().unshift({ $match: { owner: ownerId() } });
  });
  schema.pre('validate', function stamp() {
    if (this.isNew && !this.owner) this.owner = ownerId();
  });
  schema.pre('insertMany', function stamp(next, docs) {
    for (const d of docs) d.owner ??= ownerId();
    next();
  });
  // Hide the internal field from API responses.
  const prev = schema.get('toJSON')?.transform;
  schema.set('toJSON', {
    ...schema.get('toJSON'),
    transform(doc, ret, opts) {
      const out = prev ? prev(doc, ret, opts) ?? ret : ret;
      delete out.owner;
      return out;
    },
  });
}
