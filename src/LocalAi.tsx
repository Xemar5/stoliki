import { useState } from 'react';
import { Check, Copy, Download, LoaderCircle, Plug, PlugZap, TriangleAlert, Unplug } from 'lucide-react';
import { LOCAL_MCP_FILE, LOCAL_MCP_PORT, localMcpAddress, localMcpCommand, localMcpConfig, type LocalMcpState } from './localMcp';

/** What the page's link to the local MCP server is doing (see src/localMcp.ts), kept by App so it outlives the window. */
export interface LocalAiLink { port: number; state: LocalMcpState; calls: number; last?: { tool: string; ok: boolean } }

/** A read-only field with a copy button, as AI access shows its address. */
function CopyField({ label, value, multiline = false }: { label: string; value: string; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => undefined);
  // Not a <label>: the copy button would take its name too.
  return <div className="ai-access-field"><span>{label}</span>
    <span className="ai-access-copy">
      {multiline ? <textarea readOnly rows={value.split('\n').length} value={value} aria-label={label} onFocus={event => event.currentTarget.select()} />
        : <input readOnly value={value} aria-label={label} onFocus={event => event.currentTarget.select()} />}
      <button type="button" className="icon-button" aria-label={`Copy ${label.toLowerCase()}`} title="Copy" onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />}</button>
    </span>
  </div>;
}

const STATUS: Record<LocalMcpState, string> = {
  off: 'Not connected.',
  searching: 'Looking for the server… Start it, and this table connects by itself.',
  connected: 'Connected. AI tools on this computer can use this table now.',
  replaced: 'Another Stoliki tab took over the server. Connect again to bring it back to this table.',
};

/**
 * Connects AI tools on this computer to a table that isn't hosted, through Stoliki's local MCP server
 * (public/stoliki-mcp.mjs): download and start it, connect the table, then add its address to the AI tool.
 */
export function LocalAi({ hosted, link, port = LOCAL_MCP_PORT, onPort, onConnect, onDisconnect }: {
  /** Hosted tables have the room's own AI access instead. */
  hosted: boolean;
  link?: LocalAiLink;
  /** The port chosen, if not the usual one. */
  port?: number;
  onPort: (port: number) => void;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const [draft, setDraft] = useState(String(port));
  const state = link?.state ?? 'off';
  const portValid = /^\d{1,5}$/.test(draft) && Number(draft) >= 1 && Number(draft) <= 65535;
  const commitPort = () => { if (portValid && Number(draft) !== port) onPort(Number(draft)); else setDraft(String(port)); };
  return <div className="ai-bridge local-ai">
    <p className="ai-bridge-intro">Let an AI tool on this computer (Claude Desktop or Claude Code, Cursor, LM Studio and others that connect to MCP servers) build and change this table. A small Stoliki server passes its requests to this page, which runs them as you; the table stays in this browser.</p>
    {hosted ? <p className="local-ai-hosted" role="status"><TriangleAlert size={15} /> This table is hosted online: AI tools use the room’s own address instead (Online settings → Let AI tools edit this room).</p> : <>
      <section aria-label="Start the server">
        <h3><span>1</span> Start the server on this computer</h3>
        <a className="button" href={`${import.meta.env.BASE_URL}${LOCAL_MCP_FILE}`} download={LOCAL_MCP_FILE}><Download size={14} /> Download {LOCAL_MCP_FILE}</a>
        <CopyField label="Then run it in a terminal, where you saved it" value={localMcpCommand(port)} />
        <p className="help-text">It needs <a href="https://nodejs.org/" target="_blank" rel="noreferrer">Node.js</a> 18 or later, and nothing else. In a copy of Stoliki’s code, <code>npm run mcp</code> starts it too. Only this computer can reach it.</p>
      </section>
      <section aria-label="Connect this table">
        <h3><span>2</span> Connect this table</h3>
        <div className="local-ai-connect">
          <label className="local-ai-port"><span>Port</span><input inputMode="numeric" value={draft} disabled={state !== 'off' && state !== 'replaced'} aria-label="Port"
            onChange={event => setDraft(event.target.value)} onBlur={commitPort} onKeyDown={event => { if (event.key === 'Enter') commitPort(); }} /></label>
          {state === 'off' || state === 'replaced'
            ? <button type="button" className="button primary" disabled={!portValid} onClick={() => { commitPort(); onConnect(); }}><Plug size={14} /> Connect</button>
            : <button type="button" className="button" onClick={onDisconnect}><Unplug size={14} /> Disconnect</button>}
        </div>
        <p className={`local-ai-status ${state}`} role="status">
          {state === 'searching' ? <LoaderCircle size={14} className="spin" /> : state === 'connected' ? <PlugZap size={14} /> : state === 'replaced' ? <TriangleAlert size={14} /> : <Unplug size={14} />}
          <span>{STATUS[state]}{state === 'connected' && link?.calls ? ` ${link.calls} call${link.calls === 1 ? '' : 's'} so far; the last, ${link.last?.tool}, ${link.last?.ok ? 'worked' : 'failed'}.` : ''}</span>
        </p>
      </section>
      <section aria-label="Add it to your AI tool">
        <h3><span>3</span> Add it to your AI tool</h3>
        <CopyField label="MCP server address (HTTP)" value={`${localMcpAddress(port)}/mcp`} />
        <CopyField label="Or, for AI tools that start servers themselves" value={localMcpConfig(port)} multiline />
        <p className="help-text">With the second, your AI tool runs the downloaded server itself (put the file’s full path in place of <code>/path/to/{LOCAL_MCP_FILE}</code>), so you needn’t start it in step 1. Each change the AI makes can be undone, as yours can.</p>
      </section>
    </>}
  </div>;
}
