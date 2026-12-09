# Private adventure cloud saves

Signed-in players sync completed levels, permanent achievement coin IDs and eligible
per-level best times through `public.qm_adventure_sync`. Level unlocks derive from
completion through the existing `LevelProgressManager`. No timer, death counter,
shop balance, avatar, movement or level geometry changes. Combined personal bests
remain separate from a continuous full-game run. Cloud saves remain browser-reported,
not server-verified gameplay or anti-cheat validation.

## Existing progress and offline play

1. After the new frontend is published, open Adventure on the **original browser and
   origin** where your progress exists. Sign in to the same account and wait for
   **Adventure progress synced to your account across devices**.
2. Sign in on another device and open Adventure. Its existing local saves and cloud
   saves merge automatically. Completed levels survive, unique coin IDs combine,
   and the fastest valid eligible time wins. Missing times stay missing.
3. Successful eligible completions save to the browser immediately and start a cloud
   merge. The cloud status is visible on map, leaderboard and gameplay. A failed sync
   leaves local saves intact. Retry with the button, reconnect, refocus the window,
   or reopen the game. Keep the page open if both cloud and browser storage fail.
4. Returning focus also retrieves other-device progress. Cloud merges refresh map and
   record displays without restarting an active attempt or altering its timer.

Guest progress is never imported into an account. Signing out/account switching
invalidates in-flight responses, and each RPC checks the expected account against
`auth.uid()`. A completion made while a request is running is merged and uploaded
again. Existing localStorage keys/schema are retained. There is no local save reset
or one-shot migration marker that could prevent retrying a failed import.

Explicit existing Developer Mode coin-reset revisions take precedence over older
coin collections across devices; reset does not erase completions or best times.
Assisted runs still cannot write achievements or personal bests. Cloud storage does
not award or change spendable shop coins. Community publication is still opt-in,
and withdrawing from the community board does not delete private gameplay saves.

## Backend and privacy

The migration adds `qm_adventure.saves` in a private schema, one row per auth user,
with cascade deletion, RLS and ownership policy. Direct access is revoked from
public/anonymous/authenticated clients. The authenticated-only RPC uses an empty
search path, obtains the owner from `auth.uid()`, checks `p_expected_user`, locks
that owner's row and atomically merges the records. Concurrent devices cannot
replace the entire save with stale progress. Payloads are limited to 20 KB and ten
levels; only the existing three stable coin IDs per level and positive safe-integer
times are accepted. Unknown fields/levels/coins cannot become progress.

The migration was applied to QuestManager (`vorjtybwcvrymothqqoc`) on December 9,
2026. Do not apply it there again. No existing user saves were edited or users
opted into community sharing. The frontend must be published before players will
start uploading their browser records. The backend cannot retrieve localStorage
from a computer that has not opened the new frontend.

## Verification

- `npm ci` then `npm test`: existing gameplay/session tests plus cloud sync tests.
- `npm run test:cloud:db`: executes the actual migration in isolated PGlite/Postgres
  with synthetic accounts; verifies merges, repeat imports, account isolation,
  anonymous and direct-table denial, reset precedence, validation and RLS. Never
  connects to the hosted database.
- Hosted checks confirm RLS, revoked table/schema access, authenticated-only RPC
  execution and rejection without an authenticated owner.
- Manual release check: follow the original-browser/new-device steps above, then
  complete another level offline, reconnect and confirm the next device receives
  it. Sign out/switch accounts and verify no other account's unlocks appear.
