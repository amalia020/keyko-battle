# Keyko Typebattle

Live typwedstrijd tussen twee echte spelers, met toeschouwers erbij. In de huisstijl van Keyko Academy.

## Lokaal starten

Vereist Node.js 20 of hoger. Er zijn geen afhankelijkheden nodig om te draaien.

```bash
npm start
```

Open `http://localhost:3000`. Om alleen te testen: open twee tabbladen, maak in het ene een battle aan en doe in het andere mee met de code.

## Op Netlify zetten

Koppel deze repo als nieuwe site in Netlify. `netlify.toml` regelt de rest: geen bouwstap, publish-map `public`, en de function `/api/ice`.

### TURN-server (nodig op schoolnetwerken)

Op veel netwerken kunnen twee computers niet rechtstreeks met elkaar verbinden. Een TURN-server van Cloudflare geeft het verkeer dan door, via poort 443. Eenmalig instellen:

1. Maak een gratis account op cloudflare.com.
2. Ga in het dashboard naar **Realtime → TURN Server** en klik **Create**. Geef hem een naam, bijvoorbeeld `keyko-battle`.
3. Je krijgt een **Turn Token ID** en een **API Token**. Bewaar die; het API Token zie je maar één keer.
4. In Netlify: **Site configuration → Environment variables → Add a variable**, met scope **Functions**:
   - `CLOUDFLARE_TURN_KEY_ID` = het Turn Token ID
   - `CLOUDFLARE_TURN_API_TOKEN` = het API Token
5. **Deploys → Trigger deploy**, zodat de function de variabelen krijgt.

Controle: open `https://<jouw-site>/api/ice`. Zie je een lijst `iceServers` met `turn.cloudflare.com`, dan werkt het. Zonder de variabelen geeft hij 503 en probeert de site het alleen rechtstreeks.

Lokaal testen met TURN kan ook: zet dezelfde twee variabelen in je terminal voordat je `npm start` draait.

## Hoe het werkt

Netlify kan geen blijvende server (WebSockets) draaien. Daarom is er geen server:

- De browser van de **organisator** is de scheidsrechter. `public/host.js` bevat de spelregels die eerst in `server.mjs` zaten: zelfde zin voor beide spelers, aftellen, een typefout kost direct de ronde, wie het eerst drie rondes wint, wint.
- Spelers en toeschouwers verbinden rechtstreeks met de organisator via WebRTC ([PeerJS](https://peerjs.com)). De zescijferige code is het adres.
- De gratis publieke koppelserver van PeerJS (`0.peerjs.com`) wordt alleen gebruikt om elkaar te vinden. Het spel zelf loopt daarna direct tussen de browsers, of via de TURN-server van Cloudflare als het netwerk dat blokkeert.

## Rollen

1. De organisator kiest **Battle organiseren**, krijgt een code en een link om te delen.
2. Speler 2 vult de code in bij **Speel mee** (of opent de link).
3. Toeschouwers vullen dezelfde code in bij **Kijk mee**.
4. De organisator start zodra beide spelers er zijn.

### Scheidsrechter op de beamer

Kies bij **Battle organiseren** voor **Ik leid, op de beamer**. De organisator speelt dan niet mee: twee leerlingen doen mee met de code, en de scheidsrechter start de battle. Code, zin en scores staan groot in beeld, zodat de hele groep vanaf de beamer meekijkt. Valt een speler weg, dan gaat de battle terug naar de wachtkamer (score weer 0-0) en kan een ander die plek innemen.

## Grenzen

- **Het tabblad van de organisator moet open blijven.** Sluit dat, dan stopt de battle voor iedereen. Met een scheidsrechter op de beamer hebben de spelers dat probleem niet.
- De organisator heeft een paar milliseconden voordeel: diens toetsen hoeven niet over het netwerk.
- De organisator kan met wat moeite in de eigen browser valsspelen. Voor een klaswedstrijd prima, voor een echte competitie niet.
- Zonder TURN-server lukt verbinden op veel schoolnetwerken niet. De TURN-server die PeerJS zelf meelevert bestaat niet meer; daarom `/api/ice` met Cloudflare (zie hierboven).
- De zinnen staan in `public/host.js` en zijn een tijdelijke set. Voor gelijkheid met de Keyko-app moet de rondegenerator uit `app/src/poort/botDuel.ts` gedeeld worden.

## PeerJS bijwerken

`public/vendor/peerjs.min.js` staat in de repo, zodat Netlify niets hoeft te bouwen. Nieuwe versie:

```bash
npm install
npm run vendor
```
