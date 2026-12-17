//validationwizardscreen.tsx
import { Order } from '@fleetbase/sdk';
import { useNavigation } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, Platform, ScrollView, TextInput } from 'react-native';
import DeviceInfo from 'react-native-device-info';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Spinner, Text, XStack, YStack, useTheme } from 'tamagui';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faCheck, faChevronLeft, faChevronRight, faClipboardCheck, faNoteSticky, faXmark } from '@fortawesome/free-solid-svg-icons';
import AutomatedCaptureFlow, { CaptureAttempts, CapturedPhotoSet } from '../components/AutomatedCaptureFlow';
import LvaHandshakeStep, { WizardSettings } from '../components/LvaHandshakeStep';
import LvaRatingPrompt from '../components/LvaRatingPrompt';
import ScoreInfoButton from '../components/ScoreInfoButton';
import ScoreWidgetDevToggle from '../components/ScoreWidgetDevToggle';
import { ScoreInputWidget } from '../components/score-inputs';
import { DEFAULT_SCORE_WIDGET_TYPE, SCORE_WIDGET_TYPE_STORAGE_KEY } from '../components/score-inputs/scoreNormalization';
import { useAuth } from '../contexts/AuthContext';
import { useTempStore } from '../contexts/TempStoreContext';
import useFleetbase from '../hooks/use-fleetbase';
import useStorage from '../hooks/use-storage';
import { readOrderToken, serverErrorMessage, validationIdFromOrderToken } from '../utils/beesure-handshake';
import { answersFor, isAsked, isWholeStars, NOTHING_ASKED, notesPageShown, postRating, ratingUrl, scoresPageShown } from '../utils/lva-rating';
import { askingInWizard, dropReminder, saveReminder, setAskingInWizard } from '../utils/lva-rating-store';
import { DEFAULT_PHOTO_MAX_ATTEMPTS } from '../utils/photo-capture';
import { createTryUploader, photoTryUrl, PhotoTry, TryRole, TryUploader } from '../utils/photo-tries';
import { toast } from '../utils/toast';

import Config from 'react-native-config';

const PRESIGN_API_URL = Config.PRESIGN_API_URL;
const VALIDATION_COMPLETE_API_URL = Config.VALIDATION_COMPLETE_API_URL;

const SCORE_LABELS = {
    resultScore: 'Result Score',
    confidenceScore: 'Confidence Score',
    likenessScore: 'Likeness Score',
    vibeCheckScore: 'Vibe Check Score',
};

const SCORE_DESCRIPTIONS = {
    resultScore: 'Overall outcome of this validation - how closely what you observed matches what was expected for this order.',
    confidenceScore: 'How confident you are in your assessment, based on photo clarity, lighting, and how clearly you could verify the subject.',
    likenessScore: 'How closely the subject in your photos matches the reference photo or description on file for this order.',
    vibeCheckScore: "A general gut-check of the situation - does anything about this delivery or validation feel off or inconsistent?",
};

const ValidationWizardScreen = ({ route }) => {
    const { activity, order: orderData } = route.params;
    const { adapter } = useFleetbase();
    const navigation = useNavigation();
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const { driver } = useAuth();
    const [scoreWidgetType] = useStorage(SCORE_WIDGET_TYPE_STORAGE_KEY, DEFAULT_SCORE_WIDGET_TYPE);

    const order = new Order(orderData, adapter);
    const { store, setValue } = useTempStore();

    // Safely default to empty values if they don't exist in the store yet
    const photos = store.validationPhotos || [];
    const notes = store.validationNotes || '';
    const resultScore = store.resultScore ?? null;
    const confidenceScore = store.confidenceScore ?? null;
    const likenessScore = store.likenessScore ?? null;
    const vibeCheckScore = store.vibeCheckScore ?? null;
    const subjectExists = store.subjectExists ?? true;

    // Wizard States
    const [step, setStep] = useState(0); // 0 = BeeSure handshake, 1 = Photos, 2 = Scores, 3 = Notes, 4 = Rating
    const [isSubmitting, setIsSubmitting] = useState(false); // Used for final submission
    const [isRating, setIsRating] = useState(false); // True while step 4's rating is being saved
    // True once the photos are in and no Survey page follows them: the screen then shows the sending state, or Try again after a failed send, instead of the capture flow.
    const [sendingWithNoPage, setSendingWithNoPage] = useState(false);

    // The limit from step 0 and the tries this visit has used. The counters live here, not in the capture flow, so the remount from step 2's Back does not reset them.
    const [photoMaxAttempts, setPhotoMaxAttempts] = useState(DEFAULT_PHOTO_MAX_ATTEMPTS);
    const [wizardSettings, setWizardSettings] = useState<WizardSettings | null>(null);
    // The Survey question states from step 0; before step 0 answers, nothing is asked.
    const questions = wizardSettings?.surveyQuestions ?? NOTHING_ASKED;
    const shownPages = [
        { key: 2, label: 'Scores', shown: scoresPageShown(questions) },
        { key: 3, label: 'Notes', shown: notesPageShown(questions) },
    ].filter((page) => page.shown);
    const captureAttempts = useRef<CaptureAttempts>({ face: 0, frontFailures: 0, backFailures: 0, tries: { lva_face: 0, lva_id: 0, lva_id_back: 0 } });

    // Step 4's rating: whether it shows the Submit rating button (lva_rating_confirm_button), the entry it rates, kept here before the temp store is cleared, and whether it was just saved, so leaving the screen is allowed again.
    const ratingConfirmButton = wizardSettings?.ratingConfirmButton !== false;
    const ratingTarget = useRef<{ validationId: string; orderToken: string; driverId: string } | null>(null);
    const ratingSaved = useRef(false);
    const ratingInFlight = useRef(false);

    // The uploader for this visit, made on first use because it needs the order token, and dropped with the visit's other state.
    const tryUploader = useRef<TryUploader | null>(null);
    const uploaderFor = (orderToken: string) => (tryUploader.current ??= createTryUploader({ presignUrl: PRESIGN_API_URL as string, tryUrl: photoTryUrl(VALIDATION_COMPLETE_API_URL as string), orderToken, driverId: driver?.id ?? '' }));

    // Sends each photo try to the server in the background as it is taken. A missing token or driver is not reported here, because the submit stops with its own message.
    // Reporting a try must never throw into the capture flow (PT4), and the final photos are still uploaded at Complete & Finish Order.
    const handleTry = (photoTry: PhotoTry) => {
        try {
            const orderToken = readOrderToken(order);
            if (orderToken && driver?.id) {
                uploaderFor(orderToken).add(photoTry);
            }
        } catch (error) {
            console.warn('ValidationWizardScreen: could not start a photo try upload:', error);
        }
    };

    // Clear tempstore if the user navigates to a different order
    useEffect(() => {
        if (store.validationOrderId !== orderData.id) {
            captureAttempts.current = { face: 0, frontFailures: 0, backFailures: 0, tries: { lva_face: 0, lva_id: 0, lva_id_back: 0 } };
            tryUploader.current = null;
            setValue('validationPhotos', []);
            setValue('validationPhotoChecks', null);
            setValue('validationPhotoTryNos', null);
            setValue('validationNotes', '');
            setValue('resultScore', null);
            setValue('confidenceScore', null);
            setValue('likenessScore', null);
            setValue('vibeCheckScore', null);
            setValue('subjectExists', true);
            setValue('validationOrderId', orderData.id);
        }
    }, [orderData.id]);

    // The rating is required (LR8): while step 4 shows, leaving the screen and the phone's back button do nothing until the rating is saved.
    // While step 4 shows, its validation id is marked as asked here, so PendingRatingGate asks for no owed rating while it shows; leaving step 4 or the screen clears the mark if it is still this entry's.
    useEffect(() => {
        if (step !== 4) {
            return undefined;
        }
        const askingFor = ratingTarget.current?.validationId || null;
        if (askingFor) {
            setAskingInWizard(askingFor);
        }
        const removeBeforeRemove = navigation.addListener('beforeRemove', (e) => {
            if (!ratingSaved.current) {
                e.preventDefault();
            }
        });
        const backPress = BackHandler.addEventListener('hardwareBackPress', () => true);
        return () => {
            if (askingFor && askingInWizard() === askingFor) {
                setAskingInWizard(null);
            }
            removeBeforeRemove();
            backPress.remove();
        };
    }, [step, navigation]);

    // The page after the photos (1) or the Scores page (2): only a page that has something left to ask is shown, and after the last shown page the report is sent.
    const nextStepAfter = (current: 1 | 2): 2 | 3 | 'submit' => {
        if (current === 1 && scoresPageShown(questions)) {
            return 2;
        }
        return notesPageShown(questions) ? 3 : 'submit';
    };

    // Moves on from the photos or the Scores page. A capture hands over its photo set, because the store's new values reach this screen only on its next render.
    const goOnFrom = (current: 1 | 2, captured?: CapturedPhotoSet) => {
        const next = nextStepAfter(current);
        if (next !== 'submit') {
            setStep(next);
            return;
        }
        if (current === 1) {
            setSendingWithNoPage(true);
        }
        runValidationSubmission(captured);
    };

    // Called once the automated face + ID document capture sequence completes (after the user has had a chance to review/retake each photo). Advances to the first shown Survey page, or sends the report when none is shown.
    const handleCaptureFlowComplete = (captured: CapturedPhotoSet) => {
        const { facePhoto, documentFront, documentBack, checks, tryNos } = captured;
        setValue('validationPhotos', [facePhoto, documentFront, documentBack]);
        setValue('validationPhotoChecks', checks);
        setValue('validationPhotoTryNos', tryNos);
        toast.success('Face and ID photos captured.');
        goOnFrom(1, captured);
    };

    const handleScoreChange = (key, value) => {
        setValue(key, value);
    };

    // Atomic Submission: S3 Uploads -> Fleetbase Activity Completion. Without a captured set it sends the photos kept in the store (a Survey page's button, or Try again).
    const runValidationSubmission = async (captured?: CapturedPhotoSet) => {
        const submittedPhotos = captured ? [captured.facePhoto, captured.documentFront, captured.documentBack] : photos;
        const photoChecks = captured ? captured.checks : store.validationPhotoChecks;
        const photoTryNos = captured ? captured.tryNos : store.validationPhotoTryNos;
        setIsSubmitting(true);

        try {
            // The token is the order's credential for the presign, the submit, and HandshakeHandler, minted at dispatch and kept in meta.beesure_token.
            const orderToken = readOrderToken(order);

            if (!orderToken) {
                console.warn('Missing beesure_token. order.id:', order.id, 'meta keys:', Object.keys(order.meta || (order.attributes && order.attributes.meta) || {}));
                throw new Error('Critical Error: This order is missing its BeeSure order token.');
            }

            // Photos are always captured and stored in this fixed order: face, ID front, ID back.
            const roles = ['lva_face', 'lva_id', 'lva_id_back'];
            const authHeaders = {
                'Content-Type': 'application/json',
                'X-BeeSure-Order-Token': orderToken,
            };

            // 1. The photos are normally on the server already, uploaded in the background as each try was taken.
            // 2. Ask the uploader for each final photo's key, which uploads it here only when its earlier upload did not go through.
            const attachments = {};
            for (let i = 0; i < roles.length; i++) {
                const role = roles[i] as TryRole;

                if (!submittedPhotos[i]) {
                    throw new Error(`Missing photo or presigned URL for ${role}.`);
                }

                attachments[role] = await uploaderFor(orderToken).keyFor(role, submittedPhotos[i]);
            }

            // 3. Beesure Backend Call - save the validation report
            if (!driver || !driver.id) {
                throw new Error('Critical Error: Driver session lost. Please log out and log back in.');
            }

            const payload = {
                fleetbaseDriverId: driver.id,
                reportType: 'LVA Field Report',
                ...answersFor(questions, { resultScore: store.resultScore, confidenceScore: store.confidenceScore, likenessScore: store.likenessScore, vibeCheckScore: store.vibeCheckScore, subjectExists: store.subjectExists, notes }),
                attachments,
                phoneChecks: photoChecks ? Object.fromEntries(Object.entries(photoChecks).map(([role, check]) => [role, { ...(check as object), tryNo: photoTryNos?.[role] }])) : undefined,
            };

            const reportRes = await fetch(VALIDATION_COMPLETE_API_URL, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify(payload),
            });

            if (!reportRes.ok) {
                const bodyText = await reportRes.text().catch(() => '');
                console.warn('Validation report request failed:', reportRes.status, bodyText);
                const serverMessage = serverErrorMessage(bodyText);
                if (serverMessage) throw new Error(serverMessage);
                throw new Error(`Failed to save the validation report to BeeSure (HTTP ${reportRes.status}).`);
            }

            // The answer says whether the LVA owes a rating; an unreadable answer owes none, so the screen leaves as before.
            const reportAnswer: any = await reportRes.json().catch(() => null);

            // 4. Close the Fleetbase activity with no report data and no proof, because BeeSure's handshake is the meeting's proof (HS11). It closes before the rating screen, so a closed app never leaves the order open (LR15).
            await order.updateActivity({ activity: { ...activity, status: 'completed', code: 'completed' } });

            toast.success('Validation Submitted Successfully!');

            // 5. When a rating is owed, keep the entry in a ref and a stored reminder before the temp store is cleared, so step 4 and a reopened app can rate it (LR18).
            const ratingOwed = reportAnswer?.ratingOwed === true;
            if (ratingOwed) {
                const validationId: string = (typeof reportAnswer.validation_id === 'string' && reportAnswer.validation_id) || validationIdFromOrderToken(orderToken) || '';
                ratingTarget.current = { validationId, orderToken, driverId: driver.id };
                ratingSaved.current = false;
                if (validationId) {
                    saveReminder({ validationId, orderToken, driverId: driver.id, confirmButton: ratingConfirmButton, savedAt: Date.now() });
                }
            }

            // Clear the temp store
            setValue('validationPhotos', []);
            tryUploader.current = null;
            setValue('validationPhotoChecks', null);
            setValue('validationPhotoTryNos', null);
            setValue('validationNotes', '');
            setValue('resultScore', null);
            setValue('confidenceScore', null);
            setValue('likenessScore', null);
            setValue('vibeCheckScore', null);
            setValue('subjectExists', true);
            setValue('validationOrderId', null);

            if (ratingOwed) {
                setStep(4);
            } else {
                navigation.goBack();
            }
        } catch (error) {
            console.error('Submission Flow Error:', error);
            Alert.alert('Submission Failed', error.message || 'An unexpected error occurred.');
        } finally {
            setIsSubmitting(false);
        }
    };

    // Step 4: saves the LVA's rating. A saved rating, or one the server already has (the sweep's automatic one), drops the reminder and leaves for the order; a failure shows its message and lets the LVA pick again.
    const handleRate = async (stars: number) => {
        const target = ratingTarget.current;
        if (!target || ratingInFlight.current || !isWholeStars(stars)) {
            return;
        }
        ratingInFlight.current = true;
        setIsRating(true);
        const result = await postRating({ url: ratingUrl(VALIDATION_COMPLETE_API_URL as string), orderToken: target.orderToken, stars, driverId: target.driverId, confirmButton: ratingConfirmButton, entryPoint: 'wizard', client: { platform: Platform.OS, appVersion: DeviceInfo.getVersion() } });
        ratingInFlight.current = false;
        if (result.ok) {
            dropReminder(target.validationId);
            setAskingInWizard(null);
            ratingSaved.current = true;
            toast.success('Rating saved.');
            navigation.goBack();
            return;
        }
        setIsRating(false);
        Alert.alert('Rating not saved', result.message);
    };

    return (
        <YStack flex={1} bg='$background' safeArea>
            {/* --- STEP 0: BEESURE HANDSHAKE --- */}
            {step === 0 && <LvaHandshakeStep orderToken={readOrderToken(order)} driverId={driver?.id ?? null} onDone={(settings) => { setPhotoMaxAttempts(settings.photoMaxAttempts); setWizardSettings(settings); setStep(1); }} onLeave={() => navigation.goBack()} />}

            {/* --- STEP 1: AUTOMATED FACE + ID CAPTURE --- */}
            {/* Full-bleed (no padding/heading) so the camera gets the entire screen - the step
                indicator and instructions are overlaid on top of the camera itself instead. */}
            {step === 1 && !sendingWithNoPage && (
                <YStack flex={1} bg='#000'>
                    <AutomatedCaptureFlow onComplete={handleCaptureFlowComplete} photoMaxAttempts={photoMaxAttempts} attempts={captureAttempts} onTry={handleTry} />

                    {/* DEV BYPASS: Remove before pushing to production */}
                    {__DEV__ && (
                        <Button
                            pos='absolute'
                            top={insets.top + 10}
                            right='$3'
                            zIndex={20}
                            size='$2'
                            bg='$warning'
                            onPress={() => goOnFrom(1)}
                        >
                            <Button.Text fontSize={11} fontWeight='700'>
                                [DEV] Skip
                            </Button.Text>
                        </Button>
                    )}
                </YStack>
            )}

            {/* --- STEP 1, NO SURVEY PAGE SHOWN: SENDING THE REPORT --- */}
            {/* A failed send stays here with Try again, which sends the stored photos; going back to step 1 would make the LVA retake all three photos against the attempt limit. */}
            {step === 1 && sendingWithNoPage && (
                <YStack flex={1} ai='center' jc='center' px='$4' space='$4'>
                    {isSubmitting ? (
                        <>
                            <Spinner size='large' color='$textPrimary' />
                            <Text fontSize={16} fontWeight='600' color='$textPrimary' textAlign='center'>
                                Sending your report…
                            </Text>
                        </>
                    ) : (
                        <Button size='$5' bg='$success' onPress={() => runValidationSubmission()}>
                            <Button.Text color='white' fontWeight='700'>
                                Try again
                            </Button.Text>
                        </Button>
                    )}
                </YStack>
            )}

            {/* --- STEPS 2-3: SCORES & NOTES --- */}
            {(step === 2 || step === 3) && (
                <ScrollView contentContainerStyle={{ flexGrow: 1, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
                    {/* Progress pills of the shown pages, hidden when fewer than two are shown */}
                    {shownPages.length > 1 && (
                        <XStack px='$4' pt='$4' pb='$1' space='$2'>
                            {shownPages.map(({ key, label }, index) => {
                                const isActive = step === key;
                                const isDone = step > key;
                                return (
                                    <XStack
                                        key={key}
                                        flex={1}
                                        ai='center'
                                        jc='center'
                                        space='$1.5'
                                        py='$2'
                                        borderRadius={999}
                                        bg={isActive ? '$info' : isDone ? '$success' : '$gray5'}
                                    >
                                        {isDone ? (
                                            <FontAwesomeIcon icon={faCheck} size={11} color='#fff' />
                                        ) : (
                                            <Text fontSize={11} fontWeight='700' color={isActive ? 'white' : '$textSecondary'}>
                                                {index + 1}
                                            </Text>
                                        )}
                                        <Text fontSize={12} fontWeight='700' color={isActive || isDone ? 'white' : '$textSecondary'}>
                                            {label}
                                        </Text>
                                    </XStack>
                                );
                            })}
                        </XStack>
                    )}

                    {step === 2 && (
                        <YStack px='$4' pt='$4' space='$4' flex={1}>
                            <XStack ai='center' jc='space-between' flexWrap='wrap' gap='$2'>
                                <XStack ai='center' space='$2'>
                                    <FontAwesomeIcon icon={faClipboardCheck} size={16} color={theme.textPrimary?.val} />
                                    <Text fontSize={20} fontWeight='700' color='$textPrimary'>
                                        Validation Scores
                                    </Text>
                                </XStack>
                                <ScoreWidgetDevToggle />
                            </XStack>
                            <Text fontSize={13} color='$textSecondary' mt={-8}>
                                Rate each category based on what you observed
                            </Text>

                            {['resultScore', 'confidenceScore', 'likenessScore', 'vibeCheckScore'].filter((scoreKey) => isAsked(questions, scoreKey)).map((scoreKey) => {
                                const values = {
                                    resultScore,
                                    confidenceScore,
                                    likenessScore,
                                    vibeCheckScore,
                                };

                                return (
                                    <YStack key={scoreKey} bg='$surface' borderWidth={1} borderColor='$borderColorWithShadow' borderRadius='$6' p='$4' space='$3'>
                                        <XStack ai='center' space='$2'>
                                            <Text fontSize={15} fontWeight='600' color='$textPrimary'>
                                                {SCORE_LABELS[scoreKey]}
                                            </Text>
                                            <ScoreInfoButton title={SCORE_LABELS[scoreKey]} description={SCORE_DESCRIPTIONS[scoreKey]} />
                                        </XStack>
                                        <ScoreInputWidget widgetType={scoreWidgetType} value={values[scoreKey]} onChange={(value) => handleScoreChange(scoreKey, value)} />
                                    </YStack>
                                );
                            })}

                            {isAsked(questions, 'subjectExists') && (
                                <YStack bg='$surface' borderWidth={1} borderColor='$borderColorWithShadow' borderRadius='$6' p='$4' space='$3'>
                                    <Text fontSize={15} fontWeight='600' color='$textPrimary'>
                                        Subject Exists?
                                    </Text>
                                    <XStack bg='$gray3' borderRadius={999} p='$1' space='$1'>
                                        <Button flex={1} size='$3' borderRadius={999} bg={subjectExists ? '$success' : 'transparent'} onPress={() => setValue('subjectExists', true)}>
                                            <Button.Icon>
                                                <FontAwesomeIcon icon={faCheck} size={12} color={subjectExists ? 'white' : theme.textSecondary?.val} />
                                            </Button.Icon>
                                            <Button.Text color={subjectExists ? 'white' : '$textSecondary'} fontWeight='700'>
                                                Yes
                                            </Button.Text>
                                        </Button>
                                        <Button flex={1} size='$3' borderRadius={999} bg={!subjectExists ? '$error' : 'transparent'} onPress={() => setValue('subjectExists', false)}>
                                            <Button.Icon>
                                                <FontAwesomeIcon icon={faXmark} size={12} color={!subjectExists ? 'white' : theme.textSecondary?.val} />
                                            </Button.Icon>
                                            <Button.Text color={!subjectExists ? 'white' : '$textSecondary'} fontWeight='700'>
                                                No
                                            </Button.Text>
                                        </Button>
                                    </XStack>
                                </YStack>
                            )}

                            <YStack flex={1} justifyContent='flex-end' pt='$4'>
                                <XStack space='$3'>
                                    <Button flex={1} size='$5' bg='$gray5' onPress={() => setStep(1)} disabled={isSubmitting}>
                                        <Button.Icon>
                                            <FontAwesomeIcon icon={faChevronLeft} size={13} color={theme.textPrimary?.val} />
                                        </Button.Icon>
                                        <Button.Text color='$textPrimary' fontWeight='600'>
                                            Back
                                        </Button.Text>
                                    </Button>
                                    {notesPageShown(questions) ? (
                                        <Button flex={2} size='$5' bg='$success' onPress={() => goOnFrom(2)}>
                                            <Button.Text color='white' fontWeight='700'>
                                                Continue to Notes
                                            </Button.Text>
                                            <Button.Icon>
                                                <FontAwesomeIcon icon={faChevronRight} size={13} color='white' />
                                            </Button.Icon>
                                        </Button>
                                    ) : (
                                        <Button flex={2} size='$5' bg='$success' onPress={() => goOnFrom(2)} disabled={isSubmitting}>
                                            {isSubmitting ? (
                                                <Spinner color='white' />
                                            ) : (
                                                <XStack ai='center' space='$2'>
                                                    <FontAwesomeIcon icon={faCheck} size={14} color='white' />
                                                    <Text color='white' fontWeight='700' fontSize={16}>
                                                        Complete & Finish Order
                                                    </Text>
                                                </XStack>
                                            )}
                                        </Button>
                                    )}
                                </XStack>
                            </YStack>
                        </YStack>
                    )}

                    {step === 3 && (
                        <YStack px='$4' pt='$4' space='$4' flex={1}>
                            <XStack ai='center' space='$2'>
                                <FontAwesomeIcon icon={faNoteSticky} size={16} color={theme.textPrimary?.val} />
                                <Text fontSize={20} fontWeight='700' color='$textPrimary'>
                                    Final Notes
                                </Text>
                            </XStack>
                            <Text fontSize={13} color='$textSecondary' mt={-8}>
                                Optional - add any additional context for this validation
                            </Text>

                            <YStack bg='$surface' borderWidth={1} borderColor='$borderColorWithShadow' borderRadius='$6' p='$1' space='$1'>
                                <TextInput
                                    style={{
                                        height: 160,
                                        padding: 12,
                                        textAlignVertical: 'top',
                                        color: theme.textPrimary?.val || 'black',
                                        fontSize: 15,
                                    }}
                                    multiline
                                    placeholder='Enter notes here...'
                                    placeholderTextColor={theme.textSecondary?.val || '#999'}
                                    value={notes}
                                    onChangeText={(text) => setValue('validationNotes', text)}
                                />
                            </YStack>

                            <YStack flex={1} justifyContent='flex-end' space='$3' pt='$4'>
                                <Button size='$5' bg='$success' onPress={() => runValidationSubmission()} disabled={isSubmitting}>
                                    {isSubmitting ? (
                                        <Spinner color='white' />
                                    ) : (
                                        <XStack ai='center' space='$2'>
                                            <FontAwesomeIcon icon={faCheck} size={14} color='white' />
                                            <Text color='white' fontWeight='700' fontSize={16}>
                                                Complete & Finish Order
                                            </Text>
                                        </XStack>
                                    )}
                                </Button>
                                {/* Back goes to the Scores page when it is shown, else to the photos, as the Scores page's own Back does */}
                                <Button size='$5' bg='$gray5' onPress={() => setStep(scoresPageShown(questions) ? 2 : 1)} disabled={isSubmitting}>
                                    <Button.Icon>
                                        <FontAwesomeIcon icon={faChevronLeft} size={13} color={theme.textPrimary?.val} />
                                    </Button.Icon>
                                    <Button.Text color='$textPrimary' fontWeight='600'>
                                        {scoresPageShown(questions) ? 'Back to Scores' : 'Back'}
                                    </Button.Text>
                                </Button>
                            </YStack>
                        </YStack>
                    )}
                </ScrollView>
            )}

            {/* --- STEP 4: THE LVA'S RATING OF THE CUSTOMER --- */}
            {/* Required (LR8): no Skip and no Back, and leaving the screen is blocked until the rating is saved. */}
            {step === 4 && <LvaRatingPrompt confirmButton={ratingConfirmButton} submitting={isRating} onRate={handleRate} />}
        </YStack>
    );
};

export default ValidationWizardScreen;
