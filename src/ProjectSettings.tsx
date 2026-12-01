import { useState } from 'react';
import { Check, Crown } from 'lucide-react';
import { PlayerPermissions } from './AccessControls';
import type { Project } from './domain';
import type { History } from './projectHistory';
import { DescriptionField, IconField, projectIcon } from './projectLook';
import { ProjectStatus } from './SnapshotManager';
import { Field, Modal, NumberField, Toggle } from './ui';
import './projectSettings.css';

/** What the project is called and how it looks on Home. */
export interface ProjectInfo { name: string; description: string; icon?: string }
type Settings = Project['settings'];

/**
 * Everything set for a project as a whole, in one place: its name, description and icon, its status (draft or finished,
 * which applies at once), the table's rules (hands, the turn tracker and what players may lock or hide) and its scripts'
 * settings. The rest saves together with Save changes. From Home's pencil, the Actions menu and the Table tab. The table's
 * and scripts' settings change only in game master mode (see src/tableRules.ts). (What other seats may do with a hand is
 * each hand's own setting, in its hand bar.)
 */
export function ProjectSettings({ project, history, locked, onSave, onStatus, onClose }: {
  project: Project; history: History;
  /** Why the table's and scripts' settings can't be changed now (outside game master mode), if they can't. */
  locked?: string;
  /** Saves the name, description and icon and the changed settings (only those). */
  onSave: (info: ProjectInfo, settings: Partial<Settings>) => void;
  onStatus: (status: History['status'], baseId?: string) => void;
  onClose: () => void;
}) {
  const settings = project.settings;
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [icon, setIcon] = useState(projectIcon(project)?.id ?? '');
  const [hands, setHands] = useState(settings.hands);
  const [turns, setTurns] = useState(settings.turns);
  const [editing, setEditing] = useState(!!settings.scriptEditing);
  const [interval, setUpdateInterval] = useState(settings.updateInterval ?? 1);
  const [lock, setLock] = useState(settings.playersLock !== false);
  const [orderLock, setOrderLock] = useState(settings.playersOrderLock !== false);
  const [hide, setHide] = useState(settings.playersHide !== false);
  const submit = () => {
    const changed: Partial<Settings> = {};
    if (!locked) {
      if (hands !== settings.hands) changed.hands = hands;
      if (turns !== settings.turns) changed.turns = turns;
      if (lock !== (settings.playersLock !== false)) changed.playersLock = lock;
      if (orderLock !== (settings.playersOrderLock !== false)) changed.playersOrderLock = orderLock;
      if (hide !== (settings.playersHide !== false)) changed.playersHide = hide;
      if (editing !== !!settings.scriptEditing) changed.scriptEditing = editing;
      if (interval !== (settings.updateInterval ?? 1)) changed.updateInterval = interval;
    }
    onSave({ name: name.trim(), description: description.trim(), icon: icon || undefined }, changed);
  };
  return <Modal title="Project settings" subtitle={`Everything set for ${project.name} as a whole.`} wide onClose={onClose}>
    <form className="new-project-form project-settings" onSubmit={event => { event.preventDefault(); submit(); }}>
      <section aria-label="Project">
        <h3>Project</h3>
        <Field label="Project name"><input autoFocus required pattern={'.*\\S.*'} maxLength={100} value={name} onChange={event => setName(event.target.value)} /></Field>
        <DescriptionField value={description} onChange={setDescription} />
        <IconField project={project} value={icon} onChange={setIcon} />
      </section>
      <section aria-label="Status">
        <h3>Status <small>Applies at once</small></h3>
        <ProjectStatus history={history} onStatus={onStatus} />
      </section>
      {locked && <p className="gm-only-note" role="note"><Crown size={14} /> {locked}</p>}
      <fieldset className="project-settings-table" disabled={!!locked}>
      <section aria-label="Table">
        <h3>Table</h3>
        <Toggle label="Player hands" description="Each seat has a hand of its own; keep a little mystery" checked={hands} onChange={setHands} />
        <Toggle label="Turn tracker" description="One seat at a time has the turn, passed on with End turn" checked={turns} onChange={setTurns} />
        <PlayerPermissions lock={lock} orderLock={orderLock} hide={hide} onChange={(kind, on) => (kind === 'lock' ? setLock : kind === 'orderLock' ? setOrderLock : setHide)(on)} />
        <p className="help-text">Grids are set on the table, with the grid tool (in game master mode), and what other players may do with a hand in that hand’s bar.</p>
      </section>
      <section aria-label="Scripts">
        <h3>Scripts</h3>
        <Toggle label="Players can edit scripts" description="Every player gets the Scripting menu (scripts, memory, data sources, AI); otherwise only game master mode does" checked={editing} onChange={setEditing} />
        <NumberField label="Script update every (s)" hint="How often the scripts' update(dt) runs while players are at the table." value={interval} min={0.1} max={3600} step={0.1} onChange={setUpdateInterval} />
      </section>
      </fieldset>
      <div className="modal-actions"><button className="button" type="button" onClick={onClose}>Cancel</button><button className="button primary" type="submit"><Check size={15} /> Save changes</button></div>
    </form>
  </Modal>;
}
