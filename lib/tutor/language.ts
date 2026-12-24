// Languages the tutor can answer in, by the name the model is told.
export const TUTOR_LANGUAGES: [value: string, label: string][] = [
  ["Arabic", "العربية"],
  ["Bengali", "বাংলা"],
  ["Chinese (Simplified)", "简体中文"],
  ["French", "Français"],
  ["German", "Deutsch"],
  ["Gujarati", "ગુજરાતી"],
  ["Hindi", "हिन्दी"],
  ["Indonesian", "Bahasa Indonesia"],
  ["Italian", "Italiano"],
  ["Japanese", "日本語"],
  ["Kannada", "ಕನ್ನಡ"],
  ["Korean", "한국어"],
  ["Malayalam", "മലയാളം"],
  ["Marathi", "मराठी"],
  ["Persian", "فارسی"],
  ["Polish", "Polski"],
  ["Portuguese", "Português"],
  ["Punjabi", "ਪੰਜਾਬੀ"],
  ["Russian", "Русский"],
  ["Spanish", "Español"],
  ["Tamil", "தமிழ்"],
  ["Telugu", "తెలుగు"],
  ["Turkish", "Türkçe"],
  ["Urdu", "اردو"],
  ["Vietnamese", "Tiếng Việt"],
];

// Added to the tutor's prompt. Page citations stay as they are: Confu turns
// "(p. 12)" into links and checks them, in that form only.
export function languageBlock(language: string | null | undefined): string {
  if (!language || !TUTOR_LANGUAGES.some(([v]) => v === language)) return "";
  return `\n\n## Language\nWrite the whole answer in ${language}, in simple, natural words, whatever language the materials are in. The first time a technical term comes up, give the English term in brackets, because exams and textbooks use it. Leave maths, code, names and quoted passages as they are, and write page citations exactly as shown above, like (p. 12), never translated.`;
}
