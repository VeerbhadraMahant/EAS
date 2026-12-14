import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type Role, type User } from './api'
import { clearToken, getToken, setToken } from './http'

interface AuthValue {
  user: User | null
  loading: boolean
  login: (role: Role, username: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(() => getToken() !== null)

  useEffect(() => {
    if (!getToken()) return
    api.auth
      .me()
      .then(setUser)
      .catch(() => clearToken())
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const onUnauthorized = () => setUser(null)
    window.addEventListener('eas:unauthorized', onUnauthorized)
    return () => window.removeEventListener('eas:unauthorized', onUnauthorized)
  }, [])

  const login = useCallback(async (role: Role, username: string, password: string) => {
    const res = await api.auth.login(role, username, password)
    setToken(res.token)
    setUser(res.user)
  }, [])

  const logout = useCallback(async () => {
    await api.auth.logout().catch(() => undefined) // token is dropped locally either way
    clearToken()
    setUser(null)
    location.hash = '/'
  }, [])

  const value = useMemo(() => ({ user, loading, login, logout }), [user, loading, login, logout])
  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
