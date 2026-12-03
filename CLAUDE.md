# promptpaint

MCP server + local visual editor + image engine: HTML/CSS components → PNG with the Chrome or Edge of the computer.
Public repository. TypeScript (strict, `noUncheckedIndexedAccess`), Node.js 20+, ESM. Runtime packages: `puppeteer-core`, `@modelcontextprotocol/sdk`, `zod`.

## Commands

```bash
npm install                 # installs and builds (prepare = tsc) to dist/
npm run typecheck
npm test                    # tsc + node --test dist/test/*.test.js: engine, MCP via in-memory client, editor server, gallery (~15 s, real renders)
npm run scan                # secrets and personal data in the files that git tracks; must give 0 findings
npm run pack:mcpb           # release/promptpaint-<version>.mcpb (Claude Desktop installer)
node dist/scripts/build-installer.js --platform win|mac   # installer folder with its own Node.js (then Inno Setup / installer/macos/build-pkg.sh)
node bin/promptpaint.js setup [--close-apps] | install|uninstall [--client claude|claude-code|codex|antigravity|cursor|all] | skill [--zip <file>] [--zip-only] | update | version | mcp | editor | list | samples <dir> | render <slide.json> <out.png> | validate <dirs> | check <dirs> | index <dir> <rawBase> <out>
```

Release: same version in `package.json` and `manifest.json`, then push tag `v<version>`. `.github/workflows/release.yml` tests, packs and publishes the `.mcpb`, then `installers.yml` adds `promptpaint-windows.exe` and `promptpaint-mac.pkg` (fixed names: the landing links `releases/latest/download/<name>`).

## Structure

- `src/engine/`: pure engine. `browser.ts` (one shared browser), `components.ts` (templates), `compose.ts` (slide → HTML), `render.ts` (PNG, thumbnail, `inspectLayers`), `validate.ts` (component rules + leak rules, shared with the scanner and the gallery CI). `index.ts` is the only public API.
- `src/store.ts`: user data as plain files in `PROMPTPAINT_HOME` (default `~/promptpaint`): config, skins (`skin.json`, `BRAND.md`, `LEARNINGS.md`, `playbooks/`), user components, campaigns (`campaign.json`, `renders/`, `summary.md`).
- `src/designs.ts`: save/render designs, `patchSlide` (merge `adjust` per layer, `style` per field and key; `props`, slide `theme`; source `editor` sets `manualEditAt` and writes each change in words to `pendingManual`), `setDesignTheme`, `restoreDesign` (editor undo/redo), `makeVariant` (same category, other format; moves dropped), layers. `renderDesign` stores the automatic review per slide in `design.review` (the editor marks those parts). A layer with `adjust.locked` cannot be moved by the AI.
- `src/mcp/server.ts`: MCP tools (`make_variant` = same design in another format, `edit_slide` with `style`/`theme`/`designTheme`/`texts`) + one `playbook-<id>` prompt per playbook. `AGENTS.md` is sent as the server `instructions`.
- `src/mcp/knowledge.ts`: prompts `create-post`, `brand-interview`, `new-campaign`, `carousel`, `search-gallery` (titles ES/EN by `PROMPTPAINT_LANG` or the system locale; each carries its part of the guide) and resources `promptpaint://guide/design|workflows`, `promptpaint://brand/active`, `promptpaint://gallery/catalog`.
- `skill/promptpaint/`: the Agent Skill: `SKILL.md` + `references/design-guide.md` + `references/workflows.md`. ONE source: the MCP prompts/resources read these files. `src/skill.ts`: copy to `~/.claude/skills/promptpaint` (only replaces a folder whose SKILL.md says `name: promptpaint`), `promptpaint-skill.zip` for Claude Desktop / claude.ai upload (the ZIP holds the `promptpaint/` folder, not a root SKILL.md). `setup` installs both (never fails because of the skill); `uninstall` removes the Claude Code copy; the release attaches the ZIP. `src/welcome.ts`: `promptpaint-start.html` (start guide, ES/EN, no network) written by `setup` and opened at the end of the installers (Windows: checkbox on the last page; Mac: default button of the final window): 2 big numbered steps (new chat; first message with a Copy button), then a cookbook of ready prompts from `web/client/ideas.ts`. The skill upload is NOT a step (promptpaint works without it; `AGENTS.md` Rule 11 has the design basics): it is an optional "advanced" tab on the landing. Skills over MCP (spec extension `io.modelcontextprotocol/skills`, protocol 2026-07-28, SDK v2) is not used yet: not documented for local servers in Claude Desktop.
- `src/web/`: editor. `server.ts` (node:http on 127.0.0.1), `editor.html`, `client/` (browser ES modules compiled by tsc: `editor.ts` + pure `history.ts` undo, `snap.ts` guides, `rich.ts` edited HTML → field value, `ideas.ts` ready prompts (the start guide cookbook and the editor "💡 Ideas", which name the open campaign and design; one source, EN/ES), `labels.ts` names of parts/fields (never a technical key) and version names, tested in Node). The server serves only `/src/web/client/*.js` and `/src/engine/{style,theme}.js` from `dist/`.
- **Brand kit** (`store.ts`: `brandKit`, `setBrandLogo`, `addBrandAsset`, `editBrandAsset`): `skin.logoLight` (white logo; the default `brandLogo` uses it when the brand background is dark) and `skin.assets` (picture library in `skins/<s>/assets/`). Any image field, background or extra picture can say `brand:<id>` (`brand:logo`, `brand:logo-light`); `compose.resolveBrandRef` turns it into the file, so designs follow the brand. `get_state` lists them as `brandPictures`. `saveSkin` keeps both.
- **Formats without a dead end:** `makeVariant(mode)`: `template` (same category in that format), `adapt` (the same component on the new canvas: `compose.adaptBox` lays it out on a bigger page with the new shape and scales the body down, `<html data-pp-scale>` for the editor drag speed), `auto` (MCP `make_variant`: template, else adapt). The editor also offers a ready prompt for the AI.
- **Adding in the editor:** a rail next to the slide (+ Text, + Image, + Logo). A photo dropped on a photo of the slide replaces it, anywhere else it becomes an extra picture at that spot (pasted: the chosen photo, else a new picture). The filmstrip always shows, with "+ Slide" (`designs.addSlide`: same layout with the template sample texts, a copy, or a gallery template of the same format) and 🗑 (`removeSlide`); both tell the AI to read the design again.
- **Icons** (`src/engine/icons.ts`): the Lucide set (ISC) in `assets/icons/lucide.json` + `LICENSE-lucide.txt`, built by `scripts/build-icons.ts` from a `lucide-static` folder (only path/circle/rect/line/poly*/ellipse elements get in). Any image value can say `icon:<name>[:<color>]` (brand token or hex, default `accent`): `compose.resolveImageRef` turns it into an SVG data URI in the design colors. `searchIcons` (English + a Spanish word list), MCP `find_icons`, editor "★ Icon" (`/api/icons`) and an icon card (color, another icon). The Ideas name the version label, the slide and the chosen part (`ideasTarget`).
- `src/library.ts`: the editor side bar. Campaign name + `description`, duplicate (photo paths rewritten to the copy), archive (automatic summary + `config.archivedInEditor`: the next `get_state` asks the AI to close it properly and `remember` rules), bin (`trashedAt`; delete for good only from the bin, emptied after 30 days when the editor starts). Versions: `copyDesign` ("Save version": `copyOf`, `origin: manual`), `label`, `archived`, bin per design. `origin` of a design: ai / manual / variant / gallery.
- `src/engine/style.ts`: pure CSS builders shared by the engine and the editor: `adjustCss`, `fieldStyleCss` (per-field font/size/weight/align/color/fill/photo crop; colors = hex or brand token), `mergeTheme` (skin + design `theme` + slide `theme`), `annotateFields` (marks `data-pp-field` / `data-pp-rich` / `data-pp-kind="image"` on the element that shows one field), `cleanFieldStyle` / `cleanTheme`.
- `src/gallery.ts`: search the gallery index, install, `templateFromSlide`, `shareComponent` (gh fork + branch + PR).
- **Gallery in the editor:** `/api/gallery` (cached index, categories, sectors, `installed`), `/api/gallery-apply` (`designs.applyTemplate`: fields move by meaning with `mapFields`, never a photo into a text; a NEW version with `origin: gallery`), `/api/template-preview` (the sanitized template on the default skin), `/api/publish` (`gallery.sanitizedSlide`/`shareableStyle`: keeps layout and brand-token colors, never the user's texts, photos or hex colors; `share` opens the gallery PR).
- `src/paths.ts`: package root found from the file (works from `src/` and `dist/`).
- `scripts/`: `scan-secrets.ts`, `pack-mcpb.ts`, `stage-app.ts` (program files + production packages, shared), `build-installer.ts` (stage + Node.js from nodejs.org, SHA-256 checked, universal binary on macOS). `manifest.json` = MCPB manifest.
- `installer/`: one-click installers, see `installer/README.md` (Inno Setup `.iss` for Windows, per user, no admin; `.pkg` + postinstall + `.command` files for macOS; signing costs). `src/setup.ts` = `promptpaint setup`: close Claude Desktop (Windows: only the desktop `claude.exe`, by path, never Claude Code), install to detected apps, check the browser, reopen, short localized result. `installer.json` in the package root = installer copy (`update` downloads the newest installer).
- `src/check.ts`: `promptpaint check` = rules + renders with a 2-word and a 10-word title on a light and a dark brand; layout problems fail. Gallery pull requests run it.
- `src/exporter.ts`: own ZIP writer (deflate + CRC-32), PDF via Chromium print (one page per slide), cloud folder copy.
- `src/web/share.ts`: QR "send to my phone": a SEPARATE server on the LAN address serves only `/m/<16-byte token>/…` for 15 min; the editor API stays on 127.0.0.1.
- `src/update.ts`: daily GitHub release check (2 s timeout, cached in config), `update` = git pull + npm install for a git clone, or download + open the newest installer for an installer copy.
- `docs/`: landing page (EN/ES), published by `.github/workflows/pages.yml` to https://molidestroyer.github.io/promptpaint/. Images in `docs/img/`.
- `src/engine/theme.ts`: skin → full `--pp-*` variable set with WCAG contrast guarantees (text, muted, on-accent, accent-text, soft tint, surface, shadows, light/dark). Components use only these variables, never fallbacks or `!important` patches.
- `src/engine/review.ts` + `png.ts`: automatic design review after each render (cut text, outside canvas, 9:16 app-UI zones top 180 / bottom 250 px, overlaps, tiny text, empty bands, contrast on the real pixels with all text hidden). `data-layer-bleed` = part leaves the edge on purpose; `data-layer-decor` = decorative text, no text checks.
- `src/install.ts`: client adapters (Claude Desktop JSON, Antigravity `~/.gemini/antigravity/mcp_config.json`, Codex TOML `~/.codex/config.toml` table `[mcp_servers.promptpaint]` rewritten textually, Cursor `~/.cursor/mcp.json`, Claude Code `~/.claude.json` top-level `mcpServers`, detected only when the file exists). `install` = detected apps (config folder exists); `install-claude` = alias. Claude Desktop: writes `mcpServers.promptpaint` into every `claude_desktop_config.json` that exists (backup first, other keys kept, absolute `process.execPath`). Windows: the new Microsoft Store app reads `%LOCALAPPDATA%Claude-Dataaude_<id>`, NOT `%APPDATA%Claude`; older Store builds read `PackagesClaude_<id>ocalcacheroamingclaude`. run it with claude desktop closed (a running app can write the file again). plan b when the `.mcpb` double-click does nothing (no `.mcpb` file association on windows).

## Rules

- **English is the main language of the app**; the UI is multilingual. Editor words live in `src/web/client/i18n.ts` (`TEXT.en` is the default and the fallback, `TEXT.es` a translation; `pickLang`: saved choice, then the browser languages, else English; a selector in the side bar). `test/i18n.test.ts` fails when a key or a `{placeholder}` is missing in any language, or when the editor uses a key that does not exist. Server and MCP texts are English.

- **Components have no JavaScript.** Render pages run with JavaScript off and load only `https:` and `data:`. `validateComponent` refuses scripts, event attributes, other URL schemes, unknown fields and personal data.
- **No raw HTML field.** Every value is escaped; `rich` and `list` add only `<em>`, `<br>`, `<span>`. A missing field is empty, never the manifest example.
- Values that go into CSS are cleaned so that they cannot close a rule or the `<style>` tag. Layer ids: `^[A-Za-z][\w-]{0,63}$`.
- **Editor safety:** 127.0.0.1 only, Host header check (DNS rebinding), random token on every `/api` call, `frame-ancestors 'none'`, slide preview with CSP `sandbox allow-same-origin` and NEVER `allow-scripts` (the editor page reaches into the preview to measure parts, draw changes live and edit text in place; the preview itself runs no code). Photo uploads: real PNG/JPEG/WebP/GIF by their first bytes, max 20 MB, saved in `campaigns/<c>/uploads/`.
- **Editor speed:** the editor never calls the headless browser while you edit. The preview (`?live=1`) leaves out moves, field styles and design/slide theme; the editor draws them with the same `style.ts`/`theme.ts` code, then saves with `/api/patch`. Only "Export PNG" renders (then downloads: one PNG, or a ZIP for a carousel); `design.png` keeps a fingerprint per slide, so the editor shows when the PNG is out of date (`staleSlides`). The in-app browser of Claude Desktop blocks the preview iframe (ERR_BLOCKED_BY_CLIENT); check the editor in real Chrome.
- **The onboarding gate is in the server**, not only in `AGENTS.md`: `create_campaign`, `render_design` and `edit_slide` fail until `save_skin`.
- Tool results: short text, paths and at most 4 JPEG thumbnails (384 px). Never a full PNG or a big HTML.
- A closed campaign cannot get new designs; a new campaign references it (`references`), and gets its `summary.md`.
- Unset MCPB `user_config` values arrive as the text `${user_config.x}`: `envValue()` and `findBrowser()` ignore them.
- The MCP server writes nothing to stdout (it is the protocol channel).
- Wait for `load` + `document.fonts.ready`, not `networkidle0` (0.6 s instead of 2.4 s per image).
- **One page at a time** (`withPage` queue): headless Chromium can hang forever on a screenshot of a page that is not in front, and the editor and the AI render at the same time. Never render slides in parallel.
- Elastic text: `fitCss` sets `--pp-fit-<field>` = clamp(0.62, sqrt(22 / length), 1.4); titles use `calc(Npx * var(--pp-fit-title, 1))`.
- Carousels: `composeSlide` gets `position {index,total,seamless}`; `index`/`total` fields are filled automatically. `edit_slide` renders only that slide.
- Manual edits of the editor go to `design.pendingManual`; `takeManualEdits` tells them once (MANUAL EDITS block) at the top of the next tool result for that campaign.
- Chromium sandbox stays on. `PROMPTPAINT_NO_SANDBOX=1` only in CI or a Linux container that runs as root.
- **English first.** English is the main language of promptpaint: code, docs, the skill, the MCP instructions, prompts and resources (the AI answers in the user's language), installer defaults. Every UI that a person sees is multilingual with English as the default and Spanish as a translation (start guide, installers, prompt titles, landing).
- No secrets, emails, personal folder paths or client data in the repository. Tests that need such strings build them from parts.
- Support reminder: after 20 renders, at most once in 30 days (editor banner, or one line in a tool result).

## Gallery

Repository `molidestroyer/promptpaint-gallery`, layout `components/<category>/<id>/` (manifest.json, template.html, thumb.jpg),
`taxonomy.json` (categories with their 3-letter code prefix = `CATEGORY_CODES`, sectors, allowed tags, `retiredCodes`),
`collections/<pack>.json` (name, description, codes), `schema/manifest.schema.json`.
Every template has a stable **code** (`OFR-009`): prefix of the category + next free number (`nextCode`, retired codes never reused).
Gallery manifests also need `schemaVersion`, `author` (GitHub login), `version` (semver), `license: MIT`, `sectors`; ids end with the format (`-4x5`).
`src/gallery-repo.ts`: `lintGalleryRepo` (deterministic, used by CI and before `share_component` opens a PR), `buildGalleryIndex`.
CLI: `promptpaint gallery lint <root> [--changed dirs]`, `gallery index <root> <rawBase> <out>`, `gallery next-code <root> <category>`.
Gallery CI: a PR changes only `components/` OR only `taxonomy.json`/`collections/`; lint; `check` renders only the changed folders. Labels per category (actions/labeler). CODEOWNERS = maintainer.
Index (`index.json`, schemaVersion 2) on Pages `https://molidestroyer.github.io/promptpaint-gallery/` with components (code, path, sectors, version…), collections and taxonomy. File URLs pinned to the commit SHA; `installComponent` accepts only raw URLs of that repository and resolves a code or an id (`resolveRef`).

## Origin

The engine comes from the Image Studio of the private `jsontovideo` repository, reviewed and rewritten: shared browser, `data-layer-id` instead of CSS-selector nudges, script-free components, blocked local requests, no hidden AI call (the connected client plans through MCP tools).
