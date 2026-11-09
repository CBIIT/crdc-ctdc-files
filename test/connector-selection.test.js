jest.mock('../connectors/dcfConnector', () => jest.fn());
jest.mock('../connectors/dummyConnector', () => jest.fn());

test.each(['DCF', 'DUMMY'])('selects the %s connector from configuration', source => {
    jest.isolateModules(() => {
        jest.doMock('../config', () => ({
            source,
            sourceNames: { DCF: 'DCF', DUMMY: 'DUMMY' },
        }));
        const selected = require('../connectors');
        const expected = require(source === 'DCF'
            ? '../connectors/dcfConnector'
            : '../connectors/dummyConnector');
        expect(selected).toBe(expected);
    });
});
