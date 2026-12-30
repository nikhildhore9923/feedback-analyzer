const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const { getSslConfig } = require('./connection');
require('dotenv').config();

const DEMO_EMAIL = 'admin@pulse.com';
const DEMO_PASSWORD = 'password123';
const DEMO_TENANT_ID = 'demo-tenant-123';

const BENCHMARK_REVIEWS = [
    { text: "The updated checkout experience is blazing fast and our order arrived two days ahead of schedule! Truly exceptional service.", sentiment: "Positive", aspect: "Delivery", priority: 12 },
    { text: "The mobile application crashes intermittently whenever I try to edit payment details on iOS 17. Please patch this bug.", sentiment: "Negative", aspect: "App/Website", priority: 85 },
    { text: "Customer support answered within three minutes and resolved our billing dispute immediately. Very courteous team.", sentiment: "Positive", aspect: "Customer Service", priority: 10 },
    { text: "Product build quality is solid, but the monthly subscription pricing tiers are slightly high for small businesses.", sentiment: "Neutral", aspect: "Pricing", priority: 45 },
    { text: "Package arrived with damaged outer packaging and one accessory missing. Frustrated with carrier handling.", sentiment: "Negative", aspect: "Delivery", priority: 90 },
    { text: "Intuitive dashboard interface and instant search filtering across large datasets. Streamlined our daily operations.", sentiment: "Positive", aspect: "App/Website", priority: 14 },
    { text: "Standard build quality that meets basic expectations. Nothing groundbreaking, but it gets the job done reliably.", sentiment: "Neutral", aspect: "Product Quality", priority: 35 },
    { text: "Submitted a technical inquiry four days ago and have not received an acknowledgment or ticket update from support.", sentiment: "Negative", aspect: "Customer Service", priority: 78 },
    { text: "The platform onboarding walkthrough made team rollout seamless. Great experience overall.", sentiment: "Positive", aspect: "App/Website", priority: 15 },
    { text: "Fair pricing structure for the features offered. Transparent invoices and reliable notifications.", sentiment: "Positive", aspect: "Pricing", priority: 20 },
    { text: "The product itself is of very good quality, and the material durable for high-frequency daily use.", sentiment: "Positive", aspect: "Product Quality", priority: 15 },
    { text: "Order arrived on time, but communication regarding the shipment tracking numbers was somewhat ambiguous.", sentiment: "Neutral", aspect: "Delivery", priority: 42 }
];

async function initDB() {
    console.log('[DB] Initializing database...');
    let connection;
    try {
        connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            port: Number(process.env.DB_PORT || 3306),
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || '',
            database: process.env.DB_NAME || 'pulse_db',
            ssl: getSslConfig(),
            connectTimeout: 10000,
        });

        const schemaPath = path.join(__dirname, 'schema.sql');
        const schema = fs.readFileSync(schemaPath, 'utf8');
        const statements = schema
            .split(';')
            .map((s) => s.trim())
            .filter(Boolean);

        for (const stmt of statements) {
            await connection.query(stmt);
        }

        // --- LEGACY MIGRATIONS (Only run if upgrading an older schema without tenant_id) ---
        const [batchTenantCol] = await connection.query("SHOW COLUMNS FROM batches LIKE 'tenant_id'");
        if (batchTenantCol.length === 0) {
            const migrations = [
                "ALTER TABLE batches ADD COLUMN tenant_id VARCHAR(255) DEFAULT 'default'",
                "ALTER TABLE batches DROP INDEX label",
                "ALTER TABLE batches ADD UNIQUE (label, tenant_id)",
                "ALTER TABLE reviews ADD COLUMN tenant_id VARCHAR(255) DEFAULT 'default'",
                "ALTER TABLE settings ADD COLUMN tenant_id VARCHAR(255) DEFAULT 'default'",
                "ALTER TABLE settings DROP PRIMARY KEY, ADD PRIMARY KEY (setting_key, tenant_id)",
                "UPDATE reviews SET priority_score = CASE WHEN sentiment = 'Negative' THEN ROUND(50 + (confidence * 50)) WHEN sentiment = 'Neutral' THEN ROUND(50 - (confidence * 20)) ELSE ROUND(30 - (confidence * 20)) END WHERE priority_score = 0"
            ];

            for (const sql of migrations) {
                try {
                    await connection.query(sql);
                } catch (e) {
                    if (!['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME', 'ER_CANT_DROP_FIELD_OR_KEY', 'ER_MULTIPLE_PRI_KEY'].includes(e.code)) {
                        console.log(`[DB] Migration skipped/failed for "${sql}":`, e.message);
                    }
                }
            }
        }

        // Ensure default alert threshold exists
        await connection.query(
            "INSERT IGNORE INTO settings (setting_key, tenant_id, setting_value) VALUES ('alert_threshold', 'default', '-0.5')"
        );

        // Ensure demo evaluator user exists on fresh databases
        const [existingDemoUsers] = await connection.query(
            'SELECT id FROM users WHERE email = ?',
            [DEMO_EMAIL]
        );
        if (existingDemoUsers.length === 0) {
            const salt = await bcrypt.genSalt(10);
            const passwordHash = await bcrypt.hash(DEMO_PASSWORD, salt);
            await connection.query(
                'INSERT IGNORE INTO users (email, password_hash, tenant_id) VALUES (?, ?, ?)',
                [DEMO_EMAIL, passwordHash, DEMO_TENANT_ID]
            );
            console.log(`[DB] Seeded demo user (${DEMO_EMAIL}).`);
        }

        // Seed realistic demo reviews only if the demo workspace is completely empty
        const [reviewCountRows] = await connection.query(
            'SELECT COUNT(*) AS count FROM reviews WHERE tenant_id = ?',
            [DEMO_TENANT_ID]
        );
        if (Number(reviewCountRows[0]?.count || 0) === 0) {
            for (let i = 0; i < BENCHMARK_REVIEWS.length; i++) {
                const item = BENCHMARK_REVIEWS[i];
                const hoursAgo = Math.floor(i * 5 + Math.random() * 4);
                await connection.query(
                    `INSERT INTO reviews (tenant_id, review_text, sentiment, confidence, aspect, priority_score, status, timestamp)
                     VALUES (?, ?, ?, 0.94, ?, ?, 'New', NOW() - INTERVAL ? HOUR)`,
                    [DEMO_TENANT_ID, item.text, item.sentiment, item.aspect, item.priority, hoursAgo]
                );
            }
            console.log('[DB] Seeded initial benchmark reviews for demo workspace.');
        }

        console.log('[DB] Database tables and migrations verified successfully.');
        return true;
    } catch (err) {
        console.error('[DB] Failed to initialize database:', err.message);
        if (!process.env.VERCEL) {
            process.exit(1);
        }
        return false;
    } finally {
        if (connection) {
            await connection.end().catch(() => {});
        }
    }
}

// Run if called directly
if (require.main === module) {
    initDB();
}

module.exports = initDB;
