import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { randomInt, randomUUID } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");
const PORT = Number(process.env.PORT || 3000);
const rooms = new Map();
const WORDS = [
  "de kat zit op de mat", "wij leren samen typen", "de zon schijnt vandaag",
  "mijn fiets staat bij de deur", "ik typ deze zin heel precies",
  "de kleine hond rent door het gras", "morgen gaan wij samen naar school",
  "een goede typist blijft rustig oefenen", "de vogels zingen in de hoge bomen",
  "vandaag maken we er een spannende wedstrijd van"
];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let file = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
  const full = path.resolve(publicDir, file);
  if (!full.startsWith(publicDir)) { res.writeHead(403).end("Forbidden"); return; }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404).end("Not found"); return; }
    const ext = path.extname(full);
    const types = { ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".svg":"image/svg+xml" };
    res.writeHead(200, { "content-type": types[ext] || "application/octet-stream", "cache-control":"no-store" });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const code = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({length:6}, () => alphabet[randomInt(alphabet.length)]).join("");
};
const send = (ws, type, data={}) => { if (ws.readyState === 1) ws.send(JSON.stringify({type,...data})); };
const broadcast = (room, type, data={}) => {
  for (const client of room.clients) send(client, type, data);
};

const publicState = room => ({
  code: room.code,
  status: room.status,
  round: room.round,
  scores: room.players.map(p => p ? ({
    name: p.name,
    position: p.position,
    status: p.status,
    score: p.score
  }) : null),
  text: room.text,
  countdownAt: room.countdownAt,
  winner: room.winner,
  history: room.history
});

const emitState = room => broadcast(room, "state", {room:publicState(room)});

function makeRoom() {
  let id;
  do { id = code(); } while (rooms.has(id));
  const room = { code:id, clients:new Set(), players:[null,null], spectators:0, status:"waiting",
    round:1, text:"", countdownAt:null, winner:null, history:[], roundTimer:null };
  rooms.set(id, room);
  return room;
}
function cleanRoom(room) {
  if (room.roundTimer) clearTimeout(room.roundTimer);
  rooms.delete(room.code);
}
function startRound(room) {
  room.status = "countdown";
  room.winner = null;
  room.players.forEach(p => { if (p) { p.position=0; p.status="ready"; p.lastInput=0; } });
  room.text = WORDS[(room.round - 1 + randomInt(WORDS.length)) % WORDS.length];
  room.countdownAt = Date.now() + 3500;
  emitState(room);
  if (room.roundTimer) clearTimeout(room.roundTimer);
  room.roundTimer = setTimeout(() => {
    if (room.status !== "countdown") return;
    room.status = "playing";
    room.countdownAt = Date.now();
    room.players.forEach(p => { if (p) p.status="typing"; });
    emitState(room);
  }, 3500);
}
function finishRound(room, winnerIndex, reason) {
  if (room.status !== "playing") return;
  room.status = "round-over";
  room.winner = winnerIndex;
  room.history.push({round:room.round, winner:winnerIndex, reason, text:room.text});
  if (winnerIndex !== null && room.players[winnerIndex]) room.players[winnerIndex].score++;
  room.players.forEach(p => { if (p) p.status="finished"; });
  emitState(room);
  room.roundTimer = setTimeout(() => {
    if (!rooms.has(room.code)) return;
    if (room.players.some(p => p && p.score >= 3)) {
      room.status = "finished";
      emitState(room);
    } else {
      room.round++;
      startRound(room);
    }
  }, 2200);
}
function sendError(ws, message) { send(ws, "error", {message}); }

wss.on("connection", ws => {
  ws.id = randomUUID();
  ws.room = null;
  ws.role = null;
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return sendError(ws, "Ongeldig bericht."); }
    if (msg.type === "create") {
      if (ws.room) return;
      const room = makeRoom();
      const name = String(msg.name || "Speler 1").trim().slice(0,20) || "Speler 1";
      room.clients.add(ws); ws.room=room; ws.role="player"; ws.playerIndex=0;
      room.players[0] = {id:ws.id, name, score:0, position:0, status:"waiting", lastInput:0};
      send(ws, "joined", {role:"player", index:0, room:publicState(room)});
      emitState(room); return;
    }
    if (msg.type === "join" || msg.type === "watch") {
      if (ws.room) return;
      const room = rooms.get(String(msg.code || "").toUpperCase());
      if (!room) return sendError(ws, "Deze toegangscode bestaat niet (meer).");
      if (msg.type === "join") {
        const index = room.players.findIndex(p => !p);
        if (index < 0 || room.status !== "waiting") return sendError(ws, "Deze battle heeft al twee spelers of is al begonnen.");
        const name = String(msg.name || "Speler 2").trim().slice(0,20) || "Speler 2";
        room.players[index] = {id:ws.id, name, score:0, position:0, status:"waiting", lastInput:0};
        ws.role="player"; ws.playerIndex=index;
        send(ws, "joined", {role:"player", index, room:publicState(room)});
      } else {
        ws.role="spectator"; room.spectators++;
        send(ws, "joined", {role:"spectator", room:publicState(room)});
      }
      room.clients.add(ws); ws.room=room; emitState(room); return;
    }
    const room = ws.room;
    if (!room) return sendError(ws, "Maak eerst verbinding met een battle.");
    if (msg.type === "start") {
      if (ws.role !== "player" || ws.playerIndex !== 0) return sendError(ws, "Alleen de organisator kan de battle starten.");
      if (!room.players[0] || !room.players[1]) return sendError(ws, "Wacht tot beide spelers aanwezig zijn.");
      if (room.status !== "waiting") return;
      room.players.forEach(p => p.score=0);
      room.history=[]; room.round=1;
      startRound(room); return;
    }
    if (msg.type === "key") {
      if (ws.role !== "player" || room.status !== "playing") return;
      const player = room.players[ws.playerIndex];
      if (!player || player.status !== "typing") return;
      const now = Date.now();
      if (now - player.lastInput < 8) return;
      player.lastInput = now;
      const key = String(msg.key || "");
      if ([...key].length !== 1) return;
      if (key !== room.text[player.position]) {
        finishRound(room, 1 - ws.playerIndex, "fout");
        return;
      }
      player.position++;
      if (player.position >= room.text.length) {
        finishRound(room, ws.playerIndex, "klaar");
      } else {
        // Share every accepted keystroke so spectators see both live highlights.
        emitState(room);
      }
    }
    if (msg.type === "rematch" && room.status === "finished" && ws.role === "player" && ws.playerIndex === 0) {
      room.players.forEach(p => p.score=0); room.history=[]; room.round=1; room.status="waiting"; room.winner=null;
      emitState(room);
    }
  });
  ws.on("close", () => {
    const room = ws.room;
    if (!room) return;
    room.clients.delete(ws);
    if (ws.role === "spectator") room.spectators = Math.max(0, room.spectators-1);
    else if (ws.playerIndex !== undefined && room.players[ws.playerIndex]?.id === ws.id) {
      room.players[ws.playerIndex] = null;
      if (room.status !== "finished") room.status = "waiting";
    }
    if (!room.clients.size) cleanRoom(room);
    else emitState(room);
  });
});

server.listen(PORT, () => console.log(`Typebattle draait op http://localhost:${PORT}`));
