// Remembers the last tracker page opened (per device), so the phone app reopens where you left off.
const KEY = 'last-tracker';
const MEMBER_PAGES = ['today', 'todo', 'weight', 'diet', 'targets', 'money', 'secret'];
const OWNER_PAGES = [...MEMBER_PAGES, 'sde', 'interviews'];

export function rememberTracker(pathname) {
  const page = pathname.match(/^\/(?:admin|others)\/([a-z]+)\/?$/)?.[1];
  if (!page || !OWNER_PAGES.includes(page)) return;
  try {
    localStorage.setItem(KEY, page);
  } catch {
    /* storage unavailable */
  }
}

export function lastTracker(role) {
  let page = null;
  try {
    page = localStorage.getItem(KEY);
  } catch {
    /* storage unavailable */
  }
  return (role === 'member' ? MEMBER_PAGES : OWNER_PAGES).includes(page) ? page : 'todo';
}
