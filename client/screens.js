/**
 * client/screens.js
 * -----------------
 * DOM overlays outside the HUD: the start-menu panels (join form, how to play,
 * settings, credits), the lobby panel (player list,
 * host settings, ready / start buttons), the "click to play" layer, the
 * seeker's black counting screen, the end screen and the error overlays.
 *
 * Everything here only *displays* state decided by the server and forwards the
 * player's clicks to the handlers given to createScreens().
 */

import { CONFIG, PLAYER_COLORS, SETTING_DEFS, formatClock } from '/shared/config.js';
import { colorHex } from './avatars.js';
import { QUALITY, LOOK_CHOICES } from './settings.js';

function formatSetting(def, value) {
  if (def.unit === 'min') return formatClock(value);
  if (def.unit === 's') return `${value}s`;
  if (def.unit === 'tasks' && value === 0) return 'Auto (scales with players)';
  return String(value);
}

export function createScreens(handlers) {
  const $ = (id) => document.getElementById(id);

  /* ================================================================ */
  /* Join screen                                                      */
  /* ================================================================ */

  const join = {
    root: $('join-screen'),
    form: $('join-form'),
    name: $('join-name'),
    colors: $('join-colors'),
    info: $('join-info'),
    error: $('join-error'),
  };
  let selectedColor = PLAYER_COLORS[0].id;
  let taken = new Set();
  const swatches = new Map();

  const freeColor = () => PLAYER_COLORS.find((c) => !taken.has(c.id))?.id ?? PLAYER_COLORS[0].id;
  const selectColor = (id) => {
    selectedColor = id;
    for (const [key, node] of swatches) node.classList.toggle('selected', key === id);
  };
  for (const c of PLAYER_COLORS) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'swatch';
    node.style.setProperty('--c', c.hex);
    node.title = c.id;
    node.setAttribute('aria-label', c.id);
    node.addEventListener('click', () => {
      if (!taken.has(c.id)) selectColor(c.id);
    });
    join.colors.appendChild(node);
    swatches.set(c.id, node);
  }
  selectColor(freeColor());

  join.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = join.name.value.trim();
    if (!name) {
      join.name.focus();
      return;
    }
    join.error.classList.add('hidden');
    handlers.onJoin(name, selectedColor);
  });

  /* ================================================================ */
  /* Lobby panel                                                      */
  /* ================================================================ */

  const lobby = {
    root: $('lobby-panel'),
    count: $('lobby-count'),
    players: $('lobby-players'),
    settings: $('lobby-settings'),
    note: $('lobby-note'),
    ready: $('btn-ready'),
    walk: $('btn-walk'),
    start: $('btn-start'),
  };

  // Settings are built once; renderLobby() updates their values.
  const controls = { rows: {}, modes: {}, seekerSelect: null, seekerRow: null };
  for (const def of Object.values(SETTING_DEFS)) {
    const row = document.createElement('div');
    row.className = 'setting-row';
    const label = document.createElement('label');
    label.textContent = def.label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = def.min;
    input.max = def.max;
    input.step = def.step;
    input.value = def.def;
    const value = document.createElement('span');
    value.className = 'setting-value';
    value.textContent = formatSetting(def, def.def);
    // Show the value while dragging, tell the server only when the slider is released.
    input.addEventListener('input', () => (value.textContent = formatSetting(def, Number(input.value))));
    input.addEventListener('change', () => handlers.onSettings({ [def.key]: Number(input.value) }));
    row.append(label, input, value);
    lobby.settings.appendChild(row);
    controls.rows[def.key] = { row, input, value, def };
  }

  const seekerRow = document.createElement('div');
  seekerRow.className = 'setting-row setting-seeker';
  const seekerLabel = document.createElement('label');
  seekerLabel.textContent = 'Seeker';
  const choices = document.createElement('div');
  choices.className = 'choices';
  for (const [mode, text] of [['random', 'Random'], ['chosen', 'Chosen by host']]) {
    const wrap = document.createElement('label');
    wrap.className = 'choice';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'seeker-mode';
    radio.value = mode;
    radio.addEventListener('change', () => {
      if (radio.checked) handlers.onSettings({ seekerMode: mode, seekerId: mode === 'chosen' ? controls.seekerSelect.value || null : null });
    });
    controls.modes[mode] = radio;
    wrap.append(radio, document.createTextNode(text));
    choices.appendChild(wrap);
  }
  const seekerSelect = document.createElement('select');
  seekerSelect.id = 'setting-seeker-player';
  seekerSelect.addEventListener('change', () => handlers.onSettings({ seekerId: seekerSelect.value || null }));
  controls.seekerSelect = seekerSelect;
  choices.appendChild(seekerSelect);
  seekerRow.append(seekerLabel, choices);
  controls.seekerRow = seekerRow;
  lobby.settings.appendChild(seekerRow);

  lobby.ready.addEventListener('click', () => handlers.onReadyToggle());
  lobby.walk.addEventListener('click', () => handlers.onWalk());
  lobby.start.addEventListener('click', () => handlers.onStart());

  function renderLobby(state, selfId) {
    const me = state.players.find((p) => p.id === selfId) || null;
    const isHost = !!me && me.isHost;
    const lineup = state.players.filter((p) => p.willPlay);

    lobby.count.textContent = `${state.players.length} / ${CONFIG.lobby.maxPlayers} players`;

    const rows = state.players.map((p) => {
      const li = document.createElement('li');
      li.className = 'player-row';
      const dot = document.createElement('span');
      dot.className = 'player-dot';
      dot.style.setProperty('--c', colorHex(p.color));
      const name = document.createElement('span');
      name.className = 'player-name';
      name.textContent = p.name;
      if (p.id === selfId) {
        const you = document.createElement('span');
        you.className = ' you';
        you.textContent = ' (you)';
        name.appendChild(you);
      }
      const badge = document.createElement('span');
      if (p.isHost) {
        badge.className = 'badge badge-host';
        badge.textContent = 'Host';
      } else if (p.ready) {
        badge.className = 'badge badge-ready';
        badge.textContent = 'Ready';
      } else {
        badge.className = 'badge badge-waiting';
        badge.textContent = 'Not ready';
      }
      li.append(dot, name, badge);
      return li;
    });
    lobby.players.replaceChildren(...rows);

    // Settings values + whether this player may edit them.
    for (const [key, c] of Object.entries(controls.rows)) {
      c.input.value = state.settings[key];
      c.value.textContent = formatSetting(c.def, state.settings[key]);
      c.input.disabled = !isHost;
      c.row.classList.toggle('readonly', !isHost);
    }
    controls.seekerRow.classList.toggle('readonly', !isHost);
    controls.modes.random.checked = state.settings.seekerMode !== 'chosen';
    controls.modes.chosen.checked = state.settings.seekerMode === 'chosen';
    for (const radio of Object.values(controls.modes)) radio.disabled = !isHost;
    const previous = seekerSelect.value;
    seekerSelect.replaceChildren(
      ...lineup.map((p) => {
        const option = document.createElement('option');
        option.value = p.id;
        option.textContent = p.name;
        return option;
      }),
    );
    seekerSelect.value = lineup.some((p) => p.id === (state.settings.seekerId || previous)) ? state.settings.seekerId || previous : '';
    seekerSelect.disabled = !isHost || state.settings.seekerMode !== 'chosen';

    if (isHost) {
      lobby.note.textContent = state.canStart
        ? `Starting with ${lineup.length} player${lineup.length === 1 ? '' : 's'}. Players who are not ready sit the round out.`
        : `At least ${CONFIG.lobby.minPlayers} players must be ready (you count). Waiting for the others…`;
    } else {
      lobby.note.textContent = me?.ready ? 'You are ready. The host starts the round.' : 'Press "I\'m ready" so the host can start.';
    }

    lobby.ready.classList.toggle('hidden', isHost);
    lobby.ready.classList.toggle('is-on', !!me?.ready);
    lobby.ready.textContent = me?.ready ? "I'm not ready" : "I'm ready";
    lobby.start.classList.toggle('hidden', !isHost);
    lobby.start.disabled = !state.canStart;
    lobby.start.textContent = `Start round (${lineup.length})`;
  }

  /* ================================================================ */
  /* Click to play / counting screen                                  */
  /* ================================================================ */

  const click = { root: $('click-to-play'), sub: $('click-sub') };
  click.root.addEventListener('click', () => handlers.onClickToPlay());

  const blackout = { root: $('blackout'), count: $('blackout-count'), lock: $('blackout-lock') };
  blackout.lock.addEventListener('click', () => handlers.onBlackoutLock());

  $('btn-reload').addEventListener('click', () => location.reload());

  /* ================================================================ */
  /* Start-menu panels and personal settings                          */
  /* ================================================================ */

  const PANELS = { play: $('join-screen'), howto: $('howto-panel'), settings: $('settings-panel'), credits: $('credits-panel') };
  for (const btn of document.querySelectorAll('[data-menu-back]')) btn.addEventListener('click', () => handlers.onMenuBack());
  const hint = { root: $('menu-hint'), text: $('menu-hint-text') };

  const set = {
    sens: $('set-sensitivity'),
    sensValue: $('set-sensitivity-value'),
    vol: $('set-volume'),
    volValue: $('set-volume-value'),
    music: $('set-music'),
    musicValue: $('set-music-value'),
    scare: $('set-scare'),
    quality: $('set-quality'),
    raw: $('set-raw'),
    fps: $('set-fps'),
    camfx: $('set-camfx'),
    radios: {},
  };
  // Tabs of the settings panel.
  const tabs = [...document.querySelectorAll('#settings-panel .tab')];
  const pages = [...document.querySelectorAll('#settings-panel .tab-page')];
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      for (const t of tabs) t.classList.toggle('active', t === tab);
      for (const p of pages) p.classList.toggle('hidden', p.dataset.page !== tab.dataset.tab);
    });
  }
  let current = null; // the settings object being edited
  const changed = () => handlers.onPersonalSettings({ ...current });
  set.sens.addEventListener('input', () => {
    current.sensitivity = Number(set.sens.value);
    set.sensValue.textContent = current.sensitivity.toFixed(2);
    changed();
  });
  set.vol.addEventListener('input', () => {
    current.volume = Number(set.vol.value);
    set.volValue.textContent = `${Math.round(current.volume * 100)}%`;
    changed();
  });
  set.music.addEventListener('input', () => {
    current.music = Number(set.music.value);
    set.musicValue.textContent = `${Math.round(current.music * 100)}%`;
    changed();
  });
  set.scare.addEventListener('change', () => {
    current.scare = set.scare.checked;
    changed();
  });
  for (const [id, q] of Object.entries(QUALITY)) {
    const wrap = document.createElement('label');
    wrap.className = 'choice';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'quality';
    radio.value = id;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      current.quality = id;
      changed();
    });
    set.radios[id] = radio;
    wrap.append(radio, document.createTextNode(q.label));
    set.quality.appendChild(wrap);
  }
  // Camera look of the start menu.
  set.looks = {};
  const lookBox = $('set-look');
  for (const [id, label] of Object.entries(LOOK_CHOICES)) {
    const wrap = document.createElement('label');
    wrap.className = 'choice';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'look';
    radio.value = id;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      current.look = id;
      changed();
    });
    set.looks[id] = radio;
    wrap.append(radio, document.createTextNode(label));
    lookBox.appendChild(wrap);
  }
  set.raw.addEventListener('change', () => {
    current.rawMouse = set.raw.checked;
    changed();
  });
  set.fps.addEventListener('change', () => {
    current.showFps = set.fps.checked;
    changed();
  });
  set.camfx.addEventListener('change', () => {
    current.camFx = set.camfx.checked;
    changed();
  });

  /* ================================================================ */
  /* End screen                                                       */
  /* ================================================================ */

  const end = { root: $('end-screen'), kicker: $('end-kicker'), title: $('end-title'), reason: $('end-reason'), table: $('end-table'), again: $('btn-again'), lobby: $('btn-lobby'), wait: $('end-wait'), lockHint: $('end-lock-hint') };

  const REASONS = {
    escaped: 'Enough hiders got out through the exit door.',
    'all-caught': 'The seeker found every single hider.',
    impossible: 'So many hiders were caught that not enough of them can escape anymore.',
    timeout: 'Time ran out before enough hiders could escape.',
    'seeker-left': 'The seeker left the game, so the round could not go on.',
    'no-players': 'Not enough players are left to keep playing.',
  };
  end.again.addEventListener('click', () => handlers.onAgain());
  end.lobby.addEventListener('click', () => handlers.onLobby());

  const clock = (sec) => (sec === null || sec === undefined ? '' : formatClock(sec));

  function renderEnd(result, isHost, keepLocked) {
    end.kicker.textContent = result.winner ? 'ROUND OVER' : 'ROUND CANCELLED';
    end.title.textContent = result.winner === 'hiders' ? 'HIDERS WIN' : result.winner === 'seeker' ? 'SEEKER WINS' : 'NO WINNER';
    end.title.className = `end-title ${result.winner === 'hiders' ? 'hiders' : 'seeker'}`;
    end.reason.textContent = `${REASONS[result.reason] || ''} Round time: ${formatClock(result.durationSec)}.`;

    const thead = document.createElement('thead');
    const head = document.createElement('tr');
    for (const label of ['Player', 'Role', 'Result', 'Tasks']) {
      const th = document.createElement('th');
      th.textContent = label;
      head.appendChild(th);
    }
    thead.appendChild(head);
    const tbody = document.createElement('tbody');
    for (const r of result.rows) {
      const tr = document.createElement('tr');
      const name = document.createElement('td');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.setProperty('--c', colorHex(r.color));
      name.append(dot, document.createTextNode(r.name));
      const role = document.createElement('td');
      role.textContent = r.role === 'seeker' ? 'Seeker' : r.role === 'hider' ? 'Hider' : 'Spectator';
      const out = document.createElement('td');
      out.className = `out-${r.outcome}`;
      if (r.outcome === 'escaped') out.textContent = `Escaped at ${clock(r.time)}`;
      else if (r.outcome === 'caught') out.textContent = `Caught by ${r.by} at ${clock(r.time)}`;
      else if (r.outcome === 'survived') out.textContent = 'Never found, never escaped';
      else if (r.outcome === 'seeker') out.textContent = `Caught ${r.catches} hider${r.catches === 1 ? '' : 's'}`;
      else out.textContent = 'Left the game';
      const tasks = document.createElement('td');
      tasks.textContent = r.role === 'hider' ? String(r.tasks) : '–';
      tr.append(name, role, out, tasks);
      tbody.appendChild(tr);
    }
    end.table.replaceChildren(thead, tbody);

    end.again.classList.toggle('hidden', !isHost);
    end.again.textContent = result.nextSeekerName ? `Play again (seeker: ${result.nextSeekerName})` : 'Play again';
    end.lobby.classList.toggle('hidden', !isHost);
    end.wait.classList.toggle('hidden', isHost);
    end.lockHint.classList.toggle('hidden', !keepLocked);
  }

  /* ================================================================ */
  /* Public API                                                       */
  /* ================================================================ */

  return {
    join: {
      show(on) {
        join.root.classList.toggle('hidden', !on);
        if (on) join.name.focus();
      },
      /** Remembered name (filled in on the next visit). */
      setName(name) {
        if (name && !join.name.value) join.name.value = name;
      },
      /** Reflect the lobby we are about to join: taken colours, how many players, is a round running. */
      update(state) {
        taken = new Set(state.players.map((p) => p.color));
        for (const [id, node] of swatches) node.classList.toggle('taken', taken.has(id));
        if (taken.has(selectedColor)) selectColor(freeColor());
        const n = state.players.length;
        if (state.phase !== 'lobby') {
          join.info.textContent = `A round is in progress with ${n} player${n === 1 ? '' : 's'}. You will watch now and join the next round.`;
        } else if (n === 0) {
          join.info.textContent = 'The lobby is empty: you will be the host.';
        } else if (n >= CONFIG.lobby.maxPlayers) {
          join.info.textContent = 'The lobby is full.';
        } else {
          join.info.textContent = `${n} player${n === 1 ? ' is' : 's are'} waiting in the lobby.`;
        }
      },
      error(text) {
        join.error.textContent = text;
        join.error.classList.remove('hidden');
      },
    },

    /** Show one start-menu panel ('play' | 'howto' | 'settings' | 'credits') or none (null). */
    menuPanel(id) {
      for (const [key, node] of Object.entries(PANELS)) node.classList.toggle('hidden', key !== id);
      if (id === 'play') setTimeout(() => join.name.focus(), 30);
    },

    menuHint(on, text) {
      hint.root.classList.toggle('hidden', !on);
      if (on && text) hint.text.textContent = text;
    },

    /** Fill the settings panel with the saved values. */
    personalSettings(s) {
      current = { ...s };
      set.sens.value = s.sensitivity;
      set.sensValue.textContent = Number(s.sensitivity).toFixed(2);
      set.vol.value = s.volume;
      set.volValue.textContent = `${Math.round(s.volume * 100)}%`;
      set.music.value = s.music;
      set.musicValue.textContent = `${Math.round(s.music * 100)}%`;
      set.scare.checked = s.scare !== false;
      for (const [id, radio] of Object.entries(set.radios)) radio.checked = id === s.quality;
      set.raw.checked = !!s.rawMouse;
      set.fps.checked = !!s.showFps;
      set.camfx.checked = s.camFx !== false;
      for (const [id, radio] of Object.entries(set.looks)) radio.checked = id === s.look;
    },

    lobby: {
      show(on) {
        lobby.root.classList.toggle('hidden', !on);
      },
      render: renderLobby,
    },

    clickToPlay: {
      show(on, text = '') {
        click.root.classList.toggle('hidden', !on);
        if (on) click.sub.textContent = text;
      },
    },

    blackout: {
      show(on) {
        blackout.root.classList.toggle('hidden', !on);
      },
      /** While the mouse is not captured, the seeker gets a button to grab it before the round begins. */
      setLocked(locked) {
        blackout.lock.classList.toggle('hidden', locked);
      },
      setCount(seconds) {
        blackout.count.textContent = String(Math.max(0, Math.ceil(seconds)));
      },
    },

    end: {
      show(on) {
        end.root.classList.toggle('hidden', !on);
      },
      render: renderEnd,
    },

    disconnected(on) {
      $('disconnected').classList.toggle('hidden', !on);
    },

    fatal(err) {
      $('fatal-text').textContent = err?.stack || String(err);
      $('fatal').classList.remove('hidden');
    },
  };
}
