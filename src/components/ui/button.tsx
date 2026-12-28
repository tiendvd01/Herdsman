import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const off = 'disabled:bg-surface disabled:bg-none disabled:text-muted-foreground disabled:shadow-none';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-[color,background-color,opacity,scale,filter] motion-reduce:transition-none motion-safe:active:scale-97 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: `lit text-primary-foreground hover:brightness-110 ${off}`,
        /** Floats over the content, so it is glass itself. Not for a button on a panel of glass. */
        glass: 'glass text-foreground hover:bg-accent disabled:text-muted-foreground',
        raised: `bg-secondary text-foreground hover:bg-selected aria-[current]:bg-selected ${off}`,
        outline: `bg-surface text-foreground hover:bg-secondary active:bg-selected ${off}`,
        secondary: 'bg-selected text-foreground disabled:opacity-50',
        ghost: 'text-foreground hover:bg-accent active:bg-secondary disabled:opacity-50',
        muted: 'text-muted-foreground hover:bg-accent hover:text-foreground active:bg-secondary disabled:opacity-50',
        destructive: `bg-[color-mix(in_srgb,var(--failed)_80%,#000)] text-white hover:brightness-110 ${off}`,
        warn: `bg-attention text-attention-foreground hover:bg-attention/85 ${off}`,
      },
      size: {
        default: 'h-9 px-4 text-sm',
        sm: 'h-8 px-3 text-xs',
        xs: 'h-7 px-2.5 text-xs',
        icon: 'size-8',
        'icon-sm': 'size-7 [&_svg]:size-[15px]',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild, type, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return <Comp ref={ref} type={asChild ? undefined : (type ?? 'button')} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});
Button.displayName = 'Button';

export function Kbd({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn('inline-flex h-5 items-center rounded-[6px] bg-secondary px-1.5 text-[11px] font-medium leading-none text-muted-foreground', className)}
      {...props}
    />
  );
}
