import * as React from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { Button as ShadButton } from './button';
import {
  Card as ShadCard,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './card';
import { Badge as ShadBadge } from './badge';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog';
import { Label } from './label';
import { cn } from '../../lib/utils';
import { useTranslation } from 'react-i18next';

/* ------------------------------------------------------------------ */
/* Button                                                              */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  icon?: React.ReactNode;
}

const VARIANT_MAP: Record<
  ButtonVariant,
  'default' | 'secondary' | 'ghost' | 'destructive'
> = {
  primary: 'default',
  secondary: 'secondary',
  ghost: 'ghost',
  danger: 'destructive',
};

function Button({
  variant = 'secondary',
  loading = false,
  icon,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <ShadButton
      variant={VARIANT_MAP[variant]}
      className={className}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </ShadButton>
  );
}

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */

interface CardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  padded?: boolean;
}

function Card({
  title,
  subtitle,
  actions,
  children,
  className,
  padded = true,
}: CardProps) {
  return (
    <ShadCard className={className}>
      {(title || actions) && (
        <CardHeader>
          <div>
            {title && <CardTitle>{title}</CardTitle>}
            {subtitle && <CardDescription>{subtitle}</CardDescription>}
          </div>
          {actions && <CardAction>{actions}</CardAction>}
        </CardHeader>
      )}
      {padded ? (
        <CardContent className={title || actions ? undefined : 'pt-5'}>
          {children}
        </CardContent>
      ) : (
        children
      )}
    </ShadCard>
  );
}

/* ------------------------------------------------------------------ */
/* Badge                                                               */
/* ------------------------------------------------------------------ */

type BadgeTone =
  'default' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const BADGE_MAP: Record<
  BadgeTone,
  'secondary' | 'success' | 'warning' | 'destructive' | 'info' | 'default'
> = {
  default: 'secondary',
  success: 'success',
  warning: 'warning',
  danger: 'destructive',
  info: 'info',
  accent: 'default',
};

function Badge({
  tone = 'default',
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <ShadBadge variant={BADGE_MAP[tone]} className={className}>
      {children}
    </ShadBadge>
  );
}

/* ------------------------------------------------------------------ */
/* Modal                                                               */
/* ------------------------------------------------------------------ */

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

function Modal({ open, title, onClose, children, footer }: ModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[85vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="text-sm">{children}</div>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

function Spinner({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-center gap-2.5 p-6 text-sm text-muted-foreground">
      <Loader2 className="size-5 animate-spin" />
      <span>{label ?? t('Loading…')}</span>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center md:p-8">
      {icon && (
        <div className="mb-1 flex size-10 shrink-0 items-center justify-center rounded-xl bg-gray-3 text-gray-12 [&_svg]:size-5">
          {icon}
        </div>
      )}
      <div className="text-base font-semibold">{title}</div>
      {description && (
        <p className="max-w-sm text-sm text-gray-11">{description}</p>
      )}
      {action}
    </div>
  );
}

function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="min-w-0 grow">
        {typeof title === 'string' ? (
          <h1 className="text-base font-semibold">{title}</h1>
        ) : (
          title
        )}
        {subtitle && <span className="text-sm text-gray-11">{subtitle}</span>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = React.useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      className="inline-grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      onClick={copy}
      title={label ?? t('Copy')}
      aria-label={label ?? t('Copy')}
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = React.useId();
  const items = React.Children.toArray(children);
  const first = items[0];
  const firstElement = React.isValidElement(first)
    ? (first as React.ReactElement<{ id?: string }>)
    : null;
  const controlId = firstElement?.props.id ?? id;
  const mapped = items.map((item, index) =>
    index === 0 && firstElement
      ? React.cloneElement(firstElement, { id: controlId })
      : item,
  );

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={controlId}>{label}</Label>
      {mapped}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

function Mono({
  children,
  title,
}: {
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <code
      className={cn('break-all font-mono text-xs text-muted-foreground')}
      title={title}
    >
      {children}
    </code>
  );
}

export {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  Field,
  Modal,
  Mono,
  PageHeader,
  Spinner,
};
export type { BadgeTone, ButtonProps };
