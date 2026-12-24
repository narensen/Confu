# Confu

**An open-source AI workspace for reading research papers, cramming for exams, and studying from your own PDFs — with free in-browser WebGPU Local AI (zero API key required).**

Try the hosted version free at **[confu.lol](https://confu.lol)** — or self-host your own instance.

---

## Why Confu?

Generic "chat with PDF" wrappers aren't built for how people actually read dense papers or prep for exams. Confu combines a fast, keyboard-first PDF reader with grounded AI tutors that run **locally in your browser**, via **Ollama**, through desktop AI CLIs, or in the cloud via **Groq**.

### Research Papers
- **Paper X-Ray & Notation Decoder** — Instant structured breakdown of contributions, claims, methods, limitations, figures, equations, and every symbol defined in context.
- **Live Citation & Equation Peeks** — Hover or click any in-text reference or equation number to preview it inline without losing your scroll position.
- **Sticky Pins** — Pin equations, figures, or theorems directly beside the reader so definitions stay visible while you read proofs pages later.
- **Literature Map & arXiv / DOI Import** — Drop an arXiv ID, DOI, URL, or PDF; explore related work on a force-directed citation graph and export BibTeX, Markdown, or Anki decks.

### Exam Study
- **Cram Sheet** — PDF-grounded topic breakdown and cross-file KaTeX formulas, plus a clean **printable 2-column crib sheet**.
- **Zero-AI Recall Mask (`m`)** — Blur your own highlights or draw mask boxes right over formulas and definitions on the PDF to test active recall with zero latency.
- **Rapid Flip & No-Spoiler Hints** — Flip through key concepts quickly, ask for hints without spoilers, or export to MathJax-ready Anki decks.

### Study Sessions
- **Goal-Driven Study Plans** — Turn multiple PDFs, slides, web pages, or lecture videos into a phased schedule with spaced review and mastery tracking.
- **Zero-AI Cross-Document Search (`Ctrl+F` / `Ctrl+Shift+F`)** — Instant search across every open PDF in a session.

### Flexible AI — Zero API Key Required
- **Free In-Browser Local AI (WebGPU)** — Verifies your live GPU/RAM/storage specs, recommends the best small SOTA ONNX model for your hardware (**Bonsai 1.7B 1-bit**, **Qwen3.5 0.8B**, **Liquid LFM3 1.7B**, **Qwen3 1.7B / 4B**, or any custom Hugging Face ONNX repo), downloads once into browser cache with a live percentage bar, and runs completely privately on your device.
- **Ollama & Local Bridge** — Connect local GGUF/fine-tuned models via Ollama or local CLI tutors (Claude, ChatGPT, Gemini, Grok) through the lightweight bridge script.
- **Cloud (Groq)** — Bring your own free-tier Groq API key (encrypted with AES-256-GCM at rest) or use the hosted Pro pool for instant cloud speed, Paper X-Ray, Cram Sheets, and Vision OCR on figures and handwritten work.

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

4. **Configure Supabase Auth URLs:**
   In **Supabase → Authentication → URL Configuration**, set Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/confirm` to Redirect URLs (plus your production domain when deploying).
   For production deployments, configure custom SMTP under **Authentication → Emails** (Supabase's default sender is heavily rate-limited).

5. **Run locally:**
   ```bash
   bun dev
   ```

---

## Plans and Roles

`profiles.role` controls how cloud AI requests are billed. Users cannot change their own role.

| Role | Plan | AI runs on |
| --- | --- | --- |
| `NULL` | Free | Unlimited in-browser Local AI (WebGPU), local Ollama / bridge tutors, 10 free cloud trial prompts, or the user's own encrypted Groq key |
| `'pro'` | Pro | Hosted Groq key pool (`GROQ_API_KEYS`), up to `PRO_DAILY_TOKENS` per rolling 24 hours |
| `'admin'` | Owner | Hosted Groq key pool with no daily cap, plus **Settings → Pro members** |

Selling Pro is optional. With the `DODO_*` variables from `.env.example`, `GROQ_API_KEYS` and `SUPABASE_SERVICE_ROLE_KEY` set, Settings shows checkout through [Dodo Payments](https://dodopayments.com), and `/api/billing/webhook` keeps `profiles.role` in step. Without them, billing stays off.

Grant yourself owner access once in the Supabase SQL Editor:

```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'you@example.com');
```

---

## Architecture Overview

| Piece | Location |
| --- | --- |
| Auth (email/password, Google OAuth, confirmation, reset) | `app/(auth)`, `app/auth/confirm`, `app/auth/google`, `proxy.ts`, `lib/dal.ts` |
| Dashboard & session creation (Study, Exam Prep, Papers) | `app/(app)/dashboard`, `components/dashboard` |
| Workspace, multi-PDF tabs, keyboard shortcuts, reader | `app/session/[id]`, `components/workspace`, `components/pdf` |
| PDF ingestion, browser text extraction & client-side paper indexing | `lib/pdf/upload.ts`, `lib/pdf/extract.ts`, `lib/pdf/paper-index.ts` |
| Free In-Browser Local AI (WebGPU worker, spec check, SOTA models) | `lib/local-llm/`, `components/workspace/LocalModelCard.tsx` |
| Local bridge (Ollama, Claude, ChatGPT, Gemini, Grok) | `public/bridge/harness-bridge.mjs`, `lib/harnesses.ts`, `lib/harness-client.ts` |
| Grounded tutor retrieval, compact context & learner memory | `app/api/chat`, `lib/tutor/context.ts`, `lib/tutor/prompts.ts`, `lib/tutor/memory.ts` |
| Research Papers (X-Ray, notation, arXiv/DOI/OpenAlex, graph, BibTeX) | `app/api/paper`, `lib/scholar.ts`, `lib/openalex.ts`, `components/paper` |
| Exam Study (Cram Sheet, Recall Mask, Rapid Flip, printable sheet) | `app/api/exam/sheet`, `lib/exam.ts`, `components/exam`, `app/session/[id]/sheet` |
| Study plans, spaced review & figure vision OCR | `app/api/plan`, `app/api/review`, `app/api/figure`, `lib/schedule.ts` |
| Groq key pool, encrypted BYOK keys & usage meter | `lib/plans.ts`, `lib/ai-access.ts`, `lib/groq-pool.ts`, `lib/groq-keys.ts`, `lib/usage.ts` |
| Settings, exports & account management | `app/(app)/settings`, `components/settings`, `app/api/export` |

Default Groq models: `openai/gpt-oss-120b` (tutor, planner, X-Ray, cram sheets), `openai/gpt-oss-20b` (memory & fast tasks), `qwen/qwen3.8-27b` (vision). Override via `GROQ_*_MODEL`.

---

## Contributing & License

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

Confu is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE). This keeps Confu free and open source for individuals, researchers, and contributors while ensuring anyone who modifies and hosts it as a service shares their improvements back with the community.
