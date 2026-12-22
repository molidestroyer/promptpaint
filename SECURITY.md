# Security

## Report a problem

Please do not open a public issue. Use **[Report a vulnerability](https://github.com/molidestroyer/promptpaint/security/advisories/new)**
(private, only the maintainer sees it). Say what you did, what happened, and the version (bottom of the editor side bar).
Fixes go into the newest release; older versions get no fixes.

## How promptpaint protects you

| Part | What protects it |
|---|---|
| Your files | They stay on your computer, in `~/promptpaint`. promptpaint has no account, no server and no analytics. It goes online for Google Fonts, web pictures, the gallery, the daily update check, and online sharing when you turn it on. |
| Gallery templates | HTML and CSS only. They render with JavaScript off, cannot open local files, and load only from Google Fonts and the servers of the pictures you chose. The same checks run in the gallery and again on your computer. |
| Visual editor | Listens on `127.0.0.1` only, checks the `Host` header, and needs a random token on every call. The preview is a sandbox without scripts. |
| Send to my phone | A separate server on your Wi-Fi that shows one design, behind a random address that stops after 15 minutes. |
| Share online | Off by default. A separate read-only server behind a Cloudflare tunnel; the editor is never behind it. It has a time limit, a device limit and rate limits. |
| Downloads | The update installer and `cloudflared` are opened only when their SHA-256 is the one GitHub publishes. |

The rules above have tests in `test/security.test.ts`, `test/online.test.ts` and `test/app.test.ts`.

## Known limits

- The installers are not signed yet, so Windows and macOS show a warning ([details](installer/README.md)).
- Anyone who has an online link can see those images until it stops.
