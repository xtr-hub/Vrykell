import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import FolderTabs from '@ui/layout/FolderTabs';
import { tabCapabilities, type TabHandle } from '@ui/layout/tabHandle';
import { useListReorder } from '@ui/layout/listReorder';
import type { TabGroupController } from '@ui/layout/tabGroups';

it('shows a collapsed group surface only while it owns the selected tab', () => {
  const grouping: TabGroupController = { groups: [{ id: 'group', title: 'Project', collapsed: true, members: ['first'] }],
    colors: {}, create: vi.fn(), assign: vi.fn(), rename: vi.fn(), collapse: vi.fn(), remove: vi.fn(), color: vi.fn(), move: vi.fn() };
  const props = { items, label: 'Documents', toolbar: null, grouping, onSelect: vi.fn(), onClose: vi.fn(), onMove: vi.fn() };
  const view = render(<FolderTabs {...props} selected="first" />);
  const group = screen.getByRole('button', { name: 'Project' });
  expect(group).toHaveAttribute('data-tab-surface', 'true');
  view.rerender(<FolderTabs {...props} selected="second" />);
  expect(group).not.toHaveAttribute('data-tab-surface');
  fireEvent.mouseEnter(group);
  expect(group).not.toHaveAttribute('data-tab-surface');
  view.rerender(<FolderTabs {...props} selected="second" grouping={{ ...grouping, groups: [{ ...grouping.groups[0]!, collapsed: false }] }} />);
  expect(group).not.toHaveAttribute('data-tab-surface');
  view.rerender(<FolderTabs {...props} selected="first" grouping={{ ...grouping, groups: [{ ...grouping.groups[0]!, collapsed: false }] }} />);
  expect(group).not.toHaveAttribute('data-tab-surface');
});

const items: TabHandle[] = ['first', 'second'].map((id) => ({
  id,
  label: id,
  icon: null,
  tip: id,
  closeLabel: `Close ${id}`,
  capabilities: tabCapabilities({ renameable: true }),
}));

function setup(onDropOutsideWindow?: (id: string, point: { x: number; y: number }) => void) {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const onMove = vi.fn();
  const view = render(
    <FolderTabs
      items={items}
      selected="first"
      label="Open documents"
      toolbar={null}
      onSelect={onSelect}
      onClose={onClose}
      onMove={onMove}
      onDropOutsideWindow={onDropOutsideWindow}
    />,
  );
  const tabs = screen.getAllByRole('tab');
  tabs.forEach((tab, index) => {
    vi.spyOn(tab.closest('.folder-tab')!, 'getBoundingClientRect').mockReturnValue({
      x: index * 120,
      y: 0,
      left: index * 120,
      right: (index + 1) * 120,
      top: 0,
      bottom: 34,
      width: 120,
      height: 34,
      toJSON: () => ({}),
    });
  });
  vi.spyOn(screen.getByRole('tablist'), 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    right: 240,
    top: 0,
    bottom: 34,
    width: 240,
    height: 34,
    toJSON: () => ({}),
  });
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => tabs[1]) });
  return { tabs, onSelect, onClose, onMove, view };
}

function dragFirst(tab: HTMLElement) {
  fireEvent.pointerDown(tab, { pointerId: 1, button: 0, isPrimary: true, clientX: 20, clientY: 14 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 220, clientY: 14 });
}

afterEach(async () => {
  useListReorder.getState().end();
  vi.restoreAllMocks();
  await new Promise((resolve) => setTimeout(resolve, 0));
});

it('renders one drag preview when inactive resource hosts retain the same logical strip', () => {
  const props = {
    items,
    selected: 'first',
    label: 'Resources',
    toolbar: null,
    listId: 'shared-resources',
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onMove: vi.fn(),
  };
  render(
    <>
      <div hidden>
        <FolderTabs {...props} />
      </div>
      <FolderTabs {...props} />
    </>,
  );
  const tab = screen.getAllByRole('tab')[0]!;
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => tab) });
  fireEvent.pointerDown(tab, { pointerId: 1, button: 0, isPrimary: true, clientX: 20, clientY: 14 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 220, clientY: 14 });
  expect(document.querySelectorAll('[data-reorder-preview="item"]')).toHaveLength(1);
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 220, clientY: 14 });
});

it('reorders the selected first document without removing other tabs or changing selection', () => {
  const { tabs, onSelect, onMove } = setup();
  dragFirst(tabs[0]!);
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  expect(tabs[1]!.closest('.folder-tab')).not.toHaveAttribute('data-reorder-dragging');
  const preview = document.querySelector('[data-reorder-preview="item"]');
  expect(preview).toHaveTextContent('first');
  expect(preview).toHaveStyle({ width: '120px', height: '34px', top: '0px' });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 220, clientY: 14 });
  expect(onMove).toHaveBeenCalledWith('first', 'second', true);
  expect(onSelect).not.toHaveBeenCalled();
});

it('cancels a selected document drag without changing order or selection', () => {
  const { tabs, onSelect, onMove } = setup();
  dragFirst(tabs[0]!);
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 220, clientY: 14 });
  expect(onMove).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['first', 'second']);
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
});

it('retains a captured gesture when selection transfers its logical strip to another visible host', () => {
  const { tabs, onSelect, onClose, onMove, view } = setup();
  const listId = screen.getByRole('tablist').getAttribute('data-reorder-list')!;
  fireEvent.pointerDown(tabs[0]!, { pointerId: 1, button: 0, isPrimary: true, clientX: 20, clientY: 14 });
  const replacement = document.createElement('div');
  replacement.dataset.reorderList = listId;
  document.body.appendChild(replacement);
  vi.spyOn(replacement, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    right: 240,
    top: 0,
    bottom: 34,
    width: 240,
    height: 34,
    toJSON: () => ({}),
  });
  view.rerender(
    <FolderTabs items={[]} selected="second" label="Open documents" toolbar={null} onSelect={onSelect} onClose={onClose} onMove={onMove} />,
  );
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 220, clientY: 14 });
  expect(useListReorder.getState().drag?.id).toBe('first');
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 220, clientY: 14 });
  expect(useListReorder.getState().drag).toBeNull();
  replacement.remove();
});

it('keeps the external drag source on a replacement strip after capture loss', () => {
  const { tabs, onSelect, onClose, onMove, view } = setup();
  dragFirst(tabs[0]!);
  act(() => useListReorder.setState({ externalDragSourceId: 'first' }));
  try {
    fireEvent.blur(window);
    expect(useListReorder.getState().drag).toBeNull();
    view.rerender(
      <FolderTabs
        key="replacement"
        items={items}
        selected="first"
        label="Open documents"
        toolbar={null}
        onSelect={onSelect}
        onClose={onClose}
        onMove={onMove}
      />,
    );
    const transferred = screen.getByRole('tab', { name: 'first' }).closest('.folder-tab');
    expect(transferred).toHaveAttribute('data-workspace-drag-source');
    expect(screen.getByRole('tab', { name: 'second' }).closest('.folder-tab')).not.toHaveAttribute('data-workspace-drag-source');
  } finally {
    act(() => useListReorder.setState({ externalDragSourceId: null }));
  }
  expect(screen.getByRole('tab', { name: 'first' }).closest('.folder-tab')).not.toHaveAttribute('data-workspace-drag-source');
});

it('keeps close buttons independent of document dragging', () => {
  const { onClose, onMove } = setup();
  const close = screen.getByRole('button', { name: 'Close first' });
  fireEvent.pointerDown(close, { pointerId: 1, button: 0, isPrimary: true, clientX: 20, clientY: 14 });
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 220, clientY: 14 });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 220, clientY: 14 });
  fireEvent.click(close);
  expect(onClose).toHaveBeenCalledWith('first');
  expect(onMove).not.toHaveBeenCalled();
  expect(useListReorder.getState().drag).toBeNull();
});

it('selects a document on click after releasing the primary pointer', () => {
  const { tabs, onSelect } = setup();
  fireEvent.pointerDown(tabs[1]!, { pointerId: 1, button: 0, isPrimary: true, clientX: 140, clientY: 14 });
  expect(onSelect).not.toHaveBeenCalled();
  expect(useListReorder.getState().drag).toBeNull();
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 140, clientY: 14 });
  fireEvent.click(tabs[1]!, { detail: 1 });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('second');
});

it('selects an inactive document as soon as its drag starts', () => {
  const { tabs, onSelect, onMove } = setup();
  fireEvent.pointerDown(tabs[1]!, { pointerId: 1, button: 0, isPrimary: true, clientX: 140, clientY: 14 });
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 14, clientY: 14 });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('second');
  expect(useListReorder.getState().drag?.id).toBe('second');
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 14, clientY: 14 });
  fireEvent.click(tabs[1]!, { detail: 1 });
  expect(onMove).toHaveBeenCalledWith('second', 'first', false);
  expect(onSelect).toHaveBeenCalledTimes(1);

  fireEvent.pointerDown(tabs[1]!, { pointerId: 2, button: 0, isPrimary: true, clientX: 140, clientY: 14 });
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(window, { pointerId: 2, clientX: 140, clientY: 14 });
  fireEvent.click(tabs[1]!, { detail: 1 });
  expect(onMove).toHaveBeenCalledTimes(1);
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it('hands the tab off only when released outside the window and honors Escape', () => {
  const detach = vi.fn();
  const { tabs, onMove } = setup(detach);
  dragFirst(tabs[0]!);
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 150, clientY: -10 });
  expect(detach).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 150, clientY: -10 });
  expect(detach).not.toHaveBeenCalled();
  dragFirst(tabs[0]!);
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 150, clientY: -10, screenX: 300, screenY: 40 });
  expect(detach).toHaveBeenCalledExactlyOnceWith('first', { x: 300, y: 40 }, { x: 150, y: -10 });
  expect(onMove).not.toHaveBeenCalled();
});

it('does not switch documents for secondary presses or close buttons', () => {
  const { tabs, onSelect } = setup();
  fireEvent.pointerDown(tabs[1]!, { pointerId: 1, button: 2, isPrimary: true });
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Close second' }), { pointerId: 2, button: 0, isPrimary: true });
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.pointerUp(window, { pointerId: 2 });
});

it('retains document activation without pointer events', () => {
  const { tabs, onSelect } = setup();
  fireEvent.click(tabs[1]!, { detail: 0 });
  expect(onSelect).toHaveBeenCalledWith('second');
});

it('opens document actions before the first tab without changing the selection', () => {
  const action = vi.fn();
  const onSelect = vi.fn();
  render(
    <FolderTabs
      items={items}
      selected="first"
      label="Open documents"
      toolbar={null}
      menuItems={[{ label: 'Reload document', onClick: action }]}
      onSelect={onSelect}
      onClose={vi.fn()}
      onMove={vi.fn()}
    />,
  );
  const trigger = screen.getByRole('button', { name: '更多编辑器操作' });
  expect(trigger.compareDocumentPosition(screen.getAllByRole('tab')[0]!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(trigger);
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('menu')).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Reload document' }));
  expect(action).toHaveBeenCalledOnce();
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true');
});

it('renames an inactive tab from the menu without selecting it', () => {
  const onRename = vi.fn();
  const onSelect = vi.fn();
  render(
    <FolderTabs
      items={items}
      selected="first"
      label="Open documents"
      toolbar={null}
      onSelect={onSelect}
      onClose={vi.fn()}
      onMove={vi.fn()}
      onRename={onRename}
    />,
  );
  const tab = screen.getByRole('tab', { name: 'second' });
  fireEvent.contextMenu(tab);
  const input = screen.getByRole('textbox', { name: '标签页标题' });
  expect(input).toHaveFocus();
  expect(input).toHaveValue('second');
  fireEvent.change(input, { target: { value: 'Investigation' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(onRename).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onRename).toHaveBeenCalledWith('second', 'Investigation');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
  expect(tab).toHaveAttribute('aria-selected', 'false');

  tab.focus();
  fireEvent.keyDown(tab, { key: 'F10', shiftKey: true });
  const draft = screen.getByRole('textbox', { name: '标签页标题' });
  fireEvent.change(draft, { target: { value: 'Discard this draft' } });
  fireEvent.keyDown(draft, { key: 'Escape' });
  expect(onRename).toHaveBeenCalledOnce();
  expect(tab).toHaveFocus();

  fireEvent.contextMenu(tab);
  fireEvent.change(screen.getByRole('textbox', { name: '标签页标题' }), { target: { value: ' Outside press ' } });
  fireEvent.pointerDown(document.body);
  expect(onRename).toHaveBeenLastCalledWith('second', 'Outside press');
});

it('does not start a rename for rows that cannot rename', () => {
  const readOnly = items.map((item) => ({ ...item, capabilities: tabCapabilities({ renameable: false }) }));
  render(
    <FolderTabs
      items={readOnly}
      selected="first"
      label="Open documents"
      toolbar={null}
      onSelect={vi.fn()}
      onClose={vi.fn()}
      onMove={vi.fn()}
      onRename={vi.fn()}
    />,
  );
  fireEvent.contextMenu(screen.getAllByRole('tab')[0]!);
  expect(screen.getByRole('menu')).toBeVisible();
  expect(screen.queryByRole('textbox', { name: '标签页标题' })).toBeNull();
});
