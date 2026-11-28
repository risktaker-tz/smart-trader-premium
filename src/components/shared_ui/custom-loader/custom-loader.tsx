import './custom-loader.scss';

type TCustomLoaderProps = {
    className?: string;
    size?: 'small' | 'medium' | 'large';
};

const CustomLoader = ({ className, size = 'medium' }: TCustomLoaderProps) => {
    return <div className={`custom-loader custom-loader--${size} ${className || ''}`} />;
};

export default CustomLoader;

