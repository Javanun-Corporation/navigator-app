// Keeps Fleetbase's stored position of an online LVA fresh: when a report is due, what it posts, and the one reporter that reads, posts and guards a report. The log never holds a coordinate.

export const POSITION_REPORT_INTERVAL_MS = 60000;
export const POSITION_REPORT_TICK_MS = 15000;
export const POSITION_REPORT_TIMEOUT_MS = 20000;

// A report is due while the driver is online and the app is in front, when none was sent yet or the interval has passed.
export const isPositionReportDue = ({ isOnline, appState, lastReportAt, now, intervalMs = POSITION_REPORT_INTERVAL_MS }) => {
    if (!isOnline || appState !== 'active') {
        return false;
    }
    return lastReportAt === null || lastReportAt === undefined || now - lastReportAt >= intervalMs;
};

// The body for drivers/{id}/track: the position, plus heading, speed and altitude when the reading has them.
export const buildTrackPayload = (location) => {
    const coords = location?.coords ?? {};
    const payload = { latitude: coords.latitude, longitude: coords.longitude };
    for (const key of ['heading', 'speed', 'altitude']) {
        if (typeof coords[key] === 'number') {
            payload[key] = coords[key];
        }
    }
    return payload;
};

// One reporter per driver. It allows one report at a time, drops a report when the driver goes offline, and stops waiting after timeoutMs.
export const createPositionReporter = ({ getPosition, post, isOnline, now = Date.now, timeoutMs = POSITION_REPORT_TIMEOUT_MS, logger = console }) => {
    let busy = false;
    let lastReportAt = null;

    const postWithTimeout = (body) => {
        let timer;
        const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('timed out')), timeoutMs);
        });
        return Promise.race([post(body), timeout]).finally(() => clearTimeout(timer));
    };

    const report = async (reason) => {
        if (busy) {
            return 'busy';
        }
        if (!isOnline()) {
            return 'offline';
        }
        busy = true;
        try {
            const started = now();
            const location = await getPosition();
            if (!isOnline()) {
                return 'offline';
            }
            await postWithTimeout(buildTrackPayload(location));
            lastReportAt = started;
            logger.log('[PositionReport] sent', reason);
            return 'sent';
        } catch (error) {
            // The location library rejects with a numeric error code, not an Error.
            logger.warn('[PositionReport] failed:', reason, error?.message ?? String(error));
            return 'failed';
        } finally {
            busy = false;
        }
    };

    const isDue = (appState) => isPositionReportDue({ isOnline: isOnline(), appState, lastReportAt, now: now() });

    return { report, isDue, lastReportAt: () => lastReportAt };
};
