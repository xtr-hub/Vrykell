import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '@i18n';
import ContextMenu, { type ContextMenuItem, type MenuAnchor } from '@ui/menus/ContextMenu';
import InlineRenameInput from '@ui/fields/InlineRenameInput';
import ConfirmDialog from '@ui/feedback/ConfirmDialog';
import { HistoryColorChoices } from '@ui/history/HistoryColorPalette';
import { historyGroupColor, isHistoryGroupColor } from '@ui/history/historyGroupColor';
import {
  horizontalReorderWidth,
  ListReorderPlaceholder,
  ListReorderPreview,
  ListReorderZonePlaceholder,
  useListReorder,
  useListReorderDrag,
  type ListReorderDrag,
  type ListReorderEnd,
} from './listReorder';
import { useHorizontalWheel } from '../hooks/useHorizontalWheel';
import { useActiveTabVisibility } from '../hooks/useActiveTabVisibility';
import type { TabHandle } from './tabHandle';
import type { TabGroupController, TabGroupHandle } from './tabGroups';

const TEAR_OFF_DISTANCE = 48;
export type TrackWindowTabDrag = (
  id: string,
  event:
    | { type: 'start' }
    | {
        type: 'move';
        point: { x: number; y: number };
        grabRatio?: number;
        grip?: { ratio: number; offsetY: number };
        tearOffY?: number;
        detaching: boolean;
      }
    | { type: 'end'; reason: ListReorderEnd },
) => void;

/** One tab/group renderer and reorder mechanic for every functional workspace. */
export default function GroupedTabList({
  items,
  selected,
  label,
  listId,
  className,
  grouping,
  empty,
  tabActions: extraTabActions,
  onBlankContext,
  onSelect,
  onClose,
  onMove,
  onDropOutsideWindow,
  onTrackWindowDrag,
  canDropOutsideWindow,
  onDragSingleTab,
  onRename,
  render,
}: {
  items: TabHandle[];
  selected: string;
  label: string;
  listId: string;
  className: string;
  grouping?: TabGroupController;
  empty?: ReactNode;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMove: (id: string, over: string, after: boolean) => void;
  onRename?: (id: string, title: string) => void;
  onDropOutsideWindow?: (id: string, point: { x: number; y: number }, client: { x: number; y: number }) => void;
  canDropOutsideWindow?: (id: string) => boolean;
  onDragSingleTab?: (id: string, grabRatio?: number) => boolean;
  onTrackWindowDrag?: TrackWindowTabDrag;
  render: (item: TabHandle, preview?: 'floating') => ReactNode;
  tabActions?: (id: string) => ContextMenuItem[];
  onBlankContext?: (anchor: MenuAnchor) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const tearOffAllowed = useRef(false);
  const grip = useRef<{ ratio: number; offsetY: number } | undefined>(undefined);
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; tab?: TabHandle; group?: TabGroupHandle } | null>(null);
  const [name, setName] = useState('');
  const [hovered, setHovered] = useState<string | null>(null);
  const [newGroupId, setNewGroupId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ group: TabGroupHandle; mode: 'delete' | 'archive' } | null>(null);
  const groups = grouping?.groups ?? [];
  const drag = useListReorder((state) => (state.drag?.listId === listId ? state.drag : null));
  const externalDragSourceId = useListReorder((state) => state.externalDragSourceId);
  const stripWidth = useListReorder((state) =>
    state.drag?.listId === listId ? horizontalReorderWidth(state.drag, state.position?.x) : undefined,
  );
  const dwell = useListReorder((state) => (state.drag?.listId === listId ? state.dwellZoneId : null));
  useHorizontalWheel(strip, true);
  useActiveTabVisibility(
    strip,
    '[data-active="true"], [data-group-anchor="true"]',
    `${selected}:${items.length}:${JSON.stringify(groups)}`,
  );
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const menuTab = menu?.tab && itemsById.get(menu.tab.id);
  const canRenameTab = !!onRename && menuTab?.capabilities.renameable;
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  const groupsByMember = new Map(groups.flatMap((group) => group.members.map((id) => [id, group] as const)));
  const groupFor = (id: string) => groupsByMember.get(id);
  const knownEntities = [
    ...groups.map((group) => `group:${group.id}`),
    ...items.filter((item) => !groupFor(item.id)).map((item) => `tab:${item.id}`),
  ];
  const entityIds = new Set(knownEntities);
  const entities = [...new Set([...(grouping?.order ?? []).filter((id) => entityIds.has(id)), ...knownEntities])];
  const grabRatio = (drag: ListReorderDrag) => (drag.width && drag.origin ? drag.origin.offsetX / drag.width : undefined);
  const isDetaching = (moving: ListReorderDrag, { x, y }: { x: number; y: number }) => {
    if (!tearOffAllowed.current) return false;
    if (x <= 1 || x >= window.innerWidth - 1 || y <= 1 || y >= window.innerHeight - 1) return true;
    // A maximized window still allows a tear-off by dragging far enough below the tab strip.
    return !!moving.origin && !!moving.height && y >= moving.origin.top + moving.height + TEAR_OFF_DISTANCE;
  };
  const start = useListReorderDrag({
    listId,
    listRef: strip,
    axis: 'horizontal',
    grouped: groups.length > 0,
    endZoneId: 'ungrouped',
    onStart: (moving, event) => {
      const onlyEntry = (moving.kind === 'group' ? entities.length : items.length) === 1;
      const row = Array.from(strip.current?.querySelectorAll<HTMLElement>('[data-reorder-item]') ?? []).find(
        (item) => item.dataset.reorderItem === moving.id,
      );
      const bounds = row?.getBoundingClientRect();
      const origin = moving.origin;
      grip.current =
        bounds?.width && origin && moving.width
          ? {
              ratio: Math.max(0, Math.min(1, origin.offsetX / bounds.width)),
              offsetY: Math.max(0, origin.top + origin.offsetY - bounds.top),
            }
          : undefined;
      if (moving.kind !== 'group' && moving.id !== selected) onSelect(moving.id);
      const canTearOff = canDropOutsideWindow?.(moving.id);
      tearOffAllowed.current = !!onDropOutsideWindow && canTearOff !== false;
      if (event.pointerType !== 'touch' && (onlyEntry || canTearOff === false) && onDragSingleTab?.(moving.id, grabRatio(moving)))
        return true;
      onTrackWindowDrag?.(moving.id, { type: 'start' });
    },
    onDragMove: (moving, event) => {
      const point = { x: event.clientX, y: event.clientY };
      if (event.pointerType === 'touch') return;
      const origin = moving.origin;
      const tearOffY = origin && moving.height && origin.top + moving.height + TEAR_OFF_DISTANCE;
      onTrackWindowDrag?.(moving.id, {
        type: 'move',
        point,
        grabRatio: grabRatio(moving),
        grip: grip.current,
        tearOffY,
        detaching: isDetaching(moving, point),
      });
    },
    onDragEnd: (id, reason) => onTrackWindowDrag?.(id, { type: 'end', reason }),
    onDropOutside: (moving, event) => {
      if (
        !document.documentElement.hasAttribute('data-workspace-drag-outside') &&
        !isDetaching(moving, { x: event.clientX, y: event.clientY })
      )
        return false;
      onDropOutsideWindow?.(moving.id, { x: event.screenX, y: event.screenY }, { x: event.clientX, y: event.clientY });
      return true;
    },
    accepts: () => true,
    onDrop: (moving, target) => {
      if (moving.kind === 'group') {
        if (target?.itemId) grouping?.move(moving.id, target.itemId, !!target.after);
        else if (target?.zoneId === 'ungrouped') grouping?.move(moving.id, undefined, false);
        return;
      }
      if (target?.itemId && items.some((item) => item.id === target.itemId)) onMove(moving.id, target.itemId, !!target.after);
      else if (target?.itemId && groups.some((group) => group.id === target.itemId)) {
        grouping?.assign(moving.id);
        grouping?.move(moving.id, target.itemId, !!target.after);
      } else if (target?.zoneId) grouping?.assign(moving.id, target.zoneId === 'ungrouped' ? undefined : target.zoneId);
    },
  });
  const openGroup = (group: TabGroupHandle, anchor: MenuAnchor) => {
    setName(group.title);
    setMenu({ group, anchor });
  };
  useEffect(() => {
    if (!newGroupId) return;
    const group = groups.find((group) => group.id === newGroupId);
    const trigger = Array.from(strip.current?.querySelectorAll<HTMLElement>('[data-group-header-id]') ?? []).find(
      (element) => element.dataset.groupHeaderId === newGroupId,
    );
    if (!group || !trigger) return;
    const bounds = trigger.getBoundingClientRect();
    openGroup(group, { x: bounds.left, y: bounds.bottom, trigger });
    setNewGroupId(null);
  }, [newGroupId, groups]);
  const closeMenu = () => {
    const title = name.trim();
    if (title) {
      if (menu?.group && title !== menu.group.title) grouping?.rename(menu.group.id, title);
      if (canRenameTab && menuTab && title !== menu?.tab?.label.trim() && title !== menuTab.label) onRename?.(menuTab.id, title);
    }
    setMenu(null);
  };
  const context = (item: TabHandle, anchor: MenuAnchor) => {
    setName(item.label);
    setMenu({ tab: item, anchor });
  };
  const row = (item: TabHandle) => (
    <Fragment key={item.id}>
      <ListReorderPlaceholder listId={listId} itemId={item.id} />
      <div
        {...item.dataAttributes}
        className={`folder-tab${listId === 'session-tabs' ? ' terminal-instance-tab' : ''}`}
        data-active={selected === item.id}
        data-workspace-drag-source={externalDragSourceId === item.id ? '' : undefined}
        data-reorder-item={item.id}
        data-reorder-kind={groupFor(item.id) ? 'tab' : 'loose-tab'}
        data-reorder-dragging={drag?.id === item.id ? 'true' : undefined}
        data-tab-surface={item.surface}
        onPointerDown={(event) => {
          if (event.button !== 0 || event.isPrimary === false || (event.target as Element).closest('input, [data-no-drag]')) return;
          event.currentTarget.querySelector('[role="tab"]:focus')?.setAttribute('data-pointer-focus', '');
          event.preventDefault();
          start(event, { id: item.id, kind: groupFor(item.id) ? 'tab' : 'loose-tab' });
        }}
        onClick={(event) => {
          if ((event.target as Element).closest('input, [data-no-drag]')) return;
          if (listId !== 'session-tabs' && event.detail > 0) {
            const tab = event.currentTarget.querySelector<HTMLButtonElement>('[role="tab"]');
            tab?.setAttribute('data-pointer-focus', '');
            tab?.focus({ preventScroll: true });
          }
          if (selected !== item.id) onSelect(item.id);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          context(item, { x: event.clientX, y: event.clientY, trigger: event.currentTarget });
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          const trigger = event.target instanceof HTMLElement ? event.target : event.currentTarget;
          context(item, { x: box.left, y: box.bottom, trigger });
        }}>
        {render(item)}
      </div>
      <ListReorderPlaceholder listId={listId} itemId={item.id} after />
    </Fragment>
  );
  const tabActions = (item: TabHandle): ContextMenuItem[] => {
    const group = groupFor(item.id);
    return [
      ...(grouping && item.capabilities.groupable
        ? [
            {
              label: t('Create tab group'),
              group: 'organize' as const,
              onClick: () => {
                void Promise.resolve(grouping.create(item.id)).then((id) => {
                  if (id) setNewGroupId(id);
                });
              },
            },
            ...(groups.length
              ? [
                  {
                    label: t('Move to tab group'),
                    group: 'organize' as const,
                    submenu: { items: groups.map((group) => ({ label: group.title, onClick: () => grouping.assign(item.id, group.id) })) },
                  },
                ]
              : []),
            ...(group ? [{ label: t('Remove from tab group'), group: 'organize' as const, onClick: () => grouping.assign(item.id) }] : []),
          ]
        : []),
      ...(extraTabActions?.(item.id) ?? []),
      { label: t('Close this tab'), danger: true, onClick: () => onClose(item.id) },
    ];
  };
  const groupActions = (group: TabGroupHandle): ContextMenuItem[] => [
    ...(grouping?.add
      ? [{ label: t('Add terminal to group'), onClick: (anchor: MenuAnchor | undefined) => grouping.add?.(group.id, anchor) }]
      : []),
    { label: t(group.collapsed ? 'Expand group' : 'Collapse group'), onClick: () => grouping?.collapse(group.id, !group.collapsed) },
    ...(group.archivable === false
      ? []
      : [{ label: t('Archive tab group'), group: 'danger' as const, onClick: () => setConfirmation({ group, mode: 'archive' }) }]),
    { label: t('Delete tab group'), group: 'danger', danger: true, onClick: () => setConfirmation({ group, mode: 'delete' }) },
  ];
  return (
    <>
      <div
        ref={strip}
        className={`folder-tab-list ${className}`}
        role="tablist"
        aria-label={label}
        data-reorder-list={listId}
        data-empty={!items.length || undefined}
        style={{ width: stripWidth }}
        onContextMenu={(event) => {
          event.preventDefault();
          onBlankContext?.({ x: event.clientX, y: event.clientY, trigger: event.currentTarget });
        }}
        onKeyDown={(event) => {
          if ((event.target as Element).closest('input') || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-reorder-item] [role="tab"]'));
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          const next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? buttons.length - 1
                : (index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length;
          buttons[next]?.focus();
          buttons[next]?.click();
        }}>
        {entities.map((entity) => {
          if (entity.startsWith('tab:')) {
            const item = itemsById.get(entity.slice(4));
            return item && row(item);
          }
          const group = groupsById.get(entity.slice(6));
          if (!group) return null;
          const color = grouping?.colors[group.id] ?? historyGroupColor(group.id);
          const collapsed = group.collapsed || drag?.id === group.id;
          return (
            <Fragment key={group.id}>
              <ListReorderPlaceholder listId={listId} itemId={group.id} />
              <div
                className="terminal-tab-group"
                data-group-color={color}
                data-group-card="true"
                data-group-collapsed={collapsed ? 'true' : undefined}
                data-group-dragging={drag?.id === group.id ? 'true' : undefined}
                data-drop-into={dwell === group.id ? 'true' : undefined}
                data-workspace-drag-source={externalDragSourceId === group.id ? '' : undefined}
                onMouseEnter={() => setHovered(group.id)}
                onMouseLeave={() => setHovered(null)}
                style={
                  { '--terminal-group-color': color === 'neutral' ? 'var(--text-secondary)' : `var(--group-${color})` } as CSSProperties
                }>
                <div
                  className="tab-group-container"
                  data-reorder-container=""
                  data-group-id={group.id}
                  data-reorder-zone={group.id}
                  data-reorder-kind="tab">
                  <div
                    role="button"
                    tabIndex={0}
                    className="folder-tab tab-group-header"
                    data-reorder-handle
                    data-group-header-id={group.id}
                    data-group-anchor={collapsed && group.members.includes(selected) ? 'true' : undefined}
                    data-testid={`group-header-${group.id}`}
                    data-reorder-item={group.id}
                    data-reorder-kind="group"
                    data-reorder-measure="container"
                    data-tab-surface={
                      collapsed && (group.members.includes(selected) || hovered === group.id || drag?.id === group.id) ? 'true' : undefined
                    }
                    aria-label={group.title}
                    aria-expanded={!collapsed}
                    data-tip={t('Collapse or expand group · Right-click to rename · Drag to reorder')}
                    onClick={(event) => {
                      const header = event.currentTarget;
                      const left = header.getBoundingClientRect().left;
                      const scroll = strip.current;
                      const before = scroll?.scrollLeft ?? 0;
                      grouping?.collapse(group.id, !group.collapsed);
                      requestAnimationFrame(() => {
                        if (scroll && header.isConnected) scroll.scrollLeft = before + header.getBoundingClientRect().left - left;
                      });
                    }}
                    onPointerDown={(event) => {
                      if (event.button === 0) start(event, { id: group.id, kind: 'group' });
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openGroup(group, { x: event.clientX, y: event.clientY, trigger: event.currentTarget });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.currentTarget.click();
                        return;
                      }
                      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                        event.preventDefault();
                        const box = event.currentTarget.getBoundingClientRect();
                        openGroup(group, { x: box.left, y: box.bottom, trigger: event.currentTarget });
                      }
                    }}>
                    <span className="terminal-group-chip" data-testid={`group-title-${group.id}`}>
                      <span>{group.title}</span>
                    </span>
                  </div>
                  {!collapsed && items.filter((item) => group.members.includes(item.id)).map(row)}
                </div>
              </div>
              <ListReorderPlaceholder listId={listId} itemId={group.id} after />
              {(collapsed || !group.members.length) && <ListReorderZonePlaceholder listId={listId} zoneId={group.id} />}
            </Fragment>
          );
        })}
        <div data-reorder-zone="ungrouped" data-reorder-kind="loose-tab" className="terminal-ungrouped-tail">
          <ListReorderZonePlaceholder listId={listId} zoneId="ungrouped" />
        </div>
      </div>
      {!items.length && empty && (
        <div className="folder-tab-empty" role="status">
          {empty}
        </div>
      )}
      <ListReorderPreview
        listId={listId}
        variant="item"
        owner={strip}
        className="terminal-group-reorder-preview"
        followsPointer={isDetaching}>
        {(moving) => {
          const item = items.find((item) => item.id === moving.id);
          if (item)
            return (
              <div
                className="folder-tab folder-tab-preview"
                data-active={selected === item.id}
                data-tab-surface={item.surface}
                style={{ '--folder-tab-preview-bg': item.id === selected ? undefined : moving.previewBackground } as CSSProperties}>
                {render(item, 'floating')}
              </div>
            );
          const group = groupsById.get(moving.id);
          const color = grouping?.colors[moving.id] ?? historyGroupColor(moving.id);
          return (
            <div
              className="terminal-tab-group terminal-group-preview"
              data-group-card="true"
              data-group-collapsed="true"
              data-group-color={color}
              style={
                { '--terminal-group-color': color === 'neutral' ? 'var(--text-secondary)' : `var(--group-${color})` } as CSSProperties
              }>
              <div className="folder-tab tab-group-header">
                <span className="terminal-group-chip">
                  <span>{group?.title}</span>
                </span>
              </div>
            </div>
          );
        }}
      </ListReorderPreview>
      {menu && (
        <ContextMenu
          key={menu.group ? `group:${menu.group.id}` : `tab:${menu.tab?.id}`}
          anchor={menu.anchor}
          label={t(menu.group ? 'Group actions' : 'Tab actions')}
          onClose={closeMenu}
          onCancel={() => setMenu(null)}
          header={
            (menu.group || canRenameTab) && (
              <InlineRenameInput
                variant="field"
                aria-label={t(menu.group ? 'Group title' : 'Tab title')}
                value={name}
                onChange={(event) => setName(event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                    event.preventDefault();
                    closeMenu();
                    menu.anchor.trigger?.focus();
                  }
                }}
              />
            )
          }
          items={menu.group ? groupActions(menu.group) : menu.tab ? tabActions(menu.tab) : []}
          footer={
            menu.group && (
              <>
                <div className="history-menu-color-label">{t('Group color')}</div>
                <HistoryColorChoices
                  menu
                  value={
                    isHistoryGroupColor(grouping?.colors[menu.group.id])
                      ? (grouping!.colors[menu.group.id] as ReturnType<typeof historyGroupColor>)
                      : null
                  }
                  testId="terminal-group-color"
                  onSelect={(value) => {
                    grouping?.color(menu.group!.id, value);
                    closeMenu();
                    menu.anchor.trigger?.focus();
                  }}
                />
              </>
            )
          }
        />
      )}
      {confirmation &&
        createPortal(
          <ConfirmDialog
            open
            title={t(confirmation.mode === 'delete' ? 'Delete tab group' : 'Archive tab group')}
            message={t(
              confirmation.mode === 'delete'
                ? 'Delete group "{{name}}" and every item in it?'
                : 'Archive group "{{name}}"? Its tabs will close and move to session history.',
              { name: confirmation.group.title },
            )}
            confirmLabel={t(confirmation.mode === 'delete' ? 'Delete group' : 'Archive tab group')}
            cancelLabel={t('Cancel')}
            danger={confirmation.mode === 'delete'}
            onCancel={() => setConfirmation(null)}
            onConfirm={() => {
              grouping?.remove(confirmation.group.id, confirmation.mode);
              setConfirmation(null);
            }}
          />,
          document.body,
        )}
    </>
  );
}
