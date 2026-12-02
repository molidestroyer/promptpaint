# promptpaint design guide

Best practices so that every image is understood in one second on a phone.

## Formats

| Format | Size | For |
|---|---|---|
| `9:16` | 1080×1920 | Story, reel, WhatsApp status, TikTok photo |
| `4:5` | 1080×1350 | Instagram post and carousel (the biggest in the feed) |
| `1:1` | 1080×1080 | Square post, LinkedIn, Facebook |
| `16:9` | 1920×1080 | YouTube cover, web banner, horizontal LinkedIn |

- In `9:16`, keep the top 180 px and the bottom 250 px free: the app buttons go there.
  The automatic review warns when something important falls there.
- If the user gives no format, use the one their brand uses most (`skin.formats`), or `4:5` for the feed.

## Hierarchy

- **One idea per image.** One main message, at most one second message and one call to action.
- **One big thing first:** the title or the photo. The rest clearly smaller.
- The eye reads from the top left to the bottom right: the hook at the top, the action at the bottom.
- Leave space. An empty area on purpose is better than five parts pressed together.

## Text

- Title: 2 to 8 words. The templates are elastic (the size follows the length), but a short title always wins.
- `*word*` shows the word in the accent color: use it on 1 or 2 key words, not on the whole title.
- `|` starts a new line: break where you breathe when you read, not in the middle of a name.
- Prices and numbers: big and alone. "€49" is better than "For only 49 euros".
- Call to action with a verb: "Book", "Write to us", "Get your appointment". Only one.
- No tiny text: if it cannot be read on a phone at arm's length, remove it.

## Color

- The components take all colors from the brand and keep readable contrast (WCAG).
- The accent is for what matters: price, key word, button. If everything is accent, nothing stands out.
- If a color looks bad, the brand is the problem: suggest changing it with `save_skin`.
  For one design only, `edit_slide` with `designTheme`; for one slide, `theme`.
- For one element, `style.color` or `style.fill` with a brand token (`accent`, `primary`, `text`) rather than a hex.

## Photos

- Real photos of the user's work before stock photos. Ask for them.
- A stock photo (https URL) only if the user agrees.
- **The logo is never the photo.** Without a photo, leave the field empty: the template has a layout without a photo.
- `photoFit: "contain"` only for cut-out products on a plain background. Scenes and people fill the box.
- No text over a face or the product. Crop the photo with `style` if needed.

## Carousels

- 2 to 10 slides, the same look on all of them (components of the same family).
- Structure: 1 hook (cover) → 2 to 4 slides with one idea each → the last one with the call to action.
- The cover promises something concrete ("5 mistakes when you sell your flat"); the last one says what to do now.
- The numbers (1/5, 2/5…) are filled automatically.
- `seamless: true` and the same `background` on every slide = one photo across the whole carousel.
- Always a `caption`: the post text + 3 to 5 hashtags.

## Review before you show

Each render comes with an automatic review. Fix it with `edit_slide` (max 2 tries), then say what is left:

- cut text or outside the canvas → shorter title or smaller size;
- low contrast on the photo → another photo, another crop or the dark/light `theme`;
- overlaps → move with `adjust` or hide the part that is not needed;
- big empty areas → bigger text or a photo;
- parts under the app buttons (9:16) → move them up or down.
