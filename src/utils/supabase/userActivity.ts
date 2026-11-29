const getActiveToken = (): string =>
	localStorage.getItem('authToken') ||
	localStorage.getItem('session_token') ||
	localStorage.getItem('callback_token') ||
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
