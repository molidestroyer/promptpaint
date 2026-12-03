# One-click installers

| File | Built on | Tool | Installs to |
|---|---|---|---|
| `promptpaint-windows.exe` | `windows-latest` | Inno Setup 6 (`windows/promptpaint.iss`) | `%LOCALAPPDATA%\Programs\promptpaint` (current user, no administrator) |
| `promptpaint-mac.pkg` | `macos-15-intel` | `pkgbuild` + `productbuild` (`macos/build-pkg.sh`) | `/Applications/promptpaint` (universal: Apple chip and Intel) |

Both carry the program and their own Node.js (`runtime/`, version `NODE_VERSION` in `scripts/build-installer.ts`, checked against the SHA-256 list of nodejs.org). The person needs no Node.js, Git or terminal. `installer.json` next to `package.json` marks an installer copy, so `promptpaint update` downloads and opens the newest installer instead of `git pull`.

After copying the files, the installer runs `promptpaint setup --close-apps` (`src/setup.ts`):

1. Closes Claude Desktop if it is open (it reads its config only at start, and a running app can write the file again). On Windows only the desktop `claude.exe` is ended, never Claude Code (found by the file path).
2. Adds promptpaint to every AI app found (`src/install.ts`): Claude Desktop (all its config places), Claude Code (`~/.claude.json`), Codex, Antigravity, Cursor. Backups first. No app found → prepared for Claude Desktop.
3. Checks for Chrome or Edge, opens Claude Desktop again and shows a short result (last page of the Windows wizard, a dialog on Mac).

Update: "Update now" in the editor bar, "update promptpaint" to the AI (`update_promptpaint`), the "Update promptpaint" shortcut, or open the newest installer by hand. All of them download and open the newest installer, which installs over the old one (same `AppId` on Windows, and its first page then says "from version X to Y"; same package id on Mac). Remove: Windows Settings → Apps, or `Uninstall promptpaint.command` on Mac. User data in `~/promptpaint` are never touched.

Build: `.github/workflows/installers.yml`, called by `release.yml` for each `v*` tag (or by hand: Actions → Installers → Run workflow, with the tag) (files added to the release with fixed names, so `releases/latest/download/<name>` always works). Pull requests that touch the installers build them, install the Windows one silently in CI, check the Claude Desktop config and uninstall it.

## Code signing (not done: costs money)

The installers are **not signed**. What the person sees, and what it would take to remove it:

**Windows: SmartScreen.** "Windows protected your PC" → *More info* → *Run anyway*. The warning comes from download reputation; an unsigned file starts at zero on every version.
- **Azure Artifact Signing** (formerly Trusted Signing): about 10 USD/month. Identity check required; for individuals it has been limited to some countries, check availability. Easiest to use from GitHub Actions.
- **OV certificate** from a CA: about 200–400 USD/year, the key must live on a hardware token or a cloud HSM. Reputation still has to build up; since 2024 EV certificates no longer skip SmartScreen either.
- **SignPath Foundation**: free signing for open-source projects that qualify (application needed). Worth trying first.

**macOS: Gatekeeper.** An unsigned `.pkg` downloaded from the internet is blocked ("cannot verify the developer"). The person opens System Settings → Privacy & Security → *Open Anyway* (since macOS 15 right-click → Open no longer skips it).
- **Apple Developer Program**: 99 USD/year. With a *Developer ID Installer* certificate, `productsign` + `notarytool` + `stapler` in CI remove the warning completely.

The bundled Node.js binaries keep the official Node.js signatures (`lipo` keeps each half's signature; CI runs `codesign --verify`).

When certificates exist, add them as GitHub Actions secrets and sign in `installers.yml`. Never put certificates or passwords in the repository.
