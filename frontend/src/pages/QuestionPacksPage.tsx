import { ArrowLeft, LogOut, ShieldCheck } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { QuestionBankWorkspace } from '../components/admin/QuestionBankWorkspace';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import {
  clearAdminSession,
  getAdminPrincipal,
} from '../lib/admin-session';
import { NimbusApiClient } from '../lib/api-client';

export function QuestionPacksPage() {
  const navigate = useNavigate();
  const principal = getAdminPrincipal();

  async function handleSignOut(): Promise<void> {
    const api = new NimbusApiClient();
    await api.adminLogout().catch(() => {});
    clearAdminSession();
    navigate('/admin/login', { replace: true });
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-6xl min-w-0">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/admin"
            className="inline-flex min-h-10 items-center gap-2 text-xs font-bold text-[#544C63] transition-colors hover:text-[#1D1628]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Admin Console
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            {principal && (
              <StatusBadge
                label={`${principal.adminId} · ${principal.role}`}
                tone="emerald"
              />
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void handleSignOut()}
              leftIcon={<LogOut className="h-3.5 w-3.5" />}
            >
              Sign Out
            </Button>
          </div>
        </div>

        <div className="mb-7">
          <p className="flex items-center gap-1.5 text-xs font-extrabold text-[#6C3CE9]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Content Studio
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-black tracking-tight text-[#1D1628] sm:text-4xl">
            Question Bank
          </h1>
          <p className="mt-2 max-w-2xl text-sm font-medium text-[#544C63]">
            Create, search, preview, validate, and import or export JSON, CSV, and Excel question
            packs for Live Quiz and Tug of War.
          </p>
        </div>

        <QuestionBankWorkspace />
      </div>
    </AppShell>
  );
}

export default QuestionPacksPage;
