const $ = id => document.getElementById(id);
let role = null, myId = null, currentRoom = null, countdownTimer = null, countdownKey = null,
  resultTimer = null, localText = "", localPosition = 0, localOut = false, localMistakes = 0, localFrozenUntil = 0, unfreezeTimer = null, lastRound = null, lastResultKey = null;

// ---------------------------------------------------------------------------
// Verbinding. Er is geen server: de organisator is de scheidsrechter (host.js)
// en de anderen verbinden rechtstreeks met diens browser via PeerJS/WebRTC.
// De kamercode is het adres: PeerJS kent de organisator onder PREFIX + code.
// ---------------------------------------------------------------------------
// Het versienummer (PROTOCOL, uit host.js) zit in het adres: een oude en een
// nieuwe pagina vinden elkaar dan niet, in plaats van half te werken.
const PREFIX = `keyko-battle-v${PROTOCOL}-`;
const CONNECT_TIMEOUT_MS = 15000;
let peer = null, host = null, conn = null, busy = false;

// Op een schoolnetwerk lukt een rechtstreekse verbinding vaak niet. Dan geeft
// een TURN-server (Cloudflare, via /api/ice) het verkeer door. Lukt het
// ophalen niet, dan proberen we het met alleen STUN: thuis werkt dat meestal.
// De TURN-server die PeerJS zelf meelevert bestaat niet meer, die laten we weg.
const STUN_ONLY = [{ urls: "stun:stun.l.google.com:19302" }];
let relayAvailable = false;
let iceConfig = null;
function getIceConfig() {
  if (!iceConfig) {
    iceConfig = (async () => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch("/api/ice", { signal: ctrl.signal, cache: "no-store" });
        clearTimeout(t);
        const data = await res.json();
        if (res.ok && data.iceServers?.length) { relayAvailable = true; return { iceServers: data.iceServers }; }
        console.warn("TURN niet beschikbaar:", data.error || res.status);
      } catch (e) { console.warn("TURN niet beschikbaar:", e.message); }
      return { iceServers: STUN_ONLY };
    })();
  }
  return iceConfig;
}
getIceConfig(); // alvast ophalen terwijl iemand zijn naam typt

const makeCode = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
};

// Alles wat de interface verstuurt gaat hierdoor, of je nu organisator bent of niet.
function send(type, data = {}) {
  const msg = { type, ...data };
  if (host) host.handle(localClient, msg);
  else if (conn?.open) conn.send(msg);
}
const localClient = { id: "organisator", send: msg => queueMicrotask(() => handle(msg)) };

function setBusy(on, label) {
  busy = on;
  document.querySelectorAll("#landing button").forEach(b => { b.disabled = on; });
  $("connecting").textContent = on ? label : "";
}

function fail(message) {
  setBusy(false);
  toast(message);
  try { peer?.destroy(); } catch { /* al dicht */ }
  peer = null; conn = null; host = null;
}

async function createBattle(name, referee, attempt = 0) {
  if (typeof RTCPeerConnection === "undefined") return fail("Deze browser kan geen rechtstreekse verbinding maken. Gebruik Safari, Chrome of Firefox.");
  setBusy(true, "Battle aanmaken…");
  const config = await getIceConfig();
  const code = makeCode();
  peer = new Peer(PREFIX + code, { config });
  peer.on("open", () => {
    host = createHost(code);
    peer.on("connection", c => {
      const client = { id: c.connectionId, send: msg => { if (c.open) c.send(msg); } };
      c.on("data", msg => host?.handle(client, msg));
      c.on("close", () => host?.leave(client));
      c.on("error", () => host?.leave(client));
    });
    setBusy(false);
    send("create", { name, referee });
  });
  peer.on("error", err => {
    if (err.type === "unavailable-id" && attempt < 3) { peer.destroy(); createBattle(name, referee, attempt + 1); return; }
    if (currentRoom) { toast("Verbindingsprobleem: " + (err.message || err.type)); return; }
    fail(netMessage(err));
  });
  peer.on("disconnected", () => {
    // De koppelserver is alleen nodig om elkaar te vinden; bestaande
    // verbindingen lopen door. Wel opnieuw aanmelden, anders kan niemand er meer bij.
    if (host && !peer.destroyed) peer.reconnect();
  });
}

async function joinBattle(type, code, name) {
  if (typeof RTCPeerConnection === "undefined") return fail("Deze browser kan geen rechtstreekse verbinding maken. Gebruik Safari, Chrome of Firefox.");
  setBusy(true, type === "watch" ? "Verbinden om mee te kijken…" : "Verbinden met de battle…");
  const config = await getIceConfig();
  peer = new Peer({ config });
  let reachedBroker = false;
  // Bestaat de code niet, dan zegt de koppelserver dat binnen een seconde
  // (peer-unavailable). Blijft het daarna stil, dan is de battle wel gevonden
  // maar komt de verbinding er niet door: dat is het netwerk.
  const timeout = setTimeout(() => {
    if (currentRoom) return;
    if (!reachedBroker) return fail("Kan de koppelserver niet bereiken. Controleer de internetverbinding.");
    fail(relayAvailable
      ? "De battle is gevonden, maar de verbinding komt niet door. Probeer het nog eens, of vraag de organisator de pagina te verversen."
      : "De battle is gevonden, maar dit netwerk blokkeert de verbinding tussen de computers. De TURN-server staat nog niet aan.");
  }, CONNECT_TIMEOUT_MS);
  peer.on("open", () => {
    reachedBroker = true;
    conn = peer.connect(PREFIX + code, { reliable: true });
    conn.on("open", () => send(type, { name, code }));
    conn.on("data", msg => { if (msg?.type === "joined") { clearTimeout(timeout); setBusy(false); } handle(msg); });
    conn.on("close", () => { if (currentRoom) showGone(); });
  });
  peer.on("error", err => {
    clearTimeout(timeout);
    if (err.type === "peer-unavailable") return fail("Deze code is niet gevonden. Klopt hij? Ververs anders bij jullie allebei de pagina (Cmd+R), zodat iedereen dezelfde versie heeft.");
    if (currentRoom) { if (err.type !== "network") showGone(); return; }
    fail(netMessage(err));
  });
}

function netMessage(err) {
  if (err.type === "browser-incompatible") return "Deze browser ondersteunt geen live verbindingen. Probeer Chrome, Edge, Safari of Firefox.";
  if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") return "Kan de koppelserver niet bereiken. Controleer de internetverbinding.";
  return "Er ging iets mis met de verbinding (" + (err.type || "onbekend") + ").";
}

function showGone() {
  currentRoom = { ...currentRoom, status: "gone" };
  $("arenaTitle").textContent = "Verbinding verbroken";
  $("gamePanel").classList.remove("hidden");
  $("lobby").classList.add("hidden");
  $("prompt").textContent = "";
  $("feedback").textContent = "De organisator heeft de battle verlaten of de verbinding is weggevallen.";
  $("gameStatus").textContent = "OFFLINE";
  $("startBtn").classList.add("hidden");
  $("rematchBtn").classList.add("hidden");
}

window.addEventListener("pagehide", () => { host?.close(); try { peer?.destroy(); } catch { /* niets */ } });

// ---------------------------------------------------------------------------
// Startscherm
// ---------------------------------------------------------------------------
function toast(message) { $("toast").textContent = message; $("toast").classList.remove("hidden"); clearTimeout(toast.t); toast.t = setTimeout(() => $("toast").classList.add("hidden"), 3200); }
const codeFromForm = () => String(new FormData($("joinForm")).get("code") || "").trim().toUpperCase();

const refereeChosen = () => new FormData($("createForm")).get("mode") === "referee";
function syncMode() {
  const referee = refereeChosen();
  $("createNameLabel").classList.toggle("hidden", referee);
  $("createName").required = !referee;
  $("modeHelp").textContent = referee
    ? "Jij speelt niet mee. Leerlingen doen mee met de code; jij start de battle en iedereen kijkt mee op jouw scherm."
    : "Jij speelt zelf mee. Anderen doen mee met de code.";
}
document.querySelectorAll("#createForm input[name=mode]").forEach(r => r.addEventListener("change", syncMode));
syncMode();

$("createForm").addEventListener("submit", e => {
  e.preventDefault(); if (busy) return;
  const referee = refereeChosen();
  createBattle(referee ? "" : new FormData(e.currentTarget).get("name"), referee);
});
$("joinForm").addEventListener("submit", e => {
  e.preventDefault(); if (busy) return;
  const code = codeFromForm();
  if (code.length !== 6) return toast("Een toegangscode heeft zes tekens.");
  const name = String(new FormData(e.currentTarget).get("name") || "").trim();
  if (!name) { $("joinName").focus(); return toast("Vul je naam in om mee te spelen."); }
  joinBattle("join", code, name);
});
$("watchBtn").onclick = () => {
  if (busy) return;
  const code = codeFromForm();
  if (code.length !== 6) return toast("Vul eerst een toegangscode van zes tekens in.");
  joinBattle("watch", code);
};

// Een gedeelde link (?code=ABC123) vult de code alvast in.
const sharedCode = new URLSearchParams(location.search).get("code");
if (sharedCode) { $("codeInput").value = sharedCode.toUpperCase().slice(0, 6); $("joinName").focus(); }

// ---------------------------------------------------------------------------
// Arena: knoppen
// ---------------------------------------------------------------------------
$("startBtn").onclick = () => send("start");
$("rematchBtn").onclick = () => send("rematch");
$("leaveBtn").onclick = () => {
  if (host && currentRoom?.status !== "gone" && !confirm("Als jij weggaat, stopt de battle voor iedereen. Toch verlaten?")) return;
  location.href = location.pathname;
};
$("copyCode").onclick = async () => {
  const link = `${location.origin}${location.pathname}?code=${currentRoom.code}`;
  try { await navigator.clipboard.writeText(link); toast("Uitnodigingslink gekopieerd."); }
  catch { toast("Code: " + currentRoom.code); }
};
$("resultClose").onclick = () => $("resultOverlay").classList.add("hidden");
$("lengthSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b && host) send("settings", { length: b.dataset.length }); });
$("formatSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b && host && !b.disabled) send("settings", { format: b.dataset.format }); });
$("endRoundBtn").onclick = () => { if (confirm("Ronde nu stoppen? Wie nog aan het typen is krijgt 0 punten.")) send("endround"); };
$("levelSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (b && host) send("settings", { level: b.dataset.level }); });

window.addEventListener("keydown", e => {
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || role !== "player") return;
  if (currentRoom?.status !== "playing" || localOut) return;
  if (me()?.status !== "typing") return;
  if (e.target && ["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
  e.preventDefault();
  if (Date.now() < localFrozenUntil) return; // time-out na een fout: even niets
  if (e.key !== localText[localPosition]) {
    localMistakes++;
    send("key", { key: e.key });
    if (localMistakes > (currentRoom.maxTypos ?? 3)) {
      localOut = true;
      $("feedback").textContent = currentRoom.mode === "duel" ? "Te veel typefouten! De ronde gaat naar je tegenstander." : "Te veel typefouten! Je ligt eruit deze ronde.";
    } else freeze(currentRoom.penaltyMs ?? 1500);
    renderPrompt();
    renderLives();
    return;
  }
  localPosition++;
  send("key", { key: e.key });
  renderPrompt();
});

// Na een fout sta je even stil. De zin knippert rood en je ziet hoeveel
// fouten je nog mag maken; daarna ga je verder waar je was.
function freeze(ms) {
  localFrozenUntil = Date.now() + ms;
  const left = (currentRoom.maxTypos ?? 3) - localMistakes;
  $("feedback").textContent = `Typefout! Even op adem komen… ${left === 0 ? "Nog één fout en je ligt eruit." : `Je mag nog ${left} fout${left === 1 ? "" : "en"} maken.`}`;
  $("prompt").classList.add("is-frozen");
  clearTimeout(unfreezeTimer);
  unfreezeTimer = setTimeout(() => {
    $("prompt").classList.remove("is-frozen");
    if (currentRoom?.status === "playing" && !localOut && me()?.status === "typing") $("feedback").textContent = "Ga verder waar je was!";
  }, ms);
}

function renderLives() {
  const max = currentRoom?.maxTypos ?? 3;
  if (role !== "player" || !["countdown", "playing"].includes(currentRoom?.status)) { $("lives").textContent = ""; return; }
  const used = Math.min(max, localMistakes);
  $("lives").innerHTML = `Fouten: ${"<i class='used'></i>".repeat(used)}${"<i></i>".repeat(max - used)}`;
}

// ---------------------------------------------------------------------------
// Berichten van de scheidsrechter
// ---------------------------------------------------------------------------
function handle(msg) {
  try { handleMessage(msg); }
  catch (err) {
    // Liever een duidelijke melding dan een scherm dat stil blijft.
    console.error(err);
    toast("Er ging iets mis op dit scherm. Ververs de pagina (Cmd+R) en doe opnieuw mee.");
  }
}

function handleMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if ((msg.type === "joined" || msg.type === "state") && msg.room?.protocol !== PROTOCOL) {
    fail("De organisator heeft een andere versie van Typebattle open. Ververs bij jullie allebei de pagina (Cmd+R).");
    return;
  }
  if (msg.type === "error") { setBusy(false); toast(msg.message); return; }
  if (msg.type === "closed") { showGone(); return; }
  if (msg.type === "joined") {
    role = msg.role; myId = msg.playerId ?? null; currentRoom = msg.room;
    history.replaceState(null, "", location.pathname);
    $("landing").classList.add("hidden"); $("arena").classList.remove("hidden");
    document.body.classList.toggle("is-referee", role === "referee");
    document.body.classList.toggle("is-host", !!host);
    $("roleLabel").textContent = { spectator: "JE KIJKT MEE", referee: "JIJ BENT SCHEIDSRECHTER" }[role] || (host ? "JIJ ORGANISEERT" : "JIJ SPEELT MEE");
    $("shareHelp").textContent = role === "referee"
      ? "Leerlingen doen mee met deze code, de rest kan meekijken. Laat dit scherm open: deze browser is de scheidsrechter."
      : host ? "Deel de link of code met wie mee wil doen of kijken. Laat dit tabblad open: jouw browser is de scheidsrechter." : "Deel de code met wie wil meekijken.";
    $("spectatorNote").textContent = role === "spectator" ? "Je kijkt live mee. Je ziet de voortgang en de uitslag, maar je kunt niet typen."
      : role === "referee" ? "Jij start de battle zodra iedereen er is. Wie wegvalt, valt uit de stand; de rest speelt door."
      : "Toeschouwers kijken mee met dezelfde toegangscode.";
    update(msg.room);
  }
  if (msg.type === "state") update(msg.room);
}

const COLORS = ["#00696b", "#b3543f", "#c9962e", "#679a54", "#2f6fb5", "#8a5cc2", "#d0577a", "#725a39", "#0aa6a9", "#bf6a4a", "#3c8d7f", "#6b7280"];
const colorOf = p => COLORS[(p?.color ?? 0) % COLORS.length];
const me = () => currentRoom?.players?.find(p => p.id === myId);
const nameOf = id => currentRoom?.players?.find(p => p.id === id)?.name ?? "Iemand die wegging";
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lengthLabel = (len, mode) => {
  const t = { kort: { duel: 3, groep: 5 }, normaal: { duel: 5, groep: 8 }, lang: { duel: 7, groep: 12 } }[len][mode];
  return mode === "duel" ? `eerste tot ${t}` : `${t} rondes`;
};

function update(room) {
  if (currentRoom?.status === "gone") return;
  if (room.status === "waiting") { lastResultKey = null; countdownKey = null; lastRound = null; }
  if (lastRound !== room.round || room.text !== localText) {
    if (lastRound !== room.round) { $("resultOverlay").classList.add("hidden"); clearTimeout(resultTimer); countdownKey = null; }
    lastRound = room.round;
    localText = room.text || "";
    localPosition = 0;
    localOut = false;
    localMistakes = 0;
    localFrozenUntil = 0;
    clearTimeout(unfreezeTimer);
    $("prompt").classList.remove("is-frozen");
  }
  currentRoom = room;
  const waiting = room.status === "waiting";
  const finished = room.status === "finished";
  const duel = room.mode === "duel";

  $("roomCode").textContent = room.code;
  $("spectatorCount").textContent = room.spectators ? `· ${room.spectators} kijk${room.spectators === 1 ? "t" : "en"} mee` : "";
  $("arenaTitle").textContent = finished ? "Battle afgelopen"
    : waiting ? (room.players.length >= 2 ? "Klaar voor de start" : "Wachten op spelers…")
    : duel ? "Het duel is bezig!" : "De battle is bezig!";

  // Welke blokken zichtbaar zijn hangt af van de fase en de spelvorm.
  $("lobby").classList.toggle("hidden", !waiting);
  $("gamePanel").classList.toggle("hidden", waiting || finished);
  $("duelBoard").classList.toggle("hidden", waiting || finished || !duel);
  $("groupBoard").classList.toggle("hidden", waiting || finished || duel);
  $("finalBoard").classList.toggle("hidden", !finished);

  if (waiting) renderLobby(room);
  else if (finished) renderFinal(room);
  else {
    if (role === "player") localPosition = Math.max(localPosition, me()?.position || 0);
    if (me()?.status === "out") localOut = true;
    localMistakes = Math.max(localMistakes, me()?.mistakes || 0);
    if (duel) renderDuel(room); else renderStandings(room);
    renderGame(room);
  }
  renderHistory(room);
}

function renderLobby(room) {
  const n = room.players.length;
  const mode = room.settings.format;
  for (const b of $("formatSeg").children) {
    b.classList.toggle("active", b.dataset.format === mode);
    b.disabled = !host || (b.dataset.format === "duel" && n > 2);
  }
  $("playerCount").textContent = `${n} / ${mode === "duel" ? 2 : room.maxPlayers}`;
  $("modeBadge").textContent = mode === "duel" ? "Duel" : "Groepsbattle";
  $("playerChips").innerHTML = n
    ? room.players.map(p => `<span class="chip${p.id === myId ? " is-me" : ""}" style="--c:${colorOf(p)}"><i></i>${escapeHtml(p.name)}</span>`).join("")
    : `<span class="muted">Nog niemand. Deel de code!</span>`;
  for (const b of $("lengthSeg").children) {
    b.classList.toggle("active", b.dataset.length === room.settings.length);
    b.querySelector("span").textContent = lengthLabel(b.dataset.length, mode);
    b.disabled = !host;
  }
  for (const b of $("levelSeg").children) { b.classList.toggle("active", b.dataset.level === room.settings.level); b.disabled = !host; }
  const ready = mode === "duel" ? n === 2 : n >= 2;
  $("startBtn").classList.toggle("hidden", !(host && ready));
  const rules = mode === "duel"
    ? "Duel: je mag 3 typefouten per ronde maken, met elke keer een korte time-out. Bij de 4e wint de ander."
    : "Groepsbattle: je mag 3 typefouten per ronde maken, met elke keer een korte time-out. Bij de 4e lig je eruit. Wie klaar is krijgt punten naar plek.";
  $("lobbyFeedback").textContent = mode === "duel" && n > 2
    ? "Een duel is voor twee spelers. Kies Groep om met iedereen te spelen."
    : n < 2 ? (mode === "duel" ? "Wacht op je tegenstander." : "Er zijn minstens twee spelers nodig. Tot twaalf kan.")
    : host ? `${rules} Start zodra iedereen er is.` : `${rules} De organisator start de battle.`;
}

function statusText(p) {
  if (!p) return "";
  return ({ ready: "Klaar", typing: p.mistakes ? `Aan het typen… · ${p.mistakes} fout${p.mistakes === 1 ? "" : "en"}` : "Aan het typen…", finished: p.lastWpm ? `Klaar · ${p.lastWpm} WPM` : "Klaar", out: "Te veel fouten", timeout: "Niet klaar", waiting: "Klaar om te starten" })[p.status] || "";
}

function renderDuel(room) {
  room.players.slice(0, 2).forEach((p, i) => {
    const total = Math.max(1, room.text?.length || 1);
    const card = $(`card${i}`);
    card.style.setProperty("--c", colorOf(p));
    card.classList.toggle("is-me", p.id === myId);
    $(`name${i}`).textContent = p.name;
    $(`score${i}`).textContent = p.score;
    $(`progress${i}`).style.width = `${100 * p.position / total}%`;
    $(`status${i}`).textContent = statusText(p);
  });
}

function renderStandings(room) {
  const total = Math.max(1, room.text?.length || 1);
  const sorted = [...room.players].sort((a, b) => b.score - a.score || b.position - a.position);
  $("standingsList").innerHTML = sorted.map((p, i) => `
    <li class="row${p.id === myId ? " is-me" : ""} st-${p.status}" style="--c:${colorOf(p)}">
      <span class="rank">${i + 1}</span>
      <span class="who"><i></i>${escapeHtml(p.name)}</span>
      <span class="bar"><span style="width:${100 * p.position / total}%"></span></span>
      <span class="state">${statusText(p)}</span>
      <b>${p.score}</b>
    </li>`).join("");
}

function renderGame(room) {
  const duel = room.mode === "duel";
  $("roundLabel").textContent = duel ? `RONDE ${room.round} · EERSTE TOT ${room.target}` : `RONDE ${room.round} / ${room.target}`;
  const matchPoint = room.status === "playing" && (duel ? room.players.some(p => p.score === room.target - 1) : room.round === room.target);
  $("gameStatus").textContent = matchPoint ? (duel ? "MATCHPOINT!" : "LAATSTE RONDE!")
    : ({ countdown: "KLAARMAKEN", playing: "LIVE", "round-over": "RONDE VOORBIJ" })[room.status] || "";
  $("gameStatus").classList.toggle("match-point", matchPoint);
  $("typingHint").textContent = role !== "player" ? "De balken tonen live hoe ver iedereen is." : "Typ gewoon op je toetsenbord, je hoeft nergens in te klikken.";

  $("endRoundBtn").classList.toggle("hidden", !(host && !duel && room.status === "playing"));

  const mine = me();
  if (room.status === "countdown") $("feedback").textContent = `Ronde ${room.round} begint zo…`;
  else if (room.status === "playing") {
    if (role !== "player") $("feedback").textContent = "Live meekijken naar de strijd.";
    else if (mine?.status === "out" || localOut) $("feedback").textContent = duel ? "Te veel typefouten! De ronde gaat naar je tegenstander." : "Te veel typefouten! Je ligt eruit deze ronde. Kijk hoe de rest het doet.";
    else if (Date.now() < localFrozenUntil) { /* de time-outmelding blijft staan */ }
    else if (mine?.status === "finished") $("feedback").textContent = `Klaar! ${mine.lastWpm} WPM. Wacht op de rest…`;
    else $("feedback").textContent = matchPoint ? (duel ? "Matchpoint: deze ronde kan beslissend zijn!" : "Laatste ronde: alles of niets!") : "Typ zo snel mogelijk en maak geen fouten.";
  } else if (room.status === "round-over") roundOver(room);

  renderPrompt();
  renderLives();

  if (room.status === "countdown") {
    $("resultOverlay").classList.add("hidden");
    const key = `${room.round}-countdown`;
    if (countdownKey !== key) { countdownKey = key; startCountdown(Date.now() + (room.countdownIn ?? 3500), key); }
  } else {
    $("countdown").classList.add("hidden");
    if (room.status === "playing") countdownKey = null;
  }
}

function roundOver(room) {
  const res = room.roundResult;
  if (!res) return;
  const duel = room.mode === "duel";
  const key = `${res.round}-${room.history.length}`;
  const top = res.ranking.filter(r => r.done).slice(0, 3);
  if (duel) {
    const h = room.history.at(-1);
    $("feedback").textContent = !h?.winnerId ? "Niemand won deze ronde." : h.reason === "fout" ? `${nameOf(h.winnerId)} wint: de tegenstander maakte te veel typefouten.` : `${nameOf(h.winnerId)} was als eerste klaar!`;
  } else {
    $("feedback").textContent = top.length ? `Ronde ${res.round}: ${top.map(r => `${r.place}. ${nameOf(r.id)}`).join(", ")}` : "Niemand haalde de finish deze ronde.";
  }
  if (lastResultKey === key) return;
  lastResultKey = key;

  let title, message, kind;
  if (duel) {
    const h = room.history.at(-1);
    const winnerName = nameOf(h?.winnerId);
    const myRow = res.ranking.find(r => r.id === myId);
    if (role !== "player") {
      title = !h?.winnerId ? "Geen winnaar" : h.reason === "fout" ? "Te veel typefouten!" : "Ronde gewonnen!";
      message = !h?.winnerId ? "Niemand won deze ronde." : h.reason === "fout" ? `${winnerName} wint: de andere speler maakte te veel typefouten.` : `${winnerName} was als eerste klaar en wint de ronde.`;
      kind = "spectator";
    } else if (h?.winnerId === myId) {
      title = h.reason === "fout" ? "Jij wint!" : "Jij was de snelste!";
      message = h.reason === "fout" ? "Je tegenstander maakte te veel typefouten. Deze ronde is voor jou!" : `Als eerste klaar, met ${myRow?.wpm ?? 0} WPM.`;
      kind = "win";
    } else {
      title = !h?.winnerId ? "Geen winnaar" : h.reason === "fout" ? "Te veel typefouten!" : "Je tegenstander was sneller!";
      message = !h?.winnerId ? "Niemand won deze ronde." : h.reason === "fout" ? "Je maakte te veel typefouten. Daardoor wint je tegenstander deze ronde." : "Je tegenstander was als eerste klaar.";
      kind = "loss";
    }
  } else {
    const myRow = res.ranking.find(r => r.id === myId);
    const list = top.map(r => `${r.place}. ${escapeHtml(nameOf(r.id))} (+${r.points})`).join("<br>");
    if (role === "player" && myRow) {
      if (myRow.done) {
        title = myRow.place === 1 ? "Jij was de snelste!" : `Jij werd ${myRow.place}e!`;
        message = `+${myRow.points} punten, ${myRow.wpm} WPM.`;
        kind = myRow.place <= 3 ? "win" : "spectator";
      } else {
        title = myRow.out ? "Te veel typefouten!" : "Ronde gestopt";
        message = "Deze ronde 0 punten. Volgende ronde nieuwe kansen!";
        kind = "loss";
      }
    } else {
      title = `Ronde ${res.round} voorbij`;
      message = "";
      kind = "spectator";
    }
    if (list) message += `<span class="mini-top">${list}</span>`;
  }
  showResult(title, message, kind);
}

function renderPrompt() {
  const room = currentRoom;
  const text = localText || "";
  if (!text) { $("prompt").textContent = ""; $("prompt").classList.add("is-empty"); return; }
  $("prompt").classList.remove("is-empty");
  const duel = room.mode === "duel";
  const [a, b] = room.players;
  const lead = Math.max(0, ...room.players.map(p => p.position || 0));
  const mine = me();
  const own = role === "player" ? Math.max(mine?.position || 0, localPosition) : 0;
  const opp = role === "player" && duel ? (room.players.find(p => p.id !== myId)?.position || 0) : 0;
  $("prompt").classList.toggle("is-out", role === "player" && localOut);

  const chars = [...text].map((c, i) => {
    let cls = "pending", style = "";
    if (role !== "player") {
      if (duel) {
        const pa = a?.position || 0, pb = b?.position || 0;
        if (i < pa && i < pb) cls = "both-done";
        else if (i < pa) { cls = "c-done"; style = `--c:${colorOf(a)}`; }
        else if (i < pb) { cls = "c-done"; style = `--c:${colorOf(b)}`; }
        else if (i === Math.max(pa, pb)) cls = "next";
      } else {
        if (i < lead) cls = "lead-done";
        else if (i === lead) cls = "next";
      }
    } else {
      if (i < own) cls = "own-done";
      else if (i === own) cls = localOut ? "miss" : "next";
      else if (i < opp) cls = "opponent-done";
    }
    return `<span class="${cls}"${style ? ` style="${style}"` : ""}>${c === " " ? " " : escapeHtml(c)}</span>`;
  });
  // Elk woord (met de spatie erachter) in één blok, zodat de zin alleen tussen
  // woorden afbreekt en nooit midden in een woord.
  const words = [];
  let word = "";
  [...text].forEach((c, i) => { word += chars[i]; if (c === " ") { words.push(word); word = ""; } });
  if (word) words.push(word);
  $("prompt").innerHTML = words.map(w => `<span class="word">${w}</span>`).join("");
}

function renderFinal(room) {
  const ranked = [...room.players].sort((a, b) => b.score - a.score || b.wins - a.wins || b.bestWpm - a.bestWpm);
  const winner = ranked[0];
  const duel = room.mode === "duel";
  $("finalTitle").textContent = winner ? `🏆 ${winner.name} wint${duel ? " het duel" : " de battle"}!` : "De battle is afgelopen.";
  const medal = ["🥇", "🥈", "🥉"];
  $("finalRows").innerHTML = ranked.map((p, i) => `
    <tr class="${p.id === myId ? "is-me" : ""}" style="--c:${colorOf(p)}">
      <td class="rank">${medal[i] ?? i + 1}</td>
      <td class="who"><i></i>${escapeHtml(p.name)}</td>
      <td><b>${p.score}</b></td>
      <td>${p.wins}</td>
      <td>${p.bestWpm || "-"}</td>
      <td>${p.avgWpm || "-"}</td>
      <td>${p.typos}</td>
    </tr>`).join("");
  document.querySelector(".final-table").classList.toggle("is-duel", duel);
  $("rematchBtn").classList.toggle("hidden", !host);
  const key = `final-${room.history.length}`;
  if (lastResultKey !== key) {
    lastResultKey = key;
    const mine = ranked.findIndex(p => p.id === myId);
    if (role === "player" && mine === 0) showResult("Jij wint!", `Gefeliciteerd, je staat bovenaan met ${winner.score} ${duel ? "gewonnen rondes" : "punten"}.`, "win", "EINDSTAND");
    else if (role === "player" && mine > 0) showResult(`Jij werd ${mine + 1}e`, `${winner.name} wint. Bekijk de eindstand hieronder.`, mine <= 2 ? "spectator" : "loss", "EINDSTAND");
    else if (winner) showResult(`${winner.name} wint!`, "Bekijk de eindstand hieronder.", "spectator", "EINDSTAND");
  }
}

function renderHistory(room) {
  const list = room.history || [];
  $("history").innerHTML = list.length
    ? `<div class="history-list">${list.map(h => {
        const p = room.players.find(x => x.id === h.winnerId);
        return `<div class="history-item" style="--c:${p ? colorOf(p) : "#8a938f"}">Ronde ${h.round}: <b>${h.winnerId ? escapeHtml(nameOf(h.winnerId)) : "niemand"}</b></div>`;
      }).join("")}</div>`
    : "<div class='history-empty'>Nog geen rondes gespeeld.</div>";
}

function showResult(title, messageHtml, kind, eyebrow = "RONDE VOORBIJ") {
  clearTimeout(resultTimer);
  $("resultEyebrow").textContent = eyebrow;
  const overlay = $("resultOverlay");
  overlay.classList.remove("result-win", "result-loss", "result-spectator");
  overlay.classList.add(`result-${kind}`);
  $("resultTitle").textContent = title;
  $("resultMessage").innerHTML = messageHtml;
  $("resultIcon").textContent = kind === "win" ? "🏆" : kind === "loss" ? "💥" : "⚡";
  overlay.classList.remove("hidden");
  const layer = $("confetti"); layer.innerHTML = "";
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    if (kind === "win" || kind === "spectator") {
      for (let i = 0; i < 80; i++) {
        const piece = document.createElement("i");
        piece.style.left = `${Math.random() * 100}%`;
        piece.style.animationDelay = `${Math.random() * .7}s`;
        piece.style.setProperty("--drift", `${Math.random() * 240 - 120}px`);
        piece.style.background = ["#00ced1", "#00696b", "#b3543f", "#e1c299", "#fbdbb0"][i % 5];
        layer.appendChild(piece);
      }
    } else {
      for (let i = 0; i < 14; i++) {
        const spark = document.createElement("i");
        spark.className = "loss-spark";
        spark.style.left = `${12 + Math.random() * 76}%`;
        spark.style.top = `${12 + Math.random() * 70}%`;
        spark.style.animationDelay = `${Math.random() * .4}s`;
        layer.appendChild(spark);
      }
    }
  }
  resultTimer = setTimeout(() => overlay.classList.add("hidden"), 3200);
}

function startCountdown(at, key) {
  clearInterval(countdownTimer);
  const el = $("countdown");
  el.classList.remove("hidden");
  const tick = () => {
    if (countdownKey !== key) { clearInterval(countdownTimer); return; }
    const remaining = at - Date.now();
    el.textContent = remaining > 2700 ? "3" : remaining > 1700 ? "2" : remaining > 700 ? "1" : "START!";
    if (remaining <= 0) {
      clearInterval(countdownTimer);
      setTimeout(() => { if (currentRoom?.status === "playing") el.classList.add("hidden"); }, 300);
    }
  };
  tick();
  countdownTimer = setInterval(tick, 70);
}
