// Types for stoliki-mcp.mjs, Stoliki's local MCP server (its tests import it).
import type { Server } from 'node:http';

export const VERSION: string;
export const DEFAULT_PORT: number;
export const APP_ORIGINS: string[];
export const MCP_VERSIONS: string[];
export function allowedOrigin(origin: string, extra?: string[]): boolean;

export interface RelayReply { status: number; body?: unknown }
export interface PollInput { tab?: string; name?: string; replies?: { id: string; status: number; body?: unknown }[]; leave?: boolean }
export type PollAnswer = { requests: { id: string; body: string }[] } | { replaced: true } | { left: true } | { error: string };
export interface Relay {
  mcp(raw: string): Promise<RelayReply>;
  poll(input: PollInput, onClose?: (closed: () => void) => void): Promise<PollAnswer>;
  status(): { name: string; version: string; table: { connected: boolean; name?: string } };
  connected(): boolean;
  onTable(listener: (connected: boolean) => void): () => void;
  close(): void;
}
export function createRelay(options?: {
  timings?: Partial<Record<'pollWait' | 'tableGone' | 'closedGone' | 'answerWait' | 'tableWait', number>>;
  cacheFile?: string;
  log?: (text: string) => void;
}): Relay;
export function createRelayServer(relay: Relay, options?: { origins?: string[] }): Server;
