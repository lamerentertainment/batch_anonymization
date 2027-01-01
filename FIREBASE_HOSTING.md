# Firebase Hosting verwalten (batch-anon)

Kurzanleitung zum Veröffentlichen, Abschalten und Wiederanschalten der Website.

## Projekt-Info

* **Firebase-Projekt:** `pwa-pdf-einfuegen` (definiert in [.firebaserc](.firebaserc))
* **Website (Site-ID):** `einfuegen-batch-anon`, https://einfuegen-batch-anon.web.app
* **Hosting-Konfiguration:** [firebase.json](firebase.json), Target `app`

Achtung: Im selben Firebase-Projekt liegen weitere Websites (z. B. `pwa-pdf-einfuegen` und
`pwa-beleg-einfuegen`). Beim Abschalten deshalb **immer** `--site einfuegen-batch-anon` angeben,
sonst kann es eine andere Website treffen.

---

## 1. Veröffentlichen

### Über GitHub Actions (Normalfall)

Jeder Push auf `main` startet [deploy.yml](.github/workflows/deploy.yml): `npm ci`, Tests, Build und, nur
wenn alles erfolgreich war, die Veröffentlichung auf `einfuegen-batch-anon`. Pull Requests werden getestet
und gebaut, aber nicht veröffentlicht. Vorher die Version in `package.json` erhöhen.

Der Workflow braucht im Repository das Secret `FIREBASE_SERVICE_ACCOUNT` mit dem vollständigen JSON-Schlüssel
eines Dienstkontos des Projekts `pwa-pdf-einfuegen`, das auf Firebase Hosting veröffentlichen darf.

### Von Hand (Ausnahme)

```bash
firebase deploy --only hosting:app
```

Der Befehl führt vorher ebenfalls `npm ci`, Tests und Build aus (`predeploy` in `firebase.json`). Schlägt ein
Schritt fehl, wird nichts veröffentlicht.

Das Modell wird nicht mit der Website ausgeliefert; die Nutzer laden es im Browser direkt von Hugging Face.

---

## 2. Abschalten

```bash
firebase hosting:disable --site einfuegen-batch-anon
```

* In der Sicherheitsabfrage prüfen, dass `einfuegen-batch-anon` genannt wird, und erst dann bestätigen.
* Die Seite ist danach nicht mehr erreichbar («Site Not Found»). Bereits installierte Apps laufen offline weiter.

Alternative: [Firebase Console](https://console.firebase.google.com/project/pwa-pdf-einfuegen/hosting) öffnen,
die Website `einfuegen-batch-anon` auswählen und dort deaktivieren.

## 3. Wieder anschalten

Neu veröffentlichen (Abschnitt 1): auf GitHub unter *Actions* den letzten Lauf auf `main` erneut starten oder
von Hand veröffentlichen.

---

## Nicht bei Firebase angemeldet?

```bash
firebase login
```
