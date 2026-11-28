import classnames from 'classnames';
import { MessageTypes } from '@/external/bot-skeleton';
import { isDbotRTL } from '@/external/bot-skeleton/utils/workspace';
import { TJournalItemExtra, TJournalItemProps } from '../journal.types';
import DateItem from './date-item';
import FormatMessage from './format-message';

const renderLiveChainMessage = (message: string, className: string) => {
    const marker_match = message.match(/\s\|\sLatest\s+\d+\s+digits:\s/i);

    if (!marker_match || marker_match.index === undefined) {
        return <div className={classnames('journal__text', className)}>{message}</div>;
    }

    const title = message.slice(0, marker_match.index);
    const label = marker_match[0].replace(/^\s\|\s/, '').replace(/:\s$/, '');
    const chain = message.slice(marker_match.index + marker_match[0].length);

    return (
        <div className={classnames('journal__text', className)}>
            <span className='journal__live-chain-title'>{title}</span>
            <span className='journal__live-chain-label'>{label}</span>
            <span className='journal__live-chain-digits'>{chain}</span>
        </div>
    );
};

const getJournalItemContent = (
    message: string | ((value: () => void) => string),
    type: string,
    className: string,
    extra: TJournalItemExtra,
    measure: () => void
) => {
    switch (type) {
        case MessageTypes.SUCCESS: {
            return <FormatMessage logType={message as string} extra={extra} className={className} />;
        }
        case MessageTypes.NOTIFY: {
            if (typeof message === 'function') {
                return <div className={classnames('journal__text', className)}>{message(measure)}</div>;
            }
            if (className?.includes('journal__text--live-chain')) {
                return renderLiveChainMessage(message, className);
            }
            return <div className={classnames('journal__text', className)}>{message}</div>;
        }
        case MessageTypes.ERROR: {
            return <div className='journal__text--error journal__text'>{message as string}</div>;
        }
        default:
            return null;
    }
};

const JournalItem = ({ row, measure }: TJournalItemProps) => {
    const { date, time, message, message_type, className, extra } = row;
    const date_el = DateItem({ date, time });
    if (row.unique_id === 'qualified-digit:scan' && typeof message === 'string') {
        const [summary, ...activity] = message.split('\n');
        const latestEvent = activity.find(line => line.startsWith('Event: '));
        const closest = activity.filter(line => line.startsWith('Near: '));
        const armed = activity.filter(line => line !== latestEvent && !line.startsWith('Near: '));
        return (
            <div className='journal__item journal__qualified-scan' dir={isDbotRTL() ? 'rtl' : 'ltr'}>
                <div className='journal__qualified-scan-summary'>{summary}</div>
                {latestEvent && <div className='journal__qualified-scan-event'>{latestEvent.slice(7)}</div>}
                {!!armed.length && (
                    <ul className='journal__qualified-scan-armed'>
                        {armed.map(line => {
                            const [market, trigger, ...digitParts] = line.split(' · ');
                            const digits = digitParts.join(' · ');
                            return (
                                <li key={market}>
                                    <strong>{market}</strong>
                                    <span>{trigger}</span>
                                    <span className='journal__live-chain-digits'>{digits}</span>
                                </li>
                            );
                        })}
                    </ul>
                )}
                {!!closest.length && (
                    <ul className='journal__qualified-scan-armed journal__qualified-scan-near' aria-label='Closest to qualification'>
                        {closest.map(line => {
                            const [market, detail] = line.slice(6).split(' | ');
                            return (
                                <li key={market}>
                                    <strong>{market}</strong>
                                    <span>{detail}</span>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        );
    }

    return (
        <div>
            <div className='list__animation' data-testid='mock-css-transition'>
                <div className='journal__item' dir={isDbotRTL() ? 'rtl' : 'ltr'}>
                    <div className='journal__item-content'>
                        {getJournalItemContent(message, message_type, className, extra as TJournalItemExtra, measure)}
                    </div>
                    <div className='journal__text-datetime'>{date_el}</div>
                </div>
            </div>
        </div>
    );
};

export default JournalItem;
