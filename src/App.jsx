import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import Site from './site/Site.jsx';

// The admin dashboard is a separate chunk — public visitors never download it.
const AdminApp = lazy(() => import('./admin/AdminApp.jsx'));
const Login = lazy(() => import('./admin/Login.jsx'));
const AppEntry = lazy(() => import('./admin/AppEntry.jsx'));

const adminFallback = <div className="page-loader" aria-label="Loading" />;
const withSuspense = (el) => <Suspense fallback={adminFallback}>{el}</Suspense>;

const router = createBrowserRouter([
  { path: '/', element: <Site /> },
  // The installed phone app starts here and goes straight to the trackers.
  { path: '/app', element: withSuspense(<AppEntry />) },
  { path: '/admin/login', element: withSuspense(<Login area="admin" />) },
  { path: '/admin/*', element: withSuspense(<AdminApp area="admin" />) },
  // Friends' trackers: the same tracker pages, without the website controls.
  { path: '/others/login', element: withSuspense(<Login area="others" />) },
  { path: '/others/*', element: withSuspense(<AdminApp area="others" />) },
  { path: '*', element: <Site notFound /> },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
