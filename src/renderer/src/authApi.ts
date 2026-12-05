import type { MeReply } from '@shared/auth'

export async function fetchMe(): Promise<MeReply> {
  const response = await fetch('/api/auth/me')
  if (!response.ok) throw new Error(`Could not reach the Gravlax server (${response.status}).`)
  return (await response.json()) as MeReply
}

/** Posts to an `/api/auth/*` route. Routes that need a session also need the CSRF token. */
export async function postAuth(path: string, body: unknown, csrfToken?: string): Promise<MeReply> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-Csrf-Token': csrfToken } : {}) },
    body: JSON.stringify(body)
  })
  const reply = (await response.json().catch(() => ({}))) as MeReply & { error?: string }
  if (!response.ok) throw new Error(reply.error ?? `Request failed (${response.status}).`)
  return reply
}
