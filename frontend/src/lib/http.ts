const TOKEN_KEY = 'eas_token'

export const getToken = () => localStorage.getItem(TOKEN_KEY)
export const setToken = (token: string) => localStorage.setItem(TOKEN_KEY, token)
export const clearToken = () => {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
}
// Last known user, so an offline refresh mid-exam can still mount the app.
export const USER_KEY = 'eas_user'

export class ApiError extends Error {
  status: number
  detail: string
  constructor(status: number, detail: string) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

interface Init {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  /** Serialised as JSON. */
  body?: unknown
}

/** Calls /api + path with the Bearer token. status 0 means the network failed. */
export async function request<T>(path: string, init: Init = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = getToken()
  if (token) headers.Authorization = 'Bearer ' + token
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetch('/api' + path, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection.')
  }

  const data: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401) {
      clearToken()
      window.dispatchEvent(new Event('eas:unauthorized'))
    }
    const d = (data as { detail?: unknown } | null)?.detail
    throw new ApiError(res.status, typeof d === 'string' ? d : res.statusText || 'Request failed')
  }
  return data as T
}
