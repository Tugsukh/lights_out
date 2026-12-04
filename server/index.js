/**
 * server/index.js
 * ---------------
 * Entry point (`npm start`). Starts the game server and prints the address
 * the other players on the LAN have to type into their browser.
 *
 * Port: PORT from the environment, otherwise server.port from shared/config.js.
 * If that default port is already taken (a forgotten earlier server, another
 * game...) the next free port is used and a notice is printed. When PORT was
 * set explicitly it is never changed: that is an error instead.
 */

import { CONFIG } from '../shared/config.js';
import { createServer, lanAddresses } from './server.js';

const preferred = Number(process.env.PORT) || CONFIG.server.port;
const explicit = process.env.PORT !== undefined;
const TRIES = 10;

async function main() {
  const server = createServer();
  let port = preferred;
  for (let attempt = 0; ; attempt++) {
    try {
      port = await server.listen(port);
      break;
    } catch (err) {
      const canRetry = err.code === 'EADDRINUSE' && !explicit && attempt < TRIES - 1;
      if (!canRetry) {
        console.error('');
        console.error(`Could not start the server on port ${port}: ${err.message}`);
        if (err.code === 'EADDRINUSE') {
          console.error('Another program is already using that port.');
          console.error('  - Is an earlier copy of this server still running in another window? Close it, or');
          console.error(`  - pick another port, e.g. run:  PORT=${port + 1} npm start`);
        }
        console.error('');
        process.exit(1);
      }
      port += 1;
    }
  }

  const addresses = lanAddresses();
  console.log('');
  console.log('  Lights Out - Hide & Seek');
  console.log('  -------------------------');
  if (port !== preferred) {
    console.log(`  !! Port ${preferred} is already in use by another program.`);
    console.log(`  !! This server uses port ${port} instead - share the address BELOW, not :${preferred}.`);
    console.log(`  !! To get port ${preferred} back: close that program, or run  PORT=${preferred} npm start`);
    console.log('');
  }
  console.log(`  On this PC : http://localhost:${port}`);
  if (addresses.length === 0) {
    console.log('  No LAN network adapter found (Wi-Fi / Ethernet disconnected?).');
  } else {
    console.log('  On the LAN : other players open one of these in their browser');
    for (const ip of addresses) console.log(`               http://${ip}:${port}`);
  }
  console.log('');
  console.log('  Press Ctrl+C to stop the server.');
  console.log('');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
