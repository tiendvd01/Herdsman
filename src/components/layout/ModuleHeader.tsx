export function ModuleHeader({ id, title }: { id: string; title: string }) {
  return (
    <header className="flex h-panel-bar shrink-0 items-center px-4">
      <h1 id={id} className="text-lg font-bold">{title}</h1>
    </header>
  );
}
