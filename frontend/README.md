# Realtime — Chat frontend

A simple React + TypeScript interface for the existing Flask/Groq backend.

## Run for the presentation

Start your existing database and Flask backend first. In a separate terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open the local URL printed by Vite (normally http://localhost:5173).
Vite forwards `/api` requests to `http://127.0.0.1:5000`; both services must be running.
Use Node.js 22.12+ or 24+.

If setting up the backend on a new computer, configure `backend/.env` with
`GROQ_API_KEY`, `GROQ_MODEL`, and `CHAT_DB_PASSWORD`. Start PostgreSQL with
`docker compose up -d` from `backend`, initialize `schema.sql` once on a new
database, then start Flask with `python run.py` in your backend virtual environment.
The backend also imports `psycopg`; if it is missing from your environment,
install `psycopg[binary]` (the current backend requirements file omits it).
Keep API keys in the backend; never put them in a `VITE_` variable.

## A two-minute demo

1. Send “My favorite programming language is Python.” Then ask “What is my favorite programming language?” to show conversation context.
2. Ask “Explain server-sent events in simple terms, with a short Python example.” to show streaming and formatted code.
3. Start a new conversation and select **Find a little inspiration** to display the sample restaurant card emitted by Flask. The card is demo data, not a live restaurant search. It needs the database but does not call Groq.
4. Optionally stop a long response and start a separate conversation from the sidebar.

## Features and limits

- `fetch` streams the current **POST /api/chat** endpoint; there is no legacy request-ID/EventSource step.
- `conversation.started` sets the backend ID for subsequent turns.
- Incremental UTF-8/SSE decoding handles partial JSON, split Unicode, CRLF, and multiple events in a network chunk.
- Markdown, code blocks, tables, copy response, Persian/RTL text, and the real `restaurant_card` event are supported. Raw model HTML is not executed.
- Clear errors for HTTP failures, provider errors after HTTP 200, and connections that end before `message.done`. Explicit retry replaces the failed visible attempt. It is never automatic: a lost connection can leave the server's save outcome uncertain.
- Stop cancels the browser's request. It is not a server-side rollback guarantee; Flask may already have generated or saved the turn.
- The sidebar keeps conversations in memory for the current page session. Refresh clears the visible list; this frontend does not claim to load saved database history. On narrow screens the sidebar is hidden; **+** starts a new conversation.
- New chats and conversation switches are disabled while a response is in progress.
- Light responsive layout, keyboard send, Shift+Enter newlines, IME input, and reduced-motion support.
- Google Fonts are optional; system fonts work if offline. Live AI responses still require internet and a valid Groq key.

## Configuration and production

Optionally set `VITE_API_BASE_URL=https://your-backend.example/api` in
`frontend/.env.local` before starting or building. Otherwise the URL is `/api`.
The development and local-preview servers include a proxy. A production host
must route `/api` to Flask, or use the environment override and configure CORS.

```bash
npm test
npm run lint
npm run build
npm run preview
```

The tests cover the streaming protocol and the user-facing chat flow with controlled
network/provider responses. Live Groq credentials and PostgreSQL are required for
a full local end-to-end check.
