# Lead-Tracking · Morgen-Briefing

Zeigt jeden Morgen (Standard: 08:00, Wochenende wird am Montag zusammengefasst), welche Leads seit dem letzten Briefing in der Google-Tabelle eingegangen sind – gruppiert nach Kampagne bzw. Kanal, mit Verkäufer-Zuordnung, Qualifizierung und Spam-Filter.

Die Oberfläche ist auf **Norwegisch (Bokmål)**, damit alle Kolleg:innen sie lesen können.

Gebaut mit React, Tailwind CSS, shadcn/ui-Komponenten (Radix-Primitives), Radix Icons und Radix Colors.

## Tabelle anbinden
In der App auf ⚙️ → Link zur Google-Tabelle einfügen. Möglich sind:
- Freigabe-Link („Jeder mit dem Link: Betrachter“), oder
- **Datei → Freigeben → Im Web veröffentlichen** → Blatt wählen → CSV

Der Link wird nur lokal im Browser gespeichert, nicht im Repository.

**Mehrere Tabellenblätter:** Die App liest alle Blätter der Tabelle und nimmt automatisch jedes Blatt mit Datumsspalte als eigenen Kanal (z. B. „Fra Meta“ → *Meta*, „Fra nettside“ → *Nettside*, „Service eller deler“). Blätter mit Bewerbern („Søkere …“) oder Übersichten („… oversikt“) werden ausgelassen. In den Einstellungen unter *Faner med leads* lässt sich die Auswahl ändern.

Spalten werden automatisch erkannt (Deutsch, Englisch, Norwegisch, Meta-Lead-Export), z. B.
`Navn`, `Telefon`, `Epost`, `Kampanje`, `Kvalifisert lead`, `Selger`, `Beseting`, `Kunden ønsker`, `Sted`, `Status`.
Eine Datumsspalte ohne bekannten Namen wird am Inhalt erkannt (`2026.12.16`, `16.12.2026`, ISO).
Zeilen mit „Spam“ oder „Dobbeltregistrert“ bei Verkäufer/Status zählen nicht mit.
**Trenger oppfølging** = kein Spam/Test, nicht als „Kvalifisert lead = Nei“ abgelehnt, kein Verkäufer (`Selger`) eingetragen und kein Anrufdatum (`Kunden ringt dato`).

## Als Desktop-App mit Autostart (Windows)
1. https://johannesvoss.github.io/Lead-Tracking/ in **Edge** oder **Chrome** öffnen.
2. In der Adressleiste auf das Installieren-Symbol klicken (oder in der App auf „Als App installieren“).
   Die App bekommt ein eigenes Fenster, ein Startmenü- und Taskleisten-Symbol.
3. Autostart einschalten:
   - **Edge:** `edge://apps` → bei „Lead-briefing“ auf ⋯ → automatisch beim Anmelden starten
   - **Chrome:** `chrome://apps` → Rechtsklick auf „Lead-briefing“ → App beim Anmelden starten

   (Die genaue Beschriftung kann je nach Browser-Version leicht abweichen.)
   Alternativ: Win + R → `shell:startup` → eine Verknüpfung der App aus dem Startmenü in diesen Ordner ziehen.

Updates kommen automatisch: Jeder Push auf `main` ist beim nächsten Start der App da.

## Lokal starten
```bash
npm install
npm run dev
```

## Veröffentlichen (GitHub Pages)
Repository → Settings → Pages → Source: **GitHub Actions**. Jeder Push auf `main` baut und veröffentlicht die App.
