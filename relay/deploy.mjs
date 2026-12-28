// Puts Ant's relay on your Cloudflare account and connects Ant to it, so reminders reach your phone while
// your PC is off. Start Ant, then run this from the Ant folder:
//
//   node relay/deploy.mjs
//
// Needs Node and a free Cloudflare account. The first time, your browser asks you to let Wrangler (Cloudflare's
// command-line tool) use your account. Run it again any time: it updates the relay and gives it a new secret.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ANT = process.env.ANT_URL || "http://127.0.0.1:4268";
const WRANGLER = "npx --yes wrangler@4";
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };

// runs a wrangler command; shows its output as it goes and returns it too
function wrangler(args, { input, quiet } = {}) {
  return new Promise(resolve => {
    const p = spawn(`${WRANGLER} ${args}`, {
      cwd: here, env, shell: true, stdio: [input === undefined ? "inherit" : "pipe", "pipe", "pipe"],
    });
    let out = "";
    const take = (chunk, to) => { out += chunk; if (!quiet) to.write(chunk); };
    p.stdout.on("data", c => take(c, process.stdout));
    p.stderr.on("data", c => take(c, process.stderr));
    if (input !== undefined) { p.stdin.write(input); p.stdin.end(); }
    p.on("close", code => resolve({ code, out }));
  });
}

async function ant(method, path, body) {
  const r = await fetch(ANT + path, {
    method, headers: { "Content-Type": "application/json", "X-Ant": "1" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Ant said ${r.status}`);
  return data;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function stop(msg) {
  console.error(`\n${msg}`);
  process.exit(1);
}

try {
  await ant("GET", "/api/phone/relay");
} catch {
  stop(`Ant isn't running at ${ANT}. Start Ant, then run this again.`);
}

console.log("Checking your Cloudflare sign-in…");
if ((await wrangler("whoami", { quiet: true })).out.match(/not authenticated|wrangler login/i)) {
  console.log("Sign in to Cloudflare in the browser window that opens, then allow Wrangler.");
  if ((await wrangler("login")).code !== 0) stop("Cloudflare sign-in didn't finish.");
}

console.log("\nPutting the relay on Cloudflare…");
const deployed = await wrangler("deploy");
const url = (deployed.out.match(/https:\/\/ant-relay\.[a-z0-9-]+\.workers\.dev/i) || [])[0];
// a new account has no workers.dev name yet, and Wrangler only asks for one in a terminal it can prompt in
if (deployed.code !== 0 && /register a workers\.dev subdomain/i.test(deployed.out)) {
  const page = (deployed.out.match(/https:\/\/dash\.cloudflare\.com\/[a-z0-9]+\/workers\/onboarding/i) || ["https://dash.cloudflare.com"])[0];
  stop(`Your Cloudflare account needs a workers.dev name first (the relay's address will be ant-relay.<name>.workers.dev).\nPick one here, then run this again:\n  ${page}`);
}
if (deployed.code !== 0 && /verify your email address/i.test(deployed.out)) {
  stop("Cloudflare runs Workers only once your account's email address is verified. Click the link in the email\nCloudflare sent you (or resend it from your profile at https://dash.cloudflare.com/profile), then run this again.");
}
if (deployed.code !== 0 || !url) stop("The relay wasn't deployed (see above).");

console.log("\nGiving it a new secret…");
const token = randomBytes(32).toString("base64url");
if ((await wrangler("secret put RELAY_TOKEN", { input: token })).code !== 0) stop("Setting the secret didn't work (see above).");

// a new workers.dev address and a new secret can take a minute to reach every Cloudflare location
console.log("\nConnecting Ant…");
for (let i = 0; ; i++) {
  try {
    const r = await ant("POST", "/api/phone/relay", { url, token });
    const next = r.next ? new Date(r.next).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "none yet";
    console.log(`\nDone. Ant hands its reminders to ${url}\nNext reminder: ${next}`);
    break;
  } catch (e) {
    if (i >= 18) stop(`Ant couldn't connect to the relay: ${e.message}`);
    await sleep(5000);
  }
}
