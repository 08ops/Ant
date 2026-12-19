"""A sample colony: one field with a merged and an active side project, plus a course.
A few journal entries are written up, and the field has a compiled story, so every screen has something in it."""
from datetime import date, datetime, timedelta

from . import planner
from .api import create_goal, insert_roadmap, log_commit, set_task_status


def build(db):
    now = datetime.now().replace(microsecond=0)

    def at(days_ago, hour=19, minute=0):
        return (now - timedelta(days=days_ago)).replace(hour=hour, minute=minute, second=0).isoformat()

    def future(days):
        return (date.today() + timedelta(days=days)).isoformat()

    def chambers(gid):
        return db.q("SELECT * FROM milestones WHERE goal_id=? ORDER BY position, id", (gid,))

    def tasks_of(mid):
        return db.q("SELECT * FROM tasks WHERE milestone_id=? ORDER BY position, id", (mid,))

    def done(task, days_ago, hour=19):
        set_task_status(db, task, "done", when=at(days_ago, hour))

    # ---------------------------------------------------------- Embedded Systems
    emb = create_goal(db, {
        "title": "Embedded Systems", "icon": "🔌", "kind": "field", "level": "beginner", "hours_per_week": 8,
        "why": "Design firmware and hardware for real devices",
        "target_date": future(150),
        "brief": "I have an STM32 Nucleo board, a breadboard kit and a cheap logic analyzer.",
    }, when=at(38, 18))
    insert_roadmap(db, emb, planner.EMBEDDED, when=at(38, 18))
    log_commit(db, emb, "plan", "Planned 10 steps (built-in roadmap)", when=at(38, 18, 5))
    c = chambers(emb)

    for t, d in zip(tasks_of(c[0]["id"]), (37, 35, 33, 30)):
        done(t, d)
    for t, d in zip(tasks_of(c[1]["id"]), (28, 26, 24, 22)):
        done(t, d)
    for t, d in zip(tasks_of(c[2]["id"])[:2], (18, 16)):
        done(t, d)

    res = {r["title"]: r for r in db.q("SELECT * FROM resources WHERE goal_id=?", (emb,))}
    kr = res["The C Programming Language"]
    for d, (a, b) in zip((36, 34, 32, 31), ((1, 2), (3, 4), (5, 6), (7, 8))):
        log_commit(db, emb, "read", f"Chapters {a}–{b} of “The C Programming Language”", 75,
                   milestone_id=c[0]["id"], resource_id=kr["id"], when=at(d, 21))
    db.run("UPDATE resources SET progress=8, status='done', done_at=? WHERE id=?", (at(31, 22), kr["id"]))
    log_commit(db, emb, "read", "Finished “The C Programming Language”", resource_id=kr["id"], when=at(31, 22))

    mes = res["Making Embedded Systems"]
    for d, ch in ((17, 1), (14, 2), (11, 3), (5, 4)):
        log_commit(db, emb, "read", f"Chapter {ch} of “Making Embedded Systems”", 50,
                   milestone_id=c[2]["id"], resource_id=mes["id"], when=at(d, 21))
    db.run("UPDATE resources SET progress=4, status='active' WHERE id=?", (mes["id"],))
    pe = res["Practical Electronics for Inventors"]
    db.run("UPDATE resources SET progress=5, status='active', unit='chapters' WHERE id=?", (pe["id"],))
    log_commit(db, emb, "read", "Chapters 1–5 of “Practical Electronics for Inventors” (skimmed)", 120,
               milestone_id=c[1]["id"], resource_id=pe["id"], when=at(27, 20))

    for d, msg, mins, kind in ((29, "Watched a lecture on volatile and memory-mapped registers", 40, "study"),
                               (19, "Soldering practice on a scrap board", 60, "practice"),
                               (13, "Read the STM32 reference manual GPIO chapter", 70, "study"),
                               (2, "Tried the HAL timer example, didn't understand prescalers yet", 45, "note")):
        log_commit(db, emb, kind, msg, mins, when=at(d, 20, 30))
    solder = db.val("SELECT id FROM commits WHERE goal_id=? AND message LIKE 'Soldering practice%'", (emb,))
    db.run("UPDATE commits SET message=?, raw=?, body=? WHERE id=?", (
        "First real soldering session",
        "scrap board, 20 joints. first ones blobby. tinning the tip + heating the pad first fixed it. flux helps a lot",
        "Practised on a scrap board: about twenty joints. The first few were blobs that sat on top of the pad.\n"
        "- Tinning the tip and heating the pad before adding solder fixed most of it\n"
        "- A little extra flux made the joints flow and look shiny\n"
        "By the end the joints were small cones. Ready to try a real perfboard.", solder))

    # merged side project: forked at "Electronics you need", merged into "First microcontroller"
    parent = db.one("SELECT * FROM goals WHERE id=?", (emb,))
    nl = create_goal(db, {"title": "Breadboard night-light", "kind": "project", "hours_per_week": 3,
                          "fork_milestone_id": c[1]["id"],
                          "why": "Use transistors and an LDR for real"}, parent=parent, when=at(25, 18))
    log_commit(db, emb, "branch", "Started side project “Breadboard night-light” at “Electronics you need”",
               milestone_id=c[1]["id"], when=at(25, 18))
    insert_roadmap(db, nl, [
        {"title": "Circuit", "tasks": [{"title": "LDR + transistor switching circuit", "est_min": 90},
                                       {"title": "Tune the threshold resistor", "est_min": 45}]},
        {"title": "Box it up", "tasks": [{"title": "Solder onto perfboard", "est_min": 120}]},
    ], when=at(25, 18))
    nc = chambers(nl)
    for t, d in zip(tasks_of(nc[0]["id"]), (24, 23)):
        done(t, d, 21)
    done(tasks_of(nc[1]["id"])[0], 21, 21)
    db.run("UPDATE commits SET raw=?, body=? WHERE goal_id=? AND kind='task' AND message='Solder onto perfboard'", (
        "moved it to perfboard, works in the dark, threshold a bit high so turned the pot down",
        "Moved the circuit from the breadboard to perfboard. It switches on when the room goes dark; the threshold "
        "was a little high, so I turned the trimmer down until it triggered at dusk instead of full dark.", nl))
    note = "transistor switching and soldering finally clicked"
    db.run("UPDATE goals SET status='merged', merge_milestone_id=?, merge_note=?, finished_at=? WHERE id=?",
           (c[2]["id"], note, at(20, 22), nl))
    log_commit(db, emb, "merge", f"Finished side project “Breadboard night-light”: {note}", milestone_id=c[2]["id"], when=at(20, 22))
    log_commit(db, nl, "merge", f"Finished, back to the main goal: {note}", when=at(20, 22))

    # active side project, forked at "First microcontroller: GPIO"
    i2c = create_goal(db, {"title": "I2C temperature logger", "kind": "project", "hours_per_week": 3,
                           "fork_milestone_id": c[2]["id"], "target_date": future(30),
                           "why": "Learn I2C by building something I'll actually use"},
                      parent=parent, when=at(9, 18))
    log_commit(db, emb, "branch", "Started side project “I2C temperature logger” at “First microcontroller: GPIO”",
               milestone_id=c[2]["id"], when=at(9, 18))
    insert_roadmap(db, i2c, [
        {"title": "Define", "tasks": [{"title": "Pick a sensor (TMP102 or BME280) and read its datasheet", "est_min": 60},
                                      {"title": "Decide what to log and how often", "est_min": 30}]},
        {"title": "Talk to the sensor", "tasks": [{"title": "Wire the sensor and scan the I2C bus", "est_min": 60},
                                                  {"title": "Read the chip ID register", "est_min": 90},
                                                  {"title": "Convert raw readings to °C", "est_min": 60}]},
        {"title": "Log and display", "tasks": [{"title": "Print readings over UART every second", "est_min": 60},
                                               {"title": "Track min/max in RAM", "est_min": 45},
                                               {"title": "Plot the log on your PC", "est_min": 90}]},
        {"title": "Write-up", "tasks": [{"title": "Write up what you learned about I2C", "est_min": 60}]},
    ], when=at(9, 18))
    ic = chambers(i2c)
    for t, d in zip(tasks_of(ic[0]["id"]), (8, 8)):
        done(t, d, 20)
    for t, d in zip(tasks_of(ic[1]["id"])[:2], (6, 3)):
        done(t, d, 20)
    log_commit(db, i2c, "build", "Bus scan finds the sensor at 0x48", 40, milestone_id=ic[1]["id"], when=at(6, 21),
               raw="scan found nothing at first. no pull ups!! added 4.7k to 3.3V, now 0x48 shows up. ADD0 tied to GND",
               body="The first bus scan found nothing. The cause: no pull-up resistors on SDA and SCL. I added 4.7 kΩ "
                    "pull-ups to 3.3 V and the next scan found the TMP102 at 0x48, which matches ADD0 tied to ground.\n"
                    "- I2C lines are open-drain, so the pull-ups aren't optional\n"
                    "- Next: read the chip ID register to be sure it's really talking")
    log_commit(db, i2c, "study", "Read about I2C clock stretching and repeated starts", 35, when=at(1, 20))

    db.run("UPDATE goals SET story=?, story_at=? WHERE id=?", ("""# From zero to talking I2C

I set out to understand how firmware and hardware fit together on real devices, starting almost from zero with an \
STM32 Nucleo board, a breadboard kit and a cheap logic analyzer. The C and electronics basics are done, and I'm now on \
my first microcontroller work, with an I2C temperature logger on the side.

## C, faster than expected

I worked through **The C Programming Language** a few chapters at a time and finished it sooner than I planned. \
Alongside it I watched a lecture on `volatile` and memory-mapped registers, which made the later GPIO work much less mysterious.

## Electronics, and a night-light on the side

I skimmed the first five chapters of *Practical Electronics for Inventors*, but it only clicked once I built something. \
I started a side project, a breadboard night-light: an LDR and a transistor that switch an LED on when the room gets dark.

My first real soldering session was messy. About twenty joints on a scrap board, and the first few were blobs sitting on the pad.

- Tinning the tip and heating the pad before adding solder fixed most of it
- A little extra flux made the joints flow and look shiny

After that I moved the night-light onto perfboard. It switched on at full dark at first, so I turned the trimmer down \
until it triggered at dusk. Transistor switching and soldering finally made sense.

## First microcontroller work

I read the GPIO chapter of the STM32 reference manual and tried the HAL timer example. I don't understand prescalers yet; \
that's the next thing to sort out.

## The I2C temperature logger

The first bus scan found nothing. The cause was simple once I saw it: no pull-up resistors on SDA and SCL. With 4.7 kΩ \
pull-ups to 3.3 V the next scan found the TMP102 at **0x48**, which matches ADD0 tied to ground. Reading the chip ID \
register confirmed it really is talking.

## What I learned

- I2C lines are open-drain, so the pull-ups aren't optional
- Heat the pad, not the solder; flux does a lot of the work
- Building a small side project taught me more electronics than reading did

## What's next

Converting raw sensor readings to °C, then logging them over UART, and getting timers and prescalers straight on the main path.""",
        at(0, 9), emb))

    # ---------------------------------------------------------- a university course
    ss = create_goal(db, {
        "title": "Signals & Systems (EE 302)", "icon": "📡", "kind": "course", "hours_per_week": 5,
        "trackers": [{"name": "practice problems", "target": 120}],
        "target_date": future(56), "why": "Pass the course well and actually understand Fourier",
        "brief": "Signals and systems basics\nLinear time-invariant systems and convolution\nFourier series\n"
                 "Fourier transform\nLaplace transform\nSampling\nZ-transform",
    }, when=at(21, 9))
    insert_roadmap(db, ss, planner._course("Signals & Systems", db.val("SELECT brief FROM goals WHERE id=?", (ss,))),
                   when=at(21, 9))
    log_commit(db, ss, "plan", "Planned 10 steps (built-in roadmap)", when=at(21, 9, 5))
    sc = chambers(ss)
    for t, d in zip(tasks_of(sc[0]["id"]), (20, 18, 15)):
        done(t, d, 10)
    done(tasks_of(sc[1]["id"])[0], 12, 10)
    done(tasks_of(sc[1]["id"])[1], 0, 9)
    rid = db.run("INSERT INTO resources (goal_id, milestone_id, kind, title, author, unit, total, progress, status, created_at)"
                 " VALUES (?,?,?,?,?,?,?,?,?,?)",
                 (ss, None, "book", "Signals and Systems", "Alan V. Oppenheim & Alan S. Willsky",
                  "chapters", 10, 2, "active", at(21, 9)))
    log_commit(db, ss, "read", "Chapters 1–2 of “Signals and Systems”", 110, resource_id=rid, when=at(14, 11))
    log_commit(db, ss, "practice", "Tutorial sheet 2: convolution by hand", 60, milestone_id=sc[1]["id"], when=at(7, 15),
               amounts={"practice problems": 14})
