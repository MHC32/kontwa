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

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } })
    return
  }
  if (error instanceof ZodError) {
    res.status(400).json({ error: { code: 'invalid_input', message: 'Invalid request', issues: error.issues } })
    return
  }
  console.error(error)
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong' } })
}
