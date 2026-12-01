// How a project looks and is described: its icon (or a few of its components), and the fields that edit them, shared by
// Home (src/Home.tsx) and the project settings (src/ProjectSettings.tsx).
import type { ReactNode } from 'react';
import { ComponentThumbnail } from './ComponentView';
import type { Component, Project } from './domain';
import { Field } from './ui';

/** The project's chosen icon, while that component still exists (fonts draw nothing to show). */
export function projectIcon(project: Pick<Project, 'icon' | 'components'>) {
  return project.icon ? project.components.find(component => component.id === project.icon && component.kind !== 'font') : undefined;
}
/** A component scaled to fit inside a square of `size` pixels. */
export function Fitted({ component, components, size }: { component: Component; components: Component[]; size: number }) {
  return component.width >= component.height ? <ComponentThumbnail component={component} components={components} width={size} />
    : <ComponentThumbnail component={component} components={components} height={size} />;
}
/**
 * How a project looks on Home: its icon, or else its first few components (textures and fonts aside). List rows show a
 * square (the icon, or up to four components two by two); grid tiles a strip.
 */
export function ProjectPreview({ project, grid }: { project: Project; grid: boolean }) {
  const icon = projectIcon(project);
  const shown = project.components.filter(component => component.kind !== 'texture' && component.kind !== 'font' && component.kind !== 'model').slice(0, 4);
  if (grid) return <div className="home-project-previews" aria-hidden="true">
    {icon ? <Fitted component={icon} components={project.components} size={72} />
      : shown.map(component => <div key={component.id} className="home-component-image"><ComponentThumbnail component={component} components={project.components} width={56} /></div>)}
  </div>;
  return <div className={`home-project-square${icon ? ' home-project-square-icon' : ''}`} aria-hidden="true">
    {icon ? <Fitted component={icon} components={project.components} size={84} />
      : shown.map(component => <div key={component.id} className="home-project-square-cell"><Fitted component={component} components={project.components} size={36} /></div>)}
  </div>;
}

/** Picks the component that stands for the project on Home, or none (Automatic: its first few components). */
export function IconField({ project, value, onChange }: { project: Project; value: string; onChange: (id: string) => void }) {
  const choices = project.components.filter(component => component.kind !== 'font');
  const option = (id: string, label: string, picture: ReactNode) => <label key={id || 'automatic'} className={`project-icon-option${value === id ? ' active' : ''}`} title={label}>
    <input type="radio" name="project-icon" value={id} checked={value === id} onChange={() => onChange(id)} aria-label={id ? `Icon: ${label}` : 'Icon: automatic'} />
    <span className="project-icon-picture">{picture}</span><small>{label}</small>
  </label>;
  return <fieldset className="project-icon-field"><legend>Project icon</legend>
    <div className="project-icon-options">
      {option('', 'Automatic', <ProjectPreview project={{ ...project, icon: undefined }} grid={false} />)}
      {choices.map(component => option(component.id, component.name, <Fitted component={component} components={project.components} size={56} />))}
    </div>
    {!choices.length && <p className="new-project-hint">Add components to choose one as the icon.</p>}
  </fieldset>;
}

export function DescriptionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <Field label="Description"><textarea className="project-description-input" maxLength={1000} rows={3} placeholder="Optional: what is this game about?" value={value} onChange={event => onChange(event.target.value)} /></Field>;
}
