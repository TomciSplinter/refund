// Devnet check of the hosted keeper: it must refund a coin that misses its deadline,
// and create the pool and deliver tokens for a coin that bonds, with nobody else acting.
// Uses a temporarily tiny, short-lived curve; the real terms are restored right after the two coins exist.
//   RPC_URL=https://api.devnet.solana.com ADMIN_KEYPAIR=.devnet/deployer.json KEEPER=<keeper address> \
//   API_URL=https://api.refundpad.xyz npx tsx scripts/devnet-keeper-test.ts
import { COMPUTE_UNITS, RefundPadClient, ata, graduationTarget, quoteBuy, sendIxs, type Terms } from "@refund-pad/sdk";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RPC_URL, loadOrCreateKeypair, sleep } from "./lib";

const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.ADMIN_KEYPAIR!, "utf8"))));
const buyer = loadOrCreateKeypair(".devnet/test-buyer.json");
const keeper = new PublicKey(process.env.KEEPER!);
const API = process.env.API_URL!;
const connection = new Connection(RPC_URL, "confirmed");
const client = new RefundPadClient(connection);
const sol = (l: bigint | number) => (Number(l) / 1e9).toFixed(6);
const ok = (m: string) => console.log("   ok ", m);
const until = async <T>(what: string, fn: () => Promise<T | null | false | undefined>, ms: number): Promise<T> => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timed out after ${ms / 1000}s waiting for ${what}`);
    await sleep(3000);
  }
};
const feePayer = async (sig: string) => (await connection.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }))!.transaction.message.staticAccountKeys[0].toBase58();
const events = async (mint: PublicKey) => ((await (await fetch(`${API}/launches/${mint.toBase58()}/events`)).json()) as { events: { type: string; wallet: string; signature: string; sol: string | null }[] }).events;

const config = (await client.config())!;
const real = config.terms;
const test: Terms = { ...real, virtualSol: 100_000_000n, durationSecs: 70, exitLockSecs: 5 };
console.log("test target", sol(graduationTarget(test)), "SOL, deadline", test.durationSecs, "s");

const create = async (name: string, symbol: string) => {
  const mint = Keypair.generate();
  await sendIxs(connection, admin, [await client.createLaunch({ creator: admin.publicKey, mint: mint.publicKey, feeRecipient: config.feeRecipient, name, symbol, uri: "" })], { signers: [mint], units: COMPUTE_UNITS.createLaunch });
  return mint.publicKey;
};
const buy = async (who: Keypair, mint: PublicKey, solIn: bigint) => {
  const l = (await client.launch(mint))!;
  const q = quoteBuy(l.terms, l.tokensSold, solIn);
  await sendIxs(connection, who, [await client.buy({ buyer: who.publicKey, mint, solIn, minTokensOut: q.tokensOut })], { units: COMPUTE_UNITS.buy });
  return q;
};

let failMint!: PublicKey, bondMint!: PublicKey;
await sendIxs(connection, admin, [await client.updateConfig({ admin: admin.publicKey, terms: test })]);
try {
  failMint = await create("Keeper Refund Test", "KFAIL");
  bondMint = await create("Keeper Bond Test", "KBOND");
} finally {
  await sendIxs(connection, admin, [await client.updateConfig({ admin: admin.publicKey, terms: real })]);
}
assert.deepEqual((await client.config())!.terms, real);
ok("real terms restored (24h, 85 SOL)");
console.log("   fail coin", failMint.toBase58(), "\n   bond coin", bondMint.toBase58());

const failQuote = await buy(buyer, failMint, 20_000_000n);
const failDeadline = (await client.launch(failMint))!.deadline;
await buy(buyer, bondMint, 50_000_000n);
await buy(admin, bondMint, 400_000_000n);
const graduated = (await client.launch(bondMint))!;
assert.equal(graduated.status, "graduated");
ok(`bond coin sold out at ${sol(graduated.solEscrowed)} SOL; now leaving the rest to the keeper`);

// ---- the keeper creates the pool
const migrated = await until("keeper to create the pool", async () => { const l = await client.launch(bondMint); return l?.status === "migrated" ? l : null; }, 120_000);
const migrateEv = await until("Migrated event in the API", async () => (await events(bondMint)).find((e) => e.type === "Migrated"), 60_000);
assert.equal(await feePayer(migrateEv.signature), keeper.toBase58());
ok(`keeper created the Raydium pool ${migrated.pool!.toBase58()} (tx paid by the keeper)`);

// ---- the keeper delivers tokens to both buyers
for (const who of [buyer.publicKey, admin.publicKey]) {
  const amount = await until(`tokens delivered to ${who.toBase58().slice(0, 6)}`, async () => {
    const b = await connection.getTokenAccountBalance(ata(who, bondMint)).catch(() => null);
    return b && b.value.amount !== "0" ? b.value.amount : null;
  }, 120_000);
  assert.equal(await client.position(bondMint, who), null, "position closed after the claim");
  ok(`keeper delivered ${amount} tokens to ${who.toBase58().slice(0, 6)}`);
}
const phase = ((await (await fetch(`${API}/launches/${bondMint.toBase58()}`)).json()) as { launch: { phase: string } }).launch.phase;
assert.equal(phase, "migrated");
ok("API shows the bond coin as migrated");

// ---- the keeper refunds the coin that missed its deadline
const wait = failDeadline - Math.floor(Date.now() / 1000);
if (wait > 0) console.log(`   waiting ${wait}s for the fail coin's deadline`);
const before = BigInt(await connection.getBalance(buyer.publicKey));
await until("keeper to refund the fail coin", async () => !(await client.position(failMint, buyer.publicKey)), (Math.max(wait, 0) + 120) * 1000);
const got = BigInt(await connection.getBalance(buyer.publicKey)) - before;
const refundEv = await until("Refunded event in the API", async () => (await events(failMint)).find((e) => e.type === "Refunded"), 60_000);
assert.equal(await feePayer(refundEv.signature), keeper.toBase58());
const expected = failQuote.solCost - (failQuote.solCost * BigInt(real.failedRefundFeeBps)) / 10_000n;
assert.equal(BigInt(refundEv.sol!), expected);
ok(`keeper refunded the buyer ${sol(BigInt(refundEv.sol!))} SOL (paid 0.02, 1% fee); wallet went up ${sol(got)} incl. position rent`);
const failView = ((await (await fetch(`${API}/launches/${failMint.toBase58()}`)).json()) as { launch: { phase: string; solEscrowed: string } }).launch;
assert.equal(failView.phase, "failed");
assert.equal(failView.solEscrowed, "0");
ok("API shows the fail coin as failed with an empty escrow");
console.log("\nKEEPER CHECK PASSED");
console.log(JSON.stringify({ failMint: failMint.toBase58(), bondMint: bondMint.toBase58() }));
