/**
 * Moves If (Solana devnet, test money): open events and enter official results.
 * Crypto and peg markets settle themselves from Pyth; sport waits for a result here.
 */
import { useCallback, useEffect, useState } from 'react'
import { C } from './ui'
import { Panel } from './business/kit'

const API = import.meta.env.VITE_API_URL || ''
const PYTH = {
  BTC: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43',
  USDT: '2b89b9dc8fdf9f34709a5b106b472f0f39bb6ca9ce04b0fd7f2e971688e2e53b',
  USDC: 'eaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a',
}

type Market = { id: string; eventKey: string; eventTitle: string; category: string; label: string; endsAt: string; status: string; winningSide: string | null; source: string }

function authed(init?: RequestInit): RequestInit {
  const token = localStorage.getItem('mm_admin_token')
  return { ...init, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }
}

const inputCls = 'h-9 rounded-lg px-3 text-[13.5px] outline-none w-full'
const btnCls = 'h-9 px-3.5 rounded-lg text-[13px] font-semibold disabled:opacity-50'

export function MovesIf() {
  const [markets, setMarkets] = useState<Market[] | null>(null)
  const [ready, setReady] = useState(true)
  const [counts, setCounts] = useState<{ bets: number; rewards: number; positions: number } | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [kind, setKind] = useState<'SPORT' | 'CRYPTO' | 'PEG'>('SPORT')
  const [title, setTitle] = useState('')
  const [legs, setLegs] = useState('Home win, Draw, Away win')
  const [ends, setEnds] = useState('')
  const [line, setLine] = useState('')
  // Starting odds for a pool, made real by a house seed: "50, 25, 25" or one % (above the line).
  const [odds, setOdds] = useState('')
  const [seed, setSeed] = useState('')

  const load = useCallback(async () => {
    const r = await fetch(`${API}/api/admin/moves-if`, authed())
    if (!r.ok) return setMsg('Couldn’t load Moves If.')
    const j = await r.json()
    setMarkets(j.markets)
    setReady(j.ready)
    setCounts(j.counts)
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const open = async () => {
    setMsg('')
    setBusy(true)
    try {
      const endsAt = new Date(ends)
      const key = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${endsAt.toISOString().slice(0, 10)}`
      const pct = odds.split(',').map((x) => Number(x.trim())).filter((x) => x > 0)
      const bps = (i: number) => (pct[i] ? Math.min(9900, Math.max(100, Math.round(pct[i] * 100))) : undefined)
      const seedUsd = Number(seed) > 0 ? Number(seed) : undefined
      const body =
        kind === 'SPORT'
          ? { eventKey: key, title, category: 'SPORT', endsAt, source: 'Official result', seedUsd, legs: legs.split(',').map((l, i) => ({ label: l.trim(), initialPriceBps: bps(i) })).filter((l) => l.label) }
          : kind === 'CRYPTO'
            ? { eventKey: key, title, category: 'CRYPTO', endsAt, source: 'Pyth BTC/USD', seedUsd, legs: [{ label: `Above $${Number(line).toLocaleString()}`, threshold: Number(line), pythFeed: PYTH.BTC, initialPriceBps: bps(0) }] }
            : { eventKey: key, title, category: 'PEG', endsAt, source: 'Pyth price feed', legs: [{ label: 'USDT breaks $0.97', threshold: 0.97, pythFeed: PYTH.USDT, initialPriceBps: 100 }, { label: 'USDC breaks $0.97', threshold: 0.97, pythFeed: PYTH.USDC, initialPriceBps: 100 }] }
      const r = await fetch(`${API}/api/admin/moves-if/events`, authed({ method: 'POST', body: JSON.stringify(body) }))
      const j = await r.json()
      if (!r.ok) throw new Error(j.error)
      setMsg(`Opened ${j.markets.length} market${j.markets.length === 1 ? '' : 's'}.`)
      setTitle('')
      await load()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Couldn’t open that.')
    } finally {
      setBusy(false)
    }
  }

  const resolve = async (id: string, side: 'yes' | 'no') => {
    setMsg('')
    const r = await fetch(`${API}/api/admin/moves-if/markets/${id}/resolve`, authed({ method: 'POST', body: JSON.stringify({ side }) }))
    const j = await r.json()
    setMsg(r.ok ? 'Settled.' : j.error)
    await load()
  }

  const close = async (m: Market) => {
    setMsg('')
    const r = await fetch(`${API}/api/admin/moves-if/markets/${m.id}/close`, authed({ method: 'POST' }))
    const j = await r.json()
    setMsg(r.ok ? `Closed ${m.eventTitle}: ${m.label}.` : j.error)
    await load()
  }

  const ended = (m: Market) => new Date(m.endsAt).getTime() < Date.now()
  return (
    <div className="space-y-5">
      <Panel title="Moves If" sub="Open pools (matches and prices), bets between friends, rewards, cover and checkout predictions on Solana devnet, with test money only. A pool: anyone joins until kick-off, winners split the pot. Who sees it: MOVES_IF_USERS (app) and MOVES_IF_BUSINESSES (Business).">
        <div className="px-4 pb-4 text-[13px]" style={{ color: C.dim }}>
          {!ready ? 'Not set up: MOVES_IF_OPERATOR_SECRET is missing.' : counts ? `${counts.bets} bets · ${counts.rewards} rewards · ${counts.positions} positions` : 'Loading…'}
        </div>
      </Panel>

      <Panel title="Open an event">
        <div className="px-4 pb-4 grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <select className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} value={kind} onChange={(e) => setKind(e.target.value as any)}>
            <option value="SPORT">Match pool (you enter the result)</option>
            <option value="CRYPTO">BTC price pool (Pyth)</option>
            <option value="PEG">Stablecoin peg cover (Pyth)</option>
          </select>
          <input className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} placeholder={kind === 'SPORT' ? 'Arsenal vs Chelsea' : kind === 'CRYPTO' ? 'Bitcoin on Friday' : 'Stablecoin cover, December'} value={title} onChange={(e) => setTitle(e.target.value)} />
          {kind === 'SPORT' ? <input className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} value={legs} onChange={(e) => setLegs(e.target.value)} placeholder="Arsenal win, Draw, Chelsea win" /> : null}
          {kind === 'CRYPTO' ? <input className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} value={line} onChange={(e) => setLine(e.target.value)} placeholder="150000" inputMode="decimal" /> : null}
          {kind !== 'PEG' ? (
            <>
              <input className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} value={odds} onChange={(e) => setOdds(e.target.value)} placeholder={kind === 'SPORT' ? 'Starting odds %: 50, 25, 25' : 'Chance it’s above, %: 40'} />
              <input className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="House seed, $: 100" inputMode="decimal" />
            </>
          ) : null}
          <label className="flex flex-col gap-1 text-[11.5px]" style={{ color: C.dim }}>
            {kind === 'SPORT' ? 'Kick-off (entries close)' : kind === 'CRYPTO' ? 'Price checked at' : 'Covered until'}
            <input type="datetime-local" className={inputCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} value={ends} onChange={(e) => setEnds(e.target.value)} />
          </label>
          <button className={btnCls} style={{ background: C.lime, color: '#0a0a0a' }} disabled={busy || !title || !ends} onClick={open}>
            {busy ? 'Opening…' : 'Open event'}
          </button>
        </div>
        {msg ? <p className="px-4 pb-4 text-[13px]" style={{ color: C.text }}>{msg}</p> : null}
      </Panel>

      <Panel title="Markets">
        <div className="px-4 pb-4 space-y-2">
          {markets?.length === 0 ? <p className="text-[13px]" style={{ color: C.dim }}>None yet.</p> : null}
          {(markets ?? []).filter((m) => m.status !== 'CLOSED').map((m) => (
            <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-lg px-3 py-2.5" style={{ border: `1px solid ${C.line}` }}>
              <div className="flex-1 min-w-[220px]">
                <div className="text-[13.5px] font-semibold" style={{ color: C.text }}>{m.eventTitle}: {m.label}</div>
                <div className="text-[12px]" style={{ color: C.dim }}>
                  {m.category} · ends {new Date(m.endsAt).toLocaleString()} · {m.source}
                </div>
              </div>
              <div className="text-[12.5px] font-semibold" style={{ color: m.status === 'RESOLVED' ? C.dim : C.lime }}>
                {m.status === 'CLOSED' ? 'Closed' : m.status === 'RESOLVED' ? `Settled ${m.winningSide === 'yes' ? 'YES' : 'NO'}` : ended(m) ? 'Ended, waiting' : 'Open'}
              </div>
              {m.status === 'OPEN' && m.category !== 'BUSINESS' && !ended(m) ? (
                <button className={btnCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} onClick={() => close(m)}>
                  Close
                </button>
              ) : null}
              {m.status === 'OPEN' && m.category === 'POOL' && ended(m) && !m.source.startsWith('Pyth') ? (
                <button className={btnCls} style={{ background: C.lime, color: '#0a0a0a' }} onClick={() => resolve(m.id, 'yes')}>
                  This won
                </button>
              ) : null}
              {m.status === 'OPEN' && m.category === 'SPORT' && ended(m) ? (
                <div className="flex gap-2">
                  <button className={btnCls} style={{ background: C.lime, color: '#0a0a0a' }} onClick={() => resolve(m.id, 'yes')}>It happened</button>
                  <button className={btnCls} style={{ background: C.raise, color: C.text, border: `1px solid ${C.line}` }} onClick={() => resolve(m.id, 'no')}>It didn’t</button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}
