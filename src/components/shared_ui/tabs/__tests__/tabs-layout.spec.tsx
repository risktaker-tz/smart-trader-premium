import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Tabs from '../tabs';

jest.mock('../../themed-scrollbars/themed-scrollbars', () => ({
    __esModule: true, default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const panes = () => [
    <div key='home' id='test-home' label={<span>Home</span>}>Home content</div>,
    <div key='journal' id='test-journal' label={<span>Journal</span>}>Journal content</div>,
];

test('scrollable tabs do not request geometry for an underline they do not render', () => {
    const frame = jest.spyOn(window, 'requestAnimationFrame');
    try {
        const { rerender } = render(<Tabs is_scrollable top>{panes()}</Tabs>);
        rerender(<Tabs is_scrollable top>{panes()}</Tabs>);
        fireEvent.click(screen.getByText('Journal'));
        expect(screen.getByText('Journal content')).toBeVisible();
        expect(frame).not.toHaveBeenCalled();
    } finally { frame.mockRestore(); }
});

test('regular tabs batch underline geometry to a single frame and still change content', () => {
    const callbacks: FrameRequestCallback[] = [];
    const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { callbacks.push(cb); return callbacks.length; });
    const rect = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect');
    try {
        const { rerender } = render(<Tabs top>{panes()}</Tabs>);
        rerender(<Tabs top>{panes()}</Tabs>);
        fireEvent.click(screen.getByText('Journal'));
        expect(frame).toHaveBeenCalledTimes(1);
        expect(rect).not.toHaveBeenCalled();
        act(() => callbacks[0](0));
        expect(rect).toHaveBeenCalledTimes(2);
        expect(screen.getByText('Journal content')).toBeVisible();
    } finally { frame.mockRestore(); rect.mockRestore(); }
});
