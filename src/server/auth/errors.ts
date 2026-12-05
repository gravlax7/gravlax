/** An auth or request failure, with the HTTP status to reply. */
export class AuthError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Seconds, for a 429. */
    readonly retryAfter?: number
  ) {
    super(message)
  }
}
