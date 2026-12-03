/**
 * Predict and win it back (Moves If on Solana devnet, test money).
 * At checkout the customer predicts a result; the business spends a fixed
 * share of each order on that pick, and the market pays the customer if
 * they're right. Shown only to businesses Moves If is open to.
 */
import { useEffect, useState } from 'react'
import { Button, Card, Empty, Field, Input, PageHeader, cx } from '@/components/ui'
import { Gift } from '@/components/icons'
import { ApiError, LIVE, api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useSession } from '@/state/session'

type Leg = { marketId: string; label: string; yes: number | null }
type Ev = { eventKey: string; title: string; category: string; endsAt: string; source: string; legs: Leg[] }
type Promo = { active: boolean; eventKey: string | null; spendBps: number; capUsd: number; spentUsd: number }
type Pred = { paymentRef: string; event: string; pick: string; spent: number; winsIfRight: number; status: string; paid: number; address: string; at: string }
type Data = { allowed: boolean; promo?: Promo; events?: Ev[]; predictions?: Pred[] }

const usd = (n: number) => `$${n.toFixed(2)}`
const pct = (p: number | null) => (p == null ? '' : `${Math.round(p * 100)}%`)
const SPEND = [500, 1200, 2000]

export function WinItBack() {
  const { business } = useSession()
  const path = LIVE && business ? `/businesses/${business.id}/moves-if` : null
  const { data, reload } = useApi<Data>(path)
  const [eventKey, setEventKey] = useState<string | null>(null)
  const [spendBps, setSpendBps] = useState(1200)
  const [cap, setCap] = useState('200')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!data?.promo) return
    setEventKey(data.promo.eventKey)
    setSpendBps(data.promo.spendBps)
    setCap(String(data.promo.capUsd))
  }, [data?.promo])

  if (!business || !data) return <PageHeader title="Predict and win it back" />
  if (!data.allowed) {
    return (
      <>
        <PageHeader title="Predict and win it back" />
        <Empty icon={<Gift />} title="Opens soon" sub="Customers predict a result at checkout and win money back if they’re right. It isn’t open to your business yet." />
      </>
    )
  }

  const promo = data.promo!
  const events = data.events ?? []
  const chosen = events.find((e) => e.eventKey === eventKey)
  const order = 40
  const budget = (order * spendBps) / 10_000

  const save = async (active: boolean) => {
    setErr(null)
    setBusy(true)
    try {
      await api('PUT', `/businesses/${business.id}/moves-if/promo`, { active, eventKey, spendBps, capUsd: Number(cap) || 0 })
      await reload()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Couldn’t save that.')
    } finally {
      setBusy(false)
    }
  }

  const preds = data.predictions ?? []
  return (
    <>
      <PageHeader
        title="Predict and win it back"
        sub="Customers predict a result at checkout. Call it right and they win money back. You spend a fixed share of each order; the market pays the winners."
        actions={<span className="text-[12px] font-medium text-amber">Devnet · test money</span>}
      />

      <div className="flex flex-wrap gap-6 items-start">
        <div className="flex-[3_1_460px] min-w-0 flex flex-col gap-6">
          <Card>
            <h2 className="text-[15px] font-semibold">What customers predict</h2>
            {events.length === 0 ? <p className="mt-2 text-[14px] text-muted">No matches or events are open right now.</p> : null}
            <div className="mt-3 border border-line rounded-xl overflow-hidden">
              {events.map((e, i) => (
                <label key={e.eventKey} className={cx('flex items-center gap-3 px-4 py-3 cursor-pointer', i > 0 && 'border-t border-line', eventKey === e.eventKey && 'bg-raise')}>
                  <input type="radio" name="ev" checked={eventKey === e.eventKey} onChange={() => setEventKey(e.eventKey)} className="accent-[#2B6A00] w-4 h-4" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-[14.5px] font-semibold">{e.title}</span>
                    <span className="block text-[13px] text-muted mt-0.5">
                      {new Date(e.endsAt).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {e.legs.map((l) => l.label).join(', ')}
                    </span>
                  </span>
                  <span className="text-[12.5px] text-muted">{e.legs.length} picks</span>
                </label>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="text-[15px] font-semibold">Spend per order</h2>
            <div className="mt-3 flex gap-2">
              {SPEND.map((b) => (
                <Button key={b} variant={spendBps === b ? 'primary' : 'secondary'} onClick={() => setSpendBps(b)}>
                  {b / 100}%
                </Button>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-muted">This buys the customer’s pick on the market. Bolder picks win back more, never more than the order.</p>
            <div className="mt-4 max-w-[260px]">
              <Field label="Spend up to, in total" hint={`Spent so far: ${usd(promo.spentUsd)}`}>
                <Input value={cap} onChange={(e) => setCap(e.target.value)} inputMode="decimal" />
              </Field>
            </div>
          </Card>
        </div>

        <div className="flex-[2_1_300px] min-w-0">
          <Card>
            <p className="text-[13px] text-muted">On a {usd(order)} order you spend</p>
            <p className="text-[34px] font-bold tracking-tight mt-1">{usd(budget)}</p>
            <p className="text-[13.5px] text-muted mt-1">Always the same, whatever they pick.</p>
            {chosen ? (
              <div className="mt-4 border border-line rounded-xl">
                <div className="flex justify-between px-3 py-2 text-[12.5px] text-muted border-b border-line">
                  <span>Customer picks</span>
                  <span>Wins back</span>
                </div>
                {chosen.legs.map((l) => (
                  <div key={l.marketId} className="flex justify-between px-3 py-2 text-[14px]">
                    <span>
                      {l.label} · {pct(l.yes)}
                    </span>
                    <span className="font-semibold">{l.yes ? usd(Math.min(order, (budget * 0.98) / l.yes)) : ''}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {err ? <p className="mt-3 text-[13px] text-red">{err}</p> : null}
            <div className="mt-5 flex flex-col gap-2">
              <Button variant="primary" full disabled={busy || !eventKey} onClick={() => save(true)}>
                {promo.active ? 'Save changes' : 'Start promo'}
              </Button>
              {promo.active ? (
                <Button variant="secondary" full disabled={busy} onClick={() => save(false)}>
                  Pause promo
                </Button>
              ) : null}
            </div>
            <p className="mt-3 text-[12.5px] text-muted">{promo.active ? 'Live on your checkout and payment links.' : 'Not showing to customers.'}</p>
          </Card>
        </div>
      </div>

      <h2 className="mt-8 mb-3 text-[16px] font-semibold">Customer picks</h2>
      {preds.length === 0 ? (
        <p className="text-[14px] text-muted">No picks yet. They show here once a customer predicts and pays.</p>
      ) : (
        <div className="border border-line rounded-xl overflow-x-auto">
          <table className="w-full min-w-[640px] text-[14px]">
            <thead>
              <tr className="bg-side text-left text-muted">
                <th className="px-4 py-3 font-medium">Payment</th>
                <th className="px-4 py-3 font-medium">Pick</th>
                <th className="px-4 py-3 font-medium text-right">You spent</th>
                <th className="px-4 py-3 font-medium text-right">Wins back</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {preds.map((p) => (
                <tr key={p.paymentRef} className="border-t border-line">
                  <td className="px-4 py-3 font-medium">{p.paymentRef}</td>
                  <td className="px-4 py-3">{p.pick}</td>
                  <td className="px-4 py-3 text-right">{usd(p.spent)}</td>
                  <td className="px-4 py-3 text-right">{usd(p.winsIfRight)}</td>
                  <td className="px-4 py-3">{p.status === 'COLLECTED' ? `Paid ${usd(p.paid)}` : p.status === 'LOST' ? 'Not this time' : 'Waiting for the result'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
