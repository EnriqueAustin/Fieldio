// Minimal path-style S3 stand-in for local QA only: PUT/GET/HEAD/DELETE objects, no auth.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || './s3data');
const port = Number(process.argv[3] || 9100);
fs.mkdirSync(root, { recursive: true });

// aws-chunked bodies: "<hex-size>;chunk-signature=...\r\n<data>\r\n ... 0;...\r\n<trailers>"
function decodeAwsChunked(buf) {
    const out = [];
    let i = 0;
    while (i < buf.length) {
        const lineEnd = buf.indexOf('\r\n', i);
        if (lineEnd < 0) break;
        const size = parseInt(buf.slice(i, lineEnd).toString().split(';')[0], 16);
        if (!size) break;
        out.push(buf.slice(lineEnd + 2, lineEnd + 2 + size));
        i = lineEnd + 2 + size + 2;
    }
    return Buffer.concat(out);
}

http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) { res.writeHead(400).end(); return; }
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'PUT') {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            let body = Buffer.concat(chunks);
            if (/aws-chunked/.test(req.headers['content-encoding'] || '') || req.headers['x-amz-decoded-content-length']) {
                body = decodeAwsChunked(body);
            }
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, body);
            fs.writeFileSync(file + '.__type', req.headers['content-type'] || 'application/octet-stream');
            res.writeHead(200, { ETag: '"qa"' }).end();
        });
        return;
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
        if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            res.writeHead(404, { 'Content-Type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
            return;
        }
        const type = fs.existsSync(file + '.__type') ? fs.readFileSync(file + '.__type', 'utf8') : 'application/octet-stream';
        const data = fs.readFileSync(file);
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length });
        res.end(req.method === 'HEAD' ? undefined : data);
        return;
    }
    if (req.method === 'DELETE') {
        fs.rmSync(file, { force: true });
        fs.rmSync(file + '.__type', { force: true });
        res.writeHead(204).end();
        return;
    }
    res.writeHead(405).end();
}).listen(port, '127.0.0.1', () => console.log(`fake-s3 listening on ${port}, root ${root}`));
