# GhostDraft AI Writing Agent

GhostDraft is a vanilla Node/Express + static SPA that turns messy brain dumps into faithful drafts. The UI guides you through the steps described in the brief: dump → extract outline → configure format/avatar → generate draft → refine while keeping every paragraph tied to an outline point.

## Key flows
- **Write tab**: paste raw ideas, extract a numbered outline (Claude-style prompt), confirm it, pick a format/length/avatar, generate a draft, and apply refinement actions with a faithfulness sidebar.
- **Avatars tab**: create custom style profiles manually or via the quote-analyze prompt, edit/delete them, and pick one to influence draft tone/structure while remaining faithful to the outline.
- **History tab**: see previous outlines + drafts so you can iterate on ideas without losing context.

## Tech stack
- Node.js + Express serving API routes (`/api/extract`, `/api/draft`, `/api/refine`, `/api/avatars`, `/api/drafts`).
- OpenAI Responses API (configured by `OPENAI_MODEL`, default `gpt-4.1-mini`).
- Static SPA with plain HTML/CSS/JS that consumes the API and implements the full linear flow.
  The UI uses the requested design system (Sometype Mono, indigo palette, section-form patterns).

## Getting started
1. `cd ghostdraft` from the repo root.
2. Copy `.env.example` (if you prefer) or edit `.env` and add your OpenAI key:
   ```env
   OPENAI_API_KEY=sk-...
   # Override here if you want a different OpenAI model
   # OPENAI_MODEL=gpt-4.1-mini
   ```
3. `npm install`
4. `npm start`
5. Open `http://localhost:3000` and walk through the tabs: paste thoughts in Write → extract → confirm → draft → refine; manage avatars/history as needed.

## Notes
- The server bootstraps empty `data/avatars.json` and `data/drafts.json` so drafts persist between restarts.
- Draft/refine responses include a faithfulness map (outline point → paragraph index) to keep the AI anchored to your ideas.
- Avatar analysis uses the same fully faithful prompt, and avatars are stored in JSON for reuse.

Feel free to adapt the prompts or UI to match your workflow — the core rules (“no new ideas,” “faithful mapping,” “avatar styles optional”) are enforced in the backend prompts.
