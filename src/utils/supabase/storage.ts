import { supabase } from './client';
import { adminRpc } from './adminApi';

type TSignedBotUpload = {
    path: string;
    token: string;
    publicUrl: string;
};

export const uploadBotFile = async (
    file: File,
    bot_id: string
): Promise<string | null> => {
    try {
        if (!/\.xml$/i.test(file.name) || file.size < 1 || file.size > 5 * 1024 * 1024) return null;
        const { data: upload, error: authorizationError } = await adminRpc<TSignedBotUpload>('create_bot_upload', {
            bot_id,
            file_name: file.name,
            file_size: file.size,
        });
        if (authorizationError || !upload?.path || !upload.token || !upload.publicUrl) {
            throw authorizationError || new Error('Unable to authorize bot upload.');
        }

        const { error } = await supabase.storage
            .from('bots')
            .uploadToSignedUrl(upload.path, upload.token, file, {
                cacheControl: '3600',
                contentType: 'application/xml',
            });

        if (error) {
            console.error('Error uploading bot file:', error);
            throw error;
        }

        return upload.publicUrl;
    } catch (error) {
        console.error('Failed to upload bot file:', error);
        return null;
    }
};

/**
 * Delete a bot file from storage
 */
export const deleteBotFile = async (fileUrl: string): Promise<boolean> => {
    try {
        // Extract the file name from the URL
        // URL format: https://project.supabase.co/storage/v1/object/public/bots/filename.ext
        let fileName = '';
        
        // Try to extract from /bots/ in the URL
        const botsIndex = fileUrl.indexOf('/bots/');
        if (botsIndex !== -1) {
            const pathAfterBucket = fileUrl.substring(botsIndex + '/bots/'.length);
            // Remove any query parameters
            fileName = pathAfterBucket.split('?')[0].split('#')[0];
        } else {
            // Fallback: try to extract just the filename from the end of the URL
            const urlParts = fileUrl.split('/');
            fileName = urlParts[urlParts.length - 1].split('?')[0].split('#')[0];
        }

        if (!fileName) {
            console.error('Failed to extract file name from URL:', fileUrl);
            return false;
        }

        const { data, error } = await adminRpc<boolean>('delete_bot_upload', { path: fileName });
        if (error) throw error;
        return data === true;
    } catch (error) {
        console.error('Failed to delete bot file:', error);
        return false;
    }
};
