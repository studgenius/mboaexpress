# Booking by WhatsApp

The conversation (book, trip status, cancel, errands, team) lives in `supabase/functions/_shared/channels`. It reaches WhatsApp in one of two ways. A number can be connected to only one of them at a time.

| | Meta directly | Wati |
|---|---|---|
| Subscription | none | from $59 a month paid yearly, $69 monthly (3 users) |
| Messages | Meta's price | Wati's own price, on top |
| Team answers customers | in MboaExpress complaints, then by phone | in Wati's shared inbox |
| Status | code ready | code ready, to be tried with a real account |

## Meta directly (chosen on 24 December 2026)

No company is needed to start: an unverified business may write first to 250 different customers per 24 hours, with two numbers. Customers who write to us do not count. Verification (company papers) raises this to 2,000 and more.

1. **Account.** On business.facebook.com, create a business portfolio "MboaExpress". On developers.facebook.com, create an app of type Business and add the product WhatsApp.
2. **Try for free.** Meta gives a test number that can write to 5 phones you choose. Do steps 4 to 6 with it first.
3. **Real number.** A number that receives an SMS or a call and is **not** used in the WhatsApp app (delete that WhatsApp account first, or take a new SIM). Display name: MboaExpress.
4. **Permanent token.** Business settings > System users > add one (admin) > give it the app and the WhatsApp account > generate a token without expiry with `whatsapp_business_messaging` and `whatsapp_business_management`.
5. **Secrets**, in Supabase > Edge Functions > Secrets (never in the chat, never in GitHub files): `WHATSAPP_TOKEN` (step 4), `WHATSAPP_PHONE_NUMBER_ID` (WhatsApp > API setup), `WHATSAPP_APP_SECRET` (App settings > Basic), `WHATSAPP_VERIFY_TOKEN` (any long word you invent).
6. **Webhook.** WhatsApp > Configuration: address `https://<project>.supabase.co/functions/v1/channel-whatsapp`, the same verify token, then subscribe to **messages**.
7. **Go live.** App settings > Basic: privacy policy `/privacy` and data deletion `/delete-account` of the site, then switch the app to Live.
8. **Card.** Add a payment method to the WhatsApp account, for the messages beyond the free ones.
9. **Show the number.** Admin > Countries > Channels & safety: the WhatsApp number of the country.
10. **Try**: "hi", a booking, a location pin, "cancel".

**Price** (1 October 2026 rates): 1,000 free replies a month per number, then $0.004 per message in Cameroon and most of Africa. Check the current rate card before budgeting; the Caribbean, Côte d'Ivoire and Burkina Faso have to be looked up there.

`WHATSAPP_API_VERSION` is optional. The default is v25.0, usable until 29 July 2028.

## Wati

1. Create the Wati account and connect a number that is not used in the WhatsApp app.
2. Create an API token (conversations) and copy the API address of the workspace.
3. In Supabase > Edge Functions > Secrets: `WHATSAPP_PROVIDER=wati`, `WATI_API_URL`, `WATI_API_TOKEN`, and a long random `CHANNEL_WEBHOOK_SECRET`.
4. In Wati, add a webhook for "Message Received": `https://<project>.supabase.co/functions/v1/channel-whatsapp?key=<CHANNEL_WEBHOOK_SECRET>`.
5. Switch off Wati's own chatbots and automatic replies, or customers get two answers.
6. Try: "hi", a booking, a location pin, a voice note, "agent".

Wati publishes the format of text messages only. Location, voice and photo are read with care and must be checked in step 6. Ask Wati to confirm that the chosen plan includes the API and webhooks.

When a customer writes "agent", the robot stops so the team can answer in Wati. It starts again when the customer writes "menu".

## The 24-hour rule and templates

WhatsApp accepts ordinary messages only within 24 hours of the customer's last message. After 23 hours our messages use a template approved by Meta, or else go by SMS.

In WhatsApp Manager > Message templates, create these with category **Utility** and exactly this text. Example values are asked for each {{n}}. When all are approved, add the secret `WHATSAPP_TEMPLATES` = `on`. Meta may ask to file a text with a code under Authentication: in that case leave that one out, and its message goes by SMS.

| Name | Language | Text | Examples |
|---|---|---|---|
| `trip_driver_coming` | French | MboaExpress : {{1}} arrive ({{2}}). Votre code PIN est {{3}} : donnez-le au chauffeur au départ. | Eric, Toyota Yaris LT 482 AB, 4827 |
| `trip_driver_coming` | English | MboaExpress: {{1}} is coming ({{2}}). Your trip PIN is {{3}}: give it to the driver at pickup. | Eric, Toyota Yaris LT 482 AB, 4827 |
| `trip_driver_here` | French | MboaExpress : votre chauffeur est arrivé à {{1}}. Code PIN {{2}}. | Akwa, 4827 |
| `trip_driver_here` | English | MboaExpress: your driver has arrived at {{1}}. PIN {{2}}. | Akwa, 4827 |
| `trip_cancelled` | French | MboaExpress : votre course a été annulée. Réservez à nouveau quand vous voulez. | - |
| `trip_cancelled` | English | MboaExpress: your trip was cancelled. Book again any time. | - |
| `order_basket_ready` | French | MboaExpress : le panier {{1}} est prêt : {{2}} d'articles (+ {{3}} livraison et service). Répondez OK pour accepter, ou ouvrez l'application pour voir les photos. | MX-1042, 12500 FCFA, 1500 |
| `order_basket_ready` | English | MboaExpress: basket for {{1}} is ready: {{2}} of goods (+ {{3}} delivery and service). Reply OK to approve, or open the app to see the photos. | MX-1042, 12500 FCFA, 1500 |
| `order_on_the_way` | French | MboaExpress : la commande {{1}} est en route. Code de livraison : {{2}}. | MX-1042, 4827 |
| `order_on_the_way` | English | MboaExpress: errand {{1}} is on its way. Delivery code: {{2}}. | MX-1042, 4827 |
