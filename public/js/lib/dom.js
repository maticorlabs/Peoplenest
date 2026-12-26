// Small helpers that build the page from elements. Text always stays text.

/** h('p', { class: 'x', onclick }, 'text', node, [more]) */
export function h(tag, properties, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'class') element.className = value;
    else if (name === 'data') for (const [key, entry] of Object.entries(value)) element.dataset[key] = entry;
    else if (['value', 'checked', 'disabled', 'selected', 'multiple', 'readOnly', 'required', 'open', 'indeterminate'].includes(name)) element[name] = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...flat(children));
  return element;
}

export const flat = (children) => children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false && child !== '')
  .map((child) => (child instanceof Node ? child : String(child)));

/** Exchanges the content of an element. */
export function fill(element, ...children) {
  element.replaceChildren(...flat(children));
  return element;
}

export function svg(tag, attributes, ...children) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes ?? {})) if (value !== undefined && value !== null) element.setAttribute(name, value);
  element.append(...flat(children));
  return element;
}

// Own symbols on a 24 unit grid, drawn with one line width.
const ICONS = {
  today: 'M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-6h4v6',
  leave: 'M12 21V9M12 9c-1-4-5-5-8-3 3 0 5 1 8 3ZM12 9c1-4 5-5 8-3-3 0-5 1-8 3ZM12 9c-3-1-6 1-7 5 2-3 4-4 7-5ZM12 9c3-1 6 1 7 5-2-3-4-4-7-5ZM5 21h14',
  time: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3.5 2',
  pay: 'M3 7h18v11H3zM3 11h18M7 15h4',
  expenses: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  tasks: 'M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M12 6h8M12 12h8M12 18h8',
  questions: 'M4 5h16v11H10l-4 4v-4H4zM9.5 9.2c.3-2.6 5-2.4 4.8.2-.1 1.4-2.3 1.4-2.3 2.8M12 14v.1',
  goals: 'M5 21V4M5 5h12l-2.5 3.5L17 12H5',
  news: 'M4 10v4h3l9 5V5L7 10zM19 9.5c1.2 1.4 1.2 3.6 0 5',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-4 2.5-6 6-6s6 2 6 6M16 4.5a3.3 3.3 0 0 1 0 6.2M17.5 14.4c2.3.7 3.5 2.6 3.5 5.6',
  organisation: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M8 14h3',
  recruitment: 'M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20c0-4 3-6 7-6 1 0 2 .1 2.8.4M18 13v7M14.5 16.5h7',
  checklists: 'M6 4h12v17H6zM9 2.5h6V6H9zM9 13l2 2 4-4',
  payroll: 'M4 20V9M10 20V4M16 20v-8M21 20H2',
  reports: 'M4 20h16M6 16l4-5 4 3 5-8',
  guide: 'M5 17.5V6a2.5 2.5 0 0 1 2.5-2.5H19v11.5H7.5A2.5 2.5 0 0 0 5 17.5ZM5 17.5A2.5 2.5 0 0 0 7.5 20H19v-5M9 7.5h6',
  setup: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  whatsapp: 'M4 20l1.2-3.8A8 8 0 1 1 8.5 19zM9 9.5c0 3 2.5 5.5 5.5 5.5M9 9.5l1.5-.5M14.5 15l.5-1.5',
  simulator: 'M7 3h10v18H7zM10 6h4M9.5 11h5M9.5 14h3M12 18.3v.1',
  users: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 21v-6h14v6zM12 17v2',
  backups: 'M4 5h16v5H4zM4 10v9h16v-9M9 14h6',
  audit: 'M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h5',
  company: 'M4 21V5l8-2v18M12 9h8v12M2 21h20M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2',
  more: 'M4 6h16M4 12h16M4 18h16',
  bell: 'M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4',
  back: 'M14 5l-7 7 7 7',
  next: 'M10 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  download: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16 16l5 5',
  warning: 'M12 4 2.5 20h19zM12 10v4.5M12 17.3v.1',
};

export const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] ?? ICONS.more }));

/** The mark: two nested squares, each with one open corner. */
export const mark = () => svg('svg', { viewBox: '0 0 32 32', class: 'mark', 'aria-hidden': 'true' },
  svg('path', { d: 'M27 17V8a3 3 0 0 0-3-3H8a3 3 0 0 0-3 3v16a3 3 0 0 0 3 3h9' }),
  svg('path', { d: 'M21.5 16.5V13a1.5 1.5 0 0 0-1.5-1.5h-7a1.5 1.5 0 0 0-1.5 1.5v7a1.5 1.5 0 0 0 1.5 1.5h3.5' }),
  svg('circle', { cx: '24', cy: '24', r: '2.6' }));
