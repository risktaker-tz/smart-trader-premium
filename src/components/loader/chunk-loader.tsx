import CustomLoader from '@/components/shared_ui/custom-loader';

export default function ChunkLoader({ message }: { message: string }) {
    return (
        <div className='app-root'>
            <CustomLoader size="medium" />
            <div className='load-message'>{message}</div>
        </div>
    );
}
