// Turns the nodes of a page (Page.cs) into HTML. It knows nothing about the game.

import { drawPicture } from './art.js';
import { drawSystem } from './flight.js';

const REPEAT_DELAY = 400;
const REPEAT_EVERY = 140;

// The signs of the page itself. Those of the game come with its nodes.
const SIGNS = {
  back: 'M15 4L7 12L15 20',
  next: 'M9 5L16 12L9 19',
  up: 'M5 15L12 8L19 15',
  down: 'M5 9L12 16L19 9',
  close: 'M6 6L18 18M18 6L6 18',
  home: 'M3 12L12 4L21 12M6 10V20H18V10',
  more: 'M5 5H10V10H5ZM14 5H19V10H14ZM5 14H10V19H5ZM14 14H19V19H14Z',
  toward: 'M4 12H20M13 5L20 12L13 19',
  person: 'M12 4A4 4 0 1 1 11.99 4M5 20C5 15 8 13.5 12 13.5C16 13.5 19 15 19 20',
  info: 'M12 3A9 9 0 1 1 11.99 3M12 11V17M12 7.2V7.4',
};

const openFolds = new Set();

// Which tab was looked at last, by the name of its row.
const openTabs = new Map();
let send = () => {};
let held = null;

/** @param {(order: string) => void} onOrder Called with the order of whatever is used. */
export function connect(onOrder) {
  send = onOrder;
}

/** Whether a finger is down on something that a redraw would pull away from under it. */
export function isHolding() {
  return held !== null && !held.isRepeating;
}

export function element(tag, className, ...children) {
  const made = document.createElement(tag);
  if (className) {
    made.className = className;
  }

  made.append(...children.filter(child => child !== null && child !== undefined && child !== ''));
  return made;
}

export function shape(tag, attributes) {
  const made = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) {
    made.setAttribute(name, value);
  }

  return made;
}

/** Fills a container, and leaves the scroll, the open folds and the focus as they were. With something else to tell about, it begins at the top. */
export function fill(container, nodes, name = '', about = '') {
  const isSame = container.dataset.name === name;
  const top = isSame && (container.dataset.about ?? '') === about ? container.scrollTop : 0;
  const focus = isSame && container.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  container.dataset.name = name;
  container.dataset.about = about;
  container.replaceChildren(...(nodes ?? []).map(node => draw(node, name)));
  container.scrollTop = top;
  if (focus) {
    container.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }
}

/** Opens a tab, whenever it is drawn next. */
export function chooseTab(name, tab) {
  openTabs.set(name, tab);
}

export function sign(name) {
  return drawIcon({ picture: SIGNS[name] });
}

function tone(value) {
  return (value ?? 'Plain').toLowerCase();
}

function button(text, order, className, isOff) {
  const made = element('button', className, text);
  made.type = 'button';
  made.disabled = isOff || !order;
  made.dataset.key = order ?? text;
  if (order) {
    made.addEventListener('click', () => send(order));
  }

  return made;
}

/** How many are with a rover. */
export function drawPeople(count) {
  const made = element('small', 'people', sign('person'), `${count}`);
  made.setAttribute('aria-label', `${count} people`);
  return made;
}

export function drawIcon(node) {
  const icon = shape('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' });
  icon.append(shape('path', { d: node.picture, stroke: node.color ?? 'currentColor' }));
  return icon;
}

// An icon and a number. What it means drops down from it for whoever taps, until the next tap.
function drawStat(node) {
  const made = element('button', `stat ${node.isMain ? 'vital' : ''} ${node.isOn ? 'touched' : ''} ${tone(node.tone)}`, drawIcon(node), node.note ? element('span', 'muted note', node.note) : null,
    element('span', 'value', node.text), node.change ? element('small', 'change', node.change) : null);
  made.type = 'button';
  made.dataset.key = `stat/${node.name}`;
  made.setAttribute('aria-label', `${node.name} ${node.text}${node.change ? `, ${node.change}` : ''}`);
  made.setAttribute('aria-expanded', 'false');
  made.addEventListener('click', () => {
    const about = document.getElementById('about');
    const wasOpen = made.getAttribute('aria-expanded') === 'true';
    closeAbout();
    if (!wasOpen) {
      about.textContent = node.tip;
      about.style.top = `${made.parentElement.getBoundingClientRect().bottom + 6}px`;
      about.hidden = false;
      made.setAttribute('aria-expanded', 'true');
    }
  });
  return made;
}

function closeAbout() {
  document.getElementById('about').hidden = true;
  document.querySelector('.stat[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
}

document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.stat')) {
    closeAbout();
  }
}, true);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeAbout();
  }
});

// A tap on the button opens the tip or closes it, also after the panel is drawn anew.
function opens(made, tip, key) {
  const show = () => {
    tip.hidden = !openFolds.has(key);
    made.setAttribute('aria-expanded', `${openFolds.has(key)}`);
  };
  made.type = 'button';
  made.dataset.key = key;
  made.addEventListener('click', () => {
    if (!openFolds.delete(key)) {
      openFolds.add(key);
    }

    show();
    if (!tip.hidden) {
      // In a low panel it would open below what can be seen.
      tip.scrollIntoView({ block: 'nearest' });
    }
  });
  show();
}

// A sign beside something, with more about it underneath.
function withTip(row, node, owner, place = row) {
  if (!node.tip) {
    return row;
  }

  // Not the key of a tile, which may have the same name.
  const key = `${owner}/line/${node.name ?? node.text}`;
  const tip = element('div', 'tip muted', node.tip);
  const ask = element('button', 'ask', sign('info'));
  ask.setAttribute('aria-label', `About ${node.name ?? node.text}`);
  opens(ask, tip, key);
  place.append(ask);
  return element('div', '', row, tip);
}

const drawers = {
  Text: (node, owner) => {
    if (node.picture) {
      const made = element('span', `amount ${tone(node.tone)}`, drawIcon(node), node.text);
      made.title = node.name ?? '';
      return made;
    }

    if (node.body) {
      return element('p', `things ${tone(node.tone)}`, element('span', '', node.text), ...node.body.map(one => draw(one, owner)));
    }

    if (node.note) {
      return element('p', `state ${tone(node.tone)}`, node.text, element('small', '', node.note));
    }

    return node.tip
      ? withTip(element('div', `fact ${tone(node.tone)}`, element('span', 'value', node.text)), node, owner)
      : element('p', tone(node.tone), node.text);
  },

  Fact: (node, owner) => withTip(element('div', `fact ${tone(node.tone)}`, element('span', 'name', node.name ?? ''), node.picture ? drawIcon(node) : null,
    element('span', 'value', node.text),
    node.note ? element('span', `note ${tone(node.noteTone)}`, node.note) : null), node, owner),

  Stat: drawStat,

  Heading: node => element('h3', node.tone ? tone(node.tone) : '', node.picture ? drawIcon(node) : null, node.text, node.note ? element('span', 'muted note', node.note) : null),

  Rule: () => element('hr'),

  Button: node => {
    const made = button('', node.order, `${node.isMain ? 'main' : ''} ${node.isOn ? 'on' : ''} ${node.change ? `answer ${tone(node.tone)}` : ''}`, node.isOff);
    made.append(...[node.picture ? drawIcon(node) : null, element('span', '', node.text), node.change ? element('small', '', node.change) : null].filter(Boolean));
    if (node.order === '@seed') {
      made.setAttribute('aria-label', node.text);
      made.classList.add('bare');
    }

    return node.note ? element('div', 'noted', made, element('span', 'muted', node.note)) : made;
  },

  Buttons: (node, owner) => element('div', 'buttons', ...(node.body ?? []).map(one => draw(one, owner))),

  Check: node => mark(node, 'checkbox'),

  Choice: node => mark(node, 'radio'),

  // One thing to choose, with a big number and what comes with it.
  Card: (node, owner) => {
    const made = button('', node.order, `card ${node.isOn ? 'on' : ''}`, node.isOff);
    made.append(element('span', 'name', node.name), element('span', 'big', node.text), ...node.body.map(one => draw(one, owner)));
    return made;
  },

  Cards: (node, owner) => {
    // What is said of each is named once, at the left.
    const names = node.body[0].body.map(one => element('span', 'muted', one.name));
    const made = element('div', 'cards', ...node.body.map(one => draw(one, owner)));
    made.setAttribute('role', 'radiogroup');
    [...made.children].forEach((card, i) => {
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', `${node.body[i].isOn ?? false}`);
    });
    made.prepend(element('div', 'names', ...names));
    made.firstChild.setAttribute('aria-hidden', 'true');
    return made;
  },

  Step: (node, owner) => {
    const about = element('div', 'what', element('span', 'name', node.name));
    const note = element('span', `note ${tone(node.noteTone)}`, node.note ?? '');
    let bar = null;
    if (node.number !== undefined) {
      bar = element('div', `bar ${tone(node.noteTone)}`, element('i'));
      bar.firstChild.style.width = `${node.number}%`;
    }

    const row = element('div', 'step',
      node.picture ? drawIcon(node) : null,
      element('div', 'said', about, note, bar),
      stepButton('\u2212', node.less, `One less: ${node.name}`),
      element('span', 'value', node.text),
      stepButton('+', node.order, `One more: ${node.name}`));
    return withTip(row, node, owner, about);
  },

  Item: (node, owner) => {
    const made = button('', node.order, `item ${node.isOn ? 'on' : ''}`, node.isOff);
    if (node.picture) {
      made.append(structurePicture(node.picture));
    }

    made.append(element('span', 'said', element('span', `name ${tone(node.tone)}`, node.text), node.note ? element('small', `note ${tone(node.noteTone)}`, node.note) : null));
    if (node.costs) {
      made.append(element('span', 'costs', ...node.costs.map(one => (one.picture ? draw(one, owner) : element('small', tone(one.tone), one.text)))));
    }

    return node.body ? element('div', 'opened', made, ...node.body.map(one => draw(one, owner))) : made;
  },

  System: node => drawSystem(node, one => draw(one)),

  Planet: node => {
    const made = button('', node.order, `planet ${tone(node.tone)} ${node.isOn ? 'on' : ''}`, false);
    const disc = element('span', `disc ${node.picture}`, node.body ? element('span', 'orbit', drawIcon(node.body[0])) : null);
    made.append(disc, element('b', '', node.name), element('span', 'name', node.text), element('small', `note ${tone(node.noteTone)}`, node.note));
    made.setAttribute('aria-label', `${node.name}, ${node.text}. ${node.note}`);
    made.setAttribute('aria-pressed', `${node.isOn ?? false}`);
    return made;
  },

  // Each with the letter of the world where a probe arrives.
  Rounds: node => element('ol', 'rounds', ...node.body.map(one =>
    element('li', `${one.isOn ? 'past' : ''} ${one.note ? 'due' : ''} ${one.isOff ? 'planned' : ''}`, one.text, one.note ? element('b', '', one.note) : null))),

  Stops: node => element('ol', 'stops', ...node.body.map(one => element('li', one.isOn ? 'reached' : '', element('b', '', one.text), element('small', 'muted', one.note)))),

  Finding: node => element('div', 'finding', element('span', 'muted', node.name), element('span', 'muted', node.note), sign('next'), element('b', 'good', node.text)),

  Unknown: node => {
    const made = element('div', 'unknown', element('span', 'muted', node.name), element('b', '', node.text));
    if (node.cells) {
      const [least, most, earth] = node.cells;
      const [range, mark] = [element('i', 'range'), element('i', 'earth')];
      range.style.left = `${least}%`;
      range.style.width = `${most - least}%`;
      mark.style.left = `${earth}%`;
      made.append(element('div', 'scale', range, mark), element('small', 'muted', node.note));
    }

    return made;
  },

  Grid: (node, owner) => element('div', 'grid', ...(node.body ?? []).map(one => draw(one, owner))),

  Fold: (node, owner) => {
    const key = `${owner}/${node.name ?? node.text}`;
    const made = element('details', '', element('summary', tone(node.tone), node.picture ? drawIcon(node) : null,
      element('span', 'said', node.text, node.note ? element('small', 'muted', node.note) : null),
      node.change ? element('small', 'muted', node.change) : null, sign('down')), ...(node.body ?? []).map(one => draw(one, owner)));
    made.open = openFolds.has(key);
    made.firstChild.dataset.key = key;
    made.addEventListener('toggle', () => (made.open ? openFolds.add(key) : openFolds.delete(key)));
    return made;
  },

  // What stands out. It leads somewhere, or says more about itself.
  Alert: (node, owner) => {
    const said = element('span', 'said', node.text, node.note ? element('small', '', node.note) : null);
    const parts = [node.picture ? drawIcon(node) : null, said];
    if (!node.order && !node.tip) {
      return element('div', `alert ${tone(node.tone)}`, ...parts);
    }

    if (!node.order) {
      const about = element('button', `alert ${tone(node.tone)}`, ...parts, sign('info'));
      const tip = element('div', 'tip muted', node.tip);
      opens(about, tip, `${owner}/line/${node.text}`);
      return element('div', '', about, tip);
    }

    const made = button('', node.order, `alert ${tone(node.tone)}`, false);
    made.append(...[...parts, sign('next')].filter(Boolean));
    return made;
  },

  Group: (node, owner) => element('div', 'group', node.text ? element('h4', '', node.text) : null, ...node.body.map(one => draw(one, owner))),

  // It leads to where it stands.
  Finished: node => {
    const made = button('', node.order, `finished ${node.isOff ? 'dark' : ''}`, false);
    made.append(structurePicture(node.picture),
      element('span', 'said', element('b', '', node.text, node.change ? element('small', `tag ${tone(node.tone)}`, node.change) : null), element('small', 'muted', node.note)),
      sign('next'));
    return made;
  },

  Tiles: (node, owner) => element('div', `tiles ${node.isMain ? 'large' : ''}`, ...node.body.flatMap(one => drawTile(one, owner))),

  Tabs: (node, owner) => {
    const chosen = node.body.find(one => one.text === openTabs.get(node.name)) ?? node.body[0];
    const tabs = element('div', 'chips', ...node.body.map(one => {
      const made = element('button', one === chosen ? 'on' : '', one.text);
      made.type = 'button';
      made.dataset.key = `${owner}/tab/${one.text}`;
      made.setAttribute('role', 'tab');
      made.setAttribute('aria-selected', `${one === chosen}`);
      made.addEventListener('click', () => {
        chooseTab(node.name, one.text);
        const again = draw(node, owner);
        all.replaceWith(again);
        again.querySelector('.chips > .on').focus({ preventScroll: true });
      });
      return made;
    }));
    tabs.setAttribute('role', 'tablist');
    const all = element('div', `tabs ${node.name}`, tabs, ...(chosen.body ?? []).map(one => draw(one, owner)));
    return all;
  },

  Switch: (node, owner) => element('div', 'switch', ...node.body.map(one => draw(one, owner))),

  Speech: (node, owner) => element('div', `speech ${node.isMain ? 'large' : ''} ${tone(node.tone)}`,
    element('div', 'who', element('span', 'sign', drawIcon(node)), element('span', '', element('b', '', node.name), ' ', element('small', 'muted', node.note ?? ''))),
    element('p', 'said', node.text), ...(node.body ?? []).map(one => draw(one, owner))),

  Link: node => {
    const made = button(node.text, node.order, 'link', false);
    made.append(sign('next'));
    return made;
  },

  Event: node => element('div', 'event', element('b', 'accent', node.name), element('i'), element('span', '', node.text)),

  Told: node => element('p', `told ${tone(node.tone)}`, drawIcon(node), element('span', '', node.text)),

  Structure: node => element('span', 'amount', structurePicture(node.picture), node.text),

  Input: (node, owner) => {
    const input = element('input');
    input.value = node.text;
    input.dataset.key = node.order;
    input.enterKeyHint = 'done';
    input.autocomplete = 'off';
    if (node.number) {
      input.maxLength = node.number;
    } else {
      input.inputMode = 'numeric';
    }

    input.addEventListener('change', () => send(`${node.order} ${input.value}`));
    input.addEventListener('keydown', event => event.key === 'Enter' && input.blur());
    const label = element('label', '', element('span', 'muted', node.name), input);
    return element('div', 'input', label, ...(node.body ?? []).map(one => draw(one, owner)), node.note ? element('small', 'muted', node.note) : null);
  },

  Table: node => {
    const [head, ...rows] = node.rows;
    return element('div', 'table', element('table', '',
      element('thead', '', element('tr', '', ...head.map(cell => element('th', '', cell)))),
      element('tbody', '', ...rows.map(row => element('tr', '', ...row.map((cell, i) => element(i === 0 ? 'th' : 'td', '', cell)))))));
  },

  // Worlds as a telescope shows them: points of light beside their star, each above what is known of it.
  // Only their sunlight tells them apart, for that is known.
  Sky: node => {
    const [letters, ...rows] = node.rows;
    return element('table', 'sky',
      element('thead', '', element('tr', '', element('th', 'star', element('i'), node.text), ...letters.map((letter, i) => {
        const light = element('i');
        light.style.opacity = Math.min(Math.max(node.cells[i] / 100, 0.35), 1);
        return element('th', '', light, letter);
      }))),
      element('tbody', '', ...rows.map(([name, ...values]) => element('tr', '', element('th', '', name),
        ...values.map(value => element('td', value === '?' ? 'muted' : '', value))))));
  },

  // One cell for each tonne of the hold.
  Cells: node => element('div', 'cells', ...node.cells.map((what, i) => {
    const cell = element('i', i >= node.number ? 'over' : '');
    if (what >= 0) {
      cell.style.background = node.colors[what] ?? 'var(--muted)';
    }

    return cell;
  })),
};

function structurePicture(type) {
  const canvas = element('canvas', 'picture');
  drawPicture(canvas, type);
  return canvas;
}

// What a tile means opens under its row.
function drawTile(node, owner) {
  const said = [
    element('span', 'name muted', node.picture ? drawIcon(node) : null, element('span', '', node.name)),
    element('span', 'value', node.text, node.change ? element('small', 'muted', node.change) : null),
    node.note ? element('small', `note ${tone(node.noteTone)}`, node.note) : null,
    node.plan ? element('small', `plan ${tone(node.planTone)}`, node.plan) : null,
  ];
  if (!node.tip) {
    return [element('div', `tile ${tone(node.tone)}`, ...said)];
  }

  const key = `${owner}/tip/${node.name}`;
  const made = element('button', `tile ${tone(node.tone)}`, ...said, sign('info'));
  const tip = element('p', 'tip muted', node.tip);
  made.setAttribute('aria-label', `About ${node.name}: ${node.text}`);
  opens(made, tip, key);
  return [made, tip];
}

function draw(node, owner) {
  // What is left out of the JSON is the default.
  return drawers[node.kind ?? 'Text'](node, owner);
}

function mark(node, type) {
  const made = element('button', `mark ${type} ${node.isOn ? 'on' : ''}`, element('i'), element('span', '', node.text,
    node.note ? element('small', node.noteTone ? tone(node.noteTone) : 'muted', node.note) : null));
  made.type = 'button';
  made.disabled = node.isOff ?? false;
  made.dataset.key = node.order;
  made.setAttribute('role', type);
  made.setAttribute('aria-checked', `${node.isOn ?? false}`);
  made.addEventListener('click', () => send(node.order));
  return made;
}

// Repeats while held: a pod is a lot of people to move one by one.
function stepButton(text, order, label) {
  const made = button(text, order, 'round', false);
  made.setAttribute('aria-label', label);
  if (order) {
    made.addEventListener('pointerdown', () => repeat(order));
    made.addEventListener('contextmenu', event => event.preventDefault());
  }

  return made;
}

function repeat(order) {
  const mine = held;
  if (!mine) {
    return;
  }

  mine.timer = setTimeout(function again() {
    mine.isRepeating = true;
    send(order);
    mine.timer = setTimeout(again, REPEAT_EVERY);
  }, REPEAT_DELAY);
}

/** @param {() => void} onRelease Called when a redraw is safe again. */
export function watchFingers(onRelease) {
  document.addEventListener('pointerdown', () => {
    held = { isRepeating: false, timer: 0 };
  }, { capture: true });
  const release = () => {
    if (!held) {
      return;
    }

    clearTimeout(held.timer);

    // The click comes after this event, and needs the button to be there still.
    setTimeout(() => {
      held = null;
      onRelease();
    }, 0);
  };
  for (const event of ['pointerup', 'pointercancel']) {
    window.addEventListener(event, release, { capture: true });
  }

  // A button that has been repeating is not clicked as well.
  document.addEventListener('click', event => {
    if (held?.isRepeating) {
      event.stopPropagation();
      event.preventDefault();
    }
  }, { capture: true });
}
