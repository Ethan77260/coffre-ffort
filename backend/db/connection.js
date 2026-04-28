/**
 * Pool de connexions MySQL avec gestion automatique des erreurs
 */
const mysql = require('mysql2/promise');
const cfg   = require('../config/env');
const logger = require('../config/logger');

const pool = mysql.createPool({
    host:            cfg.DB_HOST,
    port:            cfg.DB_PORT,
    user:            cfg.DB_USER,
    password:        cfg.DB_PASSWORD,
    database:        cfg.DB_NAME,
    waitForConnections: true,
    connectionLimit: cfg.DB_POOL_MAX,
    queueLimit:      0,
    timezone:        'Z',
    // Sécurité : requêtes multiples désactivées (protection injection)
    multipleStatements: false,
});

pool.on('connection', () => logger.debug('Nouvelle connexion MySQL ouverte'));

/**
 * Exécute une requête paramétrée (protection injection SQL).
 * @param {string} sql   - Requête avec placeholders (?)
 * @param {Array}  params - Valeurs à substituer
 * @returns {Promise<Array>} Résultats
 */
async function query(sql, params = []) {
    // Convertir tous les paramètres en types compatibles prepared statements
    const safeParams = params.map(p => (p === undefined ? null : p));
    const [rows] = await pool.query(sql, safeParams);
    return rows;
}

/**
 * Exécute plusieurs requêtes dans une transaction.
 * @param {Function} fn - async fn(connection) => result
 */
async function transaction(fn) {
    const conn = await pool.getConnection();
    await conn.beginTransaction();
    try {
        const result = await fn(conn);
        await conn.commit();
        return result;
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}

module.exports = { pool, query, transaction };
