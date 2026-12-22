import { BrandMark } from './Brand';

export function Titlebar({ demo = false }: { demo?: boolean }) {
  return (
    <header className="titlebar">
      <div className="titlebar-brand">
        <BrandMark size={22} />
        <span className="titlebar-name">云巢</span>
        <span className="titlebar-divider" />
        <span className="titlebar-tagline">移动云盘混合相册</span>
      </div>
      {demo && <span className="titlebar-demo">演示模式</span>}
      <div className="titlebar-spacer" />
    </header>
  );
}
