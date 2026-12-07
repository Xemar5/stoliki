import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { GOOGLE_FONTS } from './assets';
import { availableSystemFonts, BUNDLED_FONTS, fontStack, isBundledFont, isGenericFont, isSystemFont } from './fonts';

let previewsRequested = false;
/** Loads the suggested Google fonts once (but those that ship with the app), so each option can be shown in its own typeface. */
function loadFontPreviews() {
  if (previewsRequested || typeof document === 'undefined') return;
  previewsRequested = true;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  // Read with CORS, so the service worker may keep it for offline use (it never keeps opaque answers).
  link.crossOrigin = 'anonymous';
  link.href = `https://fonts.googleapis.com/css2?${GOOGLE_FONTS.filter(font => !isBundledFont(font)).map(font => `family=${encodeURIComponent(font)}`).join('&')}&display=swap`;
  document.head.appendChild(link);
}

type Group = { id: 'app' | 'device' | 'google'; label: string; fonts: string[] };
/** The picker's groups: fonts in the app, the device's own, then Google fonts (the suggestions without the app's). */
export function fontGroups(google: readonly string[], device: readonly string[]): Group[] {
  return [
    { id: 'app', label: 'In the app · work offline', fonts: BUNDLED_FONTS.map(font => font.family) },
    { id: 'device', label: 'On this device', fonts: [...device] },
    { id: 'google', label: 'Google fonts · load from the web', fonts: google.filter(font => !isBundledFont(font)) },
  ];
}

/**
 * A font combobox: pick a font that ships with the app, one of this device's own (its system fonts, and the generic
 * families every device has), or a suggested Google font (each shown in its own typeface), or type any Google font,
 * an imported font's name or a {{binding}}. The value is committed on Enter, on blur or when an option is picked.
 */
export function FontPicker({ label, value, onChange, disabled = false, fonts = GOOGLE_FONTS }: {
  label: string; value: string; onChange: (font: string) => void; disabled?: boolean; fonts?: readonly string[];
}) {
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(-1);
  const [device, setDevice] = useState<readonly string[]>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => { if (open) { loadFontPreviews(); setDevice(current => current ?? availableSystemFonts()); } }, [open]);
  const groups = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return fontGroups(fonts, device ?? []).map(group => ({ ...group, fonts: query ? group.fonts.filter(font => font.toLowerCase().includes(query)) : group.fonts }))
      .filter(group => group.fonts.length);
  }, [fonts, device, filter]);
  const options = useMemo(() => groups.flatMap(group => group.fonts), [groups]);
  useEffect(() => { list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active, open]);
  const commit = (font: string) => {
    const next = font.trim();
    setOpen(false); setFilter(''); setActive(-1);
    setDraft(next || value);
    if (next && next !== value) onChange(next);
  };
  const show = () => {
    const all = fontGroups(fonts, device ?? availableSystemFonts()).flatMap(group => group.fonts);
    setFilter(''); setOpen(true);
    setActive(Math.max(0, all.findIndex(font => font.toLowerCase() === value.trim().toLowerCase())));
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) { show(); return; }
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(index => options.length ? (index + step + options.length) % options.length : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commit(open && options[active] ? options[active] : draft);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault(); event.stopPropagation();
      setOpen(false); setFilter(''); setDraft(value);
    }
  };
  // A system font this device doesn't have shows in its fallback here (the designer's device may differ from players').
  const missing = !open && !value.includes('{{') && isSystemFont(value) && !isGenericFont(value) && !availableSystemFonts().some(font => font.toLowerCase() === value.trim().toLowerCase());
  let index = -1;
  return <div className={`field font-picker${open ? ' open' : ''}`}>
    <span>{label}</span>
    <div className="font-picker-control">
      <input ref={input} role="combobox" aria-label={label} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined} disabled={disabled} value={draft} spellCheck={false}
        style={{ fontFamily: fontStack(draft, '"DM Sans", sans-serif') }}
        onChange={event => { setDraft(event.target.value); setFilter(event.target.value); setActive(0); setOpen(true); }}
        onKeyDown={keyDown} onBlur={() => commit(draft)} />
      <button type="button" className="font-picker-toggle" tabIndex={-1} aria-label={open ? 'Hide fonts' : 'Show fonts'} disabled={disabled}
        onPointerDown={event => event.preventDefault()}
        onClick={() => { if (open) { setOpen(false); setFilter(''); } else { show(); input.current?.focus(); } }}><ChevronDown size={14} /></button>
    </div>
    {open && <ul ref={list} id={listId} role="listbox" aria-label={`${label} suggestions`} className="font-picker-list">
      {groups.map(group => <li key={group.id} role="group" aria-labelledby={`${listId}-${group.id}`} className="font-picker-group" data-group={group.id}>
        <span id={`${listId}-${group.id}`} className="font-picker-heading">{group.label}</span>
        <ul role="none">
          {group.fonts.map(font => {
            const at = ++index;
            return <li key={font} id={`${listId}-${at}`} role="option" aria-selected={font === value} data-active={at === active}
              style={{ fontFamily: fontStack(font, '"DM Sans", sans-serif') }}
              onPointerDown={event => event.preventDefault()} onPointerEnter={() => setActive(at)} onClick={() => commit(font)}>
              <span>{font}</span>{font === value && <Check size={13} aria-hidden="true" />}
            </li>;
          })}
        </ul>
      </li>)}
      {!options.length && <li className="font-picker-empty" role="presentation">Press Enter to use “{draft.trim()}”</li>}
    </ul>}
    {missing && <p className="font-picker-note">This device doesn’t have {value.trim()}, so it shows in another font here.</p>}
  </div>;
}
