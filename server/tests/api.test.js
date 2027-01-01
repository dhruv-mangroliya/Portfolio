// API integration tests against a real, throwaway MongoDB database.
//   npm test   (uses TEST_MONGODB_URI, default mongodb://127.0.0.1:27017/dhruv_site_test)
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { bootstrapDb } from '../src/db/bootstrap.js';
import { connectDb, disconnectDb } from '../src/db/connection.js';
import { User } from '../src/models/index.js';
import { hashPassword } from '../src/utils/password.js';
import { DEFAULT_SEO } from '../src/modules/seo/seo.defaults.js';
import { buildHeadTags, renderIndexHtml } from '../src/modules/seo/seo.service.js';
import { MONEY_PASSCODE } from '../src/modules/money/money.routes.js';

const TEST_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/dhruv_site_test';
const PASSWORD = 'correct-horse-battery';
const app = createApp();

/** Adds the Money passcode header to every request an agent makes. */
function withPasscode(agent) {
  for (const m of ['get', 'post', 'patch', 'put', 'delete']) {
    const orig = agent[m].bind(agent);
    agent[m] = (...args) => orig(...args).set('X-Money-Passcode', MONEY_PASSCODE);
  }
  return agent;
}

/** Returns a supertest agent that keeps cookies, already signed in. */
async function signedIn(password = PASSWORD) {
  const agent = request.agent(app);
  await agent.post('/api/v1/auth/login').send({ username: 'tester', password }).expect(200);
  return agent;
}

before(async () => {
  const dbName = new URL(TEST_URI.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.slice(1);
  if (!/test/i.test(dbName)) throw new Error(`Refusing to run tests against non-test database "${dbName}".`);
  await connectDb({ uri: TEST_URI, retry: false });
  await mongoose.connection.dropDatabase();
  await bootstrapDb();
  await User.create({ username: 'tester', passwordHash: await hashPassword(PASSWORD) });
  await bootstrapDb(); // stores the site owner's passcode, as on a real start-up
});

after(async () => {
  await mongoose.connection.dropDatabase();
  await disconnectDb();
});

describe('health & errors', () => {
  test('health reports the database as up', async () => {
    const res = await request(app).get('/api/v1/health').expect(200);
    assert.equal(res.body.db, 'up');
    assert.ok(res.headers['x-request-id']);
    await request(app).get('/api/v1/health/ready').expect(200);
  });

  test('unknown routes return the standard error shape', async () => {
    const res = await request(app).get('/api/v1/nope').expect(404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
    assert.ok(res.body.error.requestId);
  });

  test('malformed JSON is a 400, not a 500', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"username":')
      .expect(400);
    assert.equal(res.body.error.code, 'BAD_REQUEST');
  });
});

describe('public content', () => {
  test('returns the seeded profile and collections without internal fields', async () => {
    const res = await request(app).get('/api/v1/content').expect(200);
    assert.equal(res.body.profile.name, 'Dhruv Mangroliya');
    assert.ok(res.body.experience.length >= 1);
    assert.ok(res.body.projects.length >= 1);
    const p = res.body.projects[0];
    assert.ok(p.id);
    for (const k of ['_id', 'hidden', 'order', '__v', 'createdAt']) assert.equal(p[k], undefined, k);
  });
});

describe('auth', () => {
  test('wrong password is rejected', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ username: 'tester', password: 'nope' }).expect(401);
    assert.equal(res.body.error.message, 'Incorrect username or password.');
  });

  test('missing fields give friendly validation messages', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({}).expect(400);
    assert.equal(res.body.error.fields.username, 'Username is required.');
    assert.equal(res.body.error.fields.password, 'Password is required.');
  });

  test('admin routes require a session', async () => {
    await request(app).get('/api/v1/admin/dashboard').expect(401);
    await request(app).get('/api/v1/auth/me').expect(401);
  });

  test('login sets an httpOnly cookie and /me returns the user', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ username: 'TESTER', password: PASSWORD }).expect(200);
    const cookie = res.headers['set-cookie'][0];
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.equal(res.body.user.passwordHash, undefined);
    const agent = await signedIn();
    const me = await agent.get('/api/v1/auth/me').expect(200);
    assert.equal(me.body.user.username, 'tester');
  });
});

describe('collections', () => {
  test('full lifecycle: create → hidden from public → publish → reorder → delete', async () => {
    const agent = await signedIn();
    const base = '/api/v1/admin/collections/projects';

    const created = await agent
      .post(base)
      .send({ title: '  Weight Tracker ', summary: 'Charts for my weight.', tech: ['React', ''], hidden: true })
      .expect(201);
    const item = created.body.item;
    assert.equal(item.title, 'Weight Tracker');
    assert.deepEqual(item.tech, ['React']);
    assert.equal(item.accent, 'auto');

    // New items go to the top of the list
    const { body: listed } = await agent.get(base).expect(200);
    assert.equal(listed.items[0].id, item.id);

    let pub = await request(app).get('/api/v1/content');
    assert.ok(!pub.body.projects.some((p) => p.id === item.id), 'hidden item must not be public');

    const patched = await agent.patch(`${base}/${item.id}`).send({ hidden: false }).expect(200);
    assert.equal(patched.body.item.title, 'Weight Tracker', 'PATCH must not reset other fields');
    pub = await request(app).get('/api/v1/content');
    assert.ok(pub.body.projects.some((p) => p.id === item.id));

    const ids = listed.items.map((i) => i.id).reverse();
    const reordered = await agent.put(`${base}/order`).send({ ids }).expect(200);
    assert.deepEqual(reordered.body.items.map((i) => i.id), ids);
    await agent.put(`${base}/order`).send({ ids: ids.slice(1) }).expect(400);

    await agent.delete(`${base}/${item.id}`).expect(204);
    await agent.get(`${base}/${item.id}`).expect(404);
  });

  test('validation errors are reported per field', async () => {
    const agent = await signedIn();
    const res = await agent
      .post('/api/v1/admin/collections/experience')
      .send({ company: 'Acme', companyUrl: 'javascript:alert(1)' })
      .expect(400);
    assert.equal(res.body.error.fields.role, 'Role is required.');
    assert.equal(res.body.error.fields.start, 'Start date is required.');
    assert.ok(res.body.error.fields.companyUrl);
  });

  test('unknown collection and bad id', async () => {
    const agent = await signedIn();
    await agent.get('/api/v1/admin/collections/unicorns').expect(404);
    await agent.get('/api/v1/admin/collections/projects/not-an-id').expect(400);
  });
});

describe('profile', () => {
  test('update profile', async () => {
    const agent = await signedIn();
    const { body } = await agent.get('/api/v1/admin/profile').expect(200);
    const res = await agent
      .put('/api/v1/admin/profile')
      .send({ ...body.profile, tagline: 'New tagline', email: 'Me@Example.com' })
      .expect(200);
    assert.equal(res.body.profile.tagline, 'New tagline');
    assert.equal(res.body.profile.email, 'me@example.com');
    await agent.put('/api/v1/admin/profile').send({ ...body.profile, name: '' }).expect(400);
  });
});

describe('contact & inbox', () => {
  test('visitor message appears in the admin inbox', async () => {
    await request(app)
      .post('/api/v1/contact')
      .send({ name: 'Asha', email: 'asha@example.com', message: 'Can you build me a dashboard?' })
      .expect(201);
    await request(app)
      .post('/api/v1/contact')
      .send({ name: 'Bot', email: 'b@example.com', message: 'spam spam spam', website: 'http://x' })
      .expect(400);

    const agent = await signedIn();
    const { body } = await agent.get('/api/v1/admin/messages?status=unread').expect(200);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].meta, undefined, 'visitor IP must not be exposed');
    const id = body.items[0].id;

    const read = await agent.patch(`/api/v1/admin/messages/${id}`).send({ read: true }).expect(200);
    assert.equal(read.body.message.read, true);

    const dash = await agent.get('/api/v1/admin/dashboard').expect(200);
    assert.equal(dash.body.messages.unread, 0);
    assert.ok(dash.body.counts.projects.total >= 1);

    await agent.delete(`/api/v1/admin/messages/${id}`).expect(204);
  });
});

describe('password change', () => {
  test('revokes other sessions but keeps the current one', async () => {
    const a = await signedIn();
    const b = await signedIn();
    await a
      .put('/api/v1/auth/password')
      .send({ currentPassword: 'wrong-password', newPassword: 'another-long-password' })
      .expect(400);
    await a
      .put('/api/v1/auth/password')
      .send({ currentPassword: PASSWORD, newPassword: 'another-long-password' })
      .expect(204);
    await a.get('/api/v1/auth/me').expect(200);
    await b.get('/api/v1/auth/me').expect(401);
    const c = await signedIn('another-long-password');
    // restore the original password so later tests can sign in
    await c.put('/api/v1/auth/password').send({ currentPassword: 'another-long-password', newPassword: PASSWORD }).expect(204);
  });
});

describe('profile photo', () => {
  // 1×1 PNG
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const crop = { x: 0.5, y: 0.4, zoom: 1.5 };

  test('upload → served publicly → re-crop → remove', async () => {
    const agent = await signedIn();
    await request(app).put('/api/v1/admin/profile/photo').send({ image: PNG, original: PNG, crop }).expect(401);

    // re-cropping before any upload is refused
    await agent.put('/api/v1/admin/profile/photo').send({ image: PNG, crop }).expect(400);

    const up = await agent.put('/api/v1/admin/profile/photo').send({ image: PNG, original: PNG, crop }).expect(200);
    const { photo } = up.body.profile;
    assert.match(photo.url, /^\/api\/v1\/media\/[a-f\d]{24}$/);
    assert.deepEqual(photo.crop, crop);

    const img = await request(app).get(photo.url).expect(200);
    assert.equal(img.headers['content-type'], 'image/png');
    assert.match(img.headers['cache-control'], /immutable/);

    const pub = await request(app).get('/api/v1/content').expect(200);
    assert.equal(pub.body.profile.photoUrl, photo.url);
    assert.equal(pub.body.profile.photo, undefined, 'internal photo ids are not public');

    // change only the crop: new image, same original, old image deleted
    const re = await agent.put('/api/v1/admin/profile/photo').send({ image: PNG, crop: { ...crop, zoom: 2 } }).expect(200);
    assert.equal(re.body.profile.photo.originalId, photo.originalId);
    assert.notEqual(re.body.profile.photo.url, photo.url);
    await request(app).get(photo.url).expect(404);

    await agent.delete('/api/v1/admin/profile/photo').expect(200);
    await request(app).get(re.body.profile.photo.url).expect(404);
    const after = await request(app).get('/api/v1/content');
    assert.equal(after.body.profile.photoUrl, '');
  });

  test('rejects files that are not really images', async () => {
    const agent = await signedIn();
    const fake = `data:image/png;base64,${Buffer.from('<script>alert(1)</script> not a png').toString('base64')}`;
    const res = await agent.put('/api/v1/admin/profile/photo').send({ image: fake, original: fake, crop }).expect(400);
    assert.equal(res.body.error.message, 'That file is not a valid image.');
    await agent.put('/api/v1/admin/profile/photo').send({ image: 'data:text/html;base64,AAAA', crop }).expect(400);
  });
});

describe('theme', () => {
  const custom = {
    preset: 'custom',
    colors: { background: '#FFFFFF', surface: '#ffffff', text: '#000000', primary: '#001f54', accent: '#ffc300', dark: '#000814' },
    gradient: ['#001f54', '#034078'],
    palette: ['#001f54', '#ffc300', '#000814', '#034078', '#1282a2', '#fefcfb'],
  };

  test('defaults to black · white · navy · yellow and is public', async () => {
    const { body } = await request(app).get('/api/v1/content').expect(200);
    assert.equal(body.theme.preset, 'navy-gold');
    assert.equal(body.theme.colors.accent, '#facc15');
    assert.equal(body.theme.palette.length, 6);
  });

  test('admin can save a custom theme; invalid colours are rejected', async () => {
    await request(app).put('/api/v1/admin/theme').send(custom).expect(401);
    const agent = await signedIn();
    const saved = await agent.put('/api/v1/admin/theme').send(custom).expect(200);
    assert.equal(saved.body.theme.colors.background, '#ffffff', 'hex is normalised to lower case');
    assert.equal(saved.body.theme.colors._id, undefined);

    const pub = await request(app).get('/api/v1/content');
    assert.equal(pub.body.theme.colors.primary, '#001f54');

    const bad = await agent
      .put('/api/v1/admin/theme')
      .send({ ...custom, colors: { ...custom.colors, primary: 'navy' }, palette: ['#000000'] })
      .expect(400);
    assert.ok(bad.body.error.fields['colors.primary']);
    assert.ok(bad.body.error.fields.palette);

    const current = await agent.get('/api/v1/admin/theme').expect(200);
    assert.equal(current.body.theme.colors.primary, '#001f54');
    assert.equal(current.body.defaultTheme.preset, 'navy-gold');
  });
});

describe('seo', () => {
  test('defaults are set and public', async () => {
    const { body } = await request(app).get('/api/v1/content').expect(200);
    assert.equal(body.profile.seo.title, 'Dhruv Mangroliya | Software Engineer & Full-Stack Developer');
    assert.equal(body.profile.seo.description, DEFAULT_SEO.description);
  });

  test('head tags escape user text and include structured data', () => {
    const html = buildHeadTags({ name: 'Dhruv', seo: { title: 'A "quoted" <b>title</b>', description: "It's </script><script>x" } });
    assert.match(html, /<title>A &quot;quoted&quot; &lt;b&gt;title&lt;\/b&gt;<\/title>/);
    assert.ok(!html.includes('</script><script>x'), 'description cannot break out of the JSON-LD script');
    assert.match(html, /"@type":"Person"/);
  });

  test('index.html gets the saved title/description injected', async () => {
    const agent = await signedIn();
    const { body } = await agent.get('/api/v1/admin/profile');
    await agent
      .put('/api/v1/admin/profile')
      .send({ ...body.profile, seo: { title: 'Custom title', description: 'Custom description' } })
      .expect(200);
    const template = '<head>\n<!-- seo:start -->\n<title>old</title>\n<!-- seo:end -->\n</head>';
    const html = await renderIndexHtml(template);
    assert.match(html, /<title>Custom title<\/title>/);
    assert.match(html, /<meta name="description" content="Custom description" \/>/);
    assert.ok(!html.includes('<title>old</title>'));
  });
});

describe('project cover upload', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  test('gallery: upload → reorder/remove → deleted images are cleaned up', async () => {
    await request(app).post('/api/v1/admin/media').send({ image: PNG }).expect(401);
    const agent = await signedIn();
    const urls = [];
    for (let i = 0; i < 3; i++) urls.push((await agent.post('/api/v1/admin/media').send({ image: PNG }).expect(201)).body.media.url);

    const base = '/api/v1/admin/collections/projects';
    const { body } = await agent.post(base).send({ title: 'InventoryBook.in', summary: 'Inventory app.', images: urls }).expect(201);
    assert.deepEqual(body.item.images, urls);
    const pub = await request(app).get('/api/v1/content');
    assert.deepEqual(pub.body.projects.find((p) => p.id === body.item.id).images, urls);

    // reorder + drop the first one → only that one is deleted
    await agent.patch(`${base}/${body.item.id}`).send({ images: [urls[2], urls[1]] }).expect(200);
    await request(app).get(urls[0]).expect(404);
    await request(app).get(urls[1]).expect(200);

    await agent.post(base).send({ title: 'x', summary: 'y', images: Array(11).fill(urls[1]) }).expect(400);
    await agent.post(base).send({ title: 'x', summary: 'y', images: ['javascript:alert(1)'] }).expect(400);

    await agent.delete(`${base}/${body.item.id}`).expect(204);
    await request(app).get(urls[1]).expect(404);
    await request(app).get(urls[2]).expect(404);
  });

  test('rejects non-images', async () => {
    const agent = await signedIn();
    await agent.post('/api/v1/admin/media').send({ image: 'data:image/png;base64,' + Buffer.from('nope, not a png file').toString('base64') }).expect(400);
  });
});

describe('weight tracker', () => {
  test('is private', async () => {
    await request(app).get('/api/v1/admin/weight').expect(401);
    await request(app).put('/api/v1/admin/weight/2026-01-01').send({ weight: 70 }).expect(401);
  });

  test('log → update same day → range filter → delete', async () => {
    const agent = await signedIn();
    const base = '/api/v1/admin/weight';
    let res = await agent.put(`${base}/2026-03-02`).send({ weight: '72.46', note: 'morning' }).expect(201);
    assert.equal(res.body.entry.weight, 72.46);
    assert.equal(res.body.created, true);
    await agent.put(`${base}/2026-03-01`).send({ weight: 73 }).expect(201);
    await agent.put(`${base}/2026-03-05`).send({ weight: 71.8 }).expect(201);

    res = await agent.put(`${base}/2026-03-02`).send({ weight: 72.2 }).expect(200); // one entry per day
    assert.equal(res.body.created, false);

    res = await agent.get(base).expect(200);
    assert.deepEqual(res.body.entries.map((e) => [e.date, e.weight]), [['2026-03-01', 73], ['2026-03-02', 72.2], ['2026-03-05', 71.8]]);
    res = await agent.get(`${base}?from=2026-03-02&to=2026-03-04`).expect(200);
    assert.deepEqual(res.body.entries.map((e) => e.date), ['2026-03-02']);

    await agent.delete(`${base}/2026-03-05`).expect(204);
    await agent.delete(`${base}/2026-03-05`).expect(404);
  });

  test('rejects bad dates and weights', async () => {
    const agent = await signedIn();
    const base = '/api/v1/admin/weight';
    await agent.put(`${base}/2026-02-30`).send({ weight: 70 }).expect(400);
    await agent.put(`${base}/yesterday`).send({ weight: 70 }).expect(400);
    const res = await agent.put(`${base}/2026-03-10`).send({ weight: 5 }).expect(400);
    assert.ok(res.body.error.fields.weight);
    await agent.put(`${base}/2026-03-10`).send({}).expect(400);
  });
});

describe('diet tracker', () => {
  test('is private', async () => {
    await request(app).get('/api/v1/admin/diet/plan').expect(401);
    await request(app).put('/api/v1/admin/diet/days/2026-01-01').send({}).expect(401);
  });

  test('starter plan → edit plan → tick a day → summaries', async () => {
    const agent = await signedIn();
    let res = await agent.get('/api/v1/admin/diet/plan').expect(200);
    const plan = res.body.plan;
    assert.ok(plan.sessions.length >= 5);
    assert.ok(plan.supplements.some((s) => s.name === 'B12'));

    plan.sessions[0].items.push({ id: 'eggs', name: 'Eggs', protein: '12', calories: 140, quantity: '2' });
    res = await agent.put('/api/v1/admin/diet/plan').send({ sessions: plan.sessions, supplements: plan.supplements, preparations: plan.preparations }).expect(200);
    assert.equal(res.body.plan.sessions[0].items.at(-1).protein, 12);

    res = await agent.get('/api/v1/admin/diet/days/2026-03-03').expect(200);
    assert.deepEqual(res.body.day.items, []);

    const day = {
      items: [{ itemId: 'eggs', sessionId: plan.sessions[0].id, name: 'Eggs', protein: 12, calories: 140, quantity: '2' }],
      extras: [{ id: 'x1', name: 'Pizza', protein: 10, calories: 300 }],
      supplements: ['b12'],
      preparations: [],
    };
    await agent.put('/api/v1/admin/diet/days/2026-03-03').send(day).expect(200);
    res = await agent.get('/api/v1/admin/diet/days?from=2026-03-01&to=2026-03-31').expect(200);
    assert.deepEqual(res.body.days, [{ date: '2026-03-03', protein: 22, calories: 440, items: 2, supplements: 1, supplementIds: ['b12'] }]);
  });

  test('rejects bad input', async () => {
    const agent = await signedIn();
    await agent.put('/api/v1/admin/diet/days/2026-13-40').send({ items: [], extras: [], supplements: [], preparations: [] }).expect(400);
    await agent.put('/api/v1/admin/diet/days/2026-03-04').send({ items: [], extras: [{ id: 'x', name: 'A', protein: -1, calories: 1 }], supplements: [], preparations: [] }).expect(400);
    await agent.put('/api/v1/admin/diet/plan').send({ sessions: [{ id: 's', name: '', target: { protein: 0, calories: 0 }, items: [] }], supplements: [], preparations: [] }).expect(400);
  });
});

describe('to-do board', () => {
  test('is private', async () => {
    await request(app).get('/api/v1/admin/todo/week/2026-03-02').expect(401);
  });

  test('categories, tasks, move, tick, carry over', async () => {
    const agent = await signedIn();
    const T = '/api/v1/admin/todo';
    const { body: { category: gym } } = await agent.post(`${T}/categories`).send({ name: 'Gym', color: 'lime', weeklyTarget: 3 }).expect(201);

    // week of Mon 2 Mar 2026: two tasks, one done
    const a = (await agent.post(`${T}/tasks`).send({ title: 'Leg day', categoryId: gym.id, weekStart: '2026-03-02', day: 0 }).expect(201)).body.task;
    const b = (await agent.post(`${T}/tasks`).send({ title: 'Push day', categoryId: gym.id, weekStart: '2026-03-02', day: 2 }).expect(201)).body.task;
    await agent.patch(`${T}/tasks/${a.id}`).send({ done: true }).expect(200);
    assert.equal(b.priority, null); // default: priorities are no longer used
    assert.equal((await agent.patch(`${T}/tasks/${b.id}`).send({ priority: 'high' }).expect(200)).body.task.priority, 'high');
    await agent.patch(`${T}/tasks/${b.id}`).send({ priority: 'urgent' }).expect(400);
    const moved = (await agent.patch(`${T}/tasks/${b.id}`).send({ day: 4, order: 0.5 }).expect(200)).body.task;
    assert.equal(moved.day, 4);

    let res = await agent.get(`${T}/week/2026-03-02`).expect(200);
    assert.equal(res.body.tasks.length, 2);
    assert.equal(res.body.categories[0].weeklyTarget, 3);

    // next week: the unfinished one rolls to Monday, the finished one stays
    res = await agent.post(`${T}/rollover`).send({ weekStart: '2026-03-09' }).expect(200);
    assert.equal(res.body.moved, 1);
    res = await agent.get(`${T}/week/2026-03-09`).expect(200);
    assert.deepEqual(res.body.tasks.map((t) => [t.title, t.day, t.carriedFrom]), [['Push day', 0, '2026-03-02']]);
    assert.equal((await agent.get(`${T}/week/2026-03-02`)).body.tasks.length, 1);

    // deleting a category keeps its tasks
    await agent.delete(`${T}/categories/${gym.id}`).expect(204);
    res = await agent.get(`${T}/week/2026-03-09`).expect(200);
    assert.equal(res.body.tasks[0].categoryId, null);
  });

  test('weeks must start on Monday; bad input rejected', async () => {
    const agent = await signedIn();
    const ok = await agent.post('/api/v1/admin/todo/categories').send({ name: 'Custom', color: '#AB12CD', weeklyTarget: 2 }).expect(201);
    assert.equal(ok.body.category.color, '#ab12cd');
    await agent.post('/api/v1/admin/todo/categories').send({ name: 'Bad', color: 'red; background:url(x)' }).expect(400);
    await agent.get('/api/v1/admin/todo/week/2026-03-03').expect(400);
    await agent.post('/api/v1/admin/todo/tasks').send({ title: '', weekStart: '2026-03-02' }).expect(400);
    await agent.post('/api/v1/admin/todo/tasks').send({ title: 'x', weekStart: '2026-03-02', day: 7 }).expect(400);
  });
});

describe('money tracker', () => {
  test('is private', async () => {
    await request(app).get('/api/v1/admin/money').expect(401);
  });

  test('needs the passcode even when signed in', async () => {
    const agent = await signedIn();
    let res = await agent.get('/api/v1/admin/money').expect(403);
    assert.equal(res.body.error.code, 'PASSCODE_REQUIRED');
    await agent.get('/api/v1/admin/money').set('X-Money-Passcode', `${MONEY_PASSCODE}0`).expect(403);
    await agent.get('/api/v1/admin/money').set('X-Money-Passcode', MONEY_PASSCODE).expect(200);
  });

  test('income, places and entries', async () => {
    const agent = withPasscode(await signedIn());
    const M = '/api/v1/admin/money';
    let res = await agent.get(M).expect(200);
    assert.deepEqual(res.body.accounts.map((a) => a.name), ['Bank', 'Mutual funds']); // defaults
    const [bank, mf] = res.body.accounts;

    await agent.post(`${M}/incomes`).send({ month: '2026-01', amount: '85000.5', source: 'Salary' }).expect(201);
    await agent.post(`${M}/incomes`).send({ month: '2026-01', amount: 15000, source: 'Freelance' }).expect(201);

    await agent.post(`${M}/transfers`).send({ accountId: bank.id, amount: 30000, date: '2026-01-05', note: 'Salary saved' }).expect(201);
    await agent.post(`${M}/transfers`).send({ accountId: mf.id, amount: '20000', date: '2026-01-10' }).expect(201);
    const w = (await agent.post(`${M}/transfers`).send({ accountId: bank.id, amount: -5000, date: '2026-02-01', note: 'Rent' }).expect(201)).body.item;
    await agent.post(`${M}/transfers`).send({ accountId: bank.id, amount: 0, date: '2026-02-01' }).expect(400);

    res = await agent.get(M).expect(200);
    assert.equal(res.body.incomes.reduce((a, e) => a + e.amount, 0), 100000.5);
    assert.deepEqual(res.body.transfers.map((t) => [t.date, t.amount]), [['2026-02-01', -5000], ['2026-01-10', 20000], ['2026-01-05', 30000]]);
    await agent.delete(`${M}/transfers/${w.id}`).expect(204);

    // deleting a place removes its amounts
    await agent.delete(`${M}/accounts/${bank.id}`).expect(204);
    res = await agent.get(M).expect(200);
    assert.deepEqual(res.body.transfers.map((t) => t.amount), [20000]); // only the Mutual funds entry is left
  });

  test('rejects bad input', async () => {
    const agent = withPasscode(await signedIn());
    await agent.post('/api/v1/admin/money/incomes').send({ month: '2026-13', amount: 1 }).expect(400);
    await agent.post('/api/v1/admin/money/incomes').send({ month: '2026-01', amount: -1 }).expect(400);
    await agent.post('/api/v1/admin/money/transfers').send({ accountId: '0123456789abcdef01234567', amount: 5, date: '2026-01-01' }).expect(400);
  });
});

describe('to-do yearly goals', () => {
  test('progress = finished cards in the year; untick / delete take it back', async () => {
    const agent = await signedIn();
    const T = '/api/v1/admin/todo';
    const { body: { category: gym } } = await agent.post(`${T}/categories`).send({ name: 'Gym goals', color: '#22c55e' }).expect(201);
    const monday = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
    const year = Number(monday.slice(0, 4)); // the cards' year (in New Year week, Monday can be last year)
    await agent.put(`${T}/goals/${year}/${gym.id}`).send({ target: 250 }).expect(200);

    const mk = async (title) => (await agent.post(`${T}/tasks`).send({ title, categoryId: gym.id, weekStart: monday, day: 0 }).expect(201)).body.task;
    const t1 = await mk('Leg day');
    const t2 = await mk('Push day');
    const t3 = await mk('Pull day');
    await agent.patch(`${T}/tasks/${t1.id}`).send({ done: true }).expect(200);
    await agent.patch(`${T}/tasks/${t2.id}`).send({ done: true }).expect(200);

    const done = async () => (await agent.get(`${T}/goals/${year}?tz=0`).expect(200)).body;
    let g = await done();
    assert.equal(g.done[gym.id], 2);
    assert.equal((await agent.get(`${T}/goals/${year}?tz=0&week=${monday}`).expect(200)).body.weekDone[gym.id], 2);
    const goal = g.goals.find((x) => x.categoryId === gym.id);
    assert.equal(goal.target, 250);
    assert.ok(goal.since, 'goal reports when it was set');

    await agent.delete(`${T}/tasks/${t3.id}`).expect(204); // not finished → no change
    assert.equal((await done()).done[gym.id], 2);
    await agent.delete(`${T}/tasks/${t1.id}`).expect(204); // finished → −1
    assert.equal((await done()).done[gym.id], 1);
    await agent.patch(`${T}/tasks/${t2.id}`).send({ done: false }).expect(200); // unticked → −1
    assert.equal((await done()).done[gym.id] ?? 0, 0);

    await agent.put(`${T}/goals/${year}/${gym.id}`).send({ target: -5 }).expect(400);
    await agent.put(`${T}/goals/${year}/${gym.id}`).send({ target: 0 }).expect(200); // 0 removes the goal
    assert.equal((await done()).goals.length, 0);
  });
});


describe('to-do: day parts and sending to next week', () => {
  test('slot defaults to morning, can change; next week = end of that day, carried over', async () => {
    const agent = await signedIn();
    const T = '/api/v1/admin/todo';
    const a = (await agent.post(`${T}/tasks`).send({ title: 'Read', weekStart: '2026-06-01', day: 2 }).expect(201)).body.task;
    assert.equal(a.slot, 'morning');
    const b = (await agent.post(`${T}/tasks`).send({ title: 'Walk', weekStart: '2026-06-01', day: 2, slot: 'night' }).expect(201)).body.task;
    assert.equal(b.slot, 'night');
    await agent.post(`${T}/tasks`).send({ title: 'x', weekStart: '2026-06-01', slot: 'noon' }).expect(400);
    assert.equal((await agent.patch(`${T}/tasks/${a.id}`).send({ slot: 'evening' }).expect(200)).body.task.slot, 'evening');

    await agent.post(`${T}/tasks`).send({ title: 'Already there', weekStart: '2026-06-08', day: 2, order: 50 }).expect(201);
    const moved = (await agent.patch(`${T}/tasks/${a.id}`).send({ weekStart: '2026-06-08' }).expect(200)).body.task;
    assert.equal(moved.weekStart, '2026-06-08');
    assert.equal(moved.day, 2, 'same weekday');
    assert.equal(moved.slot, 'evening', 'same part of the day');
    assert.equal(moved.carriedFrom, '2026-06-01');
    assert.ok(moved.order > 50, 'goes to the end of that day');
    const again = (await agent.patch(`${T}/tasks/${a.id}`).send({ weekStart: '2026-06-15' }).expect(200)).body.task;
    assert.equal(again.carriedFrom, '2026-06-01', 'remembers the first week');
    const week = (await agent.get(`${T}/week/2026-06-01`).expect(200)).body.tasks.map((t) => t.title);
    assert.deepEqual(week, ['Walk']);
  });
});

describe('SDE-2 courses', () => {
  const S = '/api/v1/admin/sde';
  const realFetch = globalThis.fetch;
  /** Fake YouTube: a 3-video playlist split over two pages, a channel, and a resolver. */
  const lockup = (id, title) => ({ lockupViewModel: { contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', contentId: id, metadata: { lockupMetadataViewModel: { title: { content: title } } }, contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBadgeViewModel: { text: '10:00' } }] } } } });
  const more = (token) => ({ continuationItemViewModel: { continuationCommand: { innertubeCommand: { continuationCommand: { token } } } } });
  let youtubeDown = false;
  before(() => {
    globalThis.fetch = async (url, init) => {
      if (!String(url).startsWith('https://www.youtube.com/')) return realFetch(url, init);
      if (youtubeDown) return new Response('', { status: 429 });
      const body = init?.body ? JSON.parse(init.body) : {};
      const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (String(url).includes('/oembed')) return json({ title: 'Fetched video title' });
      if (String(url).includes('resolve_url')) return json({ endpoint: { browseEndpoint: { browseId: 'UCaaaaaaaaaaaaaaaaaaaaaa' } } });
      if (body.browseId === 'VLPLtest1234567890') return json({ header: { playlistHeaderRenderer: { title: { simpleText: 'DSA Course' }, ownerText: { runs: [{ text: 'Teacher' }] } } }, contents: { list: [lockup('v1', 'Intro'), lockup('v2', 'Arrays'), more('p2')] } });
      if (body.continuation === 'p2') return json({ onResponseReceivedActions: [{ items: [lockup('v3', 'Linked lists')] }] });
      if (body.browseId === 'VLUUaaaaaaaaaaaaaaaaaaaaaa') return json({ header: { playlistHeaderRenderer: { title: { simpleText: 'Uploads from Tech Channel' } } }, contents: { list: [lockup('new', 'Newest'), lockup('old', 'Oldest')] } });
      return json({});
    };
  });
  after(() => { globalThis.fetch = realFetch; });

  test('adds a playlist, ticks lessons, changes X', async () => {
    const agent = await signedIn();
    await agent.post(S).send({ url: 'https://example.com/whatever' }).expect(400);

    const { track } = (await agent.post(S).send({ url: 'https://www.youtube.com/playlist?list=PLtest1234567890' }).expect(201)).body;
    assert.equal(track.title, 'DSA Course');
    assert.equal(track.total, 3, 'X defaults to every video, across pages');
    assert.deepEqual(track.videos.map((v) => v.videoId), ['v1', 'v2', 'v3']);
    assert.equal(track.videos[0].duration, '10:00');

    let r = (await agent.put(`${S}/${track.id}/done`).send({ lessons: [1, 2, 3, 9], done: true }).expect(200)).body.track;
    assert.deepEqual([...r.done].sort(), [1, 2, 3], 'lessons past X are ignored');
    r = (await agent.put(`${S}/${track.id}/done`).send({ lessons: [2], done: false }).expect(200)).body.track;
    assert.deepEqual([...r.done].sort(), [1, 3]);

    r = (await agent.patch(`${S}/${track.id}`).send({ total: 2, skip: 1 }).expect(200)).body.track;
    assert.deepEqual(r.done, [1], 'shrinking X drops ticks beyond it');
    await agent.patch(`${S}/${track.id}`).send({ total: 0 }).expect(400);

    assert.equal((await agent.get(S).expect(200)).body.tracks.length, 1);
    await agent.delete(`${S}/${track.id}`).expect(204);
    await agent.delete(`${S}/${track.id}`).expect(404);
  });

  test('channel lists oldest first; YouTube down needs X', async () => {
    const agent = await signedIn();
    const { track } = (await agent.post(S).send({ url: 'youtube.com/@techchannel', total: 50 }).expect(201)).body;
    assert.equal(track.kind, 'channel');
    assert.equal(track.title, 'Tech Channel');
    assert.deepEqual(track.videos.map((v) => v.videoId), ['old', 'new']);
    assert.equal(track.total, 50, 'X can be more than the videos so far');

    youtubeDown = true;
    await agent.post(S).send({ url: 'https://www.youtube.com/playlist?list=PLtest1234567890' }).expect(502);
    const r = (await agent.post(S).send({ url: 'https://www.youtube.com/playlist?list=PLtest1234567890', total: 20, title: 'Offline' }).expect(201)).body;
    assert.ok(r.warning);
    assert.equal(r.track.total, 20);
    await agent.post(`${S}/${r.track.id}/refresh`).expect(502);
    youtubeDown = false;
    assert.equal((await agent.post(`${S}/${r.track.id}/refresh`).expect(200)).body.track.videos.length, 3);
  });

  test('own list: lessons from lines, add / edit / move / delete keep ticks right', async () => {
    const agent = await signedIn();
    await agent.post(S).send({ title: '', items: [{ title: 'A', url: '' }] }).expect(400);
    await agent.post(S).send({ title: 'X', items: [{ title: '', url: '' }] }).expect(400);
    await agent.post(S).send({ title: 'X', items: [{ title: 'A', url: 'javascript:alert(1)' }] }).expect(400);

    let t = (await agent.post(S).send({ title: 'System design', items: [
      { title: 'URL shortener', url: '' },
      { title: '', url: 'https://youtu.be/abcdefghijk' },
      { title: 'Blog post', url: 'https://example.com/post' },
    ] }).expect(201)).body.track;
    assert.equal(t.kind, 'manual');
    assert.equal(t.total, 3);
    assert.equal(t.videos[1].title, 'Fetched video title', 'YouTube link without a name gets its title');
    assert.equal(t.videos[1].videoId, 'abcdefghijk');

    t = (await agent.post(`${S}/${t.id}/items`).send({ items: [{ title: 'Mock interview', url: '' }] }).expect(201)).body.track;
    assert.equal(t.total, 4);
    assert.equal(t.videos[3].title, 'Mock interview');

    t = (await agent.put(`${S}/${t.id}/done`).send({ lessons: [1, 3], done: true }).expect(200)).body.track;
    t = (await agent.post(`${S}/${t.id}/items/1/move`).send({ to: 4 }).expect(200)).body.track; // URL shortener → L-4
    assert.deepEqual(t.videos.map((v) => v.title), ['Fetched video title', 'Blog post', 'Mock interview', 'URL shortener']);
    assert.deepEqual([...t.done].sort(), [2, 4], 'ticks follow the moved lessons');

    t = (await agent.delete(`${S}/${t.id}/items/1`).expect(200)).body.track;
    assert.equal(t.total, 3);
    assert.deepEqual([...t.done].sort(), [1, 3], 'later lessons move up a number');

    t = (await agent.patch(`${S}/${t.id}/items/2`).send({ title: 'Mock #1', url: 'https://example.com/mock' }).expect(200)).body.track;
    assert.equal(t.videos[1].title, 'Mock #1');
    await agent.patch(`${S}/${t.id}/items/9`).send({ title: 'nope' }).expect(404);
    t = (await agent.patch(`${S}/${t.id}`).send({ title: 'SD', total: 99 }).expect(200)).body.track;
    assert.equal(t.total, 3, "an own list's X is its lesson count");

    // YouTube courses can't be edited lesson by lesson
    const yt = (await agent.get(S).expect(200)).body.tracks.find((x) => x.kind !== 'manual');
    await agent.post(`${S}/${yt.id}/items`).send({ items: [{ title: 'x', url: '' }] }).expect(400);
  });
});

describe('The Secret', () => {
  const X = '/api/v1/admin/secret';
  test('needs the passcode; uses per day never go below 0', async () => {
    const plain = await signedIn();
    await plain.get(X).expect(403);
    const agent = withPasscode(await signedIn());
    await agent.post(X).send({ name: '', startDate: '2026-01-01' }).expect(400);
    let h = (await agent.post(X).send({ name: 'Sweets', startDate: '2026-01-01' }).expect(201)).body.habit;
    assert.equal(h.days, 365);

    const day = async (date, delta) => (await agent.post(`${X}/${h.id}/days/${date}`).send({ delta })).body.habit;
    h = await day('2026-01-05', 1);
    h = await day('2026-01-05', 1);
    assert.equal(h.counts['2026-01-05'], 2);
    h = await day('2026-01-06', -1);
    assert.equal(h.counts['2026-01-06'], undefined, 'never below 0');
    await agent.post(`${X}/${h.id}/days/2025-12-31`).send({ delta: 1 }).expect(400);
    await agent.post(`${X}/${h.id}/days/2027-01-01`).send({ delta: 1 }).expect(400); // next year
    await agent.post(`${X}/${h.id}/days/2026-12-31`).send({ delta: 1 }).expect(200); // last day
    await agent.post(`${X}/${h.id}/days/2026-12-31`).send({ delta: 2 }).expect(400);

    h = (await agent.patch(`${X}/${h.id}`).send({ startDate: '2026-01-06' }).expect(200)).body.habit;
    assert.equal(h.counts['2026-01-05'], undefined, 'uses before the new start drop out');
    assert.equal(h.days, 360, '6 Jan → 31 Dec');
    const nov = (await agent.post(X).send({ name: 'Late start', startDate: '2026-11-01' }).expect(201)).body.habit;
    assert.equal(nov.days, 61, '1 Nov → 31 Dec');
    await agent.post(`${X}/${nov.id}/days/2027-01-01`).send({ delta: 1 }).expect(400);
    await agent.delete(`${X}/${h.id}`).expect(204);
  });
});

describe('diet: priority foods', () => {
  test('a food can be marked priority; it defaults to off and survives a save', async () => {
    const agent = await signedIn();
    const { plan } = (await agent.get('/api/v1/admin/diet/plan').expect(200)).body;
    assert.equal(plan.sessions[0].items[0].priority, false);
    plan.sessions[0].items[0].priority = true;
    delete plan.sessions[0].items[1]?.priority; // older clients may not send it
    const body = { sessions: plan.sessions, supplements: plan.supplements, preparations: plan.preparations };
    const saved = (await agent.put('/api/v1/admin/diet/plan').send(body).expect(200)).body.plan;
    assert.equal(saved.sessions[0].items[0].priority, true);
    if (saved.sessions[0].items[1]) assert.equal(saved.sessions[0].items[1].priority, false);
    body.sessions[0].items[0].priority = 'yes';
    await agent.put('/api/v1/admin/diet/plan').send(body).expect(400);
  });
});

describe('interviews', () => {
  const I = '/api/v1/admin/interviews';
  test('company → rounds and mails: add, edit, delete, reject bad input', async () => {
    await request(app).get(I).expect(401);
    const agent = await signedIn();
    await agent.post(I).send({ company: '' }).expect(400);
    await agent.post(I).send({ company: 'X', jobUrl: 'javascript:alert(1)' }).expect(400);
    let c = (await agent.post(I).send({ company: 'Acme', role: 'SDE-2' }).expect(201)).body.interview;
    assert.equal(c.status, 'active');

    await agent.post(`${I}/${c.id}/rounds`).send({ name: 'Round 1', at: 'tomorrow' }).expect(400);
    await agent.post(`${I}/${c.id}/rounds`).send({ name: 'Round 1', at: '2026-12-02T10:00:00.000Z', link: 'meet.google.com/x' }).expect(400);
    c = (await agent.post(`${I}/${c.id}/rounds`).send({ name: 'Round 1', at: '2026-12-02T10:00:00.000Z', link: 'https://meet.google.com/abc' }).expect(201)).body.interview;
    const r = c.rounds[0];
    assert.ok(r.id && !r._id, 'rounds expose id, not _id');
    assert.equal(r.at, '2026-12-02T10:00:00.000Z');
    assert.equal(r.minutes, 60);
    assert.equal(r.result, 'upcoming');
    c = (await agent.patch(`${I}/${c.id}/rounds/${r.id}`).send({ result: 'passed' }).expect(200)).body.interview;
    assert.equal(c.rounds[0].result, 'passed');
    assert.equal(c.rounds[0].link, 'https://meet.google.com/abc', 'a partial edit keeps the other fields');
    await agent.patch(`${I}/${c.id}/rounds/${r.id}`).send({ result: 'maybe' }).expect(400);

    await agent.post(`${I}/${c.id}/mails`).send({ from: 'hr@acme.com' }).expect(400); // nothing to show
    await agent.post(`${I}/${c.id}/mails`).send({ subject: 'x', date: '2026-02-31' }).expect(400);
    c = (await agent.post(`${I}/${c.id}/mails`).send({ subject: 'Interview invite', from: 'hr@acme.com', date: '2026-11-28', body: 'Hi <b>Dhruv</b>' }).expect(201)).body.interview;
    const m = c.mails[0];
    assert.equal(m.body, 'Hi <b>Dhruv</b>', 'stored as plain text');
    await agent.patch(`${I}/${c.id}/mails/${m.id}`).send({ subject: '', body: '' }).expect(400);
    c = (await agent.get(I).expect(200)).body.interviews.find((x) => x.id === c.id);
    assert.equal(c.mails[0].subject, 'Interview invite', 'a rejected edit changes nothing');

    await agent.delete(`${I}/${c.id}/mails/${r.id}`).expect(404); // a round id is not a mail id
    c = (await agent.delete(`${I}/${c.id}/mails/${m.id}`).expect(200)).body.interview;
    assert.equal(c.mails.length, 0);
    c = (await agent.patch(`${I}/${c.id}`).send({ status: 'offer' }).expect(200)).body.interview;
    assert.equal(c.role, 'SDE-2');
    await agent.delete(`${I}/${c.id}`).expect(204);
    await agent.delete(`${I}/${c.id}`).expect(404);
  });
});

describe('friends’ accounts (members)', () => {
  const U = '/api/v1/admin/users';
  const login = async (username, password) => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').send({ username, password }).expect(200);
    return agent;
  };

  test('admin creates accounts; members can’t manage accounts or the website', async () => {
    const admin = await signedIn();
    await admin.post(U).send({ username: 'a b', password: 'long-enough-pw' }).expect(400);
    await admin.post(U).send({ username: 'riya', password: 'short' }).expect(400);
    await admin.post(U).send({ username: 'tester', password: 'long-enough-pw' }).expect(409); // the admin's own name
    const { user } = (await admin.post(U).send({ username: 'Riya', name: 'Riya S', password: 'riya-password-1' }).expect(201)).body;
    assert.equal(user.username, 'riya');
    assert.equal(user.role, 'member');
    assert.equal(user.hasPasscode, false);
    assert.ok(!('passwordHash' in user) && !('lockHash' in user));
    assert.deepEqual((await admin.get(U).expect(200)).body.users.map((u) => u.username), ['riya']);

    const riya = await login('riya', 'riya-password-1');
    assert.equal((await riya.get('/api/v1/auth/me').expect(200)).body.user.role, 'member');
    for (const path of ['/users', '/profile', '/messages', '/dashboard', '/media', '/collections/projects']) {
      await riya.get(`/api/v1/admin${path}`).expect(403);
    }
    await riya.post(U).send({ username: 'sneaky', password: 'long-enough-pw' }).expect(403);
    await riya.put('/api/v1/admin/profile').send({ name: 'Hacked' }).expect(403);
    await riya.get('/api/v1/admin/theme').expect(200); // colours only
    await riya.put('/api/v1/admin/theme').send({}).expect(403);
  });

  test('each person sees only their own tracker data', async () => {
    const admin = await signedIn();
    await admin.post(U).send({ username: 'kabir', password: 'kabir-password-1' }).expect(201);
    const kabir = await login('kabir', 'kabir-password-1');

    // the same day for both: separate entries
    await admin.put('/api/v1/admin/weight/2026-12-01').send({ weight: 80 }).expect(201);
    await kabir.put('/api/v1/admin/weight/2026-12-01').send({ weight: 65 }).expect(201);
    const mine = (await admin.get('/api/v1/admin/weight?from=2026-12-01&to=2026-12-01').expect(200)).body.entries;
    const his = (await kabir.get('/api/v1/admin/weight?from=2026-12-01&to=2026-12-01').expect(200)).body.entries;
    assert.deepEqual([mine.map((e) => e.weight), his.map((e) => e.weight)], [[80], [65]]);
    assert.ok(!('owner' in his[0]), 'owner is not exposed');

    // records found by id can't be reached across accounts
    const task = (await admin.post('/api/v1/admin/todo/tasks').send({ title: 'Admin only', weekStart: '2026-11-30' }).expect(201)).body.task;
    await kabir.patch(`/api/v1/admin/todo/tasks/${task.id}`).send({ done: true }).expect(404);
    await kabir.delete(`/api/v1/admin/todo/tasks/${task.id}`).expect(404);
    assert.equal((await kabir.get('/api/v1/admin/todo/week/2026-11-30').expect(200)).body.tasks.length, 0);
    // SDE-2 and Interviews are the site owner's only
    await admin.get('/api/v1/admin/interviews').expect(200);
    await admin.get('/api/v1/admin/sde').expect(200);
    await kabir.get('/api/v1/admin/interviews').expect(403);
    await kabir.post('/api/v1/admin/interviews').send({ company: 'X' }).expect(403);
    await kabir.get('/api/v1/admin/sde').expect(403);
    await kabir.post('/api/v1/admin/sde').send({ title: 'X', items: [{ title: 'a', url: '' }] }).expect(403);

    // each gets their own starter diet plan
    const plan = (await kabir.get('/api/v1/admin/diet/plan').expect(200)).body.plan;
    plan.sessions = plan.sessions.slice(0, 1);
    await kabir.put('/api/v1/admin/diet/plan').send({ sessions: plan.sessions, supplements: plan.supplements, preparations: plan.preparations }).expect(200);
    assert.ok((await admin.get('/api/v1/admin/diet/plan').expect(200)).body.plan.sessions.length > 1, 'admin plan untouched');
  });

  test('passcode: members choose their own; admin keeps theirs; reset; delete removes data', async () => {
    const admin = await signedIn();
    const { user } = (await admin.post(U).send({ username: 'meera', password: 'meera-password-1' }).expect(201)).body;
    const meera = await login('meera', 'meera-password-1');
    const money = (agent, code) => agent.get('/api/v1/admin/money').set('X-Money-Passcode', code);

    assert.equal((await money(meera, MONEY_PASSCODE).expect(403)).body.error.code, 'PASSCODE_NOT_SET');
    await meera.post('/api/v1/admin/lock').send({ passcode: '12' }).expect(400);
    await meera.post('/api/v1/admin/lock').send({ passcode: '4321' }).expect(204);
    await meera.post('/api/v1/admin/lock').send({ passcode: '9999' }).expect(409); // can't overwrite
    assert.equal((await money(meera, MONEY_PASSCODE).expect(403)).body.error.code, 'PASSCODE_REQUIRED', 'the admin code does not open hers');
    await money(meera, '4321').expect(200);
    await money(admin, '4321').expect(403);
    await money(admin, MONEY_PASSCODE).expect(200);

    await meera.post('/api/v1/admin/secret').set('X-Money-Passcode', '4321').send({ name: 'Sweets', startDate: '2026-12-01' }).expect(201);
    await admin.post(`${U}/${user.id}/reset-passcode`).expect(200);
    assert.equal((await money(meera, '4321').expect(403)).body.error.code, 'PASSCODE_NOT_SET');

    // new password signs her out
    await admin.patch(`${U}/${user.id}`).send({ password: 'meera-password-2' }).expect(200);
    await meera.get('/api/v1/auth/me').expect(401);
    const again = await login('meera', 'meera-password-2');
    await again.put('/api/v1/admin/weight/2026-12-02').send({ weight: 55 }).expect(201);

    // deleting the account removes it and its data, and only its data
    await admin.put('/api/v1/admin/weight/2026-12-02').send({ weight: 81 }).expect(201);
    await admin.delete(`${U}/${user.id}`).expect(204);
    await again.get('/api/v1/auth/me').expect(401);
    const { WeightEntry, SecretHabit } = await import('../src/models/index.js');
    assert.equal(await WeightEntry.collection.countDocuments({ owner: new mongoose.Types.ObjectId(user.id) }), 0);
    assert.equal(await SecretHabit.collection.countDocuments({ owner: new mongoose.Types.ObjectId(user.id) }), 0);
    assert.equal((await admin.get('/api/v1/admin/weight?from=2026-12-02&to=2026-12-02').expect(200)).body.entries[0].weight, 81);
    await admin.delete(`${U}/${user.id}`).expect(404);
    const me = (await admin.get('/api/v1/auth/me').expect(200)).body.user;
    await admin.delete(`${U}/${me.id}`).expect(404); // the admin can't delete themselves here
  });

  test('records from before accounts existed go to the site owner on start-up', async () => {
    const { WeightEntry } = await import('../src/models/index.js');
    await WeightEntry.collection.insertOne({ date: '2020-01-01', weight: 70, note: '' });
    await bootstrapDb();
    const admin = await signedIn();
    assert.equal((await admin.get('/api/v1/admin/weight?from=2020-01-01&to=2020-01-01').expect(200)).body.entries.length, 1);
  });
});

describe('passcode in the database', () => {
  test('stored hashed; changed with the current one; old one stops working', async () => {
    const admin = await signedIn();
    const raw = await User.findOne({ username: 'tester' }).select('+lockHash').lean();
    assert.match(raw.lockHash, /^[a-f0-9]{64}$/);
    assert.ok(!raw.lockHash.includes(MONEY_PASSCODE), 'the digits are not stored');
    assert.equal((await admin.get('/api/v1/auth/me').expect(200)).body.user.hasPasscode, true);

    await admin.put('/api/v1/admin/lock').send({ current: '0000', passcode: '5555' }).expect(400);
    await admin.put('/api/v1/admin/lock').send({ current: MONEY_PASSCODE, passcode: '55' }).expect(400);
    await admin.put('/api/v1/admin/lock').send({ current: MONEY_PASSCODE, passcode: '55555' }).expect(204);
    await admin.get('/api/v1/admin/money').set('X-Money-Passcode', MONEY_PASSCODE).expect(403);
    await admin.get('/api/v1/admin/money').set('X-Money-Passcode', '55555').expect(200);
    await admin.post('/api/v1/admin/lock').send({ passcode: '1111' }).expect(409); // set-once route can't overwrite

    await bootstrapDb(); // a restart keeps the changed one
    await admin.get('/api/v1/admin/money').set('X-Money-Passcode', '55555').expect(200);
    await admin.put('/api/v1/admin/lock').send({ current: '55555', passcode: MONEY_PASSCODE }).expect(204); // back, for other tests
  });
});


describe('2027 targets', () => {
  const X = '/api/v1/admin/targets';
  test('create, tick, edit, delete', async () => {
    await request(app).get(X).expect(401);
    const agent = await signedIn();
    await agent.post(X).send({ title: '', deadline: '2027-03-01' }).expect(400);
    await agent.post(X).send({ title: 'Run 10k', deadline: '2027-02-30' }).expect(400);
    let t = (await agent.post(X).send({ title: 'Run 10k', deadline: '2027-03-01', year: 2027 }).expect(201)).body.target;
    assert.equal(t.done, false);
    t = (await agent.patch(`${X}/${t.id}`).send({ done: true }).expect(200)).body.target;
    assert.ok(t.done && t.doneAt);
    t = (await agent.patch(`${X}/${t.id}`).send({ title: 'Run 21k', done: false }).expect(200)).body.target;
    assert.equal(t.title, 'Run 21k'); assert.equal(t.doneAt, null);
    assert.equal((await agent.get(`${X}?year=2027`).expect(200)).body.targets.length, 1);
    assert.equal((await agent.get(`${X}?year=2028`).expect(200)).body.targets.length, 0);
    await agent.delete(`${X}/${t.id}`).expect(204);
    await agent.delete(`${X}/${t.id}`).expect(404);
  });
});

describe('Today planner', () => {
  const X = '/api/v1/admin/today';
  test('hourly tasks: add, tick, move, delete', async () => {
    await request(app).get(`${X}?date=2027-01-01`).expect(401);
    const agent = await signedIn();
    await agent.post(X).send({ date: '2027-01-01', hour: 5, title: 'Too early' }).expect(400);
    await agent.post(X).send({ date: '2027-01-01', hour: 28, title: 'Too late' }).expect(400);
    let t = (await agent.post(X).send({ date: '2027-01-01', hour: 26, title: 'Read' }).expect(201)).body.task;
    await agent.post(X).send({ date: '2027-01-01', hour: 6, title: 'Gym' }).expect(201);
    let list = (await agent.get(`${X}?date=2027-01-01`).expect(200)).body.tasks;
    assert.deepEqual(list.map((x) => x.hour), [6, 26]);
    t = (await agent.patch(`${X}/${t.id}`).send({ done: true }).expect(200)).body.task;
    assert.ok(t.done && t.doneAt);
    t = (await agent.patch(`${X}/${t.id}`).send({ date: '2027-01-02', hour: 9 }).expect(200)).body.task;
    assert.equal((await agent.get(`${X}?date=2027-01-02`).expect(200)).body.tasks.length, 1);
    await agent.delete(`${X}/${t.id}`).expect(204);
    await agent.delete(`${X}/${t.id}`).expect(404);
  });
});

describe('to-do yearly goals: New Year week', () => {
  test('a card counts for the year of its planned day, not the day it was ticked', async () => {
    const agent = await signedIn();
    const T = '/api/v1/admin/todo';
    const { body: { category: c } } = await agent.post(`${T}/categories`).send({ name: 'NY check', color: '#0ea5e9' }).expect(201);
    const mk = async (day) => (await agent.post(`${T}/tasks`).send({ title: `d${day}`, categoryId: c.id, weekStart: '2026-12-28', day }).expect(201)).body.task;
    const dec31 = await mk(3); // Thu 31 Dec 2026
    const jan1 = await mk(4); // Fri 1 Jan 2027
    await agent.patch(`${T}/tasks/${dec31.id}`).send({ done: true }).expect(200);
    await agent.patch(`${T}/tasks/${jan1.id}`).send({ done: true }).expect(200);
    const count = async (y) => (await agent.get(`${T}/goals/${y}`).expect(200)).body.done[c.id] ?? 0;
    assert.equal(await count(2026), 1);
    assert.equal(await count(2027), 1);
    await agent.patch(`${T}/tasks/${dec31.id}`).send({ done: false }).expect(200);
    assert.equal(await count(2026), 0);
  });
});
