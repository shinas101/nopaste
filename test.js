const assert = require('assert');
const http = require('http');
const lzma = require('lzma');
const { server } = require('./server');

const sampleMediaInfo = `General
Unique ID                                : 1234567890
Complete name                            : /movies/Movie.2024.2160p.mkv
Format                                   : Matroska
File size                                : 18.4 GiB
Duration                                 : 2 h 15 min

Video
ID                                       : 1
Format                                   : HEVC
Width                                    : 3 840 pixels

Audio
ID                                       : 2
Format                                   : E-AC-3 JOC`;

const compressToBase64Url = (text) =>
    new Promise((resolve, reject) => {
        lzma.compress(text, 1, (res, err) => {
            if (err) return reject(err);
            const b64 = Buffer.from(res).toString('base64');
            resolve(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
        });
    });

const request = (port, path, headers = {}) =>
    new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path, headers }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (body += chunk));
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        req.end();
    });

(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        const d = await compressToBase64Url(sampleMediaInfo);

        const home = await request(port, '/');
        assert.strictEqual(home.status, 200);
        assert.ok(home.body.includes("generateLink('iv')"), 'index.html should include Telegram IV button');

        const browserRes = await request(port, `/?d=${d}`, { 'User-Agent': 'Mozilla/5.0' });
        assert.strictEqual(browserRes.status, 200);
        assert.ok(browserRes.body.includes('<div id="editor"></div>'), 'Normal browser should get NoPaste editor');

        const tgRes = await request(port, `/?d=${d}`, { 'User-Agent': 'TelegramBot (like TwitterBot)' });
        assert.strictEqual(tgRes.status, 200);
        assert.ok(tgRes.body.includes('<h1>Movie.2024.2160p.mkv</h1>'), 'Should extract filename as h1');
        assert.ok(tgRes.body.includes('<h2>General</h2>'), 'Should render General section');
        assert.ok(tgRes.body.includes('<h2>Video</h2>'), 'Should render Video section');
        assert.ok(tgRes.body.includes('<h2>Audio</h2>'), 'Should render Audio section');
        assert.ok(tgRes.body.includes('Matroska | 18.4 GiB | 2 h 15 min'), 'Should include summary in og:description');

        const ivPathRes = await request(port, `/iv?d=${d}`);
        assert.strictEqual(ivPathRes.status, 200);
        assert.ok(ivPathRes.body.includes('<article>'));

        const xssD = await compressToBase64Url('<script>alert(1)</script>');
        const xssRes = await request(port, `/?d=${xssD}&iv=1`);
        assert.strictEqual(xssRes.status, 200);
        assert.ok(!xssRes.body.includes('<script>alert(1)</script>'), 'Should escape HTML');
        assert.ok(xssRes.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

        const badRes = await request(port, '/?d=not_valid_lzma&iv=1');
        assert.strictEqual(badRes.status, 400);

        const blockedRes = await request(port, '/server.js');
        assert.strictEqual(blockedRes.status, 404);

        console.log('All tests passed!');
    } finally {
        server.close();
    }
})();
