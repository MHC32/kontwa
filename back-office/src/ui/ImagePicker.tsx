import { type ReactNode, useRef, useState } from 'react'
import { IMAGE_TYPES, type ImageChange, shrinkImage } from '../lib/image'
import { buttonClass, linkClass } from './Button'

type ImagePickerProps = {
  picture: ReactNode
  chosen: boolean
  label: string
  remove: string
  /** Said once the image is gone. */
  without: string
  onChange: (change: ImageChange) => void
}

/** A picture, the button to choose another and the link to take it away. The form around it does the saving. */
export function ImagePicker({ picture, chosen, label, remove, without, onChange }: ImagePickerProps) {
  const input = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState({ text: 'PNG, JPG ou WebP. Une grande image est réduite.', bad: false })

  const pick = async (file: File | undefined) => {
    if (!file) return
    try {
      onChange(await shrinkImage(file))
      setMessage({ text: 'Image prête : enregistrez pour la garder.', bad: false })
    } catch (error) {
      setMessage({ text: (error as Error).message, bad: true })
    }
  }

  return (
    <div className="flex items-center gap-[1.1rem]">
      {picture}
      <div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label
            className={`${buttonClass('line')} relative cursor-pointer has-focus-visible:outline-3 has-focus-visible:outline-strong has-focus-visible:outline-offset-2`}
          >
            {label}
            <input
              ref={input}
              type="file"
              accept={IMAGE_TYPES}
              onChange={(event) => {
                pick(event.target.files?.[0])
                event.target.value = '' // the same file can be chosen again
              }}
              className="absolute inset-0 w-full cursor-pointer opacity-0"
            />
          </label>
          {chosen && (
            <button
              type="button"
              onClick={() => {
                onChange(null)
                setMessage({ text: without, bad: false })
                input.current?.focus() // this link is about to disappear
              }}
              className={linkClass}
            >
              {remove}
            </button>
          )}
        </div>
        <p role="status" className={`mt-2 text-sm ${message.bad ? 'font-semibold text-danger' : 'text-muted'}`}>
          {message.text}
        </p>
      </div>
    </div>
  )
}
