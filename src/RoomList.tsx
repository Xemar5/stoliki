import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, LogIn, Play, RotateCw, Trash2, X } from 'lucide-react';
import type { HostedRoom, RoomWatch } from './multiplayer';
import { Modal } from './ui';
import './roomList.css';

type State = { status: 'idle' } | { status: 'loading' } | { status: 'open'; rooms: HostedRoom[] } | { status: 'error'; message: string };
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The window Home's Your rooms button opens: the rooms this browser opened on a server and hasn't closed, to rejoin or
 * close. The list needs a connection of its own, so it connects when the window opens and disconnects when it closes;
 * another server or database starts over. The room this page is in (`live`, carrying on while Home shows) continues
 * instead of rejoining, and closes through its own session (`onCloseLive`).
 */
export function RoomsWindow({ uri, database, onRejoin, notify, onClose, live, onCloseLive }: {
  uri: string; database: string; onRejoin: (code: string) => void; notify: (message: string, error?: boolean) => void; onClose: () => void;
  live?: string; onCloseLive?: () => Promise<void>;
}) {
  const [state, setState] = useState<State>({ status: 'idle' });
  const watch = useRef<RoomWatch>(undefined);
  // Each show (or change of server) starts a new generation, so a slow answer for an older one is dropped.
  const generation = useRef(0);
  const stop = () => { generation.current++; watch.current?.disconnect(); watch.current = undefined; };
  useEffect(() => { void show(); return stop; }, [uri, database]);
  async function show() {
    stop();
    const mine = generation.current;
    if (!/^(?:https?|wss?):\/\//.test(uri)) { setState({ status: 'error', message: 'Use an http(s) or ws(s) SpaceTimeDB address.' }); return; }
    setState({ status: 'loading' });
    try {
      const { watchMyRooms } = await import('./multiplayer');
      const handle = await watchMyRooms(uri, database,
        rooms => { if (mine === generation.current) setState({ status: 'open', rooms }); },
        message => { if (mine !== generation.current) return; stop(); setState({ status: 'error', message }); });
      if (mine !== generation.current) { handle.disconnect(); return; }
      watch.current = handle;
    } catch (error) {
      if (mine === generation.current) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }
  const close = async (room: HostedRoom) => {
    if (room.code === live && onCloseLive) { await onCloseLive(); return; }
    try {
      await watch.current?.close(room.code);
      notify(`Closed ${room.name ? `${room.name} (${room.code})` : room.code}. It's deleted from the server.`);
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
  };
  return <Modal title="Your open rooms" subtitle="Live rooms you opened from this browser that are still open. Closing one deletes it for everyone in it." onClose={onClose}>
    <div className="rooms-window">
      <p className="room-list-server">On <strong>{database}</strong> at <strong>{uri}</strong>, the server in <strong>Join a table</strong>.</p>
      {(state.status === 'idle' || state.status === 'loading') && <p className="room-list-loading"><LoaderCircle className="spin" size={15} aria-hidden="true" /> Loading your rooms…</p>}
      {state.status === 'error' && <div className="room-list-error" role="alert"><span>{state.message}</span>
        <button type="button" className="button" onClick={() => void show()}><RotateCw size={13} /> Try again</button></div>}
      {state.status === 'open' && (state.rooms.length
        ? <ul className="room-list">{state.rooms.map(room => <RoomRow key={room.code} room={room} here={room.code === live} onRejoin={onRejoin} onClose={() => close(room)} />)}</ul>
        : <p className="room-list-empty">No open rooms on this server.</p>)}
    </div>
  </Modal>;
}

function RoomRow({ room, here, onRejoin, onClose }: { room: HostedRoom; here: boolean; onRejoin: (code: string) => void; onClose: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const others = room.online ? `${room.online} other player${room.online === 1 ? '' : 's'} connected` : 'No other players connected';
  return <li className="room-list-row">
    <div className="room-list-text">
      <strong>{room.name || 'Untitled table'}</strong>
      <span className="room-list-code">{room.code}</span>
      <small>{[here && 'Open here', room.openedAt && `Opened ${when.format(room.openedAt)}`, others, room.closeOnLeave && 'Closes when you leave'].filter(Boolean).join(' · ')}</small>
    </div>
    {asking ? <span className="room-list-confirm" role="group" aria-label={`Close room ${room.code}?`}>
      <button type="button" className="button danger" disabled={closing} onClick={() => { setClosing(true); void onClose().finally(() => { setClosing(false); setAsking(false); }); }}>Close room</button>
      <button type="button" className="icon-button" aria-label="Keep it open" title="Keep it open" onClick={() => setAsking(false)}><X size={14} /></button>
    </span> : <span className="room-list-actions">
      <button type="button" className="button" title={here ? 'Back to its table: you never left it' : undefined} onClick={() => onRejoin(room.code)}>{here ? <><Play size={14} /> Continue</> : <><LogIn size={14} /> Rejoin</>}</button>
      <button type="button" className="icon-button" aria-label={`Close room ${room.code}`} title="Close the room (deletes it from the server for everyone)" onClick={() => setAsking(true)}><Trash2 size={15} /></button>
    </span>}
  </li>;
}
