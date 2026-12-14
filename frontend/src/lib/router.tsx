import { useSyncExternalStore, type AnchorHTMLAttributes } from 'react'

export interface Route {
  /** e.g. "/tests/abc" */
  path: string
  /** e.g. ["tests", "abc"] */
  segments: string[]
  query: Record<string, string>
}

function read(): string {
  return location.hash.slice(1) || '/'
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

// useSyncExternalStore needs a stable snapshot, so the raw string is the snapshot and parsing happens after.
export function useRoute(): Route {
  const raw = useSyncExternalStore(subscribe, read)
  const [path, search = ''] = raw.split('?')
  return {
    path: path || '/',
    segments: path.split('/').filter(Boolean),
    query: Object.fromEntries(new URLSearchParams(search)),
  }
}

/** navigate('/tests/abc?tab=keys'). replace skips adding a history entry. */
export function navigate(to: string, replace = false) {
  if (replace) location.replace('#' + to)
  else location.hash = to
}

export function Link({ to, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return <a href={'#' + to} {...rest} />
}
