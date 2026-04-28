/**
 * Middleware d'authentification JWT
 * Vérifie le token Bearer et injecte req.user
 */
const jwt    = require('jsonwebtoken');
const cfg    = require('../config/env');
const { query } = require('../db/connection');
const logger = require('../config/logger');

/**
 * Middleware principal — vérifie JWT dans l'en-tête Authorization
 */
async function requireAuth(req, res, next) {
    try {
        const authHeader = req.headers['authorization'];
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Token manquant' });
        }

        const token = authHeader.slice(7);
        let payload;
        try {
            payload = jwt.verify(token, cfg.JWT_SECRET);
        } catch (err) {
            const msg = err.name === 'TokenExpiredError'
                ? 'Token expiré' : 'Token invalide';
            return res.status(401).json({ error: msg });
        }

        // Vérifier que le token n'est pas révoqué
        const revoked = await query(
            'SELECT id FROM revoked_tokens WHERE jti = ? AND expires_at > NOW()',
            [payload.jti]
        );
        if (revoked.length > 0) {
            return res.status(401).json({ error: 'Token révoqué' });
        }

        // Vérifier que l'utilisateur est toujours actif
        const users = await query(
            'SELECT id, username, role, active FROM users WHERE id = ?',
            [payload.sub]
        );
        if (!users.length || !users[0].active) {
            return res.status(401).json({ error: 'Compte inactif ou supprimé' });
        }

        req.user = users[0];
        next();
    } catch (err) {
        logger.error('Erreur middleware auth', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
}

/**
 * Factory — exige un rôle minimum
 * Ordre : viewer < operator < admin
 */
const ROLE_LEVEL = { viewer: 1, operator: 2, admin: 3 };

function requireRole(...roles) {
    return (req, res, next) => {
        const userLevel = ROLE_LEVEL[req.user?.role] || 0;
        const minLevel  = Math.min(...roles.map(r => ROLE_LEVEL[r] || 99));
        if (userLevel < minLevel) {
            logger.warn('Accès refusé — rôle insuffisant', {
                user: req.user?.username,
                role: req.user?.role,
                required: roles,
            });
            return res.status(403).json({ error: 'Permissions insuffisantes' });
        }
        next();
    };
}

/**
 * Middleware token API pour les devices ESP32
 * Vérifie l'en-tête Authorization: Bearer <token>
 * et le compare au hash stocké en base.
 */
async function requireDeviceToken(req, res, next) {
    try {
        const authHeader = req.headers['authorization'];
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Token device manquant' });
        }
        const token = authHeader.slice(7);

        const crypto = require('crypto');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

        const devices = await query(
            `SELECT id, device_id, name, status
             FROM devices WHERE api_token = ?`,
            [tokenHash]
        );
        if (!devices.length) {
            logger.warn('Token device invalide', { ip: req.ip });
            return res.status(401).json({ error: 'Token device invalide' });
        }

        req.device = devices[0];
        next();
    } catch (err) {
        logger.error('Erreur middleware device auth', { err: err.message });
        res.status(500).json({ error: 'Erreur serveur' });
    }
}

module.exports = { requireAuth, requireRole, requireDeviceToken };
