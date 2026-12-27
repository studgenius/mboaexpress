-- Bimbia is in the South-West region, where several foreign ministries advise against travel
-- (December 2026). The story stays; the button that books the way does not, and the card says why.
UPDATE content_items SET dest = NULL,
  body_en = replace(body_en, 'Go with a guide from the village.', 'Before any visit, check the security advice for the South-West region: several governments advise against travelling there.'),
  body_fr = replace(body_fr, 'Allez-y avec un guide du village.', 'Avant toute visite, vérifiez les conseils de sécurité pour la région du Sud-Ouest : plusieurs gouvernements déconseillent de s’y rendre.')
WHERE slug = 'bimbia' AND dest = 'Limbé';
