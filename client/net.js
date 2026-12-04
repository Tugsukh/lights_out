/**
 * client/net.js
 * -------------
 * The Socket.io connection and an estimate of the server clock.
 *
 * The server stamps every snapshot with its own time. To draw remote players
 * smoothly we need to answer "what is the server time right now?" on the
 * client: every few seconds we measure the round trip of a tiny echo request
 * and keep the offset measured on the fastest round trip.
 */

import { io } from '/vendor/socket.io/socket.io.esm.min.js';
import { CONFIG } from '/shared/config.js';

export function createNet() {
  const socket = io({ transports: ['websocket', 'polling'] });

  let offset = 0; // serverTime = performance.now() + offset
  let rtt = 0; // last round trip in ms
  let bestRtt = Infinity; // best round trip seen
  let synced = false;

  function sync() {
    const sent = performance.now();
    socket.emit('time', (serverNow) => {
      const received = performance.now();
      rtt = received - sent;
      // The fastest round trip was least disturbed by jitter, so it is the best sample.
      if (rtt <= bestRtt || !synced) {
        bestRtt = rtt;
        offset = serverNow - (sent + received) / 2;
        synced = true;
      }
    });
  }

  socket.on('connect', sync);
  setInterval(() => {
    if (socket.connected) sync();
  }, CONFIG.net.pingIntervalMs);

  return {
    socket,
    /** Best estimate of the server's Date.now(), in ms. */
    now() {
      return performance.now() + offset;
    },
    rtt() {
      return rtt;
    },
  };
}
