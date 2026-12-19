import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { KeyRound, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { Badge, Button, Card, Field } from '../../components/ui';
import { Input } from '../../components/ui/input';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { usePlatform } from '../../hooks/use-platform';
import { api, errorMessage } from '../../lib/api';
import { saveAuth } from '../../lib/auth';
import { AuthSession, AuthStatus, OidcConfig } from '../../lib/types';
import { createPkcePair, OIDC_STORAGE_KEY } from '../../lib/pkce';

export default function SignInPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const statusApi = useApi<AuthStatus>('/auth/status');
  const oidcApi = useApi<OidcConfig>('/auth/oidc/config');
  const { data: platform } = usePlatform();

  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const status = statusApi.data;
  const bootstrap = status ? !status.hasUsers && status.signupAllowed : false;
  const effectiveMode = bootstrap ? 'sign-up' : mode;
  const branding = platform?.branding;

  const startSso = async () => {
    const config = oidcApi.data;
    if (
      !config?.enabled ||
      !config.authorizationEndpoint ||
      !config.clientId ||
      !config.redirectUri
    ) {
      return;
    }
    try {
      // State and nonce are issued and validated by the API; the browser
      // only carries them through the IdP redirect.
      const { state, nonce } = await api<{ state: string; nonce: string }>(
        '/auth/oidc/start',
        { method: 'POST' },
      );
      const { verifier, challenge } = await createPkcePair();
      sessionStorage.setItem(
        OIDC_STORAGE_KEY,
        JSON.stringify({
          verifier,
          state,
          nonce,
          redirectUri: config.redirectUri,
        }),
      );
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: config.scopes ?? 'openid profile email',
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      window.location.assign(
        `${config.authorizationEndpoint}?${params.toString()}`,
      );
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const session = await api<AuthSession>(
        effectiveMode === 'sign-up' ? '/auth/sign-up' : '/auth/sign-in',
        {
          method: 'POST',
          body:
            effectiveMode === 'sign-up'
              ? { email: email.trim(), name: name.trim(), password }
              : { email: email.trim(), password },
        },
      );
      saveAuth({
        accessToken: session.accessToken,
        expiresIn: session.expiresIn,
      });
      toast(
        effectiveMode === 'sign-up' ? t('Account created') : t('Welcome back'),
        'success',
      );
      navigate('/');
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="grid size-11 place-items-center rounded-xl bg-primary text-primary-foreground shadow-lg shadow-primary/25">
            <ShieldCheck className="size-5" />
          </span>
          <h1 className="text-lg font-semibold">
            {branding?.websiteName ?? 'PII Shield'}
          </h1>
          <p className="text-sm text-gray-11">
            {bootstrap
              ? t('Create the first account - it becomes the platform admin.')
              : effectiveMode === 'sign-up'
                ? t('Create your account.')
                : t('Sign in to the admin console.')}
          </p>
        </div>

        <Card>
          {oidcApi.data?.enabled && (
            <div className="mb-4 flex flex-col gap-3">
              <Button
                type="button"
                icon={<KeyRound className="size-4" />}
                onClick={startSso}
                className="w-full"
              >
                {t('Sign in with SSO')}
              </Button>
              <div className="flex items-center gap-2 text-xs text-gray-11">
                <span className="h-px flex-1 bg-border" />
                {t('or continue with email')}
                <span className="h-px flex-1 bg-border" />
              </div>
            </div>
          )}
          <form className="flex flex-col gap-4" onSubmit={submit}>
            {effectiveMode === 'sign-up' && (
              <Field label={t('Name')}>
                <Input
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('Ada Lovelace')}
                  autoComplete="name"
                />
              </Field>
            )}
            <Field label={t('Email')}>
              <Input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </Field>
            <Field label={t('Password')}>
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                autoComplete={
                  effectiveMode === 'sign-up'
                    ? 'new-password'
                    : 'current-password'
                }
                minLength={effectiveMode === 'sign-up' ? 8 : undefined}
                required
              />
            </Field>

            <div className="-mt-2 flex justify-end">
              <Link
                to="/forgot-password"
                className="text-xs text-gray-11 hover:text-gray-12"
              >
                {t('Forgot password?')}
              </Link>
            </div>

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              loading={submitting}
              icon={
                effectiveMode === 'sign-up' ? (
                  <UserPlus className="size-4" />
                ) : (
                  <LogIn className="size-4" />
                )
              }
            >
              {effectiveMode === 'sign-up' ? t('Create account') : t('Sign in')}
            </Button>

            {status?.signupAllowed && !bootstrap && (
              <Button
                type="button"
                variant="ghost"
                className="w-full"
                icon={<KeyRound className="size-4" />}
                onClick={() =>
                  setMode(effectiveMode === 'sign-up' ? 'sign-in' : 'sign-up')
                }
              >
                {effectiveMode === 'sign-up'
                  ? t('Already have an account? Sign in')
                  : t('Need an account? Sign up')}
              </Button>
            )}
          </form>
        </Card>

        <div className="mt-4 flex justify-center gap-4 text-xs text-gray-11">
          <Link to="/terms" className="hover:text-gray-12">
            {t('Terms')}
          </Link>
          <Link to="/privacy" className="hover:text-gray-12">
            {t('Privacy')}
          </Link>
        </div>
        <div className="mt-4 flex justify-center gap-2">
          <Badge tone="default">
            {t('Edition')}: {platform?.edition ?? '…'}
          </Badge>
          {status && !status.authEnabled && (
            <Badge tone="warning">{t('auth disabled')}</Badge>
          )}
        </div>
      </div>
    </div>
  );
}
