/**
 * Bonding-curve math. Mirrors programs/refund_pad/src/curve.rs exactly, so a
 * quote computed here matches what the program will do on-chain.
 */
import type { Terms } from "./types";

export interface BuyQuote {
  /** Tokens received (base units). */
  tokensOut: bigint;
  /** Lamports actually charged; less than solIn only on the final fill. */
  solCost: bigint;
  /** True if this buy sells the last curve token and graduates the launch. */
  fillsCurve: boolean;
}

const ceilDiv = (a: bigint, b: bigint) => a / b + (a % b === 0n ? 0n : 1n);

type CurveTerms = Pick<Terms, "virtualSol" | "virtualToken" | "curveSupply" | "totalSupply">;

export function quoteBuy(terms: CurveTerms, tokensSold: bigint, solIn: bigint): BuyQuote {
  const k = terms.virtualSol * terms.virtualToken;
  const vtNow = terms.virtualToken - tokensSold;
  const remaining = terms.curveSupply - tokensSold;
  const vsNow = ceilDiv(k, vtNow);
  const vtNew = ceilDiv(k, vsNow + solIn);
  const tokensOut = vtNow > vtNew ? vtNow - vtNew : 0n;
  if (tokensOut >= remaining) {
    let cost = ceilDiv(k, vtNow - remaining) - vsNow;
    if (cost < 0n) cost = 0n;
    if (cost > solIn) cost = solIn;
    return { tokensOut: remaining, solCost: cost, fillsCurve: true };
  }
  return { tokensOut, solCost: solIn, fillsCurve: false };
}

/** Lamports needed to buy every remaining curve token. */
export function solToGraduate(terms: CurveTerms, tokensSold: bigint): bigint {
  const k = terms.virtualSol * terms.virtualToken;
  const vtNow = terms.virtualToken - tokensSold;
  return ceilDiv(k, terms.virtualToken - terms.curveSupply) - ceilDiv(k, vtNow);
}

/** Lamports the whole curve costs from zero. */
export const graduationTarget = (terms: CurveTerms) => solToGraduate(terms, 0n);

/** Spot price in SOL per whole token (6 decimals) at the current point. */
export function spotPrice(terms: CurveTerms, tokensSold: bigint): number {
  const k = terms.virtualSol * terms.virtualToken;
  const vt = terms.virtualToken - tokensSold;
  // price = vs / vt lamports per base unit; scale to SOL per token: * 1e6 / 1e9
  const vs = Number(k / vt);
  return (vs / Number(vt)) * 1e-3;
}

/** Market cap in SOL at the current spot price. */
export const marketCapSol = (terms: CurveTerms, tokensSold: bigint) =>
  spotPrice(terms, tokensSold) * (Number(terms.totalSupply) / 1e6);

/** Share of the curve sold, 0 to 1. */
export const progress = (terms: CurveTerms, tokensSold: bigint) =>
  Number((tokensSold * 10_000n) / terms.curveSupply) / 10_000;

export const bpsOf = (amount: bigint, bps: number) => (amount * BigInt(bps)) / 10_000n;
