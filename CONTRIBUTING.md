# Contributing

**A template for everyone?** That goes in the [gallery](https://github.com/molidestroyer/promptpaint-gallery/blob/main/CONTRIBUTING.md), with nothing to install.
**A security problem?** See [SECURITY.md](SECURITY.md), never a public issue.

## Change the program

You need Node.js 22.12 or newer and Google Chrome or Microsoft Edge.

```bash
npm install          # installs and builds
npm run typecheck
npm run lint
npm test             # real renders
npm run scan         # no secrets, no personal data
```

CI runs the same commands on Linux and Windows. All must pass before a merge.

- Every change of behaviour comes with a test.
- Texts that a person sees are in English and Spanish (`src/web/client/i18n.ts`; a test fails when one is missing).
- Components have no JavaScript, and every value is escaped.
- [CLAUDE.md](CLAUDE.md) explains the structure and the design rules.
