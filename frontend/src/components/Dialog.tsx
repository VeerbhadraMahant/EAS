import { useEffect, useRef, type ReactNode } from 'react'
import { CloseIcon } from '../icons'

/** Native <dialog> opened with showModal(): focus trap, Escape and backdrop come from the browser. */
export function Dialog({ open, onClose, title, children, footer }: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label={title}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      {open && (
        <>
          <div className="dialog-head">
            <h3>{title}</h3>
            <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close">
              <CloseIcon />
            </button>
          </div>
          <div className="dialog-body">{children}</div>
          {footer && <div className="dialog-foot">{footer}</div>}
        </>
      )}
    </dialog>
  )
}
