import { get, set } from '../hooks/use-storage';
import { addReminder, RATING_REMINDERS_KEY, removeReminder } from './lva-rating';

// The stored reminders of owed ratings (LVA rating spec "After reopening"). This is the only file that touches storage for them, so lva-rating.js stays free of it.
export type RatingReminder = { validationId: string; orderToken: string; driverId: string; confirmButton: boolean; savedAt: number };

// The stored list, or an empty one when nothing is stored or it cannot be read.
export const readReminders = (): RatingReminder[] => {
    try {
        const stored = get(RATING_REMINDERS_KEY);
        return Array.isArray(stored) ? stored : [];
    } catch (error) {
        console.warn('lva-rating-store: could not read the rating reminders:', error);
        return [];
    }
};

// Adds the reminder, or replaces the one with the same validationId. A failed write is logged and never thrown, because the sweep's automatic rating covers a lost reminder.
export const saveReminder = (reminder: RatingReminder): void => {
    try {
        set(RATING_REMINDERS_KEY, addReminder(readReminders(), reminder));
    } catch (error) {
        console.warn('lva-rating-store: could not save a rating reminder:', error);
    }
};

// Removes the reminder of this validation. A failed write is logged and never thrown.
export const dropReminder = (validationId: string): void => {
    try {
        set(RATING_REMINDERS_KEY, removeReminder(readReminders(), validationId));
    } catch (error) {
        console.warn('lva-rating-store: could not drop a rating reminder:', error);
    }
};

// The validation the wizard's own rating screen (its step 4) is asking for, kept in memory only; while it is set PendingRatingGate asks for no owed rating at all, so its screen never shows over the wizard's.
let wizardAskingFor: string | null = null;

// Called by the wizard with the validation id when its step 4 shows, and with null when the rating is saved or the screen leaves step 4.
export const setAskingInWizard = (validationId: string | null): void => {
    wizardAskingFor = validationId;
};

// The validation id the wizard is asking for now, or null when it is asking for none.
export const askingInWizard = (): string | null => wizardAskingFor;
