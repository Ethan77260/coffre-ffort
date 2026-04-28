/**
 * Routes d'authentification
 * POST /api/auth/login
 * POST /api/auth/logout
 * GET  /api/auth/me
 */
const express    = require('express');
const bcrypt     = require('bcryptjs');
const jwt        = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { body, validationResult } = require('express-validator');

const cfg    = require('../config/env');
const { query } = require('../db/connection');
const { requireAuth } = require('../middleware/auth');
const logger = require('../config/logger');

const router = express.Router();

// ── Validation ────────────────────────────────────────────────
const loginValidation = [
    body('username').trim().isLength({ min: 1, max: 50 })
        .withMessage('Nom d\'utilisateur requis'),
    body('password').isLength({ min: 1 })
        .withMessage('Mot de passe requis'),
];

// ──────────────────────────────────────────────────────────────
//  POST /api/auth/login
// ──────────────────────────────────────────────────────────────
router.post('/login', loginValidation, async (req, res) => {
    // Validation
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
    }

    const { username, password } = req.body;

    try {
        const users = await query(
            'SELECT id, username, email, password_hash, role, active FROM users WHERE username = ?',
            [username]
        );

        // Réponse identique même si utilisateur inconnu (anti-énumération)
        const INVALID_MSG = 'Identifiants invalides';

        if (!users.length) {
            // Simuler le coût bcrypt pour éviter les timing attacks
            await bcrypt.compare(password, '$2b$12$invalidhashplaceholder000000000000000000');
            logger.warn('Tentative login utilisateur inconnu', { username, ip: req.ip });
            return res.status(401).json({ error: INVALID_MSG });
        }

        const user = users[0];
        const validPass = await bcrypt.compare(password, user.password_hash);

        if (!validPass || !user.active) {
            logger.warn('Échec authentification', { username, ip: req.ip });
            return res.status(401).json({ error: INVALID_MSG });
        }

        // Génération JWT
        const jti   = uuidv4();
        const token = jwt.sign(
            { sub: user.id, username: user.username, role: user.role, jti },
            cfg.JWT_SECRET,
            { expiresIn: cfg.JWT_EXPIRES }
        );

        // Mise à jour last_login
        await query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);

        logger.info('Authentification réussie', { username, ip: req.ip });
        res.json({
            token,
            user: { id: user.id, username: user.username, email: user.email, role: user.role }
        });

    } catch (err) {
        logger.error('Erreur login', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  POST /api/auth/logout  (révoque le token courant)
// ──────────────────────────────────────────────────────────────
router.post('/logout', requireAuth, async (req, res) => {
    try {
        const authHeader = req.headers['authorization'];
        const token = authHeader.slice(7);
        const payload = jwt.decode(token);

        if (payload?.jti) {
            const expiresAt = new Date(payload.exp * 1000)
                .toISOString().slice(0, 19).replace('T', ' ');
            await query(
                'INSERT IGNORE INTO revoked_tokens (jti, user_id, expires_at) VALUES (?, ?, ?)',
                [payload.jti, req.user.id, expiresAt]
            );
        }

        logger.info('Déconnexion', { username: req.user.username });
        res.json({ message: 'Déconnexion réussie' });
    } catch (err) {
        logger.error('Erreur logout', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
});

// ──────────────────────────────────────────────────────────────
//  GET /api/auth/me
// ──────────────────────────────────────────────────────────────
router.get('/me', requireAuth, (req, res) => {
    const { id, username, role } = req.user;
    res.json({ id, username, role });
});

module.exports = router;
