import { fireEvent, render, screen } from '@testing-library/react';

import { premiumAdminAction } from '@/utils/premium/api';
import { AssistedMemberEmail } from '../AssistedMemberEmail';
import { MemberChangeQueue } from '../MemberChangeQueue';

jest.mock('@/utils/premium/api', () => ({ premiumAdminAction: jest.fn() }));

const send = premiumAdminAction as jest.Mock;
const request = {
    id: 'fixture-request',
    user_id: 'fixture-member',
    kind: 'deriv',
    state: 'ready_for_review',
    verified_deriv_ids: ['FIXTURE1234'],
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 60_000).toISOString(),
};

beforeEach(() => send.mockReset());

test('the review queue requires a reason and approves only the selected request', async () => {
    send.mockResolvedValueOnce({ ok: true, data: { requests: [request], total: 1 } })
        .mockResolvedValueOnce({ ok: true })
        .mockResolvedValueOnce({ ok: true, data: { requests: [], total: 0 } });
    render(<MemberChangeQueue />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review request' }));
    const approve = screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' });
    expect(approve.disabled).toBe(true);
    expect(screen.queryByText('FIXTURE1234')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason' }), { target: { value: ' Ownership reviewed ' } });
    fireEvent.click(approve);
    expect(await screen.findByText(/current account remains in use/i)).toBeTruthy();
    expect(send).toHaveBeenCalledWith('member_change_review', {
        id: request.id, decision: 'approved', reason: 'Ownership reviewed',
    });
});

test('assisted email changes create a review request, not a password reset or direct update', async () => {
    send.mockResolvedValue({ ok: true });
    render(<AssistedMemberEmail memberId='fixture-member' />);
    fireEvent.click(screen.getByText('Help change member email'));
    fireEvent.change(screen.getByRole('textbox', { name: /replacement email/i }), {
        target: { value: 'replacement@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit assisted request' }));
    expect(await screen.findByText(/must confirm both email addresses after approval/i)).toBeTruthy();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('member_change_assist_email', {
        user_id: 'fixture-member', email: 'replacement@example.test',
    });
});

test('admins can edit the persisted daily per-member limit without approving a request', async () => {
    send.mockResolvedValueOnce({ ok: true, data: { requests: [], total: 0, email_change_limit: 1 } })
        .mockResolvedValueOnce({ ok: true, data: { daily_email_change_limit: 2 } });
    render(<MemberChangeQueue />);
    const input = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Daily email changes per member' });
    expect(input.value).toBe('1');
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save email change limit' }));
    expect(await screen.findByText('Daily email change limit saved.')).toBeTruthy();
    expect(send).toHaveBeenCalledWith('member_email_policy_set', { daily_email_change_limit: 2 });
});

test('bulk approval is scoped to selected eligible rows, requires confirmation and reports exceptions', async () => {
    const candidate = { ...request, id: 'second-request', kind: 'email', member: { display_name: 'Member Two', email: 'two@example.test' } };
    const first = { ...request, member: { display_name: 'Member One', email: 'one@example.test' } };
    send.mockResolvedValueOnce({ ok: true, data: { requests: [first, candidate], total: 2, email_change_limit: 1 } })
        .mockResolvedValueOnce({ ok: true, data: { results: [{ id: first.id, outcome: 'updated' }, { id: candidate.id, outcome: 'no_longer_eligible' }] } })
        .mockResolvedValueOnce({ ok: true, data: { requests: [], total: 0, email_change_limit: 1 } });
    render(<MemberChangeQueue />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select eligible on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve selected' }));
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm bulk approval' });
    expect(submit.disabled).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('textbox', { name: 'Reason for this bulk decision' }), { target: { value: ' Verified both requests ' } });
    fireEvent.click(submit);
    expect(await screen.findByText('1 of 2 approved. 1 not changed.')).toBeTruthy();
    expect(screen.getByText('Member Two: No longer eligible')).toBeTruthy();
    expect(send).toHaveBeenCalledWith('member_change_review_bulk', {
        ids: [first.id, candidate.id], decision: 'approved', reason: 'Verified both requests',
    });
});

test('request type filtering reloads page one and clears selection', async () => {
    send.mockResolvedValue({ ok: true, data: { requests: [request], total: 1, email_change_limit: 1 } });
    render(<MemberChangeQueue />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select eligible on this page' }));
    expect(screen.getByText('1 selected')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Request type' }), { target: { value: 'deriv' } });
    expect(screen.queryByText('1 selected')).toBeNull();
    expect(send).toHaveBeenLastCalledWith('member_changes', { state: 'ready_for_review', page: 1, kind: 'deriv' });
});
