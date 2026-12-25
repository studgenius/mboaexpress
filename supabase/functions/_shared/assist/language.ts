/** The admin reads the app in French: the AI answers in French too. The rules' texts are translated by the app itself. */
export const inLanguage = (system: string, lang?: unknown): string =>
  lang === 'fr' ? `${system}\nWrite every sentence, title, label and action in French (simple, polite, "vous"). This overrides any other language instruction above. Keep the JSON keys and the listed fixed values in English.` : system;
