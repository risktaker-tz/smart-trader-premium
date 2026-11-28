import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(__dirname, '../..');
const sources = ['migrations', 'supabase/migrations'].flatMap(directory =>
    fs.readdirSync(path.join(root, directory)).filter(name => name.endsWith('.sql')).map(name => ({
        name: `${directory}/${name}`,
        sql: fs.readFileSync(path.join(root, directory, name), 'utf8').replace(/--[^\n]*/g, ''),
    }))
);
const creations = sources.flatMap(source => [...source.sql.matchAll(
    /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi
)].map(match => ({ ...source, table: match[1] })));

describe('explicit Data API grants after automatic grants are removed', () => {
    test.each(creations)('$name: $table declares backend grants and RLS in its creation migration', ({ sql, table }) => {
        expect(sql).toMatch(new RegExp(
            `grant\\s+(?:all(?:\\s+privileges)?|select\\s*,\\s*insert\\s*,\\s*update\\s*,\\s*delete)\\s+on\\s+(?:table\\s+)?public\\.${table}\\s+to\\s+service_role\\s*;`, 'i'
        ));
        expect(sql).toMatch(new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`, 'i'));
        if (['app_settings', 'bot_categories', 'bots_data', 'community_links', 'competition_prizes', 'competitions'].includes(table)) {
            expect(sql).toMatch(new RegExp(`grant\\s+select\\s+on\\s+(?:table\\s+)?public\\.${table}\\s+to\\s+anon,\\s*authenticated`, 'i'));
        }
    });

    test('the public read allowlist remains exactly the existing six read models', () => {
        const cutover = sources.find(source => source.name === 'migrations/020_privileged_api_cutover.sql').sql;
        const reads = [...cutover.matchAll(/grant\s+select\s+on\s+table\s+public\.(\w+)\s+to\s+anon,\s*authenticated/gi)].map(match => match[1]).sort();
        expect(reads).toEqual(['app_settings', 'bot_categories', 'bots_data', 'community_links', 'competition_prizes', 'competitions']);
        expect(cutover).toMatch(/revoke all on all tables in schema public from anon, authenticated/i);
    });
});
