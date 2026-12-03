/**
 * Predict and win it back (Moves If on Solana devnet, test money).
 *
 * The business runs its own predictions from its own on-chain pot. The owner
 * tops the pot up, creates predictions and settles the ones they run, signing
 * each step with the business wallet. Price predictions settle themselves from
 * Pyth. At checkout the customer picks an outcome; a share of the order buys
 * that pick from the pot, and the program pays the customer if they're right.
 * Shown only to businesses Moves If is open to.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Empty, Field, Input, PageHeader, Segmented, Select, cx } from '@/components/ui'
import { Gift } from '@/components/icons'
import { ApiError, LIVE, api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/state/session'
import { OwnerWalletProvider, WALLET_SIGNING, useOwnerSolanaSigner } from './wallet-live'

type Leg = { marketId: string; label: string; yes: number | null; winningSide: string | null; status: string }
type Ev = { eventKey: string; title: string; endsAt: string; source: string; status: string; legs: Leg[]; settledBy: 'owner' | 'price'; ended: boolean }
type Promo = { active: boolean; eventKey: string | null; spendBps: number }
type Pred = { paymentRef: string; event: string; pick: string; spent: number; winsIfRight: number; status: string; paid: number; address: string; at: string }
type Pot = { address: string; vault: string; owner: string; balance: number; owed: number; free: number; maxPerOrder: number; picks: number; spent: number }
type Data = {
  allowed: boolean
  isOwner?: boolean
  ownerWallet?: string | null
  promo?: Promo
  program?: string
  pot?: Pot | null
  walletBalance?: number
  events?: Ev[]
  predictions?: Pred[]
  error?: string
}

const usd = (n: number) => `$${n.toFixed(2)}`
const pct = (p: number | null) => (p == null ? '' : `${Math.round(p * 100)}%`)
const when = (s: string) => new Date(s).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const explorer = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`
const SPEND = [500, 1200, 2000]
const TITLE = 'Predict and win it back'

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

function Open({ data, businessId, reload }: { data: Data; businessId: string; reload: () => Promise<unknown> | void }) {
  const base = `/businesses/${businessId}/moves-if`
  const signer = WALLET_SIGNING ? useOwnerSolanaSigner(data.ownerWallet ?? null) : { ready: false, sign: async () => '' }
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)

  /** Prepared by us, signed by the owner's wallet (one signature per step), then sent. */
  const run = async (label: string, body: Record<string, unknown>, done: string) => {
    setMsg(null)
    setBusy(label)
    try {
      const p = await api<{ prepIds: string[]; messages: string[] }>('POST', `${base}/pot/prepare`, body)
      const signatures: string[] = []
      for (const m of p.messages) signatures.push(await signer.sign(m))
      await api('POST', `${base}/pot/submit`, { prepIds: p.prepIds, signatures })
      setMsg({ text: done })
      await reload()
    } catch (e) {
      setMsg({ text: e instanceof ApiError || e instanceof Error ? e.message : 'That didn’t go through.', bad: true })
    } finally {
      setBusy(null)
    }
  }

  const events = data.events ?? []
  const open = events.filter((e) => e.status === 'OPEN' && !e.ended)
  const owner = !!data.isOwner
  const noWallet = !data.ownerWallet

  return (
    <>
      <PageHeader
        title={TITLE}
        sub="Run your own predictions. Customers pick an outcome at checkout, a share of their order backs that pick from your pot, and if they’re right they’re paid in USDC, straight to their wallet."
        actions={<span className="text-[12px] font-medium text-amber">Devnet · test money</span>}
      />
      {data.error ? <p className="mb-4 text-[13.5px] text-red">{data.error}</p> : null}
      {msg ? <p className={cx('mb-4 text-[13.5px]', msg.bad ? 'text-red' : 'text-good')}>{msg.text}</p> : null}

      {noWallet ? (
        <Empty
          title="Your pot is held by your business wallet."
          sub="Create the business wallet first. Then you can fund a pot, create predictions and settle them, all signed by you."
          actions={<Link to="/balances"><Button variant="primary">Open Balances</Button></Link>}
        />
      ) : (
        <div className="flex flex-wrap gap-6 items-start">
          <div className="flex-[3_1_480px] min-w-0 flex flex-col gap-6">
            <Predictions events={events} owner={owner} busy={busy} run={run} />
            {owner ? <NewPrediction busy={busy} run={run} free={data.pot?.free ?? 0} /> : null}
          </div>
          <div className="flex-[2_1_300px] min-w-0 flex flex-col gap-6">
            <PotCard data={data} owner={owner} signerReady={signer.ready} busy={busy} setBusy={setBusy} setMsg={setMsg} run={run} reload={reload} base={base} />
            <PromoCard promo={data.promo!} open={open} pot={data.pot ?? null} base={base} reload={reload} />
          </div>
        </div>
      )}

      <Picks preds={data.predictions ?? []} />
    </>
  )
}

type Run = (label: string, body: Record<string, unknown>, done: string) => Promise<void>

function PotCard(props: {
  data: Data
  owner: boolean
  signerReady: boolean
  busy: string | null
  setBusy: (s: string | null) => void
  setMsg: (m: { text: string; bad?: boolean } | null) => void
  run: Run
  reload: () => Promise<unknown> | void
  base: string
}) {
  const { data, owner, signerReady, busy, run } = props
  const pot = data.pot
  const [add, setAdd] = useState('50')
  const [take, setTake] = useState('')
  const [limit, setLimit] = useState('')
  useEffect(() => {
    if (pot) setLimit(String(pot.maxPerOrder))
  }, [pot?.maxPerOrder])

  const faucet = async () => {
    props.setMsg(null)
    props.setBusy('faucet')
    try {
      await api('POST', `${props.base}/pot/faucet`)
      props.setMsg({ text: 'Test USDC is on its way to your business wallet. It lands in a few seconds.' })
      setTimeout(() => void props.reload(), 5000)
    } catch (e) {
      props.setMsg({ text: e instanceof ApiError ? e.message : 'The test USDC tap didn’t answer.', bad: true })
    } finally {
      props.setBusy(null)
    }
  }

  return (
    <Card>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Your pot</h2>
        {pot ? (
          <a href={explorer(pot.address)} target="_blank" rel="noreferrer" className="text-[12.5px] text-muted underline underline-offset-2">
            On chain
          </a>
        ) : null}
      </div>
      <p className="text-[34px] font-bold tracking-tight mt-2">{usd(pot?.balance ?? 0)}</p>
      <dl className="mt-2 grid grid-cols-2 gap-y-1.5 text-[13.5px]">
        <dt className="text-muted">Owed to customers</dt>
        <dd className="text-right font-medium">{usd(pot?.owed ?? 0)}</dd>
        <dt className="text-muted">Yours to use</dt>
        <dd className="text-right font-medium">{usd(pot?.free ?? 0)}</dd>
        <dt className="text-muted">Most per order</dt>
        <dd className="text-right font-medium">{usd(pot?.maxPerOrder ?? 5)}</dd>
        <dt className="text-muted">Picks backed</dt>
        <dd className="text-right font-medium">
          {pot?.picks ?? 0} · {usd(pot?.spent ?? 0)}
        </dd>
      </dl>
      <p className="mt-3 text-[12.5px] text-muted">
        Only you can move this money, with your wallet’s signature. What’s owed to winning customers can’t be taken out.
      </p>

      {owner ? (
        <div className="mt-5 flex flex-col gap-4 border-t border-line pt-4">
          {!signerReady ? (
            <p className="text-[13px] text-amber">
              Sign in to your business wallet to approve changes: open <Link to="/balances" className="underline">Balances</Link>, sign in with your email, then come back.
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-3 text-[13.5px]">
            <span className="text-muted">In your business wallet</span>
            <span className="font-medium">{usd(data.walletBalance ?? 0)} test USDC</span>
          </div>
          <Button full disabled={!!busy} onClick={faucet}>
            {busy === 'faucet' ? 'Asking…' : 'Get 1,000 test USDC'}
          </Button>
          <Field label="Add to pot">
            <div className="flex gap-2">
              <Input value={add} onChange={(e) => setAdd(e.target.value)} inputMode="decimal" />
              <Button variant="primary" disabled={!!busy || !signerReady || !(Number(add) > 0)} onClick={() => run('add', { action: 'deposit', amountUsd: Number(add) }, `Added ${usd(Number(add))} to your pot.`)}>
                {busy === 'add' ? 'Signing…' : 'Add'}
              </Button>
            </div>
          </Field>
          <Field label="Take out" hint={`Up to ${usd(pot?.free ?? 0)}`}>
            <div className="flex gap-2">
              <Input value={take} onChange={(e) => setTake(e.target.value)} inputMode="decimal" placeholder="0.00" />
              <Button disabled={!!busy || !signerReady || !(Number(take) > 0)} onClick={() => run('take', { action: 'withdraw', amountUsd: Number(take) }, `Sent ${usd(Number(take))} back to your business wallet.`)}>
                {busy === 'take' ? 'Signing…' : 'Take out'}
              </Button>
            </div>
          </Field>
          <Field label="Most the pot spends on one order" hint="Set on chain. Nobody can spend more per order, us included.">
            <div className="flex gap-2">
              <Input value={limit} onChange={(e) => setLimit(e.target.value)} inputMode="decimal" />
              <Button disabled={!!busy || !signerReady || !(Number(limit) >= 0.5) || Number(limit) === pot?.maxPerOrder} onClick={() => run('limit', { action: 'limit', maxPerOrderUsd: Number(limit) }, 'Limit saved.')}>
                {busy === 'limit' ? 'Signing…' : 'Save'}
              </Button>
            </div>
          </Field>
        </div>
      ) : (
        <p className="mt-4 text-[13px] text-muted">Only the owner can add to the pot, take money out and create predictions.</p>
      )}
    </Card>
  )
}

function Predictions({ events, owner, busy, run }: { events: Ev[]; owner: boolean; busy: string | null; run: Run }) {
  const [winner, setWinner] = useState<Record<string, string>>({})

  /** The owner names the outcome that happened: it settles YES, every other outcome NO. */
  const settle = async (e: Ev) => {
    const won = winner[e.eventKey]
    if (!won) return
    for (const l of e.legs.filter((x) => x.status === 'OPEN')) {
      const yes = e.legs.length === 1 ? won === 'yes' : l.marketId === won
      await run(`settle:${e.eventKey}`, { action: 'settle', marketId: l.marketId, yes }, 'Settled. Winning customers are being paid.')
    }
  }

  return (
    <Card>
      <h2 className="text-[15px] font-semibold">Your predictions</h2>
      {events.length === 0 ? <p className="mt-2 text-[14px] text-muted">None yet. Create one below and pick it for your checkout.</p> : null}
      <div className="mt-3 flex flex-col gap-3">
        {events.map((e) => {
          const waiting = e.settledBy === 'owner' && e.ended && e.status === 'OPEN'
          return (
            <div key={e.eventKey} className="border border-line rounded-xl px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-[14.5px] font-semibold">{e.title}</span>
                <span className="text-[12.5px] text-muted">{e.status === 'RESOLVED' ? 'Settled' : e.ended ? 'Ended' : `Ends ${when(e.endsAt)}`}</span>
              </div>
              <p className="text-[12.5px] text-muted mt-0.5">{e.source}</p>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13.5px]">
                {e.legs.map((l) => (
                  <span key={l.marketId} className={cx(l.winningSide === 'yes' && 'font-semibold text-good')}>
                    {l.label}
                    {l.status === 'OPEN' ? <span className="text-muted"> · {pct(l.yes)}</span> : l.winningSide === 'yes' ? ' · happened' : <span className="text-muted"> · didn’t</span>}
                  </span>
                ))}
              </div>
              {waiting && owner ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <span className="text-[13px] text-muted">What happened?</span>
                  <div className="min-w-[180px]">
                    <Select value={winner[e.eventKey] ?? ''} onChange={(x) => setWinner((w) => ({ ...w, [e.eventKey]: x.target.value }))}>
                      <option value="">Choose</option>
                      {e.legs.length === 1 ? (
                        <>
                          <option value="yes">{e.legs[0].label}: it happened</option>
                          <option value="no">{e.legs[0].label}: it didn’t</option>
                        </>
                      ) : (
                        e.legs.map((l) => (
                          <option key={l.marketId} value={l.marketId}>
                            {l.label}
                          </option>
                        ))
                      )}
                    </Select>
                  </div>
                  <Button variant="primary" disabled={!!busy || !winner[e.eventKey]} onClick={() => void settle(e)}>
                    {busy === `settle:${e.eventKey}` ? 'Signing…' : 'Settle'}
                  </Button>
                </div>
              ) : waiting ? (
                <p className="mt-2 text-[12.5px] text-muted">Waiting for the owner to settle it.</p>
              ) : null}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

function NewPrediction({ busy, run, free }: { busy: string | null; run: Run; free: number }) {
  const [kind, setKind] = useState<'owner' | 'price'>('owner')
  const [title, setTitle] = useState('')
  const [legs, setLegs] = useState('Home win, Draw, Away win')
  const [asset, setAsset] = useState('BTC')
  const [above, setAbove] = useState(true)
  const [line, setLine] = useState('')
  const [ends, setEnds] = useState('')
  const [seed, setSeed] = useState('10')
  const outcomes = kind === 'owner' ? legs.split(',').map((l) => l.trim()).filter(Boolean) : ['x']
  const needs = outcomes.length * (Number(seed) || 0)

  const create = () => {
    const common = { action: 'create', title, endsAt: new Date(ends).toISOString(), seedUsd: Number(seed) }
    const body = kind === 'owner' ? { ...common, settle: 'owner', legs: outcomes } : { ...common, settle: 'price', asset, above, line: Number(line) }
    void run('create', body, outcomes.length > 1 ? `Created, with ${outcomes.length} outcomes.` : 'Created.').then(() => setTitle(''))
  }

  return (
    <Card>
      <h2 className="text-[15px] font-semibold">New prediction</h2>
      <div className="mt-3">
        <Segmented
          options={[
            { id: 'owner', label: 'You settle it' },
            { id: 'price', label: 'A price settles it' },
          ]}
          value={kind}
          onChange={setKind}
        />
      </div>
      <p className="mt-2 text-[12.5px] text-muted">
        {kind === 'owner'
          ? 'For matches, launches, anything. You name the result when it ends, signed by your wallet. Customers see “Settled by” your business.'
          : 'Settles itself from the Pyth price on chain when it ends. Nobody decides it, you included.'}
      </p>
      <div className="mt-4 grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
        <Field label="Title" required>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'owner' ? 'Lagos derby, Saturday' : 'Bitcoin by Friday'} />
        </Field>
        {kind === 'owner' ? (
          <Field label="Outcomes" hint="Up to four, separated by commas" required>
            <Input value={legs} onChange={(e) => setLegs(e.target.value)} />
          </Field>
        ) : (
          <>
            <Field label="Price" required>
              <div className="flex gap-2">
                <Select value={asset} onChange={(e) => setAsset(e.target.value)}>
                  <option value="BTC">BTC</option>
                  <option value="SOL">SOL</option>
                </Select>
                <Select value={above ? 'above' : 'below'} onChange={(e) => setAbove(e.target.value === 'above')}>
                  <option value="above">at or above</option>
                  <option value="below">below</option>
                </Select>
              </div>
            </Field>
            <Field label="Line, in USD" required>
              <Input value={line} onChange={(e) => setLine(e.target.value)} inputMode="decimal" placeholder="100000" />
            </Field>
          </>
        )}
        <Field label="Ends" required>
          <Input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
        </Field>
        <Field label="Liquidity per outcome" hint={`From your pot: ${usd(needs)} of ${usd(free)}`}>
          <Input value={seed} onChange={(e) => setSeed(e.target.value)} inputMode="decimal" />
        </Field>
      </div>
      <p className="mt-3 text-[12.5px] text-muted">Liquidity sets how far each pick moves the odds. It comes back to your pot when the prediction settles.</p>
      <div className="mt-4">
        <Button
          variant="primary"
          disabled={!!busy || title.trim().length < 3 || !ends || !(Number(seed) >= 5) || (kind === 'price' && !(Number(line) > 0)) || outcomes.length === 0 || outcomes.length > 4}
          onClick={create}
        >
          {busy === 'create' ? 'Signing…' : 'Create prediction'}
        </Button>
      </div>
    </Card>
  )
}

function PromoCard({ promo, open, pot, base, reload }: { promo: Promo; open: Ev[]; pot: Pot | null; base: string; reload: () => Promise<unknown> | void }) {
  const [eventKey, setEventKey] = useState<string | null>(promo.eventKey)
  const [spendBps, setSpendBps] = useState(promo.spendBps)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    setEventKey(promo.eventKey)
    setSpendBps(promo.spendBps)
  }, [promo.eventKey, promo.spendBps])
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

  return (
    <Card>
      <h2 className="text-[15px] font-semibold">At checkout</h2>
      {open.length === 0 ? (
        <p className="mt-2 text-[13.5px] text-muted">Create a prediction to show it at checkout.</p>
      ) : (
        <div className="mt-3">
          <Select value={eventKey ?? ''} onChange={(e) => setEventKey(e.target.value || null)}>
            <option value="">Choose a prediction</option>
            {open.map((e) => (
              <option key={e.eventKey} value={e.eventKey}>
                {e.title}
              </option>
            ))}
          </Select>
        </div>
      )}
      <p className="mt-4 text-[13px] text-muted">Share of each order that backs the pick</p>
      <div className="mt-2 flex gap-2">
        {SPEND.map((b) => (
          <Button key={b} variant={spendBps === b ? 'primary' : 'secondary'} onClick={() => setSpendBps(b)}>
            {b / 100}%
          </Button>
        ))}
      </div>
      <p className="mt-4 text-[13px] text-muted">On a {usd(order)} order the pot spends</p>
      <p className="text-[26px] font-bold tracking-tight">{usd(spend)}</p>
      {chosen ? (
        <div className="mt-3 border border-line rounded-xl">
          <div className="flex justify-between px-3 py-2 text-[12.5px] text-muted border-b border-line">
            <span>Customer picks</span>
            <span>Wins</span>
          </div>
          {chosen.legs.map((l) => (
            <div key={l.marketId} className="flex justify-between px-3 py-2 text-[14px]">
              <span>
                {l.label} · {pct(l.yes)}
              </span>
              <span className="font-semibold">{l.yes ? usd((spend * 0.98) / l.yes) : ''}</span>
            </div>
          ))}
        </div>
      ) : null}
      {err ? <p className="mt-3 text-[13px] text-red">{err}</p> : null}
      <div className="mt-4 flex flex-col gap-2">
        <Button variant="primary" full disabled={busy || !eventKey} onClick={() => save(true)}>
          {promo.active ? 'Save changes' : 'Show at checkout'}
        </Button>
        {promo.active ? (
          <Button full disabled={busy} onClick={() => save(false)}>
            Pause
          </Button>
        ) : null}
      </div>
      <p className="mt-3 text-[12.5px] text-muted">{promo.active ? 'Live on your checkout and payment links.' : 'Not showing to customers.'}</p>
    </Card>
  )
}

function Picks({ preds }: { preds: Pred[] }) {
  return (
    <>
      <h2 className="mt-8 mb-3 text-[16px] font-semibold">Customer picks</h2>
      {preds.length === 0 ? (
        <p className="text-[14px] text-muted">No picks yet. They show here once a customer predicts and pays.</p>
      ) : (
        <div className="border border-line rounded-xl overflow-x-auto">
          <table className="w-full min-w-[680px] text-[14px]">
            <thead>
              <tr className="bg-side text-left text-muted">
                <th className="px-4 py-3 font-medium">Payment</th>
                <th className="px-4 py-3 font-medium">Prediction</th>
                <th className="px-4 py-3 font-medium">Pick</th>
                <th className="px-4 py-3 font-medium text-right">From pot</th>
                <th className="px-4 py-3 font-medium text-right">Wins</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {preds.map((p) => (
                <tr key={p.paymentRef} className="border-t border-line">
                  <td className="px-4 py-3 font-medium">{p.paymentRef}</td>
                  <td className="px-4 py-3">{p.event}</td>
                  <td className="px-4 py-3">{p.pick}</td>
                  <td className="px-4 py-3 text-right">{usd(p.spent)}</td>
                  <td className="px-4 py-3 text-right">{usd(p.winsIfRight)}</td>
                  <td className="px-4 py-3">{p.status === 'COLLECTED' ? `Paid ${usd(p.paid)}` : p.status === 'WON' ? 'Paying now' : p.status === 'LOST' ? 'Not this time' : 'Waiting for the result'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
