import React, { useState } from 'react';
import { observer } from 'mobx-react-lite';
import { localize } from '@deriv-com/translations';
import { verifyAdminCredentials } from '@/utils/supabase/bots';
import { setAdminSession } from '@/utils/supabase/adminSession';
import Button from '@/components/shared_ui/button';
import Text from '@/components/shared_ui/text';
import '../admin.scss';

type TAdminLoginProps = {
    onLoginSuccess: () => void;
};

const AdminLogin = observer(({ onLoginSuccess }: TAdminLoginProps) => {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);

        try {
            const result = await verifyAdminCredentials(username, password);
            if (result.success) {
                // New hardened projects receive an RPC-backed session token in verifyAdminCredentials.
                // Legacy projects keep this UI marker only long enough to apply the hardening migration.
                if (!sessionStorage.getItem('admin_session_token')) {
                    setAdminSession(username);
                }
                onLoginSuccess();
            } else {
                if (result.rateLimited) {
                    setError(localize('Login has been temporarily disabled due to too many failed attempts. Please contact an administrator to reset your account.'));
                } else {
                    const attemptsLeft = result.remainingAttempts !== undefined ? result.remainingAttempts : null;
                    if (attemptsLeft !== null && attemptsLeft > 0) {
                        setError(localize(`Invalid username or password. ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} remaining before account lockout.`));
                    } else {
                        setError(localize('Invalid username or password.'));
                    }
                }
            }
        } catch (err) {
            console.error('Login error:', err);
            setError(localize('Failed to verify credentials. Please try again.'));
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className='admin-login'>
            <div className='admin-login__container'>
                <Text as='h1' size='l' weight='bold' className='admin-login__title'>
                    {localize('Admin Login')}
                </Text>
                <form onSubmit={handleSubmit} className='admin-login__form'>
                    <div className='admin-login__field'>
                        <input
                            type='text'
                            name='username'
                            value={username}
                            onChange={e => setUsername(e.target.value)}
                            placeholder={localize('Username')}
                            required
                            className='admin-login__input-field'
                            autoComplete='username'
                        />
                    </div>
                    <div className='admin-login__field'>
                        <input
                            type='password'
                            name='password'
                            value={password}
                            onChange={e => setPassword(e.target.value)}
                            placeholder={localize('Password')}
                            required
                            className='admin-login__input-field'
                            autoComplete='current-password'
                        />
                    </div>
                    {error && (
                        <Text as='p' size='xs' className='admin-login__error'>
                            {error}
                        </Text>
                    )}
                    <Button
                        type='submit'
                        text={isLoading ? localize('Logging in...') : localize('Login')}
                        primary
                        large
                        has_effect
                        is_loading={isLoading}
                        disabled={!username || !password || isLoading}
                        className='admin-login__button'
                    />
                </form>
            </div>
        </div>
    );
});

export default AdminLogin;
