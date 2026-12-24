# Contributing

Thanks for helping make Confu better. Bug fixes, features, docs, and performance improvements are all welcome.

## Local Setup

You need [Bun](https://bun.sh) and a free [Supabase](https://supabase.com) project.

```bash
bun install
cp .env.example .env.local   # fill in Supabase URL, publishable key, and KEY_ENCRYPTION_SECRET
bun dev
```

Apply the SQL migrations in [`supabase/migrations/`](supabase/migrations/) (see [`supabase/README.md`](supabase/README.md)). You can test tutoring immediately with **Free Local AI (WebGPU)** in any modern Chrome/Edge/Arc browser with no API key, or add a free-tier Groq key in **Settings**.

## Before Opening a Pull Request

Run all checks locally:

```bash
node --check public/bridge/harness-bridge.mjs
bun run typecheck
bun run lint
bun run build
```

GitHub Actions runs these checks plus a secret scan on every pull request.

- **Bun only.** Don't commit `package-lock.json` or `yarn.lock`.
- **Keep diffs focused.** Match the code style around your change without reformatting unrelated files.
- **UI changes** should include before/after screenshots (in light and dark mode if colors change).
- **Write for students.** Buttons, error messages, and empty states should be clear, direct, and actionable.

## Next.js 16 Note

This project runs Next.js 16 (App Router + Turbopack + Cache Components). Check `node_modules/next/dist/docs/` before relying on older Next.js conventions.

## Reporting Bugs & Security

Open an [issue](https://github.com/narensen/Confu/issues/new/choose) for bugs and feature ideas. For security vulnerabilities, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

By contributing, you agree that your contributions are licensed under the [AGPL-3.0 License](LICENSE).
