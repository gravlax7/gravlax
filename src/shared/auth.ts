/** The folders the server may read and write, besides the workspace in its data folder. */
export interface Roots {
  browseRoots: string[]
  unrestricted: boolean
}

/** One successful login, for Settings → Account. */
export interface LoginRecord {
  /** ISO time. */
  at: string
  ip: string
}

/** What `GET /api/auth/me` (and login, bootstrap, logout, roots) reply. */
export type MeReply =
  | { state: 'setup' | 'login'; devNoAuth: boolean }
  | { state: 'ok'; username?: string; csrfToken?: string; roots?: Roots; logins?: LoginRecord[]; devNoAuth: boolean }
