import { useState } from 'react'
import { toast } from '../lib/toast'
import { Field, fieldClass } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { type Employee, useSetActive, useSetPassword, useSetPin } from './employees'

// Shown as typed: the person who picks it has to tell it to the employee.
export const PIN_INPUT = { inputMode: 'numeric', pattern: '\\d{4}', maxLength: 4, title: '4 chiffres', autoComplete: 'off' } as const
export const PASSWORD_INPUT = { type: 'password', minLength: 8, maxLength: 72, autoComplete: 'new-password' } as const

type DialogProps = { employee: Employee; onClose: () => void }

const saved = (message: string, onClose: () => void) => ({
  onSuccess: () => {
    toast(message)
    onClose()
  },
})

export function PinDialog({ employee, onClose }: DialogProps) {
  const [pin, setPin] = useState('')
  const save = useSetPin(employee.id)
  return (
    <Modal
      title={employee.hasPin ? 'Changer le PIN' : 'Choisir un PIN'}
      confirm="Enregistrer"
      ready={/^\d{4}$/.test(pin)}
      pending={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(pin, saved('PIN enregistré', onClose))}
      onClose={onClose}
    >
      <p className="mt-2 mb-5 text-muted">{employee.fullName} tape ce code pour ouvrir la caisse.</p>
      <Field label="Nouveau PIN (4 chiffres)">
        <input
          {...PIN_INPUT}
          required
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          className={`${fieldClass} text-center text-2xl tracking-[.5em]`}
        />
      </Field>
    </Modal>
  )
}

export function PasswordDialog({ employee, own, onClose }: DialogProps & { own: boolean }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const save = useSetPassword(employee.id)
  return (
    <Modal
      title="Changer le mot de passe"
      confirm="Enregistrer"
      ready={password.length >= 8 && (!own || current !== '')}
      pending={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(own ? { password, currentPassword: current } : { password }, saved('Mot de passe enregistré', onClose))}
      onClose={onClose}
    >
      <p className="mt-2 mb-5 text-muted">
        {own ? 'Vos autres navigateurs seront déconnectés.' : `${employee.fullName} sera déconnecté du back-office.`}
      </p>
      <div className="flex flex-col gap-5">
        {own && (
          <Field label="Mot de passe actuel">
            <input
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              className={fieldClass}
            />
          </Field>
        )}
        <Field label="Nouveau mot de passe" hint="8 caractères au minimum.">
          <input {...PASSWORD_INPUT} required value={password} onChange={(e) => setPassword(e.target.value)} className={fieldClass} />
        </Field>
      </div>
    </Modal>
  )
}

export function DeactivateDialog({ employee, onClose, onDone }: DialogProps & { onDone: () => void }) {
  const save = useSetActive(employee.id)
  return (
    <Modal
      title={`Désactiver ${employee.fullName} ?`}
      confirm="Désactiver"
      danger
      ready
      pending={save.isPending}
      error={save.error}
      onSubmit={() => save.mutate(false, { onSuccess: onDone })}
      onClose={onClose}
    >
      <p className="mt-2 text-muted">
        L’accès à la caisse et au back-office s’arrête tout de suite et le PIN est effacé. Les anciens tickets gardent ce nom. Le compte peut être
        réactivé, avec un nouveau PIN.
      </p>
    </Modal>
  )
}
