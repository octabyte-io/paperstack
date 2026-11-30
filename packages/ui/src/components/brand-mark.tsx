import { Layers } from 'lucide-react';

const sizes = {
  md: { tile: 'size-7', icon: 'size-4', name: '' },
  lg: { tile: 'size-9', icon: 'size-5', name: 'text-lg' },
};

/** The PaperStack logo: the layers tile and the name. */
export function BrandMark({ size = 'md' }: { size?: keyof typeof sizes }) {
  const { tile, icon, name } = sizes[size];
  return (
    <span className="flex items-center gap-2">
      <span className={`grid place-items-center rounded-ctl bg-primary text-primary-ink ${tile}`}>
        <Layers className={icon} strokeWidth={1.75} />
      </span>
      <span className={`font-semibold tracking-tight ${name}`}>PaperStack</span>
    </span>
  );
}
