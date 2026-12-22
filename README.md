# promptpaint

Make images for social media by chatting with an AI.
You tell Claude what you want. promptpaint makes the image on your own computer, in the colors, fonts and logo of your brand.

**Website:** https://molidestroyer.github.io/promptpaint/

- **Offers, covers and carousels** in 4 formats: story (9:16), post (4:5), square (1:1) and cover (16:9).
- **Works with your AI app:** Claude Desktop, Claude Code, Codex, Antigravity and Cursor (MCP).
- **Elastic templates.** A title of 2 words or of 10 words fits: the size follows the length of the text.
- **Your brand first.** The first chat asks you about your business and makes your brand file. After that, every image uses it.
- **Automatic design review.** After each image, promptpaint measures cut text, contrast on the real pixels, overlaps and empty areas. The AI fixes them before you see the image.
- **A visual editor.** Every result in the chat has a link to it. Double click a text to write on it; change its font, size, weight, alignment and color; change the brand colors and fonts for one slide, the design or the whole brand (contrast stays readable); drop or paste a photo and crop it; move, scale and turn parts with smart guides; undo and redo with Ctrl+Z (press `?` for all shortcuts). The AI is told about your manual changes and keeps them.
- **Carousels.** Automatic slide numbers, a post text with hashtags, ZIP for Instagram and PDF for LinkedIn.
- **Send to your phone.** A QR code opens the images and the text on your phone (same Wi-Fi, 15 minutes). Or copy the image, or save to your cloud folder.
- **Share online, safely.** Not on the same Wi-Fi, or a client must see the designs? *Share → 🌐 Online link* (or ask the AI) makes a read-only link that works anywhere and stops by itself. [How it stays safe](#share-online).
- **Transparent logos.** No logo yet? Claude writes the prompt for an image AI (ChatGPT, Gemini…). Then promptpaint takes away the plain background and makes a white version for dark backgrounds, on your computer, with no AI model to download ([how](https://molidestroyer.github.io/promptpaint/#logo)). In the editor: *My brand → Remove background*.
- **Memory.** Say "always put the logo at the top left" once. promptpaint remembers it in the next chats.
- **Ready from the first chat.** No Claude Project to set up: the **+** menu of Claude has *Make a post*, *Brand interview*, *New campaign*, *Carousel* and *Search the gallery*, and you can attach the design guide, your brand and the gallery catalog. Nothing to upload. Advanced users can also add the optional **promptpaint skill** ([see below](#the-promptpaint-skill)).
- **Recurring campaigns.** Save the posts that you make every week as a *playbook* and start them with one click.
- **Community gallery.** [Search it](https://molidestroyer.github.io/promptpaint-gallery/) by sector, category, format or pack. Each template has a short code (`OFR-009`): say *"install OFR-009"*. Share yours with one pull request.
- **Private.** Images are made with the Chrome or Edge of your computer. Your texts and photos are not uploaded anywhere unless you share them. [How promptpaint protects you](SECURITY.md).

## Install: download, double-click, done

You need an AI app (Claude Desktop, Claude Code, Codex, Antigravity or Cursor) and Google Chrome or Microsoft Edge. Nothing else: no Node.js, no Git, no terminal.

| | |
|---|---|
| **Windows 10/11** | [promptpaint-windows.exe](https://github.com/molidestroyer/promptpaint/releases/latest/download/promptpaint-windows.exe) |
| **Mac** (Apple chip or Intel) | [promptpaint-mac.pkg](https://github.com/molidestroyer/promptpaint/releases/latest/download/promptpaint-mac.pkg) |

1. Double-click the file and click **Next** until it ends. It finds your AI apps and connects promptpaint to each one. If Claude Desktop is open, it closes it for a moment and opens it again.
2. A start guide opens (`promptpaint-start.html` in your `promptpaint` folder) with the first message and a **Copy** button. Start a new chat and write: **"Make me a post with promptpaint"**.

The installers are not signed yet. Windows: "Windows protected your PC" → **More info → Run anyway**. Mac: **System Settings → Privacy & Security → Open Anyway**. Details and what signing would cost: [installer/README.md](installer/README.md).

Update: open the newest installer again (or *Start → promptpaint → Update promptpaint*; on Mac *Applications → promptpaint → Update promptpaint*). Remove: Windows *Settings → Apps → promptpaint*; Mac *Applications → promptpaint → Uninstall promptpaint*. Your work in the `promptpaint` folder of your user folder is never touched.

**Claude Desktop extension (.mcpb):** download `promptpaint-….mcpb` from the [latest release](https://github.com/molidestroyer/promptpaint/releases/latest) and double-click it (or drag it to **Settings → Extensions**). Use it instead of the installer, not with it. On some Windows computers the double-click does nothing.

## The promptpaint skill

promptpaint brings its know-how to every new chat in two ways:

- **MCP prompts and resources** (any MCP client, nothing to do). Prompts in the **+** menu: `create-post`, `brand-interview`, `new-campaign`, `carousel`, `search-gallery` and one per playbook; titles follow the language of the computer (or `PROMPTPAINT_LANG=es|en`). Resources: `promptpaint://guide/design`, `promptpaint://guide/workflows`, `promptpaint://brand/active`, `promptpaint://gallery/catalog`.
- **A skill** in the [Agent Skills](https://claude.com/docs/skills/how-to) format: [`skill/promptpaint/`](skill/promptpaint/SKILL.md) (`SKILL.md` + `references/design-guide.md` + `references/workflows.md`). The MCP prompts and resources use the same files.

| App | How it gets the skill |
|---|---|
| Claude Code | The installer (or `install`) copies it to `~/.claude/skills/promptpaint/`. |
| Claude Desktop, claude.ai | Optional, for advanced users (promptpaint works without it): upload `promptpaint-skill.zip` once at [claude.ai/customize/skills](https://claude.ai/customize/skills): **+ → Create skill → Upload a skill** (code execution on: **Settings → Capabilities → Code execution and file creation**). The installer leaves the ZIP in your `promptpaint` folder; it is also in each [release](https://github.com/molidestroyer/promptpaint/releases/latest/download/promptpaint-skill.zip). |
| Others (Codex, Cursor, Antigravity) | They use the MCP prompts and the server instructions. |

`node bin/promptpaint.js skill` copies the skill to Claude Code and writes the ZIP; `--zip <file>` chooses where, `--zip-only` skips Claude Code. The uninstall removes the Claude Code copy (only if it is ours).

## Install from the source on Windows (developers)

You need [Node.js](https://nodejs.org) 22.12 or newer, [Git](https://git-scm.com), and Google Chrome or Microsoft Edge.

1. **Quit Claude Desktop completely.** Right-click the Claude icon near the clock and click **Quit**.
   If Claude Desktop is open during step 3, it can write its settings file again and remove the change.
2. Open **PowerShell** and run:

   ```powershell
   git clone https://github.com/molidestroyer/promptpaint.git $HOME\promptpaint-app
   cd $HOME\promptpaint-app
   npm install
   node bin\promptpaint.js install
   ```

3. Open Claude Desktop. Start a new chat. In the **+** menu → **Connectors**, you see **promptpaint**.
4. Write: **"Make me a post with promptpaint"**.

`install` finds the AI apps on the computer (Claude Desktop, Claude Code, Codex, Antigravity, Cursor) and adds promptpaint to each one.
It makes a backup of each settings file first (`<file>.<date>.bak`) and keeps all your other settings and servers.
For one app only: `install --client claude` (or `claude-code`, `codex`, `antigravity`, `cursor`). To remove it: `node bin\promptpaint.js uninstall`.

Where Claude Desktop keeps its settings on Windows (`install` finds them for you):

| Claude Desktop | Settings file |
|---|---|
| Microsoft Store app (new versions) | `%LOCALAPPDATA%\Claude-Data\claude_<id>\claude_desktop_config.json` |
| Microsoft Store app (old versions) | `%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\claude_desktop_config.json` |
| Installer from claude.ai | `%APPDATA%\Claude\claude_desktop_config.json` |

The Microsoft Store app does **not** read `%APPDATA%\Claude`. If you edit the file by hand, edit the one in `Claude-Data`.

To update later: quit the AI app, run `node bin\promptpaint.js update` (git pull + build), and open the app again.
The editor shows a banner when a new version is out. `node bin\promptpaint.js version` shows your version and the newest one.

## Install: people who use a terminal

You need [Node.js](https://nodejs.org) 22.12 or newer, and Google Chrome or Microsoft Edge.

```bash
git clone https://github.com/molidestroyer/promptpaint.git
cd promptpaint
npm install                      # also builds the TypeScript
npm test
```

Connect it to your AI as an MCP server with the command `node <folder>/bin/promptpaint.js mcp`:

```bash
node bin/promptpaint.js install            # the AI apps found: Claude Desktop, Codex (TOML), Antigravity, Cursor (with backups). Then reopen the app.
claude mcp add promptpaint -- node /full/path/to/promptpaint/bin/promptpaint.js mcp     # Claude Code
```

**Antigravity** (IDE, CLI and app) reads `~/.gemini/config/mcp_config.json` (on Windows `%USERPROFILE%\.gemini\config\mcp_config.json`); `install` writes it, and also the older `~/.gemini/antigravity/mcp_config.json` when that folder exists. Then restart Antigravity, or in the agent panel open **… › MCP Servers › Manage MCP Servers** and refresh (CLI: `/mcp`).

For other MCP clients (Cursor, VS Code, Gemini CLI, Claude Desktop by hand), add this to the MCP configuration of the client:

```json
{ "mcpServers": { "promptpaint": { "command": "node", "args": ["/full/path/to/promptpaint/bin/promptpaint.js", "mcp"] } } }
```

### Commands

```bash
node bin/promptpaint.js editor                     # open the visual editor
node bin/promptpaint.js list                       # components and their fields
node bin/promptpaint.js samples out                # one sample image of each component in the folder "out"
node bin/promptpaint.js render slide.json out.png  # one image from a slide file
node bin/promptpaint.js validate components/*/     # the component rules
node bin/promptpaint.js gallery lint ../promptpaint-gallery   # the gallery repository rules (folders, codes, taxonomy…)
node bin/promptpaint.js check components/*/        # rules + renders with a short and a long title, light and dark brand
node bin/promptpaint.js install | uninstall [--client claude|codex|antigravity|cursor]
node bin/promptpaint.js update | version
```

A `slide.json` file:

```json
{
  "component": "carousel-hook-4x5",
  "props": { "kicker": "NEW", "title": "Big price drop|on *backpacks*", "image": "photos/backpack.jpg" },
  "adjust": { "title": { "y": -40, "scale": 1.1 } }
}
```

`*word*` shows the word in the accent color. `|` starts a new line. `adjust` moves, scales, turns or hides a part.

### Settings

| Variable | Use |
|---|---|
| `PROMPTPAINT_HOME` | Folder for your brand, campaigns and images. Default: `promptpaint` in your user folder. |
| `PROMPTPAINT_CHROME` | Full path of `chrome.exe` or `msedge.exe`, if promptpaint does not find it. |
| `PROMPTPAINT_PORT` | Port of the visual editor. Default: 4747 (or a free port). |
| `PROMPTPAINT_NO_UPDATE_CHECK` | `1` = never ask GitHub for a new version. |
| `PROMPTPAINT_NO_ONLINE` | `1` = turn off "Share online" on this computer (for a company that does not allow it). |
| `PROMPTPAINT_CLOUDFLARED` | Full path of a `cloudflared` to use instead of the one promptpaint downloads. |

## Share online

*Share → 🌐 Online link* in the editor, or ask the AI ("send these to my client"). It is **off** until you turn it on.

- **What it does.** promptpaint starts a free [Cloudflare Quick Tunnel](https://try.cloudflare.com) and gives you a `https://<random words>.trycloudflare.com` link and a QR code. No Cloudflare account, no router or firewall settings. Your computer must stay on with promptpaint open.
- **The tunnel tool.** The first time, promptpaint downloads `cloudflared` (Apache 2.0, about 20-40 MB) from its [official GitHub release](https://github.com/cloudflare/cloudflared/releases) into `<PROMPTPAINT_HOME>/bin/`, and checks it against the SHA-256 that GitHub publishes. It is not in the installers because most people never need it. A `cloudflared` already installed (in the PATH, e.g. `winget install Cloudflare.cloudflared` or `brew install cloudflared`) is used first.
- **Read-only.** Through the tunnel there is only a small separate page with the shared images (download one, all as ZIP, copy the post text). The editor, its controls and your files are never behind the tunnel, so nobody can change, delete or turn anything on from outside.
- **A link that becomes a cookie.** The link carries a random invite. The first visit turns it into a session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`, `__Host-`) and removes the invite from the address bar. Each link works on at most 10 devices (you choose 1-50).
- **It stops by itself** after the time you chose (default 2 hours, at most 24), when you press *Turn off*, and when promptpaint closes. If a crash leaves `cloudflared` running, the next start stops it.
- **Leaked link?** *New link*: the old link and every device that used it stop at once; the tunnel stays.
- **Limits.** 10 wrong links per minute block that address for 5 minutes; requests and ZIP downloads per device are limited; only GET; strict security headers (CSP with a nonce, no framing, no referrer, not indexed).
- Quick Tunnels are a free Cloudflare service for testing, with no uptime promise. Do not use them for files that must stay secret: anyone with the link can look until it stops.

## Make a component

A component is a folder with two files:

- `manifest.json`: name, description, format, category, tags and fields.
- `template.html`: HTML and CSS only. Each field is `{{name}}`. Use `{{name|rich}}` for text with `*accent*` and `|`, and `{{name|list:chip}}` for a list separated by `|`.

Rules (`promptpaint validate` checks them, and the gallery uses the same checks):

- **No JavaScript.** Images are made with JavaScript off.
- Only `https:` and `data:` addresses. The page cannot open files of your computer or local servers.
- Give each part that a person can move a `data-layer-id` and a `data-layer-name`.
- Make titles elastic: `font-size: calc(110px * var(--pp-fit-title, 1))` (the engine sets `--pp-fit-<field>` from the text length). `promptpaint check` tests a 2-word and a 10-word title.
- Use the brand variables with a default: `var(--pp-accent, #ff5722)`, `--pp-primary`, `--pp-bg`, `--pp-text`, `--pp-font-heading`, `--pp-font-body`.
- Categories: `offer`, `cover`, `carousel`, `announcement`, `event`, `quote`, `real-estate`, `food`, `education`, `other`.
- No personal data: no names, phones, emails or local paths.

To share a component, ask the AI: *"share this design with the community"*. It needs the [GitHub CLI](https://cli.github.com) (`gh auth login --web`). Your token stays in `gh`. promptpaint never reads it.
The gallery is [promptpaint-gallery](https://github.com/molidestroyer/promptpaint-gallery).

## Support

promptpaint is free. If it helps you, you can buy me a coffee. If you do not, I will look like this:

<a href="https://buymeacoffee.com/molidestroyer"><img src="assets/support-sad.webp" alt="Miguel, sad, holding a box" width="160"></a>

[☕ buymeacoffee.com/molidestroyer](https://buymeacoffee.com/molidestroyer)

## License

[MIT](LICENSE)
