jest.mock('../connectors', () => {
    const connector = jest.fn();
    connector.downloadMultipleFiles = jest.fn();
    return connector;
});
jest.mock('../logger', () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
}));

const getURL = require('../connectors');
const config = require('../config');
const router = require('../routes/files');
const handler = router.stack.find(layer => layer.route?.path === '/download-all')
    .route.stack[0].handle;
let res;
let next;

beforeEach(() => {
    jest.clearAllMocks();
    getURL.downloadMultipleFiles = jest.fn().mockResolvedValue(undefined);
    res = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
        destroy: jest.fn(),
        headersSent: false,
    };
    next = jest.fn();
});

test.each([undefined, {}, { guids: [] }, { guids: 'one' }, { guids: [null] },
    { guids: [' '] }, { guids: ['../one'] }, { guids: ['/absolute'] },
    { guids: ['one\\two'] }, { guids: ['one\0two'] }])(
    'rejects invalid bulk input %j',
    async body => {
        await handler({ body }, res, next);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(getURL.downloadMultipleFiles).not.toHaveBeenCalled();
    },
);

test('delegates GUIDs and the original request/response to the selected connector', async () => {
    const req = { body: { guids: ['dg.4DFC/one', 'two'] } };
    await handler(req, res, next);
    expect(getURL.downloadMultipleFiles).toHaveBeenCalledWith(req.body.guids, req, res);
    expect(next).not.toHaveBeenCalled();
});

test('downloads every file listed in a GraphQL fileOverview response', async () => {
    const guids = [
        'dg.4DFC/00006197-6407-5014-8175-c82efdf6cf0f',
        'dg.4DFC/001050d2-2244-593c-8ee4-46becb1780c3',
    ];
    const req = {
        body: {
            data: {
                fileOverview: guids.map(data_file_uuid => ({ data_file_uuid, file_name: 'example.csv' })),
            },
            errors: [],
        },
    };
    await handler(req, res, next);
    expect(getURL.downloadMultipleFiles).toHaveBeenCalledWith(guids, req, res);
    expect(next).not.toHaveBeenCalled();
});

test.each([
    { data: null },
    { data: {} },
    { data: { fileOverview: [] } },
    { data: { fileOverview: {} } },
    { data: { fileOverview: [null] } },
    { data: { fileOverview: [{ file_name: 'example.csv' }] } },
    { data: { fileOverview: [{ data_file_uuid: 'one' }, { data_file_uuid: null }] } },
    { data: { fileOverview: [{ data_file_uuid: '../one' }] } },
    { data: { fileOverview: [{ data_file_uuid: 'one' }] }, errors: [{ message: 'Partial result' }] },
    { data: { fileOverview: [{ data_file_uuid: 'one' }] }, errors: 'Failed' },
    { guids: ['one'], data: { fileOverview: [{ data_file_uuid: 'two' }] } },
])('rejects invalid or ambiguous GraphQL input %j without downloading a partial list', async body => {
    await handler({ body }, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(getURL.downloadMultipleFiles).not.toHaveBeenCalled();
});

test('returns 501 for connectors without bulk support', async () => {
    delete getURL.downloadMultipleFiles;
    await handler({ body: { guids: ['one'] } }, res, next);
    expect(res.status).toHaveBeenCalledWith(501);
});

test.each([false, true])('handles errors with headersSent=%s', async headersSent => {
    const error = new Error('bulk failed');
    getURL.downloadMultipleFiles.mockRejectedValue(error);
    res.headersSent = headersSent;
    await handler({ body: { guids: ['one'] } }, res, next);
    if (headersSent) {
        expect(res.destroy).toHaveBeenCalledWith(error);
        expect(next).not.toHaveBeenCalled();
    } else {
        expect(next).toHaveBeenCalledWith(error);
        expect(res.destroy).not.toHaveBeenCalled();
    }
});

test.each(['DCF', 'DUMMY'])('preserves the single-file response contract for %s', async source => {
    const originalSource = config.source;
    config.source = source;
    const singleHandler = router.stack.find(layer => layer.route?.path === '/:fileId')
        .route.stack[0].handle;
    const req = { params: { fileId: 'one' }, headers: { cookie: 'session-cookie' } };
    res.send = jest.fn();
    getURL.mockResolvedValue(source === 'DCF'
        ? { status: 200, message: 'https://content.example/one' }
        : 'https://content.example/one');
    try {
        await singleHandler(req, res, next);
        expect(getURL).toHaveBeenCalledWith(
            'one',
            ...(source === 'DCF' ? [req, res] : ['session-cookie']),
        );
        expect(res.send).toHaveBeenCalledWith('https://content.example/one');
        if (source === 'DCF') expect(res.status).toHaveBeenCalledWith(200);
    } finally {
        config.source = originalSource;
    }
});
