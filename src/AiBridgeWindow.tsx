import { useEffect, useRef, useState } from 'react';
import { Check, ClipboardCopy, Play, TriangleAlert } from 'lucide-react';
import type { AgentStep } from './agent';
import { BridgeFailure, bridgePrompt, failureText, readBridgeReply, resultsText, runBridge } from './aiBridge';
import { uid, type Project } from './domain';
import { emptyPlaygroundHistory, type PlaygroundHistory } from './playgroundHistory';
import { LocalAi, type LocalAiLink } from './LocalAi';
import './aiBridge.css';
import './aiAccess.css';

type Outcome = { ok: true; calls: number; changes: number; repairs: string[]; copy: string } | { ok: false; message: string; copy: string };

/** Copies text, with the older copy command when the browser refuses the clipboard (some do, on some pages). */
async function writeClipboard(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the older way */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { area.remove(); }
}

/** Text the browser wouldn't copy, selected for the player to copy themselves. */
function ManualCopy({ text, onDone }: { text: string; onDone: () => void }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { area.current?.focus(); area.current?.select(); }, [text]);
  return <div className="ai-bridge-manual">
    <p>Your browser didn’t allow copying. The text is selected below: press Ctrl+C (⌘C on a Mac), then paste it into your AI chat.</p>
    <textarea ref={area} readOnly rows={5} value={text} aria-label="Text to copy" onFocus={event => event.currentTarget.select()} />
    <button type="button" className="text-button" onClick={onDone}>Done</button>
  </div>;
}

/**
 * Builds with any AI chat by copy and paste (src/aiBridge.ts): copy a prompt into the chat, paste its reply back, and its
 * calls run as this player, all or none, through the usual commands (so undo and live rooms work as for any change).
 */
export function AiBridge({ project, history, actor, onApply }: {
  project: Project;
  /** The table's undo history (offline), so the AI can undo; live rooms keep theirs on the server. */
  history?: PlaygroundHistory;
  /** The seat this player plays ('' for none). */
  actor: string;
  /** Applies the calls' changes in order; false when one was refused (it says why itself). */
  onApply: (steps: AgentStep[]) => Promise<boolean>;
}) {
  const [request, setRequest] = useState('');
  const [guide, setGuide] = useState(true);
  const [reply, setReply] = useState('');
  const [copied, setCopied] = useState('');
  const [applying, setApplying] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [manual, setManual] = useState<{ what: string; text: string }>();
  const copy = (what: string, text: string) => void writeClipboard(text).then(ok => {
    if (!ok) { setManual({ what, text }); return; }
    setManual(undefined);
    setCopied(what);
    setTimeout(() => setCopied(current => current === what ? '' : current), 2000);
  });
  const apply = async () => {
    setApplying(true);
    try {
      const { calls, repairs } = readBridgeReply(reply);
      const run = runBridge(calls, { project, history: history ?? emptyPlaygroundHistory() },
        { id: prefix => uid(prefix), seed: () => Math.floor(Math.random() * 0x7fffffff), as: actor });
      const ok = await onApply(run.steps);
      setOutcome(ok ? { ok: true, calls: calls.length, changes: run.steps.length, repairs, copy: resultsText(run, repairs) }
        : { ok: false, message: 'The table refused one of the changes (the notice says why); the ones before it stay.', copy: failureText(new Error('The table refused one of the changes, though it checked out.')) });
    } catch (error) {
      setOutcome({ ok: false, message: error instanceof BridgeFailure ? `Call ${error.index + 1} (${error.tool}): ${error.message}` : error instanceof Error ? error.message : String(error), copy: failureText(error) });
    } finally { setApplying(false); }
  };
  return <div className="ai-bridge">
    <p className="ai-bridge-intro">Build with any AI chat (Gemini, ChatGPT, Claude and others) by copy and paste. Nothing leaves this browser except what you copy.</p>
    <section aria-label="Ask your AI">
      <h3><span>1</span> Ask your AI</h3>
      <textarea rows={3} value={request} onChange={event => setRequest(event.target.value)} aria-label="What should the AI build or change?"
        placeholder="What should it build or change? For example: a deck of 20 spell cards with a cost and a power, and a button that deals 5 to each player." />
      <label className="ai-bridge-check"><input type="checkbox" checked={guide} onChange={event => setGuide(event.target.checked)} /> Include the scripting guide (for Lua scripts; makes the prompt longer)</label>
      <button type="button" className="button primary" onClick={() => copy('prompt', bridgePrompt({ project, request, guide }))}>
        {copied === 'prompt' ? <Check size={14} /> : <ClipboardCopy size={14} />} {copied === 'prompt' ? 'Copied: paste it into your AI chat' : 'Copy prompt'}</button>
    </section>
    {manual?.what === 'prompt' && <ManualCopy text={manual.text} onDone={() => setManual(undefined)} />}
    <section aria-label="Apply its reply">
      <h3><span>2</span> Apply its reply</h3>
      <textarea rows={6} value={reply} onChange={event => { setReply(event.target.value); setOutcome(undefined); if (manual?.what === 'results') setManual(undefined); }} aria-label="The AI's reply" placeholder="Paste the AI’s whole reply here." />
      <button type="button" className="button primary" disabled={!reply.trim() || applying} onClick={() => void apply()}><Play size={14} /> Apply</button>
      <p className="help-text">Its calls run as you, all or none, and each table change can be undone.</p>
    </section>
    {outcome && <div className={`ai-bridge-outcome${outcome.ok ? '' : ' failed'}`} role="status">
      {outcome.ok ? <Check size={16} /> : <TriangleAlert size={16} />}
      <p>{outcome.ok ? `Applied ${outcome.calls} call${outcome.calls === 1 ? '' : 's'} (${outcome.changes} change${outcome.changes === 1 ? '' : 's'}).${outcome.repairs.length ? ` Its JSON had slips, fixed first: ${outcome.repairs.join('; ')}.` : ''} Paste the results back so the AI can continue.` : outcome.message}</p>
      <button type="button" className="button" onClick={() => copy('results', outcome.copy)}>{copied === 'results' ? <Check size={14} /> : <ClipboardCopy size={14} />} {outcome.ok ? 'Copy results for the AI' : 'Copy the error for the AI'}</button>
    </div>}
    {manual?.what === 'results' && <ManualCopy text={manual.text} onDone={() => setManual(undefined)} />}
  </div>;
}

/**
 * The Build with any AI window: the copy-paste bridge for any AI chat, and Local AI, which connects AI tools on this
 * computer to a table that isn't hosted (src/localMcp.ts).
 */
export function AiWindow({ local, ...bridge }: Parameters<typeof AiBridge>[0] & { local: Parameters<typeof LocalAi>[0] }) {
  const [tab, setTab] = useState<'bridge' | 'local'>(local.link && local.link.state !== 'off' ? 'local' : 'bridge');
  return <div className="ai-window">
    <div className="ai-window-tabs" role="tablist" aria-label="Ways to build with an AI">
      <button type="button" role="tab" aria-selected={tab === 'bridge'} className={tab === 'bridge' ? 'active' : ''} onClick={() => setTab('bridge')}>Copy and paste</button>
      <button type="button" role="tab" aria-selected={tab === 'local'} className={tab === 'local' ? 'active' : ''} onClick={() => setTab('local')}>
        Local AI (MCP){local.link?.state === 'connected' && <span className="ai-window-live" aria-label="connected" />}</button>
    </div>
    <div className="ai-window-body" role="tabpanel">{tab === 'bridge' ? <AiBridge {...bridge} /> : <LocalAi {...local} />}</div>
  </div>;
}
export type { LocalAiLink };
