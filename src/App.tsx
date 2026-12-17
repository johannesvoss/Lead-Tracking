import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BellIcon, CheckIcon, ClockIcon, DesktopIcon, DownloadIcon, EnvelopeClosedIcon, ExclamationTriangleIcon, GearIcon,
  MagnifyingGlassIcon, MobileIcon, ReloadIcon, SewingPinIcon, SunIcon, TableIcon, UploadIcon,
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
  DEFAULT_SETTINGS, demoCsv, groupColor, inRange, isOpen, lastBriefing, nextBriefing, parseCsv,
  previousBriefing, startOfDay, toCsvUrl, type Lead, type Settings,
} from "@/lib/leads";
import { cn } from "@/lib/utils";

/* ---------- Speicher ---------- */
const store = {
  get<T>(k: string, d: T): T {
    try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; }
  },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* egal */ } },
};

/* ---------- Formatierung ---------- */
const fTime = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const fDay = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short" });
const fLong = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" });
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function dayName(d: Date, now: Date) {
  if (sameDay(d, now)) return "Heute";
  if (sameDay(d, addDays(now, -1))) return "Gestern";
  return fDay.format(d);
}
const when = (l: Lead, now: Date) => (l.hasTime ? `${dayName(l.date, now)}, ${fTime.format(l.date)}` : dayName(l.date, now));
function until(d: Date, now: Date) {
  const m = Math.max(0, Math.round((+d - +now) / 60000));
  if (m < 60) return `in ${m} Min.`;
  const h = Math.floor(m / 60);
  return h < 24 ? `in ${h} Std. ${m % 60} Min.` : `${fDay.format(d)}, ${fTime.format(d)}`;
}
function ago(d: Date, now: Date) {
  const days = Math.round((+startOfDay(now) - +startOfDay(d)) / 864e5);
  return days <= 0 ? "heute" : days === 1 ? "gestern" : `vor ${days} Tagen`;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const yes = (v: string) => /^(ja|yes|y|true|1|x)$/i.test(v);
const no = (v: string) => /^(nei|nein|no|n|false|0)$/i.test(v);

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

async function notify(title: string, body: string) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const opts = { body, icon: "./icons/icon-192.png", badge: "./icons/icon-192.png", tag: "briefing" };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void (await reg.showNotification(title, opts));
  } catch { /* Fallback unten */ }
  try { new Notification(title, opts); } catch { /* Sandbox */ }
}

type Source = { kind: "demo" } | { kind: "url" } | { kind: "file"; name: string };
type View = "briefing" | "since" | "open" | "all";

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => ({ ...DEFAULT_SETTINGS, ...store.get("lb.settings", {}) }));
  const [csv, setCsv] = useState<string>(() => store.get("lb.csv", ""));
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
  const { canInstall, installed, install } = useInstall();

  useEffect(() => store.set("lb.settings", settings), [settings]);
  useEffect(() => store.set("lb.source", source), [source]);
  useEffect(() => store.set("lb.seen", seen), [seen]);

  // Demo-Daten nur beim Laden neu erzeugen, nicht bei jedem Uhr-Tick
  const parseKey = source.kind === "demo" ? `demo-${loadedAt?.getTime() ?? 0}` : csv;
  const parsed = useMemo(
    () => parseCsv(source.kind === "demo" ? demoCsv(new Date()) : csv),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parseKey, source.kind],
  );
  const { leads, groups, groupLabel, columns, dateOnly } = parsed;
  const hasSeller = !!columns.seller;
  const hasQualified = !!columns.qualified;

  const load = useCallback(async () => {
    if (source.kind !== "url" || !settings.url) { setLoadedAt(new Date()); return; }
    setLoading(true); setError("");
    try {
      const r = await fetch(toCsvUrl(settings.url), { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const t = await r.text();
      if (/^\s*<(!doctype|html)/i.test(t)) throw new Error("Google hat eine Anmeldeseite statt CSV geliefert – ist die Tabelle freigegeben?");
      setCsv(t); store.set("lb.csv", t); setLoadedAt(new Date());
    } catch (e) {
      setError(`Tabelle konnte nicht geladen werden (${(e as Error).message}). Angezeigt wird der zuletzt geladene Stand.`);
    } finally { setLoading(false); }
  }, [source.kind, settings.url]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const id = setInterval(load, Math.max(1, settings.refreshMinutes) * 60e3);
    return () => clearInterval(id);
  }, [load, settings.refreshMinutes]);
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
  const openLeads = valid.filter((l) => isOpen(l, hasSeller));
  const last30 = valid.filter((l) => +now - +l.date < 30 * 864e5);
  const qualified30 = last30.filter((l) => yes(l.qualified)).length;
  const seenSet = useMemo(() => new Set(seen ?? []), [seen]);
  const isFresh = (l: Lead) => !l.spam && (seen ? !seenSet.has(l.id) : inRange(l, windowStart, null));
  const unseen = leads.filter(isFresh);

  // Zeitraum-Text: bei reinen Datumsangaben tageweise, sonst ab Uhrzeit
  const lastDay = addDays(startOfDay(briefing), -1);
  const period = dateOnly
    ? sameDay(windowStart, lastDay) ? `Eingänge von ${dayName(lastDay, now).toLowerCase() === "gestern" ? "gestern" : fDay.format(lastDay)}`
      : `Eingänge ${fDay.format(windowStart)} bis ${fDay.format(lastDay)}`
    : `seit ${fDay.format(windowStart)}, ${fTime.format(windowStart)} Uhr`;

  useEffect(() => {
    const key = `lb.notified.${+briefing}`;
    if (!settings.notify || store.get(key, false) || +now - +briefing > 6 * 3600e3) return;
    store.set(key, true);
    notify("Lead-Briefing", `${plural(inBriefing.length, "neuer Lead", "neue Leads")} · ${period}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [+briefing, settings.notify]);

  const base = view === "briefing" ? inBriefing : view === "since" ? since : view === "open" ? openLeads : leads;
  const list = base
    .filter((l) => group === "alle" || l.group === group)
    .filter((l) => !q || [l.name, l.email, l.phone, l.campaign, l.note, l.sourceRaw, l.seller, l.location, l.status, ...l.wishes].join(" ").toLowerCase().includes(q.toLowerCase()));

  const greeting = now.getHours() < 11 ? "Guten Morgen" : now.getHours() < 18 ? "Guten Tag" : "Guten Abend";
  const delta = inBriefing.length - prevWindow.length;
  // Briefing-Leads zuerst; bei wenigen mit den zuletzt eingegangenen auf 4 auffüllen
  const earlier = valid.filter((l) => !inBriefing.includes(l) && !since.includes(l)).slice(0, Math.max(0, 4 - inBriefing.length));
  const color = (g: string) => groupColor(g, groups);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
            <SunIcon className="size-5" />
          </div>
          <div className="mr-auto min-w-0 leading-tight">
            <div className="font-semibold">Lead-Briefing</div>
            <div className="truncate text-xs text-muted-foreground">
              {source.kind === "demo" ? "Beispieldaten" : source.kind === "file" ? source.name : "Google-Tabelle"}
              {loadedAt && ` · aktualisiert ${fTime.format(loadedAt)}`}
              {` · nächstes Briefing ${until(next, now)}`}
            </div>
          </div>
          {canInstall && (
            <Button variant="outline" onClick={install} className="hidden sm:inline-flex">
              <DownloadIcon /> Als App installieren
            </Button>
          )}
          <Button variant="outline" size="icon" onClick={load} aria-label="Neu laden" disabled={loading}>
            <ReloadIcon className={cn("size-4", loading && "animate-spin")} />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setOpen(true)} aria-label="Einstellungen">
            <GearIcon className="size-4" />
          </Button>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl gap-5 px-4 py-6">
        {source.kind === "demo" && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4 text-sm">
            <TableIcon className="size-5 text-muted-foreground" />
            <span className="mr-auto">Du siehst Beispieldaten. Verbinde deine Google-Tabelle, dann erscheinen hier deine echten Leads.</span>
            <Button size="sm" onClick={() => setOpen(true)}>Tabelle verbinden</Button>
          </div>
        )}
        {error && (
          <div className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
            <ExclamationTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{error}</span>
          </div>
        )}

        {/* Briefing */}
        <section className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Card className="gap-6">
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <ClockIcon /> Briefing {fLong.format(briefing)}, {fTime.format(briefing)} Uhr
              </CardDescription>
              <CardTitle className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                {greeting}! {inBriefing.length === 0 ? "Keine neuen Leads" : plural(inBriefing.length, "neuer Lead", "neue Leads")}
              </CardTitle>
              <p className="text-muted-foreground">
                {period}
                {(prevWindow.length > 0 || inBriefing.length > 0) && (
                  <> · {delta === 0 ? "so viele wie im Briefing davor" : `${delta > 0 ? "+" : "−"}${Math.abs(delta)} gegenüber dem Briefing davor`}</>
                )}
                {inBriefing.length === 0 && valid[0] && <> · letzter Lead {ago(valid[0].date, now)}</>}
              </p>
            </CardHeader>
            <CardContent className="grid gap-5">
              {inBriefing.length > 0 && <GroupBar leads={inBriefing} groups={groups} color={color} />}
              {[
                { title: "", ls: inBriefing.slice(0, 6), dim: false },
                { title: inBriefing.length ? "Davor eingegangen" : "Zuletzt eingegangen", ls: earlier, dim: inBriefing.length > 0 },
              ].filter((s) => s.ls.length > 0).map((s) => (
                <div key={s.title} className="grid gap-2">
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
            <Stat title={dateOnly ? "Heute eingegangen" : "Seit dem Briefing"} value={since.length}
              hint={since.length ? `zuletzt ${when(since[0], now)}` : "noch nichts Neues"} accent={since.length > 0} />
            <Stat title={hasSeller ? "Noch niemandem zugeordnet" : "Noch nicht bearbeitet"} value={openLeads.length}
              hint={hasSeller ? "Verkäufer-Spalte leer, ohne Spam" : "Status leer oder „Neu“"}
              onClick={() => { setView("open"); document.getElementById("leads")?.scrollIntoView({ behavior: "smooth" }); }} />
            <Stat title="Letzte 30 Tage" value={last30.length}
              hint={hasQualified ? `davon ${qualified30} qualifiziert` : `Nächstes Briefing ${until(next, now)}`} icon={<BellIcon />} />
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
                  <CheckIcon /> {unseen.length} als gesehen markieren
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Tabs value={view} onValueChange={(v) => setView(v as View)}>
                <TabsList>
                  <TabsTrigger value="briefing">Im Briefing <Count n={inBriefing.length} /></TabsTrigger>
                  <TabsTrigger value="since">{dateOnly ? "Heute" : `Seit ${fTime.format(briefing)}`} <Count n={since.length} /></TabsTrigger>
                  <TabsTrigger value="open">Offen <Count n={openLeads.length} /></TabsTrigger>
                  <TabsTrigger value="all">Alle <Count n={leads.length} /></TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="relative ml-auto w-full sm:w-64">
                <MagnifyingGlassIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input id="suche" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, Ort, Verkäufer …" className="pl-9" />
              </div>
            </div>
            {groups.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {["alle", ...groups].map((g) => (
                  <button
                    key={g}
                    onClick={() => setGroup(g)}
                    title={g}
                    className={cn(
                      "inline-flex h-9 max-w-full items-center gap-2 rounded-full border px-3 text-sm transition-colors cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      group === g ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
                    )}
                  >
                    {g !== "alle" && <Dot color={color(g)} />}
                    <span className="truncate">{g === "alle" ? `Alle ${groupLabel === "Kanal" ? "Kanäle" : "Kampagnen"}` : g}</span>
                  </button>
                ))}
              </div>
            )}
          </CardHeader>
          <CardContent>
            {list.length === 0 ? (
              <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Keine Leads in dieser Ansicht.</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {list.slice(0, 200).map((l) => (
                  <LeadRow key={l.id} l={l} now={now} fresh={isFresh(l)} color={color(l.group)} hasSeller={hasSeller} />
                ))}
              </ul>
            )}
            {list.length > 200 && <p className="mt-3 text-sm text-muted-foreground">Die neuesten 200 von {list.length} werden angezeigt.</p>}
          </CardContent>
        </Card>

        {source.kind === "demo" && <p className="text-center text-xs text-muted-foreground">Namen, Nummern und Kampagnen sind Beispieldaten.</p>}
      </main>

      <SettingsDialog
        open={open} onOpenChange={setOpen} settings={settings} source={source} columns={columns} skipped={parsed.skipped}
        canInstall={canInstall} installed={installed} onInstall={install}
        onSave={(s, src, fileText) => {
          const changed = src.kind !== source.kind || s.url !== settings.url || fileText != null;
          setSettings(s);
          if (fileText != null) { setCsv(fileText); store.set("lb.csv", fileText); }
          if (changed) setSeen(null);
          setSource(src);
          setLoadedAt(new Date());
        }}
      />
    </div>
  );
}

/* ---------- Bausteine ---------- */

function Dot({ color }: { color: string }) {
  return <span className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />;
}
function Count({ n }: { n: number }) {
  return <span className="rounded bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{n}</span>;
}

function Stat({ title, value, hint, accent, icon, onClick }: {
  title: string; value: number; hint: string; accent?: boolean; icon?: React.ReactNode; onClick?: () => void;
}) {
  return (
    <Card className={cn("gap-2", onClick && "cursor-pointer transition-colors hover:bg-accent/50")} onClick={onClick}>
      <CardHeader className="flex-row items-center justify-between">
        <CardDescription>{title}</CardDescription>
        {accent ? <Badge variant="fresh">Neu</Badge> : icon && <span className="text-muted-foreground">{icon}</span>}
      </CardHeader>
      <CardContent>
        <div className="text-4xl font-semibold tabular-nums tracking-tight">{value}</div>
        <div className="mt-1 text-sm text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  );
}

function GroupBar({ leads, groups, color }: { leads: Lead[]; groups: string[]; color: (g: string) => string }) {
  const counts = groups.map((g) => ({ g, n: leads.filter((l) => l.group === g).length })).filter((x) => x.n > 0);
  return (
    <div className="grid gap-3">
      <div className="flex h-3 overflow-hidden rounded-full bg-muted">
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
    weekly ? (b.current ? "Diese W." : `${b.from.getDate()}.${b.from.getMonth() + 1}.`) : b.current ? "Heute" : b.from.toLocaleDateString("de-DE", { weekday: "narrow" });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{weekly ? "Eingang der letzten 12 Wochen" : "Eingang der letzten 14 Tage"}</CardTitle>
        <CardDescription>Leads pro {weekly ? "Woche" : "Tag"}, nach {groupLabel} · ohne Spam</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex h-40 items-end gap-1 sm:gap-2">
          {buckets.map((b) => (
            <div key={+b.from} className="flex h-full flex-1 flex-col items-center justify-end gap-1"
              title={`${weekly ? "Woche ab " : ""}${fDay.format(b.from)}: ${b.ls.length}`}>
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
          {buckets.map((b) => (
            <span key={+b.from} className={cn("flex-1 text-center text-[11px] leading-tight text-muted-foreground", b.current && "font-semibold text-foreground")}>
              {label(b)}
              {!weekly && !b.current && <span className="hidden sm:inline"><br />{b.from.getDate()}.</span>}
            </span>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function LeadRow({ l, now, fresh, color, hasSeller }: { l: Lead; now: Date; fresh: boolean; color: string; hasSeller: boolean }) {
  return (
    <li className={cn("grid gap-3 p-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] sm:gap-4", l.spam && "opacity-50")}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-1.5"><Dot color={color} /></span>
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{l.name}</span>
            {fresh && <Badge variant="fresh">Neu</Badge>}
            {l.spam && <Badge variant="secondary">{l.seller || l.status}</Badge>}
            {!l.spam && yes(l.qualified) && <Badge variant="secondary"><CheckIcon /> Qualifiziert</Badge>}
            {!l.spam && no(l.qualified) && <Badge variant="outline" className="text-muted-foreground">Nicht qualifiziert</Badge>}
          </div>
          <div className="text-sm text-muted-foreground">
            {when(l, now)} · {l.group}{l.sourceRaw && l.campaign ? ` · ${l.campaign}` : ""}
          </div>
          {(l.herd || l.wishes.length > 0) && (
            <div className="flex flex-wrap gap-1.5">
              {l.herd && <Badge variant="outline">Bestand {l.herd}</Badge>}
              {l.wishes.map((w) => <Badge key={w} variant="outline" className="font-normal">{w}</Badge>)}
            </div>
          )}
          {l.note && <div className="text-sm">„{l.note}“</div>}
          {l.status && !l.spam && <div className="text-sm text-muted-foreground">Status: {l.status}</div>}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 pl-5.5 text-sm sm:pl-0">
        {hasSeller && !l.spam && (
          <div>{l.seller ? <Badge variant="secondary">Verkäufer: {l.seller}</Badge> : <Badge variant="outline" className="border-fresh text-fresh">Noch nicht zugeordnet</Badge>}</div>
        )}
        {l.phone && (
          <a href={`tel:${l.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-2 hover:underline">
            <MobileIcon className="shrink-0 text-muted-foreground" />{l.phone}
          </a>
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
  date: "Datum", name: "Name", email: "E-Mail", phone: "Telefon", sourceRaw: "Quelle/Kanal", campaign: "Kampagne",
  qualified: "Qualifiziert", seller: "Verkäufer", herd: "Bestand", wishes: "Interesse", status: "Status", note: "Nachricht", location: "Ort",
};

function SettingsDialog({
  open, onOpenChange, settings, source, columns, skipped, onSave, canInstall, installed, onInstall,
}: {
  canInstall: boolean; installed: boolean; onInstall: () => void;
  open: boolean; onOpenChange: (o: boolean) => void; settings: Settings; source: Source;
  columns: Record<string, string | undefined>; skipped: number;
  onSave: (s: Settings, src: Source, fileText?: string) => void;
}) {
  const [s, setS] = useState(settings);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [perm, setPerm] = useState(typeof Notification !== "undefined" ? Notification.permission : "denied");
  useEffect(() => { if (open) { setS(settings); setFile(null); } }, [open, settings]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Einstellungen</DialogTitle>
          <DialogDescription>Woher die Leads kommen und wann das Briefing erscheint.</DialogDescription>
        </DialogHeader>

        <form
          id="settings"
          className="grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            const src: Source = file ? { kind: "file", name: file.name } : s.url.trim() ? { kind: "url" } : source.kind === "file" ? source : { kind: "demo" };
            onSave({ ...s, url: s.url.trim() }, src, file?.text);
            onOpenChange(false);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="url">Link zur Google-Tabelle</Label>
            <Input id="url" value={s.url} onChange={(e) => setS({ ...s, url: e.target.value })} placeholder="https://docs.google.com/spreadsheets/d/…" />
            <p className="text-xs text-muted-foreground">
              Freigabe-Link („Jeder mit dem Link: Betrachter“) oder <b>Datei → Freigeben → Im Web veröffentlichen</b> als CSV.
              Bei mehreren Tabellenblättern den Link mit dem richtigen Blatt geöffnet kopieren (enthält <code>gid=…</code>).
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="datei">… oder CSV-Datei laden</Label>
            <label className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 text-sm hover:bg-accent">
              <UploadIcon /> {file ? file.name : "Datei auswählen"}
              <input id="datei" type="file" accept=".csv,text/csv" className="sr-only"
                onChange={async (e) => { const f = e.target.files?.[0]; if (f) setFile({ name: f.name, text: await f.text() }); }} />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="zeit">Briefing um</Label>
              <Input id="zeit" type="time" value={s.briefingTime} onChange={(e) => setS({ ...s, briefingTime: e.target.value || "08:00" })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="intervall">Aktualisieren alle (Min.)</Label>
              <Input id="intervall" type="number" min={1} max={120} value={s.refreshMinutes} onChange={(e) => setS({ ...s, refreshMinutes: +e.target.value || 5 })} />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="wochenende" className="grid gap-1">
              Wochenende am Montag zusammenfassen
              <span className="text-xs font-normal text-muted-foreground">Kein Briefing Sa/So – Montag zeigt alles seit Freitag.</span>
            </Label>
            <Switch id="wochenende" checked={s.weekendToMonday} onCheckedChange={(v) => setS({ ...s, weekendToMonday: v })} />
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="benachrichtigung" className="grid gap-1">
              Benachrichtigung zum Briefing
              <span className="text-xs font-normal text-muted-foreground">
                {perm === "granted" ? "Erlaubt – erscheint, solange die App geöffnet ist." : perm === "denied" ? "Im Browser blockiert." : "Der Browser fragt einmal nach Erlaubnis."}
              </span>
            </Label>
            <Switch id="benachrichtigung" checked={s.notify}
              onCheckedChange={async (v) => {
                setS({ ...s, notify: v });
                if (v && typeof Notification !== "undefined" && Notification.permission === "default") {
                  try { setPerm(await Notification.requestPermission()); } catch { /* Sandbox */ }
                }
              }} />
          </div>

          <div className="grid gap-3 rounded-lg border p-3 text-sm">
            <div className="flex items-center gap-2 font-medium"><DesktopIcon /> Desktop-App &amp; Autostart</div>
            {installed ? (
              <p className="text-muted-foreground">Läuft als installierte App.</p>
            ) : canInstall ? (
              <Button type="button" variant="secondary" onClick={onInstall} className="w-fit"><DownloadIcon /> Als App installieren</Button>
            ) : (
              <p className="text-muted-foreground">In Edge oder Chrome öffnen, dann in der Adressleiste auf das Installieren-Symbol klicken (oder Menü ⋯ → Apps → „Diese Website als App installieren“).</p>
            )}
            <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground">
              <li><b className="text-foreground">Edge:</b> <code>edge://apps</code> öffnen → bei „Lead-Briefing“ auf ⋯ → <b className="text-foreground">„Beim Gerätestart automatisch starten“</b>.</li>
              <li><b className="text-foreground">Chrome:</b> <code>chrome://apps</code> öffnen → Rechtsklick auf „Lead-Briefing“ → <b className="text-foreground">„App beim Anmelden starten“</b>.</li>
            </ol>
          </div>

          <details className="rounded-lg border p-3 text-sm">
            <summary className="cursor-pointer font-medium">Erkannte Spalten</summary>
            <ul className="mt-2 grid grid-cols-1 gap-1 text-muted-foreground sm:grid-cols-2">
              {Object.entries(COLUMN_LABELS).map(([k, v]) => (
                <li key={k} className="truncate">{v}: <span className={columns[k] ? "text-foreground" : ""}>{columns[k] ?? "–"}</span></li>
              ))}
            </ul>
            {skipped > 0 && <p className="mt-2 text-muted-foreground">{skipped} Zeilen ohne lesbares Datum übersprungen.</p>}
          </details>
        </form>

        <DialogFooter>
          {source.kind !== "demo" && (
            <Button variant="ghost" className="sm:mr-auto" onClick={() => { onSave({ ...s, url: "" }, { kind: "demo" }); onOpenChange(false); }}>
              Beispieldaten zeigen
            </Button>
          )}
          <DialogClose asChild><Button variant="outline">Abbrechen</Button></DialogClose>
          <Button type="submit" form="settings">Speichern</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
