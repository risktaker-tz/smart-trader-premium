import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AdminLearningMaterials from '../AdminLearningMaterials';
import { saveAdmin, uploadArtwork, type AdminTopic } from '../api';

jest.mock('../api', () => ({ saveAdmin: jest.fn(), uploadArtwork: jest.fn() }));

const apa: AdminTopic = {
    slug: 'advanced-price-action', title: 'Advanced Price Action', position: 2, published: true,
    description: '', cards: ['Normal Invalidation'], reader_pages: [], reader_approved: false, version: 2,
};
const candle: AdminTopic = { ...apa, slug: 'candle-science', title: 'Candle Science', position: 3, published: false, version: 1 };
const api = saveAdmin as jest.Mock;
const upload = uploadArtwork as jest.Mock;
beforeEach(() => {
    api.mockReset().mockImplementation(async (action: string, args: AdminTopic) => action === 'list'
        ? { enabled: true, topics: [apa, candle] }
        : { topic: { ...args, version: args.version + 1 } });
    upload.mockReset().mockResolvedValue(undefined);
});

test('a new category is created as a separate draft after existing categories', async () => {
    render(<AdminLearningMaterials />);
    fireEvent.click(await screen.findByRole('button', { name: 'Advanced Price Action (Published)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    fireEvent.change(screen.getByLabelText('Category ID'), { target: { value: 'chart-basics' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Chart Basics' } });
    expect(screen.getByLabelText('Position')).toHaveValue(4);
    expect(screen.queryByLabelText('Publish category')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save category' }));
    await screen.findByText('Category saved.');
    expect(api).toHaveBeenCalledWith('save_topic', expect.objectContaining({ slug: 'chart-basics', published: false, position: 4 }));
    expect(api.mock.calls.filter(([action]) => action === 'save_topic')).toHaveLength(1);
});

test('a batch stays within the selected category and preserves the chosen upload order', async () => {
    render(<AdminLearningMaterials />);
    fireEvent.click(await screen.findByRole('button', { name: 'Candle Science (Draft)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Gallery uploads' }));
    const form = screen.getByRole('group', { name: 'Upload pictures to Candle Science' });
    const first = new File(['first'], '01.webp', { type: 'image/webp' });
    const second = new File(['second'], '02.webp', { type: 'image/webp' });
    fireEvent.change(within(form).getByLabelText('Theme'), { target: { value: 'both' } });
    fireEvent.change(within(form).getByLabelText('Starting page number'), { target: { value: '3' } });
    fireEvent.change(within(form).getByLabelText(/WebP pictures/), { target: { files: [first, second] } });
    expect(within(within(form).getByRole('list', { name: 'Picture upload order' })).getAllByRole('listitem').map(el => el.firstElementChild?.textContent))
        .toEqual(['01.webp', '02.webp']);
    fireEvent.click(within(form).getByRole('button', { name: 'Upload pictures' }));
    await screen.findByText('Private pictures uploaded to Candle Science.');
    await waitFor(() => expect(upload.mock.calls).toEqual([
        ['candle-science', 'card', 'light', 2, first], ['candle-science', 'card', 'dark', 2, first],
        ['candle-science', 'card', 'light', 3, second], ['candle-science', 'card', 'dark', 3, second],
    ]));
    expect(api.mock.calls.filter(([action]) => action === 'save_topic')).toHaveLength(0);
});

test('details, picture uploads, and publishing are separate controls', async () => {
    render(<AdminLearningMaterials />);
    fireEvent.click(await screen.findByRole('button', { name: 'Candle Science (Draft)' }));
    expect(screen.getByRole('group', { name: 'Category settings' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Upload pictures' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Publishing' }));
    expect(screen.queryByRole('group', { name: 'Category settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload pictures' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Publish category'));
    fireEvent.click(screen.getByRole('button', { name: 'Save publishing' }));
    await screen.findByText('Category published.');
    expect(api).toHaveBeenCalledWith('save_topic', expect.objectContaining({ slug: 'candle-science', published: true }));
    expect(api.mock.calls.some(([action]) => action === 'set_enabled')).toBe(false);
    expect(upload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Advanced Price Action (Published)' })).toBeVisible();
});
