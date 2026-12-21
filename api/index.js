// Vercel serverless entry: the whole Express app handles /api, /hooks, /p and /pay.
module.exports = require('../server').app;
