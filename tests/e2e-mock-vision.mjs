import http from 'node:http';
import { writeFileSync } from 'node:fs';

const statePath = process.argv[2];
if (!statePath) {
    console.error('Usage: node tests/e2e-mock-vision.mjs <state-file>');
    process.exit(2);
}

const requests = [];
const flush = () => writeFileSync(statePath, JSON.stringify({ requests }, null, 2));
flush();

const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/__stats') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ count: requests.length, requests }));
        return;
    }
    const chunks = [];
    req.on('data', ch => chunks.push(ch));
    req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = null;
        try {
            body = JSON.parse(raw);
        } catch {
            body = { raw };
        }
        requests.push({
            url: req.url,
            method: req.method,
            body,
            receivedAt: Date.now(),
        });
        flush();

        if (body?.stream) {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '$$E = ' } }] }) + '\n\n');
            res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'mc^2$$' } }] }) + '\n\n');
            res.write('data: [DONE]\n\n');
            res.end();
        } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ choices: [{ message: { content: '$$E = mc^2$$' } }] }));
        }
    });
});

server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    console.log(`MOCK_VISION_PORT=${port}`);
});

process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
});
