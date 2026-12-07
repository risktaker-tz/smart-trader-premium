import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
const getActiveToken = (): string =>
	localStorage.getItem(premiumDerivKey('authToken')) ||
	localStorage.getItem(premiumDerivKey('session_token')) ||
	localStorage.getItem(premiumDerivKey('callback_token')) ||
	'';

export async function upsertUserActivity(isActive: boolean): Promise<void> {
	const token = getActiveToken();
	if (!token) return;

	try {
		const response = await fetch(`${process.env.PREMIUM_BASE_PATH || '/premium'}/api/user-activity`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${token}`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({ is_active: isActive }),
		});
		if (!response.ok) throw new Error('Activity update failed.');
	} catch (error) {
		// Activity telemetry must never interrupt authentication or logout.
		console.error('User activity update failed:', error);
	}
}
