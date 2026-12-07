// Where the installed phone app starts (/app). Signed in → straight to the tracker used last time
// (To-do the first time), in the right area for the account; signed out → the sign-in page.
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAppMode } from './appMode.js';
import { lastTracker } from './lastTracker.js';
import { useNoIndex } from './hooks.js';
import './admin.css';

export default function AppEntry() {
  useNoIndex();
  useAppMode();
  const navigate = useNavigate();
  useEffect(() => {
    api
      .me()
      .then((user) => {
        const base = user.role === 'member' ? '/others' : '/admin';
        navigate(`${base}/${lastTracker(user.role)}`, { replace: true });
      })
      // Signed out: the dashboard app shows the sign-in page; an icon added from the website shows the website.
      .catch(() =>
        new URLSearchParams(window.location.search).get('from') === 'site'
          ? window.location.replace('/')
          : navigate('/others/login', { replace: true, state: { from: '/app' } })
      );
  }, [navigate]);
  return <div className="page-loader" aria-label="Opening" />;
}
