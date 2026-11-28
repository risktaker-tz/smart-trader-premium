-- Extend community links without changing existing rows or public read behavior.
alter table public.community_links
    add column if not exists link_type text,
    add column if not exists label text,
    add column if not exists icon_url text;

update public.community_links
set link_type = case
    when platform = 'whatsapp' then 'group'
    when platform = 'telegram' then 'channel'
    when platform in ('email', 'phone') then 'personal'
    else 'page'
end
where link_type is null;

alter table public.community_links
    alter column link_type set default 'page',
    alter column link_type set not null;

alter table public.community_links
    drop constraint if exists community_links_platform_check;

alter table public.community_links
    add constraint community_links_platform_check
    check (platform in (
        'whatsapp', 'telegram', 'tiktok', 'facebook', 'youtube', 'twitter', 'instagram',
        'linkedin', 'discord', 'threads', 'reddit', 'pinterest', 'snapchat',
        'website', 'email', 'phone', 'custom'
    ));

alter table public.community_links
    drop constraint if exists community_links_link_type_check;

alter table public.community_links
    add constraint community_links_link_type_check
    check (link_type in ('personal', 'group', 'channel', 'page', 'support', 'custom'));

alter table public.community_links
    drop constraint if exists community_links_label_length_check;

alter table public.community_links
    add constraint community_links_label_length_check
    check (label is null or char_length(label) <= 120);

alter table public.community_links
    drop constraint if exists community_links_icon_url_length_check;

alter table public.community_links
    add constraint community_links_icon_url_length_check
    check (icon_url is null or char_length(icon_url) <= 350000);

create or replace function public.admin_add_community_link(p_session_token text, p_link jsonb)
returns public.community_links as $$
declare
    v_link public.community_links;
begin
    perform public.require_admin_session(p_session_token);

    insert into public.community_links (
        platform,
        url,
        link_type,
        label,
        icon_url,
        display_order,
        is_active
    )
    values (
        nullif(trim(p_link->>'platform'), ''),
        nullif(trim(p_link->>'url'), ''),
        coalesce(nullif(trim(p_link->>'link_type'), ''), 'page'),
        nullif(left(trim(p_link->>'label'), 120), ''),
        nullif(trim(p_link->>'icon_url'), ''),
        coalesce((p_link->>'display_order')::int, 0),
        coalesce((p_link->>'is_active')::boolean, true)
    )
    returning * into v_link;

    return v_link;
end;
$$ language plpgsql security definer set search_path = public;

create or replace function public.admin_update_community_link(
    p_session_token text,
    p_id uuid,
    p_updates jsonb
)
returns boolean as $$
begin
    perform public.require_admin_session(p_session_token);

    update public.community_links
    set
        platform = case
            when p_updates ? 'platform' then nullif(trim(p_updates->>'platform'), '')
            else platform
        end,
        url = case
            when p_updates ? 'url' then nullif(trim(p_updates->>'url'), '')
            else url
        end,
        link_type = case
            when p_updates ? 'link_type' then coalesce(nullif(trim(p_updates->>'link_type'), ''), 'page')
            else link_type
        end,
        label = case
            when p_updates ? 'label' then nullif(left(trim(p_updates->>'label'), 120), '')
            else label
        end,
        icon_url = case
            when p_updates ? 'icon_url' then nullif(trim(p_updates->>'icon_url'), '')
            else icon_url
        end,
        display_order = case
            when p_updates ? 'display_order' then (p_updates->>'display_order')::int
            else display_order
        end,
        is_active = case
            when p_updates ? 'is_active' then (p_updates->>'is_active')::boolean
            else is_active
        end,
        updated_at = now()
    where id = p_id;

    return found;
end;
$$ language plpgsql security definer set search_path = public;

revoke all on function public.admin_add_community_link(text, jsonb) from public, anon, authenticated;
revoke all on function public.admin_update_community_link(text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_add_community_link(text, jsonb) to service_role;
grant execute on function public.admin_update_community_link(text, uuid, jsonb) to service_role;
