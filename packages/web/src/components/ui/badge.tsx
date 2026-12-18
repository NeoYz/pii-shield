import * as React from 'react';
import { cva, VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const badgeVariants = cva(
  'inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-transparent px-1.5 text-xs font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 [&>svg]:pointer-events-none [&>svg]:size-3',
  {
    variants: {
      variant: {
        default: 'bg-accent-9 text-on-accent',
        secondary: 'border-gray-6 bg-gray-3 text-gray-12',
        destructive: 'border-danger-7 bg-danger-3 text-danger-11',
        success: 'border-success-7 bg-success-3 text-success-11',
        warning: 'border-warning-7 bg-warning-3 text-warning-11',
        info: 'border-accent-7 bg-accent-3 text-accent-11',
        outline: 'border-gray-6 text-gray-12',
        ghost: 'text-gray-12',
        link: 'text-accent-11 underline-offset-4',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

interface BadgeProps
  extends React.ComponentProps<'span'>, VariantProps<typeof badgeVariants> {
  asChild?: boolean;
}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
