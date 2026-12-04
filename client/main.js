/**
 * client/main.js
 * --------------
 * Entry point of the game page: start the game, or explain in plain words what
 * went wrong (the players at a LAN party are not the ones who wrote this).
 */

import { ClientGame } from './game.js';

/** Show the error card. `first` and `second` are the two words of the big title. */
function fail(first, second, message, err) {
  if (err) console.error(err);
  const box = document.getElementById('fatal');
  box.querySelector('.logo').innerHTML = `${first}<span>${second}</span>`;
  document.getElementById('fatal-text').textContent = message;
  box.querySelector('.foot').textContent =
    'Try another browser (Chrome, Edge or Firefox), update the graphics drivers or turn hardware acceleration on, then reload the page.';
  box.classList.remove('hidden');
}

try {
  new ClientGame(document.getElementById('scene'));
} catch (err) {
  const noWebgl = /webgl|context/i.test(String(err?.message || err));
  fail(
    noWebgl ? 'NO' : 'CANNOT',
    noWebgl ? 'WEBGL' : 'START',
    (noWebgl ? 'The browser could not start WebGL, which the 3D view needs.' : 'The game crashed while starting.') + `\n\n${err?.message || err}`,
    err,
  );
}

// A game script that fails to load (server not running / not serving the files)
// never reaches the try/catch above: the browser reports it as an error event
// on the <script> element instead.
window.addEventListener(
  'error',
  (e) => {
    const box = document.getElementById('fatal');
    if (e.target?.tagName !== 'SCRIPT' || !box.classList.contains('hidden')) return;
    fail(
      'CANNOT',
      'START',
      `The game code could not be loaded (${e.target.src || 'script'}).\n\nIs the game server running (npm start), and is this page opened from its address?`,
      null,
    );
  },
  true,
);
