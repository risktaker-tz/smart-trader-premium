type TStatesListItem = {
    text?: string;
    value?: string;
};

export const getLocation = (location_list: TStatesListItem[], value: string, type: keyof TStatesListItem) => {
    if (!value || !location_list.length) return '';
    const location_obj = location_list.find(
        location => location[type === 'text' ? 'value' : 'text']?.toLowerCase() === value.toLowerCase()
    );

    return location_obj?.[type] ?? '';
};
