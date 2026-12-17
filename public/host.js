// De scheidsrechter. Draait in de browser van de organisator; spelers en
// toeschouwers sturen hun berichten hierheen (via PeerJS), en alleen deze code
// bepaalt posities, rondes, punten en de uitslag.
// Een client is een object { id, send(msg) }; de organisator zelf is ook een
// client, alleen zonder netwerk ertussen.
//
// Twee spelvormen, gekozen op het moment van starten:
//   duel  (2 spelers)    een typefout geeft de ronde aan de ander; wie het
//                        eerst het doel aan gewonnen rondes haalt, wint.
//   groep (3+ spelers)   een typefout en je ligt die ronde uit (0 punten);
//                        wie klaar is krijgt punten naar plek. Na een vast
//                        aantal rondes wint wie de meeste punten heeft.

// Verhoog dit bij elke wijziging in de berichten tussen scheidsrechter en
// spelers. Oude en nieuwe pagina's kunnen dan niet meer met elkaar verbinden
// (zie PREFIX in app.js) in plaats van half te werken.
const PROTOCOL = 3;
const MAX_PLAYERS = 12;
const COUNTDOWN_MS = 3500;
const ROUND_PAUSE_MS = 3500;
const STATE_THROTTLE_MS = 80;
// Een typefout is niet meteen fataal: je mag er MAX_TYPOS per ronde maken.
// Na elke fout sta je PENALTY_MS stil om je plek terug te vinden. De fout
// daarna (de vierde) betekent: eruit, of in een duel wint de ander.
const MAX_TYPOS = 3;
const PENALTY_MS = 1500;

// Lengte van een battle. Duel: gewonnen rondes nodig. Groep: aantal rondes.
const LENGTHS = {
  kort:    { duel: 3, groep: 5 },
  normaal: { duel: 5, groep: 8 },
  lang:    { duel: 7, groep: 12 }
};
const LEVELS = ["makkelijk", "gemiddeld", "moeilijk"];

const FALLBACK = ["de kat zit op de mat", "wij leren samen typen", "de zon schijnt vandaag"];
const randomInt = n => Math.floor(Math.random() * n);
const shuffle = list => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sentencesFor = level => (window.ZINNEN?.[level]?.length ? window.ZINNEN[level] : FALLBACK);

function createHost(code) {
  const room = {
    code, clients: new Set(), players: [], spectators: 0, status: "waiting",
    // Duel is de oorspronkelijke vorm en staat standaard aan.
    settings: { format: "duel", length: "normaal", level: "gemiddeld" },
    mode: null, target: 0,
    round: 1, text: "", countdownAt: null, roundStartedAt: null,
    finishOrder: [], roundResult: null, history: [], winnerId: null,
    deck: [], timer: null, emitTimer: null,
    // Met een scheidsrechter speelt de organisator niet mee.
    referee: false
  };

  // Alleen de organisator (de browser waarin deze code draait) leidt de
  // battle, of die nu meespeelt of scheidsrechter is.
  const canControl = client => client.isLocal === true;

  const send = (client, type, data = {}) => { try { client.send({ type, ...data }); } catch { /* verbinding al weg */ } };

  // Een tijdstip zegt niets op een andere computer met een andere klok. Daarom
  // gaan resterende tijden mee; de ontvanger rekent zelf terug.
  const publicState = () => {
    const now = Date.now();
    return {
      code: room.code,
      status: room.status,
      protocol: PROTOCOL,
      mode: room.mode ?? room.settings.format,
      target: room.target || LENGTHS[room.settings.length][room.settings.format],
      settings: room.settings,
      round: room.round,
      players: room.players.map(p => ({
        id: p.id, name: p.name, color: p.color, score: p.score, wins: p.wins,
        position: p.position, status: p.status, lastWpm: p.lastWpm, bestWpm: p.bestWpm,
        avgWpm: p.finishes ? Math.round(p.wpmSum / p.finishes) : 0, typos: p.typos,
        mistakes: p.mistakes, frozenFor: Math.max(0, p.frozenUntil - now)
      })),
      maxTypos: MAX_TYPOS,
      penaltyMs: PENALTY_MS,
      text: room.text,
      countdownIn: room.status === "countdown" ? Math.max(0, room.countdownAt - now) : null,
      roundResult: room.roundResult,
      winnerId: room.winnerId,
      history: room.history,
      spectators: room.spectators,
      referee: room.referee,
      maxPlayers: MAX_PLAYERS
    };
  };

  function emitState() {
    clearTimeout(room.emitTimer); room.emitTimer = null;
    const state = publicState();
    for (const c of room.clients) send(c, "state", { room: state });
  }
  // Tijdens het typen komen er veel toetsen binnen. Die bundelen we, zodat
  // twaalf spelers samen niet honderden berichten per seconde veroorzaken.
  function emitSoon() { if (!room.emitTimer) room.emitTimer = setTimeout(emitState, STATE_THROTTLE_MS); }

  function nextText() {
    if (!room.deck.length) room.deck = shuffle(sentencesFor(room.settings.level));
    return room.deck.pop();
  }

  const freeColor = () => { const used = new Set(room.players.map(p => p.color)); for (let i = 0; i < MAX_PLAYERS; i++) if (!used.has(i)) return i; return 0; };
  const newPlayer = (id, name) => ({ id, name, color: freeColor(), score: 0, wins: 0, position: 0, status: "waiting", lastWpm: 0, bestWpm: 0, wpmSum: 0, finishes: 0, typos: 0, mistakes: 0, frozenUntil: 0 });

  function startRound() {
    room.status = "countdown";
    room.roundResult = null;
    room.finishOrder = [];
    room.players.forEach(p => { p.position = 0; p.status = "ready"; p.lastWpm = 0; p.mistakes = 0; p.frozenUntil = 0; });
    room.text = nextText();
    room.countdownAt = Date.now() + COUNTDOWN_MS;
    emitState();
    clearTimeout(room.timer);
    room.timer = setTimeout(() => {
      if (room.status !== "countdown") return;
      room.status = "playing";
      room.roundStartedAt = Date.now();
      room.players.forEach(p => { p.status = "typing"; });
      emitState();
    }, COUNTDOWN_MS);
  }

  const wpmFor = ms => Math.round((room.text.length / 5) / (ms / 60000));

  function recordFinish(p) {
    const ms = Date.now() - room.roundStartedAt;
    p.status = "finished";
    p.lastWpm = wpmFor(ms);
    p.bestWpm = Math.max(p.bestWpm, p.lastWpm);
    p.wpmSum += p.lastWpm; p.finishes++;
    room.finishOrder.push({ id: p.id, ms });
  }

  // Einde van een ronde. In een duel is er meteen een winnaar (wie klaar is,
  // of wie geen fout maakte). In een groep tellen plekken: eerste krijgt
  // evenveel punten als er spelers zijn, de volgende één minder, en wie een
  // typefout maakte of niet op tijd klaar was krijgt niets.
  function endRound(reason, winnerId = null) {
    if (room.status !== "playing") return;
    room.status = "round-over";
    const n = room.players.length;
    const ranking = [];

    if (room.mode === "duel") {
      const winner = room.players.find(p => p.id === winnerId);
      if (winner) { winner.score++; winner.wins++; }
      room.players.forEach(p => {
        ranking.push({ id: p.id, place: p.id === winnerId ? 1 : 2, points: p.id === winnerId ? 1 : 0, wpm: p.lastWpm, out: p.status === "out", done: p.status === "finished" });
      });
      ranking.sort((a, b) => a.place - b.place);
      room.history.push({ round: room.round, winnerId, reason });
    } else {
      // Alleen wie er nog is telt mee voor de plekken: valt iemand weg die al
      // klaar was, dan schuift de rest een plek op.
      room.finishOrder.filter(f => room.players.some(x => x.id === f.id)).forEach((f, i) => {
        const p = room.players.find(x => x.id === f.id);
        const points = n - i;
        p.score += points;
        if (i === 0) p.wins++;
        ranking.push({ id: p.id, place: i + 1, points, wpm: p.lastWpm, ms: f.ms, done: true });
      });
      room.players.filter(p => p.status !== "finished").forEach(p => {
        ranking.push({ id: p.id, place: null, points: 0, wpm: 0, out: p.status === "out", done: false });
      });
      const first = ranking.find(r => r.place === 1)?.id ?? null;
      room.history.push({ round: room.round, winnerId: first, reason: first ? "klaar" : reason });
    }

    room.players.forEach(p => { if (p.status === "typing") p.status = "timeout"; });
    room.roundResult = { round: room.round, reason, ranking };
    emitState();

    clearTimeout(room.timer);
    room.timer = setTimeout(() => {
      if (room.status !== "round-over") return;
      const over = room.mode === "duel"
        ? room.players.some(p => p.score >= room.target)
        : room.round >= room.target;
      if (over) finishMatch();
      else { room.round++; startRound(); }
    }, ROUND_PAUSE_MS);
  }

  function finishMatch() {
    room.status = "finished";
    const ranked = standings();
    room.winnerId = ranked[0]?.id ?? null;
    emitState();
  }

  // Eindstand: punten, dan gewonnen rondes, dan beste snelheid.
  const standings = () => [...room.players].sort((a, b) => b.score - a.score || b.wins - a.wins || b.bestWpm - a.bestWpm);

  // Na elke toets of fout: is iedereen klaar of eruit? Dan is de ronde voorbij.
  function checkGroupRoundEnd() {
    if (!room.players.some(p => p.status === "typing")) endRound("iedereen klaar");
  }

  function resetMatch() {
    clearTimeout(room.timer);
    room.players.forEach(p => Object.assign(p, { score: 0, wins: 0, position: 0, status: "waiting", lastWpm: 0, bestWpm: 0, wpmSum: 0, finishes: 0, typos: 0, mistakes: 0, frozenUntil: 0 }));
    Object.assign(room, { history: [], round: 1, winnerId: null, text: "", status: "waiting", mode: null, target: 0, roundResult: null, finishOrder: [], deck: [] });
  }

  const cleanName = (name, fallback) => String(name || "").trim().slice(0, 20) || fallback;

  function handle(client, msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "create") {
      if (client.role) return;
      client.isLocal = true;
      room.clients.add(client);
      if (msg.referee) {
        room.referee = true;
        client.role = "referee";
        send(client, "joined", { role: "referee", room: publicState() });
      } else {
        const p = newPlayer(client.id, cleanName(msg.name, "Speler 1"));
        room.players.push(p);
        client.role = "player"; client.playerId = p.id;
        send(client, "joined", { role: "player", playerId: p.id, room: publicState() });
      }
      emitState();
      return;
    }

    if (msg.type === "join" || msg.type === "watch") {
      if (client.role) return;
      if (msg.type === "join") {
        if (room.status !== "waiting") return send(client, "error", { message: "Deze battle is al begonnen. Je kunt wel meekijken." });
        if (room.settings.format === "duel" && room.players.length >= 2) return send(client, "error", { message: "Dit is een duel en er zijn al twee spelers. Je kunt wel meekijken." });
        if (room.players.length >= MAX_PLAYERS) return send(client, "error", { message: `Deze battle zit vol (${MAX_PLAYERS} spelers). Je kunt wel meekijken.` });
        const p = newPlayer(client.id, cleanName(msg.name, `Speler ${room.players.length + 1}`));
        room.players.push(p);
        client.role = "player"; client.playerId = p.id;
        room.clients.add(client);
        send(client, "joined", { role: "player", playerId: p.id, room: publicState() });
      } else {
        client.role = "spectator"; room.spectators++;
        room.clients.add(client);
        send(client, "joined", { role: "spectator", room: publicState() });
      }
      emitState();
      return;
    }

    if (!room.clients.has(client)) return send(client, "error", { message: "Maak eerst verbinding met een battle." });

    if (msg.type === "settings") {
      if (!canControl(client) || room.status !== "waiting") return;
      if (LENGTHS[msg.length]) room.settings.length = msg.length;
      // Naar duel kan alleen met hooguit twee spelers in de wachtkamer.
      if (msg.format === "groep" || (msg.format === "duel" && room.players.length <= 2)) room.settings.format = msg.format;
      if (LEVELS.includes(msg.level) && msg.level !== room.settings.level) { room.settings.level = msg.level; room.deck = []; }
      emitState();
      return;
    }

    if (msg.type === "start") {
      if (!canControl(client)) return send(client, "error", { message: "Alleen de organisator kan de battle starten." });
      if (room.players.length < 2) return send(client, "error", { message: "Er zijn minstens twee spelers nodig." });
      if (room.settings.format === "duel" && room.players.length !== 2) return send(client, "error", { message: "Een duel is voor precies twee spelers. Kies Groep voor meer." });
      if (room.status !== "waiting") return;
      resetMatch();
      room.mode = room.settings.format;
      room.target = LENGTHS[room.settings.length][room.mode];
      startRound();
      return;
    }

    if (msg.type === "key") {
      if (client.role !== "player" || room.status !== "playing") return;
      const p = room.players.find(x => x.id === client.playerId);
      if (!p || p.status !== "typing") return;
      const key = String(msg.key || "");
      if ([...key].length !== 1) return;
      // Tijdens de time-out na een fout tellen toetsen niet mee, ook geen fouten.
      if (Date.now() < p.frozenUntil) return;
      if (key !== room.text[p.position]) {
        p.typos++;
        p.mistakes++;
        if (p.mistakes <= MAX_TYPOS) {
          p.frozenUntil = Date.now() + PENALTY_MS;
          emitState();
          return;
        }
        p.status = "out";
        if (room.mode === "duel") endRound("fout", room.players.find(x => x.id !== p.id)?.id ?? null);
        else { emitState(); checkGroupRoundEnd(); }
        return;
      }
      p.position++;
      if (p.position >= room.text.length) {
        recordFinish(p);
        if (room.mode === "duel") endRound("klaar", p.id);
        else { emitState(); checkGroupRoundEnd(); }
      } else emitSoon(); // elke goede toets, zodat iedereen live meekijkt
      return;
    }

    // Zonder timer kan een groepsronde blijven hangen als iemand wegloopt. De
    // organisator kan de ronde dan zelf afsluiten; wie nog typte krijgt 0.
    if (msg.type === "endround" && room.status === "playing" && room.mode === "groep" && canControl(client)) {
      endRound("gestopt");
      return;
    }

    if (msg.type === "rematch" && room.status === "finished" && canControl(client)) {
      resetMatch();
      emitState();
    }
  }

  function leave(client) {
    if (!room.clients.delete(client)) return;
    if (client.role === "spectator") room.spectators = Math.max(0, room.spectators - 1);
    else if (client.role === "player") {
      const i = room.players.findIndex(p => p.id === client.playerId);
      if (i >= 0) room.players.splice(i, 1);
      const playing = ["countdown", "playing", "round-over"].includes(room.status);
      // Een duel kan niet verder met één speler, een groep niet met minder dan twee.
      if (playing && (room.mode === "duel" || room.players.length < 2)) resetMatch();
      else if (room.status === "finished" && room.players.length < 2) resetMatch();
      else if (room.status === "playing" && room.mode === "groep") { checkGroupRoundEnd(); }
    }
    emitState();
  }

  function close() {
    clearTimeout(room.timer); clearTimeout(room.emitTimer);
    for (const c of room.clients) send(c, "closed", {});
    room.clients.clear();
  }

  return { handle, leave, close };
}

window.createHost = createHost;
