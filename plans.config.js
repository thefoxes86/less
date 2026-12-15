// plans.config.js
//
// Measurement plans offered on the start screen. Used by the renderer (cards,
// countdown) and by wellbeing.js (how to build the final report).
//
//   durationMs   null = no end (continuous)
//   bucketMin    timeline resolution in the report (minutes); 'day' = per day
//   mode         'session' → one score over the whole period
//                'days'    → a score per day, averaged, plus burnout risk

'use strict';

const HOUR = 3_600_000;

const PLANS = {
    hour: {
        label: '1 ora',
        title: 'Check-up rapido',
        durationMs: HOUR,
        bucketMin: 10,
        mode: 'session',
        description: 'Una fotografia di come stai adesso.',
        results: [
            'Punteggio di stress della sessione',
            'Minuti sotto stress',
            'Andamento ogni 10 minuti',
            'Momento più teso e più calmo',
        ],
    },
    halfDay: {
        label: '4 ore',
        title: 'Mezza giornata',
        durationMs: 4 * HOUR,
        bucketMin: 30,
        mode: 'session',
        description: 'Un blocco di lavoro: pause e affaticamento.',
        results: [
            'Punteggio di stress e andamento ogni 30 minuti',
            'Pause fatte e tratto più lungo senza pause',
            'Affaticamento: inizio contro fine sessione',
        ],
    },
    day: {
        label: '1 giorno',
        title: 'Giornata',
        durationMs: 24 * HOUR,
        bucketMin: 60,
        mode: 'session',
        description: 'Le tue abitudini digitali in una giornata.',
        results: [
            'Punteggio della giornata e andamento ora per ora',
            'Ore allo schermo e uso serale',
            'Pause e affaticamento',
        ],
    },
    week: {
        label: '1 settimana',
        title: 'Settimana',
        durationMs: 7 * 24 * HOUR,
        bucketMin: 'day',
        mode: 'days',
        description: 'Capire se lo stress si ripete.',
        results: [
            'Punteggio di ogni giorno e media della settimana',
            'Giorno migliore e peggiore',
            'Rischio burnout (servono almeno 3 giorni)',
        ],
    },
    continuous: {
        label: 'Continua',
        title: 'Monitoraggio continuo',
        durationMs: null,
        bucketMin: 'day',
        mode: 'days',
        description: 'Sempre attivo, risultati quando vuoi.',
        results: [
            'Andamento giorno per giorno e media generale',
            'Rischio burnout aggiornato',
            'Risultati consultabili in qualsiasi momento',
        ],
    },
};

module.exports = { PLANS };
