const $ = id => document.getElementById(id);
let role = null, playerIndex = null, currentRoom = null, countdownTimer = null, countdownKey = null,
  resultTimer = null, feedbackTimer = null, localText = "", localPosition = 0, lastRound = null, lastResultKey = null;

// ---------------------------------------------------------------------------
// Verbinding. Er is geen server: de organisator is de scheidsrechter (host.js)
// en de anderen verbinden rechtstreeks met diens browser via PeerJS/WebRTC.
// De kamercode is het adres: PeerJS kent de organisator onder PREFIX + code.
// ---------------------------------------------------------------------------
const PREFIX = "keyko-battle-v1-";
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
    if (err.type === "peer-unavailable") return fail("Deze toegangscode bestaat niet (meer). Check de code bij de organisator.");
    if (currentRoom) { if (err.type !== "network") showGone(); return; }
    fail(netMessage(err));
  });
}

function netMessage(err) {
  if (err.type === "browser-incompatible") return "Deze browser ondersteunt geen live verbindingen. Probeer Chrome, Edge of Firefox.";
  if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") return "Kan de koppelserver niet bereiken. Controleer de internetverbinding.";
  return "Er ging iets mis met de verbinding (" + (err.type || "onbekend") + ").";
}

function showGone() {
  $("arenaTitle").textContent = "Verbinding verbroken";
  $("feedback").textContent = "De organisator heeft de battle verlaten of de verbinding is weggevallen.";
  $("gameStatus").textContent = "OFFLINE";
  currentRoom = { ...currentRoom, status: "gone" };
  $("startBtn").classList.add("hidden");
  $("rematchBtn").classList.add("hidden");
}

window.addEventListener("pagehide", () => { host?.close(); try { peer?.destroy(); } catch { /* niets */ } });

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------
function toast(message) { $("toast").textContent = message; $("toast").classList.remove("hidden"); clearTimeout(toast.t); toast.t = setTimeout(() => $("toast").classList.add("hidden"), 3200); }
const codeFromForm = () => String(new FormData($("joinForm")).get("code") || "").trim().toUpperCase();

const refereeChosen = () => new FormData($("createForm")).get("mode") === "referee";
function syncMode() {
  const referee = refereeChosen();
  $("createNameLabel").classList.toggle("hidden", referee);
  $("createName").required = !referee;
  $("modeHelp").textContent = referee
    ? "Jij speelt niet mee. Twee leerlingen doen mee met de code; jij start de battle en iedereen kijkt mee op jouw scherm."
    : "Jij bent speler 1. Je tegenstander doet mee met de code.";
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

// Een gedeelde link (?code=ABC123) vult de code alvast in.
const sharedCode = new URLSearchParams(location.search).get("code");
if (sharedCode) { $("codeInput").value = sharedCode.toUpperCase().slice(0, 6); $("joinName").focus(); }

window.addEventListener("keydown", e => {
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || role !== "player") return;
  if (currentRoom?.status !== "playing") return;
  if (e.target && ["INPUT", "TEXTAREA"].includes(e.target.tagName)) return;
  e.preventDefault();
  if (e.key !== localText[localPosition]) {
    $("feedback").textContent = "Typefout! De ronde wordt beslist…";
    send("key", { key: e.key });
    return;
  }
  localPosition++;
  send("key", { key: e.key });
  renderPrompt();
});

function handle(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "error") { setBusy(false); toast(msg.message); return; }
  if (msg.type === "closed") { showGone(); return; }
  if (msg.type === "joined") {
    role = msg.role; playerIndex = msg.index ?? null; currentRoom = msg.room;
    history.replaceState(null, "", location.pathname);
    $("landing").classList.add("hidden"); $("arena").classList.remove("hidden");
    document.body.classList.toggle("is-referee", role === "referee");
    $("roleLabel").textContent = { spectator: "JE KIJKT MEE", referee: "JIJ BENT SCHEIDSRECHTER" }[role] || (host ? "JIJ ORGANISEERT" : "JIJ SPEELT MEE");
    $("shareHelp").textContent = role === "referee"
      ? "Twee leerlingen doen mee met deze code, de rest kan meekijken. Laat dit scherm open: deze browser is de scheidsrechter."
      : host ? "Deel de link of code met je tegenstander en met wie wil kijken. Laat dit tabblad open: jouw browser is de scheidsrechter." : "Deel de code met wie wil meekijken.";
    $("spectatorNote").textContent = role === "spectator" ? "Je kijkt live mee. Je ziet de voortgang en de uitslag, maar je kunt niet typen."
      : role === "referee" ? "Jij start de battle zodra beide spelers er zijn. Valt een speler weg, dan kan een ander zijn plek innemen."
      : "Toeschouwers kijken mee met dezelfde toegangscode.";
    update(msg.room);
  }
  if (msg.type === "state") update(msg.room);
}

function update(room) {
  if (currentRoom?.status === "gone") return;
  if (lastRound !== room.round) {
    lastRound = room.round;
    localPosition = 0;
    localText = room.text || "";
    $("resultOverlay").classList.add("hidden");
    clearTimeout(resultTimer);
    clearTimeout(feedbackTimer);
    countdownKey = null;
  }
  // Terug in de wachtkamer (nieuwe wedstrijd, of een speler viel weg): alles
  // wat per ronde onthouden wordt mag opnieuw, ook als het weer ronde 1 is.
  if (room.status === "waiting") { lastResultKey = null; countdownKey = null; lastRound = null; }
  currentRoom = room;
  $("roomCode").textContent = room.code;
  $("name0").textContent = room.scores[0]?.name || "Wacht op speler 1";
  $("name1").textContent = room.scores[1]?.name || "Wacht op speler 2";
  $("score0").textContent = room.scores[0]?.score ?? "0";
  $("score1").textContent = room.scores[1]?.score ?? "0";
  const total = Math.max(1, room.text?.length || 1);
  const pct0 = 100 * (room.scores[0]?.position || 0) / total;
  const pct1 = 100 * (room.scores[1]?.position || 0) / total;
  $("progress0").style.width = `${pct0}%`;
  $("progress1").style.width = `${pct1}%`;
  $("status0").textContent = statusText(room.scores[0]);
  $("status1").textContent = statusText(room.scores[1]);
  $("card0").classList.toggle("is-me", role === "player" && playerIndex === 0);
  $("card1").classList.toggle("is-me", role === "player" && playerIndex === 1);
  $("spectatorCount").textContent = room.spectators ? `${room.spectators} kijk${room.spectators === 1 ? "t" : "en"} mee` : "";
  $("arenaTitle").textContent = room.status === "finished" ? "Wedstrijd afgelopen" : room.status === "waiting" ? (room.scores.every(Boolean) ? "Klaar voor de start" : "Wachten op spelers…") : "De battle is bezig!";
  $("roundLabel").textContent = `RONDE ${room.round}`;
  $("gameStatus").textContent = ({ waiting: room.scores.every(Boolean) ? "KLAAR" : "WACHT OP SPELERS", countdown: "KLAARMAKEN", playing: "LIVE", "round-over": "RONDE AFGELOPEN", finished: "WEDSTRIJD AFGELOPEN" })[room.status] || "";
  if (room.text !== localText) { localText = room.text || ""; localPosition = 0; }
  // Je eigen positie volgt de scheidsrechter. Lokaal lopen we hooguit vooruit
  // op toetsen die nog onderweg zijn, nooit achter.
  if (role === "player") localPosition = Math.max(localPosition, room.scores[playerIndex]?.position || 0);
  renderPrompt();

  // Wie de scheidsrechter draait (host) leidt de battle: als speler 1 of als scheidsrechter.
  const canStart = !!host && room.status === "waiting" && room.scores.every(Boolean);
  $("startBtn").classList.toggle("hidden", !canStart);
  $("rematchBtn").classList.toggle("hidden", !(host && room.status === "finished"));
  $("typingHint").textContent = role !== "player" ? "De gekleurde balken tonen live hoe ver beide spelers zijn." : "Typ gewoon op je toetsenbord, je hoeft nergens in te klikken.";

  const matchPoint = room.status === "playing" && room.scores.some(p => p && p.score === 2);
  $("gameStatus").classList.toggle("match-point", matchPoint);
  if (matchPoint) $("gameStatus").textContent = "MATCHPOINT!";

  if (room.status === "round-over") {
    const winner = room.winner === null ? "Niemand" : room.scores[room.winner]?.name;
    const reason = room.history.at(-1)?.reason;
    $("feedback").textContent = reason === "fout" ? `${winner} wint: de tegenstander maakte een typefout.` : `${winner} was als eerste klaar!`;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { if (currentRoom?.status === "round-over") $("feedback").textContent = ""; }, 2800);
    const resultKey = `${room.round}-${room.winner}-${reason}`;
    if (lastResultKey !== resultKey) {
      lastResultKey = resultKey;
      const meWon = role === "player" && playerIndex === room.winner;
      let title, message, kind;
      if (role !== "player") {
        title = reason === "fout" ? "Typefout!" : "Ronde gewonnen!";
        message = reason === "fout" ? `${winner} wint: de andere speler maakte een typefout.` : `${winner} was als eerste klaar en wint de ronde.`;
        kind = "spectator";
      } else if (meWon) {
        title = reason === "fout" ? "Jij wint!" : "Jij was de snelste!";
        message = reason === "fout" ? "Je tegenstander maakte een typefout. Deze ronde is voor jou!" : "Je typte de zin als eerste foutloos. Goed gedaan!";
        kind = "win";
      } else {
        title = reason === "fout" ? "Helaas, typefout!" : "Je tegenstander was sneller!";
        message = reason === "fout" ? "Je maakte een typefout. Daardoor wint je tegenstander deze ronde." : "Je tegenstander typte de zin als eerste foutloos.";
        kind = "loss";
      }
      showResult(title, message, kind);
    }
  } else if (room.status === "finished") {
    const winner = room.scores.find(p => p?.score >= 3);
    $("feedback").textContent = winner ? `🏆 ${winner.name} wint de Typebattle!` : "De wedstrijd is afgelopen.";
  } else if (matchPoint) $("feedback").textContent = "Matchpoint: de volgende gewonnen ronde kan de wedstrijd beslissen!";
  else if (room.status === "waiting") $("feedback").textContent = room.scores.every(Boolean) ? (host ? "Beide spelers zijn er. Start de battle zodra je klaar bent." : "Beide spelers zijn er. De organisator start de battle.")
      : room.referee ? `Wacht op spelers: ${room.scores.filter(Boolean).length} van de 2 is er.` : "Deel de code en wacht tot de tweede speler er is.";
  else if (room.status === "countdown") $("feedback").textContent = `Ronde ${room.round} begint zo…`;
  else $("feedback").textContent = role !== "player" ? "Live meekijken naar de strijd." : "Typ zo snel mogelijk en maak geen fouten. Wie het eerst drie rondes wint, wint.";
  renderHistory(room.history);

  if (room.status === "countdown") {
    $("resultOverlay").classList.add("hidden");
    const key = `${room.round}-countdown`;
    if (countdownKey !== key) { countdownKey = key; startCountdown(Date.now() + (room.countdownIn ?? 3500), key); }
  } else {
    $("countdown").classList.add("hidden");
    if (room.status === "playing") countdownKey = null;
  }
}

function statusText(p) { if (!p) return "Nog niet verbonden"; return ({ waiting: "Klaar om te starten", ready: "Klaar", typing: "Aan het typen…", finished: "Ronde voorbij" })[p.status] || p.status; }

function renderPrompt() {
  const text = localText || "";
  const p0 = currentRoom?.scores?.[0]?.position || 0;
  const p1 = currentRoom?.scores?.[1]?.position || 0;
  if (!text) { $("prompt").textContent = "Zodra de battle start, verschijnt hier de zin."; $("prompt").classList.add("is-empty"); return; }
  $("prompt").classList.remove("is-empty");
  const chars = [...text].map((c, i) => {
    let cls = "pending";
    if (role !== "player") {
      if (i < p0 && i < p1) cls = "both-done";
      else if (i < p0) cls = "p1-done";
      else if (i < p1) cls = "p2-done";
      else if (i === Math.max(p0, p1)) cls = "next";
    } else {
      const own = playerIndex === 0 ? Math.max(p0, localPosition) : Math.max(p1, localPosition);
      const opp = playerIndex === 0 ? p1 : p0;
      if (i < own) cls = "own-done";
      else if (i === own) cls = "next";
      else if (i < opp) cls = "opponent-done";
    }
    return `<span class="${cls}">${c === " " ? " " : escapeHtml(c)}</span>`;
  });
  // Elk woord (met de spatie erachter) in één blok, zodat de zin alleen tussen
  // woorden afbreekt en nooit midden in een woord.
  const words = [];
  let word = "";
  [...text].forEach((c, i) => { word += chars[i]; if (c === " ") { words.push(word); word = ""; } });
  if (word) words.push(word);
  $("prompt").innerHTML = words.map(w => `<span class="word">${w}</span>`).join("");
}

function showResult(title, message, kind) {
  clearTimeout(resultTimer);
  const overlay = $("resultOverlay");
  overlay.classList.remove("result-win", "result-loss", "result-spectator");
  overlay.classList.add(`result-${kind}`);
  $("resultTitle").textContent = title;
  $("resultMessage").textContent = message;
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
  resultTimer = setTimeout(() => overlay.classList.add("hidden"), 2800);
}

function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

function renderHistory(list = []) {
  $("history").innerHTML = list.length
    ? `<div class="history-list">${list.map(h => `<div class="history-item p${(h.winner ?? -1) + 1}">Ronde ${h.round}: <b>${h.winner === null ? "Gelijk" : escapeHtml(currentRoom.scores[h.winner]?.name || "Winnaar")}</b></div>`).join("")}</div>`
    : "<div class='history-empty'>Nog geen rondes gespeeld.</div>";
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
