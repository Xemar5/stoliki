import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Component, Memory } from './domain';
import { bindingTexts, componentBindingTexts } from './bindings';
import type { Converter } from './converters';

export { flattenMemory, pieceMemoryFields } from './memoryFields';
import { flattenMemory } from './memoryFields';

const none: Record<string, string> = {};

/** Whether any layer of a component (or its own bound settings) reads memory, so only those re-render when memory changes. */
const readsMemory = new WeakMap<Component, boolean>();
export function usesMemory(component: Component): boolean {
  let known = readsMemory.get(component);
  if (known === undefined) {
    const reads = (text: string) => text.includes('memory.') || /\{\{\s*piece\b/.test(text);
    known = componentBindingTexts(component).some(reads)
      || [...component.front, ...component.back].some(node => [node.text, node.font, node.visibilityField, node.visibilityValue, ...bindingTexts(node)].some(reads));
    readsMemory.set(component, known);
  }
  return known;
}

export type MemoryStore = { set(memory: Memory | undefined): void; get(): Record<string, string>; subscribe(listener: () => void): () => void };
export function createMemoryStore(): MemoryStore {
  let source: Memory | undefined, fields: Record<string, string> = {};
  const listeners = new Set<() => void>();
  return {
    set(memory) {
      if (memory === source) return;
      source = memory; fields = flattenMemory(memory);
      listeners.forEach(listener => listener());
    },
    get: () => fields,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

const idle = () => () => {};
export const MemoryBindings = createContext<MemoryStore | undefined>(undefined);

/** The memory fields a component's layers can bind to (empty, and never re-rendering, for components that don't). */
export function useMemoryFields(component: Component): Record<string, string> {
  const store = useContext(MemoryBindings);
  const active = !!store && usesMemory(component);
  const snapshot = active ? store.get : () => none;
  return useSyncExternalStore(active ? store.subscribe : idle, snapshot, snapshot);
}

/** The project's own converters, for layer bindings (see src/bindings.ts); the built-in ones need none. */
export const ProjectConverters = createContext<readonly Converter[] | undefined>(undefined);
