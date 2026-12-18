import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-normal whitespace-nowrap transition-all outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-danger-9 aria-invalid:ring-danger-9/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'bg-accent-9 stroke-on-accent text-on-accent enabled:hover:bg-accent-9/90',
        basic: 'text-accent-11 font-medium enabled:hover:bg-gray-4',
        secondary:
          'text-gray-12 bg-gray-3 enabled:hover:bg-gray-4 enabled:hover:text-gray-12',
        destructive:
          'bg-danger-9 text-on-accent enabled:hover:bg-danger-9/90 focus-visible:ring-danger-9/20',
        outline:
          'border-gray-6 bg-gray-1 enabled:hover:bg-gray-4 enabled:hover:text-gray-12 border',
        field:
          'border border-gray-8 bg-field shadow-xs enabled:hover:bg-gray-4 enabled:hover:text-gray-12',
        ghost: 'hover:bg-gray-4 hover:text-gray-12',
        link: 'text-accent-11 underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-3 py-2 has-[>svg]:px-2.5',
        sm: 'h-8 gap-1.5 px-2.5 has-[>svg]:px-2',
        xs: "h-7 gap-1 px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-10 px-4 has-[>svg]:px-3.5',
        icon: 'size-9',
        'icon-sm': 'size-8',
        'icon-xs': "size-7 [&_svg:not([class*='size-'])]:size-3.5",
        'icon-lg': 'size-10',
      },
    },
    compoundVariants: [{ variant: 'link', class: 'px-0 has-[>svg]:px-0' }],
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

interface ButtonProps
  extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
export type { ButtonProps };
