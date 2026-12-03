/**
 * "Predict and win it back" on the checkout (Moves If, devnet test money).
 * Shows only when the business has a promo running. The customer picks a
 * result and says where winnings go; the pick is bought once they've paid.
 */
import { useEffect, useState } from 'react'
import { ApiError, api } from '@/lib/api'
import { cx } from '@/components/ui'

type Offer = {
  title: string
  endsAt: string
  source: string
  picks: { marketId: string; label: string; chance: number | null; winsBack: number | null }[]
  chosen: { marketId: string; label: string; address: string } | null
}

const usd = (n: number) => `$${n.toFixed(2)}`
const pct = (p: number | null) => (p == null ? '' : `${Math.round(p * 100)}%`)

export function PredictCard({ token }: { token: string }) {
  const [offer, setOffer] = useState<Offer | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ offer: Offer | null }>('GET', `/pay/p/${token}/predict`)
      .then((r) => {
        setOffer(r.offer)
        if (r.offer?.chosen) {
          setPick(r.offer.chosen.marketId)
          setAddress(r.offer.chosen.address)
          setSaved(true)
        }
      })
      .catch(() => setOffer(null))
  }, [token])

  if (!offer) return null

  const save = async () => {
    if (!pick) return
    setErr(null)
    setBusy(true)
    try {
      await api('POST', `/pay/p/${token}/predict`, { marketId: pick, address: address.trim() })
      setSaved(true)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Couldn’t save your pick.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="predict-title" className="mt-4 rounded-[16px] border border-line bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11.5px] font-semibold tracking-[0.14em] text-[#2B6A00]">PREDICT AND WIN IT BACK</p>
        <span className="text-[11px] font-medium text-amber">Test money</span>
      </div>
      <h2 id="predict-title" className="mt-1.5 text-[15.5px] font-semibold leading-snug">
        {offer.title}. Call it right and get money back.
      </h2>
      <fieldset className="mt-3 space-y-2">
        <legend className="sr-only">Your prediction</legend>
        {offer.picks.map((p) => (
          <label
            key={p.marketId}
            className={cx('flex cursor-pointer items-center gap-3 rounded-[12px] border px-3 py-2.5', pick === p.marketId ? 'border-fg bg-raise' : 'border-line')}
          >
            <input type="radio" name="pick" checked={pick === p.marketId} onChange={() => { setPick(p.marketId); setSaved(false) }} className="h-4 w-4 accent-[#2B6A00]" />
            <span className="flex-1 text-[14px] font-medium">{p.label}</span>
            <span className="text-[12.5px] text-muted">{pct(p.chance)}</span>
            <span className="w-[70px] text-right text-[14px] font-semibold">{p.winsBack ? usd(p.winsBack) : ''}</span>
          </label>
        ))}
      </fieldset>
      <label htmlFor="predict-to" className="mt-3 block text-[13px] font-semibold">
        Where should winnings go?
      </label>
      <input
        id="predict-to"
        value={address}
        onChange={(e) => { setAddress(e.target.value); setSaved(false) }}
        placeholder="Your Solana wallet address"
        className="mt-1.5 w-full rounded-[10px] border border-line bg-raise px-3 py-2.5 text-[14px] outline-none focus:border-fg"
      />
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">Right column is what you get back if you’re right, in USDC. Free to play, paid by the business. Settled from: {offer.source}.</p>
      {err ? <p className="mt-2 text-[12.5px] text-red">{err}</p> : null}
      <button
        type="button"
        onClick={save}
        disabled={!pick || address.trim().length < 32 || busy || saved}
        className="mt-3 h-10 w-full rounded-[10px] bg-fg text-[14px] font-semibold text-bg disabled:opacity-50"
      >
        {saved ? 'Pick saved. Now pay as normal.' : busy ? 'Saving…' : 'Save my pick'}
      </button>
    </section>
  )
}
