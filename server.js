require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const twilio = require('twilio');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ==================== MIDDLEWARE ====================
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "https://sdk.twilio.com", "https://media.twiliocdn.com"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            connectSrc: ["'self'", "https://eventgw.twilio.com", "wss://voice-js.roaming.twilio.com", "wss://global.voice.twilio.com"],
            mediaSrc: ["'self'", "https://media.twiliocdn.com", "blob:"],
        },
    },
}));

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Rate limiting for security
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100
});
app.use('/token', limiter);
app.use('/voice', limiter);
app.use('/incoming', limiter);

// ==================== TWILIO SETUP ====================
const twilioClient = twilio(
    process.env.TWILIO_ACCOUNT_SID,
    process.env.TWILIO_AUTH_TOKEN
);

const AccessToken = twilio.jwt.AccessToken;
const VoiceGrant = AccessToken.VoiceGrant;

// Validate required environment variables
const requiredEnvVars = [
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_API_KEY_SID',
    'TWILIO_API_KEY_SECRET',
    'TWILIO_PHONE_NUMBER',
    'TWILIO_TWIML_APP_SID'
];

requiredEnvVars.forEach(varName => {
    if (!process.env[varName]) {
        console.error(`FATAL: Missing required environment variable: ${varName}`);
        process.exit(1);
    }
});

// ==================== WEBHOOK HANDLERS ====================

/**
 * Generate access token for browser client
 * POST /token
 */
app.post('/token', async (req, res) => {
    try {
        const identity = req.body.identity || `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

        const voiceGrant = new VoiceGrant({
            outgoingApplicationSid: process.env.TWILIO_TWIML_APP_SID,
            incomingAllow: true,
            ttl: 3600
        });

        const token = new AccessToken(
            process.env.TWILIO_ACCOUNT_SID,
            process.env.TWILIO_API_KEY_SID,
            process.env.TWILIO_API_KEY_SECRET,
            {
                identity: identity,
                ttl: 3600
            }
        );

        token.addGrant(voiceGrant);

        res.json({
            success: true,
            token: token.toJwt(),
            identity: identity,
            expiresIn: 3600
        });

    } catch (error) {
        console.error('Token generation error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to generate access token'
        });
    }
});

/**
 * Handle outbound calls from browser
 * POST /voice
 */
app.post('/voice', (req, res) => {
    try {
        const response = new twilio.twiml.VoiceResponse();
        const { To } = req.body;

        if (!To) {
            response.say('No phone number was provided. Please try again.');
            res.type('text/xml').send(response.toString());
            return;
        }

        if (!To.match(/^\+[1-9]\d{6,14}$/)) {
            response.say('The phone number format is invalid. Please use E.164 format with country code.');
            res.type('text/xml').send(response.toString());
            return;
        }

        const dialOptions = {
            callerId: process.env.TWILIO_PHONE_NUMBER,
            timeout: 30,
            timeLimit: 3600,
            answerOnBridge: true
        };

        if (process.env.ENABLE_RECORDING === 'true') {
            dialOptions.record = 'record-from-answer';
            dialOptions.recordingStatusCallback = `${req.protocol}://${req.get('host')}/recording-status`;
        }

        const dial = response.dial(dialOptions, To);

        res.type('text/xml');
        res.send(response.toString());

    } catch (error) {
        console.error('Voice webhook error:', error);
        const response = new twilio.twiml.VoiceResponse();
        response.say('An error occurred while processing your call.');
        res.type('text/xml').send(response.toString());
    }
});

/**
 * Handle incoming calls to Twilio number
 * POST /incoming
 */
app.post('/incoming', (req, res) => {
    try {
        const response = new twilio.twiml.VoiceResponse();
        const clientIdentity = 'browser-user';

        const dial = response.dial({
            callerId: process.env.TWILIO_PHONE_NUMBER,
            timeout: 20,
            answerOnBridge: true
        });

        dial.client(clientIdentity);

        res.type('text/xml');
        res.send(response.toString());

    } catch (error) {
        console.error('Incoming webhook error:', error);
        const response = new twilio.twiml.VoiceResponse();
        response.say('Unable to route your call at this time.');
        res.type('text/xml').send(response.toString());
    }
});

/**
 * Recording status callback
 * POST /recording-status
 */
app.post('/recording-status', (req, res) => {
    console.log('Recording Status:', {
        RecordingSid: req.body.RecordingSid,
        RecordingUrl: req.body.RecordingUrl,
        CallSid: req.body.CallSid,
        RecordingStatus: req.body.RecordingStatus
    });
    res.sendStatus(200);
});

/**
 * Call status webhook
 * POST /call-status
 */
app.post('/call-status', (req, res) => {
    console.log('Call Status Update:', {
        CallSid: req.body.CallSid,
        CallStatus: req.body.CallStatus,
        Duration: req.body.CallDuration,
        Timestamp: new Date().toISOString()
    });
    res.sendStatus(200);
});

/**
 * Health check endpoint
 * GET /health
 */
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        environment: process.env.NODE_ENV
    });
});

// ==================== START SERVER ====================
app.listen(PORT, () => {
    console.log(`
╔══════════════════════════════════════════════════════╗
║     Twilio Browser Phone Server Started              ║
╠══════════════════════════════════════════════════════╣
║  Local URL:    http://localhost:${PORT}                 ║
║  Public URL:   Run: ngrok http ${PORT}                  ║
║  Status:       ✅ Ready for calls                    ║
║  Phone Number: ${process.env.TWILIO_PHONE_NUMBER}                          ║
║  Recording:    ${process.env.ENABLE_RECORDING || 'disabled'}                                  ║
╚══════════════════════════════════════════════════════╝
    `);
});

process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully');
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('SIGINT received, shutting down gracefully');
    process.exit(0);
});