# lokale Anonymisierung

Ein leistungsstarkes, datenschutzorientiertes Werkzeug zur automatisierten und interaktiven Anonymisierung von Textdokumenten. Entwickelt für Anwendungsfälle, bei denen **Personally Identifiable Information (PII)** zuverlässig erkannt und durch Platzhalter ersetzt werden muss.

testen auf: http://batch-anon.einfuegen.ch

## 🛡️ Datenschutz & Sicherheit

Ihre Dokumente verlassen den Browser nie. Die Erkennung (GLiNER) läuft lokal mit der ONNX Runtime
(WebGPU, sonst WebAssembly).

### Wann die App ins Internet geht

| Modus | Netzwerk | Wofür |
|---|---|---|
| **Lokal** (Standard, nach jedem Start) | keine einzige Anfrage | Anonymisieren |
| **Verbunden** (nur auf Knopfdruck, endet automatisch) | nur Abrufe, nur zu dieser Website und zu Hugging Face | App-Update, Modell laden |

- **Torwächter** ([`public/sw.js`](public/sw.js)): Ein Service Worker beantwortet jede Anfrage aus dem
  Browser-Speicher oder entscheidet nach den Regeln in [`public/sw-policy.js`](public/sw-policy.js).
  Im Modus Lokal wird alles blockiert, im Modus Verbunden sind nur `GET`-Abrufe zu freigegebenen Zielen erlaubt.
- **Content Security Policy** ([`csp.js`](csp.js)): Der Browser verbietet Verbindungen zu allen anderen
  Servern, unabhängig vom Code der App. Kein CDN: ONNX Runtime und pdf.js-Worker kommen aus `/vendor`.
- **Verbindungsprotokoll**: Jede Netzwerkanfrage, ob erlaubt oder blockiert, erscheint unter *Internetverbindung*.
- **Updates nur auf Wunsch**: Die App sucht nicht selbst nach Updates. Eine neue Version, die der Browser
  von sich aus findet, wird verworfen und protokolliert.
- **Modell direkt von Hugging Face** ([`models/catalog.json`](models/catalog.json)):
  [`onnx-community/gliner_multi_pii-v1`](https://huggingface.co/onnx-community/gliner_multi_pii-v1)
  (Apache-2.0, Basis [`urchade/gliner_multi_pii-v1`](https://huggingface.co/urchade/gliner_multi_pii-v1))
  mit fester Revision, Grösse und SHA-256 jeder Datei (festgelegt mit
  [`scripts/models/pin-gliner.mjs`](scripts/models/pin-gliner.mjs)). Die Prüfsumme wird beim Herunterladen
  laufend berechnet; stimmt sie nicht, wird die Datei verworfen. Der Website-Server liefert kein Modell aus.
- **Tokenizer ohne Netz** ([`src/worker/worker.js`](src/worker/worker.js)): `tokenizer.json` und
  `tokenizer_config.json` kommen aus dem geprüften Modellspeicher, wie das Modell selbst.

Grenzen: Der Browser prüft `sw.js` gelegentlich von sich aus (höchstens etwa einmal pro Tag; eine so
gefundene Version wird nicht installiert). Ein erzwungenes Neuladen (Shift + Neu laden) umgeht den Service
Worker für diesen einen Aufruf. Der erste Besuch lädt die App naturgemäss aus dem Netz.

## ✨ Kernfunktionen

### 1. Intelligente Entitätserkennung (KI-gestützt)
Nutzt modernste **GLiNER (Generalist Model for Information Extraction)** Technologie zur Erkennung von über 60 Kategorien sensibler Daten:
- **Personen**: Namen, Initialen, Titel.
- **Adressen & Orte**: Strassen, Städte, Länder, Postleitzahlen.
- **Organisationen**: Firmennamen, Behörden, Vereine.
- **Finanzdaten**: IBAN, Kreditkartennummern.
- **Identifikatoren**: Sozialversicherungsnummern, Steuernummern, Pass- und Ausweisnummern.
- **Fahrzeugdaten**: Autokennzeichen, Fahrzeugmarken.
- **Kontakt**: E-Mail-Adressen, Telefonnummern (Festnetz & Mobil).

Ergänzend sucht die App nach Vor- und Nachnamen aus der Namensstatistik 2025 des Bundesamts für Statistik
(ab 50 Personen, [`src/utils/swissNames.js`](src/utils/swissNames.js)); abschaltbar mit «Namensliste».

### 2. Anonymisierungsvarianten
- **Gerichtsüblicher Stil**: Automatische Umwandlung in das Format `A.________` (mit konsistenter Identifikations-Zuweisung).
- **Token-basiert**: Ersetzung durch Platzhalter wie `[1_PERSON]`, `[2_LOCATION]`, etc.
- **Teilwort-Anonymisierung**: Optionale Behandlung von Entitätsbestandteilen (z. B. "Max" aus "Max Mustermann").

### 3. Workflow & Bearbeitung
- **Batch-Modus**: Verarbeitung ganzer Ordner oder mehrerer Dateien gleichzeitig.
- **Interaktive Vorschau**: Echtzeit-Vorschau mit farblichen Hervorhebungen und Hover-Funktion (Originaltext wird bei Mouse-over angezeigt).
- **Manuelle Korrekturen**: Zusätzliche Entitäten einfach durch Markieren im Text definieren.
- **Entitäts-Merge**: Zusammenführen verschiedener Textvarianten (z. B. "Max Mustermann" und "M. Mustermann") zu einem einzigen Platzhalter.
- **Negativliste (Exclusion List)**: Definieren von Wörtern, die niemals anonymisiert werden sollen (z. B. Ortsnamen in spezifischen Kontexten).

### 4. Datei-Handling
- **Unterstützte Formate**: `.txt`, `.pdf`, `.docx` (Word).
- **Word-Ausgabe im Originalformat**: Word-Dateien kommen als `.docx` mit gleichem Aufbau und gleicher Formatierung zurück ([`src/utils/wordDocument.js`](src/utils/wordDocument.js)). Anonymisiert werden auch Tabellen, Kopf- und Fusszeilen, Fussnoten, Textfelder und Alternativtexte. Kommentare, Dokumenteigenschaften und angehängte Daten werden entfernt, verfolgte Änderungen angenommen, verräterische Links aufgelöst. Bilder und eingebettete Objekte werden nicht anonymisiert; die App weist darauf hin. Altes `.doc` zuerst als `.docx` speichern.
- **Markdown-Export**: Konvertiert Word-Dokumente in Markdown, um Formatierungen (Fett, Listen) bei gleichzeitiger Textbasiertheit beizubehalten.
- **Dateinamen-Anonymisierung**: Option zur automatischen Generierung neutraler Dateinamen (`anon-text-########`).

## Entwicklung

```bash
npm ci            # genau die Versionen aus package-lock.json
npm run dev       # Entwicklungsserver (ohne Torwächter)
npm test          # Torwächter-Regeln, CSP, Modellkatalog, Text aus TXT/PDF/DOCX, Ersetzung, Word-Ausgabe
npm run test:gliner   # Erkennung gegen tests/fixtures/gliner-reference.json (braucht das Modell lokal)
npm run build && npm run preview   # mit Torwächter, wie in Produktion
```

Nach jedem Build prüft `scripts/check-build.js`, ob `dist/` eine vollständige Offline-App ist (CSP,
`version.json`, Precache-Liste in `sw.js`, Dateien in `/vendor`). `npm run test:gliner` sucht das Modell in
`GLINER_MODEL_DIR` oder `.legacy-models/gliner_multi_pii-v1` und gehört zu jedem Update der
ONNX Runtime oder Tokenizer; mit `--write` wird die Referenz neu geschrieben. Die Erkennung selbst
(Eingabe aufbereiten, Spannen auswerten) steht in [`src/gliner/`](src/gliner/), übernommen aus GLiNER.js.

`scripts/copy-vendor.js` kopiert vor `dev` und `build` das WebAssembly der ONNX Runtime und den
pdf.js-Worker nach `public/vendor/`. Modelldateien gehören nicht mehr nach `public/`: Der Build bricht ab,
wenn noch ein Ordner `public/models/gliner_multi_pii-v1` vorhanden ist.

Neue Modellrevision festlegen: `node scripts/models/pin-gliner.mjs [revision]`.

### Bibliotheken und Deploy

`package-lock.json` legt die Versionen aller Bibliotheken samt Prüfsumme fest. Bibliotheken, die Dokumente
oder das Modell verarbeiten, stehen zusätzlich in `package.json` mit genauer Version (geprüft in
`tests/dependencies.test.js`). Veröffentlicht wird vom Zweig `main` über GitHub Actions
([`deploy.yml`](.github/workflows/deploy.yml)), nur nach erfolgreichem `npm ci`, `npm test` und `npm run build`;
Einzelheiten in [`FIREBASE_HOSTING.md`](FIREBASE_HOSTING.md).
Eine Bibliothek aktualisieren: `npm install --save-exact paket@version`, danach Tests und `npm run test:gliner`.

## Lizenz und Herkunft

[Apache License 2.0](LICENSE). Diese App baut auf
[iusable_anonymization](https://github.com/colin-r-carter/iusable_anonymization) von Colin Carter (Apache-2.0) auf
und wurde seit August 2025 von Jonas Achermann stark verändert und erweitert; die Änderungen zeigt die Git-Historie.
Die Entitätserkennung in `src/gliner/` stammt aus [GLiNER.js](https://github.com/Ingvarstep/GLiNER.js) (MIT).

## Dependencies and Licenses

### Runtime Dependencies
- **Vue** (^3.4.21) - MIT License - Progressive JavaScript framework
- **onnxruntime-web** (1.31.1) - MIT License - Modell im Browser rechnen (WebAssembly, WebGPU)
- **@huggingface/tokenizers** (0.2.0) - Apache-2.0 License - Tokenizer
- **GLiNER.js** (0.0.19, übernommen in `src/gliner/`) - MIT License - GLiNER-Inferenz
- **@noble/hashes** (2.4.0) - MIT License - SHA-256 im Datenstrom
- **pdfjs-dist** (6.5.438) - Apache-2.0 License - PDF parsing and rendering
- **mammoth** (1.13.0) - BSD-2-Clause License - DOCX to HTML converter
- **jszip** (3.10.2) - MIT License (oder GPL-3.0) - Word-Dateien lesen und schreiben
- **turndown** (7.2.5) - MIT License - HTML to Markdown
- **@heroicons/vue** (^2.1.5) - MIT License - SVG icon library

### Development Dependencies
- **Vite** (^8.3.8) - MIT License - Build tool and development server
- **@vitejs/plugin-vue** (^6.0.11) - MIT License - Vue plugin for Vite
- **Tailwind CSS** (^4.3.5, mit `@tailwindcss/vite`) - MIT License - Utility-first CSS framework
- **DaisyUI** (^5.8.1) - MIT License - Tailwind CSS component library

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Vue - Official](https://marketplace.visualstudio.com/items?itemName=Vue.volar) (previously Volar) and disable Vetur
