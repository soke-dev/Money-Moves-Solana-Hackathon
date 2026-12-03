-- Moves If (Solana devnet, test money). New tables only.
CREATE TABLE "if_markets" (
    "id" TEXT NOT NULL,
    "event_key" TEXT NOT NULL,
    "event_title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "market_pda" TEXT NOT NULL,
    "market_id" TEXT NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "pyth_feed" TEXT,
    "threshold" DOUBLE PRECISION,
    "seed_raw" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "winning_side" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "if_markets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "if_markets_market_pda_key" ON "if_markets"("market_pda");
CREATE INDEX "if_markets_event_key_idx" ON "if_markets"("event_key");
CREATE INDEX "if_markets_status_ends_at_idx" ON "if_markets"("status", "ends_at");

CREATE TABLE "if_bets" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "creator_id" TEXT NOT NULL,
    "opponent_id" TEXT NOT NULL,
    "referee_id" TEXT,
    "condition" TEXT NOT NULL,
    "market_id" TEXT,
    "vault_pda" TEXT,
    "stake_raw" BIGINT NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'INVITED',
    "creator_tap" TEXT,
    "opponent_tap" TEXT,
    "referee_tap" TEXT,
    "winner" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "if_bets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "if_bets_creator_id_idx" ON "if_bets"("creator_id");
CREATE INDEX "if_bets_opponent_id_idx" ON "if_bets"("opponent_id");
CREATE INDEX "if_bets_referee_id_idx" ON "if_bets"("referee_id");
CREATE INDEX "if_bets_status_idx" ON "if_bets"("status");

CREATE TABLE "if_positions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "owner_address" TEXT NOT NULL,
    "market_id" TEXT NOT NULL,
    "bet_id" TEXT,
    "kind" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "stake_raw" BIGINT NOT NULL,
    "shares_raw" BIGINT NOT NULL,
    "cashed_raw" BIGINT NOT NULL DEFAULT 0,
    "won_raw" BIGINT NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "business_ref" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "if_positions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "if_positions_user_id_idx" ON "if_positions"("user_id");
CREATE INDEX "if_positions_market_id_idx" ON "if_positions"("market_id");
CREATE INDEX "if_positions_bet_id_idx" ON "if_positions"("bet_id");
CREATE INDEX "if_positions_status_idx" ON "if_positions"("status");

CREATE TABLE "if_rewards" (
    "id" TEXT NOT NULL,
    "sender_id" TEXT NOT NULL,
    "recipient_id" TEXT NOT NULL,
    "referee_id" TEXT,
    "condition" TEXT NOT NULL,
    "amount_raw" BIGINT NOT NULL,
    "onchain_id" BIGINT NOT NULL,
    "reward_pda" TEXT NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "dispute_secs" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "claimed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "if_rewards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "if_rewards_reward_pda_key" ON "if_rewards"("reward_pda");
CREATE INDEX "if_rewards_sender_id_idx" ON "if_rewards"("sender_id");
CREATE INDEX "if_rewards_recipient_id_idx" ON "if_rewards"("recipient_id");
CREATE INDEX "if_rewards_status_idx" ON "if_rewards"("status");
