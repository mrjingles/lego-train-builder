# Lego Train Builder

Web-App zum Planen von LEGO® City Zugstrecken (2D-Draufsicht).

## Funktionen
- Bauen: Teil anklicken (kommt ans blaue Ende) oder aus der Palette auf die Fläche ziehen; Einrasten mit Vorschau
- Ändern: Teil auswählen und durch ein anderes ersetzen (eine Weiche nimmt den Platz von zwei Geraden ein); „+ Gerade“ verlängert die Strecke und hält Rundkurse samt Ausweichgleisen geschlossen
- Mehrere Teile auswählen, verschieben, drehen, verdoppeln, kopieren (auch in eine andere Strecke)
- Auto-Schließen: verbindet offene Enden, zuerst mit eigenem Bestand und innerhalb des Raums
- Vorschläge aus dem eigenen Bestand in drei Größen: freie Formen mit Bahnhof, Abkürzung, Kehrschleife und Abstellgleisen, bewertet nach Raumnutzung, Abwechslung und Fahrmöglichkeiten (`src/lib/freeform.ts`), dazu einfache Klassiker. „Andere Ideen“ liefert neue
- Routen über die Weichen; ein Klick stellt alle Weichen des Weges
- Katalog mit Bestand, Einkaufsliste nach Teilen und Sets (60205, 60238)
- Raum mit Größe und Untergrund; Teile außerhalb, Überlappungen und Lücken werden markiert
- „Meine Strecken“: automatisch im Browser gespeichert, auch mit mehreren offenen Tabs
- Export: Bild, Bauplan (Teile je Abschnitt gezählt, Stückliste) als Druck/PDF oder Bild, Datei

Tasten: `1`–`7` Teile, `E` Gerade einfügen, `F` umdrehen, `R`/`Umschalt+R` drehen, `Entf` löschen, Pfeile verschieben (mit Umschalt 16 Noppen), `Strg/⌘` + `A`, `C`, `V`, `X`, `D`, `Z`, `Y`, `0` alles zeigen. Umschalt-Klick und Umschalt-Ziehen wählen mehrere Teile.
Trackpad: zwei Finger verschieben, Aufziehen zoomt. Touch: Teil in der Palette kurz halten, dann ziehen.

## Entwicklung
```bash
npm install
npm run dev
npm test
```

Die Geometrie der Teile steht in `src/lib/geometry.ts` (1 Noppe = 8 mm). Die Weichen-Geometrie ist an echten Teilen ausgemessen: Weiche + Gegenkurve ergibt ein Parallelgleis mit 16 Noppen Abstand.
