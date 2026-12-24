import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'grid w-full grid-cols-[0_1fr] items-start gap-y-1 rounded-lg border px-3 py-2 text-sm has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 [&>svg]:mt-0.5 [&>svg]:size-4',
  { variants: { variant: { default: 'border-border bg-card text-card-foreground', destructive: 'border-[1.5px] border-edge bg-failed text-failed-foreground' } }, defaultVariants: { variant: 'default' } },
);

export function Alert({ className, variant, ...props }: ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return <div role="alert" data-slot="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

export function AlertDescription({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="alert-description" className={cn('col-start-2 min-w-0 break-words', className)} {...props} />;
}
