# Revier – Navi für Mopedautos

Web-App fürs Handy. Navigiert ohne Autobahn und Kraftfahrstraße und färbt jedes Gebiet, durch das du fährst, in deiner Farbe.

## Aufs Handy bringen
GPS funktioniert im Browser nur über eine `https`-Adresse. Dafür reicht GitHub Pages: Settings → Pages → Deploy from a branch → `main`, `/ (root)`.

Adresse danach: https://w99b4bhgpw-lgtm.github.io/mopedauto-revier/

Am Handy öffnen und „Zum Home-Bildschirm“ wählen.

Am PC testen: `python3 -m http.server` in diesem Ordner starten und `http://localhost:8000` öffnen.

## Regeln
- Ein Feld ist ein Sechseck mit rund 130 m Durchmesser (H3, Auflösung 10).
- Es zählt nur Fahrt mit 7 bis 65 km/h und gutem GPS. Zu Fuß, Zug und Autobahn zählen nicht.
- Eine Probefahrt zählt nie.
- Alles liegt nur auf dem Gerät. Sichern und Einspielen unter „Mein Revier“.

## Dienste
Karte: OpenFreeMap. Route: Valhalla-Server von FOSSGIS, Profil `motor_scooter`. Suche: Photon von Komoot, bei Ausfall Nominatim. Daten: OpenStreetMap.
Start, Ziel und Suchtext gehen an diese Dienste. Es sind freie Server für kleine Nutzung; für viele Nutzer brauchst du eigene.

Tests: `npm test`
