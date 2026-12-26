const INITIALISMS = new Set([
  "ATM", "BTB", "DJ", "GPT", "USA", "P2P", "TV", "PC", "ID",
]);

function processWord(word: string): string {
  if (!word) return word;
  if (INITIALISMS.has(word.toUpperCase())) return word.toUpperCase();
  if (word.includes("-")) {
    return word
      .split("-")
      .map((p) => (INITIALISMS.has(p.toUpperCase()) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()))
      .join("-");
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export function toTitleCase(text: string): string {
  if (!text || !text.trim()) return text;
  return text
    .split(/(\s+)/)
    .map((part) => (/^\s+$/.test(part) ? part : processWord(part)))
    .join("");
}

import i18n from "../i18n";

const SERVICE_KEY_MAP: Record<string, string> = {
  credit_cards: "creditCard",
  credit_card_transactions: "creditCard",
  banks: "bank",
  bank_transactions: "bank",
  cash: "cash",
  cash_transactions: "cash",
  manual_investments: "investment",
  manual_investment_transactions: "investment",
  insurances: "insurance",
  insurance_transactions: "insurance",
};

/** Keyed by the provider ids of `backend/constants/providers.py` — some hold a space. */
const PROVIDER_LABELS: Record<string, string> = {
  hapoalim: "Hapoalim",
  leumi: "Leumi",
  discount: "Discount",
  mercantile: "Mercantile",
  mizrahi: "Mizrahi",
  "otsar hahayal": "Otsar Hahayal",
  union: "Union",
  onezero: "One Zero",
  pagi: "Pagi",
  isracard: "Isracard",
  max: "Max",
  "visa cal": "Visa Cal",
  amex: "Amex",
  "beyahad bishvilha": "Beyahad Bishvilha",
  behatsdaa: "Behatsdaa",
  beinleumi: "Beinleumi",
  massad: "Massad",
  yahav: "Yahav",
  fibi: "First International",
  hafenix: "HaPhoenix",
  mislaka: "Pension Clearing House",
};

const PROVIDER_LABELS_HE: Record<string, string> = {
  hapoalim: "הפועלים",
  leumi: "לאומי",
  discount: "דיסקונט",
  mercantile: "מרכנתיל",
  mizrahi: "מזרחי טפחות",
  "otsar hahayal": "אוצר החייל",
  union: "איגוד",
  onezero: "One Zero",
  pagi: "פאגי",
  isracard: "ישראכרט",
  max: "מקס",
  "visa cal": "כאל",
  amex: "אמריקן אקספרס",
  "beyahad bishvilha": "ביחד בשבילך",
  behatsdaa: "בהצדעה",
  beinleumi: "הבינלאומי",
  massad: "מסד",
  yahav: "יהב",
  fibi: "הבינלאומי הראשון",
  hafenix: "הפניקס",
  mislaka: "המסלקה הפנסיונית",
};

export function humanizeService(service: string): string {
  const key = SERVICE_KEY_MAP[service];
  return key ? i18n.t(`services.${key}`) : toTitleCase(service.replace(/_/g, " "));
}

export function humanizeProvider(provider: string): string {
  const labels = i18n.language === "he" ? PROVIDER_LABELS_HE : PROVIDER_LABELS;
  return labels[provider] ?? toTitleCase(provider);
}

/** Keep `text` reading left to right inside a Hebrew sentence (LRI … PDI). */
export function isolateLtr(text: string): string {
  return `\u2066${text}\u2069`;
}
