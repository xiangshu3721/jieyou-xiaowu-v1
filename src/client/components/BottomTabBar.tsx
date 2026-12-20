import { useEffect, useState } from 'react';
import { appPath, growthEnabled } from '../api.js';
import { listQuizHistory } from '../data/quizzes.js';
import { hasUnreadMirrorInsight } from '../growth-local.js';
import { getOrCreateSession, listMessages } from '../storage.js';

export type BottomTabKey = 'chat' | 'quiz' | 'growth';

interface BottomTabBarProps {
  active: BottomTabKey;
  hasUnreadMirror?: boolean;
  inline?: boolean;
  hidden?: boolean;
}

export function BottomTabBar({ active, hasUnreadMirror, inline = false, hidden = false }: BottomTabBarProps) {
  const [detectedUnread, setDetectedUnread] = useState(false);

  useEffect(() => {
    if (hasUnreadMirror !== undefined || !growthEnabled || active === 'growth') return;
    let mounted = true;
    (async () => {
      try {
        const session = await getOrCreateSession();
        const messages = await listMessages(session.id);
        if (mounted) setDetectedUnread(hasUnreadMirrorInsight(messages, listQuizHistory()));
      } catch { /* best effort */ }
    })();
    return () => { mounted = false; };
  }, [hasUnreadMirror, active]);

  if (hidden) return null;
  const showDot = growthEnabled && active !== 'growth' && (hasUnreadMirror ?? detectedUnread);

  return <nav className={`bottom-tab-bar ${inline ? 'is-inline' : 'is-fixed'}`} aria-label="主导航">
    <div className="bottom-tab-inner">
      <a className={`bottom-tab-item ${active === 'chat' ? 'is-active' : ''}`} href={appPath('/chat')} aria-current={active === 'chat' ? 'page' : undefined}>
        <span className="bottom-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
          </svg>
        </span>
        <span className="bottom-tab-label">倾诉</span>
      </a>

      <a className={`bottom-tab-item ${active === 'quiz' ? 'is-active' : ''}`} href={appPath('/quiz')} aria-current={active === 'quiz' ? 'page' : undefined}>
        <span className="bottom-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="m14.8 9.2-1.9 4.7-4.7 1.9 1.9-4.7 4.7-1.9Z" />
          </svg>
        </span>
        <span className="bottom-tab-label">自测</span>
      </a>

      {growthEnabled && <a className={`bottom-tab-item ${active === 'growth' ? 'is-active' : ''}`} href={appPath('/growth')} aria-current={active === 'growth' ? 'page' : undefined}>
        <span className="bottom-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
          </svg>
          {showDot && <i className="bottom-tab-dot" aria-label="有新的照见" />}
        </span>
        <span className="bottom-tab-label">最近的我</span>
      </a>}
    </div>
  </nav>;
}
