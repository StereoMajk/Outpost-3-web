// The page around the game: it sends orders to the worker, shows what comes back, and keeps the saves.

import { drawPicture, fetchDeparture, fetchLanding } from './art.js';
import { Departure } from './departure.js';
import { Landing } from './landing.js';
import { chooseTab, connect, drawIcon, drawPeople, element, fill, isHolding, sign, watchFingers } from './ui.js';
import { GameMap } from './map.js';
import { Years } from './years.js';

const SAVE = 'outpost3.save';
const PLAYING = 'outpost3.playing';
const BUSY_AFTER = 180;
const TOAST_TIME = 5000;
const MORE = 'more';
const ROVER = 'land';
const NEWS = 'news';

const MOST_SEED = 99999;

// Dragged lower than this, the panel closes. In pixels, as is what stays of the map above it.
const LEAST_SHEET = 120;
const LEAST_MAP = 90;

// The numbers that something just finished has changed stay lit so long, in ms.
const LIT_TIME = 2200;

// The panel stands beside the map there, and hides nothing of it. As in style.css.
const beside = matchMedia('(min-width: 820px), (orientation: landscape) and (min-width: 600px)');

// The rest are under More on a phone. A wide window has room for all.
const FIRST_TABS = 4;

const byId = id => document.getElementById(id);
const game = byId('game');
const worker = new Worker('./worker.js', { type: 'module' });
const map = new GameMap(byId('map'), byId('places'), byId('signs'), tap, text => {
  byId('no-map').textContent = text;
}, openHeld);
const years = new Years(byId('page'), year => {
  // Another screen may have come already, and wait for a finger to let go.
  if (page.passing) {
    byId('title-note').textContent = `${page.passing.head.note} ${year}`;
  }
}, drawWhenFree);

const landing = new Landing(byId('sky'), drawWhenFree);

// Between two screens, and only on this page: the game knows of no such screens. Each is shown to who comes from the one before.
const FILMS = [
  { name: 'departure', after: 'packing', film: new Departure(byId('sky'), drawWhenFree), footOf: () => page.leaving },
  { name: 'landing', after: 'survey', film: landing, footOf: () => page.landing?.foot },
];

let page = null;
let opened = null;

// The panel that waits until the map has shown what was finished, on a phone.
let held = null;
let lastShow = 0;
let lastChosen;
let litTimer = 0;
let unanswered = 0;
let busyTimer = 0;
let isDrawLate = false;

connect(order);
watchFingers(() => isDrawLate && draw());

worker.onmessage = ({ data }) => {
  if (data.failed) {
    byId('loading').textContent = `The rules could not be loaded: ${data.failed}. A browser from 2023 or later is needed.`;
  } else if (data.ready) {
    begin();
  } else if (data.snapshot) {
    keep(data.snapshot);
  } else if (data.kept) {
    if (data.kept === 'file') {
      download();
    }
  } else {
    receive(data);
  }
};
worker.onerror = event => {
  byId('loading').textContent = `The rules could not be loaded. ${event.message ?? ''}`;
};

function post(message) {
  unanswered++;
  if (!busyTimer) {
    busyTimer = setTimeout(() => document.body.classList.add('busy'), BUSY_AFTER);
  }

  worker.postMessage(message);
}

/** Orders that begin with @ are for this page. */
function order(text) {
  if (text === '@continue') {
    resume();
  } else if (text === '@import') {
    byId('file').click();
  } else if (text === '@export') {
    worker.postMessage({ keep: 'file' });
  } else if (text === '@pass') {
    const passing = FILMS.find(({ film }) => film.isOn);
    (passing?.film ?? years).finish();
  } else if (text === '@seed') {
    post({ order: `seed ${anySeed()}` });
  } else {
    post({ order: text });
  }
}

function receive({ page: next, problem, answered }) {
  unanswered -= answered;
  if (unanswered <= 0) {
    clearTimeout(busyTimer);
    busyTimer = 0;
    document.body.classList.remove('busy');
  }

  if (problem || next?.error) {
    toast(problem ?? next.error);
  }

  if (!next) {
    return;
  }

  page = next;
  if (page.show && page.show.number !== lastShow) {
    lastShow = page.show.number;
    opened = page.show.panel;
    held = null;
    light();
    if (page.show.tab) {
      chooseTab(opened, page.show.tab);
    }
  }

  if (page.screen === 'menu') {
    sessionStorage.removeItem(PLAYING);
    lastShow = 0;
  }

  drawWhenFree();
}

function drawWhenFree() {
  if (isHolding()) {
    isDrawLate = true;
  } else {
    draw();
  }
}

function draw() {
  isDrawLate = false;
  const showing = FILMS.find(({ after, film, footOf }) => footOf() && (film.isOn || (game.dataset.screen === after && film.start(page))));
  if (showing) {
    game.dataset.screen = showing.name;
    fill(byId('foot'), showing.footOf(), showing.name);
    return;
  }

  FILMS.forEach(({ film }) => film.stop());
  if (page.screen === 'packing') {
    fetchDeparture();
  } else if (page.screen === 'survey' && landing.isWanted) {
    fetchLanding(page.top.flatMap(node => node.body ?? []).find(node => node.kind === 'Planet' && node.isOn).picture);
  }

  if (game.dataset.screen !== page.screen) {
    game.dataset.screen = page.screen;
    byId('page').scrollTop = 0;
    years.start(page.passing ? page.body.filter(node => node.kind === 'Event').map(node => Number(node.name)) : []);
  }

  if (!page.map) {
    const { head, foot } = years.isPassing ? page.passing : page;
    drawHead(head);
    fill(byId('top'), page.top, page.screen);
    fill(byId('page'), page.body.flatMap(node => (node.order === '@continue' ? continueWith(node) : [node])), page.screen, page.about);
    fill(byId('foot'), foot, page.screen);
    years.show();
    return;
  }

  fill(byId('status'), page.status, 'status');

  game.dataset.panel = opened ?? '';
  drawFleet();
  map.show(page.map, chooseMachine, order);
  if (opened === NEWS && !beside.matches && map.isShowing && (page.map.finished.items.some(item => item.name || item.isLanding) || map.isAnybodyOut)) {
    [held, opened] = [opened, null];
    byId('sheet').hidden = true;
    map.glideToFinished();
  }

  byId('level-name').textContent = page.map.levelName;
  byId('level-note').textContent = page.map.levelNote ?? '';
  byId('up').disabled = !page.map.level;
  byId('down').disabled = (page.map.level ?? 0) >= page.map.levelCount - 1;
  byId('end-turn').disabled = !page.canEndTurn;
  drawPanels();
}

/** The map is done. What waited for it opens under what was finished. */
function openHeld() {
  if (!held) {
    return;
  }

  [opened, held] = [held, null];
  drawPanels();
  map.glideToFinished();
}

/** Lights the numbers that something just finished has changed, for a while. */
function light() {
  clearTimeout(litTimer);
  game.classList.toggle('lit', Boolean((page.map?.finished?.show && page.map.finished.items.some(item => !item.isLanding)) || page.elsewhere));
  litTimer = setTimeout(() => game.classList.remove('lit'), LIT_TIME);
}

function drawHead(head) {
  byId('head').hidden = !head;
  if (!head) {
    return;
  }

  byId('title').textContent = head.title;
  byId('title-note').textContent = head.note ?? '';
  byId('back').hidden = !head.back;
  byId('steps').replaceChildren(...Array.from({ length: head.steps ?? 0 }, (_, i) => element('i', i < (head.done ?? 0) ? 'done' : '')));
}

/** Not offered without a save, and it says which game that is. */
function continueWith(node) {
  const save = stored();
  if (!save) {
    return [];
  }

  try {
    const { world, turn } = JSON.parse(save);
    return [{ ...node, change: `${world.name}, turn ${turn}` }];
  } catch {
    // The orders of a voyage, and no colony yet.
    return [{ ...node, change: 'Before the landing' }];
  }
}

function drawPanels() {
  const tabs = page.panels.filter(panel => panel.isTab);
  const rest = tabs.slice(FIRST_TABS);

  // What is being placed or looked at closes by itself when it is gone.
  let panel = page.panels.find(one => one.id === opened);
  if (!panel && opened !== MORE) {
    opened = null;
  }

  byId('tabs').replaceChildren(
    ...tabs.map((one, i) => tab(one.id, one.name, drawIcon({ picture: one.icon }), one.hasNews, i >= FIRST_TABS ? 'rest' : '')),
    tab(MORE, 'More', sign('more'), rest.some(one => one.hasNews), rest.some(one => one.id === opened) ? 'more on' : 'more'));

  const isMore = opened === MORE;
  game.dataset.panel = opened ?? '';
  byId('sheet').hidden = opened === null;
  byId('sheet-name').textContent = isMore ? 'More' : panel?.name ?? '';
  byId('sheet-note').textContent = isMore || panel?.isTab ? '' : panel?.note ?? '';
  byId('sheet-picture').hidden = !panel?.picture;
  if (panel?.picture) {
    drawPicture(byId('sheet-picture'), panel.picture);
  }

  fill(byId('sheet-stock'), panel?.stock, 'stock');
  fill(byId('sheet-foot'), panel?.foot, 'foot');
  byId('sheet-foot').hidden = !panel?.foot;
  byId('tabs').hidden = byId('end-turn').hidden = Boolean(panel?.foot);
  game.classList.toggle('made', Boolean(page.map.finished?.items.some(item => item.name)));
  fill(byId('over'), nodesOver(panel), opened ?? 'alert');
  drawFleet();
  const reminder = held || !page.reminder ? [] : [page.reminder];
  fill(byId('reminder'), reminder, 'reminder');
  if (isMore) {
    const list = element('div', 'list', ...rest.map(one => {
      const made = element('button', one.hasNews ? 'news' : '', element('span', 'sign', drawIcon({ picture: one.icon })),
        element('span', 'said', element('b', '', one.name), element('small', 'muted', one.note ?? '')), sign('next'));
      made.type = 'button';
      made.addEventListener('click', () => open(one.id));
      return made;
    }));
    const body = byId('sheet-body');
    body.dataset.name = MORE;
    body.replaceChildren(list);
  } else if (panel) {
    fill(byId('sheet-body'), panel.body ?? [], panel.id);
  }
}

/** All that drives, whatever is open. What needs the player comes first, and those at home last. */
function drawFleet() {
  const fleet = byId('fleet');
  const along = fleet.scrollLeft;
  fleet.replaceChildren(...page.map.machines.map(machine => {
    const picture = element('canvas', '');
    drawPicture(picture, machine.picture);
    const isOn = machine.isOn && opened === ROVER;
    const needsPlayer = machine.mood === 'Trouble' || machine.mood === 'Waiting';
    const made = element('button', `machine ${machine.mood.toLowerCase()} ${isOn ? 'on' : ''}`, picture,
      element('b', '', machine.name, machine.people ? drawPeople(machine.people) : null), element('small', '', machine.state), needsPlayer ? element('i', '', '!') : null);
    made.type = 'button';
    made.setAttribute('aria-pressed', `${isOn}`);
    made.addEventListener('click', () => chooseMachine(machine));
    return made;
  }));
  fleet.scrollLeft = along;

  // Whoever chose it on the map finds its card in sight too, and sees the others again after.
  const chosen = opened === ROVER ? page.map.machines.find(machine => machine.isOn)?.number : undefined;
  if (chosen !== undefined && chosen !== lastChosen) {
    fleet.querySelector('.on').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  lastChosen = chosen;

  // Beside the panel they stand in a column at the left, and else in a row at the top.
  const bottomOf = one => (one.childElementCount > 0 ? one.offsetTop + one.offsetHeight : 0);
  const over = bottomOf(byId('over'));
  const cards = bottomOf(fleet);
  map.cover(beside.matches ? { left: cards > 0 ? fleet.offsetLeft + fleet.offsetWidth : 0, above: 0, all: over } : { left: 0, above: cards, all: Math.max(cards, over) });
}

/** The map moves to it, and what it can be told opens. A second tap closes that. */
function chooseMachine({ number, isOn }) {
  if (isOn && opened === ROVER) {
    close();
  } else {
    order(`machine ${number}`);
  }
}

/**
 * What lies over the map: what cannot wait, what the panel puts there, and what was finished elsewhere. News tells of that
 * too, and on a phone leaves no room for it.
 */
function nodesOver(panel) {
  const elsewhere = page.elsewhere && (opened === null || (opened === NEWS && beside.matches)) ? [page.elsewhere] : [];
  const alert = opened === null && !held && page.alert ? [page.alert] : [];
  return [...alert, ...elsewhere, ...(panel?.over ?? [])];
}

function tab(id, name, icon, hasNews, className) {
  const made = element('button', `${className} ${opened === id ? 'on' : ''} ${hasNews ? 'news' : ''}`, icon, element('span', '', name));
  made.type = 'button';
  made.dataset.tab = id;
  made.addEventListener('click', () => (opened === id ? close() : open(id)));
  return made;
}

/** At once, with what is known. The game fills in what it did not send while the panel was closed. */
function open(id) {
  opened = id;
  held = null;
  if (id !== MORE) {
    post({ order: `panel ${id}` });
  } else if (isRoverOpen()) {
    order('cancel');
  }

  drawPanels();
}

function close() {
  const isPlacing = page.map?.placing || page.map?.tile !== undefined || isRoverOpen();
  opened = null;
  drawPanels();
  if (isPlacing) {
    order('cancel');
  }
}

function isRoverOpen() {
  return Boolean(page.map?.aim.isChoosing || page.map?.machines.some(machine => machine.isOn));
}

/** While something is placed, a second tap on the same tile builds it. */
function tap(x, y) {
  const tile = (y * page.map.width) + x;
  order(page.map.placing && page.map.tile === tile ? 'build' : `tap ${x} ${y}`);
}

/** A finger on the head of the panel makes it lower or higher, for more of the map or more of the panel. */
function dragSheet() {
  const sheet = byId('sheet');
  const head = byId('sheet-head');
  let from = null;
  head.addEventListener('pointerdown', event => {
    if (!event.target.closest('button')) {
      from = { y: event.clientY, height: sheet.offsetHeight };
      head.setPointerCapture(event.pointerId);
    }
  });
  head.addEventListener('pointermove', event => {
    if (from) {
      const most = sheet.offsetHeight + byId('ground').offsetHeight - LEAST_MAP;
      game.style.setProperty('--sheet', `${Math.min(Math.max(from.height + from.y - event.clientY, 0), most)}px`);
    }
  });
  for (const event of ['pointerup', 'pointercancel']) {
    head.addEventListener(event, () => {
      const isLow = from && sheet.offsetHeight < LEAST_SHEET && sheet.offsetHeight < from.height;
      from = null;
      if (isLow) {
        game.style.removeProperty('--sheet');
        close();
      }
    });
  }
}

dragSheet();
for (const [id, name] of [['back', 'back'], ['close', 'close'], ['up', 'up'], ['down', 'down'], ['home', 'home']]) {
  byId(id).prepend(sign(name));
}

byId('close').addEventListener('click', close);
byId('back').addEventListener('click', () => order(page.head.back));
byId('up').addEventListener('click', () => order(`level ${(page.map.level ?? 0) - 1}`));
byId('down').addEventListener('click', () => order(`level ${(page.map.level ?? 0) + 1}`));
byId('home').addEventListener('click', () => order('center'));

// Whoever is in a hurry skips what the map shows, but not the news.
byId('end-turn').addEventListener('click', () => (held ? map.finish() : order('turn')));

// ---- Saves

function stored() {
  try {
    return localStorage.getItem(SAVE);
  } catch {
    return null;
  }
}

function keep(snapshot) {
  try {
    localStorage.setItem(SAVE, snapshot);
    sessionStorage.setItem(PLAYING, '1');
  } catch {
    toast('This browser cannot store saves. Save to a file under Game.');
  }
}

function resume() {
  const save = stored();
  if (save) {
    post({ restore: save });
  }
}

function download() {
  const link = element('a');
  link.href = URL.createObjectURL(new Blob([stored() ?? ''], { type: 'application/octet-stream' }));
  link.download = `outpost3-turn-${page.status[0].text}.outpost`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), TOAST_TIME);
}

byId('file').addEventListener('change', async event => {
  const [file] = event.target.files;
  if (file) {
    post({ restore: await file.text() });
  }

  event.target.value = '';
});

// A phone that turns to something else may never come back to this page.
document.addEventListener('visibilitychange', () => document.hidden && worker.postMessage({ keep: 'later' }));

function toast(text) {
  const box = byId('toast');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    box.hidden = true;
  }, TOAST_TIME);
}

// ---- Start

/**
 * ?seed=7                       land with the standard hold
 * ?seed=7&screen=Setup          or Packing, Arrival, Survey
 * ?seed=7&world=SlowTurner      land on an average world of a kind
 *
 * A page that was closed while playing, as phones do, goes on where it was.
 */
function begin() {
  const asked = new URLSearchParams(location.search);
  if (asked.has('seed')) {
    const world = asked.get('world');
    order(`seed ${asked.get('seed')}`);
    order(`start ${world ? `Colony ${world}` : asked.get('screen') ?? 'Colony'}`);

    // Or a reload would start over.
    history.replaceState(null, '', location.pathname);
  } else if (sessionStorage.getItem(PLAYING) && stored()) {
    resume();
  } else {
    order(`seed ${anySeed()}`);
  }
}

function anySeed() {
  return 1 + Math.floor(Math.random() * MOST_SEED);
}

// For the browser tests.
window.outpost = { map, page: () => page, save: stored, isIdle: () => unanswered === 0 };
