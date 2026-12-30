const mysql = require('mysql2/promise');
require('dotenv').config();

function getSslConfig() {
    const dbSsl = (process.env.DB_SSL || '').toLowerCase();
    const host = (process.env.DB_HOST || 'localhost').toLowerCase();

    if (dbSsl === 'false') {
        return undefined;
    }

    const isLocalHost =
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1';

    if (dbSsl === 'true' || !isLocalHost) {
        return {
            minVersion: 'TLSv1.2',
            rejectUnauthorized: !host.includes('aivencloud')
        };
    }

    return undefined;
}

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'pulse_db',
    ssl: getSslConfig(),
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    connectTimeout: 10000,
    timezone: '+00:00', // Ensure UTC timestamps
});

// Test connection on startup
(async () => {
    try {
        const connection = await pool.getConnection();
        console.log('[DB] Connected to MySQL successfully (UTC timezone).');
        connection.release();
    } catch (error) {
        console.error('[DB] Database connection failed:', error.message);
        // Do not exit process entirely, let it degrade gracefully
    }
})();

module.exports = pool;
module.exports.getSslConfig = getSslConfig;
