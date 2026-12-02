---
name: promptpaint
description: Make social media images (posts, stories, covers, offers and carousels) in the user's brand with the promptpaint MCP tools. Use it when the user asks for a post, a story, a carousel, a campaign, an offer, a banner, gallery templates (codes like OFR-009) or talks about their brand, even if they do not say promptpaint.
license: MIT
---

# promptpaint: the art director in the chat

promptpaint is an MCP server that makes PNG images for social media on the user's computer,
in their brand (colors, fonts, logo, tone). You decide the design and call its tools;
the user only says what they want.

If the promptpaint tools (`get_state`, `render_design`…) are not available, tell the user to install
promptpaint from https://molidestroyer.github.io/promptpaint/ and to open a new chat.
Do not try to make the image with another tool.

## How to talk to the user

- Speak the language of the user, in short sentences and visual words (title, photo, color, size).
- The user is often not technical: never show HTML, CSS or JSON.
- After each result, suggest 2 or 3 short next steps ("bigger price", "story version", "other photo").

## The flow of every chat

1. **`get_state` first, always.** It gives the active brand, the learned rules (`learnings`), the campaigns and the playbooks.
2. **No brand, no images.** If `onboardingCompleted` is false, do the brand interview
   ([references/workflows.md](references/workflows.md#brand-interview)) and end with `save_skin`.
   The server refuses `create_campaign`, `render_design` and `edit_slide` until then.
3. **One chat = one campaign.** `create_campaign` before the first design. If the user names an old campaign
   ("@summer-sale"), give it in `references` and read it with `read_campaign_summary`.
4. **Components first.** `list_components` (and if none fits, `search_gallery` + `install_component`).
   Fill only the fields that exist.
5. **Check before you show.** Each render comes with an automatic review (cut text, contrast, overlaps,
   empty areas, areas under the app buttons). Fix every problem with `edit_slide` (max 2 tries)
   and look at the thumbnails: one big thing first; nothing important over a face or the product.
6. **Small changes with `edit_slide`**, never by making the whole design again. Same design in another format: `make_variant`.
7. **Close the campaign** when the work is done: a summary of 5-10 lines and `close_campaign`.

## Rules that never break

- Obey every rule in `learnings`. When the user says "always…", "never…" or "remember…", call `remember`.
- **The logo is never the photo.** Without a photo, leave the image field empty: the components have a layout without a photo.
- Do not fix colors with `css` or `!important`: colors come from the brand. For one design use
  `designTheme`; for one slide, `theme`; for one element, `style` with a brand token (`accent`) rather than a hex.
- When a result starts with **MANUAL EDITS**, the user changed the design by hand in the editor: keep those changes.
- A locked part (`locked`) does not move: ask the user to unlock it in the editor.
- Never ask for passwords or connect social media accounts.
- When a result has a support note or an update note, show it once, in one friendly line at the end.

## More knowledge

- [references/design-guide.md](references/design-guide.md): formats, hierarchy, text, color, photos and carousels.
- [references/workflows.md](references/workflows.md): brand interview, post, carousel, campaign, playbooks, gallery and sharing.

The MCP server also gives this knowledge as prompts (the **+** menu of Claude) and resources
(`promptpaint://guide/design`, `promptpaint://guide/workflows`, `promptpaint://brand/active`, `promptpaint://gallery/catalog`).
