/**
 * Routes de gestion des badges RFID
 *
 * GET    /api/badges              — liste (admin/operator)
 * POST   /api/badges              — créer (admin)
 * GET    /api/badges/:id          — détail (admin/operator)
 * PUT    /api/badges/:id          — modifier (admin)
 * DELETE /api/badges/:id          — supprimer (admin)
 * GET    /api/badges/verify/:uid  — vérification depuis ESP32 (token device)
 */
const express = require('express');
const { body, param, validationResult } = require('express-validator');

const { query, transaction } = require('../db/connection');
const { requireAuth, requireRole, requireDeviceToken } = require('../middleware/auth');
const logger = require('../config/logger');

const router = express.Router();

// ──────────────────────────────────────────────────────────────
//  GET /api/badges/verify/:uid   (appel depuis ESP32)
// ──────────────────────────────────────────────────────────────
router.get('/verify/:uid',
    requireDeviceToken,
    async (req, res) => {
        const uid      = req.params.uid.toUpperCase();
        const deviceId = req.device.id;

        try {
            const rows = await query(
                `SELECT b.id, b.uid, b.owner_name, b.active,
                        b.valid_from, b.valid_until,
                        bdp.id AS permission_id
                 FROM badges b
                 JOIN badge_device_permissions bdp
                   ON bdp.badge_id = b.id AND bdp.device_id = ?
                 WHERE b.uid = ?`,
                [deviceId, uid]
            );

            const now       = new Date();
            let granted     = false;
            let ownerName   = null;
            let denyReason  = 'Badge inconnu';

            if (rows.length > 0) {
                const badge = rows[0];
                if (!badge.active) {
                    denyReason = 'Badge désactivé';
                } else if (badge.valid_until && new Date(badge.valid_until) < now) {
                    denyReason = 'Badge expiré';
                } else if (new Date(badge.valid_from) > now) {
                    denyReason = 'Badge pas encore valide';
                } else {
                    granted   = true;
                    ownerName = badge.owner_name;
                }
            }

            // Enregistrement automatique du log
            await query(
                `INSERT INTO access_logs
                 (device_id, badge_uid, badge_id, owner_name, granted, reason, source, ip_address)
                 VALUES (?, ?, ?, ?, ?, ?, 'api', ?)`,
                [
                    deviceId, uid,
                    rows[0]?.id || null,
                    ownerName,
                    granted ? 1 : 0,
                    granted ? 'Badge autorisé' : denyReason,
                    req.ip
                ]
            );

            logger.info('Vérification badge', {
                uid, device: req.device.device_id, granted
            });

            res.json({ authorized: granted, owner: ownerName, reason: denyReason });

        } catch (err) {
            logger.error('Erreur vérification badge', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

// ── Toutes les routes suivantes nécessitent un JWT ────────────
router.use(requireAuth);

// ──────────────────────────────────────────────────────────────
//  GET /api/badges
// ──────────────────────────────────────────────────────────────
router.get('/', requireRole('operator'), async (req, res) => {
    try {
        const page  = Math.max(1, parseInt(req.query.page  || '1'));
        const limit = Math.min(100, parseInt(req.query.limit || '20'));
        const offset = (page - 1) * limit;

        const rows = await query(
            `SELECT b.id, b.uid, b.owner_name, b.active,
                    b.valid_from, b.valid_until, b.created_at,
                    b.user_id AS linked_user_id,
                    u.username AS linked_user
             FROM badges b
             LEFT JOIN users u ON u.id = b.user_id
             ORDER BY b.created_at DESC
             LIMIT ? OFFSET ?`,
            [limit, offset]
        );

        const [{ total }] = await query('SELECT COUNT(*) AS total FROM badges');
        res.json({ data: rows, total, page, limit });
    } catch (err) {
        logger.error('Erreur liste badges', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  GET /api/badges/:id
// ──────────────────────────────────────────────────────────────
router.get('/:id',
    requireRole('operator'),
    param('id').isInt({ min: 1 }),
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

        try {
            const rows = await query(
                `SELECT b.*, u.username AS linked_user,
                        GROUP_CONCAT(d.name SEPARATOR ', ') AS devices
                 FROM badges b
                 LEFT JOIN users u ON u.id = b.user_id
                 LEFT JOIN badge_device_permissions bdp ON bdp.badge_id = b.id
                 LEFT JOIN devices d ON d.id = bdp.device_id
                 WHERE b.id = ?
                 GROUP BY b.id`,
                [req.params.id]
            );
            if (!rows.length) return res.status(404).json({ error: 'Badge introuvable' });
            res.json(rows[0]);
        } catch (err) {
            logger.error('Erreur détail badge', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

// ──────────────────────────────────────────────────────────────
//  POST /api/badges
// ──────────────────────────────────────────────────────────────
const createValidation = [
    body('uid').trim().toUpperCase()
        .matches(/^[0-9A-F]{8,20}$/)
        .withMessage('UID invalide (hex 8-20 chars)'),
    body('owner_name').trim().isLength({ min: 1, max: 100 }),
    body('device_ids').isArray({ min: 1 }),
    body('valid_until').optional().isISO8601(),
];

router.post('/', requireRole('admin'), createValidation, async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { uid, owner_name, device_ids, user_id, valid_until } = req.body;

    try {
        await transaction(async (conn) => {
            const [result] = await conn.execute(
                `INSERT INTO badges (uid, owner_name, user_id, valid_until)
                 VALUES (?, ?, ?, ?)`,
                [uid, owner_name, user_id || null, valid_until || null]
            );
            const badgeId = result.insertId;

            for (const devId of device_ids) {
                await conn.execute(
                    `INSERT INTO badge_device_permissions (badge_id, device_id, granted_by)
                     VALUES (?, ?, ?)`,
                    [badgeId, devId, req.user.id]
                );
            }

            // Audit
            await conn.execute(
                `INSERT INTO audit_log (user_id, action, target_type, target_id,
                                        new_value, ip_address)
                 VALUES (?, 'badge.create', 'badge', ?, ?, ?)`,
                [req.user.id, badgeId, JSON.stringify({ uid, owner_name }), req.ip]
            );
        });

        logger.info('Badge créé', { uid, by: req.user.username });
        res.status(201).json({ message: 'Badge créé avec succès' });

    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Badge déjà existant (UID dupliqué)' });
        }
        logger.error('Erreur création badge', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  PUT /api/badges/:id
// ──────────────────────────────────────────────────────────────
router.put('/:id',
    requireRole('admin'),
    param('id').isInt({ min: 1 }),
    body('active').optional().isBoolean(),
    body('owner_name').optional().trim().isLength({ max: 100 }),
    body('valid_until').optional({ nullable: true }).isISO8601(),
    body('user_id').optional({ nullable: true }).custom(val => {
        if (val !== null && (!Number.isInteger(val) || val < 1))
            throw new Error('user_id doit être un entier positif');
        return true;
    }),
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

        const { active, owner_name, valid_until, user_id } = req.body;
        const id = req.params.id;

        try {
            const rows = await query('SELECT * FROM badges WHERE id = ?', [id]);
            if (!rows.length) return res.status(404).json({ error: 'Badge introuvable' });

            // Vérifier que l'utilisateur existe si user_id fourni
            if (user_id != null) {
                const users = await query('SELECT id FROM users WHERE id = ?', [user_id]);
                if (!users.length) return res.status(400).json({ error: 'Utilisateur introuvable' });
            }

            const fields  = [];
            const values  = [];
            if (active !== undefined)    { fields.push('active = ?');      values.push(active ? 1 : 0); }
            if (owner_name)              { fields.push('owner_name = ?');  values.push(owner_name); }
            if (valid_until !== undefined) { fields.push('valid_until = ?'); values.push(valid_until || null); }
            if ('user_id' in req.body)   { fields.push('user_id = ?');     values.push(user_id ?? null); }

            if (!fields.length) return res.status(400).json({ error: 'Aucune modification' });

            values.push(id);
            await query(`UPDATE badges SET ${fields.join(', ')} WHERE id = ?`, values);

            await query(
                `INSERT INTO audit_log (user_id, action, target_type, target_id,
                                        old_value, new_value, ip_address)
                 VALUES (?, 'badge.update', 'badge', ?, ?, ?, ?)`,
                [req.user.id, id, JSON.stringify(rows[0]), JSON.stringify(req.body), req.ip]
            );

            logger.info('Badge modifié', { id, by: req.user.username });
            res.json({ message: 'Badge mis à jour' });
        } catch (err) {
            logger.error('Erreur modification badge', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

// ──────────────────────────────────────────────────────────────
//  DELETE /api/badges/:id
// ──────────────────────────────────────────────────────────────
router.delete('/:id',
    requireRole('admin'),
    param('id').isInt({ min: 1 }),
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

        try {
            const rows = await query('SELECT id, uid FROM badges WHERE id = ?', [req.params.id]);
            if (!rows.length) return res.status(404).json({ error: 'Badge introuvable' });

            await query('DELETE FROM badge_device_permissions WHERE badge_id = ?', [req.params.id]);
            await query('DELETE FROM badges WHERE id = ?', [req.params.id]);

            await query(
                `INSERT INTO audit_log (user_id, action, target_type, target_id, ip_address)
                 VALUES (?, 'badge.delete', 'badge', ?, ?)`,
                [req.user.id, req.params.id, req.ip]
            );

            logger.info('Badge supprimé', { id: req.params.id, by: req.user.username });
            res.json({ message: 'Badge supprimé' });
        } catch (err) {
            logger.error('Erreur suppression badge', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

module.exports = router;
