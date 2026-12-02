import { en } from '../i18n/en';
import { useUi, type ConfirmState } from '../stores/ui';
import { Button } from './Button';
import { Dialog } from './Dialog';

export function ConfirmDialog({ state }: { state: ConfirmState }) {
  const close = () => useUi.getState().askConfirm(null);
  return (
    <Dialog
      title={state.title}
      onClose={close}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" data-autofocus onClick={close}>
            {en.common.cancel}
          </Button>
          <Button
            variant={state.danger ? 'danger' : 'primary'}
            onClick={() => {
              close();
              void state.onConfirm();
            }}
          >
            {state.confirmLabel}
          </Button>
        </>
      }
    >
      <p>{state.body}</p>
    </Dialog>
  );
}
