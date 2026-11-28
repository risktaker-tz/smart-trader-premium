import React, { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { botNotification } from '@/components/bot-notification/bot-notification';
import Button from '@/components/shared_ui/button';
import Input from '@/components/shared_ui/input';
import Text from '@/components/shared_ui/text';
import { TBotCategory, TBotData, TBotFormData } from '@/types/bot';
import { createBot, createBotCategory, fetchActiveBotCategories, fetchAllBots, updateBot } from '@/utils/supabase/bots';
import { deleteBotFile, uploadBotFile } from '@/utils/supabase/storage';
import { localize } from '@deriv-com/translations';
import '../admin.scss';

type TBotFormProps = {
    bot?: TBotData | null;
    onSuccess: () => void;
    onCancel?: () => void;
};

const BotForm = observer(({ bot, onSuccess, onCancel }: TBotFormProps) => {
    const isEditing = !!bot;
    const [formData, setFormData] = useState<TBotFormData>({
        bot_id: bot?.bot_id || '',
        bot_name: bot?.bot_name || '',
        bot_description: bot?.bot_description || '',
        category_id: bot?.category_id || null,
        bot_file_url: bot?.bot_file_url || '',
    });
    const [botFile, setBotFile] = useState<File | null>(null);
    const [categories, setCategories] = useState<TBotCategory[]>([]);
    const [newCategoryName, setNewCategoryName] = useState('');
    const [isAddingCategory, setIsAddingCategory] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const botFileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const prepareForm = async () => {
            const [loadedCategories, loadedBots] = await Promise.all([fetchActiveBotCategories(), fetchAllBots()]);
            setCategories(loadedCategories);

            if (!isEditing) {
                const activeNumericIds = loadedBots
                    .filter(currentBot => !currentBot.is_archived)
                    .map(currentBot => Number(currentBot.bot_id))
                    .filter(Number.isFinite);
                let nextId = 1;

                while (activeNumericIds.includes(nextId)) {
                    nextId += 1;
                }

                setFormData(prev => ({
                    ...prev,
                    bot_id: prev.bot_id || String(nextId),
                    category_id: prev.category_id || loadedCategories[0]?.id || null,
                }));
            }
        };

        prepareForm();
    }, [isEditing]);

    const handleInputChange = (field: keyof TBotFormData, value: string) => {
        setFormData(prev => ({ ...prev, [field]: value }));
    };

    const handleAddCategory = async () => {
        const categoryName = newCategoryName.trim();
        if (!categoryName) return;

        setIsAddingCategory(true);
        try {
            const category = await createBotCategory(categoryName);
            if (category) {
                setCategories(prev => [...prev, category].sort((a, b) => a.display_order - b.display_order));
                setFormData(prev => ({ ...prev, category_id: category.id }));
                setNewCategoryName('');
                botNotification(localize('Category added successfully.'), undefined, {
                    className: 'success-toast',
                });
            }
        } catch (error) {
            console.error('Failed to add category:', error);
            botNotification(localize('Failed to add category. Please check the database migration.'), undefined, {
                className: 'error-toast',
            });
        } finally {
            setIsAddingCategory(false);
        }
    };

    const handleBotFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            if (!file.name.endsWith('.xml')) {
                botNotification(localize('Please select an XML file.'), undefined, {
                    className: 'error-toast',
                });
                return;
            }
            // Check file size (5MB limit)
            const maxSize = 5 * 1024 * 1024; // 5MB in bytes
            if (file.size > maxSize) {
                botNotification(localize('File size exceeds 5MB limit. Please choose a smaller file.'), undefined, {
                    className: 'error-toast',
                });
                return;
            }
            setBotFile(file);
        }
    };

    const handleBotFileDrop = (e: React.DragEvent) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (file && file.name.endsWith('.xml')) {
            // Check file size (5MB limit)
            const maxSize = 5 * 1024 * 1024; // 5MB in bytes
            if (file.size > maxSize) {
                botNotification(localize('File size exceeds 5MB limit. Please choose a smaller file.'), undefined, {
                    className: 'error-toast',
                });
                return;
            }
            setBotFile(file);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isEditing && !botFile) {
            botNotification(localize('Please upload a bot XML file.'), undefined, {
                className: 'error-toast',
            });
            return;
        }
        setIsSubmitting(true);

        let uploadedBotFileUrl: string | null = null;

        try {
            let botFileUrl: string | null | undefined = formData.bot_file_url;

            // Upload bot file if new file selected
            if (botFile) {
                botFileUrl = await uploadBotFile(botFile, formData.bot_id);
                if (!botFileUrl) {
                    throw new Error('Failed to upload bot file');
                }
                uploadedBotFileUrl = botFileUrl;
            }
            if (!botFileUrl) {
                botNotification(localize('Bot file is required.'), undefined, {
                    className: 'error-toast',
                });
                return;
            }

            const submitData: TBotFormData = {
                ...formData,
                bot_file_url: botFileUrl,
            };

            if (isEditing) {
                await updateBot(bot.bot_id, submitData);
                if (uploadedBotFileUrl && bot.bot_file_url && bot.bot_file_url !== uploadedBotFileUrl) {
                    void deleteBotFile(bot.bot_file_url);
                }
                botNotification(localize('Bot updated successfully!'), undefined, {
                    className: 'success-toast',
                });
            } else {
                await createBot(submitData);
                botNotification(localize('Bot created successfully!'), undefined, {
                    className: 'success-toast',
                });
            }

            onSuccess();
        } catch (error) {
            if (uploadedBotFileUrl) {
                await deleteBotFile(uploadedBotFileUrl);
            }
            console.error('Error submitting bot:', error);
            botNotification(
                localize(isEditing ? 'Failed to update bot. Please try again.' : 'Failed to create bot. Please try again.'),
                undefined,
                {
                    className: 'error-toast',
                }
            );
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className='admin-form'>
            <div className='admin-form__section'>
                <Text as='h2' size='m' weight='bold' className='admin-form__section-title'>
                    {localize('Bot Information')}
                </Text>
                <Input
                    type='text'
                    label={localize('Bot ID')}
                    value={formData.bot_id}
                    onChange={e => handleInputChange('bot_id', e.target.value)}
                    placeholder={localize('Auto generated bot number')}
                    required
                    disabled={isEditing}
                    className='admin-form__input'
                />
                <Input
                    type='text'
                    label={localize('Bot Name')}
                    value={formData.bot_name}
                    onChange={e => handleInputChange('bot_name', e.target.value)}
                    placeholder={localize('Enter bot name')}
                    required
                    className='admin-form__input'
                />
                <label className='admin-form__field'>
                    <Text as='p' size='xs' weight='bold'>
                        {localize('Bot Description')}
                    </Text>
                    <textarea
                        className='admin-form__textarea'
                        value={formData.bot_description || ''}
                        onChange={e => handleInputChange('bot_description', e.target.value)}
                        placeholder={localize('Explain what this bot does and when users should use it.')}
                        rows={4}
                    />
                </label>
                <label className='admin-form__field'>
                    <Text as='p' size='xs' weight='bold'>
                        {localize('Bot Category')}
                    </Text>
                    <select
                        className='admin-form__select'
                        value={formData.category_id || ''}
                        onChange={e => setFormData(prev => ({ ...prev, category_id: e.target.value || null }))}
                    >
                        <option value=''>{localize('Select category')}</option>
                        {categories.map(category => (
                            <option key={category.id} value={category.id}>
                                {category.category_name}
                            </option>
                        ))}
                    </select>
                </label>
                <div className='admin-form__inline'>
                    <Input
                        type='text'
                        label={localize('Add Custom Category')}
                        value={newCategoryName}
                        onChange={e => setNewCategoryName(e.target.value)}
                        placeholder={localize('Category name')}
                        className='admin-form__input'
                    />
                    <Button
                        text={localize('Add')}
                        onClick={handleAddCategory}
                        secondary
                        has_effect
                        disabled={!newCategoryName.trim() || isAddingCategory}
                        is_loading={isAddingCategory}
                    />
                </div>
            </div>

            <div className='admin-form__section'>
                <Text as='h2' size='m' weight='bold' className='admin-form__section-title'>
                    {localize('Bot XML File')}
                </Text>
                <div
                    className='admin-form__upload-area'
                    onDrop={handleBotFileDrop}
                    onDragOver={e => e.preventDefault()}
                    onClick={() => botFileInputRef.current?.click()}
                >
                    {botFile ? (
                        <Text as='p' size='s' className='admin-form__upload-text'>
                            {localize('Selected:')} {botFile.name}
                        </Text>
                    ) : formData.bot_file_url ? (
                        <Text as='p' size='s' className='admin-form__upload-text'>
                            {localize('Current file uploaded')}
                        </Text>
                    ) : (
                        <>
                            <Text as='p' size='s' className='admin-form__upload-text'>
                                {localize('Click or drag to upload bot XML file')}
                            </Text>
                            <Text as='p' size='xs' color='less-prominent'>
                                {localize('File must be .xml format (max 5MB)')}
                            </Text>
                        </>
                    )}
                    <input
                        ref={botFileInputRef}
                        type='file'
                        accept='.xml'
                        onChange={handleBotFileSelect}
                        style={{ display: 'none' }}
                    />
                </div>
            </div>

            <div className='admin-form__actions'>
                {onCancel && (
                    <Button
                        text={localize('Cancel')}
                        onClick={onCancel}
                        secondary
                        large
                        has_effect
                    />
                )}
                <Button
                    type='submit'
                    text={localize(isEditing ? 'Update Bot' : 'Create Bot')}
                    primary
                    large
                    has_effect
                    is_loading={isSubmitting}
                    disabled={!formData.bot_id || !formData.bot_name || isSubmitting}
                />
            </div>
        </form>
    );
});

export default BotForm;
