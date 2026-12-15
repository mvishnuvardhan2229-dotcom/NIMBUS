import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { NimbusApiClient } from '../../lib/api-client';
import {
  clearAdminSession,
  getAdminPrincipal,
  saveAdminPrincipal,
  verifyAdminSessionOnce,
} from '../../lib/admin-session';
import { LoadingIndicator } from '../ui/LoadingIndicator';

export function RequireAdmin({ children }: { children: ReactNode }) {
  const cachedPrincipal = getAdminPrincipal();
  const [status, setStatus] = useState<'checking' | 'allowed' | 'denied'>(() =>
    cachedPrincipal ? 'allowed' : 'checking',
  );
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    const api = new NimbusApiClient();
    void verifyAdminSessionOnce(() => api.adminMe().then((res) => res.admin))
      .then((principal) => {
        if (!cancelled) {
          saveAdminPrincipal(principal);
          setStatus('allowed');
        }
      })
      .catch(() => {
        clearAdminSession();
        if (!cancelled) setStatus('denied');
      });

    return () => {
      cancelled = true;
    };
  }, [location.pathname]);

  if (status === 'checking') {
    return (
      <div className="arena-shell-bg flex min-h-screen items-center justify-center p-8">
        <LoadingIndicator size="lg" label="Checking host pass…" />
      </div>
    );
  }
  if (status === 'denied') {
    return <Navigate to="/admin/login" replace state={{ from: location }} />;
  }
  return <>{children}</>;
}
