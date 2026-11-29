import type { LaunchPhase, LaunchStatus } from "@refund-pad/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "./config";

export interface ApiTerms {
  earlyExitFeeBps: number;
  failedRefundFeeBps: number;
  graduationFeeBps: number;
  creationFeeLamports: string;
  durationSecs: number;
  exitLockSecs: number;
  migrationGraceSecs: number;
  totalSupply: string;
  curveSupply: string;
  virtualSol: string;
  virtualToken: string;
}

export interface ApiLaunch {
  mint: string;
  launch: string;
  creator: string;
  name: string;
  symbol: string;
  image: string;
  description: string;
  links: { twitter?: string; telegram?: string; website?: string };
  status: LaunchStatus;
  phase: LaunchPhase;
  createdAt: number;
  deadline: number;
  graduatedAt: number;
  tokensSold: string;
  solEscrowed: string;
  pool: string | null;
  terms: ApiTerms;
  progress: number;
  priceSol: number;
  marketCapSol: number;
  solToGraduate: string;
  graduationTarget: string;
  buyers: number;
}

export interface ApiEvent {
  signature: string;
  type: "LaunchCreated" | "Bought" | "Refunded" | "Graduated" | "Migrated" | "Claimed";
  wallet: string | null;
  sol: string | null;
  tokens: string | null;
  fee: string | null;
  time: number;
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(API_URL + path);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Request failed (${res.status})`);
  return res.json();
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(API_URL + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `Request failed (${res.status})`);
  return res.json();
}

/** Fetch a path and keep it fresh. `path = null` pauses. */
export function useApi<T>(path: string | null, everyMs = 4000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(path);
  current.current = path;

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const d = await apiGet<T>(path);
      if (current.current === path) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (current.current === path) setError((e as Error).message);
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!path) return;
    void reload();
    const t = setInterval(reload, everyMs);
    return () => clearInterval(t);
  }, [path, everyMs, reload]);

  return { data, error, reload };
}

/**
 * The chain's clock, ticking every second. Deadlines are enforced by chain
 * time, so countdowns follow it rather than the visitor's own clock.
 */
export function useChainNow(serverNow: number | undefined) {
  const offset = useRef(0);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (serverNow) offset.current = serverNow - Math.floor(Date.now() / 1000);
  }, [serverNow]);
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000) + offset.current), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}
