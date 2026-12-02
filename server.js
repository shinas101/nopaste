const http = require('http');
const fs = require('fs');
const path = require('path');
const lzma = require('lzma');

const PORT = process.env.PORT || 3000;

const STATIC_FILES = {
    '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
    '/script.js': { file: 'script.js', type: 'application/javascript; charset=utf-8' },
    '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
    '/sw.js': { file: 'sw.js', type: 'application/javascript; charset=utf-8' },
    '/favicon.ico': { file: 'favicon.ico', type: 'image/x-icon' },
};

const escapeHtml = (str) =>
    str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const fromBase64Url = (str) => {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(b64, 'base64');
};

const parseMediaInfo = (text) => {
    const blocks = text.trim().split(/\r?\n\s*\r?\n/);
    const sections = blocks.map((block) => {
        const lines = block.split(/\r?\n/);
        const first = lines[0].trim();
        const isHeader = lines.length > 1 && first.length > 0 && !first.includes(':');
        return {
            header: isHeader ? first : null,
            body: isHeader ? lines.slice(1).join('\n') : block,
        };
    });

    const isMediaInfo = sections.some((s) => s.header && /\s:\s/.test(s.body));
    if (!isMediaInfo) return null;

    const nameMatch = text.match(/^(?:Complete name|File name)\s*:\s*(.+)$/m);
    const title = nameMatch ? nameMatch[1].trim().split(/[/\\]/).pop() : 'MediaInfo';

    const summaryFields = [];
    for (const key of ['Format', 'File size', 'Duration']) {
        const m = text.match(new RegExp(`^${key}\\s*:\\s*(.+)$`, 'm'));
        if (m) summaryFields.push(m[1].trim());
    }

    return {
        title,
        description: summaryFields.join(' | ') || 'MediaInfo report',
        sections,
    };
};

const renderInstantViewHtml = (text, lang) => {
    const media = parseMediaInfo(text);
    let title = 'NoPaste Snippet';
    let description = text.slice(0, 200).replace(/\s+/g, ' ').trim();
    let bodyHtml;

    if (media) {
        title = media.title;
        description = media.description;
        bodyHtml = media.sections
            .map((s) => (s.header ? `<h2>${escapeHtml(s.header)}</h2>\n<pre>${escapeHtml(s.body)}</pre>` : `<pre>${escapeHtml(s.body)}</pre>`))
            .join('\n');
    } else {
        const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0);
        if (firstLine) title = firstLine.trim().slice(0, 80);
        const langAttr = lang ? ` data-language="${escapeHtml(lang)}"` : '';
        bodyHtml = `<pre${langAttr}>${escapeHtml(text)}</pre>`;
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(title)}</title>
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:type" content="article" />
    <style>
        body { background: #282a36; color: #f8f8f2; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 900px; margin: 24px auto; padding: 0 16px; line-height: 1.5; }
        h1 { font-size: 1.35rem; word-break: break-word; color: #ff79c6; }
        h2 { font-size: 1.05rem; color: #8be9fd; margin: 20px 0 6px; border-bottom: 1px solid #44475a; padding-bottom: 4px; }
        pre { background: #1e1f29; padding: 12px; border-radius: 4px; overflow-x: auto; font-family: "JetBrains Mono", Consolas, monospace; font-size: 13px; margin: 0; }
    </style>
</head>
<body>
    <header>
        <h1>${escapeHtml(title)}</h1>
    </header>
    <article>
        ${bodyHtml}
    </article>
</body>
</html>`;
};

const handleRequest = (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const dataParam = reqUrl.searchParams.get('d');
    const ua = req.headers['user-agent'] || '';
    const wantsIv =
        dataParam !== null &&
        (reqUrl.pathname === '/iv' || reqUrl.searchParams.get('iv') === '1' || /TelegramBot/i.test(ua));

    if (wantsIv) {
        if (dataParam.length === 0) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderInstantViewHtml('', reqUrl.searchParams.get('l')));
            return;
        }
        const bytes = fromBase64Url(dataParam);
        lzma.decompress(bytes, (result, err) => {
            if (err) {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Invalid or corrupted paste data');
                return;
            }
            const text = typeof result === 'string' ? result : Buffer.from(result).toString('utf8');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderInstantViewHtml(text, reqUrl.searchParams.get('l')));
        });
        return;
    }

    const staticEntry = STATIC_FILES[reqUrl.pathname];
    if (!staticEntry) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
    }

    fs.readFile(path.join(__dirname, staticEntry.file), (err, content) => {
        if (err) {
            res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Internal Server Error');
            return;
        }
        res.writeHead(200, { 'Content-Type': staticEntry.type });
        res.end(content);
    });
};

const server = http.createServer(handleRequest);

if (require.main === module) {
    server.listen(PORT, () => {
        console.log(`NoPaste server listening on http://localhost:${PORT}`);
    });
}

module.exports = { server, handleRequest, parseMediaInfo, renderInstantViewHtml, fromBase64Url };
