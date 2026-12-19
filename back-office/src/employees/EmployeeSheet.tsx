import { useState } from 'react'
import { type Me, ROLE_LABEL, type Role, useMe } from '../auth/session'
import { parseDecimal } from '../lib/format'
import { toast } from '../lib/toast'
import { Button } from '../ui/Button'
import { Check, Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { Sheet, SheetForm } from '../ui/Sheet'
import { DeactivateDialog, PASSWORD_INPUT, PasswordDialog, PIN_INPUT, PinDialog } from './AccessDialogs'
import { type Employee, useEmployee, useSaveEmployee, useSetActive } from './employees'

/** `id` is "nouveau" to create one. */
export function EmployeeSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const creating = id === 'nouveau'
  const employee = useEmployee(creating ? undefined : id)
  const me = useMe()
  if (me.data && (creating || employee.data)) return <EmployeeForm employee={employee.data} me={me.data} onClose={onClose} />
  return (
    <Sheet title="Employé" onClose={onClose}>
      <div className="p-7">{employee.error ? <Alert>{employee.error.message}</Alert> : <Loading>Chargement de la fiche…</Loading>}</div>
    </Sheet>
  )
}

// The browser checks these before sending. Phone: 8 digits (Haiti), with or without 509, or any number starting with + or 00.
const GAP = '[\\s\\(\\)\\.\\-]*'
const PHONE = `${GAP}(5${GAP}0${GAP}9${GAP})?(\\d${GAP}){8}|${GAP}(\\+|00)${GAP}(\\d${GAP}){8,15}`
const PERCENT = '\\s*(100|\\d{1,2}([.,]\\d{1,2})?)\\s*'

function EmployeeForm({ employee, me, onClose }: { employee: Employee | undefined; me: Me; onClose: () => void }) {
  const [form, setForm] = useState({
    fullName: employee?.fullName ?? '',
    role: employee?.role ?? ('seller' as Role),
    email: employee?.email ?? '',
    phone: employee?.phone ?? '',
    commission: String(employee?.commissionRate ?? 0).replace('.', ','),
    password: '',
    pin: '',
    storeIds: employee?.storeIds ?? [me.store.id],
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const [dialog, setDialog] = useState<'pin' | 'password' | 'deactivate' | null>(null)
  const closeDialog = () => setDialog(null)
  const save = useSaveEmployee(employee?.id)
  const activate = useSetActive(employee?.id ?? 0)

  const own = employee?.id === me.id
  const editable = employee?.editable ?? true
  // The API has the last word; this only avoids offering what it would refuse.
  const roles: Role[] = own || !editable ? [form.role] : me.role === 'owner' ? ['seller', 'manager'] : ['seller']
  const chooseStores = me.stores.length > 1 && form.role !== 'owner'
  const firstAccess = form.role !== 'seller' && !employee?.hasPassword

  const done = (message: string) => {
    toast(message)
    onClose()
  }
  const submit = () =>
    !save.isPending &&
    save.mutate(
      {
        fullName: form.fullName.trim(),
        role: form.role,
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        commissionRate: (parseDecimal(form.commission, 2) ?? 0) / 100,
        password: firstAccess ? form.password : null,
        ...(chooseStores && { storeIds: me.stores.map((s) => s.id).filter((id) => form.storeIds.includes(id)) }),
        ...(employee ? {} : { pin: form.pin || null }),
      },
      { onSuccess: () => done(employee ? 'Fiche enregistrée' : 'Employé créé') },
    )

  const inactive = employee?.status === 'inactive'
  const error = save.error ?? activate.error
  return (
    <Sheet
      title={employee?.fullName ?? 'Nouvel employé'}
      onClose={onClose}
      top={
        <p className="mt-1 text-on-soft">
          {employee ? `${ROLE_LABEL[employee.role]}${inactive ? ', compte désactivé' : ''}` : 'Un vendeur a seulement besoin d’un nom et d’un PIN.'}
        </p>
      }
    >
      <SheetForm
        onSubmit={submit}
        footer={
          editable && (
            <>
              <Button type="submit" variant="main" pending={save.isPending} className="flex-1">
                {employee ? 'Enregistrer' : 'Créer l’employé'}
              </Button>
              {employee && !own && (
                <Button
                  variant={inactive ? 'line' : 'danger-line'}
                  disabled={activate.isPending}
                  onClick={() => (inactive ? activate.mutate(true, { onSuccess: () => done('Compte réactivé') }) : setDialog('deactivate'))}
                >
                  {inactive ? 'Réactiver' : 'Désactiver'}
                </Button>
              )}
            </>
          )
        }
      >
        {error && <Alert>{error.message}</Alert>}
        {!editable && <p className="text-muted">Seul un responsable de rang supérieur peut modifier cette fiche.</p>}
        <fieldset disabled={!editable} className="contents">
          <Field label="Nom complet">
            <input required maxLength={80} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} className={fieldClass} />
          </Field>
          <div className="grid grid-cols-2 gap-5">
            <Field label="Rôle">
              <select value={form.role} onChange={(e) => set({ role: e.target.value as Role })} disabled={roles.length === 1} className={fieldClass}>
                {roles.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABEL[role]}
                  </option>
                ))}
              </select>
            </Field>
            {employee?.commissionRate !== null && (
              <Field label="Commission (%)">
                <input
                  inputMode="decimal"
                  pattern={PERCENT}
                  title="Un pourcentage entre 0 et 100, par exemple 2,5"
                  value={form.commission}
                  onChange={(e) => set({ commission: e.target.value })}
                  className={fieldClass}
                />
              </Field>
            )}
          </div>
          <p className="text-muted">{ROLE_HELP[form.role]}</p>
          {chooseStores && (
            <fieldset className="grid gap-3">
              <legend className="mb-2.5 font-semibold">Travaille à</legend>
              {me.stores.map((s) => (
                <Check
                  key={s.id}
                  label={s.name}
                  checked={form.storeIds.includes(s.id)}
                  onChange={(on) => set({ storeIds: on ? [...form.storeIds, s.id] : form.storeIds.filter((id) => id !== s.id) })}
                />
              ))}
            </fieldset>
          )}
          {employee?.role === 'manager' && form.role === 'seller' && (
            <p className="rounded-[10px] bg-warning-soft px-4 py-3 font-semibold text-warning">
              Son accès au back-office s’arrêtera et son mot de passe sera effacé.
            </p>
          )}
          {editable && firstAccess && (
            <Field label="Mot de passe" hint="8 caractères au minimum.">
              <input {...PASSWORD_INPUT} required value={form.password} onChange={(e) => set({ password: e.target.value })} className={fieldClass} />
            </Field>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="E-mail">
              <input
                type="email"
                pattern=".+@.+\..+"
                title="Une adresse complète, par exemple nom@domaine.com"
                maxLength={120}
                autoComplete="off"
                value={form.email}
                onChange={(e) => set({ email: e.target.value })}
                className={fieldClass}
              />
            </Field>
            <Field label="Téléphone">
              <input
                type="tel"
                pattern={PHONE}
                title="8 chiffres, ou un numéro international qui commence par +"
                maxLength={30}
                autoComplete="off"
                value={form.phone}
                onChange={(e) => set({ phone: e.target.value })}
                className={fieldClass}
              />
            </Field>
          </div>
          {!employee && (
            <Field label="PIN de caisse (4 chiffres)" hint="Vide : à choisir plus tard.">
              <input {...PIN_INPUT} value={form.pin} onChange={(e) => set({ pin: e.target.value })} className={fieldClass} />
            </Field>
          )}
        </fieldset>
        {employee && !inactive && (
          <>
            <hr className="border-border" />
            <Secret
              name="PIN de caisse"
              state={employee.hasPin ? 'Défini, jamais affiché' : 'Aucun : la caisse lui est fermée'}
              action={employee.hasPin ? 'Changer le PIN' : 'Choisir un PIN'}
              onChange={editable || own ? () => setDialog('pin') : undefined}
            />
            {employee.hasPassword && (
              <Secret
                name="Mot de passe"
                state="Défini, jamais affiché"
                action="Changer le mot de passe"
                onChange={editable || own ? () => setDialog('password') : undefined}
              />
            )}
          </>
        )}
      </SheetForm>

      {/* Outside the form: confirming a window must not also save the sheet behind it. */}
      {employee && dialog === 'pin' && <PinDialog employee={employee} onClose={closeDialog} />}
      {employee && dialog === 'password' && <PasswordDialog employee={employee} own={own} onClose={closeDialog} />}
      {employee && dialog === 'deactivate' && <DeactivateDialog employee={employee} onClose={closeDialog} onDone={() => done('Compte désactivé')} />}
    </Sheet>
  )
}

const ROLE_HELP: Record<Role, string> = {
  owner: 'Voit et modifie tout.',
  manager: 'Se connecte ici avec un mot de passe, et vend à la caisse avec son PIN.',
  seller: 'Vend à la caisse avec son PIN, sans accès à cette page.',
}

type SecretProps = { name: string; state: string; action: string; onChange: (() => void) | undefined }

/** A secret is never shown, only replaced. */
function Secret({ name, state, action, onChange }: SecretProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p>
        <strong className="block">{name}</strong>
        {state}
      </p>
      {onChange && <Button onClick={onChange}>{action}</Button>}
    </div>
  )
}
