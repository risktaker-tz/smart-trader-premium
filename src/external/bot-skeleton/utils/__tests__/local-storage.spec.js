import {
    ACTIVE_WORKSPACE_SESSION_KEY,
    findWorkspaceForSuccessfulRun,
    getLatestWorkspace,
    getSessionWorkspace,
    getUsedWorkspaces,
    getWorkspaceStrategySignature,
    removeDuplicateUsedWorkspaces,
    setSessionWorkspaceId,
} from '../workspace-selection';

describe('recent workspace restoration', () => {
    it('restores the newest edited UNSAVED bot instead of falling back to default', () => {
        const latest = getLatestWorkspace([
            { id: 'saved', save_type: 'local', timestamp: 10, xml: '<xml id="saved" />' },
            { id: 'edited', save_type: 'unsaved', timestamp: 20, xml: '<xml id="edited" />' },
        ]);

        expect(latest).toMatchObject({ id: 'edited', save_type: 'unsaved' });
    });

    it('ignores corrupt entries without XML', () => {
        expect(getLatestWorkspace([{ id: 'broken', save_type: 'unsaved', timestamp: 30 }])).toBeNull();
    });

    it('starts a new browser session from the default workspace', () => {
        const storage = { getItem: jest.fn(() => null) };
        const selected = getSessionWorkspace(
            [{ id: 'latest', save_type: 'unsaved', timestamp: 30, xml: '<xml />' }],
            storage
        );

        expect(selected).toBeNull();
        expect(storage.getItem).toHaveBeenCalledWith(ACTIVE_WORKSPACE_SESSION_KEY);
    });

    it('restores only the workspace active in the same browser session', () => {
        const storage = { getItem: jest.fn(() => 'active') };
        const selected = getSessionWorkspace(
            [
                { id: 'newer', timestamp: 50, xml: '<xml id="newer" />' },
                { id: 'active', timestamp: 10, xml: '<xml id="active" />' },
            ],
            storage
        );

        expect(selected).toMatchObject({ id: 'active' });
    });

    it('updates and clears the active workspace session pointer', () => {
        const storage = { setItem: jest.fn(), removeItem: jest.fn() };

        setSessionWorkspaceId('bot-1', storage);
        setSessionWorkspaceId('', storage);

        expect(storage.setItem).toHaveBeenCalledWith(ACTIVE_WORKSPACE_SESSION_KEY, 'bot-1');
        expect(storage.removeItem).toHaveBeenCalledWith(ACTIVE_WORKSPACE_SESSION_KEY);
    });

    it('shows only workspaces that completed a successful purchase', () => {
        expect(
            getUsedWorkspaces([
                { id: 'draft', has_run: false, xml: '<xml />' },
                { id: 'legacy-draft', xml: '<xml />' },
                { id: 'used', has_run: true, xml: '<xml />' },
            ])
        ).toEqual([{ id: 'used', has_run: true, xml: '<xml />' }]);
    });

    it('updates a stable bot record and deduplicates an identical successfully used bot', () => {
        const workspaces = [
            { id: 'used', has_run: true, xml: '<xml id="same"><field name="MODE">normal</field></xml>' },
            { id: 'draft', has_run: false, xml: '<xml id="draft" />' },
        ];

        expect(findWorkspaceForSuccessfulRun(workspaces, 'used', '<xml id="changed" />')).toBe(0);
        expect(
            findWorkspaceForSuccessfulRun(
                workspaces,
                'new-id',
                '<xml id="regenerated"><field name="MODE">normal</field></xml>'
            )
        ).toBe(0);
        expect(
            findWorkspaceForSuccessfulRun(
                workspaces,
                'new-id',
                '<xml id="new"><field name="MODE">hedging</field></xml>'
            )
        ).toBe(-1);
    });

    it('deduplicates the same strategy when Blockly regenerates IDs and canvas coordinates', () => {
        const firstXml =
            '<xml id="workspace-a"><block type="trade_definition" id="block-a" x="12" y="24"><field name="MODE">normal</field></block></xml>';
        const reloadedXml =
            '<xml id="workspace-b"><block y="90" type="trade_definition" x="55" id="block-b"><field name="MODE">normal</field></block></xml>';
        const changedXml =
            '<xml><block type="trade_definition"><field name="MODE">hedging</field></block></xml>';

        expect(getWorkspaceStrategySignature(firstXml)).toBe(getWorkspaceStrategySignature(reloadedXml));
        expect(getWorkspaceStrategySignature(firstXml)).not.toBe(getWorkspaceStrategySignature(changedXml));
        expect(findWorkspaceForSuccessfulRun([{ id: 'used', has_run: true, xml: firstXml }], 'new-id', reloadedXml)).toBe(
            0
        );
    });

    it('removes older duplicate used records while preserving the active bot identity', () => {
        const xml = '<xml><block type="trade_definition"><field name="MODE">normal</field></block></xml>';
        const strategySignature = getWorkspaceStrategySignature(xml);

        expect(
            removeDuplicateUsedWorkspaces(
                [
                    { id: 'older-copy', has_run: true, xml },
                    { id: 'active-copy', has_run: true, xml, strategy_signature: strategySignature },
                    { id: 'different', has_run: true, xml: xml.replace('normal', 'hedging') },
                ],
                'active-copy',
                strategySignature
            ).map(workspace => workspace.id)
        ).toEqual(['active-copy', 'different']);
    });
});
