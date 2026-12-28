// Ant's relay: sends your reminders to your phone while your PC is off.
//
// While Ant runs on your PC it works out the reminders of the next few days, encrypts each one for your phone
// and signs a short-lived sender token for it, then hands that queue to this Worker (PUT /queue). The Worker
// keeps it in one Durable Object and wakes itself (an alarm) when the next reminder is due, then posts it to
// your phone's push service, as Ant would. It never holds Ant's private key and can't read the reminders.
//
// Every request needs "Authorization: Bearer <RELAY_TOKEN>" (a secret set with wrangler). Deploy it with
// node relay/deploy.mjs. Free on Cloudflare's Workers Free plan: a few dozen requests a day.

// where browsers keep their push services; the relay posts nowhere else
const PUSH_HOSTS = ["push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com"];
const MAX_ITEMS = 200;
const MAX_BODY = 4096;                  // an encrypted Web Push message is at most this long
const LATE = 50 * 60 * 1000;            // give up on a reminder this long after its time (its token runs out at 60)
const KEEP_LOG = 40;
const URGENCY = ["very-low", "low", "normal", "high"];

class Bad extends Error {}

function reply(status, data) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function digest(s) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

// compares hashes of the two, so the time it takes says nothing about the token
async function same(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function allowed(endpoint, env) {
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (env.TEST_PUSH && endpoint.startsWith(env.TEST_PUSH)) return true;     // only set by Ant's own tests
  const host = u.hostname.toLowerCase();
  return u.protocol === "https:" && PUSH_HOSTS.some(h => host === h || host.endsWith("." + h));
}

function fromB64u(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

// one message as Ant sends it: checked field by field, and nothing else kept
function clean(item, env, timed = true) {
  if (!item || typeof item !== "object") throw new Bad("each item must be an object");
  const { id, at, endpoint, body, vapid, ttl, topic, urgency } = item;
  if (typeof id !== "string" || !/^[\w:.-]{1,80}$/.test(id)) throw new Bad("bad id");
  if (timed && !(Number.isFinite(at) && at > 1.6e9 && at < 1e10)) throw new Bad(`bad time for ${id}`);
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !allowed(endpoint, env)) throw new Bad(`not a push service: ${id}`);
  if (typeof body !== "string" || !/^[\w-]{1,6000}$/.test(body) || fromB64u(body).length > MAX_BODY) throw new Bad(`bad body for ${id}`);
  if (typeof vapid !== "string" || vapid.length > 1200 || !/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/.test(vapid)) throw new Bad(`bad token for ${id}`);
  return {
    id, at: timed ? Math.round(at) : 0, endpoint, body, vapid,
    ttl: Number.isInteger(ttl) && ttl >= 0 && ttl <= 28 * 86400 ? ttl : 4 * 3600,
    topic: typeof topic === "string" && /^[\w-]{1,32}$/.test(topic) ? topic : "ant",
    urgency: URGENCY.includes(urgency) ? urgency : "normal",
  };
}

async function post(item) {
  try {
    const r = await fetch(item.endpoint, {
      method: "POST",
      body: fromB64u(item.body),
      headers: {
        "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm",
        TTL: String(item.ttl), Urgency: item.urgency, Topic: item.topic, Authorization: item.vapid,
      },
      signal: AbortSignal.timeout(15000),
    });
    return r.status;
  } catch {
    return 0;                             // couldn't reach the push service: try again in a while
  }
}

const sent = s => s >= 200 && s < 300;
const due = i => i.next || i.at * 1000;

export default {
  async fetch(request, env) {
    if (!env.RELAY_TOKEN) return reply(503, { error: "the relay has no RELAY_TOKEN secret yet" });
    if (!(await same(request.headers.get("Authorization") || "", "Bearer " + env.RELAY_TOKEN))) {
      return reply(401, { error: "wrong token" });
    }
    return env.RELAY.get(env.RELAY.idFromName("ant")).fetch(request);
  },
};

export class Relay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.store = ctx.storage;
  }

  async fetch(request) {
    const route = request.method + " " + new URL(request.url).pathname;
    try {
      if (route === "GET /status") return reply(200, await this.status());
      if (route === "PUT /queue") return reply(200, await this.queue(await this.json(request)));
      if (route === "DELETE /queue") {
        await this.store.put("items", []);
        await this.store.deleteAlarm();
        return reply(200, await this.status());
      }
      if (route === "POST /send") {
        const item = clean((await this.json(request)).item, this.env, false);
        const status = await post(item);
        await this.log([{ id: item.id, at: 0, t: Date.now(), status }]);
        return reply(200, { status });
      }
      return reply(404, { error: "not found" });
    } catch (e) {
      if (e instanceof Bad) return reply(400, { error: e.message });
      throw e;
    }
  }

  async json(request) {
    const text = await request.text();
    if (text.length > 1_000_000) throw new Bad("too much at once");
    try { return JSON.parse(text) || {}; } catch { throw new Bad("send JSON"); }
  }

  async items() {
    return (await this.store.get("items")) || [];
  }

  async status() {
    const items = await this.items();
    const next = items.length ? Math.min(...items.map(i => i.at)) : null;
    return { items: items.length, next, now: Math.floor(Date.now() / 1000), sent: (await this.store.get("log")) || [] };
  }

  // Ant's whole queue, which replaces the last one. A reminder already sent is never queued again.
  async queue(data) {
    if (!Array.isArray(data.items)) throw new Bad("send {items: [...]}");
    if (data.items.length > MAX_ITEMS) throw new Bad(`at most ${MAX_ITEMS} items`);
    const items = data.items.map(i => clean(i, this.env));
    const done = new Set(((await this.store.get("log")) || []).filter(e => sent(e.status)).map(e => e.id));
    await this.store.put("items", items.filter(i => !done.has(i.id)));
    await this.wake();
    return this.status();
  }

  async log(entries) {
    if (!entries.length) return;
    const log = (await this.store.get("log")) || [];
    await this.store.put("log", log.concat(entries).slice(-KEEP_LOG));
  }

  async wake() {
    const items = await this.items();
    if (items.length) await this.store.setAlarm(Math.min(...items.map(due)));
    else await this.store.deleteAlarm();
  }

  async alarm() {
    await this.run(Date.now());
  }

  // Send what is due. Ant may replace the queue while this waits on a push service, so the changes are
  // applied by id to the queue as it is afterwards.
  async run(now) {
    const todo = (await this.items()).filter(i => due(i) <= now + 1000);
    const results = [];
    for (const item of todo) {
      if (now - item.at * 1000 > LATE) { results.push({ item, status: "late" }); continue; }
      results.push({ item, status: await post(item) });
    }
    const drop = new Set(), gone = new Set(), retry = new Map(), entries = [];
    const t = Date.now();
    for (const { item, status } of results) {
      const tries = (item.tries || 0) + 1;
      const next = t + Math.min(2 ** tries, 16) * 60 * 1000;
      if (status === 0 || status === 429 || status >= 500) {
        if (next <= item.at * 1000 + LATE) { retry.set(item.id, { tries, next }); continue; }
      }
      drop.add(item.id);
      if (status === 404 || status === 410) gone.add(item.endpoint);      // the phone unsubscribed
      entries.push({ id: item.id, at: item.at, t, status });
    }
    const items = (await this.items())
      .filter(i => !drop.has(i.id) && !gone.has(i.endpoint))
      .map(i => (retry.has(i.id) ? { ...i, ...retry.get(i.id) } : i));
    await this.store.put("items", items);
    await this.log(entries);
    await this.wake();
  }
}
