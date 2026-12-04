<div align="center">
  <img src="docs/logo.png" alt="Money Moves" width="72" />
  <h1>Moves If</h1>
  <p><strong>Prediction markets where people already spend money.</strong></p>
  <p>
    Inside <a href="https://usemoneymoves.xyz">Money Moves</a>, a live self-custodial stablecoin app,
    and at its businesses' checkouts, where a customer's purchase becomes a free pick paid for by the business.
  </p>
  <p>
    Solana Perps &amp; Prediction Markets Hackathon · Main track · <strong>Consumer: markets inside the apps people already use</strong>
  </p>
  <p>
    <a href="https://apps.apple.com/app/id6785696053">App Store</a> ·
    <a href="https://play.google.com/store/apps/details?id=xyz.usemoneymoves.app">Google Play</a> ·
    <a href="https://business.usemoneymoves.xyz">Money Moves Business</a> ·
    <a href="https://docs.usemoneymoves.xyz">Business docs</a> ·
    <a href="https://usemoneymoves.xyz">Website</a>
  </p>
</div>

> **About this repository.** Money Moves is a live product in a private monorepo. This repository is the Moves If part of it, extracted with its full commit history (every commit since the first one on 3 December 2026) and kept at the same paths. The three Solana programs build and deploy from here on their own. The server, dashboard and app files are the Moves If parts of larger Money Moves services: they are here to read and review, and run inside Money Moves.

## Get Money Moves

| | |
|---|---|
| **Mobile app (iOS)** | [App Store](https://apps.apple.com/app/id6785696053) |
| **Mobile app (Android)** | [Google Play](https://play.google.com/store/apps/details?id=xyz.usemoneymoves.app) |
| **Money Moves Business** | [business.usemoneymoves.xyz](https://business.usemoneymoves.xyz) · [create a business account](https://business.usemoneymoves.xyz/signup) |
| **Business API docs** | [docs.usemoneymoves.xyz](https://docs.usemoneymoves.xyz) |
| **Website** | [usemoneymoves.xyz](https://usemoneymoves.xyz) |

Moves If is switched on for a list of testers while it runs on devnet, so a new account will not see it yet. The pitch and technical videos show every flow end to end.

---

## The wedge

Prediction markets on Solana are good; getting ordinary people to them is the hard part. They need a new wallet, a bridge, a reason to show up and money they are willing to risk.

Moves If puts markets where none of that is needed:

- **At the checkout.** A business shows a "cashback if you call it" slip next to its ways to pay. The customer picks an outcome, pays as usual, and a share of the order backs their pick from the business's own on-chain pot. Right, and USDC lands in their wallet. Wrong, and they lost nothing. The business gets a reason to be chosen and a reason to come back.
- **In the app.** People who already hold USDC in Money Moves can back a call on a match or a price in two taps, from the balance they already have, with no SOL needed.

**Pick one wedge and make it excellent:** ours is consumer distribution. The market designs, resolution and creation tools below exist to serve it.

| Brief | How Moves If answers it |
|---|---|
| **Consumer:** markets inside the apps people already use | Lives inside a live stablecoin app and a business payments platform. No new wallet, bridge or onboarding. |
| Prediction markets: new market designs | Merchant-funded cashback predictions; open pools that pay winners by stake and refund when nobody is right. |
| Prediction markets: resolution and oracles | Price markets settle from Pyth's on-chain price accounts, by anyone, with a one-hour staleness guard. |
| Prediction markets: tools for creating markets | Businesses create, price, cap and settle their own predictions from a dashboard, signing with their own wallet. |

---

## Contents

1. [What Moves If is](#what-moves-if-is)
2. [What people can do with it](#what-people-can-do-with-it)
3. [Architecture](#architecture)
4. [On-chain programs](#on-chain-programs)
5. [Markets: pm-AMM](#markets-pm-amm)
6. [Settlement: Pyth on chain](#settlement-pyth-on-chain)
7. [Network, tokens and RPC](#network-tokens-and-rpc)
8. [Trust model](#trust-model)
9. [Repository layout](#repository-layout)
10. [Running it locally](#running-it-locally)
11. [Building and deploying the programs](#building-and-deploying-the-programs)
12. [Tests](#tests)
13. [API reference](#api-reference)
14. [Status and limits](#status-and-limits)
15. [Credits](#credits)

---

## What Moves If is

Moves If is the prediction-market layer of Money Moves: money locked on chain against an outcome that has not happened yet, a match result or a price, which moves by itself once it does.

It runs inside Money Moves, an app people already use to hold and spend stablecoins, and inside Money Moves Business, which businesses use to get paid. The people using it already hold USDC in a self-custodial wallet, so there is no new wallet, no bridge and no onboarding.

Every market is settled by a Solana program. Money Moves pays network fees and rent so nobody needs SOL, but it cannot move anyone's money and, for business predictions, cannot even create or decide one.

## What people can do with it

**The two flagship flows**

| Feature | What happens | Engine |
|---|---|---|
| **Win it back** (at checkout) | A business runs its own predictions from its own on-chain pot. At checkout the customer picks an outcome, and a share of the order backs that pick. Call it right and the program pays them cashback in USDC; call it wrong and they've lost nothing. | `moves-if-pot` (ours) + pm-AMM |
| **Back a call** (in the app) | Anyone puts USDC on an outcome of a match or price until kick-off. Everyone who picked the winner shares the whole pot in proportion to their stake. Nobody right means everyone is refunded. | `moves-if-pool` (ours) |

**Also on the same engine**, showing it is general:

| Feature | What happens | Engine |
|---|---|---|
| **Cover** | Protection against a stablecoin losing its peg: buy outcome shares that pay if USDC or USDT trades below a line. Cash out any time by selling shares back. | pm-AMM market |
| **Bet a friend** | Two people stake on opposite sides, optionally with a referee. The winner takes the pot. Disagreement with no referee voids it and both are refunded. | pm-AMM bet vault |

The repository also contains **Rewards** (`moves-if-reward`), a conditional payment rather than a market: money locked for someone that they get only if they do what they said, with a dispute window and a referee. It is documented below for completeness.

### Win it back, step by step

1. The business owner funds a pot that only their own wallet controls (`moves-if-pot`).
2. They create a prediction such as "Arsenal vs Chelsea", with starting odds, a minimum order to see it and a cap on total payouts. The program opens one pm-AMM market per outcome, owned by the pot's program-derived agent, and seeds it from the pot.
3. A customer opens the business's checkout. A "cashback if you call it" slip shows each outcome and what it would pay back for this order size.
4. Once the payment is confirmed, the operator places the pick. The program enforces the owner's per-order limit and only allows the business's own predictions.
5. The owner signs the result, or for price predictions anyone submits Pyth's on-chain price after the end time. The program withdraws the liquidity, resolves the markets, redeems winning shares and **reserves** what customers are owed.
6. Anyone can trigger payment, and the program pays each winning pick only to the customer address recorded with it. The owner can never withdraw reserved winnings.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    APP[Money Moves app<br/>Expo / React Native]
    DASH[Business dashboard<br/>React + Vite]
    CHK[Hosted checkout]
    ADMIN[Admin console]
  end

  subgraph Servers
    API[App backend<br/>Express + Prisma]
    BAPI[Business API<br/>Express + Prisma]
    W[Worker<br/>settles, pays, refunds]
  end

  subgraph Solana devnet
    POOL[moves-if-pool]
    POT[moves-if-pot]
    RWD[moves-if-reward]
    AMM[pm-AMM]
    PYTH[Pyth price accounts]
  end

  APP -->|prepare, sign, submit| API
  ADMIN --> API
  DASH -->|owner signs| BAPI
  CHK --> BAPI
  BAPI -->|signed internal link| API
  API --> POOL & POT & RWD & AMM
  W --> POOL & POT & AMM
  POT -->|CPI: create, seed, swap, resolve, redeem| AMM
  POOL -.reads.-> PYTH
  POT -.reads.-> PYTH
```

**How a transaction is made.** The server builds every transaction with the operator as fee payer and signs its part. The client signs only the message with the user's own embedded wallet key, and the server sends it. If the user's wallet would need rent for a new account, the same transaction tops it up to 0.005 SOL from the operator, so a user with no SOL never gets stuck.

**What the worker does** (`backend/src/lib/moves-if/worker.ts`): settles price pools and price predictions from Pyth after their end time, pays winning pool entries and business picks, refunds pools nobody won, keeps a Cover market open, and sends a notification to everyone in a bet, pool or reward whenever it changes.

## On-chain programs

All three are native Solana programs (`solana-program` 2.2, no framework), written for this hackathon and deployed to **devnet**. Source is in [`programs/`](programs).

| Program | Address | Source |
|---|---|---|
| Business pots | [`9pc2b3cfEAFwvCanC5jEWRBHnVdRvfKEue3KzXuguV77`](https://explorer.solana.com/address/9pc2b3cfEAFwvCanC5jEWRBHnVdRvfKEue3KzXuguV77?cluster=devnet) | [`programs/moves-if-pot`](programs/moves-if-pot/src/lib.rs) |
| Open pools | [`2BrUcCUG11Jnu1EBHZXtfKx68joBLMeBV1huMdczHyk4`](https://explorer.solana.com/address/2BrUcCUG11Jnu1EBHZXtfKx68joBLMeBV1huMdczHyk4?cluster=devnet) | [`programs/moves-if-pool`](programs/moves-if-pool/src/lib.rs) |
| Rewards escrow (supporting) | [`4PvWiyP22zRYQPYw2veVYq4rVzReMsM9ZpDxbMVj7xxb`](https://explorer.solana.com/address/4PvWiyP22zRYQPYw2veVYq4rVzReMsM9ZpDxbMVj7xxb?cluster=devnet) | [`programs/moves-if-reward`](programs/moves-if-reward/src/lib.rs) |

### `moves-if-pot`: business prediction pots

Per business: `pot ["pot", business]`, `agent ["agent", business]`, `vault ["vault", pot]`, `pred ["pred", market]`, `pick ["pick", pot, order]`. The **agent** is an address only this program can sign for. It owns the vault and the market shares, is the pm-AMM market authority, and signs every pm-AMM call by CPI.

| # | Instruction | Who signs | What it does |
|---|---|---|---|
| 0 | `init_pot` | operator (for the owner) | Creates the business's pot, agent and vault, with a per-order limit. |
| 1 | `set_max` | owner | Changes the most one order can put on a pick. |
| 2 | `withdraw` | owner | Takes money out, never more than the balance less reserved winnings. |
| 3 | `create_prediction` | owner | Creates a pm-AMM market (CPI) with the agent as authority, at the owner's starting price, settled by the owner or by a Pyth feed. |
| 4 | `seed` | owner | Adds liquidity to a prediction from the pot. |
| 5 | `place_pick` | operator | Buys outcome shares for a customer's order: only this business's predictions, never above the owner's per-order limit, at most once per order. |
| 6 | `settle` | owner, or anyone with Pyth | After the end time: withdraws the pot's liquidity, resolves the market, redeems winning shares into the vault, and reserves what customers are owed. |
| 7 | `pay_pick` | anyone | Pays one winning pick, only to the recorded customer. |

### `moves-if-pool`: open pools

One pot per match or price, 2 to 8 outcomes. Winners are paid `pot × stake / winning total`.

| # | Instruction | Who can call it | What it does |
|---|---|---|---|
| 0 | `create` | authority | Opens a pool: outcomes, entry close time (kick-off), settle time, and optionally a Pyth feed and price line. |
| 1 | `enter` | anyone | Stakes USDC on one outcome before entries close. |
| 2 | `settle` | authority (match), anyone (price) | Sets the winning outcome. Price pools read Pyth's `PriceUpdateV2` account and refuse a price older than an hour. |
| 3 | `claim` | anyone | Pays one entry, only to its owner: share of the pot if it won, the stake back if nobody won. |
| 4 | `void` | anyone | Never settled 7 days after its settle time: every stake comes back. |
| 5 | `cancel` | authority | Calls it off: every stake comes back. |

Accounts: `pool ["pool", authority, pool_id]`, `vault ["vault", pool]`, `entry ["entry", pool, owner, outcome]`. Rent is paid by the fee payer and returned to it when accounts close.

A pool can open with **starting odds**: the operator enters a house seed split by weight across outcomes (for example 50/25/25). The seed is an ordinary entry, paid out or refunded under the same rules.

### `moves-if-reward`: conditional rewards (supporting)

| # | Instruction | Who | What it does |
|---|---|---|---|
| 0 | `create` | sender | Locks USDC for a recipient with a deadline, a dispute window and an optional referee. |
| 1 | `release` | sender | Pays the recipient now. |
| 2 | `claim` | recipient | Says "I did it", which opens the dispute window. |
| 3 | `dispute` | sender | Disputes a claim inside the window. |
| 4 | `collect` | anyone | Undisputed claim after the window: pays the recipient. |
| 5 | `rule` | referee | Decides a disputed claim. |
| 6 | `refund` | anyone | Past the deadline with no undisputed claim: back to the sender. |

Accounts: `reward ["reward", sender, reward_id]`, `vault ["vault", reward]`.

## Markets: pm-AMM

Cover, friends bets and business predictions trade on **pm-AMM** ([`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`](https://explorer.solana.com/address/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet)), a prediction-market AMM on Solana with YES and NO outcome tokens, USDC collateral and a 2% trading fee.

- **Binary markets**: one per outcome (`initialize_market` with an initial price in basis points), so a three-way match is three markets.
- **Liquidity**: `deposit_liquidity` sets how far a trade moves the price. It is withdrawn before `resolve_market`, which refuses withdrawals afterwards.
- **Trading**: `swap` in six directions. Cash out is selling shares back. Quotes use the SDK's `estimateSwapOutput` with the fee taken first.
- **Bet vaults**: `initialize_bet_vault`, `bet_commit`, `launch_bet_vault`, `resolve_bet_vault`, `claim_bet`, `void_bet_vault` power "Bet a friend".
- **Compute**: a liquidity deposit costs about 572k compute units, so those transactions request 1.4M.

The pot program calls pm-AMM by CPI with the agent PDA as signer: `initialize_market`, `deposit_liquidity`, `swap`, `withdraw_liquidity`, `resolve_market` and `claim_winnings`. Clients use `@pm-amm/sdk` on the server.

## Settlement: Pyth on chain

Price pools and price predictions settle from **Pyth's push oracle accounts on Solana**, never from a server-side price.

- Price account: the PDA of `[shard 0, feed id]` under `pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT`, owned by the Pyth receiver `rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ`.
- The programs check the account owner and the feed id inside the `PriceUpdateV2` message, and refuse a price published more than an hour before the end time.
- Feeds in use:
  - BTC/USD `e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43`
  - SOL/USD `ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d`
- Anyone can send the settle transaction. The worker does it automatically after the end time.

## Network, tokens and RPC

| | |
|---|---|
| Cluster | Solana **devnet** |
| Collateral | Mock USDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`, 6 decimals, from the pm-AMM devnet faucet |
| RPC | Any devnet RPC via `MOVES_IF_RPC_URL`. Production uses a dedicated Helius devnet endpoint; `https://api.devnet.solana.com` works for local runs. |
| Fee payer | One operator wallet pays fees and rent. It holds only devnet SOL and test USDC. |
| Other programs | Metaplex Token Metadata (outcome token names), SPL Token, Associated Token |

## Trust model

What each party can and cannot do. Every "cannot" is enforced by a program, not by our servers.

| | Can | Cannot |
|---|---|---|
| **Money Moves operator** | Pay fees and rent; open and settle open pools (authority); place a business pick within that business's limit; resolve friends bets only on what the players and referee tap. | Withdraw a business's pot; create, change or settle a business's prediction; pay a pick or pool entry to anyone but its owner; take a cut of a pool. |
| **Business owner** | Fund, withdraw, set limits, create and settle their own predictions. | Withdraw winnings reserved for customers; settle a price prediction their own way. |
| **Customer / player** | Enter, cash out (pm-AMM), claim, collect. | Enter after kick-off; be paid twice. |
| **Anyone** | Send Pyth settlement for price markets; trigger payouts and refunds. | Redirect any payout. |

Open pools rely on the authority to enter match results; price pools and price predictions do not. A pool never settled is voidable by anyone after 7 days, so funds cannot be locked forever.

## Repository layout

Paths match the Money Moves monorepo, so each file sits where it runs.

```
programs/
  moves-if-pool/        open pools program (Rust)
  moves-if-pot/         business prediction pots program (Rust)
  moves-if-reward/      rewards escrow program (Rust)
backend/                app API (Express, Prisma, PostgreSQL): the Moves If parts
  prisma/migrations/20261203120000_moves_if/   the Moves If tables
  src/lib/moves-if/
    config.ts           cluster, mint, operator, pm-AMM id
    tx.ts               prepare / sign / submit, rent top-up
    markets.ts          pm-AMM markets, quotes, resolve
    bets.ts             friends bets (pm-AMM bet vaults)
    open-pools.ts       open pools service
    pool-program.ts     pool instruction builders and decoders
    pots.ts             business pots service
    pot-program.ts      pot instruction builders and decoders
    rewards.ts          rewards service
    reward-program.ts   reward instruction builders and decoders
    pyth.ts             Pyth price account reads
    notify.ts           push notifications for every change
    worker.ts           settle, pay, refund, keep Cover open
  src/routes/
    moves-if.ts         app endpoints
    moves-if-internal.ts  Business API endpoints (signed link)
    admin-moves-if.ts   admin console endpoints
  src/scripts/moves-if-*.ts   devnet end-to-end tests
business-api/           Business API (Moves If parts): checkout offer, picks, limits
  src/lib/moves-if.ts
  src/routes/moves-if.ts
business/               business dashboard and hosted checkout
  src/pages/win-it-back.tsx      Promos & Ads > Win it back
  src/components/PredictCard.tsx the checkout cashback slip
web/                    admin console
  src/pages/admin/MovesIf.tsx    open pools, markets, settle, close
app/if/                 mobile screens: home, bet, reward, cover, detail, mine, faq
components/if/          shared mobile UI for Moves If
services/moves-if.ts    mobile API client
app/dev-if.tsx          development preview of every Moves If screen
assets/images/          the Moves If and Cover artwork
```

## Running it

**From this repository** you can build, deploy and inspect the three programs on devnet (see [Building and deploying the programs](#building-and-deploying-the-programs)), and read every transaction the live product sends on the Solana explorer.

**The full product** (backend, worker, Business API, dashboard, admin console and mobile app) runs inside the Money Moves monorepo. The steps below are how it is set up there, kept so reviewers can see exactly what each service needs.

### Prerequisites

- Node.js 20 or newer and npm
- PostgreSQL 14 or newer
- For the programs: Rust, the Solana CLI (Agave 2.x) and `cargo build-sbf`
- For the mobile app: Expo tooling and an Android emulator, iOS simulator or Expo Go

### 1. A devnet operator wallet

```bash
solana-keygen new -o operator.json
solana config set --url devnet
solana airdrop 2 $(solana-keygen pubkey operator.json)   # or faucet.solana.com
```

Get test USDC for it from the pm-AMM devnet faucet (`https://pm-amm-devnet.vercel.app/api/faucet`, 1,000 per hour per wallet).

### 2. App backend

```bash
cd backend
cp .env.example .env        # fill in DATABASE_URL, JWT secrets and the Moves If block
npm install
npx prisma migrate deploy
npm run dev                 # http://localhost:4000
```

The Moves If settings in `backend/.env`:

```bash
MOVES_IF_RPC_URL=https://api.devnet.solana.com
MOVES_IF_OPERATOR_SECRET=[...]      # contents of operator.json, or a base58 secret
MOVES_IF_REWARD_PROGRAM_ID=4PvWiyP22zRYQPYw2veVYq4rVzReMsM9ZpDxbMVj7xxb
MOVES_IF_POT_PROGRAM_ID=9pc2b3cfEAFwvCanC5jEWRBHnVdRvfKEue3KzXuguV77
MOVES_IF_POOL_PROGRAM_ID=2BrUcCUG11Jnu1EBHZXtfKx68joBLMeBV1huMdczHyk4
MOVES_IF_USERS=alice,bob             # usernames who see Moves If, or * for everyone
BUSINESS_LINK_SECRET=<32+ random characters>   # the same value in the Business API, e.g. openssl rand -hex 32
```

The worker starts with the API and logs `[MOVES-IF] worker started (devnet)`.

### 3. Business API and dashboard

```bash
cd business-api
cp .env.example .env        # DATABASE_URL (its own database), APP_API_URL=http://localhost:4000,
                            # BUSINESS_LINK_SECRET (same as above), MOVES_IF_BUSINESSES=<business id or *>
npm install
npx prisma migrate deploy
npm run dev

cd ../business
npm install
npm run dev                 # dashboard; Promos & Ads > Win it back
```

### 4. Admin console

```bash
cd web
npm install
VITE_API_URL=http://localhost:4000 npm run dev   # Moves If page: open pools, settle, close
```

### 5. Mobile app

```bash
npm install                 # repository root
npx expo start              # Finance > Moves If
```

A development build talks to production by default. To use your own backend, set `USE_PROD = false` in `services/api.ts` and put your machine's LAN address in `LOCAL_API`.

### A five-minute demo

**At the checkout (the wedge):**

1. In the dashboard, open **Promos & Ads > Win it back**, fund the pot and create a prediction such as "Arsenal vs Chelsea" with starting chances `50, 25, 25`. Then press **Show at checkout**.
2. Open the business's payment link. The "cashback if you call it" slip sits under the ways to pay. Pick an outcome, enter a Solana address and pay.
3. Settle the prediction from the dashboard. The customer's cashback arrives at that address, and the pick shows its transaction on the explorer.

**In the app:**

4. In the admin console, open a pool for the same kind of event with odds `50, 25, 25` and a $20 house seed.
5. In the app, open **Moves If > Back a call** and enter the pool with two accounts on different outcomes.
6. Settle it in the admin console. Winners are paid by the worker within a minute.

## Building and deploying the programs

```bash
cd programs/moves-if-pool        # same for moves-if-pot and moves-if-reward
cargo build-sbf                  # target/deploy/moves_if_pool.so
solana program deploy target/deploy/moves_if_pool.so \
  --program-id <keypair.json> --url devnet --keypair operator.json
```

If you deploy your own copies, set the three `MOVES_IF_*_PROGRAM_ID` variables to your addresses. The pot program has the pm-AMM and Pyth receiver addresses compiled in (`PM_AMM`, `PYTH_RECEIVER` in `lib.rs`).

## Tests

End-to-end tests run against **devnet** with real transactions and test USDC, from the Money Moves backend. They need `MOVES_IF_OPERATOR_SECRET` and a funded operator, and the service tests also need a database.

```bash
cd backend
npx tsx src/scripts/moves-if-pool-e2e.ts                 # pools: stake-weighted payout, refund, Pyth settle, cancel, guards
npx tsx src/scripts/moves-if-open-pools-service-e2e.ts   # pools through the service layer and database
npx tsx src/scripts/moves-if-pot-e2e.ts                  # business pot: create, seed, pick, settle, pay, guards
npx tsx src/scripts/moves-if-pots-service-e2e.ts         # business pot through the service layer
npx tsx src/scripts/moves-if-e2e.ts                      # pm-AMM markets, bets, rewards
npx tsx src/scripts/moves-if-nosol-commit.ts             # a wallet with 0 SOL can still commit to a bet
```

Guards the tests check include: late entries, a stranger creating or settling, settling early, a Pyth account for another feed, a pick over the per-order limit, a second pick for the same order, paying the wrong wallet, paying twice and the owner withdrawing winnings reserved for customers.

## API reference

App (`/api/moves-if`, signed-in users on the tester list):

| Method | Path | Purpose |
|---|---|---|
| GET | `/access`, `/balance`, `/events`, `/mine` | Who can use it, test USDC balance, open pools and markets, your positions |
| POST | `/balance/top-up` | Test USDC from the faucet |
| GET | `/quote` | What a stake would win right now |
| POST | `/pools/:id/enter` | Enter an open pool |
| POST | `/bets`, `/bets/:id/join`, `/bets/:id/decline`, `/bets/:id/tap`, `/bets/:id/claim` | Bet a friend |
| POST | `/positions/:id/cash-out`, `/positions/:id/collect` | Sell shares back, collect winnings |
| POST | `/shield` | Buy Cover |
| POST | `/rewards`, `/rewards/:id/:action` | Create, claim, dispute, release, rule, refund |
| POST | `/submit` | Send a transaction the user has signed |
| GET | `/people/:username`, `/onchain/:address` | Username check, on-chain account and transaction |

Business API (`/api/businesses/:id/moves-if`, dashboard members): `GET /`, `PUT /promo`, `POST /events/edit`, `POST /pot/prepare`, `POST /pot/submit`, `POST /pot/faucet`. Public checkout: `GET /api/pay/offer/:slug?amount=` and `GET|POST /api/pay/p/:token/predict`.

## Status and limits

- **Devnet and test USDC only.** No real money is at risk, and nothing in this feature touches a mainnet key.
- **Gated.** In production, Moves If is visible only to usernames in `MOVES_IF_USERS` and businesses in `MOVES_IF_BUSINESSES`.
- **Match results are entered by a person.** Open pools for matches trust the pool authority to enter the official result; price pools do not.
- **Business prediction odds and end time are fixed on chain** when created. The title, outcome names (until the first pick), minimum order and payout cap can be edited, and a prediction can be removed from checkout at any time.
- **Upgrade authority.** The programs are upgradeable by our deploy key during the hackathon. A mainnet release would freeze or hand the authority to a multisig and go through an audit.

## Credits

- [pm-AMM](https://pm-amm-devnet.vercel.app): the prediction-market AMM and bet vaults Moves If trades on.
- [Pyth Network](https://pyth.network): on-chain prices that settle price pools and predictions.
- [Solana](https://solana.com), [Metaplex](https://metaplex.com) Token Metadata, SPL Token.

Built by the Money Moves team. The rest of this repository is the Money Moves product: the mobile app, the Business platform and their APIs.
