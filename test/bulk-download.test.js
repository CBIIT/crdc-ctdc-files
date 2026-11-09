const { Readable, Writable } = require('stream');
const { inflateRawSync } = require('zlib');
const nodeFetch = require('node-fetch');
const mysql = require('mysql2');
const logger = require('../logger');

jest.mock('node-fetch');
jest.mock('mysql2', () => ({
    createPool: jest.fn(() => ({ getConnection: jest.fn() })),
}));
jest.mock('../logger', () => ({
    info: jest.fn(),
    error: jest.fn(),
}));

const connector = require('../connectors/dcfConnector');
const pool = mysql.createPool.mock.results[0].value;
const req = { headers: { cookie: 'connect.sid=s:session.signature' } };

function createResponse() {
    const chunks = [];
    const res = new Writable({
        write(chunk, encoding, callback) {
            chunks.push(Buffer.from(chunk));
            callback();
        },
    });
    res.attachment = jest.fn();
    res.status = jest.fn(() => res);
    res.send = jest.fn();
    res.bytes = () => Buffer.concat(chunks);
    return res;
}

// Read the central directory so assertions cover the emitted ZIP, not append calls.
function readEntries(zip) {
    const end = zip.length - 22;
    expect(zip.readUInt32LE(end)).toBe(0x06054b50);
    const entries = {};
    let offset = zip.readUInt32LE(end + 16);
    for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
        expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
        const method = zip.readUInt16LE(offset + 10);
        const size = zip.readUInt32LE(offset + 20);
        const nameLength = zip.readUInt16LE(offset + 28);
        const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString();
        const local = zip.readUInt32LE(offset + 42);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const content = zip.subarray(start, start + size);
        entries[name] = (method === 8 ? inflateRawSync(content) : content).toString();
        offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
    }
    return entries;
}

beforeEach(() => {
    jest.clearAllMocks();
    nodeFetch.mockReset();
    pool.getConnection.mockImplementation(callback => callback(null, {
        query: (sql, values, done) => done(null, [{
            data: JSON.stringify({ tokens: 'test-token' }),
        }]),
        release: jest.fn(),
    }));
    nodeFetch.mockImplementation(async url => {
        if (url.startsWith('https://content.example/')) {
            return { ok: true, status: 200, body: Readable.from([`content:${url.split('/').pop()}`]) };
        }
        return { ok: true, status: 200, json: async () => ({ url: `https://content.example/${url.split('/').pop()}` }) };
    });
});

test('streams a ZIP containing each requested file', async () => {
    const res = createResponse();
    await connector.downloadMultipleFiles(['dg.4DFC/one', 'dg.4DFC/two'], req, res);
    expect(res.attachment).toHaveBeenCalledWith('ctdc_data_bundle.zip');
    expect(readEntries(res.bytes())).toEqual({
        'dg.4DFC/one': 'content:one',
        'dg.4DFC/two': 'content:two',
    });
});

test('omits and logs a deliberately unavailable content response', async () => {
    const fetch = nodeFetch.getMockImplementation();
    nodeFetch.mockImplementation(async url => url === 'https://content.example/missing'
        ? { ok: false, status: 404, body: Readable.from(['not a file']) }
        : fetch(url));
    const res = createResponse();
    await connector.downloadMultipleFiles(['one', 'missing'], req, res);
    expect(readEntries(res.bytes())).toEqual({ one: 'content:one' });
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({
        event_type: 'bulk_download_file_skipped',
        file_id: 'missing',
        message: 'File content request failed (404)',
    }));
});

test('omits files denied by DCF without requesting their content', async () => {
    nodeFetch.mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' });
    const res = createResponse();
    await connector.downloadMultipleFiles(['denied'], req, res);
    expect(readEntries(res.bytes())).toEqual({});
    expect(nodeFetch).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({
        event_type: 'bulk_download_file_skipped',
        file_id: 'denied',
    }));
});

test('rejects a missing session before starting a ZIP', async () => {
    const res = createResponse();
    await connector.downloadMultipleFiles(['one'], { headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.attachment).not.toHaveBeenCalled();
    expect(nodeFetch).not.toHaveBeenCalled();
});

test('a mid-stream failure terminates the ZIP instead of skipping a partial entry', async () => {
    const fetch = nodeFetch.getMockImplementation();
    nodeFetch.mockImplementation(async url => url.startsWith('https://content.example/')
        ? {
            ok: true,
            body: Readable.from((async function* () {
                yield 'partial';
                throw new Error('content stream failed');
            })()),
        }
        : fetch(url));
    const res = createResponse();
    await expect(connector.downloadMultipleFiles(['one'], req, res))
        .rejects.toThrow('content stream failed');
    expect(res.destroyed).toBe(true);
});

test('single-file URL lookup still returns the DCF response', async () => {
    const result = await connector('one', req);
    expect(result).toEqual({ status: 200, message: { url: 'https://content.example/one' } });
});

test('emits ZIP bytes while a later file lookup is still pending', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const fetch = nodeFetch.getMockImplementation();
    nodeFetch.mockImplementation(async url => {
        if (url.endsWith('/two') && !url.startsWith('https://content.example/')) {
            await gate;
        }
        return fetch(url);
    });
    const res = createResponse();
    let firstWrite;
    const firstBytes = new Promise(resolve => { firstWrite = resolve; });
    const write = res._write;
    res._write = (chunk, encoding, callback) => {
        write(chunk, encoding, callback);
        firstWrite();
    };
    const download = connector.downloadMultipleFiles(['one', 'two'], req, res);
    try {
        await firstBytes;
        expect(res.bytes().length).toBeGreaterThan(0);
        expect(res.writableFinished).toBe(false);
    } finally {
        release();
        await download;
    }
    expect(readEntries(res.bytes())).toEqual({ one: 'content:one', two: 'content:two' });
});

test('limits processing to five concurrent files', async () => {
    let release;
    let startedFive;
    const gate = new Promise(resolve => { release = resolve; });
    const fiveLookups = new Promise(resolve => { startedFive = resolve; });
    const fetch = nodeFetch.getMockImplementation();
    let lookups = 0;
    nodeFetch.mockImplementation(async url => {
        if (!url.startsWith('https://content.example/')) {
            lookups++;
            if (lookups === 5) startedFive();
            await gate;
        }
        return fetch(url);
    });
    const res = createResponse();
    const ids = Array.from({ length: 8 }, (_, i) => `file-${i}`);
    const download = connector.downloadMultipleFiles(ids, req, res);
    try {
        await fiveLookups;
        expect(lookups).toBe(5);
    } finally {
        release();
        await download;
    }
    expect(Object.keys(readEntries(res.bytes()))).toHaveLength(8);
});
