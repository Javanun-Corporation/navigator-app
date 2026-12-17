import React, { useState } from 'react';
import { Pressable } from 'react-native';
import { Button, Spinner, Text, XStack, YStack } from 'tamagui';
import { FontAwesomeIcon } from '@fortawesome/react-native-fontawesome';
import { faStar } from '@fortawesome/free-solid-svg-icons';

export type LvaRatingPromptProps = {
    confirmButton: boolean;
    submitting: boolean;
    onRate: (stars: number) => void;
};

const MAX_STARS = 5;
const STAR_SIZE = 44;
// The colours of StarRatingScoreInput, so both star controls look the same.
const FILLED_COLOR = '#f5a623';
const EMPTY_COLOR = '#d1d5db';

// The LVA's required rating of the customer (LVA rating spec "The app"): five whole stars, and a Submit rating button when confirmButton is true, else a tap on a star is the rating. There is no Skip and no Back (LR8), and nothing mentions the automatic rating (LR23).
const LvaRatingPrompt = ({ confirmButton, submitting, onRate }: LvaRatingPromptProps) => {
    const [picked, setPicked] = useState<number | null>(null);

    const handleStarPress = (stars: number) => {
        if (submitting) {
            return;
        }
        setPicked(stars);
        if (!confirmButton) {
            onRate(stars);
        }
    };

    const handleSubmitPress = () => {
        if (submitting || picked === null) {
            return;
        }
        onRate(picked);
    };

    return (
        <YStack flex={1} ai='center' jc='center' px='$4' space='$5'>
            <YStack ai='center' space='$2'>
                <Text fontSize={22} fontWeight='700' color='$textPrimary' textAlign='center'>
                    Rate the customer
                </Text>
                <Text fontSize={15} color='$textSecondary' textAlign='center'>
                    How was this customer to deal with?
                </Text>
            </YStack>

            <XStack ai='center' jc='center' space='$3'>
                {Array.from({ length: MAX_STARS }, (_, i) => {
                    const starNumber = i + 1;
                    const filled = picked !== null && starNumber <= picked;
                    return (
                        <Pressable
                            key={starNumber}
                            onPress={() => handleStarPress(starNumber)}
                            disabled={submitting}
                            accessibilityRole='button'
                            accessibilityLabel={`Rate ${starNumber} out of 5 stars`}
                            accessibilityState={{ disabled: submitting, selected: filled }}
                            hitSlop={6}
                        >
                            <FontAwesomeIcon icon={faStar} size={STAR_SIZE} color={filled ? FILLED_COLOR : EMPTY_COLOR} />
                        </Pressable>
                    );
                })}
            </XStack>

            {confirmButton ? (
                <Button size='$5' alignSelf='stretch' bg='$success' onPress={handleSubmitPress} disabled={submitting || picked === null} opacity={picked === null ? 0.5 : 1}>
                    {submitting ? (
                        <Spinner color='white' />
                    ) : (
                        <Button.Text color='white' fontWeight='700'>
                            Submit rating
                        </Button.Text>
                    )}
                </Button>
            ) : (
                submitting && <Spinner size='large' color='$textPrimary' />
            )}
        </YStack>
    );
};

export default LvaRatingPrompt;
