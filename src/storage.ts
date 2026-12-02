import { MAX_COMPONENTS, archiveSchema, componentSchema, namedAssetReferences, uid, validateProject, type Archive, type Component } from './domain';
import { starterProject, upgradeLegacyArtwork, upgradeLegacyArtworkProject } from './templates';
import { appStorage } from './appStorage';

const KEY = 'tablecraft.workspace.v1';
export function loadWorkspace(): Archive {
  const raw = appStorage.getItem(KEY);
  if (!raw) return { format: 'tablecraft', version: 1, projects: [starterProject()] };
  return parseArchive(raw);
}
export function parseArchive(raw: string): Archive {
  const parsed = archiveSchema.parse(JSON.parse(raw));
  if (new Set(parsed.projects.map(project => project.id)).size !== parsed.projects.length) throw new Error('Project identifiers must be unique.');
  const archive = { ...parsed, projects: parsed.projects.map(upgradeLegacyArtworkProject) };
  archive.projects.forEach(validateProject);
  return archive;
}
export function saveWorkspace(archive: Archive) {
  appStorage.setItem(KEY, JSON.stringify(archive));
}
export function download(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export type ComponentBundle = { rootId: string; components: Component[] };
export function remapComponentBundle(bundle: ComponentBundle, createId: (component: Component) => string = () => uid('component')): ComponentBundle {
  const ids = new Map(bundle.components.map(component => [component.id, createId(component)]));
  const rootId = ids.get(bundle.rootId);
  if (!rootId) throw new Error('The component bundle root is missing.');
  return {
    rootId,
    components: bundle.components.map(component => ({
      ...component, id: ids.get(component.id)!,
      front: component.front.map(node => ({ ...node,
        componentId: node.componentId ? ids.get(node.componentId) ?? node.componentId : undefined,
        textureId: node.textureId ? ids.get(node.textureId) ?? node.textureId : undefined,
        fontId: node.fontId ? ids.get(node.fontId) ?? node.fontId : undefined,
      })),
      back: component.back.map(node => ({ ...node,
        componentId: node.componentId ? ids.get(node.componentId) ?? node.componentId : undefined,
        textureId: node.textureId ? ids.get(node.textureId) ?? node.textureId : undefined,
        fontId: node.fontId ? ids.get(node.fontId) ?? node.fontId : undefined,
      })),
      ...(component.model ? { model: { ...component.model,
        materials: component.model.materials.map(material => material.texture ? { ...material, texture: ids.get(material.texture) ?? material.texture } : material) } } : {}),
      ...(component.tooltip ? { tooltip: { ...component.tooltip, popup: ids.get(component.tooltip.popup) ?? component.tooltip.popup } } : {}),
    })),
  };
}
function linkedIds(component: Component) {
  return [...component.front, ...component.back].flatMap(node => [
    ...(node.type === 'component' && node.componentId ? [node.componentId] : []),
    ...(node.textureId ? [node.textureId] : []), ...(node.fontId ? [node.fontId] : []),
  ]).concat(
    // A model's materials use textures by id (or a web address), and a hover tooltip its popup.
    (component.model?.materials ?? []).flatMap(material => material.texture && !/^https?:\/\//i.test(material.texture) ? [material.texture] : []),
    component.tooltip ? [component.tooltip.popup] : []);

}
export function exportComponentBundle(component: Component, catalog: Component[]): { format: 'tablecraft-component'; version: 1 } & ComponentBundle {
  const byId = new Map(catalog.map(item => [item.id, item]));
  const visiting = new Set<string>(), visited = new Set<string>(), ordered: Component[] = [];
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error('Nested component references contain a cycle.');
    if (visited.has(id)) return;
    const item = byId.get(id);
    if (!item) throw new Error(`Nested component ${id} is missing from this project.`);
    visiting.add(id);
    [...linkedIds(item), ...namedAssetReferences(item, catalog)].forEach(visit);
    visiting.delete(id); visited.add(id); ordered.push(item);
  };
  visit(component.id);
  return { format: 'tablecraft-component', version: 1, rootId: component.id, components: ordered };
}
export function parseComponentBundle(raw: string): ComponentBundle {
  const value: unknown = JSON.parse(raw);
  if (typeof value === 'object' && value !== null && 'format' in value && value.format === 'tablecraft-component') {
    const bundle = value as { version?: unknown; rootId?: unknown; components?: unknown };
    if (bundle.version !== 1 || typeof bundle.rootId !== 'string') throw new Error('Unsupported component bundle format.');
    const components = upgradeLegacyArtwork(componentSchema.array().max(MAX_COMPONENTS).parse(bundle.components));
    validateProject({
      id: 'check', name: 'check', description: '', components, instances: [], players: [],
      settings: { grid: true, snap: false, gridSize: 25, hands: true, turns: false, turn: 0 },
    });
    if (!components.some(item => item.id === bundle.rootId)) throw new Error('The component bundle root is missing.');
    const byId = new Map(components.map(item => [item.id, item]));
    const ordered: Component[] = [], visited = new Set<string>();
    const visit = (id: string) => {
      if (visited.has(id)) return;
      const item = byId.get(id);
      if (!item) throw new Error(`Nested component ${id} is missing from this bundle.`);
      [...linkedIds(item), ...namedAssetReferences(item, components)].forEach(visit);
      visited.add(id); ordered.push(item);
    };
    visit(bundle.rootId);
    return { rootId: bundle.rootId, components: ordered };
  }
  const component = componentSchema.parse(value);
  const components = upgradeLegacyArtwork([component]);
  validateProject({
    id: 'check', name: 'check', description: '', components, instances: [], players: [],
    settings: { grid: true, snap: false, gridSize: 25, hands: true, turns: false, turn: 0 },
  });
  return { rootId: component.id, components };
}
export function parseComponent(raw: string): Component {
  const component = componentSchema.parse(JSON.parse(raw));
  validateProject({
    id: 'check', name: 'check', description: '', components: [component], instances: [], players: [],
    settings: { grid: true, snap: false, gridSize: 25, hands: true, turns: false, turn: 0 },
  });
  return component;
}
