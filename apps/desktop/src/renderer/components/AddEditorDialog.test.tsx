// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AddEditorDialog, nameFromPath } from './AddEditorDialog';
import { useEditors } from '../stores/editors';

afterEach(cleanup);

const pickExecutable = vi.fn();
const addCustom = vi.fn();

beforeEach(() => {
  pickExecutable.mockReset();
  addCustom.mockReset();
  useEditors.setState({ state: null });
  (window as unknown as { dl: unknown }).dl = { editors: { pickExecutable, addCustom } };
});

describe('nameFromPath', () => {
  it('drops the directory and extension', () => {
    expect(nameFromPath('/Applications/Notepad++.app')).toBe('Notepad++');
    expect(nameFromPath('C:\\Tools\\notepad++.exe')).toBe('notepad++');
    expect(nameFromPath('/usr/local/bin/mate')).toBe('mate');
    expect(nameFromPath('/Applications/Foo.app/')).toBe('Foo');
  });
});

describe('AddEditorDialog', () => {
  it('prefills the name from the picked path only while the name is empty', async () => {
    pickExecutable.mockResolvedValueOnce('/Applications/Notepad++.app').mockResolvedValueOnce('/Applications/Other.app');
    render(<AddEditorDialog onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
    await waitFor(() => expect((screen.getByLabelText('Path') as HTMLInputElement).value).toBe('/Applications/Notepad++.app'));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Notepad++');
    fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));
    await waitFor(() => expect((screen.getByLabelText('Path') as HTMLInputElement).value).toBe('/Applications/Other.app'));
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Notepad++');
  });

  it('shows the server validation error inline and keeps the dialog open', async () => {
    addCustom.mockRejectedValueOnce({ code: 'INVALID_INPUT', message: 'This path does not exist: /x' });
    const onClose = vi.fn();
    render(<AddEditorDialog onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Path'), { target: { value: '/x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect((await screen.findByRole('alert')).textContent).toBe('This path does not exist: /x');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Path'), { target: { value: '/y' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('requires a path, then adds and closes', async () => {
    addCustom.mockResolvedValueOnce({ editors: [], defaultEditorId: null, missingCustom: [] });
    const onClose = vi.fn();
    render(<AddEditorDialog onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert').textContent).toBe('Choose the editor file.');
    expect(addCustom).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Path'), { target: { value: '/a/B.app' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(addCustom).toHaveBeenCalledWith({ path: '/a/B.app' });
  });
});
