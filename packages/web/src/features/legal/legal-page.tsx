import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';

export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <Link
          to="/sign-in"
          className="inline-flex w-fit items-center gap-1.5 text-xs text-gray-11 hover:text-gray-12 hover:no-underline"
        >
          <ArrowLeft className="size-3.5" /> {t('Back to sign in')}
        </Link>
        <div>
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="text-xs text-gray-11">{updated}</p>
        </div>
        <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6 text-sm leading-relaxed text-gray-11">
          {children}
        </div>
      </div>
    </div>
  );
}
