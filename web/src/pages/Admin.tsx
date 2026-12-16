// Admin controls, signed by the admin wallet in Config. Not linked from the
// navigation; open /admin. Every change applies to coins launched afterwards,
// except pause, which also stops buys on live coins (refunds stay open).
import { PROGRAM_ID, graduationTarget, type ConfigInfo, type Terms } from "@refund-pad/sdk";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";
import { API_URL } from "../config";
import { explain, useClient, useSend } from "../chain";
import { TxNotice } from "../components";
import { duration, pct, short, sol } from "../format";

const UNITS = 60_000;
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const PROGRAM_DATA = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], LOADER)[0];
const CLOSE_WORD = "CLOSE REFUND PAD";

/** Who may upgrade or close the program, read from its program data account. */
async function upgradeAuthority(connection: { getAccountInfo(k: PublicKey): Promise<{ data: Uint8Array } | null> }) {
  const acc = await connection.getAccountInfo(PROGRAM_DATA);
  if (!acc || acc.data.length < 45 || acc.data[12] !== 1) return null;
  return new PublicKey(acc.data.slice(13, 45));
}

/** Coins whose escrow still holds buyers' SOL, according to the indexer. */
async function openEscrows(): Promise<number> {
  let open = 0;
  for (let offset = 0; ; offset += 200) {
    const r = (await (await fetch(`${API_URL}/launches?limit=200&offset=${offset}`)).json()) as {
      total: number;
      launches: { solEscrowed: string; status: string }[];
    };
    open += r.launches.filter((l) => l.solEscrowed !== "0" || l.status === "graduated").length;
    if (offset + 200 >= r.total) return open;
  }
}

/** BPF Upgradeable Loader `Close`: deletes the program and sends its rent to `recipient`. */
function closeProgramIx(authority: PublicKey, recipient: PublicKey) {
  const data = Buffer.alloc(4);
  data.writeUInt32LE(5, 0);
  return new TransactionInstruction({
    programId: LOADER,
    data,
    keys: [
      { pubkey: PROGRAM_DATA, isSigner: false, isWritable: true },
      { pubkey: recipient, isSigner: false, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: PROGRAM_ID, isSigner: false, isWritable: true },
    ],
  });
}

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
  const [authority, setAuthority] = useState<PublicKey | null>(null);
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [confirmWord, setConfirmWord] = useState("");
  const [closed, setClosed] = useState(false);

  const load = useCallback(() => {
    client.config().then(setConfig).catch((e) => setProblem(explain(e)));
    upgradeAuthority(client.connection).then(setAuthority).catch(() => setAuthority(null));
    openEscrows().then(setOpenCount).catch(() => setOpenCount(null));
  }, [client]);
  useEffect(load, [load]);

  const isAdmin = !!(publicKey && config && publicKey.equals(config.admin));
  const isAuthority = !!(publicKey && authority && publicKey.equals(authority));

  const run = async (label: string, update: Parameters<typeof client.updateConfig>[0]) => {
    setProblem("");
    try {
      const ix = await client.updateConfig(update);
      if (await send(label, [ix], UNITS)) load();
    } catch (e) {
      setProblem(explain(e));
    }
  };

  const closeProgram = async () => {
    setProblem("");
    if (!publicKey || !isAuthority) return setProblem("Connect the wallet that holds the upgrade authority.");
    if (!config?.paused) return setProblem("Pause launches and buys first.");
    let open: number;
    try {
      open = await openEscrows();
    } catch {
      return setProblem("Couldn’t check the coins on the server. Try again in a minute.");
    }
    setOpenCount(open);
    if (open > 0) return setProblem(`${open} coin${open === 1 ? " still holds" : "s still hold"} buyers’ SOL. Wait until every escrow is empty.`);
    if (confirmWord.trim() !== CLOSE_WORD) return setProblem(`Type ${CLOSE_WORD} to confirm.`);
    if (await send("Close Refund Pad for good", [closeProgramIx(publicKey, publicKey)], 20_000)) setClosed(true);
  };

  if (closed) {
    return (
      <div className="wrap">
        <h1 className="page-title">Refund Pad is closed</h1>
        <p className="soft">The program is deleted and its rent deposit went to your wallet. This address can’t be used again.</p>
      </div>
    );
  }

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

          {isAuthority && (
            <div className="panel danger" style={{ marginTop: 20 }}>
              <h2>Close Refund Pad for good</h2>
              <p className="note">
                Deletes the program and returns its rent deposit to this wallet. The site stops working, every coin
                stops working, and this program address can never be used again. Only possible while paused and
                once no coin holds buyers’ SOL.
              </p>
              <dl className="rows">
                <div className="row"><dt>Paused</dt><dd>{config.paused ? "Yes" : "No, pause first"}</dd></div>
                <div className="row"><dt>Coins holding SOL</dt><dd>{openCount === null ? "Checking…" : openCount}</dd></div>
              </dl>
              <div className="field">
                <label htmlFor="confirmClose">Type {CLOSE_WORD} to confirm</label>
                <input id="confirmClose" className="input" value={confirmWord} onChange={(e) => setConfirmWord(e.target.value)} autoComplete="off" />
              </div>
              <button
                type="button"
                className="btn wide danger"
                disabled={!config.paused || openCount !== 0 || confirmWord.trim() !== CLOSE_WORD}
                onClick={closeProgram}
              >
                Close the program
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
