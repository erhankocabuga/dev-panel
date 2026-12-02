import { en } from '../i18n/en';
import { useUi } from '../stores/ui';
import { Icon } from './Icon';

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismissToast);
  return (
    <div aria-label={en.a11y.notifications} className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto flex items-start gap-2 rounded-xl border bg-pop px-3.5 py-2.5 text-[13px] shadow-pop ${
            t.kind === 'error' ? 'border-danger/60' : 'border-line'
          }`}
        >
          <Icon
            name={t.kind === 'error' ? 'warn' : t.kind === 'loading' ? 'spinner' : 'check'}
            className={`mt-0.5 shrink-0 ${t.kind === 'error' ? 'text-danger' : t.kind === 'loading' ? 'animate-spin text-muted' : 'text-ok'}`}
          />
          <span className="min-w-0 flex-1 break-words">{t.text}</span>
          <button type="button" aria-label={en.a11y.dismiss} onClick={() => dismiss(t.id)} className="text-muted hover:text-fg">
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
