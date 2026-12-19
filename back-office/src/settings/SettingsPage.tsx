import { Plus } from 'lucide-react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { type Store, useMe } from '../auth/session'
import { formatAmount, roundCash } from '../lib/format'
import { useImageDraft } from '../lib/image'
import { toast } from '../lib/toast'
import { Receipt, ReceiptLine, ReceiptPrinter, ReceiptRule } from '../receipt/Receipt'
import { AppearancePicker } from '../ui/AppearancePicker'
import { Button, linkClass } from '../ui/Button'
import { Field, fieldClass, Switch } from '../ui/fields'
import { ImagePicker } from '../ui/ImagePicker'
import { Alert, Loading } from '../ui/messages'
import { PageHeader } from '../ui/PageHeader'
import { StoreLogo } from '../ui/pictures'
import { WithReceipt } from '../ui/WithReceipt'
import { CardRuleForm } from './CardRuleForm'
import { CardRulesForm } from './CardRulesForm'
import { Discounts, ShiftRule } from './Discounts'
import { MethodDialog, NewMethodDialog, RULES } from './MethodDialogs'
import { type StoreMethod, useReceipt, useSaveReceipt, useSaveStore, useStoreMethods, useUpdateMethod } from './settings'

const KIND_LABEL: Record<StoreMethod['kind'], string> = {
  cash: 'Espèces',
  card: 'Carte bancaire',
  mobile: 'Paiement mobile',
  store_card: 'Carte rechargeable du magasin',
  other: 'Autre',
}

export function SettingsPage() {
  const me = useMe()
  const receipt = useReceipt()
  if (me.data && receipt.data) return <Settings store={me.data.store} savedFooter={receipt.data.footer} />
  return (
    <>
      <PageHeader title="Réglages" />
      {receipt.error ? <Alert className="mt-8">{receipt.error.message}</Alert> : <Loading className="mt-8">Chargement des réglages…</Loading>}
    </>
  )
}

/** The drafts live here, above the forms, because the receipt beside them shows what is being typed. */
function Settings({ store, savedFooter }: { store: Store; savedFooter: string }) {
  const [name, setName] = useState(store.name)
  const [address, setAddress] = useState(store.address ?? '')
  const [footer, setFooter] = useState(savedFooter)
  const logo = useImageDraft(store.logoId)
  const methods = useStoreMethods()
  const saveStore = useSaveStore()
  const saveReceipt = useSaveReceipt()
  const storeChanged = name.trim() !== store.name || address.trim() !== (store.address ?? '') || logo.change !== undefined

  const submitStore = (event: FormEvent) => {
    event.preventDefault()
    if (saveStore.isPending) return
    saveStore.mutate(
      { name: name.trim(), address: address.trim(), logo: logo.change },
      {
        onSuccess: () => {
          logo.setChange(undefined) // from now on it is the saved one
          toast('Magasin enregistré')
        },
      },
    )
  }
  const submitFooter = (event: FormEvent) => {
    event.preventDefault()
    if (!saveReceipt.isPending) saveReceipt.mutate(footer.trim(), { onSuccess: () => toast('Message enregistré') })
  }

  return (
    <WithReceipt
      label="Aperçu du reçu"
      narrow="last"
      header={<PageHeader title="Réglages">Ce que vos clients voient, et comment ils paient.</PageHeader>}
      receipt={
        <>
          <ReceiptPrinter>
            <Preview
              name={name}
              address={address}
              logo={logo.src}
              footer={footer}
              cash={methods.data?.paymentMethods.find((m) => m.kind === 'cash')}
            />
          </ReceiptPrinter>
          <p className="px-4 text-center text-[15px] text-muted">Aperçu : il change pendant que vous écrivez.</p>
        </>
      }
    >
      <Setting title="Mon magasin" help="Sur le menu, la connexion et tous les reçus.">
        <form onSubmit={submitStore} className="grid gap-5">
          <ImagePicker
            picture={<StoreLogo name={name || store.name} src={logo.src} size="big" />}
            chosen={logo.src !== null}
            label="Choisir un logo"
            remove="Retirer le logo"
            without="Sans logo, vos initiales le remplacent."
            onChange={logo.setChange}
          />
          <Field label="Nom du magasin">
            <input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass} />
          </Field>
          <Field label="Adresse">
            <input maxLength={80} value={address} onChange={(e) => setAddress(e.target.value)} className={fieldClass} />
          </Field>
          {saveStore.isError && <Alert>{saveStore.error.message}</Alert>}
          <Button type="submit" variant="main" pending={saveStore.isPending} disabled={!storeChanged || !name.trim()} className="justify-self-start">
            Enregistrer
          </Button>
        </form>
      </Setting>

      <Setting title="Apparence" help="Pour vous seulement, sur cet appareil.">
        <AppearancePicker />
      </Setting>

      <Setting title="Moyens de paiement" help="Les boutons que le vendeur voit à la caisse.">
        <PaymentMethods methods={methods.data?.paymentMethods} error={methods.error} />
      </Setting>

      <Setting title="Remises" help="Celles que la caisse peut donner, dans tous vos magasins.">
        <Discounts />
      </Setting>

      <Setting title="Tiroir-caisse" help="Compter l’argent au début et à la fin.">
        <ShiftRule />
      </Setting>

      <Setting title="Gagner une carte" help="À qui vous donnez une carte du magasin.">
        <CardRuleForm />
      </Setting>

      <Setting title="Cartes des clients" help="Leur style, et quand le client doit taper son PIN.">
        <CardRulesForm />
      </Setting>

      <Setting title="Bas du reçu" help="Un merci, vos horaires ou une promotion.">
        <form onSubmit={submitFooter} className="grid gap-5">
          <Field label="Message" hint={`${footer.length} / 200 caractères`}>
            <textarea
              rows={3}
              maxLength={200}
              value={footer}
              onChange={(e) => setFooter(e.target.value)}
              className={`${fieldClass} resize-y leading-snug`}
            />
          </Field>
          {saveReceipt.isError && <Alert>{saveReceipt.error.message}</Alert>}
          <Button
            type="submit"
            variant="main"
            pending={saveReceipt.isPending}
            disabled={footer.trim() === savedFooter}
            className="justify-self-start"
          >
            Enregistrer
          </Button>
        </form>
      </Setting>
    </WithReceipt>
  )
}

function Setting({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="grid gap-x-9 gap-y-5 border-border border-b py-8 last:border-0 md:grid-cols-[210px_minmax(0,1fr)]">
      <header>
        <h2 id={id} className="text-[1.35rem]">
          {title}
        </h2>
        <p className="mt-1.5 text-[15px] text-muted">{help}</p>
      </header>
      <div className="min-w-0">{children}</div>
    </section>
  )
}

const TOTAL = 53_880

type PreviewProps = { name: string; address: string; logo: string | null; footer: string; cash: StoreMethod | undefined }

/** A made-up sale whose total needs rounding, so the cash setting shows too. */
function Preview({ name, address, logo, footer, cash }: PreviewProps) {
  const step = cash?.roundingStepCents ?? null
  const due = cash ? roundCash(TOTAL, step, cash.roundingRule) : TOTAL
  return (
    <Receipt store={name} logo={logo} detail={address}>
      <ReceiptRule />
      <dl>
        <ReceiptLine label="1 × Huile 1 L" value="450,00" />
        <ReceiptLine label="Riz en vrac" value="88,80" />
      </dl>
      <p className="text-[.84em] text-paper-muted">0,740 kg × 120,00</p>
      <ReceiptRule />
      <dl>
        <ReceiptLine label="Total" value={formatAmount(TOTAL)} />
        {step !== null && (
          <ReceiptLine label={`Arrondi à ${step / 100} HTG`} value={`${due < TOTAL ? '−' : '+'}${formatAmount(Math.abs(due - TOTAL))}`} />
        )}
        <ReceiptLine label="À payer" value={formatAmount(due)} kind="due" />
      </dl>
      <ReceiptRule />
      <p className="whitespace-pre-line break-words text-center">{footer}</p>
    </Receipt>
  )
}

function PaymentMethods({ methods, error }: { methods: StoreMethod[] | undefined; error: Error | null }) {
  const [open, setOpen] = useState<StoreMethod | 'new' | null>(null)
  const close = () => setOpen(null)
  if (!methods) return error ? <Alert>{error.message}</Alert> : <Loading>Chargement…</Loading>
  return (
    <>
      <ul className="mb-5">
        {methods.map((m) => (
          <Method key={m.id} method={m} onEdit={() => setOpen(m)} />
        ))}
      </ul>
      <Button onClick={() => setOpen('new')}>
        <Plus className="size-5" aria-hidden="true" />
        Ajouter un moyen
      </Button>
      {open === 'new' && <NewMethodDialog onClose={close} />}
      {open && open !== 'new' && <MethodDialog method={open} onClose={close} />}
    </>
  )
}

function Method({ method: m, onEdit }: { method: StoreMethod; onEdit: () => void }) {
  const update = useUpdateMethod(m.id)
  const { name, roundingStepCents, roundingRule } = m
  const toggle = (active: boolean) =>
    update.mutate(
      { name, active, roundingStepCents, roundingRule },
      { onSuccess: () => toast(active ? `${name} est proposé à la caisse` : `${name} n’est plus proposé à la caisse`) },
    )
  return (
    <li className="border-border border-b py-3.5 first:pt-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-5 md:grid-cols-[minmax(0,1fr)_auto_7.2rem]">
        <p>
          <strong>{name}</strong>
          <span className="block text-muted">
            {m.kind !== 'cash'
              ? KIND_LABEL[m.kind]
              : roundingStepCents
                ? `Arrondi à ${roundingStepCents / 100} HTG, ${RULES[roundingRule].toLowerCase()}`
                : 'Sans arrondi'}
          </span>
        </p>
        <button type="button" onClick={onEdit} aria-label={`Modifier ${name}`} className={linkClass}>
          Modifier
        </button>
        {m.kind === 'cash' ? (
          <span className="text-right text-muted text-sm">Toujours ouvert</span>
        ) : (
          <Switch
            label={`${name} à la caisse`}
            checked={update.isPending ? update.variables.active : m.active}
            disabled={update.isPending}
            onChange={toggle}
          />
        )}
      </div>
      {update.isError && <Alert className="mt-3">{update.error.message}</Alert>}
    </li>
  )
}
