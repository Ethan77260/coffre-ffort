/**
 * Routes de gestion des utilisateurs (admin uniquement)
 *
 * GET    /api/users
 * POST   /api/users
 * PUT    /api/users/:id
 * DELETE /api/users/:id
 */
const express = require('express');
const bcrypt  = require('bcryptjs');
const { body, param, validationResult } = require('express-validator');

const cfg    = require('../config/env');
const { query } = require('../db/connection');
const { requireAuth, requireRole } = require('../middleware/auth');
const logger = require('../config/logger');

const router = express.Router();

router.use(requireAuth, requireRole('admin'));

// ──────────────────────────────────────────────────────────────
//  GET /api/users
// ──────────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
    try {
        const rows = await query(
            `SELECT id, username, email, role, active, last_login, created_at
             FROM users ORDER BY created_at DESC`
        );
        res.json(rows);
    } catch (err) {
        logger.error('Erreur liste users', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  POST /api/users
// ──────────────────────────────────────────────────────────────
const createValidation = [
    body('username').trim().isLength({ min: 3, max: 50 })
        .matches(/^[a-zA-Z0-9_]+$/).withMessage('Username : lettres, chiffres, _ uniquement'),
    body('email').isEmail().normalizeEmail(),
    body('password').isLength({ min: 12 })
        .withMessage('Mot de passe : 12 caractères minimum')
        .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])/)
        .withMessage('Mot de passe doit contenir majuscule, minuscule, chiffre et symbole'),
    body('role').isIn(['admin', 'operator', 'viewer']),
];

router.post('/', createValidation, async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { username, email, password, role } = req.body;

    try {
        const hash = await bcrypt.hash(password, cfg.BCRYPT_ROUNDS);
        await query(
            'INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, ?)',
            [username, email, hash, role]
        );
        logger.info('Utilisateur créé', { username, by: req.user.username });
        res.status(201).json({ message: 'Utilisateur créé' });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Username ou email déjà utilisé' });
        }
        logger.error('Erreur création user', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  PUT /api/users/:id
// ──────────────────────────────────────────────────────────────
router.put('/:id',
    param('id').isInt({ min: 1 }),
    body('active').optional().isBoolean(),
    body('role').optional().isIn(['admin', 'operator', 'viewer']),
    async (req, res) => {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

        // Empêcher auto-désactivation
        if (parseInt(req.params.id) === req.user.id && req.body.active === false) {
            return res.status(400).json({ error: 'Impossible de se désactiver soi-même' });
        }

        try {
            const fields = [];
            const values = [];
            if (req.body.active !== undefined) { fields.push('active = ?'); values.push(req.body.active ? 1 : 0); }
            if (req.body.role)                 { fields.push('role = ?');   values.push(req.body.role); }

            if (!fields.length) return res.status(400).json({ error: 'Rien à modifier' });
            values.push(req.params.id);

            const result = await query(
                `UPDATE users SET ${fields.join(', ')} WHERE id = ?`, values
            );
            if (!result.affectedRows) return res.status(404).json({ error: 'Utilisateur introuvable' });

            logger.info('Utilisateur modifié', { id: req.params.id, by: req.user.username });
            res.json({ message: 'Utilisateur mis à jour' });
        } catch (err) {
            logger.error('Erreur mise à jour user', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

// ──────────────────────────────────────────────────────────────
//  DELETE /api/users/:id
// ──────────────────────────────────────────────────────────────
router.delete('/:id',
    param('id').isInt({ min: 1 }),
    async (req, res) => {
        if (parseInt(req.params.id) === req.user.id) {
            return res.status(400).json({ error: 'Impossible de supprimer son propre compte' });
        }
        try {
            const result = await query('DELETE FROM users WHERE id = ?', [req.params.id]);
            if (!result.affectedRows) return res.status(404).json({ error: 'Utilisateur introuvable' });
            logger.info('Utilisateur supprimé', { id: req.params.id, by: req.user.username });
            res.json({ message: 'Utilisateur supprimé' });
        } catch (err) {
            logger.error('Erreur suppression user', { err: err.message });
            res.status(500).json({ error: 'Erreur serveur' });
        }
    }
);

module.exports = router;
