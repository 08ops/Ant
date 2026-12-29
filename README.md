# Ant

A personal tracker for what you're learning and building, made for documenting the work as you go.

1. **Plan it.** Describe what you want to do, or paste a roadmap you got from Claude, or start from a
   built-in plan. Ant turns it into a path of small steps, each with tasks of 15 to 90 minutes.
2. **Do it bit by bit.** **Today** shows one task at a time under *Next up*. Finishing tasks earns XP
   toward a daily goal you set and keeps your streak going. A task you don't finish carries over to
   the next day, marked *from yesterday*, until you do it or move it to *Tomorrow*.
3. **Document as you go.** After a task, or any time with `J`, add photos, screenshots and rough
   notes. AI turns them into a clean journal entry. Each goal keeps a **Journal**.
4. **Compile the story.** A goal's **Story** tab has AI read the whole journal (steps, entries and
   photos) and write it up as one formatted document, shown right there. Edit it, compile it again
   as you go, or download it as a single HTML file (photos included) to share.
5. **See it in 3D.** A project's **3D** tab holds a model of what you're building. Ant copies a
   prompt with your steps and journal; paste it into Claude, paste the answer back, and a live
   preview shows the model before you save it. Turn it, zoom, click a part to read what it does,
   follow **How it works** (each stop frames the parts it's about), step through **Build** (each
   step adds its parts, linked to your path and the journal entries for it), pull it apart, or
   press play to see power, signals and water flow along the wires and pipes. The model is plain
   JSON, editable in the app; **Update with Claude** sends the current model along with your
   latest journal. Other goals can have one too, from the goal's menu. A model can also come with
   the plan: when you plan something physical with **Copy prompt for Claude**, Claude adds a model
   of the finished build to its answer, and pasting the answer brings in the steps and the model
   together, each build step linked to its step. The planning skills below do the same.
6. **Keep a page Claude made.** The 3D tab can also hold a page: an interactive page like a Claude
   artifact, shown exactly as it is, in the tab, full window, or full screen on the phone. **Add a
   page** takes its files, its folder or a `.zip` (drop them on it), or its pasted HTML;
   **Copy prompt for Claude** asks Claude for one in the form Ant keeps. The page runs walled off
   from Ant on its own origin, so it can't read your data. A goal can have a page and a model, with a
   switch between them.

**Colony** is the home page: your goals drawn as an anthill. Each goal is a tunnel and each step a
room: finished rooms hold stores, the room you're on glows, and the faint outlines are still to dig.
Ants walk where you worked this week, and the mound grows as you level up. Click a room to open
that step, or a goal's name to open the goal.

The sky over the colony follows your clock: sunrise, day, sunset and night, with the moon in its
real phase. Type your town in **Settings** and the real weather there shows too: clouds, rain,
snow, fog and storms. Ant looks the town up on [Open-Meteo](https://open-meteo.com) (free, no key)
and fetches the weather there at most every half hour; only the town's name, and then its
coordinates, leave your computer. Leave the town empty to keep a fair sky.
Now and then an animal passes, if the hour and the weather suit it: birds and butterflies on fair
days, a ladybug in the grass, snails and earthworms after rain, bats at dusk, fireflies on warm
nights, leaves on a windy day. With reduced motion turned on in Windows, nothing moves.

**Adding a task:** type it in the *Add a task for today* box at the top of Colony or Today and pick
the goal. It goes into the step you're on and onto today's list. Inside a goal, each step also has
an *Add a task to this step* box.

A goal can have **side projects** for detours. Each one gets its own path and journal, shows as a
side tunnel in the colony, and is part of the main goal's story. Each goal also has **Resources**
(books, courses, videos, tools) with your progress through them. Settings has Paper (light) and
Night (dark) themes, accent colours, text size and your daily XP goal.

## Run

```
python main.py              # opens Ant in its own window; closing the window stops it
python main.py --shortcut   # puts an Ant icon on your Desktop
python main.py --browser    # use a normal browser tab instead
python main.py --buddy      # just the desktop ant (it starts by itself when you log in)
```

Needs only Python 3.9+ (standard library). The app window uses Microsoft Edge or Chrome in app mode.
Your data lives in `data/ant.db` (SQLite) and your photos in `data/photos/`. **Export** in the
sidebar downloads your data as JSON; the photo files stay in `data/photos/`, and projects' pages
in `data/pages/`.

The first time Ant opens, a short guide shows you around: a trail of ants points at each thing to
click. **Guide** at the bottom of the sidebar plays it again.

## The ant who reminds you

An ant walks in from the side of the screen when there's something to say, then walks off again:

- **Morning plan**: what's on today and which task to start with.
- **Afternoon nudge**: if nothing is done by mid-afternoon.
- **Evening streak**: if today's XP goal isn't met yet.
- **Journal prompt**: after you finish a task, to add a photo or a note.

It does this inside Ant, and on your Windows desktop too, even when Ant is closed: the desktop ant
starts when you log in (a shortcut in your Startup folder) and walks in above the taskbar. Click its
button to open Ant, **Later** to hear it again in 45 minutes, or right-click it for more. It stays
away while a full-screen app or a presentation is running, and when Ant is the window in front, the
ant inside Ant does the talking. Each reminder comes once a day.

Change the times, or turn either ant off, under **Settings → Reminders**. *Try it* there makes both
ants say hello. You can also run the desktop ant yourself with `python main.py --buddy`.

Keys: `J` add to journal · `N` new goal · `T` today · `H` colony · `Esc` close · `Ctrl +` / `Ctrl −`
text size (so does Ctrl + mouse wheel).

**Right-click** anything for what you can do with it: a task (done, today or tomorrow, document it,
edit, delete), a goal, a step, a journal entry, a resource, a photo, or the empty background (add a
task, add to journal, new goal, go somewhere). Ant runs in a browser engine but tries not to feel
like a web page: links don't show addresses, browser shortcuts like `Ctrl+P` do nothing, a
touchpad swipe doesn't go "back", and Edge's pop-ups (the mini menu on selected text, the search
button on photos) are off in Ant's window. They stay on in your normal browser.

## AI: Claude or Gemini

Ant uses AI in three places: making a plan, writing a journal entry from your notes and photos, and
compiling a goal's journal into its story. It is told to use only what you wrote and showed, never to make
up results.

**With Claude (no setup).** Every AI button has a *Copy prompt for Claude* option. Paste the prompt
into Claude (attach your photos there too), then paste Claude's answer back into Ant, which fills in
the plan, the entry or the story from it.

**With Gemini (free, automatic).** Add a free key and the buttons do it in place:

1. Open [aistudio.google.com/apikey](https://aistudio.google.com/apikey), sign in with Google and
   choose **Create API key**.
2. In Ant, click **Settings** (bottom of the sidebar) and paste the key.

The key is kept only in `data/ant.db` on this computer. The page only ever shows its last 4
characters, and it is left out of **Export**. You can also set `GEMINI_API_KEY` instead; a key saved
in Settings wins. Ant uses `gemini-4-hydrogen` and switches to `gemini-3.5-flash-lite` on its own when
the free quota runs out.

## Plan a goal by telling Claude

`skills/ant-plan` is a skill for Claude Code. Tell Claude what you want in a few words, like "I want to
learn guitar" or `/ant-plan 10k by April`. It asks up to four quick questions: where you're starting,
hours a week, any deadline, and what "done" looks like. Then it writes the steps and bite-sized tasks,
sized to your time, and sends them to Ant. When you're building something physical (electronics, a
robot, furniture, a birdhouse), it also makes a 3D model of the finished build for the goal's 3D tab,
with its build steps linked to the plan. Ant opens on the new goal, the ant announces it with the
first task, and the daily list and reminders take it from there. It can also add steps to a goal you
already have, re-plan the steps you haven't started, or give a goal a 3D model. Give it a claude.ai
artifact link ("put this in my Pocket player goal") and it brings the artifact into Ant as the goal's
page, or it builds a page for a goal itself.

To use it in any folder, copy `skills/ant-plan` into `~/.claude/skills/`. It talks to Ant at
`http://localhost:4268` (set `ANT_PORT` to change that), and if Ant isn't running it starts it from the
Desktop shortcut (or from `ANT_HOME`, the folder with `main.py`).

`skills/ant-goal-planner` is the same planner for Claude on the web or the phone app, where Claude can't
reach Ant: upload the folder as a skill in claude.ai (Settings, Capabilities, Skills). Claude answers
with the plan, and the 3D model when it fits, in one block to copy. In Ant, make the goal, choose
**Paste a plan** on its page, and paste it. Ask it for a page for a goal and it makes an artifact in
the form Ant keeps; paste its HTML into **Add a page** on the goal's 3D tab.

## Ant on your phone

Your iPhone reaches Ant on this PC through [Tailscale](https://tailscale.com), a free private network
between your own devices. Ant and your data stay on the PC; nothing is put on a cloud server.

1. Install Tailscale on the PC and on the iPhone, and sign in to both with the same account.
2. In Ant, open **Settings**, then **Set up your phone**, and press **Let my phone reach Ant**. The
   first time, Tailscale may ask you to turn on HTTPS for your tailnet: Ant shows the link.
3. Scan the QR code with the iPhone's Camera, open it in Safari, tap Share, then **Add to Home Screen**.
4. Open Ant from the Home Screen and type the 6-digit code shown on the PC.

Only devices paired this way get in, and only through your tailnet; Ant itself still listens only on
this computer. A code lasts 10 minutes and five wrong tries end it. Each paired phone is listed in the
same window, where **Remove** shuts it out and **Stop sharing** turns phone access off.

On the phone, Ant is laid out like an iPhone app rather than the desktop squeezed down: a floating
tab bar (Colony, Today, Goals, Journal), pages that slide in and go back with a swipe from the left
edge, pull down to refresh, swipe a task to finish it or move it to tomorrow, press and hold for
more, and forms as sheets you drag down to close. Journal can take photos with the camera. The gear
on Today opens Settings, where every change applies at once. The PC has to be on, with Ant running,
for changes to reach it. When it can't
be reached, the phone still opens Ant as it last saw it and says so; tasks you tick off and journal
entries you add (photos too) are kept on the phone and sent as soon as the PC answers again.

To get reminders on the iPhone, open **Settings** in the Home Screen app (the gear on Today) and turn
on **Notifications** (iPhones allow this only for web apps on the Home Screen, from iOS 16.4). The morning, afternoon,
evening and journal reminders then come to the phone as notifications whenever nobody has used the PC
for 10 minutes; while you're at the PC, the ant there says them instead, and never both. They go
through Apple's push service encrypted, so Apple can't read them.

### Reminders while the PC is off

Ant can hand the coming week's reminders to a small relay of your own on Cloudflare's free tier
(`relay/worker.js`), which sends each one at its time. You need Node and a free Cloudflare account.
Start Ant, then from the Ant folder run:

    node relay/deploy.mjs

The first time, your browser asks you to let Wrangler (Cloudflare's command-line tool) use your account.
The script puts the relay on your account, gives it a new secret and connects Ant to it; **Settings**,
**Set up your phone** then shows it under **When this PC is off**, with **Send a test** and
**Disconnect**. Run the script again any time to update the relay.

While Ant runs, it works out each reminder as it would say it on the day if nothing changed. Nothing can
change while the PC is off, since ticking tasks off on the phone waits for the PC. Ant encrypts each
reminder for your phone and signs a sender token that runs out an hour after it. The relay holds only
those: never Ant's key, and never what the reminders say. Anything due in the next two minutes stays
with Ant on the PC, and when Ant starts again it asks the relay what it sent, so nothing is said twice.

## Layout

- `main.py`: server and desktop window
- `skills/ant-plan/`: the Claude Code skill that plans a goal into Ant (`scripts/ant.py` talks to Ant;
  `references/model.md` is how to write a 3D model, `references/page.md` a page);
  `skills/ant-goal-planner/`: the same for claude.ai
- `ant/`: storage (`db.py`), API (`api.py`), scheduler, XP and built-in plans (`planner.py`),
  reading pasted plans (`plantext.py`), reading 3D models (`scene.py`), projects' pages (`page.py`), Gemini (`ai.py`), sample data (`sample.py`)
- `ant/buddy.py`: what the reminder ant says and when; `ant/desk.py`: the desktop ant;
  `ant/weather.py`: the weather over the colony (Open-Meteo); `ant/remote.py`: phone access through
  Tailscale and pairing; `ant/push.py`: reminders as phone notifications (Web Push, with its
  encryption and signing written out in the standard library); `ant/relay.py`: the week's reminders,
  ready for the relay
- `relay/`: the relay for reminders while the PC is off (a Cloudflare Worker with one Durable Object),
  and `deploy.mjs`, which puts it on your Cloudflare account and connects Ant
- `web/`: the interface (`app.js`), the anthill drawing (`hill.js`), the sky, weather and animals
  over it (`live.js`), the 3D model viewer (`view3d.js`, loaded only on the 3D tab), the first-run guide (`tour.js`),
  the reminder ant (`buddy.js`), styles (`style.css`), and for the phone its screens, gestures and
  sheets (`phone.js`, `phone.css`), the service worker (`sw.js`),
  `manifest.webmanifest` and `icons/` (rendered from `icons/icon.svg` by `node tools/app_icons.mjs`). `web/buddy/` holds the desktop ant's frames,
  rendered from `buddy.js` by `node tools/buddy_frames.mjs` (run it again after changing the drawing).
  `web/vendor/three.js` is [three.js](https://threejs.org) r188 (MIT) with its OrbitControls and
  RoomEnvironment, bundled into one file with esbuild; `web/vendor/qrcode.js` is
  [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT), for the phone's QR code
