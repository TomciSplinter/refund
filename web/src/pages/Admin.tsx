// Admin controls, signed by the admin wallet in Config. Not linked from the
// navigation; open /admin. Every change applies to coins launched afterwards,
// except pause, which also stops buys on live coins (refunds stay open).
import { graduationTarget, type ConfigInfo, type Terms } from "@refund-pad/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";
import { explain, useClient, useSend } from "../chain";
import { TxNotice } from "../components";
import { duration, pct, short, sol } from "../format";

const UNITS = 60_000;

/** Virtual SOL that makes the curve sell out at `target` lamports. */
function virtualSolFor(terms: Terms, target: bigint): bigint {
  const rest = terms.virtualToken - terms.curveSupply;
  return (target * rest + terms.curveSupply - 1n) / terms.curveSupply;
}

export function Admin() {
  const client = useClient();
  const { publicKey } = useWallet();
  const { setVisible: openWalletPicker } = useWalletModal();
  const { state, send } = useSend();
  const [config, setConfig] = useState<ConfigInfo | null>(null);
  const [problem, setProblem] = useState("");
  const [target, setTarget] = useState("");
  const [hours, setHours] = useState("");
  const [feeWallet, setFeeWallet] = useState("");

  const load = useCallback(() => {
    client.config().then(setConfig).catch((e) => setProblem(explain(e)));
  }, [client]);
  useEffect(load, [load]);

  const isAdmin = !!(publicKey && config && publicKey.equals(config.admin));

  const run = async (label: string, update: Parameters<typeof client.updateConfig>[0]) => {
    setProblem("");
    try {
      const ix = await client.updateConfig(update);
      if (await send(label, [ix], UNITS)) load();
    } catch (e) {
      setProblem(explain(e));
    }
  };

  if (!config) {
    return <div className="wrap"><h1 className="page-title">Admin</h1><p className="soft">{problem || "Loading settings…"}</p></div>;
  }
  const t = config.terms;

  const changeTarget = () => {
    const sol = Number(target);
    if (!(sol >= 1 && sol <= 1000)) return setProblem("Enter a bonding target between 1 and 1,000 SOL.");
    const terms = { ...t, virtualSol: virtualSolFor(t, BigInt(Math.round(sol * 1e9))) };
    run(`Set bonding target to ${sol} SOL`, { admin: publicKey!, terms });
  };
  const changeHours = () => {
    const h = Number(hours);
    if (!(h >= 1 && h <= 720)) return setProblem("Enter between 1 and 720 hours.");
    const durationSecs = Math.round(h * 3600);
    const exitLockSecs = Math.min(t.exitLockSecs, Math.floor(durationSecs / 2));
    run(`Set time to bond to ${h}h`, { admin: publicKey!, terms: { ...t, durationSecs, exitLockSecs } });
  };
  const changeFeeWallet = () => {
    let key: PublicKey;
    try {
      key = new PublicKey(feeWallet.trim());
    } catch {
      return setProblem("That isn’t a valid Solana address.");
    }
    run("Change fee wallet", { admin: publicKey!, feeRecipient: key });
  };

  return (
    <div className="wrap">
      <h1 className="page-title">Admin</h1>
      <div className="form-cols">
        <div className="panel">
          <h2>Status</h2>
          <dl className="rows">
            <div className="row"><dt>Launches and buys</dt><dd>{config.paused ? "Paused" : "Open"}</dd></div>
            <div className="row"><dt>Admin wallet</dt><dd>{short(config.admin.toBase58())}</dd></div>
            <div className="row"><dt>Fee wallet</dt><dd>{short(config.feeRecipient.toBase58())}</dd></div>
            <div className="row"><dt>SOL to bond</dt><dd>{sol(graduationTarget(t), 2)}</dd></div>
            <div className="row"><dt>Time to bond</dt><dd>{duration(t.durationSecs)}</dd></div>
            <div className="row"><dt>Fees</dt><dd>{pct(t.earlyExitFeeBps)} exit · {pct(t.failedRefundFeeBps)} refund · {pct(t.graduationFeeBps)} bond</dd></div>
          </dl>
          <p className="note">
            Pausing stops new launches and buys on every coin. Refunds stay open, so buyers can always get their
            SOL back. Other changes only apply to coins launched afterwards.
          </p>
        </div>

        <aside>
          <div className="panel">
            {!publicKey ? (
              <button type="button" className="btn wide" onClick={() => openWalletPicker(true)}>Connect the admin wallet</button>
            ) : !isAdmin ? (
              <p className="soft">This wallet isn’t the admin. Connect {short(config.admin.toBase58())} to make changes.</p>
            ) : (
              <>
                <button
                  type="button"
                  className="btn wide"
                  onClick={() => run(config.paused ? "Resume launches and buys" : "Pause launches and buys", { admin: publicKey, paused: !config.paused })}
                >
                  {config.paused ? "Resume launches and buys" : "Pause launches and buys"}
                </button>

                <div className="field" style={{ marginTop: 20 }}>
                  <label htmlFor="target">SOL to bond, for new coins</label>
                  <input id="target" className="input num" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={sol(graduationTarget(t), 0)} />
                  <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={changeTarget}>Set bonding target</button>
                </div>
                <div className="field">
                  <label htmlFor="hours">Hours to bond, for new coins</label>
                  <input id="hours" className="input num" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder={String(t.durationSecs / 3600)} />
                  <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={changeHours}>Set time to bond</button>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="feeWallet">Fee wallet</label>
                  <input id="feeWallet" className="input" value={feeWallet} onChange={(e) => setFeeWallet(e.target.value)} placeholder={config.feeRecipient.toBase58()} />
                  <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={changeFeeWallet}>Change fee wallet</button>
                </div>
              </>
            )}
            {problem && <div className="notice error" role="alert">{problem}</div>}
            <TxNotice state={state} />
          </div>
        </aside>
      </div>
    </div>
  );
}
