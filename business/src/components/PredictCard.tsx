/**
 * "Predict and win it back" on the checkout. Shows when the business has a
 * prediction running, from the first screen, sized to the amount being paid.
 * The customer picks an outcome and gives a Solana wallet for winnings; the
 * pick is kept on this device and attached to the payment as soon as it
 * exists, and it's only placed once the payment has gone through.
 */
import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '@/lib/api'
import { cx } from '@/components/ui'
import { Check } from '@/components/icons'

type Offer = {
  title: string
  endsAt: string
  source: string
  spendUsd?: number
  picks: { marketId: string; label: string; chance: number | null; winsBack: number | null }[]
  chosen?: { marketId: string; label: string; address: string } | null
}

const usd = (n: number) => `$${n.toFixed(2)}`
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const keep = (slug: string) => `predict:${slug}`

export function PredictCard({ slug, amountUsd, token, merchant }: { slug: string; amountUsd: number; token?: string; merchant: string }) {
  const [offer, setOffer] = useState<Offer | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [attached, setAttached] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const sent = useRef<string | null>(null)

  // What was picked on this device before, for this link.
  useEffect(() => {
    try {
      const s = JSON.parse(sessionStorage.getItem(keep(slug)) ?? 'null')
      if (s?.marketId) setPick(s.marketId)
      if (s?.address) setAddress(s.address)
    } catch {}
  }, [slug])

  // The offer, sized to the amount (re-asked as it changes, gently).
  useEffect(() => {
    const t = setTimeout(() => {
      const path = token ? `/pay/p/${token}/predict` : `/pay/offer/${encodeURIComponent(slug)}?amount=${Math.round(amountUsd * 100) / 100}`
      api<{ offer: Offer | null }>('GET', path)
        .then((r) => {
          setOffer(r.offer)
          if (r.offer?.chosen) {
            setPick(r.offer.chosen.marketId)
            setAddress(r.offer.chosen.address)
            setAttached(true)
          }
        })
        .catch(() => setOffer(null))
    }, 350)
    return () => clearTimeout(t)
  }, [slug, token, Math.round(amountUsd)])

  const ready = !!pick && SOLANA.test(address.trim())

  // Keep the pick on this device; attach it to the payment once there is one.
  useEffect(() => {
    try {
      sessionStorage.setItem(keep(slug), JSON.stringify({ marketId: pick, address: address.trim() }))
    } catch {}
    if (!token || !ready) return
    const sig = `${token}:${pick}:${address.trim()}`
    if (sent.current === sig) return
    sent.current = sig
    setErr(null)
    api('POST', `/pay/p/${token}/predict`, { marketId: pick, address: address.trim() })
      .then(() => setAttached(true))
      .catch((e) => {
        sent.current = null
        setErr(e instanceof ApiError ? e.message : 'Couldn’t save your pick.')
      })
  }, [slug, token, pick, address, ready])

  if (!offer || offer.picks.length === 0) return null
  const best = Math.max(...offer.picks.map((p) => p.winsBack ?? 0))

  return (
    <section aria-labelledby="predict-title" className="mt-5 overflow-hidden rounded-[16px] border border-line bg-card">
      <div className="px-4 pb-3 pt-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] font-semibold tracking-[0.14em] text-[#2B6A00]">PREDICT AND WIN IT BACK</p>
          {best > 0 ? <span className="text-[12px] font-medium text-muted">up to {usd(best)}</span> : null}
        </div>
        <h2 id="predict-title" className="mt-1.5 text-[15px] font-semibold leading-snug text-fg">
          {offer.title}
        </h2>
        <p className="mt-0.5 text-[12.5px] text-muted">Call it right and get USDC back, on {merchant}.</p>
      </div>

      <div role="radiogroup" aria-label="Your prediction" className="grid gap-2 px-4" style={{ gridTemplateColumns: `repeat(${Math.min(offer.picks.length, 3)}, minmax(0, 1fr))` }}>
        {offer.picks.map((p) => {
          const on = pick === p.marketId
          return (
            <button
              key={p.marketId}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                setPick(p.marketId)
                setAttached(false)
              }}
              className={cx('min-w-0 rounded-[12px] border px-2.5 py-2.5 text-left transition', on ? 'border-fg bg-fg text-bg' : 'border-line bg-raise text-fg hover:border-fg/40')}
            >
              <span className="block truncate text-[13px] font-semibold">{p.label}</span>
              <span className={cx('mt-0.5 block text-[12px] tabular-nums', on ? 'text-bg/75' : 'text-muted')}>{p.winsBack ? `wins ${usd(p.winsBack)}` : '…'}</span>
            </button>
          )
        })}
      </div>

      <div className="px-4 pt-3">
        <label htmlFor="predict-to" className="text-[12px] font-medium text-muted">
          Solana wallet for winnings
        </label>
        <div className="relative mt-1">
          <input
            id="predict-to"
            value={address}
            onChange={(e) => {
              setAddress(e.target.value)
              setAttached(false)
            }}
            placeholder="Paste your wallet address"
            autoComplete="off"
            spellCheck={false}
            className="h-10 w-full rounded-[10px] border border-line bg-raise px-3 pr-9 font-mono text-[12.5px] text-fg outline-none focus:border-fg"
          />
          {ready ? <Check className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-good" /> : null}
        </div>
      </div>

      {err ? <p className="px-4 pt-2 text-[12.5px] text-red">{err}</p> : null}

      <div className="mt-3 border-t border-line bg-raise/60 px-4 py-3 text-[12px] leading-relaxed text-muted">
        {ready ? (
          <span className="font-medium text-fg">{attached ? 'Your pick is on this payment. ' : 'Your pick is set. '}</span>
        ) : null}
        You only earn once your payment goes through. Free to play, paid from {merchant}’s own pot. {offer.source}.
      </div>
    </section>
  )
}
