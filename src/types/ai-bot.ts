export enum BotLogicType {
    OVER_UNDER_NO_ANALYSIS = 'OVER_UNDER_NO_ANALYSIS',
    OVER_UNDER_1_DIGIT = 'OVER_UNDER_1_DIGIT',
    OVER_UNDER_2_DIGIT = 'OVER_UNDER_2_DIGIT',
    OVER_UNDER_5 = 'OVER_UNDER_5',

}

export interface TAIBot {
    id: string;
    name: string;
    description: string;
    rating: number; // 1-5 stars
    logicType: BotLogicType;
}

export const AI_BOTS: TAIBot[] = [
    {
        id: 'over-under-no-analysis',
        name: 'Over 5 Under 4 (No analysis)',
        description: 'Takes Over 5 & Under 4 Trades at the same time with no condition. If the exit spot is either 4 or 5 you loose both contracts',
        rating: 3,
        logicType: BotLogicType.OVER_UNDER_NO_ANALYSIS,
    },
    {
        id: 'over-under-1-digit',
        name: 'Over 5 Under 4 (1 digit analysis)',
        description: 'This Bot trades Over 5 and Under 4 at same time if the last digit is either 4 or 5. Incase the exit spot is either 4 or 5 you loose both contracts',
        rating: 3,
        logicType: BotLogicType.OVER_UNDER_1_DIGIT,
    },
    {
        id: 'over-under-premium',
        name: 'DIGIT 4/5 HEDGING STRATEGY',
        description: 'This Bot trades Over 5 and Under 4 at same time if the 2 last digits are either 4 or 5. Incase the exit spot is either 4 or 5 you loose both contracts',
        rating: 5,
        logicType: BotLogicType.OVER_UNDER_2_DIGIT,
    },
    {
        id: 'over-under-5',
        name: 'Over-Under 5 {After 1 LD is 5}',
        description: 'This Bot trades Over 5 and Under 5 at same time. If the last digit is 5',
        rating: 4,
        logicType: BotLogicType.OVER_UNDER_5,
    },

];
