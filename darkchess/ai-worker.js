'use strict';

importScripts('engine.js', 'ai.js');

self.onmessage = function (e) {
  const { id, state, opts } = e.data;
  try {
    const res = BanqiAI.chooseMoveDetailed(state, opts);
    self.postMessage({ id, res });
  } catch (err) {
    self.postMessage({ id, error: err && err.message ? err.message : String(err) });
  }
};
