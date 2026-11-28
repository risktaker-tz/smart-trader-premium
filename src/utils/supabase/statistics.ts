import { adminRpc } from './adminApi';

export type TStatistics = {
	id: number;
	total_users: number;
	active_users: number;
	inactive_users: number;
	updated_at: string;
};

export async function getStatistics(): Promise<TStatistics | null> {
	const { data, error } = await adminRpc<TStatistics>('admin_get_user_statistics');
	if (error) {
		// eslint-disable-next-line no-console
		console.error('getStatistics error:', error);
		return null;
	}
	return data as TStatistics;
}

export async function refreshStatistics(): Promise<void> {
	const { error } = await adminRpc<TStatistics>('admin_get_user_statistics');
	if (error) {
		// eslint-disable-next-line no-console
		console.error('refreshStatistics error:', error);
	}
}
