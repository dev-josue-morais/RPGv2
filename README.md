# Mestre de Bolso

## Local development

Configure `.env.local` with:

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` for server-side access-token validation.
- `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the browser sign-in form. These are public client settings, not secrets.
- `DATABASE_URL` and `DIRECT_URL` for PostgreSQL.
- `AI_API_KEY`, `AI_MODEL`, and `AI_API_URL` for the game master provider.

The app does not need `SUPABASE_SECRET_KEY`. Never expose database credentials or AI keys through `VITE_` variables.

Run the app with:

```powershell
npm run dev
```

Supabase Auth must allow the local app URL and the eventual Render URL. Email confirmation behavior is controlled in the Supabase Auth settings.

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
