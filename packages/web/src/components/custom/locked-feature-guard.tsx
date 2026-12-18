import { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Card, EmptyState } from '../ui';

/**
 * Renders the locked teaser instead of the feature when the current edition /
 */
export function LockedFeatureGuard({
  locked,
  title,
  description,
  children,
}: {
  locked: boolean;
  title: string;
  description: string;
  children: ReactNode;
}) {
  if (!locked) return <>{children}</>;

  return (
    <Card>
      <EmptyState
        icon={<Lock className="size-5" />}
        title={title}
        description={description}
      />
    </Card>
  );
}
