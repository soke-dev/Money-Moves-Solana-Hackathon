/**
 * Promos & Ads > Win it back.
 *
 * The business runs its own predictions from its own on-chain pot. The owner
 * tops the pot up, creates predictions and settles the ones they run, signing
 * each step with the business wallet. Price predictions settle themselves from
 * Pyth. At checkout the customer picks an outcome; a share of the order backs
 * that pick from the pot, and the program pays the customer if they're right.
 * Shown only to businesses it's open to.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Badge, Banner, Button, Card, Drawer, Empty, Field, Input, Modal, OptionCard, PageHeader, Segmented, Select, Table, Tabs, cx } from '@/components/ui'
import { Gift, Plus } from '@/components/icons'
import { ApiError, LIVE, api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/state/session'
import { OwnerWalletProvider, WALLET_SIGNING, useOwnerSolanaSigner } from './wallet-live'

type Leg = { marketId: string; label: string; yes: number | null; winningSide: string | null; status: string }
type Ev = { eventKey: string; title: string; endsAt: string; source: string; status: string; legs: Leg[]; settledBy: 'owner' | 'price'; ended: boolean; minOrderUsd?: number | null; maxPayoutUsd?: number | null; picks?: number; removed?: boolean }
type Promo = { active: boolean; eventKey: string | null; spendBps: number }
type Pred = { paymentRef: string; event: string; pick: string; spent: number; winsIfRight: number; status: string; paid: number; address: string; at: string }
type Pot = { address: string; vault: string; owner: string; balance: number; owed: number; free: number; maxPerOrder: number; picks: number; spent: number }
type Data = {
  allowed: boolean
  isOwner?: boolean
  ownerWallet?: string | null
  promo?: Promo
  pot?: Pot | null
  walletBalance?: number
  events?: Ev[]
  predictions?: Pred[]
  error?: string
}
type Run = (label: string, body: Record<string, unknown>, done: string) => Promise<boolean>

const usd = (n: number) => `$${n.toFixed(2)}`
const pct = (p: number | null) => (p == null ? '' : `${Math.round(p * 100)}%`)
const when = (s: string) => new Date(s).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const explorer = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`
const TITLE = 'Win it back'

export function WinItBack() {
  return (
    <OwnerWalletProvider>
      <Page />
    </OwnerWalletProvider>
  )
}

function Page() {
  const { business } = useSession()
  const path = LIVE && business ? `/businesses/${business.id}/moves-if` : null
  const { data, reload } = useApi<Data>(path)
  if (!business || !data) return <PageHeader title={TITLE} />
  if (!data.allowed) {
    return (
      <>
        <PageHeader title={TITLE} />
        <Empty icon={<Gift />} title="Opens soon" sub="Customers predict a result at checkout and win money back if they’re right. It isn’t open to your business yet." />
      </>
    )
  }
  return <Open data={data} businessId={business.id} reload={reload} />
}

function Open({ data, businessId, reload, initialTab = 'predictions' }: { data: Data; businessId: string; reload: () => Promise<unknown> | void; initialTab?: 'predictions' | 'picks' | 'checkout' }) {
  const base = `/businesses/${businessId}/moves-if`
  const signer = WALLET_SIGNING ? useOwnerSolanaSigner(data.ownerWallet ?? null) : { ready: false, sign: async () => '' }
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [tab, setTab] = useState<'predictions' | 'picks' | 'checkout'>(initialTab)
  const [modal, setModal] = useState<null | 'add' | 'take' | 'limit' | 'new'>(null)
  const [settling, setSettling] = useState<Ev | null>(null)
  const [editing, setEditing] = useState<Ev | null>(null)

  /** Prepared by us, signed by the owner's wallet (one signature per step), then sent. */
  const run: Run = async (label, body, done) => {
    setMsg(null)
    setBusy(label)
    try {
      const p = await api<{ prepIds: string[]; messages: string[] }>('POST', `${base}/pot/prepare`, body)
      const signatures: string[] = []
      for (const m of p.messages) signatures.push(await signer.sign(m))
      await api('POST', `${base}/pot/submit`, { prepIds: p.prepIds, signatures })
      setMsg({ text: done })
      await reload()
      return true
    } catch (e) {
      setMsg({ text: e instanceof ApiError || e instanceof Error ? e.message : 'That didn’t go through.', bad: true })
      return false
    } finally {
      setBusy(null)
    }
  }

  const events = data.events ?? []
  const open = events.filter((e) => e.status === 'OPEN' && !e.ended && !e.removed)
  const owner = !!data.isOwner
  const pot = data.pot ?? null
  const picks = data.predictions ?? []

  if (!data.ownerWallet) {
    return (
      <>
        <PageHeader title={TITLE} sub="Customers predict at checkout. Call it right and they get USDC back, paid from your own pot." />
        <Empty
          icon={<Gift />}
          title="Your pot is held by your business wallet"
          sub="Create the business wallet first. Then you can fund a pot, create predictions and settle them, all signed by you."
          actions={
            <Link to="/balances">
              <Button variant="primary">Open Business wallet</Button>
            </Link>
          }
        />
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={TITLE}
        sub="Customers predict at checkout. Call it right and they get USDC back, paid from your own pot."
        actions={
          owner ? (
            <Button variant="primary" icon={<Plus />} onClick={() => setModal('new')} disabled={!signer.ready}>
              New prediction
            </Button>
          ) : null
        }
      />

      <div className="mb-5 flex flex-col gap-3">
        {owner && !signer.ready ? (
          <Banner
            tone="info"
            action={
              <Link to="/balances" className="font-medium underline underline-offset-2">
                Open Business wallet
              </Link>
            }
          >
            Sign in to your business wallet to approve changes to your pot.
          </Banner>
        ) : null}
        {msg ? (
          <Banner tone={msg.bad ? 'bad' : 'good'} onClose={() => setMsg(null)}>
            {msg.text}
          </Banner>
        ) : null}
        {data.error ? <Banner tone="bad">{data.error}</Banner> : null}
      </div>

      <PotStrip pot={pot} owner={owner} ready={signer.ready} onAdd={() => setModal('add')} onTake={() => setModal('take')} onLimit={() => setModal('limit')} />

      <div className="mt-8">
        <Tabs
          tabs={[
            { id: 'predictions', label: 'Predictions', badge: events.length ? <Count n={events.length} /> : undefined },
            { id: 'picks', label: 'Customer picks', badge: picks.length ? <Count n={picks.length} /> : undefined },
            { id: 'checkout', label: 'At checkout', badge: data.promo?.active ? <Badge tone="good" dot>Live</Badge> : undefined },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'predictions' ? <Predictions events={events} owner={owner} ready={signer.ready} onNew={() => setModal('new')} onSettle={setSettling} onEdit={setEditing} /> : null}
        {tab === 'picks' ? <Picks preds={picks} /> : null}
        {tab === 'checkout' ? <Checkout promo={data.promo!} open={open} pot={pot} base={base} reload={reload} onNew={owner ? () => setModal('new') : undefined} /> : null}
      </div>

      {modal === 'add' ? <AddFunds data={data} base={base} busy={busy} run={run} setBusy={setBusy} setMsg={setMsg} reload={reload} onClose={() => setModal(null)} /> : null}
      {modal === 'take' ? <TakeOut pot={pot} busy={busy} run={run} onClose={() => setModal(null)} /> : null}
      {modal === 'limit' ? <Limit pot={pot} busy={busy} run={run} onClose={() => setModal(null)} /> : null}
      <NewPrediction open={modal === 'new'} busy={busy} run={run} free={pot?.free ?? 0} onClose={() => setModal(null)} />
      {settling ? <Settle ev={settling} busy={busy} run={run} onClose={() => setSettling(null)} /> : null}
      {editing ? (
        <EditPrediction
          ev={editing}
          base={base}
          onClose={() => setEditing(null)}
          onDone={async (text) => {
            setEditing(null)
            setMsg({ text })
            await reload()
          }}
        />
      ) : null}
    </>
  )
}

/** Development only: the page with sample data, at /dev/win-it-back?tab=predictions|picks|checkout. */
export function WinItBackPreview() {
  const tab = (new URLSearchParams(window.location.search).get('tab') ?? 'predictions') as 'predictions' | 'picks' | 'checkout'
  const at = (h: number) => new Date(Date.now() + h * 3600e3).toISOString()
  const sample: Data = {
    allowed: true,
    isOwner: true,
    ownerWallet: '3u2YznZUidesaxPxfG8bxhzRSXZk1v2Pp74g1jJwvjLa',
    promo: { active: true, eventKey: 'e1', spendBps: 1200 },
    pot: { address: '3ZsS7tpCn669s33wX19skVrDUg1wnTW9nriZDSjAFAMA', vault: '', owner: '', balance: 182.4, owed: 5.41, free: 116.99, maxPerOrder: 5, picks: 14, spent: 52.3 },
    walletBalance: 940,
    events: [
      { eventKey: 'e1', title: 'Lagos derby, Saturday', endsAt: at(52), source: 'Settled by Sotechy Tech', status: 'OPEN', settledBy: 'owner', ended: false, legs: [
        { marketId: 'a', label: 'Home win', yes: 0.48, winningSide: null, status: 'OPEN' },
        { marketId: 'b', label: 'Draw', yes: 0.27, winningSide: null, status: 'OPEN' },
        { marketId: 'c', label: 'Away win', yes: 0.25, winningSide: null, status: 'OPEN' },
      ] },
      { eventKey: 'e2', title: 'Bitcoin by Friday', endsAt: at(70), source: 'Settles from Pyth BTC/USD', status: 'OPEN', settledBy: 'price', ended: false, legs: [{ marketId: 'd', label: 'BTC at or above $100,000', yes: 0.41, winningSide: null, status: 'OPEN' }] },
      { eventKey: 'e3', title: 'New menu launch', endsAt: at(-3), source: 'Settled by Sotechy Tech', status: 'OPEN', settledBy: 'owner', ended: true, legs: [
        { marketId: 'e', label: 'Sells out by noon', yes: 0.6, winningSide: null, status: 'OPEN' },
        { marketId: 'f', label: 'Doesn’t', yes: 0.4, winningSide: null, status: 'OPEN' },
      ] },
      { eventKey: 'e4', title: 'Friday match', endsAt: at(-30), source: 'Settled by Sotechy Tech', status: 'RESOLVED', settledBy: 'owner', ended: true, legs: [
        { marketId: 'g', label: 'Home win', yes: null, winningSide: 'yes', status: 'RESOLVED' },
        { marketId: 'h', label: 'Away win', yes: null, winningSide: 'no', status: 'RESOLVED' },
      ] },
    ],
    predictions: [
      { paymentRef: 'MMB-8K2Q', event: 'Friday match', pick: 'Home win', spent: 3, winsIfRight: 5.41, status: 'COLLECTED', paid: 5.41, address: '9xQe…4kPz', at: at(-40) },
      { paymentRef: 'MMB-7F1A', event: 'Lagos derby, Saturday', pick: 'Draw', spent: 4.8, winsIfRight: 17.2, status: 'OPEN', paid: 0, address: '3u2Y…jLa', at: at(-2) },
      { paymentRef: 'MMB-6C9D', event: 'Friday match', pick: 'Away win', spent: 2.4, winsIfRight: 6.1, status: 'LOST', paid: 0, address: 'BXKA…MuHb', at: at(-44) },
    ],
  }
  return (
    <OwnerWalletProvider>
      <div className="mx-auto max-w-[1120px] px-8 py-8">
        <Open data={sample} businessId="demo" reload={() => undefined} initialTab={tab} />
      </div>
    </OwnerWalletProvider>
  )
}

function Count({ n }: { n: number }) {
  return <span className="rounded-full bg-raise px-1.5 text-[11.5px] text-muted">{n}</span>
}

/* ─── The pot ──────────────────────────────────────────────────────── */

function PotStrip({ pot, owner, ready, onAdd, onTake, onLimit }: { pot: Pot | null; owner: boolean; ready: boolean; onAdd: () => void; onTake: () => void; onLimit: () => void }) {
  const cell = (label: string, value: ReactNode, sub?: ReactNode) => (
    <div className="min-w-0 px-5 py-4">
      <div className="text-[12.5px] text-muted">{label}</div>
      <div className="mt-1 text-[18px] font-semibold tabular-nums text-fg">{value}</div>
      {sub ? <div className="mt-0.5 text-[12.5px] text-muted">{sub}</div> : null}
    </div>
  )
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pb-4 pt-5">
        <div>
          <div className="text-[13px] text-muted">Pot balance · practice money, for testing</div>
          <div className="display mt-1 text-[34px] font-semibold leading-none tabular-nums text-fg">{usd(pot?.balance ?? 0)}</div>
          <div className="mt-2 text-[12.5px] text-muted">
            {usd(pot?.free ?? 0)} free to use
            {pot ? (
              <>
                {' · '}
                <a href={explorer(pot.address)} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-fg">
                  View on chain
                </a>
              </>
            ) : null}
          </div>
        </div>
        {owner ? (
          <div className="flex gap-2">
            <Button variant="primary" onClick={onAdd} disabled={!ready}>
              Add funds
            </Button>
            <Button onClick={onTake} disabled={!ready || !(pot?.free ?? 0)}>
              Withdraw
            </Button>
          </div>
        ) : (
          <span className="text-[12.5px] text-muted">Only the owner moves the pot’s money.</span>
        )}
      </div>
      <div className="grid grid-cols-2 divide-x divide-y divide-soft border-t border-line md:grid-cols-4 md:divide-y-0">
        {cell('Owed to customers', usd(pot?.owed ?? 0), 'Can’t be withdrawn')}
        {cell(
          'Most per order',
          usd(pot?.maxPerOrder ?? 5),
          owner ? (
            <button type="button" onClick={onLimit} disabled={!ready} className="underline underline-offset-2 hover:text-fg disabled:opacity-50">
              Change
            </button>
          ) : (
            'Set on chain'
          ),
        )}
        {cell('Picks backed', String(pot?.picks ?? 0))}
        {cell('Spent on picks', usd(pot?.spent ?? 0))}
      </div>
    </Card>
  )
}

/* ─── Predictions ──────────────────────────────────────────────────── */

function Predictions({ events, owner, ready, onNew, onSettle, onEdit }: { events: Ev[]; owner: boolean; ready: boolean; onNew: () => void; onSettle: (e: Ev) => void; onEdit: (e: Ev) => void }) {
  if (events.length === 0) {
    return (
      <Empty
        icon={<Gift />}
        title="No predictions yet"
        sub="Create one, then choose it under At checkout. Customers see it right before they pay."
        actions={
          owner ? (
            <Button variant="primary" icon={<Plus />} onClick={onNew} disabled={!ready}>
              New prediction
            </Button>
          ) : undefined
        }
      />
    )
  }
  return (
    <Card className="divide-y divide-soft">
      {events.map((e) => {
        const needsOwner = e.settledBy === 'owner' && e.ended && e.status === 'OPEN'
        const max = Math.max(...e.legs.map((l) => l.yes ?? 0), 0.01)
        return (
          <div key={e.eventKey} className={cx('grid gap-4 px-5 py-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto] md:items-center', e.removed && !needsOwner && 'opacity-60')}>
            <div className="min-w-0">
              <div className="truncate text-[14.5px] font-semibold text-fg">{e.title}</div>
              <div className="mt-0.5 text-[12.5px] text-muted">
                {e.source} · {e.status === 'RESOLVED' ? 'Settled' : e.ended ? `Ended ${when(e.endsAt)}` : `Ends ${when(e.endsAt)}`}
                {e.minOrderUsd ? ` · orders from ${usd(e.minOrderUsd)}` : ''}
                {e.maxPayoutUsd ? ` · pays out up to ${usd(e.maxPayoutUsd)}` : ''}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              {e.legs.map((l) => (
                <div key={l.marketId} className="flex items-center gap-3 text-[13px]">
                  <span className={cx('w-[38%] min-w-0 truncate', l.winningSide === 'yes' ? 'font-semibold text-fg' : 'text-fg')}>{l.label}</span>
                  {l.status === 'OPEN' ? (
                    <>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-raise">
                        <span className="block h-full rounded-full bg-[#2B6A00]" style={{ width: `${Math.max(3, ((l.yes ?? 0) / max) * 100)}%` }} />
                      </span>
                      <span className="w-9 text-right tabular-nums text-muted">{pct(l.yes)}</span>
                    </>
                  ) : (
                    <span className="text-muted">{l.winningSide === 'yes' ? 'Happened' : 'Didn’t'}</span>
                  )}
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 md:justify-end">
              {owner && e.status === 'OPEN' && !e.ended ? (
                <Button size="sm" variant="ghost" onClick={() => onEdit(e)}>
                  Edit
                </Button>
              ) : null}
              {e.removed && !needsOwner && e.status === 'OPEN' ? (
                <Badge tone="neutral">Off checkout</Badge>
              ) : needsOwner && owner ? (
                <Button variant="primary" size="sm" onClick={() => onSettle(e)} disabled={!ready}>
                  Settle
                </Button>
              ) : (
                <Badge tone={e.status === 'RESOLVED' ? 'neutral' : needsOwner ? 'warn' : 'good'} dot>
                  {e.status === 'RESOLVED' ? 'Settled' : needsOwner ? 'Waiting for result' : e.ended ? 'Settling' : 'Open'}
                </Badge>
              )}
            </div>
          </div>
        )
      })}
    </Card>
  )
}

function Settle({ ev, busy, run, onClose }: { ev: Ev; busy: string | null; run: Run; onClose: () => void }) {
  const [won, setWon] = useState<string | null>(null)
  const single = ev.legs.length === 1
  const go = async () => {
    if (!won) return
    for (const l of ev.legs.filter((x) => x.status === 'OPEN')) {
      const yes = single ? won === 'yes' : l.marketId === won
      if (!(await run('settle', { action: 'settle', marketId: l.marketId, yes }, 'Settled. Winning customers are being paid.'))) return
    }
    onClose()
  }
  const options = single
    ? [
        { id: 'yes', title: 'It happened', sub: ev.legs[0]!.label },
        { id: 'no', title: 'It didn’t', sub: ev.legs[0]!.label },
      ]
    : ev.legs.map((l) => ({ id: l.marketId, title: l.label, sub: undefined }))
  return (
    <Modal
      open
      onClose={onClose}
      title={`Settle ${ev.title}`}
      sub="Your wallet signs the result. Customers who called it are paid straight away, and it can’t be changed after."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!won || !!busy} onClick={go}>
            {busy === 'settle' ? 'Signing…' : 'Confirm result'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2">
        {options.map((o) => (
          <OptionCard key={o.id} selected={won === o.id} onClick={() => setWon(o.id)} title={o.title} sub={o.sub} />
        ))}
      </div>
    </Modal>
  )
}

function NewPrediction({ open, busy, run, free, onClose }: { open: boolean; busy: string | null; run: Run; free: number; onClose: () => void }) {
  const [kind, setKind] = useState<'owner' | 'price'>('owner')
  const [title, setTitle] = useState('')
  const [legs, setLegs] = useState('Home win, Draw, Away win')
  const [asset, setAsset] = useState('BTC')
  const [above, setAbove] = useState(true)
  const [line, setLine] = useState('')
  const [ends, setEnds] = useState('')
  const [seed, setSeed] = useState('10')
  const [chances, setChances] = useState('')
  const [minOrder, setMinOrder] = useState('')
  const [maxPayout, setMaxPayout] = useState('')
  const outcomes = kind === 'owner' ? legs.split(',').map((l) => l.trim()).filter(Boolean) : ['x']
  const needs = outcomes.length * (Number(seed) || 0)
  const ok = title.trim().length >= 3 && !!ends && Number(seed) >= 5 && (kind === 'owner' ? outcomes.length >= 1 && outcomes.length <= 4 : Number(line) > 0)

  const create = async () => {
    const pct = chances.split(',').map((x) => Number(x.trim())).filter((x) => x >= 1 && x <= 99)
    const common = {
      action: 'create',
      title,
      endsAt: new Date(ends).toISOString(),
      seedUsd: Number(seed),
      ...(Number(minOrder) > 0 ? { minOrderUsd: Number(minOrder) } : {}),
      ...(Number(maxPayout) > 0 ? { maxPayoutUsd: Number(maxPayout) } : {}),
    }
    const body =
      kind === 'owner'
        ? { ...common, settle: 'owner', legs: outcomes, ...(pct.length === outcomes.length ? { chances: pct } : {}) }
        : { ...common, settle: 'price', asset, above, line: Number(line), ...(pct[0] ? { chance: pct[0] } : {}) }
    if (await run('create', body, outcomes.length > 1 ? `Created, with ${outcomes.length} outcomes.` : 'Prediction created.')) {
      setTitle('')
      onClose()
    }
  }

  return (
    <Drawer open={open} onClose={onClose} title="New prediction">
      <div className="flex flex-col gap-5">
        <div>
          <Segmented
            options={[
              { id: 'owner', label: 'You settle it' },
              { id: 'price', label: 'A price settles it' },
            ]}
            value={kind}
            onChange={setKind}
          />
          <p className="mt-2 text-[12.5px] text-muted">
            {kind === 'owner' ? 'Matches, launches, anything. You name the result when it ends. Customers see it’s settled by your business.' : 'Settles itself from the Pyth price on chain when it ends. Nobody decides it, you included.'}
          </p>
        </div>
        <Field label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'owner' ? 'Lagos derby, Saturday' : 'Bitcoin by Friday'} />
        </Field>
        {kind === 'owner' ? (
          <Field label="Outcomes" hint="Up to four, separated by commas" required>
            <Input value={legs} onChange={(e) => setLegs(e.target.value)} />
          </Field>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Price" required>
              <Select value={asset} onChange={(e) => setAsset(e.target.value)}>
                <option value="BTC">BTC</option>
                <option value="SOL">SOL</option>
              </Select>
            </Field>
            <Field label="When it’s" required>
              <Select value={above ? 'above' : 'below'} onChange={(e) => setAbove(e.target.value === 'above')}>
                <option value="above">At or above</option>
                <option value="below">Below</option>
              </Select>
            </Field>
            <div className="col-span-2">
              <Field label="Line, in USD" required>
                <Input value={line} onChange={(e) => setLine(e.target.value)} inputMode="decimal" placeholder="100000" />
              </Field>
            </div>
          </div>
        )}
        <Field
          label={kind === 'owner' ? 'Starting chance of each, %' : 'Chance it happens, %'}
          hint={kind === 'owner' ? `In order, like ${outcomes.length === 3 ? '50, 25, 25' : '60, 40'}. Leave empty for an even split. Sets what each pick wins at the start.` : 'Like 40. Leave empty for 50/50.'}
        >
          <Input value={chances} onChange={(e) => setChances(e.target.value)} placeholder={kind === 'owner' ? (outcomes.length === 3 ? '50, 25, 25' : '60, 40') : '40'} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Show for orders from" hint="In USD. Smaller orders won’t see it.">
            <Input value={minOrder} onChange={(e) => setMinOrder(e.target.value)} inputMode="decimal" placeholder="0" />
          </Field>
          <Field label="Most it pays out in all" hint="In USD. It stops showing when reached.">
            <Input value={maxPayout} onChange={(e) => setMaxPayout(e.target.value)} inputMode="decimal" placeholder="No limit" />
          </Field>
        </div>
        <Field label="Ends" hint="Up to 30 days from now" required>
          <Input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
        </Field>
        <Field
          label="Liquidity per outcome"
          hint={
            Number(seed) < 5
              ? 'At least $5 for each outcome.'
              : `At least $5. More keeps the odds steady as customers pick. Comes back to your pot when you settle it. Uses ${usd(needs)} of your ${usd(free)}.`
          }
          required
        >
          <Input value={seed} onChange={(e) => setSeed(e.target.value)} inputMode="decimal" />
        </Field>
        <Button variant="primary" full disabled={!ok || !!busy} onClick={create}>
          {busy === 'create' ? 'Signing…' : 'Create prediction'}
        </Button>
      </div>
    </Drawer>
  )
}

/* ─── Edit or remove ───────────────────────────────────────────────── */

/**
 * The wording can change until a customer picks. Who sees it and the payout cap
 * can change any time. Odds, end and liquidity are on chain as made. Removing
 * takes it off checkout; picks already made still settle and pay as normal.
 */
function EditPrediction({ ev, base, onClose, onDone }: { ev: Ev; base: string; onClose: () => void; onDone: (text: string) => Promise<void> }) {
  const locked = (ev.picks ?? 0) > 0
  const [title, setTitle] = useState(ev.title)
  const [labels, setLabels] = useState<Record<string, string>>(Object.fromEntries(ev.legs.map((l) => [l.marketId, l.label])))
  const [minOrder, setMinOrder] = useState(ev.minOrderUsd ? String(ev.minOrderUsd) : '')
  const [maxPayout, setMaxPayout] = useState(ev.maxPayoutUsd ? String(ev.maxPayoutUsd) : '')
  const [busy, setBusy] = useState<null | 'save' | 'remove'>(null)
  const [confirm, setConfirm] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const settles = ev.settledBy === 'owner'

  const send = async (body: Record<string, unknown>, which: 'save' | 'remove', done: string) => {
    setErr(null)
    setBusy(which)
    try {
      await api('POST', `${base}/events/edit`, { eventKey: ev.eventKey, ...body })
      await onDone(done)
    } catch (e) {
      setErr(e instanceof ApiError || e instanceof Error ? e.message : 'Couldn’t save that.')
    } finally {
      setBusy(null)
    }
  }
  const num = (v: string) => (Number(v) > 0 ? Number(v) : null)
  const save = () => {
    const wording = locked
      ? {}
      : {
          ...(title.trim() !== ev.title ? { title: title.trim() } : {}),
          ...(ev.legs.some((l) => (labels[l.marketId] ?? '').trim() !== l.label) && settles ? { labels: ev.legs.map((l) => ({ marketId: l.marketId, label: (labels[l.marketId] ?? '').trim() })) } : {}),
        }
    return send({ ...wording, minOrderUsd: num(minOrder), maxPayoutUsd: num(maxPayout) }, 'save', 'Changes saved.')
  }

  return (
    <Drawer open onClose={onClose} title="Edit prediction">
      <div className="flex flex-col gap-5">
        {locked ? (
          <Banner tone="info">
            {ev.picks === 1 ? 'A customer has' : `${ev.picks} customers have`} picked already, so the title and outcomes stay as they are.
          </Banner>
        ) : null}
        <Field label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={locked} />
        </Field>
        {settles ? (
          <Field label="Outcomes" required>
            <div className="flex flex-col gap-2">
              {ev.legs.map((l) => (
                <Input key={l.marketId} value={labels[l.marketId] ?? ''} onChange={(e) => setLabels({ ...labels, [l.marketId]: e.target.value })} disabled={locked} />
              ))}
            </div>
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Show for orders from" hint="In USD. Smaller orders won’t see it.">
            <Input value={minOrder} onChange={(e) => setMinOrder(e.target.value)} inputMode="decimal" placeholder="0" />
          </Field>
          <Field label="Most it pays out in all" hint="In USD. It stops showing when reached.">
            <Input value={maxPayout} onChange={(e) => setMaxPayout(e.target.value)} inputMode="decimal" placeholder="No limit" />
          </Field>
        </div>
        <p className="text-[12.5px] text-muted">
          The odds, the end time and the liquidity were set on chain when you made it, so they stay as they are. Ends {when(ev.endsAt)}.
        </p>
        {err ? <p className="text-[13px] text-red">{err}</p> : null}
        <Button variant="primary" full disabled={!!busy || title.trim().length < 3} onClick={save}>
          {busy === 'save' ? 'Saving…' : 'Save changes'}
        </Button>

        <div className="border-t border-line pt-5">
          {ev.removed ? (
            <>
              <div className="text-[14px] font-semibold text-fg">Off checkout</div>
              <p className="mt-1 text-[12.5px] text-muted">Customers don’t see it. Put it back to show it again.</p>
              <Button className="mt-3" full disabled={!!busy} onClick={() => send({ removed: false }, 'remove', 'It’s back on checkout.')}>
                {busy === 'remove' ? 'Saving…' : 'Put back on checkout'}
              </Button>
            </>
          ) : (
            <>
              <div className="text-[14px] font-semibold text-fg">Remove prediction</div>
              <p className="mt-1 text-[12.5px] text-muted">
                Customers stop seeing it straight away. Picks already made still pay out. Its liquidity comes back to your pot when it ends
                {settles ? ' and you settle it' : ' and it settles'}, then it leaves this list.
              </p>
              {confirm ? (
                <div className="mt-3 flex gap-2">
                  <Button full onClick={() => setConfirm(false)} disabled={!!busy}>
                    Keep it
                  </Button>
                  <Button full variant="danger" disabled={!!busy} onClick={() => send({ removed: true }, 'remove', 'Removed from checkout.')}>
                    {busy === 'remove' ? 'Removing…' : 'Yes, remove it'}
                  </Button>
                </div>
              ) : (
                <Button className="mt-3" full variant="danger" onClick={() => setConfirm(true)} disabled={!!busy}>
                  Remove prediction
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </Drawer>
  )
}

/* ─── Customer picks ───────────────────────────────────────────────── */

function Picks({ preds }: { preds: Pred[] }) {
  return (
    <Table
      rowKey={(p) => p.paymentRef}
      rows={preds}
      empty={<Empty icon={<Gift />} title="No picks yet" sub="They show here once a customer predicts at checkout and pays." />}
      columns={[
        { key: 'ref', header: 'Payment', render: (p) => <span className="font-medium">{p.paymentRef}</span>, mobile: 'main' },
        { key: 'event', header: 'Prediction', render: (p) => p.event, mobile: 'meta' },
        { key: 'pick', header: 'Pick', render: (p) => p.pick, mobile: 'meta' },
        { key: 'spent', header: 'From pot', render: (p) => usd(p.spent), align: 'right', mobile: 'hide' },
        { key: 'wins', header: 'Wins', render: (p) => usd(p.winsIfRight), align: 'right', mobile: 'side' },
        {
          key: 'status',
          header: 'Status',
          render: (p) =>
            p.status === 'COLLECTED' ? (
              <Badge tone="good" dot>
                Paid {usd(p.paid)}
              </Badge>
            ) : p.status === 'WON' ? (
              <Badge tone="info" dot>
                Paying now
              </Badge>
            ) : p.status === 'LOST' ? (
              <Badge tone="neutral">Didn’t win</Badge>
            ) : (
              <Badge tone="warn" dot>
                Waiting for result
              </Badge>
            ),
          mobile: 'meta',
        },
      ]}
    />
  )
}

/* ─── At checkout ──────────────────────────────────────────────────── */

const SPEND = [500, 1200, 2000]

function Checkout({ promo, open, pot, base, reload, onNew }: { promo: Promo; open: Ev[]; pot: Pot | null; base: string; reload: () => Promise<unknown> | void; onNew?: () => void }) {
  // Nothing chosen yet: the checkout shows the next open prediction, so that's what's selected here.
  const [eventKey, setEventKey] = useState<string | null>(promo.eventKey ?? open[0]?.eventKey ?? null)
  const [spendBps, setSpendBps] = useState(promo.spendBps)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    setEventKey(promo.eventKey ?? open[0]?.eventKey ?? null)
    setSpendBps(promo.spendBps)
  }, [promo.eventKey, promo.spendBps, open[0]?.eventKey])
  const order = 40
  const spend = Math.min((order * spendBps) / 10_000, pot?.maxPerOrder ?? 5)
  const chosen = open.find((e) => e.eventKey === eventKey)

  const save = async (active: boolean) => {
    setErr(null)
    setBusy(true)
    try {
      await api('PUT', `${base}/promo`, { active, eventKey, spendBps })
      await reload()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Couldn’t save that.')
    } finally {
      setBusy(false)
    }
  }

  if (open.length === 0) {
    return (
      <Empty
        icon={<Gift />}
        title="Nothing to show yet"
        sub="Create a prediction first. Then pick it here and it appears on your checkout and payment links."
        actions={onNew ? <Button variant="primary" icon={<Plus />} onClick={onNew}>New prediction</Button> : undefined}
      />
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card className="p-5">
        <div className="text-[14.5px] font-semibold text-fg">Prediction shown</div>
        <div className="mt-3 flex flex-col gap-2">
          {open.map((e) => (
            <OptionCard key={e.eventKey} selected={eventKey === e.eventKey} onClick={() => setEventKey(e.eventKey)} title={e.title} sub={`${e.legs.map((l) => l.label).join(', ')} · ends ${when(e.endsAt)}`} />
          ))}
        </div>

        <div className="mt-6 text-[14.5px] font-semibold text-fg">Share of each order that backs the pick</div>
        <div className="mt-3">
          <Segmented options={SPEND.map((b) => ({ id: String(b), label: `${b / 100}%` }))} value={String(spendBps)} onChange={(v) => setSpendBps(Number(v))} />
        </div>
        <p className="mt-2 text-[12.5px] text-muted">Never more than {usd(pot?.maxPerOrder ?? 5)} an order, the limit set on your pot.</p>

        {err ? <p className="mt-4 text-[13px] text-red">{err}</p> : null}
        <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-5">
          <Button variant="primary" disabled={busy || !eventKey} onClick={() => save(true)}>
            {promo.active ? 'Save changes' : 'Show at checkout'}
          </Button>
          {promo.active ? (
            <Button disabled={busy} onClick={() => save(false)}>
              Pause
            </Button>
          ) : null}
          <span className="ml-auto text-[12.5px] text-muted">{promo.active ? 'Live on your checkout and payment links' : 'Not showing to customers'}</span>
        </div>
      </Card>

      {/* What the customer sees */}
      <div>
        <div className="mb-2 text-[12.5px] text-muted">Customers see, on a {usd(order)} order</div>
        <Card className="p-5">
          {chosen ? (
            <>
              <div className="text-[15px] font-semibold leading-snug text-fg">{chosen.title}. Call it right and get money back.</div>
              <div className="mt-4 divide-y divide-soft rounded-[10px] border border-line">
                {chosen.legs.map((l) => (
                  <div key={l.marketId} className="flex items-center justify-between px-3 py-2.5 text-[13.5px]">
                    <span className="text-fg">
                      {l.label} <span className="text-muted">· {pct(l.yes)}</span>
                    </span>
                    <span className="font-semibold tabular-nums text-fg">{l.yes ? usd((spend * 0.98) / l.yes) : ''}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[12px] text-muted">Free to play, paid from your pot. {chosen.source}.</p>
            </>
          ) : (
            <p className="text-[13.5px] text-muted">Pick a prediction to see how it looks.</p>
          )}
        </Card>
      </div>
    </div>
  )
}

/* ─── Moving the pot's money ───────────────────────────────────────── */

function AddFunds({
  data,
  base,
  busy,
  run,
  setBusy,
  setMsg,
  reload,
  onClose,
}: {
  data: Data
  base: string
  busy: string | null
  run: Run
  setBusy: (s: string | null) => void
  setMsg: (m: { text: string; bad?: boolean } | null) => void
  reload: () => Promise<unknown> | void
  onClose: () => void
}) {
  const [amount, setAmount] = useState('50')
  const [note, setNote] = useState<string | null>(null)
  const have = data.walletBalance ?? 0
  const faucet = async () => {
    setNote(null)
    setBusy('faucet')
    try {
      await api('POST', `${base}/pot/faucet`)
      setNote('1,000 USDC is on its way to your business wallet. It lands in a few seconds.')
      setTimeout(() => void reload(), 5000)
    } catch (e) {
      setNote(e instanceof ApiError ? e.message : 'Couldn’t get USDC right now.')
    } finally {
      setBusy(null)
    }
  }
  const add = async () => {
    if (await run('add', { action: 'deposit', amountUsd: Number(amount) }, `Added ${usd(Number(amount))} to your pot.`)) onClose()
  }
  void setMsg
  return (
    <Modal
      open
      onClose={onClose}
      title="Add funds to your pot"
      sub="Moved from your business wallet, signed by you. You can take back anything not owed to customers."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!(Number(amount) > 0) || !!busy} onClick={add}>
            {busy === 'add' ? 'Signing…' : `Add ${usd(Number(amount) || 0)}`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between rounded-[10px] border border-line px-4 py-3 text-[13.5px]">
          <span className="text-muted">In your business wallet</span>
          <span className="font-semibold tabular-nums text-fg">{usd(have)} USDC</span>
        </div>
        <Field label="Amount" required>
          <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </Field>
        <div className="flex items-center justify-between gap-3 text-[12.5px] text-muted">
          <span>{note ?? 'Need more USDC in your wallet?'}</span>
          <button type="button" onClick={faucet} disabled={!!busy} className="shrink-0 font-medium text-fg underline underline-offset-2 disabled:opacity-50">
            {busy === 'faucet' ? 'Asking…' : 'Get 1,000 USDC'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function TakeOut({ pot, busy, run, onClose }: { pot: Pot | null; busy: string | null; run: Run; onClose: () => void }) {
  const free = pot?.free ?? 0
  const [amount, setAmount] = useState(free ? free.toFixed(2) : '')
  const go = async () => {
    if (await run('take', { action: 'withdraw', amountUsd: Number(amount) }, `Sent ${usd(Number(amount))} back to your business wallet.`)) onClose()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Withdraw from your pot"
      sub="Back to your business wallet. What’s owed to winning customers stays put."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!(Number(amount) > 0) || Number(amount) > free || !!busy} onClick={go}>
            {busy === 'take' ? 'Signing…' : 'Withdraw'}
          </Button>
        </>
      }
    >
      <Field label="Amount" hint={`Up to ${usd(free)}`} required>
        <Input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
      </Field>
    </Modal>
  )
}

function Limit({ pot, busy, run, onClose }: { pot: Pot | null; busy: string | null; run: Run; onClose: () => void }) {
  const [v, setV] = useState(String(pot?.maxPerOrder ?? 5))
  const go = async () => {
    if (await run('limit', { action: 'limit', maxPerOrderUsd: Number(v) }, 'Limit saved.')) onClose()
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Most the pot spends on one order"
      sub="Set on chain. Nobody can spend more than this on a single customer’s pick, us included."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!(Number(v) >= 0.5) || !!busy} onClick={go}>
            {busy === 'limit' ? 'Signing…' : 'Save'}
          </Button>
        </>
      }
    >
      <Field label="Limit per order, in USD" required>
        <Input value={v} onChange={(e) => setV(e.target.value)} inputMode="decimal" />
      </Field>
    </Modal>
  )
}
