// The rules of the LVA Survey switches and of the LVA's star rating, as plain JavaScript so Jest can check them without a device. They mirror HandshakeHandler's state answer and ValidationCompleteHandler's rating routes (Fleetbase/). Nothing here touches storage: lva-rating-store.ts does.

export const SURVEY_QUESTION_KEYS = ['resultScore', 'confidenceScore', 'likenessScore', 'vibeCheckScore', 'subjectExists', 'notes'];

// The questions on the Scores page; the sixth, notes, is the Notes page.
export const SCORE_PAGE_KEYS = SURVEY_QUESTION_KEYS.slice(0, 5);

// What the app asks when the server gave it no states (an older server, or an answer without the field).
export const NOTHING_ASKED = Object.freeze({
    resultScore: 'disabled',
    confidenceScore: 'disabled',
    likenessScore: 'disabled',
    vibeCheckScore: 'disabled',
    subjectExists: 'disabled',
    notes: 'disabled',
});

const SURVEY_STATES = ['enabled', 'hidden', 'disabled'];

// The six question states of a HandshakeHandler answer: a value that is not one of the three states, or a missing surveyQuestions, reads as disabled.
export const surveyQuestionsFrom = (body) => {
    const source = body && body.surveyQuestions && typeof body.surveyQuestions === 'object' && !Array.isArray(body.surveyQuestions) ? body.surveyQuestions : {};
    const questions = {};
    SURVEY_QUESTION_KEYS.forEach((key) => {
        questions[key] = SURVEY_STATES.includes(source[key]) ? source[key] : 'disabled';
    });
    return questions;
};

// Only an enabled question is asked: hidden and disabled questions are not shown.
export const isAsked = (questions, key) => Boolean(questions) && questions[key] === 'enabled';

export const scoresPageShown = (questions) => SCORE_PAGE_KEYS.some((key) => isAsked(questions, key));

export const notesPageShown = (questions) => isAsked(questions, 'notes');

// lva_rating_required is true only when the server says so; the Submit button is on unless the server says false (lva_rating_confirm_button).
export const ratingSettingsFrom = (body) => ({ ratingRequired: Boolean(body) && body.ratingRequired === true, ratingConfirmButton: !body || body.ratingConfirmButton !== false });

// The submit body's answer fields for the asked questions only, under the submit body's names (notes is reportDetails). A value that is undefined is left out.
export const answersFor = (questions, values) => {
    const answers = {};
    const source = values || {};
    SURVEY_QUESTION_KEYS.forEach((key) => {
        if (isAsked(questions, key) && source[key] !== undefined) {
            answers[key === 'notes' ? 'reportDetails' : key] = source[key];
        }
    });
    return answers;
};

// One slash between the ValidationCompleteHandler base and the rating path, whether or not the base ends with one.
export const ratingUrl = (validationCompleteUrl) => `${validationCompleteUrl.replace(/\/+$/, '')}/rating`;

export const isWholeStars = (value) => Number.isInteger(value) && value >= 1 && value <= 5;

export const RATING_REMINDERS_KEY = 'BEESURE_RATING_REMINDERS';

// A reminder is { validationId, orderToken, driverId, confirmButton, savedAt }. Both functions return a new array; addReminder replaces the reminder that has the same validationId, in its place.
export const addReminder = (list, reminder) => {
    const current = Array.isArray(list) ? list : [];
    return current.some((item) => item.validationId === reminder.validationId)
        ? current.map((item) => (item.validationId === reminder.validationId ? reminder : item))
        : [...current, reminder];
};

export const removeReminder = (list, validationId) => (Array.isArray(list) ? list : []).filter((item) => item.validationId !== validationId);

// What the reopen check does with one GET /rating answer: ask for the rating while it is owed, drop the reminder when it is not (rated already, or the token was refused), and keep it for anything else, including no answer, so a network error never loses a reminder.
export const reminderAction = (status, body) => {
    if (status === 200) {
        return body && body.owed === true ? 'ask' : 'drop';
    }
    return status === 401 ? 'drop' : 'keep';
};

// The parsed JSON body of a fetch answer, or null when it has none or cannot be read.
const readBody = async (response) => {
    try {
        return await response.json();
    } catch (error) {
        return null;
    }
};

// POST /rating. Resolves { ok: true, alreadyRated } or { ok: false, message }; it never throws.
export const postRating = async ({ url, orderToken, stars, driverId, confirmButton, entryPoint, client }) => {
    let response;
    try {
        response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-BeeSure-Order-Token': orderToken },
            body: JSON.stringify({ stars, fleetbaseDriverId: driverId, confirmButton, entryPoint, client }),
        });
    } catch (error) {
        return { ok: false, message: 'The rating could not be saved. Check your connection and try again.' };
    }
    const body = await readBody(response);
    if (response.ok) {
        return { ok: true, alreadyRated: Boolean(body) && body.alreadyRated === true };
    }
    const message = body && typeof body.error === 'string' && body.error.length > 0 ? body.error : `The rating could not be saved (HTTP ${response.status}). Try again.`;
    return { ok: false, message };
};

// GET /rating. Resolves { status, body }, with status null when fetch throws (no answer) and body null when the answer has no readable JSON.
export const getRatingState = async ({ url, orderToken }) => {
    try {
        const response = await fetch(url, { method: 'GET', headers: { 'X-BeeSure-Order-Token': orderToken } });
        return { status: response.status, body: await readBody(response) };
    } catch (error) {
        return { status: null, body: null };
    }
};
