import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import LvaRatingPrompt from '../src/components/LvaRatingPrompt';

jest.mock('react-native', () => {
    const mockReact = require('react');
    const host = (name) => (props) => mockReact.createElement(name, props, props.children);
    return { Pressable: host('Pressable') };
});

jest.mock('tamagui', () => {
    const mockReact = require('react');
    const host = (name) => (props) => mockReact.createElement(name, props, props.children);
    const Button = host('Button');
    Button.Text = host('ButtonText');
    Button.Icon = host('ButtonIcon');
    return { Button, Image: host('Image'), Spinner: host('Spinner'), Text: host('Text'), XStack: host('XStack'), YStack: host('YStack') };
});

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@fortawesome/react-native-fontawesome', () => ({ FontAwesomeIcon: () => null }));
jest.mock('@fortawesome/free-solid-svg-icons', () => ({ faStar: {} }));

global.IS_REACT_ACT_ENVIRONMENT = true;

let renderer;
let onRate;

const render = async ({ confirmButton = true, submitting = false } = {}) => {
    onRate = jest.fn();
    await act(async () => {
        renderer = TestRenderer.create(<LvaRatingPrompt confirmButton={confirmButton} submitting={submitting} onRate={onRate} />);
    });
};

const treeText = () => JSON.stringify(renderer.toJSON());
const stars = () => renderer.root.findAllByType('Pressable');
const star = (count) => stars().find((node) => node.props.accessibilityLabel === `Rate ${count} out of 5 stars`);
const submitButtons = () => renderer.root.findAllByType('Button');

const press = async (node) => {
    await act(async () => {
        node.props.onPress();
    });
};

describe('LvaRatingPrompt', () => {
    test('shows the title, the sentence and five stars', async () => {
        await render();
        expect(treeText()).toContain('Rate the customer');
        expect(treeText()).toContain('How was this customer to deal with?');
        expect(stars().map((node) => node.props.accessibilityLabel)).toEqual([1, 2, 3, 4, 5].map((count) => `Rate ${count} out of 5 stars`));
    });

    test('with the button a tap only picks', async () => {
        await render({ confirmButton: true });
        await press(star(4));
        expect(onRate).not.toHaveBeenCalled();
        expect(treeText()).toContain('Submit rating');
        expect(submitButtons()).toHaveLength(1);
        expect(submitButtons()[0].props.disabled).toBe(false);
        await press(submitButtons()[0]);
        expect(onRate).toHaveBeenCalledTimes(1);
        expect(onRate).toHaveBeenCalledWith(4);
    });

    test('Submit rating does nothing until a star is picked', async () => {
        await render({ confirmButton: true });
        expect(treeText()).toContain('Submit rating');
        expect(submitButtons()).toHaveLength(1);
        expect(submitButtons()[0].props.disabled).toBe(true);
        await press(submitButtons()[0]);
        expect(onRate).not.toHaveBeenCalled();
    });

    test('without the button a tap is the rating', async () => {
        await render({ confirmButton: false });
        expect(treeText()).not.toContain('Submit rating');
        expect(submitButtons()).toHaveLength(0);
        await press(star(2));
        expect(onRate).toHaveBeenCalledTimes(1);
        expect(onRate).toHaveBeenCalledWith(2);
    });

    test('while submitting nothing can be pressed', async () => {
        await render({ confirmButton: true, submitting: true });
        expect(stars()).toHaveLength(5);
        stars().forEach((node) => expect(node.props.disabled).toBe(true));
        expect(submitButtons()).toHaveLength(1);
        expect(submitButtons()[0].props.disabled).toBe(true);
        await press(star(3));
        await press(submitButtons()[0]);
        expect(onRate).not.toHaveBeenCalled();

        await render({ confirmButton: false, submitting: true });
        stars().forEach((node) => expect(node.props.disabled).toBe(true));
        await press(star(5));
        expect(onRate).not.toHaveBeenCalled();
    });

    test('there is no Skip and no Back', async () => {
        for (const confirmButton of [true, false]) {
            await render({ confirmButton });
            expect(treeText()).not.toMatch(/Skip/i);
            expect(treeText()).not.toMatch(/Back/i);
        }
    });
});
