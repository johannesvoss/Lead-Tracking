# Lead-Tracking · Morgen-Briefing

Zeigt jeden Morgen (Standard: 08:00, Wochenende wird am Montag zusammengefasst), welche Leads seit dem letzten Briefing in der Google-Tabelle eingegangen sind – gruppiert nach Kampagne bzw. Kanal, mit Verkäufer-Zuordnung, Qualifizierung und Spam-Filter.

Gebaut mit React, Tailwind CSS, shadcn/ui-Komponenten (Radix-Primitives), Radix Icons und Radix Colors.

## Tabelle anbinden
In der App auf ⚙️ → Link zur Google-Tabelle einfügen. Möglich sind:
- Freigabe-Link („Jeder mit dem Link: Betrachter“), oder
- **Datei → Freigeben → Im Web veröffentlichen** → Blatt wählen → CSV

Der Link wird nur lokal im Browser gespeichert, nicht im Repository.

Spalten werden automatisch erkannt (Deutsch, Englisch, Norwegisch, Meta-Lead-Export), z. B.
`Navn`, `Telefon`, `Epost`, `Kampanje`, `Kvalifisert lead`, `Selger`, `Beseting`, `Kunden ønsker`, `Sted`, `Status`.
Eine Datumsspalte ohne bekannten Namen wird am Inhalt erkannt (`2026.12.16`, `16.12.2026`, ISO).
Zeilen mit „Spam“ oder „Dobbeltregistrert“ bei Verkäufer/Status zählen nicht mit.

## Lokal starten
```bash
npm install
npm run dev
```

## Veröffentlichen (GitHub Pages)
Repository → Settings → Pages → Source: **GitHub Actions**. Jeder Push auf `main` baut und veröffentlicht die App.
