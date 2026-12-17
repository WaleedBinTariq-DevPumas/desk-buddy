# Buddy sprite sheets

Every buddy is a folder in `~/Library/Application Support/app.deskbuddy/pets/`:

```text
my-buddy/
  pet.png       the buddy's image (used as a thumbnail and fallback)
  sprites.png   all animation frames in one grid (optional)
  pet.json      name, personality, and the sprite layout
```

The Studio makes `sprites.png` from a sprite sheet drawn by an image AI (the
**From an AI sprite sheet** tab). Buddies made from a plain photo have none and
are animated in code. You can also write these files by hand, for example to use
pixel art.

## `sprites.png`

Frames of equal size, laid out left to right, top to bottom, `columns` per row.
Transparent background.

## `pet.json` → `sprite`

```json
{
  "name": "Pickle",
  "size": 90,
  "energy": 0.45,
  "sleepiness": 0.55,
  "speed": 65,
  "facing": 1,
  "sprite": {
    "version": 1,
    "frameWidth": 128,
    "frameHeight": 128,
    "columns": 8,
    "anchorX": 64,
    "anchorY": 120,
    "bodyWidth": 100,
    "bodyHeight": 96,
    "animations": {
      "idle":  { "frames": [0, 1, 2, 3], "fps": 5,  "loop": true },
      "walk":  { "frames": [8, 9, 10, 11, 12, 13, 14, 15], "fps": 10, "loop": true },
      "sit":   { "frames": [16, 17], "fps": 3, "loop": true },
      "sleep": { "frames": [18, 19, 20], "fps": 2, "loop": true },
      "jump":  { "frames": [24, 25], "fps": 1, "loop": false },
      "fall":  { "frames": [26, 27], "fps": 6, "loop": true },
      "drag":  { "frames": [28, 29, 30, 31], "fps": 8, "loop": true },
      "happy": { "frames": [32, 33, 34, 35], "fps": 5, "loop": true }
    }
  }
}
```

| Field | Meaning |
|-------|---------|
| `frameWidth`, `frameHeight` | Size of one frame in px |
| `columns` | Frames per row |
| `anchorX`, `anchorY` | Where the buddy's feet are inside a frame (px). This point sits on the floor. |
| `bodyWidth`, `bodyHeight` | Size of the buddy itself inside a frame. `size` in pet.json scales `bodyHeight` to that many screen pixels. |
| `facing` | `1` if the frames face right, `-1` if they face left |
| `animations` | Frame indices (counting from 0) for each action |

### Animations

| Name | When it plays |
|------|---------------|
| `idle` | Standing around |
| `walk` | Walking (faster buddies play it faster) |
| `sit` | Sitting down |
| `sleep` | Napping |
| `jump` | Frame 0: crouching before a jump. Frame 1: going up. |
| `fall` | Falling down |
| `drag` | Being carried by the mouse |
| `happy` | For a couple of seconds after being petted |

Missing animations fall back to `idle`. Squash-and-stretch on landing is added on top of your frames.

### Playback

- Each frame blends into the next, so a few whole poses still move smoothly.
- `idle` and `sit` hold their first frame and only now and then show one of the others (a blink, a look around).
- `walk` steps with the distance walked, one full cycle per stride of about a body length, so feet don't slide.
- `fps` is capped at a calm default for each action (for example 5 for `walk`, 3 for `happy`).
