import type { ReactNode } from 'react'

export function IconButton({
  label,
  onClick,
  children,
  active = false,
  className = '',
}: {
  label: string
  onClick: (e: React.MouseEvent) => void
  children: ReactNode
  active?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      className={`icon-button${active ? ' is-active' : ''} ${className}`}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
