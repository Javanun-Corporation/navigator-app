import { POSITION_REPORT_INTERVAL_MS, POSITION_REPORT_TICK_MS, POSITION_REPORT_TIMEOUT_MS, isPositionReportDue, buildTrackPayload, createPositionReporter } from '../src/utils/position-report';

describe('position report constants', () => {
    it('reports every 60 s, checks every 15 s and gives up after 20 s', () => {
        expect(POSITION_REPORT_INTERVAL_MS).toBe(60000);
        expect(POSITION_REPORT_TICK_MS).toBe(15000);
        expect(POSITION_REPORT_TIMEOUT_MS).toBe(20000);
    });
});

describe('isPositionReportDue', () => {
    const base = { isOnline: true, appState: 'active', lastReportAt: null, now: 1000000 };
    it('is due when online, in front, and never reported', () => expect(isPositionReportDue(base)).toBe(true));
    it('is due 60 s after the last report and not before', () => {
        expect(isPositionReportDue({ ...base, lastReportAt: base.now - 60000 })).toBe(true);
        expect(isPositionReportDue({ ...base, lastReportAt: base.now - 59999 })).toBe(false);
    });
    it('is never due while offline', () => expect(isPositionReportDue({ ...base, isOnline: false })).toBe(false));
    it('is never due while the app is not in front', () => {
        expect(isPositionReportDue({ ...base, appState: 'background' })).toBe(false);
        expect(isPositionReportDue({ ...base, appState: 'inactive' })).toBe(false);
    });
    it('takes another interval when given one', () => expect(isPositionReportDue({ ...base, lastReportAt: base.now - 5000, intervalMs: 5000 })).toBe(true));
});

describe('buildTrackPayload', () => {
    it('sends the position, heading, speed and altitude of the reading', () => {
        const location = { coords: { latitude: 45.5, longitude: -73.55, heading: 90, speed: 0, altitude: 30, accuracy: 5 }, timestamp: '2026-12-17T20:00:00.000Z' };
        expect(buildTrackPayload(location)).toEqual({ latitude: 45.5, longitude: -73.55, heading: 90, speed: 0, altitude: 30 });
    });
    it('leaves out values the reading does not have', () => {
        expect(buildTrackPayload({ coords: { latitude: 45.5, longitude: -73.55 } })).toEqual({ latitude: 45.5, longitude: -73.55 });
    });
});

describe('createPositionReporter', () => {
    const makeReporter = (overrides = {}) => {
        const deps = {
            getPosition: jest.fn(() => Promise.resolve({ coords: { latitude: 45.5, longitude: -73.55 } })),
            post: jest.fn(() => Promise.resolve({})),
            isOnline: jest.fn(() => true),
            now: jest.fn(() => 1000000),
            logger: { log: jest.fn(), warn: jest.fn() },
            ...overrides,
        };
        return { reporter: createPositionReporter(deps), ...deps };
    };

    afterEach(() => {
        jest.useRealTimers();
    });

    it('sends the reading and logs the reason only', async () => {
        const { reporter, post, logger } = makeReporter();
        await expect(reporter.report('online')).resolves.toBe('sent');
        expect(post).toHaveBeenCalledTimes(1);
        expect(post).toHaveBeenCalledWith({ latitude: 45.5, longitude: -73.55 });
        expect(reporter.lastReportAt()).toBe(1000000);
        expect(logger.log).toHaveBeenCalledWith('[PositionReport] sent', 'online');
        const logged = JSON.stringify([logger.log.mock.calls, logger.warn.mock.calls]);
        expect(logged).not.toContain('45.5');
        expect(logged).not.toContain('-73.55');
    });

    it('stamps the report with the time it started', async () => {
        const now = jest.fn().mockReturnValueOnce(1000000).mockReturnValue(1005000);
        const { reporter } = makeReporter({ now });
        await reporter.report('interval');
        expect(reporter.lastReportAt()).toBe(1000000);
    });

    it('allows one report at a time', async () => {
        let resolvePosition;
        const getPosition = jest.fn(() => new Promise((resolve) => (resolvePosition = resolve)));
        const { reporter, post } = makeReporter({ getPosition });
        const first = reporter.report('online');
        await expect(reporter.report('interval')).resolves.toBe('busy');
        resolvePosition({ coords: { latitude: 45.5, longitude: -73.55 } });
        await expect(first).resolves.toBe('sent');
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('does not read while offline', async () => {
        const { reporter, getPosition } = makeReporter({ isOnline: jest.fn(() => false) });
        await expect(reporter.report('interval')).resolves.toBe('offline');
        expect(getPosition).not.toHaveBeenCalled();
    });

    it('does not post when the driver went offline while reading', async () => {
        const isOnline = jest.fn().mockReturnValueOnce(true).mockReturnValue(false);
        const { reporter, post } = makeReporter({ isOnline });
        await expect(reporter.report('interval')).resolves.toBe('offline');
        expect(post).not.toHaveBeenCalled();
        expect(reporter.lastReportAt()).toBeNull();
    });

    it('logs a failure and tries again next time', async () => {
        const getPosition = jest.fn().mockRejectedValueOnce(new Error('no fix')).mockResolvedValue({ coords: { latitude: 45.5, longitude: -73.55 } });
        const { reporter, logger } = makeReporter({ getPosition });
        await expect(reporter.report('online')).resolves.toBe('failed');
        expect(logger.warn).toHaveBeenCalledWith('[PositionReport] failed:', 'online', 'no fix');
        expect(reporter.lastReportAt()).toBeNull();
        await expect(reporter.report('interval')).resolves.toBe('sent');
    });

    it('logs the code of a location error that is not an Error', async () => {
        const { reporter, logger } = makeReporter({ getPosition: jest.fn(() => Promise.reject(1)) });
        await expect(reporter.report('ready')).resolves.toBe('failed');
        expect(logger.warn).toHaveBeenCalledWith('[PositionReport] failed:', 'ready', '1');
    });

    it('gives up on a post that hangs', async () => {
        jest.useFakeTimers();
        const { reporter, post, logger } = makeReporter({ post: jest.fn(() => new Promise(() => {})) });
        const hung = reporter.report('interval');
        // Let the position read settle so the timeout timer exists before time moves.
        for (let i = 0; i < 10; i++) await Promise.resolve();
        jest.advanceTimersByTime(20000);
        await expect(hung).resolves.toBe('failed');
        expect(logger.warn.mock.calls[0].join(' ')).toContain('timed out');
        post.mockImplementation(() => Promise.resolve({}));
        await expect(reporter.report('interval')).resolves.toBe('sent');
    });

    it('isDue follows the rules', async () => {
        const { reporter } = makeReporter();
        expect(reporter.isDue('active')).toBe(true);
        await reporter.report('online');
        expect(reporter.isDue('active')).toBe(false);
        expect(reporter.isDue('background')).toBe(false);
    });
});
