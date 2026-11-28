import { useState, useEffect, useMemo, useRef } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import Icon from '@/components/shared_ui/icon/icon';
import MarketSelector from '@/components/shared_ui/market-selector';
import { useDigitAnalysisContext } from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { useOnClickOutside } from '@/hooks/useOnClickOutside';
import { buildDigitStats } from '@/utils/digit-stats';
import './tick-patterns.scss';

// --------------- Types ---------------
export type TradeType = 'rise_fall' | 'even_odd' | 'over_under' | 'digit_frequency';

const TRADE_TYPES: { value: TradeType; label: string }[] = [
    { value: 'rise_fall', label: 'Rise/Fall' },
    { value: 'even_odd', label: 'Even/Odd' },
    { value: 'over_under', label: 'Over/Under' },
    { value: 'digit_frequency', label: 'Digit Frequency' },
];

// --------------- Main Component ---------------
const STORAGE_KEY = 'tick_patterns_config';

const TickPatterns = () => {
    const { quotes, decimalPlaces: streamDecimalPlaces, latestDigit, isLoading } = useDigitAnalysisContext();

    const [tradeType, setTradeType] = useState<TradeType>(() => {
        try { const s = localStorage.getItem(STORAGE_KEY); return s ? JSON.parse(s).tradeType ?? 'rise_fall' : 'rise_fall'; } catch { return 'rise_fall'; }
    });
    const [tickCount, setTickCount] = useState<number>(() => {
        try { const s = localStorage.getItem(STORAGE_KEY); return s ? JSON.parse(s).tickCount ?? 1000 : 1000; } catch { return 1000; }
    });
    const [barrier, setBarrier] = useState<number>(() => {
        try { const s = localStorage.getItem(STORAGE_KEY); return s ? JSON.parse(s).barrier ?? 4 : 4; } catch { return 4; }
    });

    useEffect(() => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ tradeType, tickCount, barrier }));
    }, [tradeType, tickCount, barrier]);

    if (isLoading) {
        return (
            <div className='tp'>
                <div className='tp__section'>
                    <Text size='m' weight='bold' color='prominent'>Tick Patterns</Text>
                    <div className='tp__loading'><Text size='xs' color='less-prominent'>Loading...</Text></div>
                </div>
            </div>
        );
    }

    return (
        <div className='tp'>
            <ConfigSection
                tradeType={tradeType}
                setTradeType={setTradeType}
                tickCount={tickCount}
                setTickCount={setTickCount}
                barrier={barrier}
                setBarrier={setBarrier}
            />

            {tradeType === 'rise_fall' && (
                <RiseFallPanel quotes={quotes} decimalPlaces={streamDecimalPlaces} tickCount={tickCount} />
            )}
            {tradeType === 'even_odd' && (
                <EvenOddPanel quotes={quotes} decimalPlaces={streamDecimalPlaces} tickCount={tickCount} />
            )}
            {tradeType === 'over_under' && (
                <OverUnderPanel quotes={quotes} decimalPlaces={streamDecimalPlaces} tickCount={tickCount} barrier={barrier} />
            )}
            {tradeType === 'digit_frequency' && (
                <DigitFrequencyPanel quotes={quotes} decimalPlaces={streamDecimalPlaces} tickCount={tickCount} latestDigit={latestDigit} />
            )}
        </div>
    );
};

// --------------- Config Section ---------------
type ConfigProps = {
    tradeType: TradeType;
    setTradeType: (t: TradeType) => void;
    tickCount: number;
    setTickCount: (n: number) => void;
    barrier: number;
    setBarrier: (n: number) => void;
};

const ConfigSection = ({ tradeType, setTradeType, tickCount, setTickCount, barrier, setBarrier }: ConfigProps) => {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    const [localTick, setLocalTick] = useState(tickCount.toString());
    const [localBarrier, setLocalBarrier] = useState(barrier.toString());

    useEffect(() => { setLocalTick(tickCount.toString()); }, [tickCount]);
    useEffect(() => { setLocalBarrier(barrier.toString()); }, [barrier]);
    useOnClickOutside(ref, () => setOpen(false));

    const selected = TRADE_TYPES.find(t => t.value === tradeType)?.label;

    return (
        <div className='tp__section'>
            <div className='tp__section-header'>
                <Text size='m' weight='bold' color='prominent'>Tick Patterns</Text>
            </div>
            <div className='tp__config'>
                <div className='tp__config-field'>
                    <Text size='xs' color='less-prominent'>Market</Text>
                    <MarketSelector />
                </div>
                <div className='tp__config-field'>
                    <Text size='xs' color='less-prominent'>Contract Type</Text>
                    <div className='tp__dropdown' ref={ref}>
                        <button className={classNames('tp__dropdown-trigger', { 'tp__dropdown-trigger--open': open })} onClick={() => setOpen(!open)}>
                            <Text size='s' color='prominent'>{selected}</Text>
                            <Icon icon='IcChevronDown' className={classNames('tp__chevron', { 'tp__chevron--open': open })} />
                        </button>
                        {open && (
                            <div className='tp__dropdown-menu'>
                                {TRADE_TYPES.map(t => (
                                    <button key={t.value} className={classNames('tp__dropdown-item', { 'tp__dropdown-item--active': tradeType === t.value })} onClick={() => { setTradeType(t.value); setOpen(false); }}>
                                        <Text size='s' color='prominent'>{t.label}</Text>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
                <div className='tp__config-field'>
                    <Text size='xs' color='less-prominent'>Ticks to Analyse (5 – 20,000)</Text>
                    <input type='number' className='tp__input' value={localTick} min={5} max={20000} onChange={e => { const v = e.target.value; setLocalTick(v); if (v !== '') { const n = parseInt(v); if (!isNaN(n)) setTickCount(Math.min(20000, Math.max(5, n))); } }} onBlur={() => setLocalTick(tickCount.toString())} />
                </div>
                {tradeType === 'over_under' && (
                    <div className='tp__config-field'>
                        <Text size='xs' color='less-prominent'>Barrier Digit (0 – 9)</Text>
                        <input type='number' className='tp__input' value={localBarrier} min={0} max={9} onChange={e => { const v = e.target.value; setLocalBarrier(v); if (v !== '') { const n = parseInt(v); if (!isNaN(n)) setBarrier(Math.min(9, Math.max(0, n))); } }} onBlur={() => setLocalBarrier(barrier.toString())} />
                    </div>
                )}
            </div>
        </div>
    );
};

// --------------- Shared: Consecutive Badge ---------------
const ConsecutiveBadge = ({ count, type, typeLabel }: { count: number; type: string; typeLabel: string }) => (
    <div className={classNames('tp__counter', `tp__counter--${type}`)}>
        <Text size='xs' weight='bold' color='colored-background'>{count}x {typeLabel}</Text>
    </div>
);

// --------------- Shared: Live Strip ---------------
const LiveStrip = ({ items }: { items: { letter: string; type: string }[] }) => (
    <div className='tp__live-strip'>
        {items.map((item, i) => (
            <span key={i} className={classNames('tp__live-char', `tp__live-char--${item.type}`)}>{item.letter}</span>
        ))}
    </div>
);

// --------------- Shared: Competition Bar ---------------
const CompetitionBar = ({ leftLabel, rightLabel, leftPct, rightPct, leftColor, rightColor }: {
    leftLabel: string; rightLabel: string; leftPct: number; rightPct: number; leftColor: string; rightColor: string;
}) => (
    <div className='tp__bar-section'>
        <div className='tp__bar-labels'>
            <span className='tp__bar-label' style={{ color: leftColor }}>{leftLabel}</span>
            <span className='tp__bar-label' style={{ color: rightColor }}>{rightLabel}</span>
        </div>
        <div className='tp__bar-track'>
            <div className='tp__bar-fill' style={{ width: `${leftPct}%`, background: `linear-gradient(90deg, ${leftColor}, ${leftColor}dd)` }} />
            <div className='tp__bar-fill' style={{ width: `${rightPct}%`, background: `linear-gradient(90deg, ${rightColor}dd, ${rightColor})` }} />
        </div>
        <div className='tp__bar-pcts'>
            <span className='tp__bar-pct' style={{ color: leftColor }}>{leftPct.toFixed(1)}%</span>
            <span className='tp__bar-pct' style={{ color: rightColor }}>{rightPct.toFixed(1)}%</span>
        </div>
    </div>
);

// --------------- Shared: Count Boxes ---------------
const CountBoxes = ({ leftLabel, rightLabel, leftCount, rightCount, leftColor, rightColor }: {
    leftLabel: string; rightLabel: string; leftCount: number; rightCount: number; leftColor: string; rightColor: string;
}) => (
    <div className='tp__counts'>
        <div className='tp__count-box' style={{ borderColor: `${leftColor}4d` }}>
            <span className='tp__count-value'>{leftCount}</span>
            <span className='tp__count-label'>{leftLabel}</span>
        </div>
        <div className='tp__count-box' style={{ borderColor: `${rightColor}4d` }}>
            <span className='tp__count-value'>{rightCount}</span>
            <span className='tp__count-label'>{rightLabel}</span>
        </div>
    </div>
);

// --------------- Shared: Probability Comparison ---------------
const ProbComparison = ({ rows }: { rows: { label: string; theoretical: string; observed: string; observedColor: string }[] }) => (
    <div className='tp__prob-section'>
        <div className='tp__prob-header'>
            <span className='tp__prob-title'>Trading Probability</span>
            <span className='tp__prob-theory-label'>Theoretical</span>
            <span className='tp__prob-observed-label'>Observed</span>
        </div>
        {rows.map((r, i) => (
            <div key={i} className='tp__prob-row'>
                <span className='tp__prob-label'>{r.label}</span>
                <span className='tp__prob-theory'>{r.theoretical}</span>
                <span className='tp__prob-observed' style={{ color: r.observedColor }}>{r.observed}</span>
            </div>
        ))}
    </div>
);

// --------------- Rise/Fall Panel ---------------
const RiseFallPanel = ({ quotes, decimalPlaces, tickCount }: { quotes: number[]; decimalPlaces: number | null; tickCount: number }) => {
    const [consecutiveCount, setConsecutiveCount] = useState(0);
    const [currentType, setCurrentType] = useState<'rise' | 'fall' | null>(null);
    const lastProcessedRef = useRef<number | null>(null);
    const currentTypeRef = useRef<'rise' | 'fall' | null>(null);

    const data = useMemo(() => {
        const relevant = quotes.slice(-tickCount - 1);
        if (relevant.length < 2) return null;

        let riseCount = 0;
        let fallCount = 0;
        const moves: { letter: string; type: string }[] = [];

        for (let i = 1; i < relevant.length; i++) {
            const diff = relevant[i] - relevant[i - 1];
            if (diff > 0) { riseCount++; moves.push({ letter: 'R', type: 'rise' }); }
            else if (diff < 0) { fallCount++; moves.push({ letter: 'F', type: 'fall' }); }
        }

        const total = riseCount + fallCount || 1;
        return {
            riseCount, fallCount,
            risePct: (riseCount / total) * 100,
            fallPct: (fallCount / total) * 100,
            last10: moves.slice(-10),
        };
    }, [quotes, decimalPlaces, tickCount]);

    useEffect(() => {
        if (quotes.length < 2) {
            currentTypeRef.current = null;
            lastProcessedRef.current = null;
            setConsecutiveCount(0);
            setCurrentType(null);
            return;
        }
        const lastQuote = quotes[quotes.length - 1];
        const prevQuote = quotes[quotes.length - 2];
        if (!lastQuote || !prevQuote) return;
        if (lastProcessedRef.current === lastQuote) return;
        lastProcessedRef.current = lastQuote;
        const diff = lastQuote - prevQuote;
        let newType: 'rise' | 'fall' | null = null;
        if (diff > 0) newType = 'rise';
        else if (diff < 0) newType = 'fall';
        if (newType && newType === currentTypeRef.current) {
            setConsecutiveCount(prev => prev + 1);
        } else if (newType) {
            currentTypeRef.current = newType;
            setCurrentType(newType);
            setConsecutiveCount(1);
        }
    }, [quotes]);

    if (!data) return <div className='tp__section'><div className='tp__empty'><Text size='xs' color='less-prominent'>Waiting for data...</Text></div></div>;

    const showCounter = consecutiveCount > 0 && currentType !== null;

    return (
        <div className='tp__section'>
            <div className='tp__section-header'>
                <Text size='m' weight='bold' color='prominent'>Rise/Fall Analysis</Text>
                {showCounter && <ConsecutiveBadge count={consecutiveCount} type={currentType!} typeLabel={currentType === 'rise' ? 'Rise' : 'Fall'} />}
            </div>
            <LiveStrip items={data.last10} />
            <CompetitionBar leftLabel='Rise' rightLabel='Fall' leftPct={data.risePct} rightPct={data.fallPct} leftColor='#22c55e' rightColor='#f87171' />
            <CountBoxes leftLabel='Rise' rightLabel='Fall' leftCount={data.riseCount} rightCount={data.fallCount} leftColor='#22c55e' rightColor='#f87171' />
            <ProbComparison rows={[
                { label: 'Rise', theoretical: '50.0%', observed: `${data.risePct.toFixed(1)}%`, observedColor: data.risePct >= 50 ? '#22c55e' : '#f87171' },
                { label: 'Fall', theoretical: '50.0%', observed: `${data.fallPct.toFixed(1)}%`, observedColor: data.fallPct >= 50 ? '#22c55e' : '#f87171' },
            ]} />
        </div>
    );
};

// --------------- Even/Odd Panel ---------------
const EVEN_DIGITS = [0, 2, 4, 6, 8];

const EvenOddPanel = ({ quotes, decimalPlaces, tickCount }: { quotes: number[]; decimalPlaces: number | null; tickCount: number }) => {
    const [consecutiveCount, setConsecutiveCount] = useState(0);
    const [currentType, setCurrentType] = useState<'even' | 'odd' | null>(null);
    const lastProcessedRef = useRef<number | null>(null);
    const currentTypeRef = useRef<'even' | 'odd' | null>(null);

    const data = useMemo(() => {
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-tickCount);
        if (!relevant.length) return null;

        const digits = relevant.map(q => Number(q.toFixed(dp).slice(-1)));
        let evenCount = 0;
        const strip: { letter: string; type: string }[] = [];

        digits.forEach(d => {
            if (EVEN_DIGITS.includes(d)) { evenCount++; strip.push({ letter: 'E', type: 'even' }); }
            else { strip.push({ letter: 'O', type: 'odd' }); }
        });

        const oddCount = digits.length - evenCount;
        const total = digits.length || 1;
        return {
            evenCount, oddCount,
            evenPct: (evenCount / total) * 100,
            oddPct: (oddCount / total) * 100,
            last10: strip.slice(-10),
        };
    }, [quotes, decimalPlaces, tickCount]);

    useEffect(() => {
        if (!quotes.length || decimalPlaces === null) {
            currentTypeRef.current = null;
            lastProcessedRef.current = null;
            setConsecutiveCount(0);
            setCurrentType(null);
            return;
        }
        const lastQuote = quotes[quotes.length - 1];
        if (!lastQuote) return;
        if (lastProcessedRef.current === lastQuote) return;
        lastProcessedRef.current = lastQuote;
        const lastDigit = Number(lastQuote.toFixed(decimalPlaces ?? 2).slice(-1));
        const newType = EVEN_DIGITS.includes(lastDigit) ? 'even' : 'odd';
        if (newType === currentTypeRef.current) {
            setConsecutiveCount(prev => prev + 1);
        } else {
            currentTypeRef.current = newType;
            setCurrentType(newType);
            setConsecutiveCount(1);
        }
    }, [quotes, decimalPlaces]);

    if (!data) return <div className='tp__section'><div className='tp__empty'><Text size='xs' color='less-prominent'>Waiting for data...</Text></div></div>;

    const showCounter = consecutiveCount > 0 && currentType !== null;

    return (
        <div className='tp__section'>
            <div className='tp__section-header'>
                <Text size='m' weight='bold' color='prominent'>Even/Odd Analysis</Text>
                {showCounter && <ConsecutiveBadge count={consecutiveCount} type={currentType!} typeLabel={currentType === 'even' ? 'Even' : 'Odd'} />}
            </div>
            <LiveStrip items={data.last10} />
            <CompetitionBar leftLabel='Even' rightLabel='Odd' leftPct={data.evenPct} rightPct={data.oddPct} leftColor='#22c55e' rightColor='#f87171' />
            <CountBoxes leftLabel='Even' rightLabel='Odd' leftCount={data.evenCount} rightCount={data.oddCount} leftColor='#22c55e' rightColor='#f87171' />
            <ProbComparison rows={[
                { label: 'Even', theoretical: '50.0%', observed: `${data.evenPct.toFixed(1)}%`, observedColor: data.evenPct >= 50 ? '#22c55e' : '#f87171' },
                { label: 'Odd', theoretical: '50.0%', observed: `${data.oddPct.toFixed(1)}%`, observedColor: data.oddPct >= 50 ? '#22c55e' : '#f87171' },
            ]} />
        </div>
    );
};

// --------------- Over/Under Panel ---------------
const OverUnderPanel = ({ quotes, decimalPlaces, tickCount, barrier }: { quotes: number[]; decimalPlaces: number | null; tickCount: number; barrier: number }) => {
    const [consecutiveCount, setConsecutiveCount] = useState(0);
    const [currentType, setCurrentType] = useState<'over' | 'under' | null>(null);
    const lastProcessedRef = useRef<number | null>(null);
    const currentTypeRef = useRef<'over' | 'under' | null>(null);

    const data = useMemo(() => {
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-tickCount);
        if (!relevant.length) return null;

        const digits = relevant.map(q => Number(q.toFixed(dp).slice(-1)));
        let overCount = 0;
        const strip: { letter: string; type: string }[] = [];

        digits.forEach(d => {
            if (d > barrier) { overCount++; strip.push({ letter: 'O', type: 'over' }); }
            else if (d < barrier) { strip.push({ letter: 'U', type: 'under' }); }
            else { strip.push({ letter: '=', type: 'neutral' }); }
        });

        const underCount = digits.length - overCount - digits.filter(d => d === barrier).length;
        const total = overCount + underCount || 1;
        const theoreticalOver = ((9 - barrier) / 10) * 100;
        const theoreticalUnder = (barrier / 10) * 100;

        return {
            overCount, underCount,
            overPct: (overCount / total) * 100,
            underPct: (underCount / total) * 100,
            last10: strip.slice(-10),
            theoreticalOver, theoreticalUnder,
        };
    }, [quotes, decimalPlaces, tickCount, barrier]);

    useEffect(() => {
        if (!quotes.length || decimalPlaces === null) {
            currentTypeRef.current = null;
            lastProcessedRef.current = null;
            setConsecutiveCount(0);
            setCurrentType(null);
            return;
        }
        const lastQuote = quotes[quotes.length - 1];
        if (!lastQuote) return;
        if (lastProcessedRef.current === lastQuote) return;
        lastProcessedRef.current = lastQuote;
        const lastDigit = Number(lastQuote.toFixed(decimalPlaces ?? 2).slice(-1));
        let newType: 'over' | 'under' | null = null;
        if (lastDigit > barrier) newType = 'over';
        else if (lastDigit < barrier) newType = 'under';
        if (newType && newType === currentTypeRef.current) {
            setConsecutiveCount(prev => prev + 1);
        } else if (newType) {
            currentTypeRef.current = newType;
            setCurrentType(newType);
            setConsecutiveCount(1);
        }
    }, [quotes, decimalPlaces, barrier]);

    if (!data) return <div className='tp__section'><div className='tp__empty'><Text size='xs' color='less-prominent'>Waiting for data...</Text></div></div>;

    const showCounter = consecutiveCount > 0 && currentType !== null;

    return (
        <div className='tp__section'>
            <div className='tp__section-header'>
                <Text size='m' weight='bold' color='prominent'>Over/Under Analysis <Text size='xs' color='less-prominent'>(Barrier: {barrier})</Text></Text>
                {showCounter && <ConsecutiveBadge count={consecutiveCount} type={currentType!} typeLabel={currentType === 'over' ? 'Over' : 'Under'} />}
            </div>
            <LiveStrip items={data.last10} />
            <CompetitionBar leftLabel='Over' rightLabel='Under' leftPct={data.overPct} rightPct={data.underPct} leftColor='#818cf8' rightColor='#f59e0b' />
            <CountBoxes leftLabel='Over' rightLabel='Under' leftCount={data.overCount} rightCount={data.underCount} leftColor='#818cf8' rightColor='#f59e0b' />
            <ProbComparison rows={[
                { label: `Over ${barrier}`, theoretical: `${data.theoreticalOver.toFixed(1)}%`, observed: `${data.overPct.toFixed(1)}%`, observedColor: data.overPct >= data.theoreticalOver ? '#22c55e' : '#f87171' },
                { label: `Under ${barrier}`, theoretical: `${data.theoreticalUnder.toFixed(1)}%`, observed: `${data.underPct.toFixed(1)}%`, observedColor: data.underPct >= data.theoreticalUnder ? '#22c55e' : '#f87171' },
            ]} />
        </div>
    );
};

// --------------- Digit Frequency Panel ---------------
const UPPER_DIGITS = [0, 1, 2, 3, 4] as const;
const LOWER_DIGITS = [5, 6, 7, 8, 9] as const;

const FreqCell = ({ digit, percentage, count, isActive, rankLabel }: {
    digit: number; percentage: number; count: number; isActive: boolean; rankLabel?: string;
}) => {
    const rankClass = rankLabel === 'max'
        ? 'tp__freq-box--max'
        : rankLabel === 'second'
        ? 'tp__freq-box--second'
        : rankLabel === 'min'
        ? 'tp__freq-box--min'
        : rankLabel === 'secondMin'
        ? 'tp__freq-box--second-min'
        : '';

    return (
        <div className={classNames('tp__freq-box', rankClass, { 'tp__freq-box--active': isActive })}>
            {isActive && <div className='tp__freq-arrow' />}
            <span className='tp__freq-box-digit'>{digit}</span>
            <span className='tp__freq-box-pct'>{percentage.toFixed(1)}%</span>
            <span className='tp__freq-box-count'>{count}</span>
        </div>
    );
};

const FreqRow = ({ digits, statsMap, latestDigit }: {
    digits: readonly number[]; statsMap: Map<number, { percentage: number; count: number; rankLabel?: string }>; latestDigit: number | null;
}) => (
    <div className='tp__freq-row'>
        {digits.map(d => {
            const stat = statsMap.get(d);
            return (
                <FreqCell
                    key={d}
                    digit={d}
                    percentage={stat?.percentage ?? 0}
                    count={stat?.count ?? 0}
                    isActive={latestDigit === d}
                    rankLabel={stat?.rankLabel}
                />
            );
        })}
    </div>
);

const DigitFrequencyPanel = ({ quotes, decimalPlaces, tickCount, latestDigit }: { quotes: number[]; decimalPlaces: number | null; tickCount: number; latestDigit: number | null }) => {
    const statsMap = useMemo(() => {
        const dp = decimalPlaces ?? 2;
        const relevant = quotes.slice(-tickCount);
        if (!relevant.length) return new Map<number, { percentage: number; count: number; rankLabel?: string }>();

        const digits = relevant.map(q => Number(q.toFixed(dp).slice(-1)));
        const counts = new Array(10).fill(0) as number[];
        digits.forEach(d => { counts[d]++; });

        const rankedStats = buildDigitStats(counts, digits.length);
        const map = new Map<number, { percentage: number; count: number; rankLabel?: string }>();
        rankedStats.forEach(stat => {
            map.set(stat.digit, { percentage: stat.percentage, count: counts[stat.digit], rankLabel: stat.rankLabel });
        });
        return map;
    }, [quotes, decimalPlaces, tickCount]);

    if (!statsMap.size) return <div className='tp__section'><div className='tp__empty'><Text size='xs' color='less-prominent'>Waiting for data...</Text></div></div>;

    return (
        <div className='tp__section'>
            <div className='tp__section-header'><Text size='m' weight='bold' color='prominent'>Digit Frequency Analysis</Text></div>
            <div className='tp__freq-wheel'>
                <FreqRow digits={UPPER_DIGITS} statsMap={statsMap} latestDigit={latestDigit} />
                <div className='tp__freq-divider' />
                <FreqRow digits={LOWER_DIGITS} statsMap={statsMap} latestDigit={latestDigit} />
            </div>
        </div>
    );
};

export default TickPatterns;