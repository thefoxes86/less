# TODO — consenso alla registrazione (branch `theFoxes/recording-consent`)

Riferimento: `docs/presage-app-specs.md` §3.1 e §3.4.

- [ ] **Schermata di consenso** prima di accendere la fotocamera: spiega quali dati vengono catturati, a cosa servono, se vengono salvati o inviati e la telemetria dell'SDK; pulsanti "I agree" / "I don't agree". Senza consenso la fotocamera non si accende (piani, Measure, "Try the camera", esercizi del coach).
- [ ] **Consenso salvato nel main process** e controllato in `setPermissionRequestHandler` (`main.js`): `media` concesso solo se solo-video, da `file://` **e** con consenso attivo.
- [ ] **Ritiro del consenso** da "What to measure": ferma misurazione e fotocamera.
- [ ] **Storico locale opzionale** (spento di default) scelto nella schermata di consenso, più un pulsante "Delete history" (handler in `db.js`).

# TODO — recording improvements

- [ ] **Pausa automatica della registrazione**: se l'utente si alza e non è più davanti alla webcam, mettere in pausa la registrazione (e riprenderla quando torna).
- [ ] **Riorganizzazione delle azioni durante la registrazione**: rivedere quali controlli/azioni sono disponibili mentre si registra e come sono disposti.
- [ ] **Riorganizzazione della pagina di registrazione**: rivedere layout e struttura della pagina.
