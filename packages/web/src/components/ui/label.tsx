import * as React from 'react';
import * as LabelPrimitive from '@radix-ui/react-label';
import { cn } from '../../lib/utils';

interface LabelProps extends React.ComponentProps<typeof LabelPrimitive.Root> {
  showRequiredIndicator?: boolean;
}

function Label({
  className,
  showRequiredIndicator,
  children,
  ...props
}: LabelProps) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn(
        'flex items-center gap-1 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
      {showRequiredIndicator && <span className="text-danger-11">*</span>}
    </LabelPrimitive.Root>
  );
}

export { Label };
export type { LabelProps };
