/**
 * COFFRE-FFORT — Serveur API REST Node.js / Express
 * Point d'entrée principal
 */

'use strict';

const express      = require('express');
const helmet       = require('helmet');
const cors         = require('cors');
const morgan       = require('morgan');
const rateLimit    = require('express-rate-limit');
const mqtt         = require('mqtt');

const cfg    = require('./config/env');
const logger = require('./config/logger');
const { query } = require('./db/connection');

// ── Routes ────────────────────────────────────────────────────
const authRoutes   = require('./routes/auth');
const badgeRoutes  = require('./routes/badges');
const logRoutes    = require('./routes/logs');
const userRoutes   = require('./routes/users');

// ─────────────────────────────────────────────────────────────
const app = express();

// ── Trust proxy (derrière Nginx) ─────────────────────────────
app.set('trust proxy', 1);

// ── Sécurité HTTP ─────────────────────────────────────────────
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc:  ["'self'"],
            styleSrc:   ["'self'", "'unsafe-inline'"],
            imgSrc:     ["'self'", 'data:'],
        }
    },
    hsts: { maxAge: 31536000, includeSubDomains: true },
}));

// ── CORS ──────────────────────────────────────────────────────
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:8080')
    .split(',').map(o => o.trim());

app.use(cors({
    origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        cb(new Error(`Origine CORS non autorisée : ${origin}`));
    },
    credentials: true,
}));

// ── Parsing ───────────────────────────────────────────────────
app.use(express.json({ limit: '10kb' }));  // Limite la taille des payloads
app.use(express.urlencoded({ extended: false }));

// ── Logging HTTP ──────────────────────────────────────────────
app.use(morgan('combined', {
    stream: { write: (msg) => logger.info(msg.trim()) }
}));

// ── Rate limiting global ──────────────────────────────────────
app.use('/api/', rateLimit({
    windowMs: cfg.RATE_WINDOW_MS,
    max:      cfg.RATE_MAX,
    standardHeaders: true,
    legacyHeaders:   false,
    message: { error: 'Trop de requêtes — réessayez plus tard.' },
}));

// Rate limit spécifique plus strict pour le login
app.use('/api/auth/login', rateLimit({
    windowMs: 15 * 60 * 1000,  // 15 min
    max: 10,
    message: { error: 'Trop de tentatives de connexion.' },
}));

// ── Routes API ────────────────────────────────────────────────
app.use('/api/auth',   authRoutes);
app.use('/api/badges', badgeRoutes);
app.use('/api/logs',   logRoutes);
app.use('/api/users',  userRoutes);

// ── Health check ──────────────────────────────────────────────
app.get('/health', async (req, res) => {
    try {
        await query('SELECT 1');
        res.json({ status: 'ok', db: 'ok', uptime: process.uptime() });
    } catch {
        res.status(503).json({ status: 'error', db: 'unreachable' });
    }
});

// ── 404 ───────────────────────────────────────────────────────
app.use((req, res) => {
    res.status(404).json({ error: 'Route introuvable' });
});

// ── Gestionnaire d'erreurs global ─────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    logger.error('Erreur non gérée', { err: err.message, stack: err.stack });
    const status = err.status || 500;
    const msg    = cfg.NODE_ENV === 'production'
        ? 'Erreur interne du serveur'
        : err.message;
    res.status(status).json({ error: msg });
});

// ─────────────────────────────────────────────────────────────
//  MQTT — Abonnement aux topics ESP32
// ─────────────────────────────────────────────────────────────
function startMqttBridge() {
    const mqttClient = mqtt.connect(cfg.MQTT_BROKER, {
        username:    cfg.MQTT_USER || undefined,
        password:    cfg.MQTT_PASS || undefined,
        clientId:    'coffre-backend-bridge',
        clean:       true,
        reconnectPeriod: 5000,
    });

    mqttClient.on('connect', () => {
        logger.info('[MQTT] Connecté au broker');
        mqttClient.subscribe(['coffre/logs', 'coffre/alerts'], { qos: 1 });
    });

    mqttClient.on('message', async (topic, message) => {
        try {
            const payload = JSON.parse(message.toString());
            logger.debug('[MQTT] Message reçu', { topic, payload });

            if (topic === 'coffre/alerts') {
                // Intrusion ou changement d'état
                if (payload.type === 'INTRUSION') {
                    const devices = await query(
                        'SELECT id FROM devices WHERE device_id = ?',
                        [payload.device_id]
                    );
                    if (devices.length) {
                        await query(
                            `INSERT INTO intrusion_events (device_id, type, detail, severity)
                             VALUES (?, ?, ?, 'high')`,
                            [devices[0].id, payload.type, payload.detail]
                        );
                    }
                }
                // Mettre à jour le statut device
                if (['OPEN','CLOSE'].includes(payload.type)) {
                    await query(
                        `UPDATE devices SET status = ?, last_seen = NOW()
                         WHERE device_id = ?`,
                        [payload.type === 'OPEN' ? 'online' : 'online', payload.device_id]
                    );
                }
            }

            if (topic === 'coffre/logs') {
                // Log d'accès déjà traité par l'API /verify, on met à jour last_seen
                await query(
                    'UPDATE devices SET last_seen = NOW() WHERE device_id = ?',
                    [payload.device_id]
                );
            }

        } catch (err) {
            logger.error('[MQTT] Erreur traitement message', { err: err.message });
        }
    });

    mqttClient.on('error', (err) => logger.error('[MQTT] Erreur', { err: err.message }));
    mqttClient.on('offline', () => logger.warn('[MQTT] Broker hors-ligne'));
}

// ─────────────────────────────────────────────────────────────
//  DÉMARRAGE
// ─────────────────────────────────────────────────────────────
const server = app.listen(cfg.PORT, () => {
    logger.info(`API démarrée sur le port ${cfg.PORT} [${cfg.NODE_ENV}]`);
    startMqttBridge();
});

// Arrêt propre
process.on('SIGTERM', () => {
    logger.info('SIGTERM reçu — arrêt propre...');
    server.close(() => process.exit(0));
});

module.exports = app;  // Pour les tests Jest
