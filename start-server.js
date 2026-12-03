#!/usr/bin/env node

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = 'localhost';
const PORT = 8000;
const publicFiles = new Set([
    'index.html', 'study-home.js', 'assets/Arabic.jpg', 'assets/History.jpg', 'assets/English.jpg',
    'assets/pdfjs/pdf.min.mjs', 'assets/pdfjs/pdf.worker.min.mjs', 'style.css', 'script.js', 'study-tools.js', 'portal-backend.js',
    'video-notes.js', 'supabase-config.js', 'sw.js', 'manifest.json', 'Pic.png', '192.png', '512.png',
    'sample-quiz.json', 'sample-quiz-js.json'
]);
const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json',
    '.jpg': 'image/jpeg',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png'
};

http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        res.end('Method not allowed');
        return;
    }

    const pathname = req.url.split('?')[0];
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!publicFiles.has(file)) {
        res.writeHead(404);
        res.end('File not found');
        return;
    }

    fs.readFile(path.join(__dirname, file), (error, content) => {
        if (error) {
            const missing = error.code === 'ENOENT';
            res.writeHead(missing ? 404 : 500);
            res.end(missing ? 'File not found' : 'Could not read file');
            return;
        }
        res.writeHead(200, {
            'Content-Type': file === 'manifest.json'
                ? 'application/manifest+json'
                : mimeTypes[path.extname(file)],
            'Content-Length': content.length
        });
        res.end(req.method === 'HEAD' ? undefined : content);
    });
}).listen(PORT, HOST, () => {
    console.log(`Study app running at http://${HOST}:${PORT}/`);
});
