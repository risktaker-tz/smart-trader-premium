import React from 'react';
import classNames from 'classnames';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';

type FlyoutBlockProps = {
    block_node: Element;
    should_hide_display_name?: boolean;
};

const FlyoutBlock = observer(({ block_node, should_hide_display_name }: FlyoutBlockProps) => {
    const { flyout } = useStore();
    const { initBlockWorkspace } = flyout;

    // The runtime stores the mounted block element here (the initial `useRef` value
    // is unused); typed as an element-or-null slot (type-level only).
    let el_block_workspace = React.useRef() as unknown as HTMLElement | null;

    React.useEffect(() => {
        initBlockWorkspace(el_block_workspace!, block_node);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <div
            ref={el => (el_block_workspace = el)}
            className={classNames({
                'flyout__block-workspace--center': should_hide_display_name,
                'flyout__block-workspace--top': !should_hide_display_name,
            })}
            data-testid='flyout-block-workspace'
        />
    );
});

export default FlyoutBlock;
