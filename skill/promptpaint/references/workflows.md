# promptpaint workflows

## Brand interview

When `get_state` says `onboardingCompleted: false`. Never make images before.

1. At most 2 questions per message. Get:
   - the name of the business and its sector;
   - the social media handle (@);
   - 2 or 3 colors, or a feeling ("calm luxury", "bold and young");
   - the formats that they will use most;
   - what they never want ("no handwriting fonts").
2. If they have a logo, ask for the path of the file. A white or flat background → `transparent_logo` first,
   then use the transparent file as the logo. No logo yet → offer "Create a logo" (below), never block on it.
3. Make `skin` (name, handle, sector, colors as hex, Google Fonts names, logo path)
   and a short `BRAND.md` (audience, tone, visual rules, forbidden things). Call `save_skin`.
4. Say that the brand is ready and ask what the first image is.

After that, never ask these questions again. Several brands: `use_skin` changes the active one.

### Several clients

A designer keeps one brand per client (a new interview + `save_skin` with a new slug for each). Each campaign remembers
its brand, so old campaigns keep their look when another client is active. When the user names a client, `use_skin`
first (or `create_campaign` with `brand`). For a Claude project per client (Claude Desktop → Projects → New project),
`project_setup` with that `brand` gives the Name, the "What do you want to work on?" text and the folder for Context.

## Create a logo, transparent logo

promptpaint does not draw pictures; an image AI does, and promptpaint cleans the result.

1. Ask 3 short questions: the name, what the business should feel like, 1 or 2 colors or a symbol.
2. Write ONE prompt to paste in an image AI (ChatGPT, Gemini, …):
   `Flat vector logo for "<Name>", <sector>. <symbol>, <minimal / bold / friendly> style. Colors: <colors>.
   The name "<Name>" in a clean <serif / sans-serif> font next to the symbol. Plain pure white background,
   no shadows, no gradients, no mockup, no extra text, centered with wide margins, square image.`
3. When the user sends the file: `transparent_logo` (background away, white version for dark backgrounds,
   both saved in the brand). LOOK at the preview: if white parts of the logo vanished, call it again with `holes: false`.
4. A busy background (photo, gradient, mockup) is refused: ask for the picture again on a plain white background.
   Misspelled name → ask the image AI again, or keep only the symbol and let promptpaint write the name.

In the editor the same is in My brand → Remove background, and "Make from main logo" for the white one.

## Make a post

1. `get_state` → `create_campaign`.
2. If the request is vague ("make me a poster"), propose 2 concrete options from the brand and the components, and let the user choose.
3. `list_components` with the format → choose one → `render_design` with the text, the photo and a `caption`.
4. Fix the automatic review, look at the thumbnails and show the result.
5. After the first image of the chat, say in one line that they can move and scale parts by hand in the editor (the link is in the result).

## Carousel

1. For an open topic, first propose the story in a short list: hook, 2 to 4 ideas, call to action.
2. With the user's OK, make all the slides in one `render_design` call (4:5 by default).
3. Order, remove or duplicate slides: `manage_slides`. Change one: `edit_slide` (only that one is made again).
4. Export: `export_design` as `zip` (Instagram) or `pdf` (LinkedIn shows it as a carousel).

## Campaign

- One chat = one campaign. Several pieces of the same campaign (post + story + banner) share the style:
  make the first one and get the others with `make_variant`.
- When it is done, or when a result says the campaign is long, suggest closing it: a summary of 5-10 lines
  (goal, decisions, what worked) and `close_campaign`. Then a new chat for the next piece of work.
- A closed campaign takes no new designs: create another one with `references` to the old one.

## Playbooks (campaigns that repeat)

- If the user often makes the same kind of post, offer to save it: name, the data that changes each time,
  component and format → `save_playbook`. It shows up as a prompt in the menu of the client.
- When a playbook starts, ask only for its data (`inputs`) and make the design.

## Community gallery

- `search_gallery` filters by words, category, format, tag, sector (the business of the brand) or pack (`collection`).
- Every template has a stable code (`OFR-009`). `install_component` with the code; when the user gives a code, install it directly.
- Tell the user the code of a template they like: they can ask for it in any chat.
- Sharing: only after a clear yes. `save_component` from the design with general example texts
  (no names, phones, emails or prices of the user), category, tags and 1-3 sectors, then `share_component`.
  With the GitHub CLI it opens the pull request itself; without it, pass `github_user` (their GitHub user name) and guide
  them one step at a time through the GitHub upload page that the tool describes (nothing to install).

## Visual editor and sharing

- `open_editor` when they want to adjust by hand or ask where the images are. In the editor: texts in place,
  fonts, colors, photos, crops (cut a picture or logo to a box) and reframing, move/scale/turn with guides, lock parts, undo and redo.
- `share_to_phone`: a QR code to open the images on the phone (same Wi-Fi, 15 minutes) and post them from the app.
- `share_online`: only when the user asks for an internet link (mobile data, a client). Read-only, stops by itself
  (default 2 h, 10 devices); `share_online new_link=true` replaces a leaked link, `stop_sharing_online` turns it off.
- `export_design`: `zip`, `pdf` or `cloud` (the folder of `set_export_folder`).

## Memory between chats

- "Always…", "never…", "remember…" → `remember` with a short, general rule.
- If they approve the same kind of change twice (the logo at the top left), suggest remembering it.
