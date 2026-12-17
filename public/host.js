// De scheidsrechter. Dit was server.mjs; nu draait het in de browser van de
// organisator. Spelers en toeschouwers sturen hun berichten hierheen (via
// PeerJS), en alleen deze code bepaalt posities, rondes en de uitslag.
// Een client is een object { id, send(msg) }; de organisator zelf is ook een
// client, alleen zonder netwerk ertussen.

const WORDS = [
  "de kat zit op de mat", "wij leren samen typen", "de zon schijnt vandaag",
  "mijn fiets staat bij de deur", "ik typ deze zin heel precies",
  "de kleine hond rent door het gras", "morgen gaan wij samen naar school",
  "een goede typist blijft rustig oefenen", "de vogels zingen in de hoge bomen",
  "vandaag maken we er een spannende wedstrijd van"
];
const COUNTDOWN_MS = 3500;
const ROUND_PAUSE_MS = 2200;
const WIN_SCORE = 3;

const randomInt = n => Math.floor(Math.random() * n);

function createHost(code) {
  const room = {
    code, clients: new Set(), players: [null, null], spectators: 0, status: "waiting",
    round: 1, text: "", countdownAt: null, winner: null, history: [], timer: null, lastText: null,
    // Met een scheidsrechter speelt de organisator niet mee: beide plekken
    // zijn dan voor leerlingen, en alleen de scheidsrechter start de battle.
    referee: false
  };

  const canControl = client => room.referee
    ? client.role === "referee"
    : client.role === "player" && client.playerIndex === 0;

  const send = (client, type, data = {}) => { try { client.send({ type, ...data }); } catch { /* verbinding al weg */ } };

  // Een tijdstip zegt niets op een andere computer met een andere klok. Daarom
  // gaat de resterende afteltijd mee; de ontvanger rekent zelf terug.
  const publicState = () => ({
    code: room.code,
    status: room.status,
    round: room.round,
    scores: room.players.map(p => p ? { name: p.name, position: p.position, status: p.status, score: p.score } : null),
    text: room.text,
    countdownIn: room.status === "countdown" ? Math.max(0, room.countdownAt - Date.now()) : null,
    winner: room.winner,
    history: room.history,
    spectators: room.spectators,
    referee: room.referee
  });
  const emitState = () => { const state = publicState(); for (const c of room.clients) send(c, "state", { room: state }); };

  function pickText() {
    let text;
    do { text = WORDS[randomInt(WORDS.length)]; } while (text === room.lastText && WORDS.length > 1);
    room.lastText = text;
    return text;
  }

  function startRound() {
    room.status = "countdown";
    room.winner = null;
    room.players.forEach(p => { if (p) { p.position = 0; p.status = "ready"; } });
    room.text = pickText();
    room.countdownAt = Date.now() + COUNTDOWN_MS;
    emitState();
    clearTimeout(room.timer);
    room.timer = setTimeout(() => {
      if (room.status !== "countdown") return;
      room.status = "playing";
      room.players.forEach(p => { if (p) p.status = "typing"; });
      emitState();
    }, COUNTDOWN_MS);
  }

  function finishRound(winnerIndex, reason) {
    if (room.status !== "playing") return;
    room.status = "round-over";
    room.winner = winnerIndex;
    room.history.push({ round: room.round, winner: winnerIndex, reason, text: room.text });
    if (winnerIndex !== null && room.players[winnerIndex]) room.players[winnerIndex].score++;
    room.players.forEach(p => { if (p) p.status = "finished"; });
    emitState();
    clearTimeout(room.timer);
    room.timer = setTimeout(() => {
      if (room.status !== "round-over") return;
      if (room.players.some(p => p && p.score >= WIN_SCORE)) { room.status = "finished"; emitState(); }
      else { room.round++; startRound(); }
    }, ROUND_PAUSE_MS);
  }

  function resetMatch() {
    clearTimeout(room.timer);
    room.players.forEach(p => { if (p) { p.score = 0; p.position = 0; p.status = "waiting"; } });
    room.history = []; room.round = 1; room.winner = null; room.text = ""; room.status = "waiting";
  }

  const cleanName = (name, fallback) => String(name || "").trim().slice(0, 20) || fallback;

  function handle(client, msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "create") {
      if (client.role) return;
      if (msg.referee) {
        room.referee = true;
        client.role = "referee";
        room.clients.add(client);
        send(client, "joined", { role: "referee", room: publicState() });
        emitState();
        return;
      }
      client.role = "player"; client.playerIndex = 0;
      room.players[0] = { id: client.id, name: cleanName(msg.name, "Speler 1"), score: 0, position: 0, status: "waiting" };
      room.clients.add(client);
      send(client, "joined", { role: "player", index: 0, room: publicState() });
      emitState();
      return;
    }

    if (msg.type === "join" || msg.type === "watch") {
      if (client.role) return;
      if (msg.type === "join") {
        const index = room.players.findIndex(p => !p);
        if (index < 0 || room.status !== "waiting") return send(client, "error", { message: "Deze battle heeft al twee spelers of is al begonnen. Je kunt wel meekijken." });
        room.players[index] = { id: client.id, name: cleanName(msg.name, "Speler 2"), score: 0, position: 0, status: "waiting" };
        client.role = "player"; client.playerIndex = index;
        room.clients.add(client);
        send(client, "joined", { role: "player", index, room: publicState() });
      } else {
        client.role = "spectator"; room.spectators++;
        room.clients.add(client);
        send(client, "joined", { role: "spectator", room: publicState() });
      }
      emitState();
      return;
    }

    if (!room.clients.has(client)) return send(client, "error", { message: "Maak eerst verbinding met een battle." });

    if (msg.type === "start") {
      if (!canControl(client)) return send(client, "error", { message: "Alleen de organisator kan de battle starten." });
      if (!room.players[0] || !room.players[1]) return send(client, "error", { message: "Wacht tot beide spelers er zijn." });
      if (room.status !== "waiting") return;
      resetMatch();
      startRound();
      return;
    }

    if (msg.type === "key") {
      if (client.role !== "player" || room.status !== "playing") return;
      const player = room.players[client.playerIndex];
      if (!player || player.status !== "typing") return;
      const key = String(msg.key || "");
      if ([...key].length !== 1) return;
      if (key !== room.text[player.position]) { finishRound(1 - client.playerIndex, "fout"); return; }
      player.position++;
      if (player.position >= room.text.length) finishRound(client.playerIndex, "klaar");
      else emitState(); // elke goede toets, zodat iedereen live meekijkt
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
    else if (client.playerIndex !== undefined && room.players[client.playerIndex]?.id === client.id) {
      room.players[client.playerIndex] = null;
      // Een wedstrijd met één speler kan niet verder: terug naar de wachtkamer.
      if (room.status !== "finished") resetMatch();
    }
    emitState();
  }

  function close() {
    clearTimeout(room.timer);
    for (const c of room.clients) send(c, "closed", {});
    room.clients.clear();
  }

  return { handle, leave, close };
}

window.createHost = createHost;
