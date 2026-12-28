import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ToastProvider as KitToastProvider } from './ui';
import Layout, { PageSkeleton } from './components/Layout';
import Toasts from './components/Toasts';
import { NotAllowed, NotFound } from './components/StatusPage';
import { helpPage, navigation, ownPages } from './navigation';

// The pages reached without signing in
import Login from './pages/Login';
import Register from './pages/Register';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';

// For developers, outside production builds: every component of the kit in every state
const Gallery = import.meta.env.DEV ? React.lazy(() => import('./pages/Gallery')) : null;

function PrivateRoute({ children, roles }) {
  const { user, loading, hasAnyRole } = useAuth();
  const location = useLocation();

  // The frame at once, with the shape of a page in it, while it is found out who is signed in
  if (loading) {
    return <Layout><PageSkeleton /></Layout>;
  }

  // The page asked for is kept in mind, so that signing in brings the person back to it
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }

  // A page the account does not include says so, and shows the way back; it is not a silent turn to Home
  if (roles && !hasAnyRole(roles)) {
    return <Layout><NotAllowed roles={roles} /></Layout>;
  }

  return <Layout>{children}</Layout>;
}

/** The routes, inside whichever router holds them: the app's own, or a memory one in a test */
export function AppRoutes() {
  const pages = [...navigation.flatMap((group) => group.items), helpPage, ...ownPages];

  return (
    <Routes>
      {Gallery && (
        <Route path="/gallery" element={<React.Suspense fallback={null}><Gallery /></React.Suspense>} />
      )}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      {/* The earlier Backups page's address: the backup team's dashboard now (05, section 7) */}
      <Route path="/backups" element={<Navigate to="/backup" replace />} />

      {/* Every page of the menu, with the roles that may use it, from one table (navigation.js) */}
      {pages.map(({ path, roles, page: Page }) => (
        <Route key={path} path={path} element={<PrivateRoute roles={roles}><Page /></PrivateRoute>} />
      ))}

      <Route path="*" element={<PrivateRoute><NotFound /></PrivateRoute>} />
    </Routes>
  );
}

function App() {
  return (
    <AuthProvider>
      {/* The toasts of the pages built before the kit, and the kit's own for the pages built on it */}
      <ToastProvider>
        <KitToastProvider>
          <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <AppRoutes />
            <Toasts />
          </BrowserRouter>
        </KitToastProvider>
      </ToastProvider>
    </AuthProvider>
  );
}

export default App;
