import { fill, h, tabs, card } from '../lib/ui.js';

const GUIDES = [['start', 'First steps'], ['daily', 'Every day'], ['office', 'HR and administration'], ['whatsapp', 'Connect WhatsApp'], ['devices', 'On other devices'], ['care', 'Backup, update, limits']];

/** Bold, code and links; everything else stays text. */
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).filter(Boolean).map((part) => {
    if (part.startsWith('**')) return h('strong', null, part.slice(2, -2));
    if (part.startsWith('`')) return h('code', null, part.slice(1, -1));
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (!link) return part;
    const guide = /^([a-z]+)\.md$/.exec(link[2]);
    return guide ? h('a', { href: `#/guide/${guide[1]}` }, link[1]) : h('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer' }, link[1]);
  });
}

/** Reads the small part of Markdown that the guides use. Returns the title and the sections. */
export function readGuide(source) {
  const sections = [];
  let title = '';
  for (const block of source.replace(/\r/g, '').trim().split(/\n{2,}/)) {
    const lines = block.split('\n');
    if (block.startsWith('# ')) title = block.slice(2);
    else if (block.startsWith('## ')) sections.push({ heading: block.slice(3), parts: [] });
    else {
      if (!sections.length) sections.push({ heading: null, parts: [] });
      const kind = block.startsWith('|') ? 'table' : lines.every((line) => /^\d+\. /.test(line)) ? 'ol' : lines.every((line) => line.startsWith('- ')) ? 'ul' : 'p';
      const items = kind === 'table' ? lines.filter((_line, index) => index !== 1).map((line) => line.slice(1, -1).split('|').map((cell) => cell.trim())) : kind === 'p' ? [lines.join(' ')] : lines.map((line) => line.replace(/^(\d+\.|-) /, ''));
      sections.at(-1).parts.push({ kind, items });
    }
  }
  return { title, sections };
}

function draw({ kind, items }) {
  if (kind === 'p') return h('p', null, inline(items[0]));
  if (kind !== 'table') return h(kind, null, items.map((item) => h('li', null, inline(item))));
  const [head, ...rows] = items;
  return h('div', { class: 'table' }, h('table', null, h('thead', null, h('tr', null, head.map((cell) => h('th', { scope: 'col' }, cell)))),
    h('tbody', null, rows.map((row) => h('tr', null, row.map((cell, index) => h(index ? 'td' : 'th', { scope: index ? null : 'row', data: { label: index ? head[index] : '' } }, h('span', null, inline(cell)))))))));
}

export async function guide({ params }) {
  const name = GUIDES.some(([key]) => key === params?.name) ? params.name : 'start';
  const reply = await fetch(`/guide/${name}.md`);
  if (!reply.ok) throw Object.assign(new Error('The guide cannot be read.'), { code: 'guide' });
  const { title, sections } = readGuide(await reply.text());
  const body = h('div', { class: 'guide' });
  fill(body, sections.map(({ heading, parts }) => card(heading, { wide: true }, parts.map(draw))));
  return { title: 'Guide', body: [tabs(GUIDES.map(([key, text]) => [key, text, `#/guide/${key}`]), name, 'Guides'), h('h2', { class: 'guide-title' }, title), body] };
}
