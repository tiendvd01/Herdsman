// The spinner for loading, and the robot that shows the state of a session.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { STATUS_LABEL, StatusDot } from '@/components/ui/status-dot';
import { Spinner } from '@/components/ui/spinner';

describe('running spinner', () => {
  it('spins, and stops for reduced motion', () => {
    const { container } = render(<Spinner />);
    const el = container.querySelector('[role="img"]')!;
    expect(el.getAttribute('aria-label')).toBe('Working');
    expect(el.getAttribute('class')).toContain('animate-spin');
    expect(el.getAttribute('class')).toContain('motion-reduce:animate-none');
  });

  it('Spinner accepts a custom label', () => {
    const { container } = render(<Spinner label="Agent running" />);
    expect(container.querySelector('[aria-label="Agent running"]')).not.toBeNull();
  });
});

describe('status robot', () => {
  it.each(['idle', 'asleep', 'working', 'blocked', 'done', 'error'] as const)('%s has its label, and only working pulses', (status) => {
    const { container } = render(<StatusDot status={status} />);
    expect(container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe(STATUS_LABEL[status]);
    expect(container.querySelector('.hs-pulse') !== null).toBe(status === 'working');
  });

  it('is hidden from screen readers without a label', () => {
    const { container } = render(<StatusDot status="error" label="" />);
    expect(container.querySelector('[role="img"]')).toBeNull();
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
  });
});
