// Fills a local node with a few demo coins at different stages so the site
// has something to show. Needs the node, `npm run localnet:setup`, and the
// server (`npm run server`) running.
import { COMPUTE_UNITS, RefundPadClient, sendIxs } from "@refund-pad/sdk";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { deflateSync } from "node:zlib";
import { RPC_URL, fund } from "./lib";

const API = process.env.API_URL ?? "http://127.0.0.1:8787";
const connection = new Connection(RPC_URL, "confirmed");
const client = new RefundPadClient(connection);
const config = await client.config();
if (!config) throw new Error("Run `npm run localnet:setup` first.");

/** A flat-colour square PNG with a darker disc, as a data URL. */
function png(rgb: [number, number, number]): string {
  const size = 96;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inDisc = (x - 48) ** 2 + (y - 48) ** 2 < 30 ** 2;
      const o = y * (size * 3 + 1) + 1 + x * 3;
      rgb.forEach((c, i) => (raw[o + i] = inDisc ? Math.round(c * 0.55) : c));
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => (b.reduce((c, v) => crcTable[(c ^ v) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const file = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${file.toString("base64")}`;
}

const coins: { name: string; symbol: string; description: string; rgb: [number, number, number]; buys: number[] }[] = [
  { name: "Receipt Frog", symbol: "RCPT", description: "Keeps every receipt. Returns everything.", rgb: [126, 200, 140], buys: [4, 9, 2.5, 12, 6] },
  { name: "Store Credit", symbol: "CREDIT", description: "No cash refunds? Wrong pad.", rgb: [240, 190, 90], buys: [1, 0.5, 3] },
  { name: "Thirty Day Policy", symbol: "30DAY", description: "Bonding with the full confidence of a returns desk.", rgb: [130, 160, 240], buys: [20, 18, 15, 11] },
  { name: "Final Sale", symbol: "FINAL", description: "Just launched.", rgb: [235, 130, 150], buys: [0.2] },
];

for (const coin of coins) {
  const creator = Keypair.generate();
  await fund(connection, creator.publicKey, 2);
  const meta = (await (
    await fetch(`${API}/metadata`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: coin.name, symbol: coin.symbol, description: coin.description, image: png(coin.rgb) }),
    })
  ).json()) as { uri: string };
  const mint = Keypair.generate();
  await sendIxs(
    connection,
    creator,
    [await client.createLaunch({ creator: creator.publicKey, mint: mint.publicKey, feeRecipient: config.feeRecipient, name: coin.name, symbol: coin.symbol, uri: meta.uri })],
    { signers: [mint], units: COMPUTE_UNITS.createLaunch },
  );
  for (const amount of coin.buys) {
    const buyer = Keypair.generate();
    await fund(connection, buyer.publicKey, amount + 1);
    await sendIxs(
      connection,
      buyer,
      [await client.buy({ buyer: buyer.publicKey, mint: mint.publicKey, solIn: BigInt(Math.round(amount * LAMPORTS_PER_SOL)), minTokensOut: 0n })],
      { units: COMPUTE_UNITS.buy },
    );
    await new Promise((r) => setTimeout(r, 1200)); // spread buys out for the chart
  }
  console.log(`${coin.symbol.padEnd(7)} ${mint.publicKey.toBase58()}  ${coin.buys.reduce((a, b) => a + b, 0)} SOL in`);
}
