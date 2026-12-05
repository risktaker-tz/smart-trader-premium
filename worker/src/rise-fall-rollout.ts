export interface RiseFallRolloutEnv {
    RISE_FALL_DEMO_MEMBER?: string;
    RISE_FALL_DEMO_LOGIN?: string;
}

export interface RiseFallDemoRollout {
    member: string;
    login: string;
}

export function getDemoRollout(env?: RiseFallRolloutEnv): RiseFallDemoRollout | null {
    const member = env?.RISE_FALL_DEMO_MEMBER;
    const login = env?.RISE_FALL_DEMO_LOGIN;
    return member && login ? { member, login } : null;
}

export function canStartDemoRollout(rollout: RiseFallDemoRollout, account: {
    member: string;
    login: string;
    isVirtual: boolean;
    tradeLimit: number;
}) {
    return account.member === rollout.member && account.login === rollout.login && account.isVirtual === true &&
        Number.isSafeInteger(account.tradeLimit) && account.tradeLimit >= 1 && account.tradeLimit <= 2;
}
