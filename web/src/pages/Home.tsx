import { useState } from "react";
import { Link } from "react-router-dom";
import { useApi, useChainNow, type ApiLaunch } from "../api";
import { LaunchCard } from "../components";

const FILTERS = [
  { key: "bonding", label: "Bonding now" },
  { key: "graduated", label: "Bonded" },
  { key: "refunding", label: "Refunded" },
  { key: "", label: "All" },
] as const;

const EMPTY: Record<string, string> = {
  bonding: "No coins are bonding right now.",
  graduated: "No coin has bonded yet.",
  refunding: "No coin has been refunded yet.",
  "": "No coins yet.",
};

export function Home() {
  const [filter, setFilter] = useState<string>("bonding");
  const sort = filter === "bonding" ? "progress" : "new";
  const { data, error } = useApi<{ now: number; launches: ApiLaunch[] }>(
    `/launches?sort=${sort}${filter ? `&phase=${filter}` : ""}`,
  );
  const now = useChainNow(data?.now);

  return (
    <>
      <section className="hero">
        <img className="hero-img" src="/hero.webp" alt="" />
        <div className="wrap hero-copy">
          <h1>Every launch comes with an<span className="script">undo.</span></h1>
          <p>
            Every coin gets 24 hours to sell out its bonding curve. If it makes it, it trades on Raydium with
            its liquidity locked. If it doesn’t, the launch is undone and every buyer gets their SOL back.
          </p>
          <div className="hero-actions">
            <Link className="btn" to="/create">Launch a coin</Link>
            <Link className="btn ghost" to="/how">How refunds work</Link>
          </div>
        </div>
      </section>

      <div className="wrap home-body">
      <div className="tabs" role="group" aria-label="Filter coins">
        {FILTERS.map((f) => (
          <button key={f.key} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
      </div>

      {error && !data && <p className="empty">Can’t reach the Undo Pad server right now. {error}</p>}
      {data && data.launches.length === 0 && (
        <p className="empty">
          {EMPTY[filter]} <Link to="/create">Launch one</Link>.
        </p>
      )}
      <div className="grid">
        {data?.launches.map((l) => <LaunchCard key={l.mint} launch={l} now={now} />)}
      </div>
      </div>
    </>
  );
}
