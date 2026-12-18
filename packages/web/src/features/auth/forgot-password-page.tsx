import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MailCheck, ShieldCheck } from 'lucide-react';
import { Button, Card, Field } from '../../components/ui';
import { Input } from '../../components/ui/input';
import { useToast } from '../../components/custom/toast';
import { api, errorMessage } from '../../lib/api';

export default function ForgotPasswordPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      await api('/auth/forgot-password', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setSent(true);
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
          <h1 className="text-lg font-semibold">{t('Reset password')}</h1>
        </div>

        <Card>
          {sent ? (
            <div className="flex flex-col items-center gap-3 py-4 text-center">
              <MailCheck className="size-8 text-success-11" />
              <p className="text-sm text-gray-11">
                {t('If that email exists, a reset link was sent.')}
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
              <p className="text-sm text-gray-11">
                {t("Enter your email and we'll send a reset link.")}
              </p>
              <Field label={t('Email')}>
                <Input
                  autoFocus
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </Field>
              <Button type="submit" variant="primary" loading={submitting}>
                {t('Send reset link')}
              </Button>
              <Link
                className="text-center text-xs text-gray-11 hover:text-gray-12"
                to="/sign-in"
              >
                {t('Back to sign in')}
              </Link>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
