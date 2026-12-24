export function ModuleHeader({ id, title }: { id: string; title: string }) {
  return (
    <header className="flex h-panel-bar shrink-0 items-center px-4 border-b-[1.5px] border-edge">
      <h1 id={id} className="font-display text-[17px] font-extrabold">{title}</h1>
    </header>
  );
}
