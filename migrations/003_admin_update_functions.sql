-- Migration: Create admin update RPC functions
-- Description: Secure functions for updating admin username and password
-- Created: 2026-01-25

-- Function to verify admin password and update to new password
CREATE OR REPLACE FUNCTION public.fn_update_admin_password(
    p_username TEXT,
    p_old_password TEXT,
    p_new_password TEXT
)
RETURNS JSON AS $$
DECLARE
    v_stored_password TEXT;
    v_result JSON;
BEGIN
    -- Get the current password for the admin
    SELECT password INTO v_stored_password
    FROM public.admin
    WHERE username = p_username;
    
    -- Check if admin exists
    IF v_stored_password IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Admin not found');
    END IF;
    
    -- Verify old password matches
    IF v_stored_password != p_old_password THEN
        RETURN json_build_object('success', false, 'error', 'Incorrect current password');
    END IF;
    
    -- Update to new password
    UPDATE public.admin
    SET password = p_new_password
    WHERE username = p_username;
    
    RETURN json_build_object('success', true, 'message', 'Password updated successfully');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Function to verify admin password and update username
CREATE OR REPLACE FUNCTION public.fn_update_admin_username(
    p_current_username TEXT,
    p_new_username TEXT,
    p_password TEXT
)
RETURNS JSON AS $$
DECLARE
    v_stored_password TEXT;
    v_existing_user TEXT;
BEGIN
    -- Get the current password for the admin
    SELECT password INTO v_stored_password
    FROM public.admin
    WHERE username = p_current_username;
    
    -- Check if admin exists
    IF v_stored_password IS NULL THEN
        RETURN json_build_object('success', false, 'error', 'Admin not found');
    END IF;
    
    -- Verify password matches
    IF v_stored_password != p_password THEN
        RETURN json_build_object('success', false, 'error', 'Incorrect password');
    END IF;
    
    -- Check if new username already exists
    SELECT username INTO v_existing_user
    FROM public.admin
    WHERE username = p_new_username;
    
    IF v_existing_user IS NOT NULL THEN
        RETURN json_build_object('success', false, 'error', 'Username already exists');
    END IF;
    
    -- Update username
    UPDATE public.admin
    SET username = p_new_username
    WHERE username = p_current_username;
    
    RETURN json_build_object('success', true, 'message', 'Username updated successfully');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION public.fn_update_admin_password(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_admin_username(TEXT, TEXT, TEXT) TO anon, authenticated;
