import { useState, type ReactNode } from 'react'
import { LogOutIcon, MenuIcon, CloseIcon } from '../icons'
import { useAuth } from '../lib/auth'
import { Link, useRoute } from '../lib/router'

export interface NavItem {
  to: string
  label: string
}

function isActive(path: string, to: string) {
  return path === to || path.startsWith(to + '/')
}

export function AppShell({ roleLabel, nav, children }: { roleLabel: string; nav: NavItem[]; children: ReactNode }) {
  const { user, logout } = useAuth()
  const { path } = useRoute()
  const [open, setOpen] = useState(false)
  // Longest matching nav entry wins, so /tests/new highlights "New test" and not "Tests".
  const current = nav.filter((n) => isActive(path, n.to)).sort((a, b) => b.to.length - a.to.length)[0]?.to

  return (
    <>
      <header className="topbar" data-open={open}>
        <div className="container topbar-inner">
          <Link to="/" className="wordmark">Pariksha</Link>
          <span className="role-label">{roleLabel}</span>
          <button
            className="btn btn-ghost btn-icon menu-toggle"
            aria-expanded={open}
            aria-controls="topnav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(!open)}
          >
            {open ? <CloseIcon /> : <MenuIcon />}
          </button>
          <nav className="topnav" id="topnav" aria-label="Main" onClick={() => setOpen(false)}>
            {nav.map((n) => (
              <Link key={n.to} to={n.to} aria-current={n.to === current ? 'page' : undefined}>
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="topbar-user">
            <span className="name">{user?.name}</span>
            <button className="btn btn-ghost btn-sm" onClick={logout}>
              <LogOutIcon /> Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="container page">{children}</main>
    </>
  )
}
