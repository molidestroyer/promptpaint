# promptpaint

Image engine for social media pieces: HTML/CSS components → PNG with the Chrome or Edge of the computer.
Public repository. Node.js 20+ (ESM, plain JavaScript). Only dependency: `puppeteer-core`.

## Commands

```bash
npm test                                   # node --test: engine rules + one real render of each component (about 15 s)
npm run scan                               # secrets and personal data in the files that git tracks; must give 0 findings
node bin/promptpaint.js list | samples <dir> | render <slide.json> <out.png> [--skin <dir>]
```

## Structure

- `src/engine/browser.js`: one shared browser for all renders, found on the computer (`PROMPTPAINT_CHROME` to change it). One retry when Chromium stops ("Target closed").
- `src/engine/components.js`: reads `components/<id>/{manifest.json,template.html}` and fills `{{field}}`, `{{field|rich}}`, `{{field|list:class}}`.
- `src/engine/compose.js`: slide → full HTML: format size, skin CSS variables (`--pp-*`), `adjust` (by `data-layer-id`), extra `images`, background. Pure, no browser.
- `src/engine/render.js`: `renderSlide` (PNG, optional JPEG thumbnail for the AI) and `inspectLayers` (boxes of each `data-layer-id`).
- `src/engine/index.js`: the only public API. The MCP server and the editor import only this file.
- `skins/_default/`: `skin.json` (colors, fonts, logo) is the template for the first-time interview. User skins in `skins/<name>/` are ignored by git.
- `workspace/`: campaigns and renders of the user. Ignored by git.

## Rules

- **Components have no JavaScript.** The render page runs with JavaScript off and can load only `https:` and `data:`. A test fails on `<script` or `on…=` in a template. Reason: components come from other people.
- **No raw HTML field.** Every value is escaped. `rich` and `list` escape first and then add only `<em>`, `<br>` and `<span>`.
- **A missing field is empty, never the manifest example.** Reason: an example price must not go into a real post.
- Values that go into CSS (`skin`, `adjust`, `background`, `css`) are cleaned so that they cannot close a rule or the `<style>` tag. Layer ids must match `^[A-Za-z][\w-]{0,63}$`.
- Local images become `data:` URIs (only image extensions). Other URL schemes stay as they are, and the page blocks them.
- Chromium sandbox stays on. `PROMPTPAINT_NO_SANDBOX=1` only in CI or in a Linux container that runs as root.
- No secrets, emails, personal folder paths or client data in the repository. `npm run scan` and CI check this.
- Wait for `load` and then `document.fonts.ready`, not `networkidle0`: about 0.6 s instead of 2.4 s for each image.

## Origin

The engine comes from the Image Studio of the private `jsontovideo` repository, with these changes: shared browser,
`data-layer-id` instead of CSS-selector nudges, script-free components, blocked local requests, and no hidden AI call
(the connected AI client does the planning through MCP tools).
