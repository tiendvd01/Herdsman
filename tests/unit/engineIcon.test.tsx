// session tabs mark the engine with an icon instead of its name.
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import claudeUrl from '@/assets/engines/claude.svg';
import codexUrl from '@/assets/engines/codex.svg';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EngineIcon } from '@/components/ui/engine-icon';
import type { Engine } from '@/lib/types';
import { useProviderStore } from '@/stores/useProviderStore';
import { testProvider, testProviders } from './testSession';

function renderIcon(engine: Engine, provider?: string) {
  return render(
    <TooltipProvider>
      <EngineIcon engine={engine} provider={provider} />
    </TooltipProvider>,
  ).container;
}

afterEach(() => useProviderStore.setState(useProviderStore.getInitialState(), true));

describe('EngineIcon', () => {
  it.each([
    ['claude', claudeUrl, 'Claude'],
    ['codex', codexUrl, 'Codex'],
  ] as const)('%s uses its own icon, labelled with the engine name', (engine, url, label) => {
    const c = renderIcon(engine);
    expect(c.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe(label);
    expect(c.querySelector('img')!.getAttribute('src')).toBe(url);
    expect(c.textContent).not.toContain(label);
  });

  it('falls back to the generic agent icon for other engines', () => {
    const c = renderIcon('echo');
    expect(c.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Echo');
    expect(c.querySelector('img')).toBeNull();
    expect(c.querySelector('svg')).not.toBeNull();
  });

  it('names a provider and shows its colour next to the icon of its agent', () => {
    const shape = (c: HTMLElement) => {
      const icon = c.querySelector('[role="img"]')!;
      return [icon.getAttribute('aria-label'), icon.querySelector('img')?.getAttribute('src'), icon.querySelector<HTMLElement>('span')?.style.background];
    };
    const agentAlone = renderIcon('claude').innerHTML;
    useProviderStore.setState({ providers: testProviders([testProvider({ color: 3 }), testProvider({ id: 'plain', name: 'No colour', color: null })]) });
    expect(shape(renderIcon('claude', 'personal'))).toEqual(['Personal', claudeUrl, 'var(--project-3)']);
    expect(shape(renderIcon('claude', 'plain'))).toEqual(['No colour', claudeUrl, undefined]);
    // As long as nothing is set for it, the provider from the start looks like the agent.
    expect(renderIcon('claude', 'claude').innerHTML).toBe(agentAlone);
    useProviderStore.setState({ providers: testProviders([], { name: 'Work', color: 2 }) });
    expect(shape(renderIcon('claude', 'claude'))).toEqual(['Work', claudeUrl, 'var(--project-2)']);
    expect(renderIcon('claude').innerHTML).toBe(agentAlone);
  });
});
