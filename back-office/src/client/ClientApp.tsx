import { useMutation } from '@tanstack/react-query'
import { Gift, House, List, Plus, QrCode, Share, SquarePlus, User, WifiOff } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { renderSVG } from 'uqr'
import { POINT_CENTS } from '../../../shared/basket'
import { type DesignId, designOf } from '../cards/designs'
import { formatDateTime, formatHtg, formatWhole, plural } from '../lib/format'
import { imageUrl } from '../lib/image'
import { MODES, type Mode, PALETTES, type Palette, setLook, useLook } from '../lib/look'
import { Button } from '../ui/Button'
import { Switch } from '../ui/fields'
import { Modal } from '../ui/Modal'
import { Alert, Loading } from '../ui/messages'
import { StoreLogo } from '../ui/pictures'
import { Segmented } from '../ui/Segmented'
import { payCode, shortCode, WINDOW_SECONDS, windowAt } from './pay-code'
import { leave, link, type MyShop, useMe, usePhone, usePurchases } from './phone'

type Tab = 'cards' | 'pay' | 'history' | 'me'
const TABS: Array<{ id: Tab; label: string; icon: typeof House }> = [
  { id: 'cards', label: 'Cartes', icon: House },
  { id: 'pay', label: 'Payer', icon: QrCode },
  { id: 'history', label: 'Achats', icon: List },
  { id: 'me', label: 'Moi', icon: User },
]
const pwen = (points: number) => `${formatWhole(points * 100)} pwen`
/** In a shop that took some back, the count can be under zero: nothing to spend there. */
const spendable = (shops: MyShop[]) => shops.reduce((sum, s) => sum + Math.max(0, s.points), 0)

/** The code the shop's QR code carries: /client/?code=ABCD2345. Read once, then taken out of the address. */
const codeInAddress = () => new URLSearchParams(location.search).get('code') ?? ''

/** The customer's space on the web, for an iPhone or a phone without the app: points, purchases, and the phone as a QR code. */
export function ClientApp() {
  const phone = usePhone()
  const [code] = useState(codeInAddress)
  const [adding, setAdding] = useState(code !== '')
  const [tab, setTab] = useState<Tab>('cards')
  if (!phone || adding) {
    return (
      <LinkScreen
        code={code}
        added={!!phone}
        onDone={() => {
          history.replaceState(null, '', location.pathname) // a code works once: the address must not keep it
          setAdding(false)
          setTab('cards')
        }}
        onCancel={phone ? () => setAdding(false) : undefined}
      />
    )
  }
  return (
    <Screen>
      {tab === 'cards' && <Cards go={setTab} />}
      {tab === 'pay' && <Pay />}
      {tab === 'history' && <History />}
      {tab === 'me' && <Me onAdd={() => setAdding(true)} />}
      <nav
        aria-label="Espace client"
        className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] mx-auto flex max-w-md gap-1 rounded-[26px] bg-slot p-2 shadow-[0_18px_30px_-18px_#1a1c38]"
      >
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => setTab(id)}
            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-[19px] font-bold text-[#c9cff5] aria-[current=page]:bg-wall aria-[current=page]:text-on-wall"
          >
            <Icon className="size-5" aria-hidden="true" />
            {tab === id && <span aria-hidden="true">{label}</span>}
          </button>
        ))}
      </nav>
      <InstallSheet />
    </Screen>
  )
}

const Screen = ({ children }: { children: ReactNode }) => (
  <main className="mx-auto min-h-dvh max-w-md px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-32 text-text">{children}</main>
)

type LinkProps = { code: string; added: boolean; onDone: () => void; onCancel: (() => void) | undefined }

function LinkScreen({ code: given, added, onDone, onCancel }: LinkProps) {
  const [code, setCode] = useState(given)
  const send = useMutation({ mutationFn: link, onSuccess: onDone })
  return (
    <Screen>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (code.trim() && !send.isPending) send.mutate(code)
        }}
        className="flex flex-col gap-5"
      >
        <h1 className="mt-4 font-display text-[2.35rem] leading-[1.05] tracking-tight">
          {added ? 'Ajouter un magasin' : 'Votre carte, même quand elle reste à la maison.'}
        </h1>
        <p className="text-lg text-muted">
          {given
            ? 'Vos points, vos achats, et payer en montrant votre téléphone.'
            : 'Demandez au magasin de lier votre téléphone. Il vous montre un code : scannez-le avec l’appareil photo, ou tapez-le ici.'}
        </p>
        {!added && <img src={designOf('soley').art} alt="" className="mx-auto w-4/5 -rotate-6 rounded-[18px] bg-[#ffcb47] shadow-xl" />}
        <label className="flex flex-col gap-2 font-semibold text-muted">
          Code du magasin
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={20}
            autoCapitalize="characters"
            autoComplete="one-time-code"
            spellCheck={false}
            placeholder="ABCD 2345"
            className="h-16 rounded-[18px] border-2 border-border bg-surface text-center font-bold font-mono text-[1.6rem] text-text uppercase tracking-[.25em] focus:border-strong focus:outline-none"
          />
        </label>
        <p className="text-muted">Un code sert une fois, pendant quinze minutes.</p>
        {send.error && <Alert>{send.error.message}</Alert>}
        <Button type="submit" variant="main" pending={send.isPending} disabled={!code.trim()} className="h-14 text-lg">
          {added ? 'Ajouter ce magasin' : 'Ouvrir mon espace'}
        </Button>
        {onCancel && (
          <Button onClick={onCancel} className="h-14">
            Retour
          </Button>
        )}
      </form>
    </Screen>
  )
}

/** Safari puts nothing on the home screen by itself: the page shows the three gestures, once. */
function InstallSheet() {
  // navigator.standalone exists only on iOS: false in Safari, true once opened from the home screen.
  const inSafari = (navigator as { standalone?: boolean }).standalone === false
  const [later, setLater] = useState(() => localStorage.getItem('kontwa-install-later') === '1')
  if (!inSafari || later) return null
  const close = () => {
    localStorage.setItem('kontwa-install-later', '1')
    setLater(true)
  }
  const steps: Array<[typeof Share, string, string]> = [
    [Share, 'Touchez Partager', 'Le bouton en bas de Safari'],
    [SquarePlus, 'Sur l’écran d’accueil', 'Descendez un peu dans la liste'],
    [Plus, 'Ajouter', 'L’icône Kontwa apparaît à côté des autres'],
  ]
  return (
    <div role="dialog" aria-labelledby="install-title" className="fixed inset-0 z-10 flex items-end bg-[#1a1c33a6] p-3">
      <div className="mx-auto w-full max-w-md rounded-[28px] bg-surface p-6">
        <h2 id="install-title" className="font-display text-2xl">
          Gardez Kontwa sur votre écran d’accueil
        </h2>
        <p className="mt-2 text-muted">Elle s’ouvrira comme une app, sans chercher le lien.</p>
        <ol className="mt-4 flex flex-col gap-2">
          {steps.map(([Icon, title, hint]) => (
            <li key={title} className="flex items-center gap-3 rounded-[16px] bg-bg p-3">
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span>
                <b className="block">{title}</b>
                <span className="text-muted text-sm">{hint}</span>
              </span>
            </li>
          ))}
        </ol>
        <button type="button" onClick={close} className="mt-4 font-bold text-strong">
          Plus tard
        </button>
      </div>
    </div>
  )
}

function Cards({ go }: { go: (tab: Tab) => void }) {
  const me = useMe()
  const shops = me.data?.shops
  if (!shops) return me.error ? <Alert>{me.error.message}</Alert> : <Loading>Chargement de vos cartes…</Loading>
  return (
    <>
      <header className="flex items-center gap-3">
        <Initial name={shops[0]?.fullName ?? ''} />
        <div>
          <h1 className="font-display text-xl">Bonjour, {shops[0]?.fullName.split(' ')[0]}</h1>
          <p className="text-muted text-sm">{plural(shops.length, 'magasin')}</p>
        </div>
      </header>
      <p className="mt-6 flex justify-between text-muted">
        Tous mes points <b className="text-text">{pwen(spendable(shops))}</b>
      </p>
      <ul className="-mx-5 mt-3 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2">
        {shops.map((s) => (
          <li key={s.customerId} className="w-[85%] shrink-0 snap-center">
            <Pass shop={s} />
          </li>
        ))}
      </ul>
      <div className="mt-5 flex gap-3 *:h-14 *:flex-1">
        <Button variant="main" onClick={() => go('pay')}>
          <QrCode className="size-5" aria-hidden="true" /> Payer ici
        </Button>
        <Button onClick={() => go('history')}>
          <List className="size-5" aria-hidden="true" /> Achats
        </Button>
      </div>
    </>
  )
}

/** One shop's card: the design the customer chose there, and what their points are worth. */
function Pass({ shop: s }: { shop: MyShop }) {
  const design = designOf(s.design as DesignId)
  const points = Math.max(0, s.points)
  return (
    <article className="rounded-[26px] bg-surface p-3 shadow-[0_16px_28px_-22px_#1a1c38]">
      <img src={design.art} alt="" style={{ backgroundColor: design.background }} className="aspect-[1.586] w-full rounded-[18px]" />
      <div className="px-2 pt-3 pb-1">
        <h2 className="font-bold">{s.businessName}</h2>
        <p className="mt-1 font-display text-[2.6rem] leading-none">
          {formatWhole(points * 100)} <span className="font-normal text-base text-muted">pwen</span>
        </p>
        <p
          style={{ backgroundColor: design.background, color: design.ink }}
          className="mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1 font-semibold text-sm"
        >
          <Gift className="size-4" aria-hidden="true" />
          {formatWhole(points * POINT_CENTS)} HTG à dépenser ici
        </p>
      </div>
    </article>
  )
}

const RING = 2 * Math.PI * 20

/** The phone as a card, shown as a QR code. Worked out here every thirty seconds: no network needed. */
function Pay() {
  const phone = usePhone()!
  const shops = useMe().data?.shops
  const [usePoints, setUsePoints] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const time = now + phone.lag
  const code = payCode(phone, windowAt(time), usePoints)
  const left = WINDOW_SECONDS - (Math.floor(time / 1000) % WINDOW_SECONDS)
  // In one shop only, and which one is not known before the till reads the code.
  const most = Math.max(0, ...(shops ?? []).map((s) => s.points))
  return (
    <>
      <h1 className="font-display text-2xl">Payer</h1>
      <p className="text-muted">Montrez ce code au vendeur</p>
      <section className="mt-5 rounded-[28px] bg-white p-6 text-center text-[#1a1c38]">
        {/* White in dark mode too: some scanners do not read a light code on a dark page. */}
        <img
          src={`data:image/svg+xml,${encodeURIComponent(renderSVG(code, { ecc: 'M', border: 1 }))}`}
          alt="Code à montrer au vendeur"
          className="mx-auto size-60"
        />
        <p className="mt-3 font-bold font-mono text-3xl tracking-[.2em]" data-testid="short-code">
          {shortCode(code).replace(' · ', ' ')}
        </p>
        <div className="mt-5 flex items-center gap-4 border-[#d9dcef] border-t-2 border-dashed pt-5 text-left">
          <svg viewBox="0 0 48 48" className="size-12 shrink-0" aria-hidden="true">
            <circle cx="24" cy="24" r="20" fill="none" stroke="#e4e6f5" strokeWidth="4" />
            <circle
              cx="24"
              cy="24"
              r="20"
              fill="none"
              stroke="#3d4a9e"
              strokeWidth="4"
              strokeLinecap="round"
              strokeDasharray={RING}
              strokeDashoffset={RING * (1 - left / WINDOW_SECONDS)}
              transform="rotate(-90 24 24)"
            />
            <text x="24" y="29" textAnchor="middle" fill="currentColor" fontSize="14" fontWeight="700">
              {left}
            </text>
          </svg>
          <p className="text-sm">Un nouveau code dans quelques secondes : une photo de celui-ci ne servira à personne.</p>
        </div>
      </section>
      <div className="mt-4 flex items-center gap-3 rounded-[20px] bg-surface p-4">
        <Gift className="size-5 shrink-0" aria-hidden="true" />
        <span className="flex-1">
          <b className="block">Utiliser mes points</b>
          <span className="text-muted text-sm">
            {most > 0 ? `Jusqu’à ${formatWhole(most * POINT_CENTS)} HTG sur cet achat` : 'Pas encore de points à dépenser'}
          </span>
        </span>
        <Switch label="Utiliser mes points" checked={usePoints} onChange={setUsePoints} />
      </div>
      <p className="mt-4 flex items-center justify-center gap-2 text-muted text-sm">
        <WifiOff className="size-4" aria-hidden="true" /> Marche aussi sans réseau
      </p>
    </>
  )
}

function History() {
  const list = usePurchases()
  const pages = list.data?.pages
  if (!pages) return list.error ? <Alert>{list.error.message}</Alert> : <Loading>Chargement de vos achats…</Loading>
  const month = pages[0]!.month
  const purchases = pages.flatMap((p) => p.purchases)
  return (
    <>
      <h1 className="font-display text-2xl">Mes achats</h1>
      <div className="mt-4 flex justify-between rounded-[22px] bg-tint p-4 text-on-tint">
        <p>
          Ce mois-ci <b className="block font-display text-2xl">{formatWhole(month.totalCents)} HTG</b>
        </p>
        <p className="text-right">
          Points gagnés <b className="block font-display text-2xl">{month.pointsEarned > 0 ? `+${month.pointsEarned}` : month.pointsEarned}</b>
        </p>
      </div>
      {purchases.length === 0 && (
        <p className="mt-6 text-muted">Aucun achat pour l’instant : ils apparaissent ici dès que la caisse vous reconnaît.</p>
      )}
      <ul className="mt-4 flex flex-col gap-2">
        {purchases.map((p) => (
          <li key={p.id} className="flex items-center gap-3 rounded-[18px] bg-surface p-3">
            <StoreLogo name={p.storeName} src={imageUrl(p.logoId)} size="small" />
            <span className="min-w-0 flex-1">
              <b className="block truncate">{p.storeName}</b>
              <span className="text-muted text-sm">{formatDateTime(p.createdAt)}</span>
            </span>
            <span className="text-right">
              <b className="block tabular-nums">{p.kind === 'refund' ? `−${formatHtg(p.totalCents)}` : formatHtg(p.totalCents)}</b>
              {p.points !== 0 && (
                <span className={`font-bold text-sm ${p.points > 0 ? 'text-success' : 'text-on-tint'}`}>
                  {p.points > 0 ? '+' : ''}
                  {p.points} pwen
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {list.hasNextPage && (
        <Button onClick={() => list.fetchNextPage()} pending={list.isFetchingNextPage} className="mt-4 w-full">
          Plus d’achats
        </Button>
      )}
    </>
  )
}

/** What this phone knows, and how to make it forget. No password: a new shop is a new code, a lost phone is cut by the shop. */
function Me({ onAdd }: { onAdd: () => void }) {
  const shops = useMe().data?.shops
  const [asked, setAsked] = useState(false)
  const out = useMutation({ mutationFn: leave })
  const name = shops?.[0]?.fullName ?? ''
  return (
    <>
      <header className="flex items-center gap-3">
        <Initial name={name} />
        <h1 className="font-display text-2xl">{name}</h1>
      </header>
      <h2 className="mt-6 mb-2 font-semibold text-muted">Mes magasins</h2>
      <ul className="overflow-hidden rounded-[22px] bg-surface *:border-border *:border-t *:first:border-t-0">
        {shops?.map((s) => (
          <li key={s.customerId} className="flex items-center gap-3 p-3">
            <StoreLogo name={s.businessName} src={imageUrl(s.logoId)} size="small" />
            <span className="min-w-0 flex-1">
              <b className="block truncate">{s.businessName}</b>
              <span className="text-muted text-sm">{s.cardNumber ? 'Carte et téléphone' : 'Téléphone'}</span>
            </span>
            <b className="tabular-nums">{pwen(Math.max(0, s.points))}</b>
          </li>
        ))}
        <li>
          <button type="button" onClick={onAdd} className="flex w-full items-center gap-3 p-3 font-bold text-strong">
            <span className="grid size-9 place-items-center rounded-[9px] bg-wall text-on-wall">
              <Plus className="size-5" aria-hidden="true" />
            </span>
            Ajouter un magasin
          </button>
        </li>
      </ul>
      <h2 className="mt-6 mb-2 font-semibold text-muted">Apparence</h2>
      <Look />
      <Button variant="danger-line" onClick={() => setAsked(true)} className="mt-6 h-14 w-full">
        Retirer ce téléphone
      </Button>
      <p className="mt-2 text-center text-muted text-sm">Vos points restent au magasin. Pour revenir, demandez-lui un nouveau code.</p>
      {asked && (
        <Modal
          title="Retirer ce téléphone ?"
          confirm="Retirer"
          danger
          ready
          pending={out.isPending}
          error={out.error}
          onClose={() => setAsked(false)}
          onSubmit={() => out.mutate()}
        >
          <p className="mt-2">Il ne pourra plus payer pour vous. Vos points et votre carte restent dans chaque magasin.</p>
        </Modal>
      )}
    </>
  )
}

/** The colours of this phone only: a swatch per palette, painted by the palette itself, and light, dark or the phone's. */
function Look() {
  const { palette, mode } = useLook()
  return (
    <div className="flex flex-col gap-4 rounded-[22px] bg-surface p-4">
      <fieldset className="flex gap-2">
        <legend className="sr-only">Couleur</legend>
        {(Object.keys(PALETTES) as Palette[]).map((id) => (
          <label
            key={id}
            data-palette={id}
            data-theme="light"
            className="cursor-pointer rounded-full p-0.5 ring-2 ring-transparent has-checked:ring-text"
          >
            <input
              type="radio"
              name="palette"
              aria-label={PALETTES[id]}
              checked={palette === id}
              onChange={() => setLook({ palette: id })}
              className="sr-only"
            />
            <span className="block size-9 rounded-full bg-strong" />
          </label>
        ))}
      </fieldset>
      <Segmented<Mode>
        legend="Mode"
        options={(Object.keys(MODES) as Mode[]).map((id) => ({ id, label: MODES[id] }))}
        value={mode}
        onChange={(next) => setLook({ mode: next })}
      />
    </div>
  )
}

const Initial = ({ name }: { name: string }) => (
  <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-[16px] bg-tint font-bold font-display text-on-tint text-xl">
    {name.charAt(0).toUpperCase()}
  </span>
)
