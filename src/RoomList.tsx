import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, LogIn, Trash2, X } from 'lucide-react';
import type { HostedRoom, RoomWatch } from './multiplayer';
import './roomList.css';

type State = { status: 'idle' } | { status: 'loading' } | { status: 'open'; rooms: HostedRoom[] } | { status: 'error'; message: string };
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * The rooms this browser opened on a server and hasn't closed, to rejoin or close. Nothing connects until asked (the
 * list needs a connection of its own), and another server or database starts over.
 */
export function RoomList({ uri, database, current, onRejoin, notify }: {
  uri: string; database: string; current?: string; onRejoin?: (code: string) => void; notify: (message: string, error?: boolean) => void;
}) {
  const [state, setState] = useState<State>({ status: 'idle' });
  const watch = useRef<RoomWatch>(undefined);
  // Each show (or change of server) starts a new generation, so a slow answer for an older one is dropped.
  const generation = useRef(0);
  const stop = () => { generation.current++; watch.current?.disconnect(); watch.current = undefined; };
  useEffect(() => { stop(); setState({ status: 'idle' }); return stop; }, [uri, database]);
  const show = async () => {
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
  };
  const close = async (room: HostedRoom) => {
    try {
      await watch.current?.close(room.code);
      // The live session says so itself when it's this room.
      if (room.code !== current) notify(`Closed ${room.name ? `${room.name} (${room.code})` : room.code}. It's deleted from the server.`);
    } catch (error) { notify(error instanceof Error ? error.message : String(error), true); }
  };
  return <section className="room-list" aria-label="Your open rooms">
    <div className="room-list-header">
      <div><strong>Your open rooms</strong><p>Rooms you opened on this server from this browser. Closing one deletes it for everyone in it.</p></div>
      {state.status === 'loading' ? <LoaderCircle className="spin" size={15} aria-label="Loading your rooms" />
        : state.status === 'open' ? <button type="button" className="icon-button" aria-label="Hide your open rooms" title="Hide" onClick={() => { stop(); setState({ status: 'idle' }); }}><X size={14} /></button>
        : <button type="button" className="button" onClick={() => void show()}>Show</button>}
    </div>
    {state.status === 'error' && <p className="room-list-error" role="alert">{state.message}</p>}
    {state.status === 'open' && (state.rooms.length
      ? <ul>{state.rooms.map(room => <RoomRow key={room.code} room={room} here={room.code === current} onRejoin={onRejoin} onClose={() => close(room)} />)}</ul>
      : <p className="room-list-empty">No open rooms on this server.</p>)}
  </section>;
}

function RoomRow({ room, here, onRejoin, onClose }: { room: HostedRoom; here: boolean; onRejoin?: (code: string) => void; onClose: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const others = room.online ? `${room.online} other player${room.online === 1 ? '' : 's'} connected` : 'No other players connected';
  return <li className="room-list-row">
    <div className="room-list-text">
      <strong>{room.name || 'Untitled table'}</strong>
      <span className="room-list-code">{room.code}{here && <span className="room-list-badge">You're here</span>}</span>
      <small>{[room.openedAt && `Opened ${when.format(room.openedAt)}`, others, room.closeOnLeave && 'Closes when you leave'].filter(Boolean).join(' · ')}</small>
    </div>
    {asking ? <span className="room-list-confirm" role="group" aria-label={`Close room ${room.code}?`}>
      <button type="button" className="button danger" disabled={closing} onClick={() => { setClosing(true); void onClose().finally(() => { setClosing(false); setAsking(false); }); }}>Close room</button>
      <button type="button" className="icon-button" aria-label="Keep it open" title="Keep it open" onClick={() => setAsking(false)}><X size={14} /></button>
    </span> : <span className="room-list-actions">
      {onRejoin && !here && <button type="button" className="button" onClick={() => onRejoin(room.code)}><LogIn size={13} /> Rejoin</button>}
      <button type="button" className="icon-button" aria-label={`Close room ${room.code}`} title="Close the room (deletes it from the server for everyone)" onClick={() => setAsking(true)}><Trash2 size={14} /></button>
    </span>}
  </li>;
}
