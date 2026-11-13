import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Alert, AppState } from 'react-native';
import { getRatingState, postRating } from '../src/utils/lva-rating';
import { dropReminder, readReminders, setAskingInWizard } from '../src/utils/lva-rating-store';
import { toast } from '../src/utils/toast';
import PendingRatingGate from '../src/components/PendingRatingGate';

jest.mock('react-native', () => {
    const mockReact = require('react');
    const host = (name) => (props) => mockReact.createElement(name, props, props.children);
    return {
        Alert: { alert: jest.fn() },
        AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
        Modal: host('Modal'),
        Platform: { OS: 'android' },
    };
});

jest.mock('tamagui', () => {
    const mockReact = require('react');
    const host = (name) => (props) => mockReact.createElement(name, props, props.children);
    return { YStack: host('YStack') };
});

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-config', () => ({ VALIDATION_COMPLETE_API_URL: 'https://complete.example/' }));
jest.mock('react-native-device-info', () => ({ getVersion: () => '9.9.9' }));
jest.mock('../src/utils/toast', () => ({ toast: { success: jest.fn() } }));

jest.mock('../src/components/LvaRatingPrompt', () => {
    const mockReact = require('react');
    const LvaRatingPrompt = (props) => mockReact.createElement('LvaRatingPrompt', props);
    return { __esModule: true, default: LvaRatingPrompt };
});

jest.mock('../src/utils/lva-rating', () => ({
    ...jest.requireActual('../src/utils/lva-rating'),
    getRatingState: jest.fn(),
    postRating: jest.fn(),
    ratingUrl: jest.fn((url) => `${url}rating`),
}));

// The store's storage is mocked, while its in-memory wizard marker is the real one, so these tests drive setAskingInWizard and askingInWizard as the wizard and the gate use them.
jest.mock('../src/hooks/use-storage', () => ({ get: jest.fn(), set: jest.fn() }));
jest.mock('../src/utils/lva-rating-store', () => {
    const actual = jest.requireActual('../src/utils/lva-rating-store');
    return { readReminders: jest.fn(), dropReminder: jest.fn(), askingInWizard: actual.askingInWizard, setAskingInWizard: actual.setAskingInWizard };
});

global.IS_REACT_ACT_ENVIRONMENT = true;

const RATING_URL = 'https://complete.example/rating';
const OLD = 60 * 1000;

const reminder = (validationId, overrides = {}) => ({
    validationId,
    orderToken: `token_${validationId}`,
    driverId: 'driver_abc',
    confirmButton: true,
    savedAt: Date.now() - OLD,
    ...overrides,
});

let renderer;

const flush = async () => {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
};

const render = async () => {
    await act(async () => {
        renderer = TestRenderer.create(<PendingRatingGate />);
    });
    await flush();
};

const modals = () => renderer.root.findAllByType('Modal');
const prompts = () => renderer.root.findAllByType('LvaRatingPrompt');
const appStateHandler = () => AppState.addEventListener.mock.calls[AppState.addEventListener.mock.calls.length - 1][1];

const rate = async (stars) => {
    await act(async () => {
        prompts()[0].props.onRate(stars);
    });
    await flush();
};

beforeEach(() => {
    jest.clearAllMocks();
    readReminders.mockReturnValue([]);
    setAskingInWizard(null);
    getRatingState.mockResolvedValue({ status: null, body: null });
    postRating.mockResolvedValue({ ok: true, alreadyRated: false });
});

afterEach(() => {
    if (renderer) {
        act(() => {
            renderer.unmount();
        });
        renderer = null;
    }
});

describe('PendingRatingGate', () => {
    test('with no reminder it renders nothing and asks nothing', async () => {
        await render();
        expect(renderer.toJSON()).toBeNull();
        expect(getRatingState).not.toHaveBeenCalled();
    });

    test('an owed rating shows the prompt', async () => {
        readReminders.mockReturnValue([reminder('val_1', { confirmButton: false })]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        await render();
        expect(getRatingState).toHaveBeenCalledWith({ url: RATING_URL, orderToken: 'token_val_1' });
        expect(modals()).toHaveLength(1);
        expect(modals()[0].props.visible).toBe(true);
        expect(modals()[0].findAllByType('LvaRatingPrompt')).toHaveLength(1);
        expect(prompts()[0].props.confirmButton).toBe(false);
        expect(prompts()[0].props.submitting).toBe(false);
    });

    test('a rating that is no longer owed drops the reminder and shows nothing', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: false, rated: true, automated: true } });
        await render();
        expect(dropReminder).toHaveBeenCalledWith('val_1');
        expect(modals()).toHaveLength(0);
    });

    test('a refused token drops the reminder', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        getRatingState.mockResolvedValue({ status: 401, body: { error: 'Unauthorized' } });
        await render();
        expect(dropReminder).toHaveBeenCalledWith('val_1');
        expect(modals()).toHaveLength(0);
    });

    test('no answer keeps the reminder and shows nothing', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        getRatingState.mockResolvedValue({ status: null, body: null });
        await render();
        expect(getRatingState).toHaveBeenCalledTimes(1);
        expect(dropReminder).not.toHaveBeenCalled();
        expect(modals()).toHaveLength(0);
    });

    test('rating from the prompt posts with entryPoint reopen, drops the reminder and closes', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        await render();
        await rate(4);
        expect(postRating).toHaveBeenCalledTimes(1);
        expect(postRating).toHaveBeenCalledWith({
            url: RATING_URL,
            orderToken: 'token_val_1',
            stars: 4,
            driverId: 'driver_abc',
            confirmButton: true,
            entryPoint: 'reopen',
            client: { platform: 'android', appVersion: '9.9.9' },
        });
        expect(dropReminder).toHaveBeenCalledWith('val_1');
        expect(toast.success).toHaveBeenCalledWith('Rating saved.');
        expect(modals()).toHaveLength(0);
    });

    test('a failed rating keeps the prompt and the reminder', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        postRating.mockResolvedValue({ ok: false, message: 'The rating could not be saved. Check your connection and try again.' });
        await render();
        await rate(3);
        expect(Alert.alert).toHaveBeenCalledWith('Rating not saved', 'The rating could not be saved. Check your connection and try again.');
        expect(dropReminder).not.toHaveBeenCalled();
        expect(modals()).toHaveLength(1);
        expect(prompts()[0].props.submitting).toBe(false);
    });

    test('two reminders are asked one after the other', async () => {
        readReminders.mockReturnValue([reminder('val_1'), reminder('val_2', { confirmButton: false })]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        await render();
        expect(getRatingState).toHaveBeenCalledTimes(2);
        expect(prompts()).toHaveLength(1);
        expect(prompts()[0].props.confirmButton).toBe(true);
        await rate(5);
        expect(postRating).toHaveBeenLastCalledWith(expect.objectContaining({ orderToken: 'token_val_1', stars: 5 }));
        expect(dropReminder).toHaveBeenLastCalledWith('val_1');
        expect(modals()).toHaveLength(1);
        expect(prompts()).toHaveLength(1);
        expect(prompts()[0].props.confirmButton).toBe(false);
        await rate(2);
        expect(postRating).toHaveBeenLastCalledWith(expect.objectContaining({ orderToken: 'token_val_2', stars: 2 }));
        expect(dropReminder).toHaveBeenLastCalledWith('val_2');
        expect(modals()).toHaveLength(0);
    });

    test('coming back to the foreground checks again', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        await render();
        expect(AppState.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
        expect(getRatingState).toHaveBeenCalledTimes(1);
        await act(async () => {
            appStateHandler()('background');
        });
        await flush();
        expect(getRatingState).toHaveBeenCalledTimes(1);
        await act(async () => {
            appStateHandler()('active');
        });
        await flush();
        expect(getRatingState).toHaveBeenCalledTimes(2);
    });

    test("a check never starts while the wizard's own rating screen is saving", async () => {
        readReminders.mockReturnValue([reminder('val_new', { savedAt: Date.now() - 1000 }), reminder('val_old')]);
        getRatingState.mockResolvedValue({ status: null, body: null });
        await render();
        expect(getRatingState).toHaveBeenCalledTimes(1);
        expect(getRatingState).toHaveBeenCalledWith({ url: RATING_URL, orderToken: 'token_val_old' });
        expect(modals()).toHaveLength(0);
    });

    test('no reminder is asked while the wizard asks for another', async () => {
        readReminders.mockReturnValue([reminder('val_1'), reminder('val_2')]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        for (const marked of ['val_3', 'val_1']) {
            setAskingInWizard(marked);
            await render();
            await act(async () => {
                appStateHandler()('active');
            });
            await flush();
            expect(getRatingState).not.toHaveBeenCalled();
            expect(modals()).toHaveLength(0);
            expect(dropReminder).not.toHaveBeenCalled();
            act(() => {
                renderer.unmount();
            });
            renderer = null;
        }
    });

    test('a check that started before the wizard marked its entry does not show it', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        let answer;
        getRatingState.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
        await render();
        expect(getRatingState).toHaveBeenCalledTimes(1);
        setAskingInWizard('val_1');
        await act(async () => {
            answer({ status: 200, body: { owed: true } });
        });
        await flush();
        expect(modals()).toHaveLength(0);
        expect(dropReminder).not.toHaveBeenCalled();
    });

    test('a check that started before the wizard marked another entry shows nothing either', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        let answer;
        getRatingState.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
        await render();
        setAskingInWizard('val_9');
        await act(async () => {
            answer({ status: 200, body: { owed: true } });
        });
        await flush();
        expect(modals()).toHaveLength(0);
        setAskingInWizard(null);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        await act(async () => {
            appStateHandler()('active');
        });
        await flush();
        expect(modals()).toHaveLength(1);
    });

    test('a reminder is asked again once the wizard stops asking for it', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        setAskingInWizard('val_1');
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        await render();
        expect(getRatingState).not.toHaveBeenCalled();
        expect(modals()).toHaveLength(0);
        setAskingInWizard(null);
        await act(async () => {
            appStateHandler()('active');
        });
        await flush();
        expect(getRatingState).toHaveBeenCalledWith({ url: RATING_URL, orderToken: 'token_val_1' });
        expect(modals()).toHaveLength(1);
        expect(prompts()).toHaveLength(1);
        expect(dropReminder).not.toHaveBeenCalled();
    });

    test('the modal cannot be dismissed', async () => {
        readReminders.mockReturnValue([reminder('val_1')]);
        getRatingState.mockResolvedValue({ status: 200, body: { owed: true } });
        await render();
        expect(typeof modals()[0].props.onRequestClose).toBe('function');
        await act(async () => {
            modals()[0].props.onRequestClose();
        });
        await flush();
        expect(modals()).toHaveLength(1);
        expect(modals()[0].props.visible).toBe(true);
        expect(postRating).not.toHaveBeenCalled();
        expect(dropReminder).not.toHaveBeenCalled();
    });
});
