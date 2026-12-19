import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Card } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { saveAuth } from '../../lib/auth';
import { OIDC_STORAGE_KEY } from '../../lib/pkce';
import { AuthSession } from '../../lib/types';

export default function OidcCallbackPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const stored = sessionStorage.getItem(OIDC_STORAGE_KEY);

    if (!code || !stored) {
      setError(t('Missing OIDC callback parameters.'));
      return;
    }

    let storedOidc: {
      verifier: string;
      state: string;
      nonce?: string;
      redirectUri: string;
    };
    try {
      storedOidc = JSON.parse(stored) as {
        verifier: string;
        state: string;
        nonce?: string;
        redirectUri: string;
      };
    } catch {
      setError(t('Missing OIDC callback parameters.'));
      return;
    }

    if (state !== storedOidc.state) {
      setError(t('Invalid OIDC state.'));
      return;
    }

    api<AuthSession>('/auth/oidc/exchange', {
      method: 'POST',
      body: {
        code,
        codeVerifier: storedOidc.verifier,
        redirectUri: storedOidc.redirectUri,
        state: storedOidc.state,
      },
    })
      .then((session) => {
        saveAuth({
          accessToken: session.accessToken,
          expiresIn: session.expiresIn,
        });
        sessionStorage.removeItem(OIDC_STORAGE_KEY);
        navigate('/');
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [navigate, t]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          {error ? (
            <>
              <span className="grid size-10 place-items-center rounded-xl bg-danger-3 text-danger-11">
                <AlertTriangle className="size-5" />
              </span>
              <p className="text-sm text-danger-11">{error}</p>
              <Link
                className="text-sm font-semibold text-primary hover:underline"
                to="/sign-in"
              >
                {t('Back to sign in')}
              </Link>
            </>
          ) : (
            <>
              <Loader2 className="size-6 animate-spin text-primary" />
              <p className="text-sm text-gray-11">{t('Completing sign-in…')}</p>
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
