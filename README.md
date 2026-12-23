# Lego Train Builder

Web-App zum Planen von LEGO® City Zugstrecken (2D-Draufsicht).

## Funktionen
- Vollbild-Canvas mit Zoom/Pan; am Desktop Seitenleiste, am Handy Bedienleiste unten, damit die Strecke sichtbar bleibt
- Schienen: Gerade, Kurve (R40), Weiche links/rechts, Gleiswechsel, Kreuzung – Teile rasten an offenen Enden ein, die Ansicht folgt beim Bauen
- „Meine Strecken“: beliebig viele Strecken, automatisch im Browser gespeichert
- Offene Enden rot, Lücken rot gestrichelt, überlappende Teile rot, Teile außerhalb des Raums orange
- Katalog mit Bestand, „frei“-Anzeige und Einkaufsliste
- Weichen per Klick umschalten, alle Routen (Rundkurse, Stumpfgleise) farbig
- Auto-Schließen: kürzeste Verbindung aus Geraden und Kurven, zuerst mit eigenem Bestand und innerhalb des Raums
- Strecke aus Katalog bauen: Vorschläge nur mit Teilen aus dem Bestand, passend zum Raum
- Raum/Tisch mit Größe und Untergrund (Parkett, Teppich, Fliesen …)
- Export als PNG, Bauplan drucken/PDF, Speichern/Öffnen als Datei

Desktop: Menü über ⠿ verschiebbar, ◐ macht es durchsichtig, ✥ verschiebt die ganze Strecke.
Handy: Teil antippen, dann ziehen, drehen oder löschen. Wischen auf nicht ausgewählten Teilen bewegt nur die Ansicht.

Tasten: `1`–`7` Teile (6 = Gleiswechsel 7996, 7 = 90°-Kreuzung, kein Lego-Original), `F`/`Tab` Teil umdrehen, `Entf` löschen, `R` Abschnitt drehen, `Strg+Z/Y`.

## Entwicklung
```bash
npm install
npm run dev
npm test
```

Die Geometrie der Teile steht in `src/lib/geometry.ts` (1 Noppe = 8 mm). Die Weichen-Geometrie ist an echten Teilen ausgemessen: Weiche + Gegenkurve ergibt ein Parallelgleis mit 16 Noppen Abstand.
