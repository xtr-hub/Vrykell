import { useEffect, useRef, useState } from 'react';
import { t } from '@i18n';
import FolderTabs from '@ui/layout/FolderTabs';
import WorkspaceHeader from '@ui/layout/WorkspaceHeader';
import { IconButton } from '@ui/actions/IconButton';
import type { PaneTarget } from '@core/paneLayout';
import ContextMenu, { type ContextMenuItem, type MenuAnchor } from '@ui/menus/ContextMenu';
import { dropdownAnchorBelow, type DropdownAnchor } from '@ui/menus/AnchoredDropdown';
import { flattenSingleSubmenu } from '@ui/menus/menuGroups';
import { FolderOpenSmall, History, PanelRight, Plus, iconSizes } from '@ui/icons';
import { useWorkspaceResources } from '../hooks/useWorkspaceResources';
import { detachCompositionPane, mergeCompositionTab, useUnifiedWorkspace } from '../stores/unifiedWorkspace';
import { useWorkspaceNavigation } from '../stores/navigation';
import { useUiStore } from '../stores/ui';
import { rebindWorkspaceResources, workspacePaneCells, type WorkspaceResource } from '../model/workspaceResources';
import {
  connectUnifiedAgent,
  createUnifiedResource,
  createUnifiedTerminal,
  focusUnifiedResource,
  reconcileUnifiedResources,
  removeUnifiedPane,
} from '../services/unifiedWorkspace';
import { moveWorkspacePane } from '../services/workbench';
import { openWorkspaceFile, pickWorkspaceFile } from '../services/workspaceActions';
import WorkspaceResourceSwitcher from './WorkspaceResourceSwitcher';
import SshResourcesAction from './SshResourcesAction';
import UnifiedStartPage from './UnifiedStartPage';
import AgentLauncher from './AgentLauncher';
import type { TerminalSpec } from '../model/windowLayout';
import NewTabModal from './NewTabModal';
import { useWorkspaceHistory } from '../hooks/useWorkspaceHistory';
import WorkspaceResourceIcon from './WorkspaceResourceIcon';
import { useDefaultShellType } from '../hooks/useDefaultShellType';
import WorkspacePaneCanvas from './WorkspacePaneCanvas';
import { createScopedResource } from '../services/scopedPanes';
import { useUnifiedWorkspaceTabs } from '../hooks/useUnifiedWorkspaceTabs';
import type { EditorFile } from '@core/editor';
import { useWorkbenchStore } from '../stores/workbench';
import { requestWorkspaceSplit } from '../services/unifiedWorkspace';
import { moveMainConversationToSide } from '@features/chat/services/aiWorkspace';

type Creation = 'terminal' | 'document' | 'conversation';
type Addition =
  | { kind: 'tab'; id: string }
  | { kind: 'existing'; id: string }
  | { kind: 'new'; resource: Creation; cwd?: string }
  | { kind: 'agent'; harness: string; cwd?: string }
  | { kind: 'terminal'; spec: TerminalSpec }
  | { kind: 'file'; file: EditorFile };

export default function UnifiedWorkspace({ active }: { active: boolean }) {
  const defaultShellType = useDefaultShellType();
  const resourceIcon = (resource: WorkspaceResource) => <WorkspaceResourceIcon resource={resource} defaultShellType={defaultShellType} />;
  const all = useWorkspaceResources();
  const resources = all.filter((resource) => resource.kind !== 'page');
  useWorkspaceHistory(resources);
  const state = useUnifiedWorkspace();
  const ids = resources.map((resource) => resource.id);
  const key = JSON.stringify(ids);
  const ready = useWorkbenchStore((store) => store.ready);
  const strip = useUnifiedWorkspaceTabs(resources, resourceIcon);
  const settingsOpen = useUiStore((store) => store.settingsOpen);
  const visible = active && !settingsOpen;
  const newButton = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ anchor: MenuAnchor; split: boolean } | null>(null);
  const [placement, setPlacement] = useState<Addition | null>(null);
  const [launcher, setLauncher] = useState<{ split: boolean; anchor?: DropdownAnchor } | null>(null);
  const [terminalPicker, setTerminalPicker] = useState<{ source: 'shell' | 'ssh'; split: boolean; anchor?: DropdownAnchor } | null>(null);
  useEffect(() => {
    if (!active || !ready) return;
    if (state.layout) {
      const layout = rebindWorkspaceResources(state.layout, resources);
      if (layout !== state.layout) useUnifiedWorkspace.setState({ layout });
    }
    reconcileUnifiedResources(ids);
  }, [active, key, ready]);
  const cells = state.layout ? workspacePaneCells(state.layout) : [];
  const placed = new Set(cells.map((cell) => cell.resourceId));
  const anchor = (trigger: HTMLButtonElement, split: boolean) => {
    setMenu({ anchor: { ...dropdownAnchorBelow(trigger), trigger }, split });
  };
  useEffect(() => {
    if (!state.choosingSplit || !visible || !newButton.current) return;
    const kind = state.splitCreation;
    const box = newButton.current.getBoundingClientRect();
    const origin: DropdownAnchor = state.splitAnchor
      ? { x: state.splitAnchor.x, y: state.splitAnchor.y, aboveY: Math.max(8, state.splitAnchor.y - 4) }
      : { x: box.right, y: box.bottom + 4, aboveY: box.top, align: 'end' };
    if (kind === 'terminal' || kind === 'ssh') setTerminalPicker({ source: kind === 'ssh' ? 'ssh' : 'shell', split: true, anchor: origin });
    else if (kind === 'document' || kind === 'conversation') setPlacement({ kind: 'new', resource: kind });
    else if (kind === 'file')
      void pickWorkspaceFile().then((file) => {
        if (file) setPlacement({ kind: 'file', file });
      });
    else if (kind === 'agent') setLauncher({ split: true, anchor: origin });
    else anchor(newButton.current, true);
    useUnifiedWorkspace.setState({ choosingSplit: false, splitCreation: undefined });
  }, [state.choosingSplit, state.splitCreation, visible]);
  useEffect(() => {
    if (state.pendingMergeTab) setPlacement({ kind: 'tab', id: state.pendingMergeTab });
  }, [state.pendingMergeTab]);
  useEffect(() => {
    if (!visible) {
      setMenu(null);
      setPlacement(null);
      setLauncher(null);
      setTerminalPicker(null);
    }
  }, [visible]);
  useEffect(() => {
    setMenu(null);
    setPlacement(null);
    setLauncher(null);
    setTerminalPicker(null);
  }, [state.activeTabId]);
  const newItem = (kind: Creation) => createUnifiedResource(kind);
  const history = () => useWorkspaceNavigation.getState().selectHistory('all');
  const commit = (target: PaneTarget) => {
    if (!placement) return;
    if (placement.kind === 'tab') mergeCompositionTab(placement.id, target);
    else if (placement.kind === 'existing') {
      state.place(placement.id, target);
      focusUnifiedResource(placement.id);
    } else if (placement.kind === 'new') createUnifiedResource(placement.resource, undefined, target, placement.cwd);
    else if (placement.kind === 'terminal') createUnifiedTerminal(placement.spec, target);
    else if (placement.kind === 'file') {
      const id = createScopedResource({ file: placement.file });
      if (id) {
        state.selectTab(state.activeTabId);
        state.place(id, target);
        focusUnifiedResource(id);
      }
    } else connectUnifiedAgent(placement.harness, target, placement.cwd);
    setPlacement(null);
    state.chooseMerge();
  };
  const beginPlacement = (addition: Addition) => {
    setPlacement(addition);
  };
  /** A tab-bar menu opens its picker flush under the strip; a menu opened at the pointer
   *  keeps the picker at that click position. */
  const pickerAnchor = (rowAnchor?: MenuAnchor, menuAnchor?: MenuAnchor): DropdownAnchor | undefined => {
    const toolbar = newButton.current?.getBoundingClientRect();
    const trigger = menuAnchor?.trigger;
    if (trigger === newButton.current) return dropdownAnchorBelow(trigger);
    // A menu on the tab strip's empty area opens under the toolbar; a menu on a tab row
    // keeps the picker beside the action that was selected.
    if (toolbar && menuAnchor && trigger && trigger.closest('.folder-header') && !trigger.closest('.folder-tab')) {
      return { x: menuAnchor.x, y: toolbar.bottom + 4, aboveY: toolbar.top, align: menuAnchor.align };
    }
    if (rowAnchor) return { x: rowAnchor.x, y: rowAnchor.y, aboveY: rowAnchor.y, align: menuAnchor?.align };
    return menuAnchor ? { x: menuAnchor.x, y: menuAnchor.y, aboveY: menuAnchor.y, align: menuAnchor.align } : undefined;
  };
  const pickerOrigin = (rowAnchor?: MenuAnchor, menuAnchor?: MenuAnchor) => ({
    split: menu?.split ?? false,
    anchor: pickerAnchor(rowAnchor, menuAnchor),
  });
  const creation = (split: boolean): ContextMenuItem[] => [
    { label: t('New terminal'), onClick: (row, menuAnchor) => setTerminalPicker({ source: 'shell', ...pickerOrigin(row, menuAnchor) }) },
    { label: t('Connect a server'), onClick: (row, menuAnchor) => setTerminalPicker({ source: 'ssh', ...pickerOrigin(row, menuAnchor) }) },
    ...(['conversation', 'document'] as const).map((kind) => ({
      label: t(kind === 'conversation' ? 'New conversation' : 'New file'),
      onClick: () => (split ? setPlacement({ kind: 'new', resource: kind }) : newItem(kind)),
    })),
    {
      label: t('Open file'),
      onClick: () => {
        if (split) {
          void pickWorkspaceFile().then((file) => {
            if (file) setPlacement({ kind: 'file', file });
          });
          return;
        }
        void openWorkspaceFile();
      },
    },
    { label: t('Agents'), onClick: (row, menuAnchor) => setLauncher(pickerOrigin(row, menuAnchor)) },
  ];
  return (
    <section className="unified-workspace" data-testid="unified-workspace" style={{ display: active ? 'flex' : 'none' }} inert={!visible}>
      <WorkspaceHeader active={visible}>
        <FolderTabs
          label={t('All workspace tabs')}
          listId="unified-resources"
          leading={<WorkspaceResourceSwitcher destination="unified" />}
          items={strip.handles}
          selected={state.activeTabId}
          onSelect={strip.onSelect}
          onClose={strip.onClose}
          onMove={strip.onMove}
          onDropOutsideWindow={strip.onDropOutsideWindow}
          canDropOutsideWindow={strip.canDropOutsideWindow}
          onDragSingleTab={strip.onDragSingleTab}
          onTrackWindowDrag={strip.onTrackWindowDrag}
          grouping={strip.grouping}
          onRename={strip.onRename}
          tabActions={strip.tabActions}
          menuLabel={t('Workspace actions')}
          menuItems={[...(strip.tabActions?.(state.activeTabId) ?? []), ...creation(false), { label: t('All history'), onClick: history }]}
          toolbar={null}
          creation={
            <>
              <IconButton compact aria-label={t('All history')} data-tip={t('All history')} onClick={history}>
                <History size={16} />
              </IconButton>
              <IconButton compact aria-label={t('Open file')} data-tip={t('Open file')} onClick={() => void openWorkspaceFile()}>
                <FolderOpenSmall size={iconSizes.compact} />
              </IconButton>
              <IconButton
                ref={newButton}
                compact
                aria-label={t('New workspace tab')}
                data-tip={t('New workspace tab')}
                onClick={(event) => anchor(event.currentTarget, false)}>
                <Plus size={16} />
              </IconButton>
            </>
          }
        />
      </WorkspaceHeader>
      {state.startActive && (
        <UnifiedStartPage
          onNew={newItem}
          onOpen={() => void openWorkspaceFile()}
          onTerminal={(anchor) => setTerminalPicker({ source: 'shell', split: false, anchor })}
          onConnect={(anchor) => setTerminalPicker({ source: 'ssh', split: false, anchor })}
          onAgent={(anchor) => setLauncher({ split: false, anchor })}
        />
      )}
      <WorkspacePaneCanvas
        containerId={state.activeTabId}
        layout={state.layout}
        focused={state.focused}
        resources={resources}
        visible={visible && !state.startActive}
        renderPaneActions={(resource) => resource.kind === 'terminal' ? (
          <SshResourcesAction targetPaneId={resource.paneId} />
        ) : (resource.kind === 'conversation' || resource.kind === 'agent') && (
          <IconButton compact aria-label={t('Dock AI to side')} data-tip={t('Dock AI to side')}
            onClick={() => moveMainConversationToSide(resource.id)}>
            <PanelRight size={16} />
          </IconButton>
        )}
        onFocus={focusUnifiedResource}
        onRatio={state.ratio}
        placing={!!placement}
        onPlace={commit}
        onCancel={() => {
          setPlacement(null);
          state.chooseMerge();
        }}
        onSplit={(id, kind, anchor) => requestWorkspaceSplit(id, anchor, kind)}
        onMovePane={(paneId, target) => moveWorkspacePane(state.activeTabId, paneId, target)}
        onRemove={removeUnifiedPane}
        onDetach={detachCompositionPane}
      />
      {menu && (
        <ContextMenu
          anchor={menu.anchor}
          label={t(menu.split ? 'Choose a tab to split' : 'New workspace tab')}
          itemRole="menuitem"
          onClose={() => setMenu(null)}
          items={flattenSingleSubmenu<ContextMenuItem>(
            menu.split
              ? [
                  ...resources
                    .filter((resource) => !placed.has(resource.id))
                    .map((resource) => ({ label: resource.title, onClick: () => beginPlacement({ kind: 'existing', id: resource.id }) })),
                  { label: t('New workspace tab'), group: 'edit', submenu: { items: creation(true) } },
                ]
              : creation(false),
          )}
        />
      )}
      <AgentLauncher
        open={!!launcher}
        anchor={launcher?.anchor}
        onClose={() => setLauncher(null)}
        onPick={(agent, cwd) => {
          if (launcher?.split)
            setPlacement(
              agent.driver === 'builtin' ? { kind: 'new', resource: 'conversation', cwd } : { kind: 'agent', harness: agent.name, cwd },
            );
          else if (agent.driver === 'builtin') createUnifiedResource('conversation', undefined, undefined, cwd);
          else connectUnifiedAgent(agent.name, undefined, cwd);
          setLauncher(null);
        }}
      />
      <NewTabModal
        open={!!terminalPicker}
        source={terminalPicker?.source}
        anchor={terminalPicker?.anchor}
        onClose={() => setTerminalPicker(null)}
        onPick={(spec) => {
          if (terminalPicker?.split) setPlacement({ kind: 'terminal', spec });
          else createUnifiedTerminal(spec);
          setTerminalPicker(null);
        }}
      />
    </section>
  );
}
