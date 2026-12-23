# Mestre de Bolso

## Local development

Configure um único `.env.local` na raiz do projeto. O servidor e o Vite leem esse arquivo no desenvolvimento:

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for server-side access-token validation.
- `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the browser sign-in form. These are public client settings, not secrets; Vite embeds them in the built JavaScript.
- `DATABASE_URL` and `DIRECT_URL` for PostgreSQL.
- `AI_API_KEY`, `AI_MODEL`, and `AI_BASE_URL` (or `AI_API_URL`) for the game master provider.

The app does not need `SUPABASE_SECRET_KEY`. Never use a `VITE_` variable for database credentials, secret Supabase keys, or AI keys. Only the two public Supabase settings above belong in the browser bundle.

Run the app with:

```powershell
npm run dev
```

Vite warns during a production build if either public Supabase setting is missing. Supabase Auth must allow the local app URL and the eventual production URL. Email confirmation behavior is controlled in the Supabase Auth settings.

## Production build and Render

Build the application with:

```powershell
npm ci
npm run build
```

The build creates the browser app in `dist/client` and the server in `dist/server`. The server serves both the API and the browser app, so deploy them together as one Render **Web Service**:

- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Runtime: Node.js `22.18.0` or newer

Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the Render service's environment so they are available to the **build command**. Vite embeds these public settings at build time; changing them only at runtime does not update an already-built frontend.

Set these server-side variables in the Render service's runtime environment:

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for token validation.
- `DATABASE_URL` for the PostgreSQL connection used by the application. `DIRECT_URL` may be set for Prisma migration commands.
- `AI_API_KEY`, `AI_MODEL`, and `AI_BASE_URL` (or `AI_API_URL`) for the AI provider. `AI_TIMEOUT_MS` is optional.

The `VITE_` and server-side Supabase URL/key variables may hold the same public project settings, but only the `VITE_` pair is embedded in the browser. Never configure database credentials, secret Supabase keys, or AI keys as `VITE_` variables. Render supplies `PORT`; the server binds to it.

Database migrations are not run by the build or start commands. Inspect migration status and apply migrations separately only after reviewing and authorizing them.

## Authentication and AI usage

Private API routes require a valid Supabase access token. Characters and campaigns are filtered by the authenticated user's ID. The server validates tokens with Supabase Auth and does not use a service-role key.

AI-backed campaign creation and player actions are limited to 5 requests per minute per server process and 50 requests per user per UTC day. The daily counter is stored in PostgreSQL; the minute burst guard is process-local.

## Database migrations

Inspect migration status with:

```powershell
npx prisma migrate status
```

The new ownership and quota migration includes deletion of the explicitly approved legacy adventure and its dependent campaign/character records. It has not been applied to the remote database. Apply migrations only after reviewing and authorizing:

```powershell
npx prisma migrate deploy
```
