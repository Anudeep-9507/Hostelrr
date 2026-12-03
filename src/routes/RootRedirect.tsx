import { Navigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { ROUTES } from './routes';
import PageLoader from '../components/PageLoader';
import LandingPage from '../pages/LandingPage';

/**
 * Smart root redirect:
 * - authenticated → /dashboard
 * - unauthenticated → public landing page
 * - loading → spinner
 */
export default function RootRedirect() {
  const { session, authLoading } = useApp();

  if (authLoading) {
    return <PageLoader />;
  }

  if (session) {
    if (session.user.app_metadata?.platform_role === 'admin') return <Navigate to="/admin" replace />;
    return <Navigate to={ROUTES.dashboard.path} replace />;
  }

  return <LandingPage />;
}
