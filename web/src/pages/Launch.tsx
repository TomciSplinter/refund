import {
  COMPUTE_UNITS,
  MIN_BUY_LAMPORTS,
  bpsOf,
  quoteBuy,
  type PositionInfo,
  type Terms,
} from "@refund-pad/sdk";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApi, useChainNow, type ApiEvent, type ApiLaunch } from "../api";
import { useClient, useSend } from "../chain";
import { CoinImage, Meter, StatusChip, TxNotice, statusLine } from "../components";
import { explorer, raydiumSwapUrl } from "../config";
import { ago, duration, pct, short, sol, tokens } from "../format";

const SLIPPAGE_BPS = 300n;

const toTerms = (t: ApiLaunch["terms"]): Terms => ({
  ...t,
  creationFeeLamports: BigInt(t.creationFeeLamports),
  totalSupply: BigInt(t.totalSupply),
  curveSupply: BigInt(t.curveSupply),
  virtualSol: BigInt(t.virtualSol),
  virtualToken: BigInt(t.virtualToken),
});

/** "1.25" -> 1250000000n. Returns null for anything that isn’t a plain amount. */
function parseSol(text: string): bigint | null {
  const m = /^(\d*)(?:\.(\d{0,9}))?$/.exec(text.trim());
  if (!m || (!m[1] && !m[2])) return null;
  return BigInt(m[1] || "0") * 1_000_000_000n + BigInt((m[2] ?? "").padEnd(9, "0") || "0");
}

function Chart({ points }: { points: { time: number; priceSol: number }[] }) {
  if (points.length < 2) return <p className="soft">The price chart starts with the first buy.</p>;
  const t0 = points[0].time;
  const t1 = Math.max(points[points.length - 1].time, t0 + 1);
  const lo = Math.min(...points.map((p) => p.priceSol));
  const hi = Math.max(...points.map((p) => p.priceSol));
  const x = (t: number) => ((t - t0) / (t1 - t0)) * 100;
  const y = (p: number) => 96 - ((p - lo) / (hi - lo || 1)) * 92;
  // Step line: the price only moves when someone buys or exits.
  let d = `M ${x(points[0].time)} ${y(points[0].priceSol)}`;
  for (let i = 1; i < points.length; i++) d += ` H ${x(points[i].time)} V ${y(points[i].priceSol)}`;
  return (
    <svg className="chart" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Price over time">
      <defs>
        <linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d10f64" stopOpacity="0.28" />
          <stop offset="1" stopColor="#d10f64" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="area" d={`${d} V 100 H 0 Z`} />
      <path className="line" d={d} />
    </svg>
  );
}

const EVENT_TEXT: Record<ApiEvent["type"], string> = {
  LaunchCreated: "Launched",
  Bought: "Bought",
  Refunded: "Refunded",
  Graduated: "Bonded",
  Migrated: "Pool created",
  Claimed: "Tokens delivered",
};

export function Launch() {
  const { mint = "" } = useParams();
  const mintKey = useMemo(() => {
    try {
      return new PublicKey(mint);
    } catch {
      return null;
    }
  }, [mint]);
  const base = mintKey ? `/launches/${mint}` : null;
  const { data, error, reload } = useApi<{ now: number; launch: ApiLaunch }>(base, 3000);
  const events = useApi<{ events: ApiEvent[] }>(base && `${base}/events`, 4000);
  const chart = useApi<{ points: { time: number; priceSol: number }[] }>(base && `${base}/chart`, 6000);
  const holders = useApi<{ positions: { owner: string; solPaid: string; tokens: string }[] }>(base && `${base}/positions`, 6000);
  const now = useChainNow(data?.now);

  const client = useClient();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const { state, send, reset } = useSend();
  const { setVisible: openWalletPicker } = useWalletModal();
  const [position, setPosition] = useState<PositionInfo | null>(null);
  const [balance, setBalance] = useState<bigint | null>(null);
  const [amount, setAmount] = useState("0.5");

  const refreshMine = useCallback(async () => {
    if (!publicKey || !mintKey) {
      setPosition(null);
      setBalance(null);
      return;
    }
    const [p, b] = await Promise.all([client.position(mintKey, publicKey), connection.getBalance(publicKey)]).catch(
      () => [null, null] as const,
    );
    setPosition(p);
    setBalance(b === null ? null : BigInt(b));
  }, [client, connection, publicKey, mintKey]);

  useEffect(() => {
    void refreshMine();
    const t = setInterval(refreshMine, 5000);
    return () => clearInterval(t);
  }, [refreshMine]);

  if (!mintKey) return <div className="wrap empty">That isn’t a valid coin address. <Link to="/">See all coins</Link>.</div>;
  if (!data) {
    return (
      <div className="wrap empty">
        {error ? <>This coin isn’t on Refund Pad, or it was created seconds ago and hasn’t shown up yet. <Link to="/">See all coins</Link>.</> : "Loading…"}
      </div>
    );
  }

  const launch = data.launch;
  const terms = toTerms(launch.terms);
  const tokensSold = BigInt(launch.tokensSold);
  const phase = launch.phase;
  const buyable = phase === "live" || phase === "locked";
  const bonded = phase === "graduated" || phase === "migrated";

  const solIn = parseSol(amount);
  const quote = solIn && solIn > 0n && buyable ? quoteBuy(terms, tokensSold, solIn) : null;
  const tooSmall = solIn !== null && solIn < MIN_BUY_LAMPORTS;
  const tooPoor = balance !== null && quote !== null && quote.solCost + 5_000_000n > balance;

  const after = async (sig: string | null) => {
    if (sig) await Promise.all([refreshMine(), reload(), events.reload(), holders.reload()]);
  };

  const buy = async () => {
    if (!publicKey || !solIn) return;
    // Re-read the launch so the minimum is based on the price right now.
    const fresh = await client.launch(mintKey);
    if (!fresh) return;
    const q = quoteBuy(fresh.terms, fresh.tokensSold, solIn);
    const minTokensOut = (q.tokensOut * (10_000n - SLIPPAGE_BPS)) / 10_000n;
    const ix = await client.buy({ buyer: publicKey, mint: mintKey, solIn, minTokensOut });
    await after(await send(`Buy ${launch.symbol}`, [ix], COMPUTE_UNITS.buy));
  };

  const refund = async (label: string) => {
    if (!publicKey) return;
    const config = await client.config();
    if (!config) return;
    const ix = await client.refund({ caller: publicKey, owner: publicKey, mint: mintKey, feeRecipient: config.feeRecipient });
    await after(await send(label, [ix], COMPUTE_UNITS.refund));
  };

  const claim = async () => {
    if (!publicKey) return;
    const ix = await client.claimTokens({ payer: publicKey, owner: publicKey, mint: mintKey });
    await after(await send("Claim tokens", [ix], COMPUTE_UNITS.claimTokens));
  };

  const createPool = async () => {
    if (!publicKey) return;
    const ix = await client.migrate({ payer: publicKey, mint: mintKey });
    await after(await send("Create pool", [ix], COMPUTE_UNITS.migrate));
  };

  const refundFee = phase === "live" ? terms.earlyExitFeeBps : phase === "stalled" ? 0 : terms.failedRefundFeeBps;
  const refundValue = position ? position.solPaid - bpsOf(position.solPaid, refundFee) : 0n;
  const pending = state.status === "pending";

  return (
    <div className="wrap">
      <header className="launch-head">
        <CoinImage launch={launch} big />
        <div className="grow">
          <h1>{launch.name}</h1>
          <div className="meta soft">
            <span>${launch.symbol}</span>
            <a href={explorer("address", launch.mint)} target="_blank" rel="noreferrer">{short(launch.mint)}</a>
            <span>by <a href={explorer("address", launch.creator)} target="_blank" rel="noreferrer">{short(launch.creator)}</a></span>
            {launch.links.twitter && <a href={launch.links.twitter} target="_blank" rel="noreferrer nofollow">X</a>}
            {launch.links.telegram && <a href={launch.links.telegram} target="_blank" rel="noreferrer nofollow">Telegram</a>}
            {launch.links.website && <a href={launch.links.website} target="_blank" rel="noreferrer nofollow">Website</a>}
          </div>
        </div>
        <StatusChip phase={phase} big />
      </header>

      <div className="cols">
        <div>
          <section className="panel">
            <p className="status-line">{statusLine(launch, now)}</p>
            <Meter launch={launch} />
            <div className="meter-caption">
              <span>
                {bonded
                  ? "Curve sold out"
                  : !buyable && launch.buyers === 0
                    ? "Every buyer has been refunded"
                    : `${sol(launch.solEscrowed)} of ${sol(launch.graduationTarget)} SOL in escrow`}
              </span>
              <span>{Math.round((bonded ? 1 : launch.progress) * 100)}%</span>
            </div>
            <dl className="rows" style={{ marginTop: 16 }}>
              {(buyable || phase === "graduated") && (
                <>
                  <div className="row"><dt>Price per 1M tokens</dt><dd>{(launch.priceSol * 1e6).toFixed(3)} SOL</dd></div>
                  <div className="row"><dt>Market cap</dt><dd>{launch.marketCapSol.toFixed(1)} SOL</dd></div>
                  <div className="row"><dt>Buyers in escrow</dt><dd>{launch.buyers}</dd></div>
                </>
              )}
              {buyable && <div className="row"><dt>SOL still needed to bond</dt><dd>{sol(launch.solToGraduate)}</dd></div>}
              {launch.pool && (
                <div className="row"><dt>Raydium pool</dt><dd><a href={explorer("address", launch.pool)} target="_blank" rel="noreferrer">{short(launch.pool)}</a></dd></div>
              )}
            </dl>
            {launch.description && <p style={{ marginTop: 16, maxWidth: "70ch", overflowWrap: "anywhere" }}>{launch.description}</p>}
          </section>

          <section className="panel">
            <h2>Price</h2>
            <Chart points={chart.data?.points ?? []} />
          </section>

          <section className="panel">
            <h2>Activity</h2>
            {events.data && events.data.events.length > 0 ? (
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>What</th><th>Who</th><th>SOL</th><th>Tokens</th><th>When</th></tr></thead>
                  <tbody>
                    {events.data.events.map((e, i) => (
                      <tr key={e.signature + i}>
                        <td><a href={explorer("tx", e.signature)} target="_blank" rel="noreferrer">{EVENT_TEXT[e.type]}</a></td>
                        <td>{e.wallet && e.type !== "Migrated" ? short(e.wallet) : ""}</td>
                        <td>{e.sol ? sol(e.sol, 3) : ""}</td>
                        <td>{e.tokens ? tokens(e.tokens) : ""}</td>
                        <td>{ago(e.time, now)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="soft">Nothing yet.</p>
            )}
          </section>

          {holders.data && holders.data.positions.length > 0 && (
            <section className="panel">
              <h2>{phase === "migrated" ? "Tokens not yet delivered" : "Buyers in escrow"}</h2>
              <div className="table-scroll">
                <table className="table">
                  <thead><tr><th>Wallet</th><th>Paid</th><th>Tokens reserved</th></tr></thead>
                  <tbody>
                    {holders.data.positions.map((p) => (
                      <tr key={p.owner}>
                        <td><a href={explorer("address", p.owner)} target="_blank" rel="noreferrer">{short(p.owner)}</a>{publicKey?.toBase58() === p.owner ? " (you)" : ""}</td>
                        <td>{sol(p.solPaid, 3)} SOL</td>
                        <td>{tokens(p.tokens)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        <aside className="side">
          {buyable && (
            <section className="panel strong">
              <h2>Buy {launch.symbol}</h2>
              <div className="amount">
                <input
                  className="input num"
                  inputMode="decimal"
                  aria-label="Amount in SOL"
                  value={amount}
                  onChange={(e) => {
                    reset();
                    setAmount(e.target.value.replace(",", "."));
                  }}
                />
                <span>SOL</span>
              </div>
              <div className="chips">
                {["0.1", "0.5", "1", "5"].map((v) => (
                  <button key={v} onClick={() => setAmount(v)}>{v}</button>
                ))}
                <button onClick={() => setAmount((Number(launch.solToGraduate) / 1e9).toFixed(9).replace(/0+$/, ""))}>Fill the curve</button>
              </div>
              <dl className="rows">
                <div className="row"><dt>You get</dt><dd>{quote ? `${tokens(quote.tokensOut)} ${launch.symbol}` : "–"}</dd></div>
                <div className="row"><dt>You pay</dt><dd>{quote ? `${sol(quote.solCost, 3)} SOL` : "–"}</dd></div>
                <div className="row">
                  <dt>Back if it doesn’t bond</dt>
                  <dd>{quote ? `${sol(quote.solCost - bpsOf(quote.solCost, terms.failedRefundFeeBps), 3)} SOL` : "–"}</dd>
                </div>
              </dl>
              {publicKey ? (
                <button className="btn wide" style={{ marginTop: 16 }} disabled={!quote || tooSmall || tooPoor || pending} onClick={buy}>
                  {pending ? "Waiting for wallet…" : tooSmall ? "Minimum is 0.001 SOL" : tooPoor ? "Not enough SOL" : quote?.fillsCurve ? "Buy and bond it" : "Buy"}
                </button>
              ) : (
                <button className="btn wide" style={{ marginTop: 16 }} onClick={() => openWalletPicker(true)}>Connect wallet to buy</button>
              )}
              {quote?.fillsCurve && <p className="note">This buy sells out the curve. You’re charged only what’s left, and the coin bonds.</p>}
              <p className="note soft">
                No selling until it bonds. {phase === "live"
                  ? `You can exit before the last ${duration(terms.exitLockSecs)} for a ${pct(terms.earlyExitFeeBps)} fee.`
                  : "Early exits are closed for the final stretch."}{" "}
                If it misses the deadline you’re refunded minus {pct(terms.failedRefundFeeBps)}.
              </p>
            </section>
          )}

          {phase === "migrated" && (
            <section className="panel">
              <h2>Trading is open</h2>
              <p>This coin bonded. Its liquidity is in a Raydium pool and the LP tokens were burned.</p>
              <a className="btn wide" style={{ marginTop: 14 }} href={raydiumSwapUrl(launch.mint)} target="_blank" rel="noreferrer">Trade on Raydium</a>
            </section>
          )}

          {phase === "graduated" && (
            <section className="panel">
              <h2>Creating the pool</h2>
              <p>This coin bonded. Its Raydium pool is created automatically, usually within seconds. Anyone can also do it by hand.</p>
              {publicKey && <button className="btn ghost wide" style={{ marginTop: 14 }} disabled={pending} onClick={createPool}>Create pool now</button>}
            </section>
          )}

          {publicKey && position && (
            <section className="panel">
              <h2>Your buy</h2>
              <dl className="rows">
                <div className="row"><dt>You paid</dt><dd>{sol(position.solPaid, 3)} SOL</dd></div>
                <div className="row"><dt>Tokens reserved</dt><dd>{tokens(position.tokens)}</dd></div>
                {(phase === "live" || phase === "failed" || phase === "stalled") && (
                  <div className="row"><dt>Refund now{refundFee ? ` (${pct(refundFee)} fee)` : ""}</dt><dd>{sol(refundValue, 3)} SOL</dd></div>
                )}
              </dl>
              {phase === "live" && (
                <button className="btn ghost wide" style={{ marginTop: 14 }} disabled={pending} onClick={() => refund("Exit early")}>
                  Exit early and get {sol(refundValue, 3)} SOL
                </button>
              )}
              {phase === "locked" && <p className="note">Early exits are closed. If the coin doesn’t bond in {duration(launch.deadline - now)}, you’re refunded.</p>}
              {(phase === "failed" || phase === "stalled") && (
                <>
                  <button className="btn wide" style={{ marginTop: 14 }} disabled={pending} onClick={() => refund("Claim refund")}>
                    Claim refund of {sol(refundValue, 3)} SOL
                  </button>
                  <p className="note soft">Refunds are also sent automatically. If yours hasn’t arrived, claim it here.</p>
                </>
              )}
              {phase === "graduated" && <p className="note">Your tokens are delivered once the pool exists.</p>}
              {phase === "migrated" && (
                <>
                  <button className="btn wide" style={{ marginTop: 14 }} disabled={pending} onClick={claim}>Claim {tokens(position.tokens)} {launch.symbol}</button>
                  <p className="note soft">Tokens are also delivered automatically. If yours haven’t arrived, claim them here.</p>
                </>
              )}
            </section>
          )}

          {(phase === "failed" || phase === "stalled") && !position && (
            <section className="panel">
              <h2>{phase === "failed" ? "This coin didn’t bond" : "Refunds are open"}</h2>
              <p>
                {phase === "failed"
                  ? `It missed its deadline, so buyers get back what they paid minus the ${pct(terms.failedRefundFeeBps)} refund fee.`
                  : "Its pool wasn’t created in time, so buyers get back everything they paid."}
                {publicKey ? " You have nothing left in escrow here." : " Connect a wallet to check for a refund."}
              </p>
            </section>
          )}

          <TxNotice state={state} />
        </aside>
      </div>
    </div>
  );
}
