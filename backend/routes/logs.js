/**
 * Routes des journaux d'accès et alertes
 *
 * GET  /api/logs/access      — historique des accès
 * GET  /api/logs/intrusions  — événements d'intrusion
 * POST /api/logs/intrusions  — signaler une intrusion (device)
 * PUT  /api/logs/intrusions/:id/ack — acquitter une alerte (admin)
 * GET  /api/logs/stats       — statistiques pour Grafana/dashboard
 */
const express = require('express');
const { body, query: qVal, param, validationResult } = require('express-validator');

const { query } = require('../db/connection');
const { requireAuth, requireRole, requireDeviceToken } = require('../middleware/auth');
const logger = require('../config/logger');

const router = express.Router();

// ──────────────────────────────────────────────────────────────
//  GET /api/logs/access
// ──────────────────────────────────────────────────────────────
router.get('/access', requireAuth, requireRole('operator'), async (req, res) => {
    try {
        const page     = Math.max(1, parseInt(req.query.page || '1'));
        const limit    = Math.min(500, parseInt(req.query.limit || '50'));
        const offset   = (page - 1) * limit;

        // Filtres optionnels
        const conditions = ['1=1'];
        const params     = [];

        if (req.query.granted !== undefined) {
            conditions.push('al.granted = ?');
            params.push(req.query.granted === 'true' ? 1 : 0);
        }
        if (req.query.device_id) {
            conditions.push('al.device_id = ?');
            params.push(req.query.device_id);
        }
        if (req.query.badge_uid) {
            conditions.push('al.badge_uid LIKE ?');
            params.push(`%${req.query.badge_uid}%`);
        }
        if (req.query.from) {
            conditions.push('al.created_at >= ?');
            params.push(req.query.from);
        }
        if (req.query.to) {
            conditions.push('al.created_at <= ?');
            params.push(req.query.to);
        }

        const where = conditions.join(' AND ');

        const rows = await query(
            `SELECT al.id, al.badge_uid, al.owner_name, al.granted,
                    al.reason, al.source, al.ip_address, al.created_at,
                    d.name AS device_name
             FROM access_logs al
             LEFT JOIN devices d ON d.id = al.device_id
             WHERE ${where}
             ORDER BY al.created_at DESC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

        const countRows = await query(
            `SELECT COUNT(*) AS total FROM access_logs al WHERE ${where}`,
            params
        );

        res.json({ data: rows, total: countRows[0].total, page, limit });
    } catch (err) {
        logger.error('Erreur logs accès', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  GET /api/logs/intrusions
// ──────────────────────────────────────────────────────────────
router.get('/intrusions', requireAuth, requireRole('operator'), async (req, res) => {
    try {
        const page   = Math.max(1, parseInt(req.query.page || '1'));
        const limit  = Math.min(200, parseInt(req.query.limit || '20'));
        const offset = (page - 1) * limit;

        const conditions = ['1=1'];
        const params     = [];

        if (req.query.acknowledged !== undefined) {
            conditions.push('ie.acknowledged = ?');
            params.push(req.query.acknowledged === 'true' ? 1 : 0);
        }
        if (req.query.severity) {
            conditions.push('ie.severity = ?');
            params.push(req.query.severity);
        }

        const where = conditions.join(' AND ');

        const rows = await query(
            `SELECT ie.id, ie.type, ie.detail, ie.severity,
                    ie.acknowledged, ie.ack_at, ie.created_at,
                    d.name AS device_name, u.username AS ack_by_user
             FROM intrusion_events ie
             LEFT JOIN devices d ON d.id = ie.device_id
             LEFT JOIN users   u ON u.id = ie.ack_by
             WHERE ${where}
             ORDER BY ie.created_at DESC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

        const countRows = await query(
            `SELECT COUNT(*) AS total FROM intrusion_events ie WHERE ${where}`,
            params
        );

        res.json({ data: rows, total: countRows[0].total, page, limit });
    } catch (err) {
        logger.error('Erreur logs intrusions', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  POST /api/logs/intrusions  (depuis ESP32 via token device)
// ──────────────────────────────────────────────────────────────
router.post('/intrusions',
    requireDeviceToken,
    body('type').isIn(['DOOR_OPEN_LOCKED','VIBRATION_DETECTED','REMOTE_CMD','UNKNOWN']),
    body('detail').optional().isString().isLength({ max: 255 }),
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

        const { type, detail } = req.body;

        try {
            const severity = type === 'DOOR_OPEN_LOCKED' ? 'critical' :
                             type === 'VIBRATION_DETECTED' ? 'high' : 'medium';

            await query(
                `INSERT INTO intrusion_events (device_id, type, detail, severity)
                 VALUES (?, ?, ?, ?)`,
                [req.device.id, type, detail || null, severity]
            );

            logger.warn('Intrusion signalée', {
                device: req.device.device_id, type, severity
            });

            res.status(201).json({ message: 'Événement enregistré' });
        } catch (err) {
            logger.error('Erreur enregistrement intrusion', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

// ──────────────────────────────────────────────────────────────
//  PUT /api/logs/intrusions/:id/ack
// ──────────────────────────────────────────────────────────────
router.put('/intrusions/:id/ack',
    requireAuth, requireRole('operator'),
    param('id').isInt({ min: 1 }),
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

        try {
            const rows = await query(
                'SELECT id FROM intrusion_events WHERE id = ?', [req.params.id]
            );
            if (!rows.length) return res.status(404).json({ error: 'Événement introuvable' });

            await query(
                `UPDATE intrusion_events
                 SET acknowledged = 1, ack_by = ?, ack_at = NOW()
                 WHERE id = ?`,
                [req.user.id, req.params.id]
            );

            logger.info('Alerte acquittée', { id: req.params.id, by: req.user.username });
            res.json({ message: 'Alerte acquittée' });
        } catch (err) {
            logger.error('Erreur acquittement', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

// ──────────────────────────────────────────────────────────────
//  GET /api/logs/stats  (données agrégées pour dashboard)
// ──────────────────────────────────────────────────────────────
router.get('/stats', requireAuth, requireRole('viewer'), async (req, res) => {
    try {
        const [accessToday] = await query(
            `SELECT
               COUNT(*) AS total,
               SUM(granted) AS authorized,
               SUM(1-granted) AS denied
             FROM access_logs
             WHERE DATE(created_at) = CURDATE()`
        );

        const [intrusionCount] = await query(
            'SELECT COUNT(*) AS total FROM intrusion_events WHERE acknowledged = 0'
        );

        const recentLogs = await query(
            `SELECT al.badge_uid, al.owner_name, al.granted,
                    al.created_at, d.name AS device
             FROM access_logs al
             LEFT JOIN devices d ON d.id = al.device_id
             ORDER BY al.created_at DESC LIMIT 10`
        );

        const hourlyStats = await query(
            `SELECT HOUR(created_at) AS hour,
                    SUM(granted) AS authorized,
                    SUM(1-granted) AS denied
             FROM access_logs
             WHERE created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
             GROUP BY hour ORDER BY hour`
        );

        res.json({
            today:         accessToday,
            pending_alerts: intrusionCount.total,
            recent_logs:   recentLogs,
            hourly_stats:  hourlyStats,
        });
    } catch (err) {
        logger.error('Erreur stats', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

module.exports = router;
