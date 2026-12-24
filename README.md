# Confu

**An open-source AI workspace for reading papers, preparing for exams, and studying from your own PDFs, in any major. The tutor can run free in your browser, with no API key.**

**[Try the demo](https://confu.lol/demo)** (no account), use the hosted version at **[confu.lol](https://confu.lol)**, or [host your own](#self-hosting-setup).

---

## What it does

Confu puts a keyboard-first PDF reader beside a tutor that works from your files and cites the page. It adapts to the field: a clinical trial, a court opinion and a machine learning paper get different questions, briefs and cram sheets.

### Research papers

- **Paper X-Ray:** a structured brief worded for the field, plus a glossary or notation decoder.
- **Live peeks:** hover a reference, figure, table, equation, footnote, case or statute to see it without losing your place. Pin it to keep it beside the page.
- **Import by link or ID:** arXiv, DOI, PubMed, PMC, bioRxiv, medRxiv, SSRN, NBER, OSF, chemRxiv, a PDF link, or a title.
- **Citations:** APA, MLA, Chicago, Vancouver, AMA, IEEE, BibTeX and RIS.
- **Literature map:** explore related work as a graph.

### Exam prep

- **Cram sheet:** topics, key terms and formulas from your PDFs, with a printable two-column version.
- **Recall Mask (`m`):** cover highlights or draw boxes over labels and formulas, then reveal them one at a time. No AI involved.
- **Anki export:** cards from your session, including image occlusion cards with pictures.

### Study sessions

- **Plans from a goal:** phases, topics, due dates and spaced review, built around your deadline and hours.
- **Your material:** PDFs and YouTube lectures, plus Zotero, and slides and Word files through Google Drive when it's set up. To add a web page, print it to PDF.
- **Templates:** ready-made goals with free sources, across medicine, law, economics, engineering, the humanities and CS.
- **Search:** `Ctrl+F` in one file, `Ctrl+Shift+F` across the session. `Ctrl+K` goes anywhere. Press `?` in a session for every shortcut.

### Where the AI runs

| Option | Needs | Good to know |
| --- | --- | --- |
| In your browser | A browser with WebGPU | Free and private. Downloads a small model once (about 0.3 to 2.8 GB); Confu suggests one that fits your device |
| On your computer | Ollama, or the Claude, ChatGPT, Gemini or Grok command-line tool | Connects through a small [bridge script](public/bridge/harness-bridge.mjs) |
| Groq | Your own API key, encrypted at rest | Faster, and it can read figures and handwriting |
| Hosted Pro | A paid plan, where the server offers one | Runs on the server's Groq keys |

Every study feature is free. Pro only pays for hosted AI.

---

## Self-Hosting Setup

You need [Bun](https://bun.sh) and a free [Supabase](https://supabase.com) project.

1. **Install dependencies:**
   ```bash
   bun install
   ```

2. **Configure environment:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and a random `KEY_ENCRYPTION_SECRET` (`openssl rand -base64 48`).

3. **Run database migrations:**
   Apply all files in [`supabase/migrations/`](supabase/migrations/) in order (see [`supabase/README.md`](supabase/README.md)):
   ```bash
   for f in supabase/migrations/*.sql; do
     psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
   done
   ```

   > **Known gap:** migrations `0022` to `0025` aren't in this repository yet. The rest run without them, but a new database won't have study packs, starting a session from a template, roadmaps, study rooms or the monthly recap.

4. **Configure Supabase Auth URLs:**
   In **Supabase → Authentication → URL Configuration**, set Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/confirm` to Redirect URLs (plus your production domain when deploying).

   For production, configure custom SMTP under **Authentication → Emails** (Supabase's default sender is heavily rate-limited).

5. **Run locally:**
   ```bash
   bun dev
   ```

### Optional settings

Everything else in [`.env.example`](.env.example) is optional. Each feature stays off until its variables are set, except paper search, which works without keys but hits rate limits sooner:

| Feature | Variables |
| --- | --- |
| Hosted AI for Pro and owner accounts | `GROQ_API_KEYS`, `PRO_DAILY_TOKENS` |
| Better paper search | `OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY` |
| Google Drive import, and slide and Word conversion | `NEXT_PUBLIC_GOOGLE_*` |
| Email and browser reminders | `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, plus `RESEND_API_KEY` and `EMAIL_FROM` for email, or the `VAPID` keys for browser notifications |
| Selling Pro | `DODO_*` (see below) |

---

## Plans and Roles

`profiles.role` controls how cloud AI requests are billed. Users cannot change their own role.

| Role | Plan | AI runs on |
| --- | --- | --- |
| `NULL` | Free | The browser's own model, a tool on the student's computer, or their own Groq key |
| `'pro'` | Pro | The server's `GROQ_API_KEYS`, up to `PRO_DAILY_TOKENS` in a rolling 24 hours, then the student's own key if they saved one |
| `'admin'` | Owner | The server's `GROQ_API_KEYS`, with no daily cap |

Grant yourself owner access once in the Supabase SQL Editor:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

### Selling Pro (optional)

Checkout runs through [Dodo Payments](https://dodopayments.com): a monthly subscription, or a one-time 14-day pass.

1. Apply `0042_billing.sql`.
2. Create the products in Dodo, then set every `DODO_*` variable, `GROQ_API_KEYS` and `SUPABASE_SERVICE_ROLE_KEY`.
3. In Dodo, add the webhook `https://<your-site>/api/billing/webhook` with the `payment.succeeded` and `subscription.*` events.
4. Make a test payment in `test_mode` before switching to `live_mode`.

Until all of these are set, no upgrade buttons appear.

---

## Architecture Overview

| Piece | Location |
| --- | --- |
| Auth (email/password, Google OAuth, confirmation, reset) | `app/(auth)`, `app/auth/confirm`, `app/auth/google`, `proxy.ts`, `lib/dal.ts` |
| No-login demo and Discover (templates, packs, roadmaps) | `app/demo`, `app/(discover)`, `lib/demo.ts`, `lib/templates.ts` |
| Dashboard & session creation (Study, Exam Prep, Papers) | `app/(app)/dashboard`, `components/dashboard` |
| Workspace, multi-PDF tabs, keyboard shortcuts, reader | `app/session/[id]`, `components/workspace`, `components/pdf` |
| PDF ingestion, browser text extraction & client-side paper indexing | `lib/pdf/upload.ts`, `lib/pdf/extract.ts`, `lib/pdf/paper-index.ts` |
| Free In-Browser Local AI (WebGPU worker, spec check, SOTA models) | `lib/local-llm/`, `components/workspace/LocalModelCard.tsx` |
| Local bridge (Ollama, Claude, ChatGPT, Gemini, Grok) | `public/bridge/harness-bridge.mjs`, `lib/harnesses.ts`, `lib/harness-client.ts` |
| Grounded tutor retrieval, compact context & learner memory | `app/api/chat`, `lib/tutor/context.ts`, `lib/tutor/prompts.ts`, `lib/tutor/memory.ts` |
| Research Papers (X-Ray, import, graph, citations) | `app/api/paper`, `lib/scholar.ts`, `lib/openalex.ts`, `lib/citations.ts`, `components/paper` |
| Subject lenses (wording and prompts by field) | `lib/discipline.ts`, `lib/tutor/lens.ts` |
| Exam Study (Cram Sheet, Recall Mask, Rapid Flip, printable sheet) | `app/api/exam/sheet`, `lib/exam.ts`, `lib/pdf/occlusion.ts`, `components/exam`, `app/session/[id]/sheet` |
| Study plans, spaced review & figure vision OCR | `app/api/plan`, `app/api/review`, `app/api/figure`, `lib/schedule.ts` |
| Groq key pool, encrypted BYOK keys & usage meter | `lib/plans.ts`, `lib/ai-access.ts`, `lib/groq-pool.ts`, `lib/groq-keys.ts`, `lib/usage.ts` |
| Hosted Pro billing | `lib/billing`, `app/api/billing`, `components/settings/PlanButtons.tsx` |
| Settings, exports & account management | `app/(app)/settings`, `components/settings`, `app/api/export` |

Default Groq models: `openai/gpt-oss-120b` (tutor, planner, X-Ray, cram sheets), `openai/gpt-oss-20b` (memory & fast tasks), `qwen/qwen3.8-27b` (vision). Override via `GROQ_*_MODEL`.

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

Confu is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE). This keeps Confu free and open source for individuals, researchers, and contributors while ensuring anyone who modifies and hosts it as a service shares their improvements back with the community.
