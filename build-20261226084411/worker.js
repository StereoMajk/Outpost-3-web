// Runs the game away from the page, so that the page never stands still.
//
//   page -- orders --> here: Bridge.Order for each, then Bridge.View once --> page
//
// Orders that pile up while a forecast runs are answered together.

import { dotnet } from './_framework/dotnet.js';

const SNAPSHOT_DELAY = 700;

let bridge = null;
let waiting = [];
let isScheduled = false;
let snapshotTimer = 0;
let lastSnapshot = null;

self.onmessage = ({ data }) => {
  if (data.keep) {
    keepNow(data.keep);
    return;
  }

  waiting.push(data);
  schedule();
};

function schedule() {
  if (bridge && !isScheduled) {
    isScheduled = true;
    setTimeout(work, 0);
  }
}

function work() {
  isScheduled = false;
  const messages = waiting;
  waiting = [];
  if (messages.length === 0) {
    return;
  }

  let problem = null;
  for (const message of messages) {
    try {
      if (message.restore !== undefined) {
        bridge.Restore(message.restore);
      } else {
        bridge.Order(message.order);
      }
    } catch (error) {
      problem = `${error.message ?? error}`;
    }
  }

  try {
    self.postMessage({ page: JSON.parse(bridge.View()), problem, answered: messages.length });
  } catch (error) {
    self.postMessage({ problem: `${error.message ?? error}`, answered: messages.length });
  }

  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(snapshot, SNAPSHOT_DELAY);
}

/** Before the page is put away, or for a file: what was ordered so far, without waiting. */
function keepNow(purpose) {
  if (!bridge) {
    return;
  }

  if (waiting.length > 0) {
    work();
  }

  clearTimeout(snapshotTimer);
  snapshot();
  self.postMessage({ kept: purpose });
}

// Every order is kept, because a phone may close the page at any time.
function snapshot() {
  const text = bridge.Snapshot();
  if (text !== null && text !== undefined && text !== lastSnapshot) {
    lastSnapshot = text;
    self.postMessage({ snapshot: text });
  }
}

try {
  const { getAssemblyExports, getConfig } = await dotnet.create();
  const exports = await getAssemblyExports(getConfig().mainAssemblyName);
  bridge = exports.Outpost.Web.Bridge;
  self.postMessage({ ready: true });
  if (waiting.length > 0) {
    schedule();
  }
} catch (error) {
  self.postMessage({ failed: `${error.message ?? error}` });
}
