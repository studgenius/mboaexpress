-- Companies on MboaExpress: a contract read and signed in the app, then a code the
-- staff use so that their work trips reach the company's monthly statement.
-- Each trip is still paid when it is taken (cash, mobile money, wallet, card):
-- MboaExpress gives no credit and holds no company money.
CREATE TABLE IF NOT EXISTS public.business_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  rccm text NOT NULL DEFAULT '', niu text NOT NULL DEFAULT '', address text NOT NULL DEFAULT '', city text NOT NULL DEFAULT '',
  contact_name text NOT NULL DEFAULT '', contact_title text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '',
  staff int NOT NULL DEFAULT 1 CHECK (staff BETWEEN 1 AND 100000),
  language text NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'en')),
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered', 'signed', 'active', 'declined', 'closed')),
  code text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE SEQUENCE IF NOT EXISTS public.business_contract_ref_seq;
CREATE TABLE IF NOT EXISTS public.business_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.business_accounts(id) ON DELETE CASCADE,
  version int NOT NULL, reference text NOT NULL UNIQUE, language text NOT NULL, body text NOT NULL, body_hash text NOT NULL,
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered', 'signed', 'active', 'declined', 'superseded', 'closed')),
  sign_name text, sign_title text, signature text, signed_by uuid, signed_at timestamptz,
  counter_name text, counter_title text, counter_by uuid, counter_at timestamptz, answer text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (business_id, version));
CREATE TABLE IF NOT EXISTS public.business_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.business_accounts(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS business_members_business ON public.business_members (business_id);
ALTER TABLE public.business_trips ADD COLUMN IF NOT EXISTS business_id uuid REFERENCES public.business_accounts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS business_trips_business ON public.business_trips (business_id, created_at DESC) WHERE business_id IS NOT NULL;
ALTER TABLE public.business_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_accounts, public.business_contracts, public.business_members FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.business_accounts, public.business_contracts, public.business_members TO service_role;

-- A signed text never changes, whoever asks.
CREATE OR REPLACE FUNCTION public.business_contract_fixed() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.body_hash IS DISTINCT FROM OLD.body_hash OR NEW.reference IS DISTINCT FROM OLD.reference
     OR (OLD.signed_at IS NOT NULL AND (NEW.signature, NEW.sign_name, NEW.sign_title, NEW.signed_at) IS DISTINCT FROM (OLD.signature, OLD.sign_name, OLD.sign_title, OLD.signed_at)) THEN
    RAISE EXCEPTION 'CONTRACT_FIXED';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS business_contract_fixed ON public.business_contracts;
CREATE TRIGGER business_contract_fixed BEFORE UPDATE ON public.business_contracts FOR EACH ROW EXECUTE FUNCTION public.business_contract_fixed();

CREATE OR REPLACE FUNCTION public.business_text(p_value text, p_max int) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT left(btrim(regexp_replace(coalesce(p_value, ''), '[<>*#[:cntrl:]]', '', 'g')), p_max); $$;

CREATE OR REPLACE FUNCTION public.business_contract_body(a business_accounts, p_ref text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c jsonb := coalesce((SELECT value -> 'company' FROM app_settings WHERE key = 'vendors'), '{}'); fr boolean := a.language <> 'en'; todo text := CASE WHEN a.language <> 'en' THEN '[à compléter]' ELSE '[to be completed]' END;
BEGIN
  IF fr THEN RETURN format($t$# Contrat de déplacements professionnels

Référence %1$s, établi le %2$s.

## Entre
**%3$s**, %4$s, RCCM %5$s, NIU %6$s, représentée par %7$s, ci-après « MboaExpress »,

et **%8$s**, %9$s, RCCM %10$s, NIU %11$s, représentée par %12$s, %13$s, ci-après « l’Entreprise ».

## 1. Objet
MboaExpress permet au personnel de l’Entreprise de réserver ses déplacements professionnels dans l’application, au prix affiché avant chaque réservation, et remet à l’Entreprise un relevé mensuel de ces courses.

## 2. Accès du personnel
Après la contre-signature, l’Entreprise reçoit un code. Chaque personne le saisit une fois dans son propre compte. L’Entreprise peut retirer une personne ou changer le code à tout moment. Elle ne le communique qu’à son personnel.

## 3. Prix et paiement
Le prix est celui de l’application au moment de la réservation. L’accès au service pour l’Entreprise est gratuit. **Chaque course est payée au moment où elle est faite**, par la personne qui voyage ou par l’Entreprise, avec un moyen de paiement proposé dans l’application. Le présent contrat ne donne aucun crédit. Un paiement mensuel sur facture demande un avenant écrit et signé.

## 4. Relevé mensuel
Le relevé indique la date, la personne, le trajet par quartier, le prix et le paiement des courses marquées « Pour le travail ». Il ne remplace pas une facture fiscale. Les courses personnelles n’y figurent jamais.

## 5. Sécurité et assurance
Les chauffeurs sont vérifiés avant leur première course. Chaque course commence avec un code PIN connu du passager. Les règles de sécurité, d’assistance et de réclamation de l’application s’appliquent à toutes les courses.

## 6. Données personnelles
Les parties respectent la loi n° 2024/017 du 23 décembre 2024 relative à la protection des données à caractère personnel. L’Entreprise informe son personnel que ses courses professionnelles figurent sur le relevé, et n’utilise celui-ci que pour gérer ses frais de déplacement. Chaque personne peut quitter le compte de l’Entreprise à tout moment.

## 7. Responsabilité
MboaExpress met en relation les passagers et des chauffeurs indépendants. Chaque partie répond des dommages directs causés par ses propres manquements. Aucune clause ne limite les droits d’une personne blessée ni les obligations d’ordre public.

## 8. Durée et fin
Le contrat dure un an à compter de la contre-signature et se renouvelle par périodes d’un an. Chaque partie peut y mettre fin par écrit avec un préavis de 30 jours, ou sans préavis en cas de fraude ou de mise en danger.

## 9. Droit applicable
Le droit camerounais s’applique. Les parties cherchent d’abord une solution amiable pendant 30 jours. À défaut, les tribunaux de Douala sont compétents.

## 10. Signature électronique
Les parties acceptent de signer ce contrat dans l’application. Le nom, la fonction, la date et l’empreinte numérique du texte font preuve de leur accord. Le signataire déclare avoir le pouvoir d’engager l’Entreprise.
$t$, p_ref, to_char(now() AT TIME ZONE 'Africa/Douala', 'DD/MM/YYYY'), coalesce(nullif(c ->> 'name', ''), 'MboaExpress'), concat_ws(', ', nullif(c ->> 'city', ''), nullif(c ->> 'country', '')), coalesce(nullif(c ->> 'rccm', ''), todo), coalesce(nullif(c ->> 'niu', ''), todo),
      coalesce(nullif(concat_ws(', ', nullif(c ->> 'signatory', ''), nullif(c ->> 'signatory_title', '')), ''), todo), a.name, concat_ws(', ', nullif(a.address, ''), a.city), coalesce(nullif(a.rccm, ''), 'non communiqué'), coalesce(nullif(a.niu, ''), 'non communiqué'), a.contact_name, a.contact_title);
  END IF;
  RETURN format($t$# Business travel contract

Reference %1$s, drawn up on %2$s.

## Between
**%3$s**, %4$s, RCCM %5$s, NIU %6$s, represented by %7$s, hereafter “MboaExpress”,

and **%8$s**, %9$s, RCCM %10$s, NIU %11$s, represented by %12$s, %13$s, hereafter “the Company”.

## 1. Purpose
MboaExpress lets the Company’s staff book their work trips in the app, at the price shown before each booking, and gives the Company a monthly statement of these trips.

## 2. Staff access
After the countersignature, the Company receives a code. Each person enters it once in their own account. The Company can remove a person or change the code at any time. It gives the code to its staff only.

## 3. Price and payment
The price is the one shown in the app when the trip is booked. Access is free for the Company. **Each trip is paid when it is taken**, by the person travelling or by the Company, with a payment method offered in the app. This contract gives no credit. Monthly payment by invoice requires a written and signed amendment.

## 4. Monthly statement
The statement shows the date, the person, the route by district, the price and the payment of the trips marked “For work”. It does not replace a tax invoice. Personal trips never appear on it.

## 5. Safety and insurance
Drivers are checked before their first trip. Each trip starts with a PIN known to the passenger. The safety, assistance and complaint rules of the app apply to all trips.

## 6. Personal data
The parties comply with Law No. 2024/017 of 23 December 2024 on personal data protection. The Company tells its staff that their work trips appear on the statement, and uses it only to manage travel expenses. Each person can leave the Company’s account at any time.

## 7. Liability
MboaExpress connects passengers with independent drivers. Each party answers for direct damage caused by its own failings. No clause limits the rights of an injured person or mandatory legal duties.

## 8. Term and end
The contract runs for one year from the countersignature and renews for one-year periods. Either party may end it in writing with 30 days’ notice, or without notice in case of fraud or danger.

## 9. Governing law
Cameroonian law applies. The parties first seek an amicable solution for 30 days. Failing that, the courts of Douala have jurisdiction.

## 10. Electronic signature
The parties agree to sign this contract in the app. The name, position, date and digital fingerprint of the text are proof of their agreement. The person signing declares that they have the power to commit the Company.
$t$, p_ref, to_char(now() AT TIME ZONE 'Africa/Douala', 'DD/MM/YYYY'), coalesce(nullif(c ->> 'name', ''), 'MboaExpress'), concat_ws(', ', nullif(c ->> 'city', ''), nullif(c ->> 'country', '')), coalesce(nullif(c ->> 'rccm', ''), todo), coalesce(nullif(c ->> 'niu', ''), todo),
      coalesce(nullif(concat_ws(', ', nullif(c ->> 'signatory', ''), nullif(c ->> 'signatory_title', '')), ''), todo), a.name, concat_ws(', ', nullif(a.address, ''), a.city), coalesce(nullif(a.rccm, ''), 'not given'), coalesce(nullif(a.niu, ''), 'not given'), a.contact_name, a.contact_title);
END $$;

CREATE OR REPLACE FUNCTION public.my_business() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a business_accounts%ROWTYPE; c business_contracts%ROWTYPE; m record;
BEGIN
  SELECT * INTO a FROM business_accounts WHERE owner_id = auth.uid();
  IF FOUND THEN
    SELECT * INTO c FROM business_contracts WHERE business_id = a.id ORDER BY version DESC LIMIT 1;
    RETURN jsonb_build_object('role', 'owner', 'account', to_jsonb(a) - 'owner_id' - 'updated_at',
      'contract', to_jsonb(c) - 'signed_by' - 'counter_by' - 'business_id',
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'since', b.joined_at, 'me', p.id = auth.uid()) ORDER BY b.joined_at), '[]') FROM business_members b JOIN profiles p ON p.id = b.user_id WHERE b.business_id = a.id));
  END IF;
  SELECT b.id, b.name INTO m FROM business_members x JOIN business_accounts b ON b.id = x.business_id WHERE x.user_id = auth.uid() AND b.status = 'active';
  IF FOUND THEN RETURN jsonb_build_object('role', 'member', 'account', jsonb_build_object('id', m.id, 'name', m.name, 'status', 'active')); END IF;
  RETURN NULL;
END $$;

-- The details of the company; each change before the signature writes a new contract.
CREATE OR REPLACE FUNCTION public.business_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a business_accounts%ROWTYPE; ver int; ref text; txt text;
BEGIN
  IF auth.uid() IS NULL OR is_isolated(auth.uid()) OR NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'customer') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(business_text(p ->> 'name', 80)) < 2 OR length(business_text(p ->> 'contact_name', 80)) < 3 OR length(business_text(p ->> 'contact_title', 80)) < 2 OR length(business_text(p ->> 'city', 60)) < 2
     OR coalesce(p ->> 'email', '') !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' OR length(regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'INCOMPLETE: fill in the company, the city, the person who signs, the email and the phone'; END IF;
  SELECT * INTO a FROM business_accounts WHERE owner_id = auth.uid() FOR UPDATE;
  IF a.id IS NOT NULL AND a.status IN ('signed', 'active') THEN RAISE EXCEPTION 'SIGNED: this contract is already signed'; END IF;
  INSERT INTO business_accounts AS b (owner_id, name, rccm, niu, address, city, contact_name, contact_title, email, phone, staff, language)
  VALUES (auth.uid(), business_text(p ->> 'name', 80), business_text(p ->> 'rccm', 40), business_text(p ->> 'niu', 40), business_text(p ->> 'address', 120), business_text(p ->> 'city', 60), business_text(p ->> 'contact_name', 80), business_text(p ->> 'contact_title', 80),
    left(p ->> 'email', 120), business_text(p ->> 'phone', 24), CASE WHEN p ->> 'staff' ~ '^[0-9]{1,5}$' THEN greatest(1, (p ->> 'staff')::int) ELSE 1 END, CASE WHEN p ->> 'language' = 'en' THEN 'en' ELSE 'fr' END)
  ON CONFLICT (owner_id) DO UPDATE SET name = EXCLUDED.name, rccm = EXCLUDED.rccm, niu = EXCLUDED.niu, address = EXCLUDED.address, city = EXCLUDED.city, contact_name = EXCLUDED.contact_name, contact_title = EXCLUDED.contact_title,
    email = EXCLUDED.email, phone = EXCLUDED.phone, staff = EXCLUDED.staff, language = EXCLUDED.language, status = 'offered', updated_at = now()
  RETURNING * INTO a;
  SELECT coalesce(max(version), 0) + 1 INTO ver FROM business_contracts WHERE business_id = a.id;
  IF ver > 20 THEN RAISE EXCEPTION 'TOO_MANY: write to the team to change this contract'; END IF;
  UPDATE business_contracts SET status = 'superseded' WHERE business_id = a.id AND status = 'offered';
  ref := 'MBX-ENT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('business_contract_ref_seq')::text, 5, '0');
  txt := business_contract_body(a, ref);
  INSERT INTO business_contracts (business_id, version, reference, language, body, body_hash) VALUES (a.id, ver, ref, a.language, txt, encode(sha256(convert_to(txt, 'UTF8')), 'hex'));
  RETURN my_business();
END $$;

CREATE OR REPLACE FUNCTION public.business_sign(p_contract uuid, p_hash text, p_name text, p_title text, p_signature text, p_agree boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c business_contracts%ROWTYPE; a business_accounts%ROWTYPE;
BEGIN
  SELECT * INTO c FROM business_contracts WHERE id = p_contract FOR UPDATE;
  SELECT * INTO a FROM business_accounts WHERE id = c.business_id AND owner_id = auth.uid();
  IF a.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'offered' THEN RAISE EXCEPTION 'NOT_AVAILABLE: this contract is not waiting for your signature'; END IF;
  IF p_hash IS DISTINCT FROM c.body_hash THEN RAISE EXCEPTION 'CHANGED: the text changed, read it again'; END IF;
  IF NOT coalesce(p_agree, false) THEN RAISE EXCEPTION 'AGREE: confirm that you can sign for the company'; END IF;
  IF length(business_text(p_name, 80)) < 3 OR length(business_text(p_title, 80)) < 2 OR lower(business_text(p_signature, 80)) <> lower(business_text(p_name, 80)) THEN RAISE EXCEPTION 'SIGNATURE: write your full name the same way in both boxes'; END IF;
  UPDATE business_contracts SET status = 'signed', sign_name = business_text(p_name, 80), sign_title = business_text(p_title, 80), signature = business_text(p_signature, 80), signed_by = auth.uid(), signed_at = now() WHERE id = c.id;
  UPDATE business_accounts SET status = 'signed', updated_at = now() WHERE id = a.id;
  RETURN my_business();
END $$;

CREATE OR REPLACE FUNCTION public.business_new_code(p_business uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE k text; abc text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea; i int;
BEGIN
  b := decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'); k := '';
  FOR i IN 0 .. 9 LOOP k := k || substr(abc, get_byte(b, CASE WHEN i < 6 THEN i ELSE i + 10 END) % 31 + 1, 1); END LOOP;
  UPDATE business_accounts SET code = k, updated_at = now() WHERE id = p_business AND status = 'active';
  RETURN k;
END $$;
CREATE OR REPLACE FUNCTION public.business_change_code() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM business_new_code(id) FROM business_accounts WHERE owner_id = auth.uid() AND status = 'active';
  RETURN my_business();
END $$;

CREATE OR REPLACE FUNCTION public.business_join(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a business_accounts%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR is_isolated(auth.uid()) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM business_accounts WHERE code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) AND status = 'active';
  IF a.id IS NULL THEN RAISE EXCEPTION 'WRONG_CODE: this code is not valid. Ask your company'; END IF;
  INSERT INTO business_members (user_id, business_id) VALUES (auth.uid(), a.id) ON CONFLICT (user_id) DO UPDATE SET business_id = EXCLUDED.business_id, joined_at = CASE WHEN business_members.business_id = EXCLUDED.business_id THEN business_members.joined_at ELSE now() END;
  RETURN my_business();
END $$;
CREATE OR REPLACE FUNCTION public.business_leave(p_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM business_members m WHERE m.user_id = coalesce(p_user, auth.uid())
    AND (m.user_id = auth.uid() OR EXISTS (SELECT 1 FROM business_accounts a WHERE a.id = m.business_id AND a.owner_id = auth.uid()));
  RETURN my_business();
END $$;

-- The statement: work trips only, by district, never an exact address.
CREATE OR REPLACE FUNCTION public.business_statement(p_month date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', left(r.id::text, 8), 'at', coalesce(r.completed_at, r.created_at), 'who', p.full_name, 'from', split_part(r.pickup, ',', 1), 'to', split_part(r.destination, ',', 1),
      'service', r.service_type, 'vehicle', r.vehicle_type, 'fare', r.fare, 'payment', r.payment_method, 'paid', r.payment_status = 'paid') ORDER BY coalesce(r.completed_at, r.created_at)), '[]')
  FROM business_accounts a JOIN business_trips t ON t.business_id = a.id JOIN ride_requests r ON r.id = t.ride_id AND r.status = 'completed' LEFT JOIN profiles p ON p.id = r.user_id
  WHERE a.owner_id = auth.uid() AND a.status IN ('active', 'closed') AND coalesce(r.completed_at, r.created_at) >= (date_trunc('month', p_month::timestamp) AT TIME ZONE 'Africa/Douala')
    AND coalesce(r.completed_at, r.created_at) < ((date_trunc('month', p_month::timestamp) + interval '1 month') AT TIME ZONE 'Africa/Douala');
$$;

CREATE OR REPLACE FUNCTION public.admin_businesses() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('account', to_jsonb(a) - 'owner_id' - 'code', 'contract', (SELECT to_jsonb(c) - 'signed_by' - 'counter_by' FROM business_contracts c WHERE c.business_id = a.id ORDER BY version DESC LIMIT 1),
      'members', (SELECT count(*) FROM business_members m WHERE m.business_id = a.id)) ORDER BY a.status = 'signed' DESC, a.updated_at DESC), '[]') FROM business_accounts a);
END $$;
CREATE OR REPLACE FUNCTION public.admin_answer_business(p_contract uuid, p_accept boolean, p_name text, p_title text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c business_contracts%ROWTYPE; a business_accounts%ROWTYPE; en boolean; co jsonb := (SELECT value -> 'company' FROM app_settings WHERE key = 'vendors');
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM business_contracts WHERE id = p_contract FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'signed' THEN RAISE EXCEPTION 'NOT_AVAILABLE: this contract is not waiting for an answer'; END IF;
  SELECT * INTO a FROM business_accounts WHERE id = c.business_id;
  IF p_accept THEN
    IF length(business_text(p_name, 80)) < 3 OR length(business_text(p_title, 80)) < 2 THEN RAISE EXCEPTION 'SIGNATURE: write your full name and your position'; END IF;
    -- Without a registered company MboaExpress cannot commit itself; only the test project may try it.
    IF coalesce(co ->> 'rccm', '') = '' AND NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb) THEN RAISE EXCEPTION 'NOT_REGISTERED: enter the RCCM of MboaExpress first, then ask the company to sign the updated text'; END IF;
    UPDATE business_contracts SET status = 'closed' WHERE business_id = a.id AND status = 'active';
    UPDATE business_contracts SET status = 'active', counter_name = business_text(p_name, 80), counter_title = business_text(p_title, 80), counter_by = auth.uid(), counter_at = now() WHERE id = c.id;
    UPDATE business_accounts SET status = 'active', updated_at = now() WHERE id = a.id;
    PERFORM business_new_code(a.id);
    IF a.owner_id IS NOT NULL THEN INSERT INTO business_members (user_id, business_id) VALUES (a.owner_id, a.id) ON CONFLICT (user_id) DO UPDATE SET business_id = EXCLUDED.business_id; END IF;
  ELSE
    IF length(business_text(p_reason, 300)) < 5 THEN RAISE EXCEPTION 'REASON: say why, the company will read it'; END IF;
    UPDATE business_contracts SET status = 'declined', answer = business_text(p_reason, 300), counter_by = auth.uid(), counter_at = now() WHERE id = c.id;
    UPDATE business_accounts SET status = 'declined', updated_at = now() WHERE id = a.id;
  END IF;
  IF a.owner_id IS NOT NULL THEN
    en := user_is_english(a.owner_id);
    PERFORM push_notify(a.owner_id, CASE WHEN p_accept THEN CASE WHEN en THEN 'Your company account is open' ELSE 'Votre compte entreprise est ouvert' END ELSE CASE WHEN en THEN 'About your company contract' ELSE 'À propos de votre contrat entreprise' END END,
      CASE WHEN p_accept THEN CASE WHEN en THEN 'Share the code with your staff.' ELSE 'Partagez le code avec votre personnel.' END ELSE business_text(p_reason, 150) END, '/?open=company', 'company', 1440);
    PERFORM call_function('push-send');
  END IF;
  RETURN admin_businesses();
END $$;
CREATE OR REPLACE FUNCTION public.admin_close_business(p_business uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE business_accounts SET status = 'closed', code = NULL, updated_at = now() WHERE id = p_business AND status = 'active';
  UPDATE business_contracts SET status = 'closed' WHERE business_id = p_business AND status = 'active';
  DELETE FROM business_members WHERE business_id = p_business;
  RETURN admin_businesses();
END $$;
CREATE OR REPLACE FUNCTION public.set_trip_purpose(p_ride uuid, p_business boolean, p_company text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE b record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = p_ride AND user_id = auth.uid()) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(p_business, false) THEN DELETE FROM business_trips WHERE ride_id = p_ride AND user_id = auth.uid(); RETURN; END IF;
  SELECT a.id, a.name INTO b FROM business_members m JOIN business_accounts a ON a.id = m.business_id WHERE m.user_id = auth.uid() AND a.status = 'active';
  INSERT INTO business_trips (ride_id, user_id, business_id, company) VALUES (p_ride, auth.uid(), b.id, left(btrim(regexp_replace(coalesce(b.name, p_company, ''), '[<>[:cntrl:]]', '', 'g')), 80))
  ON CONFLICT (ride_id) DO UPDATE SET company = EXCLUDED.company, business_id = EXCLUDED.business_id;
END $function$;
CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, the column that links them,
  -- and the name used in the file.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id', 'profiles'), ('ride_requests', 'user_id', 'ride_requests'), ('ride_requests', 'driver_id', 'ride_requests_as_driver'),
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('corides', 'owner_id', 'corides'),
      ('coride_bookings', 'passenger_id', 'coride_bookings'),
      ('incident_reports', 'reporter_id', 'incident_reports'), ('consents', 'user_id', 'consents'), ('data_requests', 'user_id', 'data_requests'),
      ('ride_tips', 'passenger_id', 'ride_tips_given'), ('ride_tips', 'driver_id', 'ride_tips_received'),
      ('errands', 'customer_id', 'errands'), ('errands', 'driver_id', 'errands_as_courier'),
      ('errand_tips', 'customer_id', 'errand_tips_given'), ('errand_tips', 'driver_id', 'errand_tips_received'),
      ('bus_drivers', 'driver_id', 'bus_lines_allowed'), ('bus_runs', 'driver_id', 'bus_runs'),
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  -- What a passenger said stays with the team: the driver could recognise them.
  result := jsonb_set(result, '{trips_not_done}', (SELECT coalesce(jsonb_agg(
      CASE WHEN x->>'kind' LIKE 'cancelled%' THEN x - 'asked' - 'reason' ELSE x - 'asked' END), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce(result->'trips_not_done', '[]'::jsonb)) x));
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.business_contract_fixed(), public.business_text(text, int), public.business_contract_body(business_accounts, text), public.my_business(), public.business_save(jsonb), public.business_sign(uuid, text, text, text, text, boolean), public.business_new_code(uuid), public.business_change_code(),
  public.business_join(text), public.business_leave(uuid), public.business_statement(date), public.admin_businesses(), public.admin_answer_business(uuid, boolean, text, text, text), public.admin_close_business(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_business(), public.business_save(jsonb), public.business_sign(uuid, text, text, text, text, boolean), public.business_change_code(), public.business_join(text), public.business_leave(uuid), public.business_statement(date),
  public.admin_businesses(), public.admin_answer_business(uuid, boolean, text, text, text), public.admin_close_business(uuid) TO authenticated;
