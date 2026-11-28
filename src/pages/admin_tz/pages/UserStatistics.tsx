import React, { useEffect, useState } from 'react';
import Text from '@/components/shared_ui/text';
import Button from '@/components/shared_ui/button';
import { Localize } from '@deriv-com/translations';
import { getStatistics, refreshStatistics, TStatistics } from '@/utils/supabase/statistics';

const StatCard: React.FC<{ label: string; value: number | string }> = ({ label, value }) => (
    <div
        style={{
            border: '1px solid var(--general-section-1)',
            borderRadius: '8px',
            padding: '1.2rem 1.6rem',
            background: 'var(--general-main-2)',
            minWidth: '16rem',
        }}
    >
        <Text as='div' size='xs' color='less-prominent'>
            {label}
        </Text>
        <Text as='div' size='l' weight='bold'>
            {value}
        </Text>
    </div>
);

const UserStatistics: React.FC = () => {
    const [loading, setLoading] = useState(true);
    const [stats, setStats] = useState<TStatistics | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = async () => {
        setLoading(true);
        setError(null);
        const data = await getStatistics();
        if (!data) setError('Failed to load statistics.');
        setStats(data);
        setLoading(false);
    };

    useEffect(() => {
        load();
    }, []);

    const onRefresh = async () => {
        await refreshStatistics();
        await load();
    };

    return (
        <div style={{ padding: '0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2.4rem' }}>
                <Text as='h3' size='l' weight='bold'>
                    <Localize i18n_default_text='User Statistics' />
                </Text>
                <Button onClick={onRefresh} text='Refresh' secondary small has_effect />
            </div>

            {loading ? (
                <Text as='p'>Loading...</Text>
            ) : error ? (
                <Text as='p' color='loss-danger'>{error}</Text>
            ) : stats ? (
                <>
                    <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap', marginBottom: '1.6rem' }}>
                        <StatCard label='Total users' value={stats.total_users} />
                        <StatCard label='Active users' value={stats.active_users} />
                        <StatCard label='Non active users' value={stats.inactive_users} />
                    </div>
                    <Text as='p' size='xs' color='less-prominent'>
                        Last updated: {new Date(stats.updated_at).toLocaleString()}
                    </Text>
                </>
            ) : null}
        </div>
    );
};

export default UserStatistics;