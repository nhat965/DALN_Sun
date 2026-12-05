// Adapted from satnaing/shadcn-admin de00d9aecf83d50a2aba9770fdf25c4811b39281 (MIT). See THIRD_PARTY_NOTICES.md.
import { cn } from '@/lib/utils'

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='skeleton'
      className={cn('animate-pulse rounded-md bg-accent', className)}
      {...props}
    />
  )
}

export { Skeleton }
