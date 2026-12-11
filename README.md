# Narrative War Room

A live dashboard that shows where crypto attention and money are moving, and whether the money backs up the hype.

Crypto narratives rise and fall fast. A sector can trend on social media and in DEX volume while real capital quietly leaves. Narrative War Room puts trading activity next to capital for each narrative, so you can tell a real rotation from noise.

## Features

### Hype vs Money

Tracks narratives including AI Agents, AI, Memes, Pump.fun, Animal memes, DeFi, DePIN, RWA, Payments, Gaming and Prediction markets.

- **Headline cards:** total crypto market cap, how many narratives are rising, share of tokens up this week, narratives where hype is ahead of money, and tracked Solana DEX liquidity.
- **Narrative heatmap:** sized by market cap, DEX volume or DEX liquidity and shaded by 7 day change. Click a narrative to see its tokens.
- **Detail panel:** 7 day market cap curve, Hype and Money gauges, a plain language insight, key numbers and top tokens.
- **Hype vs money map:** every narrative placed by trading activity (hype) against capital (money), with four zones: hype ahead of money, money confirms hype, quiet accumulation and cooling off. A ranked list shows the biggest gaps.
- **All narratives table:** sortable, filterable by verdict, with market cap, 7 day change, DEX volume change, liquidity change, new pools and breadth.
- **Top movers** with 7 day price charts, and a **market backdrop** with BTC and ETH dominance.

### Liquidity Radar (Solana)

Tracks about 350 Solana pools across Raydium, Meteora, PumpSwap and other DEXs, tagged by sector.

- Pools attracting liquidity and pools losing it.
- Pools where volume is rising while liquidity falls, a sign of thin, risky markets.
- Pools unusually busy for their size (high turnover).
- Which sectors are attracting liquidity, and the newest Solana pools.
- **Liquidity Migration Map:** an interactive network graph. Sectors are hubs and pools link to them. Drag, zoom, hover to trace links, click for details. Moving dots show trading activity: direction follows buys against sells, speed follows turnover.

### Weekly reports

A weekly narrative report written by DeepSeek AI from the latest data, with a template fallback when no AI key is set. Reports are saved as Markdown in `reports/` and readable in the app.

## How it works

- **Data:** [CoinGecko API](https://www.coingecko.com/en/api), using market endpoints (categories, coins, global) and onchain endpoints (categories, pools, Solana trending and new pools).
- **Server:** a dependency-free Node server refreshes data every 30 minutes, computes verdicts and gauges, and serves the UI and a small JSON API.
- **UI:** React + Vite with [Arc](https://uiarc.dev) components, d3-force for the network graph, dark and light themes.
- **Security:** API keys stay on the server. Admin actions (manual refresh, writing a report) need an admin token when deployed publicly.

## Run

Requires Node 22.9+. The server has no dependencies; the UI is React + Vite in `web/`, built with [Arc](https://uiarc.dev) components.

```bash
cp .env.example .env   # add your keys
npm run build          # builds web/ into web/dist
npm start              # http://localhost:8787
npm test
```

For UI work, run `npm start` and `npm run dev` together: Vite serves on http://localhost:5173 and proxies `/api` to the server.

API keys stay on the server; the browser never sees them. Locally the server listens on 127.0.0.1 only.

Not financial advice.

## Deploy on Railway

1. Create a service from this repo (or `railway up`).
2. Add a **volume** mounted at `/data`.
3. Set variables: `COINGECKO_API_KEY`, `COINGECKO_PLAN`, `DEEPSEEK_API_KEY` (optional), `HOST=0.0.0.0`, `DATA_DIR=/data`, `ADMIN_TOKEN` (long random string).
4. Generate a public domain.

When public, the Refresh and "write report" buttons ask for `ADMIN_TOKEN`; without it set they are disabled. Data still refreshes automatically every 30 minutes.
