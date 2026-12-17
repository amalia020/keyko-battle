# Keyko Typebattle

Live typwedstrijd tussen twee echte spelers, met toeschouwers erbij. In de huisstijl van Keyko Academy.

## Lokaal starten

Vereist Node.js 20 of hoger. Er zijn geen afhankelijkheden nodig om te draaien.

```bash
npm start
```

Open `http://localhost:3000`. Om alleen te testen: open twee tabbladen, maak in het ene een battle aan en doe in het andere mee met de code.

## Op Netlify zetten

Koppel deze repo als nieuwe site in Netlify. `netlify.toml` regelt de rest: geen bouwstap, publish-map `public`. Er zijn geen functions of omgevingsvariabelen nodig.

## Hoe het werkt

Netlify kan geen blijvende server (WebSockets) draaien. Daarom is er geen server:

- De browser van de **organisator** is de scheidsrechter. `public/host.js` bevat de spelregels die eerst in `server.mjs` zaten: zelfde zin voor beide spelers, aftellen, een typefout kost direct de ronde, wie het eerst drie rondes wint, wint.
- Spelers en toeschouwers verbinden rechtstreeks met de organisator via WebRTC ([PeerJS](https://peerjs.com)). De zescijferige code is het adres.
- De gratis publieke koppelserver van PeerJS (`0.peerjs.com`) wordt alleen gebruikt om elkaar te vinden. Het spel zelf loopt daarna direct tussen de browsers.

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
- Strenge (school)netwerken blokkeren soms WebRTC. Zonder eigen TURN-server lukt verbinden dan niet. Komt dat voor, dan kan er een TURN-dienst bij in `peer`-opties in `public/app.js`.
- De zinnen staan in `public/host.js` en zijn een tijdelijke set. Voor gelijkheid met de Keyko-app moet de rondegenerator uit `app/src/poort/botDuel.ts` gedeeld worden.

## PeerJS bijwerken

`public/vendor/peerjs.min.js` staat in de repo, zodat Netlify niets hoeft te bouwen. Nieuwe versie:

```bash
npm install
npm run vendor
```
