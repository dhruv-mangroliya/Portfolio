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
      .catch(() => navigate('/others/login', { replace: true, state: { from: '/app' } }));
  }, [navigate]);
  return <div className="page-loader" aria-label="Opening" />;
}
