import { Link, Route, Routes } from 'react-router-dom';
import { Compass } from 'lucide-react';
import Layout from './components/custom/layout';
import { AppearanceProvider } from './components/custom/appearance-provider';
import { ToastProvider } from './components/custom/toast';
import { Toaster } from './components/ui/sonner';
import Dashboard from './features/dashboard/dashboard-page';
import AppsPage from './features/applications/applications-page';
import AppDetailPage from './features/applications/application-detail-page';
import PlaygroundPage from './features/playground/playground-page';
import AuditLogPage from './features/audit-log/audit-log-page';
import SettingsPage from './features/settings/settings-page';
import FinetunePage from './features/finetuning/finetuning-page';
import CustomRecognizersPage from './features/recognizers/recognizers-page';
import SignInPage from './features/auth/sign-in-page';
import OidcCallbackPage from './features/auth/oidc-callback-page';
import ForgotPasswordPage from './features/auth/forgot-password-page';
import ResetPasswordPage from './features/auth/reset-password-page';
import AcceptInvitationPage from './features/auth/accept-invitation-page';
import TermsPage from './features/legal/terms-page';
import PrivacyPage from './features/legal/privacy-page';
import UsersPage from './features/users/users-page';
import BillingPage from './features/billing/billing-page';
import ProjectsPage from './features/projects/projects-page';
import PolicyPage from './features/policies/policy-page';
import DetectorHealthPage from './features/detectors/detector-health-page';

function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <div className="mb-1 grid size-12 place-items-center rounded-2xl bg-primary/15 text-primary">
        <Compass className="size-6" />
      </div>
      <h4 className="text-sm font-semibold">Page not found</h4>
      <p className="mb-2 text-sm text-muted-foreground">
        That route does not exist in the admin console.
      </p>
      <Link
        className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        to="/"
      >
        Back to dashboard
      </Link>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppearanceProvider>
        <Toaster />
        <Routes>
          <Route path="sign-in" element={<SignInPage />} />
          <Route path="auth/callback" element={<OidcCallbackPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="reset-password" element={<ResetPasswordPage />} />
          <Route path="accept-invitation" element={<AcceptInvitationPage />} />
          <Route path="terms" element={<TermsPage />} />
          <Route path="privacy" element={<PrivacyPage />} />
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="apps" element={<AppsPage />} />
            <Route path="apps/:appId" element={<AppDetailPage />} />
            <Route path="playground" element={<PlaygroundPage />} />
            <Route path="recognizers" element={<CustomRecognizersPage />} />
            <Route path="policies" element={<PolicyPage />} />
            <Route path="detector-health" element={<DetectorHealthPage />} />
            <Route path="finetune" element={<FinetunePage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="billing" element={<BillingPage />} />
            <Route path="projects" element={<ProjectsPage />} />
            <Route path="audit" element={<AuditLogPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </AppearanceProvider>
    </ToastProvider>
  );
}
