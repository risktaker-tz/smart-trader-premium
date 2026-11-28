import { useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { MarketIcon } from '@/components/market/market-icon';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import { api_base } from '@/external/bot-skeleton';
import { useOnClickOutside } from '@/hooks/useOnClickOutside';
import { useStore } from '@/hooks/useStore';
import { Localize, localize } from '@deriv-com/translations';
import {
    buildMarketCatalogGroups,
    ensureVolatilitySymbols,
    formatMarketDisplayName as formatDisplayName,
    TActiveSymbol,
    TMarketCatalogGroup,
    TMarketStatus,
} from './market-catalog';
import './market-selector.scss';

const MarketDropdownOption = ({
    displayName,
    symbol,
    status,
}: {
    displayName: string;
    symbol: string;
    status: { label: string; status: TMarketStatus };
}) => (
    <div className='sc-market-selector__option'>
        <MarketIcon type={symbol} size='sm' />
        <div className='sc-market-selector__option-info'>
            <Text size='xs' color='prominent'>
                {displayName}
            </Text>
            <Text
                size='xxs'
                color='less-prominent'
                className={classNames(
                    'sc-market-selector__option-info-status',
                    `sc-market-selector__option-info-status--${status.status}`
                )}
            >
                {status.label}
            </Text>
        </div>
    </div>
);

const MarketSelector = observer(() => {
    const { chart_store } = useStore();
    const [activeSymbols, setActiveSymbols] = useState<TActiveSymbol[]>([]);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const containerRef = useRef<HTMLDivElement | null>(null);
    const dropdownListRef = useRef<HTMLDivElement | null>(null);
    const activeItemRef = useRef<HTMLButtonElement | null>(null);

    useOnClickOutside(containerRef, () => setIsDropdownOpen(false));

    useEffect(() => {
        let isMounted = true;

        const updateActiveSymbols = (symbols: TActiveSymbol[] | undefined) => {
            if (!isMounted) return;
            const ensured = ensureVolatilitySymbols(symbols || []);
            if (ensured !== symbols && ensured.length) {
                api_base.active_symbols = ensured;
            }
            setActiveSymbols(ensured);
        };

        const initialiseSymbols = async () => {
            if (Array.isArray(api_base.active_symbols) && api_base.active_symbols.length) {
                updateActiveSymbols(api_base.active_symbols as TActiveSymbol[]);
                return;
            }

            try {
                if (api_base.active_symbols_promise) {
                    await api_base.active_symbols_promise;
                }
            } catch (e) {
                // eslint-disable-next-line no-console
                console.warn('MarketSelector: active_symbols promise failed', e);
            }

            updateActiveSymbols(api_base.active_symbols as TActiveSymbol[]);
        };

        initialiseSymbols();

        const pollingInterval = setInterval(() => {
            if (Array.isArray(api_base.active_symbols) && api_base.active_symbols.length) {
                updateActiveSymbols(api_base.active_symbols as TActiveSymbol[]);
                clearInterval(pollingInterval);
            }
        }, 1000);

        return () => {
            isMounted = false;
            clearInterval(pollingInterval);
        };
    }, []);

    useEffect(() => {
        if (!chart_store.symbol && activeSymbols.length) {
            const defaultSymbol = activeSymbols[0].symbol || activeSymbols[0].underlying_symbol;
            if (defaultSymbol) chart_store.onSymbolChange(defaultSymbol);
        }
    }, [chart_store, activeSymbols]);

    // Grouping, ordering, labels and availability come from the shared
    // authoritative catalog module — the same source the Bubble Lab market
    // selector consumes, so the two can never drift apart.
    const dropdownGroups = useMemo<TMarketCatalogGroup[]>(
        () => buildMarketCatalogGroups(activeSymbols, chart_store.getMarketsOrder(activeSymbols), searchTerm),
        [activeSymbols, chart_store, searchTerm]
    );

    const selectedSymbol = useMemo(() => {
        if (!chart_store.symbol) return null;
        return activeSymbols.find(symbol => symbol.symbol === chart_store.symbol) || null;
    }, [activeSymbols, chart_store.symbol]);

    const selectedDisplayName = selectedSymbol ? formatDisplayName(selectedSymbol) : '';

    const handleSelection = (symbol: TActiveSymbol) => {
        chart_store.onSymbolChange(symbol.symbol);
        setIsDropdownOpen(false);
        setSearchTerm('');
    };

    const toggleDropdown = () => {
        setIsDropdownOpen(prev => !prev);
        if (!isDropdownOpen) {
            setSearchTerm('');
        }
    };

    useEffect(() => {
        if (!isDropdownOpen) return;
        const list = dropdownListRef.current;
        const activeItem = activeItemRef.current;
        if (!list || !activeItem) return;

        requestAnimationFrame(() => {
            const listHeight = list.clientHeight;
            const scrollTop = list.scrollTop;
            const itemTop = activeItem.offsetTop;
            const itemBottom = itemTop + activeItem.offsetHeight;

            let targetScroll: number | null = null;

            if (itemTop < scrollTop) {
                targetScroll = itemTop;
            } else if (itemBottom > scrollTop + listHeight) {
                targetScroll = itemBottom - listHeight;
            }

            if (targetScroll !== null) {
                list.scrollTo({ top: targetScroll, behavior: 'smooth' });
            }
        });
    }, [isDropdownOpen, chart_store.symbol, dropdownGroups]);

    return (
        <div className='sc-market-selector' ref={containerRef}>
            <button
                type='button'
                className={classNames('sc-market-selector__control', {
                    'sc-market-selector__control--open': isDropdownOpen,
                })}
                onClick={toggleDropdown}
                data-testid='dt_market_selector'
            >
                <MarketIcon type={selectedSymbol?.symbol || ''} size='sm' />
                <Text size='s' color='prominent'>
                    {selectedDisplayName || localize('Select market')}
                </Text>
                <span className='sc-market-selector__caret' />
            </button>
            {isDropdownOpen && (
                <div className='sc-market-selector__dropdown'>
                    <div className='sc-market-selector__search'>
                        <Input
                            value={searchTerm}
                            onChange={event => setSearchTerm(event.target.value)}
                            autoComplete='off'
                            placeholder={localize('Search markets')}
                            data_testId='dt_market_selector_search'
                        />
                    </div>
                    <div className='sc-market-selector__list' ref={dropdownListRef}>
                        {dropdownGroups.length === 0 && (
                            <div className='sc-market-selector__empty'>
                                <Text size='xs' color='less-prominent'>
                                    <Localize i18n_default_text='No markets found' />
                                </Text>
                            </div>
                        )}
                        {dropdownGroups.map(group => (
                            <div key={group.name} className='sc-market-selector__group'>
                                <Text size='xxs' color='less-prominent' className='sc-market-selector__group-title'>
                                    {group.name}
                                </Text>
                                {group.subgroups.map(subgroup => (
                                    <div
                                        key={`${group.name}-${subgroup.name}`}
                                        className='sc-market-selector__subgroup'
                                    >
                                        <Text
                                            size='xxs'
                                            color='less-prominent'
                                            className='sc-market-selector__subgroup-title'
                                        >
                                            {subgroup.name}
                                        </Text>
                                        {subgroup.items.map(({ symbol, displayName, status }) => (
                                            <button
                                                key={symbol.symbol}
                                                type='button'
                                                className={classNames('sc-market-selector__item', {
                                                    'sc-market-selector__item--active':
                                                        symbol.symbol === chart_store.symbol,
                                                })}
                                                ref={symbol.symbol === chart_store.symbol ? activeItemRef : null}
                                                onClick={() => handleSelection(symbol)}
                                            >
                                                <MarketDropdownOption
                                                    displayName={displayName}
                                                    symbol={symbol.symbol}
                                                    status={status}
                                                />
                                            </button>
                                        ))}
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
});

export default MarketSelector;
