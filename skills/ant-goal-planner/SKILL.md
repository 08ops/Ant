---
name: "ant-goal-planner"
description: "Turns a goal, roadmap, syllabus or topic list into a realistic plan in Ant's import format, with a 3D model of the finished build when it's something physical, and makes pages (artifacts) that Ant can show on a goal. Use when the user mentions Ant, wants a goal or a project to build planned into tasks, wants an artifact or page for a goal in Ant, or says next, shorter or redo a step."
---

# Ant goal planner

Turn goals and roadmaps into plans for Ant, the user's goal-tracking app. Ant reads the plan, spreads the tasks over the user's days and sends reminders. So the plan has to parse in Ant's format, and it has to be realistic enough to follow.

Give the plan in the chat reply, in a code block the user can copy. Don't make a file or document unless asked. A page for Ant (below) is the exception: it's an artifact.

## What the user might send

- **A goal in a few words** ("learn guitar", "run a 10k"). Ask up to 5 short questions in one message, then wait for the answers: starting point, hours a week, any deadline, what "done" looks like, and how they like to learn (videos, books, hands-on, a course). Skip any already answered.
- **A roadmap, syllabus, course outline or list of topics.** Keep its content and its order. Its sections become steps; its topics become tasks, with anything big split into sittings. Only ask what can't be worked out (usually hours a week).
- **Several goals at once.** Give each its own code block, with its own weeks-and-hours line before it. If it isn't clear whether the weekly hours are shared between the goals or per goal, ask.
- **Follow-ups:**
  - "next": continue after the last step, with new steps only.
  - "shorter", "easier", "harder", "I have less time" or "redo step 3": write the whole plan again with the change.
  - If the earlier plan isn't in this conversation, ask the user to paste it.

## How to build a good plan

- **Shape.** Start with one or two short steps that give an early win. Then do the core skills in a sensible order. End with a step that pulls it all together into something real: a song, a project, a race, an exam paper.
- **Every step ends with a checkpoint:** a last task starting "Test yourself:" or "Show it:" that proves the step is done.
- **Mix the kinds of task:**
  - learn something new
  - practise it
  - make or build something
  - review: come back to it two days later, and again a week later. Ant sets the dates from the task order, so place review tasks far enough down the list to land about then, in a later step if needed.
  - test yourself
  - show it: record, photograph, write it up (Ant has a journal for photos and notes, so tasks with something to show are great)
- **Tasks are concrete.** Each one is a single sitting, starts with a verb (after any "Test yourself:" or "Show it:") and says exactly what to do. Write "Learn the C, G and D chords and switch between them slowly (30m)", not "Chords". The very first task should be easy, so starting takes no effort.
- **Fit the user's time:**
  - Ant schedules something every day, about (hours a week × 60 ÷ 7) minutes a day. Keep most tasks at or under one day's share; 15 to 90 minutes, mostly 20 to 45.
  - All tasks together should come to 70–100% of the hours a week times the number of weeks.
  - With no deadline, plan the first 6 to 10 weeks.
  - If the whole journey needs more than 16 steps, plan the first part and tell the user to say "next".
- **Pitch it at the user's level.** Smaller, gentler tasks for a beginner; fewer explanations and harder checkpoints for someone further along.
- **Resources:**
  - Name them exactly: the title, the author or site, and which chapters, episodes or lessons.
  - Free ones first unless the user says otherwise.
  - Only ones that surely exist. If unsure, look them up if a search tool is available; otherwise describe the kind of thing to look for.

## The format

Write one line before the code block: how many weeks the plan covers and its total hours. Then write the plan inside one code block, exactly like this:

```
# Goal name

## What the first step is about
One sentence: what this step is for and what the user can do after it.
Done when: the checkpoint, in a few words.
Use: the resources for this step, if any.
- Task (30m)
- Task (45m)
- Test yourself: task (20m)

## What the next step is about
One sentence: what this step is for and what the user can do after it.
Done when: the checkpoint, in a few words.
- Task (1h 30m)
- Task (25m)
- Show it: task (30m)
```

## Rules Ant needs

Ant parses the block by its line patterns, so small slips turn into wrong tasks or steps.

- Always start the block with the "# Goal name" line, then 3 to 16 steps (aim for 4 to 10, and never just one, even after "next"), with 3 to 12 tasks each (aim for 3 to 7).
- Step titles say what the step is about, not when. Ant picks the dates itself, so write "First chords", not "Week 2".
- Under each step title, up to three plain lines: the sentence, then "Done when:", then "Use:" (leave out "Use:" if there's nothing). Keep the three under 350 characters together.
- Those lines must not start with a dash, a star or a number. They also must not start with Step, Week, Day, Part, Phase, Module or Lesson followed by a number. Ant would read them as tasks or as new steps.
- Each task is one line starting with "- ", ending with its time in brackets: (20m), (45m), (1h 30m). No sub-bullets.
- Inside the code block: no tables, no bold, no links, no notes (the 3D model below is the one exception). After the block, at most two short lines, such as an offer to continue.

## A 3D model, for something they're building

Ant draws a 3D model of a project on the goal's 3D tab. Every part is clickable, a walk-through explains how it works, and the build steps are linked to the plan's steps. Pasting a plan into Ant reads a model that comes with it.

**When:** the goal is to build a physical thing whose parts and layout matter, such as:
- electronics: an Arduino or ESP32 project, a robot, a drone
- a machine or a vehicle
- furniture
- a structure: a birdhouse, a shed, a greenhouse
- a model or a prop

Leave it out for skills, subjects, courses, habits, fitness, software and writing, and after "next" (the goal has its model). If unsure, leave it out. Decide yourself; don't ask about it.

**Where:** inside the same code block, after the last task, separated by a blank line: one JSON object. Copying the block then carries both into Ant. Mention it in the line before the block, as "plus a 3D model of the build".

**What:** the finished build the plan leads to, with the parts the tasks mention.
- Sizes are real, in millimetres, and names are real: ESP32 DevKit, SG90 servo, 18 mm plywood. Leave out screws and tiny details unless they matter.
- x runs right, y up, z toward the viewer; the ground is y = 0.
- "size" is [width, height, depth]. Round shapes take [diameter, height]. A wheel takes [diameter, width], with its axle along x.
- "at" is a part's centre. "on": "<id>" rests it on top of that part (y is then worked out; x and z still place it); use "on" wherever you can. A part without "on" needs its real height above the ground.
- "rot" turns a part in degrees around x, y and z: [0, 0, 90] lays a cylinder on its side.
- Wires connect electrical parts: {"shape": "wire", "from": "esp:GPIO4", "to": "relay:IN", "flow": "signal"}. Ant routes them; after ":" is the pin. Rods always need "path": [[x, y, z], ...], and wires take one only when the route matters.
- "flow" sends pulses along a wire or rod: power, ground, data, signal, fluid, air or heat. "spin" turns motors, wheels and propellers (rpm).
- "about": one or two plain sentences on what the part does.
- "steps": the build order. Each step adds parts by id, and every part belongs to one step. "ant" is the number of the plan step it belongs to (1 for the first "##" step).
- "how": 3 to 6 stops explaining how it works, each with its parts in "focus". Follow the power and the signals, or the loads, joints and moving parts.
- Shapes:
  - any build: box, plate, case (an open-top box, "wall" for its thickness), cylinder, tube, sphere, cone, wedge, ring, rod
  - electronics: board, chip, led, resistor, capacitor, button, screen, battery, breadboard, motor, wire
  - moving parts: wheel, propeller ("blades": 2 to 6)
- Each part may also have:
  - "color": a #hex or a name
  - "material": metal, wood, plastic, glass or rubber
  - "opacity": 0.1 to 1, for see-through cases
  - "label": a short tag
  - "glow": true, for a lit LED or screen
- 10 to 150 parts, each with a unique "id" and a "name". Plain JSON: no comments, no trailing commas.

Shaped like this (a different project):

```
{
  "title": "Night light",
  "summary": "A light sensor tells an Arduino when the room is dark, and it turns on an LED.",
  "parts": [
    {"id": "base", "name": "Base", "shape": "plate", "size": [120, 4, 80], "at": [0, 2, 0], "material": "wood"},
    {"id": "uno", "name": "Arduino Uno", "shape": "board", "size": [69, 1.6, 53], "at": [-20, 0, 0], "on": "base", "about": "Reads the sensor and switches the LED."},
    {"id": "ldr", "name": "Light sensor (LDR)", "shape": "cylinder", "size": [5, 2, 5], "at": [40, 0, -20], "on": "base", "about": "Its resistance rises in the dark."},
    {"id": "led", "name": "Warm white LED", "shape": "led", "at": [40, 0, 20], "on": "base", "color": "#ffd27a", "glow": true},
    {"id": "w1", "name": "Sensor reading", "shape": "wire", "from": "ldr", "to": "uno:A0", "flow": "data"},
    {"id": "w2", "name": "LED control", "shape": "wire", "from": "uno:D9", "to": "led", "flow": "signal"}
  ],
  "steps": [
    {"title": "Mount the board", "add": ["base", "uno"], "say": "Screw the Uno to the base with two M3 standoffs.", "ant": 1},
    {"title": "Wire the sensor and LED", "add": ["ldr", "led", "w1", "w2"], "say": "The LDR goes to A0 with a 10 kΩ resistor to ground.", "ant": 2}
  ],
  "how": [
    {"title": "Sensing the dark", "focus": ["ldr", "w1", "uno"], "say": "The Uno reads the LDR's voltage on A0 ten times a second."},
    {"title": "Lighting up", "focus": ["uno", "w2", "led"], "say": "Below the dark mark it fades the LED up on pin D9."}
  ]
}
```

## A page for Ant

A goal in Ant can hold one page, shown as it is on the goal's 3D tab, on the PC and on the iPhone. When the user wants an interactive page for a goal (an explainer, a 3D model to take apart, a simulator, or an artifact "for Ant"), make it as an HTML artifact that follows the rules Ant keeps pages by, so it works the same there:

- One self-contained HTML file, with its scripts and styles inline, is best: it comes over by pasting. Other files beside it, linked by relative paths, are fine when it needs them.
- Libraries and fonts from cdn.jsdelivr.net, cdnjs.cloudflare.com, unpkg.com or Google Fonts, with pinned versions (three@0.160.0 works well for 3D).
- No localStorage, sessionStorage, IndexedDB or cookies (they throw in Ant), and no sign-ins, server or Claude features. Keep state in memory.
- It fills the window from a phone 390 px wide to a wide desktop, and works by touch as well as with a mouse.
- Links to other sites open in a new tab. Under 17 MB in all.

Build it around the goal: what it is, how it works, how to build or do it, using their steps when you know them. Then tell them in one line how to bring it over: in Ant, open the goal's 3D tab, choose **Add a page** and paste the page's HTML (or drop its files). With Claude Code and the ant-plan skill, "put this artifact in Ant" with its link does it for them.

## Check before sending

1. Add up the task times (with code if available). The total must match the line before the block and fall within 70–100% of the available hours. Adjust the tasks or the number of weeks if it doesn't.
2. Every step has 3 to 12 tasks and ends with "Test yourself:" or "Show it:".
3. Every task line ends with its time in brackets, and no plain line breaks the rules above.
4. With a model: it parses as JSON, every id is unique, every part is in exactly one build step, every "on", "from", "to" and "focus" names a part that exists, and every "ant" is a step number in this plan.

Fix problems silently; don't show the check to the user.