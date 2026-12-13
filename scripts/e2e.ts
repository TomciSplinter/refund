// End-to-end check against a local node (start it first: `npm run localnet`).
//
// Runs the real server (API + indexer + keeper) as a child process and plays
// two launches through it with real transactions:
//   A: three buyers, one exits early, the launch misses its deadline and the
//      keeper refunds the rest
//   B: buyers fill the curve, the keeper creates the Raydium pool and delivers
//      everyone's tokens
// Takes about two minutes, most of it waiting for launch A's deadline.
import {
  COMPUTE_UNITS,
  ata,
  escrowPda,
  launchPda,
  positionPda,
  quoteBuy,
  raydiumPoolKeys,
  sendIxs,
  solToGraduate,
  graduationTarget,
} from "@refund-pad/sdk";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RPC_URL, fund, sleep } from "./lib";
import { defaultTerms, setupLocalnet } from "./setup-localnet";

const SOL = BigInt(LAMPORTS_PER_SOL);
const API = "http://127.0.0.1:8799";
const DURATION = 70;
const step = (msg: string) => console.log(`\n== ${msg}`);
const ok = (msg: string) => console.log(`   ok  ${msg}`);

const terms = { ...defaultTerms(), durationSecs: DURATION, exitLockSecs: 10, migrationGraceSecs: 3600 };
const { connection, client, fee, keeper } = await setupLocalnet(terms);
const config = (await client.config())!;

step("start server (API + indexer + keeper)");
const server = spawn("npx", ["tsx", "server/src/main.ts"], {
  env: {
    ...process.env,
    RPC_URL,
    PORT: "8799",
    PUBLIC_URL: API,
    DATA_DIR: mkdtempSync(join(tmpdir(), "refund-pad-e2e-")),
    KEEPER_KEYPAIR: ".localnet/keeper.json",
    POLL_MS: "1000",
    KEEPER_POLL_MS: "1500",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
const serverLog: string[] = [];
server.stdout.on("data", (d) => serverLog.push(String(d)));
server.stderr.on("data", (d) => serverLog.push(String(d)));
const stop = () => server.kill("SIGTERM");
process.on("exit", stop);

const api = async (path: string, init?: RequestInit) => {
  const res = await fetch(API + path, init);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json() as Promise<any>;
};
const until = async <T>(what: string, fn: () => Promise<T | false | null | undefined>, timeoutMs = 60_000): Promise<T> => {
  const start = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}\n${serverLog.join("")}`);
    await sleep(500);
  }
};

try {
  await until("api health", () => api("/health"));
  ok("server is up");

  const user = async (sol: number) => {
    const kp = Keypair.generate();
    await fund(connection, kp.publicKey, sol);
    return kp;
  };
  const balance = (k: PublicKey) => connection.getBalance(k).then(BigInt);
  const tokenBalance = async (account: PublicKey) =>
    BigInt((await connection.getTokenAccountBalance(account)).value.amount);
  const rentFloor = BigInt(await connection.getMinimumBalanceForRentExemption(0));

  // 1x1 transparent PNG
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const create = async (creator: Keypair, name: string, symbol: string) => {
    const meta = await api("/metadata", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, symbol, description: `${name} e2e`, image: png, twitter: "https://x.com/refundpad" }),
    });
    const mint = Keypair.generate();
    await sendIxs(
      connection,
      creator,
      [await client.createLaunch({ creator: creator.publicKey, mint: mint.publicKey, feeRecipient: config.feeRecipient, name, symbol, uri: meta.uri })],
      { signers: [mint], units: COMPUTE_UNITS.createLaunch },
    );
    return mint.publicKey;
  };
  const buy = async (buyer: Keypair, mint: PublicKey, solIn: bigint) => {
    const launch = (await client.launch(mint))!;
    const quote = quoteBuy(launch.terms, launch.tokensSold, solIn);
    await sendIxs(connection, buyer, [await client.buy({ buyer: buyer.publicKey, mint, solIn, minTokensOut: quote.tokensOut })], {
      units: COMPUTE_UNITS.buy,
    });
    return quote;
  };

  // ---------------------------------------------------------------- A
  step("launch A: misses its deadline");
  const creator = await user(5);
  const [a, b, c] = [await user(10), await user(10), await user(10)];
  const mintA = await create(creator, "Refund Cat", "RCAT");
  const launchA = launchPda(mintA);
  const qa = await buy(a, mintA, 1n * SOL);
  await buy(b, mintA, 2n * SOL);
  await buy(c, mintA, 3n * SOL);
  const onChain = (await client.position(mintA, a.publicKey))!;
  assert.equal(onChain.tokens, qa.tokensOut, "SDK quote matches the program exactly");
  ok("3 buys landed; the SDK's quote equals what the program gave");
  assert.equal(await balance(escrowPda(launchA)), 6n * SOL + rentFloor);

  const view = await until("launch A in API", async () => {
    const r = await api(`/launches/${mintA.toBase58()}`);
    return r.launch.buyers === 3 && r.launch.image ? r.launch : null;
  });
  assert.equal(view.name, "Refund Cat");
  assert.equal(view.phase, "live");
  assert.equal(view.solEscrowed, (6n * SOL).toString());
  assert.match(view.image, /\/files\/[a-f0-9]{32}\.png$/);
  assert.equal((await fetch(view.image)).headers.get("content-type"), "image/png");
  ok("API shows the launch with name, image, 3 buyers and 6 SOL escrowed");

  const bBefore = await balance(b.publicKey);
  const feeBefore = await balance(fee.publicKey);
  const positionRent = await balance(positionPda(launchA, b.publicKey));
  await sendIxs(connection, b, [await client.refund({ caller: b.publicKey, owner: b.publicKey, mint: mintA, feeRecipient: config.feeRecipient })]);
  assert.equal(await balance(b.publicKey), bBefore + (2n * SOL * 97n) / 100n + positionRent - 5000n);
  assert.equal((await balance(fee.publicKey)) - feeBefore, (2n * SOL * 3n) / 100n);
  ok("B exited early: got 2 SOL back minus the 3% fee");

  // ---------------------------------------------------------------- B
  step("launch B: fills the curve");
  const [d, e] = [await user(60), await user(60)];
  const mintB = await create(creator, "Bonded Dog", "BDOG");
  const launchB = launchPda(mintB);
  await buy(d, mintB, 40n * SOL);
  const need = solToGraduate(terms, (await client.launch(mintB))!.tokensSold);
  const eBefore = await balance(e.publicKey);
  await buy(e, mintB, 50n * SOL); // offers more than needed
  const eSpent = eBefore - (await balance(e.publicKey));
  assert.ok(eSpent < need + 3_000_000n, "final buyer is charged only what the curve needed");
  const graduated = (await client.launch(mintB))!;
  assert.ok(graduated.status === "graduated" || graduated.status === "migrated");
  ok(`curve filled with ${Number(graduated.solEscrowed || need) / 1e9} SOL; final buyer was charged only the remainder`);

  const migrated = await until("keeper to create the pool", async () => {
    const l = await client.launch(mintB);
    return l?.status === "migrated" ? l : null;
  });
  const keys = raydiumPoolKeys(config.pool.program, config.pool.ammConfig, mintB);
  assert.ok(migrated.pool?.equals(keys.pool));
  assert.equal(await tokenBalance(keys.vaultMint), terms.totalSupply - terms.curveSupply);
  const poolSol = await tokenBalance(keys.vaultWsol);
  // Escrow minus the 2% graduation fee, Raydium's 0.15 SOL creation fee and the rent reserve.
  const target = graduationTarget(terms);
  const expectedPool = target - (target * BigInt(terms.graduationFeeBps)) / 10_000n - 150_000_000n - config.pool.rentReserveLamports;
  assert.ok(poolSol >= expectedPool - SOL / 100n && poolSol <= expectedPool + SOL / 10n, `pool SOL ${poolSol}, expected about ${expectedPool}`);
  assert.equal((await connection.getTokenSupply(keys.lpMint)).value.amount, "0");
  assert.equal(await balance(escrowPda(launchB)), rentFloor);
  ok(`keeper created the Raydium pool with ${Number(poolSol) / 1e9} SOL; LP supply is 0 (burned)`);

  await until("keeper to deliver tokens", async () => (await client.positionsOfLaunch(launchB)).length === 0);
  const [dTokens, eTokens] = [await tokenBalance(ata(d.publicKey, mintB)), await tokenBalance(ata(e.publicKey, mintB))];
  assert.equal(dTokens + eTokens, terms.curveSupply);
  assert.equal(await tokenBalance(ata(escrowPda(launchB), mintB)), 0n);
  ok("keeper delivered every buyer's tokens; the vault is empty");

  const viewB = await until("launch B migrated in API", async () => {
    const r = await api(`/launches/${mintB.toBase58()}`);
    return r.launch.phase === "migrated" ? r.launch : null;
  });
  assert.equal(viewB.pool, keys.pool.toBase58());
  const eventsB = await until("launch B events in API", async () => {
    const r = await api(`/launches/${mintB.toBase58()}/events`);
    return r.events.filter((x: any) => x.type === "Claimed").length === 2 ? r.events : null;
  });
  const types = eventsB.map((x: any) => x.type).reverse();
  assert.deepEqual(types, ["LaunchCreated", "Bought", "Bought", "Graduated", "Migrated", "Claimed", "Claimed"]);
  const chart = await api(`/launches/${mintB.toBase58()}/chart`);
  assert.equal(chart.points.length, 3);
  assert.ok(chart.points[2].priceSol > chart.points[1].priceSol && chart.points[1].priceSol > chart.points[0].priceSol);
  ok("API shows the pool address, the full event history and a rising price chart");

  // ------------------------------------------------- A's deadline
  step("launch A: deadline passes");
  const [aBefore, cBefore] = [await balance(a.publicKey), await balance(c.publicKey)];
  await until("keeper to refund launch A", async () => (await client.positionsOfLaunch(launchA)).length === 0, 120_000);
  assert.equal(await balance(a.publicKey), aBefore + (1n * SOL * 99n) / 100n + positionRent);
  assert.equal(await balance(c.publicKey), cBefore + (3n * SOL * 99n) / 100n + positionRent);
  assert.equal(await balance(escrowPda(launchA)), rentFloor);
  ok("keeper refunded A and C (1% fee) without them doing anything; escrow is empty");

  const viewA = await until("launch A failed in API", async () => {
    const r = await api(`/launches/${mintA.toBase58()}`);
    return r.launch.phase === "failed" && r.launch.buyers === 0 ? r.launch : null;
  });
  assert.equal(viewA.solEscrowed, "0");
  const list = await api("/launches?phase=refunding");
  assert.ok(list.launches.some((l: any) => l.mint === mintA.toBase58()));
  const mine = await api(`/wallets/${a.publicKey.toBase58()}/positions`);
  assert.equal(mine.positions.length, 0);
  ok("API shows launch A as failed with nothing left in escrow");

  const keeperSpent = 10 - (await connection.getBalance(keeper.publicKey)) / 1e9;
  console.log(`\nALL CHECKS PASSED. Keeper spent ${keeperSpent.toFixed(4)} SOL (mostly token-account rent for 2 claims).`);
} finally {
  stop();
}
process.exit(0);
