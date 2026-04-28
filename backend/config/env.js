// Configuration centralisée — lit les variables d'environnement
// Créer un fichier .env à la racine backend/ (voir .env.example)

require('dotenv').config();

function required(key) {
    const val = process.env[key];
    if (!val) throw new Error(`Variable d'environnement manquante : ${key}`);
    return val;
}

module.exports = {
    // Serveur
    PORT:          process.env.PORT          || 3000,
    NODE_ENV:      process.env.NODE_ENV      || 'development',

    // MySQL
    DB_HOST:       process.env.DB_HOST       || 'localhost',
    DB_PORT:       parseInt(process.env.DB_PORT || '3306'),
    DB_USER:       process.env.DB_USER       || 'coffre_user',
    DB_PASSWORD:   required('DB_PASSWORD'),
    DB_NAME:       process.env.DB_NAME       || 'coffre_db',
    DB_POOL_MAX:   parseInt(process.env.DB_POOL_MAX || '10'),

    // JWT
    JWT_SECRET:    required('JWT_SECRET'),
    JWT_EXPIRES:   process.env.JWT_EXPIRES   || '8h',

    // MQTT
    MQTT_BROKER:   process.env.MQTT_BROKER   || 'mqtt://localhost:1883',
    MQTT_USER:     process.env.MQTT_USER     || '',
    MQTT_PASS:     process.env.MQTT_PASS     || '',

    // Rate limiting
    RATE_WINDOW_MS: parseInt(process.env.RATE_WINDOW_MS || '900000'), // 15 min
    RATE_MAX:       parseInt(process.env.RATE_MAX       || '100'),

    // Sécurité
    BCRYPT_ROUNDS:  parseInt(process.env.BCRYPT_ROUNDS  || '12'),
};
