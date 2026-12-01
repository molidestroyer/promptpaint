# promptpaint

Make images for social media by chatting with an AI.
You tell the AI what you want. promptpaint makes the image on your own computer.

> **Status: early work.** The image engine works now. The AI connection (MCP server), the visual editor and the
> one-click installer come next. See [Roadmap](#roadmap).

## What it does

- It makes images from **components**. A component is a design made with HTML and CSS: an offer, a cover, the slides of a carousel.
- The AI fills in the texts and photos. Your **skin** (your colors, fonts and logo) is applied to every image.
- It makes the image with the Chrome or Edge that is already on your computer. Nothing goes to a server.

| Format | Size (px) | Use |
|---|---|---|
| `9:16` | 1080 × 1920 | Story, reel, status |
| `4:5` | 1080 × 1350 | Instagram post and carousel |
| `1:1` | 1080 × 1080 | Square post |
| `16:9` | 1920 × 1080 | YouTube cover, web banner |

## Start (people who use a terminal)

You need [Node.js](https://nodejs.org) 20 or newer and Google Chrome or Microsoft Edge.

```bash
git clone https://github.com/molidestroyer/promptpaint.git
cd promptpaint
npm install
npm test                                   # checks the engine and makes one image of each component
node bin/promptpaint.js list               # shows the components and their fields
node bin/promptpaint.js samples out        # makes one sample image of each component in the folder "out"
node bin/promptpaint.js render slide.json out/my-image.png
```

A `slide.json` file:

```json
{
  "component": "carousel-hook-4x5",
  "props": { "kicker": "NEW", "title": "Big price drop|on *backpacks*", "image": "photos/backpack.jpg" },
  "adjust": { "title": { "y": -40, "scale": 1.1 } }
}
```

- `*word*` shows the word in the accent color. `|` starts a new line.
- `adjust` moves, scales, turns or hides a part of the design. The names of the parts are the `data-layer-id` values of the component.
- A field that you do not give stays empty. The example text of a component never goes into your image.

If promptpaint does not find your browser, set the `PROMPTPAINT_CHROME` variable to the full path of `chrome.exe` or `msedge.exe`.

## Make a component

A component is a folder in `components/` with two files:

- `manifest.json`: the name, the description, the format, the category, the tags and the fields.
- `template.html`: HTML and CSS only. Each field is `{{name}}`. Use `{{name|rich}}` for text with `*accent*` and `|`, and `{{name|list:chip}}` for a list separated by `|`.

Rules (the tests check them):

- **No JavaScript.** The page is made with JavaScript off.
- Give each part that a person can move a `data-layer-id` and a `data-layer-name`.
- Use the skin variables: `var(--pp-accent)`, `var(--pp-primary)`, `var(--pp-bg)`, `var(--pp-text)`, `var(--pp-font-heading)`, `var(--pp-font-body)`. Always give a default value.
- The page can load only `https:` and `data:` addresses. It cannot open files on your computer or local servers.

## Roadmap

1. **Engine** (done): components, skins, formats, layers, render to PNG.
2. **MCP server**: connect Claude Desktop, Claude Code or another MCP client. A first-time interview makes your skin.
3. **Visual editor**: move and scale the parts of an image with the mouse. The AI sees your changes.
4. **Installer**: a `.mcpb` file for Claude Desktop. Double-click it, and that is all. No git and no terminal.
5. **Gallery and playbooks**: find and share components (with categories and tags), and save the campaigns that you do each week.

## Support

promptpaint is free. If it helps you, you can buy me a coffee. If you do not, I will look like this:

<a href="https://buymeacoffee.com/molidestroyer"><img src="assets/support-sad.webp" alt="Miguel, sad, holding a box" width="160"></a>

[☕ buymeacoffee.com/molidestroyer](https://buymeacoffee.com/molidestroyer)

## License

[MIT](LICENSE)
