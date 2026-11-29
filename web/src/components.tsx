import type { LaunchPhase } from "@refund-pad/sdk";
import { Link } from "react-router-dom";
import type { ApiLaunch } from "./api";
import type { TxState } from "./chain";
import { explorer } from "./config";
import { duration, sol } from "./format";

/** The mark: the banner's U-turn sign as a soft glass arrow on magenta. */
export function Logo() {
  return (
    <svg viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f67aaa" />
          <stop offset="0.55" stopColor="#ec3f7e" />
          <stop offset="1" stopColor="#c80d5e" />
        </linearGradient>
      </defs>
      <rect width="240" height="240" rx="66" fill="url(#logo-bg)" />
      <g fill="none" stroke="#fff" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round">
        <path d="M154 176V102a32 32 0 0 0-64 0v62" />
        <path d="M118 140 90 170 62 140" />
      </g>
    </svg>
  );
}

const ICONS = {
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  uturn: <path d="M15.5 19V9.5a4.5 4.5 0 0 0-9 0V17M3 13.5 6.5 17l3.5-3.5" />,
  clock: <path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 7.5V12l3 2" />,
  rise: <path d="M4 17.5 9.5 12l3.5 3.5L20 8.5M14.5 8.5H20V14" />,
  coins: <path d="M4 4.5h6.5V11H4zM13.5 4.5H20V11h-6.5zM4 14h6.5v6.5H4zM13.5 14H20v6.5h-6.5z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  wallet: <path d="M4 7.5h14.5a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V7a2 2 0 0 1 2-2h10M15.5 13.5h1" />,
  info: <path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM12 11v5.5M12 7.8v.2" />,
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

export function CoinImage({ launch, big }: { launch: Pick<ApiLaunch, "image" | "symbol">; big?: boolean }) {
  const cls = `coin-img${big ? " big" : ""}`;
  return launch.image ? (
    <img className={cls} src={launch.image} alt="" loading="lazy" />
  ) : (
    <div className={cls} aria-hidden="true">{launch.symbol.slice(0, 1).toUpperCase()}</div>
  );
}

// Three looks, each with its own icon so they never depend on colour alone:
// still bonding (glass), bonded (amber, the road's centre line), refunded
// (magenta, the sign).
const CHIPS: Record<LaunchPhase, { text: string; tone: "bonding" | "bonded" | "refunded"; icon: keyof typeof ICONS }> = {
  live: { text: "Bonding", tone: "bonding", icon: "rise" },
  locked: { text: "Final stretch", tone: "bonding", icon: "clock" },
  failed: { text: "Refunded", tone: "refunded", icon: "uturn" },
  stalled: { text: "Refunding", tone: "refunded", icon: "uturn" },
  graduated: { text: "Bonded", tone: "bonded", icon: "check" },
  migrated: { text: "Bonded", tone: "bonded", icon: "check" },
};

export function StatusChip({ phase, big }: { phase: LaunchPhase; big?: boolean }) {
  const c = CHIPS[phase];
  return (
    <span className={`chip ${c.tone}${big ? " big" : ""}`}>
      <Icon name={c.icon} />
      {c.text}
    </span>
  );
}

export function Meter({ launch }: { launch: ApiLaunch }) {
  const bonded = launch.phase === "graduated" || launch.phase === "migrated";
  const refunded = launch.phase === "failed" || launch.phase === "stalled";
  const value = bonded ? 1 : launch.progress;
  return (
    <div
      className={`meter${bonded ? " bonded" : refunded ? " refunded" : ""}`}
      role="progressbar"
      aria-label="Progress to bonding"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      <span style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

/** One sentence saying where a launch stands. */
export function statusLine(launch: ApiLaunch, now: number): string {
  switch (launch.phase) {
    case "live":
      return `Bonds or refunds in ${duration(launch.deadline - now)}`;
    case "locked":
      return `${duration(launch.deadline - now)} left to bond`;
    case "failed":
      return "Didn’t bond. Buyers get their SOL back.";
    case "graduated":
      return "Bonded. Its trading pool is being created.";
    case "stalled":
      return "Bonded, but its pool wasn’t created in time. Full refunds are open.";
    case "migrated":
      return "Bonded. Trading on Raydium.";
  }
}

const SHORT_STATUS: Record<LaunchPhase, string> = {
  live: "",
  locked: "",
  failed: "Missed its deadline",
  stalled: "Refunds open",
  graduated: "Curve sold out",
  migrated: "Curve sold out",
};

export function LaunchCard({ launch, now }: { launch: ApiLaunch; now: number }) {
  const bonding = launch.phase === "live" || launch.phase === "locked";
  return (
    <Link to={`/coin/${launch.mint}`} className="card">
      <article className="panel">
        <div className="card-head">
          <CoinImage launch={launch} />
          <div className="grow">
            <h3>{launch.name}</h3>
            <span className="sym soft">${launch.symbol}</span>
          </div>
          <StatusChip phase={launch.phase} />
        </div>
        <Meter launch={launch} />
        <div className="meter-caption">
          <span>{bonding ? `${sol(launch.solEscrowed)} of ${sol(launch.graduationTarget, 0)} SOL` : SHORT_STATUS[launch.phase]}</span>
          {bonding && <span>{duration(launch.deadline - now)} left</span>}
        </div>
        <dl className="rows">
          {launch.phase === "migrated" ? (
            <div className="row"><dt>Trading on</dt><dd>Raydium</dd></div>
          ) : (
            <>
              <div className="row"><dt>Market cap</dt><dd>{launch.marketCapSol.toFixed(1)} SOL</dd></div>
              <div className="row"><dt>Buyers</dt><dd>{launch.buyers}</dd></div>
            </>
          )}
        </dl>
      </article>
    </Link>
  );
}

export function TxNotice({ state }: { state: TxState }) {
  if (state.status === "idle") return null;
  if (state.status === "pending") return <div className="notice" role="status">{state.label}: confirm in your wallet…</div>;
  if (state.status === "error") return <div className="notice error" role="alert">{state.message}</div>;
  return (
    <div className="notice ok" role="status">
      {state.label}: done. <a href={explorer("tx", state.signature)} target="_blank" rel="noreferrer">View transaction</a>
    </div>
  );
}
