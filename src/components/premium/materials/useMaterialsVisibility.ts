import { useEffect, useState } from 'react';
import { premiumRequest } from '@/utils/premium/api';

export const useMaterialsVisibility = (profileId: string) => {
    const [availableFor, setAvailableFor] = useState('');
    useEffect(() => {
        if (!profileId || profileId === 'guest') return;
        let valid = true;
        let latest = 0;
        const refresh = async () => {
            if (document.visibilityState === 'hidden') return;
            const request = ++latest;
            const result = await premiumRequest<{ enabled: boolean }>('/materials', { query: { view: 'availability' } });
            if (valid && request === latest) setAvailableFor(result.ok && result.data?.enabled ? profileId : '');
        };
        void refresh();
        const interval = window.setInterval(refresh, 60000);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => { valid = false; window.clearInterval(interval); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
    }, [profileId]);
    return !!profileId && profileId !== 'guest' && availableFor === profileId;
};
