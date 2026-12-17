import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BellIcon, CheckIcon, ClockIcon, DesktopIcon, DownloadIcon, EnvelopeClosedIcon, ExclamationTriangleIcon,
  GearIcon, MagnifyingGlassIcon, MobileIcon, ReloadIcon, SewingPinIcon, SunIcon, TableIcon, UpdateIcon, UploadIcon,
} from "@radix-ui/react-icons";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  csvUrls, DEFAULT_SETTINGS, demoCsv, formatPhone, groupColor, htmlviewUrl, inRange, isLeadTab, isNo, isYes,
  lastBriefing, mergeParsed, needsFollowUp, nextBriefing, parseCsv, parseTabs, previousBriefing, sheetId, startOfDay,
  tabLabel, type Lead, type Settings, type Tab,
} from "@/lib/leads";
import { cn } from "@/lib/utils";

/* ---------- Speicher (localStorage) ---------- */
const store = {
  get<T>(k: string, d: T): T {
    try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; }
  },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* voll oder gesperrt */ } },
};

/* ---------- Formatierung (Norwegisch Bokmål) ---------- */
const LOCALE = "nb-NO";
const fTime = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" });
const fDay = new Intl.DateTimeFormat(LOCALE, { weekday: "short", day: "numeric", month: "short" });
const fLong = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long" });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function dayName(d: Date, now: Date) {
  if (sameDay(d, now)) return "I dag";
  if (sameDay(d, addDays(now, -1))) return "I går";
  return fDay.format(d);
}
const when = (l: Lead, now: Date) => (l.hasTime ? `${dayName(l.date, now)} kl. ${fTime.format(l.date)}` : dayName(l.date, now));
function until(d: Date, now: Date) {
  const m = Math.max(0, Math.round((+d - +now) / 60000));
  if (m < 60) return `om ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `om ${h} t ${m % 60} min` : `${fDay.format(d)} kl. ${fTime.format(d)}`;
}
function ago(d: Date, now: Date) {
  const days = Math.round((+startOfDay(now) - +startOfDay(d)) / 864e5);
  return days <= 0 ? "i dag" : days === 1 ? "i går" : `for ${days} dager siden`;
}
const leadsWord = (n: number, adj = "") => `${n} ${adj ? (n === 1 ? `${adj} ` : `${adj === "ny" ? "nye" : adj} `) : ""}${n === 1 ? "lead" : "leads"}`;

/* ---------- Installation als Desktop-App (PWA) ---------- */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const isStandalone = () =>
  typeof matchMedia !== "undefined" && (matchMedia("(display-mode: standalone)").matches || matchMedia("(display-mode: window-controls-overlay)").matches);

function useInstall() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    const onInstalled = () => { setInstalled(true); setEvt(null); };
    addEventListener("beforeinstallprompt", onPrompt);
    addEventListener("appinstalled", onInstalled);
    return () => { removeEventListener("beforeinstallprompt", onPrompt); removeEventListener("appinstalled", onInstalled); };
  }, []);
  const install = async () => {
    if (!evt) return;
    await evt.prompt();
    const { outcome } = await evt.userChoice;
    if (outcome === "accepted") setInstalled(true);
    setEvt(null);
  };
  return { canInstall: !!evt && !installed, installed, install };
}

/** Prüft stündlich, ob auf GitHub Pages eine neue Version liegt (Dateiname des Haupt-Skripts ändert sich). */
function useUpdateCheck() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const current = document.querySelector<HTMLScriptElement>('script[type="module"][src*="assets/"]')?.src.split("/").pop();
    if (!current) return;
    const check = async () => {
      try {
        const html = await (await fetch(`./index.html?v=${Date.now()}`, { cache: "no-store" })).text();
        const latest = html.match(/assets\/(index-[\w-]+\.js)/)?.[1];
        if (latest && latest !== current) setAvailable(true);
      } catch { /* offline */ }
    };
    const id = setInterval(check, 60 * 60e3);
    check();
    return () => clearInterval(id);
  }, []);
  return available;
}

async function notify(title: string, body: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const opts = { body, icon: "./icons/icon-192.png", badge: "./icons/icon-192.png", tag: "briefing" };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, opts));
  } catch { /* Fallback unten */ }
  try { new Notification(title, opts); } catch { /* Sandbox */ }
}

async function fetchCsv(url: string, gid?: string) {
  let lastErr: Error = new Error("Ingen lenke");
  for (const u of csvUrls(url, gid)) {
    try {
      const r = await fetch(u, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const t = await r.text();
      if (/^\s*<(!doctype|html)/i.test(t)) throw new Error("Google sendte en innloggingsside i stedet for CSV – er regnearket delt?");
      return t;
    } catch (e) { lastErr = e as Error; }
  }
  throw lastErr;
}

/** Ein geladenes Blatt (oder eine einzelne CSV-Datei, dann ohne label). */
type SheetData = { key: string; label: string; csv: string };

/**
 * Lädt eine Google-Tabelle mit allen Lead-Blättern.
 * Blätter werden über die htmlview-Seite erkannt; klappt das nicht, wird nur das Blatt aus dem Link geladen.
 */
async function loadSheets(url: string, selected: string[] | null): Promise<{ tabs: Tab[]; data: SheetData[]; failed: string[] }> {
  const id = sheetId(url);
  let tabs: Tab[] = [];
  if (id) {
    try {
      const r = await fetch(htmlviewUrl(id), { cache: "no-store" });
      if (r.ok) tabs = parseTabs(await r.text());
    } catch { /* Fallback unten */ }
  }
  if (!tabs.length) return { tabs: [], data: [{ key: "csv", label: "", csv: await fetchCsv(url) }], failed: [] };
  const auto = !selected;
  const wanted = auto ? tabs.filter((t) => isLeadTab(t.name)) : tabs.filter((t) => selected!.includes(t.gid));
  const results = await Promise.allSettled(wanted.map(async (t) => ({ key: t.gid, label: tabLabel(t.name), csv: await fetchCsv(url, t.gid) })));
  const data: SheetData[] = [];
  const failed: string[] = [];
  let firstErr: unknown = null;
  results.forEach((r, i) => {
    if (r.status === "rejected") { failed.push(wanted[i].name); firstErr ??= r.reason; return; }
    // automatisch nur Blätter mit Datumsspalte (Lead-Listen), keine Übersichten
    if (auto && !parseCsv(r.value.csv).columns.date) return;
    data.push(r.value);
  });
  if (!data.length && firstErr) throw firstErr;
  return { tabs, data, failed };
}

const parseData = (data: SheetData[]) =>
  data.length ? mergeParsed(data.map((d) => parseCsv(d.csv, d.label ? { group: d.label, key: d.key } : {}))) : parseCsv("");

type Source = { kind: "demo" } | { kind: "url" } | { kind: "file"; name: string };
type View = "briefing" | "since" | "followup" | "all";

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => ({ ...DEFAULT_SETTINGS, ...store.get("lb.settings", {}) }));
  const [data, setData] = useState<SheetData[]>(() => store.get("lb.data", [] as SheetData[]));
  const [tabs, setTabs] = useState<Tab[]>(() => store.get("lb.tabs", [] as Tab[]));
  const [warning, setWarning] = useState("");
  const [source, setSource] = useState<Source>(() => store.get("lb.source", { kind: "demo" } as Source));
  const [seen, setSeen] = useState<string[] | null>(() => store.get<string[] | null>("lb.seen", null));
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("briefing");
  const [group, setGroup] = useState<string>("alle");
  const [q, setQ] = useState("");
  const [perm, setPerm] = useState(() => (typeof Notification !== "undefined" ? Notification.permission : "denied"));
  const { canInstall, installed, install } = useInstall();
  const updateAvailable = useUpdateCheck();

  useEffect(() => store.set("lb.settings", settings), [settings]);
  useEffect(() => store.set("lb.source", source), [source]);
  useEffect(() => store.set("lb.seen", seen), [seen]);

  // Demo-Daten nur beim Laden neu erzeugen, nicht bei jedem Uhr-Tick
  const parseKey = source.kind === "demo" ? `demo-${loadedAt?.getTime() ?? 0}` : data;
  const parsed = useMemo(
    () => (source.kind === "demo" ? parseCsv(demoCsv(new Date())) : parseData(data)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parseKey, source.kind],
  );
  const { leads, groups, groupLabel, columns, dateOnly } = parsed;
  const hasHandled = !!(columns.seller || columns.contacted);
  const hasQualified = !!columns.qualified;

  const loadingRef = useRef(false);
  const load = useCallback(async () => {
    if (source.kind !== "url" || !settings.url) { setLoadedAt(new Date()); return; }
    if (loadingRef.current) return;
    loadingRef.current = true; setLoading(true);
    try {
      const res = await loadSheets(settings.url, settings.tabs);
      setData(res.data); store.set("lb.data", res.data);
      if (res.tabs.length) { setTabs(res.tabs); store.set("lb.tabs", res.tabs); }
      setWarning(res.failed.length ? `Disse fanene kunne ikke lastes: ${res.failed.join(", ")}.` : "");
      setLoadedAt(new Date()); setError("");
    } catch (e) {
      setError(`Kunne ikke laste regnearket (${(e as Error).message}).`);
    } finally { loadingRef.current = false; setLoading(false); }
  }, [source.kind, settings.url, settings.tabs?.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // Laden: beim Start, im Intervall und wenn das Fenster wieder sichtbar wird
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const id = setInterval(load, Math.max(1, settings.refreshMinutes) * 60e3);
    return () => clearInterval(id);
  }, [load, settings.refreshMinutes]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") { setNow(new Date()); load(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30e3);
    return () => clearInterval(id);
  }, []);

  /* ---------- Briefing ---------- */
  const briefing = lastBriefing(now, settings);
  const windowStart = previousBriefing(briefing, settings);
  const next = nextBriefing(now, settings);
  const valid = leads.filter((l) => !l.spam);
  const inBriefing = valid.filter((l) => inRange(l, windowStart, briefing));
  const since = valid.filter((l) => inRange(l, briefing, null));
  const prevWindow = valid.filter((l) => inRange(l, previousBriefing(windowStart, settings), windowStart));
  const followUp = valid.filter((l) => needsFollowUp(l));
  const last30 = valid.filter((l) => +now - +l.date < 30 * 864e5);
  const qualified30 = last30.filter((l) => isYes(l.qualified)).length;
  const seenSet = useMemo(() => new Set(seen ?? []), [seen]);
  const isFresh = (l: Lead) => !l.spam && (seen ? !seenSet.has(l.id) : inRange(l, windowStart, null));
  const unseen = leads.filter(isFresh);

  // Zeitraum: bei reinen Datumsangaben tageweise, sonst ab Uhrzeit
  const lastDay = addDays(startOfDay(briefing), -1);
  const period = dateOnly
    ? sameDay(windowStart, lastDay)
      ? `Innkommet ${dayName(lastDay, now).toLowerCase() === "i går" ? "i går" : fDay.format(lastDay)}`
      : `Innkommet ${fDay.format(windowStart)} – ${fDay.format(lastDay)}`
    : `siden ${fDay.format(windowStart)} kl. ${fTime.format(windowStart)}`;

  // Sobald die Briefing-Zeit erreicht ist: neu laden, damit Zahlen und Benachrichtigung aktuell sind
  useEffect(() => { if (+now - +briefing < 60e3 * 2) load(); }, [+briefing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Benachrichtigung genau einmal pro Briefing – erst nach einem Laden, das nach der Briefing-Zeit lag
  useEffect(() => {
    if (!settings.notify || !loadedAt || loadedAt < briefing || +now - +briefing > 6 * 3600e3) return;
    if (store.get("lb.notifiedFor", 0) === +briefing) return;
    store.set("lb.notifiedFor", +briefing);
    notify("Lead-briefing", `${inBriefing.length === 0 ? "Ingen nye leads" : leadsWord(inBriefing.length, "ny")} · ${period}`);
  }, [+briefing, loadedAt, settings.notify]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fenstertitel und Zähler auf dem Taskleisten-Symbol
  useEffect(() => {
    document.title = unseen.length ? `(${unseen.length}) Lead-briefing` : "Lead-briefing";
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    try { (unseen.length ? nav.setAppBadge?.(unseen.length) : nav.clearAppBadge?.())?.catch(() => {}); } catch { /* nicht unterstützt */ }
  }, [unseen.length]);

  const base = view === "briefing" ? inBriefing : view === "since" ? since : view === "followup" ? followUp : leads;
  const list = base
    .filter((l) => group === "alle" || l.group === group)
    .filter((l) => !q || [l.name, l.email, l.phone, l.campaign, l.note, l.sourceRaw, l.seller, l.location, l.status, ...l.wishes].join(" ").toLowerCase().includes(q.toLowerCase()));

  const waiting = source.kind === "url" && !loadedAt && !data.length;
  const greeting = now.getHours() < 10 ? "God morgen" : now.getHours() < 18 ? "God dag" : "God kveld";
  const delta = inBriefing.length - prevWindow.length;
  // Briefing-Leads zuerst; bei wenigen mit den zuletzt eingegangenen auf 4 auffüllen
  const earlier = valid.filter((l) => !inBriefing.includes(l) && !since.includes(l)).slice(0, Math.max(0, 4 - inBriefing.length));
  const color = (g: string) => groupColor(g, groups);
  const showFollowUp = () => { setView("followup"); setGroup("alle"); document.getElementById("leads")?.scrollIntoView({ behavior: "smooth" }); };

  const askPermission = async () => {
    if (typeof Notification === "undefined") return;
    try { setPerm(await Notification.requestPermission()); } catch { /* Sandbox */ }
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
            <SunIcon className="size-5" />
          </div>
          <div className="mr-auto min-w-0 leading-tight">
            <div className="font-semibold">Lead-briefing</div>
            <div className="truncate text-xs text-muted-foreground">
              {source.kind === "demo" ? "Eksempeldata" : source.kind === "file" ? source.name : "Google-regneark"}
              {loadedAt ? ` · oppdatert ${fTime.format(loadedAt)}` : loading ? " · laster …" : ""}
              {` · neste briefing ${until(next, now)}`}
            </div>
          </div>
          {canInstall && (
            <Button variant="outline" onClick={install} className="hidden sm:inline-flex">
              <DownloadIcon /> Installer som app
            </Button>
          )}
          <Button variant="outline" size="icon" onClick={load} aria-label="Last inn på nytt" title="Last inn på nytt" disabled={loading}>
            <ReloadIcon className={cn("size-4", loading && "animate-spin")} />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setOpen(true)} aria-label="Innstillinger" title="Innstillinger">
            <GearIcon className="size-4" />
          </Button>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-5 px-4 py-6">
        {updateAvailable && (
          <Notice icon={<UpdateIcon className="size-5" />} text="En ny versjon av appen er tilgjengelig.">
            <Button size="sm" onClick={() => location.reload()}>Oppdater</Button>
          </Notice>
        )}
        {source.kind === "demo" && (
          <Notice icon={<TableIcon className="size-5" />} text="Du ser eksempeldata. Koble til Google-regnearket ditt, så vises de ekte leadsene her.">
            <Button size="sm" onClick={() => setOpen(true)}>Koble til regneark</Button>
          </Notice>
        )}
        {settings.notify && perm === "default" && (
          <Notice icon={<BellIcon className="size-5" />} text={`Vil du få et varsel kl. ${settings.briefingTime} når briefingen er klar?`}>
            <Button size="sm" variant="outline" onClick={askPermission}>Slå på varsler</Button>
          </Notice>
        )}
        {warning && !error && (
          <div role="status" className="flex items-start gap-3 rounded-xl border p-4 text-sm">
            <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span>{warning}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
            <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{error} {data.length ? "Viser sist lastede versjon." : "Sjekk at lenken er riktig og at regnearket er delt med «Alle med lenken»."}</span>
          </div>
        )}

        {/* Briefing */}
        <section className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Card className="gap-6">
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <ClockIcon /> Briefing {fLong.format(briefing)} kl. {fTime.format(briefing)}
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                {greeting}! {waiting ? "Laster leads …" : inBriefing.length === 0 ? "Ingen nye leads" : leadsWord(inBriefing.length, "ny")}
              </CardTitle>
              <p className="text-muted-foreground">
                {period}
                {(prevWindow.length > 0 || inBriefing.length > 0) && (
                  <> · {delta === 0 ? "like mange som forrige briefing" : `${delta > 0 ? "+" : "−"}${Math.abs(delta)} mot forrige briefing`}</>
                )}
                {inBriefing.length === 0 && valid[0] && <> · siste lead kom {ago(valid[0].date, now)}</>}
              </p>
            </CardHeader>
            <CardContent className="grid gap-5">
              {inBriefing.length > 0 && <GroupBar leads={inBriefing} groups={groups} color={color} />}
              {[
                { title: "", ls: inBriefing.slice(0, 6), dim: false },
                { title: inBriefing.length ? "Kom inn tidligere" : "Sist innkommet", ls: earlier, dim: inBriefing.length > 0 },
              ].filter((s) => s.ls.length > 0).map((s) => (
                <div key={s.title || "briefing"} className="grid gap-2">
                  {s.title && <div className="text-sm font-medium text-muted-foreground">{s.title}</div>}
                  <div className={cn("grid gap-3 sm:grid-cols-2", s.dim && "opacity-70")}>
                    {s.ls.map((l) => (
                      <div key={l.id} className="flex items-center gap-3 rounded-lg border p-3">
                        <Dot color={color(l.group)} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{l.name}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            {when(l, now)}{l.location ? ` · ${l.location.split(",").pop()?.trim()}` : ""}{l.herd ? ` · ${l.herd}` : ""}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-5">
            <Stat title="Siden briefing" value={since.length}
              hint={since.length ? `sist: ${when(since[0], now)}` : "ingenting nytt ennå"} accent={since.length > 0}
              onClick={() => { setView("since"); setGroup("alle"); document.getElementById("leads")?.scrollIntoView({ behavior: "smooth" }); }} />
            <Stat title="Trenger oppfølging" value={followUp.length}
              hint={hasHandled ? `ingen selger og ikke ringt${hasQualified ? ", ikke avvist" : ""}, uten spam` : "status tom eller «Ny»"}
              onClick={showFollowUp} />
            <Stat title="Siste 30 dager" value={last30.length}
              hint={hasQualified ? `hvorav ${qualified30} kvalifisert` : `neste briefing ${until(next, now)}`} icon={<BellIcon />} />
          </div>
        </section>

        <Timeline leads={valid} now={now} groups={groups} color={color} groupLabel={groupLabel} />

        {/* Liste */}
        <Card id="leads" className="scroll-mt-20">
          <CardHeader className="gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle className="mr-auto text-lg">Leads</CardTitle>
              {unseen.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => setSeen(leads.map((l) => l.id))}>
                  <CheckIcon /> Merk {unseen.length} som sett
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Tabs value={view} onValueChange={(v) => setView(v as View)} className="max-w-full">
                <TabsList>
                  <TabsTrigger value="briefing">I briefingen <Count n={inBriefing.length} /></TabsTrigger>
                  <TabsTrigger value="since">Siden briefing <Count n={since.length} /></TabsTrigger>
                  <TabsTrigger value="followup">Oppfølging <Count n={followUp.length} /></TabsTrigger>
                  <TabsTrigger value="all">Alle <Count n={leads.length} /></TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="relative ml-auto w-full sm:w-64">
                <MagnifyingGlassIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input id="sok" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Navn, sted, selger …" aria-label="Søk" className="pl-9" />
              </div>
            </div>
            {groups.length > 1 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={`Filtrer etter ${groupLabel}`}>
                {["alle", ...groups].map((g) => (
                  <button
                    key={g}
                    onClick={() => setGroup(g)}
                    title={g}
                    aria-pressed={group === g}
                    className={cn(
                      "inline-flex h-9 max-w-full items-center gap-2 rounded-full border px-3 text-sm transition-colors cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      group === g ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
                    )}
                  >
                    {g !== "alle" && <Dot color={color(g)} />}
                    <span className="truncate">{g === "alle" ? (groupLabel === "kanal" ? "Alle kanaler" : "Alle kampanjer") : g}</span>
                  </button>
                ))}
              </div>
            )}
          </CardHeader>
          <CardContent>
            {list.length === 0 ? (
              <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                {waiting ? "Laster regnearket …" : leads.length === 0 ? "Ingen leads funnet. Sjekk lenken og kolonnene under Innstillinger." : "Ingen leads i denne visningen."}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {list.slice(0, 200).map((l) => (
                  <LeadRow key={l.id} l={l} now={now} fresh={isFresh(l)} color={color(l.group)} />
                ))}
              </ul>
            )}
            {list.length > 200 && <p className="mt-3 text-sm text-muted-foreground">Viser de nyeste 200 av {list.length}.</p>}
          </CardContent>
        </Card>

        {source.kind === "demo" && <p className="text-center text-xs text-muted-foreground">Navn, numre og kampanjer er eksempeldata.</p>}
      </main>

      <SettingsDialog
        open={open} onOpenChange={setOpen} settings={settings} source={source} columns={columns} skipped={parsed.skipped}
        tabs={tabs} activeTabs={data.map((d) => d.key)}
        canInstall={canInstall} installed={installed} onInstall={install} perm={perm} onAskPermission={askPermission}
        onSave={(s, src, fileText) => {
          const changed = src.kind !== source.kind || s.url !== settings.url || fileText != null;
          setSettings(s);
          const tabsChanged = (s.tabs ?? []).join(",") !== (settings.tabs ?? []).join(",") || (s.tabs === null) !== (settings.tabs === null);
          if (fileText != null) { const d = [{ key: "file", label: "", csv: fileText }]; setData(d); store.set("lb.data", d); }
          if (changed) { setSeen(null); setError(""); setWarning(""); }
          if (src.kind === "url" && s.url !== settings.url) { setData([]); setTabs([]); setLoadedAt(null); }
          setSource(src);
          if (src.kind !== "url") setLoadedAt(new Date());
          else if (!changed && !tabsChanged) load();
        }}
      />
    </div>
  );
}

/* ---------- Bausteine ---------- */

function Notice({ icon, text, children }: { icon: React.ReactNode; text: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4 text-sm">
      <span className="text-muted-foreground">{icon}</span>
      <span className="mr-auto">{text}</span>
      {children}
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />;
}
function Count({ n }: { n: number }) {
  return <span className="rounded bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{n}</span>;
}

function Stat({ title, value, hint, accent, icon, onClick }: {
  title: string; value: number; hint: string; accent?: boolean; icon?: React.ReactNode; onClick?: () => void;
}) {
  const body = (
    <>
      <CardHeader className="flex-row items-center justify-between">
        <CardDescription>{title}</CardDescription>
        {accent ? <Badge variant="fresh">Ny</Badge> : icon && <span className="text-muted-foreground">{icon}</span>}
      </CardHeader>
      <CardContent>
        <div className="text-4xl font-semibold tabular-nums tracking-tight">{value}</div>
        <div className="mt-1 text-sm text-muted-foreground">{hint}</div>
      </CardContent>
    </>
  );
  if (!onClick) return <Card className="gap-2">{body}</Card>;
  return (
    <button type="button" onClick={onClick}
      className="bg-card text-card-foreground flex cursor-pointer flex-col gap-2 rounded-xl border py-5 text-left shadow-sm transition-colors outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50">
      {body}
    </button>
  );
}

function GroupBar({ leads, groups, color }: { leads: Lead[]; groups: string[]; color: (g: string) => string }) {
  const counts = groups.map((g) => ({ g, n: leads.filter((l) => l.group === g).length })).filter((x) => x.n > 0);
  return (
    <div className="grid gap-3">
      <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img"
        aria-label={counts.map(({ g, n }) => `${g}: ${n}`).join(", ")}>
        {counts.map(({ g, n }) => (
          <div key={g} style={{ width: `${(n / leads.length) * 100}%`, background: color(g) }} className="h-full border-r-2 border-card last:border-r-0" />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {counts.map(({ g, n }) => (
          <span key={g} className="inline-flex min-w-0 items-center gap-2">
            <Dot color={color(g)} /> <span className="truncate">{g}</span> <span className="font-semibold tabular-nums">{n}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Tagesbalken, wenn genug los ist – sonst Wochenbalken über 12 Wochen. */
function Timeline({ leads, now, groups, color, groupLabel }: {
  leads: Lead[]; now: Date; groups: string[]; color: (g: string) => string; groupLabel: string;
}) {
  const today = startOfDay(now);
  const recent = leads.filter((l) => +today - +startOfDay(l.date) < 14 * 864e5).length;
  const weekly = recent < 20;
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  const buckets = Array.from({ length: weekly ? 12 : 14 }, (_, i) => {
    const from = weekly ? addDays(monday, -7 * (11 - i)) : addDays(today, -(13 - i));
    const to = addDays(from, weekly ? 7 : 1);
    const ls = leads.filter((l) => l.date >= from && l.date < to);
    return { from, ls, current: weekly ? i === 11 : i === 13 };
  });
  const max = Math.max(1, ...buckets.map((b) => b.ls.length));
  const label = (b: (typeof buckets)[number]) =>
    weekly ? (b.current ? "Denne uka" : `${b.from.getDate()}.${b.from.getMonth() + 1}.`) : b.current ? "I dag" : b.from.toLocaleDateString(LOCALE, { weekday: "narrow" });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{weekly ? "Innkommet siste 12 uker" : "Innkommet siste 14 dager"}</CardTitle>
        <CardDescription>Leads per {weekly ? "uke" : "dag"}, etter {groupLabel} · uten spam</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex h-40 items-end gap-1 sm:gap-2">
          {buckets.map((b) => (
            <div key={+b.from} className="flex h-full flex-1 flex-col items-center justify-end gap-1"
              title={`${weekly ? "Uke fra " : ""}${fDay.format(b.from)}: ${b.ls.length}`}>
              <span className="text-[11px] tabular-nums text-muted-foreground">{b.ls.length || ""}</span>
              <div className="flex w-full max-w-9 flex-col-reverse overflow-hidden rounded-sm" style={{ height: `${(b.ls.length / max) * 100}%` }}>
                {groups.map((g) => {
                  const n = b.ls.filter((l) => l.group === g).length;
                  return n > 0 && <div key={g} style={{ height: `${(n / b.ls.length) * 100}%`, background: color(g) }} className="border-t border-card" />;
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-1 sm:gap-2">
          {buckets.map((b, i) => (
            <span key={+b.from} className={cn("min-w-0 flex-1 text-center text-[11px] leading-tight text-muted-foreground", b.current && "font-semibold text-foreground",
              weekly && !b.current && (buckets.length - 1 - i) % 2 === 1 && "max-sm:invisible")}>
              {label(b)}
              {!weekly && !b.current && <span className="hidden sm:inline"><br />{b.from.getDate()}.</span>}
            </span>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

const host = (u: string) => { try { return new URL(u).hostname.replace(/^(www|l|lm|m)\./, ""); } catch { return u; } };

function LeadRow({ l, now, fresh, color }: { l: Lead; now: Date; fresh: boolean; color: string }) {
  const phone = formatPhone(l.phone);
  const via = l.sourceRaw && l.sourceRaw !== l.group ? host(l.sourceRaw) : "";
  return (
    <li className={cn("grid gap-3 p-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] sm:gap-4", l.spam && "opacity-50")}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-1.5"><Dot color={color} /></span>
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{l.name}</span>
            {fresh && <Badge variant="fresh">Ny</Badge>}
            {l.spam && <Badge variant="secondary">{l.seller || l.status}</Badge>}
            {!l.spam && isYes(l.qualified) && <Badge variant="secondary"><CheckIcon /> Kvalifisert</Badge>}
            {!l.spam && isNo(l.qualified) && <Badge variant="outline" className="text-muted-foreground">Ikke kvalifisert</Badge>}
          </div>
          <div className="text-sm text-muted-foreground">
            {when(l, now)} · {l.group}{l.campaign && l.campaign !== l.group ? ` · ${l.campaign}` : ""}{via ? ` · via ${via}` : ""}
          </div>
          {(l.herd || l.wishes.length > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {l.herd && <Badge variant="outline">Besetning {l.herd}</Badge>}
              {l.wishes.map((w) => <Badge key={w} variant="outline" className="font-normal">{w}</Badge>)}
            </div>
          )}
          {l.note && <div className="text-sm">«{l.note}»</div>}
          {l.status && !l.spam && <div className="text-sm text-muted-foreground">Status: {l.status}</div>}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 pl-5.5 text-sm sm:pl-0">
        {l.handled !== null && !l.spam && (
          <div>
            {l.seller ? <Badge variant="secondary">Selger: {l.seller}</Badge>
              : l.handled ? <Badge variant="secondary"><CheckIcon /> Kunden er ringt</Badge>
              : isNo(l.qualified) ? <Badge variant="outline" className="text-muted-foreground">Ikke fulgt opp</Badge>
              : <Badge variant="outline" className="border-fresh text-fresh">Ikke fulgt opp</Badge>}
          </div>
        )}
        {l.phone && (
          phone.tel ? (
            <a href={`tel:${phone.tel}`} className="inline-flex items-center gap-2 hover:underline">
              <MobileIcon className="shrink-0 text-muted-foreground" />{phone.display}
            </a>
          ) : (
            <span className="inline-flex items-center gap-2"><MobileIcon className="shrink-0 text-muted-foreground" />{phone.display}</span>
          )
        )}
        {l.email && (
          <a href={`mailto:${l.email}`} className="inline-flex min-w-0 items-center gap-2 hover:underline">
            <EnvelopeClosedIcon className="shrink-0 text-muted-foreground" /><span className="truncate">{l.email}</span>
          </a>
        )}
        {l.location && (
          <span className="inline-flex min-w-0 items-start gap-2 text-muted-foreground">
            <SewingPinIcon className="mt-0.5 shrink-0" /><span>{l.location}</span>
          </span>
        )}
      </div>
    </li>
  );
}

const COLUMN_LABELS: Record<string, string> = {
  date: "Dato", name: "Navn", email: "E-post", phone: "Telefon", sourceRaw: "Kilde/kanal", campaign: "Kampanje",
  qualified: "Kvalifisert", seller: "Selger", contacted: "Kunde ringt", herd: "Besetning", wishes: "Ønsker", status: "Status", note: "Kommentar", location: "Sted",
};

function SettingsDialog({
  open, onOpenChange, settings, source, columns, skipped, onSave, canInstall, installed, onInstall, perm, onAskPermission, tabs, activeTabs,
}: {
  tabs: Tab[]; activeTabs: string[];
  open: boolean; onOpenChange: (o: boolean) => void; settings: Settings; source: Source;
  columns: Record<string, string | undefined>; skipped: number;
  onSave: (s: Settings, src: Source, fileText?: string) => void;
  canInstall: boolean; installed: boolean; onInstall: () => void;
  perm: NotificationPermission | "denied"; onAskPermission: () => void;
}) {
  const [s, setS] = useState(settings);
  const [refresh, setRefresh] = useState(String(settings.refreshMinutes));
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  useEffect(() => { if (open) { setS(settings); setRefresh(String(settings.refreshMinutes)); setFile(null); } }, [open, settings]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Innstillinger</DialogTitle>
          <DialogDescription>Hvor leadsene kommer fra, og når briefingen vises.</DialogDescription>
        </DialogHeader>

        <form
          id="settings"
          className="-mx-6 grid min-h-0 flex-1 gap-5 overflow-y-auto px-6 py-1"
          onSubmit={(e) => {
            e.preventDefault();
            const url = s.url.trim();
            const src: Source = file ? { kind: "file", name: file.name } : url ? { kind: "url" } : source.kind === "file" ? source : { kind: "demo" };
            const refreshMinutes = Math.min(120, Math.max(1, Math.round(+refresh) || 5));
            const tabsSel = url !== settings.url ? null : s.tabs;
            onSave({ ...s, url: file ? "" : url, refreshMinutes, tabs: tabsSel }, src, file?.text);
            onOpenChange(false);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="url">Lenke til Google-regnearket</Label>
            <Input id="url" type="url" value={s.url} onChange={(e) => setS({ ...s, url: e.target.value })} placeholder="https://docs.google.com/spreadsheets/d/…" />
            <p className="text-xs text-muted-foreground">
              Delingslenke («Alle med lenken: Leser») eller <b>Fil → Del → Publiser på nettet</b> som CSV.
              Alle faner med leads hentes automatisk.
            </p>
          </div>

          {source.kind === "url" && tabs.length > 0 && s.url === settings.url && (
            <fieldset className="grid gap-2 rounded-lg border p-3 text-sm">
              <legend className="px-1 font-medium">Faner med leads</legend>
              <p className="text-xs text-muted-foreground">
                {s.tabs === null ? "Velges automatisk: alle faner med dato-kolonne, uten søkere og oversikter." : "Valgt manuelt."}
                {s.tabs !== null && <> <button type="button" className="underline" onClick={() => setS({ ...s, tabs: null })}>Velg automatisk</button></>}
              </p>
              {tabs.map((t) => {
                const on = s.tabs === null ? activeTabs.includes(t.gid) : s.tabs.includes(t.gid);
                return (
                  <div key={t.gid} className="flex items-center justify-between gap-3">
                    <Label htmlFor={`fane-${t.gid}`} className="font-normal">{t.name}</Label>
                    <Switch id={`fane-${t.gid}`} checked={on} onCheckedChange={(v) => {
                      const cur = s.tabs ?? activeTabs.filter((g) => tabs.some((x) => x.gid === g));
                      setS({ ...s, tabs: v ? [...new Set([...cur, t.gid])] : cur.filter((g) => g !== t.gid) });
                    }} />
                  </div>
                );
              })}
            </fieldset>
          )}

          <div className="grid gap-2">
            <Label htmlFor="fil">… eller last inn en CSV-fil</Label>
            <label className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 text-sm hover:bg-accent focus-within:ring-[3px] focus-within:ring-ring/50">
              <UploadIcon /> <span className="truncate">{file ? file.name : "Velg fil"}</span>
              <input id="fil" type="file" accept=".csv,text/csv" className="sr-only"
                onChange={async (e) => { const f = e.target.files?.[0]; if (f) setFile({ name: f.name, text: await f.text() }); }} />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="tid">Briefing kl.</Label>
              <Input id="tid" type="time" lang="nb" value={s.briefingTime} onChange={(e) => setS({ ...s, briefingTime: e.target.value || "08:00" })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="intervall">Oppdater hvert (1–120 min)</Label>
              <Input id="intervall" type="number" inputMode="numeric" value={refresh} onChange={(e) => setRefresh(e.target.value)} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="helg" className="grid gap-1">
              Samle helgen på mandag
              <span className="text-xs font-normal text-muted-foreground">Ingen briefing lørdag og søndag – mandag viser alt siden fredag.</span>
            </Label>
            <Switch id="helg" checked={s.weekendToMonday} onCheckedChange={(v) => setS({ ...s, weekendToMonday: v })} />
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="varsel" className="grid gap-1">
              Varsel ved briefing
              <span className="text-xs font-normal text-muted-foreground">
                {perm === "granted" ? "Tillatt – vises når appen er åpen eller kjører i bakgrunnen." : perm === "denied" ? "Blokkert i nettleseren. Tillat varsler for siden i nettleserens innstillinger." : "Nettleseren spør én gang om tillatelse."}
              </span>
            </Label>
            <Switch id="varsel" checked={s.notify}
              onCheckedChange={(v) => { setS({ ...s, notify: v }); if (v && perm === "default") onAskPermission(); }} />
          </div>

          <div className="grid gap-3 rounded-lg border p-3 text-sm">
            <div className="flex items-center gap-2 font-medium"><DesktopIcon /> Skrivebordsapp og autostart</div>
            {installed ? (
              <p className="text-muted-foreground">Kjører som installert app.</p>
            ) : canInstall ? (
              <Button type="button" variant="secondary" onClick={onInstall} className="w-fit"><DownloadIcon /> Installer som app</Button>
            ) : (
              <p className="text-muted-foreground">Åpne siden i Edge eller Chrome og klikk på installer-ikonet i adressefeltet (eller meny ⋯ → Apper → «Installer dette nettstedet som en app»).</p>
            )}
            <p className="text-muted-foreground">Start automatisk med Windows:</p>
            <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground">
              <li><b className="text-foreground">Edge:</b> åpne <code>edge://apps</code> → ⋯ ved «Lead-briefing» → <b className="text-foreground">start automatisk ved pålogging</b>.</li>
              <li><b className="text-foreground">Chrome:</b> åpne <code>chrome://apps</code> → høyreklikk på «Lead-briefing» → <b className="text-foreground">start appen ved pålogging</b>.</li>
              <li><b className="text-foreground">Alltid mulig:</b> Win + R → <code>shell:startup</code> → dra snarveien til appen fra Start-menyen inn i mappen.</li>
            </ol>
          </div>

          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">Gjenkjente kolonner</summary>
            <ul className="mt-2 grid grid-cols-1 gap-1 text-muted-foreground sm:grid-cols-2">
              {Object.entries(COLUMN_LABELS).map(([k, v]) => (
                <li key={k} className="truncate">{v}: <span className={columns[k] ? "text-foreground" : ""}>{columns[k] ?? "–"}</span></li>
              ))}
            </ul>
            {skipped > 0 && <p className="mt-2 text-muted-foreground">{skipped} rader uten lesbar dato ble hoppet over.</p>}
          </details>
        </form>

        <DialogFooter>
          {source.kind !== "demo" && (
            <Button variant="ghost" className="sm:mr-auto" onClick={() => { onSave({ ...s, url: "" }, { kind: "demo" }); onOpenChange(false); }}>
              Vis eksempeldata
            </Button>
          )}
          <DialogClose asChild><Button variant="outline">Avbryt</Button></DialogClose>
          <Button type="submit" form="settings">Lagre</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
