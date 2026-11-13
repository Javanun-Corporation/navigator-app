import {
    NOTHING_ASKED,
    RATING_REMINDERS_KEY,
    SCORE_PAGE_KEYS,
    SURVEY_QUESTION_KEYS,
    addReminder,
    answersFor,
    getRatingState,
    isAsked,
    isWholeStars,
    notesPageShown,
    postRating,
    ratingSettingsFrom,
    ratingUrl,
    reminderAction,
    removeReminder,
    scoresPageShown,
    surveyQuestionsFrom,
} from '../src/utils/lva-rating';

const asked = (overrides = {}) => ({ ...NOTHING_ASKED, ...overrides });
const reminder = (overrides = {}) => ({ validationId: 'v-1', orderToken: 'token-1', driverId: 'driver_1', confirmButton: true, savedAt: 1000, ...overrides });
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const unreadable = (status) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
        throw new Error('not json');
    },
});

describe('the constants', () => {
    test('SURVEY_QUESTION_KEYS lists the six questions in the app spelling', () => {
        expect(SURVEY_QUESTION_KEYS).toEqual(['resultScore', 'confidenceScore', 'likenessScore', 'vibeCheckScore', 'subjectExists', 'notes']);
    });

    test('SCORE_PAGE_KEYS is the first five', () => {
        expect(SCORE_PAGE_KEYS).toEqual(['resultScore', 'confidenceScore', 'likenessScore', 'vibeCheckScore', 'subjectExists']);
    });

    test('NOTHING_ASKED holds all six as disabled', () => {
        expect(Object.keys(NOTHING_ASKED)).toEqual(SURVEY_QUESTION_KEYS);
        expect(Object.values(NOTHING_ASKED).every((state) => state === 'disabled')).toBe(true);
    });

    test('RATING_REMINDERS_KEY is the storage key', () => {
        expect(RATING_REMINDERS_KEY).toBe('BEESURE_RATING_REMINDERS');
    });
});

describe('surveyQuestionsFrom', () => {
    test('a missing body, an empty body and an unknown state all read as nothing asked', () => {
        expect(surveyQuestionsFrom(null)).toEqual(NOTHING_ASKED);
        expect(surveyQuestionsFrom(undefined)).toEqual(NOTHING_ASKED);
        expect(surveyQuestionsFrom({})).toEqual(NOTHING_ASKED);
        expect(surveyQuestionsFrom({ surveyQuestions: { notes: 'on' } })).toEqual(NOTHING_ASKED);
    });

    test('a surveyQuestions that is not an object reads as nothing asked', () => {
        expect(surveyQuestionsFrom({ surveyQuestions: 'enabled' })).toEqual(NOTHING_ASKED);
        expect(surveyQuestionsFrom({ surveyQuestions: null })).toEqual(NOTHING_ASKED);
        expect(surveyQuestionsFrom({ surveyQuestions: ['enabled'] })).toEqual(NOTHING_ASKED);
    });

    test('keeps the three states and reads anything else as disabled', () => {
        const result = surveyQuestionsFrom({
            surveyQuestions: {
                resultScore: 'enabled',
                confidenceScore: 'hidden',
                likenessScore: 'disabled',
                vibeCheckScore: 'ENABLED',
                subjectExists: 7,
                notes: 'enabled',
                extra: 'enabled',
            },
        });
        expect(result).toEqual({ resultScore: 'enabled', confidenceScore: 'hidden', likenessScore: 'disabled', vibeCheckScore: 'disabled', subjectExists: 'disabled', notes: 'enabled' });
    });

    test('gives an object with exactly the six keys and a fresh one each time', () => {
        const first = surveyQuestionsFrom({ surveyQuestions: { notes: 'enabled', extra: 'enabled' } });
        expect(Object.keys(first)).toEqual(SURVEY_QUESTION_KEYS);
        first.notes = 'disabled';
        expect(surveyQuestionsFrom({ surveyQuestions: { notes: 'enabled' } }).notes).toBe('enabled');
        expect(NOTHING_ASKED.notes).toBe('disabled');
    });
});

describe('isAsked, scoresPageShown and notesPageShown', () => {
    test('isAsked is true only for enabled', () => {
        const questions = asked({ resultScore: 'enabled', confidenceScore: 'hidden', likenessScore: 'disabled' });
        expect(isAsked(questions, 'resultScore')).toBe(true);
        expect(isAsked(questions, 'confidenceScore')).toBe(false);
        expect(isAsked(questions, 'likenessScore')).toBe(false);
        expect(isAsked(questions, 'notes')).toBe(false);
        expect(isAsked(questions, 'unknown')).toBe(false);
        expect(isAsked(null, 'resultScore')).toBe(false);
    });

    test('scoresPageShown is true when any of the first five is enabled', () => {
        expect(scoresPageShown(NOTHING_ASKED)).toBe(false);
        expect(scoresPageShown(asked({ subjectExists: 'enabled' }))).toBe(true);
        expect(scoresPageShown(asked({ vibeCheckScore: 'enabled' }))).toBe(true);
        expect(scoresPageShown(asked({ resultScore: 'hidden' }))).toBe(false);
    });

    test('scoresPageShown is false when only notes is enabled', () => {
        expect(scoresPageShown(asked({ notes: 'enabled' }))).toBe(false);
    });

    test('notesPageShown is true only when notes is enabled', () => {
        expect(notesPageShown(NOTHING_ASKED)).toBe(false);
        expect(notesPageShown(asked({ notes: 'hidden' }))).toBe(false);
        expect(notesPageShown(asked({ notes: 'enabled' }))).toBe(true);
        expect(notesPageShown(asked({ resultScore: 'enabled' }))).toBe(false);
    });
});

describe('ratingSettingsFrom', () => {
    test('ratingRequired is true only for the boolean true', () => {
        expect(ratingSettingsFrom({ ratingRequired: true }).ratingRequired).toBe(true);
        expect(ratingSettingsFrom({ ratingRequired: false }).ratingRequired).toBe(false);
        expect(ratingSettingsFrom({ ratingRequired: 'true' }).ratingRequired).toBe(false);
        expect(ratingSettingsFrom({}).ratingRequired).toBe(false);
    });

    test('ratingConfirmButton is false only for the boolean false', () => {
        expect(ratingSettingsFrom({ ratingConfirmButton: false }).ratingConfirmButton).toBe(false);
        expect(ratingSettingsFrom({ ratingConfirmButton: true }).ratingConfirmButton).toBe(true);
        expect(ratingSettingsFrom({ ratingConfirmButton: 'false' }).ratingConfirmButton).toBe(true);
        expect(ratingSettingsFrom({}).ratingConfirmButton).toBe(true);
    });

    test('a missing body gives the defaults', () => {
        expect(ratingSettingsFrom(null)).toEqual({ ratingRequired: false, ratingConfirmButton: true });
        expect(ratingSettingsFrom(undefined)).toEqual({ ratingRequired: false, ratingConfirmButton: true });
    });
});

describe('answersFor', () => {
    const values = { resultScore: 80, confidenceScore: 70, likenessScore: 60, vibeCheckScore: 50, subjectExists: true, notes: 'Friendly.' };

    test('with nothing asked it returns an empty object', () => {
        expect(answersFor(NOTHING_ASKED, values)).toEqual({});
    });

    test('a hidden question is not sent', () => {
        expect(answersFor(asked({ resultScore: 'hidden', notes: 'hidden' }), values)).toEqual({});
    });

    test('holds only the asked questions, with notes sent as reportDetails', () => {
        expect(answersFor(asked({ resultScore: 'enabled', likenessScore: 'enabled', notes: 'enabled' }), values)).toEqual({ resultScore: 80, likenessScore: 60, reportDetails: 'Friendly.' });
    });

    test('with everything asked it uses the submit body names', () => {
        const questions = surveyQuestionsFrom({
            surveyQuestions: { resultScore: 'enabled', confidenceScore: 'enabled', likenessScore: 'enabled', vibeCheckScore: 'enabled', subjectExists: 'enabled', notes: 'enabled' },
        });
        expect(answersFor(questions, values)).toEqual({ resultScore: 80, confidenceScore: 70, likenessScore: 60, vibeCheckScore: 50, subjectExists: true, reportDetails: 'Friendly.' });
    });

    test('subjectExists asked and false keeps false', () => {
        const result = answersFor(asked({ subjectExists: 'enabled' }), { ...values, subjectExists: false });
        expect(result).toEqual({ subjectExists: false });
        expect(result.subjectExists).toBe(false);
    });

    test('a value of null is kept and an undefined value is left out', () => {
        const result = answersFor(asked({ resultScore: 'enabled', confidenceScore: 'enabled' }), { resultScore: null });
        expect(result).toEqual({ resultScore: null });
        expect('confidenceScore' in result).toBe(false);
    });

    test('missing values give an empty object', () => {
        expect(answersFor(asked({ resultScore: 'enabled' }), undefined)).toEqual({});
    });
});

describe('ratingUrl', () => {
    test('adds /rating after any trailing slashes', () => {
        expect(ratingUrl('https://x.lambda-url.us-east-1.on.aws/')).toBe('https://x.lambda-url.us-east-1.on.aws/rating');
        expect(ratingUrl('https://x.lambda-url.us-east-1.on.aws')).toBe('https://x.lambda-url.us-east-1.on.aws/rating');
        expect(ratingUrl('https://x.test//')).toBe('https://x.test/rating');
    });
});

describe('isWholeStars', () => {
    test('is true for the integers 1 to 5', () => {
        [1, 2, 3, 4, 5].forEach((value) => expect(isWholeStars(value)).toBe(true));
    });

    test('is false for everything else', () => {
        [0, 6, -1, 4.5, 0.5, NaN, Infinity, '4', null, undefined, true, {}].forEach((value) => expect(isWholeStars(value)).toBe(false));
    });
});

describe('addReminder and removeReminder', () => {
    test('addReminder returns a new array with the reminder added', () => {
        const list = [reminder({ validationId: 'v-1' })];
        const result = addReminder(list, reminder({ validationId: 'v-2' }));
        expect(result).toEqual([reminder({ validationId: 'v-1' }), reminder({ validationId: 'v-2' })]);
        expect(result).not.toBe(list);
        expect(list).toHaveLength(1);
    });

    test('addReminder replaces a reminder with the same validationId', () => {
        const list = [reminder({ validationId: 'v-1', savedAt: 1 }), reminder({ validationId: 'v-2', savedAt: 2 })];
        const result = addReminder(list, reminder({ validationId: 'v-1', savedAt: 99, confirmButton: false }));
        expect(result).toEqual([reminder({ validationId: 'v-1', savedAt: 99, confirmButton: false }), reminder({ validationId: 'v-2', savedAt: 2 })]);
        expect(list[0].savedAt).toBe(1);
    });

    test('addReminder treats a missing list as empty', () => {
        expect(addReminder(null, reminder())).toEqual([reminder()]);
        expect(addReminder(undefined, reminder())).toEqual([reminder()]);
    });

    test('removeReminder returns a new array without that validationId', () => {
        const list = [reminder({ validationId: 'v-1' }), reminder({ validationId: 'v-2' })];
        const result = removeReminder(list, 'v-1');
        expect(result).toEqual([reminder({ validationId: 'v-2' })]);
        expect(result).not.toBe(list);
        expect(list).toHaveLength(2);
    });

    test('removeReminder of an unknown id changes nothing and a missing list is empty', () => {
        const list = [reminder({ validationId: 'v-1' })];
        expect(removeReminder(list, 'v-9')).toEqual(list);
        expect(removeReminder(null, 'v-1')).toEqual([]);
    });
});

describe('reminderAction', () => {
    test('200 with owed true asks', () => {
        expect(reminderAction(200, { owed: true })).toBe('ask');
    });

    test('200 with owed false drops', () => {
        expect(reminderAction(200, { owed: false, rated: true })).toBe('drop');
        expect(reminderAction(200, { owed: false, rated: true, automated: true })).toBe('drop');
        expect(reminderAction(200, { owed: false, rated: false })).toBe('drop');
    });

    test('200 with no usable body drops', () => {
        expect(reminderAction(200, null)).toBe('drop');
        expect(reminderAction(200, {})).toBe('drop');
        expect(reminderAction(200, { owed: 'true' })).toBe('drop');
    });

    test('401 drops', () => {
        expect(reminderAction(401, {})).toBe('drop');
        expect(reminderAction(401, null)).toBe('drop');
    });

    test('anything else keeps, including no answer', () => {
        expect(reminderAction(500, {})).toBe('keep');
        expect(reminderAction(503, null)).toBe('keep');
        expect(reminderAction(404, { owed: true })).toBe('keep');
        expect(reminderAction(null, null)).toBe('keep');
        expect(reminderAction(undefined, undefined)).toBe('keep');
    });
});

describe('postRating', () => {
    const CLIENT = { platform: 'android', appVersion: '1.0.0' };
    const call = (overrides = {}) =>
        postRating({ url: 'https://x.test/rating', orderToken: 'token-1', stars: 4, driverId: 'driver_1', confirmButton: true, entryPoint: 'wizard', client: CLIENT, ...overrides });

    beforeEach(() => {
        global.fetch = jest.fn();
    });

    test('sends a POST with the order token header and the body', async () => {
        global.fetch.mockResolvedValue(answer(200, { ok: true, alreadyRated: false }));
        await call();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        const [url, init] = global.fetch.mock.calls[0];
        expect(url).toBe('https://x.test/rating');
        expect(init.method).toBe('POST');
        expect(init.headers['X-BeeSure-Order-Token']).toBe('token-1');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(JSON.parse(init.body)).toEqual({ stars: 4, fleetbaseDriverId: 'driver_1', confirmButton: true, entryPoint: 'wizard', client: CLIENT });
    });

    test('resolves ok with alreadyRated false for a fresh rating', async () => {
        global.fetch.mockResolvedValue(answer(200, { ok: true, alreadyRated: false, automated: false, completed: false }));
        await expect(call()).resolves.toEqual({ ok: true, alreadyRated: false });
    });

    test('resolves ok with alreadyRated true when a rating already existed', async () => {
        global.fetch.mockResolvedValue(answer(200, { ok: true, alreadyRated: true, automated: true, completed: false }));
        await expect(call()).resolves.toEqual({ ok: true, alreadyRated: true });
    });

    test('a 200 whose body cannot be read is still ok', async () => {
        global.fetch.mockResolvedValue(unreadable(200));
        await expect(call()).resolves.toEqual({ ok: true, alreadyRated: false });
    });

    test('a failure gives the server error text when the body has one', async () => {
        global.fetch.mockResolvedValue(answer(409, { error: 'This order has no submitted photos yet, so there is nothing to rate.', code: 'photos_required' }));
        await expect(call()).resolves.toEqual({ ok: false, message: 'This order has no submitted photos yet, so there is nothing to rate.' });
    });

    test('a failure with no error text gives the HTTP message', async () => {
        global.fetch.mockResolvedValue(answer(500, {}));
        await expect(call()).resolves.toEqual({ ok: false, message: 'The rating could not be saved (HTTP 500). Try again.' });
        global.fetch.mockResolvedValue(unreadable(502));
        await expect(call()).resolves.toEqual({ ok: false, message: 'The rating could not be saved (HTTP 502). Try again.' });
    });

    test('a thrown fetch gives the connection message', async () => {
        global.fetch.mockRejectedValue(new Error('Network request failed'));
        await expect(call()).resolves.toEqual({ ok: false, message: 'The rating could not be saved. Check your connection and try again.' });
    });

    test('sends confirmButton false and the reopen entry point as given', async () => {
        global.fetch.mockResolvedValue(answer(200, { ok: true, alreadyRated: false }));
        await call({ confirmButton: false, entryPoint: 'reopen', stars: 1 });
        expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ stars: 1, fleetbaseDriverId: 'driver_1', confirmButton: false, entryPoint: 'reopen', client: CLIENT });
    });
});

describe('getRatingState', () => {
    beforeEach(() => {
        global.fetch = jest.fn();
    });

    test('sends a GET with the order token header and resolves the status and body', async () => {
        global.fetch.mockResolvedValue(answer(200, { owed: true, rated: false, automated: false }));
        const result = await getRatingState({ url: 'https://x.test/rating', orderToken: 'token-1' });
        const [url, init] = global.fetch.mock.calls[0];
        expect(url).toBe('https://x.test/rating');
        expect(init.method).toBe('GET');
        expect(init.headers['X-BeeSure-Order-Token']).toBe('token-1');
        expect(init.body).toBeUndefined();
        expect(result).toEqual({ status: 200, body: { owed: true, rated: false, automated: false } });
    });

    test('keeps the status of a refusal', async () => {
        global.fetch.mockResolvedValue(answer(401, { error: 'unauthorized' }));
        await expect(getRatingState({ url: 'https://x.test/rating', orderToken: 'token-1' })).resolves.toEqual({ status: 401, body: { error: 'unauthorized' } });
    });

    test('a body that cannot be read gives a null body and the status', async () => {
        global.fetch.mockResolvedValue(unreadable(500));
        await expect(getRatingState({ url: 'https://x.test/rating', orderToken: 'token-1' })).resolves.toEqual({ status: 500, body: null });
    });

    test('a thrown fetch gives a null status and a null body', async () => {
        global.fetch.mockRejectedValue(new Error('Network request failed'));
        await expect(getRatingState({ url: 'https://x.test/rating', orderToken: 'token-1' })).resolves.toEqual({ status: null, body: null });
    });
});
