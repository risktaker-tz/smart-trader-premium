import fs from 'node:fs';
import path from 'node:path';

const mainStyles = fs.readFileSync(path.resolve(__dirname, '../main.scss'), 'utf8');

describe('primary navigation style isolation', () => {
    it('keeps the selected navigation item identifiable without the cyan underline', () => {
        expect(mainStyles).toContain('&.dc-tabs__item--is-scrollable-and-active::after');
        expect(mainStyles).toMatch(/&\.dc-tabs__item--is-scrollable-and-active::after\s*\{\s*display:\s*none;/);
    });

    it('applies scrollbar sizing only to the primary navigation header', () => {
        expect(mainStyles).toContain('.dc-tabs__list--main__tabs > .dc-themed-scrollbars-wrapper');
        expect(mainStyles).not.toMatch(/^\s*\.dc-themed-scrollbars-wrapper\s*\{/m);
    });

    it('gives Trading View and Journal non-shrinking, content-sized hit areas in the scroll rail', () => {
        expect(mainStyles).toMatch(
            /&#id-trading-view,\s*&#id-trading-journal\s*\{[\s\S]*?flex-shrink:\s*0;[\s\S]*?inline-size:\s*max-content;[\s\S]*?min-inline-size:\s*max-content;[\s\S]*?padding-inline:\s*1rem;/
        );
        expect(mainStyles).toMatch(/&#id-trading-journal > svg\s*\{\s*fill:\s*none;/);
    });

    it('uses one compact height through the navigation bar and selected item', () => {
        expect(mainStyles).toContain('--primary-navigation-height: 4rem');
        expect(mainStyles).toMatch(
            /&__list--main__tabs\s*\{[\s\S]*?height:\s*var\(--primary-navigation-height\);[\s\S]*?min-height:\s*var\(--primary-navigation-height\);/
        );
        expect(mainStyles).toMatch(
            /&__item--main__tabs\s*\{[\s\S]*?height:\s*var\(--primary-navigation-height\);[\s\S]*?min-height:\s*var\(--primary-navigation-height\);/
        );
        expect(mainStyles).toMatch(
            /\.dc-tabs__list--main__tabs > \.dc-themed-scrollbars-wrapper\s*\{[\s\S]*?height:\s*var\(--primary-navigation-height\);[\s\S]*?margin-bottom:\s*0;[\s\S]*?padding-bottom:\s*0;/
        );
    });
});
