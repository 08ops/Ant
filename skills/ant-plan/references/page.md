# A page for a goal

A goal in Ant can hold one **page**: a web page shown as it is on the goal's 3D tab, in the tab or full
window on the PC, and full screen on the iPhone. It is the same thing as a claude.ai artifact: an
`index.html` and any files next to it. Use it for what a page does better than a plan: an interactive
explainer, a 3D model you can take apart, a simulator, a reference sheet.

A page and a 3D model (references/model.md) can live on the same goal; the 3D tab then has a switch
between them. Sending a page replaces the goal's page, if it had one.

## Bringing in a claude.ai artifact

When the user gives a link like `https://claude.ai/artifact/...` and wants it in Ant:

1. Find the goal: `ant.py status` lists them. If none fits, ask which goal, or make one with `add`.
2. Get the artifact's files with the claude-artifacts tools, if you have them:
   - `get_artifact` with the link gives its slug.
   - `list_files` with the slug lists its files.
   - `read_file` with the slug and `paths` (up to 32 paths, 4 MB in all, per call) saves them as files.
     The saved files get the client's own names: copy each to its listed path inside one new, empty
     temporary folder, keeping its subfolders. Check that the copies match the sizes (or sha256) that
     `list_files` gave.
   - Files listed with a `ref` and no sha256 come from another artifact and can't be read this way. Say
     which ones are missing; the page may still work without them.
3. Look over `index.html` before sending: it should be the page the user means, not something else.
4. Send it: `ant.py page <goal_id> <folder>`.

If you don't have those tools, ask the user for the page's files (a folder, a `.html` or a `.zip`) and
send that path. They can also do it in Ant themselves: the goal's 3D tab, **Add a page**, then drop the
files or paste the HTML.

## Building a page

When the user asks you to make a page for a goal, look at the goal first (`ant.py goal <goal_id>`) and
build the page around their steps: what the thing is, how it works, how to build or do it. For something
physical, a 3D model they can turn and take apart is usually the heart of it. three.js from a CDN works
well.

Write it in a new temporary folder, then send that folder with `ant.py page`.

## The format

These match what Ant asks for in its **Copy prompt for Claude**:

- `index.html`, plus any files it uses beside it (scripts, styles, pictures, sounds, 3D models), linked by
  relative paths such as `scene.js`. Subfolders are fine. One `index.html` with everything inline is the
  easiest to bring over; more files are fine.
- Libraries and fonts from `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `unpkg.com` or Google Fonts are
  fine. Pin versions (`three@0.160.0`), so the page keeps working.
- It runs walled off from Ant: `localStorage`, `sessionStorage`, IndexedDB and cookies are not available
  (using them throws), and neither are sign-ins, a server or Claude's own features (`window.claude`,
  connectors). Keep what it remembers in memory. `fetch` of its own files by relative path works.
- It fills the window, from a phone 390 px wide to a wide desktop window. Touch has to work: no hover-only
  controls.
- Links to other sites open in a new tab (`target="_blank"`). All the files together stay under 17 MB,
  and at most 400 files.

## What Ant does with it

`ant.py page` sends a folder's files (leaving out hidden files, `__MACOSX` and `node_modules`), or a
single `.html` (which becomes `index.html`) or a `.zip` (unpacked; a single top folder is dropped). Ant
keeps the page in its data folder and serves it sandboxed on its own origin. It takes the page's
`<title>` as its name and prints the name, file count and size, then shows the goal's 3D tab.

If it says the Ant is older than pages, the user's Ant needs restarting once: closing it and opening it
from the Desktop shortcut.
