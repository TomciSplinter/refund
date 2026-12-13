// Devnet check of both endings with a temporarily small, short-lived curve.
// The real terms are put back as soon as the two test coins exist (a coin keeps the terms it was created with).
//   RPC_URL=https://api.devnet.solana.com ADMIN_KEYPAIR=.devnet/deployer.json npx tsx scripts/devnet-bond-test.ts
import { COMPUTE_UNITS, RefundPadClient, ata, graduationTarget, quoteBuy, raydiumPoolKeys, sendIxs, type Terms } from "@refund-pad/sdk";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { RPC_URL, loadOrCreateKeypair, sleep } from "./lib";

const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.ADMIN_KEYPAIR!, "utf8"))));
const buyer = loadOrCreateKeypair(".devnet/test-buyer.json");
const connection = new Connection(RPC_URL, "confirmed");
const client = new RefundPadClient(connection);
const sol = (l: bigint | number) => (Number(l) / 1e9).toFixed(6);
const bal = async (k: PublicKey) => BigInt(await connection.getBalance(k));
const tokens = async (owner: PublicKey, mint: PublicKey) => { try { return (await connection.getTokenAccountBalance(ata(owner, mint))).value.amount; } catch { return "none"; } };

const config = (await client.config())!;
const real = config.terms;
const test: Terms = { ...real, virtualSol: 300_000_000n, durationSecs: 150, exitLockSecs: 10 };
console.log("real target", sol(graduationTarget(real)), "SOL; test target", sol(graduationTarget(test)), "SOL, deadline", test.durationSecs, "s");

if ((await bal(buyer.publicKey)) < 250_000_000n)
  await sendIxs(connection, admin, [SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: buyer.publicKey, lamports: 300_000_000 })]);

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

let bondMint: PublicKey, failMint: PublicKey;
await sendIxs(connection, admin, [await client.updateConfig({ admin: admin.publicKey, terms: test })]);
try {
  bondMint = await create("Bond Test", "BOND");
  failMint = await create("Fail Test", "FAIL");
} finally {
  await sendIxs(connection, admin, [await client.updateConfig({ admin: admin.publicKey, terms: real })]);
  console.log("real terms restored; target is", sol(graduationTarget((await client.config())!.terms)), "SOL");
}
console.log("bond coin", bondMint.toBase58(), "\nfail coin", failMint.toBase58());

// ---- the coin that fails: one buy, then wait out the deadline
await buy(buyer, failMint, 100_000_000n);
const failLaunch = (await client.launch(failMint))!;

// ---- the coin that bonds
await buy(buyer, bondMint, 100_000_000n);
const fill = await buy(admin, bondMint, 2_000_000_000n);          // more than is left: the last fill is clipped
let l = (await client.launch(bondMint))!;
console.log("after buys: status", l.status, "| escrow", sol(l.solEscrowed), "| last buy cost", sol(fill.solCost), "of 2 offered");
const feeBefore = await bal(config.feeRecipient);
const sig = await sendIxs(connection, admin, [await client.migrate({ payer: admin.publicKey, mint: bondMint, config })], { units: COMPUTE_UNITS.migrate });
console.log("migrate tx", sig);
l = (await client.launch(bondMint))!;
const keys = raydiumPoolKeys(config.pool.program, config.pool.ammConfig, bondMint);
const pool = await connection.getAccountInfo(keys.pool);
const lp = await connection.getTokenSupply(keys.lpMint);
console.log("status", l.status, "| pool", l.pool?.toBase58(), "| owned by Raydium:", pool?.owner.equals(config.pool.program));
console.log("pool holds", sol(BigInt((await connection.getTokenAccountBalance(keys.vaultWsol)).value.amount)), "SOL and", (await connection.getTokenAccountBalance(keys.vaultMint)).value.amount, "tokens | LP supply left:", lp.value.amount);
for (const who of [buyer, admin]) {
  await sendIxs(connection, admin, [await client.claimTokens({ payer: admin.publicKey, owner: who.publicKey, mint: bondMint })], { units: COMPUTE_UNITS.claimTokens });
  console.log("claimed for", who.publicKey.toBase58().slice(0, 6), "->", await tokens(who.publicKey, bondMint), "tokens");
}

// ---- back to the failed coin
const wait = failLaunch.deadline - Math.floor(Date.now() / 1000) + 8;
if (wait > 0) { console.log("waiting", wait, "s for the fail coin's deadline"); await sleep(wait * 1000); }
const b0 = await bal(buyer.publicKey), f0 = await bal(config.feeRecipient);
const rsig = await sendIxs(connection, admin, [await client.refund({ caller: admin.publicKey, owner: buyer.publicKey, mint: failMint, feeRecipient: config.feeRecipient })], { units: COMPUTE_UNITS.refund });
console.log("refund tx (sent by someone else, as the keeper would)", rsig);
console.log("buyer got", sol((await bal(buyer.publicKey)) - b0), "of 0.1 paid | fee wallet change incl. its tx fee", sol((await bal(config.feeRecipient)) - f0), "| position left:", await client.position(failMint, buyer.publicKey), "| escrow", sol((await client.launch(failMint))!.solEscrowed));
void feeBefore;
