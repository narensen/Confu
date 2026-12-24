# Security Policy

## Reporting a Vulnerability

Email **confuedu.ai@gmail.com** with **"Security"** in the subject line. Please do not open a public GitHub issue for security vulnerabilities.

Include what you found, steps to reproduce, and impact. You'll receive a response within a few days, and we're happy to credit you once the fix ships.

## Scope & Priorities

- **User API keys:** Students' Groq keys are encrypted with AES-256-GCM (`lib/crypto.ts`), bound to their account, and must never appear in logs, responses, exports, or error messages.
- **Server-side fetches:** Confu fetches external URLs on a user's behalf (web imports, arXiv/DOI papers, YouTube transcripts). SSRF or access to private network ranges (`lib/import/safe-fetch.ts`) is in scope.
- **Row-Level Security (RLS):** Every user table in `supabase/migrations/` is protected by RLS. Any cross-account data access or privilege escalation (e.g. modifying `profiles.role`) is in scope.
- **Rendered AI output:** Tutor answers render Markdown, KaTeX, and Mermaid diagrams (`components/workspace/Markdown.tsx`). Script injection (XSS) through rendered output is in scope.
- **Local bridge:** The optional localhost bridge (`public/bridge/harness-bridge.mjs`) enforces strict origin checks so unauthorized sites cannot trigger local models or CLIs.

## Supported Versions

Only the latest `main` branch is actively supported. Self-hosted deployments should stay up to date with `main`.
