// A first check after deploying: one launch, one buy, one early exit, with the admin wallet.
//   RPC_URL=https://api.devnet.solana.com ADMIN_KEYPAIR=.devnet/deployer.json npx tsx scripts/devnet-smoke.ts
import { COMPUTE_UNITS, RefundPadClient, quoteBuy, sendIxs } from "@refund-pad/sdk";
import { Connection, Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { RPC_URL } from "./lib";

const me = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env.ADMIN_KEYPAIR!, "utf8"))));
const connection = new Connection(RPC_URL, "confirmed");
const client = new RefundPadClient(connection);
const config = (await client.config())!;
const mint = Keypair.generate();
const bal = async () => (await connection.getBalance(me.publicKey)) / 1e9;

console.log("launch:", await sendIxs(connection, me, [await client.createLaunch({ creator: me.publicKey, mint: mint.publicKey, feeRecipient: config.feeRecipient, name: process.env.SMOKE_NAME ?? "Smoke Test", symbol: "SMOKE", uri: "" })], { signers: [mint], units: COMPUTE_UNITS.createLaunch }));
console.log("mint  :", mint.publicKey.toBase58());
const launch = (await client.launch(mint.publicKey))!;
const solIn = BigInt(process.env.SMOKE_SOL_LAMPORTS ?? 100_000_000);
const quote = quoteBuy(launch.terms, launch.tokensSold, solIn);
const before = await bal();
console.log("buy   :", await sendIxs(connection, me, [await client.buy({ buyer: me.publicKey, mint: mint.publicKey, solIn, minTokensOut: quote.tokensOut })], { units: COMPUTE_UNITS.buy }));
const pos = (await client.position(mint.publicKey, me.publicKey))!;
console.log("position:", { tokens: pos.tokens.toString(), solPaid: pos.solPaid.toString() }, "escrowed:", (await client.launch(mint.publicKey))!.solEscrowed.toString());
console.log("refund:", await sendIxs(connection, me, [await client.refund({ caller: me.publicKey, owner: me.publicKey, mint: mint.publicKey, feeRecipient: config.feeRecipient })]));
const after = (await client.launch(mint.publicKey))!;
console.log("after : escrowed", after.solEscrowed.toString(), "sold", after.tokensSold.toString(), "position", await client.position(mint.publicKey, me.publicKey));
console.log("wallet change over buy + exit (SOL):", ((await bal()) - before).toFixed(6));
