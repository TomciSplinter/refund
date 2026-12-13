# Refund Pad

A Solana memecoin launchpad where a coin that fails to bond refunds its buyers.

There is no selling before a coin bonds. Every buy is recorded as a position
(SOL paid, tokens reserved) and the SOL sits in the launch's escrow account.
The only exit before bonding is a refund of your own SOL, so the escrow always
equals the sum of open positions. When the curve sells out, the program itself
creates a Raydium pool from the escrow and burns the LP tokens.

## What's in here

| Folder | What it is |
|---|---|
| `programs/refund_pad` | The on-chain program (Rust, Anchor 0.31) |
| `tests` | Program tests, run in a local Solana VM with Raydium's pool program loaded |
| `sdk` | TypeScript client shared by everything below: addresses, curve math, instructions, events |
| `server` | Indexer, HTTP API, image and metadata hosting, and the keeper bot |
| `web` | The site (React + Vite) |
| `scripts` | Local node, setup, demo data, the end-to-end check, and the browser click-through |
| `brand` | The banner, profile pictures and logo mark |

## Lifecycle of a coin

| State | What can happen |
|---|---|
| **Active** | `buy` along the curve. Owners can `refund` early for a fee, except in the final lock window. After the deadline anyone can trigger `refund` for any position. |
| **Graduated** | The buy that sells the last curve token flips the launch here. Anyone can call `migrate`: it takes the graduation fee, creates the Raydium CPMM pool straight from escrow, and burns every LP token. If no pool exists after the grace period, full no-fee refunds reopen and `migrate` is blocked. |
| **Migrated** | The pool is live. Anyone can trigger `claim_tokens` to deliver a buyer's tokens. |

Each launch has three accounts: `launch` (state), `escrow` (a system-owned
address holding the SOL, owning the token vault, and acting as pool creator),
and the token `vault`. No wallet, including the admin's, can move escrowed SOL
or tokens; only the rules above can.

## Default terms

Set at `initialize_config`; every launch keeps a copy of the terms it was
created under.

| Setting | Value |
|---|---|
| Supply | 1,000,000,000 (6 decimals, Token-2022 with on-mint metadata) |
| On the curve / to the pool | 793.1M / 206.9M |
| Virtual reserves | 21.176 SOL / 1,073M tokens |
| SOL to bond | about 60 (mainnet beta: about 20) |
| Time to bond | 24 hours |
| Early-exit fee | 3% |
| Failed-launch refund fee | 1% |
| Graduation fee | 2% of escrow |
| Launch fee | 0.02 SOL |
| Exit lock before deadline | 1 hour |
| Grace period for pool creation | 24 hours |
| Pool rent reserve | 0.05 SOL (about 0.042 is used; the rest goes to the fee wallet) |

Hard caps in code: refund and graduation fees at most 10%, launch fee at most
1 SOL. The pool program is pinned to Raydium CPMM in code (the admin can only
choose its fee tier), and pausing stops new launches and buys while refunds
stay open. At graduation the pool receives the escrow minus the graduation fee,
Raydium's own pool-creation fee (0.15 SOL on mainnet, read live from Raydium's
config) and the rent reserve: about 58.6 of 60 SOL.

## Run it locally

Needs Node 22+, Rust, and the Solana CLI (2.2 or newer).

```
npm install
cargo build-sbf --manifest-path programs/refund_pad/Cargo.toml
# for a devnet deploy instead: add `-- --features devnet` (pins devnet Raydium)
# mainnet only accepts SBPF v3 programs (SIMD-0500): build deploys with the
# Solana 4.x tools, `cargo-build-sbf --arch v3` (the local tests run any version)

npm run localnet           # terminal 1: local node with Refund Pad + Raydium loaded
npm run localnet:setup     # terminal 2: wallets and configs (re-run to reset terms)

DATA_DIR=.localnet/data KEEPER_KEYPAIR=.localnet/keeper.json npm run server   # terminal 2
npm run seed               # terminal 3: four demo coins
npm run web                # terminal 3: the site, http://localhost:5173
```

Point a wallet at `http://127.0.0.1:8899` and airdrop yourself SOL
(`solana airdrop 100 <address> -u localhost`) to click through it.

For a quick failing launch, shorten the terms:
`DURATION_SECS=120 EXIT_LOCK_SECS=10 npm run localnet:setup`.

## Tests

```
cargo test        # 13 program tests (build the program first)
npm run typecheck
npm run e2e       # with `npm run localnet` running; about 2 minutes
npm run ui-check  # with the node, server and a built site running (see the script's header)
```

`cargo test` covers the curve math, refunds, fee caps, solvency under 150
random buys and exits, and graduation into a real Raydium pool followed by a
swap on it.

`npm run e2e` starts the real server and keeper and plays two coins through
them with real transactions: one misses its deadline and the keeper refunds
everyone; one bonds and the keeper creates the pool and delivers the tokens.
It checks balances to the lamport and that the API reports all of it.

`npm run ui-check` drives the built site in Chrome with a throwaway wallet
that announces itself the way Phantom or Solflare do. It connects through the
site's wallet picker, buys, exits early and launches a coin with a first buy,
all through the real buttons, and checks the chain after each step.

The Raydium program used in tests (`tests/fixtures/raydium_cp_swap_localnet.so`)
is built from github.com/raydium-io/raydium-cp-swap at commit `3d69122` with
its `localnet` feature, so a local key can create a fee tier. Everything else
about it is the stock program.

## Deploying

1. Generate your own program keypair and sync the id:
   `solana-keygen new -o target/deploy/refund_pad-keypair.json`, then put the
   new id in `programs/refund_pad/src/lib.rs` (`declare_id!`) and
   `Anchor.toml`, rebuild, and regenerate the IDL (below).
2. Deploy: `solana program deploy target/deploy/refund_pad.so`.
3. Initialize right away (the first caller becomes admin):

   ```
   RPC_URL=<rpc> ADMIN_KEYPAIR=<path> FEE_RECIPIENT=<funded wallet> \
   POOL_PROGRAM=devnet npx tsx scripts/init-config.ts
   ```

   Use `POOL_PROGRAM=mainnet` on mainnet. The script prints the Raydium fee
   tier it found before sending anything. Add `--update` to change settings
   later.
4. Run the server with `RPC_URL`, `PUBLIC_URL`, `CORS_ORIGIN` and
   `KEEPER_KEYPAIR` set (`server/.env.example`), and build the site with
   `VITE_RPC_URL`, `VITE_API_URL`, `VITE_CLUSTER` (`web/.env.example`).

Regenerating the IDL after program changes (Anchor CLI 0.31.1):

```
RUSTUP_TOOLCHAIN=stable anchor idl build -p refund_pad \
  -o target/idl/refund_pad.json -t target/types/refund_pad.ts
cp target/idl/refund_pad.json target/types/refund_pad.ts sdk/src/idl/
```

`Cargo.lock` pins a few crates to versions the Solana 2.2 toolchain can
compile. Keep it.

## Deploying the site on Vercel

Import this repository in Vercel. It works with the project's Root Directory
set to either the repository root or `web`: each has a `vercel.json` that sets
the build, the output folder and the rewrite that makes links like
`/coin/<address>` work.

Set three environment variables in the Vercel project, then redeploy:

| Variable | Value |
|---|---|
| `VITE_RPC_URL` | A Solana RPC the browser can use (a paid one on mainnet) |
| `VITE_API_URL` | The public address of the Refund Pad server (`server/`) |
| `VITE_CLUSTER` | `mainnet-beta` or `devnet` |

Vercel hosts only the site. The program must be deployed on that cluster, and
the server (API, indexer and keeper) must run somewhere that keeps a process
and a disk alive, such as Railway, Fly.io, Render or a VPS. Until then the
site loads but shows no coins.

## The site's look

The design comes from the brand banner (`brand/banner-1536x512.png`): a pink
desert road with one magenta U-turn sign. Panels are frosted glass over it.

- `web/public/hero.webp` is the banner with extra sky added above the sign
  (so the sign clears the navigation bar) and resampled to twice the size.
  To change the hero, replace this file; keep the subject on the right.
- `web/public/bg-soft.jpg` is the same banner blurred and lightened. It sits
  fixed behind every page so the glass has something to pick up.
- Colours, type and the glass treatment are variables at the top of
  `web/src/styles.css`. Text colours were checked for contrast on the glass
  and on the background; `--muted` is only safe on glass or the upper sky.
- Type is Jost for headings and Hanken Grotesk for everything else, both
  bundled (no font requests to third parties).

## The server

- **Indexer.** Mirrors every launch and position account into SQLite every few
  seconds, and stores program events for the activity feed and price chart.
- **API.** `GET /launches` (`?phase=bonding|graduated|refunding`, `?sort=`),
  `/launches/:mint`, `/launches/:mint/events`, `/chart`, `/positions`,
  `/wallets/:wallet/positions`; `POST /metadata` stores an image and returns
  the metadata link to put on-chain.
- **Keeper.** Refunds every buyer of a failed launch, creates the pool for a
  graduated one, and delivers tokens after migration. It has no special
  rights: every call it makes is open to anyone, and the site has buttons for
  the same actions. It needs SOL for transaction fees, plus about 0.002 SOL
  per buyer if `KEEPER_AUTO_CLAIM` is on.

## Before mainnet

1. **Not audited.** The program holds user funds. Get an independent audit.
2. **Raydium on a real cluster.** Pool creation is tested against a local
   build of Raydium's public source, not the binary deployed on mainnet. Run a
   full graduation on devnet before trusting it.
3. **Try it with a real wallet.** Connect, buy, exit early and launch are
   tested in a real browser with a test wallet (`npm run ui-check`). Nobody
   has used Phantom or Solflare on it yet, and the "Claim refund", "Claim
   tokens" and "Create pool now" buttons have not been clicked in a browser
   (the same calls are covered by the end-to-end check).
4. **`initialize_config` is first-come.** Call it right after deploying.
5. **Put the admin and the program's upgrade authority in a multisig.** The
   admin can change fees (within the caps), the fee wallet, and the pool
   settings for future launches. Whoever can upgrade the program can change
   anything.
6. **The fee wallet must already hold SOL.** A small fee sent to an empty
   wallet fails Solana's rent check and would block refunds.
7. **Metadata hosting.** Each coin's on-chain metadata link points at this
   server, and it can't be changed. If `PUBLIC_URL` goes away, wallets stop
   showing the coin's image. Use a domain you'll keep, or swap in IPFS or
   Arweave.
8. **Indexer scale.** It re-reads all program accounts on each pass. That is
   fine for hundreds of coins; past that, switch to a webhook or Geyser feed.
9. **No dev vesting.** A creator's first buy follows the same rules as anyone's
   before bonding, and can be sold freely after.
10. **Keys in this repo.** `target/deploy/refund_pad-keypair.json` is the
    program key for the id currently in the code: keep it private or replace
    it (step 1). `tests/fixtures/raydium-localnet-admin.json` only works with
    the local test build of Raydium.
