import { LoaderCircle } from 'lucide-react'

export function LoadingSpinner({
  size = 14,
  className,
  iconClassName
}: {
  size?: number
  className?: string
  iconClassName?: string
}): React.JSX.Element {
  return (
    <span
      className={`loading-spinner${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      <LoaderCircle
        size={size}
        className={`loading-spinner__icon${iconClassName ? ` ${iconClassName}` : ''}`}
      />
    </span>
  )
}
