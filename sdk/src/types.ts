import type { PublicKey } from "@solana/web3.js";

export interface Terms {
  earlyExitFeeBps: number;
  failedRefundFeeBps: number;
  graduationFeeBps: number;
  creationFeeLamports: bigint;
  durationSecs: number;
  exitLockSecs: number;
  migrationGraceSecs: number;
  totalSupply: bigint;
  curveSupply: bigint;
  virtualSol: bigint;
  virtualToken: bigint;
}

export interface PoolSettings {
  program: PublicKey;
  ammConfig: PublicKey;
  rentReserveLamports: bigint;
}

export interface ConfigInfo {
  admin: PublicKey;
  feeRecipient: PublicKey;
  pool: PoolSettings;
  paused: boolean;
  terms: Terms;
}

export type LaunchStatus = "active" | "graduated" | "migrated";

/**
 * What a user can do with a launch right now:
 *  live       bonding; buys open, owner may exit early
 *  locked     bonding, inside the final window: buys open, early exits closed
 *  failed     deadline passed without bonding; everyone can be refunded
 *  graduated  curve sold out; waiting for the pool
 *  stalled    graduated but no pool inside the grace period; full refunds open
 *  migrated   pool live; tokens claimable
 */
export type LaunchPhase = "live" | "locked" | "failed" | "graduated" | "stalled" | "migrated";

export interface LaunchInfo {
  address: PublicKey;
  creator: PublicKey;
  mint: PublicKey;
  status: LaunchStatus;
  terms: Terms;
  createdAt: number;
  deadline: number;
  graduatedAt: number;
  tokensSold: bigint;
  solEscrowed: bigint;
  /** Raydium pool, set once migrated. */
  pool: PublicKey | null;
}

export interface PositionInfo {
  address: PublicKey;
  owner: PublicKey;
  launch: PublicKey;
  solPaid: bigint;
  tokens: bigint;
}

export interface TokenMeta {
  name: string;
  symbol: string;
  uri: string;
}

export function launchPhase(l: Pick<LaunchInfo, "status" | "deadline" | "graduatedAt" | "terms">, nowSecs: number): LaunchPhase {
  if (l.status === "migrated") return "migrated";
  if (l.status === "graduated") {
    return nowSecs >= l.graduatedAt + l.terms.migrationGraceSecs ? "stalled" : "graduated";
  }
  if (nowSecs >= l.deadline) return "failed";
  if (nowSecs >= l.deadline - l.terms.exitLockSecs) return "locked";
  return "live";
}

/** Fee (in bps) a refund would be charged right now, or null if refunds are closed. */
export function refundFeeBps(l: Pick<LaunchInfo, "status" | "deadline" | "graduatedAt" | "terms">, nowSecs: number): number | null {
  switch (launchPhase(l, nowSecs)) {
    case "live":
      return l.terms.earlyExitFeeBps;
    case "failed":
      return l.terms.failedRefundFeeBps;
    case "stalled":
      return 0;
    default:
      return null;
  }
}
