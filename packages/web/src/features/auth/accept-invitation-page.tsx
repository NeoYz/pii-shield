import { FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { Button, Card, Field } from '../../components/ui';
import { Input } from '../../components/ui/input';
import { useToast } from '../../components/custom/toast';
import { api, errorMessage } from '../../lib/api';
import { saveAuth } from '../../lib/auth';
import { AuthSession } from '../../lib/types';

export default function AcceptInvitationPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const session = await api<AuthSession>('/invitations/accept', {
        method: 'POST',
        body: { token, name: name.trim(), password },
      });
      saveAuth({
        accessToken: session.accessToken,
        expiresIn: session.expiresIn,
      });
      toast(t('Invitation accepted'), 'success');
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
          <h1 className="text-lg font-semibold">{t('Accept invitation')}</h1>
          <p className="text-sm text-gray-11">
            {t('Set your name and password to join.')}
          </p>
        </div>

        <Card>
          {!token ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <p className="text-sm text-danger-11">
                {t('Invalid invitation link.')}
              </p>
              <Link
                className="text-sm font-semibold text-primary hover:underline"
                to="/sign-in"
              >
                {t('Back to sign in')}
              </Link>
            </div>
          ) : (
            <form className="flex flex-col gap-4" onSubmit={submit}>
              <Field label={t('Name')}>
                <Input
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </Field>
              <Field label={t('Password')}>
                <Input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={8}
                  autoComplete="new-password"
                  required
                />
              </Field>
              <Button type="submit" variant="primary" loading={submitting}>
                {t('Join')}
              </Button>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
