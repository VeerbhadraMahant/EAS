import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

type Kind = 'info' | 'error'
interface Item { id: number; message: string; kind: Kind }
type Show = (message: string, kind?: Kind) => void

const ToastContext = createContext<Show | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), [])
  const show = useCallback<Show>((message, kind = 'info') => {
    const id = nextId.current++
    setItems((xs) => [...xs, { id, message, kind }])
    setTimeout(() => dismiss(id), 5000)
  }, [dismiss])
  const value = useMemo(() => show, [show])

  return (
    <ToastContext value={value}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={'toast' + (t.kind === 'error' ? ' toast-error' : '')}>
            <span>{t.message}</span>
            <button className="btn btn-ghost btn-sm" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              Dismiss
            </button>
          </div>
        ))}
      </div>
    </ToastContext>
  )
}

/** const toast = useToast(); toast('Saved'); toast('Could not save', 'error') */
export function useToast(): Show {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}
