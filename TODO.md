# TODO — consenso alla registrazione (branch `theFoxes/recording-consent`)

Riferimento: `docs/presage-app-specs.md` §3.1 e §3.4.

- [x] **Schermata di consenso** prima di accendere la fotocamera: spiega quali dati vengono catturati, a cosa servono, se vengono salvati o inviati e la telemetria dell'SDK; pulsanti "I agree" / "I don't agree". Senza consenso la fotocamera non si accende (piani, Measure, "Try the camera", esercizi del coach).
- [x] **Consenso salvato nel main process** e controllato in `setPermissionRequestHandler` (`main.js`): `media` concesso solo se solo-video, da `file://` **e** con consenso attivo.
- [x] **Ritiro del consenso** da "What to measure": ferma misurazione e fotocamera.
- [x] **Storico locale opzionale** (spento di default) scelto nella schermata di consenso, più un pulsante "Delete history" (handler in `db.js`).

# TODO — recording improvements

- [x] **Pausa automatica della registrazione**: se l'utente si alza e non è più davanti alla webcam, mettere in pausa la registrazione (e riprenderla quando torna).
- [x] **Riorganizzazione delle azioni durante la registrazione**: rivedere quali controlli/azioni sono disponibili mentre si registra e come sono disposti.
- [x] **Riorganizzazione della pagina di registrazione**: rivedere layout e struttura della pagina.

# TODO — errori, file e package.json (branch `theFoxes/error-handling`)

Riferimento: `docs/presage-app-specs.md` §3.2 e §11.

- [x] **Errori chiari** (§3.2): API key mancante o non valida, nessuna webcam / permesso negato / webcam occupata o scollegata, nessuna rete (`errors.js`, banner in `renderer.js`).
- [x] **File mancanti**: `.env.example`, `LICENSE`, `docs/screenshots/`.
- [x] **`package.json`**: fissare la versione di `@smartspectra/node-sdk` invece di `latest`; allineare la versione minima di Node tra README (22.12+) e spec (20).

# TODO — README e release (branch `theFoxes/readme-release`)

- [x] **README** riscritto per LESS: descrizione, requisiti, installazione, `.env`, nota sul sandbox di Ubuntu 24.04+, istruzioni per i giudici, struttura, credits, licenza.
- [x] **`LICENSE`** MIT, **`.env.example`**, cartella **`docs/screenshots/`**.
- [x] **`package.json`**: `@smartspectra/node-sdk` fissato a `3.5.0`, `engines.node >= 22.12.0` (richiesto da Electron 43).
- [x] **Screenshot** in `docs/screenshots/` e link nel README.
- [x] **Categoria** della challenge nel README: Best Accessibility or Wellbeing Use.
- [ ] **Link al video demo** nel README.
