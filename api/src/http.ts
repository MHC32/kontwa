import type { ErrorRequestHandler } from 'express'
import { ZodError } from 'zod'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** The unique indexes decide, even when two people save at the same moment; this only words the answer. */
export const wordConflict =
  (words: Record<string, [code: string, message: string]>) =>
  (error: unknown): never => {
    const conflict = words[(error as { constraint?: string }).constraint ?? '']
    throw conflict ? new HttpError(409, ...conflict) : error
  }

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } })
    return
  }
  if (error instanceof ZodError) {
    res.status(400).json({ error: { code: 'invalid_input', message: 'Invalid request', issues: error.issues } })
    return
  }
  // What express refuses before our code runs: a body too large, JSON that cannot be read.
  if (error.expose && error.status >= 400 && error.status < 500) {
    const tooLarge = error.status === 413
    const message = tooLarge ? 'Ce fichier est trop lourd' : 'Requête illisible'
    res.status(error.status).json({ error: { code: tooLarge ? 'too_large' : 'unreadable', message } })
    return
  }
  console.error(error)
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong' } })
}
