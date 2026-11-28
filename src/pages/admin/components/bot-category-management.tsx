import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import { TBotCategory } from '@/types/bot';
import {
    archiveBotCategory,
    createBotCategory,
    deleteBotCategory,
    fetchAllBotCategories,
} from '@/utils/supabase/bots';
import { localize } from '@deriv-com/translations';
import '../admin.scss';

const BotCategoryManagement = observer(() => {
    const [categories, setCategories] = useState<TBotCategory[]>([]);
    const [categoryName, setCategoryName] = useState('');
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);

    const loadCategories = async () => {
        setIsLoading(true);
        try {
            setCategories(await fetchAllBotCategories());
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        loadCategories();
    }, []);

    const handleCreate = async () => {
        const name = categoryName.trim();
        if (!name) return;

        setIsSaving(true);
        try {
            await createBotCategory(name);
            setCategoryName('');
            botNotification(localize('Category added successfully.'), undefined, {
                className: 'success-toast',
            });
            loadCategories();
        } catch (error) {
            console.error('Failed to add category:', error);
            botNotification(localize('Failed to add category.'), undefined, {
                className: 'error-toast',
            });
        } finally {
            setIsSaving(false);
        }
    };

    const handleArchive = async (category: TBotCategory) => {
        try {
            await archiveBotCategory(category.id, !category.is_archived);
            botNotification(
                category.is_archived
                    ? localize('Category unarchived successfully.')
                    : localize('Category archived successfully.'),
                undefined,
                { className: 'success-toast' }
            );
            loadCategories();
        } catch (error) {
            console.error('Failed to update category:', error);
            botNotification(localize('Failed to update category.'), undefined, {
                className: 'error-toast',
            });
        }
    };

    const handleDelete = async (category: TBotCategory) => {
        if (!confirm(localize('Delete this category? Bots inside it will move to no category.'))) return;

        try {
            await deleteBotCategory(category.id);
            botNotification(localize('Category deleted successfully.'), undefined, {
                className: 'success-toast',
            });
            loadCategories();
        } catch (error) {
            console.error('Failed to delete category:', error);
            botNotification(localize('Failed to delete category.'), undefined, {
                className: 'error-toast',
            });
        }
    };

    return (
        <div className='admin-management'>
            <div className='admin-management__header'>
                <div>
                    <Text as='h2' size='l' weight='bold' className='admin-management__title'>
                        {localize('Bot Categories')}
                    </Text>
                    <Text as='p' size='xs' color='less-prominent'>
                        {localize('Public Free Bots update automatically when categories are added, archived, or deleted.')}
                    </Text>
                </div>
            </div>

            <div className='admin-management__category-create'>
                <Input
                    type='text'
                    label={localize('New Category')}
                    value={categoryName}
                    onChange={e => setCategoryName(e.target.value)}
                    placeholder={localize('Category name')}
                    className='admin-form__input'
                />
                <Button
                    text={localize('Add Category')}
                    onClick={handleCreate}
                    primary
                    has_effect
                    is_loading={isSaving}
                    disabled={!categoryName.trim() || isSaving}
                />
            </div>

            {isLoading ? (
                <div className='admin-management__loading'>
                    <Text as='p'>{localize('Loading categories...')}</Text>
                </div>
            ) : (
                <div className='admin-management__category-list'>
                    {categories.map(category => (
                        <div key={category.id} className='admin-management__category-row'>
                            <div>
                                <Text as='p' size='s' weight='bold'>
                                    {category.category_name}
                                </Text>
                                <Text as='p' size='xs' color={category.is_archived ? 'less-prominent' : 'prominent'}>
                                    {category.is_archived ? localize('Archived') : localize('Active')}
                                </Text>
                            </div>
                            <div className='admin-management__actions'>
                                <Button
                                    text={category.is_archived ? localize('Unarchive') : localize('Archive')}
                                    onClick={() => handleArchive(category)}
                                    tertiary
                                    small
                                    has_effect
                                />
                                <Button
                                    text={localize('Delete')}
                                    onClick={() => handleDelete(category)}
                                    transparent
                                    small
                                    has_effect
                                    className='admin-management__delete-button'
                                />
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
});

export default BotCategoryManagement;
