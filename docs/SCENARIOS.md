# Critical scenarios

What can go wrong for a real person, what the app does, and what is still open.
Add a line when a new case is found; a rule in the database has a test in
`tests/supabase/security_test.sql` (number in brackets).

## Covered

| Scenario | What happens |
| --- | --- |
| The bus or plane is late and a ride is waiting on arrival | The passenger moves the pickup time: same price, within 3 hours of the first time, twice at most. The driver is told and may give the trip back. (65) |
| A driver accepted yesterday and is unreachable today | Reminder 60 minutes before. No sign of the driver 25 minutes before: other drivers are asked and the passenger is told. (65) |
| A driver passes near the pickup hours before a planned ride | No longer counted as an arrival. (65) |
| A phone goes flat while the driver is "online" | Offline after 10 minutes without a position, also when a ride is planned for later. |
| Nobody accepts | Wider search, the team is alerted, then cancelled and refunded after 20 minutes. |
| Power or network cut during a trip | The PIN, driver and plate stay on the phone; actions wait and are sent later; SOS opens an SMS. |
| Wrong person at the car | 4-digit PIN, blocked after 5 errors, security alert. |
| Passenger absent | Free waiting time, contact required, then no-show. The fee stays off until the Ministry of Commerce answers. |
| A shop loses power | Closed after 30 minutes, waiting orders refunded. |
| A bus driver forgets to end the line | The bus leaves the map after 2 minutes without a position, the run ends after 30. (63) |
| Bus fares out of date | Hidden after their last day: "Ask the fare". (63) |
| A service has no agreement in the country, or the agreement ends | Not shown, and refused by the server whatever the channel (app, WhatsApp, SMS). Trips already booked go on. (67) |
| Someone in another country needs help | The emergency numbers follow the country shown; without verified numbers, none of another country is given. |

## Open before real customers

| Risk | What is needed | Who |
| --- | --- | --- |
| Messages do not leave: reminders and replacements rely on phone notifications | Connect the SMS / WhatsApp provider; Firebase for the Android app | Owner (accounts), then team |
| Loss of the database | A paid Supabase plan with daily backups, and one restore rehearsed on a separate project | Owner, team |
| Tests on real customers' data | A production project apart from the test one, without test accounts | Team |
| A wave of users at rush hour | Load test of booking and dispatch before the pilot | Team |
| A serious accident or an SOS at night | A named person on call, with a phone, for each open city | Owner |
| Background position on real phones | Two or three phones of different brands tested on the road | Owner |
| Out of the app stores or blocked payment provider | The site keeps working in a browser; cash stays available | Covered in part |

## Docker

Not needed to go live. The site runs on Vercel, the database and functions on
Supabase, and GitHub builds and deploys. Docker only serves to run a copy of the
whole system on one's own computer (docs/LOCAL_DEV.md). It would become useful
if a country required hosting on its own servers.
