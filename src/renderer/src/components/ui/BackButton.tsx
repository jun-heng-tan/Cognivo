export interface BackButtonProps {
  /** The page it returns to: "Sessions" gives "← Back to Sessions". */
  to: string
  onClick: () => void
}

/** The first element on a detail page. */
export function BackButton({ to, onClick }: BackButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className="mb-3 cursor-pointer self-start rounded-control px-0 py-1 font-semibold text-accent-strong hover:underline"
      onClick={onClick}
    >
      ← Back to {to}
    </button>
  )
}
