# Narrative War Room

Local dashboard that tracks where crypto attention and money are moving.

- **Hype vs Money** — compares trading activity (DEX volume) with capital (observed liquidity, market cap) for narratives like AI Agents, Memes, DePIN, RWA, Payments, DeFi, Gaming and Prediction markets. Heatmap, drill-in, quadrant, top movers.
- **Liquidity Radar** — tracks ~350 Solana DEX pools: which pools and sectors gain or lose liquidity, volume up while liquidity falls, pools unusually busy for their size, and a Liquidity Migration Map.
- **Weekly reports** — written automatically (DeepSeek, optional) and saved to `reports/`.

Data: [CoinGecko API](https://www.coingecko.com/en/api) (coins + onchain/GeckoTerminal endpoints).

## Observed vs assumed

CoinGecko has no liquidity history, so the server saves a snapshot every 30 minutes to `data/snapshots.jsonl`. Liquidity changes compare the **same pools** across snapshots. A drop in one pool and a rise in another is shown as a *possible* rotation (dashed arrow), never as a proven flow. Liquidity numbers appear once two snapshots are at least 20 minutes apart, and history only builds while the server runs.

## Run

Requires Node 20.6+ (uses `--env-file`). No dependencies.

```bash
cp .env.example .env   # add your keys
npm start              # http://localhost:8787
npm test
```

API keys stay on the server; the browser never sees them. The server listens on 127.0.0.1 only.

Not financial advice.
