/**
 * server/server.js
 * ----------------
 * Wires Express (static files) + Socket.io (game traffic) + the Game.
 * Exported as a factory so tests can start a private server on a free port.
 *
 * Nothing is loaded from the internet: the page, the game code, Three.js and the
 * Socket.io client are all served from this machine.
 */

import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { Game } from './game.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** IPv4 addresses other machines on the LAN can reach this one by. */
export function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

export function createServer() {
  const app = express();
  app.disable('x-powered-by');

  // --- static files, all local -------------------------------------------------
  // Game page + client code
  app.use(express.static(path.join(ROOT, 'client')));
  // Code shared by server and browser (config, physics, map)
  app.use('/shared', express.static(path.join(ROOT, 'shared')));
  // Three.js and its addons, straight from node_modules via the import map in index.html
  app.use('/vendor/three', express.static(path.join(ROOT, 'node_modules/three/build')));
  app.use('/vendor/three/addons', express.static(path.join(ROOT, 'node_modules/three/examples/jsm')));
  // Typeface fonts for the 3D words of the start menu
  app.use('/vendor/three/fonts', express.static(path.join(ROOT, 'node_modules/three/examples/fonts')));
  // Socket.io client (ES module build)
  const socketClientFile = path.join(ROOT, 'node_modules/socket.io-client/dist/socket.io.esm.min.js');
  if (fs.existsSync(socketClientFile)) {
    app.get('/vendor/socket.io/socket.io.esm.min.js', (req, res) => res.sendFile(socketClientFile));
  }

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, { serveClient: false });
  const game = new Game();
  game.attach(io);

  io.on('connection', (socket) => {
    // Not part of the lobby yet: tell the client its id and what the lobby looks like.
    socket.emit('hello', { selfId: socket.id, state: game.publicState() });

    socket.on('lobby:join', (data = {}) => {
      const res = game.join(socket.id, data.name, data.color);
      if (!res.ok) {
        socket.emit('join:error', { text: res.error });
        return;
      }
      const p = res.player;
      socket.emit('joined', {
        you: game.publicPlayer(p),
        state: game.publicState(),
        spawn: { x: p.x, y: p.y, z: p.z, yaw: p.yaw, seq: p.seq }, // where the client starts predicting from
      });
      // Joined while a round is running: show its stations, and the result if it is over.
      if (game.round) {
        socket.emit('round:start', game.roundStartInfo());
        if (game.phase === 'ended' && game.round.result) socket.emit('round:end', game.round.result);
      }
    });

    socket.on('lobby:ready', (ready) => game.setReady(socket.id, ready));
    socket.on('lobby:settings', (patch) => game.updateSettings(socket.id, patch));
    socket.on('lobby:start', () => game.startRound(socket.id));
    socket.on('round:again', () => game.playAgain(socket.id));
    socket.on('round:lobby', () => game.backToLobby(socket.id));
    socket.on('move', (m) => game.handleMove(socket.id, m));
    socket.on('catch', () => game.handleCatch(socket.id));
    socket.on('task:open', (m) => game.openTask(socket.id, m));
    socket.on('task:answer', (m) => game.answerTask(socket.id, m));
    socket.on('task:cancel', () => game.cancelTask(socket.id));
    socket.on('hide:enter', (m) => game.enterHide(socket.id, m));
    socket.on('hide:exit', () => game.exitHide(socket.id));
    socket.on('hide:search', (m) => game.searchHide(socket.id, m));
    socket.on('power:fix', () => game.fixPower(socket.id));

    // Clock synchronisation: the client measures the round trip and the offset
    // between its clock and the server's, so it can interpolate remote players.
    socket.on('time', (ack) => {
      if (typeof ack === 'function') ack(Date.now());
    });

    socket.on('disconnect', () => game.leave(socket.id));
  });

  return {
    httpServer,
    io,
    game,
    /**
     * Start listening. Pass 0 for a free port (tests). Resolves to the port
     * number, or rejects with the underlying error (e.g. EADDRINUSE).
     */
    listen(port = 3000, host = '0.0.0.0') {
      return new Promise((resolve, reject) => {
        const onError = (err) => {
          httpServer.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          httpServer.off('error', onError);
          resolve(httpServer.address().port);
        };
        httpServer.once('error', onError);
        httpServer.once('listening', onListening);
        httpServer.listen(port, host);
      });
    },
    close() {
      game.detach();
      io.close();
      return new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}
