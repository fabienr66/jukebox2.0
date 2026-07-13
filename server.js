require('dotenv').config();
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

app.get('/config', (req, res) => {
    res.json({ appId: process.env.DEEZER_APP_ID || '' });
});

// Relay WebSocket messages between screens (jukebox ↔ animation)
const clients = new Set();

wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('message', (data) => {
        for (const client of clients) {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
                client.send(data.toString());
            }
        }
    });
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
});

server.listen(PORT, () => {
    console.log(`\n  Jukezer démarré !`);
    console.log(`  Ecran jukebox   : http://localhost:${PORT}`);
    console.log(`  Ecran animation : http://localhost:${PORT}/animation.html\n`);
});
