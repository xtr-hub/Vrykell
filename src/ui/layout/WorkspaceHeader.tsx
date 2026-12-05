import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const ToolbarTarget = createContext<HTMLElement | null>(null);

export function WorkspaceToolbarScope({ target, children }: { target: HTMLElement | null; children: ReactNode }) {
  return <ToolbarTarget.Provider value={target}>{children}</ToolbarTarget.Provider>;
}

export function useWorkspaceToolbarTarget() {
  return useContext(ToolbarTarget);
}

const HeaderTarget = createContext<{ target: HTMLElement | null; setTarget: (element: HTMLDivElement | null) => void } | undefined>(
  undefined,
);

/** Feature headers keep their existing actions while occupying one shared instance strip. */
export function WorkspaceHeaderProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const value = useMemo(() => ({ target, setTarget }), [target]);
  return <HeaderTarget.Provider value={value}>{children}</HeaderTarget.Provider>;
}

export function WorkspaceHeaderSlot({ visible = true }: { visible?: boolean }) {
  const context = useContext(HeaderTarget);
  return (
    <div
      className="workspace-instance-bar"
      data-testid="workspace-instance-bar"
      style={{ display: visible ? undefined : 'none' }}
      ref={context?.setTarget}
    />
  );
}

export function WorkspaceHeaderScope({ enabled, target, children }: { enabled: boolean; target: HTMLElement | null; children: ReactNode }) {
  const parent = useContext(HeaderTarget);
  const value = useMemo(() => (enabled ? { target, setTarget: () => {} } : parent), [enabled, parent, target]);
  return <HeaderTarget.Provider value={value}>{children}</HeaderTarget.Provider>;
}

export default function WorkspaceHeader({ active = true, children }: { active?: boolean; children: ReactNode }) {
  const context = useContext(HeaderTarget);
  const target = context?.target;
  const [parking, setParking] = useState<HTMLDivElement | null>(null);
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'workspace-header-surface';
    return element;
  });
  useLayoutEffect(() => {
    if (target === undefined) return;
    const container = active && target ? target : parking;
    if (container) container.appendChild(host);
    return () => {
      host.remove();
    };
  }, [active, host, parking, target]);
  if (target === undefined) return children;
  return (
    <>
      <div hidden ref={setParking} />
      {createPortal(children, host)}
    </>
  );
}
