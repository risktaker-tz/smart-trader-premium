import { useEffect, useState } from 'react';
import classNames from 'classnames';
import MarketSelector from '@/components/shared_ui/market-selector';
import DigitAnalyzer from '@/components/shared_ui/digit-analyzer';
import Text from '@/components/shared_ui/text';
import Icon from '@/components/shared_ui/icon/icon';
import EvenOddAnalyzer from '@/components/shared_ui/digit-analyzer/even-odd-analyzer';
import OverUnderAnalyzer from '@/components/shared_ui/digit-analyzer/over-under-analyzer';
import RiseFallAnalyzer from '@/components/shared_ui/digit-analyzer/rise-fall-analyzer';
import { DigitAnalysisProvider } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import AnalysisTradeCard from '@/components/analysis-trade/analysis-trade-card';
import './analysis.scss';

const PANEL_STORAGE_KEY = 'analysis_digit_section_open';
const DIGITS_CARD_STORAGE_KEY = 'analysis_digits_card_open';
const EVEN_ODD_CARD_STORAGE_KEY = 'analysis_even_odd_card_open';
const OVER_UNDER_CARD_STORAGE_KEY = 'analysis_over_under_card_open';
const UP_DOWN_PANEL_STORAGE_KEY = 'analysis_up_down_section_open';
const RISE_FALL_CARD_STORAGE_KEY = 'analysis_rise_fall_card_open';

const Analysis = () => {
    const [isDigitPanelOpen, setIsDigitPanelOpen] = useState(false);
    const [isDigitsCardOpen, setIsDigitsCardOpen] = useState(true);
    const [isEvenOddCardOpen, setIsEvenOddCardOpen] = useState(true);
    const [isOverUnderCardOpen, setIsOverUnderCardOpen] = useState(true);

    const [isUpDownPanelOpen, setIsUpDownPanelOpen] = useState(false);
    const [isRiseFallCardOpen, setIsRiseFallCardOpen] = useState(true);

    useEffect(() => {
        const storedDigitPanel = localStorage.getItem(PANEL_STORAGE_KEY);
        setIsDigitPanelOpen(storedDigitPanel ? storedDigitPanel === 'true' : false);

        const storedDigits = localStorage.getItem(DIGITS_CARD_STORAGE_KEY);
        setIsDigitsCardOpen(storedDigits ? storedDigits === 'true' : true);

        const storedEvenOdd = localStorage.getItem(EVEN_ODD_CARD_STORAGE_KEY);
        setIsEvenOddCardOpen(storedEvenOdd ? storedEvenOdd === 'true' : true);

        const storedOverUnder = localStorage.getItem(OVER_UNDER_CARD_STORAGE_KEY);
        setIsOverUnderCardOpen(storedOverUnder ? storedOverUnder === 'true' : true);

        const storedUpDownPanel = localStorage.getItem(UP_DOWN_PANEL_STORAGE_KEY);
        setIsUpDownPanelOpen(storedUpDownPanel ? storedUpDownPanel === 'true' : false);

        const storedRiseFall = localStorage.getItem(RISE_FALL_CARD_STORAGE_KEY);
        setIsRiseFallCardOpen(storedRiseFall ? storedRiseFall === 'true' : true);
    }, []);

    useEffect(() => {
        localStorage.setItem(PANEL_STORAGE_KEY, String(isDigitPanelOpen));
    }, [isDigitPanelOpen]);

    useEffect(() => {
        localStorage.setItem(DIGITS_CARD_STORAGE_KEY, String(isDigitsCardOpen));
    }, [isDigitsCardOpen]);

    useEffect(() => {
        localStorage.setItem(EVEN_ODD_CARD_STORAGE_KEY, String(isEvenOddCardOpen));
    }, [isEvenOddCardOpen]);

    useEffect(() => {
        localStorage.setItem(OVER_UNDER_CARD_STORAGE_KEY, String(isOverUnderCardOpen));
    }, [isOverUnderCardOpen]);

    useEffect(() => {
        localStorage.setItem(UP_DOWN_PANEL_STORAGE_KEY, String(isUpDownPanelOpen));
    }, [isUpDownPanelOpen]);

    useEffect(() => {
        localStorage.setItem(RISE_FALL_CARD_STORAGE_KEY, String(isRiseFallCardOpen));
    }, [isRiseFallCardOpen]);

    const digitPanel = (
        <div className='analysis__panel'>
            <button
                type='button'
                className={classNames('analysis__panel-toggle', {
                    'analysis__panel-toggle--open': isDigitPanelOpen,
                })}
                onClick={() => setIsDigitPanelOpen(prev => !prev)}
                aria-expanded={isDigitPanelOpen}
            >
                <Text size='s' weight='bold' color='prominent'>
                    Digit analysis
                </Text>
                <Icon
                    icon='IcChevronDown'
                    size={16}
                    className={classNames('analysis__panel-toggle-icon', {
                        'analysis__panel-toggle-icon--open': isDigitPanelOpen,
                    })}
                />
            </button>
            {isDigitPanelOpen && (
                <div className='analysis__panel-content'>
                    <div className='analysis__card'>
                        <button
                            type='button'
                            className='analysis__card-header'
                            onClick={() => setIsDigitsCardOpen(prev => !prev)}
                            aria-expanded={isDigitsCardOpen}
                        >
                            <Text size='xs' weight='bold' color='prominent'>
                                Digits 0 - 9
                            </Text>
                            <Icon
                                icon='IcChevronDown'
                                size={14}
                                className={classNames('analysis__card-toggle-icon', {
                                    'analysis__card-toggle-icon--open': isDigitsCardOpen,
                                })}
                            />
                        </button>
                        {isDigitsCardOpen && <DigitAnalyzer />}
                    </div>
                    <div className='analysis__card'>
                        <button
                            type='button'
                            className='analysis__card-header'
                            onClick={() => setIsEvenOddCardOpen(prev => !prev)}
                            aria-expanded={isEvenOddCardOpen}
                        >
                            <Text size='xs' weight='bold' color='prominent'>
                                Even Odd analysis
                            </Text>
                            <Icon
                                icon='IcChevronDown'
                                size={14}
                                className={classNames('analysis__card-toggle-icon', {
                                    'analysis__card-toggle-icon--open': isEvenOddCardOpen,
                                })}
                            />
                        </button>
                        {isEvenOddCardOpen && <EvenOddAnalyzer />}
                    </div>
                    <div className='analysis__card'>
                        <button
                            type='button'
                            className='analysis__card-header'
                            onClick={() => setIsOverUnderCardOpen(prev => !prev)}
                            aria-expanded={isOverUnderCardOpen}
                        >
                            <Text size='xs' weight='bold' color='prominent'>
                                Over / Under analysis
                            </Text>
                            <Icon
                                icon='IcChevronDown'
                                size={14}
                                className={classNames('analysis__card-toggle-icon', {
                                    'analysis__card-toggle-icon--open': isOverUnderCardOpen,
                                })}
                            />
                        </button>
                        {isOverUnderCardOpen && <OverUnderAnalyzer />}
                    </div>
                    <AnalysisTradeCard section='digits' />
                </div>
            )}
        </div>
    );

    const upDownPanel = (
        <div className='analysis__panel'>
            <button
                type='button'
                className={classNames('analysis__panel-toggle', {
                    'analysis__panel-toggle--open': isUpDownPanelOpen,
                })}
                onClick={() => setIsUpDownPanelOpen(prev => !prev)}
                aria-expanded={isUpDownPanelOpen}
            >
                <Text size='s' weight='bold' color='prominent'>
                    Up / Down analysis
                </Text>
                <Icon
                    icon='IcChevronDown'
                    size={16}
                    className={classNames('analysis__panel-toggle-icon', {
                        'analysis__panel-toggle-icon--open': isUpDownPanelOpen,
                    })}
                />
            </button>
            {isUpDownPanelOpen && (
                <div className='analysis__panel-content'>
                    <div className='analysis__card'>
                        <button
                            type='button'
                            className='analysis__card-header'
                            onClick={() => setIsRiseFallCardOpen(prev => !prev)}
                            aria-expanded={isRiseFallCardOpen}
                        >
                            <Text size='xs' weight='bold' color='prominent'>
                                Rise / Fall analysis
                            </Text>
                            <Icon
                                icon='IcChevronDown'
                                size={14}
                                className={classNames('analysis__card-toggle-icon', {
                                    'analysis__card-toggle-icon--open': isRiseFallCardOpen,
                                })}
                            />
                        </button>
                        {isRiseFallCardOpen && <RiseFallAnalyzer />}
                    </div>
                    <AnalysisTradeCard section='updown' />
                </div>
            )}
        </div>
    );

    return (
        <div className='analysis' data-testid='dt_analysis_tab'>
            <div className='analysis__market-selector'>
                <MarketSelector />
            </div>
            <DigitAnalysisProvider>
                {digitPanel}
                {upDownPanel}
            </DigitAnalysisProvider>
            <div className='analysis__workspace' />
        </div>
    );
};

export default Analysis;
