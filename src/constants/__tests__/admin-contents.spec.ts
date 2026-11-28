import { ADMIN_TAB_IDS, ADMIN_TAB_NAMES, ADMIN_TABS } from '../admin-contents';

describe('admin tab registry', () => {
    it('keeps the Mobile Services tab addressable under its current name', () => {
        expect(ADMIN_TABS.MOBILE_PAYMENTS).toBe(6);
        expect(ADMIN_TAB_NAMES[ADMIN_TABS.MOBILE_PAYMENTS]).toBe('mobile-payments');
        expect(ADMIN_TAB_IDS[ADMIN_TABS.MOBILE_PAYMENTS]).toBe('id-admin-mobile-payments');
    });

    it('aligns every tab index with a matching name and id entry', () => {
        const indexes = Object.values(ADMIN_TABS);

        indexes.forEach(index => {
            expect(ADMIN_TAB_NAMES[index]).toBeDefined();
            expect(ADMIN_TAB_IDS[index]).toBeDefined();
        });

        expect(ADMIN_TAB_NAMES).toHaveLength(indexes.length);
        expect(ADMIN_TAB_IDS).toHaveLength(indexes.length);
    });
});
