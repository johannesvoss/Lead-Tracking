import Papa from "papaparse";

export type Channel = "Meta" | "Google" | "Nettside" | "Annet";
const CHANNEL_ORDER: Channel[] = ["Meta", "Google", "Nettside", "Annet"];
const CHANNEL_COLOR: Record<string, string> = {
  Meta: "var(--meta)",
  Google: "var(--google)",
  Nettside: "var(--website)",
  Annet: "var(--other)",
  "E-post/telefon": "#12a594",
  "Service eller deler": "#d6409f",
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
  /** Bearbeitet (Verkäufer eingetragen oder Kunde angerufen); null = Blatt hat keine solche Spalte */
  handled: boolean | null;
};

export type Settings = {
  url: string;
  briefingTime: string; // "HH:MM"
  /** Ausgewählte Blätter (gids); null = automatisch alle Lead-Blätter */
  tabs: string[] | null;
  weekendToMonday: boolean;
  notify: boolean;
  refreshMinutes: number;
};

export const DEFAULT_SETTINGS: Settings = {
  url: "",
  briefingTime: "08:00",
  tabs: null,
  weekendToMonday: true,
  notify: true,
  refreshMinutes: 5,
};

/* ---------- Spalten-Erkennung (Deutsch, Englisch, Norwegisch, Meta-Export) ---------- */

const COLS: Record<string, string[]> = {
  date: ["created_time", "created time", "dato mottatt", "dato motatt", "mottatt", "erstellt", "erstellt am", "datum", "date", "dato", "zeitstempel", "timestamp", "tidsstempel", "eingang", "eingangsdatum", "created", "created_at"],
  name: ["full_name", "full name", "name", "navn", "fullt navn", "kontakt", "kunde"],
  first: ["first_name", "vorname", "fornavn"],
  last: ["last_name", "nachname", "etternavn"],
  email: ["email", "e-mail", "e_mail", "epost", "e-post", "mail", "email address", "e-mail-adresse"],
  phone: ["phone_number", "phone", "telefon", "telefonnummer", "tlf", "tel", "mobil", "handy"],
  sourceRaw: ["quelle", "source", "platform", "plattform", "trafikkilde", "kanal", "channel", "utm_source", "lead source", "lead-quelle", "herkunft", "kilde"],
  campaign: ["campaign_name", "kampagne", "kampanje", "campaign", "ad_name", "anzeige", "form_name", "formular", "utm_campaign"],
  status: ["status", "lead_status", "lead status", "bearbeitungsstatus"],
  note: ["nachricht", "message", "kommentar fra kunden", "kommentar", "notiz", "notizen", "anmerkung", "anfrage", "bemerkung"],
  qualified: ["kvalifisert lead", "kvalifisert", "qualifiziert", "qualified", "mql", "sql"],
  seller: ["selger", "verkäufer", "vertrieb", "zuständig", "owner", "assigned to", "ansvarlig"],
  herd: ["beseting", "besetning", "herd", "herdengröße", "anzahl kühe", "kyr"],
  wishes: ["kunden ønsker", "ønsker", "interesse", "interest", "anliegen", "wunsch"],
  location: ["sted", "ort", "adresse", "address", "city", "stadt"],
  contacted: ["kunden ringt dato", "kunde ringt", "ringt dato", "kontaktet dato", "kontaktet", "kontaktiert am", "contacted"],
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
  if (/(web|site|seite|nettside|hjemmeside|homepage|landing|formular|skjema|kontaktformular|organic|seo|direct)/.test(s)) return "Nettside";
  return "Annet";
}

/** Versteht ISO (auch Meta-Format +0000), „17.12.2026 08:15“, „2026-12-17 08:15“ und „2026.12.17“. */
function parseDateRaw(s: string, dayFirst = true): Date | null {
  const sl = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (sl) {
    const [a, b] = [+sl[1], +sl[2]];
    const [d, m] = dayFirst ? [a, b] : [b, a];
    const y = sl[3].length === 2 ? 2000 + +sl[3] : +sl[3];
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return new Date(y, m - 1, d, +(sl[4] ?? 0), +(sl[5] ?? 0), +(sl[6] ?? 0));
  }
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

function parseDateT(v: string, dayFirst = true) {
  const s = (v ?? "").trim();
  if (!s) return null;
  const date = parseDateRaw(s, dayFirst);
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

export type ParseOpts = {
  /** Kanal-/Gruppenname für alle Zeilen (z. B. Name des Tabellenblatts) */
  group?: string;
  /** Präfix für die Lead-IDs (z. B. gid des Blatts) */
  key?: string;
};

export function parseCsv(text: string, opts: ParseOpts = {}): Parsed {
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
  // Schrägstrich-Daten: Tag zuerst (europäisch), außer die Spalte zeigt eindeutig Monat zuerst
  const slash = rows.map((r) => get(r, "date").match(/^(\d{1,2})\/(\d{1,2})\//)).filter(Boolean) as RegExpMatchArray[];
  const dayFirst = !(slash.some((m) => +m[2] > 12) && !slash.some((m) => +m[1] > 12));
  const bySource = !opts.group && !!c.sourceRaw;
  const hasHandledCol = !!(c.seller || c.contacted);
  let skipped = 0;
  const leads: Lead[] = [];
  const ids = new Set<string>();
  rows.forEach((row, i) => {
    const d = parseDateT(get(row, "date"), dayFirst);
    if (!d) { skipped++; return; }
    const name = get(row, "name") || [get(row, "first"), get(row, "last")].filter(Boolean).join(" ");
    const sourceRaw = get(row, "sourceRaw");
    const campaign = get(row, "campaign");
    const seller = get(row, "seller");
    const status = get(row, "status");
    const dayKey = `${d.date.getFullYear()}-${d.date.getMonth() + 1}-${d.date.getDate()}`;
    let id = `${opts.key ? opts.key + "|" : ""}${dayKey}|${(get(row, "email") || get(row, "phone") || name).toLowerCase()}`;
    for (let n = 2; ids.has(id); n++) id = id.replace(/#\d+$/, "") + `#${n}`;
    ids.add(id);
    leads.push({
      id,
      row: i,
      date: d.date,
      hasTime: d.hasTime,
      name: name || "Uten navn",
      email: get(row, "email"),
      phone: get(row, "phone"),
      group: opts.group ?? (bySource ? toChannel(sourceRaw, campaign) : campaign || "Uten kampanje"),
      sourceRaw, campaign, status,
      note: get(row, "note"),
      qualified: get(row, "qualified"),
      seller,
      herd: get(row, "herd"),
      wishes: get(row, "wishes").split(/[,;]/).map((w) => w.trim()).filter(Boolean),
      location: get(row, "location"),
      spam: /spam|dobbelt|duplikat|doppelt/i.test(`${seller} ${status}`) || /^test\b/i.test(name) || /^test\b/i.test(get(row, "note")),
      handled: hasHandledCol ? !!(seller || get(row, "contacted")) : null,
    });
  });
  // Neueste zuerst; bei gleichem Datum gilt die Zeilenfolge (neue Zeilen stehen unten)
  leads.sort((a, b) => +b.date - +a.date || b.row - a.row);
  const counts = new Map<string, number>();
  leads.forEach((l) => counts.set(l.group, (counts.get(l.group) ?? 0) + 1));
  const groups = opts.group ? [opts.group] : bySource ? CHANNEL_ORDER : [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  return {
    leads, columns: c, skipped, groups,
    groupLabel: opts.group || bySource ? "kanal" : "kampanje",
    dateOnly: leads.length > 0 && leads.every((l) => !l.hasTime),
  };
}

/** Führt mehrere Blätter zusammen; Gruppen in der Reihenfolge der Blätter. */
export function mergeParsed(parts: Parsed[]): Parsed {
  if (parts.length === 1) return parts[0];
  const leads = parts.flatMap((p) => p.leads).sort((a, b) => +b.date - +a.date || b.row - a.row);
  const columns: Record<string, string | undefined> = {};
  for (const p of parts) for (const [k, v] of Object.entries(p.columns)) if (v && !columns[k]) columns[k] = v;
  return {
    leads, columns,
    skipped: parts.reduce((n, p) => n + p.skipped, 0),
    // Kanäle nach Anzahl Leads, die meisten zuerst
    groups: [...new Set(parts.flatMap((p) => p.groups))].sort((a, b) => leads.filter((l) => l.group === b).length - leads.filter((l) => l.group === a).length),
    groupLabel: "kanal",
    dateOnly: leads.length > 0 && leads.every((l) => !l.hasTime),
  };
}

/* ---------- Google Sheets: Blätter (Tabs) ---------- */

export type Tab = { gid: string; name: string };

export const sheetId = (url: string) => url.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/)?.[1] ?? null;
export const htmlviewUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/htmlview`;

/** Liest Blattnamen und gids aus der htmlview-Seite von Google Sheets. */
export function parseTabs(html: string): Tab[] {
  const tabs: Tab[] = [];
  const re = /items\.push\(\{name:\s*"((?:[^"\\]|\\.)*)"[^}]*?gid:\s*"(\d+)"/g;
  for (let m; (m = re.exec(html)); ) {
    const gid = m[2];
    const name = m[1].replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, "$1");
    if (!tabs.some((t) => t.gid === gid)) tabs.push({ gid, name });
  }
  return tabs;
}

/** Blätter, die offensichtlich keine Leads enthalten (Bewerber, Übersichten), werden standardmäßig ausgelassen. */
export const isLeadTab = (name: string) => !/søker|soker|oversikt|statistikk|sammendrag|dashboard|summary|bewerb/i.test(name);

/** Anzeigename als Kanal: „Fra Meta“ → „Meta“, „Fra epost/telefon“ → „E-post/telefon“. */
export function tabLabel(name: string) {
  const n = name.trim().replace(/^(fra|from|von|via)\s+/i, "").replace(/^epost/i, "e-post");
  return n.charAt(0).toUpperCase() + n.slice(1);
}

export const isYes = (v: string) => /^(ja|yes|y|true|1|x)$/i.test(v.trim());
export const isNo = (v: string) => /^(nei|nein|no|n|false|0)$/i.test(v.trim());

/**
 * „Trenger oppfølging“ = kein Spam, nicht abgelehnt („Kvalifisert lead = Nei“) und –
 * falls es eine Verkäufer-Spalte gibt – noch keinem Verkäufer zugeordnet; sonst Status leer/„Ny“.
 */
export function needsFollowUp(l: Lead) {
  if (l.spam || isNo(l.qualified)) return false;
  return l.handled !== null ? !l.handled : !l.status || /^(ny|neu|new|offen|åpen)/i.test(l.status);
}

/** Telefonnummer für Anzeige und tel:-Link. Norwegische 8-stellige Nummern bekommen +47, lange Nummern ohne + ein +. */
export function formatPhone(raw: string) {
  const t = raw.trim();
  const digits = t.replace(/[^\d]/g, "");
  if (!digits) return { display: t, tel: "" };
  let intl = t.startsWith("+") ? digits : t.startsWith("00") ? digits.slice(2) : digits.length === 8 ? `47${digits}` : digits;
  if (!t.startsWith("+") && !t.startsWith("00") && digits.length < 8) intl = "";
  if (!intl) return { display: t, tel: digits };
  const display = intl.startsWith("47") && intl.length === 10
    ? `+47 ${intl.slice(2, 5)} ${intl.slice(5, 7)} ${intl.slice(7)}`
    : `+${intl}`;
  return { display, tel: `+${intl}` };
}

/**
 * CSV-Adressen, die für einen Google-Sheets-Link der Reihe nach probiert werden:
 * 1) export: liefert die Werte genau wie im Blatt.
 * 2) gviz: Reserve. Kann Zellen leeren, die nicht zum Datentyp der Spalte passen.
 * Veröffentlichte Links (…/pub?…output=csv) und andere CSV-Links werden unverändert genutzt.
 */
export function csvUrls(url: string, gidOverride?: string): string[] {
  const u = url.trim();
  if (!u) return [];
  if (/\/pub\?|\/pub$|output=csv|format=csv|out:csv/.test(u)) return [u];
  const m = u.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!m) return [u];
  const gid = gidOverride ?? u.match(/[#&?]gid=(\d+)/)?.[1] ?? "0";
  const base = `https://docs.google.com/spreadsheets/d/${m[1]}`;
  return [`${base}/export?format=csv&gid=${gid}`, `${base}/gviz/tq?tqx=out:csv&headers=1&gid=${gid}`];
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

/* ---------- Beispieldaten (norwegisch) ---------- */

export function demoCsv(now = new Date()) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pickArr = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const first = ["Ola", "Kari", "Lars", "Ingrid", "Per", "Silje", "Magnus", "Nora", "Erik", "Ida", "Jonas", "Marte", "Henrik", "Emma", "Sindre", "Thea"];
  const last = ["Hansen", "Johansen", "Olsen", "Larsen", "Andersen", "Pedersen", "Nilsen", "Kristiansen", "Berg", "Haugen", "Bakken", "Lunde", "Moen", "Dahl"];
  const src: [string, string][] = [
    ["fb", "Vinterkampanje – leadannonse"], ["ig", "Vinterkampanje – story"], ["fb", "Retargeting desember"],
    ["Google Ads", "Søk – merkevare"], ["Google Ads", "Søk – rådgivning"], ["Nettside", "Kontaktskjema"],
    ["Nettside", "Ring meg"], ["Anbefaling", ""],
  ];
  const weights = [5, 3, 2, 4, 3, 4, 2, 1];
  const total = weights.reduce((a, b) => a + b, 0);
  const pick = () => { let r = rnd() * total; for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) < 0) return src[i]; return src[0]; };
  const notes = ["Ring etter kl. 17", "Interessert i tilbudet", "Ønsker prisliste", "", "", "Mulig med befaring?", ""];
  const wishes = ["Kjøpe", "Leie", "Rådgivning", "Kjøpe, Rådgivning", "Leie, Rådgivning", ""];
  const sellers = ["", "", "", "Anne", "Martin", "Stian", "Spam"];
  const towns = ["2150 Årnes", "3277 Steinsholt", "6800 Førde", "7500 Stjørdal", "2380 Brumunddal", "4340 Bryne"];
  const rows = [["created_time", "full_name", "email", "phone_number", "platform", "campaign_name", "Ønsker", "Kvalifisert", "Selger", "Status", "Kommentar", "Sted"]];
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
      fmt(d), `${f} ${l}`, `${f}.${l}@example.no`.toLowerCase(),
      `47${Math.floor(40000000 + rnd() * 59999999)}`, s, c, pickArr(wishes),
      seller === "Spam" ? "Nei" : pickArr(["Ja", "Nei", ""]), seller,
      seller && seller !== "Spam" ? pickArr(["Kontaktet", "Møte avtalt", ""]) : "", pickArr(notes), pickArr(towns),
    ]);
  }
  return Papa.unparse(rows);
}
