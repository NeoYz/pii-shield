import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { Button, Card, Field } from '../../components/ui';
import { Input } from '../../components/ui/input';
import { useToast } from '../../components/custom/toast';
import { api, errorMessage } from '../../lib/api';

export default function ResetPasswordPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';

  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: { token, newPassword: password },
      });
      setDone(true);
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
          <h1 className="text-lg font-semibold">{t('Set new password')}</h1>
        </div>

        <Card>
          {!token ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <p className="text-sm text-danger-11">
                {t('Invalid reset link.')}
              </p>
              <Link
                className="text-sm font-semibold text-primary hover:underline"
                to="/sign-in"
              >
                {t('Back to sign in')}
              </Link>
            </div>
          ) : done ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <p className="text-sm text-success-11">
                {t('Password updated. You can sign in now.')}
              </p>
              <Link
                className="text-sm font-semibold text-primary hover:underline"
                to="/sign-in"
              >
                {t('Sign in')}
              </Link>
            </div>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={submit}>
              <Field label={t('New password')}>
                <Input
                  autoFocus
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={8}
                  autoComplete="new-password"
                  required
                />
              </Field>
              <Button type="submit" variant="primary" loading={submitting}>
                {t('Set new password')}
              </Button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
