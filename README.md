# Lego Train Builder

Web-App zum Planen von LEGO® City Zugstrecken (2D-Draufsicht).

## Funktionen (v0.1)
- Vollbild-Canvas mit Zoom/Pan, Seitenleiste im Karten-Stil
- Schienen: Gerade, Kurve (R40), Weiche links/rechts, Kreuzung – Teile rasten an offenen Enden ein
- Offene Enden rot, Lücken rot gestrichelt, Teile außerhalb des Raums orange
- Katalog mit Bestand, „frei“-Anzeige und Einkaufsliste
- Weichen per Klick umschalten, alle Routen (Rundkurse, Stumpfgleise) farbig
- Auto-Schließen: findet die kürzeste Verbindung aus Geraden und Kurven
- Strecke aus Katalog bauen: Vorschläge (Rundkurs, Ausweichgleis, Abstellgleise) nur mit Teilen aus dem Bestand, passend zum Raum
- Raum/Tisch mit Größe und Untergrund (Parkett, Teppich, Fliesen …)
- Export als PNG, Bauplan drucken/PDF, Speichern/Öffnen als Datei, Autosave im Browser

Menü über ⠿ verschiebbar, ◐ macht es durchsichtig, ✥ verschiebt die ganze Strecke.

Tasten: `1`–`7` Teile (6 = Gleiswechsel 7996, 7 = 90°-Kreuzung, kein Lego-Original), `Tab` andersherum, `Entf` löschen, `R` drehen, `Strg+Z/Y`.

## Entwicklung
```bash
npm install
npm run dev
npm test
```

Die Geometrie der Teile steht in `src/lib/geometry.ts` (1 Noppe = 8 mm). Die Weichen-Geometrie ist an echten Teilen ausgemessen: Weiche + Gegenkurve ergibt ein Parallelgleis mit 16 Noppen Abstand.
