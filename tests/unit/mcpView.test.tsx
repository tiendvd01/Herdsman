// MCP servers per project — toggle, add, remove, secrets never shown.
// servers Claude loads by itself are turned on or off per project.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip';

vi.mock('@/lib/api', () => ({
  api: {
    mcpCatalog: vi.fn(),
    mcpTools: vi.fn(),
    mcpServerSave: vi.fn(async () => 'new-id'),
    mcpServerRemove: vi.fn(async () => ({ affected_projects: ['alpha', 'beta'] })),
    mcpProjectToggle: vi.fn(async () => undefined),
    mcpNativeToggle: vi.fn(async () => undefined),
  },
  errMsg: (e: unknown) => (e as { message?: string })?.message ?? String(e),
}));

import { api } from '@/lib/api';
import { ProjectMcpSection } from '@/components/settings/ProjectMcpSection';

const catalog = {
  servers: [
    { id: 'm1', name: 'github-tools', transport: 'stdio', command: 'npx', args: ['-y', 'gh'], url: null,
      env: [{ key: 'GITHUB_TOKEN', set: true }], headers: [], enabled: false, conflict: null },
  ],
  native: [
    { name: 'sora-pms', transport: 'stdio', scope: 'user', source: '/home/me/.claude.json', enabled: true },
    { name: 'codegraph', transport: 'stdio', scope: 'project', source: '/repo/.mcp.json', target: 'codegraph serve', enabled: false },
  ],
};

function renderSection() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <ProjectMcpSection projectId="p1" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.mcpCatalog).mockResolvedValue(catalog as never);
});

describe('ProjectMcpSection', () => {
  it('shows the tools of a server with their inputs until Esc or a press outside', async () => {
    vi.mocked(api.mcpTools).mockResolvedValue([
      { name: 'draw', description: 'Draws a shape.', inputSchema: { type: 'object', required: ['shape'], properties: {
        shape: { enum: ['circle', 'square'], description: 'What to draw.' },
        layers: { type: 'array', items: { anyOf: [{ type: 'object', properties: { depth: { type: 'number' } } }, { type: 'object', properties: { color: { type: 'string', maxLength: 7 } } }] } },
      } } },
      { name: 'clear', inputSchema: { type: 'object' } },
    ]);
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Show the tools of github-tools' }));
    const drawer = () => screen.queryByRole('region', { name: 'Tools of github-tools' });
    const inputs = within((await within(drawer()!).findByText('draw')).closest('details')!);
    expect(api.mcpTools).toHaveBeenCalledExactlyOnceWith('p1', { name: 'github-tools', id: 'm1' });
    const input = (name: string) => inputs.getByText(name).closest('li')!.textContent;
    expect(input('shape')).toBe('shapestringRequiredWhat to draw.One of: circle, square');
    expect(input('layers')).toContain('layersobject[]');
    // Both forms of a layer.
    expect([input('depth'), input('color')]).toEqual(['depthnumber', 'colorstringup to 7 characters']);
    expect(within(drawer()!).getByText('It takes no inputs.')).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search tools' }), { target: { value: 'shape' } });
    expect(within(drawer()!).queryByText('clear')).toBeNull();
    fireEvent.pointerDown(drawer()!);
    expect(drawer()).toBeTruthy();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(drawer()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show the tools of github-tools' }));

    fireEvent.click(document.activeElement!);
    // Another server takes the place at once.
    const other = screen.getByRole('button', { name: 'Show the tools of herdsman' });
    fireEvent.pointerDown(other);
    expect(drawer()).toBeTruthy();
    fireEvent.click(other);
    expect(await screen.findByRole('region', { name: 'Tools of herdsman' })).toBeTruthy();
    fireEvent.pointerDown(screen.getByText('Loaded by Claude'));
    expect(screen.queryByRole('region', { name: 'Tools of herdsman' })).toBeNull();
  });

  it('runs a server of the repository only after the user has seen its command', async () => {
    vi.mocked(api.mcpTools).mockRejectedValue({ message: 'Could not start codegraph.' });
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Show the tools of codegraph' }));
    const drawer = within(screen.getByRole('region', { name: 'Tools of codegraph' }));
    expect(drawer.getByText('codegraph serve')).toBeTruthy();
    expect(drawer.getByRole<HTMLButtonElement>('button', { name: 'Refresh' }).disabled).toBe(true);
    expect(api.mcpTools).not.toHaveBeenCalled();
    fireEvent.click(drawer.getByRole('button', { name: 'Show tools' }));
    expect(await drawer.findByText('Could not load tools. Could not start codegraph.')).toBeTruthy();
    expect(api.mcpTools).toHaveBeenCalledExactlyOnceWith('p1', { name: 'codegraph', scope: 'project', target: 'codegraph serve' });
  });

  it('lists the built-in MCP server without management controls and includes it in search', async () => {
    vi.mocked(api.mcpCatalog).mockResolvedValueOnce({ servers: [], native: [] });
    renderSection();
    const server = await screen.findByText('herdsman');
    const row = within(server.closest('li')!);
    expect(row.getByText('Built in')).toBeTruthy();
    expect(row.getByText(/Available in Claude and Codex/)).toBeTruthy();
    expect(row.queryByRole('switch')).toBeNull();
    expect(row.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Show the tools of herdsman']);

    const search = screen.getByRole('textbox', { name: 'Search MCP servers' });
    fireEvent.change(search, { target: { value: 'codex' } });
    expect(screen.getByText('herdsman')).toBeTruthy();
    expect(screen.queryByText('No matching MCP servers.')).toBeNull();
    fireEvent.change(search, { target: { value: 'missing' } });
    expect(screen.queryByText('herdsman')).toBeNull();
    expect(screen.getByText('No matching MCP servers.')).toBeTruthy();
  });

  it('lists Herdsman servers with a switch', async () => {
    renderSection();
    const toggle = await screen.findByRole('switch', { name: 'Enable github-tools' });
    expect(screen.getByText('GITHUB_TOKEN=••••')).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(api.mcpProjectToggle).toHaveBeenCalledWith('p1', 'm1', true));
  });

  it('turns servers Claude loads by itself on and off for the project', async () => {
    renderSection();
    const sora = await screen.findByRole('switch', { name: 'Enable sora-pms (Claude user)' });
    const codegraph = screen.getByRole('switch', { name: 'Enable codegraph (Claude project)' });
    expect(sora.getAttribute('aria-checked')).toBe('true');
    expect(codegraph.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText(/Read only/)).toBeNull();
    fireEvent.click(sora);
    await waitFor(() => expect(api.mcpNativeToggle).toHaveBeenCalledWith('p1', 'sora-pms', false));
    fireEvent.click(codegraph);
    await waitFor(() => expect(api.mcpNativeToggle).toHaveBeenCalledWith('p1', 'codegraph', true));
  });

  it('shows why turning a Claude server off failed', async () => {
    vi.mocked(api.mcpNativeToggle).mockRejectedValueOnce({ code: 'mcp_invalid', message: 'Name must be 1-64 letters, digits, - or _' });
    renderSection();
    fireEvent.click(await screen.findByRole('switch', { name: 'Enable sora-pms (Claude user)' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Name must be 1-64');
  });

  it('adds a stdio server with its secret as a write-only value', async () => {
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: /Add server/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'docs' } });
    fireEvent.change(within(dialog).getByLabelText('Command'), { target: { value: 'node' } });
    fireEvent.change(within(dialog).getByLabelText('Arguments'), { target: { value: 'server.js\n--stdio' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Add variable/ }));
    fireEvent.change(within(dialog).getByLabelText('Variable 1 name'), { target: { value: 'TOKEN' } });
    const value = within(dialog).getByLabelText('Variable 1 value');
    expect(value.getAttribute('type')).toBe('password');
    fireEvent.change(value, { target: { value: 'abc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add server' }));
    await waitFor(() => expect(api.mcpServerSave).toHaveBeenCalledWith({
      id: undefined, name: 'docs', transport: 'stdio', command: 'node', args: ['server.js', '--stdio'],
      url: undefined, env: [{ key: 'TOKEN', value: 'abc' }], headers: [],
    }));
  });

  it('keeps a stored secret when editing with an empty value', async () => {
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Variable 1 value')).toHaveProperty('value', '');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.mcpServerSave).toHaveBeenCalledWith(expect.objectContaining({
      id: 'm1', env: [{ key: 'GITHUB_TOKEN' }],
    })));
  });

  it('lists affected projects before removing a server', async () => {
    renderSection();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm.textContent).toContain('alpha, beta');
    expect(api.mcpServerRemove).toHaveBeenCalledWith('m1', true);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove server' }));
    await waitFor(() => expect(api.mcpServerRemove).toHaveBeenCalledWith('m1', false));
  });
});
