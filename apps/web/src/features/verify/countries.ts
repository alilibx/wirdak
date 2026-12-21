/**
 * The countries the sign-in's number field offers, with their calling codes. The server reads the
 * typed number with the chosen country (`normalizePhone`), so this list only has to name it; a
 * number typed with `+` or `00` is read as written, from anywhere.
 */
export type Country = { code: string; dial: string };

/** The Gulf first, where most people are; the rest follow by their Arabic name. */
const FIRST: Country[] = [
  { code: "AE", dial: "971" },
  { code: "SA", dial: "966" },
  { code: "KW", dial: "965" },
  { code: "QA", dial: "974" },
  { code: "BH", dial: "973" },
  { code: "OM", dial: "968" },
];

const REST: Country[] = [
  { code: "EG", dial: "20" },
  { code: "JO", dial: "962" },
  { code: "LB", dial: "961" },
  { code: "IQ", dial: "964" },
  { code: "SY", dial: "963" },
  { code: "PS", dial: "970" },
  { code: "YE", dial: "967" },
  { code: "SD", dial: "249" },
  { code: "LY", dial: "218" },
  { code: "TN", dial: "216" },
  { code: "DZ", dial: "213" },
  { code: "MA", dial: "212" },
  { code: "TR", dial: "90" },
  { code: "PK", dial: "92" },
  { code: "IN", dial: "91" },
  { code: "MY", dial: "60" },
  { code: "ID", dial: "62" },
  { code: "GB", dial: "44" },
  { code: "DE", dial: "49" },
  { code: "FR", dial: "33" },
  { code: "NL", dial: "31" },
  { code: "SE", dial: "46" },
  { code: "US", dial: "1" },
  { code: "CA", dial: "1" },
  { code: "AU", dial: "61" },
];

/** A zone people of one country set their phone to. */
const BY_ZONE: Record<string, string> = {
  "Asia/Dubai": "AE",
  "Asia/Riyadh": "SA",
  "Asia/Kuwait": "KW",
  "Asia/Qatar": "QA",
  "Asia/Bahrain": "BH",
  "Asia/Muscat": "OM",
  "Africa/Cairo": "EG",
  "Asia/Amman": "JO",
  "Asia/Beirut": "LB",
  "Asia/Baghdad": "IQ",
  "Asia/Damascus": "SY",
  "Asia/Gaza": "PS",
  "Asia/Hebron": "PS",
  "Asia/Aden": "YE",
  "Africa/Khartoum": "SD",
  "Africa/Tripoli": "LY",
  "Africa/Tunis": "TN",
  "Africa/Algiers": "DZ",
  "Africa/Casablanca": "MA",
  "Europe/Istanbul": "TR",
  "Asia/Karachi": "PK",
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "Asia/Kuala_Lumpur": "MY",
  "Asia/Jakarta": "ID",
  "Europe/London": "GB",
  "Europe/Berlin": "DE",
  "Europe/Paris": "FR",
  "Europe/Amsterdam": "NL",
  "Europe/Stockholm": "SE",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
};

const FALLBACK = "AE";

let names: Intl.DisplayNames | null = null;

/** The country's name in Arabic, such as «الإمارات العربية المتحدة». */
export function countryName(code: string): string {
  try {
    names ??= new Intl.DisplayNames(["ar"], { type: "region" });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

let ordered: Country[] | null = null;

/** Every country offered, in the order the list shows them. */
export function countries(): Country[] {
  ordered ??= [
    ...FIRST,
    ...[...REST].sort((a, b) =>
      countryName(a.code).localeCompare(countryName(b.code), "ar"),
    ),
  ];
  return ordered;
}

/** The country the field starts on: the phone's time zone says where it is, most of the time. */
export function defaultCountry(timeZone: string): string {
  const byZone = BY_ZONE[timeZone];
  if (byZone !== undefined) return byZone;
  if (timeZone.startsWith("America/")) return "US";
  if (timeZone.startsWith("Australia/")) return "AU";
  return FALLBACK;
}
