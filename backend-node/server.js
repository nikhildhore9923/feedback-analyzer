require('dotenv').config();
const express = require('express');
const cors = require('cors');
const apiRoutes = require('./src/routes/index');
const errorHandler = require('./src/middleware/errorHandler');

const app = express();
const PORT = process.env.PORT || 5000;

// Security and middleware
app.use(cors({
    origin: process.env.CORS_ORIGIN || '*', // In production, restrict to frontend domain
    allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-id']
}));
app.use(express.json());

const initDB = require('./src/db/init');
const { initializeCronJobs } = require('./src/cronJobs');

let dbInitPromise = null;
function ensureDB() {
    if (!dbInitPromise) {
        dbInitPromise = initDB().then((ok) => {
            if (!ok) {
                dbInitPromise = null;
            }
            return ok;
        }).catch((err) => {
            dbInitPromise = null;
            console.error('[DB] Cold-start init error:', err.message);
            return false;
        });
    }
    return dbInitPromise;
}

const authMiddleware = require('./src/middleware/authMiddleware');
app.use('/api', async (req, res, next) => {
    if (process.env.VERCEL && (req.path === '/login' || req.path === '/signup' || req.path === '/health')) {
        await ensureDB();
    }
    next();
}, authMiddleware, apiRoutes);

// Health check endpoint
const db = require('./src/db/connection');
app.get('/health', async (req, res) => {
    try {
        // Ping the database to verify connectivity
        await db.query('SELECT 1');
        res.json({ status: 'Node API is running', database: 'connected' });
    } catch (err) {
        console.error('Health check DB error:', err.message);
        res.status(500).json({ status: 'Node API is running', database: 'disconnected', error: err.message });
    }
});

// Centralized error handling middleware
app.use(errorHandler);

// Initialize DB and start server (only if NOT running in Vercel)
if (!process.env.VERCEL) {
    initDB().then(() => {
        // Initialize local node-cron scheduled tasks (Vercel will use the /api/cron endpoint instead)
        initializeCronJobs();

        app.listen(PORT, () => {
            console.log(`Node server running on port ${PORT}`);
        });
    }).catch(err => {
        console.error("Failed to start server due to DB initialization failure:", err);
    });
}

// Export the Express API for Vercel serverless
module.exports = app;