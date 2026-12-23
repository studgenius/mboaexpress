# Booking by WhatsApp

The conversation (book, trip status, cancel, errands, team) lives in `supabase/functions/_shared/channels`. It reaches WhatsApp in one of two ways. A number can be connected to only one of them at a time.

| | Meta directly | Wati |
|---|---|---|
| Subscription | none | from $59 a month paid yearly, $69 monthly (3 users) |
| Messages | Meta's price | Wati's own price, on top |
| Team answers customers | in MboaExpress complaints, then by phone | in Wati's shared inbox |
| Status | code ready | code ready, to be tried with a real account |

## Meta directly

Secrets: `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`. Webhook: `https://<project>.supabase.co/functions/v1/channel-whatsapp`, subscribed to "messages".

## Wati

1. Create the Wati account and connect a number that is not used in the WhatsApp app.
2. Create an API token (conversations) and copy the API address of the workspace.
3. In Supabase > Edge Functions > Secrets: `WHATSAPP_PROVIDER=wati`, `WATI_API_URL`, `WATI_API_TOKEN`, and a long random `CHANNEL_WEBHOOK_SECRET`.
4. In Wati, add a webhook for "Message Received": `https://<project>.supabase.co/functions/v1/channel-whatsapp?key=<CHANNEL_WEBHOOK_SECRET>`.
5. Switch off Wati's own chatbots and automatic replies, or customers get two answers.
6. Try: "hi", a booking, a location pin, a voice note, "agent".

Wati publishes the format of text messages only. Location, voice and photo are read with care and must be checked in step 6. Ask Wati to confirm that the chosen plan includes the API and webhooks.

When a customer writes "agent", the robot stops so the team can answer in Wati. It starts again when the customer writes "menu".

## The 24-hour rule

WhatsApp accepts ordinary messages only within 24 hours of the customer's last message. After 23 hours our messages go by SMS, so an SMS provider must be connected. To use WhatsApp there too, templates must first be approved by Meta (not built yet): driver on the way with PIN, driver arrived, trip cancelled, basket to approve, delivery on the way with code.
