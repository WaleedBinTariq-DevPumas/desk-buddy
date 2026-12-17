// The prompt people give ChatGPT, Gemini or any image AI, together with a
// photo. Its layout (one action per row, in ANIMS order, plain background)
// is what the slicer expects; other layouts work too, with a little sorting.

export const AI_PROMPT = `Using the attached photo, draw a sprite sheet of this exact character for a desktop pet app.

Layout: 8 rows, one action per row, in this order:
1. Idle (4 frames): resting calmly, blinking, looking around
2. Walk (6 frames): a full walk cycle, side view, facing right
3. Sit (4 frames): sitting, breathing gently
4. Sleep (4 frames): curled up asleep, eyes closed
5. Jump (4 frames): crouch, take-off, mid-air, landing, facing right
6. Fall (4 frames): falling through the air, legs spread out
7. Carried (4 frames): dangling as if picked up, legs hanging, swaying
8. Happy (4 frames): delighted, eyes squeezed shut, paws up

Rules:
- Keep the character identical in every frame: same colours, markings, proportions and art style.
- Draw it at the same scale in every frame, with each row's frames standing on one ground line.
- Leave clear empty space between all frames and rows. Nothing may touch or overlap.
- Use one flat, solid background colour that does not appear in the character (bright green, or magenta if the character is green). No gradient, floor or shadows.
- No text, labels, numbers, borders, grid lines, props or effects (no Zzz, hearts or motion lines).
- Show the full body in every frame. Portrait image.
- If it is an object or a plant, give it tiny legs and a cute face so it can walk, but keep it recognisable.`;
