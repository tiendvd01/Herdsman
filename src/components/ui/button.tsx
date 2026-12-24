import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/** A press moves the button onto its shadow. */
const raised = 'shadow-sm motion-safe:active:translate-[2px] active:shadow-none';
const off = 'disabled:border-border disabled:bg-code disabled:text-muted-foreground';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md border-[1.5px] border-transparent font-medium transition-[color,background-color,border-color,translate,box-shadow] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:shadow-none [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: `border-edge bg-primary text-primary-foreground shadow-shade-primary hover:bg-primary/90 ${raised} ${off}`,
        raised: `border-edge bg-surface text-foreground hover:bg-accent aria-[current]:translate-[2px] aria-[current]:shadow-none ${raised} ${off}`,
        outline: `border-edge bg-surface text-foreground hover:bg-accent active:bg-secondary ${off}`,
        secondary: 'border-edge bg-secondary text-secondary-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50',
        ghost: 'text-foreground hover:bg-accent hover:text-accent-foreground active:bg-secondary disabled:opacity-50',
        muted: 'text-muted-foreground hover:bg-accent hover:text-foreground active:bg-secondary disabled:opacity-50',
        destructive: `border-edge bg-failed text-failed-foreground hover:bg-failed/90 ${raised} ${off}`,
        warn: `border-edge bg-attention text-attention-foreground hover:bg-attention/80 ${off}`,
      },
      size: {
        default: 'h-9 px-4 text-sm',
        sm: 'h-8 px-3 text-xs',
        xs: 'h-7 px-2 text-xs',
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
      className={cn('inline-flex h-5 items-center rounded-sm bg-secondary px-1.5 font-mono text-[11px] font-medium leading-none text-secondary-foreground', className)}
      {...props}
    />
  );
}
