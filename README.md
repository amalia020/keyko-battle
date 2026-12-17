# Typebattle Multiplayer

Een aparte, kleine webapp voor live Typebattle tussen twee echte spelers, met een derde of meer toeschouwers.

## Starten

Vereist Node.js 20 of hoger.

```bash
npm install
npm start
```

Open daarna `http://localhost:3000` in je browser. Voor spelen op verschillende computers moet de server op een publiek bereikbare host staan (bijvoorbeeld een VPS, Render, Railway of Fly.io). Gebruik HTTPS; de WebSocket-verbinding schakelt dan automatisch over op WSS.

## Rollen

1. Speler 1 kiest **Battle organiseren** en krijgt een zescijferige toegangscode.
2. Speler 2 vult de code in bij **Speel mee**.
3. Toeschouwers vullen dezelfde code in bij **Kijk mee**.
4. Speler 1 start de wedstrijd zodra beide spelers verbonden zijn.

De wedstrijd gebruikt dezelfde kernregels als `app/src/screens/poort/Battle.tsx`: dezelfde zin voor beide spelers, aftellen, een typefout kost direct de ronde en de eerste speler met drie gewonnen rondes wint.

## Belangrijke technische grenzen van deze eerste versie

- Kamers en scores staan in het geheugen van de Node-server. Een serverrestart wist actieve kamers.
- Er is nog geen account/login, permanente wedstrijdgeschiedenis of beheeromgeving.
- De tekstbank in `server.mjs` is een tijdelijke zelfstandige set voorbeeldzinnen. Voor volledige inhoudelijke gelijkheid moet de bestaande rondegenerator uit `app/src/poort/botDuel.ts` en de bijbehorende woorden-/leerlingcontext als gedeelde module worden aangesloten.
- Gebruik voor productie een beveiligde hostingomgeving, rate limiting, reconnect-afhandeling en eventueel Redis als meerdere serverinstanties draaien.
- De server controleert elke toetsaanslag en bepaalt de uitslag; de browser kan dus niet zelf de score aanpassen.

## Opzet

- `server.mjs`: HTTP-server, WebSocket-kamers, toegangscodes en server-authoritative spelregels.
- `public/`: aparte webinterface voor organisator, speler en toeschouwer.
