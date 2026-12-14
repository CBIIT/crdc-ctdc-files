const logger = require('../logger');
const { extractRequestContext, getTxnFromAccessToken, logNihCadrFields } = logger;

describe('extractRequestContext', () => {
    test('uses the request hostname as the destination host', () => {
        expect(extractRequestContext({
            hostname: 'files.example.org',
            protocol: 'https',
            originalUrl: '/api/files/ras/file-id',
            headers: { host: 'files.example.org' },
            socket: { localPort: 4000 },
        })).toMatchObject({
            dest_ip: 'files.example.org',
            url: 'https://files.example.org/api/files/ras/file-id',
        });
    });
});

describe('getTxnFromAccessToken', () => {
    test('extracts txn from a JWT payload', () => {
        const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
        const payload = Buffer.from(JSON.stringify({ txn: 'transaction-123' })).toString('base64url');
        const token = `${header}.${payload}.signature`;

        expect(getTxnFromAccessToken(token)).toEqual({
            txn: 'transaction-123',
            status: 'decoded',
        });
    });

    test('returns invalid for a non-JWT value', () => {
        expect(getTxnFromAccessToken('not-a-jwt')).toEqual({ txn: 'N/A', status: 'invalid' });
    });
});

describe('logNihCadrFields', () => {
    test('does not log an audit event for a non-RAS identity provider', () => {
        const logSpy = jest.spyOn(logger, 'log');

        logNihCadrFields('file_download', { idp: 'DCF' });

        expect(logSpy).not.toHaveBeenCalled();
        logSpy.mockRestore();
    });
});

describe('logNihCadrFields user_org', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    const affiliation = {
        org_roles: [{ organizations: [{ org_name: 'Fallback University' }] }],
    };

    test.each([
        {
            description: 'prefers the full researcher_role value with surrounding whitespace trimmed',
            userInfo: {
                researcher_role: '  pi@university of california, san diego  ',
                linked_era_role_affiliation: affiliation,
            },
            expected: 'pi@university of california, san diego',
        },
        {
            description: 'uses affiliation when researcher_role is missing',
            userInfo: { linked_era_role_affiliation: affiliation },
            expected: 'Fallback University',
        },
        {
            description: 'uses affiliation when researcher_role is blank',
            userInfo: {
                researcher_role: '   ',
                linked_era_role_affiliation: affiliation,
            },
            expected: 'Fallback University',
        },
        {
            description: 'retains the missing-data message when neither source is available',
            userInfo: {},
            expected: 'Expected from RAS but not provided.',
        },
    ])('$description', ({ userInfo, expected }) => {
        const logSpy = jest.spyOn(logger, 'log').mockImplementation(() => logger);

        logger.logNihCadrFields('file_download', {
            idp: 'RAS',
            userInfo: { userInfo },
        });

        expect(logSpy).toHaveBeenCalledTimes(1);
        expect(logSpy).toHaveBeenCalledWith(expect.objectContaining({ user_org: expected }));
    });
});
