import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { generateSignupURL } from '../config';
import { generateDerivOAuthUrl } from '@/utils/deriv-oauth';
import { CookieStorage, isStorageSupported, LocalStore } from '../storage/storage';

export const redirectToLogin = (is_logged_in: boolean, language: string, has_params = true, redirect_delay = 0) => {
    if (!is_logged_in && isStorageSupported(sessionStorage)) {
        const l = window.location;
        const redirect_url = has_params ? window.location.href : `${l.protocol}//${l.host}${l.pathname}`;
        sessionStorage.setItem(premiumDerivKey('redirect_url'), redirect_url);
        setTimeout(async () => {
            const new_href = await loginUrl({ language });
            window.location.href = new_href;
        }, redirect_delay);
    }
};

export const redirectToSignUp = () => {
    window.open(generateSignupURL(), '_blank', 'noopener,noreferrer');
};

type TLoginUrl = {
    language: string;
};

export const loginUrl = async ({ language }: TLoginUrl) => {
    LocalStore.get(premiumDerivKey('config.server_url'));
    const signup_device_cookie = new (CookieStorage as any)('signup_device');
    const signup_device = signup_device_cookie.get('signup_device');
    const date_first_contact_cookie = new (CookieStorage as any)('date_first_contact');
    const date_first_contact = date_first_contact_cookie.get('date_first_contact');

    const oauth_url = new URL(await generateDerivOAuthUrl());
    oauth_url.searchParams.set('l', language);

    if (signup_device) {
        oauth_url.searchParams.set('signup_device', signup_device);
    }

    if (date_first_contact) {
        oauth_url.searchParams.set('date_first_contact', date_first_contact);
    }

    return oauth_url.toString();
};
