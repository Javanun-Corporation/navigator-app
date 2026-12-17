import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Modal, Platform } from 'react-native';
import Config from 'react-native-config';
import DeviceInfo from 'react-native-device-info';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { YStack } from 'tamagui';
import LvaRatingPrompt from './LvaRatingPrompt';
import { getRatingState, isWholeStars, postRating, ratingUrl, reminderAction } from '../utils/lva-rating';
import { askingInWizard, dropReminder, readReminders, RatingReminder } from '../utils/lva-rating-store';
import { toast } from '../utils/toast';

const VALIDATION_COMPLETE_API_URL = Config.VALIDATION_COMPLETE_API_URL;

// A reminder younger than this was just saved by the wizard, which is about to show its own rating screen (its step 4) for it, so a check leaves it alone until the wizard has marked it with setAskingInWizard.
const FRESH_REMINDER_MS = 10 * 1000;

const isFresh = (reminder: RatingReminder, now: number) => {
    const age = now - reminder.savedAt;
    return typeof reminder.savedAt === 'number' && age >= 0 && age < FRESH_REMINDER_MS;
};

// The rating after reopening the app (LVA rating spec "After reopening", LR18). When the app opens or returns to the foreground it asks GET /rating for each stored reminder: an owed rating brings back the rating screen (entryPoint reopen), one after the other; a rating that is no longer owed, or a refused token, drops the reminder; no answer keeps it for the next check. The screen cannot be dismissed (LR8).
const PendingRatingGate = () => {
    const insets = useSafeAreaInsets();
    const [queue, setQueue] = useState<RatingReminder[]>([]);
    const [submitting, setSubmitting] = useState(false);
    const mounted = useRef(true);
    const checking = useRef(false);
    const asking = useRef(false);
    const ratingInFlight = useRef(false);

    useEffect(() => {
        asking.current = queue.length > 0;
    }, [queue]);

    // One check of every stored reminder that is not fresh. While the wizard's step 4 asks for a rating the gate starts no check and shows nothing, so the two rating screens never show at once; the reminders it skipped are asked at the next check after the wizard stops asking, and a skipped reminder is neither asked nor dropped. It never overlaps another check and never starts while the rating screen is showing.
    const check = useCallback(async () => {
        if (checking.current || asking.current || askingInWizard() !== null || !VALIDATION_COMPLETE_API_URL) {
            return;
        }
        const now = Date.now();
        const due = readReminders().filter((reminder) => !isFresh(reminder, now));
        if (due.length === 0) {
            return;
        }
        checking.current = true;
        const owed: RatingReminder[] = [];
        try {
            const url = ratingUrl(VALIDATION_COMPLETE_API_URL);
            for (const reminder of due) {
                const { status, body } = await getRatingState({ url, orderToken: reminder.orderToken });
                const action = reminderAction(status, body);
                if (action === 'ask') {
                    owed.push(reminder);
                } else if (action === 'drop') {
                    dropReminder(reminder.validationId);
                }
            }
        } catch (error) {
            console.warn('PendingRatingGate: the rating check failed:', error);
        } finally {
            checking.current = false;
        }
        // The wizard can mark an entry while the answers are on their way, so this checks the marker again: nothing is queued while the wizard asks, and the owed entries stay stored for the next check.
        if (mounted.current && owed.length > 0 && askingInWizard() === null) {
            asking.current = true;
            setQueue(owed);
        }
    }, []);

    useEffect(() => {
        mounted.current = true;
        check();
        const subscription = AppState.addEventListener('change', (state) => {
            if (state === 'active') {
                check();
            }
        });
        return () => {
            mounted.current = false;
            subscription.remove();
        };
    }, [check]);

    const current = queue[0];

    // A saved rating, or one the server already has (the sweep's automatic one), drops the reminder and moves on to the next owed rating; a failure shows its message and lets the LVA pick again.
    const handleRate = async (stars: number) => {
        if (!current || ratingInFlight.current || !isWholeStars(stars)) {
            return;
        }
        ratingInFlight.current = true;
        setSubmitting(true);
        const result = await postRating({
            url: ratingUrl(VALIDATION_COMPLETE_API_URL as string),
            orderToken: current.orderToken,
            stars,
            driverId: current.driverId,
            confirmButton: current.confirmButton !== false,
            entryPoint: 'reopen',
            client: { platform: Platform.OS, appVersion: DeviceInfo.getVersion() },
        });
        ratingInFlight.current = false;
        if (!mounted.current) {
            return;
        }
        setSubmitting(false);
        if (result.ok) {
            dropReminder(current.validationId);
            toast.success('Rating saved.');
            setQueue((items) => items.filter((item) => item.validationId !== current.validationId));
            return;
        }
        Alert.alert('Rating not saved', result.message);
    };

    if (!current) {
        return null;
    }

    return (
        <Modal visible={true} animationType='slide' onRequestClose={() => {}}>
            <YStack flex={1} bg='$background' pt={insets.top} pb={insets.bottom}>
                <LvaRatingPrompt key={current.validationId} confirmButton={current.confirmButton !== false} submitting={submitting} onRate={handleRate} />
            </YStack>
        </Modal>
    );
};

export default PendingRatingGate;
