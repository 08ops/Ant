---
name: ant-plan
description: Turn a few words about something the user wants to learn, practise, build, train for or start doing ("I want to learn guitar", "get me ready for a 10k", "learn Japanese by summer") into a full plan inside Ant, their goal-tracking app on this computer. It asks the few questions that matter, writes a path of steps with bite-sized tasks (and, when they're building something physical, a 3D model of it), and sends it to Ant, which schedules the days and reminds them. Use it whenever the user states a personal goal they want planned, scheduled, tracked or "put in Ant", even when they say only a few words or don't name Ant, including projects to build ("make a plant-watering robot"), and when they want to add steps to, re-plan or add a 3D model to a goal already in Ant, or put a page in a goal: a claude.ai artifact link ("put this artifact in Ant") or an interactive page you build for it. Don't use it to teach the subject right now, or to plan code work inside a repository.
---

# Plan a goal into Ant

Ant is a goal tracker running on the user's computer (a local web app on http://localhost:4268). A goal in
Ant is a path of **steps**, and each step holds small **tasks**. Ant spreads the tasks over the week at the
goal's weekly hours: a goal of 4 h a week gets about 34 minutes a day, and a longer task is split across
days. Every morning, afternoon and evening an ant reminds the user of the next task, in the Ant window and
on the desktop. They journal what they did, and Ant writes it up as a story.

So the plan you write is what the user meets every day. A good plan here means they open Ant and see one
small, clear, doable thing at a time.

The helper script `scripts/ant.py` (in this skill's folder) does all the talking to Ant. It needs only Python.

## 1. Look at Ant first

```
python "<this skill's folder>/scripts/ant.py" status
```

This shows whether Ant is running, the goals it already has, how many hours a week they take, and the
reminder times. Use it to avoid duplicating a goal, and to size the new one honestly: 6 h a week on top of
12 h already planned is a lot. If Ant isn't running, carry on: `add` starts it.

If the user asks to add to or re-plan a goal that exists, see its steps with `ant.py goal <goal_id>`, plan
just the new steps and use `steps` (below).

## 2. Ask what you need, once

Ask everything in one round, with up to four short questions. Use the AskUserQuestion tool if you have it
(otherwise ask in plain text) and give concrete options. Skip any question the user's message already
answers, and don't ask about things you can decide yourself: step names, resources, the icon.

1. **Starting point**: never tried / know the basics / comfortable / advanced. Describe each level in
   terms of this goal, e.g. for guitar "I know a few chords".
2. **Time per week**: about 2 / 4 / 7 / 10 hours. Ant builds the daily list from this, so it matters most.
   If they already have goals in Ant, say how much those take.
3. **Deadline**: none, or a date (offer something natural, like "by the summer" or "3 months").
4. **What done looks like**: one question specific to this goal, the one whose answer changes the plan
   the most. For guitar: strum chords to sing along / play lead and solos / fingerstyle / classical. For a
   language: travel conversation / read and write / pass an exam.

Then write the plan without asking more, unless something is truly blocking. They asked to be asked
briefly.

## 3. Write the plan

Write a JSON file in a temporary folder (your scratchpad, or the system temp folder), not in the user's
project:

```json
{
  "goal": {
    "title": "Play guitar",
    "why": "Strum and sing my favourite songs with friends",
    "kind": "field",
    "level": "new",
    "hours_per_week": 4,
    "target_date": "2027-04-30",
    "icon": "🎸",
    "trackers": [{"name": "songs", "target": 10}]
  },
  "steps": [
    {
      "title": "Get set up and tuned",
      "detail": "A playable guitar, a tuner and a comfortable posture.",
      "tasks": [
        {"title": "Tune the guitar with a tuner app", "minutes": 15},
        {"title": "Learn the names of the six strings", "minutes": 15}
      ],
      "resources": [{"kind": "video", "title": "Beginner Guitar Course", "author": "Justin Sandercoe"}]
    }
  ]
}
```

- **goal**: `title` short, in the user's words. `why` is their "what done looks like", one line. `kind`
  is `field` (a skill or subject), `course` (a class or syllabus), `project` (something to build) or
  `habit`. `level` is `new`, `beginner`, `intermediate` or `advanced`. Add `target_date` only if they gave
  one. `icon` is one emoji. Add `trackers` only when there's something natural to count (songs, km,
  pages, words), with a target if one makes sense.
- **Size it to their time.** The minutes available are hours a week × 60 × weeks until the deadline. Make
  the tasks add up to about 70 to 100% of that, leaving slack for missed days. Ant works through the plan
  at their pace, so a plan that's too short finishes early: a 10k plan would reach race day in February
  instead of April. With no deadline, plan the first 6 to 10 weeks and tell them they can plan more later
  from the goal's page in Ant.
- **Steps**: 4 to 10, in order, or up to 16 for a long plan. Each is a stage they'd recognise ("Open chords
  and clean changes"), not a vague theme. Give each a one-line `detail`.
- **Tasks**: 3 to 7 per step, up to 12 when a step is weeks of practice (repeat sessions are fine as
  separate tasks: "Run/walk 20 min (2 of 3)"). Each is one concrete action that's clearly done or not
  done, starts with a verb and fits one sitting. Make the very first task small and easy, so they can
  start today.
- **Fit tasks to a day.** Ant gives every day the same minutes (weekly hours × 60 / 7) and has no rest
  days. A task longer than that is split across days, so keep most tasks within a day's minutes: then each
  reminder names one doable thing. If the activity has a natural session length that doesn't fit (a
  40-minute run at 3 h a week is 26 minutes a day), say so and suggest the hours that would fit.
- **Make it doable and worth recording.** Most steps should include something hands-on: play it, build
  it, run it, cook it. Most should also produce something worth a photo, a recording or a note for the
  journal.
- **A 3D model, when they're building something physical.** For an electronics project, a robot, a
  machine, furniture or a structure, add `"model"` to the plan: a 3D model of the finished build, which
  Ant shows on the goal's 3D tab. Each part is clickable, there's a walk-through of how it works, and
  the build steps are linked to your plan's steps. Read `references/model.md` (in this skill's folder)
  for when it fits and the exact format. Decide this yourself; don't add a question about it. Leave it
  out for skills, courses, habits and software.
- **Resources**: only real, well-known ones whose title and author you're sure of. `kind` is `book`,
  `course`, `video`, `article`, `tool` or `other`. Add a `url` only for stable official pages you know.
  Leave resources out rather than guess.

## 4. Send it to Ant

```
python "<this skill's folder>/scripts/ant.py" add "<plan.json>"
```

The script checks the plan, makes the goal with its steps and tasks, and brings the Ant window to the
front on the new goal; the ant there announces it. It prints what Ant made: the steps and tasks, when it
expects the goal to be done at this pace, whether a deadline is realistic, the first tasks by day, and
the reminder times.

- If it says a goal with that name exists, ask whether to add these steps to it, then use `steps`.
- For an existing goal: `ant.py steps <goal_id> plan.json` adds the steps after the current ones;
  `--replace` swaps out the steps they haven't started. A plan for `steps` only needs `"steps"`.
- A goal without a model can get one later: `ant.py model <goal_id> model.json` (a model file on its own,
  where `"ant": n` is the goal's step n as `ant.py goal <goal_id>` numbers them). It replaces any model
  the goal had.
- `ant.py page <goal_id> <path>` gives a goal a page (see the end of this file).
- `ant.py open <goal_id>` shows a goal in the window.

If the report has a "model note", a part didn't come out as meant: fix the model and send it again with
`model`. If it says the 3D model wasn't saved, the goal is in; fix the model and use `model`.

If the report says the deadline is behind, fix it before you finish: trim the plan with `steps <id> ...
--replace`, or tell them how many hours a week it really needs and let them choose.

## 5. Tell them, briefly

In a few lines: the goal, its steps (one short line each), the expected finish date, what's first and
when, and the reminder times. If you sent a model, say in one line that the goal's 3D tab shows it.
Mention they can change the hours, the deadline or the reminders in Ant (edit the goal, or Settings →
Reminders), or ask you to make it lighter, harder or more hands-on.

## A page for a goal

A goal can also hold a page: a web page shown as it is on its 3D tab, the same thing as a claude.ai
artifact (an `index.html` and the files beside it). When the user gives an artifact link to put in Ant, or
asks you to make a page for a goal, read `references/page.md` (in this skill's folder): it says how to
fetch an artifact's files, the format a page has to follow, and how to send it with
`ant.py page <goal_id> <folder, .html or .zip>`. This needs no questions beyond which goal, when that isn't
clear. Afterwards, tell them in a line that it's on the goal's 3D tab.
