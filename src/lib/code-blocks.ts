import type { ShikiTransformer } from 'shiki';

// Diffs that keep their own language's highlighting. In Markdown, open the
// fence with ```hcl diff and start each line with +, - or a space, as in a
// real diff. The sign is taken off before highlighting, and put back with CSS.
// title="main.tf" on any fence shows above the code.
const signs = new WeakMap<object, string[]>();

export const codeBlocks: ShikiTransformer = {
  name: 'code-blocks',
  preprocess(code, options) {
    if (!options.meta?.__raw?.split(/\s+/).includes('diff')) return;
    const lines = code.split('\n');
    signs.set(this.meta, lines.map((l) => l[0] ?? ' '));
    return lines.map((l) => l.slice(1)).join('\n');
  },
  pre(node) {
    const title = this.options.meta?.__raw?.match(/title="([^"]+)"/)?.[1];
    if (title) node.properties['data-title'] = title;
    if (signs.has(this.meta)) this.addClassToHast(node, 'has-diff');
  },
  line(node, line) {
    const sign = signs.get(this.meta)?.[line - 1];
    if (sign === '+') this.addClassToHast(node, 'diff add');
    if (sign === '-') this.addClassToHast(node, 'diff remove');
  },
};
