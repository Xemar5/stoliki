// Build-time PostCSS plugin that keeps hover highlights off touch screens. A phone or tablet keeps `:hover` on whatever
// was tapped last, so a button's hover background stays after a tap and a toggle just switched off looks on. Hover
// selectors of rules that only restyle (background, colour, border, shadow, transform…) are moved under
// `@media (hover: hover)`, where the main pointer can hover (a mouse or trackpad), so they keep working there. Rules
// that reveal something on hover (display, visibility, opacity) are left as they are: on touch screens the tap that
// leaves them on is how those controls show at all. Run it after the dark theme plugin, so its night rules are moved too.

export const HOVER_MEDIA = '(hover: hover)';
const REVEALS = /^(?:display|visibility|opacity|content-visibility|pointer-events)$/;

// Minimal structural PostCSS types, as in src/darkTheme.ts, so the plugin doesn't depend on postcss directly.
type Decl = { type: 'decl'; prop: string };
type Parent = { type: string; name?: string; params?: string; parent?: Parent };
type Rule = { type: 'rule'; selector: string; selectors: string[]; nodes: { type: string }[]; parent?: Parent;
  clone(overrides?: object): Rule; after(node: object): Rule; replaceWith(node: object): Rule };
type AtRule = { append(node: object): AtRule };
type Root = { walkRules(cb: (rule: Rule) => void): void };

/** Whether a rule is inside a block that already decides on hover, or in keyframes. */
function settled(rule: Rule) {
  for (let parent = rule.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && (/keyframes$/.test(parent.name ?? '') || /\b(?:any-)?hover\b/.test(parent.params ?? ''))) return true;
  }
  return false;
}

export function touchHoverPlugin() {
  return {
    postcssPlugin: 'stoliki-touch-hover',
    Once(rootNode: unknown, helpers: unknown) {
      const root = rootNode as Root, AtRuleCtor = (helpers as { AtRule: new (props: object) => AtRule }).AtRule;
      root.walkRules(rule => {
        if (!rule.selector.includes(':hover') || settled(rule)) return;
        if (rule.nodes.some(node => node.type === 'decl' && REVEALS.test((node as Decl).prop))) return;
        const hover = rule.selectors.filter(selector => selector.includes(':hover'));
        const rest = rule.selectors.filter(selector => !selector.includes(':hover'));
        const media = new AtRuleCtor({ name: 'media', params: HOVER_MEDIA });
        media.append(rule.clone({ selectors: hover }));
        if (rest.length) {
          rule.selectors = rest;
          rule.after(media);
        } else rule.replaceWith(media);
      });
    },
  };
}
touchHoverPlugin.postcss = true;
