#!/usr/bin/env bash
# Deploys every Edge Function to the linked Supabase project.
# Functions called by operators (payment providers, Meta, Africa's Talking)
# have no user token, so they are deployed with --no-verify-jwt; they check
# their own signature or secret instead.
# Usage: npx supabase link --project-ref <ref>   (once), then: bash scripts/deploy-functions.sh
set -euo pipefail
cd "$(dirname "$0")/.."
NO_JWT="payment-webhook call-bridge channel-whatsapp channel-sms channel-ussd channel-voice channel-notify"
for dir in supabase/functions/*/; do
  name="$(basename "$dir")"
  [ "$name" = "_shared" ] && continue
  [ -f "$dir/index.ts" ] || continue
  if [[ " $NO_JWT " == *" $name "* ]]; then
    echo "→ $name (no user token: checks its own signature)"
    npx supabase functions deploy "$name" --no-verify-jwt
  else
    echo "→ $name"
    npx supabase functions deploy "$name"
  fi
done
echo "Done. Set the secrets with: npx supabase secrets set --env-file supabase/functions/.env"
