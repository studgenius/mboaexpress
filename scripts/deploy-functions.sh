#!/usr/bin/env bash
# Deploys every Edge Function to the linked Supabase project.
# Usage: npx supabase link --project-ref <ref>   (once), then: bash scripts/deploy-functions.sh
set -euo pipefail
cd "$(dirname "$0")/.."
# Every function checks the caller itself: operators' callbacks by signature
# or secret, signed-in users by running their database calls with the user's
# own token (PostgREST validates it, RLS applies). The gateway's JWT check is
# therefore switched off for all of them: it rejects sessions made with the
# new publishable keys and JWT signing keys, which made calls from the app
# fail with "unavailable right now".
for dir in supabase/functions/*/; do
  name="$(basename "$dir")"
  [ "$name" = "_shared" ] && continue
  [ -f "$dir/index.ts" ] || continue
  echo "→ $name"
  npx supabase functions deploy "$name" --no-verify-jwt
done
echo "Done. Set the secrets with: npx supabase secrets set --env-file supabase/functions/.env"
