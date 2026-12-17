import Papa from "papaparse";

export type Channel = "Meta" | "Google" | "Website" | "Sonstige";
const CHANNEL_ORDER: Channel[] = ["Meta", "Google", "Website", "Sonstige"];
const CHANNEL_COLOR: Record<string, string> = {
  Meta: "var(--meta)",
  Google: "var(--google)",
  Website: "var(--website)",
  Sonstige: "var(--other)",
};
/* Radix Colors, Step 9: blue, amber, violet, teal, tomato, pink, gold, gray */
const PALETTE = ["#0090ff", "#ffc53d", "#6e56cf", "#12a594", "#e54d2e", "#d6409f", "#978365", "#8d8d8d"];

export function groupColor(group: string, groups: string[]) {
  return CHANNEL_COLOR[group] ?? PALETTE[Math.max(0, groups.indexOf(group)) % PALETTE.length];
}

export type Lead = {
  id: string;
  row: number;
  date: Date;
  hasTime: boolean;
  name: string;
  email: string;
  phone: string;
  /** Kanal (wenn es eine Quell-Spalte gibt), sonst Kampagne */
  group: string;
  sourceRaw: string;
  campaign: string;
  status: string;
  note: string;
  qualified: string;
  seller: string;
  herd: string;
  wishes: string[];
  location: string;
  spam: boolean;
};

export type Settings = {
  url: string;
  briefingTime: string; // "HH:MM"
  weekendToMonday: boolean;
  notify: boolean;
  refreshMinutes: number;
};

export const DEFAULT_SETTINGS: Settings = {
  url: "",
  briefingTime: "08:00",
  weekendToMonday: true,
  notify: true,
  refreshMinutes: 5,
};

/* ---------- Spalten-Erkennung (Deutsch, Englisch, Norwegisch, Meta-Export) ---------- */

const COLS: Record<string, string[]> = {
  date: ["created_time", "created time", "erstellt", "erstellt am", "datum", "date", "dato", "zeitstempel", "timestamp", "tidsstempel", "eingang", "eingangsdatum", "created", "created_at"],
  name: ["full_name", "full name", "name", "navn", "fullt navn", "kontakt", "kunde"],
  first: ["first_name", "vorname", "fornavn"],
  last: ["last_name", "nachname", "etternavn"],
  email: ["email", "e-mail", "e_mail", "epost", "e-post", "mail", "email address", "e-mail-adresse"],
  phone: ["phone_number", "phone", "telefon", "telefonnummer", "tlf", "tel", "mobil", "handy"],
  sourceRaw: ["quelle", "source", "platform", "plattform", "kanal", "channel", "utm_source", "lead source", "lead-quelle", "herkunft", "kilde"],
  campaign: ["campaign_name", "kampagne", "kampanje", "campaign", "ad_name", "anzeige", "form_name", "formular", "utm_campaign"],
  status: ["status", "lead_status", "lead status", "bearbeitungsstatus"],
  note: ["nachricht", "message", "kommentar fra kunden", "kommentar", "notiz", "notizen", "anmerkung", "anfrage", "bemerkung"],
  qualified: ["kvalifisert lead", "kvalifisert", "qualifiziert", "qualified", "mql", "sql"],
  seller: ["selger", "verkäufer", "vertrieb", "zuständig", "owner", "assigned to", "ansvarlig"],
  herd: ["beseting", "besetning", "herd", "herdengröße", "anzahl kühe", "kyr"],
  wishes: ["kunden ønsker", "ønsker", "interesse", "interest", "anliegen", "wunsch"],
  location: ["sted", "ort", "adresse", "address", "city", "stadt"],
};

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[:*]+$/, "").trim();

function findCol(headers: string[], keys: string[], taken: Set<string>) {
  const norm = headers.map(normHeader);
  for (const k of keys) {
    const i = norm.indexOf(k);
    if (i >= 0 && !taken.has(headers[i])) return headers[i];
  }
  for (const k of keys) {
    const i = norm.findIndex((h, j) => !taken.has(headers[j]) && h.startsWith(k));
    if (i >= 0) return headers[i];
  }
  return undefined;
}

export function toChannel(raw: string, campaign = ""): Channel {
  const s = `${raw} ${campaign}`.toLowerCase();
  if (/\b(fb|ig|facebook|instagram|meta|messenger|whatsapp)\b/.test(s)) return "Meta";
  if (/(google|gclid|adwords|g-ads|gads|youtube|\bsea\b|\bppc\b)/.test(s)) return "Google";
  if (/(web|site|seite|homepage|landing|formular|kontaktformular|organic|seo|direct)/.test(s)) return "Website";
  return "Sonstige";
}

/** Versteht ISO (inkl. Meta-Format +0000), „17.12.2026 08:15“, „2026-12-17 08:15“ und „2026.12.17“. */
function parseDateRaw(s: string): Date | null {
  const ymd = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (ymd) return new Date(+ymd[1], +ymd[2] - 1, +ymd[3], +(ymd[4] ?? 0), +(ymd[5] ?? 0), +(ymd[6] ?? 0));
  const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (de) {
    const y = de[3].length === 2 ? 2000 + +de[3] : +de[3];
    return new Date(y, +de[2] - 1, +de[1], +(de[4] ?? 0), +(de[5] ?? 0), +(de[6] ?? 0));
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(s)) return null;
  const d = new Date(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return isNaN(+d) ? null : d;
}

function parseDateT(v: string) {
  const s = (v ?? "").trim();
  if (!s) return null;
  const date = parseDateRaw(s);
  return date ? { date, hasTime: /\d{1,2}:\d{2}/.test(s) } : null;
}

export type Parsed = {
  leads: Lead[];
  columns: Record<string, string | undefined>;
  skipped: number;
  groups: string[];
  groupLabel: string;
  dateOnly: boolean;
};

export function parseCsv(text: string): Parsed {
  const res = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: "greedy" });
  const headers = res.meta.fields ?? [];
  const rows = res.data;
  const taken = new Set<string>();
  const c: Record<string, string | undefined> = {};
  for (const [k, keys] of Object.entries(COLS)) {
    c[k] = findCol(headers, keys, taken);
    if (c[k]) taken.add(c[k]!);
  }
  // Datumsspalte notfalls am Inhalt erkennen (z. B. eine Spalte „core123“ mit 2026.03.11)
  if (!c.date) {
    const sample = rows.slice(0, 30);
    c.date = headers.find((h) => sample.length > 0 && sample.filter((r) => parseDateRaw((r[h] ?? "").trim())).length / sample.length > 0.8);
  }
  const get = (row: Record<string, string>, k: string) => (c[k] ? (row[c[k]!] ?? "").trim() : "");
  const bySource = !!c.sourceRaw;
  let skipped = 0;
  const leads: Lead[] = [];
  rows.forEach((row, i) => {
    const d = parseDateT(get(row, "date"));
    if (!d) { skipped++; return; }
    const name = get(row, "name") || [get(row, "first"), get(row, "last")].filter(Boolean).join(" ");
    const sourceRaw = get(row, "sourceRaw");
    const campaign = get(row, "campaign");
    const seller = get(row, "seller");
    const status = get(row, "status");
    leads.push({
      id: `${i}-${get(row, "email") || name}`,
      row: i,
      date: d.date,
      hasTime: d.hasTime,
      name: name || "Ohne Namen",
      email: get(row, "email"),
      phone: get(row, "phone"),
      group: bySource ? toChannel(sourceRaw, campaign) : campaign || "Ohne Kampagne",
      sourceRaw, campaign, status,
      note: get(row, "note"),
      qualified: get(row, "qualified"),
      seller,
      herd: get(row, "herd"),
      wishes: get(row, "wishes").split(/[,;]/).map((w) => w.trim()).filter(Boolean),
      location: get(row, "location"),
      spam: /spam|dobbelt|duplikat|doppelt/i.test(`${seller} ${status}`),
    });
  });
  // Neueste zuerst; bei gleichem Datum gilt die Zeilenfolge (neue Zeilen stehen unten)
  leads.sort((a, b) => +b.date - +a.date || b.row - a.row);
  const counts = new Map<string, number>();
  leads.forEach((l) => counts.set(l.group, (counts.get(l.group) ?? 0) + 1));
  const groups = bySource ? CHANNEL_ORDER : [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  return {
    leads, columns: c, skipped, groups,
    groupLabel: bySource ? "Kanal" : "Kampagne",
    dateOnly: leads.length > 0 && leads.every((l) => !l.hasTime),
  };
}

/** Lead noch offen = kein Spam und (falls es eine Verkäufer-Spalte gibt) niemandem zugeordnet, sonst Status leer/„Neu“. */
export function isOpen(l: Lead, hasSellerCol: boolean) {
  if (l.spam) return false;
  return hasSellerCol ? !l.seller : !l.status || /^(neu|new|offen)/i.test(l.status);
}

/** Macht aus einem normalen Google-Sheets-Link einen CSV-Link. Veröffentlichte Links bleiben unverändert. */
export function toCsvUrl(url: string) {
  const u = url.trim();
  if (!u) return u;
  if (/\/pub\?/.test(u) || /output=csv|format=csv|out:csv/.test(u)) return u;
  const m = u.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) return u;
  const gid = u.match(/[#&?]gid=(\d+)/)?.[1] ?? "0";
  return `https://docs.google.com/spreadsheets/d/${m[1]}/gviz/tq?tqx=out:csv&gid=${gid}`;
}

/* ---------- Briefing-Fenster ---------- */

function atTime(day: Date, hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(day);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}
const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

/** Letzter Briefing-Zeitpunkt ≤ now (Wochenende optional übersprungen). */
export function lastBriefing(now: Date, s: Settings) {
  const d = atTime(now, s.briefingTime);
  if (d > now) d.setDate(d.getDate() - 1);
  if (s.weekendToMonday) while (isWeekend(d)) d.setDate(d.getDate() - 1);
  return d;
}

export function nextBriefing(now: Date, s: Settings) {
  const d = atTime(now, s.briefingTime);
  if (d <= now) d.setDate(d.getDate() + 1);
  if (s.weekendToMonday) while (isWeekend(d)) d.setDate(d.getDate() + 1);
  return d;
}

/** Das Briefing davor = Beginn des Zeitfensters, das ein Briefing zusammenfasst. */
export function previousBriefing(b: Date, s: Settings) {
  const d = new Date(b);
  d.setDate(d.getDate() - 1);
  if (s.weekendToMonday) while (isWeekend(d)) d.setDate(d.getDate() - 1);
  return d;
}

export const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** Liegt der Lead im Fenster [from, to)? Leads ohne Uhrzeit werden tageweise zugeordnet. */
export function inRange(l: Lead, from: Date, to: Date | null) {
  if (l.hasTime) return l.date >= from && (!to || l.date < to);
  const d = +startOfDay(l.date);
  return d >= +startOfDay(from) && (!to || d < +startOfDay(to));
}

/* ---------- Beispieldaten ---------- */

export function demoCsv(now = new Date()) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pickArr = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const first = ["Lena", "Jonas", "Mia", "Felix", "Sophie", "Paul", "Emma", "Lukas", "Hannah", "Leon", "Marie", "Tim", "Clara", "Noah", "Laura", "Ben", "Julia", "Elias"];
  const last = ["Schneider", "Becker", "Wagner", "Hoffmann", "Schulz", "Koch", "Richter", "Klein", "Wolf", "Neumann", "Braun", "Zimmermann", "Krüger", "Hartmann"];
  const src: [string, string][] = [
    ["fb", "Winteraktion – Lead Ad"], ["ig", "Winteraktion – Story"], ["fb", "Retargeting Dezember"],
    ["Google Ads", "Suche – Marke"], ["Google Ads", "Suche – Beratung"], ["Website", "Kontaktformular"],
    ["Website", "Rückruf-Wunsch"], ["Empfehlung", ""],
  ];
  const weights = [5, 3, 2, 4, 3, 4, 2, 1];
  const total = weights.reduce((a, b) => a + b, 0);
  const pick = () => { let r = rnd() * total; for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) < 0) return src[i]; return src[0]; };
  const notes = ["Bitte um Rückruf ab 17 Uhr", "Interesse am Angebot", "Preisliste gewünscht", "", "", "Termin vor Ort möglich?", ""];
  const wishes = ["Kaufen", "Mieten", "Beratung", "Kaufen, Beratung", "Mieten, Beratung", ""];
  const sellers = ["", "", "", "Anna", "Markus", "Stefan", "Spam"];
  const rows = [["created_time", "full_name", "email", "phone_number", "platform", "campaign_name", "Interesse", "Qualifiziert", "Verkäufer", "Status", "Nachricht", "Ort"]];
  const towns = ["Hamburg", "Kiel", "Lübeck", "Bremen", "Oldenburg", "Husum"];
  const fmt = (d: Date) => {
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`;
  };
  for (let i = 0; i < 90; i++) {
    const hoursAgo = (rnd() ** 1.35) * 24 * 14;
    const d = new Date(+now - hoursAgo * 3600e3);
    if (d.getHours() < 6 && rnd() < 0.7) continue;
    const f = pickArr(first), l = pickArr(last);
    const [s, c] = pick();
    const fresh = hoursAgo < 30;
    const seller = fresh ? "" : pickArr(sellers);
    rows.push([
      fmt(d), `${f} ${l}`, `${f}.${l}@example.de`.toLowerCase().replace("ü", "ue"),
      `+49 15${Math.floor(rnd() * 9)} ${Math.floor(1e6 + rnd() * 8e6)}`, s, c, pickArr(wishes),
      seller === "Spam" ? "Nein" : fresh ? "" : pickArr(["Ja", "Nein", ""]), seller,
      seller && seller !== "Spam" ? pickArr(["Kontaktiert", "Termin", ""]) : "", pickArr(notes), pickArr(towns),
    ]);
  }
  return Papa.unparse(rows);
}
