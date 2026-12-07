/**
 * "Predict and win it back" on the checkout, as a bet slip under the payment
 * methods. Shows when the business has a prediction running, sized to the
 * amount being paid. The customer picks an outcome; only then is the Solana
 * wallet for winnings asked for. The pick is kept on this device and attached
 * to the payment as soon as it exists, and it's only placed once the payment
 * has gone through.
 */
import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '@/lib/api'
import { cx } from '@/components/ui'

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

/** Each outcome's own mark: home ground, a level score, the away trip, a price line. */
function OutcomeIcon({ label, color }: { label: string; color: string }) {
  const p = { fill: 'none', stroke: color, strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  const l = label.toLowerCase()
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" className="shrink-0" {...p}>
      {/\bhome\b/.test(l) ? (
        <>
          <path d="M3 11.5 12 4l9 7.5" />
          <path d="M5.5 10v9.5h13V10" />
          <path d="M10 19.5v-5h4v5" />
        </>
      ) : /\bdraw\b|\btie\b/.test(l) ? (
        <>
          <path d="M5 9.5h14" />
          <path d="M5 14.5h14" />
        </>
      ) : /\baway\b/.test(l) ? (
        <>
          <path d="M2.5 13.5 21 6l-4.5 13-4-5.5-6 1.5z" />
          <path d="m12.5 13.5 8.5-7.5" />
        </>
      ) : /\bbelow\b|\bunder\b/.test(l) ? (
        <path d="M3 7l6 6 4-4 8 8M21 11v6h-6" />
      ) : /\babove\b|\bover\b/.test(l) ? (
        <path d="M3 17l6-6 4 4 8-8M21 13V7h-6" />
      ) : (
        <>
          <path d="M5 21V4" />
          <path d="M5 4h11l-2 4 2 4H5" />
        </>
      )}
    </svg>
  )
}

/** The slip's mark: a turning football for a match, a chart for a price. */
function HeadIcon({ title }: { title: string }) {
  const match = /\bvs\.?\b|\bv\b/i.test(title)
  return match ? (
    <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" className="wib-ball shrink-0 text-fg">
      <circle cx="12" cy="12" r="10" />
      <path d="m12 7 4.2 3-1.6 5h-5.2l-1.6-5z" />
      <path d="M12 7V2.5M16.2 10l4.3-1.4M14.6 15l2.6 3.8M9.4 15l-2.6 3.8M7.8 10 3.5 8.6" />
    </svg>
  ) : (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-fg">
      <path d="M3 3v18h18" />
      <path d="m7 15 4-4 3 3 6-7" />
    </svg>
  )
}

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

  // The offer, sized to the amount (asked again as it changes, gently).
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
  const chosen = offer.picks.find((p) => p.marketId === pick)

  const paste = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim()
      if (t) {
        setAddress(t)
        setAttached(false)
      }
    } catch {}
  }

  return (
    <section aria-labelledby="predict-title" aria-describedby="predict-what" className="overflow-hidden rounded-[16px] border border-line bg-card">
      <style>{`
@keyframes wib-spin{to{transform:rotate(360deg)}}
@keyframes wib-pop{0%{transform:scale(.4);opacity:0}70%{transform:scale(1.15)}100%{transform:scale(1);opacity:1}}
@keyframes wib-reveal{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
@keyframes wib-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes wib-pulse{0%,100%{opacity:.5}50%{opacity:1}}
.wib-ball{animation:wib-spin 7s linear infinite;transform-origin:50% 50%}
.wib-check{animation:wib-pop .35s ease-out both}
.wib-reveal{animation:wib-reveal .3s ease-out both}
.wib-bar{transform-origin:left;animation:wib-grow .7s cubic-bezier(.2,.8,.2,1) both}
.wib-live{animation:wib-pulse 1.6s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.wib-ball,.wib-check,.wib-reveal,.wib-bar,.wib-live{animation:none}}
`}</style>

      {/* The slip's head: what it's on and the most it pays. */}
      <div className="flex items-center gap-2.5 bg-raise px-3.5 pb-2.5 pt-3">
        <HeadIcon title={offer.title} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2B6A00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M14.5 9.5c-.6-.8-1.5-1.2-2.5-1.2-1.5 0-2.6.8-2.6 1.9 0 2.6 5.3 1.3 5.3 3.9 0 1.1-1.1 1.9-2.7 1.9-1.1 0-2-.4-2.6-1.2M12 6.8v1.5M12 15.8v1.4" />
            </svg>
            <span className="text-[10px] font-bold tracking-[0.14em] text-[#2B6A00]">CASHBACK IF YOU CALL IT</span>
            <span className="wib-live size-1.5 rounded-full bg-[#2B6A00]" />
          </div>
          <h2 id="predict-title" className="truncate text-[14px] font-semibold text-fg">
            <span id="predict-what" className="sr-only">Cashback if you call it: </span>
            {offer.title}
          </h2>
        </div>
        {best > 0 ? (
          <div className="text-right">
            <div className="text-[10.5px] text-muted">Up to</div>
            <div className="text-[15px] font-bold tabular-nums text-[#2B6A00]">{usd(best)} back</div>
          </div>
        ) : null}
      </div>

      {/* A tear line, like a real slip. */}
      <div aria-hidden="true" className="relative h-0 border-t-[1.5px] border-dashed border-line">
        <span className="absolute -left-2 -top-2 size-3.5 rounded-full border border-line bg-bg" />
        <span className="absolute -right-2 -top-2 size-3.5 rounded-full border border-line bg-bg" />
      </div>

      <div className="px-3.5 pb-3 pt-3">
        <div role="radiogroup" aria-label="Your pick" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(offer.picks.length, 3)}, minmax(0, 1fr))` }}>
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
                className={cx(
                  'flex min-w-0 flex-col items-start rounded-[12px] border p-2.5 text-left transition duration-200',
                  on ? '-translate-y-0.5 border-fg bg-fg text-bg shadow-[0_8px_18px_rgba(20,20,19,.18)]' : 'border-line bg-raise text-fg hover:-translate-y-0.5 hover:border-fg/30',
                )}
              >
                <span className="flex w-full items-center gap-1.5">
                  <OutcomeIcon label={p.label} color={on ? '#9BE15D' : 'currentColor'} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{p.label}</span>
                  {on ? (
                    <span className="wib-check flex size-[15px] shrink-0 items-center justify-center rounded-full bg-[#9BE15D]">
                      <svg aria-hidden="true" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#141413" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m5 12.5 4.5 4.5L19 7.5" />
                      </svg>
                    </span>
                  ) : null}
                </span>
                <span className={cx('mt-1 text-[11.5px] tabular-nums', on ? 'text-bg/70' : 'text-muted')}>{p.winsBack ? `${usd(p.winsBack)} back` : '…'}</span>
                <span className={cx('mt-1.5 block h-[3px] w-full overflow-hidden rounded-full', on ? 'bg-white/20' : 'bg-line')}>
                  <span className="wib-bar block h-[3px] rounded-full" style={{ width: `${Math.max(4, Math.round((p.chance ?? 0) * 100))}%`, background: on ? '#9BE15D' : '#2B6A00' }} />
                </span>
              </button>
            )
          })}
        </div>

        {/* Only after a pick: where the winnings go. */}
        {chosen ? (
          <div className="wib-reveal mt-3">
            <label htmlFor="predict-to" className="text-[11.5px] font-semibold text-muted">
              Where should your cashback go?
            </label>
            <div className="mt-1.5 flex h-10 items-center gap-2 rounded-[11px] border border-line bg-raise pl-2.5 pr-1.5 focus-within:border-fg">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-muted">
                <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18v4" />
                <path d="M3 7.5v10A2.5 2.5 0 0 0 5.5 20H20V9H5.5A2.5 2.5 0 0 1 3 7.5" />
                <circle cx="16" cy="14.5" r="1.2" />
              </svg>
              <input
                id="predict-to"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value)
                  setAttached(false)
                }}
                placeholder="Your Solana wallet address"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-fg outline-none"
              />
              {ready ? (
                <span className="wib-check flex size-[18px] shrink-0 items-center justify-center rounded-full bg-[#9BE15D]">
                  <svg aria-hidden="true" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#141413" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                </span>
              ) : (
                <button type="button" onClick={paste} className="h-7 shrink-0 rounded-[8px] border border-line bg-card px-2.5 text-[12px] font-semibold text-fg">
                  Paste
                </button>
              )}
            </div>
          </div>
        ) : null}

        {err ? <p className="mt-2 text-[12px] text-red">{err}</p> : null}

        <div className="mt-2.5 flex items-center gap-1.5 text-[11.5px] leading-snug text-muted">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2B6A00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
            <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6z" />
            <path d="m9 12 2.2 2.2L15.5 10" />
          </svg>
          <span>
            {chosen
              ? `${chosen.label} is your pick: if it happens, ${chosen.winsBack ? usd(chosen.winsBack) : 'your cashback'} lands in your wallet. ${ready && attached ? 'Locked to this payment.' : 'Only once your payment goes through.'}`
              : `Pick what happens and get cashback if you’re right. Free, paid by ${merchant}.`}
          </span>
        </div>
        <div className="mt-1.5 pl-5 text-[11px] leading-snug text-muted">Cashback is paid in test USDC while this is being tested.</div>
      </div>
    </section>
  )
}

/**
 * Invisible, and always on screen (the order summary): once the payment
 * exists, it attaches the pick saved on this device. The slip itself sits
 * with the ways to pay, which give way to the payment's instructions the
 * moment it's made, so it can't be relied on to do this.
 */
export function PredictAttach({ slug, token }: { slug: string; token?: string }) {
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (!token) return
    let saved: { marketId?: string; address?: string } | null = null
    try {
      saved = JSON.parse(sessionStorage.getItem(keep(slug)) ?? 'null')
    } catch {}
    const address = saved?.address?.trim() ?? ''
    if (!saved?.marketId || !SOLANA.test(address)) return
    const sig = `${token}:${saved.marketId}:${address}`
    if (done.current === sig) return
    done.current = sig
    api('POST', `/pay/p/${token}/predict`, { marketId: saved.marketId, address }).catch(() => {
      done.current = null
    })
  }, [slug, token])
  return null
}
