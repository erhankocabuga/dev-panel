/** Lets tab actions reach a live xterm instance without lifting it into React state. */
export interface TerminalHandle {
  clear(): void;
  focus(): void;
}

const handles = new Map<string, TerminalHandle>();

export const terminalRegistry = {
  set: (id: string, h: TerminalHandle) => void handles.set(id, h),
  delete: (id: string) => void handles.delete(id),
  get: (id: string) => handles.get(id),
};
