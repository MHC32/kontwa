import { useEffect, useState } from 'react'
import { api } from './api'

export const imageUrl = (id: string | null) => (id ? `/api/images/${id}` : null)

const TYPES = ['image/png', 'image/jpeg', 'image/webp']
export const IMAGE_TYPES = TYPES.join(',')
const MAX_SIDE = 800 // the largest place an image takes, on a sharp screen

/**
 * A phone photo weighs several megabytes; shown in a list of twenty, it would never load on a slow line.
 * Redrawing it also drops its hidden data, such as the place where it was taken.
 */
export async function shrinkImage(file: File): Promise<Blob> {
  if (!TYPES.includes(file.type)) throw new Error('Choisissez une image PNG, JPG ou WebP.')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Cette image ne s’ouvre pas. Essayez-en une autre.')
  })
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  // A browser that cannot write WebP answers with a PNG, which the API takes too.
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.85))
  if (!blob) throw new Error('Cette image ne s’ouvre pas. Essayez-en une autre.')
  return blob
}

/** undefined: not touched; null: taken away; a Blob: the new image. */
export type ImageChange = Blob | null | undefined

export const saveImage = (path: string, change: Blob | null) => api(path, change ? { method: 'PUT', body: change } : { method: 'DELETE' })

/** An image chosen in a form, shown at once and sent only when the form is saved. */
export function useImageDraft(savedId: string | null) {
  const [change, setChange] = useState<ImageChange>(undefined)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!change) return
    const url = URL.createObjectURL(change)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [change])
  return { change, setChange, src: change === undefined ? imageUrl(savedId) : change && preview }
}
