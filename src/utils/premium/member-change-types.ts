export type TMemberChangeState =
    | 'awaiting_proof'
    | 'ready_for_review'
    | 'approved'
    | 'rejected'
    | 'completed'
    | 'expired'
    | 'canceled';

export const memberChangeStateLabel: Record<TMemberChangeState, string> = {
    awaiting_proof: 'Awaiting verification',
    ready_for_review: 'Ready for review',
    approved: 'Approved, not yet applied',
    rejected: 'Rejected',
    completed: 'Completed',
    expired: 'Expired',
    canceled: 'Canceled',
};

export type TMemberChange = {
    id: string;
    kind: 'email' | 'deriv';
    state: TMemberChangeState;
    requested_email: string | null;
    created_at: string;
    expires_at: string;
    review_reason: string | null;
    completed_at: string | null;
    last_mail_attempt_at?: string | null;
};
