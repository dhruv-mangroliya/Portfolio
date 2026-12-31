// Small fetch wrapper for the /api/v1 backend. Errors are thrown as ApiError with
// .status, .code and .fields (per-field validation messages from the server).
const BASE = '/api/v1';

export class ApiError extends Error {
  constructor(status, body) {
    super(
      body?.error?.message ??
        (status === 0 || status >= 500
          ? 'The server isn’t responding right now. Please try again in a moment.'
          : `Request failed (${status}).`)
    );
    this.status = status;
    this.code = body?.error?.code;
    this.fields = body?.error?.fields ?? {};
  }
}

let onUnauthorized = null;
// Money tab passcode — kept in memory only while the Money tab is unlocked.
let moneyPasscode = '';
export const setMoneyPasscode = (code) => (moneyPasscode = code || '');
/** The admin app registers a handler to redirect to the login page when a session expires. */
export const setUnauthorizedHandler = (fn) => (onUnauthorized = fn);

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(/^\/admin\/(money|secret)/.test(path) && moneyPasscode && { 'X-Money-Passcode': moneyPasscode }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized?.();
    throw new ApiError(res.status, data);
  }
  return data;
}

const col = (c) => `/admin/collections/${encodeURIComponent(c)}`;

export const api = {
  // public
  content: () => request('GET', '/content'),
  contact: (data) => request('POST', '/contact', data),

  // Weight tracker
  weights: ({ from, to } = {}) => request('GET', `/admin/weight?${new URLSearchParams(Object.entries({ from, to }).filter(([, v]) => v))}`),
  saveWeight: (date, data) => request('PUT', `/admin/weight/${date}`, data),
  deleteWeight: (date) => request('DELETE', `/admin/weight/${date}`),

  // Diet tracker
  dietPlan: () => request('GET', '/admin/diet/plan'),
  saveDietPlan: (plan) => request('PUT', '/admin/diet/plan', plan),
  dietDays: ({ from, to } = {}) => request('GET', `/admin/diet/days?${new URLSearchParams(Object.entries({ from, to }).filter(([, v]) => v))}`),
  dietDay: (date) => request('GET', `/admin/diet/days/${date}`),
  saveDietDay: (date, day) => request('PUT', `/admin/diet/days/${date}`, day),

  // To-do board
  todoWeek: (monday) => request('GET', `/admin/todo/week/${monday}`),
  todoRollover: (weekStart) => request('POST', '/admin/todo/rollover', { weekStart }),
  addTask: (data) => request('POST', '/admin/todo/tasks', data),
  updateTask: (id, data) => request('PATCH', `/admin/todo/tasks/${id}`, data),
  deleteTask: (id) => request('DELETE', `/admin/todo/tasks/${id}`),
  addTodoCategory: (data) => request('POST', '/admin/todo/categories', data),
  updateTodoCategory: (id, data) => request('PATCH', `/admin/todo/categories/${id}`, data),
  deleteTodoCategory: (id) => request('DELETE', `/admin/todo/categories/${id}`),
  todoGoals: (year, week) => request('GET', `/admin/todo/goals/${year}?tz=${new Date().getTimezoneOffset()}${week ? `&week=${week}` : ''}`),
  setTodoGoal: (year, categoryId, target) => request('PUT', `/admin/todo/goals/${year}/${categoryId}`, { target }),

  // SDE-2 prep (YouTube courses)
  sde: () => request('GET', '/admin/sde'),
  addSde: (data) => request('POST', '/admin/sde', data),
  updateSde: (id, data) => request('PATCH', `/admin/sde/${id}`, data),
  refreshSde: (id) => request('POST', `/admin/sde/${id}/refresh`),
  markSde: (id, lessons, done) => request('PUT', `/admin/sde/${id}/done`, { lessons, done }),
  deleteSde: (id) => request('DELETE', `/admin/sde/${id}`),
  addSdeItems: (id, items) => request('POST', `/admin/sde/${id}/items`, { items }),
  updateSdeItem: (id, n, data) => request('PATCH', `/admin/sde/${id}/items/${n}`, data),
  moveSdeItem: (id, n, to) => request('POST', `/admin/sde/${id}/items/${n}/move`, { to }),
  deleteSdeItem: (id, n) => request('DELETE', `/admin/sde/${id}/items/${n}`),

  // Interviews — kind: 'rounds' | 'mails'. Every write returns the whole updated company.
  interviews: () => request('GET', '/admin/interviews'),
  addInterview: (data) => request('POST', '/admin/interviews', data),
  updateInterview: (id, data) => request('PATCH', `/admin/interviews/${id}`, data),
  deleteInterview: (id) => request('DELETE', `/admin/interviews/${id}`),
  addInterviewItem: (id, kind, data) => request('POST', `/admin/interviews/${id}/${kind}`, data),
  updateInterviewItem: (id, kind, sub, data) => request('PATCH', `/admin/interviews/${id}/${kind}/${sub}`, data),
  deleteInterviewItem: (id, kind, sub) => request('DELETE', `/admin/interviews/${id}/${kind}/${sub}`),

  // Today planner (hourly, 6 AM → 4 AM)
  today: (date) => request('GET', `/admin/today?date=${date}`),
  addDayTask: (data) => request('POST', '/admin/today', data),
  updateDayTask: (id, data) => request('PATCH', `/admin/today/${id}`, data),
  deleteDayTask: (id) => request('DELETE', `/admin/today/${id}`),

  // Year targets (2027 tab)
  targets: (year) => request('GET', `/admin/targets?year=${year}`),
  addTarget: (data) => request('POST', '/admin/targets', data),
  updateTarget: (id, data) => request('PATCH', `/admin/targets/${id}`, data),
  deleteTarget: (id) => request('DELETE', `/admin/targets/${id}`),

  // The Secret (passcode-locked, same code as Money)
  secret: () => request('GET', '/admin/secret'),
  addSecret: (data) => request('POST', '/admin/secret', data),
  updateSecret: (id, data) => request('PATCH', `/admin/secret/${id}`, data),
  deleteSecret: (id) => request('DELETE', `/admin/secret/${id}`),
  secretDay: (id, date, delta) => request('POST', `/admin/secret/${id}/days/${date}`, { delta }),

  // Money tracker — kind: 'incomes' | 'targets' | 'accounts'
  money: () => request('GET', '/admin/money'),
  moneyAdd: (kind, data) => request('POST', `/admin/money/${kind}`, data),
  moneyUpdate: (kind, id, data) => request('PATCH', `/admin/money/${kind}/${id}`, data),
  moneyDelete: (kind, id) => request('DELETE', `/admin/money/${kind}/${id}`),

  // auth
  login: (username, password) => request('POST', '/auth/login', { username, password }).then((d) => d.user),
  logout: () => request('POST', '/auth/logout'),
  me: () => request('GET', '/auth/me').then((d) => d.user),
  changePassword: (currentPassword, newPassword) =>
    request('PUT', '/auth/password', { currentPassword, newPassword }),

  // admin
  dashboard: () => request('GET', '/admin/dashboard'),
  profile: () => request('GET', '/admin/profile').then((d) => d.profile),
  saveProfile: (data) => request('PUT', '/admin/profile', data).then((d) => d.profile),
  uploadPhoto: ({ image, original, crop }) =>
    request('PUT', '/admin/profile/photo', { image, original, crop }).then((d) => d.profile),
  removePhoto: () => request('DELETE', '/admin/profile/photo').then((d) => d.profile),

  uploadImage: (image) => request('POST', '/admin/media', { image }).then((d) => d.media),
  theme: () => request('GET', '/admin/theme'),
  // Friends' accounts (site owner) and the Money / Secret passcode
  users: () => request('GET', '/admin/users'),
  addUser: (data) => request('POST', '/admin/users', data),
  updateUser: (id, data) => request('PATCH', `/admin/users/${id}`, data),
  resetUserPasscode: (id) => request('POST', `/admin/users/${id}/reset-passcode`),
  deleteUser: (id) => request('DELETE', `/admin/users/${id}`),
  setLock: (passcode) => request('POST', '/admin/lock', { passcode }),
  changeLock: (current, passcode) => request('PUT', '/admin/lock', { current, passcode }),
  saveTheme: (theme) => request('PUT', '/admin/theme', theme).then((d) => d.theme),

  list: (c) => request('GET', col(c)).then((d) => d.items),
  get: (c, id) => request('GET', `${col(c)}/${id}`).then((d) => d.item),
  create: (c, data) => request('POST', col(c), data).then((d) => d.item),
  update: (c, id, data) => request('PATCH', `${col(c)}/${id}`, data).then((d) => d.item),
  remove: (c, id) => request('DELETE', `${col(c)}/${id}`),
  reorder: (c, ids) => request('PUT', `${col(c)}/order`, { ids }).then((d) => d.items),

  messages: ({ status = 'all', page = 1 } = {}) => request('GET', `/admin/messages?status=${status}&page=${page}&limit=20`),
  setMessageRead: (id, read) => request('PATCH', `/admin/messages/${id}`, { read }).then((d) => d.message),
  deleteMessage: (id) => request('DELETE', `/admin/messages/${id}`),
};
