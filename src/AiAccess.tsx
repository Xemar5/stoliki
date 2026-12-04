import { useState } from 'react';
import { Bot, Check, Copy, RefreshCw } from 'lucide-react';
import { Toggle } from './ui';
import './aiAccess.css';

/** A fresh access key from the browser's secure random numbers (the server only checks and stores it). */
export function newAgentKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** Where AI tools reach a room's routes on this server (the module's HTTP routes take http(s) addresses). */
export function agentRoutes(server: string, database: string) {
  return `${server.trim().replace(/^ws(s?):/i, 'http$1:').replace(/\/+$/, '')}/v1/database/${encodeURIComponent(database.trim())}/route`;
}
/** What AI access does, for its toggle in the live dialog and in the Host online window. */
export const AI_ACCESS_HINT = "Gives an AI assistant an address to build and change this table with, as you could (players' seats stay theirs). Everyone sees its changes live and can undo them.";
const LOOPBACK = /^(?:https?|wss?):\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i;

/**
 * The host's AI access for the live room: a key that lets an AI tool (any that connects to MCP servers, or calls a web
 * API) change the room as the host could, except for players' seats. Copy the address into the AI tool's connectors;
 * a new key cuts off the old one, and turning it off cuts off all.
 */
export function AiAccess({ server, database, agentKey, onKey, notify }: {
  server: string; database: string; agentKey: string; onKey: (key: string) => void; notify: (message: string, error?: boolean) => void;
}) {
  const [copied, setCopied] = useState('');
  const base = agentRoutes(server, database);
  const mcp = `${base}/mcp?key=${agentKey}`;
  const copy = (what: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(current => current === what ? '' : current), 1500); }, () => notify(`Unable to copy. ${text}`, true));
  };
  return <div className="ai-access">
    <Toggle label="Let AI tools edit this room" checked={!!agentKey} onChange={on => onKey(on ? newAgentKey() : '')}
      description={AI_ACCESS_HINT} />
    {agentKey && <div className="ai-access-details">
      <label className="ai-access-field"><span><Bot size={13} /> Connector address (MCP)</span>
        <span className="ai-access-copy"><input readOnly value={mcp} aria-label="AI connector address" onFocus={event => event.currentTarget.select()} />
          <button type="button" className="icon-button" aria-label="Copy the connector address" title="Copy" onClick={() => copy('mcp', mcp)}>{copied === 'mcp' ? <Check size={14} /> : <Copy size={14} />}</button></span>
      </label>
      <p className="help-text">Add it to your AI tool as a custom connector (a remote MCP server, without sign-in). Tools that take a web API instead: POST JSON to <code>{base}/api/&lt;tool&gt;?key=…</code>, described at <button type="button" className="ai-access-link" onClick={() => copy('openapi', `${base}/openapi`)}>{copied === 'openapi' ? 'copied' : `${base}/openapi`}</button>. Anyone with the address can change the room: share it only with your AI tool.</p>
      {LOOPBACK.test(server.trim()) && <p className="help-text ai-access-warning">This server is on your computer, so AI services on the internet can't reach it; AI tools running on this computer can. Host on a public server (such as Maincloud) for the others.</p>}
      <button type="button" className="button ai-access-new" onClick={() => onKey(newAgentKey())}><RefreshCw size={13} /> New address (the old one stops working)</button>
    </div>}
  </div>;
}
