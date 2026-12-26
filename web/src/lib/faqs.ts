// The help articles: shown in Help & support, and what Awa answers from.
import type { Content } from '@/lib/place';

export interface Faq { q: string; a: string }

export const DRIVER_FAQS: Faq[] = [
  { q: 'How do I fill my taxi with several passengers?', a: 'On the Requests page, the Shared taxi card shows the people going your way and how many minutes each one adds. Tap Accept: the app puts all the stops in the best order. When somebody gets in from the street, tap +, and − when they get out, so that the free seats are right. Each passenger gives you their own PIN.' },
  { q: 'What is a trip with nights?', a: 'You drive the passenger to another city, stay there and bring them back. Before you accept, the request shows the number of nights and who pays your room and meals. If the passenger asks for more nights during the trip, you are free to say no.' },
  { q: 'What do I earn with a shared taxi?', a: 'Each person pays their own fare, and a long trip counts as two fares or more. We take our usual commission on the passengers of the app only. What people from the street pay you is yours.' },
  { q: 'How do I get verified, and how long does it take?', a: 'Complete Verification (identity and licence), then My vehicle (details and six photos) and submit. An AI assistant checks the photos within minutes, our compliance team reviews within 1–2 working days, then your dossier is sent to the transport authority. Its decision usually takes a few working days. You can follow every step on the Verification page.' },
  { q: 'Why can I not edit My vehicle any more?', a: 'From the moment you submit, your details are locked so that what the authority approves is exactly what you drive. If something changes (new vehicle, new plate, renewed insurance), use “Request a change” on My vehicle: the team unlocks it and the new version is verified again.' },
  { q: 'How does commission work? Is a pass worth it?', a: 'By default you pay the service commission on each trip (10% on moto and car rides in town, 15–20% on other services). A day or week pass, paid from your wallet, lowers it to 5% while it runs. The Driver plan page compares the options using your real fares from the last 7 days.' },
  { q: 'A passenger paid cash. What do I do?', a: 'At the end of the trip, collect the fare shown and tap “Cash received” on the trip summary. The passenger’s app updates at once. Never accept more than the fare shown. You keep the cash; our commission and the tax are taken from your wallet. If you owe too much, cash trips pause until you top up; trips paid in the app continue.' },
  { q: 'What is the proof of booking?', a: 'A page that shows the ride was booked in advance: when, by whom, from where to where, and your plate. Open the current trip and press Proof of booking if the police or the transport authority checks you. It also opens without network once the trip is on your phone.' },
  { q: 'Can my car be refused because of its age?', a: 'In some countries, yes. The rules of your country are on this page, and the app checks the year and the seats of your vehicle when you send your file.' },
  { q: 'What if I cannot do a trip I accepted?', a: 'Give it back in the app and say why: another driver is called at once. Once in a while is normal. If too many of your trips are given back or cancelled, the team calls you before deciding anything. Never ask a passenger to cancel and pay you outside the app: you both lose the protection of the PIN, SOS and receipt.' },
  { q: "How long do I wait at the pickup?", a: "Until the countdown on your trip ends: it starts when you arrive, or at the booked time if you are early, and at landing for an airport pickup. Call or write to the passenger while you wait. When the time is over, tap “The passenger did not come”: you are free at once for another ride and it does not count against you." },
  { q: 'A passenger did not pay or ran off.', a: 'Do not chase them. Report it from Complaints (category Payment or Passenger) with the trip selected. If you were threatened, report it in Safety too and call [police].' },
  { q: 'Why do I need the passenger’s PIN?', a: 'It proves the person in your car is the one who booked. The trip cannot start without it. Ask the passenger to read it from their app; never accept it by message from someone else.' },
  { q: 'Why did my trip complete on its own?', a: 'When your car reaches the drop-off (within about 150 m), the trip completes automatically so you do not have to touch the phone while driving. Your earning is recorded the same way.' },
  { q: 'I think a rating is unfair.', a: 'One rating has little weight: your score uses your last 50 reviews. If a rating breaks the rules (insults, discrimination, revenge for a refused request), report it from Complaints with the category Rating.' },
  { q: 'How do I become a Deluxe chauffeur?', a: 'Deluxe needs a recent high-end vehicle in excellent condition and a strong rating. Contact the team from the chat: an admin approves Deluxe chauffeurs after an inspection.' },
  { q: 'My account is restricted. Why?', a: 'Usually an expired document, a serious incident under review or a very low rating. The reason appears on your Verification page or in Complaints. Fix the document or reply to the team to restore access.' },
];

export const PARTNER_FAQS: Faq[] = [
  { q: 'How do I start selling?', a: 'Set up your business in My business: kind of business, address, contact and the questions for your kind of shop. Our team prepares your partnership contract; you get an SMS when it is ready. Read it, accept it with your signature, add your products and open the shop.' },
  { q: 'How do orders work?', a: 'A new order appears in Orders. Accept it (or say you cannot, and the customer is refunded in full), prepare it within your preparation time, then press Ready for pick-up. An MboaExpress courier collects it and delivers it with the customer’s 4-digit code.' },
  { q: 'When and how am I paid?', a: 'At each delivery your share (the goods minus the commission in your contract) is added to your balance in Money. Ask for a payout to [mobile] from the minimum shown; our team sends it and records the transaction id. Delivery fees are paid by the customer and go to the courier and MboaExpress.' },
  { q: 'I sell alcohol, tobacco or medicines. What are the rules?', a: 'Mark alcohol and tobacco as 18+ in Products: the customer must confirm they are an adult and the courier checks an ID at the door. Pharmacies mark prescription medicines as Rx: they are shown in the app but sold only at the pharmacy, on prescription.' },
  { q: 'Can I close the shop for a while?', a: 'Yes. Use the Shop open switch at the top of My business to close; customers then see the shop as closed. Untick Available on any product that runs out.' },
  { q: 'Who sees my customers’ details?', a: 'You see what you need to prepare the order. You may use customers’ details only for their order, not for your own marketing, and must not keep them longer than needed. The rule: [law].' },
  { q: 'Can I book rides with this account?', a: 'No. A business account runs the shop only. For rides, errands and orders, use a personal MboaExpress account.' },
];

export const SAFETY_FAQS: Faq[] = [
  { q: 'How do I book a ride to the airport or another city?', a: 'Type it like any address: “Where are you going?” accepts an airport or a city, or tap Airport or Another city under the addresses. The app then shows the fixed prices. To the airport, take a normal car or moto and enter your flight time: we tell you when to leave. When you land, you can also choose Airport transfer: a supplement, and the driver follows your flight and waits longer. For another city, choose when you leave.' },
  { q: 'How does the shared taxi work?', a: 'You pay for your seat, not for the car. Up to 4 people share the taxi. The price is one official fare for each person; a long trip counts as two fares, sometimes three. The app shows it before you confirm, then the seats left and your latest arrival time. A new passenger is taken only if everybody still arrives in time.' },
  { q: 'How do I go to another city, for example Douala to Kribi?', a: 'Enter the two addresses. Choose one way, back the same day, or with nights there. Then choose a car with its driver, fuel and tolls included, or a driver for your own car: you pay the fuel and the tolls. The price is shown before you confirm.' },
  { q: 'Can the driver stay with me for several days?', a: 'Yes, up to 14 nights. His room and meals are in the price, or you give them and pay less. During the trip you can ask him to stay longer: he accepts or declines in the app, and you see the price before you ask.' },
  { q: 'How do I hire a taxi by the hour?', a: 'Tap By the hour on the home page. Say where the driver meets you, for how many hours (one at least), and choose a yellow taxi or a private car with its driver. The driver stays with you, with as many stops as you like in the same city. The price is shown before you confirm.' },
  { q: 'How do I get a private driver or a Deluxe car?', a: 'Enter your route: Private driver and Deluxe are shown with the other cars, beside their prices. Deluxe is for members: tap it to join, then your trip continues.' },
  { q: 'How do I know I am getting into the right vehicle?', a: 'Before you get in, check that the plate number, the vehicle type and the driver’s name match what the app shows. Ask the driver to say your name rather than giving it yourself. Never get into a car or onto a moto that does not match.' },
  { q: 'Should I tell someone about my trip?', a: 'Yes, especially at night or on long trips. Share your trip from the Current ride screen, or tell someone in your Ubuntu Circle where you are going and when you expect to arrive.' },
  { q: 'Someone asked for my Mobile Money PIN or a code I received. What should I do?', a: 'Never share it. MboaExpress and its drivers will never ask for your Mobile Money PIN, password or the code sent to you by SMS. If anyone asks, end the conversation and report it from Complaints: our security team is alerted automatically.' },
  { q: 'The driver asks for more money than the fare shown. Do I have to pay?', a: 'No. The fare is fixed before you confirm. Pay only the amount in the app, or through the app. If a driver insists, pay nothing extra, note the plate and report it after the trip.' },
  { q: "Do I pay before or after the ride?", a: "With your wallet or a card you pay when you book, and the money comes back if no driver is found. In cash you pay the driver at the end of the ride." },
  { q: "What happens if I am late or do not come?", a: "The app shows how long your driver waits, and warns you before the end. After that the driver may leave. If the ride was paid in advance, the fee shown when you booked may go to the driver, and the rest returns to your wallet. After several missed rides you pay in advance for 30 days." },
  { q: 'How do I ride a moto-taxi safely?', a: 'Always wear a helmet and keep it fastened. One passenger per moto, no heavy luggage, hold on firmly and keep both feet on the footrests. Do not use your phone while riding. If the driver rides dangerously, ask to stop in a busy, lit place and end the trip.' },
  { q: 'Is it safe to travel at night?', a: 'Wait indoors until the app shows the driver has arrived, share your trip with someone you trust, and sit in the back seat of a car. Prefer well-lit pickup points such as a shop, a pharmacy or a petrol station.' },
  { q: 'What should I do in an emergency during a trip?', a: 'If you are in danger, call for help first: [emergency]. Then press SOS in the Safety center so our safety team gets your location. If you can, ask the driver to stop in a public place and get out.' },
  { q: 'Who checks that MboaExpress follows the law of my country?', a: 'The transport and data authorities of each country. A service opens to the public only after their written agreement. The rules that apply where you are, with their source, are on this page.' },
  { q: 'What does my driver see about me?', a: 'Your name, pickup and destination. Your phone number and other contact details are only shown to the driver of your current trip, while the trip is under way.' },
  { q: 'I left something in the vehicle. How do I get it back?', a: 'Send a complaint as soon as possible with the date, the route and what you lost. We contact the driver for you and arrange how to get it back.' },
  { q: 'How do I report a safety problem after the trip?', a: 'Use Complaints and choose a safety category. Describe what happened, when and where. For a crime, also report it to the police or gendarmerie.' },
];

export const PARCEL_FAQS: Faq[] = [
  { q: "What are parcels from abroad?", a: "A way for family abroad to send you a parcel. The sender books in the app and drops it at the depot of a partner freight forwarder. The forwarder ships it and handles customs. Then an MboaExpress courier brings it to your door, or you collect it at the depot [in]." },
  { q: "How do I send a parcel [to]?", a: "Open Parcels from abroad and press Book a parcel. Choose the forwarder, describe the contents and give the name and phone of the person receiving. Then take the parcel to the depot shown, with the reference written on it." },
  { q: "What does a parcel cost, and who pays?", a: "There are three parts. The sender pays the freight to the forwarder at drop-off, by weight. The delivery and service fee [in] is shown before booking: the sender can pay it at once, or leave it to the person receiving. Customs duties, if any, are paid by the person receiving." },
  { q: "How long does a parcel take?", a: "By air, about a week. By sea, 4 to 8 weeks. These are estimates: the forwarder’s departure days and customs can add time. Both of you can follow each step with the tracking link." },
  { q: "Who handles customs?", a: "The forwarder and its licensed customs broker. MboaExpress does not clear goods. When the parcel arrives, the duties, if any, appear in the app before you pay. Declare the true contents and value: a false declaration can block the parcel." },
  { q: "What can I not send?", a: "Weapons, drugs, currency, medicines without a prescription and dangerous goods such as aerosols, loose lithium batteries and flammable products. The forwarder checks the parcel at drop-off and can refuse it. Ask the forwarder first if you are not sure." },
  { q: "How do I receive my parcel safely?", a: "You get a 4-digit code in the app. Look at the parcel first, then give the code to the courier at your door or at the depot counter. Never send the code by message: whoever has it can collect the parcel." },
  { q: "Can I cancel a parcel I booked?", a: "Yes, until the forwarder has received it. The fees you paid in the app go back to your wallet. After that, contact the forwarder." },
  { q: "My parcel is late, held or damaged. What do I do?", a: "Open the parcel in the app: if it is held, the reason is shown. If it is damaged, take photos before you give the code. Then send us a complaint with the parcel reference. We contact the forwarder with you." },
];

export const ADMIN_FAQS: Faq[] = [
  { q: 'How do I approve a driver?', a: 'Open Driver verification, choose the file and check the photo, the licence and the vehicle papers. Then approve it, or ask for what is missing.' },
  { q: 'Where do I change the fares?', a: 'Open Pricing. The change applies to new trips only, never to a trip already booked.' },
  { q: 'Where do I answer complaints?', a: 'Open Complaints. The requests sent from the chat with Awa arrive there too. Safety comes first.' },
  { q: 'How do I protect my admin account?', a: 'Turn on two-step verification in Settings. Then a stolen password is not enough to open the admin pages.' },
  { q: 'How do I open or close a service in a country?', a: 'Open Countries & rollout, choose the country, then Services, and switch it on or off. The app shows only what is open.' },
];

/** The answers for this account and this country. */
export function faqsFor(role: string | undefined, c: Content | null | undefined): Faq[] {
  const list = role === 'driver' ? DRIVER_FAQS : role === 'partner' ? PARTNER_FAQS : role === 'admin' ? ADMIN_FAQS : SAFETY_FAQS;
  // No moto-taxis in this country: nothing about helmets.
  return list.filter((f) => !/moto-taxi/.test(f.q) || (c?.country.motos !== false && c?.country.services.moto !== false));
}
