import { Plus } from 'lucide-react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import { type Store, useMe } from '../auth/session'
import { roundCash, taxCents } from '../lib/format'
import { useImageDraft } from '../lib/image'
import { toast } from '../lib/toast'
import { PaperReceipt } from '../receipt/PaperReceipt'
import { type PaperTexts, readPaper } from '../receipt/paper'
import { ReceiptPrinter } from '../receipt/Receipt'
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
import { Devices } from './Devices'
import { Discounts, ShiftRule } from './Discounts'
import { MethodDialog, NewMethodDialog, RULES } from './MethodDialogs'
import { MonCashAccount } from './MonCashAccount'
import { PointsForm } from './PointsForm'
import { RestaurantSettings } from './RestaurantSettings'
import { type StoreMethod, type Tax, useReceipt, useSaveReceipt, useSaveStore, useStoreMethods, useTaxes, useUpdateMethod } from './settings'
import { Taxes } from './Taxes'
import { TeamRights } from './TeamRights'

const KIND_LABEL: Record<StoreMethod['kind'], string> = {
  cash: 'Espèces',
  card: 'Carte bancaire',
  mobile: 'Paiement mobile',
  store_card: 'Carte rechargeable du magasin',
  points: 'Points des clients',
  other: 'Autre',
}

export function SettingsPage() {
  const me = useMe()
  const receipt = useReceipt()
  if (me.data && receipt.data) return <Settings store={me.data.store} saved={receipt.data} owner={me.data.role === 'owner'} />
  return (
    <>
      <PageHeader title="Réglages" />
      {receipt.error ? <Alert className="mt-8">{receipt.error.message}</Alert> : <Loading className="mt-8">Chargement des réglages…</Loading>}
    </>
  )
}

/** The drafts live here, above the forms, because the receipt beside them shows what is being typed. */
function Settings({ store, saved, owner }: { store: Store; saved: PaperTexts; owner: boolean }) {
  const [name, setName] = useState(store.name)
  const [address, setAddress] = useState(store.address ?? '')
  const [phone, setPhone] = useState(store.phone ?? '')
  const [draft, setDraft] = useState({ header: saved.header, footer: saved.footer, language: saved.language, taxNumber: saved.taxNumber ?? '' })
  const write = (change: Partial<typeof draft>) => setDraft({ ...draft, ...change })
  const logo = useImageDraft(store.logoId)
  const methods = useStoreMethods()
  const taxes = useTaxes()
  const saveStore = useSaveStore()
  const saveReceipt = useSaveReceipt()
  const storeChanged =
    name.trim() !== store.name || address.trim() !== (store.address ?? '') || phone.trim() !== (store.phone ?? '') || logo.change !== undefined

  const submitStore = (event: FormEvent) => {
    event.preventDefault()
    if (saveStore.isPending) return
    saveStore.mutate(
      { name: name.trim(), address: address.trim(), phone: phone.trim(), logo: logo.change },
      {
        onSuccess: () => {
          logo.setChange(undefined) // from now on it is the saved one
          toast('Magasin enregistré')
        },
      },
    )
  }
  const texts = { ...draft, header: draft.header.trim(), footer: draft.footer.trim(), taxNumber: draft.taxNumber.trim() || null }
  const textsChanged = (Object.keys(texts) as Array<keyof typeof texts>).some((key) => texts[key] !== saved[key])
  const submitTexts = (event: FormEvent) => {
    event.preventDefault()
    if (!saveReceipt.isPending) saveReceipt.mutate(texts, { onSuccess: () => toast('Reçu enregistré') })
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
              logo={logo.src}
              texts={{ ...texts, address, phone }}
              tax={taxes.data?.taxes[0]}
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
          <Field label="Téléphone">
            <input type="tel" maxLength={25} value={phone} onChange={(e) => setPhone(e.target.value)} className={fieldClass} />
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

      {owner && (
        <Setting
          title="Mon compte MonCash"
          help="L’argent payé par MonCash arrive sur votre compte marchand, jamais chez Kontwa. Seul le propriétaire voit ce réglage."
        >
          <MonCashAccount />
        </Setting>
      )}

      <Setting title="Taxes" help="Ce que la loi vous demande de prendre au client.">
        <Taxes />
      </Setting>

      <Setting title="Restaurant" help="Tables, commandes en cuisine, à emporter et livraison.">
        <RestaurantSettings />
      </Setting>

      <Setting title="Remises" help="Celles que le vendeur peut donner à la caisse.">
        <Discounts />
      </Setting>

      <Setting title="Caisses installées" help="Les téléphones et tablettes qui vendent pour ce magasin.">
        <Devices />
      </Setting>

      <Setting title="Droits de l’équipe" help="Ce que chacun peut faire seul. Le propriétaire peut toujours tout faire.">
        <TeamRights />
      </Setting>

      <Setting title="Tiroir-caisse" help="Compter l’argent au début et à la fin.">
        <ShiftRule />
      </Setting>

      <Setting title="Points des clients" help="Un client choisi à la caisse gagne des points. Un point vaut 1 HTG dans tous vos magasins.">
        <PointsForm />
      </Setting>

      <Setting title="Gagner une carte" help="À qui vous donnez une carte du magasin.">
        <CardRuleForm />
      </Setting>

      <Setting title="Cartes des clients" help="Leur style, et quand le client doit taper son PIN.">
        <CardRulesForm />
      </Setting>

      <Setting title="Reçu" help="Les mots imprimés autour de la vente.">
        <form onSubmit={submitTexts} className="grid gap-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Langue du reçu">
              <select value={draft.language} onChange={(e) => write({ language: e.target.value === 'ht' ? 'ht' : 'fr' })} className={fieldClass}>
                <option value="fr">Français</option>
                <option value="ht">Kreyòl</option>
              </select>
            </Field>
            <Field label="NIF" hint="Laissez vide pour ne pas l’imprimer.">
              <input maxLength={30} value={draft.taxNumber} onChange={(e) => write({ taxNumber: e.target.value })} className={fieldClass} />
            </Field>
          </div>
          <Field label="Message en haut" hint={`${draft.header.length} / 200 caractères`}>
            <textarea
              rows={2}
              maxLength={200}
              value={draft.header}
              onChange={(e) => write({ header: e.target.value })}
              className={`${fieldClass} resize-y leading-snug`}
            />
          </Field>
          <Field label="Message en bas" hint={`Un merci, vos horaires ou une promotion. ${draft.footer.length} / 200 caractères`}>
            <textarea
              rows={3}
              maxLength={200}
              value={draft.footer}
              onChange={(e) => write({ footer: e.target.value })}
              className={`${fieldClass} resize-y leading-snug`}
            />
          </Field>
          {saveReceipt.isError && <Alert>{saveReceipt.error.message}</Alert>}
          <Button type="submit" variant="main" pending={saveReceipt.isPending} disabled={!textsChanged} className="justify-self-start">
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

const GOODS = 53_880

type PreviewProps = { name: string; logo: string | null; texts: PaperTexts; tax: Tax | undefined; cash: StoreMethod | undefined }

/** A made-up sale, printed by the same code as the real ones. Its total needs rounding, so the cash setting shows too. */
function Preview({ name, logo, texts, tax, cash }: PreviewProps) {
  const cents = tax ? taxCents(GOODS, tax.rate, tax.included ? tax.rate : 0) : 0
  const totalCents = GOODS + (tax && !tax.included ? cents : 0)
  const due = cash ? roundCash(totalCents, cash.roundingStepCents, cash.roundingRule) : totalCents
  const line = { options: [], discountCents: 0 }
  const paper = readPaper(
    {
      code: 'KT-EXEMPLE',
      createdAt: '2026-01-15T15:30:00Z',
      totalCents,
      roundingCents: due - totalCents,
      discounts: [],
      note: null,
      customer: null,
      taxes: tax ? [{ ...tax, cents }] : [],
      items: [
        { ...line, lineId: 1, name: 'Huile 1 L', quantity: 1, soldBy: 'unit', unitPriceCents: 45_000, lineTotalCents: 45_000 },
        { ...line, lineId: 2, name: 'Riz en vrac', quantity: 0.74, soldBy: 'weight', unitPriceCents: 12_000, lineTotalCents: 8_880 },
      ],
      payments: [{ name: cash?.name ?? 'Espèces', amountCents: due, tenderedCents: null }],
    },
    { texts, servedBy: 'Vous' },
  )
  return <PaperReceipt store={name} logo={logo} paper={paper} />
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
