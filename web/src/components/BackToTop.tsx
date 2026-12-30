import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { cn } from '../lib/utils';

/** 看板动辄三四屏，滚到下面想回顶部不用一路划回去 */
export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 600);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <button
      type="button"
      aria-label="回到顶部"
      title="回到顶部"
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      className={cn(
        'glass-surface fixed bottom-20 right-5 z-30 flex h-10 w-10 items-center justify-center rounded-full border text-slate-500 shadow-lg transition-all duration-200 dark:text-slate-300',
        'hover:-translate-y-0.5 hover:text-brand-600 dark:hover:text-brand-300',
        visible ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
      )}
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}

export default BackToTop;
