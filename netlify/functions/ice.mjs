// Geeft de browser tijdelijke toegang tot de TURN-server van Cloudflare.
//
// Waarom: op een schoolnetwerk kunnen twee computers vaak niet rechtstreeks
// met elkaar verbinden. Een TURN-server geeft het verkeer dan door, ook via
// poort 443 die bijna elk netwerk openlaat. De Cloudflare-sleutel blijft hier
// op de server; de browser krijgt alleen inloggegevens die na TTL_SECONDS
// verlopen.
//
// Nodig in Netlify (Site configuration > Environment variables, scope
// Functions): CLOUDFLARE_TURN_KEY_ID en CLOUDFLARE_TURN_API_TOKEN.

const TTL_SECONDS = 6 * 60 * 60; // ruim genoeg voor een les

const env = name => (globalThis.Netlify?.env.get(name) ?? process.env[name]);

export async function iceServers() {
  const keyId = env("CLOUDFLARE_TURN_KEY_ID");
  const token = env("CLOUDFLARE_TURN_API_TOKEN");
  if (!keyId || !token) return { status: 503, body: { error: "TURN is niet ingesteld (CLOUDFLARE_TURN_KEY_ID / CLOUDFLARE_TURN_API_TOKEN ontbreken)." } };

  const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: TTL_SECONDS })
  });
  if (!res.ok) return { status: 502, body: { error: `Cloudflare gaf ${res.status} terug.` } };

  const data = await res.json();
  const list = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
  // Cloudflare noemt ook poort 53; browsers blokkeren die en wachten er dan
  // onnodig op. Weglaten maakt verbinden sneller.
  const cleaned = list
    .map(s => ({ ...s, urls: [].concat(s.urls).filter(u => !/:53(\?|$)/.test(u)) }))
    .filter(s => s.urls.length);
  return { status: 200, body: { iceServers: cleaned } };
}

export default async () => {
  try {
    const { status, body } = await iceServers();
    return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Kon geen TURN-toegang ophalen." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
};

export const config = {
  path: "/api/ice",
  method: "GET",
  // Elke battle vraagt dit één keer per deelnemer op. Meer is misbruik van je
  // TURN-tegoed.
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] }
};
