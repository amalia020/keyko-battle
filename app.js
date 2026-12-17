const $ = id => document.getElementById(id);
let socket, role=null, playerIndex=null, currentRoom=null, countdownTimer=null, countdownKey=null, resultTimer=null, feedbackTimer=null, localText="", localPosition=0, lastRound=null;
function connect() {
  return new Promise((resolve,reject) => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${proto}//${location.host}`);
    socket.onopen=resolve; socket.onerror=()=>reject(new Error("Kan geen verbinding maken met de server."));
    socket.onmessage=e=>handle(JSON.parse(e.data));
    socket.onclose=()=>{ if(currentRoom) toast("Verbinding verbroken. Vernieuw de pagina om opnieuw te verbinden."); };
  });
}
function send(type,data={}) { if(socket?.readyState===1) socket.send(JSON.stringify({type,...data})); }
function toast(message){$("toast").textContent=message;$("toast").classList.remove("hidden");setTimeout(()=>$("toast").classList.add("hidden"),2800);}
async function enter(type, data) {
  try { await connect(); send(type,data); }
  catch(e){toast(e.message);}
}
$("createForm").addEventListener("submit",e=>{e.preventDefault();enter("create",{name:new FormData(e.currentTarget).get("name")});});
$("joinForm").addEventListener("submit",e=>{e.preventDefault();const d=new FormData(e.currentTarget);enter("join",{name:d.get("name"),code:String(d.get("code")).toUpperCase()});});
$("watchBtn").onclick=()=>{const code=String(new FormData($("joinForm")).get("code")||"").toUpperCase();if(!code)return toast("Vul eerst een toegangscode in.");enter("watch",{code});};
$("startBtn").onclick=()=>send("start");
$("rematchBtn").onclick=()=>send("rematch");
$("leaveBtn").onclick=()=>location.reload();
$("copyCode").onclick=async()=>{try{await navigator.clipboard.writeText(currentRoom.code);toast("Toegangscode gekopieerd.");}catch{toast("Code: "+currentRoom.code);}};
window.addEventListener("keydown",e=>{
  if(e.key.length!==1 || e.ctrlKey || e.metaKey || e.altKey || role!=="player")return;
  if(currentRoom?.status!=="playing")return;
  // Avoid typing into browser shortcuts or editable controls.
  if(e.target && ["INPUT","TEXTAREA"].includes(e.target.tagName)) return;
  e.preventDefault();
  const expected=localText[localPosition];
  if(e.key!==expected){
    $("feedback").textContent="Typefout! De ronde wordt beslist…";
    send("key",{key:e.key});
    return;
  }
  localPosition++;
  send("key",{key:e.key});
  renderPrompt();
});
$("resultClose").onclick=()=>$("resultOverlay").classList.add("hidden");
function handle(msg){
  if(msg.type==="error"){toast(msg.message);return;}
  if(msg.type==="joined"){
    role=msg.role;playerIndex=msg.index??null;currentRoom=msg.room;
    $("landing").classList.add("hidden");$("arena").classList.remove("hidden");
    $("roleLabel").textContent=role==="spectator"?"LIVE TOESCHOUWER":"LIVE WEDSTRIJD";
    $("spectatorNote").textContent=role==="spectator"?"Je kijkt live mee. Je kunt de voortgang en uitslag volgen, maar niet typen.":"De toeschouwers kunnen meekijken via dezelfde toegangscode.";
    update(msg.room);
  }
  if(msg.type==="state")update(msg.room);
}
function update(room){
  const newRound = lastRound !== room.round;
  if(newRound){
    lastRound=room.round;
    localPosition=0;
    localText=room.text||"";
    $("resultOverlay").classList.add("hidden");
    clearTimeout(resultTimer);
    clearTimeout(feedbackTimer);
    countdownKey=null;
  }
  currentRoom=room;
  $("roomCode").textContent=room.code;
  $("name0").textContent=room.scores[0]?.name||"Wacht op speler 1";
  $("name1").textContent=room.scores[1]?.name||"Wacht op speler 2";
  $("score0").textContent=room.scores[0]?.score??"0";
  $("score1").textContent=room.scores[1]?.score??"0";
  // Server om privacy/bandwidth te beperken alleen basis-score naar clients stuurt.
  const total=Math.max(1,room.text?.length||1);
  const pct0=100*(room.scores[0]?.position||0)/total;
  const pct1=100*(room.scores[1]?.position||0)/total;
  $("progress0").style.width=`${pct0}%`;
  $("progress1").style.width=`${pct1}%`;
  $("opponentMarker0").style.left=`${Math.min(100,Math.max(0,pct1))}%`;
  $("opponentMarker1").style.left=`${Math.min(100,Math.max(0,pct0))}%`;
  $("status0").textContent=statusText(room.scores[0]);
  $("status1").textContent=statusText(room.scores[1]);
  $("arenaTitle").textContent=room.status==="finished"?"Wedstrijd afgelopen":room.status==="waiting"?"Wachten op spelers…":"De battle is bezig!";
  $("roundLabel").textContent=`RONDE ${room.round}`;
  $("gameStatus").textContent=({waiting:"WACHT OP SPELERS",countdown:"KLAARMAKEN",playing:"LIVE", "round-over":"RONDE AFGELOPEN",finished:"WEDSTRIJD AFGELOPEN"})[room.status]||"";
  if(room.text!==localText){localText=room.text||"";localPosition=0;}
  renderPrompt();
  const canStart=role==="player"&&playerIndex===0&&room.status==="waiting"&&room.scores.every(Boolean);
  $("startBtn").classList.toggle("hidden",!canStart);
  $("rematchBtn").classList.toggle("hidden",!(role==="player"&&playerIndex===0&&room.status==="finished"));
  $("typingHint").textContent=role==="spectator"?"Je kijkt live mee: rood en blauw tonen de voortgang van beide spelers.":"Typ rechtstreeks op je toetsenbord. Rood en blauw tonen live de voortgang.";
  if(room.status==="playing" && room.scores.some(p=>p && p.score===2)) {
    $("gameStatus").textContent="MATCH POINT!";
    $("gameStatus").classList.add("match-point");
    $("feedback").textContent="MATCH POINT — de volgende gewonnen ronde kan de wedstrijd beslissen!";
  } else {
    $("gameStatus").classList.remove("match-point");
  }
  if(room.status==="round-over"){
    const winner=room.winner===null?"Geen winnaar":room.scores[room.winner]?.name;
    const reason=room.history.at(-1)?.reason;
    $("feedback").textContent=reason==="fout"?`${winner} wint: de tegenstander maakte een typefout.`:`${winner} was als eerste klaar!`;
    clearTimeout(feedbackTimer);
    feedbackTimer=setTimeout(()=>{ if(currentRoom?.status==="round-over") $("feedback").textContent=""; },2800);
    const resultKey=`${room.round}-${room.winner}-${reason}`;
    if(window.lastResultKey!==resultKey){
      window.lastResultKey=resultKey;
      const meWon=role==="player" && playerIndex===room.winner;
      const winnerName=room.winner===null?"Niemand":room.scores[room.winner]?.name||"De winnaar";
      let title, message, resultKind;
      if(role==="spectator"){
        title=reason==="fout"?"Typefout!":"Ronde gewonnen!";
        message=reason==="fout"?`${winnerName} wint: de andere speler maakte een typefout.`:`${winnerName} was als eerste klaar en wint de ronde.`;
        resultKind="spectator";
      } else if(meWon){
        title=reason==="fout"?"Jij wint!":"Jij was de snelste!";
        message=reason==="fout"?"Je tegenstander maakte een typefout. Jij wint deze ronde!":"Je typte de zin als eerste foutloos. Goed gedaan!";
        resultKind="win";
      } else {
        title=reason==="fout"?"Helaas, typefout!":"Je tegenstander was sneller!";
        message=reason==="fout"?"Je maakte een typefout. Daardoor wint je tegenstander deze ronde.":"Je tegenstander typte de zin als eerste foutloos.";
        resultKind="loss";
      }
      showResult(title,message,resultKind);
    }
  } else if(room.status==="finished"){
    const winner=room.scores.find(p=>p?.score>=3);
    $("feedback").textContent=winner?`🏆 ${winner.name} wint de Typebattle!`:"De wedstrijd is afgelopen.";
  } else if(room.status==="playing" && room.scores.some(p=>p && p.score===2)) $("feedback").textContent="MATCH POINT — de volgende gewonnen ronde kan de wedstrijd beslissen!";
  else if(room.status==="waiting") $("feedback").textContent=room.scores.every(Boolean)?"Beide spelers zijn er. Speler 1 kan de battle starten.":"Deel de code en wacht tot de tweede speler aansluit.";
  else if(room.status==="countdown") $("feedback").textContent="Op je plaatsen…";
  else $("feedback").textContent=role==="spectator"?"Live meekijken naar de strijd.":"Typ zo snel mogelijk en maak geen fouten.";
  renderHistory(room.history);
  if(room.status==="countdown") {
    $("resultOverlay").classList.add("hidden");
    $("feedback").textContent=`Ronde ${room.round} begint zo…`;
    const key=`${room.round}-${room.countdownAt}`;
    if(countdownKey!==key){
      countdownKey=key;
      startCountdown(room.countdownAt,key);
    }
  } else {
    $("countdown").classList.add("hidden");
    if(room.status==="playing") countdownKey=null;
  }
}
function statusText(p){if(!p)return"Nog niet verbonden";return({waiting:"Klaar om te starten",ready:"Klaar",typing:"Aan het typen…",finished:"Gefinisht"})[p.status]||p.status;}
function renderPrompt(){
  const text=localText||"";
  const p0=currentRoom?.scores?.[0]?.position||0;
  const p1=currentRoom?.scores?.[1]?.position||0;

  $("prompt").innerHTML=[...text].map((c,i)=>{
    let cls="pending";

    if(role==="spectator"){
      // Toeschouwers zien beide spelers even duidelijk.
      if(i<p0 && i<p1) cls="both-done";
      else if(i<p0) cls="red-done";
      else if(i<p1) cls="blue-done";
      else if(i===Math.max(p0,p1)) cls="next";
    } else {
      // Voor spelers staat de eigen voortgang centraal.
      const ownPosition=playerIndex===0?p0:p1;
      const opponentPosition=playerIndex===0?p1:p0;
      if(i<ownPosition && i<opponentPosition) cls="both-done";
      else if(i<ownPosition) cls="own-done";
      else if(i<opponentPosition) cls="opponent-done";
      else if(i===Math.max(ownPosition,opponentPosition)) cls="next";
    }

    return `<span class="${cls}">${c===" "?" ":escapeHtml(c)}</span>`;
  }).join("");
}
function showResult(title,message,kind){
  clearTimeout(resultTimer);
  const overlay=$("resultOverlay");
  overlay.classList.remove("result-win","result-loss","result-spectator");
  overlay.classList.add(`result-${kind}`);
  $("resultTitle").textContent=title;
  $("resultMessage").textContent=message;
  $("resultIcon").textContent=kind==="win"?"🏆":kind==="loss"?"💥":"⚡";
  overlay.classList.remove("hidden");
  const layer=$("confetti");layer.innerHTML="";
  if(kind==="win" || kind==="spectator"){
    for(let i=0;i<90;i++){
      const piece=document.createElement("i");
      piece.style.left=`${Math.random()*100}%`;
      piece.style.animationDelay=`${Math.random()*.7}s`;
      piece.style.setProperty("--drift",`${Math.random()*240-120}px`);
      piece.style.background=["#57dfad","#6c9cff","#ff667d","#ffd76b","#ffffff"][i%5];
      layer.appendChild(piece);
    }
  } else {
    for(let i=0;i<14;i++){
      const spark=document.createElement("i");
      spark.className="loss-spark";
      spark.style.left=`${12+Math.random()*76}%`;
      spark.style.top=`${12+Math.random()*70}%`;
      spark.style.animationDelay=`${Math.random()*.4}s`;
      layer.appendChild(spark);
    }
  }
  resultTimer=setTimeout(()=>overlay.classList.add("hidden"),2800);
}
function escapeHtml(s){return s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function renderHistory(history=[]){
  $("history").innerHTML=history.length?`<div class="history-list">${history.map(h=>`<div class="history-item">Ronde ${h.round}: <b>${h.winner===null?"Gelijk":escapeHtml(currentRoom.scores[h.winner]?.name||"Winnaar")}</b></div>`).join("")}</div>`:"<div class='history-empty'>Nog geen rondes gespeeld.</div>";
}
function startCountdown(at,key){
  clearInterval(countdownTimer);
  const el=$("countdown");
  el.classList.remove("hidden");
  const tick=()=>{
    if(countdownKey!==key){clearInterval(countdownTimer);return;}
    const remaining=at-Date.now();
    let label;
    if(remaining>2700) label="3";
    else if(remaining>1700) label="2";
    else if(remaining>700) label="1";
    else if(remaining>0) label="START!";
    else {
      label="START!";
      clearInterval(countdownTimer);
      setTimeout(()=>{
        if(currentRoom?.status==="playing") el.classList.add("hidden");
      },300);
    }
    el.textContent=label;
  };
  tick();
  countdownTimer=setInterval(tick,70);
}
