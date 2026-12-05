# Supabase setup (lobby only)

1. Create a Supabase project.
2. **Authentication > Providers > Anonymous Sign-Ins: enable it** (players get an anonymous user, no sign-up).
3. SQL editor: paste and run `migrations/0001_rooms.sql` (or use `supabase db push`).
4. Copy `Project URL` and `anon` key into `.env.local` (see `../.env.example`).
5. `npm run dev`, open `/?online=1`. The "Open rooms" list appears once the env vars are set.

Gameplay never goes through Supabase; it only lists rooms. If Supabase is down, hosting and joining by code still work.

## Rules enforced by the database (row level security)
- Signed-in users (anonymous included) can read open rooms whose host sent a heartbeat in the last 60 s; hosts always see their own room.
- Only the host can update or delete their room; clients cannot forge `host_user`; only `status`, `player_count` and `heartbeat` are updatable.
- A host has one live room at a time (creating a new one replaces the old); rooms with no heartbeat for 2 minutes are removed on the next insert.
- `anon` (not signed in) role has no access.

## Testing the SQL without Supabase
`tests/stubs.sql` fakes the Supabase `auth` schema and roles on plain PostgreSQL (verified on 16):
```bash
createdb fighter_test
psql -d fighter_test -f tests/stubs.sql -f migrations/0001_rooms.sql
psql -d fighter_test -f tests/rls_test.sql
```
Read the `--- N.` headings in the output; each states what the expected result is.
