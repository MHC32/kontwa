import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { useParams } from 'react-router'
import { type Me, ROLE_LABEL, type Role, useMe } from '../auth/session'
import { parseDecimal } from '../lib/format'
import { Button, linkClass } from '../ui/Button'
import { Badge, Card, Field, fieldClass } from '../ui/fields'
import { Alert, Loading } from '../ui/messages'
import { useBack } from '../ui/useBack'
import { DeactivateDialog, PASSWORD_INPUT, PasswordDialog, PIN_INPUT, PinDialog } from './AccessDialogs'
import { type Employee, useEmployee, useSaveEmployee, useSetActive } from './employees'

/** New employee without an id in the address, existing one with it. */
export function EmployeePage() {
  const { id } = useParams()
  const employee = useEmployee(id)
  const me = useMe()
  const back = useBack('/employes')

  return (
    <section>
      <button type="button" onClick={back} className="flex items-center gap-2 text-muted text-sm hover:text-text">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Retour
      </button>
      {me.data && (id === undefined || employee.data) ? (
        <EmployeeForm key={id ?? 'new'} employee={employee.data} me={me.data} onDone={back} />
      ) : employee.error ? (
        <Alert className="mt-6">{employee.error.message}</Alert>
      ) : (
        <Loading className="mt-6">Chargement de la fiche…</Loading>
      )}
    </section>
  )
}

// The browser checks these before sending. Phone: 8 digits (Haiti), with or without 509, or any number starting with + or 00.
const GAP = '[\\s\\(\\)\\.\\-]*'
const PHONE = `${GAP}(5${GAP}0${GAP}9${GAP})?(\\d${GAP}){8}|${GAP}(\\+|00)${GAP}(\\d${GAP}){8,15}`
const PERCENT = '\\s*(100|\\d{1,2}([.,]\\d{1,2})?)\\s*'

function EmployeeForm({ employee, me, onDone }: { employee: Employee | undefined; me: Me; onDone: () => void }) {
  const [form, setForm] = useState({
    fullName: employee?.fullName ?? '',
    role: employee?.role ?? ('seller' as Role),
    email: employee?.email ?? '',
    phone: employee?.phone ?? '',
    commission: String(employee?.commissionRate ?? 0).replace('.', ','),
    password: '',
    pin: '',
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const [dialog, setDialog] = useState<Secret | null>(null)
  const closeDialog = () => setDialog(null)
  const save = useSaveEmployee(employee?.id)

  const own = employee?.id === me.id
  const editable = employee?.editable ?? true
  // The API has the last word; this only avoids offering what it would refuse.
  const roles: Role[] = own || !editable ? [form.role] : me.role === 'owner' ? ['seller', 'manager'] : ['seller']
  const firstAccess = form.role !== 'seller' && !employee?.hasPassword

  const submit = () =>
    save.mutate(
      {
        fullName: form.fullName.trim(),
        role: form.role,
        email: form.email.trim() || null,
        phone: form.phone.trim() || null,
        commissionRate: (parseDecimal(form.commission, 2) ?? 0) / 100,
        password: firstAccess ? form.password : null,
        ...(employee ? {} : { pin: form.pin || null }),
      },
      { onSuccess: onDone },
    )

  return (
    <>
      <header className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <h1 className="flex flex-wrap items-center gap-3 font-semibold text-2xl">
          {employee ? employee.fullName : 'Nouvel employé'}
          {employee?.status === 'inactive' && <Badge tone="muted">Désactivé</Badge>}
        </h1>
        {employee && editable && !own && <ActiveButton employee={employee} />}
      </header>
      {!editable && <p className="mt-3 text-muted text-sm">Seul un responsable de rang supérieur peut modifier cette fiche.</p>}

      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!save.isPending) submit()
        }}
        className="mt-8 grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-2"
      >
        <Card title="Employé" disabled={!editable}>
          <Field label="Nom complet">
            <input required maxLength={80} value={form.fullName} onChange={(e) => set({ fullName: e.target.value })} className={fieldClass} />
          </Field>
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
          {employee?.commissionRate !== null && (
            <Field label="Commission (%)" hint="Part des ventes nettes, affichée dans le rapport de l’employé.">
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
        </Card>

        <Card title="Accès">
          <Field
            label="Rôle"
            hint={
              form.role === 'seller'
                ? 'Utilise la caisse avec son PIN, sans accès au back-office.'
                : 'Se connecte au back-office avec son e-mail ou son téléphone.'
            }
          >
            <select value={form.role} onChange={(e) => set({ role: e.target.value as Role })} disabled={roles.length === 1} className={fieldClass}>
              {roles.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABEL[role]}
                </option>
              ))}
            </select>
          </Field>
          {employee?.role === 'manager' && form.role === 'seller' && (
            <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning">
              Son accès au back-office s’arrêtera et son mot de passe sera effacé.
            </p>
          )}
          {editable && firstAccess && (
            <Field label="Mot de passe" hint="8 caractères au minimum.">
              <input {...PASSWORD_INPUT} required value={form.password} onChange={(e) => set({ password: e.target.value })} className={fieldClass} />
            </Field>
          )}
          {employee ? (
            <Secrets employee={employee} allowed={editable || own} onChange={setDialog} />
          ) : (
            <Field label="PIN de caisse (4 chiffres)" hint="Vide : à choisir plus tard.">
              <input {...PIN_INPUT} value={form.pin} onChange={(e) => set({ pin: e.target.value })} className={fieldClass} />
            </Field>
          )}
        </Card>

        {editable && (
          <div className="lg:col-span-2">
            {save.isError && <Alert className="mb-4">{save.error.message}</Alert>}
            <Button type="submit" pending={save.isPending} variant="main">
              {employee ? 'Enregistrer' : 'Créer l’employé'}
            </Button>
          </div>
        )}
      </form>

      {/* Outside the form: confirming a window must not also save the page behind it. */}
      {employee && dialog === 'pin' && <PinDialog employee={employee} onClose={closeDialog} />}
      {employee && dialog === 'password' && <PasswordDialog employee={employee} own={own} onClose={closeDialog} />}
    </>
  )
}

type Secret = 'pin' | 'password'
type SecretsProps = { employee: Employee; allowed: boolean; onChange: (secret: Secret) => void }

/** A secret is never shown, only replaced. */
function Secrets({ employee, allowed, onChange }: SecretsProps) {
  return (
    <>
      <div className="flex items-center justify-between gap-4 text-sm">
        <p>
          <span className="font-medium">PIN de caisse</span>
          <span className="block text-muted">
            {employee.hasPin ? 'Défini' : employee.status === 'inactive' ? 'Aucun : réactivez d’abord le compte' : 'Aucun : caisse inaccessible'}
          </span>
        </p>
        {allowed && employee.status === 'active' && (
          <button type="button" onClick={() => onChange('pin')} className={linkClass}>
            {employee.hasPin ? 'Changer le PIN' : 'Choisir un PIN'}
          </button>
        )}
      </div>
      {employee.role !== 'seller' && (
        <div className="flex items-center justify-between gap-4 text-sm">
          <p>
            <span className="font-medium">Mot de passe</span>
            <span className="block text-muted">Défini</span>
          </p>
          {allowed && (
            <button type="button" onClick={() => onChange('password')} className={linkClass}>
              Changer le mot de passe
            </button>
          )}
        </div>
      )}
    </>
  )
}

function ActiveButton({ employee }: { employee: Employee }) {
  const [confirming, setConfirming] = useState(false)
  const activate = useSetActive(employee.id)
  const active = employee.status === 'active'
  return (
    <div className="text-right">
      <Button
        onClick={() => (active ? setConfirming(true) : activate.mutate(true))}
        disabled={activate.isPending}
        variant={active ? 'danger-line' : 'line'}
      >
        {active ? 'Désactiver' : 'Réactiver'}
      </Button>
      {activate.isError && (
        <p role="alert" className="mt-2 text-danger text-sm">
          {activate.error.message}
        </p>
      )}
      {confirming && <DeactivateDialog employee={employee} onClose={() => setConfirming(false)} />}
    </div>
  )
}
