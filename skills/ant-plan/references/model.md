# The 3D model

Ant draws a 3D model of a project on the goal's **3D** tab. Every part is clickable and shows its name
and what it does. **How it works** walks through the model stop by stop. **Build** adds the parts in
order, and each build step links to the step of the plan it belongs to. So the model shows the user
what they are making and how it fits together, next to the tasks that make it.

(These rules match the prompt Ant itself gives Claude, `sceneRules` in `web/app.js`.)

## When to make one

Make one when the goal is to **build a physical thing whose parts and layout matter**. Examples:
- electronics: an Arduino or ESP32 project, a robot, a drone, a weather station
- a machine or a vehicle
- furniture
- a structure: a birdhouse, a shed, a greenhouse
- a model or a prop

Leave it out for skills, subjects, courses, habits, fitness, software and writing: there, a model is
noise. If you're unsure, leave it out; the user can add one later from the goal's 3D tab. Decide this
yourself, don't ask.

Model the finished build that the plan leads to, using the parts the tasks mention. Choose the parts a
beginner would really use (an ESP32 DevKit, an SG90 servo, 18 mm plywood), so the model and the tasks
agree.

## Where it goes

Put it in plan.json as `"model"`, next to `"goal"` and `"steps"`. In its build steps, `"ant": n` is step
n of this plan (1 for the first). `ant.py` handles goals that already have steps, so the numbers are
always this plan's own.

## How to build the model

- Model the finished project as it really looks, with real sizes in millimetres and real names
  (ESP32 DevKit, 220 Ω resistor, 18 mm plywood). Leave out screws and tiny details unless they matter.
- x runs to the right, y up, z toward the viewer; the ground is y = 0.
- `"size"` is [width (x), height (y), depth (z)]. Round shapes take [diameter, height]. A wheel takes
  [diameter, width], with its axle along x.
- `"at"` is the centre of the part. `"on": "<id>"` rests it on top of that part: its y is then worked out
  for you, and x and z still place it.
- `"rot"` turns a part in degrees around x, y and z. [0, 0, 90] lays a cylinder on its side; [10, 0, 0]
  tips its front edge down, as on a roof.
- Rest things on each other with `"on"` wherever you can. A part without `"on"` needs its real height
  above the ground, counting everything under it.
- Connect electrical parts with wires: `{"shape": "wire", "from": "esp:GPIO4", "to": "relay:IN",
  "flow": "signal"}`. Ant routes them; the text after ":" names the pin. Give `"path": [[x, y, z], ...]`
  only when the route matters, and always for rods.
- `"flow"` sends pulses along a wire or rod: power, ground, data, signal, fluid, air or heat. `"spin"`
  turns motors, wheels and propellers (revolutions per minute).
- `"about"`: one or two plain sentences on what the part does or what to watch out for.
- `"steps"`: the order to build it in, each adding parts by id. Every part belongs to one step. `"ant"`
  is the number of the plan step it belongs to.
- `"how"`: 3 to 6 short stops that explain how it works, each with the parts it is about in `"focus"`.
  Follow the power and the signals; for a physical build, follow the loads, joints and moving parts.

Shapes:
- Any build: box, plate, case (an open-top box; `"wall"` sets its thickness), cylinder, tube (hollow),
  sphere, cone, wedge (a roof or ramp), ring, rod (straight pieces through `"path"`, `"size"`:
  [diameter]).
- Electronics: board (any PCB or module), chip, led, resistor, capacitor, button, screen, battery,
  breadboard, motor, wire (`"size"`: [diameter]).
- Moving parts: wheel, propeller (`"blades"`: 2 to 6).

Each part may also have:
- `"color"`: #hex or a name
- `"material"`: metal, wood, plastic, glass or rubber
- `"opacity"`: 0.1 to 1, for see-through cases
- `"label"`: a short tag
- `"glow": true`: a lit LED or screen

Keep it between 10 and 150 parts. Give every part a unique `"id"` and a `"name"`. It must be plain JSON:
no comments and no trailing commas.

## Example

This one is for a different project:

```json
{
  "title": "Night light",
  "summary": "A light sensor tells an Arduino when the room is dark, and it turns on an LED.",
  "parts": [
    {"id": "base", "name": "Base", "shape": "plate", "size": [120, 4, 80], "at": [0, 2, 0], "color": "#d4b48a", "material": "wood"},
    {"id": "uno", "name": "Arduino Uno", "shape": "board", "size": [69, 1.6, 53], "at": [-20, 0, 0], "on": "base", "color": "#1f5f9e", "about": "Reads the sensor and switches the LED."},
    {"id": "ldr", "name": "Light sensor (LDR)", "shape": "cylinder", "size": [5, 2, 5], "at": [40, 0, -20], "on": "base", "color": "#c0392b", "about": "Its resistance rises in the dark."},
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
